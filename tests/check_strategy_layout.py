"""Run against the isolated S19 preview with python tests/check_strategy_layout.py."""
import math
import os
import re
from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get('STRATEGY_PREVIEW_URL', 'http://127.0.0.1:5194')


def check_board(page):
    page.goto(f'{BASE}/live-comps/s19/16351')
    cells = page.locator('.formation-cell')
    expect(cells).to_have_count(28)
    names = page.locator('.formation-name')
    for name in ['努努和威朗普', '弗拉基米尔']:
        expect(page.locator('.formation-name', has_text=name)).to_be_visible()
    # Measure visible edges, including empty tiles. Adjacent centers form equilateral triangles.
    tiles = cells.evaluate_all("""cells => cells.map(cell => {
      const tile = cell.querySelector('.formation-floor, .formation-portrait').getBoundingClientRect();
      return [tile.x + tile.width / 2, tile.y + tile.height / 2, tile.width, tile.height];
    })""")
    x0, y0, width, height = tiles[0]
    pitch = tiles[1][0] - x0
    assert pitch > width
    for i, (x, y, w, h) in enumerate(tiles):
        row, col = divmod(i, 7)
        assert abs(w - width) < .05 and abs(h - height) < .05
        assert abs(x - (x0 + (col + (row % 2) / 2) * pitch)) < .1
        assert abs(y - (y0 + row * pitch * math.sqrt(3) / 2)) < .1
    # Check text fragments, including wrapped lines, against their actual cell.
    failures = names.evaluate_all("""labels => labels.filter(label => {
      const cell = label.closest('.formation-cell');
      const bounds = cell.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(label);
      return [...range.getClientRects()].some(r => r.left < bounds.left - 1 ||
        r.right > bounds.right + 1 || r.bottom > bounds.bottom + 1);
    }).map(label => label.textContent)""")
    assert not failures, failures
    board = page.locator('#formationBoard')
    expect(board).to_have_attribute('aria-busy', 'false')
    hero = board.get_by_role('button', name='弗拉基米尔')
    expect(hero.locator('.unlock-mark')).to_have_attribute('src', '/static/tools/lineup-simulator/ui/unlock.png')
    expect(page.get_by_role('button', name='努努和威朗普').locator('.unlock-mark')).to_have_count(0)
    mission = page.locator('.unlock-task').filter(has=page.locator('strong', has_text='弗拉基米尔'))
    expect(mission).to_have_count(1)
    expect(mission.locator('.unlock-mark')).to_have_count(0)
    expect(mission.locator('em')).to_have_text('8级起')
    expect(mission).to_have_attribute('aria-describedby', hero.get_attribute('aria-describedby'))
    expect(mission.locator('.unlock-condition')).to_have_text('仅1个弈子处在战场的前两排。')
    expect(hero).to_have_accessible_description(re.compile(r'8级起\s+仅\s*1个\s*弈子处在战场的前两排。'))
    frame = hero.locator('.formation-portrait')
    read_color = "el => getComputedStyle(el, '::before').backgroundColor"
    frame_color = frame.evaluate(read_color)
    expect(mission.locator('.unlock-avatar')).to_have_css('background-color', frame_color)
    assert page.locator('.formation-items:not(:empty)').evaluate_all("""rows => rows.every(row => {
      const cell = row.closest('.formation-cell').getBoundingClientRect();
      const left = row.firstElementChild.getBoundingClientRect().left;
      const right = row.lastElementChild.getBoundingClientRect().right;
      return Math.abs(left + right - cell.left - cell.right) < .1;
    })""")
    assert page.locator('.formation-unit .unlock-mark').evaluate_all("""marks => marks.every(mark => {
      const box = mark.getBoundingClientRect();
      return [...mark.parentElement.querySelectorAll('.formation-items img')].every(item =>
        item.getBoundingClientRect().right <= box.left + 0.5);
    })""")
    top = board.evaluate('el => el.getBoundingClientRect().top + scrollY')
    hero.press('Enter')
    expect(page.locator('#unitDetail')).to_contain_text('弗拉基米尔')
    expect(mission).to_have_attribute('aria-pressed', 'true')
    assert abs(board.evaluate('el => el.getBoundingClientRect().top + scrollY') - top) < .5
    assert frame.evaluate(read_color) == frame_color
    hero.press('Space')
    expect(mission).to_have_attribute('aria-pressed', 'false')
    mission.click()
    expect(hero).to_have_attribute('aria-pressed', 'true')
    trait = page.locator('.trait-row', has_text='古典乐')
    expect(trait.locator('small b')).to_have_text('6')
    trait.click()
    expect(mission).to_have_attribute('aria-pressed', 'false')
    expect(hero).to_have_attribute('aria-pressed', 'false')
    expect(trait).to_have_attribute('aria-pressed', 'true')
    expect(board.locator('.formation-unit:not(.is-dimmed)')).to_have_count(6)
    page.keyboard.press('Escape')
    expect(board.locator('.is-dimmed')).to_have_count(0)
    expect(trait).to_have_attribute('aria-pressed', 'false')
    page.locator('.toolbox-trigger').click()
    menu = page.locator('.toolbox-panel').bounding_box()
    assert 0 <= menu['x'] and menu['x'] + menu['width'] <= page.viewport_size['width'] + 1
    page.locator('.toolbox-trigger').click()
    panel = page.locator('.board-panel').bounding_box()
    shell = page.locator('.strategy-heading').bounding_box()
    width = page.viewport_size['width']
    assert abs(shell['x'] * 2 + shell['width'] - width) < 1
    assert abs(panel['x'] + panel['width'] - shell['x'] - shell['width']) < 1
    if width >= 960:
        traits = page.locator('.trait-panel').bounding_box()
        assert abs(panel['x'] - traits['x'] - traits['width'] - 32) < 1
        assert abs(panel['width'] - traits['width'] * 2.5) < 1
    else:
        assert abs(panel['width'] - min(720, width - (32 if width <= 720 else 40))) < 1
        assert page.locator('.trait-panel').bounding_box()['y'] > panel['y'] + panel['height']
    if width == 320:
        expect(page.locator('h1 span')).to_have_text(['古典乐', '弗拉基米尔'])


