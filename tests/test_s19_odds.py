import re
from decimal import Decimal
from pathlib import Path

from assets_version import asset_stamp
from s19_odds_service import _skill_scaling, _topic_cards, odds_catalog
from test_admin import login_admin


def test_odds_catalog():
    data = odds_catalog()
    topics = {t['id']: t for t in data['topics']}
    assert len(topics) == len(data['topics']) == 26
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


def test_ensemble_and_reunion_rewards():
    tables = {t['id']: t['tables'] for t in odds_catalog()['topics']}
    stages = tables['ensemble-rewards']
    assert [(t['title'], len(t['rows'])) for t in stages] == [
        ('阶段 1–2', 4), ('阶段 3', 5), ('阶段 4', 6), ('阶段 5+', 6),
    ]
    assert stages[0]['rows'][0] == ['40%', [['1费卡', 2]], '2']
    for stage in stages:
        for _, cards, value in stage['rows']:
            assert sum(int(name[0]) * count for name, count in cards) == int(value)
    show = tables['reunion-show']
    assert [(t['quality'], t['value'], len(t['rows'])) for t in show] == [
        ('白银', '10', 9), ('黄金', '16', 7),
    ]
    assert ['2星1费卡', 2] in show[1]['rows'][3][1]
    assert ['3星1费卡', 1] in show[1]['rows'][4][1]
    for table in stages + show:
        assert sum(Decimal(row[0][:-1]) for row in table['rows']) == 100


def test_jcc_reward_quantities_and_pack_outcomes():
    tables = {t['id']: t['tables'] for t in odds_catalog()['topics']}
    assert ['33.33%', [['6金币', 1]]] in tables['twisted-fate'][1]['rows']
    assert ['11.1%', [['光明版幸运装备宝箱', 1], ['8金币', 1], ['装备拆卸器', 1]]] in tables['chaos'][0]['rows']
    roll = dict(tables['small-roll'][0]['rows'])
    assert roll['2'] == [['8金币', 1]]
    assert roll['6'] == [['金铲铲', 1], ['散件', 1]]
    packs = tables['pack']
    assert [len(t['rows']) for t in packs] == [8, 10, 12]
    assert [t['rows'][0][0] for t in packs[:2]] == ['27%', '22%']
    for table in packs:
        outcomes = {frozenset(map(tuple, rewards)) for _, rewards in table['rows']}
        assert len(outcomes) == len(table['rows'])


def test_named_champion_stars_keep_details(client):
    for key, count, hero in [('true-damage', 6, '阿卡丽'), ('twisted-fate', 1, '格雷福斯'),
                             ('stars', 8, '妮蔻'), ('frontline', 7, '可酷伯')]:
        page = client.get('/tools/s19-odds', query_string={'topic': key}).get_data(as_text=True)
        assert f'class="sr-star">2星</span>{hero}' in page
        assert f'data-detail="{hero}"' in page and f'data-card="{hero}"' in page
        names = [name for name in odds_catalog()['stars'] if name[2:] in odds_catalog()['details']]
        assert sum(page.count(f'class="sr-star">2星</span>{name[2:]}') for name in names) == count
    ensemble = client.get('/tools/s19-odds?topic=ensemble').get_data(as_text=True)
    assert 'class="sr-star"' not in ensemble


def test_same_champion_can_have_multiple_stars_in_one_table():
    catalog = odds_catalog()
    labels = {'塔里克', '2星塔里克', '3星塔里克', '3星1费卡'}
    cards = _topic_cards(labels, catalog['details'], {s: int(s[0]) for s in labels if s[0].isdigit()})
    assert set(cards) == {'塔里克'}
    for tier, shield in enumerate(('275', '350', '500'), 1):
        (label, values), = cards['塔里克'][tier]
        assert ('gold', shield) in label
        assert [text for style, text in values if style == 'current'] == [shield]


def test_all_champion_skill_ranges_highlight_by_position():
    for name, card in odds_catalog()['details'].items():
        if not card.get('portrait'):
            continue
        for tier in (1, 2, 3):
            rows = _skill_scaling(card, tier)
            for (label, values), (base, original) in zip(rows, card['scaling'], strict=True):
                marked = ''.join(f'*{v}*' if style == 'current' else v for style, v in values)
                assert marked.replace('*', '') == ''.join(v for _, v in original)
                for series in re.findall(r'\[([^\]]+)\]', marked):
                    positions = [i for i, v in enumerate(series.split('/'), 1) if v.startswith('*')]
                    assert positions == [tier], (name, marked)
                if tier == 2 or '[' not in marked:
                    assert list(map(tuple, label)) == list(map(tuple, base)), name


def test_skill_formula_terms_follow_their_own_star_ranges():
    heroes = odds_catalog()['details']

    def numbers(name, tier, row):
        label, _ = _skill_scaling(heroes[name], tier)[row]
        return re.findall(r'\d+(?:\.\d+)?%?', ''.join(text for _, text in label))

    assert numbers('凯隐', 1, 1) == ['120', '105', '15']
    assert numbers('奥拉夫', 3, 0) == ['46', '1%', '25']
    assert numbers('永恩', 3, 0) == ['130.5']
    assert numbers('芮尔', 1, 2) == ['125', '80%', '80%', '120%']
    assert numbers('芮尔', 3, 2) == ['39000', '1500%', '1500%', '2000%']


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
    for slug in ('ensemble-rewards', 'reunion-show'):
        assert f'topic={slug}&amp;preview=1' in preview.get_data(as_text=True)
        assert client.get(f'{path}?topic={slug}').status_code == 404
        assert client.get(f'{path}?topic={slug}&preview=1').headers['X-Robots-Tag'] == 'noindex'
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
