from __future__ import annotations

import base64
import hashlib
import json
import os
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from flask import current_app, jsonify, request

from copy import deepcopy

from db import get_db, now_text
from live_comp_manual_codes import (
    load_manual_code_overlay,
    manual_code_overlay_path,
    merge_manual_codes_into_payload,
)
from lineup_code import extract_lineup_code
from seasons import DEFAULT_SEASON_ID, canonical_season_id, season_catalog, season_manifest

TIER_ORDER = ('S', 'A', 'B', 'C', 'D')
LIVE_COMP_ASSET_ROUTE = '/api/live-comps/assets'
ALLOWED_IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.gif'}
CONTENT_TYPE_EXTENSIONS = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
}
DEFAULT_LIVE_COMPS_SEASON_ID = DEFAULT_SEASON_ID


def empty_live_comps_payload():
    return {'meta': {}, 'tiers': {tier: [] for tier in TIER_ORDER}}


def validate_live_comps_payload(payload):
    if not isinstance(payload, dict):
        raise ValueError('实时阵容数据必须是对象')
    tiers = payload.get('tiers')
    if not isinstance(tiers, dict):
        raise ValueError('实时阵容数据缺少 tiers')
    for tier in TIER_ORDER:
        items = tiers.get(tier, [])
        if not isinstance(items, list):
            raise ValueError(f'{tier} 段位必须是数组')
        for item in items:
            if not isinstance(item, dict):
                raise ValueError('阵容项必须是对象')
            for field in ['id', 'title', 'tier', 'mainAvatar', 'heroImages']:
                if not item.get(field):
                    raise ValueError(f'缺少字段 {field}')
            if 'jccCode' not in item:
                raise ValueError('缺少字段 jccCode')
            if not isinstance(item['heroImages'], list):
                raise ValueError('heroImages 必须是数组')
            details = item.get('formationDetails')
            if details is not None and not isinstance(details, dict):
                raise ValueError('formationDetails 必须是对象')
            if isinstance(details, dict):
                portraits = details.get('portraits', [])
                if not isinstance(portraits, list) or len(portraits) > 28 or not all(
                    isinstance(url, str) and url.strip() for url in portraits
                ):
                    raise ValueError('棋盘头像必须是不超过 28 个图片地址的数组')
                units = details.get('units')
                if units is not None and not isinstance(units, list):
                    raise ValueError('formationDetails.units 必须是数组')
                for unit in units or []:
                    if not isinstance(unit, dict):
                        raise ValueError('formationDetails.units 中的弈子必须是对象')
                    if 'portraits' in details and 'portrait_index' in unit:
                        index = unit['portrait_index']
                        if type(index) is not int or not 0 <= index < len(portraits):
                            raise ValueError('棋盘头像索引超出范围')
                    if not (unit.get('champion_id') or unit.get('source_champion_id')):
                        raise ValueError('站位弈子缺少 champion_id 或 source_champion_id')
                    try:
                        position = int(unit.get('position'))
                        star = int(unit.get('star', 1))
                    except (TypeError, ValueError):
                        raise ValueError('站位 position 或 star 无效')
                    if not 0 <= position < 28 or not 1 <= star <= 4:
                        raise ValueError('站位 position 或 star 超出范围')
                    if not isinstance(unit.get('items', []), list) or len(unit.get('items', [])) > 3:
                        raise ValueError('站位装备必须是不超过三件的数组')
                    if not isinstance(unit.get('source_item_ids', []), list) or len(unit.get('source_item_ids', [])) > 3:
                        raise ValueError('站位原始装备必须是不超过三件的数组')
            normalized_code = extract_lineup_code(item.get('jccCode'))
            if str(item.get('jccCode') or '').strip() and not normalized_code:
                raise ValueError('jccCode 无法解析')


def normalize_live_comps_payload(payload):
    normalized = {
        'meta': dict(payload.get('meta') or {}),
        'tiers': {},
    }
    for tier in TIER_ORDER:
        normalized_items = []
        for item in payload.get('tiers', {}).get(tier, []):
            normalized_item = dict(item)
            normalized_item['jccCode'] = extract_lineup_code(item.get('jccCode')) or ''
            normalized_item['tftCode'] = str(item.get('tftCode') or '').strip()
            details = item.get('formationDetails')
            normalized_item['formationDetails'] = details if isinstance(details, dict) else None
            normalized_item['hasFormationDetails'] = bool(
                isinstance(details, dict) and isinstance(details.get('units'), list) and details.get('units')
            )
            normalized_items.append(normalized_item)
        normalized['tiers'][tier] = normalized_items
    return normalized


