(function attachRiftCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.roRiftCore = api;
})(typeof globalThis === 'object' ? globalThis : this, function buildRiftCore() {
  'use strict';

  // Presentation-only model for the rift viewer. Every entity and every combat
  // event comes from the authoritative read-only projection; this module only
  // orders, delays and interpolates what the server already reported.

  const MONSTER_LINE = {
    TARGET: /^You are now attacking Monster (.+?)(?: \((\d+)\))?$/,
    SWING: /^You attack Monster (.+?)(?: \((\d+)\))?(?: \(Dmg: ([^)]*)\))?$/,
    KILL: /^Target Monster (.+?)(?: \((\d+)\))? died$/,
  };

  function parseDamage(text) {
    const match = String(text ?? '').match(/^\s*(\d+)(?:\s*\*\s*(\d+))?/);
    if (!match) return null;
    const value = Number(match[1]) * (match[2] ? Number(match[2]) : 1);
    return Number.isSafeInteger(value) ? value : null;
  }

  // Parses the combat-terminal grammar that Dashboard derives from native
  // Persistent Life events (web-observation.mjs nativeLifeEventLine).
  function parseCombatLine(line) {
    const raw = String(line ?? '').trim();
    if (!raw) return null;
    let match = raw.match(MONSTER_LINE.TARGET);
    if (match)
      return { type: 'TARGET', raw, targetName: match[1], targetId: match[2] ?? null };
    match = raw.match(MONSTER_LINE.SWING);
    if (match) {
      const damage = match[3] === undefined ? null : parseDamage(match[3]);
      return {
        type: damage === null ? 'ATTACK' : 'HIT',
        raw,
        targetName: match[1],
        targetId: match[2] ?? null,
        damage,
      };
    }
    match = raw.match(MONSTER_LINE.KILL);
    if (match)
      return { type: 'KILL', raw, targetName: match[1], targetId: match[2] ?? null };
    match = raw.match(/^Item added to inventory: (.+?) \((\d+)\) x (\d+)/);
    if (match)
      return { type: 'LOOT', raw, itemName: match[1], itemId: Number(match[2]), amount: Number(match[3]) };
    if (/^(?:You have died|玩家死亡)/.test(raw)) return { type: 'DEATH', raw };
    match = raw.match(/^Map Change:\s*(.+)$/);
    if (match) return { type: 'MAP_CHANGE', raw, map: match[1].trim() };
    return null;
  }

  // Short Traditional Chinese label for the log line shown next to the rift.
  function eventLabel(event) {
    switch (event?.type) {
      case 'TARGET': return '[索敵] 鎖定 ' + event.targetName;
      case 'ATTACK': return '[攻擊] 你攻擊 ' + event.targetName;
      case 'HIT': return '[攻擊] 你攻擊 ' + event.targetName + '（傷害：' + event.damage + '）';
      case 'KILL': return '[擊殺] ' + event.targetName + ' 倒下了';
      case 'LOOT': return '[拾取] ' + event.itemName + ' x' + event.amount;
      case 'DEATH': return '[死亡] 角色倒下了';
      case 'MAP_CHANGE': return '[移動] 進入 ' + event.map;
      default: return event?.raw ?? '';
    }
  }

  // RO direction index: 0=S 1=SW 2=W 3=NW 4=N 5=NE 6=E 7=SE, with world y up.
  function roDirection(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
    const angle = Math.atan2(-dx, -dy);
    return ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  }

  const FIRST_JOB_BODY = { 0: 'novice', 1: 'swordsman', 2: 'mage', 3: 'archer', 4: 'acolyte', 5: 'merchant', 6: 'thief' };
  const LINEAGE = {
    7: 1, 13: 1, 14: 1, 21: 1,
    8: 4, 15: 4,
    9: 2, 16: 2,
    10: 5, 18: 5,
    11: 3, 19: 3, 20: 3,
    12: 6, 17: 6,
  };
  const EXACT_OTHER = { 23: 'supernovice', 24: 'gunslinger', 25: 'ninja', 4046: 'taekwon' };

  // The local showcase only holds novice/first-job bodies. Higher jobs fall
  // back to their first-job lineage and are reported as approximate.
  function bodyForJob(jobId) {
    let id = Number(jobId);
    if (!Number.isSafeInteger(id) || id < 0) return { key: null, exact: false };
    if (EXACT_OTHER[id]) return { key: EXACT_OTHER[id], exact: true };
    if (FIRST_JOB_BODY[id]) return { key: FIRST_JOB_BODY[id], exact: true };
    let exact = false;
    if (id >= 4001 && id <= 4007) id -= 4001;
    else if (id >= 4008 && id <= 4022) id -= 4001;
    if (FIRST_JOB_BODY[id]) return { key: FIRST_JOB_BODY[id], exact: false };
    if (LINEAGE[id] !== undefined) return { key: FIRST_JOB_BODY[LINEAGE[id]], exact };
    return { key: null, exact: false };
  }

  function finiteOrNull(value) {
    const number = Number(value);
    return value === null || value === undefined || !Number.isFinite(number) ? null : number;
  }

  // Native combat outlet event (Dashboard player-gameplay-log projection) to a
  // rift event. occurredAt is the server's millisecond timestamp of the hit.
  function parseNativeCombatEvent(event) {
    if (!event || typeof event !== 'object') return null;
    const serverMs = Date.parse(event.occurredAt ?? '');
    if (!Number.isFinite(serverMs)) return null;
    const facts = event.facts ?? {};
    const named = parseCombatLine(event.line);
    const targetId = Number.isSafeInteger(facts.entityId) && facts.entityId > 0 ? String(facts.entityId) : null;
    const base = { raw: String(event.line ?? ''), serverMs, eventId: String(event.eventId ?? ''), targetName: named?.targetName ?? '' };
    if (event.eventType === 'COMBAT_HIT' && targetId && Number.isSafeInteger(facts.damage))
      return { ...base, type: 'HIT', targetId, damage: facts.damage, skillId: facts.skillId ?? 0 };
    if (event.eventType === 'MONSTER_KILL' && targetId) return { ...base, type: 'KILL', targetId };
    if (event.eventType === 'LOOT_ACQUIRED' && Number.isSafeInteger(facts.itemId))
      return { ...base, type: 'LOOT', itemId: facts.itemId, amount: facts.amount ?? 1, itemName: named?.itemName ?? '' };
    return null;
  }

  // Maps server timestamps onto this page's performance clock. The offset is the
  // smallest (local arrival - server time) seen recently: the fastest delivery
  // bounds clock skew plus transport delay, so ordering and spacing on the
  // server are kept exactly and only one constant shift is applied.
  function createServerClock(options = {}) {
    const windowMs = options.windowMs ?? 30_000;
    const samples = [];
    let offset = null;
    function observe(serverMs, localEpochMs) {
      if (!Number.isFinite(serverMs) || !Number.isFinite(localEpochMs)) return;
      samples.push({ at: localEpochMs, lag: localEpochMs - serverMs });
      while (samples.length > 1 && samples[0].at < localEpochMs - windowMs) samples.shift();
      while (samples.length > 400) samples.shift();
      offset = Math.min(...samples.map((sample) => sample.lag));
    }
    // Local performance time of a server timestamp.
    function toLocal(serverMs, perfNow, epochNow) {
      if (offset === null || !Number.isFinite(serverMs)) return perfNow;
      return perfNow - (epochNow - (serverMs + offset));
    }
    return { observe, toLocal, offset: () => offset, reset() { samples.length = 0; offset = null; } };
  }

  function normalizeSnapshot(live) {
    const source = live?.live ?? live;
    if (!source || typeof source !== 'object') return null;
    const map = String(source.map ?? '').trim();
    const x = finiteOrNull(source.playerX ?? source.x);
    const y = finiteOrNull(source.playerY ?? source.y);
    if (!map || x === null || y === null) return null;
    const monsters = Array.isArray(source.monsters)
      ? source.monsters
          .map((monster) => ({
            id: String(monster?.id ?? ''),
            mobId: finiteOrNull(monster?.mobId),
            x: finiteOrNull(monster?.x),
            y: finiteOrNull(monster?.y),
            hp: finiteOrNull(monster?.hp),
          }))
          .filter((monster) => monster.id && monster.x !== null && monster.y !== null)
      : null;
    return {
      map,
      x,
      y,
      jobId: finiteOrNull(source.jobId),
      hp: finiteOrNull(source.hp),
      maxHp: finiteOrNull(source.maxHp),
      mapWidth: finiteOrNull(source.mapWidth),
      mapHeight: finiteOrNull(source.mapHeight),
      monsters,
    };
  }

  function sampleAt(samples, time) {
    if (!samples.length) return null;
    if (time <= samples[0].t) return samples[0];
    const last = samples[samples.length - 1];
    if (time >= last.t) return last;
    for (let index = samples.length - 1; index > 0; index -= 1) {
      const next = samples[index];
      const previous = samples[index - 1];
      if (previous.t <= time && time <= next.t) {
        if (previous.map !== next.map) return previous;
        const span = Math.max(1, next.t - previous.t);
        const k = (time - previous.t) / span;
        return {
          ...next,
          t: time,
          x: previous.x + (next.x - previous.x) * k,
          y: previous.y + (next.y - previous.y) * k,
        };
      }
    }
    return last;
  }

  // Delayed playback buffer. Snapshots and events are stamped with the local
  // arrival time and replayed together after a fixed observation delay, so the
  // picture and the log line describe the same moment.
  function createTimeline(options = {}) {
    const keepMs = options.keepMs ?? 12_000;
    const player = [];
    const monsters = new Map();
    const events = [];
    let sequence = 0;
    let lastSnapshotAt = null;
    let meta = { jobId: null, hp: null, maxHp: null, mapWidth: null, mapHeight: null };

    function trim(samples, now) {
      while (samples.length > 2 && samples[1].t < now - keepMs) samples.shift();
    }

    function pushPosition(map, x, y, t) {
      const last = player[player.length - 1];
      if (last && last.t > t) return;
      player.push({ t, map, x, y });
      trim(player, t);
      lastSnapshotAt = t;
    }

    function pushSnapshot(snapshot, t) {
      if (!snapshot) return;
      pushPosition(snapshot.map, snapshot.x, snapshot.y, t);
      meta = {
        jobId: snapshot.jobId ?? meta.jobId,
        hp: snapshot.hp ?? meta.hp,
        maxHp: snapshot.maxHp ?? meta.maxHp,
        mapWidth: snapshot.mapWidth ?? meta.mapWidth,
        mapHeight: snapshot.mapHeight ?? meta.mapHeight,
        hpAt: t,
      };
      if (!snapshot.monsters) return;
      const seen = new Set();
      for (const monster of snapshot.monsters) {
        seen.add(monster.id);
        let record = monsters.get(monster.id);
        if (!record || record.map !== snapshot.map) {
          record = { id: monster.id, mobId: monster.mobId, map: snapshot.map, samples: [], appearedAt: t, goneAt: null };
          monsters.set(monster.id, record);
        }
        record.mobId = monster.mobId ?? record.mobId;
        record.goneAt = null;
        record.samples.push({ t, map: snapshot.map, x: monster.x, y: monster.y, hp: monster.hp });
        trim(record.samples, t);
      }
      for (const record of monsters.values())
        if (!seen.has(record.id) && record.goneAt === null) record.goneAt = t;
      for (const [id, record] of monsters)
        if (record.goneAt !== null && record.goneAt < t - keepMs) monsters.delete(id);
    }

    function pushLines(lines, t) {
      for (const line of Array.isArray(lines) ? lines : []) {
        const event = parseCombatLine(line);
        if (!event) continue;
        sequence += 1;
        events.push({ ...event, t, seq: sequence, fired: false });
      }
      while (events.length > 200) events.shift();
    }

    // A parsed event already placed on the playback clock (server time axis).
    function pushEvent(event, t) {
      if (!event) return;
      sequence += 1;
      events.push({ ...event, t, seq: sequence, fired: false });
      events.sort((a, b) => a.t - b.t || a.seq - b.seq);
      while (events.length > 200) events.shift();
    }

    // Returns events whose arrival time has been reached by the playback clock.
    function due(renderTime) {
      const ready = [];
      for (const event of events) {
        if (event.fired || event.t > renderTime) continue;
        event.fired = true;
        ready.push(event);
      }
      return ready;
    }

    function view(renderTime) {
      const self = sampleAt(player, renderTime);
      if (!self) return null;
      const before = sampleAt(player, renderTime - 140);
      const visible = [];
      for (const record of monsters.values()) {
        if (record.map !== self.map) continue;
        if (record.appearedAt > renderTime) continue;
        if (record.goneAt !== null && record.goneAt <= renderTime) {
          visible.push({ ...record, gone: true, position: record.samples[record.samples.length - 1] });
          continue;
        }
        const position = sampleAt(record.samples, renderTime);
        const previous = sampleAt(record.samples, renderTime - 140);
        if (position) visible.push({ ...record, gone: false, position, previous });
      }
      return { self, before, monsters: visible, meta };
    }

    return {
      pushSnapshot,
      pushPosition,
      pushLines,
      pushEvent,
      due,
      view,
      lastSnapshotAt: () => lastSnapshotAt,
      reset() {
        player.length = 0;
        monsters.clear();
        events.length = 0;
        lastSnapshotAt = null;
      },
    };
  }

  return {
    parseCombatLine,
    parseDamage,
    eventLabel,
    roDirection,
    bodyForJob,
    normalizeSnapshot,
    parseNativeCombatEvent,
    createServerClock,
    sampleAt,
    createTimeline,
  };
});
