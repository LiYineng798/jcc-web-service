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
    assert client.post(f'/api/admin/live-comps/uploads/{job}/start', headers=admin, json={}).status_code == 404
    create_account(client, admin, username='second_bot', live_comp_upload_access='draft', live_comp_upload_seasons=[SEASON])
    second = app.test_client()
    second.post('/api/login', json={'account': 'second_bot', 'password': 'AssistantPass1234'})
    assert second.get(f'{BASE}/{job}').status_code == 404
    assert bot.post(f'{BASE}/{job}/start', headers=headers, json={}).status_code == 202
    work(app)
    assert bot.get(f'{BASE}/{job}').json['outcome'] == 'draft'
    assert info(client, job)['missing'] == 1 and public_code(client) is None


def test_source_replay_preserves_manual_code_and_counts_only_changed_items(app, client, workspace, monkeypatch):
    bot, _, admin, _ = workspace
    data = payload('first', '')
    data['tiers']['S'].extend(payload('second', '#SECOND')['tiers']['S'])
    remote = 'https://images.example/units/hero.png'
    app.config['AUTOMATION_LIVE_IMAGE_SOURCES'] = 'https://images.example/units/'
    for item in data['tiers']['S']:
        item['heroImages'] = [remote]
    png = (Path(app.config['LIVE_COMPS_ASSET_DIR']) / 'hero.png').read_bytes()
    monkeypatch.setattr('automation_live_images.download_image', lambda *args: png)
    version = submit(workspace, data, True)
    work(app)
    assert bot.get(f'{BASE}/{version}').json['outcome'] == 'published'
    assert action(client, admin, version, 'code', item_id='first', code='#MANUAL').status_code == 200
    jobs = Path(app.config['LIVE_COMPS_UPLOAD_JOB_DIR'])
    assert not list(jobs.iterdir())
    data['meta'].update(fetchedAt='today', updatedAt='today', generated_at='today')
    with monkeypatch.context() as patch:
        patch.setattr('automation_live_images.download_image', lambda *args: pytest.fail('preview fetched an image'))
        same = preview(workspace, data)
    assert same.status_code == 200 and 'Location' not in same.headers
    assert same.json == {'unchanged': True, 'job_id': None, 'season_id': SEASON, 'filename': 'latest.json',
                         'total_bytes': len(json.dumps(data).encode()), 'total': 2,
                         'added': 0, 'changed': 0, 'removed': 0, 'missing_ids': ['first']}
    assert public_code(client) == '#MANUAL' and not list(jobs.iterdir())
    with app.app_context():
        db = get_db()
        assert db.execute('SELECT count(*) FROM live_comp_upload_jobs').fetchone()[0] == 1
        audits = db.execute("SELECT after_json FROM audit_logs WHERE action='complete_live_comp_upload'").fetchall()
        assert len(audits) == 1 and json.loads(audits[0][0])['missing'] == 1
        assert db.execute("SELECT attempts FROM rate_limits WHERE scope='automation-write'").fetchone()[0] == 3

    data['tiers']['S'].reverse()
    reordered = preview(workspace, data)
    assert reordered.status_code == 201 and reordered.json['changed'] == 0
    data['tiers']['S'].reverse()
    data['tiers']['S'][1]['score'] = 97
    changed = preview(workspace, data)
    assert changed.status_code == 201 and changed.json['changed'] == 1
    assert bot.post(changed.json['status_url'] + '/start', headers=workspace[1], json={'publish': True}).status_code == 202
    work(app)
    assert public_code(client) == '' and info(client, version)['missing'] == 0
    assert action(client, admin, version, 'publish').status_code == 200
    del data['tiers']['S'][1]['score']
    assert preview(workspace, data).json['unchanged'] and public_code(client) == '#MANUAL'
    cached = info(client, version)['payload']['tiers']['S'][0]['heroImages'][0]
    (Path(app.config['LIVE_COMPS_ASSET_DIR']) / cached.rsplit('/', 1)[1]).unlink()
    assert preview(workspace, data).status_code == 201


def test_legacy_source_requires_comparable_references(app, workspace):
    from live_comps_helpers import season_data_path
    original = payload()
    with app.app_context():
        season_data_path(SEASON).write_text(json.dumps(original), encoding='utf8')
    assert preview(workspace, original).status_code == 200
    app.config['AUTOMATION_LIVE_IMAGE_SOURCES'] = 'https://images.example/'
    original['tiers']['S'][0]['mainAvatar'] = 'https://images.example/avatar.png'
    changed = preview(workspace, original)
    assert changed.status_code == 201 and changed.json['changed'] == 1


def test_terminal_cleanup_retries_only_owned_files(app, workspace, monkeypatch, tmp_path):
    finished = submit(workspace, payload(), False)
    with monkeypatch.context() as patch:
        patch.setattr(uploads, 'cleanup_input', lambda job: None)
        work(app)
    pending = preview(workspace, payload()).json['job_id']
    root = Path(app.config['LIVE_COMPS_UPLOAD_JOB_DIR'])
    in_file = root / finished / 'input.json'
    outside = tmp_path / 'input.json'
    outside.write_text('keep')
    with app.app_context():
        db = get_db()
        db.execute('UPDATE live_comp_upload_jobs SET input_path=? WHERE id=?', (str(outside), finished))
        db.commit()
        uploads.recover_stale()
        assert in_file.is_file() and outside.is_file()
        db.execute('UPDATE live_comp_upload_jobs SET input_path=? WHERE id=?', (str(in_file), finished))
        db.commit()
        uploads.recover_stale()
        uploads.recover_stale()
    assert not in_file.parent.exists() and outside.is_file()
    assert (root / pending / 'input.json').is_file()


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


def test_retention_protects_committing_snapshot_until_receipt_settles(app, workspace, monkeypatch):
    from live_comp_version_service import retention_candidates, version_lock
    app.config['LIVE_COMPS_DRAFT_LIMIT'] = 0
    job = submit(workspace, payload(), False)
    def interrupt(*args):
        raise SystemExit
    with monkeypatch.context() as patch:
        patch.setattr(uploads, 'finish', interrupt)
        with pytest.raises(SystemExit):
            work(app)
    with app.app_context(), version_lock(SEASON):
        row = get_db().execute('SELECT * FROM live_comp_upload_jobs WHERE id=?', (job,)).fetchone()
        assert row['stage'] == 'committing' and uploads.disk_outcome(row) == 'draft'
        assert retention_candidates(SEASON) == []
        uploads.reconcile_season(SEASON)
        assert [p.stem for p in retention_candidates(SEASON)] == [job]
    draft(app, publish=True)
    assert workspace[0].get(f'{BASE}/{job}').json['outcome'] == 'draft'
    with app.app_context():
        assert uploads.disk_outcome(row) is None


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
