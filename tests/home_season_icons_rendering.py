"""Run with Python Playwright against serve_home_cards_preview.py or HOME_CARD_PREVIEW_URL."""
import os
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get('HOME_CARD_PREVIEW_URL', 'http://127.0.0.1:5136')
SEASONS = [
    ('s19-music', 'S19 · 棱彩音乐盛典'), ('s16-5-legends', 'S16.5 · 英雄联盟传奇'),
    ('s16-legends', 'S16 · 英雄联盟传奇'), ('lucky-lantern', '天选福星'),
    ('s20-preview', 'S20 · 新赛季'), ('other', '限时挑战'),
    ('s8-monsters-attack', 'S8·怪兽入侵'), ('returning', 'S11 · 画之灵'),
]


def picker_layout(toggle):
    return toggle.evaluate("""node => {
        const box = node.getBoundingClientRect();
        const heading = node.closest('#listHeading').getBoundingClientRect();
        const style = getComputedStyle(node);
        return [box.x - heading.x, box.y - heading.y, box.width, box.height,
                style.borderRadius, style.boxShadow];
    }""")


def check_icon(parent, icon):
    mark = parent.locator('.home-season-mark.has-icon')
    expect(mark).to_be_visible()
    expect(mark).to_be_empty()
    assert f'/home-icons/{icon}.png' in mark.evaluate("el => getComputedStyle(el, '::before').maskImage")


def check(browser, width, theme):
    page = browser.new_page(viewport={'width': width, 'height': 844}, has_touch=width < 600)
    errors, requests = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: requests.append(urlparse(req.url).path))
    page.add_init_script(f"localStorage.setItem('theme', '{theme}')")
    manifest = {'default_season_id': SEASONS[0][0],
                'seasons': [{'id': key, 'name': name} for key, name in SEASONS]}
    for path in ('live-comps/seasons', 'lineup-seasons'):
        page.route('**/api/' + path, lambda route: route.fulfill(json=manifest))
    page.route('**/api/live-comps/summary?*', lambda r: r.fulfill(json={'updated_at': '2026-01-01T12:34:00'}))
    for path in ('live-comps', 'lineups'):
        page.route('**/api/' + path + '?*', lambda r: r.fulfill(json={'items': [], 'total': 31}))
    page.route('**/home-icons/s8.png*', lambda route: route.abort())
    page.goto(BASE)
    toggle = page.locator('#seasonFilterToggle')
    current = toggle.locator('.home-season-mark')
    menu = page.locator('#seasonFilterMenu')
    options = menu.get_by_role('menuitemradio')
    check_icon(toggle, 's19')
    expect(toggle).to_have_accessible_name('切换赛季，当前为 S19 · 棱彩音乐盛典')
    assert page.evaluate('document.documentElement.dataset.theme') == theme
    count = page.locator('#currentDisplayCount')
    latest = page.get_by_role('tab', name='最新', exact=True)
    expect(count).to_have_text('31 套实时阵容')
    compact = picker_layout(toggle)
    latest.click()
    expect(count).to_have_text('31 套阵容')
    assert picker_layout(toggle) == compact
    page.get_by_role('tab', name='实时阵容排行', exact=True).click()
    expect(count).to_have_text('31 套实时阵容')
    toggle.press('ArrowDown')
    expect(options.first).to_be_focused()
    expect(options).to_have_count(len(SEASONS))
    expect(options.nth(3)).to_have_text('S4.5 · 天选福星✓')
    for i, icon in enumerate(('s19', 's16', 's16', 's4_5', 'default', 'default', 'default', 's11')):
        check_icon(options.nth(i), icon)
    assert menu.evaluate('el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    expect(toggle).to_be_focused()
    check_icon(toggle, 's16')
    expect(toggle).to_have_accessible_name('切换赛季，当前为 S16.5 · 英雄联盟传奇')
    expect(count).to_have_text('31 套实时阵容')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    stamp = page.locator('#liveCompsUpdatedAt').bounding_box()
    box = toggle.bounding_box()
    assert abs(stamp['y'] + stamp['height'] / 2 - box['y'] - box['height'] / 2) <= 1
    assert picker_layout(toggle) == compact
    latest.click()
    expect(count).to_have_text('31 套阵容')
    expect(toggle).to_have_accessible_name('切换赛季，当前为 S16.5 · 英雄联盟传奇')
    check_icon(toggle, 's16')
    assert picker_layout(toggle) == compact
    for i, icon in ((2, 's16'), (4, 'default'), (5, 'default'), (6, 'default')):
        toggle.click()
        expect(options.nth(i).locator('.season-option-label')).to_have_text(SEASONS[i][1])
        options.nth(i).click()
        check_icon(toggle, icon)
        expect(toggle).to_have_accessible_name('切换赛季，当前为 ' + SEASONS[i][1])
        expect(menu).to_be_hidden()
        assert picker_layout(toggle) == compact
    assert '/static/home-icons/s8.png' in requests
    assert '/static/home-icons/s20.png' not in requests
    toggle.click()
    page.keyboard.press('Escape')
    expect(toggle).to_be_focused()
    page.locator('#searchToggle').click()
    expect(page.locator('#searchInput')).to_be_focused()
    page.keyboard.press('Escape')
    if width == 390:
        # If both the real asset and the default fail, the picker still has a readable label.
        page.route('**/home-icons/default.png*', lambda route: route.abort())
        page.reload()
        for i, short in ((4, 'S20'), (5, '限时挑战'), (6, 'S8')):
            toggle.click()
            options.nth(i).click()
            expect(current).to_have_text(short)
    page.locator('#lineupLibrary a[data-home-library="decks"]').click()
    expect(page.locator('#deckPortalToggle')).to_be_visible()
    expect(page.locator('#deckLibrary .home-library-switch [aria-current]')).to_have_text('卡组库')
    assert '/static/home-icons/lineups.png' in requests and '/static/home-icons/orange.png' in requests
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        for engine in (p.chromium, p.webkit):
            browser = engine.launch()
            for size, appearance in ((320, 'light'), (390, 'dark'), (601, 'light'), (768, 'light'), (1440, 'dark')):
                check(browser, size, appearance)
                print(engine.name, size, appearance, 'OK')
            browser.close()
