/* Population-bounded recommendations. Only legal teams enter the result list. */
const GOAL = 9;
const RESULT_LIMIT = 6;
const BEAM_WIDTH = 1400;
const ENSEMBLE = 'job_11';

function solve(catalog, options, assignEmblems) {
  const { population, required, excluded, excludedCosts, excludeUnlocks, emblems } = options;
  const thresholds = catalog.traits.map(t => t.threshold);
  const indexes = new Map(catalog.traits.map((t, i) => [t.id, i]));
  const ensemble = new Set(options.ensemble);
  const pool = catalog.heroes.map(hero => {
    const traits = new Set(hero.traits);
    if (ensemble.has(hero.id)) traits.add(ENSEMBLE);
    return {
      ...hero,
      indexes: Array.from(traits, id => indexes.get(id)),
      traits: Object.fromEntries(Array.from(traits, id => [id, 1])),
    };
  });
  const forced = pool.filter(h => required.includes(h.id));
  const choices = pool.filter(h => !required.includes(h.id) && !excluded.includes(h.id)
    && !excludedCosts.includes(h.cost) && !(excludeUnlocks && h.unlock));
  const akaliForm = id => id === 919952 || id === 919953;
  if (forced.filter(h => akaliForm(h.id)).length > 1) throw Error('两种阿卡丽形态只能选择一种。');
  if (forced.reduce((sum, h) => sum + h.slots, 0) > population) throw Error('必选弈子超出人口上限。');
  if (emblems.length > population * 3) throw Error('纹章数量超出可用装备栏。');

  function add(state, hero, next) {
    const counts = state.counts.slice();
    let progress = state.progress;
    let active = state.active;
    for (const i of hero.indexes) {
      counts[i]++;
      if (counts[i] <= thresholds[i]) progress += 1 / thresholds[i];
      if (counts[i] === thresholds[i]) active++;
    }
    return { team: [...state.team, hero], next, counts, progress, active,
      guestHero: hero.guestBands ? hero : state.guestHero,
      population: state.population + hero.slots, cost: state.cost + hero.cost,
      hasAkali: state.hasAkali || akaliForm(hero.id) };
  }

  const counts = new Uint8Array(thresholds.length);
  for (const id of emblems) counts[indexes.get(id)]++;
  let initial = { team: [], next: 0, population: 0, cost: 0, hasAkali: false, counts,
    progress: thresholds.reduce((n, threshold, i) => n + Math.min(1, counts[i] / threshold), 0),
    active: thresholds.filter((threshold, i) => counts[i] >= threshold).length };
  for (const hero of forced) initial = add(initial, hero, 0);

  const partial = Array.from({ length: population + 1 }, () => []);
  const matches = Array.from({ length: population + 1 }, () => []);
  // Keep the board's counts independent of the guest choice. Adding another unit
  // can change which band completes the most traits.
  function score(state) {
    let activationBonus = 0;
    let progressBonus = 0;
    for (const id of state.guestHero?.guestBands || []) {
      const i = indexes.get(id);
      const missing = thresholds[i] - state.counts[i];
      if (missing === 1) activationBonus = Math.max(activationBonus, 1 / thresholds[i]);
      if (missing > 1) progressBonus = Math.max(progressBonus, 1 / thresholds[i]);
    }
    state.possibleActive = state.active + Number(activationBonus > 0);
    state.possibleProgress = state.progress + (activationBonus || progressBonus);
  }
  function finish(state) {
    if (!state.guestHero) {
      const assignments = assignEmblems(state.team, emblems);
      return assignments && { ...state, assignments };
    }
    const bands = state.guestHero.guestBands.map(id => {
      const index = indexes.get(id);
      const count = state.counts[index] + 1;
      return { id, index, count, activates: count === thresholds[index],
        advances: Boolean(catalog.traits[index].tiers[count]), active: count >= thresholds[index] };
    }).sort((a, b) => b.activates - a.activates || b.advances - a.advances
      || b.active - a.active || b.count - a.count);
    for (const band of bands) {
      if (state.active + Number(band.activates) < GOAL) continue;
      const team = state.team.map(hero => hero === state.guestHero
        ? { ...hero, traits: { ...hero.traits, [band.id]: 1 } } : hero);
      const assignments = assignEmblems(team, emblems);
      if (!assignments) continue;
      const counts = state.counts.slice();
      counts[band.index]++;
      return { ...state, team, counts, assignments, guest: { hero: state.guestHero.id, trait: band.id } };
    }
    return null;
  }
  const rank = (a, b) => b.possibleActive - a.possibleActive || b.possibleProgress - a.possibleProgress
    || a.cost - b.cost || a.next - b.next;
  function keep(state) {
    score(state);
    if (state.possibleActive >= GOAL && state.team.length) {
      const slots = matches[state.population];
      if (slots.length === RESULT_LIMIT && state.cost >= slots.at(-1).cost) return;
      const match = finish(state);
      if (match) {
        slots.push(match);
        slots.sort((a, b) => a.cost - b.cost);
        if (slots.length > RESULT_LIMIT) slots.pop();
        return;
      }
    }
    if (state.population === population || state.next === choices.length) return;
    const bucket = partial[state.population];
    bucket.push(state);
    if (bucket.length >= BEAM_WIDTH * 3) {
      bucket.sort(rank);
      bucket.length = BEAM_WIDTH;
    }
  }

  keep(initial);
  const results = [];
  for (let n = initial.population; n <= population; n++) {
    results.push(...matches[n].slice(0, RESULT_LIMIT - results.length));
    if (results.length === RESULT_LIMIT) break;
    for (const state of partial[n].sort(rank).slice(0, BEAM_WIDTH)) {
      for (let i = state.next; i < choices.length; i++) {
        const h = choices[i];
        if (n + h.slots <= population && !(state.hasAkali && akaliForm(h.id))) keep(add(state, h, i + 1));
      }
    }
    partial[n] = [];
  }
  return results.map(({ team, population, cost, counts, assignments, guest = null }) => {
    const active = catalog.traits.filter((t, i) => counts[i] >= thresholds[i]);
    const tiers = {};
    const traitCounts = {};
    for (const trait of active) {
      const count = counts[indexes.get(trait.id)];
      traitCounts[trait.id] = count;
      for (const [minimum, style] of Object.entries(trait.tiers)) {
        if (count >= Number(minimum)) tiers[trait.id] = style;
      }
    }
    const memberTraits = {};
    for (const hero of team) {
      const carried = assignments.filter(a => a.hero === hero.id).map(a => a.trait);
      memberTraits[hero.id] = active.filter(t => hero.traits[t.id] || carried.includes(t.id)).map(t => t.id);
    }
    return { heroes: team.map(h => h.id), population, cost, assignments, guest, tiers, traitCounts, memberTraits,
      ensemble: team.filter(h => h.traits[ENSEMBLE]).map(h => h.id),
      traits: active.map(t => t.id) };
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { solve };
} else {
  // Use the same legal emblem-to-carrier matching as the S18 calculator.
  importScripts('../trait-ladder/engine.js' + self.location.search);
  self.onmessage = ({ data }) => {
    try { self.postMessage({ results: solve(data.catalog, data.options, TraitLadder.assignEmblems) }); }
    catch (error) { self.postMessage({ error: error.message }); }
  };
}
