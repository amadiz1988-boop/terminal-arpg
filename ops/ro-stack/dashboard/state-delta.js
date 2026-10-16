// G8L-211: client logic for the pushed full/delta/resync stream (classic script,
// exposes globalThis.StateDelta). Pure of DOM so it is testable under node:vm.
(function (root) {
  const farmRunningPhases = new Set(['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'RETURN_TO_FARM']);
  const SUPPLY_LABEL = '補給中';

  // Native fields (DESIGN 3.1) -> the partial /api/state shape mergeDashboardState accepts.
  function project(f, cid, previous, full = false) {
    const character = { charId: cid };
    const derived = {};
    // setCharacter reads derived.* before character.*, so a value from a previous full would
    // mask the pushed one; hp/sp/zeny/weight/position are written to both.
    const pair = (value, cur, max, target = character) => {
      if (Array.isArray(value) && value.length === 2) { target[cur] = value[0]; target[max] = value[1]; }
    };
    pair(f.hp, 'hp', 'maxHp');
    pair(f.sp, 'sp', 'maxSp');
    pair(f.hp, 'hp', 'maxHp', derived);
    pair(f.sp, 'sp', 'maxSp', derived);
    pair(f.weight, 'weight', 'maxWeight', derived);
    if (f.zeny !== undefined) { character.zeny = f.zeny; derived.zeny = f.zeny; }
    if (f.map !== undefined) character.map = f.map;
    if (f.x !== undefined) { character.x = f.x; derived.playerX = f.x; }
    if (f.y !== undefined) { character.y = f.y; derived.playerY = f.y; }
    const out = { character, derived, partial: true };
    if (f.phase !== undefined) {
      derived.runtimePhase = f.phase;
      // An authoritative full or farm/idle transition clears an older dashboard supply overlay.
      if (f.phase === 'AUTO_FARM' || f.phase === 'IDLE' || full) derived.supplyPhase = null;
      const supplyPhase = derived.supplyPhase !== undefined ? derived.supplyPhase : previous?.derived?.supplyPhase;
      out.running = Boolean(supplyPhase && supplyPhase !== 'IDLE') || farmRunningPhases.has(f.phase);
    }
    if (f.map !== undefined) derived.map = f.map;
    // Stats, items and equipment (Native field names, see docs/g211/notify-wire-protocol.md):
    // stats{str,agi,vit,int,dex,luk,points}, inv{gen,d:[item]} and equip:[item] in the /api/state shapes.
    if (f.stats && typeof f.stats === 'object') {
      for (const key of ['str', 'agi', 'vit', 'int', 'dex', 'luk'])
        if (f.stats[key] !== undefined) { character[key] = f.stats[key]; derived[key] = f.stats[key]; }
      if (f.stats.points !== undefined) { character.statusPoint = f.stats.points; derived.statusPoint = f.stats.points; }
    }
    if (Array.isArray(f.inv?.d)) {
      const old = new Map((previous?.inventory ?? []).map(item => [item.inventoryIndex, item]));
      const slots = new Map(full ? [] : old);
      for (const item of f.inv.d) {
        const index = item.i ?? item.inventoryIndex, id = item.id ?? item.itemId, amount = item.n ?? item.amount;
        if (amount === 0) slots.delete(index);
        else slots.set(index, { ...(old.get(index)?.itemId === id ? old.get(index) : {}), ...item, inventoryIndex: index, itemId: id, amount });
      }
      out.inventoryGeneration = f.inv.gen;
      out.inventory = [...slots.values()].map(item => ({ ...item, inventoryGeneration: f.inv.gen }));
      derived.inventory = out.inventory;
      derived.inventoryGeneration = f.inv.gen;
    }
    if (Array.isArray(f.equip)) out.equipment = f.equip;
    return out;
  }

  // 補給中 stays visible at least minMs. The title bar's single writer goes through show();
  // flash() replays a supply that was missed (cycles.supply grew without a SUPPLY phase).
  function createLabelHold({ minMs = 1500, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, write }) {
    let shown = null, latest = null, holdUntil = 0, timer = null;
    const put = (label) => { if (label != null && label !== shown) { shown = label; write(label); } };
    const settle = () => {
      timer = null;
      if (now() >= holdUntil) { holdUntil = 0; put(latest); } else arm();
    };
    const arm = () => { clearTimer(timer); timer = setTimer(settle, Math.max(0, holdUntil - now())); };
    return {
      show(label) {
        latest = label;
        if (label === SUPPLY_LABEL && shown !== SUPPLY_LABEL) holdUntil = now() + minMs;
        if (shown === SUPPLY_LABEL && label !== SUPPLY_LABEL && now() < holdUntil) { arm(); return; }
        clearTimer(timer);
        timer = null;
        put(label);
      },
      flash() {
        holdUntil = now() + minMs;
        put(SUPPLY_LABEL);
        arm();
      },
      cancel() { clearTimer(timer); timer = null; holdUntil = 0; },
      pending: () => timer !== null,
    };
  }

  // TRANSITIONAL G8L-211 step6-remove: whitelist merge of the `cold` event (fields Native does not push yet). The lists
  // repeat the server's (state-sse.mjs COLD_*) on purpose: a protected field is dropped here even if a server sends it.
  const COLD_TOP_KEYS = ['grindTarget', 'world', 'combatStream', 'grindHubTransition', 'kills', 'deaths', 'items', 'baseExpGained', 'jobExpGained', 'startedAt', 'endedAt'];
  const COLD_CHARACTER_KEYS = ['name', 'jobId', 'classId', 'baseLevel', 'jobLevel', 'baseExp', 'jobExp', 'baseExpMax', 'jobExpMax', 'baseLevelMaxed', 'jobLevelMaxed', 'skillPoint'];
  const COLD_DERIVED_KEYS = [...COLD_CHARACTER_KEYS, 'basicSkillLevel', 'basicSkillUpgradable', 'skills', 'questMissions', 'grindTarget', 'combatStream', 'world'];
  const COLD_ITEM_PROTECTED_KEYS = ['i', 'inventoryIndex', 'id', 'itemId', 'n', 'amount', 'quantity', 'count', 'inventoryGeneration'];
  const pick = (source, keys) => Object.fromEntries(keys.filter(key => source && typeof source === 'object' && source[key] !== undefined).map(key => [key, source[key]]));
  // Partial /api/state shape (like project()); null when there is nothing to apply. Items are only decorated: slots, ids
  // and counts come from `previous`, a cold item that matches no current slot is dropped, nothing is added or removed.
  function coldPartial(cold, previous) {
    if (!cold || typeof cold !== 'object') return null;
    const out = { ...pick(cold, COLD_TOP_KEYS), character: pick(cold.character, COLD_CHARACTER_KEYS), derived: pick(cold.derived, COLD_DERIVED_KEYS), partial: true };
    delete out.items;
    if (cold.domainRevisions && typeof cold.domainRevisions === 'object') {
      out.domainRevisions = Object.fromEntries(Object.entries(cold.domainRevisions).filter(([key]) => key !== 'inventory'));
      out.derived.domainRevisions = out.domainRevisions;
    }
    if (Array.isArray(cold.items) && Array.isArray(previous?.inventory)) {
      const details = new Map(cold.items.map(item => [`${item?.inventoryIndex}:${item?.itemId}`, item?.detail]));
      let changed = false;
      const inventory = previous.inventory.map(item => {
        const detail = details.get(`${item.inventoryIndex}:${item.itemId}`);
        if (!detail || typeof detail !== 'object') return item;
        changed = true;
        return { ...item, ...omit(detail, COLD_ITEM_PROTECTED_KEYS) };
      });
      if (changed) { out.inventory = inventory; out.derived.inventory = inventory; }
    }
    return out;
  }

  const omit = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

  // The `patch` event: only the /api/state fields that changed after a result wake. Whatever Native pushes (the keys the hot
  // baseline already holds: position, HP/SP, zeny, weight, phase, inventory, equipment) stays Native's; null when nothing is left.
  // `del` names the fields that disappeared from the re-read body ([key] or [character|derived, key] paths); they are carried as
  // `removed` and deleted by the merge, minus whatever Native owns.
  function removedPaths(del, hot) {
    const safe = part => typeof part === 'string' && part !== '__proto__' && part !== 'constructor' && part !== 'prototype';
    if (!Array.isArray(del)) return [];
    return del.filter(path => {
      if (!Array.isArray(path) || !path.every(safe)) return false;
      if (path.length === 1) return !['partial', 'character', 'derived'].includes(path[0]) && hot?.[path[0]] === undefined;
      return path.length === 2 && (path[0] === 'character' || path[0] === 'derived') && hot?.[path[0]]?.[path[1]] === undefined;
    });
  }
  function removePaths(target, paths) {
    if (!target || !Array.isArray(paths)) return target;
    for (const path of paths) {
      if (path.length === 1) delete target[path[0]];
      else if (target[path[0]] && typeof target[path[0]] === 'object') delete target[path[0]][path[1]];
    }
    return target;
  }
  function patchPartial(patch, hot, del = null) {
    if (!patch || typeof patch !== 'object') return null;
    const out = { ...patch, partial: true };
    const removed = removedPaths(del, hot);
    for (const part of ['character', 'derived']) if (patch[part] && typeof patch[part] === 'object') out[part] = omit(patch[part], Object.keys(hot?.[part] ?? {}));
    if (hot?.running !== undefined) delete out.running;
    if (hot?.inventory) {
      delete out.inventory; delete out.inventoryGeneration; delete out.equipment;
      if (out.derived) { delete out.derived.inventory; delete out.derived.inventoryGeneration; }
      if (out.domainRevisions) out.domainRevisions = omit(out.domainRevisions, ['inventory']);
    }
    if (hot?.equipment) delete out.equipment;
    const left = Object.keys(out).filter(key => key !== 'partial' && !(out[key] && typeof out[key] === 'object' && !Array.isArray(out[key]) && !Object.keys(out[key]).length));
    if (removed.length) out.removed = removed;
    return left.length || removed.length ? out : null;
  }

  // Ordering rules of DESIGN 3.4. Callbacks: apply(partialState, meta), fullState(body, event),
  // reconnect(lastId|null), flashSupply(), getState() (current dashboard state).
  function createDeltaClient({ apply, fullState, reconnect, flashSupply, getState = () => null }) {
    let epoch = null, last = 0, supplyCycles = null, sawSupplyPhase = false, cid = null, gone = false, hot = null, trusted = false, version = 0, positionVersion = 0, positionAt = null;
    const remember = (partial, reset = false) => {
      version += 1;
      if (reset || partial.character?.map !== undefined || partial.character?.x !== undefined || partial.character?.y !== undefined || partial.derived?.map !== undefined) positionVersion += 1;
      if (reset || partial.character?.map !== undefined || partial.character?.x !== undefined || partial.character?.y !== undefined || partial.derived?.map !== undefined) positionAt = null;
      hot = { ...(reset ? {} : hot), ...partial, character: { ...(reset ? {} : hot?.character), ...partial.character }, derived: { ...(reset ? {} : hot?.derived), ...partial.derived } };
    };
    // Position is monotonic: a read/live sample newer than the cached one replaces it, an older one never does.
    const adoptPosition = (map, x, y, at) => {
      if (!hot || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return;
      hot = { ...hot, character: { ...hot.character, ...(hot.character?.map !== undefined ? { map } : {}), x: Number(x), y: Number(y) }, derived: { ...hot.derived, map, playerX: Number(x), playerY: Number(y) } };
      positionAt = Number.isFinite(at) ? at : positionAt;
    };
    const lastId = () => (epoch === null ? null : `${epoch}:${last}`);
    // The character the ids belong to; sent as ?lastCid= so a reconnect for another character never replays.
    const lastCid = () => (epoch === null ? null : cid);
    const noteCycles = (f) => {
      const supply = f.cycles?.supply;
      if (f.phase === 'SUPPLY' || f.phase === 'INVENTORY_MAINTENANCE') sawSupplyPhase = true;
      if (Number.isFinite(supply)) {
        if (supplyCycles !== null && supply > supplyCycles && !sawSupplyPhase) flashSupply?.();
        supplyCycles = supply;
        sawSupplyPhase = false;
      }
    };
    return {
      lastId,
      lastCid,
      suspend() { trusted = false; },
      // True once a full gave this client its baseline; a healthy connection alone does not mean the hot data is current.
      hasFull: () => epoch !== null,
      version: () => version,
      adoptPosition(position) { adoptPosition(position?.map ?? hot?.derived?.map, position?.x, position?.y, Number(position?.updatedAt)); },
      positionVersion: () => positionVersion,
      // A live-position sample older than the newest position time already accepted (a full's pt) must not repaint.
      acceptsPosition(position) {
        const incoming = Number(position?.updatedAt), shown = hot?.derived?.map;
        return !(positionAt !== null && Number.isFinite(incoming) && incoming < positionAt && (position?.map === undefined || shown === undefined || position.map === shown));
      },
      authoritative(body, since = null) {
        if ((!trusted && (since === null || since === version)) || !hot || (body.character?.charId !== undefined && Number(body.character.charId) !== Number(cid))) return body;
        const live = body.derived, newer = positionAt !== null && Number(live?.updatedAt) > positionAt && live.map === hot.derived?.map && Number.isFinite(Number(live.playerX));
        if (newer) adoptPosition(live.map, live.playerX, live.playerY, Number(live.updatedAt));
        const result = { ...body, ...hot, partial: body.partial, character: { ...body.character, ...hot.character }, derived: { ...body.derived, ...hot.derived } };
        if (hot.inventory) {
          const cold = new Map((body.inventory ?? []).map(item => [item.inventoryIndex, item]));
          result.inventory = hot.inventory.map(item => ({ ...(cold.get(item.inventoryIndex)?.itemId === item.itemId ? cold.get(item.inventoryIndex) : {}), ...item }));
          result.derived.inventory = result.inventory;
        }
        return result;
      },
      handle(type, data) {
        if (!data || typeof data !== 'object') return 'ignored';
        if (type === 'full') {
          if (!Number.isSafeInteger(data.seq) || typeof data.epoch !== 'string') return 'ignored';
          // Any full is an authoritative reset (map change, teleport, respawn, reconnect, other character):
          // the ids restart from it and its hot fields overwrite whatever was shown. A full for another
          // character also forgets the supply baseline.
          if (cid !== null && data.cid !== cid) { supplyCycles = null; sawSupplyPhase = false; }
          if (cid === data.cid && epoch === data.epoch && data.seq < last) return 'dup';
          // A safety-net/resume full of the same epoch and map whose position is older than the one already
          // shown (the mirror still holds the entry coordinate) must not move the character back.
          const shown = hot?.derived;
          const pt = Number(data.pt);
          const sameMap = data.f?.map === undefined || data.f.map === shown?.map;
          const keep = positionAt !== null && cid === data.cid && epoch === data.epoch && sameMap && !(pt >= positionAt) && Number.isFinite(Number(shown?.playerX));
          const keptPosition = keep ? { map: shown.map, x: shown.playerX, y: shown.playerY, at: positionAt, version: positionVersion } : null;
          gone = false; trusted = true;
          epoch = data.epoch;
          last = data.seq;
          cid = data.cid;
          let body = data.state, f = data.f ?? {};
          if (keep) {
            f = omit(f, ['x', 'y']);
            if (body) body = { ...body, ...(body.derived ? { derived: omit(body.derived, ['playerX', 'playerY']) } : {}), ...(body.character ? { character: omit(body.character, ['x', 'y']) } : {}) };
          }
          if (body) fullState(body, data);
          noteCycles(f);
          const projected = project(f, cid, getState(), true);
          remember(projected, true);
          if (keptPosition) { adoptPosition(keptPosition.map, keptPosition.x, keptPosition.y, keptPosition.at); positionVersion = keptPosition.version; }
          else positionAt = Number.isFinite(pt) ? pt : null;
          apply(projected, { type, seq: last });
          return 'full';
        }
        if (type === 'gone') {
          if (cid !== null && data.cid !== cid) return 'ignored';
          if (!Number.isSafeInteger(data.seq) || typeof data.epoch !== 'string') return 'ignored';
          if (epoch === data.epoch && data.seq <= last) return 'dup';
          epoch = data.epoch; last = data.seq; cid = data.cid; gone = true; trusted = true;
          const offline = { character: { charId: cid }, derived: { runtimePhase: 'OFFLINE', supplyPhase: null }, running: false, partial: true };
          remember(offline); apply(offline, { type, seq: last });
          return 'gone';
        }
        if (type === 'resync') { trusted = false; reconnect(lastId()); return 'resync'; }
        if (gone) return 'wait';
        if (type === 'cold') {
          // TRANSITIONAL G8L-211 step6-remove: neither the ids nor the hot baseline are touched.
          if (epoch === null || cid === null || data.cid !== cid) return 'ignored';
          const partial = coldPartial(data.c, getState());
          if (!partial) return 'ignored';
          apply(partial, { type, seq: last });
          return 'cold';
        }
        if (type === 'patch') {
          // Needs a baseline (a full); the ids and the hot baseline are not touched.
          if (epoch === null || cid === null || data.cid !== cid) return 'ignored';
          const partial = patchPartial(data.s, hot, data.del);
          if (!partial) return 'ignored';
          apply(partial, { type, seq: last });
          return 'patch';
        }
        if (type === 'heartbeat') {
          if (epoch !== null && data.epoch === epoch && Number.isSafeInteger(data.seq)) {
            if (data.seq > last) { trusted = false; reconnect(lastId()); return 'tail-gap'; }
            if (data.seq === last) trusted = true;
          }
          return 'ok';
        }
        if (type !== 'delta') return 'ignored';
        if (epoch === null) return 'wait';
        if (cid !== null && data.cid !== undefined && data.cid !== cid) return 'ignored';
        if (data.epoch !== epoch) { trusted = false; epoch = null; last = 0; reconnect(null); return 'epoch'; }
        if (data.seq <= last) return 'dup';
        if (data.seq > last + 1) { trusted = false; reconnect(lastId()); return 'gap'; }
        last = data.seq;
        trusted = true;
        noteCycles(data.f ?? {});
        const projected = project(data.f ?? {}, cid, getState());
        remember(projected);
        apply(projected, { type, seq: last });
        return 'applied';
      },
    };
  }

  // Resubscribe after an explicit degrade (no Native full): reopen the state stream with a doubling backoff
  // (base..cap) plus 0..50% jitter, only while the tab is visible; a hidden tab stops and resumes with a fresh short delay.
  // Never polls /api/state. reset() (a full arrived) forgets the backoff.
  function createResubscriber({ reopen, isVisible, random = Math.random, setTimer = setTimeout, clearTimer = clearTimeout, baseMs = 1000, capMs = 30_000 }) {
    let attempt = 0, timer = null, paused = false;
    const arm = () => {
      const base = baseMs * 2 ** attempt;
      attempt += 1;
      // The cap applies to the wait including jitter (never above capMs).
      const delay = Math.min(capMs, Math.round(base * (1 + 0.5 * random())));
      timer = setTimer(() => {
        timer = null;
        if (!isVisible()) { paused = true; return; }
        reopen();
      }, delay);
      return delay;
    };
    return {
      // The stream degraded (again): schedule the next reopen, or wait for the tab to become visible.
      start() {
        clearTimer(timer); timer = null; paused = false;
        if (!isVisible()) { paused = true; return 0; }
        return arm();
      },
      hidden() { if (timer !== null) { clearTimer(timer); timer = null; paused = true; } },
      visible() {
        if (!paused) return 0;
        paused = false; attempt = 0;
        return arm();
      },
      reset() { clearTimer(timer); timer = null; paused = false; attempt = 0; },
      waiting: () => timer !== null || paused,
    };
  }

  // The push stream dropped (error/close/gone/degraded): the screen is locked until a full arrives again. Tracks the current
  // reconnect attempt number (1-based) for the lock text; if no full arrived within deadlineMs of the drop, onTimeout() sends the player to the login page.
  function createConnectionLock({ setTimer = setTimeout, clearTimer = clearTimeout, deadlineMs = 30_000, isVisible = () => true, onChange = () => {}, onTimeout = () => {} } = {}) {
    let locked = false, attempts = 0, timer = null, probing = false;
    const arm = () => {
      clearTimer(timer);
      timer = setTimer(() => { timer = null; if (locked && isVisible()) onTimeout(); }, deadlineMs);
    };
    return {
      lost() {
        // Already locked: a reconnect attempt failed and the next one is being scheduled (attempt number N+1).
        if (locked) {
          attempts += 1;
          // The immediate try made on returning to the foreground failed: the deadline restarts from this failure.
          if (probing) { probing = false; if (isVisible()) arm(); }
          onChange({ locked, attempts });
          return false;
        }
        // First drop: the first reconnect attempt (number 1) is scheduled at once, so the text never says 0.
        // A hidden tab keeps the lock but does not start the deadline; resume() starts it.
        locked = true; attempts = 1;
        if (isVisible()) arm();
        onChange({ locked, attempts });
        return true;
      },
      // The tab went to the background: the deadline stops (no redirect while nobody looks).
      pause() { if (!locked) return false; clearTimer(timer); timer = null; probing = false; return true; },
      // The tab is visible again and one immediate reconnect is made: a fresh deadline starts now (and restarts if that try fails).
      resume() { if (!locked) return false; probing = true; arm(); return true; },
      restored() {
        if (!locked) return false;
        locked = false; attempts = 0; probing = false; clearTimer(timer); timer = null;
        onChange({ locked, attempts });
        return true;
      },
      isLocked: () => locked,
      attempts: () => attempts,
    };
  }

  // One active web connection per character: `token` names this window's connection (kept across
  // reconnects so a resume can be told apart from a takeover, renewed by takeOver()); once the server says
  // `taken` the window stops streaming and polling until the player presses 「在這裡繼續」.
  function createStreamSession(newToken) {
    let token = null, opened = false, taken = false, generation = 0, rejection = false, degraded = false, legacy = false;
    return {
      // The server could not obtain a Native full in time: hot data is not vouched for until a full arrives.
      degrade() { degraded = true; },
      isDegraded: () => degraded,
      isLegacy: () => legacy,
      isTaken: () => taken,
      generation: () => generation,
      isRejected: () => rejection,
      accepted(kind) { opened = true; rejection = false; legacy = kind === 'legacy'; if (!legacy) degraded = false; },
      rejected() { opened = false; rejection = true; },
      connect() {
        token ??= newToken();
        const resume = opened;
        return { token, resume };
      },
      markTaken() { taken = true; generation += 1; },
      takeOver() { taken = false; token = null; opened = false; rejection = false; generation += 1; },
    };
  }

  root.StateDelta = { project, coldPartial, patchPartial, removePaths, COLD_KEYS: { top: COLD_TOP_KEYS, character: COLD_CHARACTER_KEYS, derived: COLD_DERIVED_KEYS, itemProtected: COLD_ITEM_PROTECTED_KEYS }, createLabelHold, createDeltaClient, createStreamSession, createResubscriber, createConnectionLock, SUPPLY_LABEL };
})(globalThis);
