// Run against the isolated preview, never production. Playwright is optional tooling.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BOARD_PREVIEW_URL || 'http://127.0.0.1:5069';
const out = process.env.BOARD_SCREENSHOT_DIR;

async function checkPortraits(page, selector) {
  await page.locator('img.lineup-cost-frame').evaluateAll(frames => Promise.all(frames.map(frame => frame.decode())));
  const results = await page.locator(selector).evaluateAll(images => images.map(img => {
    const crop = img.parentElement;
    const outer = crop.parentElement;
    const a = img.getBoundingClientRect(), b = crop.getBoundingClientRect(), c = outer.getBoundingClientRect();
    const style = getComputedStyle(img);
    const frame = outer.querySelector('.lineup-cost-frame');
    const frameBox = frame?.getBoundingClientRect();
    const prismatic = frame?.classList.contains('lineup-cost-frame-prismatic');
    const [w, h, left, top, innerW, innerH] = prismatic
      ? [148, 161, 5.5, 1.65, 137, 157]
      : [256, 256, 22, 10, 212, 236];
    const frameFits = frame && (frame.matches('img')
      ? frame.naturalWidth === w && frame.naturalHeight === h
      : getComputedStyle(frame).maskImage.includes('/hex-frame-5.png'))
      && Math.abs(frameBox.width * innerW / w - c.width) < .1
      && Math.abs(frameBox.height * innerH / h - c.height) < .1
      && Math.abs(frameBox.left + frameBox.width * left / w - c.left) < .1
      && Math.abs(frameBox.top + frameBox.height * top / h - c.top) < .1
      && getComputedStyle(frame).pointerEvents === 'none';
    return { loaded: img.complete && img.naturalWidth > 0,
      dx: a.x - b.x, dy: a.y - b.y, dw: a.width - b.width, dh: a.height - b.height,
      framed: !!frame, frameFits, inset: b.y - c.y, expectedInset: frame ? c.height * .02 : 3,
      clip: style.clipPath, transform: style.transform,
      outerFilter: getComputedStyle(outer).filter, cropClip: getComputedStyle(crop).clipPath };
  }));
  assert.ok(results.some(r => r.framed));
  for (const r of results) {
    assert.equal(r.loaded, true);
    for (const key of ['dx', 'dy', 'dw', 'dh']) assert.ok(Math.abs(r[key]) < .1, JSON.stringify(r));
    assert.ok(Math.abs(r.inset - r.expectedInset) < .1, JSON.stringify(r));
    if (r.framed) assert.ok(r.frameFits, JSON.stringify(r));
    assert.equal(r.clip, 'none'); assert.equal(r.transform, 'none'); assert.equal(r.outerFilter, 'none');
    assert.ok(r.cropClip.startsWith('polygon('));
  }
}

async function checkStarImages(page, selector) {
  const stars = page.locator(selector + ' .lineup-stars');
  assert.ok(await stars.count());
  const sizes = await stars.evaluateAll(rows => Promise.all(rows.map(async row => {
    const rank = Number(row.dataset.stars);
    const image = row.querySelector('img');
    await image.decode();
    const core = [0, 44, 40, 40, 25][rank];
    return {
      count: row.childElementCount, rank,
      visible: image.getBoundingClientRect().width * core / image.naturalWidth,
      target: parseFloat(getComputedStyle(row).fontSize),
    };
  })));
  for (const {count, rank, visible, target} of sizes) {
    assert.equal(count, rank === 4 ? 4 : 1);
    assert.ok(visible > 0 && Math.abs(visible - target) < .1);
  }
}

(async () => {
  if (out) fs.mkdirSync(out, { recursive: true });
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await engine.launch({ headless: true, ...(name === 'chromium' && process.env.CHROMIUM_CHANNEL ? {channel: process.env.CHROMIUM_CHANNEL} : {}) });
    for (const mobile of [false, true]) {
      const page = await browser.newPage(mobile ? devices['iPhone 13'] : { viewport: {width:1440,height:1000} });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${base}/live-comps/s17-star-god/portrait-preview`);
      await page.locator('.formation-portrait-crop img').first().waitFor();
      await page.locator('.formation-portrait-crop img').evaluateAll(imgs => Promise.all(imgs.map(i => i.decode())));
      await checkPortraits(page, '.formation-portrait-crop img');
      await checkStarImages(page, '.formation-unit');
      if (out) await page.locator('.formation-board').screenshot({path:path.join(out,`${name}-${mobile}-live.png`)});
      await page.goto(`${base}/tools/lineup-simulator`);
      await page.locator('.hero-button:not(.is-locked)').first().click();
      await page.locator('.unit-portrait-image').first().evaluate(i => i.decode());
      await checkPortraits(page, '.hex-board .unit-portrait-image');
      await checkStarImages(page, '#boardGrid');
      if (!mobile) {
        const stars = page.locator('#boardGrid .unit-stars').first();
        for (const rank of [2, 3, 4, 1]) {
          await stars.click();
          assert.equal(await stars.locator('.lineup-stars').getAttribute('data-stars'), String(rank));
          await checkStarImages(page, '#boardGrid');
        }
      }
      if (out) await page.locator('.hex-board').screenshot({path:path.join(out,`${name}-${mobile}-sim.png`)});
      if (!mobile) {
        const source = page.locator('.hex-cell.has-unit').first();
        const target = page.locator('.hex-cell:not(.has-unit)').nth(8);
        await source.dragTo(target);
        await checkPortraits(page, '.hex-board .unit-portrait-image');
        await page.locator('#undoButton').click();
        await checkPortraits(page, '.hex-board .unit-portrait-image');
        await page.locator('#exportImageButton').click();
        const wide = page.waitForEvent('download', {timeout:90000});
        await page.locator('#confirmExportImageButton').click();
        const download = await wide;
        assert.equal(await download.failure(), null);
        if (out) await download.saveAs(path.join(out, `${name}-wide.png`));
      }
      await page.locator('#exportPosterButton').click();
      await page.locator('#confirmExportPosterButton').click();
      // Generation keeps the PNG in a save panel; a download is only requested from it.
      await page.locator('#posterResultDialog[open]').waitFor({timeout:90000});
      const poster = page.waitForEvent('download', {timeout:90000});
      await page.locator('#posterDownloadLink').click();
      const download = await poster;
      assert.equal(await download.failure(), null);
      if (out) await download.saveAs(path.join(out, `${name}-${mobile}-poster.png`));
      assert.deepEqual(errors, []);
      console.log(`${name} mobile=${mobile}: portraits, interactions and exports passed`);
      await page.close();
    }
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
