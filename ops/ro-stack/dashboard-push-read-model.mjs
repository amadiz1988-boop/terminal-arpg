// G8L-211: read-only projections of accepted relay frames. No timers or DB fallback.
// P-EQUIP: the browser's Native slot converter, captured at import (tests swap globalThis.StateDelta later).
// P-IR-0: also the browser's per-frame supply overlay, so the wing check sees the supplyPhase the title bar shows.
import './dashboard/skill-family.js';
import './dashboard/state-delta.js';
import { noteWorldRead } from './command-request-intent.mjs';
const {nativeSlot, nativeLook, farmTargetDisplay, supplyOverlay, levelMaxedFromNext, project, skillModel} = globalThis.StateDelta;

// classify(itemId) -> the item facts (inventoryItemFacts: category, name, aegisName, slotCount, equipLocations, equipTarget) a Native slot does not carry (P-EQUIP).
export function createPushReadModel({mirror, classify = () => undefined}) {
  const cold = new Map();
  function accept(event) {
    const id = Number(event.cid), previous = cold.get(id);
    if (event.type === 'gone' || event.type === 'released') { cold.delete(id); return; }
    // A reconnect full replaces the old auxiliary baseline, including absent fields.
    if (event.type === 'full') cold.set(id, {epoch: event.epoch, look: previous?.epoch === event.epoch ? previous.look : undefined});
    const entry = cold.get(id) ?? {epoch: event.epoch};
    if (entry.epoch !== event.epoch) return;
    if (event.type === 'delta' && ['rev','owner','own','mode','resident'].some(key => event.f?.[key] !== undefined))
      delete entry.capabilities;
    // The merged mirror keeps an older phase next to a newer supply, so the overlay follows the frames in order (0 SQL).
    if ((event.type === 'full' || event.type === 'delta') && event.f) {
      const look = nativeLook(event.f.look);
      if (look) entry.look = look;
      const overlay = supplyOverlay(event.f, event.type === 'full', entry.supply?.supplyCycle);
      if (overlay) entry.supply = overlay;
    }
    if (event.type === 'service' && event.state) {
      entry.state = {...entry.state, ...event.state, derived: {...entry.state?.derived, ...event.state.derived}};
      if (event.state.grindHubTransition?.authoritativeSavePoint !== undefined)
        entry.savePoint = event.state.grindHubTransition.authoritativeSavePoint;
    }
    if (event.type === 'social' && event.capabilities) entry.capabilities = event.capabilities;
    if (previous || event.type === 'full') cold.set(id, entry);
  }
  const extra = id => {
    const live = mirror(Number(id)), entry = cold.get(Number(id));
    return live && entry?.epoch === live.epoch ? entry : null;
  };
  function snapshot(account) {
    noteWorldRead(); // W2 fix11 m2: a refusal made from this live view may be the world answering an earlier copy of the command
    const id = Number(account?.characterId), live = mirror(id);
    if (!live?.f) return null;
    const f = live.f, state = extra(id)?.state;
    const result = {...state?.derived, name: state?.character?.name ?? state?.derived?.name ?? account.characterName, source: 'persistent_agent_live_status',
      liveSource: 'persistent_agent_live_status', serverAgentReadModel: true, updatedAt: live.updatedAt,
      webViewMode: 'live', webInterest: 'SERVER_AGENT_LIVE',
      domainRevisions: {...state?.domainRevisions, live: f.rev ?? live.seq}};
    for (const [key, value] of Object.entries({jobId: state?.character?.classId, baseLevel: state?.character?.baseLevel,
      jobLevel: state?.character?.jobLevel, baseExp: state?.character?.baseExp, jobExp: state?.character?.jobExp,
      map: f.map, playerX: f.x, playerY: f.y, zeny: f.zeny, runtimePhase: f.phase, teleportAvailableAt: f.tpAt, // PK-N6
      // P-ASYNC-1 fix1: Native's supply owner flag; the merged mirror holds the last one, a full replaces it.
      supplyFlowOwns: typeof f.supplyOwns === 'boolean' ? f.supplyOwns : null,
      supplyItemId: f.supply?.item, supplyItemAmount: f.supply?.amount})) if (value !== undefined) result[key] = value;
    // First packet completeness (#211): Native fields win over the service echo; counters come only from the frame.
    for (const [key, value] of Object.entries({jobId: f.job, baseLevel: Array.isArray(f.lv) ? f.lv[0] : undefined,
      jobLevel: Array.isArray(f.lv) ? f.lv[1] : undefined, baseExp: Array.isArray(f.exp) ? f.exp[0] : undefined,
      jobExp: Array.isArray(f.exp) ? f.exp[1] : undefined, skillPoint: f.skp, kills: f.kills,
      baseExpGained: f.farm?.gainB, jobExpGained: f.farm?.gainJ, name: f.name,
      baseExpMax: Array.isArray(f.nxt) ? f.nxt[0] : undefined, jobExpMax: Array.isArray(f.nxt) ? f.nxt[1] : undefined}))
      if (value !== undefined && value !== null) result[key] = value;
    for (const key of ['skills', 'skillsReady', 'basicSkillLevel', 'basicSkillUpgradable', 'skillPoint']) delete result[key];
    Object.assign(result, skillModel({skills: live.skills ?? [], skillsReady: live.skillsReady === true}).derived);
    if (f.skp !== undefined && f.skp !== null) result.skillPoint = f.skp;
    const look = nativeLook(f.look) ?? extra(id)?.look;
    if (look) result.look = look;
    const shownTarget = farmTargetDisplay(f); // Native's farm target (the screen's 目標)
    if (shownTarget) result.grindMap = shownTarget;
    Object.assign(result, project({farm: f.farm}, id).derived);
    Object.assign(result, levelMaxedFromNext(f.nxt)); // I-22: the same Native sentinels, no SQL query
    for (const [key, max, pair] of [['hp','maxHp',f.hp], ['sp','maxSp',f.sp], ['weight','maxWeight',f.weight]])
      if (Array.isArray(pair)) { result[key] = pair[0]; result[max] = pair[1]; }
    if (f.stats) {
      for (const key of ['str','agi','vit','int','dex','luk']) if (f.stats[key] !== undefined) result[key] = f.stats[key];
      if (f.stats.points !== undefined) result.statusPoint = f.stats.points;
    }
    if (Array.isArray(f.inv?.d)) {
      result.inventoryGeneration = f.inv.gen;
      result.inventory = f.inv.d.map(item => nativeSlot(item, f.inv.gen, classify(item.id ?? item.itemId)));
      result.domainRevisions.inventory = f.inv.gen;
    }
    const supply = extra(id)?.supply;
    if (supply) Object.assign(result, supply);
    return result;
  }
  function chatInput(account, baseline) {
    const live = mirror(Number(account.characterId)), f = live?.f;
    if (!f) return {...baseline, liveStatus: {fresh: false, resident: false}};
    return {stateRow: {...baseline?.stateRow, charId: Number(account.characterId), accountId: account.accountId,
      ...(f.rev !== undefined ? {revision: f.rev} : {}), ...(f.owner !== undefined ? {controlOwner: f.owner} : {}),
      ...(f.own !== undefined ? {ownershipState: f.own} : {}), ...(f.mode !== undefined ? {agentMode: f.mode} : {})},
      liveStatus: {fresh: true, resident: f.resident === true || f.resident === 1}};
  }
  return {accept, snapshot, chatInput, state: id => extra(id)?.state, capabilities: id => extra(id)?.capabilities,
    savePoint: id => extra(id)?.savePoint ?? null};
}

