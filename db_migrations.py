import re
import sqlite3

from db_schema import EXTRA_INDEX_STATEMENTS, LINEUP_COLUMN_MIGRATIONS, table_columns, table_names


def migrate_schema(db, admin_id, now_text_func):
    from orange_deck_schema import migrate_deck_codes
    migrate_deck_codes(db)
    from automation_schema import AUTOMATION_SCHEMA
    for statement in AUTOMATION_SCHEMA.split(';'):
        if statement.strip():
            db.execute(statement)
    from automation_schema import migrate_automation_sessions
    migrate_automation_sessions(db)
    migrate_device_columns(db)
    migrate_user_avatars(db)
    migrate_lineups_table(db, admin_id)
    migrate_legacy_live_comp_stats(db, now_text_func)
    migrate_patch_notes_table(db)
    migrate_site_notices_table(db, now_text_func)
    migrate_daily_admin_reports_table(db, now_text_func)
    migrate_live_comp_upload_jobs_table(db)
    migrate_live_comp_copy_events_table(db)
    migrate_audit_logs_table(db)
    migrate_password_reset_requests_table(db)
    migrate_guestbook_messages_table(db)
    migrate_toolbox_items_table(db)
    from notification_schema import FEEDBACK_BACKFILL
    if {"feedback_threads", "reports", "guestbook_messages"}.issubset(table_names(db)):
        for statement in FEEDBACK_BACKFILL.split(";"):
            if statement.strip():
                db.execute(statement)


def migrate_device_columns(db):
    for table in ('visit_events', 'copy_action_events'):
        columns = table_columns(db, table)
        if columns and 'device_type' not in columns:
            db.execute(f"ALTER TABLE {table} ADD COLUMN device_type TEXT NOT NULL DEFAULT 'unknown' CHECK (device_type IN ('mobile','tablet','desktop','unknown'))")
    if 'created_at' in table_columns(db, 'visit_events'):
        db.execute('CREATE INDEX IF NOT EXISTS idx_visit_events_created_at ON visit_events(created_at)')


def migrate_password_reset_requests_table(db):
    db.execute(
        '''
        CREATE TABLE IF NOT EXISTS password_reset_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            email TEXT NOT NULL,
            code_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            consumed_at TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            ip_address TEXT NOT NULL,
            provider_id TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'sent',
            created_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id)
        )
        '''
    )
    db.execute('CREATE INDEX IF NOT EXISTS idx_password_reset_requests_created_at ON password_reset_requests (created_at DESC)')
    db.execute('CREATE INDEX IF NOT EXISTS idx_password_reset_requests_email_created_at ON password_reset_requests (email, created_at DESC)')


def migrate_guestbook_messages_table(db):
    columns = table_columns(db, 'guestbook_messages')
    if not columns:
        return
    if 'status' not in columns:
        db.execute("ALTER TABLE guestbook_messages ADD COLUMN status TEXT NOT NULL DEFAULT 'unread'")
    if 'read_at' not in columns:
        db.execute('ALTER TABLE guestbook_messages ADD COLUMN read_at TEXT')
    if 'read_by' not in columns:
        db.execute('ALTER TABLE guestbook_messages ADD COLUMN read_by INTEGER')
    if 'archived_at' not in columns:
        db.execute('ALTER TABLE guestbook_messages ADD COLUMN archived_at TEXT')
    if 'archived_by' not in columns:
        db.execute('ALTER TABLE guestbook_messages ADD COLUMN archived_by INTEGER')
    db.execute('CREATE INDEX IF NOT EXISTS idx_guestbook_messages_status_created_at ON guestbook_messages (status, created_at DESC)')


def migrate_toolbox_items_table(db):
    db.execute(
        '''
        CREATE TABLE IF NOT EXISTS toolbox_items (
            tool_id TEXT PRIMARY KEY CHECK (length(trim(tool_id)) BETWEEN 1 AND 64),
            title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
            description TEXT NOT NULL DEFAULT '',
            group_name TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'unlisted', 'disabled')),
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            updated_by INTEGER REFERENCES users(id)
        )
        '''
    )
    db.execute(
        'CREATE INDEX IF NOT EXISTS idx_toolbox_items_status_order '
        'ON toolbox_items (status, sort_order, tool_id)'
    )


