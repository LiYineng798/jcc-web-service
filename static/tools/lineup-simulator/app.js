const DATA_ROOT = "/static/season-data";
const PREVIEW_RELEASE = new URLSearchParams(location.search).get("preview_release");
const DATA_VERSION = document.querySelector("#simulatorRoot")?.dataset.seasonDataVersion || "0";
const CREATOR_SEASON = document.querySelector("#simulatorRoot")?.dataset.creatorSeason || "";
// The deck library embeds the creator editor without browser storage: the parent page
// owns the deck's formation, so neither creator nor simulator drafts are read or replaced.
const DECK_MODE = Boolean(CREATOR_SEASON) && new URLSearchParams(location.search).get("deck") === "1";
const UI_ROOT = "/static/tools/lineup-simulator/ui";
const STORAGE_PREFIX = PREVIEW_RELEASE ? `jcc-simulator-preview:${PREVIEW_RELEASE}:` : CREATOR_SEASON ? "jcc-orange-formation-v1:" : "jcc-simulator-v2:";
function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
const MAX_HISTORY = 40;
const MAX_POPULATION = 28;
const MAX_EXPORT_TRAITS = 8;
const MAX_POSTER_TRAITS = 9;
const MAX_SELECTED_AUGMENTS = 6;
const POSTER_WIDTH = 1200;
const POSTER_HEIGHT = 1600;
const POSTER_DEFAULT_TITLE = "我的阵容";
const FORMATION_CODE_PREFIX = "JCC2-";
const FORMATION_SLOT_BYTES = 8;
const FORMATION_HEADER_BYTES = 9;
const FORMATION_CHECKSUM_BYTES = 4;
const FORMATION_TOTAL_BYTES = FORMATION_HEADER_BYTES + (28 * FORMATION_SLOT_BYTES) + FORMATION_CHECKSUM_BYTES;
const FORMATION_PAYLOAD_LENGTH = (FORMATION_TOTAL_BYTES / 3) * 4;
const FORMATION_CODE_LENGTH = FORMATION_CODE_PREFIX.length + FORMATION_PAYLOAD_LENGTH;
const FORMATION_FLAG_SHOW_NAMES = 1;
const STAT_MARKERS = {
  AD: ["ad", "ad", "物理加成", "AD"], 物理加成: ["ad", "ad", "物理加成", "AD"], 攻击力: ["ad", "ad", "物理加成", "AD"],
  AP: ["ap", "ap", "法术加成", "AP"], 法术加成: ["ap", "ap", "法术加成", "AP"], 法强: ["ap", "ap", "法术加成", "AP"],
  AS: ["attack-speed", "as", "攻击速度", "AS"], 攻击速度: ["attack-speed", "as", "攻击速度", "AS"], 攻速: ["attack-speed", "as", "攻击速度", "AS"],
  HP: ["health", "hp", "生命值", "HP"], 生命上限: ["health", "hp", "生命值", "HP"], 最大生命值: ["health", "hp", "生命值", "HP"],
  MR: ["magic-resist", "mr", "魔法抗性", "MR"], 魔法抗性: ["magic-resist", "mr", "魔法抗性", "MR"], 魔抗: ["magic-resist", "mr", "魔法抗性", "MR"],
  护甲: ["armor", "armor", "护甲", "AR"], ARMOR: ["armor", "armor", "护甲", "AR"], 攻击范围: ["range", "range", "攻击范围", "RNG"], RANGE: ["range", "range", "攻击范围", "RNG"], 射程: ["range", "range", "攻击范围", "RNG"],
  暴击率: ["crit", "crit", "暴击率", "CRIT"], 暴击几率: ["crit", "crit", "暴击率", "CRIT"], CRIT: ["crit", "crit", "暴击率", "CRIT"], 暴击伤害: ["crit-multiplier", "critmult", "暴击伤害", "CRIT"], 暴击倍率: ["crit-multiplier", "critmult", "暴击伤害", "CRIT"],
  法力值: ["mana", "mana", "法力值", "MP"], MANA: ["mana", "mana", "法力值", "MP"], MP: ["mana", "mana", "法力值", "MP"], 法力回复: ["mana-regen", "manaregen", "法力回复", "MP"], 全能吸血: ["omnivamp", "sv", "全能吸血", "吸"], OMNIVAMP: ["omnivamp", "sv", "全能吸血", "吸"],
  伤害加成: ["damage-amplification", "da", "伤害增幅", "增伤"], AMP: ["damage-amplification", "da", "伤害增幅", "增伤"], DA: ["damage-amplification", "da", "伤害增幅", "增伤"],
  伤害增幅: ["damage-amplification", "da", "伤害增幅", "增伤"], 木灵加成: ["amp", "amp", "木灵加成", "木灵"],
  DR: ["damage-reduction", "dr", "伤害减免", "减伤"], 伤害减免: ["damage-reduction", "dr", "伤害减免", "减伤"],
  技能暴击: ["skill-crit", "crit", "技能暴击", "CRIT"],
  灵魂: ["soul", "soul", "灵魂", "魂"], SOUL: ["soul", "soul", "灵魂", "魂"],
  银蛇币: ["serpent", "serpent", "银蛇币", "币"], SERPENT: ["serpent", "serpent", "银蛇币", "币"],
  太阳碎片: ["ixtal", "ixtal.svg", "太阳碎片", "碎片"], IXTAL: ["ixtal", "ixtal.svg", "太阳碎片", "碎片"],
};
const STAT_MARKER_RE = new RegExp(`\\(?【(${Object.keys(STAT_MARKERS).filter((key) => key !== "木灵加成").join("|")})】\\)?|\\(\\)`, "g");
const STAT_ICON_OVERRIDES = {
  critical_strike_damage: "critmult",
  mana_regeneration: "manaregen",
  omnivamp: "sv",
  damage_amplification: "da",
  damage_reduction: "dr",
};
const ITEM_CATEGORIES = [
  { id: "normal", label: "普通", source: ["completed"] },
  { id: "component", label: "散件", source: ["component"] },
  { id: "emblem", label: "纹章", source: ["emblem"] },
  { id: "artifact", label: "神器", source: ["artifact"] },
  { id: "radiant", label: "光明", source: ["radiant"] },
  { id: "support", label: "辅助", source: ["support"] },
  { id: "consumable", label: "消耗", source: ["consumable"] },
  { id: "other", label: "其他", source: ["other"] },
];
const AUGMENT_TIER_LABELS = {
  silver: "白银",
  gold: "黄金",
  prismatic: "棱彩",
  hero: "英雄强化",
  special: "特殊强化",
};
const AUGMENT_STAGE_ORDER = ["2-1", "3-2", "4-2"];
const AUGMENT_CATEGORY_ORDER = ["economy", "combat", "equipment", "trait", "exclusive", "other"];

function availableItemCategories() {
  const populated = new Set(state.items.map((item) => item.category));
  return ITEM_CATEGORIES.filter((category) => category.source.some((source) => populated.has(source)));
}
const TRAIT_STYLE_INDEX = { bronze: 1, silver: 2, gold: 3, prismatic: 4 };
const TRAIT_STYLE_COLORS = {
  0: "#667080",
  1: "#b66e3d",
  2: "#aab3bd",
  3: "#d7a934",
  4: "#7fd2e8",
  unique: "#d7a934",
};

const elements = {
  root: document.querySelector("#simulatorRoot"),
  seasonSwitcher: document.querySelector("#seasonSwitcher"),
  seasonMeta: document.querySelector("#seasonMeta"),
  board: document.querySelector("#boardGrid"),
  unitCount: document.querySelector("#unitCount"),
  totalCost: document.querySelector("#totalCost"),
  boardStatus: document.querySelector("#boardStatus"),
  boardSettings: document.querySelector("#boardSettings"),
  boardSettingsLabel: document.querySelector("#boardSettingsLabel"),
  boardOptions: document.querySelector("#boardOptions"),
  touchActions: document.querySelector("#touchActions"),
  activeTraitCount: document.querySelector("#activeTraitCount"),
  traitSummary: document.querySelector("#traitSummary"),
  componentSummary: document.querySelector("#componentSummary"),
  selectedHelp: document.querySelector("#selectedHelp"),
  itemTabs: document.querySelector("#itemTabs"),
  itemSearch: document.querySelector("#itemSearch"),
  itemGrid: document.querySelector("#itemGrid"),
  heroSearch: document.querySelector("#heroSearch"),
  costFilters: document.querySelector("#costFilters"),
  traitFilterPicker: document.querySelector("#traitFilterPicker"),
  traitFilterButton: document.querySelector("#traitFilterButton"),
  traitFilterIcon: document.querySelector("#traitFilterIcon"),
  traitFilterLabel: document.querySelector("#traitFilterLabel"),
  traitFilterMenu: document.querySelector("#traitFilterMenu"),
  traitFilterClear: document.querySelector("#traitFilterClear"),
  heroGroups: document.querySelector("#heroGroups"),
  libraryModeTabs: Array.from(document.querySelectorAll("[data-library-mode]")),
  championLibraryTab: document.querySelector("#championLibraryTab"),
  augmentLibraryTab: document.querySelector("#augmentLibraryTab"),
  championLibraryControls: document.querySelector("#championLibraryControls"),
  augmentLibraryControls: document.querySelector("#augmentLibraryControls"),
  augmentSearch: document.querySelector("#augmentSearch"),
  augmentTierFilters: document.querySelector("#augmentTierFilters"),
  augmentStageFilters: document.querySelector("#augmentStageFilters"),
  augmentCategoryFilters: document.querySelector("#augmentCategoryFilters"),
  augmentGroups: document.querySelector("#augmentGroups"),
  selectedAugmentsPanel: document.querySelector("#selectedAugmentsPanel"),
  selectedAugmentCount: document.querySelector("#selectedAugmentCount"),
  selectedAugmentList: document.querySelector("#selectedAugmentList"),
  showNames: document.querySelector("#showNamesToggle"),
  hoverDetails: document.querySelector("#hoverDetailsToggle"),
  undo: document.querySelector("#undoButton"),
  redo: document.querySelector("#redoButton"),
  reset: document.querySelector("#resetButton"),
  exportImage: document.querySelector("#exportImageButton"),
  exportPoster: document.querySelector("#exportPosterButton"),
  share: document.querySelector("#shareButton"),
  import: document.querySelector("#importButton"),
  export: document.querySelector("#exportButton"),
  boardCapture: document.querySelector("#boardCapture"),
  popover: document.querySelector("#detailPopover"),
  dialog: document.querySelector("#codeDialog"),
  dialogTitle: document.querySelector("#codeDialogTitle"),
  dialogHint: document.querySelector("#codeDialogHint"),
  code: document.querySelector("#formationCode"),
  confirmCode: document.querySelector("#confirmCodeButton"),
  exportImageDialog: document.querySelector("#exportImageDialog"),
  exportIncludeTraits: document.querySelector("#exportIncludeTraits"),
  exportTransparentBackground: document.querySelector("#exportTransparentBackground"),
  confirmExportImage: document.querySelector("#confirmExportImageButton"),
  posterExportDialog: document.querySelector("#posterExportDialog"),
  posterTitle: document.querySelector("#posterTitle"),
  posterTitleCount: document.querySelector("#posterTitleCount"),
  posterChampionPicker: document.querySelector("#posterChampionPicker"),
  posterPreview: document.querySelector("#posterPreview"),
  confirmExportPoster: document.querySelector("#confirmExportPosterButton"),
  posterLastResult: document.querySelector("#posterLastResultButton"),
  posterLastResultMeta: document.querySelector("#posterLastResultMeta"),
  posterResultDialog: document.querySelector("#posterResultDialog"),
  posterResultImage: document.querySelector("#posterResultImage"),
  posterResultStatus: document.querySelector("#posterResultStatus"),
  posterResultTip: document.querySelector("#posterResultTip"),
  posterResultFilename: document.querySelector("#posterResultFilename"),
  posterResultSize: document.querySelector("#posterResultSize"),
  posterShare: document.querySelector("#posterShareButton"),
  posterDownload: document.querySelector("#posterDownloadLink"),
  posterOpen: document.querySelector("#posterOpenLink"),
  posterBackToEdit: document.querySelector("#posterBackToEditButton"),
  exportProgress: document.querySelector("#exportProgress"),
  exportProgressTitle: document.querySelector("#exportProgressTitle"),
  exportProgressStage: document.querySelector("#exportProgressStage"),
  exportProgressBar: document.querySelector("#exportProgressBar"),
};

const state = {
  catalog: [],
  defaultSeasonId: "",
  season: null,
  champions: [],
  boardUnits: [],
  traits: [],
  items: [],
  augments: [],
  championById: new Map(),
  traitById: new Map(),
  itemById: new Map(),
  augmentById: new Map(),
  board: Array(28).fill(null),
  selectedItemId: null,
  selectedAugmentIds: [],
  libraryMode: "champions",
  itemCategory: "normal",
  heroSearch: "",
  itemSearch: "",
  augmentSearch: "",
  augmentTier: "all",
  augmentStage: "all",
  augmentCategory: "all",
  costFilter: "all",
  traitFilters: new Set(),
  showNames: true,
  hoverDetails: true,
  history: [],
  historyIndex: -1,
  dragging: null,
  dialogMode: "import",
  posterChampionId: null,
  posterResult: null,
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character]);
}

function seasonAsset(path) {
  if (!path || !state.season) return "";
  return `${state.season.asset_root || `${DATA_ROOT}/${encodeURIComponent(state.season.season_id)}`}/${path}?v=${encodeURIComponent(state.season.version_id)}`;
}

function compareSeasons(a, b) {
  const statusScore = (season) => season.status === "active" ? 2 : season.status === "draft" ? 1 : 0;
  return statusScore(b) - statusScore(a)
    || String(b.effective_at || "").localeCompare(String(a.effective_at || ""))
    || String(b.game_version || "").localeCompare(String(a.game_version || ""), undefined, { numeric: true });
}

function normalizeText(value) {
  return String(value || "").trim().toLocaleLowerCase("zh-CN");
}

function traitChoiceNames(raw, traitByName = null) {
  if (raw.extensions?.simulator?.choice_trait_ids) {
    return raw.extensions.simulator.choice_trait_ids.map((id) => traitByName?.get(String(id))?.name).filter(Boolean);
  }
  const traitText = (raw.trait_ids || [])
    .map((traitId) => traitByName?.get(String(traitId)))
    .map((trait) => trait?.description || "")
    .filter(Boolean);
  const text = [...(raw.skills || []).map((skill) => skill?.description || ""), ...traitText].join(" ");
  const names = [];
  for (const match of text.matchAll(/从([^。]{0,120})中选择/g)) {
    const choices = [...match[1].matchAll(/【([^】]+)】/g)].map((item) => item[1].trim()).filter(Boolean);
    if (choices.length >= 2) names.push(...choices);
  }
  return [...new Set(names)];
}

