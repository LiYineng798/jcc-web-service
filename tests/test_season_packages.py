import io
import json
import stat
import zipfile
from pathlib import Path

import pytest
from PIL import Image

from db import get_db
from season_package_format import PackageError, dump, inspect_zip, extract_package, validate_data
from season_package_service import run_one_job, release_payload, active_state
from scripts.season_library.build_upload_package import build_package
from scripts.season_library.import_from_archive import compact_champion, compact_trait


@pytest.fixture()
def prepared(tmp_path):
    root = tmp_path / 'source'
    (root / 'assets').mkdir(parents=True)
    Image.new('RGB', (8, 8), 'blue').save(root / 'assets/icon.png')
    img = {'local_path': 'assets/icon.png'}
    champion = {
        'id': '100',
        'name': '测试弈子',
        'cost': 1,
        'trait_ids': ['tr1'],
        'images': {'icon': img, 'splash': img},
        'skills': [],
        'stats_by_star': {},
    }
    trait = {
        'id': 'tr1',
        'name': '测试羁绊',
        'category': 'origin',
        'description': '测试效果',
        'image': img,
        'breakpoints': [{'min_units': 1, 'max_units': None, 'style': 1, 'effect': '效果'}],
    }
    item = {
        'id': 'it1',
        'name': '测试装备',
        'category': 'basic',
        'image': img,
        'recipe': {'component_ids': []},
    }
    version = 's18__18_18_3'
    for name, rows in {
        'champions': [champion],
        'traits': [trait],
        'items': [item],
        'augments': [],
        'board_units': [],
    }.items():
        dump(root / f'{name}.json', {'version_id': version, name: rows})
    dump(
        root / 'index.json',
        {
            'season_id': 's18',
            'display_name': 'S18',
            'game_version': '18.18.3',
            'version_id': version,
            'champions': [compact_champion(champion)],
            'traits': [compact_trait(trait)],
            'augments': [],
            'mechanics': [],
        },
    )
    return root


def package(prepared, suffix='one', revision=1):
    path = prepared.parent / f'{suffix}.zip'
    build_package(
        prepared,
        path,
        revision,
        {
            'title': '测试更新',
            'summary': '本地处理完成',
            'sections': [{'title': '调整', 'items': ['更新弈子']}],
        },
    )
    return path


def rewrite_zip(path, replacements=None, extra=None):
    with zipfile.ZipFile(path) as z:
        contents = {i.filename: z.read(i) for i in z.infolist()}
    contents.update(replacements or {})
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in contents.items():
            z.writestr(name, data)
        if extra:
            z.writestr(*extra)
    return stream.getvalue()


@pytest.fixture()
def manager(client, app, tmp_path):
    app.config['SEASON_PACKAGE_ROOT'] = str(tmp_path / 'packages')
    data = client.post(
        '/api/login', json={'username': 'adminxlx', 'password': 'Admin1234'}
    ).get_json()
    return client, {'X-CSRF-Token': data['csrf_token']}


def upload(manager, path):
    client, headers = manager
    return client.post(
        '/api/admin/season-packages',
        headers=headers,
        data={'file': (io.BytesIO(path.read_bytes()), path.name)},
        content_type='multipart/form-data',
    )


def work(app, rid):
    with app.app_context():
        assert run_one_job()
        return release_payload(rid)


def test_offline_builder_roundtrip_and_no_mechanics(prepared, tmp_path, monkeypatch):
    import urllib.request

    monkeypatch.setattr(
        urllib.request, 'urlopen', lambda *a, **kw: pytest.fail('packaging must be offline')
    )
    path = package(prepared)
    manifest = inspect_zip(path)
    assert manifest['mechanics'] == []
    assert manifest['modules']['augments']['state'] == 'absent'
    target = tmp_path / 'unpacked'
    extract_package(path, target, manifest)
    report = validate_data(target, manifest)
    assert report['counts']['champions'] == 1
    assert report['images'] == 1


def set_population_rules(prepared, simulator):
    path = prepared / 'board_units.json'
    doc = json.loads(path.read_bytes())
    doc['board_units'] = [{
        'id': 'instrument', 'name': '测试乐器', 'image': {'local_path': 'assets/icon.png'},
        'placement_rules': [{'trait_id': 'tr1', 'min_units': 3, 'max_count': 1}],
        'extensions': {'simulator': simulator},
    }]
    dump(path, doc)


