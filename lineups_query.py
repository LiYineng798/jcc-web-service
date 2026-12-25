from __future__ import annotations

from datetime import datetime

from lineups_utils import visibility_clause


def build_list_clauses(user, view, season_id, default_season_id):
    visibility_sql, visibility_params = visibility_clause(user, alias='l')
    clauses = [visibility_sql]
    params = list(visibility_params)
    selected_season_id = season_id or default_season_id
    if selected_season_id:
        clauses.append('l.season_id = ?')
        params.append(selected_season_id)
    if view == 'mine':
        clauses = ["l.status != 'deleted'"]
        params = []
        clauses.append('l.user_id = ?')
        params.append(user['id'])
    if view == 'favorites':
        clauses.append('EXISTS (SELECT 1 FROM favorites f WHERE f.lineup_id = l.id AND f.user_id = ?)')
        params.append(user['id'])
    return clauses, params


def count_lineups(db, clauses, params):
    sql = 'SELECT COUNT(*) AS total FROM lineups l WHERE ' + ' AND '.join(clauses)
    return db.execute(sql, params).fetchone()['total']


def matching_lineup_ids(db, clauses, params):
    sql = 'SELECT l.id FROM lineups l WHERE ' + ' AND '.join(clauses)
    rows = db.execute(sql, params).fetchall()
    return [row['id'] for row in rows]


def lineup_search_candidates(db, clauses, params, *, latest):
    sql = 'SELECT l.id, l.name FROM lineups l WHERE ' + ' AND '.join(clauses)
    if latest:
        sql += ' ORDER BY l.updated_at DESC, l.id DESC'
    return db.execute(sql, params).fetchall()


def cross_season_titles(db, user, seasons):
    visible, params = visibility_clause(user, alias='l')
    placeholders = ','.join('?' for _ in seasons)
    return db.execute(
        f'SELECT l.season_id, l.name FROM lineups l WHERE {visible} AND l.season_id IN ({placeholders})',
        [*params, *seasons],
    )


def fetch_lineup_rows(db, clauses, params, user=None, limit=None, offset=None, lineup_ids=None):
    joins = ['JOIN users owner ON owner.id = l.user_id']
    select_fields = [
        'l.*',
        'owner.username AS owner_username',
        'owner.nickname AS owner_nickname_raw',
        'owner.role AS owner_role',
        'owner.avatar_color AS owner_avatar_color',
        'owner.avatar_preset AS owner_avatar_preset',
        'owner.avatar_expression AS owner_avatar_expression',
    ]
    join_params = []
    if user:
        today = datetime.now().strftime('%Y-%m-%d')
        joins.append('LEFT JOIN likes liked ON liked.lineup_id = l.id AND liked.user_id = ? AND liked.like_date = ?')
        joins.append('LEFT JOIN favorites favored ON favored.lineup_id = l.id AND favored.user_id = ?')
        join_params.extend([user['id'], today, user['id']])
        select_fields.extend([
            'CASE WHEN liked.id IS NULL THEN 0 ELSE 1 END AS is_liked_today',
            'CASE WHEN favored.id IS NULL THEN 0 ELSE 1 END AS is_favorited',
        ])
    else:
        select_fields.extend(['0 AS is_liked_today', '0 AS is_favorited'])

    where_clauses = list(clauses)
    where_params = list(params)
    if lineup_ids is not None:
        if not lineup_ids:
            return []
        placeholders = ','.join('?' for _ in lineup_ids)
        where_clauses.append(f'l.id IN ({placeholders})')
        where_params.extend(lineup_ids)

    sql = 'SELECT ' + ', '.join(select_fields) + ' FROM lineups l ' + ' '.join(joins)
    sql += ' WHERE ' + ' AND '.join(where_clauses)
    # Ranked pages already have a stable ID order, restored by the caller's row lookup.
    if lineup_ids is None:
        sql += ' ORDER BY l.updated_at DESC, l.id DESC'

    query_params = join_params + where_params
    if limit is not None:
        sql += ' LIMIT ?'
        query_params.append(limit)
    if offset is not None:
        sql += ' OFFSET ?'
        query_params.append(offset)
    return db.execute(sql, query_params).fetchall()
