const HOME_VIEW_CACHE_TTL = 60000;

function savedHomeImageMode() {
  try {
    return localStorage.getItem('homeImageMode') === 'text' ? 'text' : 'image';
  } catch (_) {
    return 'image';
  }
}

const state = {
  lineups: [],
  liveCompsSummary: null,
  liveCompsPage: null,
  homeStats: null,
  lineupSeasons: [],
  liveCompSeasons: [],
  selectedLineupSeasonId: null,
  selectedLiveCompSeasonId: new URLSearchParams(location.search).get('live_season'),
  imageMode: savedHomeImageMode(),
  requestControllers: {
    lineups: null,
    liveComps: null,
  },
  homeViewCache: {
    lineups: new Map(),
    liveComps: new Map(),
  },
  query: '',
  searchOrigin: null,
  sort: 'live',
  view: 'live-comps',
  user: null,
  csrfToken: '',
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 1,
};

const LINEUP_PAGE_SIZE = 10;

const $ = (selector) => document.querySelector(selector);
const elements = {
  accountToggle: $('#accountToggle'),
  accountToggleText: $('#accountToggleText'),
  accountMenu: $('#accountMenu'),
  menuAuthLink: $('#menuAuthLink'),
  menuAccountLink: $('#menuAccountLink'),
  menuCreateLineupLink: $('#menuCreateLineupLink'),
  menuAdminLink: $('#menuAdminLink'),
  menuLogoutButton: $('#menuLogoutButton'),
  createLineupLink: $('#createLineupLink'),
  imageModeToggle: $('#imageModeToggle'),
  imageModeText: $('#imageModeText'),
  searchToggle: $('#searchToggle'),
  searchBack: $('#searchBack'),
  searchForm: $('#lineupSearch'),
  searchInput: $('#searchInput'),
  searchClearButton: $('#searchClearButton'),
  lineupList: $('#lineupList'),
  emptyState: $('#emptyState'),
  lineupCount: $('#lineupCount'),
  currentDisplayCount: $('#currentDisplayCount'),
  liveCompsUpdatedAt: $('#liveCompsUpdatedAt'),
  seasonFilterToggle: $('#seasonFilterToggle'),
  seasonFilterText: $('#seasonFilterText'),
  seasonFilterMenu: $('#seasonFilterMenu'),
  seasonMenuWrap: $('#seasonMenuWrap'),
  favoritesTab: $('#favoritesTab'),
  mineTab: $('#mineTab'),
  tabs: $('#tabs'),
  tabIndicator: $('#tabIndicator'),
  pagination: $('#pagination'),
  themeToggle: $('#themeToggle'),
  themeIcon: $('#themeIcon'),
  themeText: $('#themeText'),
  authPromptRoot: $('#authPromptRoot'),
  listHeading: $('#listHeading'),
  mobileResourceTrigger: $('#mobileResourceTrigger'),
  mobileResourceDialog: $('#mobileResourceDialog'),
  mobileResourceClose: $('#mobileResourceClose'),
};

const lineupLoader = window.JccHomeTransitions.createLineupLoader({
  container: elements.lineupList,
  count: 3,
});
const paginationCompactQuery = globalThis.matchMedia('(max-width: 520px)');
const mobileResourceQuery = globalThis.matchMedia('(max-width: 520px)');
let pendingPaginationScroll = false;
let homeLoadGeneration = 0;
let deferredLineupLoad = false;
window.addEventListener('jcc:home-library', (event) => {
  syncCreateLink();
  if (event.detail?.library !== 'lineups') return;
  updateTabIndicator();
  if (!deferredLineupLoad) return;
  deferredLineupLoad = false;
  loadCurrentView().catch(() => renderLoadError());
});
window.JccHomeNavigation.install(state);
window.addEventListener('pageshow', async event => {
  if (!event.persisted) return;
  try {
    const before = state.user?.id || 'guest';
    const snapshot = history.state?.jccHome;
    await loadMe();
    if ((state.user?.id || 'guest') !== before) {
      invalidateHomeViewCache();
      state.view = 'live-comps'; state.sort = 'live'; state.page = 1; state.query = ''; state.searchOrigin = null;
      syncActiveTab(); await loadCurrentView();
      return;
    }
    await restoreHomePosition(snapshot);
  } catch (_) {
    renderLoadError(true);
  }
});

setTheme(document.documentElement.dataset.theme || 'light');
renderHomeImageModeToggle();
boot().catch(() => renderLoadError(true));

elements.imageModeToggle?.addEventListener('click', toggleHomeImageMode);
elements.themeToggle.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
elements.accountToggle.addEventListener('click', handleAccountToggle);
elements.menuLogoutButton.addEventListener('click', logout);
elements.menuAuthLink.addEventListener('click', () => {
  trackGrowth('click_login_entry', { source: 'account_menu' });
});
document.addEventListener('click', closeAccountMenuOnOutsideClick);
document.addEventListener('keydown', closeAccountMenuOnEscape);
// The input holds the draft. Only a submitted query belongs in history, filters and analytics.
let searchComposing = false;
let lastSubmission = null;
let loadingTimer;
let visibleLineupScope = '';
elements.searchToggle.addEventListener('click', () => setSearchExpanded(true));
elements.searchBack.addEventListener('click', () => setSearchExpanded(false));
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.repeat ||
      event.ctrlKey || event.altKey || event.metaKey || elements.searchForm.hidden ||
      document.body.dataset.homeLibrary !== 'lineups' || document.querySelector('dialog[open], [role="dialog"]:not([hidden]):not(.hidden)') ||
      event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"]')) return;
  event.preventDefault();
  setSearchExpanded(true);
  const rect = elements.listHeading.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > innerHeight) elements.listHeading.scrollIntoView({ block: 'start', behavior: 'instant' });
});
document.addEventListener('click', event => {
  if (elements.searchForm.inert || searchComposing || elements.searchInput.value.trim() || state.query ||
      event.target.closest('#listHeading, #emptyState')) return;
  setSearchExpanded(false, false);
});
elements.searchForm.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || searchComposing) return;
  event.preventDefault();
  setSearchExpanded(false);
});
elements.searchInput.addEventListener('input', syncSearchClearButton);
elements.searchClearButton.addEventListener('click', clearLineupSearch);
elements.searchInput.addEventListener('compositionstart', () => { searchComposing = true; });
elements.searchInput.addEventListener('compositionend', () => { searchComposing = false; });
elements.searchForm.querySelector('[type="submit"]').addEventListener('mousedown', event => {
  if (document.activeElement === elements.searchInput) event.preventDefault();
});
elements.searchForm.addEventListener('submit', event => {
  event.preventDefault();
  if (searchComposing || elements.searchForm.inert || state.view === 'live-comps') return;
  const query = elements.searchInput.value.trim();
  elements.searchInput.value = query;
  if (!query) return clearLineupSearch();
  syncSearchClearButton();
  if (lastSubmission?.key === submissionKey(query) && performance.now() < lastSubmission.until) return;
  const previous = window.JccHomeNavigation.searchOrigin(state);
  if (!state.query && previous?.page !== state.page) {
    state.searchOrigin = window.JccHomeNavigation.capture(state);
  }
  cancelPaginationNavigation();
  state.query = query;
  state.page = 1;
  loadLineups({ recordSearch: true });
});
elements.seasonFilterToggle?.addEventListener('click', toggleSeasonMenu);
elements.seasonMenuWrap?.addEventListener('keydown', navigateSeasonMenu);
window.addEventListener('resize', positionSeasonMenu);
document.addEventListener('click', closeSeasonMenuOnOutsideClick);
elements.tabs.addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (!tab) return;
  if (!state.user && tab.dataset.view === 'favorites') {
    requireAuthIntent({ type: 'open_view_favorites' }, '登录后可收藏阵容并随时找回');
    return;
  }
  if (!state.user && tab.dataset.view === 'mine') {
    requireAuthIntent({ type: 'open_view_mine' }, '登录后可查看和管理你发布的阵容');
    return;
  }
  setActiveTab(tab.dataset.sort, tab.dataset.view);
  loadCurrentView();
});
window.addEventListener('resize', updateTabIndicator);
elements.pagination.addEventListener('click', (event) => {
  const button = event.target.closest('[data-page]');
  if (!button) return;
  const nextPage = Number(button.dataset.page);
  if (!nextPage || nextPage === state.page) return;
  state.page = nextPage;
  pendingPaginationScroll = true;
  loadCurrentView();
});
paginationCompactQuery.addEventListener('change', () => renderPagination());
elements.createLineupLink.addEventListener('click', (event) => {
  if (state.user) return;
  event.preventDefault();
  requireAuthIntent({ type: 'open_create_lineup' }, '登录后可发布和管理自己的阵容');
});
elements.mobileResourceTrigger?.addEventListener('click', openMobileResourceDialog);
elements.mobileResourceClose?.addEventListener('click', closeMobileResourceDialog);
elements.mobileResourceDialog?.addEventListener('close', handleMobileResourceDialogClosed);
elements.mobileResourceDialog?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeMobileResourceDialog();
});
elements.mobileResourceDialog?.addEventListener('click', (event) => {
  if (event.target === elements.mobileResourceDialog) closeMobileResourceDialog();
});
elements.mobileResourceDialog?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', closeMobileResourceDialog);
});
mobileResourceQuery.addEventListener('change', (event) => {
  if (!event.matches) closeMobileResourceDialog({ restoreFocus: false });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !elements.mobileResourceDialog?.open) return;
  event.preventDefault();
  closeMobileResourceDialog();
});

function openMobileResourceDialog() {
  if (!elements.mobileResourceDialog || elements.mobileResourceDialog.open) return;
  elements.mobileResourceTrigger?.setAttribute('aria-expanded', 'true');
  elements.mobileResourceDialog.showModal();
}

