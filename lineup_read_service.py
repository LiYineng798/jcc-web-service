from db import get_db
from lineup_cache import (
    get_home_view_cache,
    home_view_cache_key,
    set_home_view_cache,
)
from lineup_alias_service import active_search
from lineups_query import (
    build_list_clauses,
    count_lineups,
    cross_season_titles,
    fetch_lineup_rows,
    lineup_search_candidates,
    matching_lineup_ids,
)
from lineups_serialization import serialize_lineup_row
from lineups_utils import (
    DEFAULT_LINEUP_SEASON_ID,
    canonical_lineup_season_id,
    lineup_is_visible_to_user,
    lineup_row,
    lineup_season_manifest,
)
from recommendation import recommended_scores
from scoring import rising_map, score_map


def build_home_stats_payload():
    db = get_db()
    row = db.execute(
        "SELECT COUNT(*) AS total FROM lineups WHERE status = 'normal'"
    ).fetchone()
    return {'total_public_lineups': int(row['total'] or 0)}


def matching_other_seasons(user, query, current):
    """Only invoked by the explicit cross-season action on an empty result."""
    if not query or len(query) > 80:
        return []
    ids = [s['id'] for s in lineup_season_manifest()['seasons'] if s['id'] != current]
    if not ids:
        return []
    db = get_db()
    search = active_search(db, query)
    found = set()
    for row in cross_season_titles(db, user, ids):
        season = row['season_id']
        if season not in found and search.score(row['name']):
            found.add(season)
            if len(found) == len(ids):
                break
    return [season for season in ids if season in found]


def build_lineups_list_payload(user, view, sort, query, season_id, wants_page, page=None, page_size=None):
    if view in {'mine', 'favorites'} and not user:
        if wants_page:
            return {'items': [], 'total': 0, 'page': 1, 'page_size': page_size, 'total_pages': 1}
        return []

    db = get_db()
    cache_key = home_view_cache_key(
        db,
        user['id'] if user else None,
        user['role'] if user else None,
        view,
        sort,
        query,
        season_id,
        wants_page,
        page,
        page_size,
    )
    cached = get_home_view_cache(cache_key)
    if cached is not None:
        return cached

    season_id = canonical_lineup_season_id(season_id)
    default_season_id = lineup_season_manifest().get('default_season_id', DEFAULT_LINEUP_SEASON_ID)
    clauses, params = build_list_clauses(user, view, season_id, default_season_id)
    ranked_tab = sort in {'hot', 'ss', 'rising', 'recommended'}
    if query or ranked_tab:
        if query:
            search = active_search(db, query)
            candidates = lineup_search_candidates(db, clauses, params)
            relevance = {row['id']: key for row in candidates
                         if (key := search.sort_key(row['name'], row['updated_at']))}
            lineup_ids = list(relevance)
        else:
            lineup_ids = matching_lineup_ids(db, clauses, params)
        scores = score_map(db=db) if lineup_ids else {}
        if sort == 'ss':
            lineup_ids = [lineup_id for lineup_id in lineup_ids if scores.get(lineup_id, {}).get('rank_level') == 'SS']
            lineup_ids.sort(key=lambda lineup_id: (-scores.get(lineup_id, {}).get('score', 0), lineup_id))
        elif sort == 'rising' and lineup_ids:
            trend_scores = rising_map(db=db)
            lineup_ids.sort(key=lambda lineup_id: (-trend_scores.get(lineup_id, 0), -scores.get(lineup_id, {}).get('score', 0), lineup_id))
        elif sort == 'recommended' and lineup_ids:
            rec_scores = recommended_scores(user=user, scores=scores, db=db)
            lineup_ids.sort(key=lambda lineup_id: (-rec_scores.get(lineup_id, 0), -scores.get(lineup_id, {}).get('score', 0), lineup_id))
        elif sort == 'hot':
            lineup_ids.sort(key=lambda lineup_id: (-scores.get(lineup_id, {}).get('score', 0), lineup_id))
        if query:
            # Other tabs break exact ties only. Latest uses the newest ID in the same second.
            tie_key = relevance.__getitem__ if ranked_tab else lambda key: (*relevance[key], key)
            lineup_ids.sort(key=tie_key, reverse=True)
        total = len(lineup_ids)
        if wants_page:
            total_pages = max(1, (total + page_size - 1) // page_size)
            page = min(page, total_pages)
            start = (page - 1) * page_size
            end = start + page_size
            page_ids = lineup_ids[start:end]
        else:
            page_ids = lineup_ids
        rows = fetch_lineup_rows(
            db,
            clauses,
            params,
            user=user,
            lineup_ids=page_ids,
        )
        rows_by_id = {row['id']: row for row in rows}
        payload = [serialize_lineup_row(rows_by_id[lineup_id], scores, user=user) for lineup_id in page_ids if lineup_id in rows_by_id]
        if query and wants_page:
            for item in payload:
                item['name_matches'] = search.highlights(item['name'])
        if wants_page:
            result = {
                'items': payload,
                'total': total,
                'page': page,
                'page_size': page_size,
                'total_pages': total_pages,
            }
        else:
            result = payload
        set_home_view_cache(cache_key, result)
        return result

    scores = score_map(db=db)
    if wants_page:
        total = count_lineups(db, clauses, params)
        total_pages = max(1, (total + page_size - 1) // page_size)
        page = min(page, total_pages)
        start = (page - 1) * page_size
        rows = fetch_lineup_rows(
            db,
            clauses,
            params,
            user=user,
            limit=page_size,
            offset=start,
        )
        result = {
            'items': [serialize_lineup_row(row, scores, user=user) for row in rows],
            'total': total,
            'page': page,
            'page_size': page_size,
            'total_pages': total_pages,
        }
        set_home_view_cache(cache_key, result)
        return result

    rows = fetch_lineup_rows(db, clauses, params, user=user)
    result = [serialize_lineup_row(row, scores, user=user) for row in rows]
    set_home_view_cache(cache_key, result)
    return result


def build_lineup_detail_payload(lineup_id, user):
    row = lineup_row(lineup_id)
    if not lineup_is_visible_to_user(row, user):
        return None, '阵容不存在', 404
    payload = serialize_lineup_row(row, score_map(), user=user, admin=bool(user and user['role'] == 'admin'))
    if user and (user['id'] == row['user_id'] or user['role'] == 'admin'):
        from lineup_moderation_service import moderation_payload, moderation_row
        payload['moderation'] = moderation_payload(moderation_row(lineup_id))
    return payload, None, 200
