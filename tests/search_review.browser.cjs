// Run against the isolated fixtures in tests/serve_search_device_preview.py.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const base = process.env.SEARCH_DEVICE_PREVIEW_URL || 'http://127.0.0.1:5128';
const api = '/api/admin/experience/search-review';

async function run(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [], requests = [];
    page.setDefaultTimeout(9000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', r => { if (r.url().includes(api)) requests.push(new URL(r.url())); });
    await page.goto(base + '/__preview__/login/admin');
    await page.locator('[data-admin-tab="analytics"]:visible').first().click();
    await page.getByRole('button', { name: '搜索与设备', exact: true }).click();
    await page.locator('.experience-stats').waitFor();
    assert.equal(requests.length, 0);
    await page.getByRole('button', { name: '搜索排查', exact: true }).click();
    const host = page.locator('.search-review');
    const ready = () => host.locator('.review-results:not([aria-busy])').waitFor();
    await ready();
    assert.equal(requests[0].searchParams.get('days'), '7');
    const query = async (start, end) => {
      await host.getByLabel('开始日期').fill(start);
      await host.getByLabel('结束日期').fill(end);
      await host.getByRole('button', { name: '查询', exact: true }).click();
      await ready();
    };
    await query('2025-01-02', '2025-01-02');
    const items = host.locator('.review-record');
    assert.equal(await items.count(), 4);
    assert.equal(await items.locator('img').count(), 0);
    assert.match(await items.first().textContent(), /卡莎8 人/);
    for (const width of [320, 390, 601, 780, 1030, 1150, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await host.evaluate(h => h.scrollWidth <= h.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth + 1), 'overflow at ' + width);
      const aligned = await host.locator('.review-dates input, .review-dates button').evaluateAll(
        nodes => nodes.map(n => n.getBoundingClientRect().height));
      assert.ok(Math.max(...aligned) - Math.min(...aligned) < 1, 'button height mismatch at ' + width);
    }
    const first = items.first().locator('button');
    await first.focus();
    await page.keyboard.press('Enter');
    await host.locator('.review-inventory').waitFor();
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    await host.locator('.review-comparison summary').click();
    await host.getByLabel('调整日期').fill('2025-01-03');
    await host.getByRole('button', { name: '对比', exact: true }).click();
    await host.locator('.review-periods small').waitFor();
    assert.match(await host.locator('.review-periods').textContent(), /搜索 8 次/);
    await items.nth(1).locator('button').click();
    await host.locator('.review-inventory').waitFor();
    assert.match(await host.locator('.review-inventory').textContent(), /本赛季 24 套 · SS 0 套/);
    await items.nth(2).locator('button').click();
    await host.locator('.review-inventory').waitFor();
    assert.match(await host.locator('.review-inventory').textContent(), /S17.*1 套/);
    await page.setViewportSize({width: 390, height: 844});
    const choose = async (name, value) => {
      await host.locator('select[name=' + name + ']').selectOption(value);
      await ready();
    };
    await choose('scope', 'ss');
    assert.equal(await items.count(), 1);
    await choose('device', 'desktop');
    await host.locator('.review-empty').waitFor();
    await choose('season', 's17-star-god');
    assert.match(await host.locator('.review-empty').innerText(), /暂无搜索记录/);
    await page.route('**/search-review?*', r => r.fulfill({status:503, json:{error:'模拟暂时失败'}}), {times:1});
    await host.getByRole('button', {name:'近 30 天'}).click();
    await host.getByRole('button', {name:'重试'}).click();
    await ready();
    assert.equal(requests.at(-1).searchParams.get('days'), '30');
    assert.equal(await host.locator('[role=alert]').count(), 0);
    assert.ok(requests.every(r => !r.searchParams.has('query')));
    assert.deepEqual(errors, []);
    console.log(engine.name(), 'lazy load, filters, responsive layout, public recheck, comparison and retry passed');
  } finally {
    await browser.close();
  }
}

(async () => { for (const engine of [chromium, webkit]) await run(engine); })()
  .catch(error => { console.error(error); process.exit(1); });