function closeMobileResourceDialog({ restoreFocus = true } = {}) {
  if (!elements.mobileResourceDialog?.open) return;
  elements.mobileResourceDialog.dataset.restoreFocus = String(restoreFocus);
  elements.mobileResourceDialog.close();
}

function handleMobileResourceDialogClosed() {
  elements.mobileResourceTrigger?.setAttribute('aria-expanded', 'false');
  const restoreFocus = elements.mobileResourceDialog?.dataset.restoreFocus !== 'false';
  if (elements.mobileResourceDialog) delete elements.mobileResourceDialog.dataset.restoreFocus;
  if (restoreFocus) elements.mobileResourceTrigger?.focus();
}

async function boot() {
  await loadMe();
  const snapshot = window.JccHomeNavigation.read(state.user);
  if (snapshot) {
    Object.assign(state, { sort: snapshot.sort, view: snapshot.view, query: snapshot.query, page: snapshot.page,
      selectedLineupSeasonId: snapshot.lineupSeason, selectedLiveCompSeasonId: snapshot.liveSeason });
    state.searchOrigin = snapshot.query ? snapshot.searchOrigin || null : null;
    syncActiveTab();
  }
  window.JccHomeNavigation.consumeFlag();
  applySavedMessage();
  await consumePendingIntent();
  loadHomeStats();
  // The deck library is a sibling view; load lineups only once their panel is shown.
  if (document.body.dataset.homeLibrary === 'decks') deferredLineupLoad = true;
  else await loadCurrentView();
  if (snapshot && !deferredLineupLoad) {
    await restoreHomePosition(snapshot);
  }
  renderGuestbookTrigger();
}

async function restoreHomePosition(snapshot) {
  const generation = homeLoadGeneration;
  await window.JccHomeNavigation.restorePosition(snapshot);
  if (generation === homeLoadGeneration) window.JccHomeNavigation.save(state);
}

function renderHomeImageModeToggle() {
  if (!elements.imageModeToggle || !elements.imageModeText) return;
  const isImageMode = state.imageMode === 'image';
  elements.imageModeText.textContent = isImageMode ? '有图' : '无图';
  elements.imageModeToggle.setAttribute('aria-pressed', String(isImageMode));
  elements.imageModeToggle.setAttribute('aria-label', isImageMode ? '切换为首页无图片模式' : '切换为首页有图片模式');
}

function initBorderGlowCard(card, options = {}) {
  if (!card || card.dataset.borderGlowReady === 'true') return;
  if (window.matchMedia?.('(hover: none), (pointer: coarse)').matches) return;
  card.dataset.borderGlowReady = 'true';
  card.classList.add('border-glow-card');

  const {
    glowColor = 'rgba(245, 185, 92, 0.92)',
    glowColorSoft = 'rgba(201, 100, 66, 0.28)',
    glowColorFaint = 'rgba(245, 185, 92, 0.16)',
    fillOpacity = '0.18',
    edgeSensitivity = '34',
    coneSpread = '22',
    initialSweep = false,
  } = options;

  card.style.setProperty('--glow-color', glowColor);
  card.style.setProperty('--glow-color-soft', glowColorSoft);
  card.style.setProperty('--glow-color-faint', glowColorFaint);
  card.style.setProperty('--fill-opacity', fillOpacity);
  card.style.setProperty('--edge-sensitivity', edgeSensitivity);
  card.style.setProperty('--cone-spread', coneSpread);

  if (!card.querySelector(':scope > .edge-light')) {
    const edgeLight = document.createElement('span');
    edgeLight.className = 'edge-light';
    edgeLight.setAttribute('aria-hidden', 'true');
    card.prepend(edgeLight);
  }

  card.addEventListener('pointermove', handleBorderGlowPointerMove);
  card.addEventListener('pointerleave', handleBorderGlowPointerLeave);

  if (initialSweep && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    runBorderGlowSweep(card);
  }
}

function handleBorderGlowPointerMove(event) {
  const card = event.currentTarget;
  const rect = card.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const kx = dx === 0 ? Infinity : cx / Math.abs(dx);
  const ky = dy === 0 ? Infinity : cy / Math.abs(dy);
  const edge = Math.min(Math.max(1 / Math.min(kx, ky), 0), 1);
  let angle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
  if (angle < 0) angle += 360;
  card.style.setProperty('--edge-proximity', `${(edge * 100).toFixed(3)}`);
  card.style.setProperty('--cursor-angle', `${angle.toFixed(3)}deg`);
}

function handleBorderGlowPointerLeave(event) {
  event.currentTarget.style.setProperty('--edge-proximity', '0');
}

function runBorderGlowSweep(card) {
  card.classList.add('border-glow-sweep');
  card.style.setProperty('--cursor-angle', '115deg');
  window.setTimeout(() => {
    card.style.setProperty('--cursor-angle', '430deg');
  }, 80);
  window.setTimeout(() => {
    card.classList.remove('border-glow-sweep');
    card.style.setProperty('--edge-proximity', '0');
  }, 1200);
}

function toggleHomeImageMode() {
  state.imageMode = state.imageMode === 'image' ? 'text' : 'image';
  try { localStorage.setItem('homeImageMode', state.imageMode); } catch (_) { /* Keep the toggle usable when storage is unavailable. */ }
  renderHomeImageModeToggle();
  if (state.view === 'live-comps') {
    renderLiveComps();
  }
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (state.csrfToken && ['POST', 'PUT', 'DELETE'].includes(options.method)) headers['X-CSRF-Token'] = state.csrfToken;
  const response = await fetch(url, { ...options, headers });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || '操作失败');
  return data;
}

async function trackGrowth(eventName, payload = {}) {
  if (!state.csrfToken) return;
  await fetch('/api/growth-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrfToken },
    body: JSON.stringify({
      event_name: eventName,
      page_key: 'home',
      ref_lineup_id: payload.lineupId || null,
      payload,
    }),
  }).catch(() => {});
}

function abortHomeRequest(kind) {
  const controller = state.requestControllers[kind];
  if (controller) controller.abort();
}

function homeCacheKey(kind, keyParts) {
  return `${kind}:${keyParts.map((part) => String(part ?? '')).join('|')}`;
}

function readHomeCache(kind, key) {
  const cached = state.homeViewCache[kind].get(key);
  if (!cached) return null;
  if (Date.now() - cached.loadedAt > HOME_VIEW_CACHE_TTL) {
    state.homeViewCache[kind].delete(key);
    return null;
  }
  return cached.value;
}

function writeHomeCache(kind, key, value) {
  state.homeViewCache[kind].set(key, {
    loadedAt: Date.now(),
    value,
  });
}

function invalidateHomeViewCache(kind = null) {
  if (kind) {
    state.homeViewCache[kind]?.clear();
    return;
  }
  Object.values(state.homeViewCache).forEach((cache) => cache.clear());
}

async function fetchCachedJson(kind, key, url, signal) {
  const cached = readHomeCache(kind, key);
  if (cached) return cached;
  const data = await api(url, { signal });
  writeHomeCache(kind, key, data);
  return data;
}

function isAbortError(error) {
  return error?.name === 'AbortError';
}

async function loadMe() {
  const data = await api('/api/me');
  state.user = data.user;
  state.csrfToken = data.csrf_token;
  renderAuth();
}

async function loadHomeStats() {
  try {
    const payload = await api('/api/home-stats');
    if (!Number.isFinite(payload.total_public_lineups)) throw new Error('无效统计');
    state.homeStats = {
      total_public_lineups: Number(payload.total_public_lineups || 0),
    };
    renderHomeStats();
  } catch (_) {
    state.homeStats = null;
    if (elements.lineupCount) {
      elements.lineupCount.classList.remove('has-handwriting');
      elements.lineupCount.classList.add('stat-count-status');
      elements.lineupCount.removeAttribute('aria-label');
      delete elements.lineupCount.dataset.handwritingValue;
      elements.lineupCount.textContent = '统计暂不可用';
    }
  }
}

function renderHomeStats() {
  if (!elements.lineupCount || !state.homeStats) return;
  elements.lineupCount.classList.remove('stat-count-status');
  if (window.jccHandwritingCount) {
    window.jccHandwritingCount.render(elements.lineupCount, state.homeStats.total_public_lineups);
  } else {
    elements.lineupCount.textContent = state.homeStats.total_public_lineups;
  }
}

async function loadLineupSeasons() {
  if (state.lineupSeasons.length) return;
  const payload = await api('/api/lineup-seasons');
  state.lineupSeasons = payload.seasons || [];
  state.selectedLineupSeasonId = state.selectedLineupSeasonId || payload.default_season_id || state.lineupSeasons[0]?.id || '';
  if (!state.lineupSeasons.some(item => item.id === state.selectedLineupSeasonId)) state.selectedLineupSeasonId = payload.default_season_id || state.lineupSeasons[0]?.id || '';
  renderLineupSeasonFilter();
}

async function loadLiveCompSeasons() {
  if (state.liveCompSeasons.length) return;
  const payload = await api('/api/live-comps/seasons');
  state.liveCompSeasons = payload.seasons || [];
  state.selectedLiveCompSeasonId = state.selectedLiveCompSeasonId || payload.default_season_id || state.liveCompSeasons[0]?.id || '';
  if (!state.liveCompSeasons.some(item => item.id === state.selectedLiveCompSeasonId)) state.selectedLiveCompSeasonId = payload.default_season_id || state.liveCompSeasons[0]?.id || '';
  renderLineupSeasonFilter();
}

function toggleSeasonMenu(event) {
  event.stopPropagation();
  if (!elements.seasonFilterMenu.classList.contains('hidden')) return closeSeasonMenu();
  elements.seasonFilterMenu.classList.remove('hidden');
  elements.seasonFilterToggle.classList.add('is-open');
  elements.seasonFilterToggle.setAttribute('aria-expanded', 'true');
  positionSeasonMenu();
  const current = elements.seasonFilterMenu.querySelector('[aria-checked="true"]');
  if (current) {
    current.focus({ preventScroll: true });
    current.scrollIntoView({ block: 'nearest' });
  }
  elements.seasonFilterMenu.scrollIntoView({ block: 'nearest' });
}

