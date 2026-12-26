// Pure rule/serialization tests: no browser, network or user storage.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = process.env.PBE_DATA_ROOT || 'static/season-data/s19';
const read = name => JSON.parse(fs.readFileSync(`${root}/${name}.json`, 'utf8'))[name];
const source = fs.readFileSync('static/tools/lineup-simulator/app.js', 'utf8').split('elements.seasonSwitcher.addEventListener')[0];
const sandbox = { URLSearchParams, TextEncoder, TextDecoder, Uint8Array, DataView,
  btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'),
  location: {search: '', origin: 'http://localhost', pathname: '/', hash: ''},
  document: {querySelector: selector => ({dataset: selector === '#simulatorRoot' ? {creatorSeason:'s19'} : {}, classList: {toggle() {}}}), querySelectorAll: () => []},
  localStorage: {getItem: () => null, setItem: () => {}},
  window: {parent: {postMessage: message => { sandbox.formation = message; }}},
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('static/lineup-visuals.js', 'utf8'), sandbox);
vm.runInContext(source + `
renderTraitSummary = () => {}; renderComponentSummary = () => {}; syncLibrarySelectionState = () => {}; renderSelectedAugments = () => {}; hidePopover = () => {};
showToast = message => { globalThis.message = message; };
globalThis.api = {state, elements, renderBoard, addChampion, normalizeTrait, expandChampionTraitChoices, normalizeBoardUnit, getTraitCounts,
toggleCarry, unitCost, defaultPosterChampionId, moveUnit, setUnitChoice, adjacentCells, coveredCells,
normalizeItem, itemStatsHtml, itemEffectsHtml, skillDescriptionHtml, skillValuesHtml,
totalPopulation, traitState, hydrateBoard, hydrateTraitModes, effectiveItems, boardUnitAllowance,
specialPlacementIsValid, encodePayload, decodePayload, formationPayload, pushHistory, applyHistory, posterTraitHtml, cycleUnitStars, removeUnit, unitStars, unitStarsHtml, boardSlotHtml};`, sandbox);
const a = sandbox.api, s = a.state;
s.season = {season_id:'s19', version_id:'s19__pbe'};
s.catalog = [s.season];
s.simulatorControls = true;
s.traits = read('traits').map(a.normalizeTrait);
s.traitById = new Map(s.traits.map(t => [t.id,t]));
const names = new Map(s.traits.flatMap(t => [[t.id,t],[t.name,t]]));
s.champions = read('champions').flatMap(h => a.expandChampionTraitChoices(h, names));
s.boardUnits = read('board_units').map(a.normalizeBoardUnit);
s.championById = new Map([...s.champions,...s.boardUnits].map(h => [h.id,h]));
s.traitModes = a.hydrateTraitModes(null);
const slot = (id, stars=1, items=[]) => ({championId:id,stars,items});
const count = name => a.getTraitCounts().get(names.get(name).id);
for (const cost of [1, 2, 3, 4, 5]) {
  const unit = s.champions.find(hero => hero.cost === cost);
  assert.ok(a.boardSlotHtml(slot(unit.id), 0).includes(`/ui/hex-frame-${cost}.png`));
}
for (const cost of [1, 2, 3, 4, 5, 7]) assert.equal(sandbox.costColor(cost), 'var(--cost-' + cost + ')');
assert.equal(sandbox.costColor(6), 'var(--cost-5)');
assert.equal(sandbox.costColor('7'), 'var(--cost-7)');
for (const cost of [6, 7, '7']) assert.match(sandbox.unitCostFrame(cost), /lineup-cost-frame-drawn/);
for (const cost of [undefined, 0, 1.5, 8]) assert.equal(sandbox.unitCostFrame(cost), '');
assert.match(a.boardSlotHtml(slot('919981'), 0), /lineup-cost-frame-drawn/);
assert.doesNotMatch(a.boardSlotHtml(slot(s.boardUnits[0].id), 0), /lineup-cost-frame/);
const sona = s.champions.filter(h => h.baseChampionId === '919037');
assert.equal(sona.length,5);
assert.equal(new Set(sona.map(h => h.choiceTraitId)).size,5);
const kdaSona = sona.find(h => h.choiceTraitName === 'K/DA');
const sonaHtml = a.boardSlotHtml(slot(kdaSona.id,2),0);
assert.match(sonaHtml,/<span class="unit-name">娑娜<\/span>/);
assert.doesNotMatch(sonaHtml,/unit-name is-long/);

