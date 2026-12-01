import sqlite3
from datetime import datetime
from threading import Lock

import psycopg
from psycopg.rows import dict_row
from flask import current_app, g
from werkzeug.security import generate_password_hash

from db_adapter import database_kind, to_driver_sql
from lineup_cache import clear_lineup_query_caches
from db_migrations import ensure_indexes, migrate_schema
from db_schema import (
    SCHEMA,
    table_columns as schema_table_columns,
    table_names as schema_table_names,
)


def now_text():
    return datetime.now().strftime('%Y-%m-%d %H:%M:%S')


def db_kind():
    if 'db_kind' in g:
        return g.db_kind
    return database_kind(current_app.config['DATABASE_URL'])


class DriverSqlConnection:
    def __init__(self, connection, kind):
        self.connection = connection
        self.kind = kind

    def execute(self, sql, params=()):
        return self.connection.execute(to_driver_sql(sql, self.kind), params)

    def executemany(self, sql, params_seq):
        return self.connection.executemany(to_driver_sql(sql, self.kind), params_seq)

    def executescript(self, sql):
        return self.connection.executescript(sql)

    def commit(self):
        return self.connection.commit()

    def rollback(self):
        return self.connection.rollback()

    def close(self):
        return self.connection.close()

    def cursor(self, *args, **kwargs):
        return DriverSqlCursor(self.connection.cursor(*args, **kwargs), self.kind)


class DriverSqlCursor:
    def __init__(self, cursor, kind):
        self.cursor = cursor
        self.kind = kind

    def execute(self, sql, params=()):
        return self.cursor.execute(to_driver_sql(sql, self.kind), params)

    def executemany(self, sql, params_seq):
        return self.cursor.executemany(to_driver_sql(sql, self.kind), params_seq)

    def fetchone(self):
        return self.cursor.fetchone()

    def fetchall(self):
        return self.cursor.fetchall()

    def __iter__(self):
        return iter(self.cursor)

    def __enter__(self):
        self.cursor.__enter__()
        return self

    def __exit__(self, exc_type, exc, traceback):
        return self.cursor.__exit__(exc_type, exc, traceback)

    def __getattr__(self, name):
        return getattr(self.cursor, name)


_pg_pool = None
_pg_pool_url = None
_pg_pool_lock = Lock()


def _postgres_pool(url):
    """Process-wide connection pool so requests reuse TCP/TLS/auth handshakes.

    Sized for the 2-core/2GB host: 2 gunicorn workers x max_size=4 keeps at
    most 8 server connections. Falls back to direct connects if psycopg_pool
    is unavailable (dev environments installed before the pool dependency).
    """
    global _pg_pool, _pg_pool_url
    # Both background workers may arrive here before the first pool exists.
    # Serialize creation and publication of the pool/URL pair, including the
    # return; checkout itself stays outside this lock.
    with _pg_pool_lock:
        if _pg_pool is None or _pg_pool_url != url:
            try:
                from psycopg_pool import ConnectionPool
            except ImportError:
                return None
            new_pool = ConnectionPool(
                url,
                min_size=1,
                max_size=4,
                kwargs={'row_factory': dict_row},
                open=True,
                name='jcc-web',
            )
            # Do not retire a usable pool if constructing its replacement fails.
            old_pool = _pg_pool
            _pg_pool = new_pool
            _pg_pool_url = url
            if old_pool is not None:
                old_pool.close()
        return _pg_pool


def get_db():
    if 'db' not in g:
        kind = database_kind(current_app.config['DATABASE_URL'])
        if kind == 'postgres':
            url = current_app.config['DATABASE_URL']
            # Tests stub psycopg.connect with fakes; the pool would open real
            # sockets to the fake URL instead. Direct connects under TESTING.
            pool = None if current_app.config.get('TESTING') else _postgres_pool(url)
            if pool is not None:
                connection = pool.getconn(timeout=10)
                # Remember the actual lender, not just a flag: the global pool
                # may be replaced before this app context is torn down.
                g.db_pool = pool
            else:
                connection = psycopg.connect(url, row_factory=dict_row)
            db = DriverSqlConnection(connection, kind)
        else:
            raw_db = sqlite3.connect(current_app.config['DATABASE'])
            raw_db.row_factory = sqlite3.Row
            db = DriverSqlConnection(raw_db, kind)
            db.execute('PRAGMA foreign_keys = ON')
            db.execute('PRAGMA journal_mode = WAL')
            db.execute('PRAGMA busy_timeout = 5000')
        g.db_kind = kind
        g.db = db
    return g.db