function expandChampionTraitChoices(raw, traitByName) {
  const base = normalizeChampion(raw, traitByName);
  const choices = traitChoiceNames(raw, traitByName)
    .map((name) => traitByName.get(name))
    .filter(Boolean);
  if (choices.length < 2) return [base];
  return choices.map((trait, index) => ({
    ...base,
    id: index === 0 ? base.id : `${base.id}~choice-${trait.id}`,
    name: `${base.name} · ${trait.name}`,
    aliases: [...base.aliases, base.name],
    traitIds: [...new Set([...base.traitIds, trait.id])],
    choiceTraitId: trait.id,
    choiceTraitName: trait.name,
    baseChampionId: base.id,
    boardName: base.name,
    uniqueChoice: raw.extensions?.simulator?.unique_choice === true,
  }));
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function populationRules(simulator, defaultSlots = 1) {
  // A known zero and an unknown contribution have the same minimum but different precision.
  if (simulator?.population_unverified === true) return { unitSlots: 0, populationUnverified: true };
  const slots = simulator?.unit_slots;
  return {
    unitSlots: Number.isInteger(slots) && slots >= 0 && slots <= MAX_POPULATION ? slots : defaultSlots,
    populationUnverified: false,
  };
}

function simulatorChampionRules(raw, traitsByName) {
  const traitDescriptions = (raw.trait_ids || [])
    .map((traitId) => traitsByName.get(String(traitId))?.description || "")
    .filter(Boolean);
  const championName = escapeRegExp(raw.name);
  const slotPattern = new RegExp(`【${championName}】\\s*占用\\s*(\\d+)\\s*个(?:弈子|队伍)栏位`);
  const slotMatch = traitDescriptions.map((description) => description.match(slotPattern)).find(Boolean);
  const traitContributions = [];
  traitDescriptions.forEach((description) => {
    for (const match of description.matchAll(/提供\s*[+＋]\s*(\d+)\s*【([^】]+)】(?:特质|羁绊|职业)/g)) {
      const trait = traitsByName.get(match[2]);
      if (trait) traitContributions.push({ traitId: trait.id, count: Number(match[1]) });
    }
  });
  return {
    ...populationRules(raw.extensions?.simulator, Math.max(1, Number(slotMatch?.[1]) || 1)),
    traitContributions,
  };
}

function normalizeChampion(raw, traitsByName) {
  const simulatorRules = simulatorChampionRules(raw, traitsByName);
  return {
    id: String(raw.id),
    name: raw.name || "未知弈子",
    aliases: raw.aliases || [],
    cost: Number(raw.cost) || 0,
    traitIds: (raw.trait_ids || []).map(String),
    availability: raw.availability || { type: "shop", description: null, rules: [] },
    icon: seasonAsset(raw.images?.icon?.optimized_local_path || raw.images?.icon?.local_path),
    posterIcon: seasonAsset(raw.images?.icon?.local_path || raw.images?.icon?.optimized_local_path),
    splash: seasonAsset(raw.images?.splash?.local_path || raw.images?.icon?.local_path),
    skill: raw.skills?.[0] || null,
    role: typeof raw.role === "string" ? raw.role : "",
    statsByStar: raw.stats_by_star || {},
    guestTraitIds: (raw.extensions?.simulator?.guest_trait_ids || []).map(String).filter(id => traitsByName.has(id)),
    stats: raw.stats_by_star?.["1"] || {},
    attackRange: Number(raw.stats_by_star?.["1"]?.attack_range || 0),
    unitSlots: simulatorRules.unitSlots,
    populationUnverified: simulatorRules.populationUnverified,
    traitContributions: simulatorRules.traitContributions,
    positionForm: raw.extensions?.position_form || null,
    tftCode: String(raw.tft_code || raw.tftCode || ""),
    isBoardUnit: false,
    canEquip: true,
  };
}

function parseCompositeActivation(text) {
  const match = String(text || "").match(/登场\s*(\d+)\s*个【([^】]+)】和\s*(\d+)\s*个【([^】]+)】弈子以激活/);
  if (!match) return [];
  return [{
    source: [{ name: match[2], min: Number(match[1]) }, { name: match[4], min: Number(match[3]) }],
  }];
}

function fallbackRichTextTokens(text) {
  const value = String(text || "");
  const tokens = [];
  let cursor = 0;
  for (const match of value.matchAll(STAT_MARKER_RE)) {
    const woodSpiritPlaceholder = !match[1]
      && value.includes("木灵加成")
      && match.index > 0
      && /[0-9%]/.test(value[match.index - 1]);
    if (!match[1] && !woodSpiritPlaceholder) continue;
    const markerStart = woodSpiritPlaceholder ? match.index + 1 : match.index;
    const markerEnd = woodSpiritPlaceholder ? markerStart : match.index + match[0].length;
    if (markerStart > cursor) tokens.push({ type: "text", value: value.slice(cursor, markerStart) });
    const sourceLabel = woodSpiritPlaceholder ? "木灵加成" : match[1];
    const [kind, icon, label, fallback] = STAT_MARKERS[sourceLabel];
    tokens.push({ type: "stat", kind, icon, label, fallback, source_label: sourceLabel });
    cursor = markerEnd;
  }
  if (cursor < value.length) tokens.push({ type: "text", value: value.slice(cursor) });
  return tokens;
}

function richTextHtml(text, importedTokens = null) {
  const tokens = Array.isArray(importedTokens) && importedTokens.some((token) => token.type === "stat")
    ? importedTokens
    : fallbackRichTextTokens(text);
  const prose = value => escapeHtml(value).replace(/ {2,}/g, "\n");
  if (!tokens.some((token) => token.type === "stat")) return prose(text);
  return tokens.map((token) => {
    if (token.type === "text") return prose(token.value);
    const label = token.label || token.source_label || token.stat || "属性加成";
    const kind = token.kind || String(token.stat || "stat").replaceAll("_", "-");
    const iconName = STAT_ICON_OVERRIDES[token.stat] || token.icon;
    const iconFilename = iconName && (/\.[a-z0-9]+$/i.test(iconName) ? iconName : `${iconName}.png`);
    const content = iconFilename
      ? `<img src="/static/season-stats/${encodeURIComponent(iconFilename)}" alt="" aria-hidden="true" />`
      : `<span aria-hidden="true">${escapeHtml(token.fallback || token.source_label || label)}</span>`;
    return `<span class="scale-chip scale-chip-${escapeHtml(kind)}" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${content}</span>`;
  }).join("");
}

function normalizeBoardUnit(raw) {
  const contributionTraitIds = (raw.contribution_trait_ids || []).map(String);
  const relatedTraitIds = (raw.trait_ids || []).map(String);
  const simulator = raw.extensions?.simulator || {};
  return {
    id: String(raw.id),
    name: raw.name || "未知棋盘对象",
    aliases: raw.aliases || [],
    cost: 0,
    traitIds: contributionTraitIds,
    boardUnitTraitIds: [...new Set([...relatedTraitIds, ...contributionTraitIds])],
    availability: { type: "trait_object", description: null, rules: raw.placement_rules || [] },
    placementRules: raw.placement_rules || [],
    icon: seasonAsset(raw.image?.optimized_local_path || raw.image?.local_path),
    posterIcon: seasonAsset(raw.image?.local_path || raw.image?.optimized_local_path),
    splash: seasonAsset(raw.image?.local_path || raw.image?.optimized_local_path),
    skill: raw.skill || null,
    stats: raw.stats || {},
    isBoardUnit: true,
    canEquip: raw.can_equip === true,
    ...populationRules(simulator),
    copyItemsFrom: simulator.copy_items_from || null,
    autoPlace: simulator.auto_place === true,
    adjacent: simulator.adjacent === true,
    variants: (simulator.variants || []).map(variant => ({
      id: String(variant.id), name: variant.name, icon: seasonAsset(variant.image.local_path),
    })),
  };
}

function normalizeTrait(raw) {
  const activationRules = parseCompositeActivation(raw.description).filter((rule) => (
    rule.source.every((source) => source.name !== raw.name)
  ));
  if (!activationRules.length && raw.name === "日月双蚀") {
    activationRules.push({
      source: [{ name: "日蚀骑士", min: 3 }, { name: "月蚀骑士", min: 3 }],
    });
  }
  return {
    id: String(raw.id),
    name: raw.name || "未知羁绊",
    category: raw.category || "other",
    description: raw.description || "",
    descriptionTokens: raw.description_tokens || null,
    breakpoints: [...(raw.breakpoints || [])].sort((a, b) => Number(a.min_units) - Number(b.min_units)),
    icon: seasonAsset(raw.image?.optimized_local_path || raw.image?.local_path),
    tags: raw.tags || [],
    activationRules,
    counting: {...(raw.extensions?.simulator || {}), sides: (raw.extensions?.simulator?.sides || []).filter(side => side === "A" || side === "B")},
  };
}

function normalizeItem(raw) {
  const rawGrantedTraitId = raw.category === "emblem"
    ? raw.extensions?.trait_id ?? raw.extensions?.fetter_id
    : null;
  return {
    id: String(raw.id),
    name: raw.name || "未知装备",
    category: raw.category || "other",
    description: raw.description || "",
    descriptionTokens: raw.description_tokens || null,
    stats: raw.stats?.raw || "",
    statValues: Array.isArray(raw.stats?.values) ? raw.stats.values : [],
    effects: raw.effects || [],
    unique: Boolean(raw.unique),
    recipe: raw.recipe || { type: "none", component_ids: [] },
    grantedTraitId: rawGrantedTraitId == null || rawGrantedTraitId === "" ? null : String(rawGrantedTraitId),
    icon: seasonAsset(raw.image?.optimized_local_path || raw.image?.local_path),
  };
}

function normalizeAugment(raw) {
  return {
    id: String(raw.id),
    name: raw.name || "未知强化符文",
    description: raw.description || "",
    descriptionTokens: raw.description_tokens || null,
    tier: raw.tier || "other",
    tierLabel: raw.tier_label || AUGMENT_TIER_LABELS[raw.tier] || "强化符文",
    tierOrder: Number(raw.tier_order) || 99,
    augmentType: raw.augment_type || "standard",
    category: raw.category || "other",
    categoryLabel: raw.category_label || "其他",
    appearanceStages: raw.appearance_stages || [],
    stageDataStatus: raw.extensions?.appearance_stage_evidence?.status || "unavailable",
    icon: seasonAsset(raw.image?.optimized_local_path || raw.image?.local_path),
    posterIcon: seasonAsset(raw.image?.local_path || raw.image?.optimized_local_path),
  };
}

async function fetchJson(path) {
  const response = await fetch(path, {
    cache: "no-cache",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`资料加载失败 (${response.status})`);
  return response.json();
}

async function loadCatalog() {
  await refreshCatalog();
  renderSeasonSwitcher();
  const hashPayload = readHashPayload();
  const requestedId = new URLSearchParams(location.search).get("season_id");
  const persistedId = readPreference(`${STORAGE_PREFIX}season`);
  const initial = state.catalog.find((season) => season.season_id === hashPayload?.season)
    || state.catalog.find((season) => season.season_id === requestedId)
    || state.catalog.find((season) => season.season_id === persistedId)
    || state.catalog.find((season) => season.season_id === state.defaultSeasonId)
    || state.catalog.find((season) => season.status === "active")
    || state.catalog[0];
  if (!initial) throw new Error("资料库中没有可用赛季");
  await loadSeason(initial.season_id, hashPayload);
}

async function refreshCatalog() {
  const catalog = await fetchJson(`/api/season-catalog?surface=${CREATOR_SEASON ? "creator" : "simulator"}&v=${encodeURIComponent(DATA_VERSION)}${PREVIEW_RELEASE ? `&preview_release=${encodeURIComponent(PREVIEW_RELEASE)}` : ""}`);
  state.catalog = [...(catalog.seasons || [])].sort((a, b) => Number(a.order || 999) - Number(b.order || 999));
  if (CREATOR_SEASON) state.catalog = state.catalog.filter((season) => season.season_id === CREATOR_SEASON);
  state.defaultSeasonId = catalog.default_season_id || '';
}

async function loadSeason(seasonId, importedPayload = null) {
  const season = state.catalog.find((item) => item.season_id === seasonId);
  if (!season) throw new Error("赛季不存在");
  state.season = season;
  state.selectedItemId = null;
  state.traitFilters.clear();
  state.heroSearch = "";
  state.itemSearch = "";
  state.costFilter = "all";
  state.itemCategory = "normal";
  state.libraryMode = "champions";
  state.augmentSearch = "";
  state.augmentTier = "all";
  state.augmentStage = "all";
  state.augmentCategory = "all";
  elements.heroSearch.value = "";
  elements.itemSearch.value = "";
  elements.augmentSearch.value = "";
  setLoading(true);
  try {
    const stamp = encodeURIComponent(`${season.version_id}-${DATA_VERSION}`);
    const seasonDataRoot = season.data_root || `${DATA_ROOT}/${encodeURIComponent(seasonId)}`;
    const augmentRequest = Number(season.counts?.augments || 0) > 0
      ? fetchJson(`${seasonDataRoot}/augments.json?v=${stamp}`)
      : Promise.resolve({ augments: [] });
    const [championData, traitData, itemData, boardUnitData, augmentData] = await Promise.all([
      fetchJson(`${seasonDataRoot}/champions.json?v=${stamp}`),
      fetchJson(`${seasonDataRoot}/traits.json?v=${stamp}`),
      fetchJson(`${seasonDataRoot}/items.json?v=${stamp}`),
      fetchJson(`${seasonDataRoot}/board_units.json?v=${stamp}`),
      augmentRequest,
    ]);
    state.simulatorControls = championData.simulator_controls === true;
    state.traits = (traitData.traits || []).map(normalizeTrait)
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name, "zh-CN"));
    const traitByName = new Map(state.traits.flatMap((trait) => [[trait.name, trait], [String(trait.id), trait]]));
    state.champions = (championData.champions || [])
      .filter((raw) => raw.extensions?.simulator_visible !== false)
      .flatMap((raw) => expandChampionTraitChoices(raw, traitByName))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, "zh-CN"));
    state.boardUnits = (boardUnitData.board_units || []).map(normalizeBoardUnit).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    state.items = (itemData.items || [])
      .filter((raw) => raw.extensions?.simulator_visible !== false)
      .map(normalizeItem);
    state.augments = (augmentData.augments || []).map(normalizeAugment)
      .sort((a, b) => a.tierOrder - b.tierOrder || a.category.localeCompare(b.category) || a.name.localeCompare(b.name, "zh-CN"));
    const availableCategories = availableItemCategories();
    if (!availableCategories.some((category) => category.id === state.itemCategory)) {
      state.itemCategory = availableCategories[0]?.id || "normal";
    }
    state.championById = new Map([...state.champions, ...state.boardUnits].map((item) => [item.id, item]));
    state.traitById = new Map(state.traits.map((item) => [item.id, item]));
    state.itemById = new Map(state.items.map((item) => [item.id, item]));
    state.augmentById = new Map(state.augments.map((item) => [item.id, item]));
    // Some seasons have no external codebook. Only request it for a TFT import.
    state.tftCodeMap = null;
    state.tftCodeUrl = `${seasonDataRoot}/tft-codebook.json?v=${stamp}`;
    let payload = readStoredFormation(seasonId);
    if (importedPayload?.season === seasonId) {
      payload = importedPayload.format === "JCC2" ? decodePayload(importedPayload.code) : importedPayload;
    }
    state.board = hydrateBoard(payload?.board);
    state.traitModes = hydrateTraitModes(payload?.traitModes);
    state.selectedAugmentIds = hydrateAugmentIds(payload?.augmentIds);
    state.showNames = payload?.showNames !== false;
    elements.showNames.checked = state.showNames;
    state.history = [];
    state.historyIndex = -1;
    pushHistory();
    if (!DECK_MODE) {
      try { localStorage.setItem(`${STORAGE_PREFIX}season`, seasonId); } catch { /* Editing remains available without storage. */ }
    }
    renderAll();
  } finally {
    setLoading(false);
  }
}

function hydrateBoard(rawBoard) {
  const board = Array(28).fill(null);
  const selectedFamilies = new Set();
  if (!Array.isArray(rawBoard)) return board;
  rawBoard.slice(0, 28).forEach((slot, index) => {
    if (!slot) return;
    const championId = positionFormId(slot.championId, index);
    if (!state.championById.has(championId)) return;
    const hero = state.championById.get(championId);
    if (hero.uniqueChoice || hero.guestTraitIds?.length) {
      const family = hero.baseChampionId || hero.id;
      if (selectedFamilies.has(family)) return;
      selectedFamilies.add(family);
    }
    const hydrated = { championId, items: [] };
    if (!hero.isBoardUnit && Number(slot.stars ?? slot.star) > 1) hydrated.stars = unitStars(slot);
    if (!hero.isBoardUnit && slot.isCarry === true) hydrated.isCarry = true;
    if (hero.guestTraitIds?.includes(slot.guestTraitId)) hydrated.guestTraitId = slot.guestTraitId;
    if (hero.variants?.length) {
      hydrated.variantId = hero.variants.find(v => v.id === slot.variantId)?.id || nextVariant(hero, board);
    }
    const itemIds = Array.isArray(slot.items) ? slot.items : [];
    itemIds.map(String).forEach((itemId) => {
      if (!equipmentError(hydrated, itemId)) hydrated.items.push(itemId);
    });
    board[index] = hydrated;
  });
  return board;
}

function positionFormId(championId, index) {
  const id = String(championId);
  const hero = state.championById.get(id)
    || state.champions.find((entry) => entry.positionForm?.legacy_ids?.map(String).includes(id));
  const form = hero?.positionForm;
  if (!form) return id;
  const frontRows = Number(form.front_rows);
  if (!Number.isInteger(frontRows) || frontRows < 1 || frontRows > 3) return id;
  const selectedId = String(Math.floor(index / 7) < frontRows ? form.front_id : form.back_id);
  return state.championById.has(selectedId) ? selectedId : id;
}

function hydrateAugmentIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  return [...new Set(rawIds.map(String).filter((id) => state.augmentById.has(id)))].slice(0, MAX_SELECTED_AUGMENTS);
}

function setLoading(isLoading) {
  elements.root.toggleAttribute("aria-busy", isLoading);
  if (isLoading) elements.seasonMeta.textContent = "正在加载赛季资料...";
}

function renderAll() {
  renderSeasonSwitcher();
  renderFilters();
  renderHeroes();
  renderItems();
  renderAugments();
  renderSelectedAugments();
  renderLibraryMode();
  renderBoard();
  persist();
  window.lucide?.createIcons();
}

function renderSeasonSwitcher() {
  elements.seasonSwitcher.innerHTML = state.catalog.map((season) => `
    <button class="season-button ${season.season_id === state.season?.season_id ? "is-active" : ""}" type="button" data-season-id="${escapeHtml(season.season_id)}">
      ${escapeHtml(season.set_variant ? `S${season.set_number}${season.set_variant}` : `S${season.set_number}`)}
      ${season.status === "draft" ? "<small>预览</small>" : ""}
    </button>`).join("");
  if (state.season) {
    const boardUnitText = state.boardUnits.length ? ` · ${state.boardUnits.length} 个棋盘对象` : "";
    const championCount = new Set(state.champions.map(hero => hero.baseChampionId || hero.id)).size;
    elements.seasonMeta.textContent = `${state.season.display_name} · ${state.season.game_version} · ${championCount} 名弈子${boardUnitText}`;
  }
}

function renderFilters() {
  const costs = [...new Set(state.champions.map((hero) => hero.cost))].sort((a, b) => a - b);
  elements.costFilters.innerHTML = ["all", ...costs].map((cost) => {
    const active = String(state.costFilter) === String(cost);
    const color = cost === "all" ? "var(--accent)" : costColor(cost);
    return `<button class="cost-filter ${active ? "is-active" : ""}" type="button" data-cost="${cost}" style="--filter-color:${color}">${cost === "all" ? "全部" : `${cost}费`}</button>`;
  }).join("");
  const selectedTraitId = [...state.traitFilters][0] || "all";
  const championCountByTrait = new Map();
  state.champions.forEach((hero) => [...hero.traitIds, ...hero.guestTraitIds].forEach((traitId) => {
    championCountByTrait.set(traitId, (championCountByTrait.get(traitId) || 0) + 1);
  }));
  const selectedTrait = state.traitById.get(selectedTraitId) || null;
  elements.traitFilterIcon.innerHTML = selectedTrait?.icon
    ? `<img src="${escapeHtml(selectedTrait.icon)}" alt="" />`
    : '<i data-lucide="shapes"></i>';
  elements.traitFilterLabel.textContent = selectedTrait?.name || "全部羁绊";
  const traitGroups = [
    { id: "origin", label: "特质" },
    { id: "class", label: "职业" },
  ];
  elements.traitFilterMenu.innerHTML = `
    <button class="trait-filter-option ${selectedTraitId === "all" ? "is-selected" : ""}" type="button" role="option" aria-selected="${selectedTraitId === "all"}" data-trait-filter="all">
      <span class="trait-option-icon all-traits"><i data-lucide="shapes"></i></span>
      <span>全部羁绊</span><small>${state.traits.length}</small>
    </button>
    ${traitGroups.map((group) => {
      const options = state.traits.filter((trait) => trait.category === group.id && championCountByTrait.has(trait.id));
      return options.length ? `<div class="trait-filter-group"><span class="trait-filter-group-label">${group.label}</span>${options.map((trait) => `
        <button class="trait-filter-option ${selectedTraitId === trait.id ? "is-selected" : ""}" type="button" role="option" aria-selected="${selectedTraitId === trait.id}" data-trait-filter="${escapeHtml(trait.id)}">
          <span class="trait-option-icon">${trait.icon ? `<img src="${escapeHtml(trait.icon)}" alt="" />` : ""}</span>
          <span>${escapeHtml(trait.name)}</span><small>${championCountByTrait.get(trait.id)}</small>
        </button>`).join("")}</div>` : "";
    }).join("")}`;
  const filteringByTrait = selectedTraitId !== "all";
  elements.traitFilterClear.hidden = !filteringByTrait;
  elements.traitFilterPicker.classList.toggle("is-filtering", filteringByTrait);
  elements.itemTabs.innerHTML = availableItemCategories().map((category) => `
    <button class="item-tab ${state.itemCategory === category.id ? "is-active" : ""}" type="button" role="tab" aria-selected="${state.itemCategory === category.id}" data-item-category="${category.id}">${category.label}</button>
  `).join("");
  window.lucide?.createIcons();
}