function positionSeasonMenu() {
  const menu = elements.seasonFilterMenu;
  if (!menu || menu.classList.contains('hidden')) return;
  const left = elements.seasonMenuWrap.getBoundingClientRect().left;
  const available = document.documentElement.clientWidth - left - 12;
  menu.style.left = Math.min(0, available - menu.offsetWidth) + 'px';
}

function closeSeasonMenu(restoreFocus = false) {
  if (!elements.seasonFilterMenu || !elements.seasonFilterToggle) return;
  elements.seasonFilterMenu.classList.add('hidden');
  elements.seasonFilterToggle.classList.remove('is-open');
  elements.seasonFilterToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) elements.seasonFilterToggle.focus({ preventScroll: true });
}

function closeSeasonMenuOnOutsideClick(event) {
  if (event.target.closest('#seasonMenuWrap')) return;
  closeSeasonMenu();
}

function navigateSeasonMenu(event) {
  const menu = elements.seasonFilterMenu;
  if (menu.classList.contains('hidden')) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      toggleSeasonMenu(event);
    }
    return;
  }
  if (event.key === 'Tab') return closeSeasonMenu(true);
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSeasonMenu(true);
    return;
  }
  const options = Array.from(menu.children);
  const i = options.indexOf(document.activeElement);
  const n = options.length;
  const next = { ArrowDown: (i + 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 };
  if (options[next[event.key]]) {
    event.preventDefault();
    options[next[event.key]].focus();
  }
}

function renderAuth() {
  window.JccLineupNotifications.setSession({ user: state.user, api, onOpen: closeAccountMenu });
  const loggedIn = Boolean(state.user);
  const nickname = state.user?.nickname || state.user?.username || '';
  const isAdmin = Boolean(state.user && state.user.role === 'admin');
  elements.mineTab.classList.toggle('hidden', !loggedIn);
  elements.favoritesTab.classList.remove('hidden');
  elements.accountToggle.querySelector('.user-avatar')?.remove();
  document.querySelector('#menuAvatarLink').classList.toggle('hidden', !loggedIn);
  if (loggedIn) elements.accountToggle.prepend(window.jccAvatar.image(state.user.avatar_config || state.user.avatar_color, 30));
  elements.accountToggleText.textContent = loggedIn ? nickname : '登录 / 注册';
  elements.accountToggleText.title = nickname;
  elements.menuAuthLink.classList.add('hidden');
  elements.menuAccountLink.classList.toggle('hidden', !loggedIn);
  elements.menuCreateLineupLink.classList.toggle('hidden', !loggedIn);
  elements.menuAdminLink.classList.toggle('hidden', !isAdmin && state.user?.role !== 'automation');
  elements.menuLogoutButton.classList.toggle('hidden', !loggedIn);
  syncCreateLink();
  if (!loggedIn && (state.view === 'mine' || state.view === 'favorites')) {
    state.sort = 'live';
    state.view = 'live-comps';
    state.page = 1;
  }
  closeAccountMenu();
  syncActiveTab();
}

// The shared publish page opens on the type that matches the library being viewed.
function syncCreateLink() {
  const loggedIn = Boolean(state.user);
  const decks = document.body.dataset.homeLibrary === 'decks';
  elements.createLineupLink.href = loggedIn ? `/lineup/new?type=${decks ? 'submit' : 'lineup'}` : '/auth';
  elements.createLineupLink.textContent = decks ? '投稿卡组' : '新增阵容';
}

function handleAccountToggle(event) {
  if (!state.user) {
    trackGrowth('click_login_entry', { source: 'header' });
    window.location.href = '/auth';
    return;
  }
  toggleAccountMenu(event);
}

function toggleAccountMenu(event) {
  event.stopPropagation();
  window.JccLineupNotifications.close();
  const willOpen = elements.accountMenu.classList.contains('hidden');
  elements.accountMenu.classList.toggle('hidden', !willOpen);
  elements.accountToggle.classList.toggle('is-open', willOpen);
  elements.accountToggle.setAttribute('aria-expanded', String(willOpen));
}

function closeAccountMenu() {
  elements.accountMenu.classList.add('hidden');
  elements.accountToggle.classList.remove('is-open');
  elements.accountToggle.setAttribute('aria-expanded', 'false');
}

function closeAccountMenuOnOutsideClick(event) {
  if (event.target.closest('#accountMenuWrap')) return;
  closeAccountMenu();
}

function closeAccountMenuOnEscape(event) {
  if (event.key === 'Escape') closeAccountMenu();
}
async function logout() {
  await api('/api/logout', { method: 'POST' });
  invalidateHomeViewCache('lineups');
  state.user = null;
  state.query = '';
  state.searchOrigin = null;
  state.sort = 'live';
  state.view = 'live-comps';
  state.page = 1;
  closeAuthPrompt(true);
  showMessage('已退出登录');
  renderAuth();
  await loadCurrentView();
}

function finishListLoading() {
  clearTimeout(loadingTimer);
  elements.lineupList.removeAttribute('aria-busy');
  elements.lineupList.classList.remove('is-refreshing');
  elements.lineupList.inert = elements.pagination.inert = false;
}

function startListLoading(scope) {
  const keepCards = visibleLineupScope === scope && elements.lineupList.querySelector('.home-lineup-card');
  elements.currentDisplayCount.dataset.ready = 'false';
  elements.lineupList.setAttribute('aria-busy', 'true');
  elements.lineupList.inert = elements.pagination.inert = true;
  loadingTimer = setTimeout(() => {
    elements.currentDisplayCount.textContent = '正在加载阵容…';
    if (keepCards) elements.lineupList.classList.add('is-refreshing');
    else lineupLoader.showLoading();
  }, 180);
}

function submissionKey(query) {
  return JSON.stringify([state.user?.id, state.view, state.sort, state.selectedLineupSeasonId,
    query.toLowerCase().replace(/\s+/g, ' ')]);
}

async function loadLineups(options = {}) {
  if (state.view === 'live-comps') return;
  lastSubmission = options.recordSearch ? { key: submissionKey(state.query), until: Infinity } : null;
  window.JccHomeNavigation.cancelRestore();
  finishListLoading();
  elements.searchToggle.classList.toggle('has-query', Boolean(state.query));
  elements.searchToggle.setAttribute('aria-label', state.query ? `搜索阵容，当前关键词 ${state.query}` : '搜索阵容');
  const generation = ++homeLoadGeneration;
  try {
    await performLoadLineups(options, generation);
    if (generation === homeLoadGeneration && lastSubmission) lastSubmission.until = performance.now() + 800;
  } catch (error) {
    if (!isAbortError(error) && generation === homeLoadGeneration) {
      lastSubmission = null;
      renderLoadError(false, options);
    }
  } finally {
    if (generation === homeLoadGeneration) finishListLoading();
  }
}

async function performLoadLineups(options, generation) {
  elements.emptyState.classList.add('hidden');
  await loadLineupSeasons();
  if (generation !== homeLoadGeneration) return;
  const scope = JSON.stringify([state.user?.id, state.view, state.sort, state.selectedLineupSeasonId]);
  const params = new URLSearchParams({
    sort: state.sort,
    view: state.view,
    page: String(state.page),
    page_size: String(LINEUP_PAGE_SIZE),
  });
  if (state.query) params.set('q', state.query);
  if (state.selectedLineupSeasonId) params.set('season', state.selectedLineupSeasonId);
  const requestKey = homeCacheKey('lineups', [
    state.user?.id || 'guest',
    state.view,
    state.sort,
    state.query,
    state.selectedLineupSeasonId || '',
    state.page,
    LINEUP_PAGE_SIZE,
  ]);
  const cachedResponse = readHomeCache('lineups', requestKey);
  const shouldShowLoading = !cachedResponse && !options.preserveContent;
  if (shouldShowLoading) startListLoading(scope);
  abortHomeRequest('lineups');
  const controller = new AbortController();
  state.requestControllers.lineups = controller;
  try {
    // Query results and receipts depend on the server's current alias library.
    const url = `/api/lineups?${params}`;
    const response = state.query
      ? await api(url, { signal: controller.signal })
      : cachedResponse || await fetchCachedJson('lineups', requestKey, url, controller.signal);
    if (state.requestControllers.lineups !== controller || generation !== homeLoadGeneration) return;
    if (!Array.isArray(response.items) || !Number.isInteger(response.total)) throw new Error('阵容数据格式无效');
    state.lineups = response.items || [];
    state.total = response.total ?? state.lineups.length;
    state.page = response.page ?? 1;
    state.pageSize = response.page_size ?? state.pageSize;
    state.totalPages = response.total_pages ?? 1;
    const animate = Boolean(elements.lineupList.querySelector('.t-skel:not(.is-revealed)'));
    finishListLoading();
    visibleLineupScope = scope;
    renderLineups({ animate });
    renderPagination();
    completePaginationNavigation();
    window.JccHomeNavigation.save(state);
    if (options.recordSearch && response.search_receipt) recordSearch(response.search_receipt);
    if (options.recordSearch && state.total && elements.searchInput.value.trim() === state.query &&
        matchMedia('(pointer: coarse)').matches) elements.searchInput.blur();
    if (options.restore) await restoreHomePosition(options.restore);
  } catch (error) {
    if (isAbortError(error)) return;
    if (state.requestControllers.lineups !== controller || generation !== homeLoadGeneration) return;
    if (state.requestControllers.lineups === controller) lineupLoader.fail();
    if (state.requestControllers.lineups === controller) cancelPaginationNavigation();
    throw error;
  } finally {
    if (state.requestControllers.lineups === controller) state.requestControllers.lineups = null;
  }
}

