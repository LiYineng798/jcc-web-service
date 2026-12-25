from datetime import date, timedelta

import pytest

from db import get_db
from test_admin import login_admin
from test_auth import register_user
from test_lineup_permissions import auth_headers, create_lineup


URL = '/api/admin/experience/search-review'
SEASON = 's17-star-god'
OTHER = 's16-legends'
FIRST = '2026-01-02'
PERIOD = {'start': FIRST, 'end': FIRST}


def event(db, visitor, query='新外号', count=0, *, season=SEASON, sort='latest', device='mobile',
          time='12:00:00', day=FIRST, user=None):
    db.execute('''INSERT INTO search_events(event_id,visitor_key,query,season_id,sort_key,
                  result_count,device_type,created_at,user_id) VALUES(?,?,?,?,?,?,?,?,?)''',
               (f'{visitor}-{query}-{day}-{time}-{sort}-{season}-{device}', f'private-{visitor}',
                query, season, sort, count, device, f'{day} {time}', user))


def review(client, **kwargs):
    result = client.get(URL, query_string={**PERIOD, **kwargs})
    assert result.status_code == 200
    assert result.headers['Cache-Control'] == 'private, no-store'
    assert 'private-' not in result.get_data(as_text=True)
    return result.get_json()


def test_review_requires_admin_and_valid_inputs(client):
    assert client.get(URL).status_code == 401
    register_user(client)
    assert client.get(URL).status_code == 403
    assert client.post(URL+'/check', headers=auth_headers(client), json={}).status_code == 403
    client.post('/api/logout')
    headers = login_admin(client)
    for params in ({'device': 'any'}, {'scope': 'favorites'}, {'days': '90'}, {'start': 'invalid'},
                   {'start': '2000-01-01', 'end': '2000-05-01'}):
        assert client.get(URL, query_string=params).status_code == 400
    assert client.post(URL+'/check', json={}).status_code == 403
    assert client.post(URL+'/check', headers=headers, json={'query': 'abc'}).status_code == 400
    assert review(client)['items'] == []


def test_review_full_days_filters_and_anonymous_aggregates(client, app):
    login_admin(client)
    yesterday = date.today() - timedelta(days=1)
    app.config['SEARCH_REVIEW_START_DATE'] = (yesterday - timedelta(days=2)).isoformat()
    data = client.get(URL).get_json()
    assert data['start'] == app.config['SEARCH_REVIEW_START_DATE']
    assert data['end'] == yesterday.isoformat()
    with app.app_context():
        db = get_db()
        admin = db.execute("SELECT id FROM users WHERE role='admin'").fetchone()['id']
        for i in range(5):
            event(db, i, count=int(i >= 3), sort='hot' if i == 0 else 'latest')
            event(db, i, sort='ss', time='00:00:00')
            event(db, i, season=OTHER, device='desktop', time='23:59:59')
            event(db, i, '明天', day='2026-01-03', time='00:00:00')
            event(db, i, '管理员', user=admin)
        for i in range(8):
            event(db, i % 2, '只有两人', time=f'13:00:0{i}')
            event(db, i, '不到六成', count=i % 2)
        db.commit()
    data = review(client)
    overview = client.get('/api/admin/experience', query_string=PERIOD).get_json()['summary']
    assert data['summary']['searches'] == overview['searches'] == 31
    assert data['summary']['visitors'] == overview['search_visitors'] == 8
    assert data['summary']['zero_results'] == overview['zero_results']
    assert [row['affected'] for row in data['items']] == [5, 5, 3]
    assert data['items'][-1]['zero_pct'] == 60
    assert [r['scope'] for r in review(client, season=SEASON, device='mobile')['items']] == ['ss', 'regular']
    assert review(client, season=SEASON, scope='latest')['items'] == []
    assert review(client, scope='ss')['summary']['searches'] == 5
    assert review(client, scope='regular')['summary']['searches'] == 26
    assert review(client, device='desktop')['summary']['visitors'] == 5


@pytest.mark.parametrize('case', ['valid', 'tie', 'too_late', 'other_season', 'between', 'ss',
                                  'device', 'one_visitor', 'sensitive', 'different_sort'])
