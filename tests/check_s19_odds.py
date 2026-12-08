"""Run against a local preview with STRATEGY_PREVIEW_URL set to its origin."""
import os

from playwright.sync_api import expect, sync_playwright


BASE = os.environ.get('STRATEGY_PREVIEW_URL', 'http://127.0.0.1:5000')


def check(page, mobile):
    page.goto(f'{BASE}/tools/s19-odds')
    directory = page.locator('.directory')
    if mobile:
        directory.locator('summary').press('Enter')
    directory.get_by_role('link', name='增幅节拍').press('Enter')
    page.get_by_label('筛选分组').select_option('高品质奖励（18%）')
    page.get_by_role('searchbox').fill('40金币')
    rows = page.locator('tbody tr:visible')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('5.4%')
    page.get_by_role('searchbox').fill('不存在的奖励')
    expect(page.get_by_role('status').filter(has_text='没有匹配')).to_be_visible()

    page.goto(f'{BASE}/tools/s19-odds?topic=ensemble')
    page.get_by_role('searchbox').fill('塔里克 卡蜜尔')
    expect(rows.first).to_contain_text('塔里克')
    expect(rows.first).to_contain_text('卡蜜尔')
    assert rows.count() < 40
    page.locator('#themeToggle').click()
    page.reload()
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')

    for href in directory.locator('a').evaluate_all('links => links.map(a => a.href)'):
        assert page.goto(href).ok
        page.evaluate("""Promise.all([...document.images].map(image => {
            image.loading = 'eager';
            return image.decode();
        }))""")
        assert page.evaluate("""[document.documentElement, ...document.querySelectorAll('.sheet')]
            .every(el => el.scrollWidth <= el.clientWidth + 1)"""), href


if __name__ == '__main__':
    with sync_playwright() as pw:
        for engine, width in [(pw.chromium, 1280), (pw.webkit, 390), (pw.chromium, 320)]:
            with engine.launch() as browser:
                page = browser.new_page(viewport={'width': width, 'height': 840})
                check(page, width <= 720)
