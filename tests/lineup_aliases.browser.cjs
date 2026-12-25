// Run only against tests/serve_search_device_preview.py with its fictional data.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const base = process.env.SEARCH_DEVICE_PREVIEW_URL || 'http://127.0.0.1:5128';
const url = '/api/admin/lineup-aliases';
const term = '虚空小卡';

async function verify(engine) {
  const browser = await engine.launch();
  const errors = [];
  const context = await browser.newContext({ viewport: {width: 1440, height: 920}, reducedMotion: 'reduce' });
  const admin = await context.newPage();
  const visitor = await browser.newPage({ reducedMotion: 'reduce' });
  for (const page of [admin, visitor]) {
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(9000);
  }
  const click = name => admin.getByRole('button', {name, exact: true}).click();
  const group = async () => {
    const snapshot = await (await admin.request.get(base+url)).json();
    return { version: snapshot.version, ...snapshot.groups.find(g => g.name === '卡莎') };
  };
  const editor = admin.locator('.alias-editor');
  const words = editor.getByLabel('自定义别名', {exact: true});
  const search = async total => {
    const input = visitor.locator('#searchInput');
    await input.fill(term);
    const response = visitor.waitForResponse(res => {
      const u = new URL(res.url());
      return u.pathname === '/api/lineups' && u.searchParams.get('q') === term;
    });
    await input.press('Enter');
    assert.equal((await (await response).json()).total, total);
  };
  let edited = false;
  try {
    await admin.goto(base + '/__preview__/login/admin');
    const original = await group();
    assert.deepEqual(original.custom, [], 'requires a clean test fixture');
    await visitor.goto(base);
    await visitor.locator('.live-comp-card').first().waitFor();
    await visitor.locator('.tab[data-sort="latest"][data-view="all"]').click();
    await visitor.locator('.home-lineup-card').first().waitFor();
    await visitor.locator('#searchToggle').click();
    await search(0);
    await admin.goto(base + '/admin?test=aliases#search-review');
    const review = admin.locator('.search-review');
    const ready = () => review.locator('.review-results:not([aria-busy])').waitFor();
    await ready();
    await review.getByLabel('开始日期').fill('2025-01-02');
    await review.getByLabel('结束日期').fill('2025-01-02');
    await click('查询');
    await ready();
    await click('复查 ' + term);
    await click('添加别名');
    assert.equal(await editor.locator('input').inputValue(), '卡莎');
    assert.equal(await words.inputValue(), term);
    await click('预览匹配');
    await editor.locator('.alias-preview').waitFor();
    assert.match(await editor.innerText(), /0 → 30 套/);
    assert.deepEqual(await group(), original);
    edited = true;
    await click('保存');
    await review.getByText('本赛季 24 套', {exact: true}).waitFor();
    await visitor.waitForTimeout(820);
    await search(24);
    await visitor.locator('.lineup-title mark').first().waitFor();
    await click('别名库');
    const table = admin.locator('.alias-table');
    await table.waitFor();
    for (const width of [320, 375, 390, 601, 768, 1050, 1440]) {
      await admin.setViewportSize({width, height: 844});
      assert.ok(await admin.evaluate(() => ['.alias-library', '.alias-table', '.experience-switch'].every(q => {
        const node = document.querySelector(q);
        return node.scrollWidth <= node.clientWidth + 1;
      }) && document.documentElement.scrollWidth <= innerWidth + 1), 'overflow at ' + width);
    }
    await click('下一页');
    await click('上一页');
    const filter = admin.getByLabel('搜索名称或别名');
    await filter.fill('ＥＺ');
    assert.match(await table.innerText(), /伊泽瑞尔/);
    await filter.fill(term);
    await admin.getByLabel('词组范围').selectOption('custom');
    await admin.setViewportSize({width: 320, height: 720});
    const other = await context.newPage();
    other.setDefaultTimeout(9000);
    await other.goto(base + '/admin#lineup-aliases');
    await other.getByRole('button', {name: '新增别名'}).click();
    await other.locator('.alias-editor input').fill('虚空之女');
    await other.locator('.alias-editor textarea').fill('星海小卡');
    assert.match(await other.locator('.alias-known').innerText(), /归入「卡莎」/);
    await click('编辑「卡莎」的自定义别名');
    assert.equal(await editor.locator('input').getAttribute('readonly'), '');
    assert.match(await editor.innerText(), /虚空之女/);
    await words.fill('女枪');
    await click('保存');
    await editor.getByText(/已属于「厄运小姐」/).waitFor();
    assert.equal(await editor.evaluate(node => node.scrollWidth <= node.clientWidth+1), true);
    await words.fill('虚空新卡');
    await click('保存');
    await editor.waitFor({state:'detached'});
    assert.deepEqual((await group()).custom, ['虚空新卡']);
    assert.equal(await filter.inputValue(), '卡莎');
    assert.match(await table.innerText(), /虚空新卡/);
    await other.getByRole('button', {name: '保存', exact: true}).click();
    await other.getByText(/别名库已更新/).waitFor();
    await other.getByRole('button', {name: '重新加载', exact: true}).click();
    await other.locator('.alias-table').getByText('虚空新卡').waitFor();
    await other.close();
    await click('新增别名');
    await editor.locator('input').fill('虚空之女');
    await words.fill('星海小卡');
    await click('保存');
    await editor.waitFor({state:'detached'});
    assert.deepEqual((await group()).custom, ['虚空新卡', '星海小卡']);
    await visitor.waitForTimeout(820);
    await search(0);
    await click('编辑「卡莎」的自定义别名');
    await words.fill('');
    admin.once('dialog', dialog => dialog.accept());
    await click('保存');
    await editor.waitFor({state:'detached'});
    const final = await group();
    assert.deepEqual(final.custom, []);
    assert.deepEqual(final.builtin, original.builtin);
    edited = false;
    assert.deepEqual(errors, []);
    console.log(engine.name(), 'review, preview, recheck, same-query refresh, conflicts and mobile editing passed');
  } finally {
    if (edited) {
      const {version} = await group();
      const token = (await (await admin.request.get(base+'/api/me')).json()).csrf_token;
      await admin.request.put(base+url, {headers:{'X-CSRF-Token':token}, data:{version, name:'卡莎', custom:[]}});
    }
    await browser.close();
  }
}

(async () => { for (const engine of [chromium, webkit]) await verify(engine); })()
  .catch(error => { console.error(error); process.exit(1); });
