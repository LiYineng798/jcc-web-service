import json

from flask import Blueprint, current_app, jsonify, request

from admin_audit_service import get_admin_audit_log, list_admin_audit_logs
from admin_dashboard_service import (
    build_admin_copy_rank_payload,
    build_admin_growth_payload,
    build_admin_overview_payload,
    build_admin_stats_payload,
)
from admin_live_comp_service import (
    add_admin_live_comp_manual_code,
    build_admin_live_comps_payload,
    create_admin_live_comps_season,
    list_admin_live_comps_seasons,
    touch_admin_live_comps_season,
    update_admin_live_comps_season,
)
from admin_lineup_service import (
    adjust_admin_lineup_score,
    build_admin_lineups_query,
    bulk_import_lineups,
    list_admin_lineups_by_score,
    preview_bulk_import_lineups,
    update_admin_lineup,
)
from lineup_alias_service import AliasConflict, edit_aliases, list_aliases
from lineup_moderation_service import attach_admin_moderation
from admin_pagination import paginate_rows, parse_page, parse_page_size
from admin_report_service import build_report_list_query, resolve_report
from admin_user_service import build_user_list_query, create_user, disable_user, update_user, serialize_admin_user
from audit import write_audit_best_effort
from auth import admin_required, login_required
from db import get_db
from daily_report_service import (
    ensure_daily_report,
    get_daily_report,
    list_daily_reports,
    normalize_report_date,
)
from lineups_serialization import serialize_lineup_row
from live_comp_upload_service import create_preview_job, get_upload_job, start_upload_job
from live_comp_version_service import VersionError, list_versions, preview_version, mutate_version
from route_response import respond_service_result
from seo import make_seo
from notice_service import (
    _is_notice_enabled,
    activate_notice,
    create_notice,
    delete_saved_notice,
    get_notice,
    list_notices,
    save_notice,
    update_saved_notice,
)
from toolbox_service import (
    list_all_toolbox_tools,
    list_toolbox_tools,
    reorder_toolbox_tools,
    reset_toolbox_tool,
    update_toolbox_tool,
)
from lineups_utils import season_choice_map
from patch_note_service import create_patch_note, hide_patch_note, list_admin_patch_notes, update_patch_note
from scoring import score_map
from settings_service import get_settings, save_settings
from visits import tracked_template_response
from password_reset_service import list_today_requests
from season_visibility import KINDS, admin_payload, default_season_id, update_season

admin_bp = Blueprint('admin', __name__)


@admin_bp.errorhandler(VersionError)
def live_version_error(error):
    return jsonify({'error': str(error)}), error.status


@admin_bp.get('/api/admin/live-comps/versions/<season_id>')
def admin_live_versions(season_id):
    admin, error = admin_required()
    if error:
        return error
    response = jsonify(list_versions(season_id))
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.get('/api/admin/live-comps/versions/<season_id>/<version_id>')
def admin_live_version_preview(season_id, version_id):
    admin, error = admin_required()
    if error:
        return error
    response = jsonify(preview_version(season_id, version_id))
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.post('/api/admin/live-comps/versions/<season_id>/<version_id>/<action>')
def admin_live_version_action(season_id, version_id, action):
    admin, error = admin_required()
    if error:
        return error
    return jsonify(mutate_version(admin['id'], season_id, version_id, action, request.get_json(silent=True) or {}))

@admin_bp.get('/api/admin/season-display/<kind>')
def admin_season_display(kind):
    admin, error = admin_required()
    if error:
        return error
    if kind not in KINDS:
        return jsonify({'error': '展示类型无效'}), 400
    return jsonify({
        'items': admin_payload(kind),
        'default_season_id': default_season_id(kind),
    })


