from decimal import Decimal
from pathlib import Path

from assets_version import asset_stamp
from s19_odds_service import odds_catalog
from test_admin import login_admin


def test_odds_catalog():
    data = odds_catalog()
    topics = {t['id']: t for t in data['topics']}
    assert len(topics) == len(data['topics']) == 24
    assert len(topics['ensemble']['tables'][0]['rows']) == 40
    assert topics['bit']['tables'][0]['rows'][-1] == ['1,000,000', [['英雄复制器', 9]]]
    assert sum(len(t['rows']) for t in topics['gloves']['tables'][1:]) == 172
    for table, weight in zip(topics['beat']['tables'], ('0.82', '0.18'), strict=True):
        for within, overall, _ in table['rows']:
            assert Decimal(within[:-1]) * Decimal(weight) == Decimal(overall[:-1])
    assert topics['warpath']['tables'][0]['rows'][0][1] == [['2星2费卡', 1]]
    root = Path(__file__).resolve().parents[1] / 'static/s19-odds'
    assert set(data['icons'].values()) == {p.name for p in root.glob('*.webp')}
    for key, topic in topics.items():
        for table in topic['tables']:
            totals = {}
            for row in table['rows']:
                assert len(row) == len(table['columns'])
                for col, value in zip(table['columns'], row):
                    if isinstance(value, list):
                        assert all(name and count >= 1 for name, count in value)
                    if col in ('概率', '档内概率'):
                        group = row[0] if key in ('true-damage', 'hyperpop', 'ladder') else ''
                        totals[group] = totals.get(group, 0) + Decimal(value.rstrip('%'))
            # The captured percentages are rounded independently.
            assert all(abs(total - 100) < Decimal('0.31') for total in totals.values()), key


def test_odds_asset_cache(client):
    for path in ('/static/s19-odds.js', '/static/s19-odds.css', '/static/s19-odds/glove-mask.svg'):
        assert client.get(f'{path}?v={asset_stamp()}').cache_control.max_age == 3600
        assert not client.get(path).cache_control.max_age
        assert not client.get(f'{path}?v=old').cache_control.max_age
    assert not client.get(f'/static/s19-odds/tables.json?v={asset_stamp()}').cache_control.max_age
    assert not client.get('/tools/s19-odds').cache_control.max_age


def test_public_odds_pages(client):
    path = '/tools/s19-odds'
    assert path in client.get('/').get_data(as_text=True)
    assert path in client.get('/sitemap.xml').get_data(as_text=True)
    assert '1,000,000' in client.get(path).get_data(as_text=True)
    for removed in ('unknown', 'shop', 'augments', 'orbs', 'basics'):
        assert client.get(path + '?topic=' + removed).status_code == 404
    for topic in odds_catalog()['topics']:
        response = client.get(path, query_string={'topic': topic['id']})
        assert response.status_code == 200
        assert f"<h2>{topic['name']}</h2>" in response.get_data(as_text=True)


def test_odds_preview_preserves_access_across_topics(client):
    path = '/tools/s19-odds'
    headers = login_admin(client)
    response = client.patch('/api/admin/toolbox/s19-odds', json={'status': 'disabled'}, headers=headers)
    assert response.status_code == 200
    assert client.get(path + '?topic=beat').status_code == 404
    preview = client.get(path + '?topic=beat&preview=1')
    assert preview.headers['X-Robots-Tag'] == 'noindex'
    assert 'topic=ensemble&amp;preview=1' in preview.get_data(as_text=True)
    client.post('/api/logout', headers=headers)
    assert client.get(path + '?topic=beat&preview=1').status_code == 404


def test_artwork_and_detail_cards(client):
    catalog = odds_catalog()
    root = Path(__file__).resolve().parents[1] / 'static/s19-odds'
    for filename in catalog['art'].values():
        assert (root / filename).is_file()
    for topic in catalog['topics']:
        if topic['group'] != '对局':
            assert topic['name'] in catalog['art']
            assert topic['name'] in topic['cards']
        for name in topic['cards']:
            assert name in catalog['art'] or name in catalog['icons']
    # Two identical two-star cards in one roll share a single icon with a quantity.
    roll = next(t for t in catalog['topics'] if t['id'] == 'roll')
    assert ['2星2费卡', 2] in roll['tables'][0]['rows'][0][-1]
    ensemble = next(t for t in catalog['topics'] if t['id'] == 'ensemble')
    costs = {catalog['details'][name]['cost'] for _, heroes in ensemble['tables'][0]['rows']
             for name, _ in heroes}
    assert costs == {1, 2, 3, 4, 5}
    page = client.get('/tools/s19-odds?topic=true-damage').get_data(as_text=True)
    assert 'data-card="真实伤害"' in page
    assert 'data-card="合奏"' not in page
    assert 'loading="lazy"' in page
    assert 'DataTFT / LittleBuddy' not in page
    assert '<use href="#reward-star"/>' in page
    assert 'rowspan="3"' in page and 'data-level="30"' in page
    assert '919246-skill.webp' in page and '240/360/545/925' in page
    forms = client.get('/tools/s19-odds?topic=seraphine').get_data(as_text=True)
    for form in ('独立音乐人', '明日新星', '超级巨星'):
        assert catalog['art'][form] in forms
    for card in catalog['details'].values():
        if card.get('recipe'):
            for part in card['recipe'].split(' + '):
                assert (root / catalog['icons'][part]).is_file()
        if 'portrait' in card:
            assert (root / 'art' / (card['portrait'] + '.webp')).is_file()
            assert (root / 'art' / (card['portrait'] + '-skill.webp')).is_file()
    assert 'class="sr-star">3星</span>5费卡' in page
    assert '无尽之刃' in page and '暴击率' in page
