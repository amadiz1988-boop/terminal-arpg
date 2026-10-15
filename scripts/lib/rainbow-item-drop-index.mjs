// G8L-236: Rainbow Bridge item search index. Pure functions only; the CLI
// (scripts/build-rainbow-item-drop-index.mjs) supplies the files.
//
// Spawns and drops come from rAthena only: the committed map-info details are
// generated from the active npc/re/scripts_main.conf `monster` rows and
// db/re/mob_db.yml Drops (scripts/build-ro-map-info.mjs); `boss_monster` rows
// (MVP/boss spawns) of the same load tree are added from mob_db directly. The
// builder re-reads rAthena and fails on any drift instead of publishing a
// different number.

import { gzipSync } from 'node:zlib';

// Server-wide product setting (user decision 2026-10-15): item_drop_card_min =
// item_drop_card_max = 500. rAthena mob_drop_adjust() caps every IT_CARD drop
// into [min, max] at load (src/map/mob.cpp mob_drop_adjust / IT_CARD case),
// so every normal card drop is 500/10000 = 5.00%.
export const CARD_DROP_RATE = 500;
// Other items keep the raw mob_db Rate: the committed rAthena
// conf/battle/drops.conf keeps every item_rate_* at 100 with min 1 / max 10000.
export const RATE_POLICY = {
  card: 'item_drop_card_min = item_drop_card_max = 500 (server-wide setting)',
  other: 'raw db/re/mob_db.yml Rate; rAthena conf/battle/drops.conf item_rate_* = 100 (conf/import not in Git)',
  excluded: 'MvpDrops (reward to the top MVP damager, not a monster drop) are never read; Rate 0 rows',
  killTimeModifiers: 'not applied: RENEWAL_DROP level penalty, VIP, item boosts, pa_auto_drop_rate',
};

// Same coordinate-free tolerant row rule as scripts/build-ro-map-info.mjs, for
// the rAthena spawn keywords `monster` and `boss_monster`.
export const SPAWN_ROWS = {
  monster: /^([^,\s]+)(?:,[^\t]*)?\tmonster\t[^\t]+\t(\d+),(\d+)(?:,(\d+))?(?:,(\d+))?/,
  boss_monster: /^([^,\s]+)(?:,[^\t]*)?\tboss_monster\t[^\t]+\t(\d+),(\d+)(?:,(\d+))?(?:,(\d+))?/,
};

export function parseSpawnCounts(scriptTexts, type = 'monster') {
  const byMap = new Map(), row = SPAWN_ROWS[type];
  for (const text of scriptTexts)
    for (const line of String(text).split(/\r?\n/)) {
      const match = line.match(row);
      if (!match) continue;
      const counts = byMap.get(match[1]) ?? new Map();
      counts.set(Number(match[2]), (counts.get(Number(match[2])) ?? 0) + Number(match[3]));
      byMap.set(match[1], counts);
    }
  return byMap;
}

const dropKey = (drops) => drops.map((d) => `${d.item}:${d.rate}`).sort().join(',');

// Returns the drift between committed map-info details and rAthena sources.
export function auditMapInfo({ details, mobById, spawnCounts }) {
  const drift = [];
  for (const detail of details) {
    const counts = spawnCounts.get(detail.id) ?? new Map();
    const listed = new Map(detail.monsters.map((m) => [m.id, m.count]));
    for (const id of new Set([...counts.keys(), ...listed.keys()]))
      if (counts.get(id) !== listed.get(id))
        drift.push(`${detail.id}: spawn ${id} map-info=${listed.get(id)} rathena=${counts.get(id)}`);
    for (const monster of detail.monsters) {
      const mob = mobById.get(monster.id);
      if (!mob) { drift.push(`${detail.id}: mob ${monster.id} missing in mob_db`); continue; }
      const source = (mob.Drops ?? []).map((d) => ({ item: d.Item, rate: d.Rate }));
      const listedDrops = (monster.drops ?? []).map((d) => ({ item: d.aegisName, rate: d.ratePerTenThousand }));
      if (dropKey(source) !== dropKey(listedDrops))
        drift.push(`${detail.id}: drops of mob ${monster.id} differ from mob_db`);
      if ((Number(mob.MvpExp ?? 0) > 0) !== monster.isMvp)
        drift.push(`${detail.id}: MVP flag of mob ${monster.id} differs from mob_db`);
    }
  }
  return drift;
}

