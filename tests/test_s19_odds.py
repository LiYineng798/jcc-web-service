from decimal import Decimal
from pathlib import Path

from s19_odds_service import odds_catalog
from test_admin import login_admin


def test_odds_catalog():
    data = odds_catalog()
    topics = {t['id']: t for t in data['topics']}
    assert len(topics) == len(data['topics']) == 28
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


def test_public_odds_pages(client):
    path = '/tools/s19-odds'
    assert path in client.get('/').get_data(as_text=True)
    assert path in client.get('/sitemap.xml').get_data(as_text=True)
    assert '1,000,000' in client.get(path).get_data(as_text=True)
    assert client.get(path + '?topic=unknown').status_code == 404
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
