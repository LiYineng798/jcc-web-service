(async () => {
  const root = document.querySelector('#liveCompDetail');
  const board = document.querySelector('#formationBoard');
  const traitPanel = document.querySelector('#traitPanel');
  const meta = document.querySelector('#detailSeason');
  const seasonId = root.dataset.seasonId;
  const liveCompId = root.dataset.liveCompId;
  const code = document.querySelector('#liveCode');
  const copy = document.querySelector('#copyLiveComp');
  if (code) {
    let reset;
    const onCopied = () => {
      clearTimeout(reset);
      copy.classList.add('is-copied');
      reset = setTimeout(() => copy.classList.remove('is-copied'), 1500);
    };
    copy.addEventListener('click', async () => {
      code.hidden = true;
      const copied = await copyLiveCompCode({ id: liveCompId, jccCode: code.value }, copy, { seasonId, source: 'detail', onCopied });
      if (!copied) {
        copy.classList.remove('is-copied');
        code.hidden = false;
        code.focus();
        code.select();
      }
    });
  }

  async function readJson(url, label) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch { /* Use the same localized message for network and content errors. */ }
    throw new Error(`${label}加载失败`);
  }
  const [details, catalog] = await Promise.all([
    readJson(`/api/live-comps/${encodeURIComponent(liveCompId)}/details?season=${encodeURIComponent(seasonId)}`, '阵容详情'),
    readJson('/api/season-catalog?surface=library', '赛季资料'),
  ]);
  const librarySeason = details.season_data_id || details.season_id;
  const season = (catalog.seasons || []).find((item) => item.season_id === librarySeason);
  if (!season) throw new Error('当前阵容的赛季资料不可用');
  meta.textContent = season.display_name;
  const stamp = encodeURIComponent(season.version_id || '0');
  const dataRoot = season.data_root || `/static/season-data/${encodeURIComponent(librarySeason)}`;
  const assetRoot = season.asset_root || `/static/season-data/${encodeURIComponent(librarySeason)}`;
  const [championDoc, itemDoc, traitDoc, codebook] = await Promise.all([
    readJson(`${dataRoot}/champions.json?v=${stamp}`, '弈子资料'),
    readJson(`${dataRoot}/items.json?v=${stamp}`, '装备资料'),
    readJson(`${dataRoot}/traits.json?v=${stamp}`, '羁绊资料').catch(() => null),
    readJson(`${dataRoot}/tft-codebook.json?v=${stamp}`, '弈子编号').catch(() => ({})),
  ]);
  const champions = new Map((championDoc.champions || []).map((item) => [String(item.id), item]));
  const traits = new Map((traitDoc?.traits || []).map((item) => [String(item.id), item]));
  const items = new Map();
  (itemDoc.items || []).forEach((item) => {
    Object.values(item.source_ids || {}).forEach((sourceId) => {
      if (sourceId !== null && sourceId !== undefined && String(sourceId) !== '0') items.set(String(sourceId), item);
    });
  });
  (itemDoc.items || []).forEach((item) => items.set(String(item.id), item));
  const units = new Map((details.units || []).map((unit) => {
    const id = unit.champion_id || codebook.source_ids?.[String(unit.source_champion_id)];
    return [Number(unit.position), { ...unit, champion: champions.get(String(id)) }];
  }));
  const asset = (path) => path ? `${assetRoot}/${path}?v=${stamp}` : '';
  groupTitleNames(root.querySelector('h1'), units, traits);

  // Calculate trait counts
  const traitContributors = new Map();
  const addContributor = (traitId, championId) => {
    const key = String(traitId);
    if (!traitContributors.has(key)) traitContributors.set(key, new Set());
    traitContributors.get(key).add(String(championId));
  };
  units.forEach((unit) => {
    const { champion } = unit;
    if (!champion) return;
    (champion.trait_ids || []).forEach((traitId) => addContributor(traitId, champion.id));
    const equipmentIds = unit.items?.length ? unit.items : (unit.source_item_ids || []);
    equipmentIds.forEach((itemId) => {
      const item = items.get(String(itemId));
      const grantedTraitId = item?.extensions?.trait_id || item?.extensions?.fetter_id;
      if (grantedTraitId && traits.has(String(grantedTraitId))) addContributor(grantedTraitId, champion.id);
    });
  });

  // Data-driven composite traits such as S18 日月双蚀 declare their source
  // thresholds in the trait text. Add the composite contributors only when
  // every source threshold is met.
  traits.forEach((trait) => {
    const match = String(trait.description || '').match(/登场\s*(\d+)\s*个【([^】]+)】和\s*(\d+)\s*个【([^】]+)】弈子以激活/);
    const sources = match
      ? [{ name: match[2], min: Number(match[1]) }, { name: match[4], min: Number(match[3]) }]
      : (trait.name === '日月双蚀'
        ? [{ name: '日蚀骑士', min: 3 }, { name: '月蚀骑士', min: 3 }]
        : null);
    if (!sources) return;
    const sourceA = [...traits.values()].find((candidate) => candidate.name === sources[0].name);
    const sourceB = [...traits.values()].find((candidate) => candidate.name === sources[1].name);
    if (!sourceA || !sourceB) return;
    const contributorsA = traitContributors.get(String(sourceA.id));
    const contributorsB = traitContributors.get(String(sourceB.id));
    if (!contributorsA || !contributorsB || contributorsA.size < sources[0].min || contributorsB.size < sources[1].min) return;
    const composite = traitContributors.get(String(trait.id)) || new Set();
    contributorsA.forEach((id) => composite.add(id));
    contributorsB.forEach((id) => composite.add(id));
    traitContributors.set(String(trait.id), composite);
  });

  // A unit and a trait are mutually exclusive selections. Hover never overwrites a selection.
  const pieces = [];
  const unitDetail = document.querySelector('#unitDetail');
  let selectedUnit = null;
  let selectedTrait = null;

  function select({ piece = null, trait = null } = {}) {
    selectedUnit?.button.setAttribute('aria-pressed', 'false');
    selectedUnit?.task?.setAttribute('aria-pressed', 'false');
    selectedTrait?.setAttribute('aria-pressed', 'false');
    selectedUnit = piece;
    selectedTrait = trait;
    selectedTrait?.setAttribute('aria-pressed', 'true');
    highlightTrait(trait);
    unitDetail.replaceChildren();
    if (!piece) return;
    piece.button.setAttribute('aria-pressed', 'true');
    piece.task?.setAttribute('aria-pressed', 'true');
    const name = document.createElement('strong');
    name.textContent = piece.name + ' · ' + piece.stars + '星';
    unitDetail.append(name);
    if (piece.items.length) {
      const items = document.createElement('span');
      items.textContent = piece.items.join(' · ');
      unitDetail.append(items);
    }
  }

  function highlightTrait(trait) {
    const contributors = trait && traitContributors.get(trait.dataset.traitId);
    for (const piece of pieces) {
      piece.button.classList.toggle('is-dimmed', !!contributors && !contributors.has(piece.id));
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) select();
  });

  // Render traits panel
  const TRAIT_STYLE_INDEX = { bronze: 1, silver: 2, gold: 3, chromatic: 4, prismatic: 4, unique: 'unique' };
  const activatedTraits = [];
  traitContributors.forEach((contributors, traitId) => {
    const count = contributors.size;
    const trait = traits.get(traitId);
    if (!trait) return;
    const breakpoints = [...(trait.breakpoints || [])].sort((a, b) => a.min_units - b.min_units);
    const activeBreakpoint = breakpoints.filter(bp => count >= Number(bp.min_units)).at(-1);
    if (!activeBreakpoint) return;
    const isUnique = activeBreakpoint.style === 'unique' || trait.category === 'unique' || (trait.tags || []).some((tag) => String(tag).toLowerCase().includes('unique') || String(tag).includes('独特'));
    const styleIndex = isUnique ? 'unique' : (TRAIT_STYLE_INDEX[activeBreakpoint.style] || 1);
    const steps = [...new Set(breakpoints.map(bp => Number(bp.min_units)))];
    activatedTraits.push({
      trait, count, steps, current: Number(activeBreakpoint.min_units), styleIndex,
      tierRank: styleIndex === 'unique' ? 5 : styleIndex,
    });
  });
  activatedTraits.sort((a, b) => b.tierRank - a.tierRank || b.count - a.count || a.trait.name.localeCompare(b.trait.name, 'zh-CN'));

  if (!traitDoc) showLoadError(traitPanel, '羁绊资料加载失败');
  for (const { trait, count, styleIndex, steps, current } of activatedTraits) {
    const row = document.querySelector('#traitRow').content.firstElementChild.cloneNode(true);
    row.dataset.traitId = trait.id;
    row.querySelector('.trait-badge-frame').src = lineupTraitFrame(styleIndex);
    const icon = row.querySelector('.trait-badge-icon');
    const path = trait.image?.optimized_local_path || trait.image?.local_path;
    if (path) icon.src = asset(path);
    else icon.remove();
    row.querySelector('strong').textContent = trait.name;
    row.querySelector('.trait-count').textContent = count;
    const list = row.querySelector('small');
    if (steps.length === 1) {
      list.remove();
    } else {
      if (steps.length > 4) list.classList.add('many-steps');
      steps.forEach((step, index) => {
        if (index) list.append(steps.length > 4 ? ' ' : ' / ');
        const value = document.createElement(step === current ? 'b' : 'span');
        value.textContent = step;
        list.append(value);
      });
    }
    row.setAttribute('aria-label', `${trait.name}，${count} 名弈子${steps.length > 1 ? '，当前档位 ' + current : ''}`);
    row.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && !selectedTrait && !selectedUnit) highlightTrait(row);
    });
    row.addEventListener('pointerleave', () => highlightTrait(selectedTrait));
    row.addEventListener('click', () => {
      select({ trait: selectedTrait === row ? null : row });
      if (selectedTrait && board.getBoundingClientRect().top < 0) board.scrollIntoView({ block: 'nearest' });
    });
    traitPanel.append(row);
  }
  traitPanel.parentElement.hidden = !traitPanel.childElementCount;

  const unlockList = document.querySelector('#unlockList');
  const unlockTasks = new Map();

  function addUnlock(champion, piece, portrait) {
    const mark = document.createElement('img');
    mark.className = 'unlock-mark';
    mark.src = `${UI_ROOT}/unlock.png`;
    mark.alt = '';
    piece.button.append(mark);

    // Repeated board copies share one mission, including units mapped via the codebook.
    if (!unlockTasks.has(champion.id)) {
      const entry = document.querySelector('#unlockTask').content.firstElementChild.cloneNode(true);
      const row = entry.querySelector('button');
      const avatar = row.querySelector('.unlock-avatar');
      avatar.dataset.cost = champion.cost;
      row.style.setProperty('--unit-cost-color', costColor(champion.cost));
      avatar.firstElementChild.src = portrait.src;
      row.querySelector('strong').textContent = champion.name;
      const condition = row.querySelector('.unlock-condition');
      const level = row.querySelector('em');
      condition.id = `unlock-${unlockTasks.size}`;
      level.id = condition.id + '-level';
      renderUnlockCondition(condition, level, champion.availability);
      row.setAttribute('aria-label', `定位${champion.name}的站位`);
      row.setAttribute('aria-describedby', level.hidden ? condition.id : level.id + ' ' + condition.id);
      row.addEventListener('click', () => {
        select({ piece: selectedUnit?.task === row ? null : piece });
        if (selectedUnit && piece.button.getBoundingClientRect().top < 0) {
          board.scrollIntoView({ block: 'nearest' });
        }
      });
      unlockTasks.set(champion.id, row);
      unlockList.append(entry);
    }
    const task = unlockTasks.get(champion.id);
    piece.button.setAttribute('aria-describedby', task.getAttribute('aria-describedby'));
    piece.task = task;
  }

  for (let index = 0; index < board.children.length; index += 1) {
    const cell = board.children[index];
    const unit = units.get(index);
    const champion = unit?.champion;
    // Captured boards can contain a named summon outside the season's champion catalog.
    const fallbackPortrait = Number.isInteger(unit?.portrait_index) ? details.heroImages?.[unit.portrait_index] : null;
    if (champion || (unit?.name && fallbackPortrait)) {
      const unitName = champion?.name || unit.name;
      const wrap = document.createElement('button');
      wrap.type = 'button';
      wrap.className = 'formation-unit';
      wrap.style.setProperty('--unit-cost-color', costColor(champion ? champion.cost : 1));
      const portrait = document.createElement('span');
      portrait.className = 'formation-portrait';
      if (champion) portrait.dataset.cost = champion.cost;
      const portraitImage = document.createElement('img');
      portraitImage.src = champion ? asset(champion.images?.icon?.optimized_local_path || champion.images?.icon?.local_path) : fallbackPortrait;
      portraitImage.alt = unitName;
      const portraitCrop = document.createElement('span');
      portraitCrop.className = 'formation-portrait-crop';
      portraitCrop.append(portraitImage);
      portrait.append(portraitCrop);
      const name = document.createElement('span');
      name.className = 'formation-name';
      name.style.setProperty('--name-columns', Math.max(1, Math.ceil(Array.from(unitName).length / 2)));
      name.textContent = unitName;
      wrap.append(portrait, name);
      const stars = Math.min(4, Math.max(1, Math.floor(Number(unit.star)) || 1));
      const star = document.createElement('span');
      star.className = 'formation-star';
      star.setAttribute('role', 'img');
      star.setAttribute('aria-label', `${stars}星`);
      star.innerHTML = unitStarIcons(stars);
      portrait.append(star);
      const equipment = document.createElement('span');
      equipment.className = 'formation-items';
      const equipmentIds = unit.items?.length ? unit.items : (unit.source_item_ids || []);
      equipmentIds.slice(0, 3).forEach((id) => {
        const item = items.get(String(id));
        if (!item) return;
        const image = document.createElement('img');
        image.src = asset(item.image?.optimized_local_path || item.image?.local_path);
        image.alt = item.name;
        image.title = item.name;
        equipment.append(image);
      });
      const piece = {
        id: champion && String(champion.id), button: wrap, name: unitName, stars,
        items: Array.from(equipment.children, img => img.alt),
      };
      pieces.push(piece);
      if (champion?.availability?.type === 'unlock') addUnlock(champion, piece, portraitImage);
      const label = [unitName, `${stars}星`, ...piece.items].join(' · ');
      wrap.setAttribute('aria-label', `第${Math.floor(index / 7) + 1}行第${index % 7 + 1}列，${label}${piece.task ? '，需解锁' : ''}`);
      wrap.setAttribute('aria-pressed', 'false');
      wrap.addEventListener('click', () => select({ piece: selectedUnit === piece ? null : piece }));
      wrap.append(equipment);
      cell.replaceChildren(wrap);
    }
  }
  unlockList.parentElement.hidden = !unlockTasks.size;
  board.setAttribute('aria-label', `4 行 7 列阵容棋盘，${pieces.length} 名弈子`);
})().catch(error => {
  showLoadError(document.querySelector('#boardError'), error instanceof TypeError ? '阵容详情加载失败' : error.message);
}).finally(() => document.querySelector('#formationBoard').setAttribute('aria-busy', 'false'));

