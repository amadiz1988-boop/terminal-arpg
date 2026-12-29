// G8L-211: with the endless potions on, nothing that restores HP or SP and no box of it is offered by the Web: the new character's bag, the auction's
// item search, the item drops of the Rainbow Bridge, the skill page. Off: everything as before. The list is Native's (src/map/potion.cpp RETIRED).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { itemRetired, retiredItemIds } from '../ops/ro-stack/retired-items.mjs';
import { auctionCatalog } from '../ops/ro-stack/auction-service.mjs';
import { newCharacterSql } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';

const retired = new Set(retiredItemIds()), POTIONS = [60201, 60202, 60203];
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function withSwitch(value, run) {
  const before = process.env.PA_POTION_ENABLED;
  process.env.PA_POTION_ENABLED = value;
  try { return run(); } finally { if (before === undefined) delete process.env.PA_POTION_ENABLED; else process.env.PA_POTION_ENABLED = before; }
}
test('the list: old potions, food, World Tree fruit, coconut, first aid boxes; not the three, the wings, materials and what the merchant sells for them', () => {
  for (const id of [501, 505, 512, 518, 522, 526, 569, 607, 608, 645, 657, 11515, 12001, 23484, 23502, 1100036]) assert.ok(retired.has(id), id);
  for (const id of [...POTIONS, 601, 602, 507, 508, 509, 510, 511, 528, 537, 540, 541, 610, 678, 11513, 12046, 12050, 12051, 12061, 12075, 12079, 12095, 12241]) assert.ok(!retired.has(id), id);
  assert.ok(withSwitch('1', () => itemRetired('501')) && !withSwitch('0', () => itemRetired(501)) && !withSwitch('1', () => itemRetired(60202)));
});
const native = process.env.GHOST_ISLAND_NATIVE_ROOT ?? process.env.RO_RATHENA_ROOT, file = native && join(native, 'src/map/potion.cpp');
const potion = file && existsSync(file) ? readFileSync(file, 'utf8') : '';
test('the same list as Native', { skip: !potion.includes('bool potion_refused(') && 'no Native checkout that has the whole list' }, () => {
  const rows = [...potion.match(/RETIRED\[\]\[2\] = \{([\s\S]*?)\n\};/)[1].matchAll(/\{ (\d+), (\d+) \}/g)];
  assert.deepEqual([...retired], rows.flatMap(([, from, to]) => Array.from({ length: to - from + 1 }, (_, i) => Number(from) + i)));
});
test('a new character: on, only gear and wings (Native gives the three potions); off, its 88 red potions as ever', () => {
  const bag = () => newCharacterSql({ accountId: 7, name: '新人', hair: 1, hairColor: 0, sex: 'M', now: 1 }).filter(sql => sql.startsWith('INSERT INTO inventory'))
    .map(sql => Number(sql.match(/SELECT char_id,(\d+),/)[1]));
  assert.deepEqual(withSwitch('1', bag), [1201, 2301, 601, 602]);
  assert.deepEqual(withSwitch('0', bag), [1201, 2301, 501, 601, 602]);
});
test('the auction search lists none of them while on, all of them while off', () => {
  const rows = [501, 512, 607, 23484, 601, 610, 678].map(itemId => ({ itemId, type: 'Healing', stackable: true, translationStatus: 'verified-zh-hant', zhHantName: '名' }));
  assert.deepEqual(Object.keys(withSwitch('1', () => auctionCatalog(rows))), ['601', '610', '678']);
  assert.equal(Object.keys(withSwitch('0', () => auctionCatalog(rows))).length, 7);
});
test('every retired drop of the item index is one the Rainbow Bridge knows', () => {
  const drops = JSON.parse(read('public/ro/data/rainbow-item-drops.json')).items.map(item => item.id).filter(id => retired.has(id));
  const known = JSON.parse(read('ops/ro-stack/dashboard/player-rainbow-bridge.js').match(/RAINBOW_RETIRED = new Set\((\[[\d, ]+\])\)/)[1]);
  assert.ok(drops.length > 0); assert.deepEqual(known, drops);
});
test('the skill page leaves out what only makes old potions, while they are off for good', () => {
  const app = read('ops/ro-stack/dashboard/player-skills.js'), from = app.indexOf('const POTION_MAKING_SKILLS'), end = app.indexOf('\n  const liveSkills', from);
  assert.ok(from > 0 && end > from);
  const shown = potion => {
    const context = createContext({ skillTreeData: { jobs: { 4019: { skills: [{ id: 228 }, { id: 496 }, { id: 497 }, { id: 407 }] } } } });
    runInContext(app.slice(from, end) + '\n  globalThis.shown = job.skills.map(skill => skill.id); }', context);
    context.renderSkillTree({}, { jobId: 4019, skills: [{ id: 497, level: 1 }], potion });
    return [...context.shown];
  };
  assert.deepEqual(shown({ price: [0, 0, 0] }), [228]);
  assert.deepEqual(shown(null), [228, 496, 497, 407]);
});