// Admission shares both completed and in-flight loads across authenticated viewers.
// Account + character scope prevents a different owner from inheriting the baseline.
function createCharacterBaseline(load) {
  const cache = new Map();
  const key = account => `${account?.accountId ?? ''}:${account?.characterId ?? ''}`;
  return {
    async connect(account) {
      const name = key(account);
      let entry = cache.get(name);
      if (!entry) {
        entry = {cid: Number(account?.characterId), generation: 0, admissions: new WeakMap()};
        cache.set(name, entry);
        entry.pending = Promise.resolve().then(() => load(account)).then(value => {entry.value = value;})
          .catch(error => {if (cache.get(name) === entry) cache.delete(name); throw error;});
      }
      entry.admissions.set(account, ++entry.generation);
      await entry.pending;
    },
    claim(account) {
      const entry = cache.get(key(account)), generation = entry?.admissions.get(account);
      if (generation !== undefined)
        entry.subscribedGeneration = Math.max(entry.subscribedGeneration ?? 0, generation);
    },
    current(account) {
      const entry = cache.get(key(account));
      return entry && !entry.invalidated ? entry : null;
    },
    async read(account) {
      const entry = cache.get(key(account));
      if (!entry) return null;
      await entry.pending;
      return cache.get(key(account)) === entry && !entry.invalidated ? entry : null;
    },
    loaded: cid => [...cache.values()].filter(entry => entry.cid === Number(cid) && entry.value),
    accept(event, update = () => {}) {
      if (!['full', 'gone', 'released', 'service'].includes(event.type)) return;
      for (let [name, entry] of cache) if (entry.cid === Number(event.cid)) {
        if (event.type === 'gone' || event.type === 'released') {
          // Entry SQL runs before relay attach. An old release cannot evict a newer admission.
          if (event.type === 'gone' || entry.subscribedGeneration === entry.generation) cache.delete(name);
        } else {
          if (event.type === 'full') {
            if (entry.epoch && entry.epoch !== event.epoch) {
              // Retain admission identity, discard every old-epoch value and pending load.
              entry = {cid: entry.cid, admissions: entry.admissions, generation: entry.generation, subscribedGeneration: entry.subscribedGeneration,
                pending: Promise.resolve(), invalidated: true};
              cache.set(name, entry);
            }
            entry.epoch = event.epoch;
          } else if (entry.epoch !== event.epoch) continue;
          if (event.type === 'service' && event.state) entry.invalidated = false;
          update(entry, event);
        }
      }
    },
  };
}

