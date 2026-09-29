// Life Director V1: per-character map experience. Pure; no I/O.
//
// Product decision C (2026-09-29): a resident chooses where to hunt from its
// own lived experience, shaped by temperament and today's motive. Experience is
// a projection of authoritative Event Ledger facts (persistent_life_event):
// MONSTER_KILL, LOOT_ACQUIRED, PLAYER_DEATH carry the map they happened on.
// It is decision state only; the ledger stays the factual memory.
//
// Each map keeps: huntMs, kills, loot, deaths, visits, lastAt.

const HOUR = 3_600_000;
export const KNOWN_AFTER_MS = 10 * 60_000;

export function emptyExperience() {
  return {};
}

function row(experience, map) {
  experience[map] ??= { huntMs: 0, kills: 0, loot: 0, deaths: 0, visits: 0, lastAt: 0 };
  return experience[map];
}

// Fold ledger events into experience. Unknown event types are ignored.
export function foldEvents(experience, events, now) {
  const next = structuredClone(experience ?? {});
  for (const event of events ?? []) {
    const map = event.map;
    if (typeof map !== 'string' || !map) continue;
    if (event.type === 'MONSTER_KILL') row(next, map).kills += 1;
    else if (event.type === 'LOOT_ACQUIRED') row(next, map).loot += 1;
    else if (event.type === 'PLAYER_DEATH') row(next, map).deaths += 1;
    else continue;
    row(next, map).lastAt = now;
  }
  return next;
}

// Time actually spent farming the chosen hunt map since the previous pass.
export function addHuntTime(experience, map, elapsedMs, now) {
  if (!map || !(elapsedMs > 0)) return experience;
  const next = structuredClone(experience ?? {});
  const r = row(next, map);
  r.huntMs += Math.min(elapsedMs, 10 * 60_000); // a long gap is not trusted as play time
  r.lastAt = now;
  return next;
}

export function markVisit(experience, map, now) {
  const next = structuredClone(experience ?? {});
  const r = row(next, map);
  r.visits += 1;
  r.lastAt = now;
  return next;
}

export const MOTIVES = Object.freeze(['LEVEL_UP', 'EARN_ZENY', 'EXPLORE', 'SOCIALIZE', 'REST']);

// How a resident feels about one legal map. Readable weights, not a tuned model.
// level fit keeps the resident near its level; experience says how it went;
// temperament says how much deaths hurt and how appealing new places are;
// the motive says what matters today.
export function scoreMap({ option, baseLevel, experience, temperament = {}, motive = 'LEVEL_UP', previousMap = null }) {
  const risk = temperament.risk ?? 0.5;
  const curiosity = temperament.curiosity ?? 0.5;
  const preferred = baseLevel - 3 + Math.round((risk - 0.5) * 6);
  const center = (option.levelRange.min + option.levelRange.max) / 2;
  const parts = { level: -Math.abs(center - preferred) / 10 };
  if (option.dungeon && risk < 0.35) parts.level -= 0.2;
  const seen = experience?.[option.map];
  if (seen && seen.huntMs >= KNOWN_AFTER_MS) {
    const hours = seen.huntMs / HOUR;
    const killRate = seen.kills / hours, lootRate = seen.loot / hours, deathRate = seen.deaths / hours;
    parts.kills = Math.min(killRate / 200, 1) * (motive === 'LEVEL_UP' ? 0.6 : 0.3);
    parts.loot = Math.min(lootRate / 60, 1) * (motive === 'EARN_ZENY' ? 0.6 : 0.2);
    parts.deaths = -Math.min(deathRate, 3) * (1 - risk) * 0.4;
  } else {
    parts.novelty = curiosity * (motive === 'EXPLORE' ? 0.6 : 0.25);
  }
  if (option.map === previousMap) parts.familiar = motive === 'EXPLORE' ? 0 : 0.1;
  // 20 per portal hop: one hop costs 0.05, about half a level of fit; capped at 10 hops.
  if (Number.isFinite(option.routeCost)) parts.distance = -Math.min(option.routeCost, 200) / 400;
  const total = Object.values(parts).reduce((sum, v) => sum + v, 0);
  return { total: Math.round(total * 1000) / 1000, parts };
}

// Short, number-light summary for the daily plan prompt.
export function describeExperience(experience, map) {
  const seen = experience?.[map];
  if (!seen || seen.huntMs < KNOWN_AFTER_MS) return '沒去過';
  const hours = Math.max(seen.huntMs / HOUR, 0.1);
  const parts = [`打過約 ${hours.toFixed(1)} 小時`, `每小時約 ${Math.round(seen.kills / hours)} 隻`];
  if (seen.deaths) parts.push(`死過 ${seen.deaths} 次`);
  return parts.join('，');
}