@pytest.mark.parametrize('rules', [
    {}, {'unit_slots': 0}, {'unit_slots': 2}, {'population_unverified': True},
])
def test_board_population_survives_packaging(prepared, rules):
    set_population_rules(prepared, rules)
    with zipfile.ZipFile(package(prepared)) as archive:
        unit = json.loads(archive.read('data/board_units.json'))['board_units'][0]
    assert unit['extensions']['simulator'] == rules


@pytest.mark.parametrize('rules', [
    [], {'unit_slots': -1}, {'unit_slots': 29}, {'unit_slots': False},
    {'unit_slots': '0'}, {'unit_slots': 1.5}, {'unit_slots': None},
    {'population_unverified': 1}, {'unit_slots': 0, 'population_unverified': True},
])
def test_package_rejects_invalid_or_ambiguous_population(prepared, rules):
    set_population_rules(prepared, rules)
    with pytest.raises(PackageError, match='board_units/instrument'):
        package(prepared)


def test_auto_placed_variants_share_one_board_unit(prepared):
    rules = {'unit_slots': 0, 'auto_place': True, 'adjacent': True,
             'variants': [{'id': 'v1', 'name': '鼓', 'image': {'local_path': 'assets/icon.png'}}]}
    set_population_rules(prepared, rules)
    with zipfile.ZipFile(package(prepared)) as archive:
        units = json.loads(archive.read('data/board_units.json'))['board_units']
    assert len(units) == 1
    assert units[0]['extensions']['simulator'] == rules


@pytest.mark.parametrize('rules', [
    {'unit_slots': 1, 'auto_place': True}, {'adjacent': 'true'}, {'variants': []},
    {'variants': [{'name': '缺图片', 'id': '1'}]},
    {'variants': [{'name': '重复', 'id': '1', 'image': {'local_path': 'assets/icon.png'}}] * 2},
    {'variants': [{'name': '缺文件', 'id': '1', 'image': {'local_path': 'assets/missing.jpg'}}]},
])
def test_invalid_auto_placement_and_variants_rejected(prepared, rules):
    set_population_rules(prepared, rules)
    with pytest.raises(PackageError):
        package(prepared)


def test_unknown_guest_trait_rejected(prepared):
    path = prepared / 'champions.json'
    doc = json.loads(path.read_bytes())
    doc['champions'][0]['extensions'] = {'simulator': {'guest_trait_ids': ['unknown']}}
    dump(path, doc)
    with pytest.raises(PackageError, match='客串羁绊'):
        package(prepared)


def test_future_mechanic_overview_survives_upload_and_escapes_html(prepared, manager, app):
    index = json.loads((prepared / 'index.json').read_text('utf8'))
    index['mechanics'] = [{
        'id': 'future-rules', 'kind': 'future_rule', 'display_name': '未来玩法',
        'description': '<img src=x onerror=alert(1)>规则说明',
        'entries': [{'id': 'one', 'name': '事件', 'description': '效果', 'data': {}}],
    }]
    dump(prepared / 'index.json', index)
    path = package(prepared)
    assert 'reference.overview.v1' in inspect_zip(path)['required_capabilities']
    response = upload(manager, path)
    assert response.status_code == 202
    rid = response.get_json()['package']['id']
    assert work(app, rid)['state'] == 'ready'
    html = manager[0].get(f'/tools/seasons/s18?preview_release={rid}').get_data(as_text=True)
    assert 'mechanic-overview' in html
    assert '&lt;img src=x onerror=alert(1)&gt;规则说明' in html
    assert 'data-generic-toolbar="future-rules"' in html


@pytest.mark.parametrize('description', [42, 'x' * 4001])
def test_mechanic_overview_rejects_invalid_text(prepared, description):
    index = json.loads((prepared / 'index.json').read_text('utf8'))
    index['mechanics'] = [{
        'id': 'rules', 'kind': 'new_rule', 'display_name': '规则',
        'description': description, 'entries': [],
    }]
    dump(prepared / 'index.json', index)
    with pytest.raises(PackageError, match='简介'):
        package(prepared)


