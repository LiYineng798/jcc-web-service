import os
import sqlite3
import sys
from contextlib import closing
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pytest
from flask import Flask

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def pytest_configure(config):
    # app.py creates the default app on import, even during --collect-only.
    # Fixtures run too late to isolate that database and the background workers.
    instance = TemporaryDirectory(prefix='jcc-pytest-')
    config.add_cleanup(instance.cleanup)
    sandbox = pytest.MonkeyPatch()
    config.add_cleanup(sandbox.undo)
    for name in tuple(os.environ):
        if name.startswith('JCC_') or name in {'RESEND_API_KEY', 'RESEND_FROM_EMAIL'}:
            sandbox.delenv(name)

    default_path = Flask.auto_find_instance_path

    def instance_path(application):
        if application.import_name == 'app':
            return instance.name
        return default_path(application)

    sandbox.setattr(Flask, 'auto_find_instance_path', instance_path)
    with pytest.MonkeyPatch.context() as startup:
        startup.setenv('JCC_PROCESS_ROLE', 'season-worker')
        import_module('app')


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


def _create_test_app(directory, snapshot=None):
    from app import create_app

    config = _app_config(directory)
    if snapshot is not None:
        Path(config['DATABASE']).write_bytes(snapshot)
    # Some endpoints (e.g. avatar downloads) read instance_path directly.
    with patch.object(Flask, 'auto_find_instance_path', lambda _: str(directory)):
        return create_app(config)


@pytest.fixture(scope='session')
def _database_template(tmp_path_factory):
    """Bootstrap an empty database once. SQLite backup includes committed WAL pages."""
    from db import get_db

    root = tmp_path_factory.mktemp('bootstrap')
    seed = _create_test_app(root)
    snapshot = root / 'snapshot.sqlite3'
    with seed.app_context(), closing(sqlite3.connect(snapshot)) as destination:
        get_db().connection.backup(destination)
    return snapshot.read_bytes()


@pytest.fixture()
def fresh_app(tmp_path):
    """Exercise first startup without using the prepared test database."""
    return _create_test_app(tmp_path)


@pytest.fixture()
def app(_database_template):
    # Every test still starts the real app with its own DB, sessions and file stores.
    with TemporaryDirectory(prefix='jcc-test-') as directory:
        yield _create_test_app(Path(directory), _database_template)


@pytest.fixture()
def client(app):
    return app.test_client()
