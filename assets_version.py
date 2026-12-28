"""Static asset versioning for cache busting.

`static_v('app.js')` renders `/static/app.js?v=<stamp>` where the stamp is the
newest mtime among every JS/CSS file under static/, computed once per process.
A deploy (`git pull`) refreshes the mtimes, so long-lived `Cache-Control:
immutable` headers on /static stay safe without a manual version constant.
"""

from datetime import datetime, timedelta, timezone
from math import ceil
from pathlib import Path

from flask import request, url_for

STATIC_ROOT = Path(__file__).resolve().parent / 'static'
BEIJING = timezone(timedelta(hours=8))

_stamp = None
_season_data_stamp = None


def asset_stamp():
    global _stamp
    if _stamp is None:
        newest = 0
        for pattern in ('**/*.js', '**/*.css'):
            for path in STATIC_ROOT.glob(pattern):
                newest = max(newest, path.stat().st_mtime_ns)
        _stamp = str(newest or 0)
    return _stamp


def static_v(filename):
    return f"{url_for('static', filename=filename)}?v={asset_stamp()}"


def season_data_stamp():
    """Return one deploy-local version for mutable season JSON metadata."""
    global _season_data_stamp
    if _season_data_stamp is None:
        newest = 0
        season_root = STATIC_ROOT / 'season-data'
        for path in season_root.rglob('*.json'):
            newest = max(newest, path.stat().st_mtime_ns)
        _season_data_stamp = str(newest or 0)
    return _season_data_stamp


def christmas_schedule():
    """Annual Beijing time window, inclusive start and exclusive end."""
    now = datetime.now(BEIJING)
    start = now.replace(month=12, day=22, hour=0, minute=0, second=0, microsecond=0)
    end = start.replace(day=29)
    active = start <= now < end
    if now >= end:
        start = start.replace(year=now.year + 1)
    next_change = end if active else start
    return {
        'christmas_active': active,
        'seasonal_delay_ms': ceil((next_change - now).total_seconds() * 1000),
    }


def register_asset_helpers(app):
    @app.context_processor
    def seasonal_assets():
        return christmas_schedule()

    @app.after_request
    def cache_versioned_assets(response):
        # Match the production static cache for versioned UI assets served by Flask.
        # Never extend caching for season packages, HTML or unversioned files.
        if request.endpoint != 'static' or response.status_code not in (200, 304):
            return response
        name = request.view_args['filename']
        script = '/' not in name and name.endswith(('.css', '.js'))
        artwork = name.startswith(('s19-odds/', 'starlight/')) and name.endswith(('.webp', '.svg'))
        if (script or artwork) and request.args.get('v') == asset_stamp():
            response.headers['Cache-Control'] = 'private, max-age=3600'
        return response

    app.add_template_global(static_v, name='static_v')
    app.add_template_global(season_data_stamp, name='season_data_stamp')
