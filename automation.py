"""Session-protected data for the restricted browser workspace."""
import json
import re
from datetime import datetime, timezone

from flask import Blueprint, current_app, g, jsonify, request

from admin_dashboard_service import build_admin_copy_rank_payload, build_admin_overview_payload
from audit import write_audit
from auth import admin_required, finish_avatar_update, login_required, save_user_avatar
from automation_service import (
    AutomationError, session_account, require_scope, lock_account, change_account, create_account, import_lineups,
    list_accounts, request_limited, utc_now, require_deck_scope, upload_deck, upload_patch_note, project_deck_report,
)
from daily_report_service import get_daily_report, list_daily_reports, normalize_report_date
from db import get_db
from lineups_utils import season_choice_map

automation_bp = Blueprint('automation', __name__)
COPY_FIELDS = ('rank', 'target_type', 'target_id', 'season_id', 'season_name', 'copies',
               'unique_visitors', 'title', 'tier', 'lineup_id', 'uploader', 'uploader_attribution')


def project(item, keys):
    return {key: item[key] for key in keys if key in item}


def json_body():
    if request.content_length is None:
        raise AutomationError('请提供 Content-Length', 411)
    if request.content_length > 100000:
        raise AutomationError('请求内容过大', 413)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise AutomationError('请求必须是 JSON 对象')
    return data


@automation_bp.errorhandler(AutomationError)
def handle_error(error):
    get_db().rollback()
    if (request.endpoint in {'automation.live_upload_preview', 'automation.live_upload_start'}
            and g.get('automation_account') and error.status in (403, 404, 409)):
        job_id = (request.view_args or {}).get('job_id', '')
        write_audit(g.automation_account['user_id'], 'deny_live_comp_upload', 'live_comp_upload_job',
                    target_key=job_id if re.fullmatch(r'[0-9a-f]{32}', job_id) else None,
                    after={'error_code': error.code or 'forbidden'})
        get_db().commit()
    response = jsonify(error=str(error), error_code=error.code or {401: 'session_invalid', 403: 'forbidden',
                       404: 'not_found', 429: 'rate_limited'}.get(error.status, 'invalid_request'))
    if error.status == 429:
        now = datetime.now(timezone.utc)
        response.headers['Retry-After'] = str((60 - now.minute) * 60 - now.second if request.method == 'POST' else 60 - now.second)
    return response, error.status


@automation_bp.after_request
def private_response(response):
    response.headers['Cache-Control'] = 'private, no-store'
    response.headers['X-Robots-Tag'] = 'noindex'
    return response


@automation_bp.before_request
def authorize():
    if request.path.startswith('/api/admin/automation-accounts'):
        admin, error = admin_required()
        if error:
            return error
        g.automation_admin = admin
        return None
    user, error = login_required()
    if error:
        return error
    if user['role'] != 'automation':
        raise AutomationError('需要受限后台账号', 403)
    if request_limited(get_db(), user['id'], write=request.method == 'POST'):
        raise AutomationError('操作过于频繁，请稍后重试', 429)
    account = session_account(get_db(), user['id'])
    if not account:
        raise AutomationError('账号已过期或停用', 401)
    g.automation_account = account
    # Usage metadata is separate from auditing. Mutation services write their
    # own business audit events; reads and import previews must not create them.
    db = get_db()
    db.execute('UPDATE automation_accounts SET last_used_at=? WHERE user_id=?', (utc_now(), account['user_id']))
    db.commit()


@automation_bp.route('/api/admin/automation-accounts', methods=['GET', 'POST'])
def accounts():
    db = get_db()
    if request.method == 'GET':
        return jsonify(list_accounts(db))
    return jsonify(create_account(db, g.automation_admin['id'], json_body())), 201


