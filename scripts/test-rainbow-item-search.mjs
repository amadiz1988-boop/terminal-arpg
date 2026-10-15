// G8L-236: Rainbow Bridge item search index and search. Offline; no runtime.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {auditMapInfo, buildRainbowItemDropIndex, CARD_DROP_RATE, gzipIndex, parseMobDropLists, parseSpawnCounts}
  from './lib/rainbow-item-drop-index.mjs';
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
  mob(2, {isMvp: true, drops: [drop(4002, 'Mvp_Card', 1, '道具 #4002')]}),
  mob(3, {name: '怪物 #3', drops: [drop(13169, 'Thunder_P', 5, '道具 #13169'), drop(512, 'Apple', 0)]}),
]}];
const itemById = new Map([[909, {Name: 'Jellopy', Type: 'Etc'}], [4001, {Name: 'Poring Card', Type: 'Card'}],
  [4002, {Name: 'Mvp Card', Type: 'Card'}], [13169, {Name: 'Thunder P', Type: 'Weapon'}], [512, {Name: 'Apple', Type: 'Healing'}]]);

test('builder: cards display 500, others keep raw rate, MVP normal drops kept, Rate 0 excluded', () => {
  const built = buildRainbowItemDropIndex({details: fixture, itemById, mobById: new Map([[3, {Name: 'Raw Mob'}]]), sources: {}});
  assert.equal(CARD_DROP_RATE, 500);
  const byId = new Map(built.items.map((item) => [item.id, item]));
  assert.deepEqual(byId.get(4001).drops, [['f_fild01', 1, 500, 20]]);
  assert.equal(byId.get(4001).card, true);
  assert.deepEqual(byId.get(909).drops, [['f_fild01', 1, 7000], ['f_fild01', 1, 50]]);
  assert.deepEqual(byId.get(4002).drops, [['f_fild01', 2, 500, 1]], 'MVP monster normal drops are listed');
  assert.deepEqual(built.mobs[2], ['怪2', 5, 1]);
  assert.ok(!byId.has(512), 'Rate 0 rows never drop');
  assert.equal(byId.get(13169).zh, undefined, 'placeholder zh name is not published');
  assert.equal(byId.get(13169).en, 'Thunder P');
  assert.deepEqual(built.mobs[3], ['Raw Mob', 5]);
});

test('mob_db Drops and MvpDrops are read as separate lists', () => {
  const lists = parseMobDropLists(['  - Id: 1039', '    AegisName: BAPHOMET', '    MvpDrops:', '      - Item: Baphomet_Doll',
    '        Rate: 2500', '    Drops:', '      - Item: Crescent_Scythe', '        Rate: 200', '      - Item: Baphomet_Card',
    '        Rate: 1', '        StealProtected: true', '    Modes:', '      Mvp: true', '  - Id: 1002', '    Drops:',
    '#      - Item: Commented', '      - Item: Jellopy', '        Rate: 7000'].join('\r\n'));
  assert.deepEqual(lists.get(1039), {MvpDrops: [{Item: 'Baphomet_Doll', Rate: 2500}],
    Drops: [{Item: 'Crescent_Scythe', Rate: 200}, {Item: 'Baphomet_Card', Rate: 1}]});
  assert.deepEqual(lists.get(1002), {MvpDrops: [], Drops: [{Item: 'Jellopy', Rate: 7000}]});
});

