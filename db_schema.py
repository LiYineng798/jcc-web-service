SCHEMA = '''
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    nickname TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#0021ed',
    avatar_preset TEXT NOT NULL DEFAULT 'strobi' CHECK (avatar_preset IN ('strobi','freddy','citrus','nova','sunee','cloudee','sprout','bloom')),
    avatar_expression TEXT NOT NULL DEFAULT 'neutral' CHECK (avatar_expression IN ('neutral','happy','wink','sleepy','curious','surprised','shy','determined')),
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT
);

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
);

CREATE INDEX IF NOT EXISTS idx_password_reset_requests_created_at
ON password_reset_requests (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_password_reset_requests_email_created_at
ON password_reset_requests (email, created_at DESC);

CREATE TABLE IF NOT EXISTS lineups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    season_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'normal',
    admin_like_adjustment INTEGER NOT NULL DEFAULT 0,
    admin_copy_adjustment INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    lineup_id INTEGER NOT NULL,
    like_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, lineup_id, like_date),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS copy_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lineup_id INTEGER NOT NULL,
    user_id INTEGER,
    ip_address TEXT,
    copy_key TEXT NOT NULL,
    bucket_start TEXT NOT NULL,
    counted INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE(lineup_id, copy_key, bucket_start),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS copy_action_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    season_id TEXT,
    lineup_id INTEGER,
    live_comp_id TEXT,
    user_id INTEGER,
    visitor_token TEXT,
    ip_address TEXT,
    source_page TEXT NOT NULL DEFAULT '',
    device_type TEXT NOT NULL DEFAULT 'unknown' CHECK (device_type IN ('mobile','tablet','desktop','unknown')),
    success INTEGER NOT NULL DEFAULT 1,
    counted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    deck_id INTEGER REFERENCES orange_decks(id),
    code_type TEXT CHECK (code_type IN ('plan','lineup')),
    actor_key TEXT,
    client_action_id TEXT
    CHECK (client_action_id IS NULL OR length(trim(client_action_id)) BETWEEN 1 AND 64),
    rank_eligible INTEGER NOT NULL DEFAULT 0
    CONSTRAINT copy_action_events_deck CHECK (
        rank_eligible IN (0,1) AND (
            (target_type='orange_deck' AND deck_id IS NOT NULL
                AND target_id=CAST(deck_id AS TEXT) AND code_type IS NOT NULL
                AND actor_key IS NOT NULL AND length(trim(actor_key))>0
                AND lineup_id IS NULL AND live_comp_id IS NULL
                AND (rank_eligible=0 OR success=1))
            OR (target_type<>'orange_deck' AND deck_id IS NULL AND code_type IS NULL AND rank_eligible=0)
        )
    ),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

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
);

CREATE INDEX IF NOT EXISTS idx_live_comp_copy_events_target_created_at
ON live_comp_copy_events (season_id, live_comp_id, created_at);

CREATE TABLE IF NOT EXISTS live_comp_global_stats (
    stats_key TEXT PRIMARY KEY,
    total_copy_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS live_comp_global_daily_stats (
    copy_date TEXT PRIMARY KEY,
    copy_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cache_state (
    cache_key TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO cache_state (cache_key, revision, created_at, updated_at) VALUES
('home', 0, strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'), strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
('score', 0, strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'), strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'));

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO app_settings (setting_key, setting_value, updated_at) VALUES
('simulator_enabled', 'true', strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
('notice_enabled', 'false', strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')),
('notice_data', '{}', strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime'));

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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_site_notices_single_active
ON site_notices (is_active)
WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    lineup_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, lineup_id),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_user_id INTEGER NOT NULL,
    lineup_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    handled_at TEXT,
    handled_by INTEGER,
    FOREIGN KEY(reporter_user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS recent_lineup_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    lineup_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, lineup_id),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS recent_lineup_copies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    lineup_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, lineup_id),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(lineup_id) REFERENCES lineups(id)
);

CREATE TABLE IF NOT EXISTS login_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    ip_address TEXT NOT NULL,
    success INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_date TEXT NOT NULL,
    visitor_key TEXT NOT NULL,
    visitor_kind TEXT NOT NULL,
    user_id INTEGER,
    visitor_token TEXT,
    ip_address TEXT,
    page_key TEXT NOT NULL,
    device_type TEXT NOT NULL DEFAULT 'unknown' CHECK (device_type IN ('mobile','tablet','desktop','unknown')),
    created_at TEXT NOT NULL,
    UNIQUE(visit_date, page_key, visitor_key),
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id INTEGER,
    target_key TEXT,
    before_json TEXT,
    after_json TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    window_start TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    UNIQUE(scope, key, window_start)
);

CREATE TABLE IF NOT EXISTS growth_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_name TEXT NOT NULL,
    user_id INTEGER,
    visitor_token TEXT,
    ip_address TEXT,
    ref_lineup_id INTEGER,
    page_key TEXT,
    payload_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(ref_lineup_id) REFERENCES lineups(id)
);

CREATE INDEX IF NOT EXISTS idx_growth_events_name_created_at
ON growth_events (event_name, created_at);

CREATE INDEX IF NOT EXISTS idx_growth_events_user_created_at
ON growth_events (user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_growth_events_visitor_created_at
ON growth_events (visitor_token, created_at);

CREATE INDEX IF NOT EXISTS idx_likes_lineup_created_at
ON likes (lineup_id, created_at);

CREATE INDEX IF NOT EXISTS idx_copy_events_lineup_created_at
ON copy_events (lineup_id, created_at);

CREATE INDEX IF NOT EXISTS idx_copy_action_events_target_created_at
ON copy_action_events (target_type, target_id, created_at);

CREATE INDEX IF NOT EXISTS idx_copy_action_events_user_created_at
ON copy_action_events (user_id, created_at);

CREATE TRIGGER IF NOT EXISTS trg_lineups_cache_state_insert
AFTER INSERT ON lineups
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_lineups_cache_state_update
AFTER UPDATE ON lineups
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_lineups_cache_state_delete
AFTER DELETE ON lineups
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_likes_cache_state_insert
AFTER INSERT ON likes
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_likes_cache_state_update
AFTER UPDATE ON likes
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_likes_cache_state_delete
AFTER DELETE ON likes
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_copy_events_cache_state_insert
AFTER INSERT ON copy_events
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_copy_events_cache_state_update
AFTER UPDATE ON copy_events
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_copy_events_cache_state_delete
AFTER DELETE ON copy_events
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key IN ('home', 'score');
END;

CREATE TRIGGER IF NOT EXISTS trg_favorites_cache_state_insert
AFTER INSERT ON favorites
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key = 'home';
END;

CREATE TRIGGER IF NOT EXISTS trg_favorites_cache_state_update
AFTER UPDATE ON favorites
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key = 'home';
END;

CREATE TRIGGER IF NOT EXISTS trg_favorites_cache_state_delete
AFTER DELETE ON favorites
BEGIN
    UPDATE cache_state
    SET revision = revision + 1,
        updated_at = strftime('%Y-%m-%d %H:%M:%S', 'now', 'localtime')
    WHERE cache_key = 'home';
END;

CREATE TABLE IF NOT EXISTS guestbook_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    nickname TEXT NOT NULL,
    content TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unread',
    read_at TEXT,
    read_by INTEGER,
    archived_at TEXT,
    archived_by INTEGER,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_guestbook_messages_status_created_at
ON guestbook_messages (status, created_at DESC);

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
);

CREATE INDEX IF NOT EXISTS idx_patch_notes_status_published_at
ON patch_notes (status, published_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS daily_admin_reports (
    report_date TEXT PRIMARY KEY,
    unique_visitors INTEGER NOT NULL DEFAULT 0,
    page_visits INTEGER NOT NULL DEFAULT 0,
    successful_copies INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    generated_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_admin_reports_generated_at
ON daily_admin_reports (generated_at DESC);

CREATE TABLE IF NOT EXISTS live_comp_upload_jobs (
    id TEXT PRIMARY KEY,
    season_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'preview',
    stage TEXT NOT NULL DEFAULT 'validated',
    filename TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('admin','automation')),
    automation_session_version INTEGER,
    automation_grant_version INTEGER,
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
);

CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_status_created_at
ON live_comp_upload_jobs (status, created_at);

CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_created_by_created_at
ON live_comp_upload_jobs (created_by, created_at DESC);
'''