s.board = [slot('919103',2),slot('919103',3),slot('919518',2),slot(kdaSona.id,2)];
assert.equal(count('K/DA'),7, 'duplicates use highest star; Sona contributes selected band');
assert.equal(a.totalPopulation(),3, 'Sona costs zero population');
s.board.push(slot('919981'));
assert.equal(a.totalPopulation(),5,'Baron costs two population');
assert.equal(a.hydrateBoard([slot(sona[0].id),slot(sona[1].id)]).filter(Boolean).length,1);
const td = names.get('真实伤害');
s.traitModes[td.id] = 'A';
assert.match(a.traitState(td,5).active.effect,/A面/);
assert.equal(a.traitState(td,5).active.style,'gold');
s.traitModes[td.id] = 'B';
assert.match(a.traitState(td,5).active.effect,/B面/);
assert.equal(a.traitState(td,5).active.style,'gold');
const heartsteel = names.get('心之钢');
assert.equal(a.traitState(heartsteel,7).active.style,'prismatic');
assert.equal(a.traitState(a.normalizeTrait({id:'zero-test',breakpoints:[{min_units:0,style:'gold'}]}),0).active,null);
assert.equal(s.traits.length,47);
assert.equal(s.traits.filter(t=>t.breakpoints.some(p=>p.style==='unique')).length,19);
for (const name of ['神秘乐器','明日新星','超级巨星']) assert.equal(names.has(name),false);
for (const name of ['幻翎boys','音乐总监','一只怪乐团']) {
  assert.equal(a.traitState(names.get(name),1).styleIndex,'unique');
  assert.equal(a.traitState(names.get(name),0).styleIndex,0);
}
assert.equal(a.traitState(names.get('电子舞曲'),2).styleIndex,3);
assert.equal(a.traitState(names.get('合奏'),5).styleIndex,3);
for (const [level,style] of [[3,1],[5,1],[7,2],[10,2],[13,3],[16,3],[23,4]]) assert.equal(a.traitState(names.get('K/DA'),level).styleIndex,style);
assert.ok(s.championById.get('919103').traitIds.includes(names.get('编舞师').id));
assert.ok(s.championById.get('919800').traitIds.includes(names.get('法师').id));

s.board = s.champions.filter(h => !h.choiceTraitId && h.traitIds.includes(heartsteel.id)).map(h => slot(h.id));
assert.equal(count('心之钢'),7);
const prismaticPoster = a.posterTraitHtml();
assert.match(prismaticPoster, /data-tier-rank="4"/);
assert.match(prismaticPoster, /\/prismatic-rounded\.png/);