function setSearchExpanded(expanded, focus = true) {
  if (expanded) {
    window.JccHomeNavigation.cancelRestore();
    closeSeasonMenu();
    if (!state.query) state.searchOrigin = window.JccHomeNavigation.capture(state);
  } else if (!state.query) {
    state.searchOrigin = null;
  }
  elements.listHeading.classList.toggle('is-searching', expanded);
  elements.searchToggle.setAttribute('aria-expanded', String(expanded));
  elements.searchForm.inert = !expanded;
  if (state.query && elements.currentDisplayCount.dataset.ready === 'true') renderCurrentDisplayCount();
  if (focus) {
    const target = expanded ? elements.searchInput : elements.searchToggle;
    target.focus({ preventScroll: true });
  }
}

function syncSearchInputState(isLiveComps) {
  elements.liveCompsUpdatedAt.classList.toggle('hidden', !isLiveComps);
  elements.listHeading.classList.toggle('has-live-update', isLiveComps);
  if (isLiveComps || elements.searchForm.hidden) {
    setSearchExpanded(false, false);
    elements.searchInput.value = isLiveComps ? '' : state.query;
    searchComposing = false;
  }
  elements.searchForm.hidden = isLiveComps;
  elements.searchToggle.hidden = isLiveComps;
  elements.searchInput.disabled = isLiveComps;
  syncSearchClearButton();
}

function syncSearchClearButton() {
  elements.searchClearButton.disabled = elements.searchInput.disabled || !(elements.searchInput.value || state.query);
}

function clearLineupSearch() {
  elements.searchInput.value = '';
  elements.searchClearButton.disabled = true;
  const restore = window.JccHomeNavigation.searchOrigin(state);
  const returningToCards = restore && restore.y > scrollY + elements.listHeading.offsetHeight;
  if (returningToCards) setSearchExpanded(false, false);
  else (elements.searchForm.inert ? elements.searchToggle : elements.searchInput).focus({ preventScroll: true });
  if (!state.query) return;
  cancelPaginationNavigation();
  state.query = '';
  state.searchOrigin = null;
  state.page = restore?.page || 1;
  loadLineups({ restore });
}

async function loadCurrentView() {
  const isLiveComps = state.view === 'live-comps';
  abortHomeRequest(isLiveComps ? 'lineups' : 'liveComps');
  syncSearchInputState(isLiveComps);
  if (isLiveComps) {
    window.JccHomeNavigation.cancelRestore();
    lastSubmission = null;
    visibleLineupScope = '';
    finishListLoading();
    await loadLiveComps();
    return;
  }
  await loadLineups();
}

async function loadLiveComps() {
  elements.currentDisplayCount.textContent = '正在加载阵容…';
  elements.liveCompsUpdatedAt.textContent = '正在加载更新时间…';
  const generation = ++homeLoadGeneration;
  try { await performLoadLiveComps(generation); } catch (error) {
    if (!isAbortError(error) && generation === homeLoadGeneration) renderLoadError();
  }
}

async function performLoadLiveComps(generation) {
  if (!state.liveCompsPage) lineupLoader.showLoading();
  elements.emptyState.classList.add('hidden');
  await loadLiveCompSeasons();
  if (generation !== homeLoadGeneration) return;
  const seasonQuery = state.selectedLiveCompSeasonId ? `&season=${encodeURIComponent(state.selectedLiveCompSeasonId)}` : '';
  const summarySeasonQuery = state.selectedLiveCompSeasonId ? `?season=${encodeURIComponent(state.selectedLiveCompSeasonId)}` : '';
  const seasonKey = state.selectedLiveCompSeasonId || 'default';
  abortHomeRequest('liveComps');
  const controller = new AbortController();
  state.requestControllers.liveComps = controller;
  try {
    const [summary, pagePayload] = await Promise.all([
      fetchCachedJson('liveComps', homeCacheKey('liveSummary', [seasonKey]), `/api/live-comps/summary${summarySeasonQuery}`, controller.signal),
      fetchCachedJson('liveComps', homeCacheKey('livePage', [seasonKey, state.page]), `/api/live-comps?page=${state.page}${seasonQuery}`, controller.signal),
    ]);
    if (state.requestControllers.liveComps !== controller || generation !== homeLoadGeneration) return;
    if (!Array.isArray(pagePayload.items) || !Number.isInteger(pagePayload.total)
      || (summary.source_meta?.is_valid === false && summary.updated_at)) {
      throw new Error('榜单数据暂不可用');
    }
    state.liveCompsSummary = summary;
    state.liveCompsPage = pagePayload;
    state.total = pagePayload.total ?? 0;
    state.page = pagePayload.page ?? 1;
    state.pageSize = pagePayload.page_size ?? state.pageSize;
    state.totalPages = pagePayload.total_pages ?? 1;
    renderLiveComps();
    renderPagination();
    completePaginationNavigation();
    window.JccHomeNavigation.save(state);
  } catch (error) {
    if (isAbortError(error)) return;
    if (state.requestControllers.liveComps !== controller) return;
    if (state.requestControllers.liveComps === controller) cancelPaginationNavigation();
    throw error;
  } finally {
    if (state.requestControllers.liveComps === controller) state.requestControllers.liveComps = null;
  }
}

function renderLineupSeasonFilter() {
  if (!elements.seasonFilterMenu || !elements.seasonFilterText) return;
  elements.seasonFilterMenu.replaceChildren();
  const isLiveComps = state.view === 'live-comps';
  const seasons = isLiveComps ? state.liveCompSeasons : state.lineupSeasons;
  const selectedSeasonId = isLiveComps ? state.selectedLiveCompSeasonId : state.selectedLineupSeasonId;
  const index = Math.max(0, seasons.findIndex(season => season.id === selectedSeasonId));
  const icons = window.JccHomeSeasonIcons;
  const entries = icons?.describe(seasons);
  const toggle = elements.seasonFilterToggle;
  const labelText = entries?.[index]?.label || seasons[index]?.name || seasons[index]?.id || '暂无可用赛季';
  toggle.disabled = !seasons.length;
  toggle.title = labelText;
  toggle.setAttribute('aria-label', seasons.length ? '切换赛季，当前为 ' + labelText : labelText);
  elements.seasonFilterText.textContent = labelText;
  toggle.querySelector('.home-season-mark')?.remove();
  if (entries?.[index]) toggle.prepend(icons.mark(entries[index], true));
  seasons.forEach((season, i) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `account-menu-item season-option${season.id === selectedSeasonId ? ' is-active' : ''}`;
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(season.id === selectedSeasonId));
    item.title = entries?.[i]?.label || season.name || season.id;
    const label = document.createElement('span');
    label.className = 'season-option-label';
    label.textContent = item.title;
    const check = document.createElement('span');
    check.className = 'season-option-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';
    if (entries) item.append(icons.mark(entries[i]));
    item.append(label, check);
    item.addEventListener('click', async () => {
      closeSeasonMenu(true);
      if (selectedSeasonId === season.id) return;
      if (isLiveComps) {
        state.selectedLiveCompSeasonId = season.id;
      } else {
        state.selectedLineupSeasonId = season.id;
      }
      state.page = 1;
      cancelPaginationNavigation();
      renderLineupSeasonFilter();
      await loadCurrentView();
    });
    elements.seasonFilterMenu.append(item);
  });
}

function renderLineups(options = {}) {
  renderCurrentDisplayCount();
  elements.emptyState.classList.toggle('hidden', state.total > 0);
  renderEmptyState();
  const focusedCard = document.activeElement?.closest('.home-lineup-card');
  const focusedAction = document.activeElement?.dataset.cardAction;
  const cards = state.lineups.map(createLineupCard);
  lineupLoader.reveal(cards, options);
  if (focusedCard && focusedAction) {
    cards.find(card => card.dataset.lineupKey === focusedCard.dataset.lineupKey)
      ?.querySelector(`[data-card-action="${focusedAction}"]`)?.focus({ preventScroll: true });
  }
}