def check_detail_recovery(page):
    # A missing trait file must not take the board, unlocks or public code down with it.
    page.route('**/traits.json?*', lambda route: route.fulfill(status=503), times=1)
    page.goto(f'{BASE}/live-comps/s19/16351')
    expect(page.locator('#traitPanel')).to_contain_text('羁绊资料加载失败')
    expect(page.locator('.formation-unit').first).to_be_visible()
    expect(page.locator('.unlock-task').first).to_be_visible()
    page.locator('#traitPanel button').click()
    expect(page.locator('.trait-row').first).to_be_visible()

    page.route('**/api/live-comps/*/details?*', lambda route: route.abort(), times=1)
    page.reload()
    expect(page.locator('#boardError')).to_contain_text('阵容详情加载失败')
    expect(page.locator('.formation-floor')).to_have_count(28)
    expect(page.locator('#formationBoard')).to_have_attribute('aria-busy', 'false')
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async value => { window.copied = value; } } })""")
    page.route('**/api/live-comps/*/copy?*', lambda route: route.fulfill(status=503), times=1)
    copy = page.locator('#copyLiveComp')
    width = copy.bounding_box()['width']
    copy.click()
    expect(copy).to_have_accessible_name('已复制')
    assert page.evaluate('window.copied') == page.locator('#liveCode').input_value()
    assert abs(copy.bounding_box()['width'] - width) < .5
    expect(page.locator('.jcc-notification.is-success')).to_have_count(0)
    expect(copy).to_have_accessible_name('复制阵容码')
    page.locator('#boardError button').click()
    expect(page.locator('.formation-unit').first).to_be_visible()
    expect(page.locator('#boardError')).to_be_hidden()


def check_frames(frames):
    samples = frames.evaluate_all("""frames => frames.map(frame => {
      const outer = frame.getBoundingClientRect();
      const inner = frame.querySelector('img').getBoundingClientRect();
      const style = getComputedStyle(frame);
      return [frame.dataset.cost, [style.backgroundColor, style.backgroundImage],
        [inner.top - outer.top, outer.right - inner.right, outer.bottom - inner.bottom, inner.left - outer.left]];
    })""")
    assert samples
    palette = {}
    for cost, paint, insets in samples:
        assert all(abs(inset - 2) < .05 for inset in insets), (cost, insets)
        assert palette.setdefault(cost, paint) == paint
    return palette


def check_ensemble(page):
    page.goto(f'{BASE}/tools/s19-smeech')
    picker = page.locator('summary', has_text='选择弈子')
    picker.click()
    for name in ['塔里克', '卡蜜尔', '伊泽瑞尔']:
        page.locator('#hero-options button', has_text=name).click()
    picker.click()
    opener = page.locator('#ensemble-open')
    opener.click()
    options = page.locator('#ensemble-options label')
    expect(options).to_have_count(40)
    expect(options.first).to_contain_text('命中 3 张必选')
    filters = page.locator('#ensemble-filters')
    expect(filters.locator('button')).to_have_count(55)
    renata = filters.get_by_role('button', name='列娜塔', exact=True)
    expect(renata).to_have_text('列娜塔')
    renata.click()
    expect(page.locator('#ensemble-options label:visible').first).to_contain_text('列娜塔')
    page.locator('#ensemble-reset').click()
    costs = filters.locator('.cost-frame').evaluate_all('els => els.map(el => Number(el.dataset.cost))')
    assert costs == sorted(costs) and set(costs) == {1, 2, 3, 4, 5}
    visible = page.locator('#ensemble-options label:visible')
    camille = filters.get_by_role('button', name='卡蜜尔', exact=True)
    taric = filters.get_by_role('button', name='塔里克', exact=True)
    camille.click()
    expect(visible).to_have_count(4)
    expect(filters.get_by_role('button', name='凯南', exact=True)).to_be_disabled()
    taric.click()
    expect(visible).to_have_count(1)
    expect(page.locator('#ensemble-current')).to_have_text('组合 1')
    taric.click()
    expect(visible).to_have_count(4)
    expect(page.locator('#ensemble-apply')).to_be_disabled()
    page.locator('#ensemble-reset').click()
    expect(visible).to_have_count(40)
    taric.click()
    camille.click()
    page.locator('#ensemble-jump').click()
    expect(visible.first).to_be_in_viewport()
    page.locator('#ensemble-apply').click()
    expect(page.locator('#ensemble-preview img')).to_have_count(6)
    team = page.locator('.team').first
    expect(team.locator('h3')).to_have_text('8 人口')
    expect(team.locator('.team-traits')).to_contain_text('合奏（3）')
    expect(team.locator('.team-heroes [data-trait="job_11"]')).to_have_count(3)
    if page.evaluate("matchMedia('(hover: hover)').matches"):
        badge = team.locator('.team-heroes [data-trait="job_11"]').first
        badge.hover()
        expect(page.locator('.smeech-tooltip')).to_have_text('合奏', timeout=300)
        page.keyboard.press('Escape')
        expect(page.locator('.smeech-tooltip')).to_have_count(0)
    team.locator('.team-heroes button', has_text='塔里克').click()
    expect(team.locator('.member-detail')).to_contain_text('合奏')
    opener.click()
    options.nth(1).click()
    page.keyboard.press('Escape')
    expect(opener).to_contain_text('组合 1')
    opener.click()
    filters.get_by_role('button', name='希瓦娜', exact=True).click()
    options.locator('input[value="组合 2"]').check()
    page.locator('#ensemble-apply').click()
    expect(opener).to_contain_text('组合 2')
    opener.click()
    page.locator('#ensemble-clear').click()
    expect(opener).to_contain_text('未选择')
    expect(team.locator('h3')).to_have_text('9 人口')
    expect(team.locator('.team-heroes [data-trait="job_11"]')).to_have_count(0)
    opener.click()
    options.first.click()
    page.locator('#ensemble-apply').click()
    page.locator('#conditions [type=reset]').click()
    expect(opener).to_contain_text('未选择')
    expect(page.locator('#ensemble-preview img')).to_have_count(0)


def check_sona(page):
    page.goto(f'{BASE}/tools/s19-smeech')
    page.locator('summary', has_text='选择弈子').click()
    options = page.locator('#hero-options button:visible')
    expect(options.first).to_be_visible()
    total = options.count()
    page.locator('#hero-search').fill('琴女')
    page.locator('#hero-options button', has_text='娑娜').click()
    team = page.locator('.team').first
    expect(team.locator('.guest-band')).to_have_text('娑娜 客串 K/DA')
    sona = team.locator('.team-heroes button', has_text='娑娜')
    expect(sona.locator('[data-trait="race_15"]')).to_have_attribute('data-tip', 'K/DA（客串）')
    sona.click()
    expect(team.locator('.member-detail')).to_contain_text('K/DA（客串）')
    expect(team.locator('.team-traits')).to_contain_text('K/DA（2）')
    page.locator('#conditions [type=reset]').click()
    expect(options).to_have_count(total)
    expect(page.locator('.team').first).to_be_visible()
    expect(page.locator('.guest-band')).to_have_count(0)


def check_badge_rows(teams, expected):
    rows = teams.locator('.member-badges').evaluate_all("""groups => groups.map(group =>
      [...group.children].map(icon => {
        const box = icon.getBoundingClientRect();
        return [box.left, box.right, box.top + box.height / 2];
      }))""")
    assert any(len(row) == expected for row in rows)
    for row in rows:
        for left, right in zip(row, row[1:]):
            assert left[1] <= right[0] + .1 and abs(left[2] - right[2]) < 1, row


def check_emblems(page):
    page.goto(f'{BASE}/tools/s19-smeech')
    page.locator('[name=excludeUnlocks]').check()
    page.locator('summary', has_text='已有纹章').click()
    add = page.get_by_role('button', name='添加真实伤害纹章')
    add.click()
    teams = page.locator('.team')
    for index, name in enumerate(['妮蔻', '卡特琳娜']):
        team = teams.nth(index)
        portrait = team.locator('.team-heroes button', has_text=name).locator('.cost-frame')
        icon = portrait.locator('.member-emblems img')
        expect(icon).to_have_attribute('src', add.locator('img').get_attribute('src'))
        expect(icon).to_have_attribute('alt', '真实伤害纹章')
        expect(team.locator('.team-traits:last-child')).to_have_count(1)
        icon.scroll_into_view_if_needed()
        icon.evaluate('img => img.decode()')
        item, hero = icon.bounding_box(), portrait.bounding_box()
        assert item['x'] < hero['x'] < item['x'] + item['width'] < hero['x'] + hero['width'] / 2
        if page.evaluate("matchMedia('(hover: hover)').matches"):
            # Scrolling can center the next icon under the old pointer and dismiss the tooltip.
            page.mouse.move(0, 0)
            icon.hover()
            expect(page.locator('.smeech-tooltip')).to_have_text(name + '佩戴真实伤害纹章')
        icon.click()
        expect(team.locator('.member-detail')).to_contain_text('真实伤害（纹章）')

    check_badge_rows(teams, 4)
    for name in ['爵士乐', '古典乐', 'K/DA', '真实伤害']:
        page.get_by_role('button', name=f'添加{name}纹章').click()
    expect(teams.first.locator('.member-emblems img')).to_have_count(5)
    expect(teams.first.locator('.member-emblems:has([alt="真实伤害纹章"])')).to_have_count(2)
    stacked = teams.first.locator('.member-emblems:has(img:nth-child(2)) img')
    expect(stacked.first).to_be_visible()
    first, second = stacked.first.bounding_box(), stacked.nth(1).bounding_box()
    assert first['y'] + first['height'] < second['y']
    check_badge_rows(teams, 5)
    for name in ['爵士乐', '古典乐']:
        page.get_by_role('button', name=f'添加{name}纹章').click()
    expect(teams.first.locator('.member-emblems img')).to_have_count(7)
    check_badge_rows(teams, 6)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#conditions [type=reset]').click()
    expect(teams.first).to_be_visible()
    expect(page.locator('.member-emblems')).to_have_count(0)


def check_solver(page):
    page.goto(f'{BASE}/tools/s19-smeech')
    group = page.locator('.team-traits').first
    expect(group).to_be_visible()
    ids = page.evaluate("""async () => (await (await fetch(document.querySelector('#smeech').dataset.catalog))
      .json()).traits.map(t => [t.name, t.id])""")
    ids_by_name = dict(ids)
    icons = group.locator('li')
    assert icons.count() >= 9
    for entry in icons.all():
        glyph = entry.locator('use')
        name, count = entry.locator('span').last.text_content().split('（')
        assert glyph.get_attribute('href').endswith('#' + ids_by_name[name])
        contributors = page.locator('.team').first.locator(f'.team-heroes [data-trait="{ids_by_name[name]}"]')
        assert count == f'{contributors.count()}）'
    page.locator('#themeToggle').click()
    expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
    page.wait_for_function("""() => [...document.querySelectorAll('.team-traits[open] use')]
      .every(use => use.getBBox().width > 0 && use.getBBox().height > 0)""")
    group.locator('summary').press('Enter')
    expect(icons.first).to_be_hidden()
    page.locator('summary', has_text='选择弈子').click()
    frames = page.locator('#hero-options .cost-frame')
    palette = check_frames(frames)
    assert set(palette) == {'1', '2', '3', '4', '5', '7'}
    assert len({tuple(value) for value in palette.values()}) == len(palette)
    har_gradient = 'linear-gradient(135deg, #adf9f1 0%, #97c9ff 25%, #d8b5ff 50%, #ffeeff 75%, #fff0b3 100%)'
    expected_paint = page.evaluate("""gradient => {
      const style = document.createElement('span').style;
      style.backgroundImage = gradient;
      return style.backgroundImage;
    }""", har_gradient)
    assert palette['7'][1] == expected_paint
    # Require Rakan so the normally filtered seven-cost frame appears in a real result.
    page.locator('[data-hero="919497"]').click()
    expect(page.locator('.team-heroes [data-cost="7"]').first).to_be_visible()
    team = page.locator('.team').first
    mark = team.locator('[data-cost="7"] .unlock-mark').first
    expect(mark).to_be_visible()
    condition = '达到8级后，连续获胜4场，并连续落败3场。'
    if page.evaluate("matchMedia('(hover: hover)').matches"):
        mark.scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        mark.hover()
        tip = page.locator('.smeech-tooltip .unlock-condition')
        expect(tip.locator('strong')).to_have_text('洛 · 解锁条件')
        expect(tip).to_contain_text(condition)
        bounds = tip.bounding_box()
        assert 0 <= bounds['x'] and bounds['x'] + bounds['width'] <= page.viewport_size['width']
        page.keyboard.press('Escape')
        expect(tip).to_have_count(0)
    mark.click()
    expect(team.locator('.member-detail .unlock-condition')).to_contain_text(condition)
    team.locator('.team-heroes button', has_text='洛').first.press('Enter')
    expect(team.locator('.member-detail .unlock-condition')).to_have_count(0)
    for cost, paint in check_frames(page.locator('.team-heroes .cost-frame')).items():
        assert paint == palette[cost]
    assert check_frames(frames) == palette
    return page.locator('.recommendations').bounding_box()


if __name__ == '__main__':
    with sync_playwright() as pw:
        for engine, width in [(pw.chromium, 1440), (pw.chromium, 768),
                              (pw.webkit, 390), (pw.chromium, 320)]:
            with engine.launch() as browser:
                page = browser.new_page(viewport={'width': width, 'height': 900}, color_scheme='light')
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                check_board(page)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                if width in (1440, 390):
                    check_detail_recovery(page)
                results = check_solver(page)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                shell = page.locator('.strategy-heading').bounding_box()
                assert abs(shell['x'] + shell['width'] - results['x'] - results['width']) < 1
                conditions = page.locator('#conditions').bounding_box()
                if width <= 720:
                    assert abs(conditions['width'] - results['width']) < 1
                else:
                    gap = min(40, max(22, width * .03))
                    assert abs(conditions['x'] + conditions['width'] + gap - results['x']) < 1
                check_ensemble(page)
                check_sona(page)
                check_emblems(page)
                assert not errors, errors
                print(f'{engine.name} {width}px passed')