function renderHeroes() {
  const query = normalizeText(state.heroSearch);
  const costs = [...new Set(state.champions.map((hero) => hero.cost))].sort((a, b) => a - b);
  const championGroups = costs.map((cost) => {
    if (state.costFilter !== "all" && Number(state.costFilter) !== cost) return "";
    const heroes = state.champions.filter((hero) => hero.cost === cost && (!query || normalizeText([hero.name, ...hero.aliases].join(" ")).includes(query)));
    if (!heroes.length) return "";
    return `<section class="hero-cost-group" aria-label="${cost}费弈子">
      <div class="cost-heading" style="--cost-color:${costColor(cost)}"><span class="cost-dot"></span><span><strong>${cost}</strong>费用</span></div>
      <div class="hero-grid">${heroes.map(heroButtonHtml).join("")}</div>
    </section>`;
  }).join("");
  const boardUnits = state.costFilter === "all"
    ? state.boardUnits.filter((unit) => !query || normalizeText([unit.name, ...unit.aliases].join(" ")).includes(query))
    : [];
  const specialGroup = boardUnits.length ? `<section class="hero-cost-group special-group" aria-label="特殊棋盘对象">
    <div class="cost-heading"><span class="cost-dot"></span><span><strong>特殊</strong>单位</span></div>
    <div class="hero-grid">${boardUnits.map(heroButtonHtml).join("")}</div>
  </section>` : "";
  const groups = `${championGroups}${specialGroup}`;
  elements.heroGroups.innerHTML = groups || '<div class="empty-state">没有符合条件的弈子</div>';
}

function heroButtonHtml(hero) {
  const filterTraitIds = hero.isBoardUnit ? hero.boardUnitTraitIds : [...hero.traitIds, ...hero.guestTraitIds];
  const traitMismatch = state.traitFilters.size > 0 && ![...state.traitFilters].every((id) => filterTraitIds.includes(id));
  const unlocked = hero.availability?.type === "unlock";
  const allowance = hero.isBoardUnit ? boardUnitAllowance(hero) : null;
  const placed = hero.isBoardUnit ? countPlacedUnit(hero.id) : 0;
  const locked = hero.isBoardUnit && placed >= allowance;
  const title = traitMismatch ? "不属于当前筛选羁绊" : locked ? boardUnitRequirementText(hero, allowance) : "";
  return `<button class="hero-button ${hero.isBoardUnit ? "is-special" : ""} ${traitMismatch ? "is-dimmed" : ""} ${locked ? "is-locked" : ""}" type="button" draggable="${!locked}" data-hero-id="${escapeHtml(hero.id)}" data-locked="${locked}" style="--hero-color:${hero.isBoardUnit ? "#4fc6b1" : costColor(hero.cost)}" aria-label="上阵 ${escapeHtml(hero.name)}" aria-disabled="${locked}"${title ? ` title="${escapeHtml(title)}"` : ""}>
    <img src="${escapeHtml(hero.icon)}" alt="" loading="lazy" decoding="async" />
    <span>${escapeHtml(hero.name)}</span>
    ${unlocked ? `<img class="hero-unlock" src="${UI_ROOT}/unlock.png" alt="解锁弈子" />` : ""}
    ${hero.isBoardUnit ? `<b class="hero-special-mark">${allowance ? `${placed}/${allowance}` : "锁"}</b>` : ""}
  </button>`;
}

function recipeParts(item) {
  return (item.recipe?.component_ids || []).map(id => state.itemById.get(String(id))).filter(Boolean);
}

function recipeKey(first, second) {
  return JSON.stringify([first.id, second.id].sort());
}

function normalRecipes(items) {
  const parts = items.filter(item => item.category === "component");
  const recipes = new Map();
  const extra = [];
  for (const item of items) {
    if (item.category !== "completed" && item.category !== "emblem") continue;
    const pair = recipeParts(item);
    if (item.recipe?.component_ids?.length !== 2 || pair.length !== 2 || pair.some(part => part.category !== "component")) {
      if (item.category === "completed") extra.push(item);
      continue;
    }
    const key = recipeKey(...pair);
    // A season can publish more than one result for the same pair.
    if (recipes.has(key)) extra.push(item);
    else recipes.set(key, item);
  }
  return { parts, recipes, extra };
}

function itemButtonHtml(item, { row, column, showRecipe = false } = {}) {
  const inMatrix = row != null;
  const header = inMatrix && (!row || !column);
  const selected = state.selectedItemId === item.id;
  const parts = recipeParts(item);
  const formula = parts.map(part => part.name).join(" + ");
  const label = `选择 ${item.name}${formula ? `，${formula}` : ""}`;
  const coords = inMatrix ? `data-row="${row}" data-column="${column}" tabindex="${row === 0 && column === 1 ? 0 : -1}"` : "";
  return `<button class="item-button${header ? " recipe-part" : ""}${showRecipe ? " recipe-result" : ""}${selected ? " is-selected" : ""}" type="button" draggable="true"
    data-item-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(label)}" aria-pressed="${selected}" ${coords}>
    <img src="${escapeHtml(item.icon)}" alt="" draggable="false" loading="lazy" decoding="async" />
    ${showRecipe ? `<strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(formula || (item.category === "component" ? "散件" : ""))}</span>` : ""}
  </button>`;
}

function normalItemsHtml(query) {
  const { parts, recipes, extra } = normalRecipes(state.items);
  const results = [...recipes.values(), ...extra];
  if (query) {
    const matches = [...parts, ...results].filter(item =>
      [item, ...recipeParts(item)].some(entry => normalizeText(entry.name).includes(query)));
    return matches.map(item => itemButtonHtml(item, { showRecipe: true })).join("");
  }
  if (!recipes.size) return results.map(item => itemButtonHtml(item)).join("");
  const cells = ['<span class="recipe-corner" aria-hidden="true">+</span>'];
  parts.forEach((part, index) => cells.push(itemButtonHtml(part, { row: 0, column: index + 1 })));
  parts.forEach((first, i) => {
    cells.push(itemButtonHtml(first, { row: i + 1, column: 0 }));
    parts.forEach((second, j) => {
      const result = recipes.get(recipeKey(first, second));
      cells.push(result ? itemButtonHtml(result, { row: i + 1, column: j + 1 })
        : '<span class="recipe-unavailable" aria-hidden="true">·</span>');
    });
  });
  const emblems = results.filter(item => item.category === "emblem").length;
  return `<div class="recipe-matrix" role="group" aria-label="装备合成表，方向键移动，回车选择" style="--parts:${parts.length}">${cells.join("")}</div>
    <div class="recipe-caption">
      <span>${parts.length} 件散件　·　${results.length - emblems} 件成装${emblems ? `　·　${emblems} 枚纹章` : ""}</span>
      <strong></strong>
    </div>
    ${extra.map(item => itemButtonHtml(item, { showRecipe: true })).join("")}`;
}

function renderItems() {
  if (detailAnchor && elements.itemGrid.contains(detailAnchor)) hidePopover();
  const categories = availableItemCategories();
  const category = categories.find((item) => item.id === state.itemCategory) || categories[0];
  const query = normalizeText(state.itemSearch);
  const normal = category?.id === "normal";
  const html = normal ? normalItemsHtml(query) : state.items
    .filter(item => category?.source.includes(item.category) && normalizeText(item.name).includes(query))
    .map(item => itemButtonHtml(item)).join("");
  elements.itemSearch.placeholder = normal ? "搜索装备或散件" : "搜索装备";
  elements.itemGrid.innerHTML = html || `<div class="empty-state">${query ? "没有匹配的装备" : "该分类暂无装备"}</div>`;
  elements.itemGrid.scrollTop = 0;
  updateSelectedItemStatus();
}

function highlightRecipe(button) {
  const grid = elements.itemGrid;
  const caption = grid.querySelector(".recipe-caption strong");
  if (!caption) return;
  grid.querySelectorAll(".is-ingredient").forEach(cell => cell.classList.remove("is-ingredient"));
  button ||= grid.querySelector(".recipe-matrix .is-selected");
  const item = state.itemById.get(button?.dataset.itemId);
  if (!item) {
    caption.textContent = "";
    return;
  }
  const axes = [];
  for (const axis of ["row", "column"]) {
    const index = button?.dataset[axis];
    if (!Number(index)) continue;
    const part = grid.querySelector(`.recipe-part[data-${axis}="${index}"]`);
    part.classList.add("is-ingredient");
    axes.push(state.itemById.get(part.dataset.itemId));
  }
  caption.textContent = axes.length === 2 ? `${axes.map(part => part.name).join(" + ")} → ${item.name}` : item.name;
}

