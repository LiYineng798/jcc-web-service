"""Administrator-provisioned, scoped browser accounts."""
import json
import secrets
from datetime import datetime, timedelta, timezone
from werkzeug.security import generate_password_hash
from admin_lineup_service import bulk_import_lineups, preview_bulk_import_lineups
from audit import write_audit
from auth import USERNAME_RE
from db import db_kind, now_text
from db_adapter import insert_returning_id_sql, last_insert_id
from lineups_utils import season_choice_map


# The bulk importer only checks the share-code text; the game code itself is opaque here.
IMPORT_BATCH_CHECKS = ('目标赛季为公开普通赛季，且在本账号的导入授权内', '每批 1–50 行、不超过 20000 字符')
IMPORT_ROW_CHECKS = ('识别到「#名称#阵容码」格式', '名称非空且不超过 80 字', '阵容码只含字母和数字',
                     '本批内阵容码不重复', '站内没有相同阵容码')


def project_deck_report(db, data):
    """Allowlisted deck aggregates for AI accounts, retaining unknown collection values as null."""
    from deck_report_service import COLLECTED_KEYS

    summary_fields = COLLECTED_KEYS + (
        'deck_submissions_new', 'deck_submissions_resubmitted', 'deck_submitters',
        'deck_submissions_pending', 'deck_submissions_processing', 'deck_submissions_needs_info',
        'deck_submissions_published', 'deck_submissions_rejected', 'deck_submissions_duplicate',
        'deck_submissions_info_requested', 'deck_submissions_withdrawn', 'deck_submissions_decided',
        'deck_adoption_rate', 'deck_review_hours_avg', 'deck_review_hours_median', 'deck_effective_copies',
    )

    def numbers(source, keys):
        return {key: source[key] for key in keys if key in source and
                (source[key] is None or type(source[key]) in (int, float))}

    def scalars(source, keys):
        return {key: source[key] for key in keys if key in source and
                (source[key] is None or type(source[key]) in (str, int, float))}

    top = data.get('deck_top')
    rows = (top or [])[:10]
    ids = [row['deck_id'] for row in rows if type(row.get('deck_id')) is int]
    # Historical reports can outlive a moderation decision; never disclose a now-private deck's title.
    public_ids = {row['id'] for row in db.execute(
        f"SELECT id FROM orange_decks WHERE status = 'published' AND id IN ({','.join('?' for _ in ids)})", ids
    ).fetchall()} if ids else set()
    safe_top = [scalars(row, ('deck_id', 'title', 'credit', 'uploader', 'copy_actions', 'plan_copy_actions',
                             'lineup_copy_actions', 'effective_copies', 'copiers'))
                for row in rows if row.get('deck_id') in public_ids]
    for rank, row in enumerate(safe_top, 1):
        row['rank'] = rank
    coverage = data.get('deck_coverage')
    return {
        'summary': numbers(data.get('summary') or {}, summary_fields),
        'coverage': scalars(coverage, ('status', 'started_at', 'from')) if isinstance(coverage, dict) else None,
        'top': safe_top if isinstance(top, list) else None,
        'contributors': [scalars(row, ('user', 'submitted', 'new_submissions', 'resubmissions', 'published'))
                         for row in (data.get('deck_contributors') or [])[:10]],
        'snapshot': numbers(data['deck_snapshot'], ('public_decks', 'public_submitted_decks', 'pending', 'processing', 'needs_info'))
                    if isinstance(data.get('deck_snapshot'), dict) else None,
        'deltas': numbers(data.get('deltas') or {}, summary_fields),
        'previousDate': data.get('previous_date'),
    }


class AutomationError(ValueError):
    def __init__(self, message, status=400, code=None):
        self.code = code
        super().__init__(message)
        self.status = status