// map-info writes "道具 #id"/"怪物 #id" when twRO has no name; use rAthena's.
const placeholder = (name) => /^(道具|怪物) #\d+$/.test(name ?? '');

const hanName = (name) => (/\p{Script=Han}/u.test(name ?? '') ? name : null);

// boss_monster spawns are not in map-info; build the same monster shape from mob_db.
function bossMonsters({ detail, bossSpawns, mobById, itemByAegis, mobNames }) {
  const listed = new Set(detail.monsters.map((m) => m.id));
  return [...(bossSpawns.get(detail.id)?.keys() ?? [])].filter((id) => !listed.has(id)).map((id) => {
    const mob = mobById.get(id);
    if (!mob) throw new Error(`BOSS_MOB_NOT_IN_MOB_DB ${id}`);
    return { id, name: hanName(mobNames[mob.AegisName]) ?? String(mob.Name), level: Number(mob.Level ?? 0),
      isMvp: Number(mob.MvpExp ?? 0) > 0, drops: (mob.Drops ?? []).map((drop) => {
        const item = itemByAegis.get(drop.Item);
        if (!item) throw new Error(`ITEM_NOT_IN_ITEM_DB ${drop.Item}`);
        return { itemId: item.id, aegisName: drop.Item, ratePerTenThousand: drop.Rate };
      }) };
  });
}

// details: map-info detail JSON; itemById/mobById: rAthena db rows by Id;
// bossSpawns: parseSpawnCounts(scripts, 'boss_monster'); mobNames: twRO names by AegisName.
export function buildRainbowItemDropIndex({ details, itemById, mobById = new Map(),
  bossSpawns = new Map(), mobNames = {}, sources }) {
  const maps = {}, mobs = {}, items = new Map(), itemZh = new Map();
  const itemByAegis = new Map([...itemById].map(([id, item]) => [item.AegisName, { id }]));
  for (const detail of details) for (const monster of detail.monsters)
    for (const drop of monster.drops ?? [])
      if (drop.name && !placeholder(drop.name) && !itemZh.has(drop.itemId)) itemZh.set(drop.itemId, drop.name);
  for (const detail of [...details].sort((a, b) => a.id.localeCompare(b.id))) {
    const monsters = [...detail.monsters,
      ...bossMonsters({ detail, bossSpawns, mobById, itemByAegis, mobNames })];
    for (const monster of monsters) {
      for (const drop of monster.drops ?? []) {
        if (!(drop.ratePerTenThousand > 0)) continue;
        const item = itemById.get(drop.itemId);
        if (!item) throw new Error(`ITEM_NOT_IN_ITEM_DB ${drop.itemId}`);
        // twRO item names live in map-info; items only boss rows drop may have none.
        const card = item.Type === 'Card', zh = itemZh.get(drop.itemId);
        const row = items.get(drop.itemId) ?? { id: drop.itemId,
          ...(zh ? { zh } : {}),
          en: String(item.Name ?? drop.aegisName), aegis: drop.aegisName,
          ...(card ? { card: true } : {}), drops: [] };
        // [mapId, mobId, displayed rate(, raw mob_db rate when it differs)] in 1/10000;
        // one entry per mob_db Drops slot, so a mob listing an item twice rolls twice.
        const rate = card ? CARD_DROP_RATE : drop.ratePerTenThousand;
        row.drops.push(rate === drop.ratePerTenThousand ? [detail.id, monster.id, rate]
          : [detail.id, monster.id, rate, drop.ratePerTenThousand]);
        items.set(drop.itemId, row);
        maps[detail.id] = detail.name;
        // [name, rAthena Level(, 1 for MVP)]
        const name = placeholder(monster.name) ? String(mobById.get(monster.id)?.Name ?? monster.name) : monster.name;
        mobs[monster.id] = monster.isMvp ? [name, monster.level, 1] : [name, monster.level];
      }
    }
  }
  const list = [...items.values()].sort((a, b) => a.id - b.id);
  for (const item of list)
    item.drops.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || b[2] - a[2]);
  return { schemaVersion: 2, kind: 'rainbow-item-drop-index', sources,
    ratePolicy: RATE_POLICY, cardRatePerTenThousand: CARD_DROP_RATE,
    maps, mobs, items: list };
}

// Reproducible gzip of the index text: level 9, MTIME 0, no file name, OS byte 255
// (unknown) instead of the build host's, so the header never depends on the machine.
export function gzipIndex(text) {
  const gzip = gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  gzip.writeUInt32LE(0, 4);
  gzip[9] = 255;
  return gzip;
}