function createLineupCard(lineup) {
  const card = document.createElement('article');
  card.className = 'lineup-card home-lineup-card';
  card.dataset.lineupKey = `lineup-${lineup.id}`;
  const heading = document.createElement('header');
  heading.className = 'home-card-heading';
  const title = document.createElement('h3');
  title.className = 'lineup-title';
  title.id = `home-lineup-title-${lineup.id}`;
  const characters = Array.from(lineup.name);
  let cursor = 0;
  for (const [start, end] of lineup.name_matches || []) {
    title.append(characters.slice(cursor, start).join(''));
    const mark = document.createElement('mark');
    mark.textContent = characters.slice(start, end).join('');
    title.append(mark);
    cursor = end;
  }
  title.append(characters.slice(cursor).join(''));
  card.setAttribute('aria-labelledby', title.id);
  const rank = document.createElement('span');
  rank.className = 'home-card-rank';
  rank.textContent = lineup.rank_level;
  rank.setAttribute('aria-label', `阵容评级 ${lineup.rank_level}`);
  heading.append(title, rank);

  const meta = document.createElement('div');
  meta.className = 'home-card-byline lineup-byline';
  const authorLink = document.createElement(lineup.owner_profile_url ? 'a' : 'span');
  authorLink.className = 'author-link';
  if (lineup.owner_profile_url) authorLink.href = lineup.owner_profile_url;
  const authorName = document.createElement('span');
  authorName.className = 'home-card-author-name';
  authorName.textContent = lineup.owner_nickname;
  authorLink.append(window.jccAvatar.image(lineup.owner_avatar_config || lineup.owner_avatar_color, 28, '', `lineup-${lineup.id}`), authorName);
  const updated = document.createElement('time');
  updated.className = 'home-card-updated';
  updated.dateTime = lineup.updated_at.replace(' ', 'T');
  updated.title = `更新于 ${lineup.updated_at}`;
  updated.append(document.createTextNode(`更新于 ${lineup.updated_at.split(' ')[0]}`));
  const clock = document.createElement('span');
  clock.className = 'home-card-clock';
  clock.textContent = lineup.updated_at.includes(' ') ? ` ${lineup.updated_at.split(' ')[1]}` : '';
  updated.append(clock);
  meta.append(authorLink, updated);

  const codeBox = document.createElement('div');
  codeBox.className = 'home-card-code';
  const codeLabel = document.createElement('span');
  codeLabel.className = 'home-card-code-label';
  codeLabel.textContent = '阵容码';
  const code = document.createElement('pre');
  code.className = 'code-preview';
  code.textContent = lineup.code;
  const copy = lineupAction('复制阵容码', 'copy', (element) => copyLineup(lineup, element), 'home-card-copy');
  codeBox.append(codeLabel, code, copy);

  const footer = document.createElement('footer');
  footer.className = 'home-card-footer';
  const actions = document.createElement('div');
  actions.className = 'home-card-social';
  const like = lineupAction(lineup.is_liked_today ? '已赞' : '点赞', 'heart', (control) => likeLineup(lineup, control), '', Boolean(state.user && lineup.is_liked_today));
  like.title = lineup.is_liked_today ? '今日已赞' : '点赞阵容';
  like.setAttribute('aria-pressed', String(Boolean(lineup.is_liked_today)));
  appendLineupCount(like, lineup.like_count);
  const favorite = lineupAction(lineup.is_favorited ? '已收藏' : '收藏', 'bookmark', (control) => favoriteLineup(lineup, control));
  favorite.setAttribute('aria-pressed', String(Boolean(lineup.is_favorited)));
  favorite.title = lineup.is_favorited ? '取消收藏' : '收藏阵容';
  const copies = document.createElement('span');
  copies.className = 'home-card-copy-count';
  copies.setAttribute('role', 'img');
  copies.setAttribute('aria-label', `${Number(lineup.copy_count || 0).toLocaleString('zh-CN')} 次复制`);
  copies.title = '复制次数';
  const copyIcon = document.createElement('span');
  copyIcon.className = 'home-card-icon';
  copyIcon.dataset.cardIcon = 'copy';
  copyIcon.dataset.iconPreset = 'none';
  copyIcon.setAttribute('aria-hidden', 'true');
  copies.append(copyIcon);
  appendLineupCount(copies, lineup.copy_count);
  actions.append(like, favorite, copies);

  const utilities = document.createElement('div');
  utilities.className = 'home-card-utilities';
  utilities.append(lineupAction('失效反馈', 'flag', () => reportLineup(lineup), 'home-card-quiet'));
  if (lineup.can_hide) utilities.append(lineupAction('隐藏阵容', 'eye-off', () => hideLineup(lineup), 'home-card-quiet'));
  if (lineup.can_edit) utilities.append(lineupAction('编辑', 'pencil', () => openEditor(lineup.id), 'home-card-quiet'));
  utilities.append(lineupAction('查看', 'arrow-up-right', () => openLineupDetail(lineup.id), 'home-card-detail'));
  footer.append(actions, utilities);
  if (lineup.status === 'banned') {
    code.textContent = lineup.can_moderate ? '该阵容已封禁，请到管理后台处理。' : '该阵容已封禁，请到个人中心查看原因和提交修改。';
    codeLabel.textContent = '暂不可用';
    copy.remove();
    footer.replaceChildren(lineupAction('查看封禁与重审', 'circle-alert', () => { window.location.href = lineup.can_moderate ? '/admin' : `/me/lineup-notifications/${lineup.id}`; }));
  }
  card.append(heading, meta, codeBox, footer);
  return card;
}

function appendLineupCount(element, value) {
  const count = document.createElement('span');
  count.className = 'home-card-number';
  count.textContent = Number(value || 0).toLocaleString('zh-CN');
  element.append(count);
}

function lineupAction(label, icon, handler, extraClass = '', disabled = false) {
  const element = button('', async (control) => {
    if (control.dataset.busy === 'true') return;
    control.dataset.busy = 'true';
    control.setAttribute('aria-busy', 'true');
    try { await handler(control); }
    finally { delete control.dataset.busy; control.removeAttribute('aria-busy'); }
  }, `home-card-action ${extraClass}`, disabled);
  element.dataset.cardAction = icon;
  const mark = document.createElement('span');
  mark.className = 'home-card-icon';
  mark.dataset.cardIcon = icon;
  mark.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'home-card-action-label';
  text.textContent = label;
  element.append(mark, text);
  return element;
}

async function findOtherSeasons(control) {
  const generation = homeLoadGeneration;
  control.disabled = true;
  const params = new URLSearchParams({ q: state.query, season: state.selectedLineupSeasonId });
  try {
    const result = await api(`/api/lineups/search-seasons?${params}`);
    if (generation !== homeLoadGeneration || !control.isConnected) return;
    const matches = state.lineupSeasons.filter(season => result.seasons.includes(season.id));
    if (!matches.length) {
      elements.emptyState.querySelector('h3').textContent = '其他赛季也没有找到匹配的阵容';
      control.remove();
      return;
    }
    control.replaceWith(...matches.map(season => button(`切换到 ${season.name || season.id}`, () => {
      state.selectedLineupSeasonId = season.id;
      state.page = 1;
      renderLineupSeasonFilter();
      loadCurrentView();
    })));
  } catch (_) {
    control.disabled = false;
    control.textContent = '重试其他赛季';
  }
}

function renderEmptyState() {
  const title = elements.emptyState.querySelector('h3');
  const description = elements.emptyState.querySelector('p');
  elements.emptyState.querySelector('.empty-actions')?.remove();
  if (state.total > 0 || !title || !description) return;
  const actions = document.createElement('div');
  actions.className = 'card-actions empty-actions';
  const latest = () => {
    setActiveTab('latest', 'all');
    elements.searchInput.value = state.query = '';
    state.searchOrigin = null;
    loadCurrentView();
  };
  if (state.view !== 'live-comps' && state.query) {
    title.textContent = '没有找到匹配的阵容';
    description.textContent = '';
    if (state.view !== 'all' || state.sort === 'ss') {
      actions.append(button('在全部阵容中搜索', () => {
        setActiveTab('latest', 'all');
        elements.searchInput.value = state.query;
        loadCurrentView();
      }));
    } else if (state.lineupSeasons.length > 1) {
      const other = button('查找其他赛季', () => findOtherSeasons(other));
      actions.append(other);
    }
    actions.append(button('清除搜索', clearLineupSearch));
    elements.emptyState.append(actions);
    return;
  }
  if (state.view === 'live-comps') {
    title.textContent = '还没有实时阵容';
    description.textContent = '';
    actions.append(button('浏览公开阵容', latest));
    elements.emptyState.append(actions);
    return;
  }
  if (state.view === 'favorites') {
    title.textContent = state.user ? '还没有收藏阵容' : '登录后可收藏阵容';
    description.textContent = '';
    actions.append(button('浏览公开阵容', latest));
    elements.emptyState.append(actions);
    return;
  }
  if (state.view === 'mine') {
    title.textContent = '还没有你的阵容';
    description.textContent = '';
    actions.append(button('新增阵容', () => { window.location.href='/lineup/new?type=lineup'; }), button('浏览公开阵容', latest));
    elements.emptyState.append(actions);
    return;
  }
  title.textContent = state.sort === 'ss' ? '当前赛季暂无 SS 阵容' : '当前赛季暂无阵容';
  description.textContent = '';
  if (state.sort !== 'latest') actions.append(button('查看最新阵容', latest));
  if (state.user) actions.append(button('新增阵容', () => { window.location.href='/lineup/new?type=lineup'; }));
  elements.emptyState.append(actions);
}

function renderLoadError(retryBoot = false, retryOptions = null) {
  elements.currentDisplayCount.dataset.ready = 'false';
  elements.currentDisplayCount.textContent = '加载失败';
  elements.liveCompsUpdatedAt.textContent = '更新时间暂不可用';
  if (!(state.view === 'live-comps' ? state.liveCompSeasons : state.lineupSeasons).length) {
    elements.seasonFilterText.textContent = '赛季加载失败';
    elements.seasonFilterToggle.removeAttribute('aria-label');
    elements.seasonFilterToggle.removeAttribute('title');
  }
  lineupLoader.reset();
  elements.lineupList.replaceChildren();
  elements.pagination.replaceChildren();
  elements.emptyState.classList.remove('hidden');
  elements.emptyState.querySelector('h3').textContent = '阵容加载失败';
  elements.emptyState.querySelector('p').textContent = '';
  elements.emptyState.querySelector('.empty-actions')?.remove();
  const actions = document.createElement('div'); actions.className='card-actions empty-actions';
  actions.append(button('重新加载', () => {
    invalidateHomeViewCache();
    if (retryBoot) boot().catch(() => renderLoadError(true));
    else if (retryOptions) loadLineups(retryOptions);
    else loadCurrentView();
  }));
  elements.emptyState.append(actions);
}

function recordSearch(receipt) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const event_id = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  api('/api/search-events', {
    method: 'POST', keepalive: true, body: JSON.stringify({ event_id, receipt }),
  }).catch(() => {});
}

