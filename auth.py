import re
import secrets
import hmac

from flask import Blueprint, current_app, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from avatar_service import avatar_color, avatar_config, random_avatar_config, COLOR_RE, AVATAR_PRESETS, AVATAR_EXPRESSIONS
from analytics import record_growth_event
from captcha import is_captcha_verified, lookup_answer_for_tests, verify_captcha_answer
from db import db_kind, get_db, now_text
from db_adapter import insert_returning_id_sql, last_insert_id
from rate_limit import hit_limit
from password_reset_service import confirm_reset, request_reset

auth_bp = Blueprint('auth', __name__)

USERNAME_RE = re.compile(r'^[A-Za-z0-9_\u4e00-\u9fff]{1,30}$')
EMAIL_RE = re.compile(r'^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,20}$')


def get_client_ip():
    forwarded = request.headers.get('X-Forwarded-For', '')
    if forwarded:
        return forwarded.split(',')[0].strip()
    return request.remote_addr or '0.0.0.0'


def current_user():
    user_id = session.get('user_id')
    if not user_id:
        return None
    cached = g.get('_current_user_cache')
    if cached is not None and cached[0] == user_id:
        return cached[1]
    row = get_db().execute(
        'SELECT id, username, email, nickname, avatar_color, avatar_preset, avatar_expression, role, status, created_at, updated_at, last_login_at, password_hash FROM users WHERE id = ?',
        (user_id,),
    ).fetchone()
    if row is None or row['status'] != 'active' or not hmac.compare_digest(
        str(session.get('auth_stamp', '')), _auth_stamp(row)
    ):
        if row is not None and row['status'] != 'active':
            g._auth_disabled = True
        session.clear()
        g.pop('_current_user_cache', None)
        return None
    if row['role'] == 'automation':
        from automation_service import session_account
        account = session_account(get_db(), user_id)
        if not account or session.get('automation_version') != account['session_version']:
            session.clear()
            return None
    g._current_user_cache = (user_id, row)
    return row


def _auth_stamp(user):
    # Bind the signed session to current credentials without exposing the hash.
    return hmac.new(str(current_app.secret_key).encode(),
                    f"{user['id']}:{user['password_hash']}".encode(), 'sha256').hexdigest()


def start_user_session(user):
    session.clear()
    g.pop('_current_user_cache', None)
    session['user_id'] = user['id']
    session['auth_stamp'] = _auth_stamp(user)
    if user['role'] == 'automation':
        from automation_service import session_account
        account = session_account(get_db(), user['id'])
        session['automation_version'] = account['session_version'] if account else None
    session.permanent = True
    csrf_token()


def csrf_token():
    token = session.get('csrf_token')
    if not token:
        token = secrets.token_urlsafe(32)
        session['csrf_token'] = token
    return token


def require_csrf():
    # Scoped staff accounts cannot bypass their workspace through ordinary-user writes.
    if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
        user = current_user()
        allowed = {'auth.login', 'auth.logout', 'automation.import_preview', 'automation.import_commit', 'automation.touch',
                   'automation.live_upload_preview', 'automation.live_upload_start',
                   'automation.avatar', 'automation.deck_upload', 'automation.patch_note_upload'}
        if user and user['role'] == 'automation' and request.endpoint not in allowed:
            return jsonify({'error': '此账号仅可在授权工作台内操作'}), 403
    if request.method in {'POST', 'PUT', 'PATCH', 'DELETE'} and request.endpoint not in {
        'auth.login', 'auth.register', 'auth.logout', 'auth.password_reset_request', 'auth.password_reset_confirm', 'captcha.captcha_verify'
    }:
        if request.headers.get('X-CSRF-Token') != session.get('csrf_token'):
            return jsonify({'error': 'CSRF 校验失败', 'error_code': 'csrf_failed'}), 403
    return None


def login_required():
    user = current_user()
    if g.get('_auth_disabled'):
        return None, (jsonify({'error': '账号已禁用'}), 403)
    if user is None:
        return None, (jsonify({'error': '请先登录'}), 401)
    if user['status'] != 'active':
        return None, (jsonify({'error': '账号已禁用'}), 403)
    return user, None


def admin_required():
    user, error = login_required()
    if error:
        return None, error
    if user['role'] != 'admin':
        return None, (jsonify({'error': '需要管理员权限'}), 403)
    return user, None


