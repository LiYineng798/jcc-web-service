// Real endpoints and disposable data for each browser; no production calls.
const {chromium, webkit, request} = require('playwright');
const {spawn} = require('node:child_process');
const readline = require('node:readline');
const fs = require('node:fs');
const assert = require('node:assert/strict');

async function checkLibrary(page, base) {
  await page.goto(base + '/tools/seasons/s16_5');
  const picks = page.locator('.lib-spotlight-pick');
  await picks.nth(1).hover();
  assert(await picks.nth(1).evaluate(el => el.classList.contains('is-active')));
  await picks.first().focus();
  assert(await picks.first().evaluate(el => el.classList.contains('is-active')));
  assert(await picks.locator('img').evaluateAll(images => images.every(img => img.src.includes('/card/'))));

  const card = page.locator('.champion-card').filter({has: page.locator('.champion-name', {hasText: '约里克'})});
  const condition = card.locator('.champion-unlock p');
  await condition.waitFor();
  assert.match(await condition.innerText(), /佛耶戈/);
  assert.match(await card.locator('.champion-unlock-badge img').getAttribute('src'), /lineup-simulator\/ui\/unlock\.png/);
  assert.equal(await page.locator('.champion-card:not(:has(.champion-unlock-badge)) .champion-unlock').count(), 0);
  await page.locator('.skill-toggle').click();
  assert.equal(await card.locator('.champion-skill').getAttribute('aria-hidden'), 'true');
  assert(await condition.isVisible());
  const viewport = page.viewportSize();
  await page.setViewportSize({width:320, height:viewport.height});
  assert(await page.locator('.lib-spotlight').isHidden());
  assert(await page.locator('.champion-art:has(.champion-unlock-badge)').evaluateAll(arts => arts.every(art => {
    const bounds = selector => art.querySelector(selector).getBoundingClientRect();
    const name = bounds('.champion-name');
    return name.right <= bounds('.champion-unlock-badge').left && name.bottom <= bounds('.champion-traits').top;
  })));
  await page.setViewportSize(viewport);
}

async function preview() {
  const child = spawn(process.env.PYTHON || 'python', ['tests/serve_season_display_preview.py', '--port', '0', '--stdio-control'], {stdio:['pipe','pipe','pipe']});
  let diagnostics = '';
  child.stderr.on('data', b => { diagnostics = (diagnostics + b).slice(-6000); });
  try {
    const ready = await new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(Error('Preview timeout: ' + diagnostics)), 60000);
      readline.createInterface({input:child.stdout}).on('line', line => {
        if (line.startsWith('SEASON_DISPLAY_READY=')) { clearTimeout(timer); resolve(JSON.parse(line.slice('SEASON_DISPLAY_READY='.length))); }
      });
      child.once('error', e => { clearTimeout(timer); reject(e); });
      child.once('exit', code => { clearTimeout(timer); reject(Error('Preview exited '+code+': '+diagnostics)); });
    });
    return {...ready, close: async () => {
      if (child.exitCode !== null) return;
      const stopped = new Promise(resolve => child.once('exit',resolve));
      child.stdin.end();
      await stopped;
    }};
  } catch (error) { child.stdin.end(); throw error; }
}