@pytest.mark.parametrize(
    'name',
    [
        '../escape.json',
        '/root.json',
        'data\\escape.json',
        'assets/CON.png',
        'data/foo/../escape.json',
        'data/x.js',
        'assets/nested.zip',
    ],
)
def test_unsafe_zip_paths_and_code_are_rejected(prepared, tmp_path, name):
    path = package(prepared)
    bad = tmp_path / 'bad.zip'
    bad.write_bytes(rewrite_zip(path, extra=(name, b'{}')))
    with pytest.raises(PackageError):
        inspect_zip(bad)


def test_duplicate_and_symlink_rejected(prepared, tmp_path):
    path = package(prepared)
    bad = tmp_path / 'bad.zip'
    with pytest.warns(UserWarning):
        bad.write_bytes(rewrite_zip(path, extra=('manifest.json', b'{}')))
    with pytest.raises(PackageError):
        inspect_zip(bad)
    link = zipfile.ZipInfo('assets/link.png')
    link.create_system = 3
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    bad.write_bytes(rewrite_zip(path, extra=(link, b'/etc/passwd')))
    with pytest.raises(PackageError):
        inspect_zip(bad)


def test_unsupported_capability_and_manifest_duplicate_keys(prepared, tmp_path):
    path = package(prepared)
    with zipfile.ZipFile(path) as z:
        manifest = json.loads(z.read('manifest.json'))
    manifest['required_capabilities'].append('simulator.arbitrary_script.v1')
    bad = tmp_path / 'bad.zip'
    bad.write_bytes(rewrite_zip(path, {'manifest.json': json.dumps(manifest).encode()}))
    with pytest.raises(PackageError, match='能力'):
        inspect_zip(bad)
    bad.write_bytes(rewrite_zip(path, {'manifest.json': b'{"x":1,"x":2}'}))
    with pytest.raises(PackageError, match='重复'):
        inspect_zip(bad)


def test_builder_rejects_inconsistent_index_and_missing_image(prepared):
    index = json.loads((prepared / 'index.json').read_text('utf8'))
    index['champions'][0]['name'] = '伪造紧凑名称'
    dump(prepared / 'index.json', index)
    with pytest.raises(PackageError, match='不一致'):
        package(prepared)
    index['champions'][0]['name'] = '测试弈子'
    dump(prepared / 'index.json', index)
    (prepared / 'assets/icon.png').unlink()
    with pytest.raises(PackageError, match='缺少资源'):
        package(prepared)


@pytest.mark.parametrize('presentation', ['cards.v1', 'variants.v1', 'stages.v1', 'table.v1'])
def test_generic_mechanics_and_supplement_provenance(prepared, presentation):
    index = json.loads((prepared / 'index.json').read_text('utf8'))
    data = {'rounds': ['2-1'], 'requires': ['拥有测试弈子']}
    if presentation in ('variants.v1', 'stages.v1'):
        data[presentation.split('.')[0]] = [
            {'label': '阶段一', 'effect': '测试效果', 'cost': 2, 'requirements': ['条件']}
        ]
    if presentation == 'table.v1':
        data.update(columns=['等级', '奖励'], rows=[[1, '金币']])
    index['mechanics'] = [
        {
            'id': 'new-play',
            'kind': 'future',
            'display_name': '新赛季玩法',
            'presentation': presentation,
            'entries': [
                {
                    'id': 'play1',
                    'name': '玩法记录',
                    'image': 'assets/icon.png',
                    'description': '说明',
                    'data': data,
                }
            ],
        }
    ]
    dump(prepared / 'index.json', index)
    path = package(prepared)
    manifest = inspect_zip(path)
    target = prepared.parent / 'extracted'
    extract_package(path, target, manifest)
    report = validate_data(target, manifest)
    assert report['inherited_count'] == 2
    assert report['warnings']
    assert manifest['mechanics'][0]['kind'] == 'future'