def utc_now():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def request_limited(db, account_id, write=False):
    """Atomic increment so concurrent clients cannot race the quota check."""
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    window = now.replace(minute=0) if write else now
    limit = 10 if write else 60
    row = db.execute('''
        INSERT INTO rate_limits (scope, key, window_start, attempts) VALUES (?, ?, ?, 1)
        ON CONFLICT (scope, key, window_start) DO UPDATE SET attempts=rate_limits.attempts+1
        WHERE rate_limits.attempts < ?
        RETURNING attempts
    ''', ('automation-write' if write else 'automation-read', str(account_id), window.isoformat(), limit)).fetchone()
    db.commit()
    return row is None



def session_account(db, user_id):
    row = db.execute("SELECT * FROM automation_accounts WHERE user_id=? AND deleted_at IS NULL", (user_id,)).fetchone()
    return dict(row) if row and row['expires_at'] > utc_now() else None


def live_upload_choices():
    from live_comps_helpers import empty_live_comps_manifest, manifest_path
    path = manifest_path()
    try:
        data = json.loads(path.read_text(encoding='utf8')) if path.exists() else empty_live_comps_manifest()
        return {s['id']: s.get('name') or s['id'] for s in data['seasons']
                if s['status'] in {'active', 'archived'}}
    except (OSError, TypeError, KeyError, ValueError):
        return {}


def live_grants(data, existing):
    access = data.get('live_comp_upload_access', existing.get('live_comp_upload_access', 'none'))
    seasons = data.get('live_comp_upload_seasons', existing.get('live_comp_upload_seasons', []))
    if access not in ('none', 'draft', 'publish'):
        raise AutomationError('实时阵容上传权限无效')
    if not isinstance(seasons, list) or len(seasons) > 30 or not all(isinstance(s, str) for s in seasons):
        raise AutomationError('请选择授权赛季')
    seasons = sorted(set(seasons)) if access != 'none' else []
    changed = (access, seasons) != (existing.get('live_comp_upload_access'), existing.get('live_comp_upload_seasons'))
    if access != 'none' and (not seasons or (changed and set(seasons) - live_upload_choices().keys())):
        raise AutomationError('请选择已开放的实时分类')
    return {'live_comp_upload_access': access, 'live_comp_upload_seasons': seasons}


def permissions(data, existing=None):
    existing = existing or {}
    access = data.get('patch_note_access', existing.get('patch_note_access', 'none'))
    if access not in ('none', 'draft', 'publish'):
        raise AutomationError('公告上传权限无效')
    result = {'patch_note_access': access, **live_grants(data, existing)}
    from orange_deck_service import deck_season_choices
    for flag, scope in (('can_import', 'allowed_seasons'), ('can_touch', 'touch_seasons'), ('can_upload_decks', 'deck_seasons')):
        enabled = data.get(flag, bool(existing.get(flag, False)))
        seasons = data.get(scope, existing.get(scope, []))
        if type(enabled) is not bool:
            raise AutomationError('操作权限必须为布尔值')
        if not isinstance(seasons, list) or len(seasons) > 30 or any(not isinstance(s, str) for s in seasons):
            raise AutomationError('请选择授权赛季')
        choices = deck_season_choices() if flag == 'can_upload_decks' else season_choice_map()
        # Existing grants can outlive visibility changes; unrelated edits must still work.
        changed = enabled != bool(existing.get(flag)) or sorted(set(seasons)) != sorted(existing.get(scope, []))
        if enabled and (not seasons or (changed and any(s not in choices for s in seasons))):
            raise AutomationError('开启操作权限必须选择有效的公开赛季')
        result[flag] = int(enabled)
        result[scope] = sorted(set(seasons)) if enabled else []
    return result


def expiry(data):
    days = data.get('expires_in_days', 30)
    if type(days) is not int or not 1 <= days <= 90:
        raise AutomationError('账号有效期须为 1–90 天')
    return (datetime.now(timezone.utc) + timedelta(days=days)).strftime('%Y-%m-%dT%H:%M:%SZ')


