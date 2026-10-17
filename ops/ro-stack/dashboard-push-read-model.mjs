// G8L-211: read-only projections of accepted relay frames. No timers or DB fallback.
export function createPushReadModel({mirror, now = Date.now}) {
  const cold = new Map();
  function accept(event) {
    const id = Number(event.cid), previous = cold.get(id);
    if (event.type === 'gone' || event.type === 'released') { cold.delete(id); return; }
    // A reconnect full replaces the old auxiliary baseline, including absent fields.
    if (event.type === 'full') cold.set(id, {epoch: event.epoch});
    const entry = cold.get(id) ?? {epoch: event.epoch};
    if (entry.epoch !== event.epoch) return;
    if (event.type === 'delta' && ['rev','owner','own','mode','resident'].some(key => event.f?.[key] !== undefined))
      delete entry.capabilities;
    if (event.type === 'service' && event.state) {
      entry.state = {...entry.state, ...event.state, derived: {...entry.state?.derived, ...event.state.derived}};
      if (event.state.grindHubTransition?.authoritativeSavePoint !== undefined)
        entry.savePoint = event.state.grindHubTransition.authoritativeSavePoint;
    }
    if (event.type === 'reset') {entry.reset = event.info; entry.resetAt = now();}
    if (event.type === 'social' && event.capabilities) entry.capabilities = event.capabilities;
    if (event.type === 'position') entry.position = {map: event.map, playerX: event.x, playerY: event.y, updatedAt: event.sentAt};
    if (previous || event.type === 'full') cold.set(id, entry);
  }
  const extra = id => {
    const live = mirror(Number(id)), entry = cold.get(Number(id));
    return live && entry?.epoch === live.epoch ? entry : null;
  };
  function snapshot(account) {
    const id = Number(account?.characterId), live = mirror(id);
    if (!live?.f) return null;
    const f = live.f, state = extra(id)?.state;
    const result = {...state?.derived, name: state?.character?.name ?? state?.derived?.name ?? account.characterName, source: 'persistent_agent_live_status',
      liveSource: 'persistent_agent_live_status', serverAgentReadModel: true, updatedAt: live.updatedAt,
      webViewMode: 'live', webInterest: 'SERVER_AGENT_LIVE',
      domainRevisions: {...state?.domainRevisions, live: f.rev ?? live.seq}};
    for (const [key, value] of Object.entries({jobId: state?.character?.classId, baseLevel: state?.character?.baseLevel,
      jobLevel: state?.character?.jobLevel, baseExp: state?.character?.baseExp, jobExp: state?.character?.jobExp,
      map: f.map, playerX: f.x, playerY: f.y, zeny: f.zeny, runtimePhase: f.phase,
      supplyItemId: f.supply?.item, supplyItemAmount: f.supply?.amount})) if (value !== undefined) result[key] = value;
    // First packet completeness (#211): Native fields win over the service echo; counters come only from the frame.
    for (const [key, value] of Object.entries({jobId: f.job, baseLevel: Array.isArray(f.lv) ? f.lv[0] : undefined,
      jobLevel: Array.isArray(f.lv) ? f.lv[1] : undefined, baseExp: Array.isArray(f.exp) ? f.exp[0] : undefined,
      jobExp: Array.isArray(f.exp) ? f.exp[1] : undefined, skillPoint: f.skp, kills: f.kills,
      baseExpGained: f.farm?.gainB, jobExpGained: f.farm?.gainJ, name: f.name,
      baseExpMax: Array.isArray(f.nxt) ? f.nxt[0] : undefined, jobExpMax: Array.isArray(f.nxt) ? f.nxt[1] : undefined}))
      if (value !== undefined && value !== null) result[key] = value;
    for (const [key, max, pair] of [['hp','maxHp',f.hp], ['sp','maxSp',f.sp], ['weight','maxWeight',f.weight]])
      if (Array.isArray(pair)) { result[key] = pair[0]; result[max] = pair[1]; }
    if (f.stats) {
      for (const key of ['str','agi','vit','int','dex','luk']) if (f.stats[key] !== undefined) result[key] = f.stats[key];
      if (f.stats.points !== undefined) result.statusPoint = f.stats.points;
    }
    if (Array.isArray(f.inv?.d)) {
      result.inventoryGeneration = f.inv.gen;
      result.inventory = f.inv.d.map(item => ({...item, inventoryIndex: item.i ?? item.inventoryIndex,
        itemId: item.id ?? item.itemId, amount: item.n ?? item.amount, inventoryGeneration: f.inv.gen}));
      result.domainRevisions.inventory = f.inv.gen;
    }
    if (f.supply !== undefined) { result.supplyCycle = f.supply; result.supplyPhase = f.supply?.phase ?? null; }
    if (f.phase === 'AUTO_FARM' || f.phase === 'IDLE') { result.supplyCycle = null; result.supplyPhase = null; }
    const position = extra(id)?.position;
    const positionAt = Math.max(live.sentAt?.x ?? 0, live.sentAt?.y ?? 0, live.sentAt?.map ?? 0);
    if (position && position.updatedAt >= positionAt) Object.assign(result, position);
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
    savePoint: id => extra(id)?.savePoint ?? null, reset: id => {
      const entry = extra(id);
      return advanceResetCooldown(entry?.reset, now() - entry?.resetAt);
    }};
}

