import {connectServicePush} from '../../service-push.mjs';
import {createCombatLog} from '../../combat-log-push.mjs';

(function (root) {
  'use strict';

  const finite = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const numberOrNull = (value) => (finite(value) ? Number(value) : null);

  function normalizePosition(payload) {
    const source = payload?.live ?? payload;
    const map = String(source?.map ?? '').trim();
    const x = numberOrNull(source?.x ?? source?.playerX);
    const y = numberOrNull(source?.y ?? source?.playerY);
    if (!map || x === null || y === null)
      return { available: false, reason: 'POSITION_DATA_UNAVAILABLE' };
    return {
      available: true,
      map,
      x,
      y,
      revision: numberOrNull(source?.revision ?? source?.domainRevisions?.live),
      authoritativeAt: numberOrNull(
        source?.updatedAt ?? source?.freshness?.authoritativeAt,
      ),
      freshnessAgeMs: numberOrNull(source?.freshness?.ageMs),
      statusIntervalMs: numberOrNull(source?.statusIntervalMs),
    };
  }

  function normalizeEntity(entity, entityType) {
    if (!entity || entity.id === undefined) return null;
    const x = numberOrNull(entity.x), y = numberOrNull(entity.y);
    if (x === null || y === null) return null;
    return {
      id: String(entity.id),
      entityType,
      x,
      y,
      name: String(entity.name ?? '').trim() || null,
      mobId: numberOrNull(entity.mobId),
      hp: numberOrNull(entity.hp),
      hpMax: numberOrNull(entity.hpMax ?? entity.maxHp),
    };
  }

  function normalizeLiveSnapshot(payload) {
    const source = payload?.live ?? payload;
    const position = normalizePosition(source);
    if (!position.available) return position;
    const playerId = String(
      payload?.characterId ?? source?.characterId ?? 'player',
    );
    const player = {
      id: playerId,
      entityType: 'PLAYER',
      x: position.x,
      y: position.y,
      name: String(source?.name ?? '').trim() || null,
      hp: numberOrNull(source?.hp),
      hpMax: numberOrNull(source?.maxHp),
    };
    const monsters = Array.isArray(source?.monsters)
      ? source.monsters
          .map((entity) => normalizeEntity(entity, 'MONSTER'))
          .filter(Boolean)
    : [];
    const players = Array.isArray(source?.players)
      ? source.players
          .map((entity) => normalizeEntity(entity, 'PLAYER'))
          .filter(Boolean)
      : [];
    return {
      available: true,
      map: position.map,
      player,
      monsters,
      players,
      revision: position.revision,
      authoritativeAt: position.authoritativeAt,
      freshnessAgeMs: position.freshnessAgeMs,
      statusIntervalMs: position.statusIntervalMs,
      targetId: null,
      targetSource: null,
    };
  }

  function parseTarget(line) {
    const match = String(line).match(
      /(?:Monster\s+|^(?:鎖定|攻擊|擊倒)\s+)(.+?)\s+\((\d+)\)/,
    );
    return match
      ? { targetName: match[1].trim(), targetId: match[2] }
      : { targetName: null, targetId: null };
  }

  function normalizeCombatLine(line, source, sequence = 0) {
    const raw = String(line ?? '').trim();
    if (!raw) return null;
    const target = parseTarget(raw);
    let type = null;
    let damage = null;
    let targetId = target.targetId;
    if (/^(?:鎖定 |You are now attacking Monster )/i.test(raw)) type = 'TARGET';
    else if (/^(?:攻擊 |You attack Monster )/i.test(raw)) {
      const damageMatch = raw.match(/\(Dmg:\s*([^)]+)\)/i) ?? raw.match(/造成 (.+) 傷害$/);
      if (damageMatch && finite(damageMatch[1])) {
        type = 'HIT';
        damage = Math.trunc(Number(damageMatch[1]));
      } else type = 'ATTACK';
    } else if (/^Target Monster .+ died$|^擊倒 /i.test(raw)) type = 'KILL';
    else if (/^(?:Map Change:\s*|切換地圖：)/i.test(raw)) type = 'MAP_CHANGE';
    else if (/^Item added to inventory:|^拾取 /i.test(raw)) type = 'LOOT';
    else if (/^(?:You have died|玩家死亡)/i.test(raw)) type = 'DEATH';
    if (!type) return null;
    if (type === 'MAP_CHANGE') {
      const map = raw.replace(/^(?:Map Change:\s*|切換地圖：)/i, '').trim();
      return { id: `${source}:${sequence}:${raw}`, type, raw, map, source };
    }
    if (type === 'LOOT') targetId = null;
    return {
      id: `${source}:${sequence}:${raw}`,
      type,
      raw,
      targetId,
      targetName: target.targetName,
      damage,
      source,
    };
  }

  function normalizeCombatLines(lines, source = 'read-only') {
    return (Array.isArray(lines) ? lines : [])
      .map((line, index) =>
        normalizeCombatLine(line, source, index),
      )
      .filter(Boolean);
  }

  function mergePresentationState(previous, payload) {
    const live = normalizeLiveSnapshot(payload);
    if (!live.available) return previous ?? live;
    return {
      ...(previous ?? {}),
      ...live,
      combatEvents: previous?.combatEvents ?? [],
    };
  }

  function createLiveReadOnlyAdapter(options = {}) {
    let control = null, generation = 0;
    let state = { status: 'LOADING', available: false, source: 'LIVE_READ_ONLY', combatEvents: [] };
    const stats = { positionRequests: 0, eventRequests: 0, sseConnections: 0 };
    const emit = () => options.onState?.(state);
    const status = value => {state = {...state, status: value}; emit();};
    function stop() { generation++; const previous = control; control = null; previous?.stop(); }
    async function start(id) {
      stop();
      const characterId = Number(id), current = generation;
      state = {status: 'LOADING', available: false, source: 'LIVE_READ_ONLY', combatEvents: []};
      emit();
      if (!Number.isSafeInteger(characterId) || characterId <= 0) {status('LIVE_SOURCE_UNAVAILABLE'); return;}
      const guard = callback => (...args) => {if (current === generation) return callback?.(...args);};
      let baseline = 0;
      const log = createCombatLog({renderBatch: guard(entries => {
        const next = entries.map(entry => {
          if (entry.kind !== 'event') return {
            id: JSON.stringify([characterId, current, baseline, entry.kind, entry.cursor ?? null, entry.mergeKey ?? null, entry.from ?? null, entry.to ?? null]),
            kind: entry.kind, type: entry.kind === 'older' ? 'OLDER' : 'MISSING', raw: entry.line,
          };
          const event = entry.row, facts = event.facts;
          return {id: event.eventId, type: event.eventType === 'COMBAT_HIT' ? 'HIT' : event.eventType === 'MONSTER_KILL' ? 'KILL' : 'LOOT',
            raw: event.line, targetId: facts.entityId === undefined ? null : String(facts.entityId),
            damage: event.eventType === 'COMBAT_HIT' ? facts.damage : null};
        });
        if (next.length) {state = {...state, combatEvents: [...state.combatEvents, ...next].slice(-80)}; emit();}
      })});
      const connected = connectServicePush({...options, characterId,
        onMail: guard(options.onMail), onService: guard(options.onService),
        onReenter: guard(options.onReenter), onPosition: guard(options.onPosition),
        onOpen: guard(() => {stats.sseConnections++;}),
        onLock: guard(({locked}) => status(locked ? 'WAITING' : state.available ? 'READY' : 'LOADING')),
        onTaken: guard(() => status('TAKEN')), onTimeout: guard(() => status('COMBAT_STREAM_DISCONNECTED')),
        onGone: guard(() => status('WAITING')),
        onState: guard((pushed, meta) => {
          if (current !== generation || !['full', 'applied', 'delta', 'position'].includes(meta?.type)) return;
          const d = pushed.derived;
          const live = normalizeLiveSnapshot({characterId, map: d?.map, x: d?.playerX, y: d?.playerY, hp: d?.hp, maxHp: d?.maxHp});
          state = {...state, ...live, status: live.available ? 'READY' : 'LOADING'};
          emit();
        }),
        onCombat: guard(frame => {if (log.handle(frame, {characterId, generation: current, taken: false}) === 'base') baseline++;}),
      });
      // An initial callback can synchronously stop/restart this adapter before connect returns.
      if (current === generation) control = connected;
      else connected.stop();
    }

    return { start, stop, getState: () => state, getStats: () => ({ ...stats }) };
  }

  root.minimapLiveReadonlyAdapter = {
    normalizePosition,
    normalizeLiveSnapshot,
    normalizeCombatLine,
    normalizeCombatLines,
    mergePresentationState,
    createLiveReadOnlyAdapter,
  };
})(globalThis);