def password_hash(data):
    password = data.get('password')
    if not isinstance(password, str) or not 12 <= len(password) <= 128 or not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        raise AutomationError('密码须为 12–128 字符，包含字母和数字')
    return generate_password_hash(password)


def serialize_account(row):
    return {key: row[key] for key in ('user_id', 'username', 'nickname', 'status', 'expires_at', 'created_at', 'last_used_at', 'patch_note_access')} | {
        'live_comp_upload_access': row['live_comp_upload_access'],
        'live_comp_upload_seasons': json.loads(row['live_comp_upload_seasons_json']),
        'can_import': bool(row['can_import']), 'allowed_seasons': json.loads(row['allowed_seasons_json']),
        'can_touch': bool(row['can_touch']), 'touch_seasons': json.loads(row['touch_seasons_json']),
        'can_upload_decks': bool(row['can_upload_decks']), 'deck_seasons': json.loads(row['deck_seasons_json'])}


def list_accounts(db):
    rows = db.execute("SELECT a.*, u.username, u.nickname, u.status, u.created_at FROM automation_accounts a JOIN users u ON u.id=a.user_id WHERE a.deleted_at IS NULL ORDER BY a.user_id DESC").fetchall()
    return {'items': [serialize_account(row) for row in rows]}


def create_account(db, admin_id, data):
    if set(data) - {'username', 'nickname', 'password', 'can_import', 'allowed_seasons', 'can_touch', 'touch_seasons', 'can_upload_decks', 'deck_seasons', 'live_comp_upload_access', 'live_comp_upload_seasons', 'patch_note_access', 'expires_in_days'}:
        raise AutomationError('不支持的账号字段')
    username = str(data.get('username') or '').strip()
    nickname = str(data.get('nickname') or username).strip()
    if not USERNAME_RE.fullmatch(username) or not 1 <= len(nickname) <= 30:
        raise AutomationError('用户名和名称须为 1–30 字；用户名只允许中文、字母、数字、下划线')
    scopes, expires, hashed = permissions(data), expiry(data), password_hash(data)
    if db.execute('SELECT id FROM users WHERE username=?', (username,)).fetchone():
        raise AutomationError('用户名已存在')
    now = now_text()
    cursor = db.execute(insert_returning_id_sql("""
        INSERT INTO users (username,email,nickname,password_hash,role,status,created_at,updated_at)
        VALUES (?,?,?,?,'automation','active',?,?)
    """, db_kind()), (username, f'{secrets.token_hex(16)}@automation.invalid', nickname, hashed, now, now))
    user_id = last_insert_id(cursor, db_kind())
    db.execute("""INSERT INTO automation_accounts
        (user_id,expires_at,can_import,allowed_seasons_json,can_touch,touch_seasons_json,can_upload_decks,deck_seasons_json,patch_note_access,live_comp_upload_access,live_comp_upload_seasons_json,created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""", (user_id, expires, scopes['can_import'], json.dumps(scopes['allowed_seasons']),
                                  scopes['can_touch'], json.dumps(scopes['touch_seasons']),
                                  scopes['can_upload_decks'], json.dumps(scopes['deck_seasons']), scopes['patch_note_access'],
                                  scopes['live_comp_upload_access'], json.dumps(scopes['live_comp_upload_seasons']), admin_id))
    write_audit(admin_id, 'create_automation_account', 'user', user_id, after={**scopes, 'username': username, 'expires_at': expires})
    db.commit()
    return {'user_id': user_id, 'username': username, 'expires_at': expires}