function syncLibrarySelectionState() {
  elements.itemGrid.querySelectorAll("[data-item-id]").forEach((button) => {
    const selected = button.dataset.itemId === state.selectedItemId;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  elements.augmentGroups.querySelectorAll("[data-augment-id]").forEach((button) => {
    const selected = state.selectedAugmentIds.includes(button.dataset.augmentId);
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
    const augment = state.augmentById.get(button.dataset.augmentId);
    if (augment) button.setAttribute("aria-label", `${selected ? "移除" : "选择"} ${augment.name}`);
  });
  elements.heroGroups.querySelectorAll("[data-hero-id]").forEach((button) => {
    const hero = state.championById.get(button.dataset.heroId);
    if (!hero?.isBoardUnit) return;
    const allowance = boardUnitAllowance(hero);
    const placed = countPlacedUnit(hero.id);
    const locked = placed >= allowance;
    button.classList.toggle("is-locked", locked);
    button.dataset.locked = String(locked);
    button.draggable = !locked;
    button.setAttribute("aria-disabled", String(locked));
    button.title = locked ? boardUnitRequirementText(hero, allowance) : "";
    const mark = button.querySelector(".hero-special-mark");
    if (mark) mark.textContent = allowance ? `${placed}/${allowance}` : "锁";
  });
  updateSelectedItemStatus();
}

function renderLibraryMode() {
  if (!state.augments.length) state.libraryMode = "champions";
  elements.augmentLibraryTab.hidden = state.augments.length === 0;
  elements.libraryModeTabs.forEach((button) => {
    const active = button.dataset.libraryMode === state.libraryMode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  const showingChampions = state.libraryMode === "champions";
  elements.championLibraryControls.hidden = !showingChampions;
  elements.augmentLibraryControls.hidden = showingChampions;
  elements.heroGroups.hidden = !showingChampions;
  elements.augmentGroups.hidden = showingChampions;
}

function augmentFilterOptions() {
  const tiers = [...new Map(state.augments.map((augment) => [augment.tier, augment])).values()]
    .sort((a, b) => a.tierOrder - b.tierOrder)
    .map((augment) => ({ id: augment.tier, label: AUGMENT_TIER_LABELS[augment.tier] || augment.tierLabel }));
  const availableStages = new Set(state.augments.flatMap((augment) => augment.appearanceStages));
  const stages = AUGMENT_STAGE_ORDER.filter((stage) => availableStages.has(stage));
  const categoryLabels = new Map(state.augments.map((augment) => [augment.category, augment.categoryLabel]));
  const categoryIds = [
    ...AUGMENT_CATEGORY_ORDER.filter((id) => categoryLabels.has(id)),
    ...[...categoryLabels.keys()].filter((id) => !AUGMENT_CATEGORY_ORDER.includes(id)),
  ];
  const categories = categoryIds.map((id) => ({ id, label: categoryLabels.get(id) }));
  return {
    tiers,
    stages: stages.map((stage) => ({ id: stage, label: stage })),
    categories,
  };
}

function augmentFilterHtml(options, key) {
  return options.map((option) => {
    const active = state[key] === option.id;
    return `<button class="${active ? "is-active" : ""}" type="button" data-augment-filter-key="${key}" data-augment-filter-value="${escapeHtml(option.id)}" aria-pressed="${active}" title="${active ? "再次点击清除此筛选" : `筛选：${escapeHtml(option.label)}`}">${escapeHtml(option.label)}</button>`;
  }).join("");
}

function filteredAugments() {
  const query = normalizeText(state.augmentSearch);
  return state.augments.filter((augment) => {
    if (state.augmentTier !== "all" && augment.tier !== state.augmentTier) return false;
    if (state.augmentStage !== "all" && !augment.appearanceStages.includes(state.augmentStage)) return false;
    if (state.augmentCategory !== "all" && augment.category !== state.augmentCategory) return false;
    return !query || normalizeText([augment.name, augment.description, augment.categoryLabel, augment.tierLabel].join(" ")).includes(query);
  });
}

function renderAugments() {
  const options = augmentFilterOptions();
  elements.augmentTierFilters.innerHTML = augmentFilterHtml(options.tiers, "augmentTier");
  elements.augmentStageFilters.innerHTML = augmentFilterHtml(options.stages, "augmentStage");
  elements.augmentCategoryFilters.innerHTML = augmentFilterHtml(options.categories, "augmentCategory");
  const augments = filteredAugments();
  elements.augmentGroups.innerHTML = augments.length ? augments.map((augment) => {
    const selected = state.selectedAugmentIds.includes(augment.id);
    return `<button class="augment-library-card augment-tier-${escapeHtml(augment.tier)} ${selected ? "is-selected" : ""}" type="button" data-augment-id="${escapeHtml(augment.id)}" aria-pressed="${selected}" aria-label="${selected ? "移除" : "选择"} ${escapeHtml(augment.name)}">
      <img src="${escapeHtml(augment.icon)}" alt="" loading="lazy" decoding="async" />
      <span><small>${escapeHtml(AUGMENT_TIER_LABELS[augment.tier] || augment.tierLabel)}</small><strong>${escapeHtml(augment.name)}</strong><em>${escapeHtml(augment.categoryLabel)}</em></span>
    </button>`;
  }).join("") : '<div class="empty-state">没有符合条件的强化符文</div>';
}

function renderSelectedAugments() {
  const augments = state.selectedAugmentIds.map((id) => state.augmentById.get(id)).filter(Boolean);
  elements.selectedAugmentsPanel.hidden = augments.length === 0;
  elements.selectedAugmentCount.textContent = `${augments.length} / ${MAX_SELECTED_AUGMENTS}`;
  elements.selectedAugmentList.innerHTML = augments.map((augment) => `
    <article class="selected-augment-chip augment-tier-${escapeHtml(augment.tier)}" data-augment-id="${escapeHtml(augment.id)}">
      <img src="${escapeHtml(augment.icon)}" alt="" />
      <span><small>${escapeHtml(AUGMENT_TIER_LABELS[augment.tier] || augment.tierLabel)}</small><strong>${escapeHtml(augment.name)}</strong></span>
      <button type="button" data-remove-augment-id="${escapeHtml(augment.id)}" title="移除 ${escapeHtml(augment.name)}" aria-label="移除 ${escapeHtml(augment.name)}"><i data-lucide="x"></i></button>
    </article>`).join("");
  window.lucide?.createIcons();
}

function toggleAugment(augmentId) {
  if (!state.augmentById.has(augmentId)) return;
  const selected = state.selectedAugmentIds.includes(augmentId);
  if (!selected && state.selectedAugmentIds.length >= MAX_SELECTED_AUGMENTS) {
    showToast(`最多选择 ${MAX_SELECTED_AUGMENTS} 个强化符文`);
    return;
  }
  mutate(() => {
    state.selectedAugmentIds = selected
      ? state.selectedAugmentIds.filter((id) => id !== augmentId)
      : [...state.selectedAugmentIds, augmentId];
  });
}

function hydrateTraitModes(value) {
  return Object.fromEntries(state.traits.filter(t => t.counting?.sides?.length).map(t =>
    [t.id, t.counting.sides.includes(value?.[t.id]) ? value[t.id] : t.counting.sides[0]]));
}

function selectedTraitBreakpoints(trait) {
  const side = state.traitModes?.[trait.id] || trait.counting?.sides?.[0];
  return (trait.breakpoints || []).filter(point => !point.side || point.side === side);
}

function effectiveItems(slot) {
  const owner = state.championById.get(slot.championId)?.copyItemsFrom;
  if (!owner) return slot.items;
  const sources = state.board.filter(s => s?.championId === owner);
  // Prefer the strongest equipped body; re-evaluate after every board edit.
  sources.sort((a, b) => unitStars(b) - unitStars(a) || b.items.length - a.items.length);
  return sources[0]?.items || [];
}

function unitStars(slot) {
  // Saved decks used the singular key before the simulator owned star selection.
  const value = Number(slot?.stars ?? slot?.star);
  return Number.isFinite(value) ? Math.min(4, Math.max(1, Math.floor(value))) : 1;
}

function cycleUnitStars(index) {
  const slot = state.board[index];
  if (!slot || state.championById.get(slot.championId)?.isBoardUnit) return;
  mutate(() => { slot.stars = unitStars(slot) % 4 + 1; });
}

function toggleCarry(index) {
  const slot = state.board[index];
  if (!slot || state.championById.get(slot.championId)?.isBoardUnit) return;
  mutate(() => {
    if (slot.isCarry) delete slot.isCarry;
    else slot.isCarry = true;
  });
}

function unitCost(slot) {
  const hero = state.championById.get(slot.championId);
  return (hero?.cost || 0) * 3 ** (unitStars(slot) - 1);
}

function slotTraits(hero, slot) {
  return slot?.guestTraitId ? [...hero.traitIds, slot.guestTraitId] : hero.traitIds;
}

function variantFor(hero, slot) {
  return hero?.variants?.find(v => v.id === slot?.variantId);
}

function nextVariant(hero, board = state.board) {
  const used = new Set(board.filter(s => s?.championId === hero.id).map(s => s.variantId));
  return (hero.variants.find(v => !used.has(v.id)) || hero.variants[0]).id;
}

// Odd rows are shifted half a hex to the right. Never wrap across the board edges.
function adjacentCells(index) {
  const row = Math.floor(index / 7), column = index % 7;
  const offset = row % 2 ? 1 : -1;
  return [[0, -1], [0, 1], [-1, 0], [-1, offset], [1, 0], [1, offset]]
    .filter(([dr, dc]) => row + dr >= 0 && row + dr < 4 && column + dc >= 0 && column + dc < 7)
    .map(([dr, dc]) => index + dr * 7 + dc);
}

function coveredCells() {
  const covered = new Set();
  state.board.forEach((slot, index) => {
    if (slot && state.championById.get(slot.championId)?.adjacent && specialPlacementIsValid(slot.championId, index)) {
      adjacentCells(index).forEach(cell => covered.add(cell));
    }
  });
  return covered;
}

function renderBoardOptions() {
  const controls = [];
  const labels = new Set();
  const selected = state.touchUnit ? state.board.indexOf(state.touchUnit) : -1;
  elements.touchActions.innerHTML = "";
  if (selected >= 0) {
    const slot = state.touchUnit, hero = state.championById.get(slot.championId);
    const name = variantFor(hero, slot)?.name || hero.boardName || hero.name;
    const removeItems = slot.items.map((id, itemIndex) => {
      const item = state.itemById.get(id);
      return `<button type="button" data-action="unequip" data-item-id="${escapeHtml(id)}" data-item-index="${itemIndex}" aria-label="卸下${escapeHtml(item.name)}"><img src="${escapeHtml(item.icon)}" alt="" />×</button>`;
    }).join("");
    elements.touchActions.innerHTML = `<div class="touch-actions" data-touch-index="${selected}">
      <strong>${escapeHtml(name)}</strong>
      ${hero.isBoardUnit ? "" : `<button type="button" data-action="carry" aria-pressed="${Boolean(slot.isCarry)}">${slot.isCarry ? "取消主C" : "设为主C"}</button>
      <button type="button" data-action="star">${unitStars(slot) === 4 ? "回到1星" : "升星"}</button>`}
      <button type="button" data-action="remove">移除</button>
      ${removeItems}
    </div>`;
  }
  state.board.forEach((slot, index) => {
    if (!slot) return;
    const hero = state.championById.get(slot.championId);
    const guest = hero.guestTraitIds?.length;
    if (!guest && !hero.variants?.length) return;
    const options = guest ? hero.guestTraitIds.map(id => state.traitById.get(id)) : hero.variants;
    const current = guest ? slot.guestTraitId : slot.variantId;
    const icon = variantFor(hero, slot)?.icon || hero.icon;
    labels.add(guest ? "客串" : hero.id === "ocean-song-instrument" ? "乐器" : "形态");
    const label = guest ? `${hero.name}客串` : `${hero.name} · 第${index + 1}格`;
    controls.push(`<label class="board-choice"><img src="${escapeHtml(icon)}" alt="" />${escapeHtml(label)}
      <select data-unit-choice="${index}">${guest ? '<option value="">选择乐队</option>' : ""}
        ${options.map(option => `<option value="${escapeHtml(option.id)}" ${option.id === current ? "selected" : ""}>${escapeHtml(option.name)}</option>`).join("")}
      </select></label>`);
  });
  for (const unit of state.boardUnits.filter(unit => unit.autoPlace)) {
    const missing = boardUnitAllowance(unit) - countPlacedUnit(unit.id);
    if (missing > 0) controls.push(`<button type="button" class="text-button" data-restore-unit="${escapeHtml(unit.id)}">补放${escapeHtml(unit.name)} ×${missing}</button>`);
  }
  elements.boardSettings.hidden = !controls.length;
  if (!controls.length) elements.boardSettings.open = false;
  elements.boardSettingsLabel.textContent = [...labels].join("与") || "补放单位";
  elements.boardOptions.innerHTML = controls.join("");
}

function removeUnit(index) {
  if (!state.board[index]) return;
  hidePopover();
  mutate(() => { state.board[index] = null; });
}

function unitStarsHtml(slot, index) {
  const stars = unitStars(slot);
  return `<button type="button" class="unit-stars" data-cycle-stars="${index}" aria-label="${stars}星，点击升星" title="右键弈子或点击星标升星">${unitStarIcons(stars, index)}</button>`;
}

function renderBoard() {
  hidePopover();
  elements.board.classList.toggle("hide-names", !state.showNames);
  const covered = coveredCells();
  elements.board.innerHTML = state.board.map((slot, index) => boardSlotHtml(slot, index, covered.has(index))).join("");
  renderBoardOptions();
  const units = state.board.filter(Boolean);
  const { population, populationIsLowerBound } = boardPopulation(units);
  elements.unitCount.textContent = populationIsLowerBound ? `≥${population}` : String(population);
  elements.totalCost.textContent = String(units.reduce((total, slot) => total + unitCost(slot), 0));
  const invalidSpecials = state.board.filter((slot, index) => slot && !specialPlacementIsValid(slot.championId, index)).length;
  const status = units.length
    ? [`${populationIsLowerBound ? "至少 " : ""}${population} 人口`, `${units.length} 个单位已上阵`]
    : ["阵容未配置"];
  if (population > MAX_POPULATION) {
    status.push(`${populationIsLowerBound ? "至少" : ""}超出 ${population - MAX_POPULATION} 人口`);
  }
  if (invalidSpecials) status.push(`${invalidSpecials} 个特殊单位未满足解锁条件`);
  elements.boardStatus.textContent = status.join(" · ");
  elements.boardStatus.classList.toggle("has-warning", population > MAX_POPULATION || invalidSpecials > 0);
  renderTraitSummary();
  renderComponentSummary();
  elements.undo.disabled = state.historyIndex <= 0;
  elements.redo.disabled = state.historyIndex >= state.history.length - 1;
  elements.exportPoster.disabled = units.length === 0;
}

function boardSlotHtml(slot, index, covered = false) {
  const area = covered ? " in-aura" : "";
  if (!slot) return `<button class="hex-cell${area}" type="button" role="gridcell" data-slot-index="${index}" aria-label="空棋格 ${index + 1}"><span class="hex-floor"></span></button>`;
  const hero = state.championById.get(slot.championId);
  if (!hero) return `<button class="hex-cell" type="button" role="gridcell" data-slot-index="${index}"><span class="hex-floor"></span></button>`;
  const items = effectiveItems(slot).map((itemId, itemIndex) => {
    const item = state.itemById.get(itemId);
    return item ? `<span class="unit-item" data-item-id="${escapeHtml(item.id)}" data-slot-index="${index}" data-item-index="${itemIndex}"><img src="${escapeHtml(item.icon)}" alt="${escapeHtml(item.name)}" /></span>` : "";
  }).join("");
  const validSpecial = !hero.isBoardUnit || specialPlacementIsValid(hero.id, index);
  const variant = variantFor(hero, slot);
  const boardName = variant?.name || hero.boardName || hero.name;
  const longNameClass = [...boardName].length > 7 ? " is-long" : "";
  return `<div class="hex-cell has-unit${area} ${items ? "has-items" : ""} ${hero.isBoardUnit ? "is-special" : ""} ${validSpecial ? "" : "is-invalid-special"}" tabindex="0" role="gridcell" draggable="true" data-slot-index="${index}" data-hero-id="${escapeHtml(hero.id)}" style="--unit-color:${costColor(hero.cost)}" aria-label="${escapeHtml(variant?.name || hero.name)}${slot.isCarry ? " 主C" : ""}${covered ? " 邻格强化" : ""}">
    <span class="hex-floor"></span>
    <span class="unit-portrait"><span class="unit-portrait-crop"><img class="unit-portrait-image" src="${escapeHtml(variant?.icon || hero.posterIcon || hero.icon)}" data-fallback-src="${escapeHtml(hero.icon)}" alt="" /></span></span>
    ${slot.isCarry ? '<span class="carry-mark" aria-hidden="true"></span>' : ""}
    <span class="unit-items">${items}</span>
    <span class="unit-name${longNameClass}">${escapeHtml(boardName)}</span>
    ${!hero.isBoardUnit ? unitStarsHtml(slot, index) : ""}
    <button type="button" class="unit-remove" data-remove-unit="${index}" aria-label="移除 ${escapeHtml(hero.name)}" title="移除弈子"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg></button>
    ${hero.availability?.type === "unlock" ? `<span class="unlock-mark" title="解锁弈子"><img src="${UI_ROOT}/unlock.png" alt="" /></span>` : ""}
  </div>`;
}

function getTraitCounts() {
  const contributors = new Map();
  const addContributor = (traitId, unitId, count = 1) => {
    if (!state.traitById.has(traitId)) return;
    if (!contributors.has(traitId)) contributors.set(traitId, new Map());
    const traitContributors = contributors.get(traitId);
    traitContributors.set(unitId, Math.max(traitContributors.get(unitId) || 0, count));
  };
  const countContributors = (traitContributors) => [...traitContributors.values()]
    .reduce((total, count) => total + count, 0);
  state.board.filter(Boolean).forEach((slot) => {
    const hero = state.championById.get(slot.championId);
    const contributorId = hero?.baseChampionId || hero?.id;
    if (!hero) return;
    slotTraits(hero, slot).forEach((traitId) => addContributor(traitId, contributorId,
      state.traitById.get(traitId)?.counting?.count_mode === "star_sum" ? slot.stars || 1 : 1));
    hero?.traitContributions?.forEach(({ traitId, count }) => addContributor(traitId, hero.id, count));
    slot.items.forEach((itemId) => {
      const traitId = state.itemById.get(itemId)?.grantedTraitId;
      if (traitId) addContributor(traitId, hero.id);
    });
  });

  // Composite traits declare their source thresholds in the imported trait
  // text. This covers S18 日月双蚀 without coupling the simulator to IDs.
  const traitsByName = new Map(state.traits.map((trait) => [trait.name, trait]));
  state.traits.forEach((trait) => {
    (trait.activationRules || []).forEach((rule) => {
      const sourceContributors = rule.source.map((source) => ({
        contributors: contributors.get(traitsByName.get(source.name)?.id) || new Map(),
        min: source.min,
      }));
      if (sourceContributors.some((source) => countContributors(source.contributors) < source.min)) return;
      const composite = contributors.get(trait.id) || new Map();
      sourceContributors.forEach((source) => source.contributors.forEach((count, heroId) => {
        composite.set(heroId, Math.max(composite.get(heroId) || 0, count));
      }));
      contributors.set(trait.id, composite);
    });
  });

  return new Map([...contributors].map(([traitId, traitContributors]) => [traitId, countContributors(traitContributors)]));
}

function traitState(trait, count) {
  const points = selectedTraitBreakpoints(trait);
  const active = points.filter((point) => count > 0 && count >= Number(point.min_units)).at(-1) || null;
  const next = points.find((point) => count < Number(point.min_units)) || null;
  const unique = active?.style === "unique"
    || trait.category === "unique"
    || trait.tags.some((tag) => normalizeText(tag).includes("unique") || String(tag).includes("独特"));
  const styleIndex = active && unique ? "unique" : active ? (TRAIT_STYLE_INDEX[active.style] || Math.min(4, trait.breakpoints.indexOf(active) + 1)) : 0;
  return { active, next, unique, styleIndex };
}

function traitTierRank(status) {
  if (!status?.active) return 0;
  if (status.styleIndex === "unique") return 5;
  return Number(status.styleIndex) || 1;
}

function compareTraitRows(a, b) {
  return traitTierRank(b.status) - traitTierRank(a.status)
    || b.count - a.count
    || a.trait.name.localeCompare(b.trait.name, "zh-CN");
}

function renderTraitSummary() {
  const counts = getTraitCounts();
  const rows = [...counts].map(([traitId, count]) => {
    const trait = state.traitById.get(traitId);
    return trait ? { trait, count, status: traitState(trait, count) } : null;
  }).filter(Boolean).sort(compareTraitRows);
  elements.activeTraitCount.textContent = String(rows.filter((row) => row.status.active).length);
  elements.traitSummary.innerHTML = rows.length ? rows.map(({ trait, count, status }) => {
    let breakpointText = trait.breakpoints.length
      ? trait.breakpoints.map((breakpoint) => breakpoint.min_units).join(" > ")
      : "独特";
    if (trait.counting?.sides?.length) breakpointText = `${state.traitModes?.[trait.id] || "A"}面 · ${[...new Set(selectedTraitBreakpoints(trait).map(p => p.min_units))].join(" > ")}`;
    if (trait.counting?.count_mode === "star_sum") breakpointText += " 星";
    const background = status.styleIndex === "unique" ? `${UI_ROOT}/unique.svg` : `${UI_ROOT}/${status.styleIndex}.svg`;
    return `<div class="trait-row" tabindex="0" style="--trait-color:${TRAIT_STYLE_COLORS[status.styleIndex]}" data-trait-id="${escapeHtml(trait.id)}" data-tier-rank="${traitTierRank(status)}">
      <span class="trait-badge"><img class="trait-badge-frame" src="${background}" alt="" />${trait.icon ? `<img class="trait-badge-icon" src="${escapeHtml(trait.icon)}" alt="" />` : ""}</span>
      <span class="trait-copy"><strong>${escapeHtml(trait.name)}</strong><small>${escapeHtml(breakpointText)}</small></span>
      <span class="trait-count">${count}</span>
    </div>`;
  }).join("") : '<div class="empty-state compact">添加弈子后显示羁绊</div>';
}

function renderComponentSummary() {
  const counts = new Map();
  state.board.filter(Boolean).flatMap((slot) => slot.items).forEach((itemId) => {
    const item = state.itemById.get(itemId);
    const parts = item?.category === "component" ? [item.id] : item?.recipe?.component_ids || [];
    parts.forEach((componentId) => counts.set(String(componentId), (counts.get(String(componentId)) || 0) + 1));
  });
  elements.componentSummary.innerHTML = counts.size ? [...counts].map(([itemId, count]) => {
    const item = state.itemById.get(itemId);
    return item ? `<span class="component-stack" tabindex="0" data-item-id="${escapeHtml(item.id)}"><img src="${escapeHtml(item.icon)}" alt="${escapeHtml(item.name)}" /><b>${count}</b></span>` : "";
  }).join("") : '<span class="muted">暂无装备</span>';
}

function updateSelectedItemStatus() {
  const item = state.itemById.get(state.selectedItemId);
  highlightRecipe();
  elements.selectedHelp.hidden = !item;
  elements.selectedHelp.textContent = item ? `待装备：${item.name}` : "";
}

function costColor(cost) {
  const tier = Number(cost);
  return `var(--cost-${[1, 2, 3, 4, 5, 7].includes(tier) ? tier : 5})`;
}

function firstEmptySlot() {
  return state.board.findIndex((slot) => slot === null);
}

function boardPopulation(board = state.board) {
  let population = 0;
  let populationIsLowerBound = false;
  for (const slot of board) {
    if (!slot) continue;
    const unit = state.championById.get(slot.championId);
    population += unit?.unitSlots ?? 1;
    if (unit?.populationUnverified) populationIsLowerBound = true;
  }
  return { population, populationIsLowerBound };
}

function totalPopulation(board = state.board) {
  return boardPopulation(board).population;
}

function placementStart(hero) {
  const range = Number(hero?.attackRange || hero?.stats?.attack_range || 0);
  if (range <= 2) return 0;
  if (range === 3) return 7;
  if (range >= 4) return 21;
  return 0;
}

function automaticSlot(hero) {
  const start = placementStart(hero);
  for (let index = start; index < state.board.length; index += 1) if (!state.board[index]) return index;
  if (start) for (let index = 0; index < start; index += 1) if (!state.board[index]) return index;
  return -1;
}

function countPlacedUnit(unitId, beforeIndex = state.board.length) {
  return state.board.slice(0, beforeIndex).filter((slot) => slot?.championId === unitId).length;
}

function placementSourceCount(rule, traitCounts) {
  if (rule.champion_id) return countPlacedUnit(String(rule.champion_id));
  return (traitCounts ?? getTraitCounts()).get(String(rule.trait_id)) || 0;
}

function boardUnitAllowance(unit) {
  if (!unit?.isBoardUnit) return Infinity;
  const traitCounts = getTraitCounts();
  return unit.placementRules.reduce((maximum, rule) => {
    const count = placementSourceCount(rule, traitCounts);
    if (count < (rule.min_units ?? 1) || (rule.max_units != null && count > rule.max_units)) return maximum;
    return Math.max(maximum, Number(rule.max_count || 1));
  }, 0);
}

function boardUnitRequirementText(unit, allowance = boardUnitAllowance(unit)) {
  if (allowance > 0 && countPlacedUnit(unit.id) >= allowance) return `最多放置 ${allowance} 个${unit.name}`;
  const first = [...(unit.placementRules || [])].sort((a, b) => Number(a.min_units) - Number(b.min_units))[0];
  const trait = first ? state.traitById.get(String(first.trait_id)) : null;
  const champion = first ? state.championById.get(String(first.champion_id)) : null;
  if (first?.max_units != null && placementSourceCount(first) > first.max_units) {
    return `当前阵容不在${unit.name}的解锁区间内`;
  }
  if (trait) return `需要 ${first.min_units} ${trait.name}`;
  if (champion) return `需要先上阵 ${champion.name}`;
  return "当前阵容未解锁该棋盘对象";
}

function specialPlacementIsValid(unitId, index) {
  const unit = state.championById.get(unitId);
  if (!unit?.isBoardUnit) return true;
  return countPlacedUnit(unitId, index + 1) <= boardUnitAllowance(unit);
}

function addChampion(championId, requestedIndex = null) {
  const hero = state.championById.get(championId);
  if (!hero) return;
  if (hero.guestTraitIds?.length && countPlacedUnit(hero.id)) {
    return showToast(`${hero.name}已上阵，可在棋盘右上角切换客串乐队`);
  }
  if (hero.uniqueChoice && state.board.some(slot => slot && state.championById.get(slot.championId)?.baseChampionId === hero.baseChampionId)) {
    return showToast("该弈子已上阵，请在特殊规则中切换乐队");
  }
  if (totalPopulation() + hero.unitSlots > MAX_POPULATION) {
    return showToast("阵容人口已满");
  }
  if (hero.isBoardUnit && countPlacedUnit(hero.id) >= boardUnitAllowance(hero)) {
    return showToast(boardUnitRequirementText(hero));
  }
  const index = requestedIndex ?? automaticSlot(hero);
  if (index < 0) return showToast("棋盘已满");
  mutate(() => { state.board[index] = newUnitSlot(hero); });
}

function newUnitSlot(hero) {
  const slot = { championId: hero.id, items: [] };
  if (hero.variants?.length) slot.variantId = nextVariant(hero);
  return slot;
}

function setUnitChoice(index, value) {
  const slot = state.board[index];
  if (!slot) return;
  const hero = state.championById.get(slot.championId);
  if (hero.variants?.some(v => v.id === value)) {
    mutate(() => { slot.variantId = value; });
  } else if (hero.guestTraitIds?.includes(value) || (hero.guestTraitIds?.length && !value)) {
    if (value && slot.items.some(id => state.itemById.get(id)?.grantedTraitId === value)) {
      showToast("请先移除对应的纹章");
      renderBoardOptions();
      return;
    }
    mutate(() => {
      if (value) slot.guestTraitId = value;
      else delete slot.guestTraitId;
    });
  }
}

// Only new unlocks are added. A deliberate removal stays removed until a new
// threshold is reached, and reloading a draft never rearranges the board.
function syncAutomaticUnits(previous) {
  for (const [unit, before] of previous) {
    const after = boardUnitAllowance(unit);
    if (after === before) continue;
    let placed = countPlacedUnit(unit.id);
    if (after < before) {
      for (let i = state.board.length - 1; i >= 0 && placed > after; i--) {
        if (state.board[i]?.championId === unit.id) {
          state.board[i] = null;
          placed--;
        }
      }
      continue;
    }
    const amount = Math.min(after - before, after - placed);
    for (let n = 0; n < amount; n++) {
      const index = firstEmptySlot();
      if (index < 0) {
        showToast(`棋盘已满，腾出空格后可补放${unit.name}`);
        break;
      }
      state.board[index] = newUnitSlot(unit);
    }
  }
}

function equipmentError(slot, itemId) {
  const hero = state.championById.get(slot.championId);
  const item = state.itemById.get(itemId);
  if (!hero || !item) return "弈子或装备不存在";
  if (hero.canEquip === false) return "棋盘对象不能携带装备";
  if (item.category === "emblem") {
    const traitId = item.grantedTraitId;
    if (traitId && slotTraits(hero, slot).includes(traitId)) {
      return "该弈子已拥有此羁绊，不能佩戴对应纹章";
    }
    if (slot.items.some((id) => id === itemId || (
      traitId && state.itemById.get(id)?.grantedTraitId === traitId
    ))) {
      return "同一弈子只能佩戴一个相同羁绊的纹章";
    }
  }
  if (slot.items.length >= 3) return "每名弈子最多携带 3 件装备";
  return "";
}

function equipItem(slotIndex, itemId) {
  const slot = state.board[slotIndex];
  if (!slot) return showToast("请先在该位置上阵弈子");
  const error = equipmentError(slot, itemId);
  if (error) return showToast(error);
  mutate(() => { slot.items.push(itemId); });
}

function moveUnit(fromIndex, toIndex) {
  if (fromIndex === toIndex) return;
  mutate(() => {
    const target = state.board[toIndex];
    state.board[toIndex] = state.board[fromIndex];
    state.board[fromIndex] = target;
  });
}

function mutate(callback) {
  const previous = state.boardUnits.filter(unit => unit.autoPlace).map(unit => [unit, boardUnitAllowance(unit)]);
  callback();
  state.board.forEach((slot, index) => {
    if (slot) slot.championId = positionFormId(slot.championId, index);
  });
  syncAutomaticUnits(previous);
  pushHistory();
  renderBoard();
  syncLibrarySelectionState();
  renderSelectedAugments();
  persist();
}

function snapshot() {
  return JSON.stringify({ board: state.board, augmentIds: state.selectedAugmentIds, showNames: state.showNames, traitModes: state.traitModes });
}

function pushHistory() {
  const next = snapshot();
  if (state.history[state.historyIndex] === next) return;
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(next);
  if (state.history.length > MAX_HISTORY) state.history.shift();
  state.historyIndex = state.history.length - 1;
}

function applyHistory(index) {
  if (index < 0 || index >= state.history.length) return;
  state.historyIndex = index;
  const value = JSON.parse(state.history[index]);
  state.board = hydrateBoard(value.board);
  state.traitModes = hydrateTraitModes(value.traitModes);
  state.selectedAugmentIds = hydrateAugmentIds(value.augmentIds);
  state.showNames = value.showNames !== false;
  elements.showNames.checked = state.showNames;
  renderBoard();
  syncLibrarySelectionState();
  renderSelectedAugments();
  persist();
}

function formationPayload() {
  return { version: 2, season: state.season.season_id, showNames: state.showNames, board: state.board, augmentIds: state.selectedAugmentIds, traitModes: state.traitModes };
}

function persist() {
  if (!state.season) return;
  let storageSaved = !DECK_MODE;
  if (!DECK_MODE) {
    try { localStorage.setItem(`${STORAGE_PREFIX}${state.season.season_id}`, JSON.stringify(formationPayload())); }
    catch { storageSaved = false; if (!CREATOR_SEASON) showToast("浏览器无法保存草稿", "error"); }
  }
  if (CREATOR_SEASON && window.parent !== window) {
    // Display fields serve the poster; payload/championId/id/style let the deck library
    // store a re-editable structure and the simulator's own trait result. Version 1 stays
    // compatible because fields are only added.
    window.parent.postMessage({ type: "jcc:orange-formation", version: 1,
      season: state.season.season_id, versionId: state.season.version_id || "", ...boardPopulation(), storageSaved,
      payload: formationPayload(),
      board: state.board.map((slot) => {
        if (!slot) return null;
        const hero = state.championById.get(slot.championId);
        return { championId: slot.championId, name: hero.name, icon: hero.icon, cost: hero.cost,
          items: slot.items.map((id) => { const item = state.itemById.get(id); return {id, name: item.name, icon: item.icon}; }) };
      }),
      traits: posterTraitRows().map(({trait, count, status}) => ({
        id: trait.id, name: trait.name, count, icon: trait.icon, style: String(status.styleIndex),
        frame: `${UI_ROOT}/${status.styleIndex}.svg`, color: TRAIT_STYLE_COLORS[status.styleIndex],
      })),
    }, location.origin);
  }
}

function readStoredFormation(seasonId) {
  if (DECK_MODE) return null;
  try { return JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${seasonId}`) || "null"); }
  catch { return null; }
}

function fnv1a32(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let hash = 0x811c9dc5;
  bytes.forEach((byte) => {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  });
  return hash >>> 0;
}

function formationCodebook() {
  const units = [...state.champions, ...state.boardUnits].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const items = [...state.items].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const unitIds = units.map((unit) => unit.id);
  const itemIds = items.map((item) => item.id);
  return {
    units,
    items,
    unitIndexes: new Map(unitIds.map((id, index) => [id, index + 1])),
    itemIndexes: new Map(itemIds.map((id, index) => [id, index + 1])),
    hash: fnv1a32(`JCC2|${state.season.season_id}|U:${unitIds.join(",")}|I:${itemIds.join(",")}`),
  };
}

function bytesToBase64Url(bytes) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function normalizeFormationCode(value) {
  const text = String(value || "").trim();
  const hashMatch = text.match(/#lineup=([^&#\s]+)/);
  return hashMatch ? hashMatch[1] : text;
}

function encodePayload(payload = formationPayload()) {
  // Keep existing JCC2 codes unchanged. Extended preview settings use the
  // already supported JSON envelope so sharing never silently drops stars/sides.
  if (state.simulatorControls || payload.board?.some(slot => unitStars(slot) > 1 || slot?.isCarry || slot?.variantId || slot?.guestTraitId)) {
    return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  }
  const codebook = formationCodebook();
  const bytes = new Uint8Array(FORMATION_TOTAL_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, payload.showNames === false ? 0 : FORMATION_FLAG_SHOW_NAMES);
  view.setUint32(1, fnv1a32(payload.season));
  view.setUint32(5, codebook.hash);
  (payload.board || []).slice(0, 28).forEach((slot, slotIndex) => {
    const offset = FORMATION_HEADER_BYTES + (slotIndex * FORMATION_SLOT_BYTES);
    if (!slot) return;
    const unitIndex = codebook.unitIndexes.get(String(slot.championId));
    if (!unitIndex) throw new Error("阵容包含当前赛季不支持的弈子");
    view.setUint16(offset, unitIndex);
    (slot.items || []).slice(0, 3).forEach((itemId, itemIndex) => {
      const itemCode = codebook.itemIndexes.get(String(itemId));
      if (!itemCode) throw new Error("阵容包含当前赛季不支持的装备");
      view.setUint16(offset + 2 + (itemIndex * 2), itemCode);
    });
  });
  view.setUint32(FORMATION_TOTAL_BYTES - FORMATION_CHECKSUM_BYTES, fnv1a32(bytes.slice(0, -FORMATION_CHECKSUM_BYTES)));
  const code = `${FORMATION_CODE_PREFIX}${bytesToBase64Url(bytes)}`;
  if (code.length !== FORMATION_CODE_LENGTH) throw new Error("阵容码生成长度异常");
  return code;
}

function inspectFixedFormation(code) {
  if (!code.startsWith(FORMATION_CODE_PREFIX) || code.length !== FORMATION_CODE_LENGTH) throw new Error("阵容码长度无效");
  const bytes = base64UrlToBytes(code.slice(FORMATION_CODE_PREFIX.length));
  if (bytes.length !== FORMATION_TOTAL_BYTES) throw new Error("阵容码数据无效");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedChecksum = view.getUint32(FORMATION_TOTAL_BYTES - FORMATION_CHECKSUM_BYTES);
  const actualChecksum = fnv1a32(bytes.slice(0, -FORMATION_CHECKSUM_BYTES));
  if (expectedChecksum !== actualChecksum) throw new Error("阵容码校验失败");
  const seasonHash = view.getUint32(1);
  const season = state.catalog.find((candidate) => fnv1a32(candidate.season_id) === seasonHash)?.season_id || null;
  if (!season) throw new Error("阵容码赛季不受支持");
  return { format: "JCC2", code, season, bytes };
}

function decodeFixedFormation(code) {
  const inspected = inspectFixedFormation(code);
  if (inspected.season !== state.season?.season_id) throw new Error("请先切换到阵容码对应赛季");
  const view = new DataView(inspected.bytes.buffer, inspected.bytes.byteOffset, inspected.bytes.byteLength);
  const codebook = formationCodebook();
  if (view.getUint32(5) !== codebook.hash) throw new Error("阵容码与当前赛季资料版本不兼容");
  const board = Array(28).fill(null);
  for (let slotIndex = 0; slotIndex < 28; slotIndex += 1) {
    const offset = FORMATION_HEADER_BYTES + (slotIndex * FORMATION_SLOT_BYTES);
    const unitCode = view.getUint16(offset);
    const itemCodes = [view.getUint16(offset + 2), view.getUint16(offset + 4), view.getUint16(offset + 6)];
    if (!unitCode) {
      if (itemCodes.some(Boolean)) throw new Error("空棋格包含装备数据");
      continue;
    }
    const unit = codebook.units[unitCode - 1];
    if (!unit) throw new Error("阵容码包含未知弈子");
    const items = itemCodes.filter(Boolean).map((itemCode) => {
      const item = codebook.items[itemCode - 1];
      if (!item) throw new Error("阵容码包含未知装备");
      return item.id;
    });
    if (unit.canEquip === false && items.length) throw new Error("棋盘对象不能携带装备");
    board[slotIndex] = { championId: unit.id, items };
  }
  return {
    version: 2,
    season: inspected.season,
    showNames: Boolean(view.getUint8(0) & FORMATION_FLAG_SHOW_NAMES),
    board,
  };
}

function decodeLegacyPayload(code) {
  const bytes = base64UrlToBytes(code);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function inspectFormationCode(value) {
  const code = normalizeFormationCode(value);
  if (code.startsWith(FORMATION_CODE_PREFIX)) return inspectFixedFormation(code);
  const payload = decodeLegacyPayload(code);
  if (!payload?.season || !Array.isArray(payload.board)) throw new Error("旧版阵容码无效");
  return payload;
}

function decodePayload(value) {
  const code = normalizeFormationCode(value);
  return code.startsWith(FORMATION_CODE_PREFIX) ? decodeFixedFormation(code) : decodeLegacyPayload(code);
}

function isTftTeamCode(value) {
  return /^(?:01|02)[0-9a-fA-F]+TFTSet[0-9A-Za-z._]+$/.test(String(value || "").trim());
}

function decodeTftTeamCode(value) {
  const match = String(value || "").trim().match(/^(01|02)([0-9a-fA-F]+)TFTSet/);
  if (!match) throw new Error("云顶阵容码格式无效");
  const width = match[1] === "01" ? 2 : 3;
  const board = Array(28).fill(null);
  const originalBoard = state.board;
  state.board = board;
  try {
    for (let offset = 0; offset + width <= match[2].length && offset / width < 10; offset += width) {
      const token = match[2].slice(offset, offset + width).toLowerCase();
      if (/^0+$/.test(token)) continue;
      const championId = state.tftCodeMap?.[token];
      const hero = state.championById.get(String(championId));
      if (!hero) continue;
      const index = automaticSlot(hero);
      if (index < 0) break;
      board[index] = { championId: String(championId), items: [] };
    }
  } finally {
    state.board = originalBoard;
  }
  if (!board.some(Boolean)) throw new Error("云顶阵容码未匹配到当前赛季弈子");
  return { version: 2, season: state.season.season_id, showNames: true, board, augmentIds: [] };
}

function readHashPayload() {
  const match = location.hash.match(/^#lineup=(.+)$/);
  if (!match) return null;
  try { return inspectFormationCode(match[1]); }
  catch { return null; }
}

function openCodeDialog(mode) {
  state.dialogMode = mode;
  elements.dialogTitle.textContent = mode === "import" ? "导入阵容" : "导出阵容";
  elements.dialogHint.textContent = mode === "import" ? "粘贴阵容码" : "当前阵容码";
  elements.code.value = mode === "import" ? "" : encodePayload(formationPayload());
  elements.code.readOnly = mode === "export";
  elements.confirmCode.textContent = mode === "import" ? "确认导入" : "复制阵容码";
  elements.dialog.showModal();
  elements.code.focus();
  if (mode === "export") elements.code.select();
}

async function handleCodeConfirm() {
  if (state.dialogMode === "export") {
    await copyText(elements.code.value);
    elements.dialog.close();
    return showToast("阵容码已复制", "success");
  }
  try {
    const rawCode = normalizeFormationCode(elements.code.value);
    if (isTftTeamCode(rawCode)) {
      const seasonMatch = rawCode.match(/TFTSet([0-9]+(?:\.[0-9]+)?)/i);
      const targetSeason = seasonMatch ? ({ "16.5": "s16_5", "16": "s16_5" }[seasonMatch[1]] || `s${seasonMatch[1]}`) : state.season.season_id;
      if (targetSeason !== state.season.season_id && state.catalog.some((item) => item.season_id === targetSeason)) await loadSeason(targetSeason);
      if (!state.tftCodeMap) {
        const source = state.tftCodeUrl;
        const codebook = await fetchJson(source).catch(() => null);
        if (source !== state.tftCodeUrl || !elements.dialog.open) return;
        if (!codebook?.codes) throw new Error("当前赛季的云顶阵容码映射不可用");
        state.tftCodeMap = codebook.codes;
      }
      const payload = decodeTftTeamCode(rawCode);
      state.board = hydrateBoard(payload.board);
      syncAutomaticUnits(state.boardUnits.filter(unit => unit.autoPlace).map(unit => [unit, 0]));
      state.traitModes = hydrateTraitModes(payload.traitModes);
      state.selectedAugmentIds = [];
      pushHistory();
      renderAll();
      elements.dialog.close();
      return showToast("云顶阵容码已导入并自动排位", "success");
    }
    const inspected = inspectFormationCode(elements.code.value);
    if (inspected.season !== state.season.season_id) await loadSeason(inspected.season, inspected);
    else {
      const payload = inspected.format === "JCC2" ? decodePayload(inspected.code) : inspected;
      state.board = hydrateBoard(payload.board);
      state.traitModes = hydrateTraitModes(payload.traitModes);
      state.selectedAugmentIds = hydrateAugmentIds(payload.augmentIds);
      state.showNames = payload.showNames !== false;
      elements.showNames.checked = state.showNames;
      pushHistory();
      renderBoard();
      syncLibrarySelectionState();
      renderSelectedAugments();
      persist();
    }
    elements.dialog.close();
    showToast("阵容已导入", "success");
  } catch {
    showToast("阵容码无效或版本不受支持", "error");
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  (document.querySelector('dialog[open]') || document.body).append(area);
  area.select();
  try { if (!document.execCommand("copy")) throw new Error('复制失败'); }
  finally { area.remove(); }
}

async function shareFormation() {
  const url = `${location.origin}${location.pathname}#lineup=${encodePayload(formationPayload())}`;
  await copyText(url);
  history.replaceState(null, "", url);
  showToast("阵容链接已复制", "success");
}

function waitForPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function beginExportProgress(title) {
  elements.exportProgressTitle.textContent = title;
  elements.exportProgressStage.textContent = "正在整理棋盘";
  elements.exportProgressBar.style.width = "10%";
  elements.exportProgress.hidden = false;
  elements.exportProgress.setAttribute("aria-hidden", "false");
  document.body.classList.add("export-running");
  return performance.now();
}

async function updateExportProgress(stage, percent) {
  elements.exportProgressStage.textContent = stage;
  elements.exportProgressBar.style.width = `${Math.max(10, Math.min(100, percent))}%`;
  await waitForPaint();
}

async function finishExportProgress(startedAt) {
  const remaining = Math.max(0, 1100 - (performance.now() - startedAt));
  if (remaining) await delay(remaining);
  elements.exportProgress.hidden = true;
  elements.exportProgress.setAttribute("aria-hidden", "true");
  document.body.classList.remove("export-running");
}

function buildImageCapture(includeTraits, transparentBackground) {
  const capture = document.createElement("div");
  capture.className = `lineup-image-capture ${includeTraits ? "with-traits" : "board-only"}`;
  capture.classList.toggle("is-transparent", transparentBackground);
  if (includeTraits) {
    const traitPanel = document.createElement("aside");
    traitPanel.className = "lineup-image-traits";
    traitPanel.innerHTML = `<div class="lineup-image-trait-title"><span>SYNERGIES</span><strong>阵容羁绊</strong></div>`;
    const traitSummary = elements.traitSummary.cloneNode(true);
    traitSummary.querySelectorAll(".trait-row").forEach((row, index) => {
      if (index >= MAX_EXPORT_TRAITS) row.remove();
    });
    traitPanel.append(traitSummary);
    capture.append(traitPanel);
  }
  const boardPanel = document.createElement("section");
  boardPanel.className = "lineup-image-board";
  const board = elements.board.cloneNode(true);
  board.querySelectorAll(".unit-remove").forEach(button => button.remove());
  boardPanel.append(board);
  capture.append(boardPanel);
  document.body.append(capture);
  return capture;
}

async function exportBoardImage(includeTraits = true, transparentBackground = false) {
  if (!window.htmlToImage?.toPng || !elements.boardCapture) throw new Error("图片导出组件未加载");
  elements.exportImageDialog.close();
  elements.exportImage.disabled = true;
  elements.confirmExportImage.disabled = true;
  const startedAt = beginExportProgress("图片正在导出");
  let capture = null;
  try {
    await updateExportProgress("正在整理棋盘与羁绊", 22);
    capture = buildImageCapture(includeTraits, transparentBackground);
    await updateExportProgress("正在加载字体与图像", 42);
    await document.fonts?.ready;
    await updateExportProgress("正在绘制高清阵容图", 68);
    const dataUrl = await window.htmlToImage.toPng(capture, {
      backgroundColor: transparentBackground ? "transparent" : "#0d101a",
      cacheBust: true,
      pixelRatio: 2,
      style: { position: "static", left: "auto", top: "auto", zIndex: "auto" },
    });
    await updateExportProgress("正在准备下载", 92);
    const link = document.createElement("a");
    link.download = `${state.season.season_id}-lineup.png`;
    link.href = dataUrl;
    link.click();
    await updateExportProgress("导出完成", 100);
    showToast("阵容图已保存", "success");
  } finally {
    capture?.remove();
    elements.exportImage.disabled = false;
    elements.confirmExportImage.disabled = false;
    await finishExportProgress(startedAt);
  }
}

function posterChampionCandidates() {
  const seen = new Set();
  return state.board.flatMap((slot, index) => {
    if (!slot || seen.has(slot.championId)) return [];
    const hero = state.championById.get(slot.championId);
    if (!hero || hero.isBoardUnit) return [];
    seen.add(slot.championId);
    return [{ hero, index }];
  });
}

function defaultPosterChampionId() {
  const carry = state.board.find(slot => slot?.isCarry);
  if (carry) return carry.championId;
  return posterChampionCandidates()
    .sort((a, b) => b.hero.cost - a.hero.cost || a.index - b.index)[0]?.hero.id || null;
}

function normalizedPosterTitle() {
  return String(elements.posterTitle.value || "").trim().slice(0, 24) || POSTER_DEFAULT_TITLE;
}

function posterTitleClass(title) {
  if (title.length > 16) return "is-very-long";
  if (title.length > 12) return "is-long";
  return "";
}

function posterTraitRows() {
  return [...getTraitCounts()].map(([traitId, count]) => {
    const trait = state.traitById.get(traitId);
    if (!trait) return null;
    const status = traitState(trait, count);
    return status.active ? { trait, count, status } : null;
  }).filter(Boolean).sort(compareTraitRows);
}

function posterTraitHtml() {
  const rows = posterTraitRows();
  if (!rows.length) return '<div class="lineup-poster-traits-empty">未激活羁绊</div>';
  const visible = rows.slice(0, MAX_POSTER_TRAITS);
  const overflow = rows.length - visible.length;
  return `${visible.map(({ trait, count, status }) => {
    const frame = status.styleIndex === "unique" ? `${UI_ROOT}/unique.svg` : `${UI_ROOT}/${status.styleIndex}.svg`;
    return `<div class="lineup-poster-trait" style="--trait-color:${TRAIT_STYLE_COLORS[status.styleIndex]}">
      <span class="lineup-poster-trait-badge"><img src="${frame}" alt="" />${trait.icon ? `<img class="lineup-poster-trait-icon" src="${escapeHtml(trait.icon)}" alt="" />` : ""}</span>
      <span class="lineup-poster-trait-count">${count}</span>
      <strong>${escapeHtml(trait.name)}</strong>
    </div>`;
  }).join("")}${overflow > 0 ? `<div class="lineup-poster-trait lineup-poster-trait-more"><b>+${overflow}</b><strong>个羁绊</strong></div>` : ""}`;
}

function posterAugmentHtml() {
  const augments = state.selectedAugmentIds
    .map((id) => state.augmentById.get(id))
    .filter(Boolean)
    .slice(0, MAX_SELECTED_AUGMENTS);
  if (!augments.length) return '<div class="lineup-poster-augments-empty">未选择强化符文</div>';
  return augments.map((augment) => `
    <div class="lineup-poster-augment augment-tier-${escapeHtml(augment.tier)}">
      <img src="${escapeHtml(augment.posterIcon || augment.icon)}" alt="" data-fallback-src="${escapeHtml(augment.icon)}" />
      <span><small>${escapeHtml(AUGMENT_TIER_LABELS[augment.tier] || augment.tierLabel)}</small><strong>${escapeHtml(augment.name)}</strong></span>
    </div>`).join("");
}

function posterBoardClone() {
  const board = elements.board.cloneNode(true);
  board.removeAttribute("id");
  board.querySelectorAll(".unit-remove").forEach(button => button.remove());
  board.classList.remove("hide-names");
  board.classList.add("lineup-poster-hex-board");
  board.querySelectorAll(".hex-cell").forEach((cell) => {
    cell.removeAttribute("draggable");
    cell.setAttribute("type", "button");
    cell.setAttribute("tabindex", "-1");
    cell.removeAttribute("role");
    cell.removeAttribute("aria-label");
    const hero = state.championById.get(cell.dataset.heroId);
    const portrait = cell.querySelector(".unit-portrait-image");
    if (hero && portrait) {
      portrait.dataset.fallbackSrc = hero.icon;
      portrait.src = variantFor(hero, state.board[Number(cell.dataset.slotIndex)])?.icon || hero.posterIcon || hero.icon;
    }
  });
  return board;
}

function buildPosterCapture(title, championId) {
  const hero = state.championById.get(championId) || state.championById.get(defaultPosterChampionId());
  const units = state.board.filter(Boolean);
  const selectedAugmentCount = state.selectedAugmentIds.filter((id) => state.augmentById.has(id)).length;
  const poster = document.createElement("section");
  poster.className = "lineup-poster-capture";
  poster.style.setProperty("--poster-width", `${POSTER_WIDTH}px`);
  poster.style.setProperty("--poster-height", `${POSTER_HEIGHT}px`);
  poster.innerHTML = `
    <div class="lineup-poster-background">
      ${hero?.splash ? `
        <img class="lineup-poster-background-fill" src="${escapeHtml(hero.splash)}" alt="" data-fallback-src="${escapeHtml(hero.icon)}" />
        <img class="lineup-poster-background-art" src="${escapeHtml(hero.splash)}" alt="" data-fallback-src="${escapeHtml(hero.icon)}" />` : ""}
    </div>
    <div class="lineup-poster-overlay"></div>
    <header class="lineup-poster-header">
      <div class="lineup-poster-season"><span>${escapeHtml(state.season.display_name)}</span><b>${escapeHtml(state.season.game_version || "")}</b></div>
      <h1 class="${posterTitleClass(title)}">${escapeHtml(title)}</h1>
      <div class="lineup-poster-summary"><span>${units.length} 个单位</span><i></i><span>${posterTraitRows().length} 个激活羁绊</span><i></i><span>${selectedAugmentCount} 个强化符文</span></div>
    </header>
    <div class="lineup-poster-board-panel"><div class="lineup-poster-board-slot"></div></div>
    <section class="lineup-poster-insights">
      <section class="lineup-poster-traits-panel">
        <div class="lineup-poster-section-title"><span>SYNERGIES</span><strong>阵容羁绊</strong></div>
        <div class="lineup-poster-traits">${posterTraitHtml()}</div>
      </section>
      <section class="lineup-poster-augments-panel">
        <div class="lineup-poster-section-title"><span>AUGMENTS</span><strong>强化符文推荐</strong></div>
        <div class="lineup-poster-augments">${posterAugmentHtml()}</div>
      </section>
    </section>
    <footer class="lineup-poster-footer">
      <div class="lineup-poster-footer-line"></div>
      <div class="lineup-poster-brand"><img src="${UI_ROOT}/poster-brand.png" alt="" /><span><strong>金铲铲阵容库</strong></span></div>
    </footer>`;
  poster.querySelector(".lineup-poster-board-slot").append(posterBoardClone());
  return poster;
}

function fitPosterPreview() {
  const poster = elements.posterPreview.querySelector(".lineup-poster-capture");
  if (!poster) return;
  const scale = elements.posterPreview.clientWidth / POSTER_WIDTH;
  poster.style.transform = `scale(${scale})`;
  elements.posterPreview.style.height = `${POSTER_HEIGHT * scale}px`;
}

function renderPosterPreview() {
  const title = normalizedPosterTitle();
  elements.posterTitleCount.textContent = String(elements.posterTitle.value.length);
  elements.posterPreview.replaceChildren(buildPosterCapture(title, state.posterChampionId));
  requestAnimationFrame(fitPosterPreview);
}

function renderPosterChampionPicker() {
  const candidates = posterChampionCandidates();
  if (!candidates.some(({ hero }) => hero.id === state.posterChampionId)) {
    state.posterChampionId = defaultPosterChampionId();
  }
  elements.posterChampionPicker.innerHTML = candidates.map(({ hero }) => `
    <button class="poster-champion-option ${hero.id === state.posterChampionId ? "is-selected" : ""}" type="button" data-poster-champion-id="${escapeHtml(hero.id)}" title="${escapeHtml(hero.name)}">
      <img src="${escapeHtml(hero.icon)}" alt="" /><span>${escapeHtml(hero.name)}</span>
    </button>`).join("");
}

function openPosterDialog(keepSettings = false) {
  if (!state.board.some(Boolean)) return showToast("请先配置阵容");
  if (!keepSettings) {
    state.posterChampionId = defaultPosterChampionId();
    elements.posterTitle.value = POSTER_DEFAULT_TITLE;
  }
  syncPosterLastResult();
  renderPosterChampionPicker();
  renderPosterPreview();
  elements.posterExportDialog.showModal();
  requestAnimationFrame(fitPosterPreview);
}

async function preparePosterImages(poster) {
  await Promise.all([...poster.querySelectorAll("img")].map(async (image) => {
    try {
      if (!image.complete) await new Promise((resolve, reject) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", reject, { once: true });
      });
      await image.decode?.();
    } catch {
      const fallback = image.dataset.fallbackSrc;
      if (fallback && image.src !== new URL(fallback, location.href).href) {
        image.src = fallback;
        try { await image.decode?.(); } catch { image.hidden = true; }
      } else {
        image.hidden = true;
      }
    }
  }));
}

function safePosterFilename(value) {
  return String(value || POSTER_DEFAULT_TITLE).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-").slice(0, 40);
}

function posterTitleLines(context, title, maxWidth) {
  const lines = [""];
  [...title].forEach((character) => {
    const index = lines.length - 1;
    const candidate = lines[index] + character;
    if (lines[index] && context.measureText(candidate).width > maxWidth && lines.length < 2) lines.push(character);
    else lines[index] = candidate;
  });
  return lines;
}

async function rasterizePosterTitle(poster) {
  const heading = poster.querySelector(".lineup-poster-header h1");
  if (!heading) return;
  const title = heading.textContent || POSTER_DEFAULT_TITLE;
  const fontSize = heading.classList.contains("is-very-long") ? 50 : heading.classList.contains("is-long") ? 61 : 72;
  await document.fonts?.load(`${fontSize}px "Source Han Serif SC Poster"`, title);
  const canvas = document.createElement("canvas");
  canvas.width = 1040;
  canvas.height = 122;
  const context = canvas.getContext("2d");
  context.font = `850 ${fontSize}px "Source Han Serif SC Poster", "Noto Serif SC", serif`;
  context.fillStyle = "#f6e3ad";
  context.textBaseline = "top";
  context.shadowColor = "rgba(0, 0, 0, .68)";
  context.shadowBlur = 20;
  context.shadowOffsetY = 5;
  const lineHeight = fontSize * 1.12;
  posterTitleLines(context, title, 1020).forEach((line, index) => context.fillText(line, 0, index * lineHeight, 1020));
  const image = document.createElement("img");
  image.className = "lineup-poster-title-image";
  image.src = canvas.toDataURL("image/png");
  image.alt = title;
  heading.replaceWith(image);
}

async function exportPortraitPoster() {
  if (!window.htmlToImage?.toPng) throw new Error("图片导出组件未加载");
  elements.posterExportDialog.close();
  const startedAt = beginExportProgress("海报正在生成");
  let poster = null;
  let result = null;
  elements.exportPoster.disabled = true;
  elements.confirmExportPoster.disabled = true;
  try {
    const title = normalizedPosterTitle();
    poster = buildPosterCapture(title, state.posterChampionId);
    poster.classList.add("is-exporting");
    document.body.append(poster);
    await updateExportProgress("正在排版阵容海报", 20);
    await document.fonts?.ready;
    await updateExportProgress("正在绘制标题与背景", 42);
    await rasterizePosterTitle(poster);
    await preparePosterImages(poster);
    await updateExportProgress("正在合成高清海报", 68);
    const blob = await window.htmlToImage.toBlob(poster, {
      backgroundColor: "#0b0d12",
      cacheBust: true,
      pixelRatio: 1,
      skipFonts: true,
      width: POSTER_WIDTH,
      height: POSTER_HEIGHT,
      style: { position: "static", left: "auto", top: "auto", zIndex: "auto", transform: "none" },
    });
    if (!(blob instanceof Blob) || !blob.size) throw new Error("海报生成失败，请重试");
    await updateExportProgress("海报已生成", 100);
    result = storePosterResult(blob, `${state.season.season_id}-${safePosterFilename(title)}-poster.png`);
  } finally {
    poster?.remove();
    elements.exportPoster.disabled = !state.board.some(Boolean);
    elements.confirmExportPoster.disabled = false;
    await finishExportProgress(startedAt);
  }
  presentPosterResult(result, { autoDownload: !isTouchDevice() });
}

// The generated PNG stays in memory (never uploaded), so a blocked or failed save can be retried without regenerating.
function storePosterResult(blob, filename) {
  const previous = state.posterResult;
  const file = typeof File === "function" ? new File([blob], filename, { type: "image/png" }) : null;
  state.posterResult = { blob, file, filename, url: URL.createObjectURL(blob), createdAt: new Date(), requested: false };
  // An opened tab or in-flight download may still read the previous URL for a moment.
  if (previous) setTimeout(() => URL.revokeObjectURL(previous.url), 60000);
  return state.posterResult;
}

function isTouchDevice() {
  return matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function canSharePosterFile(result) {
  try { return Boolean(result.file && navigator.share && navigator.canShare?.({ files: [result.file] })); } catch { return false; }
}

function formatPosterSize(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatPosterTime(date) {
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function setPosterSaveStep(step, message) {
  const order = ["generated", "requested", "confirm"];
  const reached = order.indexOf(step);
  elements.posterResultDialog.querySelectorAll("[data-poster-step]").forEach((node) => {
    const index = order.indexOf(node.dataset.posterStep);
    node.classList.toggle("is-done", index <= reached && index < 2);
    node.classList.toggle("is-current", index === reached + 1);
  });
  elements.posterResultStatus.textContent = message;
}

function posterRequestedMessage(viaShare) {
  return viaShare
    ? "已交给系统分享面板。请在所选应用（如“存储图像”或相册）中确认是否保存成功。"
    : "已向浏览器发起下载请求。请在浏览器下载栏或“文件”中确认；没有看到文件时，可重新下载或打开原图另存。";
}

function presentPosterResult(result, { autoDownload = false } = {}) {
  if (!result) return;
  const touch = isTouchDevice();
  const canShare = canSharePosterFile(result);
  elements.posterResultImage.src = result.url;
  elements.posterOpen.href = result.url;
  elements.posterDownload.href = result.url;
  elements.posterDownload.download = result.filename;
  elements.posterResultFilename.textContent = result.filename;
  elements.posterResultSize.textContent = `${formatPosterSize(result.blob.size)} · ${formatPosterTime(result.createdAt)} 生成`;
  elements.posterShare.hidden = !canShare;
  elements.posterDownload.classList.toggle("primary-button", !canShare);
  elements.posterDownload.classList.toggle("text-button", canShare);
  elements.posterDownload.querySelector("span").textContent = result.requested ? "重新下载" : "下载 PNG";
  elements.posterResultTip.textContent = touch
    ? "也可以长按左侧海报图片保存到相册；微信等内置浏览器无法下载时，请先“打开原图”。"
    : "海报仅在本机浏览器生成，不会上传到服务器；关闭本窗口后仍可从导出面板再次查看。";
  if (result.requested) {
    setPosterSaveStep("requested", posterRequestedMessage(false));
  } else {
    setPosterSaveStep("generated", canShare
      ? "图片已在浏览器中生成，尚未保存。点击“保存到相册 / 分享”选择保存位置，或长按图片保存。"
      : touch
        ? "图片已在浏览器中生成，尚未保存。点击“下载 PNG”，或长按图片保存到相册。"
        : "图片已在浏览器中生成，尚未保存。点击“下载 PNG”保存到本机。");
  }
  if (!elements.posterResultDialog.open) elements.posterResultDialog.showModal();
  if (autoDownload && !result.requested) elements.posterDownload.click();
}

function syncPosterLastResult() {
  const result = state.posterResult;
  elements.posterLastResult.hidden = !result;
  if (result) elements.posterLastResultMeta.textContent = `${formatPosterTime(result.createdAt)} · ${formatPosterSize(result.blob.size)}`;
}

function markPosterRequested(viaShare = false) {
  const result = state.posterResult;
  if (!result) return;
  result.requested = true;
  elements.posterDownload.querySelector("span").textContent = "重新下载";
  setPosterSaveStep("requested", posterRequestedMessage(viaShare));
}

async function sharePosterResult() {
  const result = state.posterResult;
  if (!result?.file || elements.posterShare.disabled) return;
  elements.posterShare.disabled = true;
  try {
    // Called straight from the click so the share sheet keeps the user gesture.
    await navigator.share({ files: [result.file] });
    markPosterRequested(true);
  } catch (error) {
    elements.posterResultStatus.textContent = error?.name === "AbortError"
      ? "已取消分享，海报仍保留在这里，可以重新保存。"
      : "当前浏览器暂时无法分享图片。请长按图片保存，或使用“下载 PNG”“打开原图”。";
  } finally {
    elements.posterShare.disabled = false;
  }
}

function skillTone(label) {
  if (/生命|治疗|回复/.test(label)) return "health";
  if (/攻击速度|攻速|护盾/.test(label)) return "gold";
  if (/物理|攻击力/.test(label)) return "physical";
  return "magic";
}

function skillDescriptionHtml(skill, selectedStar) {
  const byStar = skill.extensions?.description_by_star;
  if (selectedStar && byStar && !byStar[selectedStar]) return `暂无${selectedStar}星技能描述`;
  const text = byStar?.[selectedStar] || skill.description || "";
  // Only pair numeric runs if all non-numeric text is identical. For skills
  // with different mechanics by star, show the actual text for the chosen star.
  const versions = [1, 2, 3, 4].map(star => byStar?.[star]).filter(Boolean);
  const split = value => value.split(/(\d+(?:\.\d+)?%?)/g);
  const chunks = split(text);
  const rows = versions.map(split);
  if (rows.length < 2 || !rows.every(row => row.length === chunks.length &&
      row.every((part, i) => i % 2 || part === chunks[i]))) {
    return text === skill.description ? richTextHtml(skill.description, skill.description_tokens) : richTextHtml(text);
  }
  return chunks.map((part, i) => {
    if (i % 2 === 0) return richTextHtml(part);
    const sequence = rows.map(row => row[i]);
    if (new Set(sequence).size < 2) return escapeHtml(part);
    const after = chunks[i + 1].replace(/^\(?【[^】]+】\)?/, "");
    const label = after.match(/^.{0,6}?(攻击速度|生命值|护盾|物理伤害|魔法伤害)/)?.[1] || chunks[i - 1].slice(-6);
    return `<b class="skill-${skillTone(label)}">${escapeHtml(selectedStar ? part : sequence.join("/"))}</b>`;
  }).join("");
}

function skillValuesHtml(skill, star) {
  const rawValues = String(skill.raw_values || "").split("|");
  const rows = (skill.variables || []).map(variable => {
    const values = Object.entries(variable.values || {}).filter(([, value]) => value != null && value !== "");
    if (!values.length) return "";
    const label = String(variable.label || "").split(/[:：]/)[0];
    const levelShown = star || (variable.values[2] != null ? 2 : 1);
    const series = values.map(([level, value]) => level === String(levelShown)
      ? `<b>${escapeHtml(value)}</b>` : escapeHtml(value)).join("/");
    const current = variable.values[levelShown];
    const raw = rawValues.find(line => line.split(/[:：]/)[0].trim() === label) || "";
    const marker = raw.match(/【[^】]+】/)?.[0];
    const icon = marker ? richTextHtml(marker) : "";
    // A few skills list a bonus series but display base + bonus in prose.
    // Only show a formula when both the source expression and star total agree.
    const base = raw.match(/=\s*(\d+)%\s*\+\s*\d+%/)?.[1];
    const total = Number(base) + Number.parseFloat(current);
    const formula = base && /^\d+%$/.test(current) && skill.extensions?.description_by_star?.[levelShown]?.includes(`${total}%`)
      ? `<b class="skill-${skillTone(label)}">${total}%</b>${icon} = ${base}% + ` : "";
    const tone = formula ? "magic" : skillTone(label);
    return `<div class="skill-value"><span>${escapeHtml(label)}${current != null ? `：${formula}<b class="skill-${tone}">${escapeHtml(current)}</b>${icon}` : ""}</span><span>[${series}]</span></div>`;
  }).join("");
  return rows ? `<div class="skill-values">${rows}</div>` : "";
}

function showHeroPopover(heroId, anchor) {
  const hero = state.championById.get(heroId);
  if (!hero) return;
  const slot = state.board[Number(anchor.dataset.slotIndex)];
  const star = slot ? unitStars(slot) : null;
  const variant = variantFor(hero, slot);
  const traits = (hero.isBoardUnit ? hero.boardUnitTraitIds : slotTraits(hero, slot))
    .map(id => state.traitById.get(id)).filter(Boolean);
  const stats = hero.statsByStar?.[star] || hero.stats || {};
  const skill = hero.skill;
  const skillIcon = skill?.image?.optimized_local_path || skill?.image?.local_path;
  const range = Number(stats.attack_range);
  const color = hero.isBoardUnit ? "#409d9b" : costColor(hero.cost);
  const cost = hero.isBoardUnit ? (hero.populationUnverified ? "人口待核定" : `${hero.unitSlots} 人口`)
    : `<img src="${UI_ROOT}/gold.png" alt="费用" />${hero.cost}${star > 1 ? ` × ${3 ** (star - 1)} = ${unitCost(slot)}` : ""}`;
  const mana = stats.max_mana > 0
    ? `<span class="mana">${richTextHtml("【法力值】")}${escapeHtml(stats.initial_mana ?? 0)}/${escapeHtml(stats.max_mana)}</span>` : "";
  elements.popover.innerHTML = `
    <div class="hero-detail-cover${hero.isBoardUnit ? " is-object" : ""}" style="--hero-cost:${color}">
      <img class="hero-splash" src="${escapeHtml(variant?.icon || hero.splash)}" alt="" />
      <div class="hero-detail-top">
        <h3>${escapeHtml(variant?.name || hero.name)}${star && !hero.isBoardUnit ? `<small>${star}星${slot.isCarry ? " · 主C" : ""}</small>` : ""}</h3>
        <div class="hero-role">${escapeHtml(hero.role)}
          ${range > 0 ? `<div class="hero-range" role="img" aria-label="射程 ${range} 格">${Array.from({length: 5}, (_, i) => i < range ? "<i></i>" : '<i class="empty"></i>').join("")}${range > 5 ? `<small>${range}</small>` : ""}</div>` : ""}
        </div>
      </div>
      <div class="hero-detail-traits">${traits.map(trait => `<span>${trait.icon ? `<img src="${escapeHtml(trait.icon)}" alt="" />` : ""}${escapeHtml(trait.name)}</span>`).join("")}</div>
      <span class="hero-detail-cost">${cost}</span>
    </div>
    <div class="hero-detail-body">
      ${skill ? `<div class="skill-heading">${skillIcon ? `<img src="${escapeHtml(seasonAsset(skillIcon))}" alt="" />` : ""}<strong>${escapeHtml(skill.name)}</strong>${mana}</div>
      <p class="skill-description">${skillDescriptionHtml(skill, star)}</p>
      ${skillValuesHtml(skill, star)}` : '<p class="skill-description">暂无技能资料</p>'}
      ${hero.availability?.type === "unlock" ? `<div class="unlock-box"><img src="${UI_ROOT}/unlock.png" alt="" /><strong>解锁条件</strong><p>${escapeHtml(hero.availability.description || "满足赛季解锁条件")}</p></div>` : ""}
      ${hero.isBoardUnit ? `<div class="object-rule">${escapeHtml(boardUnitAllowance(hero) ? `已放置 ${countPlacedUnit(hero.id)} / ${boardUnitAllowance(hero)}` : boardUnitRequirementText(hero))}${!hero.canEquip ? " · 不能携带装备" : ""}</div>` : ""}
      ${hero.variants?.length ? `<div class="variant-list">${hero.variants.map(v => `<img src="${escapeHtml(v.icon)}" alt="${escapeHtml(v.name)}" />`).join("")}</div>` : ""}
    </div>`;
  showPopover(anchor);
}

function itemStatsHtml(item) {
  const stats = item.statValues;
  if (!stats.length || stats.some(stat => !stat || !Object.hasOwn(STAT_MARKERS, stat.source_label) || stat.value == null)) {
    return richTextHtml(item.stats);
  }
  const order = (item.recipe.component_ids || []).flatMap(id =>
    state.itemById.get(String(id))?.statValues?.map(value => value.stat) || []);
  const rank = stat => order.includes(stat.stat) ? order.indexOf(stat.stat) : order.length;
  return [...stats].sort((a, b) => rank(a) - rank(b)).map(stat => {
    const number = `${Number(stat.value) >= 0 ? "+" : ""}${stat.value}${stat.unit === "percent" ? "%" : ""}`;
    return `<span>${richTextHtml(`【${stat.source_label}】`)}${escapeHtml(number)}</span>`;
  }).join("");
}

function itemEffectsHtml(item) {
  const stats = item.stats.trim();
  let description = item.description.trim();
  if (stats && description.startsWith(stats)) description = description.slice(stats.length).trim();
  const lines = [];
  if (description) lines.push(richTextHtml(description, description === item.description ? item.descriptionTokens : null));
  const seen = new Set([description]);
  for (const effect of item.effects) {
    const text = (typeof effect === "string" ? effect : effect.description || effect.text || "").trim();
    if (!text || seen.has(text) || description.includes(text)) continue;
    seen.add(text);
    lines.push(richTextHtml(text, effect.description_tokens || effect.text_tokens));
  }
  return lines.join("<br>");
}

function showItemPopover(itemId, anchor) {
  const item = state.itemById.get(itemId);
  if (!item) return;
  const components = recipeParts(item);
  const stats = itemStatsHtml(item);
  const effects = itemEffectsHtml(item);
  elements.popover.innerHTML = `<div class="item-detail">
    <div class="item-detail-heading"><img src="${escapeHtml(item.icon)}" alt="" /><div><h3>${escapeHtml(item.name)}</h3>${components.length ? `<div class="item-recipe">${components.map(component => `<img src="${escapeHtml(component.icon)}" alt="${escapeHtml(component.name)}" />`).join("<b>+</b>")}</div>` : ""}</div></div>
    ${stats ? `<div class="item-stats">${stats}</div>` : ""}
    ${effects || !stats ? `<p class="item-description">${effects || "暂无装备说明"}</p>` : ""}
  </div>`;
  showPopover(anchor);
}

function showAugmentPopover(augmentId, anchor) {
  const augment = state.augmentById.get(augmentId);
  if (!augment) return;
  elements.popover.innerHTML = `<div class="augment-detail augment-tier-${escapeHtml(augment.tier)}">
    <div class="augment-detail-heading"><img src="${escapeHtml(augment.icon)}" alt="" /><div><span>${escapeHtml(AUGMENT_TIER_LABELS[augment.tier] || augment.tierLabel)}</span><h3>${escapeHtml(augment.name)}</h3></div><b>${escapeHtml(augment.categoryLabel)}</b></div>
    <p>${richTextHtml(augment.description, augment.descriptionTokens)}</p>
    ${augment.appearanceStages.length
      ? `<div class="augment-detail-stages">${augment.appearanceStages.map((stage) => `<span>${escapeHtml(stage)}</span>`).join("")}</div>`
      : (augment.stageDataStatus === "unavailable" ? '<div class="augment-detail-stages is-unavailable">暂无可信出现时机数据</div>' : "")}
  </div>`;
  showPopover(anchor);
}

function traitMembersHtml(traitId) {
  const placed = new Set(state.board.filter(Boolean).map(slot => slot.championId));
  const seen = new Set();
  const members = state.champions.filter(hero => {
    const family = hero.baseChampionId || hero.id;
    if (seen.has(family) || !(hero.traitIds.includes(traitId) ||
        state.board.some(slot => slot?.championId === hero.id && slot.guestTraitId === traitId))) return false;
    seen.add(family);
    return true;
  });
  if (!members.length) return "";
  return `<div class="trait-members">${members.map(hero => `<span class="trait-member${placed.has(hero.id) ? " is-placed" : ""}" style="--member-color:${costColor(hero.cost)}">
    <img src="${escapeHtml(hero.icon)}" alt="${escapeHtml(hero.name)}" />
    ${hero.availability?.type === "unlock" ? `<img class="member-unlock" src="${UI_ROOT}/unlock.png" alt="解锁弈子" />` : ""}
  </span>`).join("")}</div>`;
}

function showTraitPopover(traitId, anchor) {
  const trait = state.traitById.get(traitId);
  if (!trait) return;
  const count = getTraitCounts().get(traitId) || 0;
  const status = traitState(trait, count);
  const breakpoints = selectedTraitBreakpoints(trait);
  const description = trait.description.trim();
  const showIntro = description && !description.startsWith("(" + breakpoints[0]?.min_units + ")");
  const tiers = breakpoints.map((point, index) => {
    const raw = (point.effect || point.description || "").trim();
    if (!raw || (showIntro && raw === description)) return "";
    const text = raw.replace(/^[（(]\d+[）)]\s*/, "")
      .replace(/\s+属性：(?:0%?(?:【[^】]+】)+[，, ]*)+$/, "")
      .replace(/(%(?:【[^】]+】)+)%/g, "$1");
    const color = TRAIT_STYLE_COLORS[TRAIT_STYLE_INDEX[point.style] || Math.min(index + 1, 4)];
    return `<div class="trait-detail-tier${point === status.active ? " is-active" : ""}" style="--level-color:${color}">
      <strong>${escapeHtml(point.min_units)}</strong><span>${richTextHtml(text, text === raw ? point.effect_tokens || point.description_tokens : null)}</span>
    </div>`;
  }).join("");
  elements.popover.innerHTML = `<div class="trait-detail">
    <div class="trait-detail-heading">
      ${trait.icon ? `<img src="${escapeHtml(trait.icon)}" alt="" />` : ""}
      <h3>${escapeHtml(trait.name)}</h3>
      ${count ? `<small>已上阵 ${count}${escapeHtml(trait.counting?.count_label || "")}</small>` : ""}
    </div>
    ${showIntro ? `<p class="trait-detail-description">${richTextHtml(trait.description, trait.descriptionTokens)}</p>` : ""}
    ${tiers ? `<div class="trait-detail-tiers">${tiers}</div>` : ""}
    ${traitMembersHtml(traitId)}
  </div>`;
  showPopover(anchor);
}

let detailAnchor = null;

function showPopover(anchor) {
  if (detailAnchor !== anchor) hidePopover();
  detailAnchor = anchor;
  const popover = elements.popover;
  anchor.setAttribute("aria-describedby", popover.id);
  popover.hidden = false;
  popover.scrollTop = 0;
  const rect = anchor.getBoundingClientRect();
  const { width, height } = popover.getBoundingClientRect();
  const table = anchor.closest(".recipe-matrix")?.getBoundingClientRect();
  const side = table && (table.left >= width + 18 || table.right + width + 18 <= innerWidth) ? table : rect;
  const left = side.right + width + 18 <= innerWidth ? side.right + 8 : side.left - width - 8;
  const top = rect.top + height > innerHeight - 10 ? innerHeight - height - 10 : rect.top;
  popover.style.left = `${Math.max(10, Math.min(left, innerWidth - width - 10))}px`;
  popover.style.top = `${Math.max(10, top)}px`;
}

function hidePopover() {
  detailAnchor?.removeAttribute("aria-describedby");
  detailAnchor = null;
  elements.popover.hidden = true;
}

function showToast(message, variant = 'warning') {
  window.jccNotify.show(message, { variant, title: message.includes('复制') && variant === 'success' ? '复制成功' : undefined });
}

elements.seasonSwitcher.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-season-id]");
  if (!button || button.dataset.seasonId === state.season?.season_id) return;
  try {
    const seasonId = button.dataset.seasonId;
    if (location.hash.startsWith("#lineup=")) {
      history.replaceState(null, "", `${location.pathname}${location.search}`);
    }
    await refreshCatalog();
    await loadSeason(seasonId);
  }
  catch (error) { showToast(error.message, "error"); }
});

elements.costFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-cost]");
  if (!button) return;
  state.costFilter = button.dataset.cost;
  renderFilters();
  renderHeroes();
});

function setTraitFilterMenu(open) {
  elements.traitFilterMenu.hidden = !open;
  elements.traitFilterButton.setAttribute("aria-expanded", String(open));
  elements.traitFilterPicker.classList.toggle("is-open", open);
}

elements.traitFilterButton.addEventListener("click", () => {
  setTraitFilterMenu(elements.traitFilterMenu.hidden);
});

elements.traitFilterMenu.addEventListener("click", (event) => {
  const option = event.target.closest("[data-trait-filter]");
  if (!option) return;
  state.traitFilters.clear();
  if (option.dataset.traitFilter !== "all") state.traitFilters.add(option.dataset.traitFilter);
  setTraitFilterMenu(false);
  renderFilters();
  renderHeroes();
  elements.traitFilterButton.focus();
});

elements.traitFilterClear.addEventListener("click", () => {
  state.traitFilters.clear();
  setTraitFilterMenu(false);
  renderFilters();
  renderHeroes();
  elements.traitFilterButton.focus();
});

document.addEventListener("pointerdown", (event) => {
  if (!elements.traitFilterPicker.contains(event.target)) setTraitFilterMenu(false);
  closeOtherBoardMenus(event.target);
});

function closeOtherBoardMenus(target) {
  for (const menu of document.querySelectorAll(".board-tools details[open]")) {
    if (!menu.contains(target)) menu.open = false;
  }
}
document.addEventListener("focusin", event => closeOtherBoardMenus(event.target));

elements.itemTabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-item-category]");
  if (!button) return;
  state.itemCategory = button.dataset.itemCategory;
  renderFilters();
  renderItems();
});

