import io
import json
import socket
from pathlib import Path

import pytest
from PIL import Image

import automation_live_upload as uploads
from automation_live_images import ImageCache, image_target, public_address
from automation_service import AutomationError
from db import get_db
from live_comp_upload_service import _claim_next_job, _process_job
from test_automation import create_account, login_admin, login_bot
from test_live_comp_upload_admin import payload
from test_live_comp_versions import SEASON, action, draft, info, public_code

BASE = '/api/admin/assistant/live-comps/uploads'


@pytest.fixture
def workspace(app, client, tmp_path):
    app.config['LIVE_COMPS_UPLOAD_JOB_DIR'] = str(tmp_path / 'jobs')
    root = Path(app.config['LIVE_COMPS_ASSET_DIR'])
    root.mkdir(exist_ok=True)
    for name in ('avatar.png', 'hero.png'):
        Image.new('RGB', (2, 2)).save(root / name)
    admin = login_admin(client)
    actor = create_account(client, admin, live_comp_upload_access='publish', live_comp_upload_seasons=[SEASON])
    bot, headers = login_bot(app)
    return bot, headers, admin, actor['user_id']


def preview(workspace, data, season=SEASON):
    bot, headers, _, _ = workspace
    return bot.post(BASE + '/preview', headers=headers,
                    data={'season_id': season, 'file': (io.BytesIO(json.dumps(data).encode()), 'latest.json')})


def submit(workspace, data, publish):
    response = preview(workspace, data)
    assert response.status_code == 201, response.json
    job = response.json['job_id']
    bot, headers, _, _ = workspace
    started = bot.post(f'{BASE}/{job}/start', headers=headers, json={'publish': publish})
    assert started.status_code == 202, started.json
    return job


def work(app):
    with app.app_context():
        job = _claim_next_job()
        assert job is not None
        _process_job(app, job)


def test_collector_and_manual_metadata_survive_publication(app, client, workspace):
    data = payload('collector-1', '#COLLECTED')
    data['meta'].update(season='18', season_id=SEASON, season_name='测试分类', teamCount=1,
                        generated_at='2026-09-01T08:00:00', updatedAt='2026-09-01')
    # This provider URL is stored as metadata. Uploading needs only the local roster images.
    stats = {'bgImage': 'https://collector.example/background.png', 'avgRank': None,
             'top4Rate': 0.52, 'winRate': '12.5%'}
    data['tiers']['S'][0].update(stats, heroId='hero-1', tftCode='provider-code')
    job = submit(workspace, data, publish=True)
    work(app)
    assert workspace[0].get(f'{BASE}/{job}').json['outcome'] == 'published'
    saved = info(client, job)['payload']
    assert saved['meta'] == data['meta']
    assert {key: saved['tiers']['S'][0][key] for key in stats} == stats

    data['meta']['season_id'] = 's16-legends'
    response = preview(workspace, data)
    assert (response.status_code, response.json['error_code']) == (400, 'season_mismatch')


@pytest.mark.parametrize('section,key', [
    ('meta', 'season'), ('meta', 'teamCount'), ('meta', 'generated_at'), ('meta', 'season_name'),
    ('item', 'bgImage'), ('item', 'avgRank'), ('item', 'top4Rate'), ('item', 'winRate'),
])
def test_collector_fields_require_scalar_values(section, key):
    data = payload()
    fields = data['meta'] if section == 'meta' else data['tiers']['S'][0]
    fields[key] = {'unexpected': 1}
    with pytest.raises(AutomationError) as caught:
        uploads.validate_input(data, SEASON)
    assert caught.value.status == 400


