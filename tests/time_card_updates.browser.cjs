// Run against a local Web preview with node tests/time_card_updates.browser.cjs.
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const url = (process.env.TIME_CARD_PREVIEW_URL || 'http://127.0.0.1:5168') + '/tools/time-card-updates';

async function check(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({hasTouch: true, reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const search = page.getByRole('searchbox');
    const rows = page.locator('.update-row:visible');
    const next = page.getByRole('button', {name: '下一张'});
    const previous = page.getByRole('button', {name: '上一张'});
    async function selected(row) {
      const id = await row.getAttribute('data-id');
      assert.equal(await page.locator('article:visible').getAttribute('id'), 'detail-' + id);
      assert.equal(await row.getAttribute('aria-current'), 'true');
      await page.waitForURL(location => location.searchParams.get('card') === id, {timeout: 3000});
    }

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
    await page.locator('.update-row[aria-expanded="true"]').waitFor();
    await search.fill('');
    await rows.first().tap();
    const start = await next.boundingBox();
    await previous.tap();
    await selected(rows.last());
    assert.ok(Math.abs((await next.boundingBox()).y - start.y) < 2, 'mobile controls should stay under the thumb');
    await next.tap();
    await selected(rows.first());
    const changes = 121;
    await next.evaluate((button, count) => {
      for (let i = 0; i < count; i++) button.click();
    }, changes);
    await selected(rows.nth(changes % (await rows.count())));
    assert.deepEqual(errors, []);
    console.log(engine.name(), 'filtered paging, keyboard and touch passed');
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of [chromium, webkit]) await check(engine);
})().catch(error => { console.error(error); process.exitCode = 1; });