def empty_live_comps_manifest(default_season_id=None):
    season_id = canonical_season_id(default_season_id or current_app.config.get('LIVE_COMPS_DEFAULT_SEASON_ID') or DEFAULT_LIVE_COMPS_SEASON_ID)
    return season_manifest(season_id)


def source_fingerprints(payload):
    """Hash normalized source references, preserving the public board's ordering."""
    def digest(value):
        raw = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
        return hashlib.sha256(raw.encode('utf-8')).hexdigest()

    normalized = normalize_live_comps_payload(payload)
    meta = {k: v for k, v in normalized['meta'].items() if k not in ('fetchedAt', 'updatedAt', 'generated_at')}
    derived = {'originalJccCode', 'resolvedJccCode', 'hasCode', 'codeSource', 'hasFormationDetails'}
    ordered = {}
    items = {}
    for tier, rows in normalized['tiers'].items():
        ordered[tier] = []
        for item in rows:
            item_hash = digest({k: v for k, v in item.items() if k not in derived})
            items[str(item['id'])] = item_hash
            ordered[tier].append(item_hash)
    return {'source_content_hash': digest(['live-comps-v1', meta, ordered]), 'source_item_hashes': items}


def manifest_path():
    return Path(current_app.config['LIVE_COMPS_SEASON_MANIFEST_PATH'])


def season_dir():
    return Path(current_app.config['LIVE_COMPS_SEASON_DIR'])


def manual_code_dir():
    return Path(current_app.config['LIVE_COMPS_MANUAL_CODE_DIR'])


def season_data_filename(season_id):
    safe_id = canonical_season_id(season_id) or DEFAULT_LIVE_COMPS_SEASON_ID
    return f'{safe_id}.json'


def season_data_path(season_id):
    safe_id = canonical_season_id(season_id) or DEFAULT_LIVE_COMPS_SEASON_ID
    if safe_id == DEFAULT_LIVE_COMPS_SEASON_ID:
        return Path(current_app.config['LIVE_COMPS_DATA_PATH'])
    return season_dir() / season_data_filename(safe_id)


def public_live_comps_manifest(manifest):
    public_statuses = {'active', 'archived'}
    seasons = [season for season in manifest.get('seasons', []) if season.get('status') in public_statuses]
    default_season_id = manifest.get('default_season_id')
    if not any(season['id'] == default_season_id for season in seasons):
        default_season_id = seasons[0]['id'] if seasons else None
    return {
        'default_season_id': default_season_id,
        'seasons': seasons,
    }


def ensure_live_comps_season(season_id, name=None, status='active'):
    season_id = canonical_season_id(season_id)
    if not season_id:
        return load_live_comps_manifest()
    manifest = load_live_comps_manifest()
    if any(season['id'] == season_id for season in manifest['seasons']):
        return manifest
    seasons = list(manifest['seasons'])
    seasons.append({
        'id': season_id,
        'name': name or season_id,
        'status': status,
        'order': max([int(season.get('order') or 0) for season in seasons] or [0]) + 1,
        'description': '',
        'data_file': season_data_filename(season_id),
    })
    return save_live_comps_manifest({
        'default_season_id': manifest.get('default_season_id') or season_id,
        'seasons': seasons,
    })


def normalize_live_comps_manifest(manifest):
    if not isinstance(manifest, dict):
        return empty_live_comps_manifest()
    seasons = manifest.get('seasons')
    if not isinstance(seasons, list) or not seasons:
        return empty_live_comps_manifest(manifest.get('default_season_id'))
    normalized_catalog = {season['id']: season for season in season_catalog()}
    normalized_seasons = []
    seen_ids = set()
    for index, season in enumerate(seasons, start=1):
        if not isinstance(season, dict):
            continue
        season_id = canonical_season_id(season.get('id'))
        if not season_id:
            continue
        base = dict(normalized_catalog.get(season_id) or {})
        normalized = {
            'id': season_id,
            'name': str(season.get('name') or base.get('name') or season_id),
            'status': str(season.get('status') or base.get('status') or 'active'),
            'order': int(season.get('order') or base.get('order') or index),
            'description': str(season.get('description') or base.get('description') or ''),
            'data_file': str(season.get('data_file') or base.get('data_file') or season_data_filename(season_id)),
        }
        if season_id in seen_ids:
            normalized_seasons = [item for item in normalized_seasons if item['id'] != season_id]
        normalized_seasons.append(normalized)
        seen_ids.add(season_id)
    for base in season_catalog():
        if base['id'] not in seen_ids:
            normalized_seasons.append(base)
    ordered = sorted(normalized_seasons, key=lambda season: (season['order'], season['id']))
    public = [season for season in ordered if season['status'] in {'active', 'archived'}]
    private = [season for season in ordered if season['status'] not in {'active', 'archived'}]
    for index, season in enumerate(public, 1):
        season['order'] = index
    for season in private:
        season['order'] = None
    default_season_id = canonical_season_id(manifest.get('default_season_id'))
    if not any(season['id'] == default_season_id for season in public):
        default_season_id = public[0]['id'] if public else None
    return {
        'default_season_id': default_season_id,
        'seasons': public + private,
    }


