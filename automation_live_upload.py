"""Authorization and durable receipts for uploads made in the restricted workspace."""
import hashlib
import json
import math
import re
from contextlib import contextmanager
from datetime import datetime, timedelta
from itertools import islice
from pathlib import Path

from flask import current_app

from audit import write_audit
from automation_live_images import ImageCache, URL_LIMIT, image_target
from automation_service import AutomationError, live_upload_choices, lock_account
from db import get_db, now_text
from live_comp_upload_service import _normalize_for_preview
from live_comps_helpers import (TIER_ORDER, cache_live_comps_payload_images, live_comp_image_total,
                                manifest_path, source_fingerprints)

ACCESS_DENIED = '该操作或赛季未获得授权'
ITEM_SCALARS = ('heroId', 'tftCode', 'strategyId', 'score', 'bgImage', 'avgRank', 'top4Rate', 'winRate')
ITEM_FIELDS = 'id title tier jccCode mainAvatar heroImages formationDetails tags ' + ' '.join(ITEM_SCALARS)


def authorize_upload(account, season, *, publish=False, job=None, locked=False):
    if not locked:
        account = lock_account(get_db(), account)
    access = account['live_comp_upload_access']
    if (access not in ('draft', 'publish') or (publish and access != 'publish')
            or season not in json.loads(account['live_comp_upload_seasons_json']) or season not in live_upload_choices()):
        raise AutomationError(ACCESS_DENIED, 403, 'upload_forbidden')
    if job and (job['automation_session_version'] != account['session_version']
                or job['automation_grant_version'] != account['live_comp_grant_version']):
        raise AutomationError('上传授权已变更，请重新解析', 403, 'grant_changed')
    return account


def checked_fields(obj, allowed):
    if not isinstance(obj, dict) or obj.keys() - set(allowed.split()):
        raise AutomationError('文件含不支持的字段', 400, 'invalid_fields')


def scalar(value):
    return value is None or type(value) in (int, bool) or (
        isinstance(value, str) and len(value) <= 2048) or (isinstance(value, float) and math.isfinite(value))


def validate_input(payload, season):
    checked_fields(payload, 'meta tiers season')
    # Reject non-finite numbers and lone surrogates before public JSON or UTF-8 storage.
    json.dumps(payload, ensure_ascii=False, allow_nan=False).encode('utf8')
    meta = payload.get('meta', {})
    checked_fields(meta, 'source fetchedAt season season_id season_name supports_copy updatedAt teamCount generated_at')
    if not all(scalar(v) for v in meta.values()):
        raise AutomationError('文件元数据无效')
    # Collectors use meta.season for the official season number.
    if any(value != season for value in (payload.get('season', season), meta.get('season_id', season))):
        raise AutomationError('文件与所选赛季不符', 400, 'season_mismatch')
    tiers = payload.get('tiers')
    checked_fields(tiers, ' '.join(TIER_ORDER))
    if any(not isinstance(items, list) for items in tiers.values()) or not 1 <= sum(map(len, tiers.values())) <= 500:
        raise AutomationError('每批须包含 1–500 套阵容')
    remote = set()
    for tier, rows in tiers.items():
        for item in rows:
            checked_fields(item, ITEM_FIELDS)
            if (item.get('tier') != tier or type(item.get('id')) not in (str, int) or len(str(item['id'])) > 120
                    or not isinstance(item.get('title'), str) or len(item['title']) > 200
                    or not isinstance(item.get('jccCode'), str) or not isinstance(item.get('heroImages'), list)
                    or len(item['heroImages']) > 28):
                raise AutomationError('阵容编号、名称、段位、阵容码或头像无效')
            tags = item.get('tags', [])
            if (not isinstance(tags, list) or len(tags) > 50 or not all(scalar(t) for t in tags)
                    or any(not scalar(item.get(k)) for k in ITEM_SCALARS)):
                raise AutomationError('阵容字段无效')
            details = item.get('formationDetails')
            if details is None:
                details = {}
            checked_fields(details, 'version season_id units portraits')
            if not all(scalar(details.get(k)) for k in ('version', 'season_id')):
                raise AutomationError('站位资料无效')
            units, portraits = details.get('units', []), details.get('portraits', [])
            if not isinstance(units, list) or len(units) > 28 or not isinstance(portraits, list) or len(portraits) > 28:
                raise AutomationError('站位单位或头像过多')
            for unit in units:
                checked_fields(unit, 'champion_id source_champion_id position star items source_item_ids name portrait_index')
                for key, value in unit.items():
                    if key in ('items', 'source_item_ids'):
                        if not isinstance(value, list) or len(value) > 3 or not all(scalar(v) for v in value):
                            raise AutomationError('站位装备无效')
                    elif not scalar(value):
                        raise AutomationError('站位单位无效')
            for url in [item.get('mainAvatar'), *item['heroImages'], *portraits]:
                if image_target(url):
                    remote.add(url)
    if len(remote) > URL_LIMIT:
        raise AutomationError('远程图片过多')
    return _normalize_for_preview(payload)


