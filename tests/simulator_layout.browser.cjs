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
  assert.ok(Math.abs(layout.width * 2 / Math.sqrt(3) - layout.height) < .1);
  assert.ok(layout.gaps.every(gap => Math.abs(gap - layout.gap) < .1));
  assert.ok(Math.abs(layout.right) < .1 && Math.abs(layout.bottom) < .1);
}

async function checkPreview(engine) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    await page.goto(`${base}/tools/lineup-simulator?season_id=s19`);
    const hero = id => page.locator(`#heroGroups [data-hero-id="${id}"]`);
    await hero('919981').click();
    const unit = page.locator('#boardGrid .has-unit').first();
    await unit.dblclick();
    await unit.click({button: 'right'});
    await unit.click({button: 'right'});
    await unit.locator('.carry-mark').waitFor();
    assert.match(await unit.locator('.unit-portrait').evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
    assert.ok(await page.locator('#boardSettings').isHidden());
    for (const id of ['919044', '919142', '919022']) await hero(id).click();
    const settings = page.locator('#boardSettings summary');
    await settings.press('Enter');
    await page.locator('#boardOptions select').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#boardOptions').isHidden());
    for (const width of [1440, 320, 390, 600, 768, 1280]) {
      await page.setViewportSize({ width, height: 960 });
      await checkGrid(page);
      const overlap = await unit.evaluate(cell => {
        const marker = cell.querySelector('.carry-mark').getBoundingClientRect();
        return [...cell.querySelectorAll('.unlock-mark, .unit-name, .unit-stars svg:not(.star-palette)')].some(el => {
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
    console.log(`${engine.name()}: equal gaps, seven-cost border, carry, toolbar and detail widths passed`);
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const engine of [chromium, webkit]) await checkPreview(engine);
})().catch(error => { console.error(error); process.exit(1); });