def test_upload_permissions_csrf_dedup_and_size(manager, app, prepared):
    client, headers = manager
    guest = app.test_client()
    assert guest.get('/api/admin/season-packages').status_code == 401
    assert client.post('/api/admin/season-packages').status_code == 403
    path = package(prepared)
    first = upload(manager, path)
    assert first.status_code == 202
    second = upload(manager, path)
    assert second.status_code == 200 and second.json['reused']
    assert second.json['package']['id'] == first.json['package']['id']
    app.config['SEASON_PACKAGE_MAX_BYTES'] = 10
    assert upload(manager, path).status_code == 400
    assert len(list((Path(app.config['SEASON_PACKAGE_ROOT']) / 'uploads').glob('*.zip'))) == 1


def test_publish_preview_conflict_rollback_and_visibility(manager, app, prepared):
    client, headers = manager
    guest = app.test_client()
    rid = upload(manager, package(prepared)).json['package']['id']
    ready = work(app, rid)
    assert ready['state'] == 'ready', ready['job']
    assert guest.get(ready['preview_url']).status_code == 401
    assert guest.get(f'/season-assets/{rid}/data/index.json').status_code == 404
    preview = client.get(ready['preview_url'])
    assert preview.status_code == 200
    assert preview.headers['Cache-Control'] == 'private, no-store'
    assert preview.headers['X-Robots-Tag'] == 'noindex, nofollow'
    assert rid in preview.text
    before = guest.get('/api/season-catalog?surface=library').json
    assert next(s for s in before['seasons'] if s['season_id'] == 's18')['release_id'] is None
    assert (
        client.post(
            f'/api/admin/season-packages/{rid}/publish',
            headers=headers,
            json={'expected_revision': 99},
        ).status_code
        == 409
    )
    assert (
        client.post(
            f'/api/admin/season-packages/{rid}/publish',
            headers=headers,
            json={'expected_revision': 0},
        ).status_code
        == 400
    )
    published = client.post(
        f'/api/admin/season-packages/{rid}/publish',
        headers=headers,
        json={'expected_revision': 0, 'acknowledge_warnings': True},
    )
    assert published.status_code == 200, published.json
    assert guest.get(f'/season-assets/{rid}/data/index.json').status_code == 200
    after = guest.get('/api/season-catalog?surface=simulator').json
    season = next(s for s in after['seasons'] if s['season_id'] == 's18')
    assert season['game_version'] == '18.18.3' and rid in season['data_root']
    assert guest.get('/tools/seasons/s18/champions/100').status_code == 200
    assert guest.get(f'/season-assets/{rid}/provenance.json').status_code == 404
    rollback = client.post(
        '/api/admin/seasons/s18/rollback', headers=headers, json={'expected_revision': 1}
    )
    assert rollback.status_code == 200, rollback.json
    assert rollback.json['active']['release_id'] is None
    assert guest.get('/tools/seasons/s18/champions/100').status_code == 404
    with app.app_context():
        assert get_db().execute('SELECT COUNT(*) AS n FROM visit_events').fetchone()['n'] == 0


def test_withdraw_unpublished_candidate(manager, app, prepared):
    client, headers = manager
    base = '/api/admin/season-packages'
    old = upload(manager, package(prepared)).json['package']['id']
    assert client.post(f'{base}/{old}/withdraw', headers=headers).status_code == 400
    work(app, old)
    new = upload(manager, package(prepared, 'fixed', 2)).json['package']['id']
    work(app, new)
    assert client.post(f'{base}/{old}/withdraw').status_code == 403
    result = client.post(f'{base}/{old}/withdraw', headers=headers)
    assert result.status_code == 200 and result.json['job']['status'] == 'completed'
    listing = client.get(base + '?season_id=s18').json
    assert [row['id'] for row in listing['items']] == [new]
    assert listing['counts']['pending'] == listing['counts']['closed'] == 1
    assert client.get(base + '?group=closed').json['items'][0]['id'] == old
    assert any(e['action'] == 'withdraw' and e['release_id'] == old for e in listing['events'])
    assert client.get(f'{base}/{old}/download').status_code == 200
    assert client.get(f'/season-assets/{old}/data/index.json').status_code == 404
    publish = {'expected_revision': 0, 'acknowledge_warnings': True}
    for action in ('publish', 'compare', 'retry', 'withdraw'):
        assert client.post(f'{base}/{old}/{action}', headers=headers, json=publish).status_code == 400
    assert client.post(f'{base}/{new}/publish', headers=headers, json=publish).status_code == 200
    assert client.post(f'{base}/{new}/withdraw', headers=headers).status_code == 400
    assert client.post('/api/admin/seasons/s18/rollback', headers=headers, json={'expected_revision': 1}).status_code == 200
    assert client.post(f'{base}/{new}/withdraw', headers=headers).status_code == 400