elements.libraryModeTabs.forEach((button) => button.addEventListener("click", () => {
  if (button.dataset.libraryMode === "augments" && !state.augments.length) return;
  state.libraryMode = button.dataset.libraryMode;
  renderLibraryMode();
}));

elements.augmentLibraryControls.addEventListener("click", (event) => {
  const button = event.target.closest("[data-augment-filter-key]");
  if (!button) return;
  const key = button.dataset.augmentFilterKey;
  const value = button.dataset.augmentFilterValue;
  state[key] = state[key] === value ? "all" : value;
  renderAugments();
});

elements.heroSearch.addEventListener("input", () => { state.heroSearch = elements.heroSearch.value; renderHeroes(); });
elements.itemSearch.addEventListener("input", () => { state.itemSearch = elements.itemSearch.value; renderItems(); });
elements.augmentSearch.addEventListener("input", () => { state.augmentSearch = elements.augmentSearch.value; renderAugments(); });
elements.heroGroups.addEventListener("click", (event) => {
  const button = event.target.closest("[data-hero-id]");
  if (button) addChampion(button.dataset.heroId);
});
elements.itemGrid.addEventListener("pointerover", event => {
  if (event.pointerType !== "touch") highlightRecipe(event.target.closest("[data-row]"));
});
elements.itemGrid.addEventListener("pointerleave", () => highlightRecipe());
elements.itemGrid.addEventListener("focusin", event => {
  const cell = event.target.closest("[data-row]");
  if (!cell) return;
  const previous = elements.itemGrid.querySelector('[data-row][tabindex="0"]');
  if (previous) previous.tabIndex = -1;
  cell.tabIndex = 0;
  highlightRecipe(cell);
});
elements.itemGrid.addEventListener("focusout", () => highlightRecipe());
elements.itemGrid.addEventListener("keydown", event => {
  const cell = event.target.closest("[data-row]");
  if (!cell || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  const axis = event.key === "ArrowLeft" || event.key === "ArrowRight" ? "row" : "column";
  const line = [...elements.itemGrid.querySelectorAll(`button[data-${axis}="${cell.dataset[axis]}"]`)];
  const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
  line[line.indexOf(cell) + step]?.focus();
});
elements.itemGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-item-id]");
  if (!button) return;
  state.selectedItemId = state.selectedItemId === button.dataset.itemId ? null : button.dataset.itemId;
  syncLibrarySelectionState();
  if (state.selectedItemId && button.hasAttribute("data-row")) highlightRecipe(button);
});
elements.augmentGroups.addEventListener("click", (event) => {
  const button = event.target.closest("[data-augment-id]");
  if (button) toggleAugment(button.dataset.augmentId);
});
elements.selectedAugmentList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-augment-id]");
  if (button) toggleAugment(button.dataset.removeAugmentId);
});

