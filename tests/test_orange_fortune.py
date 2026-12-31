import json
import re
from collections import Counter

import pytest

from orange_fortune_service import CATALOG, card_guide, card_updates, catalog, parse_arguments, parse_catalog

PAGE = '/tools/orange-fortune'
UPDATES_PAGE = '/tools/time-card-updates'


def test_card_updates_use_the_dated_additions_and_complete_faces(client, app):
    with app.test_request_context(UPDATES_PAGE):
        updates = card_updates()
    assert updates['date'] == '2026-12-31'
    cards = {card['id']: card for card in updates['cards']}
    assert len(cards) == len(updates['cards']) == 20
    assert Counter(card['tier'] for card in cards.values()) == {5: 5, 4: 7, 3: 6, 2: 1, 1: 1}
    assert sum(bool(card['detail']) for card in cards.values()) == 13
    assert cards['7240101']['name'] == '经纪人' and cards['7240101']['rounds'] == ['2-5']
    assert cards['7220059']['tier_name'] == '勇士' and cards['7220059']['rounds'] == ['1-2']
    assert cards['7250073']['value'] == 4000 and '每回合因此至多获得2次刷新' in cards['7250073']['detail']
    for card in cards.values():
        assert card['framed'] and card['art_style']
        assert client.get(card['image_url']).mimetype == 'image/png'


def test_card_updates_navigation_and_server_rendered_selection(client):
    assert client.get('/').get_data(as_text=True).count(f'href="{UPDATES_PAGE}"') == 2
    assert UPDATES_PAGE in client.get('/sitemap.xml').get_data(as_text=True)
    page = client.get(UPDATES_PAGE + '?card=7240101')
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert '新增 20 张' in html and '黑玫瑰夜市' not in html
    assert html.count('class="update-row"') == html.count('class="update-detail"') == 20
    assert html.count('class="update-extra"') == 13
    assert '黑市】不属于商店' in html and 'client_equivalents' not in html
    visible, = (tag for tag in re.findall(r'<article [^>]+>', html) if ' hidden' not in tag)
    assert 'id="detail-7240101"' in visible
    invalid = client.get(UPDATES_PAGE, query_string={'card': '<script>bad</script>'}).get_data(as_text=True)
    assert '<script>bad</script>' not in invalid and invalid.count('aria-current="true"') == 1


def test_catalog_preserves_official_text_and_matches_local_art():
    source = json.loads(CATALOG.read_text(encoding='utf-8'))
    cards = catalog()['cards']
    assert len(cards) == len(source['data']) == 201
    assert Counter(c['tier'] for c in cards) == {1: 20, 2: 30, 3: 60, 4: 50, 5: 41}
    assert Counter(c['tier_name'] for c in cards) == {'基础': 20, '勇士': 30, '王者': 60, '史诗': 50, '传说': 41}
    assert all(c['energy'] == c['tier'] for c in cards)
    # Missing art is exactly what the archive recorded as failed; no other card's image stands in.
    assert {c['id'] for c in cards if c['image'] is None} == set(source['asset_failures'])
    assert all(failure['error'] == 'http_404' for failure in source['asset_failures'].values())
    for card in cards:
        assert card['source'] == source['data'][card['id']]
        assert card['description'] == source['data'][card['id']]['sDesc']
        if card['image']:
            assert (CATALOG.parents[2] / card['image']).is_file()
    hashes = [a['sha256'] for a in source['assets'].values() if a]
    assert len(hashes) == len(set(hashes))
    # Icon URL IDs must not be substituted for the downloaded card-ID filenames.
    card = next(c for c in cards if c['id'] == '7210024')
    assert card['source']['sIcon'].endswith('/7210025_icon.png')
    assert card['image'].endswith('/7210024.png')
    assert source['provenance']['card_url'].endswith('/16/18.18.1-S400001/card.js')


@pytest.mark.parametrize('tags,category_id,category', [
    ('0|1001', '1001', '经济'),
    ('0|1001|10000', '1001', '经济'),
    ('400001|1002', '1002', '弈子'),
    ('400001|1002|10016', '1002', '弈子'),
    ('0|1999|1001', '1999', '其他'),
    ('1003', '1003', '装备'),
    ('', '', '其他'),
])
def test_category_uses_second_tag_and_preserves_raw_tags(tags, category_id, category):
    payload = json.loads(CATALOG.read_text(encoding='utf-8'))
    payload['data'] = {'7210014': {**payload['data']['7210014'], 'sTags': tags}}
    card, = parse_catalog(payload)['cards']
    assert (card['category_id'], card['category']) == (category_id, category)
    assert card['source']['sTags'] == tags


def test_filters_combine_and_include_secondary_rounds():
    guide = card_guide('  黑玫瑰  ', '5', '1006', '1-3')
    assert guide['visible_ids'] == {'7250036'}
    assert not card_guide('黑玫瑰', '1')['visible_ids']
    card = next(c for c in catalog()['cards'] if c['id'] == '7250044')
    assert card['rounds'] == ['2-5', '4-3']
    assert card['id'] in card_guide(round_value='4-3')['visible_ids']
    assert len(card_guide(tier='999', category='unknown', round_value='x')['visible_ids']) == 201
    assert len(card_guide('x' * 1000)['query']) == 100
    assert parse_arguments('round=1-3^equipNum=2^equipnum=1') == {'round': '1-3', 'equipNum': '2', 'equipnum': '1'}


def test_guest_page_search_and_home_navigation(client):
    page = client.get(PAGE)
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert html.count('<article class="fortune-card has-face"') == 201
    assert '全部品阶 <small>201</small>' in html
    assert '全部星级' not in html and ' 星卡片' not in html and '纹章</option>' not in html and '羁绊</option>' in html
    for name in ('基础', '勇士', '王者', '史诗', '传说'):
        assert f'{name}卡片<em>' in html
    for text in ('稳定传送门', '波动传送门', '未知传送门', '≤ 8', '≤ 10', '≤ 15', '0 金橘币', '400 金橘币', '2,000 金橘币',
                 '不损失卡片', '随机损失两张卡片', '随机损失三张卡片'):
        assert text in html
    # 201 gallery faces plus the masthead fan (one complete face each for 王者, 史诗, 传说).
    assert html.count('class="fortune-fan-card"') == 3
    assert '黑玫瑰夜市' in html and html.count('fortune-card-frame is-official') == 201 + 3
    # Whole official faces: tier pips, the round chip and effect on the plinth, and the type seal.
    assert html.count('fortune-card-frame is-official is-face') == 201 + 3
    assert '<b class="fortune-face-round">1-4</b>获得4金币。</span>' in html
    assert html.count('class="fortune-face-seal" data-category="1001"') >= 1
    assert '<span class="fortune-face-pips" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>' in html
    filtered = client.get(PAGE, query_string={'q': '黑玫瑰', 'tier': '5'}).get_data(as_text=True)
    assert '找到 <strong>1</strong> 张卡片' in filtered
    assert 'noindex' in filtered
    malicious = client.get(PAGE, query_string={'q': '"><script>alert(1)</script>'}).get_data(as_text=True)
    assert '"><script>alert(1)</script>' not in malicious
    assert client.get('/').get_data(as_text=True).count(f'href="{PAGE}"') == 2
    assert PAGE in client.get('/sitemap.xml').get_data(as_text=True)
    assert client.get('/static/tools/orange-fortune/images/7250036.png').status_code == 200
