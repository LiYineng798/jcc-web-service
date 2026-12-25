import json

from db import get_db
from lineup_search_aliases import NAME_GROUPS
from settings_service import LINEUP_ALIASES_KEY
from test_admin import login_admin
from test_auth import register_user
from test_lineup_permissions import auth_headers, create_lineup


URL = '/api/admin/lineup-aliases'
EDIT = {'name': '卡莎', 'custom': ['虚空小卡'], 'version': 0}
KEY = '/api/lineups?q=虚空小卡&page=1'
SEASON = 's17-star-god'
OTHER = 's16-legends'


def group(payload, name):
    return next(g for g in payload['groups'] if g['name'] == name)


def test_access_and_csrf(client):
    assert client.get(URL).status_code == 401
    register_user(client)
    assert client.get(URL).status_code == 403
    assert client.put(URL, headers=auth_headers(client), json=EDIT).status_code == 403
    assert client.post(URL+'/preview', headers=auth_headers(client), json=EDIT).status_code == 403
    client.post('/api/logout')
    login_admin(client)
    assert client.put(URL, json=EDIT).status_code == 403
    assert client.post(URL+'/preview', json=EDIT).status_code == 403
    result = client.get(URL)
    assert result.cache_control.no_store and result.cache_control.private
    assert [(g['name'], *g['builtin']) for g in result.get_json()['groups']] == list(NAME_GROUPS)


def test_builtins_are_read_only_and_conflicting_names_are_rejected(client):
    headers = login_admin(client)
    for change in [{'custom': []}, {'custom': ['虚空之女']}, {'custom': ['ＫＡＩＳＡ']},
                   {'name': '女枪'}, {'custom': ['ＥＺ']}, {'custom': ['易']},
                   {'custom': ['雷']}, {'name': '大'}, {'custom': ['<script>']},
                   {'custom': ['xx', 'ＸＸ']}, {'custom': [1]}, {'custom': ['x' * 25]},
                   {'custom': ['zz'] * 25}, {'custom': '小卡'}, {'version': False},
                   {'disabled': ['虚空之女']}, {'action': 'delete'}, {'builtin': []}]:
        response = client.put(URL, json={**EDIT, **change}, headers=headers)
        assert response.status_code == 400, change
    assert client.get(URL).get_json()['version'] == 0
    assert client.put('/api/admin/settings', json={LINEUP_ALIASES_KEY: False}, headers=headers).status_code == 400
    assert client.put(URL, json={**EDIT, 'name': '霞'}, headers=headers).status_code == 200


def test_preview_live_cache_invalidation_recheck_and_audit(client, app):
    register_user(client)
    create_lineup(client, name='斗射卡莎', code='#ALIAS1')
    create_lineup(client, name='卡莎隐藏', code='#ALIAS2', status='hidden')
    create_lineup(client, name='虚空之女', code='#ALIAS3', season_id=OTHER)
    client.post('/api/logout')
    headers = login_admin(client)
    public = app.test_client()
    assert public.get(KEY).get_json()['total'] == 0
    preview = client.post(URL+'/preview', headers=headers, json={**EDIT, 'query': '虚空小卡'})
    assert preview.cache_control.no_store
    change = preview.get_json()
    assert (change['before'], change['after']) == (0, 2)
    assert set(change['added']) == {'斗射卡莎', '虚空之女'}
    assert client.get(URL).get_json()['version'] == 0
    assert public.get(KEY).get_json()['total'] == 0
    data = client.put(URL, headers=headers, json=EDIT).get_json()
    assert data['version'] == 1
    assert group(data, '卡莎') == {'name': '卡莎', 'builtin': ['虚空之女', 'kaisa'], 'custom': ['虚空小卡']}
    assert LINEUP_ALIASES_KEY not in client.get('/api/admin/settings').get_json()
    for term in ('虚空小卡', 'xukongxiaoka', 'xkxk', 'kaisa'):
        result = public.get(KEY.replace('虚空小卡', term)).get_json()
        assert result['total'] == 1
        assert result['items'][0]['name_matches'] == [[2, 4]]
    assert public.get('/api/lineups/search-seasons?q=虚空小卡&season='+SEASON).get_json() == {'seasons': [OTHER]}
    check = client.post('/api/admin/experience/search-review/check', headers=headers,
                        json={'query': '虚空小卡', 'season': SEASON, 'scope': 'regular'}).get_json()
    assert check['titles'] == ['斗射卡莎'] and check['other_seasons'] == {OTHER: 1}
    assert client.put(URL, headers=headers, json=EDIT).status_code == 409
    assert client.post(URL+'/preview', headers=headers, json=EDIT).status_code == 409
    assert client.put(URL, headers=headers, json={**EDIT, 'version': 1}).get_json()['version'] == 1
    update = {**EDIT, 'version': 1, 'custom': ['虚空大卡']}
    assert client.put(URL, headers=headers, json=update).get_json()['version'] == 2
    assert public.get(KEY).get_json()['total'] == 0
    assert public.get(KEY.replace('小卡', '大卡')).get_json()['total'] == 1
    cleared = client.put(URL, headers=headers, json={**EDIT, 'version': 2, 'custom': []}).get_json()
    assert group(cleared, '卡莎') == {'name': '卡莎', 'builtin': ['虚空之女', 'kaisa'], 'custom': []}
    assert public.get(KEY.replace('小卡', '大卡')).get_json()['total'] == 0
    assert public.get(KEY.replace('虚空小卡', '虚空之女')).get_json()['total'] == 1
    with app.app_context():
        db = get_db()
        logs = db.execute("SELECT * FROM audit_logs WHERE target_type='lineup_aliases' ORDER BY id").fetchall()
        assert len(logs) == 3 and logs[0]['target_key'] == '卡莎'
        assert json.loads(logs[1]['before_json'])['custom'] == ['虚空小卡']
        assert json.loads(logs[1]['after_json'])['custom'] == ['虚空大卡']
        assert db.execute('SELECT COUNT(*) AS n FROM search_events').fetchone()['n'] == 0


def test_custom_groups_are_bidirectional_and_cannot_be_reassigned(client):
    register_user(client)
    create_lineup(client, name='雷霆战队', code='#BOTH1')
    create_lineup(client, name='雷队', code='#BOTH2')
    client.post('/api/logout')
    headers = login_admin(client)
    body = {'name': '雷霆战队', 'custom': ['雷队', 'ＴＢ'], 'version': 0}
    assert client.put(URL, headers=headers, json=body).status_code == 200
    assert group(client.get(URL).get_json(), '雷霆战队') == {
        'name': '雷霆战队', 'builtin': [], 'custom': ['雷队', 'tb']}
    for term in ('雷队', '雷霆战队', 'TB'):
        assert len(client.get('/api/lineups?q='+term).get_json()) == 2
    for change in ({'name': '雷队'}, {'custom': ['雷霆战队']}, {'custom': ['TB']}):
        assert client.put(URL, headers=headers, json={**EDIT, 'version': 1, **change}).status_code == 400
