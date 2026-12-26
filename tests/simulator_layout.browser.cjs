// Run against the isolated S19 preview. Playwright is optional tooling.
const assert = require('node:assert/strict');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BOARD_PREVIEW_URL || 'http://127.0.0.1:5190';

async function checkGrid(page) {
  const layout = await page.locator('#boardGrid').evaluate(board => {
    const cells = [...board.querySelectorAll('.hex-cell')].map(cell =>
      (cell.querySelector('.unit-portrait') || cell.querySelector('.hex-floor')).getBoundingClientRect());
    const bounds = board.getBoundingClientRect();
    const gaps = [];
    for (let i = 0; i < cells.length; i++) {
      const row = Math.floor(i / 7), col = i % 7, a = cells[i];
      if (col < 6) gaps.push(cells[i + 1].left - a.right);
      if (row === 3) continue;
      // Project the center distance onto the normal of the shared sloping edge.
      for (const offset of row % 2 ? [0, 1] : [-1, 0]) {
        if (col + offset < 0 || col + offset > 6) continue;
        const b = cells[i + 7 + offset];
        gaps.push(Math.abs(b.x - a.x) / 2 + (b.y - a.y) * Math.sqrt(3) / 2 - a.width);
      }
    }
    return {
      gap: parseFloat(getComputedStyle(board).getPropertyValue('--hex-gap')), gaps,
      height: cells[0].height, width: cells[0].width,
      right: cells.at(-1).right - bounds.right, bottom: cells.at(-1).bottom - bounds.bottom,
    };
  });
  assert.equal(layout.gaps.length, 63);
  assert.ok(layout.width <= 88);
  assert.ok(Math.abs(layout.width * 2 / Math.sqrt(3) - layout.height) < .1);
  assert.ok(layout.gaps.every(gap => Math.abs(gap - layout.gap) < .1));
  assert.ok(Math.abs(layout.right) < .1 && Math.abs(layout.bottom) < .1);
}

async function checkRecipes(page, unit) {
  const table = page.locator('#itemGrid .recipe-matrix');
  const cell = (row, col) => table.locator(`[data-row="${row}"][data-column="${col}"]`);
  const count = await table.locator('.recipe-part[data-row="0"]').count();
  assert.ok(count > 1);
  assert.equal(await table.locator('.recipe-part[data-column="0"]').count(), count);
  const pairs = await table.locator('button:not(.recipe-part)').evaluateAll(cells =>
    cells.map(({dataset: {row, column, itemId}}) => [row, column, itemId]));
  for (const [row, col, id] of pairs) {
    assert.ok(pairs.some(([r,c,i]) => r === col && c === row && i === id));
  }
  const titan = table.locator('[data-item-id="2012"]').first();
  await titan.hover();
  assert.equal(await table.locator('.recipe-part.is-ingredient').count(), 2);
  assert.match(await page.locator('.recipe-caption').innerText(), /反曲之弓.*锁子甲.*泰坦的坚决/);
  const popup = await page.locator('#detailPopover').boundingBox();
  assert.ok(popup.x + popup.width <= (await table.boundingBox()).x);
  await titan.click();
  assert.equal(await table.locator('[data-item-id="2012"][aria-pressed="true"]').count(), 2);
  await unit.click();
  assert.equal(await unit.locator('.unit-item[data-item-id="2012"]').count(), 1);
  await page.keyboard.press('Escape');
  // The item button must own the drag. Native image dragging can send only a URL.
  await page.evaluate(() => window.scrollTo(0, 0));
  const from = await cell(0, 1).boundingBox(), to = await unit.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 1, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + 40, to.y + 45, { steps: 20 });
  await page.mouse.move(to.x + 42, to.y + 46);
  await page.mouse.up();
  await unit.locator('.unit-item').nth(1).waitFor({timeout: 5000});
  assert.equal(await page.locator('#componentSummary .component-stack').count(), 3);
  await cell(0, 1).focus();
  await page.keyboard.press('ArrowDown');
  assert.ok(await cell(1, 1).evaluate(el => el === document.activeElement));
  const search = page.locator('#itemSearch');
  await search.fill('反曲之弓');
  const result = page.locator('#itemGrid [data-item-id="2012"]');
  assert.equal(await result.count(), 1);
  assert.match(await result.innerText(), /泰坦的坚决/);
  await search.fill('');
  await table.waitFor();
}

