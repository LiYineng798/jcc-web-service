from lineups_query import build_list_clauses, lineup_search_candidates


def test_build_list_clauses_uses_default_season_for_public_view():
    clauses, params = build_list_clauses(
        user=None,
        view='all',
        season_id=None,
        default_season_id='s17-star-god',
    )

    assert clauses == ["l.status = 'normal'", 'l.season_id = ?']
    assert params == ['s17-star-god']


def test_build_list_clauses_switches_to_mine_view_scope():
    clauses, params = build_list_clauses(
        user={'id': 7, 'role': 'user'},
        view='mine',
        season_id='s16-legends',
        default_season_id='s17-star-god',
    )

    assert clauses == ["l.status != 'deleted'", 'l.user_id = ?']
    assert params == [7]


def test_build_list_clauses_adds_favorite_filter():
    clauses, params = build_list_clauses(
        user={'id': 3, 'role': 'user'},
        view='favorites',
        season_id='lucky-lantern',
        default_season_id='s17-star-god',
    )

    assert "EXISTS (SELECT 1 FROM favorites f WHERE f.lineup_id = l.id AND f.user_id = ?)" in clauses
    assert 'l.season_id = ?' in clauses
    assert params == [3, 'lucky-lantern', 3]


def test_search_reads_only_scoped_ids_titles_and_update_times(app):
    from db import get_db

    with app.app_context():
        db = get_db()
        owner = db.execute("SELECT id FROM users WHERE role='admin'").fetchone()['id']
        for index, status in enumerate(('normal', 'hidden', 'normal')):
            db.execute(
                '''INSERT INTO lineups(user_id, name, code, status, season_id, created_at, updated_at)
                   VALUES (?, ?, ?, ?, 's17-star-god', '2026-01-01', '2026-01-01')''',
                (owner, f'阵容{index}', f'#CODE{index}', status),
            )
        clauses, params = build_list_clauses(None, 'all', None, 's17-star-god')
        rows = lineup_search_candidates(db, clauses, params)
        assert sorted(row['name'] for row in rows) == ['阵容0', '阵容2']
        assert set(rows[0].keys()) == {'id', 'name', 'updated_at'}