@admin_bp.put('/api/admin/season-display/<kind>/<season_id>')
def admin_update_season_display(kind, season_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_season(admin['id'], kind, season_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


def _parse_page():
    return parse_page(request.args)


def _parse_page_size(default=20, maximum=100):
    return parse_page_size(request.args, default=default, maximum=maximum)


def _paginate_rows(base_sql, count_sql, params, serializer=dict, default_page_size=20):
    page = _parse_page()
    page_size = _parse_page_size(default=default_page_size)
    return paginate_rows(get_db(), base_sql, count_sql, params, page, page_size, serializer=serializer)
@admin_bp.get('/admin')
def admin_page():
    admin, error = login_required()
    if error:
        return error
    if admin['role'] not in ('admin', 'automation'):
        return jsonify(error='需要后台账号权限'), 403
    return tracked_template_response(
        'automation_admin.html' if admin['role'] == 'automation' else 'admin.html',
        'admin',
        seo=make_seo(title='金铲铲阵容库后台', description='金铲铲阵容库后台管理页面。', path='/admin', noindex=True),
    )


@admin_bp.get('/api/admin/users')
def admin_users():
    admin, error = admin_required()
    if error:
        return error
    base_sql, count_sql, params = build_user_list_query(request.args.get('q', ''))
    return jsonify(_paginate_rows(base_sql, count_sql, params, serializer=serialize_admin_user, default_page_size=20))


@admin_bp.post('/api/admin/users')
def admin_create_user():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = create_user(get_db(), admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.put('/api/admin/users/<int:user_id>')
def admin_update_user(user_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_user(get_db(), admin['id'], user_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.delete('/api/admin/users/<int:user_id>')
def admin_disable_user(user_id):
    admin, error = admin_required()
    if error:
        return error
    disable_user(get_db(), admin['id'], user_id)
    return '', 204


@admin_bp.get('/api/admin/lineup-aliases')
@admin_bp.put('/api/admin/lineup-aliases')
@admin_bp.post('/api/admin/lineup-aliases/preview')
def admin_lineup_aliases():
    admin, error = admin_required()
    if error:
        return error
    try:
        if request.method in ('GET', 'HEAD'):
            payload = list_aliases()
        elif not request.headers.get('X-CSRF-Token'):
            return jsonify(error='CSRF 校验失败'), 403
        else:
            payload = edit_aliases(admin['id'], request.get_json(silent=True), preview=request.method == 'POST')
    except AliasConflict as error:
        return jsonify(error=str(error)), 409
    except ValueError as error:
        return jsonify(error=str(error)), 400
    response = jsonify(payload)
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.get('/api/admin/lineups')
def admin_lineups():
    admin, error = admin_required()
    if error:
        return error
    status = request.args.get('status', 'all')
    order = request.args.get('order', 'newest')
    if status not in {'all', 'normal', 'hidden', 'banned', 'pending'} or order not in {'newest', 'oldest', 'score_desc'}:
        return jsonify({'error': '筛选条件无效'}), 400
    base_sql, count_sql, params = build_admin_lineups_query(request.args.get('q', ''), status, request.args.get('season', ''), order)
    scores = score_map()
    if order == 'score_desc':
        payload = list_admin_lineups_by_score(
            get_db(), request.args.get('q', ''), status, request.args.get('season', ''),
            scores, admin, _parse_page(), _parse_page_size(default=20),
        )
    else:
        payload = _paginate_rows(
            base_sql,
            count_sql,
            params,
            serializer=lambda row: serialize_lineup_row(row, scores, user=admin, admin=True),
            default_page_size=20,
        )
    counts = get_db().execute(
        '''SELECT CASE WHEN l.status='banned' AND m.state='pending' THEN 'pending'
                       ELSE l.status END AS state, COUNT(*) AS c
           FROM lineups l LEFT JOIN lineup_moderation m ON m.lineup_id=l.id
           WHERE l.status!='deleted' GROUP BY 1'''
    ).fetchall()
    payload['counts'] = {r['state']: r['c'] for r in counts}
    response = jsonify(attach_admin_moderation(payload))
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.post('/api/admin/lineups/bulk-import')
def admin_bulk_import_lineups():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = bulk_import_lineups(get_db(), admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.post('/api/admin/lineups/bulk-import/preview')
def admin_preview_bulk_import_lineups():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = preview_bulk_import_lineups(get_db(), request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/patch-notes')
def admin_patch_notes():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(list_admin_patch_notes())


@admin_bp.post('/api/admin/patch-notes')
def admin_create_patch_note():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = create_patch_note(admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.put('/api/admin/patch-notes/<int:patch_note_id>')
def admin_update_patch_note(patch_note_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_patch_note(admin['id'], patch_note_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.delete('/api/admin/patch-notes/<int:patch_note_id>')
def admin_delete_patch_note(patch_note_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = hide_patch_note(admin['id'], patch_note_id)
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/live-comps')
def admin_live_comps():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(build_admin_live_comps_payload(
        request.args.get('season'),
        page=_parse_page(),
        page_size=_parse_page_size(default=20, maximum=100),
    ))


@admin_bp.post('/api/admin/live-comps/uploads/preview')
def admin_preview_live_comps_upload():
    admin, error = admin_required()
    if error:
        return error
    max_bytes = int(current_app.config['LIVE_COMPS_MAX_UPLOAD_BYTES'])
    # Multipart framing adds a small amount of overhead; enforce the actual
    # JSON byte limit again after reading the file below.
    if request.content_length and request.content_length > max_bytes + 64 * 1024:
        return jsonify({'error': '上传文件过大'}), 413
    upload = request.files.get('file')
    if upload is None:
        return jsonify({'error': '请选择 JSON 文件'}), 400
    raw_bytes = upload.read(max_bytes + 1)
    if len(raw_bytes) > max_bytes:
        return jsonify({'error': '上传文件过大'}), 413
    try:
        payload = json.loads(raw_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return jsonify({'error': '文件必须是 UTF-8 编码的有效 JSON'}), 400
    season_id = str(request.form.get('season_id') or (payload.get('season') if isinstance(payload, dict) else '') or '').strip()
    if not season_id:
        return jsonify({'error': '请选择实时阵容赛季'}), 400
    try:
        result = create_preview_job(admin['id'], season_id, upload.filename, raw_bytes, payload)
    except ValueError as exc:
        return jsonify({'error': str(exc)}), 400
    return jsonify(result), 201


@admin_bp.post('/api/admin/live-comps/uploads/<job_id>/start')
def admin_start_live_comps_upload(job_id):
    admin, error = admin_required()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    if not isinstance(data.get('publish', False), bool):
        return jsonify({'error': '上线选项无效'}), 400
    result, service_error = start_upload_job(admin['id'], job_id, publish=data.get('publish', False))
    if service_error:
        status = 404 if service_error == '上传任务不存在' else 409
        return jsonify({'error': service_error}), status
    return jsonify(result)


@admin_bp.get('/api/admin/live-comps/uploads/<job_id>')
def admin_live_comps_upload_status(job_id):
    admin, error = admin_required()
    if error:
        return error
    result = get_upload_job(job_id)
    if result is None:
        return jsonify({'error': '上传任务不存在'}), 404
    return jsonify(result)


@admin_bp.post('/api/admin/live-comps/<season_id>/<live_comp_id>/manual-code')
def admin_add_live_comp_manual_code(season_id, live_comp_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = add_admin_live_comp_manual_code(
        admin['id'],
        season_id,
        live_comp_id,
        request.get_json(silent=True) or {},
    )
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/live-comps/seasons')
def admin_live_comps_seasons():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(list_admin_live_comps_seasons())


@admin_bp.post('/api/admin/live-comps/seasons')
def admin_create_live_comps_season():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = create_admin_live_comps_season(
        admin['id'],
        request.get_json(silent=True) or {},
    )
    return respond_service_result(result, service_error, status_code)


@admin_bp.put('/api/admin/live-comps/seasons/<season_id>')
def admin_update_live_comps_season(season_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_admin_live_comps_season(
        admin['id'],
        season_id,
        request.get_json(silent=True) or {},
    )
    return respond_service_result(result, service_error, status_code)


@admin_bp.post('/api/admin/live-comps/seasons/<season_id>/touch-updated-at')
def admin_touch_live_comps_season(season_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = touch_admin_live_comps_season(admin['id'], season_id)
    return respond_service_result(result, service_error, status_code)


@admin_bp.put('/api/admin/lineups/<int:lineup_id>')
def admin_update_lineup(lineup_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_admin_lineup(get_db(), admin['id'], lineup_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.post('/api/admin/lineups/<int:lineup_id>/adjust-score')
def admin_adjust_score(lineup_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = adjust_admin_lineup_score(get_db(), admin['id'], lineup_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/stats')
def admin_stats():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(build_admin_stats_payload(get_db()))


@admin_bp.get('/api/admin/overview')
def admin_overview():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(build_admin_overview_payload(get_db()))


@admin_bp.get('/api/admin/growth')
def admin_growth():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(build_admin_growth_payload(request.args.get('date')))


@admin_bp.get('/api/admin/copy-rank')
def admin_copy_rank():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(build_admin_copy_rank_payload(
        get_db(),
        request.args.get('date'),
        limit=_parse_page_size(default=10, maximum=50),
    ))


@admin_bp.get('/api/admin/daily-reports')
def admin_daily_reports():
    admin, error = admin_required()
    if error:
        return error
    return jsonify({'items': list_daily_reports(limit=_parse_page_size(default=30, maximum=100))})


@admin_bp.get('/api/admin/daily-reports/<date>')
def admin_daily_report_detail(date):
    admin, error = admin_required()
    if error:
        return error
    report = get_daily_report(date)
    if report is None:
        return jsonify({'error': '该日期还没有每日报告'}), 404
    return jsonify(report)


@admin_bp.post('/api/admin/daily-reports/<date>/generate')
def admin_generate_daily_report(date):
    admin, error = admin_required()
    if error:
        return error
    if normalize_report_date(date) is None:
        return jsonify({'error': '日期格式应为 YYYY-MM-DD'}), 400
    report = ensure_daily_report(date, force=True)
    if report is None:
        report = get_daily_report(date)
    if report is None:
        return jsonify({'error': '报告生成失败，请稍后重试'}), 500
    write_audit_best_effort(
        admin['id'],
        'generate_daily_report',
        'daily_report',
        target_key=date,
        after={'report_date': report['report_date']},
    )
    return jsonify(report)


@admin_bp.get('/api/admin/audit-logs')
def admin_audit_logs():
    admin, error = admin_required()
    if error:
        return error
    try:
        payload = list_admin_audit_logs(
            get_db(), page=_parse_page(), page_size=_parse_page_size(default=30),
            query=request.args.get('q', ''), targets=request.args.getlist('target_type'),
            kinds=request.args.getlist('kind'), start=request.args.get('start', ''),
            end=request.args.get('end', ''),
        )
    except ValueError as exc:
        return jsonify({'error': str(exc)}), 400
    response = jsonify(payload)
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.get('/api/admin/audit-logs/<int:log_id>')
def admin_audit_log_detail(log_id):
    admin, error = admin_required()
    if error:
        return error
    payload = get_admin_audit_log(get_db(), log_id)
    if payload is None:
        return jsonify({'error': '审计记录不存在'}), 404
    response = jsonify(payload)
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.get('/api/admin/reports')
def admin_reports():
    admin, error = admin_required()
    if error:
        return error
    base_sql, count_sql, params = build_report_list_query(request.args.get('status', 'pending'))
    return jsonify(_paginate_rows(base_sql, count_sql, params, serializer=dict, default_page_size=20))


@admin_bp.post('/api/admin/reports/<int:report_id>/resolve')
def admin_resolve_report(report_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = resolve_report(get_db(), admin['id'], report_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/settings')
def admin_settings():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(get_settings(get_db()))


@admin_bp.get('/api/admin/password-reset-emails')
def admin_password_reset_emails():
    admin, error = admin_required()
    if error:
        return error
    return jsonify(list_today_requests(get_db()))


@admin_bp.put('/api/admin/settings')
def admin_update_settings():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = save_settings(get_db(), admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.get('/api/admin/notice-targets')
def admin_notice_targets():
    admin, error = admin_required()
    if error:
        return error
    response = jsonify(tools=list_toolbox_tools(get_db()), seasons=[
        {'id': key, 'name': value.get('name') or key} for key, value in season_choice_map().items()
    ])
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.get('/api/admin/toolbox')
def admin_list_toolbox():
    admin, error = admin_required()
    if error:
        return error
    items = list_all_toolbox_tools(get_db())
    counts = {
        'all': len(items),
        'visible': sum(1 for item in items if item['effective_status'] == 'visible'),
        'unlisted': sum(1 for item in items if item['effective_status'] == 'unlisted'),
        'disabled': sum(1 for item in items if item['effective_status'] == 'disabled'),
    }
    response = jsonify(items=items, counts=counts)
    response.headers['Cache-Control'] = 'private, no-store'
    return response


@admin_bp.patch('/api/admin/toolbox/<tool_id>')
def admin_update_toolbox_item(tool_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_toolbox_tool(
        get_db(), admin['id'], tool_id, request.get_json(silent=True) or {}
    )
    return respond_service_result({'item': result} if result is not None else None, service_error, status_code)


@admin_bp.post('/api/admin/toolbox/reorder')
def admin_reorder_toolbox():
    admin, error = admin_required()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify(error='请求参数无效'), 400
    entries = payload.get('items', payload.get('order'))
    result, service_error, status_code = reorder_toolbox_tools(
        get_db(), admin['id'], entries, payload.get('expected_order'),
    )
    return respond_service_result({'items': result} if result is not None else None, service_error, status_code)


@admin_bp.post('/api/admin/toolbox/<tool_id>/reset')
def admin_reset_toolbox_item(tool_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = reset_toolbox_tool(get_db(), admin['id'], tool_id)
    return respond_service_result({'item': result} if result is not None else None, service_error, status_code)


@admin_bp.get('/api/admin/notice')
def admin_get_notice():
    admin, error = admin_required()
    if error:
        return error
    db = get_db()
    notice = get_notice(db)
    return jsonify({
        'enabled': _is_notice_enabled(db),
        'active_id': notice.get('id'),
        'title': notice['title'],
        'message': notice['message'],
        'link_url': notice['link_url'],
        'link_text': notice['link_text'],
        'jump_season_id': notice.get('jump_season_id', ''),
        'jump_tab': notice.get('jump_tab', ''),
        'marquee_enabled': notice.get('marquee_enabled', True),
        'items': list_notices(db),
    })


@admin_bp.put('/api/admin/notice')
def admin_update_notice():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = save_notice(get_db(), admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.post('/api/admin/notices')
def admin_create_notice():
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = create_notice(get_db(), admin['id'], request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.put('/api/admin/notices/<int:notice_id>')
def admin_update_saved_notice(notice_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = update_saved_notice(get_db(), admin['id'], notice_id, request.get_json(silent=True) or {})
    return respond_service_result(result, service_error, status_code)


@admin_bp.delete('/api/admin/notices/<int:notice_id>')
def admin_delete_saved_notice(notice_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = delete_saved_notice(get_db(), admin['id'], notice_id)
    return respond_service_result(result, service_error, status_code)


@admin_bp.post('/api/admin/notices/<int:notice_id>/activate')
def admin_activate_notice(notice_id):
    admin, error = admin_required()
    if error:
        return error
    result, service_error, status_code = activate_notice(get_db(), admin['id'], notice_id)
    return respond_service_result(result, service_error, status_code)