def close_db(error=None):
    db = g.pop('db', None)
    pool = g.pop('db_pool', None)
    if db is None:
        return
    if pool is not None:
        # putconn rolls back any open transaction before reuse.
        pool.putconn(db.connection)
    else:
        db.close()


def init_db():
    kind = database_kind(current_app.config['DATABASE_URL'])
    if kind == 'postgres':
        if not postgres_schema_ready():
            raise RuntimeError('PostgreSQL schema is not initialized. Run jcc-db-service migrations before starting the web service.')
        clear_lineup_query_caches()
        return
    db = get_db()
    db.executescript(SCHEMA)
    from orange_deck_data_schema import migrate_deck_data
    migrate_deck_data(db)
    from db_migrations import migrate_user_avatars
    migrate_user_avatars(db)
    admin_id = bootstrap_admin(db)
    migrate_schema(db, admin_id, now_text)
    ensure_indexes(db)
    clear_lineup_query_caches()
    db.commit()


def postgres_schema_ready():
    connection = psycopg.connect(current_app.config['DATABASE_URL'], row_factory=dict_row)
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                '''
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.tables
                    WHERE table_schema = 'public'
                      AND table_name = 'schema_migrations'
                ) AND (
                    SELECT COUNT(*) FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name IN (
                        'season_release_packages','season_import_jobs','season_active_releases','season_release_events',
                        'lineup_moderation','lineup_moderation_events',
                        'feedback_threads','feedback_events','user_notifications','author_favorite_receipts','notification_actors', 'automation_accounts',
                        'orange_decks','orange_deck_favorites','orange_deck_likes','orange_deck_copies',
                        'orange_deck_submissions','orange_deck_submission_events',
                        'orange_deck_activity_events','orange_deck_visit_events','toolbox_items'
                    )
                ) = 21 AND (
                    SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='public' AND (
                        (table_name='automation_accounts' AND column_name IN ('session_version','can_upload_decks','deck_seasons_json','patch_note_access',
                            'live_comp_upload_access','live_comp_upload_seasons_json','live_comp_grant_version'))
                        OR (table_name='live_comp_upload_jobs' AND column_name IN ('source','automation_session_version','automation_grant_version'))
                        OR (table_name='orange_decks' AND column_name IN (
                            'plan_code','lineup_code','season_id','origin_type','provided_by_user_id',
                            'published_by_user_id','reviewed_card_version','reviewed_at'))
                        OR (table_name='copy_action_events' AND column_name IN (
                            'deck_id','code_type','actor_key','client_action_id','rank_eligible'))
                        OR (table_name='user_notifications' AND column_name='deck_submission_id')
                    )
                ) = 24 AS exists
                '''
            )
            return bool(cursor.fetchone()['exists'])
    finally:
        connection.close()


def bootstrap_admin(db):
    username = current_app.config['ADMIN_USERNAME']
    password = current_app.config['ADMIN_PASSWORD']
    existing = db.execute('SELECT id FROM users WHERE username = ?', (username,)).fetchone()
    if existing:
        return existing['id']
    from avatar_service import random_avatar_config
    now = now_text()
    avatar = random_avatar_config()
    cursor = db.execute(
        '''INSERT INTO users (username, email, nickname, password_hash, role, status, created_at, updated_at, avatar_color, avatar_preset, avatar_expression)
           VALUES (?, ?, ?, ?, 'admin', 'active', ?, ?, ?, ?, ?)''',
        (username, f'{username}@local.admin', '系统', generate_password_hash(password), now, now,
         avatar['color'], avatar['preset'], avatar['expression']),
    )
    return cursor.lastrowid

def table_columns(db, table_name):
    return schema_table_columns(db, table_name)


def table_names():
    return schema_table_names(get_db())
