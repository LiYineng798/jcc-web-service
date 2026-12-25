(async () => {
  const root = document.querySelector('#liveCompDetail');
  const board = document.querySelector('#formationBoard');
  const traitPanel = document.querySelector('#traitPanel');
  const meta = document.querySelector('#detailSeason');
  const seasonId = root.dataset.seasonId;
  const liveCompId = root.dataset.liveCompId;
  const response = await fetch(`/api/live-comps/${encodeURIComponent(liveCompId)}/details?season=${encodeURIComponent(seasonId)}`);
  if (!response.ok) throw new Error('阵容详情加载失败');
  const details = await response.json();
  const librarySeason = details.season_data_id || details.season_id;
  const catalog = await fetch('/api/season-catalog?surface=library').then((value) => value.json());
  const season = (catalog.seasons || []).find((item) => item.season_id === librarySeason);
  if (!season) throw new Error('当前阵容的赛季资料不可用');
  const stamp = encodeURIComponent(season.version_id || '0');
  const dataRoot = season.data_root || `/static/season-data/${encodeURIComponent(librarySeason)}`;
  const assetRoot = season.asset_root || `/static/season-data/${encodeURIComponent(librarySeason)}`;
  const [championDoc, itemDoc, traitDoc, codebook] = await Promise.all([
    fetch(`${dataRoot}/champions.json?v=${stamp}`).then((value) => value.json()),
    fetch(`${dataRoot}/items.json?v=${stamp}`).then((value) => value.json()),
    fetch(`${dataRoot}/traits.json?v=${stamp}`).then((value) => value.json()),
    fetch(`${dataRoot}/tft-codebook.json?v=${stamp}`).then((value) => value.ok ? value.json() : ({ source_ids: {} })),
  ]);
  const champions = new Map((championDoc.champions || []).map((item) => [String(item.id), item]));
  const traits = new Map((traitDoc.traits || []).map((item) => [String(item.id), item]));
  const items = new Map();
  (itemDoc.items || []).forEach((item) => {
    Object.values(item.source_ids || {}).forEach((sourceId) => {
      if (sourceId !== null && sourceId !== undefined && String(sourceId) !== '0') items.set(String(sourceId), item);
    });
  });
  (itemDoc.items || []).forEach((item) => items.set(String(item.id), item));
  const units = new Map((details.units || []).map((unit) => [Number(unit.position), unit]));
  const asset = (path) => path ? `${assetRoot}/${path}?v=${stamp}` : '';

  const COST_COLORS = {
    1: 'rgb(175, 175, 175)',
    2: 'rgb(28, 195, 152)',
    3: 'rgb(7, 165, 241)',
    4: 'rgb(213, 105, 230)',
    5: 'rgb(255, 183, 1)',
    6: 'rgb(255, 183, 1)',
    7: 'rgb(255, 183, 1)',
  };

  // Calculate trait counts
  const traitContributors = new Map();
  const addContributor = (traitId, championId) => {
    const key = String(traitId);
    if (!traitContributors.has(key)) traitContributors.set(key, new Set());
    traitContributors.get(key).add(String(championId));
  };
  units.forEach((unit) => {
    const championId = unit.champion_id || codebook.source_ids?.[String(unit.source_champion_id)];
    const champion = championId ? champions.get(String(championId)) : null;
    if (!champion) return;
    (champion.trait_ids || []).forEach((traitId) => addContributor(traitId, championId));
    const equipmentIds = unit.items?.length ? unit.items : (unit.source_item_ids || []);
    equipmentIds.forEach((itemId) => {
      const item = items.get(String(itemId));
      const grantedTraitId = item?.extensions?.trait_id || item?.extensions?.fetter_id;
      if (grantedTraitId && traits.has(String(grantedTraitId))) addContributor(grantedTraitId, championId);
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

  // Render traits panel
  const TRAIT_STYLE_COLORS = { 0: '#667080', 1: '#b66e3d', 2: '#aab3bd', 3: '#d7a934', 4: '#7fd2e8', unique: '#d7a934' };
  const TRAIT_STYLE_INDEX = { bronze: 1, silver: 2, gold: 3, chromatic: 4, prismatic: 4, unique: 'unique' };
  const activatedTraits = [];
  traitContributors.forEach((contributors, traitId) => {
    const count = contributors.size;
    const trait = traits.get(traitId);
    if (!trait) return;
    const activeBreakpoint = (trait.breakpoints || []).filter((bp) => count >= Number(bp.min_units)).at(-1);
    if (!activeBreakpoint) return;
    const isUnique = activeBreakpoint.style === 'unique' || trait.category === 'unique' || (trait.tags || []).some((tag) => String(tag).toLowerCase().includes('unique') || String(tag).includes('独特'));
    const styleIndex = isUnique ? 'unique' : (TRAIT_STYLE_INDEX[activeBreakpoint.style] || 1);
    activatedTraits.push({ trait, count, styleIndex, tierRank: styleIndex === 'unique' ? 5 : Number(styleIndex) || 1 });
  });
  activatedTraits.sort((a, b) => b.tierRank - a.tierRank || b.count - a.count || a.trait.name.localeCompare(b.trait.name, 'zh-CN'));

  if (traitPanel && activatedTraits.length > 0) {
    traitPanel.parentElement.hidden = false;
    traitPanel.innerHTML = activatedTraits.map(({ trait, count, styleIndex }) => {
      const breakpointText = [...new Set((trait.breakpoints || []).map(bp => Number(bp.min_units)))].sort((a, b) => a - b).join(' / ');
      const background = lineupTraitFrame(styleIndex);
      const iconPath = trait.image?.optimized_local_path || trait.image?.local_path;
      return `<div class="trait-row" style="--trait-color:${TRAIT_STYLE_COLORS[styleIndex]}">
        <span class="trait-badge"><img class="trait-badge-frame" src="${background}" alt="" />${iconPath ? `<img class="trait-badge-icon" src="${asset(iconPath)}" alt="" />` : ''}</span>
        <span class="trait-copy"><strong>${trait.name}</strong><small>${breakpointText}</small></span>
        <span class="trait-count">${count}</span>
      </div>`;
    }).join('');
  }

  board.addEventListener('error', restoreCostBorder, true);
  const unitDetail = document.querySelector('#unitDetail');
  let selectedUnit;
  for (let index = 0; index < 28; index += 1) {
    const cell = document.createElement('div');
    cell.className = 'formation-cell';
    const floor = document.createElement('span');
    floor.className = 'formation-floor';
    cell.append(floor);
    const unit = units.get(index);
    const championId = unit ? (unit.champion_id || codebook.source_ids?.[String(unit.source_champion_id)]) : null;
    const champion = championId ? champions.get(String(championId)) : null;
    // Captured boards can contain a named summon outside the season's champion catalog.
    const fallbackPortrait = Number.isInteger(unit?.portrait_index) ? details.heroImages?.[unit.portrait_index] : null;
    if (champion || (unit?.name && fallbackPortrait)) {
      const unitName = champion?.name || unit.name;
      const wrap = document.createElement('button');
      wrap.type = 'button';
      wrap.className = 'formation-unit';
      wrap.style.setProperty('--unit-cost-color', champion ? COST_COLORS[champion.cost] || COST_COLORS[5] : COST_COLORS[1]);
      const portrait = document.createElement('span');
      portrait.className = 'formation-portrait';
      const portraitImage = document.createElement('img');
      portraitImage.src = champion ? asset(champion.images?.icon?.optimized_local_path || champion.images?.icon?.local_path) : fallbackPortrait;
      portraitImage.alt = unitName;
      const portraitCrop = document.createElement('span');
      portraitCrop.className = 'formation-portrait-crop';
      portraitCrop.append(portraitImage);
      portrait.insertAdjacentHTML('beforeend', unitCostFrame(champion?.cost));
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
      const label = [unitName, `${stars}星`, ...Array.from(equipment.children, img => img.alt)].join(' · ');
      wrap.setAttribute('aria-label', `第${Math.floor(index / 7) + 1}行第${index % 7 + 1}列，${label}`);
      wrap.setAttribute('aria-pressed', 'false');
      wrap.addEventListener('click', () => {
        selectedUnit?.setAttribute('aria-pressed', 'false');
        selectedUnit = selectedUnit === wrap ? null : wrap;
        wrap.setAttribute('aria-pressed', String(selectedUnit === wrap));
        unitDetail.textContent = selectedUnit ? label : '';
      });
      wrap.append(equipment);
      cell.append(wrap);
    }
    board.append(cell);
  }
  meta.textContent = `${season.display_name} · ${details.units.length} 名弈子`;
})().catch((error) => { document.querySelector('#detailSeason').textContent = error.message; });