LINEUP_COLUMN_MIGRATIONS = {
    'user_id': 'ALTER TABLE lineups ADD COLUMN user_id INTEGER',
    'status': "ALTER TABLE lineups ADD COLUMN status TEXT NOT NULL DEFAULT 'normal'",
    'admin_like_adjustment': 'ALTER TABLE lineups ADD COLUMN admin_like_adjustment INTEGER NOT NULL DEFAULT 0',
    'admin_copy_adjustment': 'ALTER TABLE lineups ADD COLUMN admin_copy_adjustment INTEGER NOT NULL DEFAULT 0',
    'version': 'ALTER TABLE lineups ADD COLUMN version INTEGER NOT NULL DEFAULT 1',
    'season_id': "ALTER TABLE lineups ADD COLUMN season_id TEXT NOT NULL DEFAULT 's17-star-god'",
}


EXTRA_INDEX_STATEMENTS = (
    'CREATE INDEX IF NOT EXISTS idx_lineup_moderation_state_updated ON lineup_moderation (state, updated_at DESC, lineup_id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_lineup_moderation_events_lineup ON lineup_moderation_events (lineup_id, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_lineups_user_status_updated_at ON lineups (user_id, status, updated_at)',
    'CREATE INDEX IF NOT EXISTS idx_lineups_season_status_updated_at ON lineups (season_id, status, updated_at)',
    'CREATE INDEX IF NOT EXISTS idx_lineups_status_updated_id ON lineups (status, updated_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_likes_created_lineup ON likes (created_at, lineup_id)',
    'CREATE INDEX IF NOT EXISTS idx_copy_events_counted_created_lineup ON copy_events (counted, created_at, lineup_id)',
    'CREATE INDEX IF NOT EXISTS idx_copy_action_events_target_created_at ON copy_action_events (target_type, target_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_copy_action_events_user_created_at ON copy_action_events (user_id, created_at)',
    # Performance-audit additions (mirror jcc-db-service migration 0005).
    'CREATE INDEX IF NOT EXISTS idx_lineups_season_status_updated_id ON lineups (season_id, status, updated_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_visit_events_visitor_date ON visit_events (visitor_key, visit_date)',
    'CREATE INDEX IF NOT EXISTS idx_login_events_created_at ON login_events (created_at)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_target_key ON audit_logs (target_type, target_key, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status)',
    'CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at)',
    'CREATE INDEX IF NOT EXISTS idx_recent_lineup_views_user_updated ON recent_lineup_views (user_id, updated_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_recent_lineup_copies_user_updated ON recent_lineup_copies (user_id, updated_at DESC, id DESC)',
    # Daily copy leaderboard (mirror jcc-db-service migration 0006).
    'CREATE INDEX IF NOT EXISTS idx_copy_action_events_created_at ON copy_action_events (created_at)',
    # Daily report visitor-IP probes (mirror jcc-db-service migration 0008).
    'CREATE INDEX IF NOT EXISTS idx_visit_events_ip_date ON visit_events (ip_address, visit_date)',
    'CREATE INDEX IF NOT EXISTS idx_copy_action_events_ip_created_at ON copy_action_events (ip_address, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_status_created_at ON live_comp_upload_jobs (status, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_live_comp_upload_jobs_created_by_created_at ON live_comp_upload_jobs (created_by, created_at DESC)',
)


