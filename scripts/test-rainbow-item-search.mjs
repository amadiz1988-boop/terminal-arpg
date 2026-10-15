// G8L-236: Rainbow Bridge item search index and search. Offline; no runtime.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {auditMapInfo, buildRainbowItemDropIndex, CARD_DROP_RATE, parseSpawnCounts} from './lib/rainbow-item-drop-index.mjs';
import '../ops/ro-stack/dashboard/world-map-grid.js';
import '../ops/ro-stack/dashboard/rainbow-item-search.js';
const search = globalThis.RainbowItemSearch;
const index = JSON.parse(fs.readFileSync('public/ro/data/rainbow-item-drops.json', 'utf8'));
const detailDir = 'public/ro/data/map-info';
const details = fs.readdirSync(detailDir).map((name) => JSON.parse(fs.readFileSync(path.join(detailDir, name), 'utf8')));

const mob = (id, extra = {}) => ({id, name: `怪${id}`, level: 5, count: 3, isMvp: false, drops: [], ...extra});
const drop = (itemId, aegisName, rate, name = `物${itemId}`) => ({itemId, aegisName, ratePerTenThousand: rate, name});
const fixture = [{id: 'f_fild01', name: '測試原野', monsters: [
  mob(1, {drops: [drop(909, 'Jellopy', 7000, '傑勒比結晶'), drop(4001, 'Poring_Card', 20, '波利卡片'), drop(909, 'Jellopy', 50, '傑勒比結晶')]}),
  mob(2, {isMvp: true, drops: [drop(4002, 'Mvp_Card', 1)]}),
  mob(3, {name: '怪物 #3', drops: [drop(13169, 'Thunder_P', 5, '道具 #13169'), drop(512, 'Apple', 0)]}),
]}];
const itemById = new Map([[909, {Name: 'Jellopy', Type: 'Etc'}], [4001, {Name: 'Poring Card', Type: 'Card'}],
  [4002, {Name: 'Mvp Card', Type: 'Card'}], [13169, {Name: 'Thunder P', Type: 'Weapon'}], [512, {Name: 'Apple', Type: 'Healing'}]]);

test('builder: cards display 500, others keep raw rate, MVP mobs and Rate 0 are excluded', () => {
  const built = buildRainbowItemDropIndex({details: fixture, itemById, mobById: new Map([[3, {Name: 'Raw Mob'}]]), sources: {}});
  assert.equal(CARD_DROP_RATE, 500);
  const byId = new Map(built.items.map((item) => [item.id, item]));
  assert.deepEqual(byId.get(4001).drops, [['f_fild01', 1, 500, 20]]);
  assert.equal(byId.get(4001).card, true);
  assert.deepEqual(byId.get(909).drops, [['f_fild01', 1, 7000], ['f_fild01', 1, 50]]);
  assert.ok(!byId.has(4002), 'MVP monster drops are excluded');
  assert.ok(!byId.has(512), 'Rate 0 rows never drop');
  assert.equal(byId.get(13169).zh, undefined, 'placeholder zh name is not published');
  assert.equal(byId.get(13169).en, 'Thunder P');
  assert.deepEqual(built.mobs[3], ['Raw Mob', 5]);
  assert.ok(!built.mobs[2]);
});

test('audit: spawn count, drop and MVP drift against rAthena are reported', () => {
  const spawnCounts = parseSpawnCounts(['f_fild01,0,0,0,0\tmonster\tA\t1,2,5000\nf_fild01\tmonster\tA\t1,1\n//f_fild01\tmonster\tB\t3,3\nf_fild01,1,1\tmonster\tC\t3,3,0,0']);
  assert.equal(spawnCounts.get('f_fild01').get(1), 3);
  const mobById = new Map([[1, {Drops: [{Item: 'Jellopy', Rate: 7000}, {Item: 'Poring_Card', Rate: 20}, {Item: 'Jellopy', Rate: 50}]}],
    [3, {Drops: [{Item: 'Thunder_P', Rate: 5}, {Item: 'Apple', Rate: 0}]}]]);
  const clean = [{...fixture[0], monsters: fixture[0].monsters.filter((m) => m.id !== 2)}];
  assert.deepEqual(auditMapInfo({details: clean, mobById, spawnCounts}), []);
  mobById.get(1).Drops[1].Rate = 21;
  mobById.set(3, {...mobById.get(3), MvpExp: 10});
  const drift = auditMapInfo({details: fixture, mobById, spawnCounts});
  assert.ok(drift.some((row) => row.includes('drops of mob 1')));
  assert.ok(drift.some((row) => row.includes('MVP flag of mob 3')));
  assert.ok(drift.some((row) => row.includes('spawn 2')));
});