def cutoff(minutes):
    return (datetime.now() - timedelta(minutes=minutes)).strftime('%Y-%m-%d %H:%M:%S')


def compare_source(payload, active):
    incoming = source_fingerprints(payload)
    previous = active['_release'] if active else {}
    if active and 'source_content_hash' not in previous:
        # Legacy snapshots can only prove equality for their stored references.
        previous = source_fingerprints(active)
    old = previous.get('source_item_hashes', {})
    new = incoming['source_item_hashes']
    items = [item for rows in payload['tiers'].values() for item in rows]
    preview = {'total': len(items), 'image_total': live_comp_image_total(payload),
               'added_ids': sorted(new.keys() - old.keys()), 'removed_ids': sorted(old.keys() - new.keys()),
               'changed_ids': sorted(key for key in old.keys() & new.keys() if old[key] != new[key]),
               'missing_code_ids': sorted(str(item['id']) for item in items if not item['jccCode'])}
    unchanged = previous.get('source_content_hash') == incoming['source_content_hash']
    if unchanged:
        # A lost cached image should be repairable by uploading its remote source again.
        refs = {url for rows in active['tiers'].values() for item in rows for url in
                (item['mainAvatar'], *item['heroImages'], *(item.get('formationDetails') or {}).get('portraits', []))}
        try:
            unchanged = all(image_target(url) is None for url in refs)
        except AutomationError:
            unchanged = False
    return preview, unchanged


def owned_job(account, job_id, *, start_publish=None):
    account = lock_account(get_db(), account)
    row = get_db().execute("""SELECT * FROM live_comp_upload_jobs WHERE id=? AND created_by=?
                             AND source='automation'""", (job_id, account['user_id'])).fetchone()
    if not row:
        raise AutomationError('上传任务不存在', 404, 'not_found')
    authorize_upload(account, row['season_id'], publish=start_publish is True,
                     job=row if start_publish is not None else None, locked=True)
    return dict(row)


def receipt(row):
    data = json.loads(row['result_json'])
    preview = data['preview']
    return {'status_url': '/api/admin/assistant/live-comps/uploads/' + row['id'], 'job_id': row['id'], 'season_id': row['season_id'], 'filename': row['filename'],
            'status': row['status'], 'stage': row['stage'], 'outcome': data.get('outcome'),
            'error_code': 'preview_expired' if row['stage'] == 'expired' else data.get('error_code'),
            'image_done': row['image_done'], 'image_total': row['image_total'],
            'total_bytes': row['total_bytes'], 'total': preview['total'],
            'added': len(preview['added_ids']), 'changed': len(preview['changed_ids']),
            'removed': len(preview['removed_ids']), 'missing_ids': preview['missing_code_ids']}


def start(account, job_id, publish):
    db = get_db()
    row = owned_job(account, job_id, start_publish=publish)
    data = json.loads(row['result_json'])
    if row['stage'] == 'expired':
        raise AutomationError('解析已过期，请重新选择文件', 409, 'preview_expired')
    if row['status'] != 'preview':
        if data.get('publish') is publish:
            return receipt(row)
        raise AutomationError('任务已经提交', 409, 'already_started')
    if row['created_at'] <= cutoff(30):
        raise AutomationError('解析已过期，请重新选择文件', 409, 'preview_expired')
    if db.execute("""SELECT id FROM live_comp_upload_jobs WHERE created_by=? AND source='automation'
                     AND status IN ('queued','running')""", (account['user_id'],)).fetchone():
        raise AutomationError('已有上传正在处理', 409, 'upload_busy')
    data['publish'] = publish
    cursor = db.execute("""UPDATE live_comp_upload_jobs SET status='queued',stage='queued',result_json=?,updated_at=?
                           WHERE id=? AND status='preview'""", (json.dumps(data), now_text(), job_id))
    if not cursor.rowcount:
        raise AutomationError('任务状态已变更', 409, 'already_started')
    write_audit(account['user_id'], 'queue_live_comp_upload', 'live_comp_upload_job', target_key=job_id,
                after={'season_id': row['season_id'], 'publish': publish})
    db.commit()
    return receipt({**row, 'status': 'queued', 'stage': 'queued'})


