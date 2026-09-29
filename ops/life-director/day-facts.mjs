// Life Director V1: deterministic daily facts (PL1-A factual Diary input).
//
// Builds a short numbered fact list for one resident and one game day from
// authoritative Event Ledger rows (persistent_life_event) and delivered inbox
// messages. Every diary sentence must trace back to these facts; the LLM only
// narrates them (Constitution: Event Ledger = FACTUAL MEMORY, LLM narrates).

export function buildDayFacts({ events = [], messages = [], mapNames = {}, yesterdayPlan = null }) {
  const perMap = new Map();
  const bump = (map, key) => {
    if (!perMap.has(map)) perMap.set(map, { kills: 0, loot: 0, deaths: 0 });
    perMap.get(map)[key] += 1;
  };
  const visited = [];
  for (const e of events) {
    if (!e.map) continue;
    if (e.type === 'MONSTER_KILL') bump(e.map, 'kills');
    else if (e.type === 'LOOT_ACQUIRED') bump(e.map, 'loot');
    else if (e.type === 'PLAYER_DEATH') bump(e.map, 'deaths');
    if (e.type === 'MAP_CHANGED' && !visited.includes(e.map)) visited.push(e.map);
  }
  const name = (m) => mapNames[m] ?? m;
  const facts = [];
  const add = (text, terms) => facts.push({ id: `F${facts.length + 1}`, text, terms });
  for (const [map, c] of [...perMap.entries()].sort((a, b) => b[1].kills - a[1].kills || a[0].localeCompare(b[0]))) {
    if (c.kills) add(`在${name(map)}打倒 ${c.kills} 隻怪物`, [name(map), map, String(c.kills)]);
    if (c.loot) add(`在${name(map)}撿到東西 ${c.loot} 次`, [name(map), map, String(c.loot)]);
    if (c.deaths) add(`在${name(map)}倒下 ${c.deaths} 次`, [name(map), map, String(c.deaths)]);
  }
  for (const map of visited.filter((m) => !perMap.has(m)).slice(0, 3)) add(`去過${name(map)}`, [name(map), map]);
  const talkers = new Map();
  for (const m of messages) if (m.senderName) talkers.set(m.senderName, (talkers.get(m.senderName) ?? 0) + 1);
  for (const [who, n] of [...talkers.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3))
    add(`和${who}聊了 ${n} 句`, [who, String(n)]);
  if (yesterdayPlan?.reason) add(`今天原本打算：${yesterdayPlan.reason}`, []);
  if (!facts.length) add('今天沒有特別的事', []);
  return facts;
}

// Numeric day summary for mood reconciliation. huntMs comes from experience.
export function summarizeDay({ events = [], messages = [], huntMs = 0 }) {
  const count = (type) => events.filter((e) => e.type === type).length;
  return {
    kills: count('MONSTER_KILL'), loot: count('LOOT_ACQUIRED'), deaths: count('PLAYER_DEATH'),
    talkers: new Set(messages.map((m) => m.senderName).filter(Boolean)).size,
    huntHours: Math.round((huntMs / 3_600_000) * 100) / 100,
  };
}

// Plain factual diary used whenever the narrated one is missing or rejected.
export function factualDiary(facts) {
  return facts.map((f) => f.text).join('。') + '。';
}

// A narrated diary passes only if it cites real fact ids and every number,
// map and name it mentions comes from the facts.
export function checkDiary(text, citedIds, facts, { maxChars = 200, knownNames = [] } = {}) {
  const diary = String(text ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!diary) return { ok: false, error: 'EMPTY' };
  if ([...diary].length > maxChars) return { ok: false, error: 'TOO_LONG' };
  if (/https?:\/\//.test(diary)) return { ok: false, error: 'URL' };
  const ids = new Set(facts.map((f) => f.id));
  const cited = (Array.isArray(citedIds) ? citedIds : []).filter((id) => ids.has(id));
  if (!cited.length) return { ok: false, error: 'NO_CITATION' };
  const allowed = new Set(facts.flatMap((f) => f.terms));
  for (const n of diary.match(/\d+/g) ?? []) if (!allowed.has(n)) return { ok: false, error: `UNBACKED_NUMBER:${n}` };
  for (const code of diary.match(/[a-z]+_?[a-z]*\d+[a-z0-9_]*/g) ?? []) if (!allowed.has(code)) return { ok: false, error: `UNBACKED_MAP:${code}` };
  for (const who of knownNames) if (diary.includes(who) && !allowed.has(who)) return { ok: false, error: `UNBACKED_NAME:${who}` };
  return { ok: true, diary, cited };
}
