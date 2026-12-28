/* Home deck library: sibling of the lineup library, with its view kept in the URL
   (?library=decks&tab=…&portal=…&code=any&q=…&page=…) so links, refresh and history all work. */
(function () {
  'use strict';
  const D = window.JccOrangeDeck;
  const root = document.getElementById('deckLibrary');
  const lineupPanel = document.getElementById('lineupLibrary');
  if (!D || !root || !lineupPanel) return;
  const $ = (id) => document.getElementById(id);
  const els = { list: $('deckList'), tabs: $('deckTabs'), indicator: $('deckTabIndicator'), search: $('deckSearch'),
    portalToggle: $('deckPortalToggle'), portalMenu: $('deckPortalMenu'), portalText: $('deckPortalText'), count: $('deckCount'),
    codeToggle: $('deckCodeToggle'),
    pagination: $('deckPagination'), status: $('deckStatus') };
  const TABS = ['latest', 'hot', 'featured', 'favorites', 'mine'];
  const PORTAL_NAMES = Object.fromEntries([...els.portalMenu.querySelectorAll('button[data-portal]')].map((item) => [item.dataset.portal, item.dataset.name]));
  const PORTALS = Object.keys(PORTAL_NAMES).filter(Boolean);
  const TAB_NAMES = { latest: '最新', hot: '热门', featured: '推荐', favorites: '我的收藏', mine: '我的卡组' };
  const STATUS = { draft: ['草稿', ''], hidden: ['已隐藏', 'is-danger'] };
  const state = { library: 'lineups', tab: 'latest', q: '', portal: '', code: '', page: 1, user: null, csrf: '', me: null,
    items: [], total: 0, totalPages: 1, controller: null, loadedKey: '' };
  const pendingInteractions = new Set();

  function readUrl() {
    const params = new URLSearchParams(location.search);
    state.library = params.get('library') === 'decks' ? 'decks' : 'lineups';
    state.tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'latest';
    state.q = (params.get('q') || '').trim().slice(0, 40);
    state.portal = PORTALS.includes(params.get('portal')) ? params.get('portal') : '';
    state.code = state.library === 'decks' && params.get('code') === 'any' ? 'any' : '';
    state.page = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  }

  function writeUrl(push) {
    const params = new URLSearchParams(location.search);
    ['library', 'tab', 'q', 'portal', 'code', 'page'].forEach((key) => params.delete(key));
    if (state.library === 'decks') {
      params.set('library', 'decks');
      if (state.tab !== 'latest') params.set('tab', state.tab);
      if (state.q) params.set('q', state.q);
      if (state.portal) params.set('portal', state.portal);
      if (state.code) params.set('code', state.code);
      if (state.page > 1) params.set('page', String(state.page));
    }
    const url = `${location.pathname}${params.size ? `?${params}` : ''}`;
    if (url === `${location.pathname}${location.search}`) return;
    if (push) history.pushState({ jccDeck: true }, '', url);
    else history.replaceState(history.state, '', url);
  }

  function showLibrary(library) {
    state.library = library;
    lineupPanel.hidden = library === 'decks';
    root.hidden = library !== 'decks';
    document.body.dataset.homeLibrary = library;
    document.querySelectorAll('a[data-home-library]').forEach((link) => {
      if (link.dataset.homeLibrary === library) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    window.dispatchEvent(new CustomEvent('jcc:home-library', { detail: { library } }));
    if (library === 'decks') { syncControls(); load(); ensureMe().then(() => D.recordLibraryVisit(state.csrf)); }
    else state.controller?.abort();
  }

  function syncControls() {
    els.search.value = state.q;
    els.codeToggle.setAttribute('aria-pressed', String(state.code === 'any'));
    els.portalText.textContent = PORTAL_NAMES[state.portal] || '全部传送门';
    els.portalToggle.classList.toggle('deck-portal', Boolean(state.portal));
    if (state.portal) els.portalToggle.dataset.portal = state.portal; else delete els.portalToggle.dataset.portal;
    els.portalMenu.querySelectorAll('button[data-portal]').forEach((item) => {
      item.classList.toggle('is-active', item.dataset.portal === state.portal);
      item.setAttribute('aria-checked', String(item.dataset.portal === state.portal));
    });
    els.tabs.querySelectorAll('[data-deck-tab]').forEach((tab) => {
      const active = tab.dataset.deckTab === state.tab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    requestAnimationFrame(updateIndicator);
  }

  function updateIndicator() {
    const active = els.tabs.querySelector('.tab.active');
    if (!active || root.hidden) return;
    const tab = active.getBoundingClientRect(), list = els.tabs.getBoundingClientRect();
    els.tabs.style.setProperty('--active-tab-width', `${tab.width}px`);
    els.tabs.style.setProperty('--active-tab-left', `${tab.left - list.left + els.tabs.scrollLeft}px`);
  }

  async function ensureMe() {
    if (state.me) return state.me;
    state.me = D.api('/api/me').then((data) => { state.user = data.user; state.csrf = data.csrf_token; return data; })
      .catch(() => { state.me = null; return null; });
    return state.me;
  }

  async function load() {
    const key = JSON.stringify([state.tab, state.q, state.portal, state.code, state.page]);
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    let skeletonTimer;
    function finishLoading() {
      clearTimeout(skeletonTimer);
      if (state.controller !== controller) return;
      els.list.classList.remove('is-loading', 'show-skeletons');
      els.list.setAttribute('aria-busy', 'false');
      els.list.inert = false;
      state.controller = null;
    }
    controller.signal.addEventListener('abort', finishLoading, { once: true });
    els.status.textContent = '正在加载卡组…';
    els.list.setAttribute('aria-busy', 'true');
    if (!state.loadedKey) {
      els.count.textContent = '正在加载卡组…';
      els.list.innerHTML = '<div class="deck-skeleton" aria-hidden="true"></div><div class="deck-skeleton" aria-hidden="true"></div>';
    } else {
      els.list.classList.add('is-loading');
      skeletonTimer = setTimeout(() => {
        els.list.classList.add('show-skeletons');
        els.list.inert = true;
      }, 200);
    }
    try {
      await ensureMe();
      if (controller.signal.aborted) return;
      if (['favorites', 'mine'].includes(state.tab) && !state.user) {
        state.items = []; state.total = 0; state.totalPages = 1;
        render(key);
        return;
      }
      const params = new URLSearchParams({ tab: state.tab, page: String(state.page), page_size: '10' });
      if (state.q) params.set('q', state.q);
      if (state.portal) params.set('portal', state.portal);
      if (state.code) params.set('code', state.code);
      const data = await D.api(`/api/orange-decks?${params}`, { signal: controller.signal });
      if (state.controller !== controller) return;
      if (state.library === 'decks' && state.code && data.page > data.total_pages) {
        change({ page: data.total_pages }, false);
        return;
      }
      Object.assign(state, { items: data.items, total: data.total, totalPages: data.total_pages, page: data.page });
      render(key);
    } catch (error) {
      if (error.name === 'AbortError' || state.controller !== controller) return;
      renderError(error);
    } finally {
      finishLoading();
    }
  }

  // Actions share the lineup card markup so icons, focus and avatar reactions stay consistent.
  function action(label, icon, name, extra = '', count = null) {
    return `<button type="button" class="small-button home-card-action" data-action="${name}" data-card-action="${icon}" ${extra}><span class="home-card-icon" data-card-icon="${icon}" aria-hidden="true"></span><span class="home-card-action-label">${label}</span>${count === null ? '' : `<span class="home-card-number">${Number(count).toLocaleString('zh-CN')}</span>`}</button>`;
  }

  function card(deck) {
    const badges = [
      deck.featured ? '<span class="deck-badge is-featured">推荐</span>' : '',
      STATUS[deck.status] ? `<span class="deck-badge ${STATUS[deck.status][1]}">${STATUS[deck.status][0]}</span>` : '',
      deck.compat.missing_cards ? '<span class="deck-badge is-danger">含失效卡片</span>' : '',
    ].join('');
    const over = !deck.compat.missing_cards && deck.cards.every(Boolean) && !deck.fits;
    const published = deck.status === 'published';
    const socialDisabled = pendingInteractions.has(deck.id) ? 'disabled' : '';
    const copies = Number(deck.copy_count || 0).toLocaleString('zh-CN');
    const social = published ? [
      action(deck.is_liked_today ? '已赞' : '点赞', 'heart', 'like', `${socialDisabled} aria-pressed="${deck.is_liked_today}" title="${deck.is_liked_today ? '今日已赞' : '点赞卡组'}"`, deck.like_count),
      action(deck.is_favorited ? '已收藏' : '收藏', 'bookmark', 'favorite', `${socialDisabled} aria-pressed="${deck.is_favorited}" title="${deck.is_favorited ? '取消收藏' : '收藏卡组'}"`, deck.favorite_count),
      // Same read-only count as the lineup card; one tally for both codes.
      `<span class="home-card-copy-count" role="img" aria-label="有效复制 ${copies} 次" title="有效复制次数，同一卡组 5 分钟内重复复制只计一次"><span class="home-card-icon" data-card-icon="copy" data-icon-preset="none" aria-hidden="true"></span><span class="home-card-number" data-copy-count>${copies}</span></span>`,
    ].join('') : '';
    const utilities = [
      deck.can_edit ? action('编辑', 'pencil', 'edit', '', null).replace('small-button home-card-action', 'small-button home-card-action home-card-quiet') : '',
      action('查看', 'arrow-up-right', 'open').replace('small-button home-card-action', 'small-button home-card-action home-card-detail'),
    ].join('');
    const credit = deck.author.credit === 'provided' ? `由 ${D.esc(deck.author.nickname)} 提供` : D.esc(deck.author.nickname);
    const author = `<span data-avatar></span><span class="home-card-author-name">${credit}</span>`;
    const date = (deck.published_at || deck.updated_at || '').split(' ')[0];
    // Both codes always keep their slot, so every card has the same rhythm; a missing one says so in words.
    const codes = [['plan', '方案码', deck.plan_code], ['lineup', '阵容码', deck.lineup_code]].map(([type, label, code]) =>
      `<button type="button" class="deck-code-action is-${type}" data-action="copy-${type}" ${code ? `title="复制${label}"` : `disabled title="作者暂未填写${label}"`}>${code
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9"/></svg>复制${label}`
        : `未提供${label}`}</button>`).join('');
    // One pip per energy point in the card's tier colour, matching the poster's energy track.
    const fills = deck.cards.flatMap((item) => (item && item.status !== 'missing' ? Array(Number(item.energy) || 0).fill(item.tier) : []));
    const pips = Array.from({ length: Math.max(deck.energy_limit, fills.length) }, (_, i) =>
      `<i${fills[i] ? ` data-tier="${D.esc(fills[i])}"` : ''}${i >= deck.energy_limit ? ' class="is-beyond"' : ''}></i>`).join('');
    return `<article class="lineup-card home-lineup-card deck-card" data-deck-id="${deck.id}" data-lineup-key="deck-${deck.id}" aria-labelledby="deck-title-${deck.id}">
      <header class="home-card-heading"><h3 class="lineup-title" id="deck-title-${deck.id}"><a href="${D.esc(deck.detail_url)}">${D.esc(deck.name)}</a></h3><span class="deck-badges">${badges}</span></header>
      <div class="home-card-byline lineup-byline">${deck.author.profile_url ? `<a class="author-link" href="${D.esc(deck.author.profile_url)}">${author}</a>` : `<span class="author-link">${author}</span>`}<time class="home-card-updated">${published ? '发布于' : '更新于'} ${D.esc(date)}</time></div>
      <div class="deck-card-body">
        <div class="deck-card-portal"><span class="deck-portal" data-portal="${D.esc(deck.portal.id)}">${D.portalMark(deck.portal.id)}${D.esc(deck.portal.name)}</span><span class="deck-energy-chip${over ? ' is-over' : ''}"><span class="deck-energy-pips" aria-hidden="true">${pips}</span>能量 <b>${deck.energy}</b> / ${deck.energy_limit}${over ? ' · 超限' : ''}</span></div>
        <ul class="deck-thumbs" aria-label="三张时间卡片">${deck.cards.map(D.thumb).join('')}</ul>
        <div class="deck-code-actions" role="group" aria-label="复制游戏代码">${codes}</div>
      </div>
      <footer class="home-card-footer"><div class="home-card-social">${social}</div><div class="home-card-utilities">${utilities}</div></footer>
    </article>`;
  }

  function hydrate(node, deck) {
    const avatar = D.avatar(deck.author, 28, `deck-${deck.id}`);
    const slot = node.querySelector('[data-avatar]');
    if (avatar && slot) slot.replaceWith(avatar);
    else slot?.remove();
  }

  function feedback(deck, kind) {
    const avatar = els.list.querySelector(`[data-deck-id="${deck.id}"] .user-avatar`);
    try { if (avatar) window.jccAvatar?.feedback?.(avatar, kind); } catch { /* Decorative only. */ }
  }

  // The home page keeps manual scroll restoration; return to the same deck after back/forward.
  let restoreY = null;
  try {
    const type = performance.getEntriesByType('navigation')[0]?.type;
    if (['back_forward', 'reload'].includes(type) && Number.isFinite(history.state?.jccDeckScroll)) restoreY = history.state.jccDeckScroll;
  } catch { /* Restoration is optional. */ }
  window.addEventListener('pagehide', () => {
    if (state.library !== 'decks') return;
    try { history.replaceState({ ...(history.state || {}), jccDeckScroll: scrollY }, '', location.href); } catch { /* Optional. */ }
  });

  function render(key) {
    state.loadedKey = key;
    els.status.textContent = `${TAB_NAMES[state.tab]} · 共 ${state.total} 套卡组`;
    els.count.textContent = `${state.total} 套卡组`;
    if (!state.items.length) {
      els.list.innerHTML = emptyState();
      els.pagination.replaceChildren();
      return;
    }
    els.list.innerHTML = state.items.map(card).join('');
    els.list.querySelectorAll('[data-deck-id]').forEach((node) => hydrate(node, state.items.find((deck) => String(deck.id) === node.dataset.deckId)));
    renderPagination();
    if (restoreY !== null) { const y = restoreY; restoreY = null; requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' })); }
  }

  function emptyState() {
    const filtered = state.q || state.portal;
    let reason = '';
    let [title, text, actions] = ['还没有公开卡组', '投稿你的方案码和阵容码，管理员完善后会在这里展示。', '<a class="deck-button is-primary" href="/lineup/new?type=submit">投稿卡组</a>'];
    if (['favorites', 'mine'].includes(state.tab) && !state.user) {
      [title, text, actions] = [state.tab === 'mine' ? '登录后查看我的卡组' : '登录后查看收藏', '收藏和发布的卡组会跟随账号保存。', '<a class="deck-button is-primary" href="/auth">登录 / 注册</a>'];
    } else if (state.code) {
      [title, text, actions] = ['没有可复制的卡组', '当前范围内没有提供方案码或阵容码的卡组。',
        '<button type="button" class="deck-button is-quiet" data-action="clear-code">取消代码筛选</button>'];
    } else if (filtered) {
      if (state.q) reason = 'search';
      [title, text, actions] = ['没有找到匹配的卡组', `${state.q ? `“${D.esc(state.q)}”` : ''}按卡组名称和所含卡片名称搜索${state.portal ? '，并按推荐传送门筛选' : ''}。`, '<button type="button" class="deck-button" data-action="clear">清除搜索与筛选</button>'];
    } else if (state.tab === 'hot') {
      [title, text] = ['还没有热门卡组', '热门只统计真实的点赞与收藏，有互动的卡组会出现在这里。'];
    } else if (state.tab === 'featured') {
      [title, text, actions] = ['暂无推荐卡组', '推荐由管理员挑选，可以先看看最新发布的卡组。', '<button type="button" class="deck-button" data-action="latest">查看最新</button>'];
    } else if (state.tab === 'favorites') {
      reason = 'favorites';
      [title, text, actions] = ['还没有收藏卡组', '在卡组上点“收藏”，之后可以在这里找回。', '<button type="button" class="deck-button" data-action="latest">浏览卡组</button>'];
    } else if (state.tab === 'mine') {
      [title, text, actions] = ['还没有你的卡组', '你的草稿、已发布的卡组和被采纳的投稿都会出现在这里。', '<a class="deck-button is-primary" href="/lineup/new?type=submit">投稿卡组</a> <a class="deck-button" href="/me/deck-submissions">我的投稿</a>'];
    }
    return `<div class="deck-empty" data-empty-reason="${reason}"><h3>${title}</h3><p>${text}</p><div class="deck-actions">${actions}</div></div>`;
  }

  function renderError(error) {
    els.status.textContent = '卡组加载失败';
    if (!state.loadedKey) els.count.textContent = '加载失败';
    els.pagination.replaceChildren();
    els.list.innerHTML = `<div class="deck-empty" role="alert"><h3>卡组加载失败</h3><p>${D.esc(error.message)}。搜索和筛选条件已保留。</p><div class="deck-actions"><button type="button" class="deck-button" data-action="retry">重新加载</button></div></div>`;
  }

  function renderPagination() {
    if (state.totalPages <= 1) { els.pagination.replaceChildren(); return; }
    els.pagination.innerHTML = `<button type="button" class="deck-button" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${state.page} / ${state.totalPages} 页</span><button type="button" class="deck-button" data-page="${state.page + 1}" ${state.page >= state.totalPages ? 'disabled' : ''}>下一页</button>`;
  }

  function change(next, push = true) {
    Object.assign(state, next);
    writeUrl(push);
    syncControls();
    load();
  }

  async function interact(control, deck, kind) {
    if (pendingInteractions.has(deck.id)) return;
    pendingInteractions.add(deck.id);
    const node = control.closest('[data-deck-id]');
    const restoreFocus = document.activeElement === control;
    node.querySelectorAll('.home-card-social button').forEach(button => { button.disabled = true; });
    try {
      await ensureMe();
      if (!state.user) { D.notify(kind === 'like' ? '登录后可以点赞卡组' : '登录后可以收藏卡组', 'info'); return; }
      if (kind === 'like' && deck.is_liked_today) { D.notify('今天已经点赞过这套卡组', 'info'); return; }
      let changes;
      if (kind === 'like') {
        const data = await D.api(`/api/orange-decks/${deck.id}/like`, { method: 'POST', csrf: state.csrf });
        changes = { is_liked_today: true, like_count: data.like_count };
        feedback(deck, 'like');
      } else {
        const data = await D.api(`/api/orange-decks/${deck.id}/favorite`, { method: deck.is_favorited ? 'DELETE' : 'POST', csrf: state.csrf });
        changes = { is_favorited: data.favorited, favorite_count: data.favorite_count };
        if (data.favorited) feedback(deck, 'favorite');
      }
      if (kind === 'like' || changes.is_favorited) window.jccSeasonal?.react(control, kind);
      else window.jccSeasonal?.unfavorite(control);
      Object.assign(deck, changes);
      const current = state.items.find(item => item.id === deck.id);
      if (current) Object.assign(current, changes);
    } catch (error) {
      D.notify(error.message, 'error');
    } finally {
      pendingInteractions.delete(deck.id);
      // Reconcile this deck if it is still visible; never steal focus from a new list.
      const current = state.items.find(item => item.id === deck.id);
      const currentNode = els.list.querySelector(`[data-deck-id="${deck.id}"]`);
      if (current && currentNode) {
        const focusStillHere = document.activeElement === control || document.activeElement === document.body;
        const fresh = document.createElement('div');
        fresh.innerHTML = card(current);
        currentNode.querySelector('.home-card-social').replaceWith(fresh.querySelector('.home-card-social'));
        if (currentNode === node && restoreFocus && focusStillHere) node.querySelector(`[data-action="${kind}"]`)?.focus({ preventScroll: true });
      }
    }
  }

  els.list.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action], [data-card-index]');
    if (!target) return;
    const node = target.closest('[data-deck-id]');
    const deck = node && state.items.find((item) => String(item.id) === node.dataset.deckId);
    if (target.dataset.cardIndex !== undefined && deck) {
      if (target.disabled) return;
      const cardId = deck.cards[Number(target.dataset.cardIndex)]?.id;
      target.disabled = true;
      D.api(`/api/orange-decks/${deck.id}`).then((fresh) => {
        if (!target.isConnected) return;
        const current = fresh.cards.find(card => card?.id === cardId);
        if (current) D.openCard(current, target);
        else D.notify('作者已调整这张卡片，请刷新卡组列表', 'info');
      }).catch(error => D.notify(error.message, 'error')).finally(() => { target.disabled = false; });
      return;
    }
    const action = target.dataset.action;
    if (action === 'retry') load();
    else if (action === 'clear-code') {
      change({ code: '', page: 1 });
      els.codeToggle.focus({ preventScroll: true });
    } else if (action === 'clear') change({ q: '', portal: '', page: 1 });
    else if (action === 'latest') change({ tab: 'latest', page: 1 });
    else if ((action === 'like' || action === 'favorite') && deck) interact(target, deck, action);
    else if (action === 'edit' && deck) location.href = `/orange-decks/${deck.id}/edit`;
    else if (action === 'open' && deck) location.href = deck.detail_url;
    else if (['copy-plan', 'copy-lineup'].includes(action) && deck && !target.disabled) {
      const codeType = action === 'copy-plan' ? 'plan' : 'lineup';
      const label = codeType === 'plan' ? '方案码' : '阵容码';
      const code = deck[codeType + '_code'];
      if (!code) return;
      target.disabled = true;
      D.copy(code).then(async (ok) => {
        if (ok) window.jccSeasonal?.react(target);
        D.notify(ok ? `${label}已复制` : '复制失败，请到详情页手动复制', ok ? 'success' : 'error');
        if (ok && deck.status === 'published') {
          feedback(deck, 'copy');
          try {
            const data = await D.recordCopy(deck.id, state.csrf, codeType, 'home');
            // Independent code requests may finish out of order, or after the list reloads.
            const current = state.items.find(item => item.id === deck.id);
            deck.copy_count = Math.max(deck.copy_count || 0, data.copy_count);
            if (current) {
              current.copy_count = Math.max(current.copy_count || 0, deck.copy_count);
              const count = els.list.querySelector(`[data-deck-id="${deck.id}"] [data-copy-count]`);
              if (count) {
                count.textContent = Number(current.copy_count).toLocaleString('zh-CN');
                count.parentElement.setAttribute('aria-label', `有效复制 ${count.textContent} 次`);
              }
            }
          } catch { D.notify(`${label}已复制，但次数未同步，请稍后刷新`, 'info'); }
        }
      }).catch(() => D.notify('复制失败，请到详情页手动复制', 'error')).finally(() => { target.disabled = false; });
    }
  });
  els.pagination.addEventListener('click', (event) => {
    const target = event.target.closest('[data-page]');
    if (!target || target.disabled) return;
    change({ page: Number(target.dataset.page) });
    root.scrollIntoView({ block: 'start' });
  });
  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-deck-tab]');
    if (tab && tab.dataset.deckTab !== state.tab) change({ tab: tab.dataset.deckTab, page: 1 });
  });
  els.tabs.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const tabs = [...els.tabs.querySelectorAll('[data-deck-tab]')];
    const next = tabs[(tabs.indexOf(document.activeElement) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next?.focus();
    next?.click();
  });
  els.codeToggle.addEventListener('click', () => {
    change({ code: state.code ? '' : 'any', q: els.search.value.trim().slice(0, 40), page: 1 });
  });
  // Same dropdown as the lineup season filter.
  const closePortalMenu = () => {
    els.portalMenu.classList.add('hidden');
    els.portalToggle.classList.remove('is-open');
    els.portalToggle.setAttribute('aria-expanded', 'false');
  };
  els.portalToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = els.portalMenu.classList.contains('hidden');
    els.portalMenu.classList.toggle('hidden', !open);
    els.portalToggle.classList.toggle('is-open', open);
    els.portalToggle.setAttribute('aria-expanded', String(open));
    if (open) (els.portalMenu.querySelector('button.is-active') || els.portalMenu.querySelector('button[data-portal]'))?.focus();
  });
  els.portalMenu.addEventListener('click', (event) => {
    const item = event.target.closest('button[data-portal]');
    if (!item) return;
    closePortalMenu();
    els.portalToggle.focus();
    if (item.dataset.portal !== state.portal) change({ portal: item.dataset.portal, page: 1 });
  });
  els.portalMenu.addEventListener('keydown', (event) => {
    const items = [...els.portalMenu.querySelectorAll('button[data-portal]')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  });
  document.addEventListener('click', (event) => { if (!event.target.closest('#deckPortalWrap')) closePortalMenu(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.portalMenu.classList.contains('hidden')) { closePortalMenu(); els.portalToggle.focus(); }
  });
  let timer, composing = false;
  const search = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!composing && els.search.value.trim() !== state.q) change({ q: els.search.value.trim().slice(0, 40), page: 1 }, false); }, 350);
  };
  els.search.addEventListener('compositionstart', () => { composing = true; });
  els.search.addEventListener('compositionend', () => { composing = false; search(); });
  els.search.addEventListener('input', search);
  els.search.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); clearTimeout(timer); change({ q: els.search.value.trim().slice(0, 40), page: 1 }, false); } });
  document.querySelectorAll('a[data-home-library]').forEach((link) => link.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.dataset.homeLibrary === state.library) return;
    state.library = link.dataset.homeLibrary;
    writeUrl(true);
    showLibrary(state.library);
  }));
  window.addEventListener('popstate', () => {
    const before = state.library;
    readUrl();
    if (state.library !== before) showLibrary(state.library);
    else if (state.library === 'decks') { syncControls(); load(); }
  });
  window.addEventListener('resize', updateIndicator);
  readUrl();
  if (state.library === 'decks') showLibrary('decks');
})();