// G8L-211 E3: a character bundle is read on its first real use, never on connect. One load per
// account + character is shared by every reader and kept until gone, a release nobody holds
// (`held` = the broker still has a viewer), a full of another epoch, or the idle/size sweep.
const BUNDLE_IDLE_MS = 60_000, BUNDLE_MAX_BYTES = 32 * 1024 * 1024;
function createLazyBundle({load, mirror, held = () => false, now = Date.now, update = () => {}}) {
  const cache = new Map();
  let bytes = 0;
  const key = account => `${account.accountId ?? ''}:${account.characterId}`;
  const drop = (name, entry) => {
    if (cache.get(name) !== entry) return;
    cache.delete(name);
    bytes -= entry.bytes ?? 0;
  };
  // No timer: an added entry checks the two least recently used, a kept load checks the byte cap.
  function sweepIdle() {
    let checked = 0;
    for (const [name, entry] of cache) {
      if (checked++ === 2) break;
      if (!entry.loading && !held(entry.cid) && now() - entry.usedAt > BUNDLE_IDLE_MS) drop(name, entry);
    }
  }
  function capBytes() {
    for (const [name, entry] of cache) {
      if (bytes <= BUNDLE_MAX_BYTES) break;
      if (!entry.loading) drop(name, entry);
    }
  }
  // A load that saw a full or an epoch change is read once more; twice inconsistent → null (loading).
  async function fill(name, account, entry) {
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        // Pushes from before this (re)read are dropped; pushes arriving during it are kept.
        Object.assign(entry, {epoch: mirror(entry.cid)?.epoch, sawFull: false, pushed: {}});
        entry.value = await load(account);
        if (cache.get(name) !== entry) return entry; // gone / released meanwhile: answer, keep nothing
        if (!entry.sawFull && entry.epoch === mirror(entry.cid)?.epoch) {
          entry.bytes = Buffer.byteLength(JSON.stringify(entry.value) ?? '');
          bytes += entry.bytes;
          capBytes();
          return entry;
        }
      }
      drop(name, entry);
      return null;
    } catch (error) {
      drop(name, entry);
      throw error;
    } finally {
      entry.loading = false;
    }
  }
  return {
    // A reader that leaves (signal) stops waiting; the shared load still finishes and is kept.
    async read(account, {signal} = {}) {
      if (!account?.characterId) return null;
      const name = key(account);
      let entry = cache.get(name);
      if (entry && !entry.loading) {
        entry.usedAt = now();
        cache.delete(name);
        cache.set(name, entry);
        return entry;
      }
      if (!entry) {
        entry = {cid: Number(account.characterId), loading: true, usedAt: now(), pushed: {}};
        cache.set(name, entry);
        sweepIdle();
        entry.pending = fill(name, account, entry);
      }
      if (!signal) return entry.pending;
      signal.throwIfAborted();
      let leave;
      const left = new Promise((_resolve, reject) => {
        leave = () => reject(signal.reason);
        signal.addEventListener('abort', leave, {once: true});
      });
      try { return await Promise.race([entry.pending, left]); } finally { signal.removeEventListener('abort', leave); }
    },
    accept(event) {
      if (!['full', 'gone', 'released', 'service', 'reset'].includes(event.type)) return;
      const cid = Number(event.cid);
      for (const [name, entry] of cache) {
        if (entry.cid !== cid) continue;
        if (event.type === 'gone' || (event.type === 'released' && !held(cid))) drop(name, entry);
        else if (event.type === 'full') {
          if (entry.loading) entry.sawFull = true;
          // An entry read while the mirror was null (epoch undefined) is never confirmed by a full.
          else if (entry.epoch === undefined || entry.epoch !== event.epoch) drop(name, entry);
        } else if (event.type !== 'released' && entry.epoch !== undefined && entry.epoch === event.epoch)
          update(entry, event);
      }
    },
  };
}