test('builder: boss_monster spawns add mob_db Drops and MvpDrops (MVP 獎勵) with twRO names', () => {
  const bossSpawns = parseSpawnCounts(['f_fild01,0,0,0,0\tboss_monster\tBaphomet\t1039,1,3600000,600000,1\n' +
    'g_fild01\tboss_monster\tX\t1039,1\nf_fild01\tmonster\tP\t1,5'], 'boss_monster');
  assert.deepEqual([...bossSpawns.get('f_fild01')], [[1039, 1]]);
  const mobById = new Map([[1039, {AegisName: 'BAPHOMET', Name: 'Baphomet', Level: 81, MvpExp: 1,
    Drops: [{Item: 'Jellopy', Rate: 5000}, {Item: 'Baphomet_Card', Rate: 1}],
    MvpDrops: [{Item: 'Apple', Rate: 9000}, {Item: 'Baphomet_Card', Rate: 3}]}],
  // Not an MVP (MvpExp 0): rAthena gives no MVP reward, so its MvpDrops are not listed.
  [1040, {AegisName: 'BOSS', Name: 'Boss', Level: 50, Drops: [], MvpDrops: [{Item: 'Apple', Rate: 100}]}]]);
  bossSpawns.get('f_fild01').set(1040, 1);
  const items = new Map([...itemById, [4147, {AegisName: 'Baphomet_Card', Name: 'Baphomet Card', Type: 'Card'}],
    [909, {AegisName: 'Jellopy', Name: 'Jellopy', Type: 'Etc'}], [512, {AegisName: 'Apple', Name: 'Apple', Type: 'Healing'}]]);
  const built = buildRainbowItemDropIndex({details: fixture, itemById: items, mobById, bossSpawns,
    mobNames: {BAPHOMET: '巴風特'}, sources: {}});
  const byId = new Map(built.items.map((item) => [item.id, item]));
  assert.deepEqual(built.mobs[1039], ['巴風特', 81, 1]);
  assert.deepEqual(byId.get(909).drops.filter((d) => d[1] === 1039), [['f_fild01', 1039, 5000]]);
  assert.equal(byId.get(909).zh, '傑勒比結晶', 'twRO item name reused from map-info');
  assert.deepEqual(byId.get(4147).drops, [['f_fild01', 1039, 500, 1]]);
  assert.deepEqual(byId.get(4147).mvpDrops, [['f_fild01', 1039, 500, 3]], 'MVP reward cards also display 500');
  assert.equal(byId.get(4147).zh, undefined);
  assert.deepEqual(byId.get(512).drops, [], 'MvpDrops are not monster drops');
  assert.deepEqual(byId.get(512).mvpDrops, [['f_fild01', 1039, 9000]], 'MvpDrops of MVP monsters only');
  assert.equal(byId.get(909).mvpDrops, undefined);
  assert.throws(() => buildRainbowItemDropIndex({details: fixture, itemById: items, mobById: new Map(), bossSpawns, sources: {}}),
    /BOSS_MOB_NOT_IN_MOB_DB 1039/);
});

