// G8L-236: Rainbow Bridge item search index. Pure functions only; the CLI
// (scripts/build-rainbow-item-drop-index.mjs) supplies the files.
//
// Spawns and drops come from rAthena only: the committed map-info details are
// generated from the active npc/re/scripts_main.conf spawn tree and
// db/re/mob_db.yml Drops (scripts/build-ro-map-info.mjs). The builder re-reads
// rAthena and fails on any drift instead of publishing a different number.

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
  excluded: 'MVP monsters (MvpExp > 0) and their drops; MvpDrops are never read',
  killTimeModifiers: 'not applied: RENEWAL_DROP level penalty, VIP, item boosts, pa_auto_drop_rate',
};

// Same coordinate-free tolerant row rule as scripts/build-ro-map-info.mjs.
export const SPAWN_ROW =
  /^([^,\s]+)(?:,[^\t]*)?\tmonster\t[^\t]+\t(\d+),(\d+)(?:,(\d+))?(?:,(\d+))?/;

export function parseSpawnCounts(scriptTexts) {
  const byMap = new Map();
  for (const text of scriptTexts)
    for (const line of String(text).split(/\r?\n/)) {
      const match = line.match(SPAWN_ROW);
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

// details: map-info detail JSON; itemById/mobById: rAthena db rows by Id.
export function buildRainbowItemDropIndex({ details, itemById, mobById = new Map(), sources }) {
  const maps = {}, mobs = {}, items = new Map();
  for (const detail of [...details].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const monster of detail.monsters) {
      if (monster.isMvp) continue;
      for (const drop of monster.drops ?? []) {
        if (!(drop.ratePerTenThousand > 0)) continue;
        const item = itemById.get(drop.itemId);
        if (!item) throw new Error(`ITEM_NOT_IN_ITEM_DB ${drop.itemId}`);
        const card = item.Type === 'Card';
        const row = items.get(drop.itemId) ?? { id: drop.itemId,
          ...(placeholder(drop.name) ? {} : { zh: drop.name }),
          en: String(item.Name ?? drop.aegisName), aegis: drop.aegisName,
          ...(card ? { card: true } : {}), drops: [] };
        // [mapId, mobId, displayed rate(, raw mob_db rate when it differs)] in 1/10000;
        // one entry per mob_db Drops slot, so a mob listing an item twice rolls twice.
        const rate = card ? CARD_DROP_RATE : drop.ratePerTenThousand;
        row.drops.push(rate === drop.ratePerTenThousand ? [detail.id, monster.id, rate]
          : [detail.id, monster.id, rate, drop.ratePerTenThousand]);
        items.set(drop.itemId, row);
        maps[detail.id] = detail.name;
        mobs[monster.id] = [placeholder(monster.name)
          ? String(mobById.get(monster.id)?.Name ?? monster.name) : monster.name, monster.level];
      }
    }
  }
  const list = [...items.values()].sort((a, b) => a.id - b.id);
  for (const item of list)
    item.drops.sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]) || a[1] - b[1]);
  return { schemaVersion: 1, kind: 'rainbow-item-drop-index', sources,
    ratePolicy: RATE_POLICY, cardRatePerTenThousand: CARD_DROP_RATE,
    maps, mobs, items: list };
}