@automation_bp.route('/api/admin/automation-accounts/<int:user_id>', methods=['PUT', 'DELETE'])
def account(user_id):
    action = 'delete' if request.method == 'DELETE' else 'update'
    return jsonify(change_account(get_db(), g.automation_admin['id'], user_id,
                                  {} if action == 'delete' else json_body(), action))


@automation_bp.get('/api/admin/assistant/me')
def me():
    account = g.automation_account
    from automation_service import live_upload_choices
    permitted = json.loads(account['live_comp_upload_seasons_json'])
    choices = live_upload_choices() if account['live_comp_upload_access'] != 'none' else {}
    return jsonify(user_id=account['user_id'], live_comp_upload_access=account['live_comp_upload_access'],
                   live_comp_upload_seasons=[{'id': k, 'name': v} for k, v in choices.items() if k in permitted],
                   live_comp_max_bytes=current_app.config['LIVE_COMPS_MAX_UPLOAD_BYTES'],
                   patch_note_access=account['patch_note_access'], expires_at=account['expires_at'], can_touch=bool(account['can_touch']),
                   touch_seasons=json.loads(account['touch_seasons_json']),
                   can_import=bool(account['can_import']), can_avatar=True,
                   allowed_seasons=json.loads(account['allowed_seasons_json']),
                   can_upload_decks=bool(account['can_upload_decks']), deck_seasons=json.loads(account['deck_seasons_json']),
                   limits={'rows_per_import': 50, 'write_requests_per_hour': 10, 'read_requests_per_minute': 60})


@automation_bp.get('/api/admin/automation-accounts/live-seasons')
def account_live_seasons():
    from automation_service import live_upload_choices
    return jsonify(seasons=[{'id': k, 'name': v} for k, v in live_upload_choices().items()])


@automation_bp.get('/api/admin/automation-accounts/deck-seasons')
@automation_bp.get('/api/admin/assistant/deck-seasons')
def deck_seasons():
    from orange_deck_service import deck_season_choices
    return jsonify(seasons=list(deck_season_choices().values()))


@automation_bp.get('/admin/assistant/decks/new')
def deck_editor():
    from orange_creator_service import creator_config
    from orange_deck_service import LIMITS, deck_season_choices
    from seo import make_seo
    from visits import tracked_template_response
    season_id = request.args.get('season_id', '')
    require_deck_scope(g.automation_account, season_id)
    config = creator_config()
    config['season_name'] = deck_season_choices()[season_id]['name']
    # Do not let a different default creator season contaminate this card season.
    config['simulator_available'] = config['simulator_available'] and config['season_id'] == season_id
    return tracked_template_response('orange_deck_form.html', 'orange_deck_editor', deck_id='',
        creator_data=config, limits=LIMITS, assistant_season=season_id,
        seo=make_seo(title='上传卡组 - 协作工作台', description='上传已授权赛季的卡组。', path='/admin/assistant/decks/new', noindex=True))


@automation_bp.post('/api/admin/assistant/decks')
def deck_upload():
    return jsonify(upload_deck(get_db(), g.automation_account, json_body())), 201


@automation_bp.post('/api/admin/assistant/patch-notes')
def patch_note_upload():
    return jsonify(upload_patch_note(get_db(), g.automation_account, json_body())), 201


@automation_bp.put('/api/admin/assistant/avatar')
def avatar():
    # Only this account's own system avatar; never another user's profile.
    account = lock_account(get_db(), g.automation_account)
    db, data = get_db(), json_body()
    message = save_user_avatar(db, account['user_id'], data)
    if message:
        raise AutomationError(message)
    write_audit(account['user_id'], 'automation_update_avatar', 'user', account['user_id'], after=data)
    return jsonify(user=finish_avatar_update(db))