test('audit: spawn count, drop and MVP drift against rAthena are reported', () => {
  const spawnCounts = parseSpawnCounts(['f_fild01,0,0,0,0\tmonster\tA\t1,2,5000\nf_fild01\tmonster\tA\t1,1\n//f_fild01\tmonster\tB\t3,3\nf_fild01,1,1\tmonster\tC\t3,3,0,0']);
  assert.equal(spawnCounts.get('f_fild01').get(1), 3);
  // map-info (shared reader) lists Drops + MvpDrops together.
  const mobById = new Map([[1, {Drops: [{Item: 'Jellopy', Rate: 7000}, {Item: 'Poring_Card', Rate: 20}],
    MvpDrops: [{Item: 'Jellopy', Rate: 50}]}],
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

test('committed index: every card shows 5.00%, other rates equal rAthena Rate, MvpDrops kept apart', () => {
  const raw = new Map();
  for (const detail of details) for (const m of detail.monsters ?? [])
    for (const d of m.drops ?? []) {
      const key = `${detail.id}:${m.id}:${d.itemId}`;
      raw.set(key, [...(raw.get(key) ?? []), d.ratePerTenThousand]);
    }
  let cards = 0, bossRows = 0;
  for (const item of index.items) for (const [map, mobId, rate, rawRate] of item.drops) {
    const source = raw.get(`${map}:${mobId}:${item.id}`);
    // Rows missing from map-info come from boss_monster spawns (MVP/boss), never from MvpDrops.
    if (!source) { bossRows++; assert.ok(index.mobs[mobId], `${item.id} ${map} ${mobId}`); }
    if (item.card) { cards++; assert.equal(rate, 500); if (source) assert.ok(source.includes(rawRate ?? rate)); }
    else { assert.equal(rawRate, undefined); if (source) assert.ok(source.includes(rate)); }
  }
  assert.ok(cards > 400);
  assert.ok(bossRows > 0);
  const mvps = Object.entries(index.mobs).filter(([, m]) => m[2] === 1).map(([id]) => Number(id));
  assert.ok(mvps.includes(1039), 'Baphomet (boss_monster in prt_maze03) is indexed');
  const evilHorn = index.items.find((item) => item.id === 923);
  // Baphomet's Evil Horn is an MvpDrops reward (rAthena db/re/mob_db.yml), not a Drops row.
  assert.ok(!evilHorn.drops.some(([, mob]) => mob === 1039));
  assert.deepEqual(evilHorn.mvpDrops, [['prt_maze03', 1039, 5000]]);
  let rewards = 0;
  for (const item of index.items) for (const [map, mobId, rate] of item.mvpDrops ?? []) {
    rewards++;
    assert.equal(index.mobs[mobId]?.[2], 1, `${item.id} ${map} ${mobId} MVP reward from an MVP`);
    if (item.card) assert.equal(rate, 500);
  }
  assert.ok(rewards > 100);
  assert.equal(index.schemaVersion, 3);
  assert.equal(index.cardRatePerTenThousand, 500);
  assert.match(index.ratePolicy.card, /item_drop_card_min = item_drop_card_max = 500/);
  assert.match(index.ratePolicy.mvpDrops, /MVP 獎勵/);
});

test('search by Chinese, English and item ID; cards render 5.00%, other items only 會掉', () => {
  for (const query of ['波利卡片', 'poring card', 'PORING_CARD', '4001']) {
    const [hit] = search.search(index, query);
    assert.equal(hit.item.id, 4001, query);
    assert.ok(hit.card);
    assert.ok(hit.rows.every((row) => row.droppers.every((d) => d.rateText === '5.00%')));
    assert.ok(hit.rows.some((row) => row.map === 'prt_fild08' && row.droppers.some((d) => d.mobName === '波利')));
  }
  const [jellopy] = search.search(index, '909');
  assert.equal(jellopy.item.zh, '傑勒比結晶');
  assert.ok(jellopy.rows.every((row) => row.droppers.every((d) => d.rateText === '會掉')), 'no raw rate for non-cards');
  assert.equal(search.dropText(false, [7000], false), '會掉');
  assert.equal(search.dropText(false, [5000], true), 'MVP 獎勵');
  assert.equal(search.dropText(true, [500, 500], false), '5.00%／5.00%');
  assert.equal(search.dropText(true, [500], true), 'MVP 獎勵 5.00%');
  assert.equal(search.search(index, 'Jellopy')[0].item.id, 909);
  assert.equal(search.rateText(500), '5.00%');
  assert.equal(search.rateText(1), '0.01%');
  assert.deepEqual(search.search(index, '  '), []);
  const [baphCard] = search.search(index, '4147');
  assert.deepEqual(baphCard.rows.map((row) => [row.map, row.droppers.map((d) => [d.mobId, d.mvp, d.rateText])]),
    [['prt_maze03', [[1039, true, '5.00%']]]]);
  // Exact display names (zh/en) rank ahead of an Aegis-name tie: Baphomet Jr. Card's Aegis
  // name Baphomet__Card folds to "baphomet card" too.
  for (const query of ['Baphomet Card', 'baphomet  card', 'BAPHOMET_CARD'])
    assert.deepEqual(search.search(index, query).slice(0, 2).map((hit) => hit.item.id), [4147, 4129], query);
  assert.equal(search.search(index, '小巴風特卡片')[0].item.id, 4129);
  const ranked = {maps: {m: 'M'}, mobs: {1: ['A', 1]}, items: [
    {id: 1, en: 'Other', aegis: 'Red_Herb', drops: [['m', 1, 1]]}, {id: 2, zh: '紅草', en: 'Red Herb', aegis: 'Red_Herb_', drops: [['m', 1, 1]]},
    {id: 3, en: 'Red Herb Box', drops: [['m', 1, 1]]}]};
  assert.deepEqual(search.search(ranked, 'red herb').map((hit) => [hit.item.id, hit.score]), [[2, 1], [1, 2], [3, 3]]);
  assert.deepEqual(search.search(ranked, '紅草').map((hit) => hit.item.id), [2]);
});

test('one row per open map, every dropper with its rate, maps ascending by lowest dropper level', () => {
  const allowed = new Set(['prt_fild08', 'pay_fild01', 'prt_maze03', 'gef_dun01']);
  const [hit] = search.search(index, '傑勒比結晶', {allowedMaps: allowed, mapNames: {prt_fild08: '普隆德拉原野 08'}});
  assert.ok(hit.rows.length > 1);
  assert.ok(hit.rows.every((row) => allowed.has(row.map)));
  assert.equal(new Set(hit.rows.map((row) => row.map)).size, hit.rows.length, 'one row per map');
  assert.equal(hit.rows.find((row) => row.map === 'prt_fild08').mapName, '普隆德拉原野 08');
  for (const row of hit.rows) {
    assert.ok(row.droppers.length > 0);
    assert.equal(row.level, Math.min(...row.droppers.map((d) => d.mobLevel)));
    for (const d of row.droppers) assert.ok(d.mobName && d.rateText === '會掉');
  }
  for (let i = 1; i < hit.rows.length; i++) {
    const [a, b] = [hit.rows[i - 1], hit.rows[i]];
    assert.ok(a.level < b.level || (a.level === b.level && a.mapName.localeCompare(b.mapName, 'zh-Hant') <= 0));
  }
  // Evil Horn on prt_maze03: Baphomet Jr. drops it, Baphomet (MVP) gives it as MVP 獎勵; one row.
  const [horn] = search.search(index, '923', {allowedMaps: new Set(['prt_maze03'])});
  assert.deepEqual(horn.rows[0].droppers.map((d) => [d.mobId, d.mvp, d.mvpReward, d.rateText]),
    [[1101, false, false, '會掉'], [1039, true, true, 'MVP 獎勵']]);
  // An item only an MVP reward gives still lists its map.
  const [doll] = search.search(index, '750');
  assert.deepEqual(doll.rows.map((row) => [row.map, row.droppers.map((d) => d.rateText)]), [['prt_maze03', ['MVP 獎勵']]]);
  // The same mob both dropping an item and giving it as MVP reward shows two lines, drop first.
  const both = {maps: {m: 'M'}, mobs: {1: ['Boss', 9, 1]}, items: [{id: 1, en: 'X', card: true, drops: [['m', 1, 500, 1]],
    mvpDrops: [['m', 1, 500, 2]]}]};
  assert.deepEqual(search.search(both, '1')[0].rows[0].droppers.map((d) => d.rateText), ['5.00%', 'MVP 獎勵 5.00%']);
  assert.equal(horn.rows[0].level, index.mobs[1101][1]);
  // Equal lowest level falls back to the map name, then the map ID.
  const tie = {maps: {b_map: '乙', a_map: '乙', c_map: '甲'}, mobs: {1: ['A', 10], 2: ['B', 10], 3: ['C', 5]},
    items: [{id: 1, en: 'X', drops: [['b_map', 1, 100], ['a_map', 2, 100], ['c_map', 1, 100], ['c_map', 3, 50]]}]};
  assert.deepEqual(search.search(tie, '1')[0].rows.map((row) => [row.map, row.level]),
    [['c_map', 5], ['a_map', 10], ['b_map', 10]]);
  // A missing or 0 Level is unknown: that dropper and its map sort last, never first.
  const unknown = {maps: {a_map: '乙', b_map: '乙', c_map: '丙'}, mobs: {1: ['A', 0], 2: ['B'], 3: ['C', 30], 4: ['D', 20]},
    items: [{id: 1, en: 'X', drops: [['a_map', 1, 100], ['b_map', 2, 100], ['c_map', 3, 100], ['c_map', 1, 100], ['c_map', 4, 100]]}]};
  const [unknownHit] = search.search(unknown, '1');
  assert.deepEqual(unknownHit.rows.map((row) => [row.map, row.level]),
    [['c_map', 20], ['a_map', Infinity], ['b_map', Infinity]]);
  assert.deepEqual(unknownHit.rows[0].droppers.map((d) => d.mobId), [4, 3, 1]);
  assert.deepEqual(search.search(index, '波利卡片', {allowedMaps: new Set(['no_such_map'])}), []);
});

test('a mob listing the same item in two Drops slots: a card shows both rolls, other items one 會掉', () => {
  const dup = index.items.find((item) => item.drops.some((d, i) => item.drops.findIndex((e) => e[0] === d[0] && e[1] === d[1]) !== i));
  assert.ok(dup);
  const row = search.search(index, String(dup.id)).find((hit) => hit.item.id === dup.id).rows
    .flatMap((r) => r.droppers).find((d) => d.rates.length > 1);
  assert.equal(row.rateText, dup.card ? row.rates.map(search.rateText).join('／') : '會掉');
  const card = {maps: {m: 'M'}, mobs: {1: ['A', 1]}, items: [{id: 1, en: 'C', card: true, drops: [['m', 1, 500, 2], ['m', 1, 500, 1]]}]};
  assert.equal(search.search(card, '1')[0].rows[0].droppers[0].rateText, '5.00%／5.00%');
});

test('mountQuery: empty box keeps the map browser and preloads the index on focus', () => {
  const list = {dataset: {mode: 'items'}}, input = {value: '  '};
  assert.equal(search.mountQuery(list, input, {}, () => {}), false);
  assert.equal(list.dataset.mode, undefined);
  assert.equal(typeof input.onfocus, 'function');
});

test('open maps follow the server projection: wild + caves (dungeon) farm rows, hidden maps removed', () => {
  const data = {maps: [{map: 'prt_fild08', farmSelectionAvailable: true}, {map: 'pay_fild01', farmSelectionAvailable: false},
    {map: 'jor_twig', farmSelectionAvailable: true}, {map: 'prt_maze03', farmSelectionAvailable: true}],
  destinationList: {wild: [{map: 'prt_fild08'}, {map: 'jor_twig'}], caves: [{map: 'pay_fild01'}, {map: 'prt_maze03'}],
    towns: [{map: 'prontera'}]},
  worldMap: {maps: {prt_fild08: {}, pay_fild01: {}, jor_twig: {}, prontera: {}, prt_maze03: {}}}};
  assert.deepEqual([...search.destinationMaps(data)], ['prt_fild08', 'prt_maze03']);
});

test('committed gzip decodes to the committed JSON with a machine-independent header', () => {
  const text = fs.readFileSync('public/ro/data/rainbow-item-drops.json', 'utf8');
  const gzip = fs.readFileSync('public/ro/data/rainbow-item-drops.json.gz');
  assert.equal(gunzipSync(gzip).toString('utf8'), text);
  assert.deepEqual(gzip.subarray(0, 10), gzipIndex(text).subarray(0, 10));
  assert.equal(gzip.readUInt32LE(4), 0, 'MTIME 0');
  assert.equal(gzip[3], 0, 'no file name or extra fields');
  assert.ok(gzip.length < text.length / 4, `gzip ${gzip.length} bytes`);
  assert.equal(gunzipSync(gzipIndex('{"a":1}')).toString(), '{"a":1}');
});

const gzipBytes = fs.readFileSync('public/ro/data/rainbow-item-drops.json.gz');
const reply = (url) => url === search.GZIP_URL ? new Response(gzipBytes) : new Response(JSON.stringify(index));

test('load fetches the gzip index once, decodes it and keeps it for synchronous redraws', async () => {
  const calls = [];
  const fetcher = async (url) => { calls.push(url); return reply(url); };
  const loaded = await search.load(fetcher);
  assert.deepEqual(loaded, index);
  await search.load(fetcher);
  assert.deepEqual(calls, [search.GZIP_URL]);
  assert.equal(search.index, loaded);
  assert.match(search.GZIP_URL, /^\/ro\/data\/rainbow-item-drops\.json\.gz\?v=g236-v4$/);
  assert.equal(search.INDEX_URL, search.GZIP_URL.replace('.json.gz', '.json'));
});

test('load falls back to the plain JSON without DecompressionStream or when the gzip fails', async () => {
  // Each case needs a fresh module state: a failed or finished load is cached per page.
  const fresh = async () => { delete globalThis.RainbowItemSearch; await import(`../ops/ro-stack/dashboard/rainbow-item-search.js?${Math.random()}`);
    return globalThis.RainbowItemSearch; };
  for (const [name, decompression, fetcher, expected] of [
    ['no DecompressionStream', undefined, (url) => reply(url), [search.INDEX_URL]],
    ['gzip 404', globalThis.DecompressionStream, (url) => url === search.GZIP_URL ? new Response('', {status: 404}) : reply(url),
      [search.GZIP_URL, search.INDEX_URL]],
    ['gzip corrupt', globalThis.DecompressionStream, (url) => url === search.GZIP_URL ? new Response('not gzip') : reply(url),
      [search.GZIP_URL, search.INDEX_URL]]]) {
    const api = await fresh(), calls = [];
    const saved = globalThis.DecompressionStream;
    globalThis.DecompressionStream = decompression;
    try { assert.deepEqual(await api.load(async (url) => { calls.push(url); return fetcher(url); }), index, name); }
    finally { globalThis.DecompressionStream = saved; }
    assert.deepEqual(calls, expected, name);
  }
  globalThis.RainbowItemSearch = search;
});
