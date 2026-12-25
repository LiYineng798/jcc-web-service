import pytest

from db import get_db
from lineup_search_aliases import NAME_GROUPS
from lineup_search_service import LineupSearch
from test_auth import register_user
from test_lineup_permissions import auth_headers, create_lineup


@pytest.mark.parametrize(('query', 'title'), [
    ('女枪', '神域厄运小姐'), ('厄运小姐', '神域女枪'), ('好运姐', '女枪'),
    ('小炮', '摇滚崔丝塔娜'), ('剑圣', '易'), ('黛安娜', '飞雷神皎月'),
    ('龙王', '暗星奥瑞利安 · 索尔'), ('ＥＺ', '斗虫伊泽瑞尔'), ('伊泽瑞尔', '斗士ez'),
    ('九五', '新星95'), ('95', '新星九五'), ('jiu wu', '观星95'), ('nvqiang95', '好运姐九五'),
    ('AnXingKaSha', '【暗星卡莎】'), ('jiao yue', '幻灵黛安娜'),
    ('NVQIANG', '厄运小姐'), ('nüqiang', '女枪'), ('shenyunvqiang', '神域厄运小姐'),
    ('nq', '男枪'), ('nq', '厄运小姐'), ('jks', '贾克斯'), ('JKS', '金克丝'),
    ('xx95', '新星九五'), ('暗星 lw', '暗星龙王'), ('暗星longwang', '暗星龙王'),
    ('卡莎 暗星', '暗星旅人卡莎'),
    ('提百万', '重装提莫'), ('teemo', '重装提莫'), ('千钰', '盗宗千珏'),
    ('逆羽', '观星霞'), ('时间刺客', '艾克'), ('akl', '阿卡丽（K/DA）'),
    ('rakan', '霞洛'), ('影流之主', '新星劫95'),
])
def test_title_matches(query, title):
    assert LineupSearch(query).score(title) > 0


@pytest.mark.parametrize(('query', 'title'), [
    ('女枪', '男枪'), ('ax', '贾克斯'), ('jie', '女枪'), ('an', '闪电'),
    ('k', '卡莎'), ('剑圣', '容易上手'), ('九五', '1995年'), ('卡莎 暗星', '暗星龙王'),
    ('%', '全部阵容'), ('_', '全部阵容'),
    ('rakan', '俄洛伊'), ('慎', '内瑟斯'), ('劫', '巴德'),
])
def test_unrelated_fragments_and_sql_wildcards_do_not_match(query, title):
    assert LineupSearch(query).score(title) == 0


def test_aliases_round_trip_to_one_group():
    spellings = [name for group in NAME_GROUPS for name in group]
    assert len(spellings) == len(set(spellings))
    for name, *aliases in NAME_GROUPS:
        for alias in aliases:
            assert LineupSearch(alias).score(name) > 0, (name, alias)
            assert LineupSearch(name).score(alias) > 0, (alias, name)


def test_prefer_direct_pinyin_and_complete_champion_initials():
    assert LineupSearch('nvqiang').score('女枪') > LineupSearch('nvqiang').score('厄运小姐')
    assert LineupSearch('ks').score('暗星卡莎') > LineupSearch('ks').score('贾克斯')


def test_relevance_before_pagination_and_tab_ranking(client, app):
    register_user(client)
    titles = ['女枪', '厄运小姐', '女枪甲', '女枪乙', '神域女枪', '神域厄运小姐']
    for index, name in enumerate(titles):
        assert create_lineup(client, name=name, code=f'#SEARCH{index}').status_code == 201
    with app.app_context():
        db = get_db()
        db.execute("UPDATE lineups SET admin_like_adjustment = 100 WHERE name = '神域厄运小姐'")
        db.execute("UPDATE lineups SET admin_like_adjustment = 10 WHERE name = '女枪甲'")
        db.commit()

    def names(**params):
        data = client.get('/api/lineups', query_string={'q': '女枪', **params}).get_json()
        if 'page' in params:
            assert (data['total'], data['total_pages']) == (6, 2)
            data = data['items']
        return [item['name'] for item in data]

    assert names(page=1, page_size=3) == ['女枪', '厄运小姐', '女枪乙']
    assert names(page=2, page_size=3) == ['女枪甲', '神域女枪', '神域厄运小姐']
    for sort in ('hot', 'rising', 'recommended'):
        assert names(sort=sort) == titles
    assert names(sort='ss') == ['神域厄运小姐']


def test_search_respects_visibility_season_favorites_and_edits(client):
    register_user(client)
    public = create_lineup(client, name='神域女枪', code='#VISIBLE1').get_json()
    create_lineup(client, name='厄运小姐', code='#PRIVATE1', status='hidden')
    create_lineup(client, name='好运姐', code='#SEASON22', season_id='s16-legends')

    def results(**params):
        payload = client.get('/api/lineups', query_string={'q': 'nvqiang', 'page': 1, **params}).get_json()
        return [item['name'] for item in payload['items']]

    assert set(results()) == {'厄运小姐', '神域女枪'}
    assert set(results(view='mine')) == {'厄运小姐', '神域女枪', '好运姐'}
    assert results(view='favorites') == []
    endpoint = f"/api/lineups/{public['id']}"
    assert client.post(endpoint + '/favorite', headers=auth_headers(client)).status_code == 200
    assert results(view='favorites') == ['神域女枪']
    assert client.put(endpoint, headers=auth_headers(client), json={
        'name': '暗星龙王', 'code': '#VISIBLE1', 'version': public['version'],
    }).status_code == 200
    assert results(view='favorites') == []
    assert results() == ['厄运小姐']
    client.post('/api/logout')
    assert results() == []
    assert results(season='s16-legends') == ['好运姐']
    assert results(q='axlw') == ['暗星龙王']


def test_signed_event_uses_submitted_spelling_and_total_not_page_length(client, app):
    register_user(client)
    for index, name in enumerate(['女枪', '好运姐', '神域厄运小姐', '男枪']):
        create_lineup(client, name=name, code=f'#RECEIPT{index}')
    result = client.get('/api/lineups', query_string={
        'q': '  NV   Qiang ', 'page': 1, 'page_size': 1, 'season': 's17-star-god',
    }).get_json()
    assert len(result['items']) == 1 and result['total'] == 3
    event = {'receipt': result['search_receipt'], 'event_id': 'f' * 32}
    assert client.post('/api/search-events', json=event, headers=auth_headers(client)).status_code == 204
    with app.app_context():
        row = get_db().execute('SELECT query, result_count FROM search_events').fetchone()
        assert (row['query'], row['result_count']) == ('nv qiang', 3)
