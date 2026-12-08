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
      text: normalize(section.dataset.group + row.textContent),
      threshold: row.cells[0].textContent.trim(),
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
      section.hidden = !visible;
      if (visible) matches++;
    }
    main.querySelector('.empty').hidden = matches > 0;
  }
  filters.hidden = !select && !search;
  filters.addEventListener('input', filter);
  window.addEventListener('pageshow', filter);
})();
