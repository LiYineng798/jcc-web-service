(() => {
  const directory = document.querySelector('.update-directory');
  const pane = document.querySelector('.update-pane');
  const compact = matchMedia('(max-width: 800px)');
  const input = directory.querySelector('input');
  const empty = pane.querySelector('.update-empty');
  const groups = directory.querySelectorAll('section');
  const cards = [...directory.querySelectorAll('.update-row')].map(row => {
    const detail = document.getElementById(row.getAttribute('aria-controls'));
    const text = [row.dataset.id, detail.dataset.category, detail.querySelector('.update-copy').textContent].join(' ').toLowerCase();
    return {row, detail, text};
  });
  let selected = cards.find(card => !card.detail.hidden);
  if (compact.matches && !new URLSearchParams(location.search).has('card')) selected = null;

  function reveal() {
    selected?.row.scrollIntoView({block: compact.matches ? 'start' : 'nearest'});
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
    if (updateURL) {
      const url = new URL(location.href);
      url.hash = '';
      if (card) url.searchParams.set('card', card.row.dataset.id);
      else url.searchParams.delete('card');
      history.replaceState(null, '', url);
    }
  }

  function layout() {
    // Keep a single, server-rendered copy of each card on both layouts.
    pane.parentElement.classList.toggle('is-split', !compact.matches);
    for (const {row, detail} of cards) {
      if (compact.matches) row.after(detail);
      else pane.append(detail);
    }
    if (!compact.matches && !selected) selected = cards.find(card => !card.row.hidden);
    choose(selected, false);
  }

  for (const card of cards) {
    card.row.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      choose(compact.matches && selected === card ? null : card);
      if (compact.matches) reveal();
    });
  }
  directory.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const fromSearch = event.target === input;
    if (!(fromSearch ? ['Enter', 'ArrowDown'] : ['ArrowUp', 'ArrowDown']).includes(event.key)) return;
    const visible = cards.filter(card => !card.row.hidden);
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
    const visible = cards.filter(card => !card.row.hidden);
    const first = visible[0];
    empty.hidden = Boolean(first);
    if (compact.matches) choose(visible.length === 1 ? first : null);
    else if (!selected || selected.row.hidden) choose(first);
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
