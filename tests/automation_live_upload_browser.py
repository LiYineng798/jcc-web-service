"""Run locally with Playwright Chromium from a clean Web worktree."""
import json
import os
import re
import secrets
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from werkzeug.serving import make_server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ['JCC_PROCESS_ROLE'] = 'season-worker'
from app import create_app
from live_comp_upload_service import start_live_comp_upload_worker, stop_live_comp_upload_worker
from live_comp_version_service import save_version

SEASON = 's17-star-god'


def sample(code):
    url = '/api/live-comps/assets/unit.png'
    return {'tiers': {'S': [{'id': 'unit', 'title': '测试阵容', 'tier': 'S', 'mainAvatar': url,
                             'heroImages': [url], 'jccCode': code}]}}


def exercise(browser, base, password):
    admin = browser.new_page(base_url=base)
    assert admin.request.post('/api/login', data={'account': 'localadmin', 'password': password}).ok
    admin.goto('/admin')
    admin.locator('[data-admin-tab=users]:visible').click()
    admin.get_by_role('button', name='AI 自动化账号', exact=True).click()
    admin.get_by_role('button', name='创建自动化账号').click()
    dialog = admin.get_by_role('dialog')
    dialog.locator('[name=username]').fill('upload_bot')
    dialog.locator('[name=nickname]').fill('上传测试')
    dialog.locator('[name=password]').fill(password)
    dialog.get_by_label('实时阵容上传', exact=True).select_option('publish')
    dialog.locator(f'[name=live_comp_upload_seasons][value="{SEASON}"]').check()
    dialog.get_by_role('button', name='创建账号', exact=True).click()
    expect(dialog.get_by_text('上传测试 (@upload_bot)')).to_be_visible()
    expect(dialog.get_by_text(f'实时阵容上传 · 可直接上线 · {SEASON}', exact=True)).to_be_visible()
    bot = browser.new_page(base_url=base, viewport={'width': 390, 'height': 844}, color_scheme='dark')
    assert bot.request.post('/api/login', data={'account': 'upload_bot', 'password': password}).ok
    bot.goto('/admin#live-upload')
    form = bot.locator('.assistant-live-upload')
    expect(form.get_by_label('赛季', exact=True)).to_have_value(SEASON)
    for code, action, outcome in [('', '保存草稿', '已保存草稿'), ('#NEW', '直接上线', '已上线')]:
        form.get_by_label('阵容 JSON').set_input_files({'name': 'rank.json', 'mimeType': 'application/json',
                                                    'buffer': json.dumps(sample(code)).encode()})
        form.get_by_role('button', name='解析文件').click()
        expect(form.get_by_text('rank.json', exact=True)).to_be_visible()
        if not code:
            expect(form.get_by_role('button', name='直接上线')).to_have_count(0)
        form.get_by_role('button', name=action, exact=True).click()
        expect(form.get_by_role('status')).to_contain_text(re.compile('已排队|准备图片|正在保存版本|已保存草稿|已上线'))
        bot.reload()
        expect(form.get_by_role('status')).to_have_text(outcome, timeout=20000)
        assert bot.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
        if not code:
            form.get_by_role('button', name='选择新文件').click()
            bot.set_viewport_size({'width': 1280, 'height': 800})
            bot.emulate_media(color_scheme='light')
    link = form.get_by_role('link', name='查看线上榜单')
    expect(link).to_have_css('text-decoration-line', 'none')
    # Flex items blockify inline-flex in the computed display value.
    expect(link).to_have_css('display', re.compile(r'^(?:inline-)?flex$'))
    expect(link).to_have_css('align-items', 'center')
    expect(link).to_have_css('justify-content', 'center')
    reset = form.get_by_role('button', name='选择新文件')
    assert link.evaluate('el => el.offsetHeight') == reset.evaluate('el => el.offsetHeight') >= 40
    assert link.evaluate('el => el.offsetTop') == reset.evaluate('el => el.offsetTop')
    link.click()
    expect(bot.get_by_text('测试阵容', exact=True).first).to_be_visible()
    versions = '/api/admin/live-comps/versions/' + SEASON
    history = next(item for item in admin.request.get(versions).json()['items'] if item['status'] == 'history')
    preview = admin.request.get(versions + '/' + history['id']).json()
    csrf = admin.request.get('/api/me').json()['csrf_token']
    assert admin.request.post(versions + '/' + history['id'] + '/publish', headers={'X-CSRF-Token': csrf},
                              data={'revision': preview['revision'], 'active_revision': preview['active_revision']}).ok
    assert bot.request.get('/api/live-comps?season=' + SEASON).json()['items'][0]['jccCode'] == '#OLD'


def main():
    with tempfile.TemporaryDirectory(dir=ROOT / 'instance') as folder:
        root = Path(folder)
        password = secrets.token_hex(16) + 'Ab1'
        app = create_app({'DATABASE': str(root / 'local.db'), 'DATABASE_URL': 'sqlite:///local',
                          'ADMIN_USERNAME': 'localadmin', 'ADMIN_PASSWORD': password,
                          'SECRET_KEY': secrets.token_hex(), 'LIVE_COMPS_DATA_PATH': str(root / 'live.json'),
                          'LIVE_COMPS_UPLOAD_JOB_DIR': str(root / 'jobs'), 'LIVE_COMPS_ASSET_DIR': str(root / 'assets'),
                          'LIVE_COMPS_SEASON_DIR': str(root / 'seasons'), 'LIVE_COMPS_MANUAL_CODE_DIR': str(root / 'codes'),
                          'LIVE_COMPS_SEASON_MANIFEST_PATH': str(root / 'manifest.json')})
        (root / 'assets').mkdir()
        Image.new('RGB', (8, 8)).save(root / 'assets/unit.png')
        with app.app_context():
            save_version(SEASON, sample('#OLD'), 'initial.json', publish=True)
        worker = start_live_comp_upload_worker(app)
        server = make_server('127.0.0.1', 0, app, threaded=True)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                try:
                    exercise(browser, f'http://127.0.0.1:{server.server_port}', password)
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()
            stop_live_comp_upload_worker(app)
            worker.join()
    print('Desktop and mobile live upload, draft, publication and rollback passed.')


if __name__ == '__main__':
    main()