def table_columns(db, table_name):
    if getattr(db, 'kind', 'sqlite') == 'postgres':
        rows = db.execute(
            '''
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = ?
            ''',
            (table_name,),
        ).fetchall()
        return {row['column_name'] for row in rows}
    rows = db.execute(f'PRAGMA table_info({table_name})').fetchall()
    return {row['name'] for row in rows}


def table_names(db):
    if getattr(db, 'kind', 'sqlite') == 'postgres':
        rows = db.execute(
            '''
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_type = 'BASE TABLE'
            '''
        ).fetchall()
        return {row['table_name'] for row in rows}
    rows = db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    return {row['name'] for row in rows}

from season_package_schema import SEASON_PACKAGE_SCHEMA
SCHEMA += SEASON_PACKAGE_SCHEMA
from lineup_moderation_schema import LINEUP_MODERATION_SCHEMA
SCHEMA += LINEUP_MODERATION_SCHEMA
from experience_schema import SEARCH_EVENTS_SCHEMA
SCHEMA += SEARCH_EVENTS_SCHEMA

from notification_schema import NOTIFICATION_SCHEMA
SCHEMA += NOTIFICATION_SCHEMA

from automation_schema import AUTOMATION_SCHEMA
SCHEMA += AUTOMATION_SCHEMA

from orange_deck_schema import ORANGE_DECK_SCHEMA
SCHEMA += ORANGE_DECK_SCHEMA

from orange_deck_data_schema import DECK_DATA_SCHEMA
SCHEMA += DECK_DATA_SCHEMA

TOOLBOX_SCHEMA = '''
CREATE TABLE IF NOT EXISTS toolbox_items (
    tool_id TEXT PRIMARY KEY CHECK (length(trim(tool_id)) BETWEEN 1 AND 64),
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
    description TEXT NOT NULL DEFAULT '',
    group_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'unlisted', 'disabled')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_toolbox_items_status_order
ON toolbox_items (status, sort_order, tool_id);
'''
SCHEMA += TOOLBOX_SCHEMA