# File-signature caches: the manifest and season payloads are re-read on
# every list/summary request, so parse them once per file version instead of
# per request. Signatures are (mtime_ns, size); any write invalidates.
_manifest_cache = {'sig': None, 'value': None}
_merged_payload_cache = {}


def _file_sig(path):
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return (stat.st_mtime_ns, stat.st_size)


def clear_live_comps_caches():
    _manifest_cache['sig'] = None
    _manifest_cache['value'] = None
    _merged_payload_cache.clear()


def load_live_comps_manifest():
    path = manifest_path()
    sig = _file_sig(path)
    if sig is not None and _manifest_cache['sig'] == sig:
        # The manifest is small; a copy keeps callers free to mutate.
        return deepcopy(_manifest_cache['value'])
    if sig is None:
        return empty_live_comps_manifest()
    try:
        manifest = normalize_live_comps_manifest(json.loads(path.read_text(encoding='utf-8')))
    except Exception:
        return empty_live_comps_manifest()
    _manifest_cache['sig'] = sig
    _manifest_cache['value'] = manifest
    return deepcopy(manifest)


def save_live_comps_manifest(manifest):
    normalized = normalize_live_comps_manifest(manifest)
    path = manifest_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    from live_comp_version_service import file_lock, _atomic_write
    with file_lock(path.with_suffix('.lock')):
        _atomic_write(path, normalized)
    return normalized


def get_live_comps_season(season_id=None):
    manifest = load_live_comps_manifest()
    selected_id = canonical_season_id(season_id) or manifest['default_season_id']
    season = next((item for item in manifest['seasons'] if item['id'] == selected_id), None)
    if season is None:
        selected_id = manifest['default_season_id']
        season = next((item for item in manifest['seasons'] if item['id'] == selected_id), None)
    if season is None:
        season = manifest['seasons'][0]
        selected_id = season['id']
    return manifest, season, selected_id


def default_season_file_exists():
    return Path(current_app.config['LIVE_COMPS_DATA_PATH']).exists()


def _resolve_season_source(manifest, season_id=None):
    selected_id = canonical_season_id(season_id) or manifest['default_season_id']
    season = next((item for item in manifest['seasons'] if item['id'] == selected_id), None)
    if season is None:
        season = next((item for item in manifest['seasons'] if item['id'] == manifest['default_season_id']), None)
    if season is None:
        season = manifest['seasons'][0]
    data_path = season_data_path(season['id'])
    # The legacy S17 path is resolved by season_data_path(). Changing the public
    # default must never make another season serve S17's data as its own.
    return season, data_path


def touch_live_comps_season_data(season_id):
    """Bump the season data file's mtime so its public updated_at becomes now.

    Returns (updated_at, season, error). The mtime is what read_* reports as
    updated_at, and changing it also invalidates the payload cache signature.
    """
    manifest = load_live_comps_manifest()
    requested_id = canonical_season_id(season_id)
    if not any(item['id'] == requested_id for item in manifest['seasons']):
        return None, None, '赛季不存在'
    season, data_path = _resolve_season_source(manifest, requested_id)
    if not data_path.exists():
        return None, season, '该赛季还没有数据文件，请先上传实时阵容数据'
    os.utime(data_path, None)
    updated_at = datetime.fromtimestamp(data_path.stat().st_mtime).isoformat(timespec='seconds')
    return updated_at, season, None