def public_user_payload(user):
    if not user:
        return None
    return {
        'id': user['id'],
        'username': user['username'],
        'nickname': user['nickname'],
        'avatar_color': avatar_color(user),
        'avatar_config': avatar_config(user),
        'role': user['role'],
    }


def validate_password(password):
    password = str(password or '')
    return len(password) > 5 and any(ch.isalpha() for ch in password) and any(ch.isdigit() for ch in password)


def validate_register_payload(data):
    username = str(data.get('username', '')).strip()
    email = str(data.get('email', '')).strip().lower()
    nickname = str(data.get('nickname') or username).strip()
    password = str(data.get('password', ''))
    if not USERNAME_RE.match(username):
        return None, '用户名需为 1-30 位中文、字母、数字或下划线'
    if not EMAIL_RE.match(email):
        return None, '请输入正确邮箱'
    if not nickname or len(nickname) > 30:
        return None, '昵称需为 1-30 位'
    if not validate_password(password):
        return None, '密码需大于5位且包含字母和数字'
    return {'username': username, 'email': email, 'nickname': nickname, 'password': password}, None


def _remove_admin_analytics_traces(db, user_id, visitor_token):
    today = now_text()[:10]
    db.execute('DELETE FROM growth_events WHERE user_id = ?', (user_id,))
    if visitor_token:
        db.execute(
            'DELETE FROM growth_events WHERE visitor_token = ? AND user_id IS NULL AND substr(created_at, 1, 10) = ?',
            (visitor_token, today),
        )
        db.execute(
            'DELETE FROM visit_events WHERE visitor_token = ? AND user_id IS NULL AND visit_date = ?',
            (visitor_token, today),
        )
    db.execute(
        'DELETE FROM visit_events WHERE user_id = ? AND visit_date = ?',
        (user_id, today),
    )
    db.commit()


@auth_bp.before_app_request
def csrf_guard():
    return require_csrf()


@auth_bp.get('/api/me')
def me():
    return jsonify({'user': public_user_payload(current_user()), 'csrf_token': csrf_token()})


@auth_bp.post('/api/register')
def register():
    from visits import ensure_visitor_token, maybe_set_visitor_cookie

    data = request.get_json(silent=True) or {}
    ip = get_client_ip()
    if hit_limit('register', ip, 5, 60):
        return jsonify({'error': '注册过于频繁，请稍后再试'}), 429
    token = data.get('captcha_token')
    answer = data.get('captcha_answer')
    if not (is_captcha_verified(token) or verify_captcha_answer(token, answer)):
        return jsonify({'error': '请先完成验证码'}), 400
    payload, error = validate_register_payload(data)
    if error:
        return jsonify({'error': error}), 400
    db = get_db()
    if db.execute('SELECT id FROM users WHERE username = ?', (payload['username'],)).fetchone():
        return jsonify({'error': '用户名已存在'}), 400
    if db.execute('SELECT id FROM users WHERE email = ?', (payload['email'],)).fetchone():
        return jsonify({'error': '邮箱已存在'}), 400
    now = now_text()
    avatar = random_avatar_config()
    cursor = db.execute(
        insert_returning_id_sql(
            '''INSERT INTO users (username, email, nickname, password_hash, role, status, created_at, updated_at, avatar_color, avatar_preset, avatar_expression)
               VALUES (?, ?, ?, ?, 'user', 'active', ?, ?, ?, ?, ?)''',
            db_kind(),
        ),
        (payload['username'], payload['email'], payload['nickname'], generate_password_hash(payload['password']), now, now,
         avatar['color'], avatar['preset'], avatar['expression']),
    )
    user_id = last_insert_id(cursor, db_kind())
    db.commit()
    start_user_session(db.execute('SELECT * FROM users WHERE id = ?', (user_id,)).fetchone())
    user = current_user()
    visitor_token, created = ensure_visitor_token()
    record_growth_event(
        'register_success',
        user_id=user['id'],
        visitor_token=visitor_token,
        ip_address=ip,
        page_key='auth',
        payload={'method': 'register'},
    )
    response = jsonify({'user': public_user_payload(user), 'csrf_token': session['csrf_token']})
    return maybe_set_visitor_cookie(response, visitor_token, created), 201


