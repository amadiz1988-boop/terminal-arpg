// G8L-236: rebuild the Rainbow Bridge drop index against the live server's mob_db.
// Usage: node tools/g236/build-prod-drop-index.mjs <rathena-root> <js-yaml module path>
// Keeps spawns, names and map labels from the pinned main-history seed (SHA256 038a350f...).
// The seed is identical to the 3f37b67 deployment input; no legacy branch is required.
// Run from an isolated checkout; outputs replace its JSON and gzip. Drop rows come from the live
// db/re/mob_db.yml (+ db/import). Rows the live data turned into Zeny (Zeny + SourceItem)
// never drop the item and are omitted. Rates follow mob.cpp with the live battle config:
// every item_rate_* is 100, so normal drops keep Rate (1..10000), except Card-type items in
// normal Drops of non-treasure monsters, fixed at item_drop_card_min = max = 500 (5%).
// MVP monsters (Modes.Mvp, or MvpExp > 0) award MvpDrops and get the mob index MVP flag.
// MvpDrops use item_rate_mvp (100, 1..10000) and treasure chests item_rate_treasure (100),
// so those keep Rate even for cards. mob_item_ratio is empty on the live server.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import zlib from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const [root, yamlPath] = process.argv.slice(2);
if (!root || !yamlPath) throw Error('usage: build-prod-drop-index.mjs <rathena-root> <js-yaml>');
const yaml = createRequire(import.meta.url)(yamlPath);
const CARD_RATE = 500;
const load = rel => {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) return [];
  return yaml.load(fs.readFileSync(file, 'utf8'), {json: true})?.Body ?? [];
};
const items = new Map(); // lower-case aegis -> {id, type, name}
for (const rel of ['db/re/item_db_equip.yml', 'db/re/item_db_etc.yml', 'db/re/item_db_usable.yml', 'db/import/item_db.yml'])
  for (const row of load(rel)) items.set(String(row.AegisName).toLowerCase(), {id: row.Id, type: row.Type ?? 'Etc', name: row.Name});
const mobs = new Map();
for (const rel of ['db/re/mob_db.yml', 'db/import/mob_db.yml'])
  for (const row of load(rel)) mobs.set(row.Id, {...(mobs.get(row.Id) ?? {}), ...row});
const isMvp = row => row?.Modes?.Mvp === true || row?.MvpExp > 0;
const out = path.resolve('public/ro/data/rainbow-item-drops.json');
const old = JSON.parse(execFileSync('git', ['-C', fileURLToPath(new URL('../../', import.meta.url)), 'show', '246d72c401a461be29f15d0b971ce2a4ac695f11:public/ro/data/rainbow-item-drops.json'], {encoding: 'utf8', maxBuffer: 2 * 1024 * 1024}));
const spawn = new Map(); // mob -> ordered maps, from the generated spawn index
for (const item of old.items) for (const [map, mob] of [...item.drops, ...(item.mvpDrops ?? [])]) {
  const maps = spawn.get(mob) ?? []; if (!maps.includes(map)) maps.push(map); spawn.set(mob, maps);
}
const byId = new Map(old.items.map(item => [item.id, item]));
const built = new Map(), stats = {zenyRows: 0, itemRows: 0, mvpRows: 0, unknownItem: 0};
const add = (info, key, map, mob, rate, raw) => {
  const prev = byId.get(info.id);
  const item = built.get(info.id) ?? {id: info.id, ...(prev?.zh ? {zh: prev.zh} : {}), en: prev?.en ?? info.name,
    aegis: prev?.aegis ?? info.aegis, ...(info.type === 'Card' ? {card: true} : {}), drops: []};
  (item[key] ??= []).push(raw === undefined ? [map, mob, rate] : [map, mob, rate, raw]);
  built.set(info.id, item);
};
for (const [mob, maps] of [...spawn].sort((a, b) => a[0] - b[0])) {
  const row = mobs.get(mob); if (!row) continue;
  const treasure = row.RaceGroups?.Treasure === true;
  for (const drop of row.Drops ?? []) {
    if (drop.Zeny != null) { stats.zenyRows += maps.length; continue; }
    if (!drop.Item || !(drop.Rate > 0)) continue;
    const info = items.get(String(drop.Item).toLowerCase());
    if (!info) { stats.unknownItem++; continue; }
    info.aegis = drop.Item;
    const card = info.type === 'Card' && !treasure;
    for (const map of maps) { add(info, 'drops', map, mob, card ? CARD_RATE : Math.min(drop.Rate, 10000), card ? drop.Rate : undefined); stats.itemRows++; }
  }
  if (isMvp(row)) for (const drop of row.MvpDrops ?? []) {
    if (!drop.Item || !(drop.Rate > 0)) continue;
    const info = items.get(String(drop.Item).toLowerCase());
    if (!info) { stats.unknownItem++; continue; }
    info.aegis = drop.Item;
    for (const map of maps) { add(info, 'mvpDrops', map, mob, Math.min(drop.Rate, 10000)); stats.mvpRows++; }
  }
}
// Mob labels stay from the generated index; the MVP flag follows the live mob_db.
const liveMobs = Object.fromEntries(Object.entries(old.mobs).map(([id, [name, level, ...rest]]) => {
  const row = mobs.get(Number(id));
  const mvp = row ? isMvp(row) : rest[0] === 1;
  return [id, mvp ? [name, level, 1] : [name, level]];
}));
const index = {schemaVersion: 4, kind: old.kind, sources: {...old.sources,
  drops: 'live server db/re/mob_db.yml + db/import/mob_db.yml (Zeny rows omitted); MvpDrops of MVP monsters (Modes.Mvp or MvpExp > 0) as mvpDrops'},
  ratePolicy: {unit: '1/10000, after the live battle config (all item_rate_* = 100, no mob_item_ratio)',
    card: 'Card-type items in normal Drops: item_drop_card_min = max = 500 (5%); 4th field keeps the mob_db Rate',
    other: 'mob_db Rate, capped to 1..10000', mvpDrops: 'MvpDrops use item_rate_mvp = 100: mob_db Rate, cards included',
    treasure: 'treasure chests use item_rate_treasure = 100: mob_db Rate, cards included',
    excluded: 'Rate 0 rows and Zeny rows (CI824-ZENY, the item itself never drops)',
    killTimeModifiers: 'not applied: RENEWAL_DROP level penalty, VIP, item boosts'},
  cardRatePerTenThousand: CARD_RATE, maps: old.maps, mobs: liveMobs,
  items: [...built.values()].filter(item => item.drops.length || item.mvpDrops?.length).sort((a, b) => a.id - b.id)};
const json = JSON.stringify(index);
fs.writeFileSync(out, json);
fs.writeFileSync(out + '.gz', zlib.gzipSync(json, {level: 9}));
console.log(JSON.stringify({...stats, items: index.items.length, bytes: json.length}));