def read_raw_live_comps_payload_for_season(season_id=None):
    manifest = load_live_comps_manifest()
    season, data_path = _resolve_season_source(manifest, season_id)
    if not data_path.exists():
        return empty_live_comps_payload(), None, False, manifest, season
    updated_at = datetime.fromtimestamp(data_path.stat().st_mtime).isoformat(timespec='seconds')
    try:
        payload = json.loads(data_path.read_text(encoding='utf-8'))
        validate_live_comps_payload(payload)
        normalized = normalize_live_comps_payload(payload)
        if '_release' in payload:
            normalized['_release'] = payload['_release']
        return normalized, updated_at, True, manifest, season
    except Exception:
        return empty_live_comps_payload(), updated_at, False, manifest, season


def read_live_comps_payload_for_season(season_id=None):
    """Merged payload with manual codes, cached per season on file signatures.

    The returned payload is shared between requests and must be treated as
    read-only (all current consumers only slice and serialize it).
    """
    manifest = load_live_comps_manifest()
    season, data_path = _resolve_season_source(manifest, season_id)
    overlay_path = manual_code_overlay_path(manual_code_dir(), season['id'])
    sig = (_file_sig(manifest_path()), _file_sig(data_path), _file_sig(overlay_path))
    entry = _merged_payload_cache.get(season['id'])
    if entry is not None and entry['sig'] == sig:
        payload, updated_at, is_valid = entry['value']
        return payload, updated_at, is_valid, manifest, season
    payload, updated_at, is_valid, _, _ = read_raw_live_comps_payload_for_season(season_id)
    overlay = (payload['_release'].get('manual_codes', {}) if '_release' in payload
               else load_manual_code_overlay(manual_code_dir(), season['id']))
    merged_payload = merge_manual_codes_into_payload(payload, overlay)
    _merged_payload_cache[season['id']] = {'sig': sig, 'value': (merged_payload, updated_at, is_valid)}
    return merged_payload, updated_at, is_valid, manifest, season


def read_live_comps_payload():
    payload, updated_at, is_valid, _, _ = read_live_comps_payload_for_season()
    return payload, updated_at, is_valid


def build_live_comps_summary(payload, updated_at, is_valid, season=None, manifest=None):
    season_info = season or {}
    manifest = manifest or load_live_comps_manifest()
    return {
        'tiers': [{'tier': tier, 'total': len(payload['tiers'].get(tier, []))} for tier in TIER_ORDER],
        'updated_at': updated_at,
        'season': {
            'id': season_info.get('id') or manifest.get('default_season_id'),
            'name': season_info.get('name') or 'S17 · 星神',
            'status': season_info.get('status') or 'active',
            'description': season_info.get('description') or '',
        },
        'source_meta': {
            **payload.get('meta', {}),
            'is_valid': is_valid,
        },
    }


def is_local_live_comp_asset_url(value):
    return isinstance(value, str) and value.startswith(f'{LIVE_COMP_ASSET_ROUTE}/')


def is_remote_image_url(value):
    if not isinstance(value, str):
        return False
    parsed = urlparse(value)
    return parsed.scheme in {'http', 'https'} and bool(parsed.netloc)


def image_extension_for_url(url, content_type=''):
    suffix = Path(urlparse(url).path).suffix.lower()
    if suffix in ALLOWED_IMAGE_EXTENSIONS:
        return '.jpg' if suffix == '.jpeg' else suffix
    return CONTENT_TYPE_EXTENSIONS.get(str(content_type or '').split(';', 1)[0].lower(), '.jpg')


def live_comp_asset_filename(url, content_type=''):
    digest = hashlib.sha256(url.encode('utf-8')).hexdigest()
    return f'{digest}{image_extension_for_url(url, content_type)}'


def download_live_comp_image(url):
    request_obj = urllib.request.Request(url, headers={'User-Agent': 'JCC-Lineup-Manager/1.0'})
    with urllib.request.urlopen(request_obj, timeout=15) as response:
        content_type = response.headers.get('Content-Type', '')
        if not str(content_type).lower().startswith('image/'):
            raise ValueError('图片地址返回的不是图片')
        return response.read(), content_type


def cache_live_comp_image(url):
    if is_local_live_comp_asset_url(url) or not is_remote_image_url(url):
        return url
    data, content_type = download_live_comp_image(url)
    filename = live_comp_asset_filename(url, content_type)
    asset_dir = Path(current_app.config['LIVE_COMPS_ASSET_DIR'])
    asset_dir.mkdir(parents=True, exist_ok=True)
    target_path = asset_dir / filename
    if not target_path.exists():
        target_path.write_bytes(data)
    return f'{LIVE_COMP_ASSET_ROUTE}/{filename}'