def test_publish_backup_rollback_and_audit(app, client, workspace):
    bot, headers, admin, actor = workspace
    old = draft(app, publish=True)
    assert action(client, admin, old, 'code', item_id='same-id', code='#MANUAL').status_code == 200
    job = submit(workspace, payload('same-id', '#NEW'), True)
    assert bot.post(f'{BASE}/{job}/start', headers=headers, json={'publish': True}).status_code == 202
    work(app)
    receipt = bot.get(f'{BASE}/{job}').json
    assert receipt['outcome'] == 'published' and public_code(client) == '#NEW'
    assert not {'result_json', 'revision', 'active_revision', 'input_path', 'preview'} & receipt.keys()
    assert info(client, job)['created_by'] == actor and info(client, job)['source'] == 'automation'
    assert bot.get(f'/api/admin/live-comps/versions/{SEASON}').status_code == 403
    assert bot.post(f'/api/admin/live-comps/versions/{SEASON}/{old}/publish', headers=headers, json={}).status_code == 403
    assert action(client, admin, old, 'publish').status_code == 200 and public_code(client) == '#MANUAL'
    with app.app_context():
        rows = get_db().execute('SELECT actor_user_id,action FROM audit_logs WHERE target_key=? ORDER BY id', (job,)).fetchall()
        assert [tuple(r) for r in rows] == [(actor, s) for s in
            ('preview_live_comp_upload', 'queue_live_comp_upload', 'complete_live_comp_upload')]


def test_missing_codes_draft_ownership_and_scope(app, client, workspace):
    bot, headers, admin, _ = workspace
    assert preview(workspace, payload(), 's16-legends').status_code == 403
    response = preview(workspace, payload('missing', ''))
    job = response.json['job_id']
    assert response.json['missing_ids'] == ['missing']
    assert bot.post(f'{BASE}/{job}/start', json={}).status_code == 403
    denied = bot.post(f'{BASE}/{job}/start', headers=headers, json={'publish': True})
    assert (denied.status_code, denied.json['error_code']) == (409, 'missing_codes')
    assert client.post(f'/api/admin/live-comps/uploads/{job}/start', headers=admin, json={}).status_code == 404
    create_account(client, admin, username='second_bot', live_comp_upload_access='draft', live_comp_upload_seasons=[SEASON])
    second = app.test_client()
    second.post('/api/login', json={'account': 'second_bot', 'password': 'AssistantPass1234'})
    assert second.get(f'{BASE}/{job}').status_code == 404
    assert bot.post(f'{BASE}/{job}/start', headers=headers, json={}).status_code == 202
    work(app)
    assert bot.get(f'{BASE}/{job}').json['outcome'] == 'draft'
    assert info(client, job)['missing'] == 1 and public_code(client) is None


def test_revoke_during_image_cache_and_regrant(app, client, workspace, monkeypatch):
    _, _, admin, actor = workspace
    job = submit(workspace, payload('new', '#NEW'), True)
    original = uploads.cache_live_comps_payload_images

    def cache(*args, **kwargs):
        value = original(*args, **kwargs)
        for access in ('none', 'publish'):
            assert client.put(f'/api/admin/automation-accounts/{actor}', headers=admin, json={
                'live_comp_upload_access': access, 'live_comp_upload_seasons': [SEASON]}).status_code == 200
        return value

    monkeypatch.setattr(uploads, 'cache_live_comps_payload_images', cache)
    work(app)
    assert public_code(client) is None
    with app.app_context():
        row = get_db().execute('SELECT status,result_json FROM live_comp_upload_jobs WHERE id=?', (job,)).fetchone()
        assert row['status'] == 'failed' and json.loads(row['result_json'])['error_code'] == 'grant_changed'


def test_preview_revision_conflict_and_interrupted_receipt(app, client, workspace, monkeypatch):
    bot, _, admin, _ = workspace
    job = submit(workspace, payload('new', '#NEW'), True)
    current = draft(app, code='#WINNER', publish=True)
    work(app)
    assert bot.get(f'{BASE}/{job}').json['outcome'] == 'draft_conflict'
    assert public_code(client) == '#WINNER'

    second = submit(workspace, payload('next', '#NEXT'), True)
    with monkeypatch.context() as patch:
        def stop(*args):
            raise SystemExit
        patch.setattr(uploads, 'finish', stop)
        with pytest.raises(SystemExit):
            work(app)
    assert public_code(client) == '#NEXT'
    assert action(client, admin, current, 'publish').status_code == 200
    assert bot.get(f'{BASE}/{second}').json['outcome'] == 'published'
    with app.app_context():
        assert get_db().execute("SELECT COUNT(*) FROM audit_logs WHERE action='complete_live_comp_upload' AND target_key=?",
                                (second,)).fetchone()[0] == 1