def finish(job, outcome, error_code=None):
    """A conditional terminal transition and its audit event always commit together."""
    db = get_db()
    data = json.loads(job['result_json'])
    if outcome == 'draft' and data['publish']:
        error_code = 'publish_interrupted'
    data.update(outcome=outcome, error_code=error_code)
    status = 'failed' if outcome == 'failed' else 'completed'
    now = now_text()
    cursor = db.execute("""UPDATE live_comp_upload_jobs SET status=?, stage=?, result_json=?, finished_at=?,
                           updated_at=? WHERE id=? AND status='running'""",
                        (status, status, json.dumps(data), now, now, job['id']))
    if cursor.rowcount:
        write_audit(job['created_by'], 'fail_live_comp_upload' if outcome == 'failed' else 'complete_live_comp_upload',
                    'live_comp_upload_job', target_key=job['id'], after={
                        'season_id': job['season_id'], 'version_id': job['id'] if outcome != 'failed' else None,
                        'previous_version': data.get('previous_version'), 'previous_revision': data['active_revision'], 'publish': data['publish'], 'outcome': outcome,
                        'missing': len(data['preview']['missing_code_ids']), 'error_code': error_code, 'sha256': data['sha256']})
    db.commit()
    if cursor.rowcount:
        cleanup_input(job)


def input_path(job):
    root = Path(current_app.config['LIVE_COMPS_UPLOAD_JOB_DIR']).resolve()
    expected = root / job['id'] / 'input.json'
    stored = Path(job['input_path'])
    if (not re.fullmatch(r'[a-f0-9]{32}', job['id']) or stored.absolute() != expected
            or expected.resolve() != expected or expected.is_symlink() or expected.parent.is_symlink()):
        raise AutomationError('任务输入位置无效', 409, 'invalid_input_path')
    return expected


def cleanup_input(job):
    try:
        path = input_path(job)
        path.unlink(missing_ok=True)
        path.parent.rmdir()  # Never recursively delete a job directory.
    except FileNotFoundError:
        pass
    except (AutomationError, OSError, RuntimeError):
        current_app.logger.warning('Could not clean upload input for %s', job['id'], exc_info=True)


def cleanup_terminal_inputs():
    """Retry leftovers after a crash between terminal commit and file removal."""
    root = Path(current_app.config['LIVE_COMPS_UPLOAD_JOB_DIR'])
    if not root.is_dir():
        return
    ids = (entry.name for entry in root.iterdir() if re.fullmatch(r'[a-f0-9]{32}', entry.name))
    while batch := list(islice(ids, 100)):
        placeholders = ','.join('?' for _ in batch)
        rows = get_db().execute(f"""SELECT id,input_path FROM live_comp_upload_jobs
            WHERE source='automation' AND status IN ('completed','failed') AND id IN ({placeholders})""",
                                batch).fetchall()
        for row in rows:
            cleanup_input(row)


def disk_outcome(job):
    from live_comp_version_service import _current, _read, _snapshot_path
    path = _snapshot_path(job['season_id'], job['id'])
    if not path.exists():
        return None
    current = _current(job['season_id'])
    if current and current['_release']['id'] == job['id']:
        return 'published'
    release = _read(path)['_release']
    return 'draft_conflict' if release.get('publication_conflict') else 'draft'


def reconcile_season(season):
    """Caller holds version_lock. Settle receipts before anyone can change their evidence."""
    rows = get_db().execute("""SELECT * FROM live_comp_upload_jobs WHERE season_id=? AND source='automation'
                               AND status='running' AND stage='committing'""", (season,)).fetchall()
    for job in rows:
        outcome = disk_outcome(job)
        if outcome:
            finish(job, outcome)