// Chat bundle: the 2 capability rows, read on the first chat use (feed, send, emotion, voice).
export function createConnectionChatCache({load, input, project, mirror, held, now}) {
  const bundle = createLazyBundle({load, mirror, held, now});
  return {
    accept: event => bundle.accept(event),
    async read(account, options) {
      const baseline = (await bundle.read(account, options))?.value;
      // agentEnabled exists only in the loaded rows (Native frames lack it): never judge without them.
      return project(account, baseline ? input(account, baseline)
        : {stateRow: null, liveStatus: {fresh: false, resident: false}});
    },
  };
}

// Native capability revocation is immediate; existing receipt/feature gates stay authoritative.
export function restrictChatCapability(current, pushed) {
  return pushed?.outbound === false
    ? {...current, outbound: false, reason: pushed.reason ?? 'CHAT_ACTOR_UNAVAILABLE'} : current;
}

// Quest bundle (onboarding, eden, quest runtime, rollout): read when the quest page opens.
// Accepted service pushes replace cached fields.
export function createConnectionObservationCache({load, state, mirror, held, now}) {
  const bundle = createLazyBundle({load, mirror, held, now, update(entry, event) {
    if (event.type === 'service' && event.state) entry.pushed.state = {...entry.pushed.state, ...event.state,
      derived: {...entry.pushed.state?.derived, ...event.state.derived}};
  }});
  return {
    accept: event => bundle.accept(event),
    async read(account, options) {
      const entry = await bundle.read(account, options);
      if (!entry) return null;
      const baseline = entry.value ?? {}, pushed = {...entry.pushed.state, ...state(account.characterId)};
      return {...baseline, ...pushed, edenProgress: pushed?.eden ?? pushed?.edenProgress ?? baseline.edenProgress};
    },
  };
}

// Reset bundle (1 row): read by the reset info view; a reset push replaces the countdown.
export function createConnectionResetCache({load, reset, mirror, held, now = Date.now}) {
  const bundle = createLazyBundle({load: async account => ({info: await load(account), at: now()}), mirror, held, now,
    update(entry, event) {
      if (event.type === 'reset') Object.assign(entry.pushed, {info: event.info, at: now()});
    }});
  return {
    accept: event => bundle.accept(event),
    async read(account, options) {
      const entry = await bundle.read(account, options);
      if (!entry) return null;
      return reset(account.characterId) ?? advanceResetCooldown(entry.pushed.info ?? entry.value.info,
        now() - (entry.pushed.at ?? entry.value.at));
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