@automation_bp.get('/api/admin/assistant/overview')
def overview():
    data = build_admin_overview_payload(get_db())
    deck = data.get('deck') or {}
    # Only aggregate metrics; future top-level backend fields stay private.
    return jsonify({
        'stats': {key: value for key, value in data.get('stats', {}).items() if type(value) in (int, float)},
        'traffic_7d': [project(row, ('date', 'uv', 'pv', 'label')) for row in data.get('traffic_7d', [])],
        'deck': project_deck_report(get_db(), {'summary': deck, 'deck_coverage': deck.get('coverage'),
                                             'deck_top': deck.get('top_decks'), 'deck_snapshot': deck.get('snapshot')}),
    })


def date_argument(value):
    date = normalize_report_date(value)
    if not date:
        raise AutomationError('日期应为 YYYY-MM-DD')
    return date


@automation_bp.get('/api/admin/assistant/copy-rank')
def copy_rank():
    date = date_argument(request.args['date']) if 'date' in request.args else None
    data = build_admin_copy_rank_payload(get_db(), date, limit=50, include_details=False)
    return jsonify(date=data['date'], items=[project(item, COPY_FIELDS) for item in data['items']])


@automation_bp.get('/api/admin/assistant/daily-reports')
def reports():
    return jsonify(items=list_daily_reports(limit=30))


@automation_bp.get('/api/admin/assistant/daily-reports/<date>')
def report(date):
    data = get_daily_report(date_argument(date))
    if data is None:
        raise AutomationError('日报尚未生成', 404)
    deck = project_deck_report(get_db(), data)
    return jsonify({
        **project(data, ('report_date', 'generated_at', 'updated_at', 'previous_date')),
        'summary': {**{key: value for key, value in data.get('summary', {}).items()
                      if not key.startswith('deck_') and type(value) in (int, float)}, **deck['summary']},
        'deck': deck,
        'hourly': {key: values for key, values in data.get('hourly', {}).items()
                   if key in ('uv', 'visits', 'copies') and isinstance(values, list)
                   and all(type(value) in (int, float) for value in values)},
        'top_pages': [project(item, ('page_key', 'label', 'visits', 'uv')) for item in data.get('top_pages', [])],
        'season_copy_rank': [project(item, ('season_id', 'season_name', 'copies', 'unique_visitors')) for item in data.get('season_copy_rank', [])],
        'top_copied': [project(item, COPY_FIELDS) for item in data.get('top_copied', [])],
    })


@automation_bp.get('/api/admin/assistant/lineup-seasons')
def seasons():
    return jsonify(seasons=[{'id': key, 'name': value.get('name') or key} for key, value in season_choice_map().items()])


@automation_bp.get('/api/admin/assistant/lineups')
def lineups():
    try:
        page = max(1, min(int(request.args.get('page', '1')), 10000))
    except ValueError:
        raise AutomationError('页码无效')
    season = request.args.get('season_id', '')
    if season not in season_choice_map():
        raise AutomationError('请选择可用的普通阵容赛季')
    db = get_db()
    rows = db.execute('''
        SELECT l.id, l.name, l.code, l.season_id, l.created_at, u.username AS uploader
        FROM lineups l JOIN users u ON u.id=l.user_id
        WHERE l.status='normal' AND l.season_id=? ORDER BY l.id DESC LIMIT 50 OFFSET ?
    ''', (season, (page - 1) * 50)).fetchall()
    return jsonify(items=[dict(row) for row in rows], page=page, page_size=50)


@automation_bp.post('/api/admin/assistant/lineups/bulk-import/preview')
def import_preview():
    return jsonify(import_lineups(get_db(), g.automation_account, json_body(), preview=True))


@automation_bp.post('/api/admin/assistant/lineups/bulk-import')
def import_commit():
    return jsonify(import_lineups(get_db(), g.automation_account, json_body()))


