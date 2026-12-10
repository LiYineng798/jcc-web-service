const assert = require('node:assert/strict');
const { solve } = require('../static/smeech/worker');
const { assignEmblems } = require('../static/trait-ladder/engine');
const catalog = require('../static/smeech/catalog.json');
const byId = new Map(catalog.heroes.map(h => [h.id, h]));
const run = overrides => solve(catalog, { population: 9, required: [], excluded: [], emblems: [],
  excludedCosts: [4, 5, 7], excludeUnlocks: false, ...overrides }, assignEmblems);

assert.equal(byId.has(919958), false);
assert.equal(catalog.traits.filter(t => t.emblem).length, 22);
assert.equal(byId.get(919981).slots, 2);
assert.equal(catalog.traits.find(t => t.name === 'K/DA').threshold, 2);
assert.equal(catalog.traits.find(t => t.name === '电子舞曲').threshold, 2);
assert.deepEqual(byId.get(919037).traits, ['job_11']);
const baseline = run({});
assert.ok(baseline.length > 0);
for (const [i, result] of baseline.entries()) {
  const heroes = result.heroes.map(id => byId.get(id));
  assert.ok(heroes.every(h => h.cost < 4));
  assert.equal(heroes.length, new Set(result.heroes).size);
  const active = catalog.traits.filter(t => heroes.filter(h => h.traits.includes(t.id)).length >= t.threshold);
  assert.ok(active.length >= 9);
  assert.deepEqual(result.traits, active.map(t => t.id));
  for (const hero of heroes) {
    assert.deepEqual(result.memberTraits[hero.id], result.traits.filter(id => hero.traits.includes(id)));
  }
  assert.ok(result.traits.every(id => [1, 2, 3, 4].includes(result.tiers[id])));
  assert.ok(i === 0 || result.population > baseline[i - 1].population || result.cost >= baseline[i - 1].cost);
}
const emblem = catalog.traits.find(t => t.emblem).id;
const custom = run({ required: [919800], excluded: [919115], emblems: [emblem, emblem], excludeUnlocks: true });
assert.ok(custom.length);
for (const team of custom) {
  assert.ok(team.heroes.includes(919800) && !team.heroes.includes(919115));
  assert.equal(team.assignments.length, 2);
  assert.equal(new Set(team.assignments.map(a => a.hero)).size, 2);
  for (const { hero, trait } of team.assignments) assert.ok(team.memberTraits[hero].includes(trait));
  for (const id of team.traits) {
    const contributors = Object.values(team.memberTraits).filter(ids => ids.includes(id));
    assert.equal(team.traitCounts[id], contributors.length);
  }
  for (const { hero, trait } of team.assignments) assert.ok(!byId.get(hero).traits.includes(trait));
}
assert.deepEqual(run({ population: 4 }), []);
assert.throws(() => run({ population: 4, required: baseline[0].heroes }), /人口/);
assert.throws(() => run({ required: [919952, 919953] }), /形态/);

const tables = require('../static/s19-odds/tables.json');
const rows = tables.topics.find(topic => topic.id === 'ensemble').tables[0].rows;
const idByName = new Map(catalog.heroes.map(hero => [hero.name, hero.id]));
const groups = rows.map(([, members]) => members.map(([name]) => idByName.get(name)));
assert.equal(groups.length, 40);
for (const group of groups) {
  assert.ok(group.every(id => byId.has(id)));
  assert.equal(new Set(group).size, group.length);
}
// This board has exactly eight base traits. Only the first group completes it.
const board = ['塔里克', '卡蜜尔', '伊泽瑞尔', '卡特琳娜', '妮蔻', '莉莉娅', '内瑟斯', '艾克']
  .map(name => idByName.get(name));
const fixed = { required: board, population: 8 };
const [complete] = run({ ...fixed, ensemble: groups[0] });
assert.equal(complete.traits.length, 9);
assert.ok(complete.traits.includes('job_11'));
assert.equal(complete.tiers.job_11, 1);
assert.equal(complete.traitCounts.job_11, 3);
for (const id of board) assert.equal(complete.memberTraits[id].includes('job_11'), groups[0].includes(id));
assert.deepEqual(new Set(complete.ensemble), new Set(board.slice(0, 3)));
assert.deepEqual(run({ ...fixed, ensemble: groups[1] }), []);
assert.deepEqual(run(fixed), []);
const inactive = run({ required: baseline[0].heroes, population: baseline[0].population,
  ensemble: baseline[0].heroes.slice(0, 2) })[0];
assert.ok(!inactive.traits.includes('job_11'));
assert.ok(Object.values(inactive.memberTraits).every(ids => !ids.includes('job_11')));

// With two locked members the solver can add the third, subject to exclusions.
const missing = board[2];
const partial = { population: 8, required: board.filter(id => id !== missing),
  excluded: catalog.heroes.filter(h => !board.includes(h.id)).map(h => h.id), ensemble: groups[0] };
assert.ok(run(partial).some(team => team.heroes.includes(missing)));
assert.deepEqual(run({ ...partial, excluded: [...partial.excluded, missing] }), []);

const five = run({ ...fixed, ensemble: board.slice(0, 5) })[0];
assert.equal(five.ensemble.length, 5);
assert.equal(five.tiers.job_11, 3);
assert.equal(five.traitCounts.job_11, 5);
assert.deepEqual(five.traits, complete.traits);
const sona = idByName.get('娑娜');
const withSona = { required: [...board, sona], population: 9 };
assert.equal(run({ ...withSona, ensemble: board.slice(0, 2) })[0].ensemble.length, 3);
assert.deepEqual(run({ ...withSona, ensemble: [board[0], sona, sona] }), []);
console.log('S19 unlock rules and filtered recommendations passed.');