@contextmanager
def commit_guard(job, season):
    from live_comp_version_service import file_lock
    reconcile_season(season)
    if job is None:
        yield
        return
    db = get_db()
    settings = json.loads(job['result_json'])
    with file_lock(manifest_path().with_suffix('.lock')):
        authorize_upload({'user_id': job['created_by'], 'session_version': job['automation_session_version']},
                         season, publish=settings['publish'], job=job)
        state = db.execute('SELECT status,stage FROM live_comp_upload_jobs WHERE id=?', (job['id'],)).fetchone()
        if state['status'] != 'running' or state['stage'] != 'committing':
            raise AutomationError('任务已结束', 409, 'already_finished')
        yield
        outcome = disk_outcome(job)
        if outcome is None:
            raise RuntimeError('Missing upload snapshot')
        finish(job, outcome)


def process_job(app, job):
    from live_comp_version_service import save_version, version_lock
    db = get_db()
    try:
        state = db.execute('SELECT status FROM live_comp_upload_jobs WHERE id=?', (job['id'],)).fetchone()
        if not state or state['status'] != 'running':
            return
        settings = json.loads(job['result_json'])
        account = {'user_id': job['created_by'], 'session_version': job['automation_session_version']}
        authorize_upload(account, job['season_id'], publish=settings['publish'], job=job)
        db.commit()
        path = input_path(job)
        with path.open('rb') as file:
            raw = file.read(current_app.config['LIVE_COMPS_MAX_UPLOAD_BYTES'] + 1)
        if hashlib.sha256(raw).hexdigest() != settings['sha256']:
            raise AutomationError('上传文件已变化', 409, 'input_changed')
        normalized = validate_input(json.loads(raw.decode('utf8')), job['season_id'])

        def progress(update):
            cursor = db.execute("""UPDATE live_comp_upload_jobs SET stage='downloading_images',image_done=?,updated_at=?
                                   WHERE id=? AND status='running'""", (update['image_done'], now_text(), job['id']))
            db.commit()
            if not cursor.rowcount:
                raise AutomationError('任务已结束', 409, 'already_finished')

        cached = cache_live_comps_payload_images(normalized, progress_callback=progress, cache_image=ImageCache())
        db.execute("""UPDATE live_comp_upload_jobs SET stage='committing',updated_at=?
                      WHERE id=? AND status='running'""", (now_text(), job['id']))
        db.commit()
        save_version(job['season_id'], cached, job['filename'], job['created_by'], version_id=job['id'],
                     publish=settings['publish'], expected_active_revision=settings['active_revision'], check_active=True,
                     automation_job=job, source_payload=normalized)
    except Exception as error:
        db.rollback()
        if not isinstance(error, AutomationError):
            app.logger.exception('AI live upload failed: %s', job['id'])
        with version_lock(job['season_id']):
            outcome = disk_outcome(job)
            reason = None if outcome else getattr(error, 'code', None) or 'upload_failed'
            finish(job, outcome or 'failed', reason)


def recover_stale():
    from live_comp_version_service import version_lock
    db = get_db()
    # Expire unused previews with the same conditional transition as start().
    expired = db.execute("""SELECT id,input_path,created_by,season_id FROM live_comp_upload_jobs WHERE source='automation'
                            AND status='preview' AND created_at<=? LIMIT 50""", (cutoff(30),)).fetchall()
    for preview in expired:
        cursor = db.execute("""UPDATE live_comp_upload_jobs SET status='failed',stage='expired',finished_at=?,updated_at=?
                               WHERE id=? AND status='preview'""", (now_text(), now_text(), preview['id']))
        if cursor.rowcount:
            write_audit(preview['created_by'], 'expire_live_comp_upload', 'live_comp_upload_job', target_key=preview['id'],
                        after={'season_id': preview['season_id'], 'error_code': 'preview_expired'})
        db.commit()
        if cursor.rowcount:
            cleanup_input(preview)
    rows = db.execute("""SELECT * FROM live_comp_upload_jobs WHERE source='automation' AND status='running'
                         AND updated_at<? LIMIT 10""", (cutoff(5),)).fetchall()
    for job in rows:
        with version_lock(job['season_id']):
            fresh = db.execute("""SELECT * FROM live_comp_upload_jobs WHERE id=? AND status='running'
                                  AND updated_at<?""", (job['id'], cutoff(5))).fetchone()
            if fresh:
                outcome = disk_outcome(fresh)
                finish(fresh, outcome or 'failed', None if outcome else 'worker_interrupted')
    cleanup_terminal_inputs()
