// Run against a local Web preview with node tests/time_card_updates.browser.cjs.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {cards} = require('../static/tools/time-card-updates/cards.json');
const url = (process.env.TIME_CARD_PREVIEW_URL || 'http://127.0.0.1:5168') + '/tools/time-card-updates';

async function check(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({hasTouch: true, reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const search = page.getByRole('searchbox');
    const rows = page.locator('.update-row:not([hidden])');
    const next = page.getByRole('button', {name: '下一张'});
    const previous = page.getByRole('button', {name: '上一张'});
    const cover = page.locator('.update-cover:visible');
    const viewer = page.locator('.update-viewer');
    const trigger = page.getByRole('button', {name: '筛选', exact: true});
    const picker = page.getByRole('dialog', {name: '筛选时间卡片'});
    async function checkFace() {
      await viewer.waitFor();
      const detail = page.locator('article:visible');
      const id = await page.locator('.update-row[aria-current]').getAttribute('data-id');
      const card = cards.find(item => item.id === id);
      assert.deepEqual(await detail.locator('dt').allTextContents(), ['生效回合', '能量', '价值']);
      assert.deepEqual(await detail.locator('dd').allTextContents(), [
        card.rounds.join(' / '), String(card.tier), card.value.toLocaleString('en-US')
      ]);
      assert.equal(await detail.locator('h3').textContent(), card.name);
      const frame = cover.locator('.fortune-card-frame.is-official');
      const box = await frame.boundingBox();
      assert.ok(box && Math.abs(box.height - box.width * 8 / 5) < 1, 'show the full 5:8 card');
      assert.equal(await frame.locator('.fortune-official-title').innerText(), card.name);
      assert.equal(await cover.locator('.update-inscription').innerText(), card.category);
      assert.ok(await frame.locator('.fortune-face-copy').isHidden());
      assert.ok(await viewer.locator('.fortune-face-copy').isVisible());
      assert.equal(await viewer.locator('.fortune-official-title').textContent(), card.name);
      assert.equal(await viewer.locator('img').getAttribute('src'), await cover.locator('img').getAttribute('src'));
    }
    async function selected(row) {
      const id = await row.getAttribute('data-id');
      assert.equal(await page.locator('article:visible').getAttribute('id'), 'detail-' + id);
      assert.equal(await row.getAttribute('aria-current'), 'true');
      await page.waitForURL(location => location.searchParams.get('card') === id, {timeout: 3000});
    }

    await cover.press('Enter');
    await checkFace();
    await page.keyboard.press('Escape');
    await viewer.waitFor({state: 'hidden'});
    assert.ok(await cover.evaluate(el => el === document.activeElement));

    await search.fill('史诗');
    assert.ok(await rows.count() > 1);
    await previous.click();
    await selected(rows.last());
    await next.press('Enter');
    await selected(rows.first());
    assert.ok(await next.evaluate(el => el === document.activeElement));
    await search.fill(await rows.first().getAttribute('data-id'));
    assert.equal(await rows.count(), 1);
    assert.ok(await next.isHidden());

    await page.setViewportSize({width: 390, height: 844});
    await trigger.waitFor();
    assert.ok(await search.isHidden());
    await trigger.tap();
    await picker.waitFor();
    await search.fill('');
    await rows.first().tap();
    await picker.waitFor({state: 'hidden'});
    await selected(rows.first());
    const start = await next.boundingBox();
    const top = (await cover.boundingBox()).y;
    await trigger.tap();
    await rows.last().tap();
    await picker.waitFor({state: 'hidden'});
    await selected(rows.last());
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.ok(Math.abs((await cover.boundingBox()).y - top) < 1);
    await trigger.tap();
    await search.fill('没有这个卡名');
    await picker.getByText('没有匹配的卡片').waitFor();
    await picker.getByRole('button', {name: '关闭筛选'}).tap();
    await selected(rows.last());
    await trigger.tap();
    assert.equal(await search.inputValue(), '');
    await search.fill('史诗');
    assert.ok(await rows.count() > 1);
    await rows.first().tap();
    await selected(rows.first());
    assert.ok(await picker.isHidden());
    await previous.tap();
    await selected(rows.last());
    await cover.tap();
    await checkFace();
    const close = viewer.getByRole('button', {name: '关闭卡面'});
    await page.setViewportSize({width: 640, height: 320});
    assert.ok(await close.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await page.setViewportSize({width: 390, height: 844});
    await close.tap();
    await viewer.waitFor({state: 'hidden'});
    await selected(rows.last());
    await page.waitForFunction(y => {
      const button = document.querySelector('.update-pager [data-step="1"]');
      return Math.abs(button.getBoundingClientRect().y - y) < 2;
    }, start.y, {timeout: 2000});
    await next.tap();
    await selected(rows.first());
    await trigger.press('Enter');
    await search.fill('');
    await search.press('Enter');
    await picker.waitFor({state: 'hidden'});
    await selected(rows.first());
    const changes = 121;
    await next.evaluate((button, count) => {
      for (let i = 0; i < count; i++) button.click();
    }, changes);
    await selected(rows.nth(changes % (await rows.count())));
    assert.deepEqual(errors, []);
    console.log(engine.name(), 'card faces, mobile drawer, filtered paging, keyboard and touch passed');
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of [chromium, webkit]) await check(engine);
})().catch(error => { console.error(error); process.exitCode = 1; });
