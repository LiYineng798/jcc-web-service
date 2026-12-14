from datetime import datetime, timedelta

from db import get_db, now_text


def _window_start(minutes):
    now = datetime.now()
    minute = (now.minute // minutes) * minutes
    return now.replace(minute=minute, second=0, microsecond=0).strftime('%Y-%m-%d %H:%M:%S')


def try_consume_quota(db, scope, key, limit, window_minutes):
    """Consume one slot atomically. The caller commits or rolls back the whole operation."""
    if limit <= 0:
        return False
    cursor = db.execute(
        'INSERT INTO rate_limits (scope, key, window_start, attempts) VALUES (?, ?, ?, 1) '
        'ON CONFLICT (scope, key, window_start) DO UPDATE SET attempts = rate_limits.attempts + 1 '
        'WHERE rate_limits.attempts < ?',
        (scope, key, _window_start(window_minutes), limit),
    )
    return cursor.rowcount == 1


def hit_limit(scope, key, limit, window_minutes):
    db = get_db()
    window = _window_start(window_minutes)
    row = db.execute(
        'SELECT attempts FROM rate_limits WHERE scope = ? AND key = ? AND window_start = ?',
        (scope, key, window),
    ).fetchone()
    if row and row['attempts'] >= limit:
        return True
    # Upsert: concurrent first requests in a window must not fail on the unique key.
    db.execute(
        'INSERT INTO rate_limits (scope, key, window_start, attempts) VALUES (?, ?, ?, 1) '
        'ON CONFLICT (scope, key, window_start) DO UPDATE SET attempts = rate_limits.attempts + 1',
        (scope, key, window),
    )
    db.commit()
    return False