def migrate_legacy_live_comp_stats(db, now_text_func):
    columns = table_columns(db, 'live_comp_stats')
    if not columns:
        return
    if 'total_copy_count' not in columns:
        db.execute('ALTER TABLE live_comp_stats ADD COLUMN total_copy_count INTEGER NOT NULL DEFAULT 0')
        if 'copy_count' in columns:
            db.execute('UPDATE live_comp_stats SET total_copy_count = copy_count WHERE total_copy_count = 0')
    total_row = db.execute('SELECT COALESCE(SUM(total_copy_count), 0) AS total FROM live_comp_stats').fetchone()
    existing_global = db.execute("SELECT total_copy_count FROM live_comp_global_stats WHERE stats_key = 'global'").fetchone()
    if total_row and total_row['total'] and not existing_global:
        now = now_text_func()
        db.execute(
            '''INSERT INTO live_comp_global_stats (stats_key, total_copy_count, created_at, updated_at)
               VALUES ('global', ?, ?, ?)''',
            (int(total_row['total']), now, now),
        )


def migrate_lineups_table(db, admin_id):
    columns = table_columns(db, 'lineups')
    if not columns:
        return

    for column_name, statement in LINEUP_COLUMN_MIGRATIONS.items():
        if column_name not in columns:
            db.execute(statement)

    db.execute('UPDATE lineups SET user_id = ? WHERE user_id IS NULL', (admin_id,))
    db.execute("UPDATE lineups SET season_id = 's17-star-god' WHERE season_id IS NULL OR season_id = ''")
    db.execute("UPDATE lineups SET season_id = 's16-legends' WHERE season_id = 's16-archive'")


