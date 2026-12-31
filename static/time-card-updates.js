(() => {
  const directory = document.querySelector('.update-directory');
  const book = directory.parentElement;
  const list = directory.querySelector('.update-list');
  const compact = matchMedia('(max-width: 800px), (max-width: 960px) and (max-height: 560px)');
  const picker = document.querySelector('.update-picker');
  const trigger = document.querySelector('.update-filter');
  const pane = document.querySelector('.update-pane');
  const input = directory.querySelector('input');
  const empty = document.querySelector('.update-empty');
  const groups = directory.querySelectorAll('section');
  const pager = document.querySelector('.update-pager');
  const viewer = document.querySelector('.update-viewer');
  const cards = [...directory.querySelectorAll('.update-row')].map(row => {
    const detail = document.getElementById(row.getAttribute('aria-controls'));
    const text = [row.dataset.id, detail.dataset.category, detail.querySelector('.update-copy').textContent].join(' ').toLowerCase();
    return {row, detail, text};
  });
  let visible = cards;
  let matches = cards;
  let appliedQuery = '';
  let selected = cards.find(card => !card.detail.hidden);

  function reveal() {
    if (!compact.matches || picker.open) {
      selected?.row.scrollIntoView({block: 'nearest'});
    } else if (pane.getBoundingClientRect().top < 0) {
      pane.scrollIntoView({block: 'start'});
    }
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
    }
    pager.hidden = !card || visible.length < 2;
    if (!pager.hidden) {
      pager.querySelector('b').textContent = String(visible.indexOf(card) + 1).padStart(2, '0');
      pager.querySelector('.update-total').textContent = String(visible.length).padStart(2, '0');
    }
    if (updateURL) syncLink();
  }

  // Browsing the drawer is provisional. Only selecting a result changes the pager.
  function apply(card) {
    appliedQuery = input.value;
    visible = matches;
    trigger.classList.toggle('is-filtered', Boolean(appliedQuery.trim()));
    choose(card);
    if (picker.open) picker.close();
    reveal();
  }

  for (const card of cards) {
    card.row.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      apply(card);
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
      const face = cover.querySelector('.fortune-card-frame').cloneNode(true);
      viewer.querySelector('.update-art').replaceChildren(face);
      viewer.setAttribute('aria-labelledby', card.detail.getAttribute('aria-labelledby'));
      viewer.showModal();
    });
  }
  viewer.addEventListener('click', () => viewer.close());
  pager.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const index = visible.indexOf(selected) + Number(button.dataset.step);
    choose(visible[(index + visible.length) % visible.length]);
    reveal();
  });
  directory.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const fromSearch = event.target === input;
    if (!fromSearch && !event.target.matches('.update-row')) return;
    if (!(fromSearch ? ['Enter', 'ArrowDown'] : ['ArrowUp', 'ArrowDown']).includes(event.key)) return;
    const index = matches.findIndex(card => card.row === event.target);
    const next = matches[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!next) return;
    event.preventDefault();
    if (picker.open && event.key === 'Enter') return apply(next);
    if (!picker.open) choose(next);
    next.row.focus();
  });

  function filter() {
    const terms = input.value.trim().toLowerCase().split(/\s+/);
    for (const {row, text} of cards) row.hidden = !terms.every(term => text.includes(term));
    for (const group of groups) {
      const count = group.querySelectorAll('.update-row:not([hidden])').length;
      group.hidden = !count;
      group.querySelector('h2 span').textContent = count;
    }
    matches = cards.filter(card => !card.row.hidden);
    empty.hidden = matches.length > 0;
    list.scrollTop = 0;
    if (!picker.open && input.value !== appliedQuery) apply(matches.includes(selected) ? selected : matches[0]);
  }

  function restoreFilter() {
    if (picker.open || input.value === appliedQuery) return;
    input.value = appliedQuery;
    filter();
  }

  function layout() {
    trigger.hidden = !compact.matches;
    if (compact.matches) {
      if (!selected) {
        input.value = '';
        filter();
      }
      picker.append(directory);
      list.before(empty);
    } else {
      if (picker.open) picker.close();
      restoreFilter();
      book.prepend(directory);
      pane.append(empty);
      reveal();
    }
  }
  trigger.addEventListener('click', event => {
    picker.showModal();
    if (event.detail === 0) input.focus();
    reveal();
  });
  picker.addEventListener('click', event => {
    if (event.target === picker || event.target.closest('.update-dismiss')) picker.close();
  });
  picker.addEventListener('close', restoreFilter);
  input.addEventListener('input', event => { if (!event.isComposing) filter(); });
  input.addEventListener('compositionend', filter);
  input.parentElement.hidden = false;
  compact.addEventListener('change', layout);
  // WebKit restores scroll after pageshow. Position the selected row on the next frame.
  window.addEventListener('pageshow', () => requestAnimationFrame(reveal), {once: true});
  choose(selected, false);
  layout();
})();