async function checkPreview(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    await page.goto(`${base}/tools/lineup-simulator?season_id=s19`);
    const hero = id => page.locator(`#heroGroups [data-hero-id="${id}"]`);
    await hero('919981').click();
    const uniqueFrame = page.locator('#traitSummary [data-tier-rank="5"] .trait-badge-frame');
    await uniqueFrame.evaluate(image => image.decode());
    assert.match(await uniqueFrame.getAttribute('src'), /\/pc-orange\.png$/);
    const unit = page.locator('#boardGrid .has-unit').first();
    await unit.dblclick();
    await unit.click({button: 'right'});
    await unit.click({button: 'right'});
    await unit.locator('.carry-mark').evaluate(image => image.decode());
    await page.locator('.gold-stat img').evaluate(image => image.decode());
    const frame = unit.locator('.lineup-cost-frame-drawn');
    assert.match(await frame.evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
    assert.match(await frame.evaluate(el => getComputedStyle(el).maskImage), /hex-frame-5\.png/);
    assert.ok(await page.locator('#boardSettings').isHidden());
    for (const id of ['919044', '919142', '919022']) await hero(id).click();
    const settings = page.locator('#boardSettings summary');
    await settings.press('Enter');
    await page.locator('#boardOptions select').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#boardOptions').isHidden());
    await checkRecipes(page, unit);
    for (const width of [1440, 320, 390, 600, 768, 1280]) {
      await page.setViewportSize({ width, height: 960 });
      await checkGrid(page);
      const nativeFrame = page.locator('#boardGrid img.lineup-cost-frame').first();
      const drawn = await frame.boundingBox(), native = await nativeFrame.boundingBox();
      assert.ok(Math.abs(drawn.width - native.width) < .1 && Math.abs(drawn.height - native.height) < .1);
      assert.ok(await page.locator('.recipe-matrix').evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
      const overlap = await unit.evaluate(cell => {
        const marker = cell.querySelector('.carry-mark').getBoundingClientRect();
        return [...cell.querySelectorAll('.unlock-mark, .unit-item, .unit-name, .unit-stars .lineup-stars')].some(el => {
          const other = el.getBoundingClientRect();
          return marker.left < other.right && marker.right > other.left && marker.top < other.bottom && marker.bottom > other.top;
        });
      });
      assert.ok(!overlap, `Overlapping carry mark at ${width}px`);
    }
    for (const [selector, width] of [['.hero-button', 265], ['.item-button', 300], ['.trait-row', 300]]) {
      await page.locator(selector).first().hover();
      const card = page.locator('#detailPopover');
      await card.waitFor();
      assert.equal((await card.boundingBox()).width, width);
    }
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#resetButton').click();
    for (const id of ['919141', '919875', '919081', '919897', '919955', '919777']) await hero(id).first().click();
    const heartsteel = page.locator('#traitSummary .trait-row').filter({ hasText: '心之钢' }).locator('.trait-badge-frame');
    const frameFilter = () => heartsteel.evaluate(img => getComputedStyle(img).filter);
    const silverFilter = await frameFilter();
    assert.match(silverFilter, /drop-shadow/);
    await hero('919523').first().click();
    await heartsteel.evaluate(image => image.decode());
    assert.match(await heartsteel.getAttribute('src'), /\/prismatic-rounded\.png$/);
    assert.equal(await frameFilter(), silverFilter);
    console.log(`${engine.name()}: board geometry, carry, recipes, toolbar, detail widths and trait frames passed`);
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of [chromium, webkit]) await checkPreview(engine);
})().catch(error => { console.error(error); process.exit(1); });