(async () => {
  const out = 'instance/season-display-checks';
  fs.mkdirSync(out, {recursive:true});
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    const server = await preview();
    let browser, auth;
    try {
      browser = await engine.launch();
      auth = await request.newContext({baseURL:server.url});
      assert.equal((await auth.post('/api/login', {data:{username:'previewadmin', password:'Preview1234'}})).status(), 200);
      const context = await browser.newContext({storageState:await auth.storageState(), viewport:{width:1440,height:1000}});
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await checkLibrary(page, server.url);
      await page.goto(server.url+'/admin');
      await page.locator('.admin-sidebar [data-admin-tab="season-display"]').click();
      const hub = page.locator('.admin-season-hub');
      const surface = kind => page.locator(`[data-season-surface="${kind}"]`);
      const lib = surface('library'), sim = surface('simulator');
      const publicIds = section => section.locator('.season-display-public > li').evaluateAll(rows => rows.map(row => row.dataset.seasonId));
      const api = async kind => (await auth.get(`/api/season-catalog?surface=${kind}`)).json();
      const settle = () => page.locator('.admin-season-hub[aria-busy="false"]').waitFor();
      const status = async (section, id, value) => {
        await section.locator(`[data-season-id="${id}"] select`).selectOption(value);
        await settle();
      };
      await lib.locator('.season-display-public > li').first().waitFor();
      await sim.locator('.season-display-public > li').first().waitFor();
      await settle();
      assert.deepEqual(await publicIds(lib), ['s18','s16_5']);
      assert.deepEqual(await lib.locator('.season-display-rank').allTextContents(), ['1','2']);
      assert.equal(await lib.locator('.season-display-inactive .season-display-rank').count(), 0);
      assert.equal(await lib.locator('.season-display-inactive .season-display-arrow').count(), 0);
      await page.screenshot({path:`${out}/${name}-desktop-collapsed.png`, fullPage:true});
      await lib.locator('summary').click();
      await sim.locator('summary').click();
      for (const theme of ['light','dark']) {
        if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) await page.locator('#themeToggle').click();
        await page.waitForFunction(value => getComputedStyle(document.body).color === (value === 'dark' ? 'rgb(243, 238, 230)' : 'rgb(33, 31, 28)'), theme);
        for (const width of [1440,1024,768,390,320]) {
          await page.setViewportSize({width,height:1000});
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${theme} ${width} overflow`);
          const controls = await hub.locator('button,select,summary').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length).map(n => {
            const r=n.getBoundingClientRect(); return {left:r.left,right:r.right,height:r.height};
          }));
          assert(controls.every(r => r.left>=0 && r.right<=width+1), `${name} ${width} controls out of bounds`);
          if (width <= 520) assert(controls.every(r => r.height>=44), `${name} mobile touch target`);
          if ([1440,390].includes(width)) await page.screenshot({path:`${out}/${name}-${theme}-${width}.png`,fullPage:width>520});
        }
      }
      await page.setViewportSize({width:1440,height:1000});
      await page.evaluate(() => document.documentElement.dataset.theme='light');
      await lib.getByRole('button',{name:'下移S18 自然之力',exact:true}).click();
      await settle();
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      assert.deepEqual((await api('library')).seasons.map(s=>s.order), [1,2]);
      assert.deepEqual(await publicIds(sim), ['s18','s16_5']);
      await sim.getByRole('button',{name:'将S16.5 英雄联盟传奇设为模拟器默认赛季',exact:true}).click();
      await settle();
      assert.equal((await api('simulator')).default_season_id,'s16_5');
      assert.deepEqual(await publicIds(sim), ['s18','s16_5']);
      await sim.getByRole('button',{name:'将S18 自然之力设为模拟器默认赛季',exact:true}).click();
      await settle();
      await lib.getByRole('button',{name:'重新展示S17 星神',exact:true}).click();
      await settle();
      assert.deepEqual(await publicIds(lib), ['s16_5','s18','s17']);
      assert(await lib.locator('details').evaluate(n=>n.open), 'Keep expanded management area open');
      await status(lib,'s17','hidden');
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      assert.equal((await auth.get('/tools/seasons/s17')).status(),404);
      await status(sim,'s18','disabled');
      assert.equal((await api('simulator')).default_season_id,'s16_5');
      assert.equal(await sim.locator('[data-season-id="s16_5"] .season-display-badge').textContent(),'默认');
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      await status(sim,'s16_5','disabled');
      assert.equal((await api('simulator')).default_season_id,null);
      await sim.getByText('暂无展示中的赛季，可从下方重新展示。',{exact:true}).waitFor();
      await sim.getByRole('button',{name:'重新展示S18 自然之力',exact:true}).click();
      await settle();
      assert.equal((await api('simulator')).default_season_id,'s18');
      assert.deepEqual(await sim.locator('.season-display-rank').allTextContents(),['1']);

      // A failed save keeps the last server state and displays real feedback.
      await page.route('**/api/admin/season-display/library/s18', route => route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'演练：保存未完成'})}));
      await status(lib,'s18','disabled');
      await page.getByText('演练：保存未完成',{exact:true}).waitFor();
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      assert.equal(await lib.locator('[data-season-id="s18"] select').inputValue(),'active');
      await page.unroute('**/api/admin/season-display/library/s18');
      await page.reload();
      await page.locator('.admin-sidebar [data-admin-tab="season-display"]').click();
      await lib.locator('.season-display-public > li').first().waitFor();
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      // Mobile menu reaches the same workspace; collapse works with keyboard.
      await page.setViewportSize({width:390,height:1000});
      await page.locator('#adminMoreButton').click();
      await page.locator('#adminMoreDialog [data-admin-tab="season-display"]').click();
      assert.equal(await page.locator('#adminMoreDialog').evaluate(n=>n.open),false);
      await lib.locator('summary').focus();
      await page.keyboard.press('Enter');
      assert(await lib.locator('details').evaluate(n=>n.open));
      await page.setViewportSize({width:1440,height:1000});
      await page.getByRole('button',{name:'管理资料版本',exact:true}).click();
      await page.locator('#seasonPackageRoot').getByRole('button',{name:'上传更新包',exact:true}).waitFor();
      // A failed read is isolated to its own surface and offers a retry.
      await page.route('**/api/admin/season-display/library', route => route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'演练：资料库暂时不可用'})}));
      await page.reload();
      await page.locator('.admin-sidebar [data-admin-tab="season-display"]').click();
      await lib.getByText('演练：资料库暂时不可用',{exact:true}).waitFor();
      await sim.locator('.season-display-public > li').first().waitFor();
      await page.unroute('**/api/admin/season-display/library');
      await lib.getByRole('button',{name:'重新加载',exact:true}).click();
      await lib.locator('.season-display-public > li').first().waitFor();
      assert.deepEqual(await publicIds(lib), ['s16_5','s18']);
      const dataCatalogBefore = await api('library');
      await page.locator('.admin-sidebar [data-admin-nav-toggle="live-comps"]').click();
      await page.locator('.admin-sidebar [data-admin-workspace="seasons"]').click();
      const live = surface('live');
      await live.locator('.season-display-public > li').first().waitFor();
      await settle();
      const liveIds = ['s18','s16-5-legends','s8-monsters-attack'];
      assert.deepEqual(await publicIds(live), liveIds);
      assert.deepEqual(await live.locator('.season-display-rank').allTextContents(), ['1','2','3']);
      assert.equal(await live.locator('.season-display-inactive .season-display-arrow').count(),0);
      for (const theme of ['light','dark']) {
        if (await page.evaluate(() => document.documentElement.dataset.theme) !== theme) await page.locator('#themeToggle').click();
        await page.waitForFunction(value => getComputedStyle(document.body).color === (value === 'dark' ? 'rgb(243, 238, 230)' : 'rgb(33, 31, 28)'), theme);
        for (const width of [1440,1024,768,390,320]) {
          await page.setViewportSize({width,height:1000});
          assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth), `live ${name} ${theme} ${width} overflow`);
          const bounds = await page.locator('.live-season-manager button,.live-season-manager select,.live-season-manager summary').evaluateAll(nodes => nodes.filter(n=>n.getClientRects().length).map(n=>{
            const r=n.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};
          }));
          assert(bounds.every(r=>r.left>=0 && r.right<=width+1), `live ${name} ${width} controls overflow`);
          if(width<=520) assert(bounds.every(r=>r.height>=44), `live ${name} ${width} touch targets`);
          if ([1440,390].includes(width)) await page.screenshot({path:`${out}/${name}-live-${theme}-${width}.png`,fullPage:width>520});
        }
      }
      await page.setViewportSize({width:1440,height:1000});
      await live.locator('summary').click();
      await page.screenshot({path:`${out}/${name}-live-expanded.png`,fullPage:true});
      await live.getByRole('button',{name:'下移S18 · 自然之力',exact:true}).click();
      await settle();
      assert.deepEqual(await publicIds(live), ['s16-5-legends','s18','s8-monsters-attack']);
      assert.deepEqual((await (await auth.get('/api/lineup-seasons')).json()).seasons.map(s=>s.id),await publicIds(live));
      await live.getByRole('button',{name:'重新展示S17 · 星神',exact:true}).click();
      await settle();
      assert.deepEqual(await publicIds(live), ['s16-5-legends','s18','s8-monsters-attack','s17-star-god']);
      await status(live,'s17-star-god','disabled');
      await status(live,'s18','hidden');
      const liveApi = async () => (await auth.get('/api/live-comps/seasons')).json();
      assert.equal((await liveApi()).default_season_id,'s16-5-legends');
      await live.getByRole('button',{name:'将S8·怪兽入侵设为实时阵容默认赛季',exact:true}).click();
      await settle();
      assert.equal((await liveApi()).default_season_id,'s8-monsters-attack');

      // Creation uses its mutation response, even if a follow-up listing would fail.
      await page.route('**/api/admin/live-comps/seasons', route => route.request().method()==='GET'
        ? route.fulfill({status:503,contentType:'application/json',body:'{"error":"演练：刷新失败"}'}) : route.continue());
      await page.getByRole('button',{name:'新增赛季',exact:true}).click();
      assert.equal(await page.locator('#liveSeasonStatusInput').inputValue(),'hidden');
      await page.locator('#liveSeasonIdInput').fill('preview-new');
      await page.locator('#liveSeasonNameInput').fill('验收新增赛季');
      await page.getByRole('button',{name:'创建赛季',exact:true}).click();
      await page.locator('#liveSeasonIdInput').waitFor({state:'detached'});
      await live.locator('.season-display-inactive [data-season-id="preview-new"]').waitFor();
      assert(await live.locator('details').evaluate(n=>n.open));
      assert(!(await liveApi()).seasons.some(s=>s.id==='preview-new'));
      await page.unroute('**/api/admin/live-comps/seasons');
      await live.getByRole('button',{name:'重新展示验收新增赛季',exact:true}).click();
      await settle();
      assert.equal((await publicIds(live)).at(-1),'preview-new');
      assert.equal((await (await auth.get('/api/lineup-seasons')).json()).seasons.at(-1).id,'preview-new');
      await page.route('**/api/admin/live-comps/seasons/preview-new', route => route.fulfill({status:400,contentType:'application/json',body:'{"error":"演练：实时赛季保存失败"}'}));
      await status(live,'preview-new','disabled');
      await page.getByText('演练：实时赛季保存失败',{exact:true}).waitFor();
      assert.equal(await live.locator('[data-season-id="preview-new"] select').inputValue(),'active');
      await page.unroute('**/api/admin/live-comps/seasons/preview-new');
      for (const id of await publicIds(live)) await status(live,id,'disabled');
      assert.deepEqual(await liveApi(),{default_season_id:null,seasons:[]});
      await live.getByText('暂无展示中的赛季，可从下方重新展示。',{exact:true}).waitFor();
      await live.getByRole('button',{name:'重新展示S18 · 自然之力',exact:true}).click();
      await settle();
      assert.equal((await liveApi()).default_season_id,'s18');
      assert.deepEqual(await api('library'),dataCatalogBefore);
      await page.getByRole('button',{name:'刷新赛季',exact:true}).click();
      await settle();
      assert.deepEqual(await publicIds(live),['s18']);
      await page.setViewportSize({width:390,height:1000});
      await page.locator('#adminMoreButton').click();
      await page.locator('#adminMoreDialog [data-admin-workspace="seasons"]').click();
      await settle();
      assert.equal(await page.locator('#adminMoreDialog').evaluate(n=>n.open),false);
      assert.deepEqual(await publicIds(live),['s18']);
      assert.deepEqual(errors, []);
      console.log(`${name}: library/simulator/live season layout, ordering, restore, default, creation, persistence and failure checks passed`);
    } finally {
      await auth?.dispose();
      await browser?.close();
      await server.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode=1; });
