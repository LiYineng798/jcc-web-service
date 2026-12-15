(() => {
  const directory = document.querySelector('.directory');
  const mobile = matchMedia('(max-width: 720px)');
  // Keep the clicked row under the pointer across normal document navigations.
  const scrollKey = 's19-odds-directory';
  directory.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || mobile.matches || event.ctrlKey || event.metaKey || event.shiftKey) return;
    try {
      sessionStorage.setItem(scrollKey, JSON.stringify([link.href, directory.scrollTop]));
    } catch { /* Storage is optional. */ }
  });
  function layout() {
    directory.open = !mobile.matches;
    if (directory.open) {
      const current = directory.querySelector('[aria-current]');
      let top = current.offsetTop - directory.clientHeight / 2;
      try {
        const saved = JSON.parse(sessionStorage.getItem(scrollKey));
        sessionStorage.removeItem(scrollKey);
        if (saved?.[0] === current.href) {
          const minimum = current.offsetTop + current.offsetHeight - directory.clientHeight;
          top = Math.min(current.offsetTop, Math.max(minimum, saved[1]));
        }
      } catch { /* Fall back to centering the current topic. */ }
      directory.scrollTop = top;
    }
  }
  layout();
  mobile.addEventListener('change', layout);

  const main = document.querySelector('.odds main');
  const filters = main.querySelector('.filters');
  const select = filters.querySelector('select');
  const search = filters.querySelector('input');
  const normalize = text => text.toLowerCase().replace(/[\s,]/g, '');
  let sections;
  function indexRows() {
    return Array.from(main.querySelectorAll('section'), section => ({
      section,
      rows: Array.from(section.querySelectorAll('tbody tr'), row => ({
        row,
        text: normalize(section.dataset.group + (row.parentElement.dataset.level || '') + row.textContent),
        threshold: row.parentElement.dataset.level || row.cells[0].textContent.trim(),
      })),
    }));
  }
  function filter() {
    sections ??= indexRows();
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
  filters.addEventListener('input', filter);
  window.addEventListener('pageshow', () => {
    if (sections || search?.value || select?.value) filter();
  });
})();

// One shared card stays outside the scrolling tables and directory.
(() => {
  const tip = document.getElementById('odds-detail');
  const content = tip.querySelector('.card-scroll');
  const cardKey = ({card, detail, tier = '1'}) => tier + ':' + (card || detail);
  const cards = new Map([...document.querySelectorAll('template[data-card]')]
    .map(template => [cardKey(template.dataset), template.content]));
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
    content.replaceChildren(cards.get(cardKey(target.dataset)).cloneNode(true));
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
    // Place in viewport pixels, converting only the inner scroll limit and pointer back to card units.
    const scale = Number(getComputedStyle(tip).getPropertyValue('--card-scale'));
    const width = tip.getBoundingClientRect().width;
    // Keep the trigger reachable when a tall card has no room to either side.
    const fitsBeside = Math.max(rect.left, innerWidth - rect.right) >= width + gap + 12;
    const available = Math.max(rect.top, innerHeight - rect.bottom) - gap - 14;
    content.style.maxHeight = fitsBeside ? '' : 'min(var(--card-height), ' + Math.max(96, available) / scale + 'px)';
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
    tip.style.setProperty('--pointer', clamp((center - left) / scale - tip.clientLeft, tip.clientWidth) + 'px');
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || pinned) return;
    const target = event.target.closest('main [data-detail]');
    clearTimeout(timer);
    if (target) timer = setTimeout(() => show(target), 180);
    else if (!tip.contains(event.target)) timer = setTimeout(close, 120);
  });
  document.addEventListener('pointerout', event => {
    if (!pinned && !event.relatedTarget) close();
  });
  document.addEventListener('focusin', event => {
    const target = event.target.closest('main [data-detail]');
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
      if (rect.bottom > 0 && rect.top < innerHeight) return position(active);
    }
    close();
  }, true);
  window.addEventListener('resize', close);
  window.addEventListener('pagehide', close);
})();