def test_only_immediate_followups_by_three_visitors(client, app, case):
    login_admin(client)
    with app.app_context():
        db = get_db()
        for i in range(5):
            visitor = i if case != 'one_visitor' else (0 if i < 3 else i)
            hour = 10 + i
            event(db, visitor, time=f'{hour}:00:00')
            if i >= 3:
                continue
            if case == 'between':
                event(db, visitor, '别的赛季', season=OTHER, time=f'{hour}:01:00')
            minutes = {'too_late': '03:01', 'tie': '00:00'}.get(case, '03:00')
            event(db, visitor, '邮件@example.invalid' if case == 'sensitive' else '卡莎', 2,
                  season=OTHER if case == 'other_season' else SEASON,
                  sort={'ss': 'ss', 'different_sort': 'hot'}.get(case, 'latest'),
                  device='desktop' if case == 'device' else 'mobile', time=f'{hour}:{minutes}')
        db.commit()
    term = review(client, device='mobile')['items'][0].get('followup')
    expected = {'query': '卡莎', 'visitors': 3} if case in ('tie', 'valid', 'different_sort') else None
    assert term == expected
    if case == 'different_sort':
        assert 'followup' not in review(client, scope='latest')['items'][0]
    app.config['SEARCH_REVIEW_FOLLOWUPS'] = False
    assert 'followup' not in review(client)['items'][0]


def test_sensitive_terms_removed_before_limit_and_result_order(client, app):
    login_admin(client)
    with app.app_context():
        db = get_db()
        for query in ('１３８ ００００ １２３４', 'name@example.invalid', '#ACode123456789', '192.0.2.10'):
            for i in range(30):
                event(db, i, query)
        for index in range(22):
            for i in range(5 + index):
                event(db, i, f'阵容{index}')
        db.commit()
    rows = review(client)['items']
    assert len(rows) == 20
    assert [row['query'] for row in rows] == [f'阵容{i}' for i in range(21, 1, -1)]


def test_recheck_uses_public_titles_only_and_never_records_a_search(client, app):
    register_user(client)
    create_lineup(client, name='神域女枪', code='#RECHECK1')
    create_lineup(client, name='好运姐', code='#RECHECK2', season_id=OTHER)
    create_lineup(client, name='女枪隐藏', code='#RECHECK3', status='hidden')
    create_lineup(client, name='女枪删除', code='#RECHECK4')
    with app.app_context():
        db = get_db()
        db.execute("UPDATE lineups SET status='deleted' WHERE code='#RECHECK4'")
        db.execute("UPDATE lineups SET admin_like_adjustment=100 WHERE code='#RECHECK1'")
        db.commit()
    client.post('/api/logout')
    headers = login_admin(client)
    result = client.post(URL+'/check', headers=headers, json={'query': 'nvq', 'season': SEASON, 'scope': 'ss'})
    assert result.headers['Cache-Control'] == 'private, no-store'
    assert result.get_json() == {'total': 1, 'ss': 1, 'titles': ['神域女枪'], 'other_seasons': {OTHER: 1}}
    assert review(client)['summary']['searches'] == 0


@pytest.mark.parametrize('days', [7, 30])
def test_comparison_excludes_change_day_and_uses_the_same_scope(client, app, days):
    headers = login_admin(client)
    change = date(2025, 3, 3)
    with app.app_context():
        db = get_db()
        for delta in [-days - 1, -days, -1, 0, 1, days, days + 1]:
            day = (change + timedelta(days=delta)).isoformat()
            event(db, 1, day=day, count=int(delta > 0))
            event(db, 1, day=day, sort='ss')
            event(db, 2, day=day, season=OTHER)
            event(db, 3, day=day, device='tablet')
            event(db, 4, '其他', day=day)
        db.commit()
    body = {'season': SEASON, 'scope': 'regular', 'query': '新外号',
            'device': 'mobile', 'change': change.isoformat(), 'days': days}
    response = client.post(URL+'/compare', json=body, headers=headers)
    assert response.cache_control.no_store
    data = response.get_json()
    assert data['before']['searches'] == data['after']['searches'] == 2
    assert data['before']['zero_results'] == 2 and data['before']['affected'] == 1
    assert data['after']['zero_results'] == data['after']['affected'] == 0
    for params in ({'days': 90}, {'change': date.today().isoformat()}, {'device': 'bad'}, {'query': ''}):
        assert client.post(URL+'/compare', json={**body, **params}, headers=headers).status_code == 400