def migrate_patch_notes_table(db):
    tables = table_names(db)
    if 'patch_notes' not in tables:
        db.execute(
            '''
            CREATE TABLE IF NOT EXISTS patch_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                version TEXT NOT NULL DEFAULT '',
                source_url TEXT NOT NULL DEFAULT '',
                summary_markdown TEXT NOT NULL,
                original_text TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'draft',
                published_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            '''
        )
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_patch_notes_status_published_at
        ON patch_notes (status, published_at DESC, id DESC)
        '''
    )


def migrate_site_notices_table(db, now_text_func):
    tables = table_names(db)
    if 'site_notices' not in tables:
        db.execute(
            '''
            CREATE TABLE IF NOT EXISTS site_notices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                link_url TEXT NOT NULL DEFAULT '',
                link_text TEXT NOT NULL DEFAULT '',
                jump_season_id TEXT NOT NULL DEFAULT '',
                jump_tab TEXT NOT NULL DEFAULT '',
                marquee_enabled INTEGER NOT NULL DEFAULT 1,
                is_active INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            '''
        )
    else:
        columns = table_columns(db, 'site_notices')
        if 'jump_season_id' not in columns:
            db.execute("ALTER TABLE site_notices ADD COLUMN jump_season_id TEXT NOT NULL DEFAULT ''")
        if 'jump_tab' not in columns:
            db.execute("ALTER TABLE site_notices ADD COLUMN jump_tab TEXT NOT NULL DEFAULT ''")
        if 'marquee_enabled' not in columns:
            db.execute("ALTER TABLE site_notices ADD COLUMN marquee_enabled INTEGER NOT NULL DEFAULT 1")

    db.execute(
        '''
        CREATE UNIQUE INDEX IF NOT EXISTS idx_site_notices_single_active
        ON site_notices (is_active)
        WHERE is_active = 1
        '''
    )

    existing = db.execute('SELECT id FROM site_notices LIMIT 1').fetchone()
    if existing:
        return
    if 'app_settings' not in tables:
        return

    row = db.execute(
        "SELECT setting_value FROM app_settings WHERE setting_key = 'notice_data'"
    ).fetchone()
    if not row:
        return

    import json
    try:
        data = json.loads(row['setting_value'])
    except (json.JSONDecodeError, TypeError):
        return
    if not isinstance(data, dict):
        return

    title = str(data.get('title', '')).strip()
    message = str(data.get('message', '')).strip()
    if not title or not message:
        return

    enabled_row = db.execute(
        "SELECT setting_value FROM app_settings WHERE setting_key = 'notice_enabled'"
    ).fetchone()
    now = now_text_func()
    db.execute(
        '''
        INSERT INTO site_notices (title, message, link_url, link_text, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ''',
        (
            title,
            message,
            str(data.get('link_url', '')).strip(),
            str(data.get('link_text', '')).strip(),
            1 if enabled_row and enabled_row['setting_value'] == 'true' else 0,
            now,
            now,
        ),
    )


def migrate_daily_admin_reports_table(db, now_text_func):
    """Ensure the daily admin report snapshot table exists on older installs.

    Mirrors jcc-db-service migration 0007 so SQLite and PostgreSQL stay
    aligned. The generation worker upserts into this table and never rewrites
    already-generated snapshots unless an admin explicitly regenerates one.
    """
    tables = table_names(db)
    if 'daily_admin_reports' not in tables:
        db.execute(
            '''
            CREATE TABLE IF NOT EXISTS daily_admin_reports (
                report_date TEXT PRIMARY KEY,
                unique_visitors INTEGER NOT NULL DEFAULT 0,
                page_visits INTEGER NOT NULL DEFAULT 0,
                successful_copies INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                generated_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            '''
        )
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_daily_admin_reports_generated_at
        ON daily_admin_reports (generated_at DESC)
        '''
    )


def migrate_live_comp_upload_jobs_table(db):
    """Keep the SQLite job queue aligned with migration 0009."""
    db.execute(
        '''
        CREATE TABLE IF NOT EXISTS live_comp_upload_jobs (
            id TEXT PRIMARY KEY,
            season_id TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'preview',
            stage TEXT NOT NULL DEFAULT 'validated',
            filename TEXT NOT NULL DEFAULT '',
            input_path TEXT NOT NULL,
            total_bytes INTEGER NOT NULL DEFAULT 0,
            uploaded_bytes INTEGER NOT NULL DEFAULT 0,
            item_total INTEGER NOT NULL DEFAULT 0,
            item_done INTEGER NOT NULL DEFAULT 0,
            image_total INTEGER NOT NULL DEFAULT 0,
            image_done INTEGER NOT NULL DEFAULT 0,
            current_item TEXT NOT NULL DEFAULT '',
            message TEXT NOT NULL DEFAULT '',
            result_json TEXT NOT NULL DEFAULT '{}',
            error_message TEXT NOT NULL DEFAULT '',
            created_by INTEGER,
            created_at TEXT NOT NULL,
            started_at TEXT,
            finished_at TEXT,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(created_by) REFERENCES users(id)
        )
        '''
    )
    columns = table_columns(db, 'live_comp_upload_jobs')
    for name, definition in (
        ('source', "TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('admin','automation'))"),
        ('automation_session_version', 'INTEGER'),
        ('automation_grant_version', 'INTEGER'),
    ):
        if name not in columns:
            db.execute(f'ALTER TABLE live_comp_upload_jobs ADD COLUMN {name} {definition}')
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_status_created_at
        ON live_comp_upload_jobs (status, created_at)
        '''
    )
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_created_by_created_at
        ON live_comp_upload_jobs (created_by, created_at DESC)
        '''
    )