def validate_live_comp_asset_filename(filename):
    filename = str(filename or '')
    if not filename or Path(filename).name != filename:
        raise ValueError('图片文件名无效')
    if Path(filename).suffix.lower() not in ALLOWED_IMAGE_EXTENSIONS:
        raise ValueError('图片格式不支持')
    return filename


def write_live_comp_asset(filename, data):
    filename = validate_live_comp_asset_filename(filename)
    asset_dir = Path(current_app.config['LIVE_COMPS_ASSET_DIR'])
    asset_dir.mkdir(parents=True, exist_ok=True)
    target_path = asset_dir / filename
    if not target_path.exists():
        target_path.write_bytes(data)
    return f'{LIVE_COMP_ASSET_ROUTE}/{filename}'


def live_comp_image_total(payload):
    return sum(
        1 + len(item['heroImages']) + len((item.get('formationDetails') or {}).get('portraits', []))
        for tier in TIER_ORDER
        for item in payload['tiers'].get(tier, [])
    )


def cache_live_comps_payload_images(payload, progress_callback=None, *, cache_image=None):
    cache_image = cache_image or cache_live_comp_image
    payload = normalize_live_comps_payload(payload)
    total_images = live_comp_image_total(payload)
    image_done = 0
    item_done = 0
    item_total = sum(len(payload['tiers'].get(tier, [])) for tier in TIER_ORDER)
    for tier in TIER_ORDER:
        for item in payload['tiers'].get(tier, []):
            item['mainAvatar'] = cache_image(item.get('mainAvatar'))
            image_done += 1
            if progress_callback:
                progress_callback({
                    'stage': 'downloading_images',
                    'image_done': image_done,
                    'image_total': total_images,
                    'item_done': item_done,
                    'item_total': item_total,
                    'current_item': item.get('title') or str(item.get('id') or ''),
                })
            item['heroImages'] = [cache_image(src) for src in item.get('heroImages', [])]
            image_done += len(item['heroImages'])
            details = item.get('formationDetails')
            if details and details.get('portraits'):
                portraits = [cache_image(url) for url in details['portraits']]
                item['formationDetails'] = {**details, 'portraits': portraits}
                image_done += len(portraits)
            item_done += 1
            if progress_callback:
                progress_callback({
                    'stage': 'downloading_images',
                    'image_done': image_done,
                    'image_total': total_images,
                    'item_done': item_done,
                    'item_total': item_total,
                    'current_item': item.get('title') or str(item.get('id') or ''),
                })
    return payload


def get_live_comps_page(payload, tier, page, page_size):
    items = payload['tiers'].get(tier, [])
    total = len(items)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(max(page, 1), total_pages)
    start = (safe_page - 1) * page_size
    end = start + page_size
    return {
        'tier': tier,
        'items': items[start:end],
        'total': total,
        'page': safe_page,
        'page_size': page_size,
        'total_pages': total_pages,
    }


def flatten_live_comps(payload):
    items = []
    for tier in TIER_ORDER:
        items.extend(payload['tiers'].get(tier, []))
    return items


def find_live_comp(payload, live_comp_id):
    for item in flatten_live_comps(payload):
        if str(item.get('id')) == str(live_comp_id):
            return item
    return None


def public_live_comp_item(item):
    """Strip hidden provider codes while exposing the optional detail affordance."""
    result = dict(item)
    result.pop('tftCode', None)
    result.pop('formationDetails', None)
    return result


def public_live_comp_details(item):
    details = item.get('formationDetails') if isinstance(item, dict) else None
    if not isinstance(details, dict):
        return None
    return {
        'version': details.get('version', 1),
        # Older uploads indexed the homepage roster when rendering a board portrait.
        'heroImages': details.get('portraits', item.get('heroImages', [])),
        'units': [unit for unit in details.get('units', []) if isinstance(unit, dict)][:28],
        'season_id': details.get('season_id'),
    }


