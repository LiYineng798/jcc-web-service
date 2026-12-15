(() => {
  const root = document.querySelector('#smeech');
  const form = document.querySelector('#conditions');
  const find = id => document.getElementById(id);
  const required = new Set(), excluded = new Set();
  const emblems = [];
  const dialog = find('ensemble-dialog');
  const ensembleOptions = find('ensemble-options');
  const ensembleFilters = new Set();
  const simulatorUI = '../tools/lineup-simulator/ui/';
  let combinations = [], ensemble = null;
  let mode = 'required', catalog, heroes, traits, worker, timer;
  const catalogUrl = new URL(root.dataset.catalog, location.href);
  function asset(path) {
    const url = new URL(path, catalogUrl);
    url.search = catalogUrl.search;
    return url.href;
  }
  function tag(name, text, className) {
    const el = document.createElement(name);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function action(label, text, click) {
    const button = tag('button', text);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', click);
    return button;
  }
  function picture(path) {
    const img = tag('img');
    img.src = asset(path);
    img.alt = '';
    img.loading = 'lazy';
    return img;
  }
  const tooltip = tag('span', null, 'smeech-tooltip');
  tooltip.setAttribute('aria-hidden', 'true');
  function hideTooltip() {
    tooltip.remove();
  }
  root.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    const target = event.target.closest('[data-tip]');
    if (!target) return hideTooltip();
    const unlock = target.dataset.unlock ? heroes.get(Number(target.dataset.unlock)) : null;
    tooltip.replaceChildren(unlock ? unlockCard(unlock) : target.dataset.tip);
    (dialog.open ? dialog : root).append(tooltip);
    const anchor = (unlock ? target.closest('button') : target).getBoundingClientRect();
    const { width, height } = tooltip.getBoundingClientRect();
    const left = anchor.left + (anchor.width - width) / 2;
    tooltip.style.left = Math.max(8, Math.min(left, document.documentElement.clientWidth - width - 8)) + 'px';
    tooltip.style.top = (anchor.top >= height + 14 ? anchor.top - height - 6 : anchor.bottom + 6) + 'px';
  });
  root.addEventListener('pointerleave', hideTooltip);
  root.addEventListener('click', hideTooltip);
  dialog.addEventListener('pointerleave', hideTooltip);
  dialog.addEventListener('close', hideTooltip);
  document.addEventListener('scroll', hideTooltip, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideTooltip(); });
  window.addEventListener('resize', hideTooltip);

  function heroPortrait(hero) {
    const frame = tag('span', null, 'cost-frame');
    frame.dataset.cost = hero.cost;
    frame.dataset.tip = hero.name + ' · ' + hero.cost + ' 费';
    const img = picture('heroes/' + hero.id + '.webp');
    img.alt = hero.cost + ' 费';
    frame.append(img);
    return frame;
  }
  function emblemIcon(trait) {
    return picture('emblems/' + trait.emblem + '.webp');
  }
  function unlockCard(hero) {
    const card = tag('span', null, 'unlock-condition');
    const text = tag('span');
    for (const part of hero.unlockDescription.split(/(【[^】]+】)/)) {
      text.append(part.startsWith('【') ? tag('span', part, 'unlock-term') : part);
    }
    card.append(picture(simulatorUI + 'unlock.png'), tag('strong', hero.name + ' · 解锁条件'), text);
    return card;
  }
  function traitBadge(id, tier) {
    const badge = tag('span', null, 'member-badge');
    badge.dataset.trait = id;
    badge.dataset.tip = traits.get(id).name;
    badge.append(picture(simulatorUI + tier + '.svg'));
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(icon.namespaceURI, 'use');
    use.setAttribute('href', asset('traits.svg') + '#' + id);
    use.setAttribute('width', '100%');
    use.setAttribute('height', '100%');
    icon.append(use);
    badge.append(icon);
    return badge;
  }
  function renderResults(results) {
    find('result-count').textContent = results.length ? results.length + ' 套' : '';
    find('status').textContent = results.length ? '' : '当前条件未找到方案，可放宽候选范围或增加人口。';
    const rows = results.map(result => {
      const row = tag('article', null, 'team strategy-card');
      const head = tag('header');
      head.append(tag('h3', result.population + ' 人口'), tag('span', result.cost + ' 金币'));
      row.append(head);
      if (result.guest) {
        const { hero, trait } = result.guest;
        const instruction = tag('p', null, 'guest-band');
        instruction.append(heroes.get(hero).name + ' 客串 ', tag('strong', traits.get(trait).name));
        row.append(instruction);
      }
      const lineup = tag('ul', null, 'team-heroes');
      const detail = tag('p', '', 'member-detail');
      detail.setAttribute('role', 'status');
      for (const id of result.heroes) {
        const hero = heroes.get(id);
        const equipped = result.assignments.filter(a => a.hero === id).map(a => a.trait);
        const member = tag('li');
        const badges = tag('span', null, 'member-badges');
        const names = [];
        for (const trait of result.memberTraits[id]) {
          const badge = traitBadge(trait, result.tiers[trait]);
          if (result.guest?.hero === id && result.guest.trait === trait) badge.dataset.tip += '（客串）';
          if (equipped.includes(trait)) badge.dataset.tip += '（纹章）';
          names.push(badge.dataset.tip);
          badges.append(badge);
        }
        const portrait = heroPortrait(hero);
        if (equipped.length) {
          const items = tag('span', null, 'member-emblems');
          for (const traitId of equipped) {
            const trait = traits.get(traitId);
            const icon = emblemIcon(trait);
            icon.alt = trait.name + '纹章';
            icon.dataset.tip = hero.name + '佩戴' + icon.alt;
            items.append(icon);
            if (!result.memberTraits[id].includes(traitId)) names.push(icon.alt + '（未激活）');
          }
          portrait.append(items);
        }
        if (hero.unlock) {
          const mark = picture(simulatorUI + 'unlock.png');
          mark.className = 'unlock-mark';
          mark.alt = mark.dataset.tip = '解锁弈子';
          if (hero.unlockDescription) mark.dataset.unlock = id;
          portrait.append(mark);
        }
        if (result.guest?.hero === id && !result.traits.includes(result.guest.trait)) {
          names.push(traits.get(result.guest.trait).name + '（客串，未激活）');
        }
        const description = [hero.name, ...(hero.unlock ? ['解锁弈子'] : []),
          names.join('、') || '无已激活羁绊'].join(' · ');
        delete portrait.dataset.tip;
        const button = action(description, '', () => {
          const show = button.getAttribute('aria-pressed') !== 'true';
          lineup.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-pressed', show);
          detail.textContent = show ? description : '';
          if (show && hero.unlockDescription) detail.append(unlockCard(hero));
        });
        button.setAttribute('aria-pressed', 'false');
        button.dataset.tip = hero.cost + ' 费 · ' + description;
        button.append(badges, portrait, tag('span', hero.name));
        member.append(button);
        lineup.append(member);
      }
      const groups = tag('details', null, 'team-traits');
      groups.open = results[0] === result;
      groups.append(tag('summary', result.traits.length + ' 个激活羁绊'));
      const list = tag('ul');
      for (const id of result.traits) {
        const item = tag('li');
        const label = traits.get(id).name + '（' + result.traitCounts[id] + '）';
        item.append(traitBadge(id, result.tiers[id]), tag('span', label));
        list.append(item);
      }
      groups.append(list);
      row.append(lineup, detail, groups);
      return row;
    });
    find('results').replaceChildren(...rows);
  }

  function calculate() {
    hideTooltip();
    clearTimeout(timer);
    if (worker) worker.terminate();
    worker = null;
    if (!catalog) return;
    find('results').replaceChildren();
    find('result-count').textContent = '';
    find('status').textContent = '计算中…';
    find('retry').hidden = true;
    timer = setTimeout(() => {
      const current = new Worker(root.dataset.worker);
      worker = current;
      function finish(error, results) {
        if (worker !== current) return;
        current.terminate();
        worker = null;
        if (error) find('status').textContent = error;
        else renderResults(results);
      }
      current.onmessage = ({ data }) => finish(data.error, data.results);
      current.onerror = () => {
        if (current !== worker) return;
        finish('计算未完成，请重试。');
        find('retry').hidden = false;
      };
      current.postMessage({ catalog, options: {
        population: Number(form.elements.population.value),
        required: [...required], excluded: [...excluded], emblems,
        ensemble: ensemble ? ensemble.members.map(hero => hero.id) : [],
        excludedCosts: [...form.querySelectorAll('[name="excludedCost"]:checked')].map(input => Number(input.value)),
        excludeUnlocks: form.elements.excludeUnlocks.checked,
      } });
    }, 100);
  }

  function displayEnsemble(group) {
    ensemble = group;
    find('ensemble-label').textContent = group ? group.label : '未选择';
    const preview = find('ensemble-preview');
    preview.replaceChildren();
    if (group) {
      for (const hero of group.members) {
        const portrait = heroPortrait(hero);
        portrait.querySelector('img').alt = hero.name;
        preview.append(portrait);
      }
    }
  }
  function buildEnsembleFilters() {
    const members = new Set(combinations.flatMap(group => group.members));
    const byCost = new Map();
    for (const hero of members) {
      if (!byCost.has(hero.cost)) byCost.set(hero.cost, []);
      byCost.get(hero.cost).push(hero);
    }
    for (const [cost, units] of [...byCost].sort(([a], [b]) => a - b)) {
      const row = tag('div', null, 'ensemble-cost');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', cost + ' 费');
      row.append(tag('strong', cost + '费'));
      const grid = tag('div');
      for (const hero of units.sort((a, b) => a.id - b.id)) {
        const button = action(hero.name, '', () => {
          if (!ensembleFilters.delete(hero.id)) ensembleFilters.add(hero.id);
          filterCombinations();
        });
        button.dataset.hero = hero.id;
        button.append(heroPortrait(hero), tag('span', hero.name));
        grid.append(button);
      }
      row.append(grid);
      find('ensemble-filters').append(row);
    }
  }
  function updateConfirmation() {
    const selected = ensembleOptions.querySelector('input:checked');
    find('ensemble-current').textContent = selected ? selected.value : '';
    find('ensemble-apply').disabled = !selected;
  }
  function filterCombinations() {
    const selected = [...ensembleFilters];
    const matching = combinations.filter(group => selected.every(id =>
      group.members.some(hero => hero.id === id)));
    const available = new Set(matching.flatMap(group => group.members.map(hero => hero.id)));
    for (const button of find('ensemble-filters').querySelectorAll('button')) {
      const id = Number(button.dataset.hero);
      button.setAttribute('aria-pressed', ensembleFilters.has(id));
      button.disabled = !available.has(id);
    }
    const labels = new Set(matching.map(group => group.label));
    const choice = matching.length === 1 ? matching[0] : selected.length ? null : ensemble;
    for (const option of ensembleOptions.children) {
      const radio = option.querySelector('input');
      option.hidden = !labels.has(radio.value);
      radio.checked = radio.value === choice?.label;
    }
    find('ensemble-jump').textContent = '查看匹配组合（' + matching.length + '）↓';
    find('ensemble-reset').disabled = !selected.length;
    updateConfirmation();
  }
  function openEnsemble() {
    const ranked = combinations.map(group => ({
      group, matches: group.members.filter(hero => required.has(hero.id)).length,
    })).sort((a, b) => b.matches - a.matches);
    ensembleOptions.replaceChildren();
    for (const { group, matches } of ranked) {
      const option = tag('label');
      const heading = tag('span', null, 'ensemble-heading');
      const radio = tag('input');
      radio.type = 'radio';
      radio.name = 'ensemble';
      radio.value = group.label;
      heading.append(radio, group.label);
      if (matches) heading.append(tag('small', '命中 ' + matches + ' 张必选'));
      const portraits = tag('span', null, 'ensemble-members');
      for (const hero of group.members) {
        const member = tag('span');
        member.append(heroPortrait(hero), hero.name);
        portraits.append(member);
      }
      option.append(heading, portraits);
      ensembleOptions.append(option);
    }
    ensembleFilters.clear();
    filterCombinations();
    dialog.showModal();
    find('ensemble-scroll').scrollTop = 0;
  }
  function applyEnsemble(group) {
    displayEnsemble(group);
    dialog.close();
    calculate();
  }
  find('ensemble-open').addEventListener('click', openEnsemble);
  find('ensemble-close').addEventListener('click', () => dialog.close());
  find('ensemble-reset').addEventListener('click', () => {
    ensembleFilters.clear();
    filterCombinations();
    find('ensemble-scroll').scrollTop = 0;
  });
  find('ensemble-jump').addEventListener('click', () => {
    const heading = find('ensemble-matches');
    heading.focus();
    heading.scrollIntoView({ block: 'start' });
  });
  ensembleOptions.addEventListener('change', updateConfirmation);
  find('ensemble-clear').addEventListener('click', () => applyEnsemble(null));
  find('ensemble-apply').addEventListener('click', () => {
    const selected = ensembleOptions.querySelector('input:checked');
    applyEnsemble(combinations.find(group => group.label === selected.value));
  });
  function toggleHero(id) {
    const selected = mode === 'required' ? required : excluded;
    const other = mode === 'required' ? excluded : required;
    other.delete(id);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    updateSelection();
  }
  function removeEmblem(id) {
    const index = emblems.indexOf(id);
    if (index >= 0) emblems.splice(index, 1);
    updateSelection();
  }
  function updateSelection() {
    const chips = [];
    for (const [set, label] of [[required, '必选'], [excluded, '禁用']]) {
      for (const id of set) {
        const name = label + ' ' + heroes.get(id).name;
        chips.push(action('移除' + name, name + ' ×', () => { set.delete(id); updateSelection(); }));
      }
    }
    for (const id of new Set(emblems)) {
      const name = traits.get(id).name + '纹章';
      const count = emblems.filter(value => value === id).length;
      chips.push(action('减少' + name, name + ' ×' + count + ' −', () => removeEmblem(id)));
    }
    find('selection').replaceChildren(...chips);
    find('hero-count').textContent = required.size || excluded.size ? required.size + ' 必选 · ' + excluded.size + ' 禁用' : '不限';
    find('emblem-count').textContent = emblems.length ? emblems.length + ' 枚' : '无';
    updatePicker();
    calculate();
  }
  function updatePicker() {
    const query = find('hero-search').value.trim().toLowerCase();
    let visible = 0;
    for (const button of find('hero-options').querySelectorAll('button')) {
      const id = Number(button.dataset.hero);
      button.hidden = !button.dataset.search.includes(query);
      if (!button.hidden) visible++;
      button.setAttribute('aria-pressed', (mode === 'required' ? required : excluded).has(id));
      button.dataset.selection = required.has(id) ? '必选' : excluded.has(id) ? '禁用' : '';
    }
    find('no-heroes').hidden = visible > 0;
    for (const button of find('emblem-options').children) {
      const count = emblems.filter(id => id === button.dataset.trait).length;
      button.lastElementChild.textContent = count ? '×' + count : '＋';
    }
  }
  function buildPicker() {
    for (const hero of heroes.values()) {
      const names = hero.traits.map(id => traits.get(id).name).join(' ');
      const button = action(hero.name + '，' + hero.cost + ' 费，' + names, '', () => toggleHero(hero.id));
      const bands = (hero.guestBands || []).map(id => traits.get(id).name);
      button.dataset.search = [hero.name, hero.fullName, hero.nickname, names, ...bands].join(' ').toLowerCase();
      button.dataset.hero = hero.id;
      button.append(heroPortrait(hero), tag('span', hero.name));
      find('hero-options').append(button);
    }
    const empty = tag('p', '未找到匹配弈子');
    empty.id = 'no-heroes';
    find('hero-options').append(empty);
    for (const t of traits.values()) {
      if (!t.emblem) continue;
      const button = action('添加' + t.name + '纹章', '', () => { emblems.push(t.id); updateSelection(); });
      button.dataset.trait = t.id;
      button.append(emblemIcon(t), tag('span', t.name), tag('small', '＋'));
      find('emblem-options').append(button);
    }
  }
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('change', event => { if (event.target.name) calculate(); });
  form.addEventListener('reset', () => {
    required.clear(); excluded.clear(); emblems.length = 0;
    displayEnsemble(null);
    setMode('required');
    // Wait for the form to restore its native values before filtering the picker.
    if (catalog) setTimeout(updateSelection, 0);
  });
  function setMode(next) {
    mode = next;
    for (const button of form.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', button.dataset.mode === mode);
    if (catalog) updatePicker();
  }
  for (const button of form.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }
  find('hero-search').addEventListener('input', () => { if (catalog) updatePicker(); });
  async function load() {
    find('retry').hidden = true;
    try {
      const response = await fetch(catalogUrl);
      if (!response.ok) throw Error();
      catalog = await response.json();
      const displayHeroes = catalog.heroes.map(hero => ({
        ...hero, fullName: hero.name, name: hero.id === 919888 ? '列娜塔' : hero.name,
      }));
      heroes = new Map(displayHeroes.map(hero => [hero.id, hero]));
      traits = new Map(catalog.traits.map(t => [t.id, t]));
      const byName = new Map(displayHeroes.map(hero => [hero.fullName, hero]));
      combinations = JSON.parse(find('ensemble-data').textContent).map(([number, entries]) => ({
        label: '组合 ' + number.slice(1),
        members: entries.map(([name]) => byName.get(name)),
      }));
      if (combinations.length && combinations.every(group => group.members.every(Boolean))) {
        buildEnsembleFilters();
        find('ensemble-open').disabled = false;
      } else {
        find('ensemble-label').textContent = '组合资料暂不可用';
      }
      buildPicker();
      updateSelection();
    } catch {
      catalog = null;
      find('status').textContent = '弈子资料载入失败。';
      find('retry').hidden = false;
    }
  }
  find('retry').addEventListener('click', () => catalog ? calculate() : load());
  load();
})();