function renderPagination() {
  elements.pagination.replaceChildren();
  elements.pagination.classList.toggle('hidden', state.totalPages <= 1);
  if (state.totalPages <= 1) return;

  const content = document.createElement('ul');
  content.className = 'pagination-content';
  const prevButton = button('', () => {}, 'pagination-direction pagination-previous', state.page <= 1);
  prevButton.dataset.page = String(state.page - 1);
  prevButton.setAttribute('aria-label', '上一页');
  prevButton.append(paginationIcon('left'), paginationDirectionLabel('上一页'));
  content.append(paginationItem(prevButton));

  const compact = paginationCompactQuery.matches;
  buildPaginationItems(state.page, state.totalPages, compact).forEach((item) => {
    if (item.type === 'ellipsis') {
      const ellipsis = document.createElement('span');
      ellipsis.className = 'pagination-ellipsis';
      ellipsis.setAttribute('aria-hidden', 'true');
      ellipsis.append(paginationIcon('more'));
      const label = document.createElement('span');
      label.className = 'sr-only';
      label.textContent = '更多页面';
      ellipsis.append(label);
      content.append(paginationItem(ellipsis));
      return;
    }
    const pageNumber = item.page;
    const isActive = pageNumber === state.page;
    const pageButton = button(String(pageNumber), () => {}, `pagination-page${isActive ? ' is-active' : ''}`, isActive);
    pageButton.dataset.page = String(pageNumber);
    pageButton.setAttribute('aria-label', `前往第 ${pageNumber} 页`);
    if (isActive) pageButton.setAttribute('aria-current', 'page');
    content.append(paginationItem(pageButton));
  });

  const nextButton = button('', () => {}, 'pagination-direction pagination-next', state.page >= state.totalPages);
  nextButton.dataset.page = String(state.page + 1);
  nextButton.setAttribute('aria-label', '下一页');
  nextButton.append(paginationDirectionLabel('下一页'), paginationIcon('right'));
  content.append(paginationItem(nextButton));
  elements.pagination.append(content);
}

function paginationItem(child) {
  const item = document.createElement('li');
  item.className = 'pagination-item';
  item.append(child);
  return item;
}

function paginationDirectionLabel(text) {
  const label = document.createElement('span');
  label.className = 'pagination-direction-label';
  label.textContent = text;
  return label;
}

function paginationIcon(kind) {
  const icon = document.createElement('span');
  icon.className = `pagination-icon pagination-icon-${kind}`;
  if (kind === 'more') {
    for (let index = 0; index < 3; index += 1) {
      const dot = document.createElement('span');
      icon.append(dot);
    }
  }
  return icon;
}

function paginationPage(page) {
  return { type: 'page', page };
}

function paginationEllipsis(key) {
  return { type: 'ellipsis', key };
}

function buildPaginationItems(currentPage, totalPages, compact = false) {
  const desktopLimit = 7;
  const compactLimit = 5;
  const visibleLimit = compact ? compactLimit : desktopLimit;
  if (totalPages <= visibleLimit) {
    return Array.from({ length: totalPages }, (_, index) => paginationPage(index + 1));
  }
  if (compact) {
    if (currentPage <= 3) {
      return [paginationPage(1), paginationPage(2), paginationPage(3), paginationEllipsis('end'), paginationPage(totalPages)];
    }
    if (currentPage >= totalPages - 2) {
      return [paginationPage(1), paginationEllipsis('start'), paginationPage(totalPages - 2), paginationPage(totalPages - 1), paginationPage(totalPages)];
    }
    return [paginationPage(1), paginationEllipsis('start'), paginationPage(currentPage), paginationEllipsis('end'), paginationPage(totalPages)];
  }
  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5].map(paginationPage).concat(paginationEllipsis('end'), paginationPage(totalPages));
  }
  if (currentPage >= totalPages - 3) {
    return [paginationPage(1), paginationEllipsis('start')].concat(
      [totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages].map(paginationPage)
    );
  }
  return [
    paginationPage(1),
    paginationEllipsis('start'),
    paginationPage(currentPage - 1),
    paginationPage(currentPage),
    paginationPage(currentPage + 1),
    paginationEllipsis('end'),
    paginationPage(totalPages),
  ];
}

function scrollToLineupList() {
  if (!elements.listHeading) return;
  const reduceMotion = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
  elements.listHeading.scrollIntoView({
    behavior: reduceMotion.matches ? 'auto' : 'smooth',
    block: 'start',
  });
}

function completePaginationNavigation() {
  if (!pendingPaginationScroll) return;
  pendingPaginationScroll = false;
  scrollToLineupList();
}

function cancelPaginationNavigation() {
  pendingPaginationScroll = false;
}

function renderLiveComps() {
  elements.lineupList.replaceChildren();
  renderCurrentDisplayCount();
  elements.liveCompsUpdatedAt.textContent = state.liveCompsSummary?.updated_at
    ? formatLiveUpdate(state.liveCompsSummary.updated_at)
    : '暂无更新时间';
  elements.emptyState.classList.toggle('hidden', state.total > 0);
  renderEmptyState();
  if (!state.total) return;

  const shell = document.createElement('div');
  shell.className = 'live-comps-shell';
  shell.append(renderLiveCompsGrid());
  elements.lineupList.append(shell);
}

function renderCurrentDisplayCount() {
  if (!elements.currentDisplayCount) return;
  const count = elements.currentDisplayCount;
  count.dataset.ready = 'true';
  if (state.view !== 'live-comps' && state.query && elements.searchForm.inert) {
    const keyword = document.createElement('bdi');
    keyword.textContent = state.query;
    keyword.title = state.query;
    count.replaceChildren(keyword, ` · ${state.total} 套`);
    return;
  }
  const unit = state.view === 'live-comps' ? '套实时阵容' : '套阵容';
  elements.currentDisplayCount.textContent = `${state.total} ${unit}`;
}

function formatLiveUpdate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!match) return '更新时间暂不可用';
  const [, year, month, day, hour, minute] = match;
  const prefix = Number(year) === new Date().getFullYear() ? '' : `${year}年`;
  return `${prefix}${Number(month)}月${Number(day)}日 ${hour}:${minute} 更新`;
}

function renderLiveCompsGrid() {
  const grid = document.createElement('div');
  grid.className = 'live-comps-grid';
  (state.liveCompsPage?.items || []).forEach((item) => {
    grid.append(renderLiveCompCard(item));
  });
  return grid;
}

function renderLiveCompCard(item) {
  const card = document.createElement('article');
  card.dataset.lineupKey = `live-${item.id}`;
  card.className = state.imageMode === 'image'
    ? `live-comp-card tier-${String(item.tier || '').toLowerCase()}`
    : `live-comp-card live-comp-card-text-only tier-${String(item.tier || '').toLowerCase()}`;
  card.dataset.borderGlow = 'live-comp';
  initBorderGlowCard(card, {
    fillOpacity: state.imageMode === 'image' ? '0.16' : '0.1',
    edgeSensitivity: '36',
    coneSpread: '21',
  });

  const actions = document.createElement('div');
  actions.className = 'live-comp-actions';
  actions.append(item.jccCode
    ? button('复制阵容码', (control) => copyLiveCompCode(item, control))
    : button('暂无阵容码', () => {}, '', true));
  if (item.hasFormationDetails) {
    const detail = document.createElement('a');
    detail.className = 'live-comp-detail-link';
    detail.href = `/live-comps/${encodeURIComponent(state.selectedLiveCompSeasonId)}/${encodeURIComponent(item.id)}`;
    detail.textContent = '→';
    detail.title = '查看阵容站位';
    detail.setAttribute('aria-label', `查看${item.title}的阵容站位`);
    actions.append(detail);
  }

  if (state.imageMode === 'image') {
    const header = document.createElement('div');
    header.className = 'live-comp-header';

    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'live-comp-avatar-wrap';
    const avatar = document.createElement('img');
    avatar.className = 'live-comp-avatar';
    avatar.src = item.mainAvatar;
    avatar.alt = item.title;
    avatar.loading = 'lazy';
    avatar.decoding = 'async';
    const badge = document.createElement('span');
    badge.className = 'live-comp-avatar-badge';
    const tier = item.tier;
    badge.textContent = tier || '—';
    if (['S', 'A', 'B', 'C', 'D'].includes(tier)) {
      const icon = document.createElement('img');
      icon.alt = `${tier}级`;
      icon.src = `/static/live-comp-badges/badge-${tier.toLowerCase()}.${tier === 'D' ? 'svg' : 'png'}`;
      icon.addEventListener('error', () => { badge.textContent = tier; });
      badge.replaceChildren(icon);
    }
    avatarWrap.append(avatar, badge);

    const body = document.createElement('div');
    body.className = 'live-comp-body';

    const name = document.createElement('h3');
    name.className = 'live-comp-name';
    name.textContent = item.title;

    const heroes = document.createElement('div');
    heroes.className = 'live-comp-hero-strip';
    (item.heroImages || []).forEach((src, index) => {
      const hero = document.createElement('img');
      hero.className = 'live-comp-hero';
      hero.src = src;
      hero.alt = `${item.title}-${index + 1}`;
      hero.loading = 'lazy';
      hero.decoding = 'async';
      heroes.append(hero);
    });

    body.append(name, heroes);
    header.append(avatarWrap, body);
    card.append(header, actions);
    return card;
  }

  const header = document.createElement('div');
  header.className = 'live-comp-text-header';

  const tierBadge = document.createElement('span');
  tierBadge.className = 'live-comp-tier-badge';
  tierBadge.textContent = item.tier || '—';

  const name = document.createElement('h3');
  name.className = 'live-comp-name';
  name.textContent = item.title;

  const caption = document.createElement('p');
  caption.className = 'live-comp-text-caption';
  caption.textContent = item.jccCode ? '实时阵容 · 可复制' : '实时阵容 · 暂无阵容码';

  header.append(tierBadge, name, caption);
  card.append(header, actions);
  return card;
}

