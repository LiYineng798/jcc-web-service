"""Read-only search diagnostics for administrators. Never expose individual journeys."""
from collections import Counter
from datetime import date, datetime, timedelta
import re
from unicodedata import normalize

from flask import current_app

from db import get_db
from device_type import DEVICE_LABELS
from experience_service import NON_ADMIN_SCOPE, SORT_LABELS, normalize_range
from lineup_cache import TimedCache
from lineup_alias_service import active_search
from lineups_utils import lineup_season_manifest
from scoring import score_map


_CACHE = TimedCache(30, 32)
_EVENTS = f'''FROM search_events e LEFT JOIN users u ON u.id=e.user_id
             WHERE e.created_at>=? AND e.created_at<? AND {NON_ADMIN_SCOPE}'''
_SENSITIVE = re.compile(
    r'@|://|(?:\d{1,3}\.){3}\d{1,3}|\d{7,}|#[a-z0-9_+-]{6,}|[a-z0-9_+/=-]{24,}', re.I
)


def _safe_query(query):
    if not isinstance(query, str) or not query.strip() or len(query) > 80:
        return False
    compact = re.sub(r'[\s\u200b-\u200f\ufeff()\-]', '', normalize('NFKC', query))
    return bool(compact) and not _SENSITIVE.search(compact)


def _range(args):
    if args.get('start') or args.get('end'):
        return normalize_range(args.get('start'), args.get('end'))
    days = args.get('days', '7')
    if days not in ('7', '30'):
        raise ValueError('请选择近 7 天或近 30 天')
    end = date.today() - timedelta(days=1)
    start = end - timedelta(days=int(days) - 1)
    first = current_app.config.get('SEARCH_REVIEW_START_DATE')
    if first:
        start = max(start, date.fromisoformat(first))
        if start > end:
            raise ValueError('手动搜索上线后暂无完整自然日，请自选日期')
    return normalize_range(start.isoformat(), end.isoformat())


def _filters(scope, device, season):
    if scope not in ('', 'regular', *SORT_LABELS) or device not in ('', *DEVICE_LABELS):
        raise ValueError('请选择有效的搜索范围和设备')
    if not isinstance(season, str) or len(season) > 100:
        raise ValueError('赛季无效')
    sql = _EVENTS
    params = []
    if season:
        sql += ' AND e.season_id=?'
        params.append(season)
    if device:
        sql += ' AND e.device_type=?'
        params.append(device)
    if scope == 'regular':
        sql += " AND e.sort_key!='ss'"
    elif scope:
        sql += ' AND e.sort_key=?'
        params.append(scope)
    return sql, params


def _add_followups(db, items, dates, scope, device):
    # Read the whole period in order. Filtering first would incorrectly join
    # two searches separated by a different season, device or keyword.
    targets = {(item['season_id'], item['scope'], item['query']): Counter() for item in items}
    rows = db.execute(f'''SELECT e.visitor_key, e.created_at, e.query, e.season_id, e.sort_key,
                                 e.device_type, e.result_count {_EVENTS}
                          ORDER BY e.visitor_key, e.created_at, e.id''', dates)
    def group(event):
        if scope in SORT_LABELS or event['sort_key'] == 'ss':
            return event['sort_key']
        return 'regular'

    seen = set()
    previous = None
    for row in rows:
        if previous is None or row['visitor_key'] != previous['visitor_key']:
            seen.clear()
        elif previous['result_count'] == 0 and row['result_count'] > 0:
            key = (previous['season_id'], group(previous), previous['query'])
            term = row['query']
            if (key in targets and row['season_id'] == key[0] and group(row) == key[1]
                    and (not device or previous['device_type'] == row['device_type'] == device)
                    and term != key[2] and (key, term) not in seen and _safe_query(term)
                    and datetime.fromisoformat(row['created_at']) - datetime.fromisoformat(previous['created_at'])
                    <= timedelta(minutes=3)):
                targets[key][term] += 1
                seen.add((key, term))
        previous = row
    for item in items:
        counts = targets[(item['season_id'], item['scope'], item['query'])]
        if counts:
            term = min(counts, key=lambda q: (-counts[q], q))
            if counts[term] >= 3:
                item['followup'] = {'query': term, 'visitors': counts[term]}