def change_account(db, admin_id, user_id, data, action='update'):
    db.execute('UPDATE automation_accounts SET session_version=session_version WHERE user_id=?', (user_id,))
    row = db.execute('SELECT * FROM automation_accounts WHERE user_id=? AND deleted_at IS NULL', (user_id,)).fetchone()
    if not row:
        raise AutomationError('自动化账号不存在', 404)
    if action == 'delete':
        db.execute("UPDATE users SET status='disabled',updated_at=? WHERE id=?", (now_text(), user_id))
        db.execute('UPDATE automation_accounts SET deleted_at=?,session_version=session_version+1 WHERE user_id=?', (utc_now(), user_id))
    else:
        if set(data) - {'status', 'password', 'expires_in_days', 'can_import', 'allowed_seasons', 'can_touch', 'touch_seasons', 'can_upload_decks', 'deck_seasons', 'live_comp_upload_access', 'live_comp_upload_seasons', 'patch_note_access'}:
            raise AutomationError('不支持的账号字段')
        previous_live = {'live_comp_upload_access': row['live_comp_upload_access'],
                         'live_comp_upload_seasons': json.loads(row['live_comp_upload_seasons_json'])}
        scopes = permissions(data, {**previous_live, 'patch_note_access': row['patch_note_access'], 'can_import': row['can_import'], 'allowed_seasons': json.loads(row['allowed_seasons_json']),
                                    'can_touch': row['can_touch'], 'touch_seasons': json.loads(row['touch_seasons_json']),
                                    'can_upload_decks': row['can_upload_decks'], 'deck_seasons': json.loads(row['deck_seasons_json'])})
        db.execute('UPDATE automation_accounts SET can_import=?,allowed_seasons_json=?,can_touch=?,touch_seasons_json=?,can_upload_decks=?,deck_seasons_json=?,patch_note_access=? WHERE user_id=?',
                   (scopes['can_import'], json.dumps(scopes['allowed_seasons']), scopes['can_touch'], json.dumps(scopes['touch_seasons']),
                    scopes['can_upload_decks'], json.dumps(scopes['deck_seasons']), scopes['patch_note_access'], user_id))
        live_changed = any(scopes[key] != value for key, value in previous_live.items())
        db.execute('''UPDATE automation_accounts SET live_comp_upload_access=?,live_comp_upload_seasons_json=?,
                      live_comp_grant_version=live_comp_grant_version+? WHERE user_id=?''',
                   (scopes['live_comp_upload_access'], json.dumps(scopes['live_comp_upload_seasons']),
                    int(live_changed or 'password' in data), user_id))
        if 'expires_in_days' in data:
            db.execute('UPDATE automation_accounts SET expires_at=? WHERE user_id=?', (expiry(data), user_id))
        if 'password' in data:
            db.execute('UPDATE users SET password_hash=?,updated_at=? WHERE id=?', (password_hash(data), now_text(), user_id))
        if 'status' in data:
            if data['status'] not in ('active', 'disabled'):
                raise AutomationError('状态无效')
            db.execute('UPDATE users SET status=?,updated_at=? WHERE id=?', (data['status'], now_text(), user_id))
            db.execute('UPDATE automation_accounts SET session_version=session_version+1 WHERE user_id=?', (user_id,))
    write_audit(admin_id, f'{action}_automation_account', 'user', user_id,
                before={'live_comp_upload_access': row['live_comp_upload_access'],
                        'live_comp_upload_seasons': json.loads(row['live_comp_upload_seasons_json'])},
                after={k: v for k, v in data.items() if k != 'password'} | ({'password_reset': True} if 'password' in data else {}))
    db.commit()
    return {'ok': True}


def require_scope(account, flag, scope, season):
    if not account[flag] or season not in json.loads(account[scope]) or season not in season_choice_map():
        raise AutomationError('该操作或赛季未获得授权', 403)


def lock_account(db, account):
    # Serialize writes with permission changes and concurrent imports by this account.
    db.execute('UPDATE automation_accounts SET session_version=session_version WHERE user_id=?', (account['user_id'],))
    fresh = session_account(db, account['user_id'])
    user = db.execute('SELECT role,status FROM users WHERE id=?', (account['user_id'],)).fetchone()
    if not fresh or user['role'] != 'automation' or user['status'] != 'active' or fresh['session_version'] != account['session_version']:
        raise AutomationError('账号权限已变更，请重新登录', 401, 'session_invalid')
    return fresh