def test_withdraw_during_publish_file_checks_keeps_online_pointer(manager, app, prepared, monkeypatch):
    import season_package_service as service

    client, headers = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    digest = service.sha256
    with_outstanding_review = True

    def hash_after_other_review(path):
        nonlocal with_outstanding_review
        if with_outstanding_review:
            with_outstanding_review = False
            with app.app_context():
                service.withdraw_package(rid, None)
        return digest(path)

    monkeypatch.setattr(service, 'sha256', hash_after_other_review)
    result = client.post(f'/api/admin/season-packages/{rid}/publish', headers=headers,
                         json={'expected_revision': 0, 'acknowledge_warnings': True})
    assert result.status_code == 400 and '撤回' in result.json['error']
    with app.app_context():
        assert active_state('s18')['revision'] == 0
        assert release_payload(rid)['published_at'] is None


def test_failed_hash_cancel_retry_and_lease_recovery(manager, app, prepared):
    rid = upload(manager, package(prepared)).json['package']['id']
    client, headers = manager
    assert (
        client.post(
            f'/api/admin/season-packages/{rid}/cancel', headers=headers, json={}
        ).status_code
        == 200
    )
    assert work(app, rid)['job']['status'] == 'cancelled'
    assert (
        client.post(f'/api/admin/season-packages/{rid}/retry', headers=headers, json={}).status_code
        == 200
    )
    with app.app_context():
        db = get_db()
        db.execute(
            "UPDATE season_import_jobs SET status='running',heartbeat_at='2000-01-01 00:00:00',lease_token='expired' WHERE id=?",
            (rid,),
        )
        db.commit()
    assert work(app, rid)['state'] == 'ready'
    rid2 = upload(manager, package(prepared, 'two', 2)).json['package']['id']
    path = Path(app.config['SEASON_PACKAGE_ROOT']) / 'uploads' / f'{rid2}.zip'
    with zipfile.ZipFile(path) as z:
        raw = z.read('data/items.json')
    path.write_bytes(rewrite_zip(path, {'data/items.json': raw.replace(b'it1', b'it2')}))
    assert work(app, rid2)['state'] == 'rejected'
    with app.app_context():
        assert active_state('s18')['release_id'] is None


def test_failed_publication_restores_baseline(manager, app, prepared, monkeypatch):
    import season_package_service as service

    client, headers = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    monkeypatch.setattr(
        service, '_smoke', lambda *a: (_ for _ in ()).throw(PackageError('smoke failed'))
    )
    response = client.post(
        f'/api/admin/season-packages/{rid}/publish',
        headers=headers,
        json={'expected_revision': 0, 'acknowledge_warnings': True},
    )
    assert response.status_code == 400 and '已恢复旧版本' in response.json['error']
    with app.app_context():
        assert active_state('s18')['release_id'] is None
        assert active_state('s18')['revision'] == 2


def test_compared_revision_must_be_refreshed(manager, app, prepared):
    client, headers = manager
    first = upload(manager, package(prepared)).json['package']['id']
    work(app, first)
    second = upload(manager, package(prepared, 'two', 2)).json['package']['id']
    work(app, second)
    assert (
        client.post(
            f'/api/admin/season-packages/{first}/publish',
            headers=headers,
            json={'expected_revision': 0, 'acknowledge_warnings': True},
        ).status_code
        == 200
    )
    stale = client.post(
        f'/api/admin/season-packages/{second}/publish',
        headers=headers,
        json={'expected_revision': 1, 'acknowledge_warnings': True},
    )
    assert stale.status_code == 400 and '过期' in stale.json['error']
    assert (
        client.post(
            f'/api/admin/season-packages/{second}/compare', headers=headers, json={}
        ).status_code
        == 200
    )
    assert (
        client.post(
            f'/api/admin/season-packages/{second}/publish',
            headers=headers,
            json={'expected_revision': 1, 'acknowledge_warnings': True},
        ).status_code
        == 200
    )