export function createConnectionChatCache({load, input, project}) {
  const cache = createCharacterBaseline(load);
  return {
    claim: account => cache.claim(account),
    async connect(account) {
      if (!account?.characterId) return;
      await cache.connect(account);
    },
    accept: event => cache.accept(event),
    // Accepted pushes project synchronously after the mirror/cache update; never await an admission or read SQL here.
    current: account => project(account, input(account, cache.current(account)?.value)),
    async read(account) {
      const baseline = (await cache.read(account))?.value;
      return project(account, input(account, baseline));
    },
  };
}

// Native capability revocation is immediate; existing receipt/feature gates stay authoritative.
export function restrictChatCapability(current, pushed) {
  return pushed?.outbound === false
    ? {...current, outbound: false, reason: pushed.reason ?? 'CHAT_ACTOR_UNAVAILABLE'} : current;
}

const RESET_ACTIONS = Object.freeze({reset_character_stat: 'stat', reset_character_skill: 'skill'});
// Cold projections are read once per character admission, shared across connections.
// Accepted domain pushes replace cached fields even across a reconnect full.
export function createConnectionObservationCache({load, state, now = Date.now}) {
  const cache = createCharacterBaseline(async account => ({value: await load(account), at: now()}));
  return {
    claim: account => cache.claim(account),
    connect: account => cache.connect(account),
    accept(event) {
      // A confirmed reset starts its cooldown at Native's confirmedAt (persistent_agent_player.cpp process_character_reset).
      const type = RESET_ACTIONS[event.command?.action], at = Math.floor(event.command?.confirmedAt / 1000);
      if (event.type === 'command' && type && event.command.status === 'CONFIRMED' && Number.isSafeInteger(at) && at > 0)
        for (const entry of cache.loaded(event.cid)) {
          const reset = entry.value.value?.reset;
          if (reset?.[type] && Number.isSafeInteger(reset.cooldownSeconds)) entry.value.value = {...entry.value.value,
            reset: {...reset, [type]: {...reset[type], lastResetAt: at, availableAt: at + reset.cooldownSeconds}}};
        }
      cache.accept(event, entry => {
        if (event.type === 'service' && event.state) entry.state = {...entry.state, ...event.state,
          derived: {...entry.state?.derived, ...event.state.derived}};
      });
    },
    async read(account) {
      const entry = await cache.read(account);
      if (!entry) return null;
      const baseline = entry.value?.value ?? {};
      const pushed = {...entry.state, ...state(account.characterId)};
      return {...baseline, ...pushed, edenProgress: pushed?.eden ?? pushed?.edenProgress ?? baseline.edenProgress,
        reset: advanceResetCooldown(baseline.reset, now() - (entry.value?.at ?? now()))};
    },
  };
}

// Advance only the displayed countdown from an authoritative timestamp; no SQL or timer.
function advanceResetCooldown(info, elapsedMs) {
  if (!info || !Number.isFinite(info.serverNow)) return info ?? null;
  const serverNow = info.serverNow + Math.max(0, Math.floor(elapsedMs / 1000));
  const out = {...info, serverNow};
  for (const type of ['stat', 'skill']) if (Number.isFinite(info[type]?.availableAt))
    out[type] = {...info[type], remainingSeconds: Math.max(0, info[type].availableAt - serverNow),
      available: info[type].availableAt <= serverNow};
  return out;
}

// G8L-211 PK-W4 (W-S-12): the live-status row shape (dashboard parsePersistentAgentLiveStatusRow) from the relay mirror, read after
// awaitLiveRevision instead of a state/live SELECT. State and live fields come in one Native frame, so they share one revision.
// Not healthy, no mirror, or a revision below minRevision = null (never a DB fallback). ageMs 0: while the relay is healthy every
// change is pushed, so the mirror is current (the DB row's age measured its export lag).
export function mirrorLiveRow({relay, live}, charId, minRevision) {
  const f = relay?.healthy === true ? live?.mirror(Number(charId))?.f : null;
  if (!f || !Number.isSafeInteger(f.rev) || !Number.isSafeInteger(minRevision) || f.rev < minRevision) return null;
  const pair = (value, index) => Array.isArray(value) ? Number(value[index]) : null;
  return {charId: Number(charId), revision: f.rev, resident: f.resident === true || f.resident === 1, hp: pair(f.hp, 0), maxHp: pair(f.hp, 1),
    sp: pair(f.sp, 0), maxSp: pair(f.sp, 1), zeny: f.zeny ?? null, weight: pair(f.weight, 0), maxWeight: pair(f.weight, 1),
    map: f.map || null, x: f.x ?? null, y: f.y ?? null, runtimePhase: f.phase || 'IDLE', supplyItemId: f.supply?.item ?? null,
    supplyItemAmount: f.supply?.amount ?? null, controlOwner: f.owner ?? null, ownershipState: f.own ?? null, agentMode: f.mode ?? null, ageMs: 0};
}
