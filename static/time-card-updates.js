(() => {
  const directory = document.querySelector('.update-directory');
  const pane = document.querySelector('.update-pane');
  const compact = matchMedia('(max-width: 800px)');
  const input = directory.querySelector('input');
  const empty = pane.querySelector('.update-empty');
  const groups = directory.querySelectorAll('section');
  const pager = document.querySelector('.update-pager');
  const viewer = document.querySelector('.update-viewer');
  const cards = [...directory.querySelectorAll('.update-row')].map(row => {
    const detail = document.getElementById(row.getAttribute('aria-controls'));
    const text = [row.dataset.id, detail.dataset.category, detail.querySelector('.update-copy').textContent].join(' ').toLowerCase();
    return {row, detail, text};
  });
  let visible = cards;
  let selected = cards.find(card => !card.detail.hidden);
  if (compact.matches && !new URLSearchParams(location.search).has('card')) selected = null;

  function reveal() {
    selected?.row.scrollIntoView({block: compact.matches ? 'start' : 'nearest'});
  }

  // Keep ordinary clicks synchronous. WebKit caps history changes at 100 per 10 s.
  // Allow a burst of 20, then one write every 150 ms while a key is held.
  let writes = 20;
  let lastCheck = performance.now();
  let pendingWrite;
  function syncLink() {
    clearTimeout(pendingWrite);
    const url = new URL(location.href);
    url.hash = '';
    if (selected) url.searchParams.set('card', selected.row.dataset.id);
    else url.searchParams.delete('card');
    if (url.href === location.href) return;
    const now = performance.now();
    writes = Math.min(20, writes + (now - lastCheck) / 150);
    lastCheck = now;
    if (writes < 1) {
      pendingWrite = setTimeout(syncLink, Math.ceil((1 - writes) * 150));
      return;
    }
    history.replaceState(null, '', url);
    writes--;
  }

  function choose(card, updateURL = true) {
    selected = card;
    for (const {row, detail} of cards) {
      const active = row === selected?.row;
      detail.hidden = !active;
      if (active) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
      if (compact.matches) row.setAttribute('aria-expanded', String(active));
      else row.removeAttribute('aria-expanded');
    }
    pager.hidden = !card || visible.length < 2;
    if (!pager.hidden) {
      card.detail.querySelector('.update-stage').append(pager);
      pager.querySelector('b').textContent = String(visible.indexOf(card) + 1).padStart(2, '0');
      pager.querySelector('.update-total').textContent = String(visible.length).padStart(2, '0');
    }
    // Let even the last inline card scroll to the same position under the user's thumb.
    document.body.style.minHeight = compact.matches && card ? `calc(100dvh + ${card.row.offsetTop}px)` : '';
    if (updateURL) syncLink();
  }

  function layout() {
    // Keep a single, server-rendered copy of each card on both layouts.
    pane.parentElement.classList.toggle('is-split', !compact.matches);
    for (const {row, detail} of cards) {
      if (compact.matches) row.after(detail);
      else pane.append(detail);
    }
    if (!compact.matches && !selected) selected = visible[0];
    choose(selected, false);
  }

  for (const card of cards) {
    card.row.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      choose(compact.matches && selected === card ? null : card);
      reveal();
    });
    const cover = card.detail.querySelector('.update-cover');
    const image = cover.querySelector('img');
    function unavailable() {
      const note = document.createElement('span');
      note.className = 'update-cover is-unavailable';
      note.textContent = '卡图暂不可用';
      cover.replaceWith(note);
    }
    image.addEventListener('error', unavailable, {once: true});
    if (image.complete && !image.naturalWidth) unavailable();
    cover.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !viewer.showModal) return;
      event.preventDefault();
      const face = card.detail.querySelector('template').content.cloneNode(true);
      viewer.querySelector('.update-art').replaceChildren(face);
      viewer.setAttribute('aria-labelledby', card.detail.getAttribute('aria-labelledby'));
      // WebKit may clamp the list's scroll position when rotating the open dialog.
      if (compact.matches) {
        const top = window.scrollY;
        viewer.addEventListener('close', () => {
          if (compact.matches) window.scrollTo(0, top);
        }, {once: true});
      }
      viewer.showModal();
    });
  }
  viewer.addEventListener('click', () => viewer.close());
  pager.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const index = visible.indexOf(selected) + Number(button.dataset.step);
    const focused = document.activeElement === button;
    choose(visible[(index + visible.length) % visible.length]);
    if (focused) button.focus({preventScroll: true});
    reveal();
  });
  directory.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const fromSearch = event.target === input;
    if (!fromSearch && !event.target.matches('.update-row')) return;
    if (!(fromSearch ? ['Enter', 'ArrowDown'] : ['ArrowUp', 'ArrowDown']).includes(event.key)) return;
    const index = visible.findIndex(card => card.row === event.target);
    const next = visible[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!next) return;
    event.preventDefault();
    choose(next);
    next.row.focus({preventScroll: true});
    reveal();
  });

  function filter() {
    const terms = input.value.trim().toLowerCase().split(/\s+/);
    for (const {row, text} of cards) row.hidden = !terms.every(term => text.includes(term));
    for (const group of groups) {
      const count = group.querySelectorAll('.update-row:not([hidden])').length;
      group.hidden = !count;
      group.querySelector('h2 span').textContent = count;
    }
    visible = cards.filter(card => !card.row.hidden);
    const first = visible[0];
    empty.hidden = Boolean(first);
    if (compact.matches) choose(visible.length === 1 ? first : null);
    else choose(selected && !selected.row.hidden ? selected : first);
    directory.querySelector('.update-list').scrollTop = 0;
    if (!compact.matches) reveal();
  }
  input.addEventListener('input', event => { if (!event.isComposing) filter(); });
  input.addEventListener('compositionend', filter);
  input.parentElement.hidden = false;
  compact.addEventListener('change', () => { layout(); reveal(); });
  // WebKit restores scroll after pageshow. Position the selected row on the next frame.
  window.addEventListener('pageshow', () => requestAnimationFrame(reveal), {once: true});
  layout();
})();
