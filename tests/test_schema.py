def test_schema_creates_required_tables(fresh_app):
    response = fresh_app.test_client().get('/api/health')
    assert response.status_code == 200
    assert response.get_json()['ok'] is True

    table_names = fresh_app.get_table_names()
    assert 'users' in table_names
    assert 'lineups' in table_names
    assert 'likes' in table_names
    assert 'copy_events' in table_names
    assert 'cache_state' in table_names
    assert 'audit_logs' in table_names
    assert 'visit_events' in table_names


def test_seeded_and_empty_db_startups_produce_the_same_schema_and_admin(app, fresh_app):
    from db import get_db

    def startup_state(application):
        with application.app_context():
            db = get_db()
            schema = db.execute('SELECT type, name, sql FROM sqlite_master ORDER BY type, name')
            objects = [tuple(row) for row in schema]
            users = db.execute('SELECT username, role, status FROM users')
            return objects, [tuple(row) for row in users]

    assert app.config['DATABASE'] != fresh_app.config['DATABASE']
    initial = startup_state(fresh_app)
    assert initial[1] == [(fresh_app.config['ADMIN_USERNAME'], 'admin', 'active')]
    assert startup_state(app) == initial


def test_patch_notes_table_and_columns_exist(app):
    assert 'patch_notes' in app.get_table_names()
    with app.app_context():
        from db import get_db
        columns = get_db().execute('PRAGMA table_info(patch_notes)').fetchall()
    names = {row['name'] for row in columns}
    assert {
        'id',
        'title',
        'version',
        'source_url',
        'summary_markdown',
        'original_text',
        'status',
        'published_at',
        'created_at',
        'updated_at',
    }.issubset(names)