async function copyLiveCompCode(item, control) {
  if (!item.jccCode) {
    showMessage('当前阵容暂无可复制的阵容码', 'warning');
    return;
  }
  const copied = await writeClipboard(item.jccCode);
  if (!copied) {
    showMessage('复制失败，请长按阵容码手动复制', 'error');
    return;
  }
  showToast('✓ 阵容码已复制');
  window.jccChristmas?.snowman(control);
  try {
    const seasonQuery = state.selectedLiveCompSeasonId ? `?season=${encodeURIComponent(state.selectedLiveCompSeasonId)}` : '';
    const separator = seasonQuery ? '&' : '?';
    await api(`/api/live-comps/${encodeURIComponent(item.id)}/copy${seasonQuery}${separator}source=home`, { method: 'POST' });
  } catch (_) {
    // Silent fail on stats recording - user already has the code
  }
}

function button(label, handler, extraClass = '', disabled = false) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `small-button ${extraClass}`.trim();
  element.textContent = label;
  element.disabled = disabled;
  element.addEventListener('click', () => handler(element));
  return element;
}

function setActiveTab(sort, view) {
  const previousView = state.view;
  cancelPaginationNavigation();
  syncSeasonSelectionForViewChange(previousView, view);
  state.sort = sort;
  state.view = view;
  state.page = 1;
  syncActiveTab();
  renderLineupSeasonFilter();
}

function syncSeasonSelectionForViewChange(previousView, nextView) {
  if (previousView === 'live-comps' && nextView !== 'live-comps' && state.selectedLiveCompSeasonId) {
    state.selectedLineupSeasonId = state.selectedLiveCompSeasonId;
  }
  if (previousView !== 'live-comps' && nextView === 'live-comps' && state.selectedLineupSeasonId) {
    state.selectedLiveCompSeasonId = state.selectedLineupSeasonId;
  }
}

function syncActiveTab() {
  elements.tabs.querySelectorAll('.tab').forEach((item) => {
    const isActive = item.dataset.sort === state.sort && item.dataset.view === state.view;
    item.classList.toggle('active', isActive);
    item.setAttribute('aria-selected', String(isActive));
  });
  updateTabIndicator();
}

function updateTabIndicator() {
  if (!elements.tabs || !elements.tabIndicator) return;
  const activeTab = elements.tabs.querySelector('.tab.active:not(.hidden)');
  if (!activeTab) return;
  const tabRect = activeTab.getBoundingClientRect();
  const listRect = elements.tabs.getBoundingClientRect();
  elements.tabs.style.setProperty('--active-tab-width', `${tabRect.width}px`);
  elements.tabs.style.setProperty('--active-tab-left', `${tabRect.left - listRect.left + elements.tabs.scrollLeft}px`);
}

function openEditor(lineupId) {
  window.JccHomeNavigation.save(state, `/lineup/${lineupId}/edit`);
  window.location.href = `/lineup/${lineupId}/edit`;
}

function openLineupDetail(lineupId) {
  window.JccHomeNavigation.save(state, `/lineup/${lineupId}`);
  // The card action is a button, so the shared link handler cannot add the return target.
  window.location.href = `/lineup/${lineupId}?return_to=${encodeURIComponent('/?restore_list=1')}`;
}

function feedbackLineupAvatar(lineup, control, kind) {
  window.jccChristmas?.snowman(control, kind);
  // A concurrent action may have rebuilt the card while this request was pending.
  const card = elements.lineupList.querySelector(`[data-lineup-key="lineup-${lineup.id}"]`)
    || control?.closest('.home-lineup-card');
  const avatar = card?.querySelector('.user-avatar');
  if (avatar) window.jccAvatar.feedback(avatar, kind);
}

async function copyLineup(lineup, control) {
  const copied = await writeClipboard(lineup.code);
  if (!copied) {
    showMessage('复制失败，请长按阵容码手动复制', 'error');
    return;
  }
  feedbackLineupAvatar(lineup, control, 'copy');
  if (control) {
    control.querySelector('[data-card-icon]').dataset.cardIcon = 'check';
    control.querySelector('.home-card-action-label').textContent = '已复制';
  }
  await api(`/api/lineups/${lineup.id}/copy?source=home`, { method: 'POST' }).catch(() => {});
  if (!state.user) {
    window.jccHistoryStore?.pushLocalCopy(lineup);
  }
  invalidateHomeViewCache('lineups');
  clearTimeout(copyLineup.refreshTimer);
  copyLineup.refreshTimer = setTimeout(() => loadLineups({ preserveContent: true }), 1600);
}

async function writeClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'readonly');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.append(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  try { return document.execCommand('copy'); }
  catch (_) { return false; }
  finally { textarea.remove(); }
}

function requireAuthIntent(intent, message) {
  if (state.user) return false;
  window.jccAuthIntent?.save(intent);
  showAuthPrompt(message);
  return true;
}

function showAuthPrompt(message) {
  closeAuthPrompt(false);
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeAuthPrompt(true);
  });

  const card = document.createElement('section');
  card.className = 'modal-card';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const headerCopy = document.createElement('div');
  const title = document.createElement('h2');
  title.textContent = '登录后继续';
  const desc = document.createElement('p');
  desc.className = 'auth-prompt-copy';
  desc.textContent = message;
  headerCopy.append(title, desc);
  const closeButton = button('关闭', () => closeAuthPrompt(true));
  header.append(headerCopy, closeButton);

  const hint = document.createElement('p');
  hint.className = 'field-hint';
  hint.textContent = '登录后可收藏阵容、查看我的收藏。';

  const actions = document.createElement('div');
  actions.className = 'auth-prompt-actions';
  const cancelButton = button('稍后', () => closeAuthPrompt(true));
  const loginButton = document.createElement('button');
  loginButton.type = 'button';
  loginButton.className = 'primary-button auth-prompt-confirm';
  loginButton.textContent = '去登录';
  loginButton.addEventListener('click', () => {
    closeAuthPrompt(false);
    window.location.href = '/auth';
  });
  actions.append(cancelButton, loginButton);

  card.append(header, hint, actions);
  backdrop.append(card);
  elements.authPromptRoot.append(backdrop);
}

function closeAuthPrompt(clearIntent = false) {
  elements.authPromptRoot.replaceChildren();
  if (clearIntent) window.jccAuthIntent?.clear();
}

function closeReportDialog() {
  elements.authPromptRoot.replaceChildren();
}

async function likeLineup(lineup, control) {
  if (!state.user) trackGrowth('guest_click_like', { source: 'lineup-card', lineupId: lineup.id });
  if (requireAuthIntent({ type: 'like_lineup', lineupId: lineup.id }, '登录后可点赞并保留个人记录')) return;
  try {
    await api(`/api/lineups/${lineup.id}/like`, { method: 'POST' });
    feedbackLineupAvatar(lineup, control, 'like');
    invalidateHomeViewCache('lineups');
    await loadLineups({ preserveContent: true });
  } catch (error) {
    showMessage(error.message, 'error');
  }
}

async function favoriteLineup(lineup, control) {
  if (!state.user) trackGrowth('guest_click_favorite', { source: 'lineup-card', lineupId: lineup.id });
  if (requireAuthIntent({ type: 'favorite_lineup', lineupId: lineup.id }, '登录后可收藏阵容并跨设备同步')) return;
  try {
    if (lineup.is_favorited) {
      await api(`/api/lineups/${lineup.id}/favorite`, { method: 'DELETE' });
    } else {
      await api(`/api/lineups/${lineup.id}/favorite`, { method: 'POST' });
      feedbackLineupAvatar(lineup, control, 'favorite');
    }
    invalidateHomeViewCache('lineups');
    await loadLineups({ preserveContent: true });
  } catch (error) {
    showMessage(error.message, 'error');
  }
}

async function reportLineup(lineup) {
  if (!state.user) trackGrowth('guest_click_report', { source: 'lineup-card', lineupId: lineup.id });
  if (requireAuthIntent({ type: 'report_lineup', lineupId: lineup.id }, '登录后可反馈失效阵容码并查看处理进度')) return;
  showReportDialog(lineup);
}

function showReportDialog(lineup) {
  closeReportDialog();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeReportDialog();
  });

  const card = document.createElement('section');
  card.className = 'modal-card';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const headerCopy = document.createElement('div');
  const title = document.createElement('h2');
  title.textContent = '阵容码失效反馈';
  const desc = document.createElement('p');
  desc.className = 'auth-prompt-copy';
  desc.textContent = `请填写失效反馈原因，管理员会核查「${lineup.name}」。`;
  headerCopy.append(title, desc);
  const closeButton = button('关闭', () => closeReportDialog());
  header.append(headerCopy, closeButton);

  const form = document.createElement('form');
  form.className = 'modal-form';
  const field = document.createElement('label');
  field.className = 'field';
  const label = document.createElement('span');
  label.textContent = '失效反馈原因';
  const textarea = document.createElement('textarea');
  textarea.rows = 5;
  textarea.maxLength = 300;
  textarea.placeholder = '请简要说明问题，例如：阵容码无法导入、赛季不匹配、内容已过期等';
  field.append(label, textarea);

  const inlineMessage = document.createElement('div');
  inlineMessage.className = 'message';

  const actions = document.createElement('div');
  actions.className = 'auth-prompt-actions';
  const cancelButton = button('取消', () => closeReportDialog());
  const submitButton = document.createElement('button');
  submitButton.type = 'submit';
  submitButton.className = 'primary-button auth-prompt-confirm';
  submitButton.textContent = '提交失效反馈';
  actions.append(cancelButton, submitButton);
  form.append(field, inlineMessage, actions);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const reason = textarea.value.trim();
    if (!reason) {
      window.jccNotify.inline(inlineMessage, '请输入失效反馈原因');
      return;
    }
    submitButton.disabled = true;
    inlineMessage.textContent = '';
    try {
      await api(`/api/lineups/${lineup.id}/report`, { method: 'POST', body: JSON.stringify({ reason }) });
      closeReportDialog();
      showMessage('失效反馈已提交');
    } catch (error) {
      window.jccNotify.inline(inlineMessage, error.message);
    } finally {
      submitButton.disabled = false;
    }
  });

  card.append(header, form);
  backdrop.append(card);
  elements.authPromptRoot.append(backdrop);
  textarea.focus();
}