def search_review(args):
    start, end, after = _range(args)
    season, scope, device = (args.get(key, '') for key in ('season', 'scope', 'device'))
    source, filters = _filters(scope, device, season)
    config = current_app.config
    followups = config['SEARCH_REVIEW_FOLLOWUPS']
    cache_key = (config['DATABASE_URL'], config['DATABASE'], start, end, season, scope, device, followups)
    if not current_app.testing and args.get('refresh') != '1':
        cached = _CACHE.get(cache_key)
        if cached is not None:
            return cached
    db = get_db()
    params = [start, after, *filters]
    summary = dict(db.execute(f'''SELECT COUNT(*) AS searches, COUNT(DISTINCT e.visitor_key) AS visitors,
        COUNT(CASE WHEN e.result_count=0 THEN 1 END) AS zero_results {source}''', params).fetchone())
    group = "e.sort_key" if scope in SORT_LABELS else "CASE WHEN e.sort_key='ss' THEN 'ss' ELSE 'regular' END"
    rows = db.execute(f'''SELECT e.query, e.season_id, {group} AS scope_key,
            COUNT(*) AS searches, COUNT(CASE WHEN e.result_count=0 THEN 1 END) AS zero_results,
            COUNT(DISTINCT CASE WHEN e.result_count=0 THEN e.visitor_key END) AS affected
        {source}
        GROUP BY e.query, e.season_id, {group}
        HAVING COUNT(*) >= 5 AND COUNT(CASE WHEN e.result_count=0 THEN 1 END) * 5 >= COUNT(*) * 3
            AND COUNT(DISTINCT CASE WHEN e.result_count=0 THEN e.visitor_key END) >= 3
        ORDER BY affected DESC, zero_results DESC, searches DESC, e.query, e.season_id, scope_key''', params)
    labels = {s['id']: s.get('name') or s['id'] for s in lineup_season_manifest()['seasons']}
    items = []
    for row in rows:
        if not _safe_query(row['query']):
            continue
        items.append({
            'query': row['query'], 'season_id': row['season_id'], 'scope': row['scope_key'],
            'searches': row['searches'], 'zero_results': row['zero_results'], 'affected': row['affected'],
            'zero_pct': round(100 * row['zero_results'] / row['searches'], 1),
        })
        if len(items) == 20:
            break
    if items and followups:
        _add_followups(db, items, (start, after), scope, device)
    for row in db.execute(f'SELECT DISTINCT e.season_id {_EVENTS} ORDER BY e.season_id', (start, after)):
        labels.setdefault(row['season_id'], row['season_id'])
    result = {'start': start, 'end': end, 'seasons': labels, 'summary': summary, 'items': items,
              'followups': followups}
    if not current_app.testing:
        _CACHE.set(cache_key, result)
    return result


def review_search_results(data):
    """Recheck today's public inventory without recording a search or using admin visibility."""
    if not isinstance(data, dict) or not _safe_query(data.get('query')):
        raise ValueError('请输入有效的搜索词')
    season = data.get('season')
    if not isinstance(season, str) or not season or len(season) > 100:
        raise ValueError('请选择赛季')
    db = get_db()
    search = active_search(db, data['query'])
    seasons = [s['id'] for s in lineup_season_manifest()['seasons']]
    counts = {key: 0 for key in seasons}
    matches = []
    if seasons:
        placeholders = ','.join('?' for _ in seasons)
        rows = db.execute(f'''SELECT id, name, season_id, updated_at FROM lineups
            WHERE status='normal' AND season_id IN ({placeholders})''', seasons)
        for row in rows:
            rank = search.sort_key(row['name'], row['updated_at'])
            if rank:
                counts[row['season_id']] += 1
                if row['season_id'] == season:
                    matches.append((rank, row['id'], row['name']))
    matches.sort(reverse=True)
    scores = score_map(db=db) if matches and data.get('scope') == 'ss' else {}
    return {
        'total': counts.get(season),
        'ss': sum(scores.get(key, {}).get('rank_level') == 'SS' for _, key, _ in matches)
              if data.get('scope') == 'ss' else None,
        'titles': [title for _, _, title in matches[:5]],
        'other_seasons': {key: count for key, count in counts.items() if key != season and count},
    }


def compare_search_periods(data):
    """Compare the same term before and after an operator-specified change date."""
    if not isinstance(data, dict) or not _safe_query(data.get('query')):
        raise ValueError('请输入有效的搜索词')
    days, season, scope = data.get('days'), data.get('season'), data.get('scope')
    if days not in (7, 30) or not season or not scope:
        raise ValueError('请选择赛季、范围及对比周期')
    source, params = _filters(scope, data.get('device', ''), season)
    try:
        change = date.fromisoformat(data.get('change', ''))
        first = change - timedelta(days=days)
        last = change + timedelta(days=days)
    except (TypeError, ValueError, OverflowError):
        raise ValueError('请选择有效的调整日期') from None
    if last >= date.today():
        raise ValueError(f'调整后尚不足 {days} 个完整自然日')

    def period(start, end):
        row = get_db().execute(f'''SELECT COUNT(*) AS searches,
                COUNT(CASE WHEN e.result_count=0 THEN 1 END) AS zero_results,
                COUNT(DISTINCT CASE WHEN e.result_count=0 THEN e.visitor_key END) AS affected
            {source} AND e.query=?''',
            [start.isoformat(), (end + timedelta(days=1)).isoformat(), *params, data['query']]).fetchone()
        return {'start': start.isoformat(), 'end': end.isoformat(), **dict(row)}

    return {'before': period(first, change - timedelta(days=1)),
            'after': period(change + timedelta(days=1), last)}