elements.board.addEventListener("error", event => {
  const image = event.target;
  if (!image.matches(".unit-portrait-image[data-fallback-src]")) return;
  const fallback = image.dataset.fallbackSrc;
  delete image.dataset.fallbackSrc;
  if (fallback && fallback !== image.getAttribute("src")) image.src = fallback;
}, true);

elements.boardOptions.addEventListener("change", event => {
  const select = event.target.closest("[data-unit-choice]");
  if (!select) return;
  setUnitChoice(Number(select.dataset.unitChoice), select.value);
  elements.boardOptions.querySelector(`[data-unit-choice="${select.dataset.unitChoice}"]`)?.focus({preventScroll: true});
});
elements.boardOptions.addEventListener("click", event => {
  const restore = event.target.closest("[data-restore-unit]");
  if (restore) addChampion(restore.dataset.restoreUnit);
});
elements.touchActions.addEventListener("click", event => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  const index = Number(event.target.closest("[data-touch-index]").dataset.touchIndex);
  if (action === "star") cycleUnitStars(index);
  if (action === "carry") toggleCarry(index);
  if (action === "remove") removeUnit(index);
  if (action === "unequip") {
    const itemIndex = Number(event.target.closest("[data-item-index]").dataset.itemIndex);
    mutate(() => { state.board[index].items.splice(itemIndex, 1); });
  }
});