async function hideLineup(lineup) {
  if (!confirm(`确定隐藏“${lineup.name}”吗？`)) return;
  await api(`/api/lineups/${lineup.id}/hide`, { method: 'POST' });
  invalidateHomeViewCache('lineups');
  showMessage('阵容已隐藏');
  await loadLineups();
}

async function consumePendingIntent() {
  stripResumeIntentFlag();
  if (!state.user) return;
  const intent = window.jccAuthIntent?.read();
  if (!intent) return;
  window.jccAuthIntent.clear();
  if (intent.type === 'open_view_favorites') {
    setActiveTab('latest', 'favorites');
    showMessage('已进入我的收藏');
    return;
  }
  if (intent.type === 'open_view_mine') {
    setActiveTab('latest', 'mine');
    showMessage('已进入我的阵容');
    return;
  }
  if (intent.type === 'favorite_lineup') {
    try {
      await api(`/api/lineups/${intent.lineupId}/favorite`, { method: 'POST' });
      invalidateHomeViewCache('lineups');
      showMessage('已自动完成收藏');
    } catch (error) {
      showMessage(error.message, 'error');
    }
    return;
  }
  if (intent.type === 'like_lineup') {
    try {
      await api(`/api/lineups/${intent.lineupId}/like`, { method: 'POST' });
      invalidateHomeViewCache('lineups');
      showMessage('已自动完成点赞');
    } catch (error) {
      showMessage(error.message, 'error');
    }
    return;
  }
  if (intent.type === 'report_lineup') {
    try {
      const response = await fetch(`/api/lineups/${intent.lineupId}`);
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || '阵容不存在');
      showReportDialog(data);
    } catch (error) {
      showMessage(error.message, 'error');
    }
  }
}

function applySavedMessage() {
  const params = new URLSearchParams(window.location.search);
  const saved = params.get('saved');
  if (!saved) return;
  showMessage(saved === 'edit' ? '阵容已更新' : '阵容已新增');
  params.delete('saved');
  const nextQuery = params.toString();
  history.replaceState(history.state, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`);
}

function stripResumeIntentFlag() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('resume_intent')) return;
  params.delete('resume_intent');
  const nextQuery = params.toString();
  history.replaceState(history.state, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`);
}

function showMessage(text, variant = 'success') {
  window.jccNotify.show(text, { variant });
}

function showToast(text, variant = 'success') {
  window.jccNotify.show(text, { variant, title: text.includes('复制') && variant === 'success' ? '复制成功' : undefined });
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('theme', theme); } catch (_) { /* Theme still works without storage. */ }
  window.jccApplyThemeToggleState?.(theme, elements.themeToggle, elements.themeIcon, elements.themeText);
  if (!window.jccApplyThemeToggleState && elements.themeText) elements.themeText.textContent = theme === 'dark' ? '白天模式' : '夜间模式';
}

(function initSiteNotice() {
  const banner = document.querySelector('#siteNotice');
  const closeButton = document.querySelector('#siteNoticeClose');
  if (!banner || !closeButton) return;

  if (document.cookie.split(';').some(function (item) { return item.trim().indexOf('notice_dismissed=1') === 0; })) {
    banner.remove();
    return;
  }

  closeButton.addEventListener('click', function () {
    var expires = new Date(Date.now() + 86400000).toUTCString();
    document.cookie = 'notice_dismissed=1; expires=' + expires + '; path=/; SameSite=Lax';
    banner.remove();
  });

  var jumpLink = banner.querySelector('.site-notice-jump');
  if (jumpLink) {
    jumpLink.addEventListener('click', function (event) {
      event.preventDefault();
      var seasonId = jumpLink.getAttribute('data-jump-season');
      var tabValue = jumpLink.getAttribute('data-jump-tab');
      if (!seasonId || !tabValue) return;

      var tabMap = {
        'live':        { sort: 'live',        view: 'live-comps' },
        'latest':      { sort: 'latest',      view: 'all' },
        'hot':         { sort: 'hot',         view: 'all' },
        'rising':      { sort: 'rising',      view: 'all' },
        'recommended': { sort: 'recommended', view: 'all' },
        'ss':          { sort: 'ss',          view: 'all' },
      };
      var target = tabMap[tabValue];
      if (!target) return;

      state.sort = target.sort;
      state.view = target.view;
      state.page = 1;
      if (target.view === 'live-comps') {
        state.selectedLiveCompSeasonId = seasonId;
      } else {
        state.selectedLineupSeasonId = seasonId;
      }

      renderLineupSeasonFilter();

      syncActiveTab();

      loadCurrentView().then(function () {
        var lineupList = document.getElementById('lineupList');
        if (lineupList) {
          lineupList.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      });
  }

  var guestbookLink = banner.querySelector('.site-notice-guestbook');
  if (guestbookLink) {
    guestbookLink.addEventListener('click', function (event) {
      event.preventDefault();
      showGuestbookDialog();
    });
  }
})();

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderGuestbookTrigger() {
  const trigger = document.getElementById('guestbookTrigger');
  if (!trigger) return;
  trigger.querySelector('button').addEventListener('click', showGuestbookDialog);
  if (location.hash === '#guestbook') {
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    requestAnimationFrame(showGuestbookDialog);
  }
}

function showGuestbookDialog() {
  closeGuestbookDialog();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeGuestbookDialog();
  });

  const card = document.createElement('section');
  card.className = 'modal-card guestbook-dialog';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'guestbookDialogTitle');

  const header = document.createElement('div');
  header.className = 'modal-header guestbook-header';
  const headerCopy = document.createElement('div');
  const icon = el('span', 'guestbook-header-icon');
  icon.innerHTML = '<i data-lucide="message-circle-heart"></i>';
  const eyebrow = el('p', 'guestbook-eyebrow', 'PLAYER FEEDBACK');
  const title = document.createElement('h2');
  title.id = 'guestbookDialogTitle';
  title.textContent = '给站长留言';
  const desc = document.createElement('p');
  desc.className = 'auth-prompt-copy';
  desc.textContent = '告诉我们你的体验、建议或想看的内容。';
  headerCopy.append(eyebrow, title, desc);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'guestbook-close';
  closeBtn.setAttribute('aria-label', '关闭留言窗口');
  closeBtn.title = '关闭';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', closeGuestbookDialog);
  header.append(icon, headerCopy, closeBtn);

  const form = document.createElement('form');
  form.className = 'modal-form';

  const nicknameField = el('div', 'field');
  const nicknameLabel = el('label', '', '昵称');
  const nicknameInput = el('input');
  nicknameInput.type = 'text';
  nicknameInput.maxLength = 20;
  nicknameInput.placeholder = '如何称呼你';
  nicknameInput.required = true;
  if (state.user) {
    nicknameInput.value = state.user.nickname || '';
    nicknameInput.readOnly = true;
    nicknameLabel.textContent = '昵称（已登录）';
  }
  nicknameField.classList.add('guestbook-field');
  nicknameField.append(nicknameLabel, nicknameInput);

  const contentField = el('div', 'field');
  const contentLabel = el('label', '', '留言内容');
  const contentInput = el('textarea');
  contentInput.placeholder = '写下你想对站长说的话...';
  contentInput.maxLength = 500;
  contentInput.required = true;
  contentInput.rows = 4;
  contentField.classList.add('guestbook-field', 'guestbook-content-field');
  contentField.append(contentLabel, contentInput);

  const characterCount = el('p', 'guestbook-character-count', '0 / 500');
  contentInput.addEventListener('input', () => {
    characterCount.textContent = `${contentInput.value.length} / 500`;
    contentInput.style.height = 'auto';
    contentInput.style.height = `${Math.min(contentInput.scrollHeight, 220)}px`;
  });

  const inlineMessage = document.createElement('div');
  inlineMessage.className = 'message';

  const actions = document.createElement('div');
  actions.className = 'guestbook-actions';
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'primary-button auth-prompt-confirm';
  submitBtn.textContent = '提交留言';
  actions.append(submitBtn);

  const helper = el('p', 'guestbook-helper', '留言会进入站长的处理队列，我们会认真阅读每一条反馈。');
  form.append(nicknameField, contentField, characterCount, inlineMessage, helper, actions);
  if (state.user) {
    const link=el('a','ghost-link','查看我的反馈与回复');link.href='/me#lineup-notifications';form.append(link);
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const nickname = nicknameInput.value.trim();
    const content = contentInput.value.trim();
    if (!nickname) { window.jccNotify.inline(inlineMessage, '请填写昵称'); return; }
    if (!content) { window.jccNotify.inline(inlineMessage, '请填写留言内容'); return; }
    submitBtn.disabled = true;
    inlineMessage.textContent = '';
    try {
      const body = { content };
      if (!state.user) body.nickname = nickname;
      const receipt = await api('/api/guestbook', { method: 'POST', body: JSON.stringify(body) });
      if (!state.user) {
        closeGuestbookDialog();showToast('感谢留言，站长会尽快查看');return;
      }
      form.replaceChildren(el('p', '', '反馈已收到，后续进度和回复会出现在通知中心。'));
      const link = el('a', 'primary-link', '查看反馈进度');link.href=receipt.feedback_url;form.append(link);link.focus();
    } catch (err) {
      window.jccNotify.inline(inlineMessage, err.message || '留言失败，请稍后再试');
    } finally {
      submitBtn.disabled = false;
    }
  });

  card.append(header, form);
  backdrop.append(card);
  document.getElementById('authPromptRoot').append(backdrop);
  window.lucide?.createIcons();
  backdrop.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeGuestbookDialog();
  });
  contentInput.focus();
}

function closeGuestbookDialog() {
  const root = document.getElementById('authPromptRoot');
  if (!root) return;
  const existing = root.querySelector('.modal-backdrop');
  if (existing) existing.remove();
}