@auth_bp.post('/api/login')
def login():
    from visits import ensure_visitor_token, maybe_set_visitor_cookie

    data = request.get_json(silent=True) or {}
    account = str(data.get('account') or data.get('username') or '').strip()
    password = str(data.get('password') or '')
    ip = get_client_ip()
    limit_key = f'{ip}:{account.lower()}'
    if hit_limit('login', limit_key, 10, 15):
        return jsonify({'error': '登录过于频繁，请稍后再试'}), 429
    db = get_db()
    user = db.execute(
        'SELECT * FROM users WHERE username = ? OR email = ?',
        (account, account.lower()),
    ).fetchone()
    ok = bool(user and user['status'] == 'active' and check_password_hash(user['password_hash'], password))
    if ok and user['role'] == 'automation':
        from automation_service import session_account
        ok = bool(session_account(db, user['id']))
    db.execute(
        'INSERT INTO login_events (user_id, ip_address, success, created_at) VALUES (?, ?, ?, ?)',
        (user['id'] if user else None, ip, 1 if ok else 0, now_text()),
    )
    if not ok:
        db.commit()
        return jsonify({'error': '账号或密码错误'}), 400
    now = now_text()
    db.execute('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', (now, now, user['id']))
    db.commit()
    start_user_session(user)
    visitor_token, created = ensure_visitor_token()
    if user['role'] in ('admin', 'automation'):
        _remove_admin_analytics_traces(db, user['id'], visitor_token)
    else:
        record_growth_event(
            'login_success',
            user_id=user['id'],
            visitor_token=visitor_token,
            ip_address=ip,
            page_key='auth',
            payload={'method': 'login'},
        )
    response = jsonify({'user': public_user_payload(current_user()), 'csrf_token': session['csrf_token']})
    return maybe_set_visitor_cookie(response, visitor_token, created)


@auth_bp.post('/api/logout')
def logout():
    session.clear()
    return jsonify({'ok': True})


@auth_bp.post('/api/password-reset/request')
def password_reset_request():
    data = request.get_json(silent=True) or {}
    result, error, status_code = request_reset(data.get('email'), get_client_ip())
    if error:
        return jsonify({'error': error}), status_code
    return jsonify(result), status_code


@auth_bp.post('/api/password-reset/confirm')
def password_reset_confirm():
    data = request.get_json(silent=True) or {}
    result, error, status_code = confirm_reset(data.get('email'), data.get('code'), data.get('password'))
    if error:
        return jsonify({'error': error}), status_code
    return jsonify(result), status_code



def save_user_avatar(db, user_id, data):
    """Validate and persist one user's own avatar; returns an error message or None."""
    if not isinstance(data, dict) or set(data) not in ({'color'}, {'color', 'preset', 'expression'}):
        return '仅支持头像颜色或完整头像配置'
    color = data.get('color')
    if not isinstance(color, str) or not COLOR_RE.fullmatch(color):
        return '请输入有效的六位十六进制颜色，例如 #7c3aed'
    if 'preset' in data and (data['preset'] not in AVATAR_PRESETS or data['expression'] not in AVATAR_EXPRESSIONS):
        return '头像样式或表情无效'
    if 'preset' in data:
        db.execute('UPDATE users SET avatar_color = ?, avatar_preset = ?, avatar_expression = ?, updated_at = ? WHERE id = ?',
                   (color.lower(), data['preset'], data['expression'], now_text(), user_id))
    else:
        # Legacy clients only mutate color; do not reset persisted style/expression.
        db.execute('UPDATE users SET avatar_color = ?, updated_at = ? WHERE id = ?',
                   (color.lower(), now_text(), user_id))
    db.execute("UPDATE cache_state SET revision = revision + 1 WHERE cache_key = 'home'")
    return None


def finish_avatar_update(db):
    db.commit()
    from lineup_cache import clear_lineup_query_caches
    clear_lineup_query_caches()
    g.pop('_current_user_cache', None)
    return public_user_payload(current_user())


@auth_bp.put('/api/me/avatar')
def update_avatar():
    user, error = login_required()
    if error:
        return error
    db = get_db()
    message = save_user_avatar(db, user['id'], request.get_json(silent=True))
    if message:
        return jsonify({'error': message}), 400
    return jsonify({'user': finish_avatar_update(db)})
