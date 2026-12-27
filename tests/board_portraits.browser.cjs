// Run against the isolated preview, never production. Playwright is optional tooling.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BOARD_PREVIEW_URL || 'http://127.0.0.1:5069';
const out = process.env.BOARD_SCREENSHOT_DIR;

function checkLiveFrame(r) {
  assert.ok(!r.framed, 'A bitmap over the portrait would change the visible edge widths');
  assert.ok(Math.abs(r.height - r.width * 2 / Math.sqrt(3)) < .05);
  for (const offset of r.cropOffsets) assert.ok(Math.abs(offset) < .05, JSON.stringify(r));
  // Both polygons use the same box. Scaling every vertex about the center
  // preserves the perpendicular distance between each pair of parallel edges.
  const vertices = clip => clip.match(/[\d.]+/g).map(Number);
  const outer = vertices(r.outerClip);
  assert.deepEqual(outer, [50, 0, 100, 25, 100, 75, 50, 100, 0, 75, 0, 25]);
  const inner = vertices(r.cropClip);
  const scale = 1 - inner[1] / 50;
  assert.ok(scale > 0 && scale < 1);
  assert.deepEqual(inner, outer.map(v => 50 + (v - 50) * scale));
}

async function checkPortraits(page, selector) {
  await page.locator('img.lineup-cost-frame').evaluateAll(frames => Promise.all(frames.map(frame => frame.decode())));
  const results = await page.locator(selector).evaluateAll(images => images.map(img => {
    const crop = img.parentElement;
    const outer = crop.parentElement;
    const a = img.getBoundingClientRect(), b = crop.getBoundingClientRect(), c = outer.getBoundingClientRect();
    const style = getComputedStyle(img);
    const frame = outer.querySelector('.lineup-cost-frame');
    const frameBox = frame?.getBoundingClientRect();
    const frameFits = frame && (frame.matches('img')
      ? frame.naturalWidth === 256 && frame.naturalHeight === 256
      : getComputedStyle(frame).maskImage.includes('/hex-frame-5.png'))
      && Math.abs(frameBox.width * 212 / 256 - c.width) < .1
      && Math.abs(frameBox.height * 236 / 256 - c.height) < .1
      && Math.abs(frameBox.left + frameBox.right - c.left - c.right) < .1
      && Math.abs(frameBox.top + frameBox.bottom - c.top - c.bottom) < .1
      && getComputedStyle(frame).pointerEvents === 'none';
    return { loaded: img.complete && img.naturalWidth > 0,
      dx: a.x - b.x, dy: a.y - b.y, dw: a.width - b.width, dh: a.height - b.height,
      live: outer.matches('.formation-portrait'), width: c.width, height: c.height,
      cropOffsets: [b.x - c.x, b.y - c.y, b.right - c.right, b.bottom - c.bottom],
      outerClip: getComputedStyle(outer).clipPath, framed: !!frame, frameFits,
      clip: style.clipPath, transform: style.transform,
      outerFilter: getComputedStyle(outer).filter, cropClip: getComputedStyle(crop).clipPath };
  }));
  assert.ok(results.some(r => r.live || r.framed));
  for (const r of results) {
    assert.equal(r.loaded, true);
    for (const key of ['dx', 'dy', 'dw', 'dh']) assert.ok(Math.abs(r[key]) < .1, JSON.stringify(r));
    if (r.live) {
      checkLiveFrame(r);
    } else {
      assert.ok(Math.abs(r.cropOffsets[1] - (r.framed ? r.height * .02 : 3)) < .1, JSON.stringify(r));
      if (r.framed) assert.ok(r.frameFits, JSON.stringify(r));
    }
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
