import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import create_app
from db import get_db


def _app_config(directory):
    database = directory / 'lineups.sqlite3'
    manifest = directory / 'live-comps-seasons.json'
    manifest.write_text(
        '{"default_season_id":"s17-star-god","seasons":['
        '{"id":"s17-star-god","name":"S17 · 星神","status":"active","order":1,"description":"当前赛季","data_file":"s17-star-god.json"},'
        '{"id":"s16-5-legends","name":"S16.5 · 英雄联盟传奇","status":"active","order":2,"description":"S16.5赛季","data_file":"s16-5-legends.json"},'
        '{"id":"s16-legends","name":"S16 · 英雄联盟传奇","status":"active","order":3,"description":"经典赛季","data_file":"s16-legends.json"},'
        '{"id":"lucky-lantern","name":"天选福星","status":"active","order":4,"description":"返场赛季","data_file":"lucky-lantern.json"},'
        '{"id":"s8-monsters-attack","name":"S8·怪兽入侵","status":"active","order":5,"description":"返场赛季","data_file":"s8-monsters-attack.json"}]}',
        encoding='utf-8',
    )
    return {
        'TESTING': True,
        'DATABASE': str(database),
        'DATABASE_URL': 'sqlite:///' + database.as_posix(),
        'SECRET_KEY': 'test-secret',
        'WTF_CSRF_ENABLED': True,
        'ADMIN_USERNAME': 'adminxlx',
        'ADMIN_PASSWORD': 'Admin1234',
        'LIVE_COMPS_DATA_PATH': str(directory / 'live-comps.json'),
        'LIVE_COMPS_BACKUP_PATH': str(directory / 'live-comps.previous.json'),
        'LIVE_COMPS_BACKUP_DIR': str(directory / 'live-comps-backups'),
        'LIVE_COMPS_SEASON_MANIFEST_PATH': str(manifest),
        'LIVE_COMPS_SEASON_DIR': str(directory / 'live-comps-seasons'),
        'LIVE_COMPS_MANUAL_CODE_DIR': str(directory / 'live-comps-manual-codes'),
        'LIVE_COMPS_DEFAULT_SEASON_ID': 's17-star-god',
        'LIVE_COMPS_PAGE_SIZE': 6,
        'LIVE_COMPS_UPLOAD_TOKEN': 'upload-secret',
        'LIVE_COMPS_UPLOAD_JOB_DIR': str(directory / 'live-comps-upload-jobs'),
        'LIVE_COMPS_ASSET_DIR': str(directory / 'live-comps-assets'),
        'SEASON_PACKAGE_ROOT': str(directory / 'season-packages'),
        'SEASON_VISIBILITY_PATH': str(directory / 'season-visibility.json'),
    }


@pytest.fixture(scope='session')
def _database_template(tmp_path_factory):
    """Bootstrap an empty database once. SQLite backup includes committed WAL pages."""
    root = tmp_path_factory.mktemp('bootstrap')
    seed = create_app(_app_config(root))
    snapshot = root / 'snapshot.sqlite3'
    with seed.app_context(), closing(sqlite3.connect(snapshot)) as destination:
        get_db().connection.backup(destination)
    return snapshot.read_bytes()


@pytest.fixture()
def fresh_app(tmp_path):
    """Exercise first startup without using the prepared test database."""
    return create_app(_app_config(tmp_path))


@pytest.fixture()
def app(_database_template):
    # Every test still starts the real app with its own DB, sessions and file stores.
    with TemporaryDirectory(prefix='jcc-test-') as directory:
        config = _app_config(Path(directory))
        Path(config['DATABASE']).write_bytes(_database_template)
        yield create_app(config)


@pytest.fixture()
def client(app):
    return app.test_client()
