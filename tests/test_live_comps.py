import json
import base64
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from PIL import Image

from db import get_db
import live_comps
import live_comps_helpers
from live_comp_manual_codes import set_manual_code_overlay_value
from test_auth import register_user


def sample_live_comps_payload():
    return {
        'meta': {'source': 'unit-test'},
        'tiers': {
            'S': [
                {
                    'id': f's-{index:02d}',
                    'title': f'S 阵容 {index}',
                    'tier': 'S',
                    'jccCode': f'#SCODE{index:02d}',
                    'mainAvatar': f'https://example.com/s-{index}.png',
                    'heroImages': [f'https://example.com/s-{index}-1.png'],
                }
                for index in range(1, 3)
            ],
            'A': [
                {
                    'id': f'a-{index:02d}',
                    'title': f'A 阵容 {index}',
                    'tier': 'A',
                    'jccCode': f'#ACODE{index:02d}',
                    'mainAvatar': f'https://example.com/a-{index}.png',
                    'heroImages': [f'https://example.com/a-{index}-1.png'],
                }
                for index in range(1, 3)
            ],
            'B': [
                {
                    'id': 'b-01',
                    'title': 'B 阵容 1',
                    'tier': 'B',
                    'jccCode': '#BCODE01',
                    'mainAvatar': 'https://example.com/b-1.png',
                    'heroImages': ['https://example.com/b-1-1.png'],
                }
            ],
            'C': [
                {
                    'id': 'c-01',
                    'title': 'C 阵容 1',
                    'tier': 'C',
                    'jccCode': '#CCODE01',
                    'mainAvatar': 'https://example.com/c-1.png',
                    'heroImages': ['https://example.com/c-1-1.png'],
                }
            ],
            'D': [
                {
                    'id': 'd-01',
                    'title': 'D 阵容 1',
                    'tier': 'D',
                    'jccCode': '#DCODE01',
                    'mainAvatar': 'https://example.com/d-1.png',
                    'heroImages': ['https://example.com/d-1-1.png'],
                }
            ],
        },
    }


def write_live_comps_seed(client, payload):
    data_path = Path(client.application.config['LIVE_COMPS_DATA_PATH'])
    data_path.write_text(json.dumps(payload, ensure_ascii=False), encoding='utf-8')


def test_live_comps_summary_returns_empty_totals_when_file_missing(client):
    data = client.get('/api/live-comps/summary').get_json()
    assert data['tiers'] == [
        {'tier': 'S', 'total': 0},
        {'tier': 'A', 'total': 0},
        {'tier': 'B', 'total': 0},
        {'tier': 'C', 'total': 0},
        {'tier': 'D', 'total': 0},
    ]
    assert data['updated_at'] is None


def test_live_comps_seasons_falls_back_to_default_manifest(client):
    data = client.get('/api/live-comps/seasons').get_json()

    assert data['default_season_id'] == 's17-star-god'
    assert [season['id'] for season in data['seasons']] == ['s17-star-god', 's16-5-legends', 's16-legends', 'lucky-lantern', 's8-monsters-attack']
    assert data['seasons'][0]['id'] == 's17-star-god'
    assert data['seasons'][0]['status'] == 'active'


def test_s16_5_live_comps_season_is_public_and_alias_is_supported(client):
    data = client.get('/api/live-comps/seasons').get_json()
    season = next(item for item in data['seasons'] if item['id'] == 's16-5-legends')
    assert season['name'] == 'S16.5 · 英雄联盟传奇'
    assert season['status'] == 'active'

    summary = client.get('/api/live-comps/summary?season=s16.5').get_json()
    assert summary['season']['id'] == 's16-5-legends'


