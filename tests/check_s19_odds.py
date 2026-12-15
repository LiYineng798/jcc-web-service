"""Run against a local preview with STRATEGY_PREVIEW_URL set to its origin."""
import os

from playwright.sync_api import expect, sync_playwright


BASE = os.environ.get('STRATEGY_PREVIEW_URL', 'http://127.0.0.1:5000')


def check(page, mobile):
    page.goto(f'{BASE}/tools/s19-odds')
    directory = page.locator('.directory')
    if mobile:
        directory.locator('summary').press('Enter')
    links = directory.get_by_role('link')
    expect(links.first).to_have_text('合奏')
    expect(links.nth(1)).to_have_text('合奏奖励')
    expect(directory.locator('a .trait-badge img')).to_have_count(7)
    expect(directory.locator('a[data-detail]')).to_have_count(0)
    if not mobile:
        links.first.hover()
        links.first.focus()
        page.wait_for_timeout(250)
        expect(page.get_by_role('tooltip')).to_be_hidden()
        links.last.scroll_into_view_if_needed()
        y = links.last.bounding_box()['y']
        links.last.click()
        assert abs(links.last.bounding_box()['y'] - y) < 2
        assert page.evaluate('scrollY') == 0
        directory.evaluate('el => el.scrollTop = 100')
        before = directory.evaluate('el => el.scrollTop')
    directory.get_by_role('link', name='增幅节拍').press('Enter')
    if not mobile:
        assert directory.evaluate('el => el.scrollTop') == before
    page.get_by_label('筛选分组').select_option('高品质奖励（18%）')
    page.get_by_role('searchbox').fill('40金币')
    rows = page.locator('tbody tr:visible')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('5.4%')
    page.get_by_role('searchbox').fill('不存在的奖励')
    expect(page.get_by_role('status').filter(has_text='没有匹配')).to_be_visible()

    page.goto(f'{BASE}/tools/s19-odds?topic=ensemble-rewards')
    expect(rows).to_have_count(21)
    page.get_by_label('筛选分组').select_option('阶段 5+')
    page.get_by_role('searchbox').fill('5费卡')
    expect(rows).to_have_count(1)
    expect(rows.locator('.chance')).to_have_text('2%')
    expect(rows.locator('.gold-value')).to_have_text('5')
    page.get_by_role('link', name='查看合奏组合').click()
    expect(rows).to_have_count(40)

    page.goto(f'{BASE}/tools/s19-odds?topic=reunion-show')
    expect(rows).to_have_count(16)
    page.get_by_label('筛选分组').select_option('重聚演出 II')
    page.get_by_role('searchbox').fill('3星')
    expect(rows).to_have_count(1)
    expect(rows.locator('.stars svg')).to_have_count(3)
    page.locator('.topic-info:visible').click()
    expect(page.get_by_role('tooltip')).to_contain_text('16金币')

    page.goto(f'{BASE}/tools/s19-odds?topic=true-damage')
    page.get_by_role('searchbox').fill('2星阿卡丽')
    expect(rows).to_have_count(2)
    akali = rows.first.locator('[data-detail="阿卡丽"]')
    expect(akali.locator('.stars svg')).to_have_count(2)
    expect(akali.locator('.unlock-icon')).to_be_visible()
    akali.click()
    expect(page.get_by_role('tooltip')).to_contain_text('珠光贵气')
    expect(page.locator('#odds-detail .tone-current')).to_have_text(['780', '875'])

    page.goto(f'{BASE}/tools/s19-odds?topic=frontline')
    taric = page.locator('main [data-detail="塔里克"]')
    if mobile:
        taric.tap()
    else:
        taric.hover()
    expect(page.locator('#odds-detail .scaling .tone-gold')).to_have_text('350')
    expect(page.locator('#odds-detail .tone-current')).to_have_text('350')

    page.goto(f'{BASE}/tools/s19-odds?topic=hyperpop')
    page.get_by_label('热力值', exact=True).select_option('350')
    group = page.locator('tbody[data-level="350"]')
    expect(group.locator('th')).to_have_attribute('rowspan', '8')
    page.get_by_role('searchbox').fill('佐伊')
    expect(group.locator('tr:visible th')).to_have_text('350')
    expect(group.locator('th')).to_have_attribute('rowspan', '1')
    page.get_by_role('searchbox').fill('')
    expect(group.locator('tr').first.locator('th')).to_have_attribute('rowspan', '8')

    page.goto(f'{BASE}/tools/s19-odds?topic=seraphine')
    expect(page.locator('.evolution img')).to_have_count(4)
    page.locator('.evolution button').first.click()
    expect(page.get_by_role('tooltip')).to_contain_text('粉丝')

    page.goto(f'{BASE}/tools/s19-odds?topic=ensemble')
    page.get_by_role('searchbox').fill('塔里克 卡蜜尔')
    expect(rows.first).to_contain_text('塔里克')
    expect(rows.first).to_contain_text('卡蜜尔')
    assert rows.count() < 40
    hero = rows.first.locator('[data-detail="塔里克"]')
    expect(hero.locator('img')).to_have_attribute('data-cost', '1')
    tip = page.get_by_role('tooltip')
    if mobile:
        hero.tap()
    else:
        hero.hover()
    expect(tip).to_contain_text('美妙回响')
    expect(tip.locator('.scaling .tone-gold')).to_have_text('275')
    expect(tip.locator('.tone-current')).to_have_text('275')
    expect(tip.locator('.scaling > div > span:last-child')).to_have_text('[275/350/500/650]')
    expect(tip).to_contain_text('海之歌')
    expect(tip.locator('.unlock-condition')).to_have_count(0)
    expect(hero.locator('.unlock-icon')).to_have_count(0)
    expect(tip.locator('.splash')).to_be_visible()
    tip.locator('img').evaluate_all('images => Promise.all(images.map(img => img.decode()))')
    assert tip.locator('.splash').evaluate("""img => {
        const rect = img.getBoundingClientRect();
        return Math.abs(img.offsetWidth - img.parentElement.clientWidth) < 1 &&
            Math.abs(img.offsetHeight - img.parentElement.clientHeight) < 1 &&
            Math.abs(rect.height - rect.width * img.naturalHeight / img.naturalWidth) < 1;
    }""")
    # Artwork and skill icons must shrink by the same factor as the whole card.
    assert tip.evaluate("""card => {
        const scale = card.getBoundingClientRect().width / card.offsetWidth;
        return scale < 1 && ['.splash', 'h4 > img'].every(selector => {
            const img = card.querySelector(selector);
            return Math.abs(img.getBoundingClientRect().width - img.offsetWidth * scale) < 1;
        });
    }""")
    bounds = tip.bounding_box()
    assert 0 <= bounds['x'] and bounds['x'] + bounds['width'] <= page.viewport_size['width']
    if mobile:
        page.locator('h1').tap()
    else:
        page.keyboard.press('Escape')
    expect(tip).to_be_hidden()
    page.get_by_role('searchbox').focus()
    page.keyboard.press('Tab')
    expect(hero).to_be_focused()
    expect(tip).to_contain_text('30/90')
    page.keyboard.press('Escape')
    if not mobile:
        # Tab into a row below the viewport. Automatic scrolling must keep its card open.
        page.get_by_role('searchbox').fill('')
        buttons = page.locator('tbody button')
        index = buttons.evaluate_all('els => els.findIndex(el => el.getBoundingClientRect().top > innerHeight)')
        assert index > 0
        buttons.nth(index - 1).evaluate('el => el.focus({preventScroll: true})')
        page.keyboard.press('Tab')
        expect(buttons.nth(index)).to_be_focused()
        expect(tip).to_be_visible()
    page.goto(f'{BASE}/tools/s19-odds?topic=ensemble')
    tibbers = rows.first.locator('[data-detail="提伯斯"]')
    expect(tibbers.locator('.unlock-icon')).to_be_visible()
    tibbers.scroll_into_view_if_needed()
    if mobile:
        tibbers.tap()
    else:
        tibbers.hover()
    condition = tip.locator('.unlock-condition')
    expect(condition).to_contain_text('解锁条件')
    expect(condition).to_contain_text('2星【安妮】携带着1件装备。')
    expect(condition.locator('.unlock-icon')).to_be_visible()
    condition.scroll_into_view_if_needed()
    expect(condition).to_be_in_viewport()
    assert condition.evaluate('el => el.scrollWidth <= el.clientWidth')
    if mobile:
        tibbers.tap()
        expect(tip).to_be_hidden()
    page.goto(f'{BASE}/tools/s19-odds?topic=emblems')
    emblem = page.locator('[data-detail="离子火花纹章"]').first
    if mobile:
        emblem.tap()
    else:
        emblem.hover()
    recipe = tip.locator('header .recipe')
    expect(recipe).to_have_text('+')
    expect(recipe.locator('img')).to_have_count(2)
    expect(recipe.locator('img').first).to_have_attribute('alt', '负极斗篷')
    expect(recipe.locator('img').last).to_have_attribute('alt', '金铲铲')
    recipe.locator('img').evaluate_all('images => Promise.all(images.map(img => img.decode()))')
    page.goto(f'{BASE}/tools/s19-odds?topic=pack')
    page.get_by_role('searchbox').fill('3星')
    expect(rows.first.locator('.stars').first.locator('svg')).to_have_count(3)
    page.locator('.topic-info:visible').click()
    expect(tip).to_contain_text('黄金强化')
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
                page = browser.new_page(viewport={'width': width, 'height': 840}, has_touch=width <= 720)
                check(page, width <= 720)