let lastTap = null;
elements.board.addEventListener("dblclick", event => {
  if (state.selectedItemId || event.target.closest("button, .unit-item") || window.matchMedia("(hover: none)").matches) return;
  const cell = event.target.closest(".has-unit");
  if (cell) toggleCarry(Number(cell.dataset.slotIndex));
});

elements.board.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove-unit]");
  if (remove) { removeUnit(Number(remove.dataset.removeUnit)); return; }
  const stars = event.target.closest("[data-cycle-stars]");
  if (stars) {
    const index = Number(stars.dataset.cycleStars);
    cycleUnitStars(index);
    elements.board.querySelector(`[data-cycle-stars="${index}"]`)?.focus({preventScroll: true});
    return;
  }
  const itemChip = event.target.closest(".unit-item");
  if (itemChip) return;
  const cell = event.target.closest("[data-slot-index]");
  if (cell && !state.selectedItemId && window.matchMedia("(hover: none)").matches) {
    const index = Number(cell.dataset.slotIndex);
    const slot = state.board[index];
    state.touchUnit = slot;
    if (slot && lastTap?.slot === slot && event.timeStamp - lastTap.time < 420) {
      lastTap = null;
      toggleCarry(index);
    } else {
      lastTap = slot ? {slot, time: event.timeStamp} : null;
      renderBoardOptions();
    }
    return;
  }
  if (!cell || !state.selectedItemId || event.detail > 1) return;
  equipItem(Number(cell.dataset.slotIndex), state.selectedItemId);
  if (window.matchMedia("(hover: none)").matches) {
    state.selectedItemId = null;
    syncLibrarySelectionState();
  }
});