def test_live_comps_seasons_hides_private_entries_from_public(client):
    manifest_path = Path(client.application.config['LIVE_COMPS_SEASON_MANIFEST_PATH'])
    manifest_path.write_text(json.dumps({
        'default_season_id': 's17-star-god',
        'seasons': [
            {'id': 's17-star-god', 'name': 'S17 · 星神', 'status': 'active', 'order': 1},
            {'id': 's16-legends', 'name': 'S16 · 英雄联盟传奇', 'status': 'active', 'order': 2},
            {'id': 'secret', 'name': '隐藏赛季', 'status': 'hidden', 'order': 2},
        ],
    }, ensure_ascii=False), encoding='utf-8')

    data = client.get('/api/live-comps/seasons').get_json()

    assert [season['id'] for season in data['seasons']] == ['s17-star-god', 's16-5-legends', 's16-legends', 'lucky-lantern', 's8-monsters-attack']


def test_live_comps_seasons_falls_back_when_default_is_private(client):
    manifest_path = Path(client.application.config['LIVE_COMPS_SEASON_MANIFEST_PATH'])
    manifest_path.write_text(json.dumps({
        'default_season_id': 's17-star-god',
        'seasons': [
            {'id': 's17-star-god', 'name': 'S17 · 星神', 'status': 'hidden', 'order': 1},
            {'id': 's16-legends', 'name': 'S16 · 英雄联盟传奇', 'status': 'archived', 'order': 2},
            {'id': 'lucky-lantern', 'name': '天选福星', 'status': 'disabled', 'order': 3},
        ],
    }, ensure_ascii=False), encoding='utf-8')

    data = client.get('/api/live-comps/seasons').get_json()

    assert data['default_season_id'] == 's16-5-legends'
    assert [season['id'] for season in data['seasons']] == ['s16-5-legends', 's16-legends', 's8-monsters-attack']


def test_live_comps_summary_returns_empty_for_public_season_without_payload(client):
    summary = client.get('/api/live-comps/summary?season=s16-legends').get_json()
    listing = client.get('/api/live-comps?season=s16-legends').get_json()

    assert summary['season']['id'] == 's16-legends'
    assert summary['tiers'] == [
        {'tier': 'S', 'total': 0},
        {'tier': 'A', 'total': 0},
        {'tier': 'B', 'total': 0},
        {'tier': 'C', 'total': 0},
        {'tier': 'D', 'total': 0},
    ]
    assert listing['total'] == 0
    assert listing['items'] == []


def test_upload_live_comps_registers_missing_season(client):
    payload = sample_live_comps_payload()
    import live_comps
    def fake_download(url):
        return b'image-bytes', 'image/jpeg'
    live_comps_helpers.download_live_comp_image = fake_download
    response = client.post(
        '/api/live-comps/upload?season=s18-new-season',
        json=payload,
        headers={'X-Upload-Token': 'upload-secret'},
    )

    assert response.status_code == 200
    manifest = json.loads(Path(client.application.config['LIVE_COMPS_SEASON_MANIFEST_PATH']).read_text(encoding='utf-8'))
    assert any(season['id'] == 's18-new-season' for season in manifest['seasons'])


def test_live_comps_season_query_reads_separate_payload(client):
    season_dir = Path(client.application.config['LIVE_COMPS_SEASON_DIR'])
    season_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = Path(client.application.config['LIVE_COMPS_SEASON_MANIFEST_PATH'])
    manifest_path.write_text(json.dumps({
        'default_season_id': 's17-star-god',
        'seasons': [
            {'id': 's17-star-god', 'name': 'S17 · 星神', 'status': 'active', 'order': 1},
            {'id': 's16-legends', 'name': 'S16 · 英雄联盟传奇', 'status': 'active', 'order': 2},
        ],
    }, ensure_ascii=False), encoding='utf-8')
    s17_payload = sample_live_comps_payload()
    s16_payload = sample_live_comps_payload()
    s16_payload['tiers']['S'] = [s16_payload['tiers']['S'][0]]
    (season_dir / 's17-star-god.json').write_text(json.dumps(s17_payload, ensure_ascii=False), encoding='utf-8')
    (season_dir / 's16-legends.json').write_text(json.dumps(s16_payload, ensure_ascii=False), encoding='utf-8')

    summary = client.get('/api/live-comps/summary?season=s16-legends').get_json()
    data = client.get('/api/live-comps?season=s16-legends').get_json()

    assert summary['season']['id'] == 's16-legends'
    assert summary['tiers'][0] == {'tier': 'S', 'total': 1}
    assert data['total'] == 6


