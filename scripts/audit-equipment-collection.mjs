// G8L-300 靜態試算。從 Web 根目錄執行，RO_RATHENA_ROOT 指向同版 Renewal 來源。
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseYamlRecords, readMobDbText} from './lib/ro-yaml-records.mjs';
import {series, themes, seriesPreview} from './lib/equipment-collection-series.mjs';
import {rewardTable} from './lib/equipment-collection-rewards.mjs';
import '../ops/ro-stack/dashboard/world-map-grid.js';

const root = process.env.RO_RATHENA_ROOT;
if (!root) throw new Error('RO_RATHENA_ROOT required');
const native = path => readFileSync(join(root, path), 'utf8');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const index = json('public/ro/data/rainbow-item-drops.json');
const info = json('public/ro/data/map-info.json');
const sources = json('ops/ro-stack/persistent-agent/world-map-teleport-source.json');
const positioned = new Set(info.worldMap.regions.flatMap(region => region.mapIds));
// Static candidate set only. Live projection also checks Native cache, flags and landing cells.
const maps = new Set(sources.maps.filter(({map, habitat, monsters}) =>
  positioned.has(map) && !globalThis.RainbowWorldMap.hidden(map) &&
  ['NORMAL_FIELD', 'NORMAL_DUNGEON'].includes(habitat) && monsters.length > 0 &&
  info.maps[map]?.farmSelectionAvailable === true && info.maps[map].unlocked === true
).map(row => row.map));

const items = new Map(), mobs = new Map();
const equipment = native('db/re/item_db_equip.yml');
const overrides = native('db/import/item_db.yml');
const imports = [...overrides.matchAll(/^  - Path: (\S+)(?:\r?\n    Mode: (\S+))?/gm)]
  .filter(match => !match[2] || match[2] === 'Renewal').map(match => native(match[1]));
for (const source of [native('db/re/item_db_usable.yml'), equipment, native('db/re/item_db_etc.yml'), overrides, ...imports])
  for (const row of parseYamlRecords(source)) items.set(row.Id, {...items.get(row.Id), ...row});
for (const row of parseYamlRecords(await readMobDbText(native), true))
  if (row.Drops.length) mobs.set(row.Id, row.Drops);

const candidates = new Map();
function record(map, mob, id, aegis, rate) {
  if (!maps.has(map) || !(rate > 0)) return;
  const item = items.get(id);
  if (!item || item.AegisName !== aegis) throw new Error('Item mismatch ' + id);
  if (!['Weapon', 'Armor'].includes(item.Type)) return;
  if (!mobs.get(mob)?.some(drop => drop.Item === aegis && drop.Rate === rate))
    throw new Error('Native Drops mismatch ' + [map, mob, id]);
  candidates.set(id, Math.max(candidates.get(id) ?? 0, rate));
}
for (const item of index.items)
  for (const [map, mob, rate] of item.drops) record(map, mob, item.id, item.aegis, rate);
const indexed = candidates.size;
const missingMaps = [...maps].filter(map => !Object.hasOwn(index.maps, map));
const additions = {};
for (const map of missingMaps) {
  const before = candidates.size;
  const detail = json('public/ro/data/map-info/' + map + '.json');
  if (detail.id !== map) throw new Error('Map mismatch ' + map);
  for (const monster of detail.monsters)
    for (const drop of monster.drops)
      record(map, monster.id, drop.itemId, drop.aegisName, drop.ratePerTenThousand);
  additions[map] = candidates.size - before;
}

const ids = [...candidates.keys()].sort((a, b) => a - b);
const weapons = ids.filter(id => items.get(id).Type === 'Weapon').length;
const rare = limit => ids.filter(id => candidates.get(id) <= limit).length;
const tags = {bAllStats: [], bSpeedRate: [], bSpeedAddRate: []};
for (const block of equipment.split(/^  - Id: /m).slice(1)) {
  const id = Number.parseInt(block, 10);
  if (!candidates.has(id)) continue;
  for (const tag of Object.keys(tags))
    if (new RegExp('\\b' + tag + '\\b', 'i').test(block)) tags[tag].push(id);
}
const assigned = Object.values(series).flat();
if (assigned.length !== ids.length || new Set(assigned).size !== ids.length ||
    assigned.some(id => !candidates.has(id)) || themes.some(t => t.slots.flat().some(id => !candidates.has(id))))
  throw new Error('G8L-300 系列與候選清單不符，請重新核對分類及組合');
console.log(JSON.stringify({seriesPreview: seriesPreview(ids), maps: maps.size, indexed, additions, weapons, armor: ids.length - weapons,
  bestAtMost5: rare(5), bestAtMost1: rare(1), tags, ids, rewards: rewardTable(ids.length)}, null, 2));