def require_deck_scope(account, season_id):
    from orange_deck_service import deck_season_choices
    if not account['can_upload_decks'] or season_id not in json.loads(account['deck_seasons_json']) or season_id not in deck_season_choices():
        raise AutomationError('该卡组赛季未获得上传授权或已停止开放', 403)


def upload_patch_note(db, account, data):
    from patch_note_service import create_patch_note

    access = lock_account(db, account)['patch_note_access']
    if access not in ('draft', 'publish'):
        raise AutomationError('没有公告上传权限', 403)
    fields = {'title', 'version', 'source_url', 'summary_markdown', 'original_text', 'status', 'published_at'}
    if set(data) - fields or any(not isinstance(value, str) for value in data.values()):
        raise AutomationError('只能提交新公告的文本字段')
    status = data.get('status', 'draft')
    if status not in ('draft', 'published'):
        raise AutomationError('请选择草稿或发布')
    if status == 'published' and access != 'publish':
        raise AutomationError('该账号仅可保存草稿', 403)
    # The shared service audits the authenticated actor and commits the locked transaction.
    note, error, code = create_patch_note(account['user_id'], data)
    if error:
        raise AutomationError(error, code)
    return note


def upload_deck(db, account, data):
    from orange_deck_service import DeckError, create_deck
    account = lock_account(db, account)
    require_deck_scope(account, data.get('season_id'))
    if set(data) - {'season_id', 'action', 'name', 'cards', 'portal', 'plan_code', 'lineup_code', 'note', 'key_rounds', 'alternatives', 'formation'}:
        raise AutomationError('只能上传新卡组，不能指定作者、审核状态或推荐设置')
    if data.get('action') != 'publish':
        raise AutomationError('此工作台只允许发布新卡组')
    user = db.execute('SELECT * FROM users WHERE id=?', (account['user_id'],)).fetchone()
    try:
        deck = create_deck(user, data, commit=False)
    except DeckError as error:
        raise AutomationError(str(error), error.status)
    write_audit(user['id'], 'automation_upload_deck', 'orange_deck', deck['id'],
                after={'season_id': deck['season_id'], 'name': deck['name'], 'status': deck['status']})
    db.commit()
    return deck


def import_lineups(db, account, data, preview=False):
    account = lock_account(db, account)
    require_scope(account, 'can_import', 'allowed_seasons_json', data.get('season_id'))
    if set(data) - {'season_id', 'raw_text'}:
        raise AutomationError('只能导入普通赛季阵容，不能指定作者、状态或榜单内容')
    raw = data.get('raw_text')
    if not isinstance(raw, str) or len(raw) > 20000 or not 1 <= len([s for s in raw.splitlines() if s.strip()]) <= 50:
        raise AutomationError('每批限 1–50 行、最多 20000 字符')
    if preview:
        result, error, status = preview_bulk_import_lineups(db, data)
    else:
        result, error, status = bulk_import_lineups(db, account['user_id'], data)
    if error:
        raise AutomationError(error, status)
    uploader = db.execute('SELECT username, nickname FROM users WHERE id=?', (account['user_id'],)).fetchone()
    season = season_choice_map()[result['season_id']]
    return result | {
        'target': {
            'season_id': result['season_id'], 'season_name': season.get('name') or result['season_id'],
            'uploader': f"{uploader['nickname'] or uploader['username']} (@{uploader['username']})",
            'publish_status': 'normal', 'publish_status_label': '公开：导入后立即出现在前台普通阵容列表',
        },
        'validation': {
            'scope': 'format', 'content_parsed': False,
            'summary': '格式校验通过，未解析阵容内容（英雄、装备、站位未验证）',
            'batch_checks': list(IMPORT_BATCH_CHECKS), 'row_checks': list(IMPORT_ROW_CHECKS),
        },
    }
