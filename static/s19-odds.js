(() => {
  const directory = document.querySelector('.directory');
  const mobile = matchMedia('(max-width: 720px)');
  function layout() {
    directory.open = !mobile.matches;
    if (directory.open) {
      const current = directory.querySelector('[aria-current]');
      directory.scrollTop = current.offsetTop - directory.clientHeight / 2;
    }
  }
  layout();
  mobile.addEventListener('change', layout);

  const main = document.querySelector('.odds main');
  const filters = main.querySelector('.filters');
  const select = filters.querySelector('select');
  const search = filters.querySelector('input');
  const normalize = text => text.toLowerCase().replace(/[\s,]/g, '');
  const sections = Array.from(main.querySelectorAll('section'), section => ({
    section,
    rows: Array.from(section.querySelectorAll('tbody tr'), row => ({
      row,
      text: normalize(section.dataset.group + (row.parentElement.dataset.level || '') + row.textContent),
      threshold: row.parentElement.dataset.level || row.cells[0].textContent.trim(),
    })),
  }));
  function filter() {
    const words = (search?.value || '').trim().split(/\s+/).map(normalize);
    const choice = select?.value;
    let matches = 0;
    for (const {section, rows} of sections) {
      let visible = false;
      for (const {row, text, threshold} of rows) {
        const group = select?.hasAttribute('data-threshold') ? threshold : section.dataset.group;
        row.hidden = Boolean(choice && group && group !== choice) || !words.every(word => text.includes(word));
        if (!row.hidden) visible = true;
      }
      for (const band of section.querySelectorAll('tbody[data-level]')) {
        const shown = band.querySelectorAll('tr:not([hidden])');
        band.hidden = !shown.length;
        if (!shown.length) continue;
        const label = band.querySelector('th');
        label.rowSpan = shown.length;
        if (label.parentElement !== shown[0]) shown[0].prepend(label);
      }
      section.hidden = !visible;
      if (visible) matches++;
    }
    main.querySelector('.empty').hidden = matches > 0;
  }
  filters.hidden = !select && !search;
  filters.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
})();

// One shared card stays outside the scrolling tables and directory.
(() => {
  const tip = document.getElementById('odds-detail');
  const content = tip.querySelector('.card-scroll');
  const cards = new Map([...document.querySelectorAll('template[data-card]')]
    .map(template => [template.dataset.card, template.content]));
  let active, timer, pinned;

  function close() {
    clearTimeout(timer);
    active?.removeAttribute('aria-describedby');
    active = pinned = null;
    tip.hidden = true;
  }

  function show(target) {
    clearTimeout(timer);
    if (target === active) return;
    close();
    active = target;
    content.replaceChildren(cards.get(target.dataset.detail).cloneNode(true));
    tip.classList.toggle('champion', Boolean(tip.querySelector('.champion-cover')));
    tip.hidden = false;
    content.scrollTop = 0;
    target.setAttribute('aria-describedby', tip.id);
    position(target);
  }

  function position(target) {
    const rect = target.getBoundingClientRect();
    const anchor = target.querySelector('img')?.getBoundingClientRect();
    const center = anchor?.width ? anchor.left + anchor.width / 2 : rect.left + rect.width / 2;
    const gap = 10;
    const width = tip.offsetWidth;
    // Keep the trigger reachable when a tall card has no room to either side.
    const fitsBeside = Math.max(rect.left, innerWidth - rect.right) >= width + gap + 12;
    const available = Math.max(rect.top, innerHeight - rect.bottom) - gap - 14;
    content.style.maxHeight = fitsBeside ? '' : 'min(var(--card-height), ' + Math.max(96, available) + 'px)';
    const height = tip.getBoundingClientRect().height;
    const clamp = (n, max) => Math.max(12, Math.min(n, max - 12));
    let left = rect.right + gap;
    let top = rect.top;
    if (target.matches('.reward') && (rect.top >= height + gap + 12 ||
        innerHeight - rect.bottom >= height + gap + 12)) {
      // Leave adjacent champions in the same row available for comparison.
      left = center - width / 2;
      top = rect.top >= height + gap + 12 ? rect.top - height - gap : rect.bottom + gap;
    } else if (left + width > innerWidth - 12) {
      if (rect.left >= width + gap + 12) {
        left = rect.left - width - gap;
      } else {
        left = center - width / 2;
        top = rect.bottom + gap;
        if (top + height > innerHeight - 12 && rect.top > innerHeight - rect.bottom) {
          top = rect.top - height - gap;
        }
      }
    }
    left = clamp(left, innerWidth - width);
    top = clamp(top, innerHeight - height);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    const above = top + height <= rect.top;
    const below = top >= rect.bottom;
    tip.dataset.edge = above ? 'bottom' : below ? 'top' : '';
    tip.style.setProperty('--pointer', clamp(center - left, width) + 'px');
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || pinned) return;
    const target = event.target.closest('[data-detail]');
    clearTimeout(timer);
    if (target) timer = setTimeout(() => show(target), 180);
    else if (!tip.contains(event.target)) timer = setTimeout(close, 120);
  });
  document.addEventListener('pointerout', event => {
    if (!pinned && !event.relatedTarget) close();
  });
  document.addEventListener('focusin', event => {
    const target = event.target.closest('[data-detail]');
    // Touch focus precedes click. Opening here can redirect that click into the card.
    if (target?.matches(':focus-visible')) show(target);
    else if (!tip.contains(event.target)) close();
  });
  document.addEventListener('focusout', event => {
    if (active === event.target && !tip.contains(event.relatedTarget)) close();
  });
  // Mobile WebKit can omit click on non-interactive text outside the card.
  document.addEventListener('pointerdown', event => {
    if (!tip.contains(event.target) && !active?.contains(event.target)) close();
  });
  document.addEventListener('click', event => {
    if (tip.contains(event.target)) return;
    const target = event.target.closest('button[data-detail]');
    if (!target) return close();
    event.preventDefault();
    if (pinned === target) return close();
    show(target);
    pinned = target;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
  });
  document.addEventListener('scroll', event => {
    if (tip.contains(event.target)) return;
    // Tab can scroll a newly focused row into view after focusin has fired.
    if (active?.matches(':focus-visible')) {
      const rect = active.getBoundingClientRect();
      const bounds = directory.contains(active) ? directory.getBoundingClientRect()
        : {top: 0, bottom: innerHeight};
      if (rect.bottom > bounds.top && rect.top < bounds.bottom) return position(active);
    }
    close();
  }, true);
  window.addEventListener('resize', close);
  window.addEventListener('pagehide', close);
})();