def test_image_policy_and_cached_download(app, workspace, monkeypatch):
    with app.app_context():
        for value in ('http://images.example/a.png', 'https://images.example/a.png', '/api/live-comps/assets/../hero.png',
                      '/api/live-comps/assets/missing.png', 'data:image/png,xx'):
            with pytest.raises(AutomationError):
                image_target(value)
        app.config['AUTOMATION_LIVE_IMAGE_SOURCES'] = 'https://images.example/roster/'
        url = 'https://images.example/roster/hero.png'
        assert image_target(url).hostname == 'images.example'
        with pytest.raises(AutomationError):
            image_target('https://images.example/roster/../secret.png')
        monkeypatch.setattr(socket, 'getaddrinfo', lambda *a, **kw: [(0, 0, 0, '', ('127.0.0.1', 443))])
        with pytest.raises(AutomationError):
            public_address('images.example')
        png = (Path(app.config['LIVE_COMPS_ASSET_DIR']) / 'hero.png').read_bytes()
        calls = []
        def download(parsed, limit, deadline):
            calls.append(parsed)
            return png
        monkeypatch.setattr('automation_live_images.download_image', download)
        cache = ImageCache()
        local = cache(url)
        assert cache(url) == local and len(calls) == 1 and image_target(local) is None


def test_input_boundaries(app, workspace):
    bot, headers, _, _ = workspace
    p = payload()
    p['tiers']['S'][0]['formationDetails'] = {'portraits': ['https://images.example/image.png']}
    assert preview(workspace, p).json['error_code'] == 'invalid_image'
    assert preview(workspace, {'tiers': {}}).status_code == 400
    assert preview(workspace, {**payload(), 'season': 's16-legends'}).json['error_code'] == 'season_mismatch'
    assert preview(workspace, {**payload(), '_release': {}}).status_code == 400
    assert bot.post(BASE + '/preview', headers=headers, json=payload()).status_code == 415
    app.config['LIVE_COMPS_MAX_UPLOAD_BYTES'] = 10
    assert preview(workspace, payload()).status_code == 413

def test_draft_grant_and_queued_hidden_season(app, client, workspace):
    bot, headers, admin, actor = workspace
    assert client.put(f'/api/admin/automation-accounts/{actor}', headers=admin,
                      json={'live_comp_upload_access': 'draft'}).status_code == 200
    job = preview(workspace, payload('one', '#OK')).json['job_id']
    direct = bot.post(f'{BASE}/{job}/start', headers=headers, json={'publish': True})
    assert (direct.status_code, direct.json['error_code']) == (403, 'upload_forbidden')
    assert bot.post(f'{BASE}/{job}/start', headers=headers, json={}).status_code == 202
    other = preview(workspace, payload('two', '#OK')).json['job_id']
    assert bot.post(f'{BASE}/{other}/start', headers=headers, json={}).json['error_code'] == 'upload_busy'
    from live_comps_helpers import load_live_comps_manifest, save_live_comps_manifest
    with app.app_context():
        manifest = load_live_comps_manifest()
        next(s for s in manifest['seasons'] if s['id'] == SEASON)['status'] = 'hidden'
        save_live_comps_manifest(manifest)
    work(app)
    assert bot.get(f'{BASE}/{job}').status_code == 403
    with app.app_context():
        row = get_db().execute('SELECT status,result_json FROM live_comp_upload_jobs WHERE id=?', (job,)).fetchone()
        assert row['status'] == 'failed' and json.loads(row['result_json'])['error_code'] == 'upload_forbidden'


def test_stale_worker_and_preview_expiry(app, workspace):
    bot, headers, _, _ = workspace
    old = preview(workspace, payload()).json['job_id']
    active = submit(workspace, payload('new', '#OK'), True)
    with app.app_context():
        db = get_db()
        claimed = _claim_next_job()
        assert claimed['id'] == active
        db.execute("UPDATE live_comp_upload_jobs SET updated_at='2000-01-01' WHERE id=?", (active,))
        db.execute("UPDATE live_comp_upload_jobs SET created_at='2000-01-01' WHERE id=?", (old,))
        db.commit()
        uploads.recover_stale()
        _process_job(app, claimed)
        path = db.execute('SELECT input_path FROM live_comp_upload_jobs WHERE id=?', (old,)).fetchone()['input_path']
        assert not Path(path).exists()
    assert bot.get(f'{BASE}/{active}').json['error_code'] == 'worker_interrupted'
    assert bot.post(f'{BASE}/{old}/start', headers=headers, json={}).json['error_code'] == 'preview_expired'
