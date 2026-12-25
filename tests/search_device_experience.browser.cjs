const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const base=process.env.SEARCH_DEVICE_PREVIEW_URL||'http://127.0.0.1:5128';
const out=path.resolve('instance/search-device-preview/screenshots');fs.mkdirSync(out,{recursive:true});
const phone='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const desktop='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
async function metrics(context){return (await (await context.request.get(base+'/__preview__/metrics')).json()).searches;}
async function restored(page,query,key,offset){
  await page.locator('.lineup-card[data-lineup-key]').first().waitFor();
  await page.waitForFunction(()=>history.state?.jccHome?.page===2);
  await page.waitForTimeout(950);
  assert.equal(await page.locator('#searchInput').inputValue(),query);
  assert.equal(await page.locator('#tabs .tab.active').getAttribute('data-sort'),'latest');
  assert.ok((await page.locator('#seasonFilterText').textContent()).includes('S11'));
  const top=await page.locator(`[data-lineup-key="${key}"]`).evaluate(node=>node.getBoundingClientRect().top);
  assert.ok(Math.abs(top-offset)<8,`restored offset ${top}, expected ${offset}`);
}
async function searchInteractions(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, userAgent: phone,
    isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.locator('.live-comp-card').first().waitFor();
  await page.keyboard.press('/');
  assert.equal(await page.locator('#lineupSearch').isVisible(), false);
  await page.locator('.tab[data-sort="latest"][data-view="all"]').click();
  await page.locator('.home-lineup-card').first().waitFor();
  const input = page.locator('#searchInput');
  const focused = () => input.evaluate(node => node === document.activeElement);
  await page.locator('#searchToggle').tap();
  await page.mouse.click(3, 10);
  await page.locator('#lineupSearch').waitFor({ state: 'hidden' });
  await page.locator('.pagination-page[data-page="5"]').click();
  await page.waitForFunction(() => history.state?.jccHome?.page === 5);
  const card = page.locator('.home-lineup-card').nth(3);
  await card.evaluate(el => scrollTo({ top: scrollY + el.getBoundingClientRect().top - 120, behavior: 'instant' }));
  const start = await card.evaluate(el => [el.dataset.lineupKey, el.getBoundingClientRect().top]);
  await page.keyboard.press('/');
  assert.equal(await focused(), true);
  assert.ok((await input.boundingBox()).y >= 0);

  // Hold the response long enough to exercise both the busy state and repeat submission.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/api/lineups?**', async route => {
    requests++;
    await gate;
    await route.continue();
  });
  const before = await metrics(context);
  await input.fill('ks');
  await input.press('Enter');
  await page.locator('#lineupList.is-refreshing').waitFor();
  assert.equal(await page.locator('#lineupList[inert] .home-lineup-card').count(), 8);
  await input.press('Enter');
  const recorded = page.waitForResponse(r => r.url().endsWith('/api/search-events'));
  release();
  assert.equal((await recorded).status(), 204);
  assert.equal(await focused(), false);
  assert.equal(await input.inputValue(), 'ks');
  assert.equal(await page.locator('.lineup-title mark').first().textContent(), '卡莎');
  await page.locator('.lineup-search-submit').click();
  await page.waitForTimeout(250);
  assert.equal(requests, 1);
  assert.equal(await metrics(context), before + 1);
  await page.unroute('**/api/lineups?**');

  await input.fill('九五');
  await input.press('Enter');
  await page.waitForFunction(() => history.state?.jccHome?.query === '九五');
  const detail = page.locator('.home-lineup-card').first().getByRole('button', { name: '查看', exact: true });
  await Promise.all([page.waitForURL(/\/lineup\/\d+\?/), detail.click()]);
  await page.locator('#lineupDetailBack').click();
  await page.locator('.home-lineup-card').first().waitFor();
  await page.reload();
  await page.locator('.home-lineup-card').first().waitFor();
  await page.locator('#searchToggle').tap();
  await input.fill('');
  await page.locator('#searchClearButton').tap();
  await page.waitForFunction(() => history.state?.jccHome?.page === 5 && history.state.jccHome.query === '');
  await page.waitForTimeout(850);
  const end = await card.evaluate(el => [el.dataset.lineupKey, el.getBoundingClientRect().top]);
  assert.equal(end[0], start[0]);
  assert.ok(Math.abs(end[1] - start[1]) < 2, `restored card top ${end[1]}, expected ${start[1]}`);
  assert.equal(await focused(), false);
  assert.equal(await metrics(context), before + 2);

  await page.locator('[data-sort="ss"]').click();
  await page.waitForFunction(() => history.state?.jccHome?.sort === 'ss');
  await page.locator('#searchToggle').tap();
  await input.fill('卡莎');
  await input.press('Enter');
  const broaden = page.getByRole('button', { name: '在全部阵容中搜索' });
  await broaden.waitFor();
  assert.equal(await focused(), true);
  await broaden.tap();
  await page.waitForFunction(() => history.state?.jccHome?.sort === 'latest');
  assert.equal(await input.inputValue(), '卡莎');
  assert.equal(await page.locator('#currentDisplayCount').textContent(), '24 套阵容');
  await input.fill('天龙九五49');
  await input.press('Enter');
  await page.getByRole('button', { name: '查找其他赛季' }).tap();
  const other = page.getByRole('button', { name: /切换到 S17/ });
  await other.waitFor();
  assert.ok((await page.locator('#seasonFilterText').textContent()).includes('S11'));
  await other.tap();
  await page.waitForFunction(() => history.state?.jccHome?.lineupSeason === 's17-star-god');
  assert.equal(await page.locator('.lineup-title').innerText(), '天龙九五 49');
  await page.locator('#searchClearButton').tap();
  await page.waitForFunction(() => history.state?.jccHome?.query === '');
  assert.equal(await page.locator('#currentDisplayCount').textContent(), '12 套阵容');
  assert.equal(await metrics(context), before + 4);
  assert.deepEqual(errors, []);
  await context.close();
}