def test_live_comps_list_returns_second_page_for_combined_ranking(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    data = client.get('/api/live-comps?page=2').get_json()
    assert data['page'] == 2
    assert data['page_size'] == 6
    assert data['total'] == 7
    assert data['total_pages'] == 2
    assert [item['id'] for item in data['items']] == ['d-01']


def test_live_comps_list_rejects_unknown_tier(client):
    response = client.get('/api/live-comps?tier=Z&page=1')
    assert response.status_code == 400
    assert response.get_json()['error'] == '无效段位'


def test_live_comps_summary_falls_back_to_empty_when_payload_invalid(client):
    data_path = Path(client.application.config['LIVE_COMPS_DATA_PATH'])
    data_path.write_text('{"tiers":{"S":"broken"}}', encoding='utf-8')
    payload = client.get('/api/live-comps/summary').get_json()
    assert payload['tiers'][0] == {'tier': 'S', 'total': 0}
    assert payload['source_meta']['is_valid'] is False


def test_live_comps_summary_exposes_meta_and_totals(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    payload = client.get('/api/live-comps/summary').get_json()
    assert payload['tiers'][0] == {'tier': 'S', 'total': 2}
    assert payload['source_meta']['source'] == 'unit-test'


def test_live_comps_list_uses_combined_default_page_size_and_tier_order(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    payload = client.get('/api/live-comps').get_json()
    assert len(payload['items']) == 6
    assert payload['page_size'] == 6
    assert [item['tier'] for item in payload['items']] == ['S', 'S', 'A', 'A', 'B', 'C']


def test_live_comps_tier_filter_still_available_for_debugging(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    payload = client.get('/api/live-comps?tier=S').get_json()
    assert payload['tier'] == 'S'
    assert payload['total'] == 2
    assert [item['id'] for item in payload['items']] == ['s-01', 's-02']


def test_live_comps_list_normalizes_wrapped_lineup_code_for_copying(client):
    payload = sample_live_comps_payload()
    payload['tiers']['S'][0]['jccCode'] = '【阵容码】##MjIwMDIzMzMzOTU3NzQ4MzcxNzc3OTAxNzUwMDU4'
    write_live_comps_seed(client, payload)

    response = client.get('/api/live-comps').get_json()

    assert response['items'][0]['jccCode'] == '#MjIwMDIzMzMzOTU3NzQ4MzcxNzc3OTAxNzUwMDU4'


def test_live_comps_upload_allows_items_without_jcc_code(client):
    payload = {
        'meta': {'source': 's16-no-code'},
        'tiers': {
            'S': [{
                'id': 's16-s-01',
                'title': 'S16 阵容 1',
                'tier': 'S',
                'jccCode': '',
                'mainAvatar': 'https://example.com/s16-s-1.png',
                'heroImages': ['https://example.com/s16-s-1-1.png'],
            }],
            'A': [],
            'B': [],
            'C': [],
            'D': [],
        },
    }
    import live_comps

    def fake_download(url):
        return b'image-bytes', 'image/png'

    live_comps_helpers.download_live_comp_image = fake_download
    response = client.post(
        '/api/live-comps/upload?season=s16-legends',
        json=payload,
        headers={'X-Upload-Token': 'upload-secret'},
    )

    assert response.status_code == 200
    summary = client.get('/api/live-comps/summary?season=s16-legends').get_json()
    listing = client.get('/api/live-comps?season=s16-legends').get_json()
    assert summary['tiers'][0] == {'tier': 'S', 'total': 1}
    assert listing['items'][0]['id'] == 's16-s-01'
    assert listing['items'][0]['jccCode'] == ''


def test_live_comp_details_are_opt_in_and_hidden_code_is_not_public(client):
    payload = sample_live_comps_payload()
    item = payload['tiers']['S'][0]
    item['tftCode'] = '0241040a3eb42e4333f03ed407000000TFTSet18'
    item['formationDetails'] = {
        'version': 1,
        'season_id': 's18',
        'units': [{'source_champion_id': '918076', 'position': 21, 'items': [], 'source_item_ids': ['1', '2'], 'star': 2}],
    }
    write_live_comps_seed(client, payload)

    listing = client.get('/api/live-comps').get_json()
    public_item = listing['items'][0]
    assert public_item['hasFormationDetails'] is True
    assert 'tftCode' not in public_item
    assert 'formationDetails' not in public_item
    details = client.get(f"/api/live-comps/{item['id']}/details?season=s17-star-god")
    assert details.status_code == 200
    assert details.get_json()['season_data_id'] == 's18'
    assert details.get_json()['heroImages'] == public_item['heroImages']
    assert details.get_json()['units'][0]['position'] == 21
    assert details.get_json()['units'][0]['source_item_ids'] == ['1', '2']
    assert 'tftCode' not in details.get_json()
    page = client.get(f"/live-comps/s17-star-god/{item['id']}")
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert '/static/live-comp-badges/badge-s.png' in html
    assert html.index('/static/lineup-copy.js?v=') < html.index('/static/live-comp-detail.js?v=')
    assert 'id="formationBoard"' in html and 'aria-busy="true"' in html
    assert html.count('class="formation-cell"') == html.count('class="formation-floor"') == 28
    assert 'id="unitDetail" role="status"' in html
    assert '复制阵容码' in html and f'value="{public_item["jccCode"]}"' in html
    assert item['tftCode'] not in html


def test_live_comp_detail_copy_follows_manual_code_without_exposing_provider_code(client):
    payload = sample_live_comps_payload()
    item = payload['tiers']['A'][0]
    item.update(jccCode='', tftCode='ProviderOnlyTFTSet16', formationDetails={
        'season_id': 's16_5', 'units': [{'champion_id': '2400', 'position': 3}],
    })
    write_live_comps_seed(client, payload)
    url = '/live-comps/s17-star-god/a-01'
    html = client.get(url).get_data(as_text=True)
    assert '暂无阵容码' in html and 'id="copyLiveComp" disabled' in html
    assert 'id="liveCode"' not in html and item['tftCode'] not in html

    set_manual_code_overlay_value(
        client.application.config['LIVE_COMPS_MANUAL_CODE_DIR'], 's17-star-god', 'a-01',
        '【阵容码】##MANUALA01', admin_id=1, now_value='2026-05-24T10:00:00',
    )
    html = client.get(url).get_data(as_text=True)
    assert '复制阵容码' in html and 'value="#MANUALA01"' in html
    assert '暂无阵容码' not in html and item['tftCode'] not in html


def test_live_comp_tier_badges_including_custom_d(client):
    payload = sample_live_comps_payload()
    for tier, rows in payload['tiers'].items():
        rows[0]['formationDetails'] = {
            'version': 1, 'season_id': 's18', 'units': [{'champion_id': '1500', 'position': 0}],
        }
    write_live_comps_seed(client, payload)
    for tier in 'SABCD':
        entry = payload['tiers'][tier][0]
        page = client.get(f"/live-comps/s17-star-god/{entry['id']}")
        filename = f"badge-{tier.lower()}.{'svg' if tier == 'D' else 'png'}"
        path = f'/static/live-comp-badges/{filename}'
        assert path in page.get_data(as_text=True)
        assert f'alt="{tier}级"' in page.get_data(as_text=True)
        assert client.get(path).mimetype == ('image/svg+xml' if tier == 'D' else 'image/png')


def test_live_comp_detail_uses_simulator_cost_colors_and_stable_mobile_portraits():
    css = Path('static/live-comp-detail.css').read_text(encoding='utf-8')
    javascript = Path('static/live-comp-detail.js').read_text(encoding='utf-8')

    assert 'position: absolute;' in css
    assert 'object-position: 50% 50%;' in css
    assert 'container-type: inline-size;' in css
    assert "setProperty('--unit-cost-color', costColor(champion ? champion.cost : 1))" in javascript
    assert 'trait-panel' in css
    assert 'traitContributors' in javascript
    trait_icon_rule = css.split('.trait-badge-icon {', 1)[1].split('}', 1)[0]
    assert 'width: 16px;' in trait_icon_rule
    assert 'height: 16px;' in trait_icon_rule
    assert 'filter: brightness(0);' in trait_icon_rule
    assert 'opacity: .76;' in trait_icon_rule


def test_live_board_uses_the_solid_colors_of_the_simulator_frames():
    css = Path('static/live-comp-detail.css').read_text(encoding='utf-8')
    for cost in range(1, 6):
        with Image.open(f'static/tools/lineup-simulator/ui/hex-frame-{cost}.png') as frame:
            # Sample the middle of the left edge, away from the dark outline.
            color = bytes(frame.convert('RGB').getpixel((25, 128))).hex()
        rule = css.split(f'.formation-portrait[data-cost="{cost}"] {{', 1)[1].split('}', 1)[0]
        assert f'--unit-cost-color: #{color};' in rule


def test_live_comp_details_reject_invalid_positions(client):
    payload = sample_live_comps_payload()
    payload['tiers']['S'][0]['formationDetails'] = {
        'season_id': 's18',
        'units': [{'champion_id': '4507', 'position': 28, 'items': [], 'star': 2}],
    }
    response = client.post('/api/live-comps/upload', json=payload, headers={'X-Upload-Token': 'upload-secret'})
    assert response.status_code == 400


def test_live_comps_upload_requires_valid_token(client):
    response = client.post('/api/live-comps/upload', json={'tiers': {}})
    assert response.status_code == 401
    assert response.get_json()['error'] == '上传令牌无效'


def test_live_comps_upload_replaces_data_and_keeps_previous_backup(client):
    old_payload = {
        'meta': {'source': 'old'},
        'tiers': {
            'S': [{'id': 'old-s', 'title': '旧 S', 'tier': 'S', 'jccCode': '#OLD001', 'mainAvatar': 'a', 'heroImages': ['b']}],
            'A': [], 'B': [], 'C': [], 'D': [],
        },
    }
    new_payload = {
        'meta': {'source': 'new'},
        'tiers': {
            'S': [{'id': 'new-s', 'title': '新 S', 'tier': 'S', 'jccCode': '#NEW001', 'mainAvatar': 'a', 'heroImages': ['b']}],
            'A': [], 'B': [], 'C': [], 'D': [],
        },
    }
    data_path = Path(client.application.config['LIVE_COMPS_DATA_PATH'])
    backup_path = Path(client.application.config['LIVE_COMPS_BACKUP_PATH'])
    data_path.write_text(json.dumps(old_payload, ensure_ascii=False), encoding='utf-8')

    response = client.post(
        '/api/live-comps/upload',
        json=new_payload,
        headers={'X-Upload-Token': 'upload-secret'},
    )

    assert response.status_code == 200
    assert response.get_json()['ok'] is True
    assert json.loads(data_path.read_text(encoding='utf-8'))['meta']['source'] == 'new'
    assert json.loads(backup_path.read_text(encoding='utf-8'))['meta']['source'] == 'old'


def test_live_comps_upload_rejects_invalid_payload_without_overwriting_existing_data(client):
    original = {
        'meta': {'source': 'safe'},
        'tiers': {
            'S': [{'id': 'safe-s', 'title': '保留 S', 'tier': 'S', 'jccCode': '#SAFE001', 'mainAvatar': 'a', 'heroImages': ['b']}],
            'A': [], 'B': [], 'C': [], 'D': [],
        },
    }
    data_path = Path(client.application.config['LIVE_COMPS_DATA_PATH'])
    data_path.write_text(json.dumps(original, ensure_ascii=False), encoding='utf-8')

    response = client.post(
        '/api/live-comps/upload',
        json={'meta': {'source': 'broken'}, 'tiers': {'S': 'bad'}},
        headers={'X-Upload-Token': 'upload-secret'},
    )

    assert response.status_code == 400
    assert 'S 段位必须是数组' in response.get_json()['error']


def test_live_comps_list_uses_manual_code_when_original_code_is_missing(client):
    payload = sample_live_comps_payload()
    payload['tiers']['A'][0]['jccCode'] = ''
    write_live_comps_seed(client, payload)
    set_manual_code_overlay_value(
        client.application.config['LIVE_COMPS_MANUAL_CODE_DIR'],
        's17-star-god',
        'a-01',
        '【阵容码】##MANUALA01',
        admin_id=1,
        now_value='2026-05-24T10:00:00',
    )

    data = client.get('/api/live-comps').get_json()
    item = next(row for row in data['items'] if row['id'] == 'a-01')

    assert item['jccCode'] == '#MANUALA01'
    assert item['resolvedJccCode'] == '#MANUALA01'
    assert item['originalJccCode'] == ''
    assert item['codeSource'] == 'manual'
    assert item['hasCode'] is True


def test_live_comps_upload_prunes_manual_code_only_when_new_upload_provides_original_code(client):
    def fake_download(url):
        return b'image-bytes', 'image/png'

    live_comps_helpers.download_live_comp_image = fake_download
    set_manual_code_overlay_value(
        client.application.config['LIVE_COMPS_MANUAL_CODE_DIR'],
        's16-legends',
        's16-s-01',
        '【阵容码】##MANUALS16',
        admin_id=3,
        now_value='2026-05-24T10:00:00',
    )
    keep_payload = {
        'meta': {'source': 'keep'},
        'tiers': {
            'S': [{
                'id': 's16-s-01',
                'title': 'S16 阵容 1',
                'tier': 'S',
                'jccCode': '',
                'mainAvatar': 'https://example.com/a.png',
                'heroImages': ['https://example.com/b.png'],
            }],
            'A': [],
            'B': [],
            'C': [],
            'D': [],
        },
    }
    replace_payload = {
        'meta': {'source': 'replace'},
        'tiers': {
            'S': [{
                'id': 's16-s-01',
                'title': 'S16 阵容 1',
                'tier': 'S',
                'jccCode': '#UPLOADED001',
                'mainAvatar': 'https://example.com/a.png',
                'heroImages': ['https://example.com/b.png'],
            }],
            'A': [],
            'B': [],
            'C': [],
            'D': [],
        },
    }

    keep = client.post('/api/live-comps/upload?season=s16-legends', json=keep_payload, headers={'X-Upload-Token': 'upload-secret'})
    keep_listing = client.get('/api/live-comps?season=s16-legends').get_json()
    replace = client.post('/api/live-comps/upload?season=s16-legends', json=replace_payload, headers={'X-Upload-Token': 'upload-secret'})
    replace_listing = client.get('/api/live-comps?season=s16-legends').get_json()

    assert keep.status_code == 200
    assert next(row for row in keep_listing['items'] if row['id'] == 's16-s-01')['jccCode'] == '#MANUALS16'
    assert replace.status_code == 200
    assert next(row for row in replace_listing['items'] if row['id'] == 's16-s-01')['jccCode'] == '#UPLOADED001'


def test_live_comps_upload_rejects_oversized_request(client):
    client.application.config['LIVE_COMPS_MAX_UPLOAD_BYTES'] = 20
    response = client.post(
        '/api/live-comps/upload',
        data='x' * 21,
        headers={
            'Content-Type': 'application/json',
            'X-Upload-Token': 'upload-secret',
        },
    )
    assert response.status_code == 413
    assert response.get_json()['error'] == '上传文件过大'


def test_live_comps_upload_returns_tier_counts(client):
    payload = {
        'meta': {'source': 'summary-check'},
        'tiers': {
            'S': [{'id': 's1', 'title': 'S1', 'tier': 'S', 'jccCode': '#S1', 'mainAvatar': 'a', 'heroImages': ['b']}],
            'A': [{'id': 'a1', 'title': 'A1', 'tier': 'A', 'jccCode': '#A1', 'mainAvatar': 'a', 'heroImages': ['b']}],
            'B': [], 'C': [], 'D': [],
        },
    }
    response = client.post(
        '/api/live-comps/upload',
        json=payload,
        headers={'X-Upload-Token': 'upload-secret'},
    )
    data = response.get_json()
    assert data['tiers'] == {'S': 1, 'A': 1, 'B': 0, 'C': 0, 'D': 0}
    assert data['total'] == 2


def test_live_comps_upload_caches_remote_images_and_rewrites_urls(client, monkeypatch):
    payload = {
        'meta': {'source': 'image-cache'},
        'tiers': {
            'S': [{
                'id': 's-cache',
                'title': '缓存图片阵容',
                'tier': 'S',
                'jccCode': '#CACHE001',
                'mainAvatar': 'https://static.datatft.com/images/heros/default/917033.jpg',
                'heroImages': ['https://static.datatft.com/images/heros/default/917034.jpg'],
                'formationDetails': {
                    'season_id': 's18', 'portraits': ['https://example.com/board.jpg'],
                    'units': [{'name': '棋盘单位', 'source_champion_id': 'board', 'position': 4, 'portrait_index': 0}],
                },
            }],
            'A': [], 'B': [], 'C': [], 'D': [],
        },
    }

    def fake_download(url):
        return b'image-bytes', 'image/jpeg'

    monkeypatch.setattr(live_comps_helpers, 'download_live_comp_image', fake_download)

    response = client.post(
        '/api/live-comps/upload',
        json=payload,
        headers={'X-Upload-Token': 'upload-secret'},
    )
    saved = json.loads(Path(client.application.config['LIVE_COMPS_DATA_PATH']).read_text(encoding='utf-8'))
    item = saved['tiers']['S'][0]

    assert response.status_code == 200
    assert item['mainAvatar'].startswith('/api/live-comps/assets/')
    assert item['heroImages'][0].startswith('/api/live-comps/assets/')
    assert not item['mainAvatar'].startswith('https://static.datatft.com')
    assert client.get(item['mainAvatar']).data == b'image-bytes'
    details = client.get('/api/live-comps/s-cache/details?season=s17-star-god').get_json()
    portrait = details['heroImages'][details['units'][0]['portrait_index']]
    assert portrait.startswith('/api/live-comps/assets/') and client.get(portrait).data == b'image-bytes'
    public_item = client.get('/api/live-comps').get_json()['items'][0]
    assert len(public_item['heroImages']) == 1 and portrait not in public_item['heroImages']
    assert live_comps_helpers.live_comp_image_total(payload) == 3


def test_live_comp_asset_upload_accepts_pre_cached_image(client):
    response = client.post(
        '/api/live-comps/assets/upload',
        json={
            'filename': 'abc123.jpg',
            'content_base64': base64.b64encode(b'asset-bytes').decode('ascii'),
        },
        headers={'X-Upload-Token': 'upload-secret'},
    )

    assert response.status_code == 200
    assert response.get_json()['url'] == '/api/live-comps/assets/abc123.jpg'
    assert client.get('/api/live-comps/assets/abc123.jpg').data == b'asset-bytes'


def test_live_comp_copy_endpoint_increments_copy_count(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    csrf = client.get('/api/me').get_json()['csrf_token']

    first = client.post('/api/live-comps/s-01/copy', headers={'X-CSRF-Token': csrf})
    second = client.post('/api/live-comps/a-02/copy', headers={'X-CSRF-Token': csrf})

    assert first.status_code == 200
    assert first.get_json()['today_copy_count'] == 1
    assert first.get_json()['total_copy_count'] == 1
    assert second.status_code == 200
    assert second.get_json()['today_copy_count'] == 2
    assert second.get_json()['total_copy_count'] == 2


def test_live_comp_copy_deduplicates_same_ip_for_five_minute_bucket(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    csrf = client.get('/api/me').get_json()['csrf_token']
    headers = {'X-CSRF-Token': csrf, 'X-Forwarded-For': '8.8.8.8'}

    first = client.post('/api/live-comps/s-01/copy', headers=headers).get_json()
    second = client.post('/api/live-comps/s-01/copy', headers=headers).get_json()

    assert first['counted'] is True
    assert second['counted'] is False
    assert first['today_copy_count'] == second['today_copy_count'] == 1
    assert first['total_copy_count'] == second['total_copy_count'] == 1
    with client.application.app_context():
        rows = get_db().execute(
            'SELECT counted FROM live_comp_copy_events ORDER BY id'
        ).fetchall()
    assert [row['counted'] for row in rows] == [1]


def test_live_comp_copy_deduplicates_same_user_even_when_ip_changes(client):
    registration = register_user(client, username='live_copy_user', email='live-copy-user@example.com')
    assert registration.status_code == 201
    write_live_comps_seed(client, sample_live_comps_payload())
    csrf = client.get('/api/me').get_json()['csrf_token']
    first = client.post(
        '/api/live-comps/s-01/copy',
        headers={'X-CSRF-Token': csrf, 'X-Forwarded-For': '8.8.8.8'},
    ).get_json()
    second = client.post(
        '/api/live-comps/s-01/copy',
        headers={'X-CSRF-Token': csrf, 'X-Forwarded-For': '1.1.1.1'},
    ).get_json()

    assert first['counted'] is True
    assert second['counted'] is False


@pytest.mark.parametrize('source', ['home', 'detail'])
def test_live_comp_copy_records_raw_copy_action_with_season(client, source):
    write_live_comps_seed(client, sample_live_comps_payload())
    csrf = client.get('/api/me').get_json()['csrf_token']

    response = client.post(f'/api/live-comps/s-01/copy?season=s17-star-god&source={source}', headers={'X-CSRF-Token': csrf})

    assert response.status_code == 200
    with client.application.app_context():
        row = get_db().execute(
            'SELECT target_type, target_id, season_id, source_page, success, counted FROM copy_action_events'
        ).fetchone()
    assert dict(row) == {
        'target_type': 'live_comp',
        'target_id': 's-01',
        'season_id': 's17-star-god',
        'source_page': source,
        'success': 1,
        'counted': 1,
    }


def test_live_comp_copy_endpoint_resets_today_count_but_keeps_total_count(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    yesterday = (datetime.now() - timedelta(days=1)).strftime('%Y-%m-%d')
    with client.application.app_context():
        db = get_db()
        db.execute(
            '''INSERT INTO live_comp_global_stats (stats_key, total_copy_count, created_at, updated_at)
               VALUES ('global', 5, ?, ?)''',
            (f'{yesterday} 10:00:00', f'{yesterday} 10:00:00'),
        )
        db.execute(
            '''INSERT INTO live_comp_global_daily_stats (copy_date, copy_count, created_at, updated_at)
               VALUES (?, 5, ?, ?)''',
            (yesterday, f'{yesterday} 10:00:00', f'{yesterday} 10:00:00'),
        )
        db.commit()
    csrf = client.get('/api/me').get_json()['csrf_token']

    response = client.post('/api/live-comps/s-01/copy', headers={'X-CSRF-Token': csrf})

    assert response.status_code == 200
    assert response.get_json()['today_copy_count'] == 1
    assert response.get_json()['total_copy_count'] == 6


def test_live_comp_copy_endpoint_rejects_unknown_live_comp_id(client):
    write_live_comps_seed(client, sample_live_comps_payload())
    csrf = client.get('/api/me').get_json()['csrf_token']

    response = client.post('/api/live-comps/not-found/copy', headers={'X-CSRF-Token': csrf})

    assert response.status_code == 404
    assert response.get_json()['error'] == '实时阵容不存在'


def test_live_comp_copy_endpoint_rejects_live_comp_without_jcc_code(client):
    payload = sample_live_comps_payload()
    payload['tiers']['S'][0]['jccCode'] = ''
    write_live_comps_seed(client, payload)
    csrf = client.get('/api/me').get_json()['csrf_token']

    response = client.post('/api/live-comps/s-01/copy', headers={'X-CSRF-Token': csrf})

    assert response.status_code == 400
    assert response.get_json()['error'] == '当前阵容暂无可复制的阵容码'