def test_preview_hidden_season_stays_private_and_cannot_write(manager, app, prepared):
    client, headers = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    from season_visibility import load_policy, save_policy

    with app.app_context():
        policy = load_policy()
        for surface in ('library', 'simulator'):
            policy[surface]['s18']['status'] = 'hidden'
        save_policy(policy)
    assert app.test_client().get('/tools/seasons/s18').status_code == 404
    preview_url = f'/tools/seasons/s18?preview_release={rid}'
    response = client.get(preview_url)
    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert f'href="{preview_url}"' in html
    champion_url = f'/tools/seasons/s18/champions/100?preview_release={rid}'
    assert f'href="{champion_url}"' in html
    assert client.get(champion_url).status_code == 200
    catalog = client.get(f'/api/season-catalog?surface=simulator&preview_release={rid}').json
    assert catalog['default_season_id'] == 's18'
    assert next(s for s in catalog['seasons'] if s['season_id'] == 's18')['release_id'] == rid
    blocked = client.post(
        f'/api/admin/season-packages/{rid}/compare?preview_release={rid}', headers=headers, json={}
    )
    assert blocked.status_code == 400


def test_tampered_ready_resource_blocks_publication(manager, app, prepared):
    client, headers = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    path = Path(app.config['SEASON_PACKAGE_ROOT']) / 'releases' / rid / 'assets/icon.png'
    path.write_bytes(b'broken')
    response = client.post(
        f'/api/admin/season-packages/{rid}/publish',
        headers=headers,
        json={'expected_revision': 0, 'acknowledge_warnings': True},
    )
    assert response.status_code == 400 and '文件缺失或改变' in response.json['error']
    with app.app_context():
        assert active_state('s18')['revision'] == 0


def test_lost_worker_lease_cannot_finalize(manager, app, prepared, monkeypatch):
    import season_package_service as service

    rid = upload(manager, package(prepared)).json['package']['id']
    validate = service.validate_data

    def stolen(*args):
        result = validate(*args)
        get_db().execute(
            "UPDATE season_import_jobs SET lease_token='new-owner' WHERE release_id=?", (rid,)
        )
        get_db().commit()
        return result

    monkeypatch.setattr(service, 'validate_data', stolen)
    result = work(app, rid)
    assert result['job']['status'] == 'running'
    assert result['state'] == 'validating'
    assert not (Path(app.config['SEASON_PACKAGE_ROOT']) / 'releases' / rid).exists()


def test_recover_interrupted_publication(manager, app, prepared):
    from season_package_service import recover_publications

    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    with app.app_context():
        db = get_db()
        db.execute(
            "UPDATE season_release_packages SET published_at='2000-01-01 00:00:00' WHERE id=?",
            (rid,),
        )
        db.execute(
            "INSERT INTO season_active_releases(season_id,release_id,revision,updated_at) VALUES ('s18',?,1,'2000-01-01 00:00:00')",
            (rid,),
        )
        db.execute(
            """INSERT INTO season_release_events(id,season_id,release_id,action,status,detail_json,created_at)
            VALUES ('interrupted','s18',?,'publish','verifying','{"revision":1}','2000-01-01 00:00:00')""",
            (rid,),
        )
        db.commit()
        recover_publications()
        assert (
            db.execute(
                "SELECT status FROM season_release_events WHERE id='interrupted'"
            ).fetchone()['status']
            == 'completed'
        )
        assert active_state('s18')['release_id'] == rid


def test_same_patch_revision_cannot_be_reused_with_other_package_id(manager, prepared):
    assert upload(manager, package(prepared)).status_code == 202
    path = prepared.parent / 'renamed.zip'
    build_package(
        prepared, path, 1, {'title': '新版', 'sections': []}, package_id='renamed-package'
    )
    assert upload(manager, path).status_code == 400


@pytest.mark.parametrize('raw', [b'{"x":NaN}', b'{"x":Infinity}', b'{"x":1e999}'])
def test_nonfinite_json_is_rejected(raw):
    from season_package_format import parse_json

    with pytest.raises(PackageError):
        parse_json(raw)