(async()=>{
  const results=[];
  for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
    if(process.env.EXPERIENCE_BROWSER&&process.env.EXPERIENCE_BROWSER!==name)continue;
    const browser=await engine.launch();
    try{
      await searchInteractions(browser);
      results.push(`${name}: slow search, duplicate submit, clear to page 5 and explicit scope changes passed`);
      for(const width of [390,1440])for(const theme of ['light','dark']){
        const context=await browser.newContext({viewport:{width,height:844},userAgent:width===390?phone:desktop});
        await context.addInitScript(theme=>localStorage.setItem('theme',theme),theme);
        const page=await context.newPage(),errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('PAGE_ERROR',error.stack);});
        await page.goto(base);await page.locator('.live-comp-card').first().waitFor();
        assert.equal(await page.locator('#imageModeText').textContent(),'有图');
        await page.locator('.tab[data-sort="latest"][data-view="all"]').click();
        await page.locator('.lineup-card[data-lineup-key]').first().waitFor();
        const before=await metrics(context);
        const queries=[];
        page.on('request',request=>{
          const url=new URL(request.url());
          if(url.pathname==='/api/lineups' && url.searchParams.has('q')) queries.push(url.searchParams.get('q'));
        });
        const input=page.getByRole('searchbox',{name:'搜索阵容名称'});
        const submit=page.getByRole('search',{name:'普通阵容'}).getByRole('button',{name:'搜索',exact:true});
        const toggle=page.getByRole('button',{name:'搜索阵容',exact:true});
        const season=page.locator('#seasonFilterToggle');
        const tabsTop=()=>page.locator('#tabs').evaluate(el=>el.getBoundingClientRect().top+scrollY);
        const row=await season.boundingBox(), icon=await toggle.boundingBox();
        assert.ok(Math.abs(row.y-icon.y)<1 && row.x+row.width<=icon.x);
        assert.equal(await input.count(),0);
        const tabsY=await tabsTop();
        const initialScroll=await page.evaluate(()=>scrollY);
        await season.click();
        await toggle.click();
        await toggle.waitFor({state:'hidden'});
        assert.equal(await season.getAttribute('aria-expanded'),'false');
        assert.ok(await page.locator('#listHeading .home-library-switch').isVisible());
        assert.equal(await input.evaluate(el=>el===document.activeElement),true);
        assert.equal(await tabsTop(),tabsY);
        const field=await page.locator('#lineupSearch').boundingBox();
        assert.ok(Math.abs(field.y-row.y)<1 && Math.abs(field.x+field.width-icon.x-icon.width)<1);
        if(width===1440){
          assert.equal(field.width,360);
          assert.ok(field.x>row.x+row.width);
          assert.equal(await page.locator('#currentDisplayCount').evaluate(el=>getComputedStyle(el).opacity),'1');
          await season.click();
          await page.locator('#seasonFilterMenu').waitFor({state:'visible'});
          await season.click();
        }else{
          await season.waitFor({state:'hidden'});
          assert.equal(field.width,(await page.locator('#listHeading').boundingBox()).width);
        }
        await input.fill('草稿');
        await input.press('Escape');
        assert.equal(await toggle.evaluate(el=>el===document.activeElement),true);
        await toggle.click();
        assert.equal(await input.inputValue(),'草稿');
        assert.equal(await page.evaluate(()=>scrollY),initialScroll);
        await input.dispatchEvent('compositionstart');
        await input.fill('九');
        await input.press('Enter');
        await input.dispatchEvent('compositionend');
        await page.waitForTimeout(500);
        await input.fill('九五');
        await page.waitForTimeout(600);
        assert.deepEqual(queries,[]);
        assert.equal(await metrics(context),before);
        const recorded=page.waitForResponse(r=>r.url().endsWith('/api/search-events')&&r.request().method()==='POST');
        await submit.click();
        assert.equal((await recorded).status(),204);
        assert.deepEqual(queries,['九五']);
        assert.equal(await metrics(context),before+1);
        assert.equal(await input.inputValue(),'九五');
        assert.equal(await page.locator('#currentDisplayCount').textContent(),'24 套阵容');
        await page.getByRole('button',{name:'收起搜索'}).click();
        await page.locator('#lineupSearch').waitFor({state:'hidden'});
        assert.equal(await tabsTop(),tabsY);
        assert.equal(await page.evaluate(()=>scrollY),initialScroll);
        assert.equal(await page.locator('#currentDisplayCount').textContent(),'九五 · 24 套');
        assert.equal(await page.locator('.lineup-title mark').first().textContent(),'九五');
        await page.getByRole('button',{name:'搜索阵容，当前关键词 九五'}).click();
        assert.equal(await input.inputValue(),'九五');
        assert.equal(await metrics(context),before+1);
        await input.fill('未提交的草稿');
        await page.locator('[data-page="2"]').first().click();
        await page.waitForFunction(()=>history.state?.jccHome?.page===2);
        assert.deepEqual(queries,['九五','九五']);
        assert.equal(await input.inputValue(),'未提交的草稿');
        await input.fill('九五');
        await page.waitForTimeout(850);
        const target=page.locator('.lineup-card[data-lineup-key]').nth(3);
        await target.evaluate(node=>scrollTo({top:scrollY+node.getBoundingClientRect().top-160,behavior:'instant'}));
        const key=await target.getAttribute('data-lineup-key');
        const offset=await target.evaluate(node=>node.getBoundingClientRect().top);
        await Promise.all([page.waitForURL(/\/lineup\/\d+\?/),target.getByRole('button',{name:'查看',exact:true}).click()]);
        await page.locator('#lineupDetailBack').click();
        await restored(page,'九五',key,offset);
        assert.equal(await metrics(context),before+1);
        await page.reload();await restored(page,'九五',key,offset);
        assert.equal(await metrics(context),before+1);
        await Promise.all([page.waitForURL(/\/lineup\/\d+\?/),page.locator(`[data-lineup-key="${key}"]`).getByRole('button',{name:'查看',exact:true}).click()]);
        await page.goBack();await restored(page,'九五',key,offset);
        assert.equal(await metrics(context),before+1);
        await page.route('**/api/lineups?**',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'preview network failure'})}));
        if(await page.locator('#searchToggle').isVisible()) await page.locator('#searchToggle').click();
        await input.fill(`不存在阵容${name}${width}${theme}`);
        await input.press('Enter');
        try { await page.getByRole('heading',{name:'阵容加载失败'}).waitFor({timeout:7000}); }
        catch(error) { console.error(await page.evaluate(()=>({empty:document.querySelector('#emptyState').outerHTML,query:state.query,generation:homeLoadGeneration,controller:!!state.requestControllers.lineups,input:document.querySelector('#searchInput').value})));throw error; }
        assert.equal(await page.locator('.lineup-card[data-lineup-key]').count(),0);
        await page.waitForTimeout(900);assert.equal(await metrics(context),before+1);
        await page.unroute('**/api/lineups?**');
        const retried=page.waitForResponse(r=>r.url().endsWith('/api/search-events'));
        await page.getByRole('button',{name:'重新加载',exact:true}).click();
        await page.getByRole('heading',{name:'没有找到匹配的阵容'}).waitFor();
        assert.equal((await retried).status(),204);
        assert.ok((await page.locator('#seasonFilterText').textContent()).includes('S11'));
        await page.screenshot({path:path.join(out,`${name}-${width}-${theme}-empty.png`),fullPage:true});
        await page.locator('#emptyState').getByRole('button',{name:'清除搜索',exact:true}).click();
        await page.locator('.lineup-card[data-lineup-key]').first().waitFor();assert.equal(await page.locator('#searchInput').inputValue(),'');
        await page.goto(base+'/__preview__/login/user');
        await page.locator('.live-comp-card').first().waitFor();
        await page.locator('#favoritesTab').click();await page.getByRole('heading',{name:'还没有收藏阵容'}).waitFor();
        await page.getByRole('button',{name:'浏览公开阵容',exact:true}).click();await page.locator('.lineup-card[data-lineup-key]').first().waitFor();
        await page.locator('#mineTab').click();await page.getByRole('heading',{name:'还没有你的阵容'}).waitFor();
        assert.equal(await page.locator('#emptyState').getByRole('button',{name:'新增阵容',exact:true}).count(),1);
        await page.locator('.tab[data-sort="ss"]').click();
        await page.locator('#seasonFilterToggle').click();await page.locator('#seasonFilterMenu button').filter({hasText:'S17'}).click();
        await page.getByRole('heading',{name:'当前赛季暂无 SS 阵容'}).waitFor();
        await page.locator('.tab[data-view="live-comps"]').click();
        await page.locator('#seasonFilterToggle').click();await page.locator('#seasonFilterMenu button').filter({hasText:'S18'}).click();
        await page.getByRole('heading',{name:'还没有实时阵容'}).waitFor();
        assert.ok(!(await page.locator('#emptyState').textContent()).includes('json'));
        await page.locator('#seasonFilterToggle').click();await page.locator('#seasonFilterMenu button').filter({hasText:'S11'}).click();
        await page.locator('.live-comp-detail-link').first().waitFor();
        const liveLink=page.locator('.live-comp-detail-link').nth(2);
        await liveLink.evaluate(node=>scrollTo({top:scrollY+node.closest('[data-lineup-key]').getBoundingClientRect().top-120,behavior:'instant'}));
        const liveKey=await liveLink.evaluate(node=>node.closest('[data-lineup-key]').dataset.lineupKey);
        const liveOffset=await liveLink.evaluate(node=>node.closest('[data-lineup-key]').getBoundingClientRect().top);
        await Promise.all([page.waitForURL(/\/live-comps\//),liveLink.click()]);
        await page.locator('.formation-board').waitFor();await page.locator('[data-home-return]').click();
        await page.locator('.live-comp-card').first().waitFor();await page.waitForTimeout(950);
        assert.equal(await page.locator('#tabs .tab.active').getAttribute('data-view'),'live-comps');
        const actual=await page.locator(`[data-lineup-key="${liveKey}"]`).evaluate(node=>node.getBoundingClientRect().top);
        assert.ok(Math.abs(actual-liveOffset)<8,`live restored ${actual}, expected ${liveOffset}`);
        await page.goto(base+'/__preview__/login/admin');
        await page.locator('[data-admin-tab="analytics"]:visible').first().click();
        await page.getByRole('button',{name:'搜索与设备',exact:true}).click();
        await page.locator('.experience-stats').waitFor();
        assert.equal(await page.locator('.experience-stats .admin-row-card').count(),4);
        assert.equal(await page.locator('.experience-device-table tbody tr').count(),4);
        assert.ok((await page.locator('.experience-section').first().textContent()).includes('未知设备'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        // The existing Safari bottom-bar fill paints beyond the viewport;
        // suppress that offscreen paint only while taking the full-page QA image.
        const fullPageStyle=await page.addStyleTag({content:'.admin-mobile-nav::after{box-shadow:none!important}'});
        await page.screenshot({path:path.join(out,`${name}-${width}-${theme}-analytics.png`),fullPage:true});
        await fullPageStyle.evaluate(node=>node.remove());
        await page.getByLabel('开始日期').fill('2000-01-01');await page.getByLabel('结束日期').fill('2000-01-05');
        await page.getByRole('button',{name:'查询',exact:true}).click();
        await page.getByText('所选日期没有普通阵容搜索记录。',{exact:false}).waitFor();
        assert.equal(await page.locator('.experience-stats .admin-row-card').first().locator('strong').textContent(),'0');
        await page.getByLabel('开始日期').fill('2000-01-01');await page.getByLabel('结束日期').fill('2000-05-01');
        await page.getByRole('button',{name:'查询',exact:true}).click();
        await page.getByText('请选择不超过 90 天、且不包含未来日期的范围',{exact:true}).waitFor();
        await page.getByRole('button',{name:'近 7 天',exact:true}).click();await page.locator('.experience-stats').waitFor();
        assert.deepEqual(errors,[],`${name}/${width}/${theme}`);
        results.push(`${name}/${width}/${theme}: search, restore, empty/error, live return, analytics passed`);
        await context.close();
      }
      // Storage failures leave the history-entry fallback and default image mode usable.
      const blocked=await browser.newContext({viewport:{width:390,height:844},userAgent:phone});
      await blocked.addInitScript(()=>{Storage.prototype.getItem=()=>{throw new Error('blocked');};Storage.prototype.setItem=()=>{throw new Error('blocked');};});
      const p=await blocked.newPage(),blockedErrors=[];p.on('pageerror',error=>blockedErrors.push(error.message));await p.goto(base);await p.locator('.live-comp-card').first().waitFor();
      assert.equal(await p.locator('#imageModeText').textContent(),'有图');
      await p.locator('.tab[data-sort="latest"][data-view="all"]').click();await p.locator('.lineup-card[data-lineup-key]').first().waitFor();
      await p.locator('#searchToggle').click();
      await p.locator('#searchInput').fill('九五');
      await p.locator('#searchInput').press('Enter');
      await p.waitForFunction(()=>history.state?.jccHome?.query==='九五');
      await p.waitForFunction(()=>!document.querySelector('#lineupList .lineup-loader') && document.querySelector('#lineupList .lineup-card button'));
      await p.waitForTimeout(850);
      await Promise.all([p.waitForURL(/\/lineup\/\d+\?/),p.locator('.lineup-card[data-lineup-key]').first().getByRole('button',{name:'查看',exact:true}).click()]);
      await p.locator('#lineupDetailBack').click();await p.locator('.lineup-card[data-lineup-key]').first().waitFor();
      assert.equal(await p.locator('#searchInput').inputValue(),'九五');assert.deepEqual(blockedErrors,[]);await blocked.close();
      results.push(`${name}: blocked storage fallback passed`);
      const edge=await browser.newContext({viewport:{width:390,height:844},userAgent:phone});
      const e=await edge.newPage(),edgeErrors=[];e.on('pageerror',error=>edgeErrors.push(error.message));
      await e.goto(base);await e.locator('.live-comp-card').first().waitFor();
      await e.locator('.tab[data-sort="latest"][data-view="all"]').click();
      await e.locator('.lineup-card[data-lineup-key]').first().waitFor();
      await e.route('**/api/lineups?**',async route=>{
        if(new URL(route.request().url()).searchParams.get('q')==='天龙'){
          const response=await route.fetch();await new Promise(resolve=>setTimeout(resolve,600));
          await route.fulfill({response}).catch(()=>{});
        }else await route.continue();
      });
      const beforeEdge=await metrics(edge);
      await e.locator('#searchToggle').click();
      await e.locator('#searchInput').fill('天龙');
      // Resizing an open search must keep the same focused draft and not submit it.
      await e.setViewportSize({width:912,height:844});
      await e.locator('#seasonFilterToggle').waitFor({state:'visible'});
      const compact=await e.locator('#lineupSearch').boundingBox();
      const picker=await e.locator('#seasonFilterToggle').boundingBox();
      assert.ok(compact.width<360 && compact.x>picker.x+picker.width);
      await e.setViewportSize({width:390,height:844});
      await e.locator('#seasonFilterToggle').waitFor({state:'hidden'});
      assert.equal(await e.locator('#searchInput').inputValue(),'天龙');
      assert.equal(await e.locator('#searchInput').evaluate(el=>el===document.activeElement),true);
      assert.equal(await metrics(edge),beforeEdge);
      await Promise.all([
        e.waitForRequest(r=>r.url().includes('/api/lineups?')&&new URL(r.url()).searchParams.get('q')==='天龙'),
        e.locator('#searchInput').press('Enter'),
      ]);
      await e.locator('#searchInput').fill('卡莎');
      await e.locator('#searchInput').press('Enter');
      await e.waitForFunction(()=>history.state?.jccHome?.query==='卡莎');await e.waitForTimeout(1600);
      for(const title of await e.locator('.lineup-card[data-lineup-key] .lineup-title').allTextContents())assert.ok(title.includes('卡莎'));
      assert.equal(await metrics(edge),beforeEdge+1);
      await e.locator('[data-sort="hot"]').click();
      await e.waitForFunction(()=>history.state?.jccHome?.sort==='hot');
      await e.locator('[data-sort="latest"][data-view="all"]').click();
      await e.waitForFunction(()=>history.state?.jccHome?.sort==='latest');
      assert.equal(await metrics(edge),beforeEdge+1);
      // A new explicit submission gets its own event even if the list is cached.
      await Promise.all([
        e.waitForResponse(r=>r.url().endsWith('/api/search-events')),
        e.locator('#searchInput').press('Enter'),
      ]);
      assert.equal(await metrics(edge),beforeEdge+2);
      await e.locator('#searchClearButton').click();
      await e.waitForFunction(()=>history.state?.jccHome?.query==='');
      assert.equal(await e.locator('#searchInput').inputValue(),'');
      assert.equal(await e.locator('#searchClearButton').isDisabled(),true);
      assert.equal(await e.locator('#searchInput').evaluate(input=>input===document.activeElement),true);
      assert.equal(await metrics(edge),beforeEdge+2);
      await e.locator('#searchInput').fill('ka sha');
      await e.locator('#searchInput').press('Enter');
      await e.waitForFunction(()=>history.state?.jccHome?.query==='ka sha');
      await Promise.all([e.waitForURL(/\/lineup\/\d+\?/),e.locator('.lineup-card[data-lineup-key]').first().getByRole('button',{name:'查看',exact:true}).click()]);
      await edge.request.get(base+'/__preview__/login/user');
      await e.goBack();await e.locator('.live-comp-card').first().waitFor();
      assert.equal(await e.locator('#searchInput').inputValue(),'');
      assert.equal(await e.locator('#tabs .tab.active').getAttribute('data-view'),'live-comps');
      assert.deepEqual(edgeErrors,[]);await edge.close();
      results.push(`${name}: late response and account-change fallback passed`);
    }finally{await browser.close();}
  }
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(results.join('\n'));
})().catch(error=>{console.error(error);process.exit(1);});