function showLoadError(target, message) {
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试';
  retry.addEventListener('click', () => location.reload());
  target.classList.add('load-error');
  target.replaceChildren(message, retry);
  target.hidden = false;
}

function groupTitleNames(heading, units, traits) {
  const title = heading.textContent;
  const names = [...units.values()].map(unit => unit.champion?.name)
    .concat([...traits.values()].map(trait => trait.name))
    .filter(name => name && title.includes(name)).sort((a, b) => b.length - a.length);
  if (!names.length) return;
  const parts = [];
  let start = 0;
  for (let i = 0; i < title.length;) {
    const name = names.find(value => title.startsWith(value, i));
    if (!name) { i += 1; continue; }
    const term = document.createElement('span');
    term.textContent = name;
    parts.push(title.slice(start, i), term);
    i += name.length;
    start = i;
  }
  heading.replaceChildren(...parts, title.slice(start));
}

function renderUnlockCondition(target, levelLabel, { description, rules }) {
  const mission = Array.isArray(rules) ? rules.find(rule => rule?.type === 'official_mission')?.params : null;
  const combat = String(mission?.task_tips || '').trim().match(/^(\d+级起)?[，\s]*在战斗中登场$/);
  // The level may be a separate clause before or after the actual mission.
  const text = String(description || mission?.description || '').trim()
    .replace(/^Lv\s*(\d+)\s*\+\s*/i, '$1级起;')
    .replace(/^达到(\d+)级后，/, '$1级起;')
    .replace(/^(\d+级起)(?:[，\s]+|(?=在战斗中登场))/, '$1;');
  const parts = new Set(text.split(/[;；]/).map(part => part.trim()).filter(Boolean));
  if (!parts.size) {
    target.textContent = '解锁条件暂未收录';
    return;
  }
  const level = [...parts].find(part => /^(需求达到\d+级|\d+级起)$/.test(part)) || combat?.[1];
  if (level) {
    parts.delete(level);
    levelLabel.textContent = level.replace(/需求达到(\d+)级/, '$1级起');
    levelLabel.hidden = false;
  }
  const prefix = combat && parts.size && !text.includes('战斗中登场') ? '在战斗中登场' : '';
  const body = (prefix + [...parts].join('\n')).replace(/^在战斗中登场[：:]\s*(?=\d+个)/, '在战斗中登场');
  // Keep punctuation with the preceding term. Use text nodes for season-provided content.
  const tokens = body.split(/(【[^】]+】[、，。；！？]?|\d+(?:\.\d+)?(?:星|级|秒|次|件|个|名|金币|层|%)[、，。；！？]?)/);
  tokens.forEach((value, index) => {
    if (index % 2 === 0) return target.append(value);
    const term = document.createElement(value.startsWith('【') ? 'span' : 'b');
    term.textContent = value;
    target.append(term);
  });
}