def test_image_changes_are_in_review_diff(prepared, tmp_path):
    from season_package_format import structural_diff

    first = package(prepared)
    before = tmp_path / 'before'
    extract_package(first, before, inspect_zip(first))
    Image.new('RGB', (8, 8), 'red').save(prepared / 'assets/icon.png')
    after = tmp_path / 'after'
    second = package(prepared, 'two', 2)
    extract_package(second, after, inspect_zip(second))
    diff = structural_diff(before / 'data', after / 'data')
    assert diff['assets']['changed'] == ['icon.png']
    assert not diff['champions']['changed']


def test_listing_filters_by_season_and_reports_per_season_counts(manager, app, prepared):
    client, _ = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    everything = client.get('/api/admin/season-packages').get_json()
    assert everything['season_id'] is None and [i['id'] for i in everything['items']] == [rid]
    # Every registered season is listed, so a newly registered one appears without frontend changes.
    from season_data_repository import baseline_catalog
    assert [s['season_id'] for s in everything['seasons']] == [s['season_id'] for s in baseline_catalog()]
    s18 = next(s for s in everything['seasons'] if s['season_id'] == 's18')
    assert s18['stats']['total'] == 1 and s18['stats']['processing'] == 1 and s18['stats']['pending'] == 0
    other = next(s for s in everything['seasons'] if s['season_id'] != 's18')
    assert other['stats'] == {'total': 0, 'processing': 0, 'pending': 0, 'rejected': 0, 'latest_upload': None}
    work(app, rid)
    only = client.get('/api/admin/season-packages?season_id=s18').get_json()
    assert only['season_id'] == 's18' and only['counts']['pending'] == 1 and [i['grp'] for i in only['items']] == ['pending']
    assert next(s for s in only['seasons'] if s['season_id'] == 's18')['stats']['pending'] == 1
    assert all(e['season_id'] == 's18' for e in only['events'])
    empty = client.get(f"/api/admin/season-packages?season_id={other['season_id']}").get_json()
    assert empty['items'] == [] and not any(empty['counts'].values()) and empty['events'] == []
    assert client.get('/api/admin/season-packages?season_id=unknown').status_code == 400


def test_event_log_names_versions_actor_and_reason(manager, app, prepared):
    client, headers = manager
    rid = upload(manager, package(prepared)).json['package']['id']
    work(app, rid)
    events = client.get('/api/admin/season-packages?season_id=s18').get_json()['events']
    by_action = {e['action']: e for e in events}
    assert by_action['upload']['game_version'] == '18.18.3' and by_action['upload']['data_revision'] == 1
    assert by_action['upload']['actor_name'] and by_action['validated']['actor_name'] is None
    assert by_action['validated']['detail']['warning_count'] >= 0 and 'detail_json' not in by_action['validated']


def test_listing_groups_packages_and_pages_settled_ones(manager, app, prepared):
    client, headers = manager
    first = upload(manager, package(prepared, 'first', 1)).json['package']['id']
    work(app, first)
    active = client.get(f'/api/admin/season-packages/{first}').get_json()['active']
    assert client.post(f'/api/admin/season-packages/{first}/publish', headers=headers,
                       json={'expected_revision': active['revision'], 'acknowledge_warnings': True}).status_code == 200
    second = upload(manager, package(prepared, 'second', 2)).json['package']['id']
    work(app, second)
    third = upload(manager, package(prepared, 'third', 3)).json['package']['id']
    assert client.post(f'/api/admin/season-packages/{third}/cancel', headers=headers, json={}).status_code == 200
    with app.app_context():
        run_one_job()
    listing = client.get('/api/admin/season-packages?season_id=s18').get_json()
    # Only live or actionable packages are listed by default; settled ones are counted.
    assert {i['id']: i['grp'] for i in listing['items']} == {first: 'online', second: 'pending'}
    assert listing['counts'] == {'online': 1, 'processing': 0, 'pending': 1, 'history': 0, 'closed': 1}
    closed = client.get('/api/admin/season-packages?season_id=s18&group=closed').get_json()
    assert [i['id'] for i in closed['items']] == [third] and closed['total'] == 1 and closed['items'][0]['grp'] == 'closed'
    assert client.get('/api/admin/season-packages?group=history').get_json() == {'items': [], 'total': 0, 'page': 1, 'group': 'history'}
    assert client.get('/api/admin/season-packages?group=unknown').status_code == 400