def migrate_live_comp_copy_events_table(db):
    """Keep SQLite live-comp copy deduplication aligned with migration 0011."""
    db.execute(
        '''
        CREATE TABLE IF NOT EXISTS live_comp_copy_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            season_id TEXT NOT NULL,
            live_comp_id TEXT NOT NULL,
            user_id INTEGER,
            ip_address TEXT,
            copy_key TEXT NOT NULL,
            bucket_start TEXT NOT NULL,
            counted INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            UNIQUE(season_id, live_comp_id, copy_key, bucket_start),
            FOREIGN KEY(user_id) REFERENCES users(id)
        )
        '''
    )
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_live_comp_copy_events_target_created_at
        ON live_comp_copy_events (season_id, live_comp_id, created_at)
        '''
    )


def migrate_audit_logs_table(db):
    """Add the text identifier used by seasons, dates, UUID jobs, and keys."""
    columns = table_columns(db, 'audit_logs')
    if not columns:
        return
    if 'target_key' not in columns:
        db.execute('ALTER TABLE audit_logs ADD COLUMN target_key TEXT')
    db.execute(
        '''
        CREATE INDEX IF NOT EXISTS idx_audit_logs_target_key
        ON audit_logs (target_type, target_key, created_at DESC)
        '''
    )


def ensure_indexes(db):
    for statement in EXTRA_INDEX_STATEMENTS:
        try:
            db.execute(statement)
        except sqlite3.OperationalError as exc:
            if 'no such table' not in str(exc):
                raise

def migrate_user_avatars(db):
    from avatar_service import random_avatar_color, AVATAR_PRESETS, AVATAR_EXPRESSIONS
    import secrets

    columns = table_columns(db, 'users')
    if not columns:
        return
    if 'avatar_color' not in columns:
        db.execute('ALTER TABLE users ADD COLUMN avatar_color TEXT')
    rows = db.execute('SELECT id FROM users WHERE avatar_color IS NULL').fetchall()
    for row in rows:
        db.execute('UPDATE users SET avatar_color = ? WHERE id = ?', (random_avatar_color(), row['id']))

    for column, choices in (('avatar_preset', AVATAR_PRESETS), ('avatar_expression', AVATAR_EXPRESSIONS)):
        # ADD COLUMN's constant DEFAULT materializes for old rows too. Capture
        # those rows before adding it so each gets a random value exactly once.
        missing = column not in columns
        rows = db.execute('SELECT id FROM users' + ('' if missing else f' WHERE {column} IS NULL')).fetchall()
        if missing:
            allowed = ','.join(f"'{value}'" for value in choices)
            db.execute(f"ALTER TABLE users ADD COLUMN {column} TEXT NOT NULL DEFAULT '{choices[0]}' CHECK ({column} IN ({allowed}))")
        for row in rows:
            db.execute(f'UPDATE users SET {column} = ? WHERE id = ?', (secrets.choice(choices), row['id']))
        expand_avatar_constraint(db, column, choices)


def expand_avatar_constraint(db, column, choices):
    if column not in ('avatar_preset', 'avatar_expression'):
        raise ValueError('Unsupported avatar column')
    schema = db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").fetchone()['sql']
    constraint = re.search(rf'CHECK\s*\(\s*"?{column}"?\s+IN\s*\(([^)]*)\)', schema, re.IGNORECASE)
    if not constraint or set(choices).issubset(re.findall(r"'([^']+)'", constraint.group(1))):
        return
    allowed = ','.join(f"'{value}'" for value in choices)
    # SQLite cannot alter CHECK in place; replace only this unindexed column, not the users table.
    db.execute('SAVEPOINT avatar_constraint_expansion')
    try:
        db.execute(f"ALTER TABLE users ADD COLUMN {column}_expanded TEXT NOT NULL DEFAULT '{choices[0]}' CHECK ({column}_expanded IN ({allowed}))")
        db.execute(f'UPDATE users SET {column}_expanded = {column}')
        db.execute(f'ALTER TABLE users DROP COLUMN {column}')
        db.execute(f'ALTER TABLE users RENAME COLUMN {column}_expanded TO {column}')
    except Exception:
        db.execute('ROLLBACK TO avatar_constraint_expansion')
        raise
    finally:
        db.execute('RELEASE avatar_constraint_expansion')