s.board = [slot('919103',3),slot('919245'),slot('919235'),slot('919085')];
assert.doesNotMatch(a.posterTraitHtml(),/[AB]面/);
assert.match(a.posterTraitHtml(),/<strong>真实伤害<\/strong>/);
assert.doesNotMatch(a.posterTraitHtml(),/★/);
assert.match(a.posterTraitHtml(),/lineup-poster-trait-count">3<\/span>/);
s.board = [slot('919497',1,['sword']),slot('rakan-clone'),slot('rakan-clone')];
assert.equal(a.boardUnitAllowance(s.boardUnits[0]),2);
assert.equal(count('幻翎boys'),1);
assert.match(a.posterTraitHtml(),/pc-orange\.png/);
assert.match(a.posterTraitHtml(),/<strong>幻翎boys<\/strong>/);
assert.equal(a.totalPopulation(),1,'clones have unverified population, only known lower bound');
assert.equal(s.boardUnits[0].populationUnverified,true);
assert.deepEqual(a.effectiveItems(s.board[1]),['sword']);
s.board[0].items = ['armor'];
assert.deepEqual(a.effectiveItems(s.board[1]),['armor']);
s.board.push(slot('rakan-clone'));
assert.equal(a.specialPlacementIsValid('rakan-clone',3),false);
s.board[0]=null;
assert.equal(a.boardUnitAllowance(s.boardUnits[0]),0);
assert.equal(a.effectiveItems(s.board[1]).length,0);
s.board=[slot('919497',1,['sword']),slot('919497',2,['armor']),slot('rakan-clone')];
assert.deepEqual(a.effectiveItems(s.board[2]),['armor'],'highest-star body supplies cloned items');
s.board[1].stars=1;s.board[0].items.push('bow');
assert.deepEqual(a.effectiveItems(s.board[2]),['sword','bow'],'equipment count breaks equal-star ties');

// Stand in for a release-provided board object. The bundled PBE has only the clone.
const oceanSong = names.get('海之歌').id;
const instrument = a.normalizeBoardUnit({
  id: 'ocean-song-instrument', name: '海之歌乐器', trait_ids: [oceanSong],
  contribution_trait_ids: [], extensions: {simulator: {unit_slots: 0}},
  placement_rules: [
    {trait_id: oceanSong, min_units: 3, max_units: 4, max_count: 1},
    {trait_id: oceanSong, min_units: 5, max_units: 6, max_count: 2},
    {trait_id: oceanSong, min_units: 7, max_units: null, max_count: 2},
  ],
});
assert.equal(a.normalizeBoardUnit({id: 'ordinary'}).unitSlots, 1);
assert.equal(a.normalizeBoardUnit({id: 'legacy', extensions: {simulator: {unit_slots: -1}}}).unitSlots, 1);
s.boardUnits.push(instrument);
s.championById.set(instrument.id, instrument);
const oceanTeam = s.champions.filter(hero => hero.traitIds.includes(oceanSong)).map(hero => slot(hero.id));
s.board = a.hydrateBoard(oceanTeam.slice(0, 3));
a.addChampion(instrument.id, 12);
a.addChampion(instrument.id, 13);
assert.equal(s.board[13], null);
assert.equal(a.elements.boardStatus.textContent, '3 人口 · 4 个单位已上阵');
a.addChampion(oceanTeam[3].championId, 3);
a.addChampion(oceanTeam[4].championId, 4);
a.addChampion(instrument.id, 13);
assert.equal(count('海之歌'), 5);
assert.equal(a.elements.unitCount.textContent, '5');
assert.equal(a.elements.boardStatus.textContent, '5 人口 · 7 个单位已上阵');
assert.equal(sandbox.formation.population, 5);
assert.equal(sandbox.formation.populationIsLowerBound, false);
assert.equal(a.boardUnitAllowance({...instrument, placementRules: instrument.placementRules.slice(0, 1)}), 0,
  'a placement rule ending at four must not apply at five');
s.simulatorControls = false;
const instrumentCode = a.encodePayload();
assert.match(instrumentCode, /^JCC2-/);
s.board = a.hydrateBoard(a.decodePayload(instrumentCode).board);
s.simulatorControls = true;
assert.equal(s.board[13].championId, instrument.id);
assert.equal(a.totalPopulation(), 5);
a.addChampion('919497', 5);
a.addChampion('rakan-clone', 6);
assert.equal(a.elements.unitCount.textContent, '≥6');
assert.equal(a.elements.boardStatus.textContent, '至少 6 人口 · 9 个单位已上阵');
assert.equal(sandbox.formation.population, 6);
assert.equal(sandbox.formation.populationIsLowerBound, true);
a.removeUnit(0);
assert.equal(a.elements.unitCount.textContent, '≥5');
assert.match(a.elements.boardStatus.textContent, /至少 5 人口 · 8 个单位已上阵/);
assert.match(a.elements.boardStatus.textContent, /1 个特殊单位未满足解锁条件/);
a.applyHistory(s.historyIndex - 1);
assert.equal(a.elements.boardStatus.textContent, '至少 6 人口 · 9 个单位已上阵');
a.removeUnit(6);
assert.equal(a.elements.boardStatus.textContent, '6 人口 · 8 个单位已上阵');
assert.equal(sandbox.formation.populationIsLowerBound, false);

// Full population and full board are independent. Imports can also exceed the cap.
const barons = Array.from({length: 15}, () => slot('919981'));
s.board = a.hydrateBoard([...barons.slice(0, 12), ...oceanTeam.slice(0, 4)]);
a.addChampion(instrument.id, 16);
assert.equal(s.board[16].championId, instrument.id);
assert.equal(a.elements.unitCount.textContent, '28');
a.addChampion('919497', 17);
assert.equal(s.board[17], null);
assert.equal(sandbox.message, '阵容人口已满');
s.board = a.hydrateBoard([...oceanTeam.slice(0, 3), ...Array.from({length: 25}, () => slot('919497'))]);
a.addChampion(instrument.id);
assert.equal(sandbox.message, '棋盘已满');
s.board = a.hydrateBoard([...barons, slot('919497'), slot('rakan-clone'), slot(instrument.id)]);
a.renderBoard();
assert.equal(a.elements.unitCount.textContent, '≥31');
assert.match(a.elements.boardStatus.textContent, /至少超出 3 人口/);
assert.match(a.elements.boardStatus.textContent, /1 个特殊单位未满足解锁条件/);
s.board = a.hydrateBoard(barons);
a.renderBoard();
assert.match(a.elements.boardStatus.textContent, /超出 2 人口/);
assert.doesNotMatch(a.elements.boardStatus.textContent, /至少/);
s.boardUnits.pop();
s.championById.delete(instrument.id);

s.board=[slot('919103',3),slot(kdaSona.id,2)];
s.history=[];s.historyIndex=-1;
a.pushHistory();
s.board[0].stars=1;s.traitModes[td.id]='A';a.pushHistory();
a.applyHistory(0);
assert.equal(s.board[0].stars,3);assert.equal(s.traitModes[td.id],'B');
const roundtrip=a.decodePayload(a.encodePayload());
assert.equal(roundtrip.board[0].stars,3);assert.equal(roundtrip.traitModes[td.id],'B');
assert.equal(roundtrip.board[1].championId,kdaSona.id);
// Direct editing cycles 1 → 2 → 3 → 4 → 1 and survives history/import.
s.board=[slot('919103')];s.history=[];s.historyIndex=-1;a.pushHistory();
for (const expected of [2,3,4,1]) { a.cycleUnitStars(0); assert.equal(s.board[0].stars,expected); }
a.applyHistory(3);assert.equal(s.board[0].stars,4);
assert.equal(a.hydrateBoard(a.decodePayload(a.encodePayload()).board)[0].stars,4);
assert.equal(a.hydrateBoard([slot('919103',99)])[0].stars,4);
assert.equal(a.hydrateBoard([{championId:'919103',items:[],star:3}])[0].stars,3); // Stored deck payload
assert.equal(a.unitStars({stars:Infinity}),1);
assert.match(a.unitStarsHtml(s.board[0],0),/4星/);
for (const [stars, file, count] of [[1,'hex-stars-1.png',1], [2,'stars-silver-2.png',1], [3,'stars-gold-3.png',1], [4,'hero-star-4.png',4]]) {
  const html = a.unitStarsHtml(slot('919103', stars), 0);
  assert.deepEqual([...html.matchAll(/<img src="[^"]+\/([^"/]+)"/g)].map(m => m[1]), Array(count).fill(file));
}
for (const [tier,file] of [[0,'pc-gray.png'], [1,'pc-bronze.png'], [2,'pc-silver.png'], [3,'pc-gold.png'], [4,'prismatic-rounded.png'], ['unique','pc-orange.png']]) {
  assert.equal(sandbox.lineupTraitFrame(tier), '/static/tools/lineup-simulator/ui/' + file);
}
s.board=[slot('rakan-clone')];a.cycleUnitStars(0);assert.equal(s.board[0].stars,1);
s.board=[slot('919103',4)];a.removeUnit(0);assert.equal(s.board[0],null);a.applyHistory(s.historyIndex-1);assert.equal(s.board[0].stars,4);
// Other seasons preserve stars through JSON, retaining JCC2 for one-star boards.
s.simulatorControls=false;s.traitModes={};
assert.equal(a.hydrateBoard(a.decodePayload(a.encodePayload()).board)[0].stars,4);
s.board[0].stars=1;
const ordinary=a.encodePayload();assert.equal(ordinary.length,321);assert.match(ordinary,/^JCC2-/);
assert.equal(a.decodePayload(ordinary).board[0].championId,'919103');
console.log('PBE counting, choices, sides, clones, history and share roundtrips passed');

// Exercise the production DOM event handlers with narrow event/element doubles.
const listeners = new Map();
const classes = new Set();
const rail = {
  classList: {
    add: (...names) => names.forEach(n => classes.add(n)),
    remove: (...names) => names.forEach(n => classes.delete(n)),
    toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
  },
  contains: () => false,
  addEventListener: (name, fn) => listeners.set(`rail:${name}`, fn),
};
sandbox.document.querySelector = selector => selector === '.trait-rail' ? rail : null;
sandbox.document.querySelectorAll = () => [rail];
sandbox.document.addEventListener = (name, fn) => listeners.set(`document:${name}`, fn);
sandbox.bindBoard = board => { board.addEventListener = (name, fn) => listeners.set(`board:${name}`,fn); board.querySelector = () => null; };
vm.runInContext('bindBoard(elements.board)', sandbox);
const fullSource = fs.readFileSync('static/tools/lineup-simulator/app.js','utf8');
vm.runInContext(fullSource.slice(fullSource.indexOf('elements.board.addEventListener("click"'), fullSource.indexOf('document.addEventListener("pointerover"')), sandbox);
const cell = {dataset:{slotIndex:'0'},classList:rail.classList};
const target = {closest: selector => ['.has-unit','.hex-cell.has-unit','.hex-cell','[data-slot-index]'].includes(selector) ? cell : null, matches: selector => selector === '.hex-cell.has-unit'};
const event = {target, preventDefault(){this.prevented=true;},dataTransfer:{setData(){}}};
s.board=[slot('919103',4)];s.history=[];s.historyIndex=-1;a.pushHistory();
listeners.get('board:contextmenu')(event);assert.equal(s.board[0].stars,1);assert.equal(event.prevented,true);
listeners.get('document:dragstart')(event);assert.equal(classes.has('is-unit-dragging'),true);
listeners.get('rail:dragover')(event);assert.equal(classes.has('is-delete-target'),true);
listeners.get('rail:drop')(event);assert.equal(s.board[0],null);assert.equal(s.dragging,null);assert.equal(classes.size,0);
a.applyHistory(s.historyIndex-1);assert.equal(s.board[0].championId,'919103');
s.dragging={type:'item',id:'sword'};listeners.get('rail:drop')(event);assert.ok(s.board[0],'equipment drag must not delete units');
listeners.get('document:dragend')();assert.equal(s.dragging,null);
const removeTarget={closest: selector => selector === '[data-remove-unit]' ? {dataset:{removeUnit:'0'}} : null};
listeners.get('board:click')({...event,target:removeTarget});assert.equal(s.board[0],null);
console.log('Right-click cycling, hover removal, drag deletion and cancellation passed');

// Main carries belong to the placed copy. The cost is the price of all copies
// needed to synthesize the marked star level, independent of sale price.
s.board = a.hydrateBoard([slot('919117'),slot('919981'),slot('919117')]);
s.history=[]; s.historyIndex=-1; a.pushHistory();
for (const expected of [2,6,18,54]) {
  assert.equal(a.unitCost(s.board[0]),expected);
  a.renderBoard();
  assert.equal(a.elements.totalCost.textContent,String(expected+7+2));
  a.cycleUnitStars(0);
}
a.toggleCarry(0);
assert.match(a.boardSlotHtml(s.board[1],1), /--unit-color:var\(--cost-7\)/);
assert.match(a.boardSlotHtml(s.board[0],0), /aria-label="[^"]+ 主C"/);
assert.match(a.boardSlotHtml(s.board[0],0), /class="carry-mark" src="[^"]+\/hex-carry\.png"/);
assert.doesNotMatch(a.boardSlotHtml(s.board[2],2), /class="carry-mark"/);
assert.equal(a.defaultPosterChampionId(),'919117');
a.moveUnit(0,8);
assert.equal(s.board[8].isCarry,true);
assert.equal(s.board[2].isCarry,undefined);
assert.equal(a.hydrateBoard(a.decodePayload(a.encodePayload()).board)[8].isCarry,true);
a.toggleCarry(8);
assert.match(a.encodePayload(),/^JCC2-/);
a.applyHistory(s.historyIndex-1);
assert.equal(s.board[8].isCarry,true);

const auto = a.normalizeBoardUnit({
  id:'ocean',name:'海之歌乐器',trait_ids:[oceanSong],placement_rules:instrument.placementRules,
  extensions:{simulator:{unit_slots:0,auto_place:true,adjacent:true,variants:
    ['砂槌','邦戈鼓','雨棍','尤克里里','钢鼓','排箫'].map((name,id)=>({id:String(id),name,image:{local_path:'test.jpg'}}))}},
});
s.boardUnits.push(auto);
s.championById.set(auto.id,auto);
s.board=a.hydrateBoard([]);
const instruments=()=>s.board.filter(v=>v?.championId===auto.id);
const addOcean=i=>a.addChampion(oceanTeam[i].championId,i+7);
addOcean(0); addOcean(1); assert.equal(instruments().length,0);
assert.equal(a.elements.boardSettings.hidden,true);
addOcean(2);
assert.equal(instruments().length,1);
assert.equal(a.elements.boardSettings.hidden,false);
assert.match(a.elements.boardOptions.innerHTML,/data-unit-choice="0"/);
assert.equal(s.board[0].variantId,'0');
assert.deepEqual([...a.coveredCells()].sort(),[1,7]);
assert.deepEqual([...a.adjacentCells(27)].sort(),[20,26]);
assert.equal(a.adjacentCells(8).length,6);
a.setUnitChoice(0,'5'); a.toggleCarry(0);
assert.equal(s.board[0].isCarry,undefined);
assert.equal(a.unitCost(s.board[0]),0);
addOcean(3); addOcean(4);
assert.equal(instruments().length,2);
assert.equal(a.totalPopulation(),5);
assert.equal(count('海之歌'),5);
assert.equal(a.hydrateBoard(a.decodePayload(a.encodePayload()).board)[0].variantId,'5');
a.addChampion(auto.id,6);assert.equal(s.board[6],null);
addOcean(5);addOcean(6);assert.equal(instruments().length,2);
a.removeUnit(13);a.removeUnit(12);a.removeUnit(11);
assert.equal(instruments().length,1);
a.removeUnit(0);a.cycleUnitStars(7);
assert.equal(instruments().length,0,'manual deletion is respected');
assert.match(a.elements.boardOptions.innerHTML,/data-restore-unit="ocean"/);
a.elements.boardSettings.open=true;
a.addChampion(auto.id,0);
a.removeUnit(10);a.removeUnit(9);assert.equal(instruments().length,0);
assert.equal(a.elements.boardSettings.hidden,true);
assert.equal(a.elements.boardSettings.open,false);
a.applyHistory(s.historyIndex-1);assert.equal(instruments().length,1);

const titan = a.normalizeItem({name:'泰坦',id:'t',stats:{raw:'+20护甲',values:[{source_label:'护甲',value:20}]},
  description:'+20护甲 攻击时叠加',effects:[{description:'攻击时叠加'}]});
assert.equal(a.itemEffectsHtml(titan),'攻击时叠加');
assert.match(a.itemStatsHtml(titan),/armor.png/);
const skill = {description:'造成10点伤害',extensions:{description_by_star:{1:'造成10点伤害',2:'造成20点伤害'}}};
assert.match(a.skillDescriptionHtml(skill,null),/10\/20/);
assert.doesNotMatch(a.skillDescriptionHtml(skill,2),/10/);
const scaling = {variables: [
  {label: '治疗', values: {1: '305', 2: '375', 3: '575', 4: '775'}},
  {label: '伤害', values: {1: '120', 2: '180', 3: '270', 4: '460'}},
]};
const library = a.skillValuesHtml(scaling, null);
assert.ok(library.includes('治疗：<b class="skill-health">305</b></span><span>[<b>305</b>/375/575/775]'));
assert.ok(library.includes('伤害：<b class="skill-magic">120</b></span><span>[<b>120</b>/180/270/460]'));
assert.equal(library, a.skillValuesHtml(scaling, 1));
assert.ok(a.skillValuesHtml(scaling, 2).includes('治疗：<b class="skill-health">375</b></span><span>[305/<b>375</b>/575/775]'));
assert.ok(a.skillValuesHtml(scaling, 3).includes('[120/180/<b>270</b>/460]'));
console.log('Costs, carry state, automatic objects, adjacent hexes and tooltip values passed');