@automation_bp.post('/api/admin/assistant/live-comps/uploads/preview')
def live_upload_preview():
    from werkzeug.exceptions import RequestEntityTooLarge
    from automation_live_upload import authorize_upload, owned_job, receipt, validate_input
    from live_comp_upload_service import create_preview_job
    limit = current_app.config['LIVE_COMPS_MAX_UPLOAD_BYTES']
    if request.content_length is None:
        raise AutomationError('请提供 Content-Length', 411, 'length_required')
    request.max_content_length = limit + 64 * 1024
    request.max_form_parts = 2
    if request.content_length > request.max_content_length:
        raise AutomationError('文件过大', 413, 'file_too_large')
    if request.mimetype != 'multipart/form-data':
        raise AutomationError('请选择 JSON 文件', 415, 'unsupported_media_type')
    try:
        files, fields = request.files, request.form
    except RequestEntityTooLarge:
        raise AutomationError('文件或表单过大', 413, 'file_too_large')
    if (set(files) != {'file'} or len(files.getlist('file')) != 1
            or set(fields) != {'season_id'} or len(fields.getlist('season_id')) != 1):
        raise AutomationError('请选择一个赛季和一个 JSON 文件')
    season = fields['season_id']
    account = authorize_upload(g.automation_account, season)
    get_db().commit()
    file = files['file']
    raw = file.read(limit + 1)
    if len(raw) > limit:
        raise AutomationError('文件过大', 413, 'file_too_large')
    try:
        payload = json.loads(raw.decode('utf8'))
        validate_input(payload, season)
        job = create_preview_job(account['user_id'], season, file.filename, raw, payload, account=account)
    except AutomationError:
        raise
    except (ValueError, TypeError, RecursionError, OverflowError) as exc:
        raise AutomationError('无效的阵容 JSON：' + str(exc)[:100], 400, 'invalid_payload')
    if job.get('unchanged'):
        return jsonify(job), 200
    result = receipt(owned_job(account, job['job_id']))
    return jsonify(result), 201, {'Location': result['status_url']}


@automation_bp.post('/api/admin/assistant/live-comps/uploads/<job_id>/start')
def live_upload_start(job_id):
    from automation_live_upload import start
    data = json_body()
    publish = data.get('publish', False)
    if set(data) - {'publish'} or type(publish) is not bool:
        raise AutomationError('上线选项无效')
    result = start(g.automation_account, job_id, publish)
    return jsonify(result), 202, {'Location': result['status_url']}


@automation_bp.get('/api/admin/assistant/live-comps/uploads/<job_id>')
def live_upload_status(job_id):
    from automation_live_upload import owned_job, receipt
    return jsonify(receipt(owned_job(g.automation_account, job_id)))


def zoned(value):
    """Live-comp times are naive server-local file mtimes; attach the server offset."""
    return datetime.fromisoformat(value).astimezone().isoformat(timespec='seconds') if value else None


def live_updated_at(season_id):
    from live_comps_helpers import read_live_comps_payload_for_season
    return zoned(read_live_comps_payload_for_season(season_id)[1])


@automation_bp.get('/api/admin/assistant/live-seasons')
def live_seasons():
    account = g.automation_account
    permitted = json.loads(account['touch_seasons_json']) if account['can_touch'] else []
    return jsonify(seasons=[{'id': key, 'name': value.get('name') or key,
                             'updated_at': live_updated_at(key)}
                            for key, value in season_choice_map().items() if key in permitted])


@automation_bp.post('/api/admin/assistant/live-seasons/<season_id>/touch')
def touch(season_id):
    from admin_live_comp_service import touch_admin_live_comps_season
    from route_response import respond_service_result
    account = lock_account(get_db(), g.automation_account)
    require_scope(account, 'can_touch', 'touch_seasons_json', season_id)
    data = json_body()
    if data:
        raise AutomationError('仅能将展示时间设为当前时间')
    previous = live_updated_at(season_id)
    result, error, status = touch_admin_live_comps_season(g.automation_account['user_id'], season_id)
    if not error:
        result = {**result, 'season_name': season_choice_map()[season_id].get('name') or season_id,
                  'previous_updated_at': previous, 'updated_at': zoned(result['updated_at'])}
    return respond_service_result(result, error, status)
