import os
from datetime import timedelta

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def apply_config(app, test_config=None):
    default_sqlite_path = os.path.join(app.instance_path, 'lineups.sqlite3')
    default_database_url = 'sqlite:///' + default_sqlite_path.replace('\\', '/')
    database_url = os.environ.get('JCC_DATABASE_URL', default_database_url)
    app.config.from_mapping(
        SEASON_PACKAGE_ROOT=os.environ.get("JCC_SEASON_PACKAGE_ROOT", os.path.join(app.instance_path, "season-packages")),
        SEASON_PACKAGE_MAX_BYTES=256 * 1024 * 1024,
        SEASON_PACKAGE_MAX_EXPANDED_BYTES=1024 * 1024 * 1024,
        SEASON_PACKAGE_MAX_FILES=10000,
        SEASON_PACKAGE_MAX_JSON_BYTES=32 * 1024 * 1024,
        DATABASE=default_sqlite_path,
        DATABASE_URL=database_url,
        SEARCH_REVIEW_START_DATE=os.environ.get('JCC_SEARCH_REVIEW_START_DATE', ''),
        SEARCH_REVIEW_FOLLOWUPS=os.environ.get('JCC_SEARCH_REVIEW_FOLLOWUPS', '1').lower() not in {'0', 'false', 'no'},
        LIVE_COMPS_DATA_PATH=os.path.join(app.instance_path, 'live-comps.json'),
        LIVE_COMPS_BACKUP_PATH=os.path.join(app.instance_path, 'live-comps.previous.json'),
        LIVE_COMPS_BACKUP_DIR=os.path.join(app.instance_path, 'live-comps-backups'),
        LIVE_COMPS_ASSET_DIR=os.path.join(app.instance_path, 'live-comps-assets'),
        LIVE_COMPS_SEASON_MANIFEST_PATH=os.path.join(app.instance_path, 'live-comps-seasons.json'),
        LIVE_COMPS_SEASON_DIR=os.path.join(app.instance_path, 'live-comps-seasons'),
        LIVE_COMPS_MANUAL_CODE_DIR=os.path.join(app.instance_path, 'live-comps-manual-codes'),
        SEASON_VISIBILITY_PATH=os.path.join(app.instance_path, 'season-visibility.json'),
        LIVE_COMPS_DEFAULT_SEASON_ID=os.environ.get('JCC_LIVE_COMPS_DEFAULT_SEASON_ID', 's17-star-god'),
        AUTOMATION_LIVE_IMAGE_SOURCES=os.environ.get('JCC_AUTOMATION_LIVE_IMAGE_SOURCES', ''),
        LIVE_COMPS_PAGE_SIZE=6,
        LIVE_COMPS_HISTORY_LIMIT=int(os.environ.get('JCC_LIVE_COMPS_HISTORY_LIMIT', '20')),
        LIVE_COMPS_DRAFT_LIMIT=int(os.environ.get('JCC_LIVE_COMPS_DRAFT_LIMIT', '10')),
        LIVE_COMPS_MAX_UPLOAD_BYTES=5 * 1024 * 1024,
        LIVE_COMPS_UPLOAD_JOB_DIR=os.path.join(app.instance_path, 'live-comps-upload-jobs'),
        LIVE_COMPS_UPLOAD_WORKER_ENABLED=True,
        LIVE_COMPS_UPLOAD_TOKEN=os.environ.get('JCC_LIVE_COMPS_UPLOAD_TOKEN', ''),
        SECRET_KEY=os.environ.get('JCC_SECRET_KEY', 'dev-secret-change-me'),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE='Lax',
        SESSION_COOKIE_SECURE=os.environ.get('JCC_SESSION_COOKIE_SECURE', '').lower() in {'1', 'true', 'yes'},
        PERMANENT_SESSION_LIFETIME=timedelta(days=int(os.environ.get('JCC_SESSION_DAYS', '30'))),
        SESSION_REFRESH_EACH_REQUEST=True,
        ADMIN_USERNAME=os.environ.get('JCC_ADMIN_USERNAME', 'adminxlx'),
        ADMIN_PASSWORD=os.environ.get('JCC_ADMIN_PASSWORD', 'Admin1234'),
        RESEND_API_KEY=os.environ.get('RESEND_API_KEY', ''),
        RESEND_FROM_EMAIL=os.environ.get('RESEND_FROM_EMAIL', 'Site <no-reply@example.com>'),
        PASSWORD_RESET_CODE_TTL_MINUTES=int(os.environ.get('JCC_PASSWORD_RESET_CODE_TTL_MINUTES', '10')),
        PASSWORD_RESET_COOLDOWN_SECONDS=int(os.environ.get('JCC_PASSWORD_RESET_COOLDOWN_SECONDS', '60')),
    )
    if test_config:
        app.config.update(test_config)