test('committed index: every card shows 5.00%, other rates equal map-info rAthena Rate, no MVP', () => {
  const raw = new Map();
  for (const detail of details) for (const m of detail.monsters ?? [])
    for (const d of m.drops ?? []) {
      const key = `${detail.id}:${m.id}:${d.itemId}`;
      raw.set(key, [...(raw.get(key) ?? []), d.ratePerTenThousand]);
      if (m.isMvp) raw.set(`mvp:${detail.id}:${m.id}`, true);
    }
  let cards = 0;
  for (const item of index.items) for (const [map, mobId, rate, rawRate] of item.drops) {
    assert.ok(!raw.has(`mvp:${map}:${mobId}`));
    const source = raw.get(`${map}:${mobId}:${item.id}`);
    assert.ok(source, `${item.id} ${map} ${mobId}`);
    if (item.card) { cards++; assert.equal(rate, 500); assert.ok(source.includes(rawRate ?? rate)); }
    else { assert.equal(rawRate, undefined); assert.ok(source.includes(rate)); }
  }
  assert.ok(cards > 400);
  assert.equal(index.cardRatePerTenThousand, 500);
  assert.match(index.ratePolicy.card, /item_drop_card_min = item_drop_card_max = 500/);
});

test('search by Chinese, English and item ID; cards render 5.00%', () => {
  for (const query of ['波利卡片', 'poring card', 'PORING_CARD', '4001']) {
    const [hit] = search.search(index, query);
    assert.equal(hit.item.id, 4001, query);
    assert.ok(hit.card);
    assert.ok(hit.rows.every((row) => row.rateText === '5.00%'));
    assert.ok(hit.rows.some((row) => row.map === 'prt_fild08' && row.mobName === '波利'));
  }
  const [jellopy] = search.search(index, '909');
  assert.equal(jellopy.item.zh, '傑勒比結晶');
  assert.equal(search.search(index, 'Jellopy')[0].item.id, 909);
  assert.equal(search.rateText(500), '5.00%');
  assert.equal(search.rateText(1), '0.01%');
  assert.deepEqual(search.search(index, '  '), []);
});

test('results keep Rainbow Bridge destinations only and sort by rate, then map name', () => {
  const allowed = new Set(['prt_fild08', 'pay_fild01']);
  const [hit] = search.search(index, '傑勒比結晶', {allowedMaps: allowed, mapNames: {prt_fild08: '普隆德拉原野 08'}});
  assert.ok(hit.rows.length > 0);
  assert.ok(hit.rows.every((row) => allowed.has(row.map)));
  assert.equal(hit.rows.find((row) => row.map === 'prt_fild08').mapName, '普隆德拉原野 08');
  for (let i = 1; i < hit.rows.length; i++) {
    const [a, b] = [hit.rows[i - 1], hit.rows[i]];
    assert.ok(a.rate > b.rate || (a.rate === b.rate && a.mapName.localeCompare(b.mapName, 'zh-Hant') <= 0));
  }
  assert.deepEqual(search.search(index, '波利卡片', {allowedMaps: new Set(['no_such_map'])}), []);
});

test('a mob listing the same item in two Drops slots shows both rolls', () => {
  const dup = index.items.find((item) => item.drops.some((d, i) => item.drops.findIndex((e) => e[0] === d[0] && e[1] === d[1]) !== i));
  assert.ok(dup);
  const row = search.search(index, String(dup.id)).find((hit) => hit.item.id === dup.id).rows.find((r) => r.rates.length > 1);
  assert.equal(row.rateText, row.rates.map(search.rateText).join('／'));
});

test('destination maps follow the server projection: selectable farm rows only, hidden maps removed', () => {
  const data = {maps: [{map: 'prt_fild08', farmSelectionAvailable: true}, {map: 'pay_fild01', farmSelectionAvailable: false},
    {map: 'jor_twig', farmSelectionAvailable: true}],
  destinationList: {wild: [{map: 'prt_fild08'}, {map: 'jor_twig'}], caves: [{map: 'pay_fild01'}], towns: [{map: 'prontera'}]},
  worldMap: {maps: {prt_fild08: {}, pay_fild01: {}, jor_twig: {}, prontera: {}}}};
  assert.deepEqual([...search.destinationMaps(data)], ['prt_fild08']);
});

test('load fetches the index once and keeps it for synchronous redraws', async () => {
  let calls = 0;
  const fetcher = async (url) => { calls++; assert.equal(url, search.INDEX_URL); return {ok: true, json: async () => index}; };
  assert.equal(await search.load(fetcher), index);
  await search.load(fetcher);
  assert.equal(calls, 1);
  assert.equal(search.index, index);
});