elements.board.addEventListener("contextmenu", (event) => {
  const itemChip = event.target.closest(".unit-item");
  if (itemChip) {
    event.preventDefault();
    hidePopover();
    if (state.championById.get(state.board[Number(itemChip.dataset.slotIndex)]?.championId)?.copyItemsFrom) return showToast("克隆体装备随洛变化，请修改洛的装备");
    mutate(() => { state.board[Number(itemChip.dataset.slotIndex)].items.splice(Number(itemChip.dataset.itemIndex), 1); });
    return;
  }
  const cell = event.target.closest(".has-unit");
  if (!cell) return;
  event.preventDefault();
  hidePopover();
  cycleUnitStars(Number(cell.dataset.slotIndex));
});

document.addEventListener("dragstart", (event) => {
  const hero = event.target.closest(".hero-button");
  const item = event.target.closest(".item-button");
  const unit = event.target.closest(".hex-cell.has-unit");
  if (hero && hero.dataset.locked !== "true") state.dragging = { type: "hero", id: hero.dataset.heroId };
  else if (item) state.dragging = { type: "item", id: item.dataset.itemId };
  else if (unit) state.dragging = { type: "unit", index: Number(unit.dataset.slotIndex) };
  if (state.dragging) event.dataTransfer?.setData("text/plain", JSON.stringify(state.dragging));
  hidePopover();
  document.querySelector(".trait-rail")?.classList.toggle("is-unit-dragging", state.dragging?.type === "unit");
});
function finishUnitDrag() {
  state.dragging = null;
  document.querySelectorAll(".is-drop-target, .is-unit-dragging, .is-delete-target").forEach(node => node.classList.remove("is-drop-target", "is-unit-dragging", "is-delete-target"));
}
document.addEventListener("dragend", finishUnitDrag);
const traitDeleteRail = document.querySelector(".trait-rail");
traitDeleteRail?.addEventListener("dragover", event => {
  if (state.dragging?.type !== "unit") return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  traitDeleteRail.classList.add("is-delete-target");
});
traitDeleteRail?.addEventListener("dragleave", event => {
  if (!traitDeleteRail.contains(event.relatedTarget)) traitDeleteRail.classList.remove("is-delete-target");
});
traitDeleteRail?.addEventListener("drop", event => {
  if (state.dragging?.type !== "unit") return;
  event.preventDefault();
  removeUnit(state.dragging.index);
  finishUnitDrag();
});
elements.board.addEventListener("keydown", event => {
  if (!event.target.matches(".hex-cell.has-unit")) return;
  const index = Number(event.target.dataset.slotIndex);
  if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); removeUnit(index); }
  else if (event.key.toLowerCase() === "c" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
    event.preventDefault();
    toggleCarry(index);
    elements.board.querySelector(`.hex-cell[data-slot-index="${index}"]`)?.focus({preventScroll: true});
  }
  else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (state.selectedItemId) equipItem(index, state.selectedItemId);
    else cycleUnitStars(index);
    elements.board.querySelector(`[data-slot-index="${index}"]`)?.focus({preventScroll: true});
  }
});
elements.board.addEventListener("dragover", (event) => { const cell = event.target.closest(".hex-cell"); if (cell) { event.preventDefault(); cell.classList.add("is-drop-target"); } });
elements.board.addEventListener("dragleave", (event) => { event.target.closest(".hex-cell")?.classList.remove("is-drop-target"); });
elements.board.addEventListener("drop", (event) => {
  const cell = event.target.closest(".hex-cell");
  if (!cell || !state.dragging) return;
  event.preventDefault();
  cell.classList.remove("is-drop-target");
  const target = Number(cell.dataset.slotIndex);
  if (state.dragging.type === "hero") {
    if (state.board[target]) return showToast("该棋格已有弈子");
    addChampion(state.dragging.id, target);
  } else if (state.dragging.type === "item") equipItem(target, state.dragging.id);
  else if (state.dragging.type === "unit") moveUnit(state.dragging.index, target);
  finishUnitDrag();
});

function detailTarget(node) {
  if (!(node instanceof Element) || node.closest(".unit-remove, .unit-stars, dialog, .lineup-image-capture, .lineup-poster-capture")) return null;
  return node.closest("[data-hero-id], [data-item-id], [data-trait-id], [data-trait-filter], [data-augment-id]");
}

function openDetail(anchor) {
  if (!anchor || anchor === detailAnchor || state.dragging || !state.hoverDetails) return;
  const { itemId, heroId, augmentId, traitId, traitFilter } = anchor.dataset;
  if (itemId) showItemPopover(itemId, anchor);
  else if (heroId) showHeroPopover(heroId, anchor);
  else if (augmentId) showAugmentPopover(augmentId, anchor);
  else if (traitId || traitFilter) showTraitPopover(traitId || traitFilter, anchor);
}

document.addEventListener("pointerover", event => {
  if (!state.hoverDetails) return;
  if (event.pointerType === "touch" || window.matchMedia("(hover: none)").matches) return;
  openDetail(detailTarget(event.target));
});
document.addEventListener("pointerout", event => {
  if (event.pointerType === "touch" || !detailAnchor) return;
  if (detailTarget(event.relatedTarget) !== detailAnchor) hidePopover();
});
document.addEventListener("focusin", event => {
  if (event.target.matches(":focus-visible")) openDetail(detailTarget(event.target));
});
document.addEventListener("focusout", event => {
  if (event.target === detailAnchor) hidePopover();
});
document.addEventListener("wheel", event => {
  const panel = elements.popover;
  if (!detailAnchor || detailTarget(event.target) !== detailAnchor || panel.scrollHeight <= panel.clientHeight) return;
  if ((event.deltaY > 0 && panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1)
      || (event.deltaY < 0 && panel.scrollTop > 0)) {
    event.preventDefault();
    panel.scrollTop += event.deltaY * (event.deltaMode === 1 ? 18 : 1);
  }
}, {passive: false});
document.addEventListener("scroll", event => {
  if (event.target !== elements.popover) hidePopover();
}, true);
window.addEventListener("resize", hidePopover);
window.addEventListener("blur", hidePopover);

// Touch: hold for a scrollable detail card. Suppress the synthetic click after
// a hold so inspecting a unit never places or equips it.
let holdTimer, heldAnchor;
document.addEventListener("pointerdown", event => {
  clearTimeout(holdTimer);
  heldAnchor = null;
  if (elements.popover.contains(event.target)) return;
  hidePopover();
  if (event.pointerType !== "touch" || !state.hoverDetails) return;
  const anchor = detailTarget(event.target);
  if (anchor) holdTimer = setTimeout(() => {
    heldAnchor = anchor;
    openDetail(anchor);
  }, 450);
});
for (const name of ["pointerup", "pointercancel", "touchmove"]) {
  document.addEventListener(name, () => clearTimeout(holdTimer), {passive: true});
}
document.addEventListener("click", event => {
  if (heldAnchor && heldAnchor.contains(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
  heldAnchor = null;
}, true);
document.addEventListener("contextmenu", event => {
  if (heldAnchor || (event.pointerType === "touch" && detailTarget(event.target))) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

elements.showNames.addEventListener("change", () => {
  state.showNames = elements.showNames.checked;
  pushHistory();
  renderBoard();
  persist();
});
elements.hoverDetails.addEventListener("change", () => {
  state.hoverDetails = elements.hoverDetails.checked;
  if (!state.hoverDetails) hidePopover();
  try { localStorage.setItem(`${STORAGE_PREFIX}hover-details`, elements.hoverDetails.checked ? "on" : "off"); }
  catch { showToast("浏览器无法保存偏好", "error"); }
});
// A deck page hands over its saved formation once the editor is ready. Units or items the
// current data no longer has are dropped by hydrateBoard and reported, never replaced.
function loadDeckFormation(payload) {
  if (!state.season || payload?.season !== state.season.season_id || !Array.isArray(payload.board)) {
    return { ok: false, error: "阵容所属赛季与当前编辑器资料不一致" };
  }
  const requestedUnits = payload.board.filter(Boolean).length;
  const requestedItems = payload.board.reduce((total, slot) => total + (Array.isArray(slot?.items) ? slot.items.length : 0), 0);
  state.board = hydrateBoard(payload.board);
  state.traitModes = hydrateTraitModes(payload.traitModes);
  state.selectedAugmentIds = hydrateAugmentIds(payload.augmentIds);
  state.showNames = payload.showNames !== false;
  elements.showNames.checked = state.showNames;
  state.history = [];
  state.historyIndex = -1;
  pushHistory();
  renderBoard();
  syncLibrarySelectionState();
  renderSelectedAugments();
  const loadedUnits = state.board.filter(Boolean);
  persist();
  return { ok: true, droppedUnits: requestedUnits - loadedUnits.length,
    droppedItems: requestedItems - loadedUnits.reduce((total, slot) => total + slot.items.length, 0) };
}

if (DECK_MODE) {
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    if (event.data?.type !== "jcc:orange-formation-load" || event.data.version !== 1) return;
    window.parent.postMessage({ type: "jcc:orange-formation-load-result", version: 1, ...loadDeckFormation(event.data.payload) }, location.origin);
  });
}

elements.undo.addEventListener("click", () => applyHistory(state.historyIndex - 1));
elements.redo.addEventListener("click", () => applyHistory(state.historyIndex + 1));
elements.reset.addEventListener("click", () => {
  if ((state.board.some(Boolean) || state.selectedAugmentIds.length) && !confirm("确认清空当前阵容？")) return;
  mutate(() => { state.board = Array(28).fill(null); state.selectedAugmentIds = []; state.traitModes = hydrateTraitModes(null); });
});
elements.import.addEventListener("click", () => openCodeDialog("import"));
elements.export.addEventListener("click", () => openCodeDialog("export"));
elements.confirmCode.addEventListener("click", () => handleCodeConfirm().catch(() => showToast("复制失败，请手动复制阵容码", "error")));
elements.share.addEventListener("click", () => shareFormation().catch(() => showToast("复制失败", "error")));
elements.exportImage.addEventListener("click", () => elements.exportImageDialog.showModal());
elements.exportPoster.addEventListener("click", () => openPosterDialog());
elements.confirmExportImage.addEventListener("click", () => exportBoardImage(
  elements.exportIncludeTraits.checked,
  elements.exportTransparentBackground.checked,
).catch(() => showToast("图片生成失败", "error")));
elements.posterTitle.addEventListener("input", renderPosterPreview);
elements.posterChampionPicker.addEventListener("click", (event) => {
  const option = event.target.closest("[data-poster-champion-id]");
  if (!option) return;
  state.posterChampionId = option.dataset.posterChampionId;
  renderPosterChampionPicker();
  renderPosterPreview();
});
elements.confirmExportPoster.addEventListener("click", () => exportPortraitPoster().catch(() => showToast("海报生成失败", "error")));
elements.posterLastResult.addEventListener("click", () => {
  elements.posterExportDialog.close();
  presentPosterResult(state.posterResult);
});
elements.posterShare.addEventListener("click", sharePosterResult);
elements.posterDownload.addEventListener("click", () => markPosterRequested(false));
elements.posterBackToEdit.addEventListener("click", () => {
  elements.posterResultDialog.close();
  openPosterDialog(true);
});
elements.posterResultDialog.querySelectorAll("[data-poster-result-close]").forEach((button) => {
  button.addEventListener("click", () => elements.posterResultDialog.close());
});
elements.posterResultDialog.addEventListener("close", () => elements.exportPoster.focus({ preventScroll: true }));
elements.posterExportDialog.addEventListener("close", () => {
  elements.posterPreview.replaceChildren();
  elements.posterPreview.style.height = "";
});
window.addEventListener("resize", () => {
  if (elements.posterExportDialog.open) fitPosterPreview();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    const menu = document.querySelector(".board-tools details[open]");
    if (menu) {
      menu.open = false;
      menu.querySelector("summary").focus({preventScroll: true});
      return;
    }
  }
  if (event.key === "/" && !event.ctrlKey && !event.metaKey && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { event.preventDefault(); elements.heroSearch.focus(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); applyHistory(state.historyIndex + (event.shiftKey ? 1 : -1)); }
  if (event.key === "Escape") { state.selectedItemId = null; setTraitFilterMenu(false); syncLibrarySelectionState(); hidePopover(); }
});

state.hoverDetails = readPreference(`${STORAGE_PREFIX}hover-details`) !== "off";
elements.hoverDetails.checked = state.hoverDetails;
window.lucide?.createIcons();
loadCatalog().then(() => {
  if (DECK_MODE && window.parent !== window) window.parent.postMessage({ type: "jcc:orange-formation-ready", version: 1, season: state.season.season_id }, location.origin);
}).catch((error) => {
  if (CREATOR_SEASON && window.parent !== window) window.parent.postMessage({type: 'jcc:orange-formation-error'}, location.origin);
  elements.seasonMeta.textContent = error.message;
  elements.heroGroups.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  showToast(error.message, "error");
});