def load_live_comp_global_stats():
    today = now_text()[:10]
    total_row = get_db().execute(
        '''SELECT total_copy_count, created_at, updated_at
           FROM live_comp_global_stats
           WHERE stats_key = 'global' ''',
    ).fetchone()
    daily_row = get_db().execute(
        '''SELECT copy_count, updated_at
           FROM live_comp_global_daily_stats
           WHERE copy_date = ?''',
        (today,),
    ).fetchone()
    return {
        'today_copy_count': int(daily_row['copy_count']) if daily_row else 0,
        'total_copy_count': int(total_row['total_copy_count']) if total_row else 0,
        'copy_updated_at': (daily_row['updated_at'] if daily_row else None) or (total_row['updated_at'] if total_row else None),
    }


def increment_live_comp_global_copy_count():
    db = get_db()
    now = now_text()
    today = now[:10]
    db.execute(
        '''
        INSERT INTO live_comp_global_stats (stats_key, total_copy_count, created_at, updated_at)
        VALUES ('global', 1, ?, ?)
        ON CONFLICT(stats_key)
        DO UPDATE SET
            total_copy_count = live_comp_global_stats.total_copy_count + 1,
            updated_at = excluded.updated_at
        ''',
        (now, now),
    )
    db.execute(
        '''
        INSERT INTO live_comp_global_daily_stats (copy_date, copy_count, created_at, updated_at)
        VALUES (?, 1, ?, ?)
        ON CONFLICT(copy_date)
        DO UPDATE SET
            copy_count = live_comp_global_daily_stats.copy_count + 1,
            updated_at = excluded.updated_at
        ''',
        (today, now, now),
    )
    db.commit()
    return load_live_comp_global_stats()


def build_admin_live_comp_stats_payload(payload, updated_at, is_valid, season=None, manifest=None, page=1, page_size=20):
    listing = get_missing_live_comps_page(payload, page, page_size)
    return {
        'items': listing['items'],
        'total': listing['total'],
        'page': listing['page'],
        'page_size': listing['page_size'],
        'total_pages': listing['total_pages'],
        'updated_at': updated_at,
        'season': {
            'id': (season or {}).get('id'),
            'name': (season or {}).get('name'),
            'status': (season or {}).get('status'),
        },
        'source_meta': {
            **payload.get('meta', {}),
            'is_valid': is_valid,
        },
        **load_live_comp_global_stats(),
    }


def get_combined_live_comps_page(payload, page, page_size):
    items = flatten_live_comps(payload)
    total = len(items)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(max(page, 1), total_pages)
    start = (safe_page - 1) * page_size
    end = start + page_size
    return {
        'items': items[start:end],
        'total': total,
        'page': safe_page,
        'page_size': page_size,
        'total_pages': total_pages,
    }


def get_missing_live_comps_page(payload, page, page_size):
    items = [item for item in flatten_live_comps(payload) if not item.get('hasCode')]
    total = len(items)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(max(page, 1), total_pages)
    start = (safe_page - 1) * page_size
    end = start + page_size
    return {
        'items': items[start:end],
        'total': total,
        'page': safe_page,
        'page_size': page_size,
        'total_pages': total_pages,
    }


def parse_positive_int(raw_value, default=1):
    try:
        return max(int(raw_value or default), 1)
    except (TypeError, ValueError):
        return default


def require_live_comps_upload_token():
    expected = current_app.config.get('LIVE_COMPS_UPLOAD_TOKEN', '')
    provided = request.headers.get('X-Upload-Token', '')
    if not expected or provided != expected:
        return jsonify({'error': '上传令牌无效'}), 401
    return None


def write_live_comps_payload(payload):
    write_live_comps_payload_for_season(DEFAULT_LIVE_COMPS_SEASON_ID, payload)


def write_live_comps_payload_for_season(season_id, payload, progress_callback=None, backup_path=None):
    validate_live_comps_payload(payload)
    cached = cache_live_comps_payload_images(payload, progress_callback=progress_callback)
    safe_season_id = canonical_season_id(season_id) or DEFAULT_LIVE_COMPS_SEASON_ID
    ensure_live_comps_season(safe_season_id)
    data_path = season_data_path(safe_season_id)
    backup_path = Path(backup_path or current_app.config['LIVE_COMPS_BACKUP_PATH'])
    data_path.parent.mkdir(parents=True, exist_ok=True)
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    from live_comp_version_service import save_version
    # CLI uploads retain their existing direct-publish contract.
    save_version(safe_season_id, cached, '令牌上传.json', publish=True, source_payload=payload,
                 manual_codes=load_manual_code_overlay(manual_code_dir(), safe_season_id),
                 inherit_codes=True, backup_path=backup_path)
