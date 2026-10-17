// G8L-211: client logic for the pushed full/delta/resync stream (classic script,
// exposes globalThis.StateDelta). Pure of DOM so it is testable under node:vm.
(function (root) {
  const farmRunningPhases = new Set(['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'RETURN_TO_FARM']);
  const SUPPLY_LABEL = '補給中';

  // G8L-211 P-EQUIP: Native inventory slots and the worn list in the /api/state item shapes. The server read model
  // imports this file for the same two functions. Native slot (persistent_agent_notify.hpp item_json, the only writer):
  // i index, id nameid, n amount and, since Native #67, always eq worn position mask (struct item.equip); rf refine,
  // at attribute (rAthena: broken flag), b bound type, c cards, o options only when non-zero. Absent means 0 (an older
  // map omits eq at 0) and a slot object replaces the whole slot, so every derived field is written on each slot.
  const equipSlotBits = [
    [1024, 'costumeHeadTop'], [2048, 'costumeHeadMid'], [4096, 'costumeHeadLow'], [8192, 'costumeGarment'],
    [256, 'headTop'], [512, 'headMid'], [1, 'headLow'], [2, 'rightHand'], [4, 'garment'], [8, 'accessoryRight'],
    [16, 'armor'], [32, 'leftHand'], [64, 'shoes'], [128, 'accessoryLeft'],
  ];
  const equipSlotOf = mask => equipSlotBits.find(([bit]) => (Number(mask) & bit) !== 0)?.[1] ?? 'unknown';
  // catalog: {category, equipTarget} from the item catalog (server only); the browser keeps what /api/state gave.
  // equipTarget is the catalog equip mask, else the worn mask (as serverAgentInventoryItems).
  function nativeSlot(item, generation, catalog) {
    const equipMask = Number(item.eq ?? 0);
    const out = {...item, inventoryIndex: item.i ?? item.inventoryIndex, itemId: item.id ?? item.itemId,
      amount: item.n ?? item.amount, inventoryGeneration: generation, equipped: equipMask !== 0, equipMask,
      refine: Number(item.rf ?? 0), cardIds: Array.isArray(item.c) ? item.c.map(Number) : []};
    if (catalog) Object.assign(out, {category: catalog.category, equipTarget: Number(catalog.equipTarget ?? equipMask),
      usable: catalog.category === 'consumable', equippable: catalog.category === 'equipment', mergeable: catalog.category === 'card'});
    return out;
  }
  // Catalog facts of an item id (not job dependent) seen in an /api/state body; a full's d:[] empties the bag, so the slots
  // that follow take them from here and the rows keep their class (reconnect, map change, teleport).
  const catalogKeys = ['category', 'name', 'aegisName', 'usable', 'equippable', 'mergeable', 'equipTarget', 'slots'];
  const itemCatalog = new Map();
  const nativeSlotKeys = ['i', 'id', 'n', 'eq', 'rf', 'at', 'b', 'c', 'o'];
  const withoutNativeSlot = item => Object.fromEntries(Object.entries(item).filter(([key]) => !nativeSlotKeys.includes(key)));
  // equip:[[pos,nameid,refine],...] -> equipment entries; the bag slot worn at exactly pos lends its identity.
  function nativeEquipment(worn, inventory = []) {
    return worn.filter(Array.isArray).map(([pos, itemId, refine]) => {
      const slot = inventory.find(item => Number(item.equipMask) === Number(pos) && Number(item.itemId) === Number(itemId));
      return {itemId: Number(itemId), equipMask: Number(pos), equipTarget: Number(slot?.equipTarget ?? 0), slot: equipSlotOf(pos),
        amount: 1, refine: Number(refine ?? 0), inventoryIndex: slot?.inventoryIndex ?? null,
        inventoryGeneration: slot?.inventoryGeneration ?? null, aegisName: slot?.aegisName ?? null, name: slot?.name};
    });
  }

  // Native fields (DESIGN 3.1) -> the partial /api/state shape mergeDashboardState accepts.
  function project(f, cid, previous, full = false, epoch = previous?.automationNative?.epoch) {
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
    if (epoch !== undefined) {
      const prior = previous?.automationNative;
      out.automationNative = {charId: cid, epoch,
        revision: f.rev ?? (prior?.epoch === epoch && Number(prior.charId) === Number(cid) ? prior.revision : null)};
      if (!prior) out.automationControllerEpoch = epoch;
    }
    if (f.kills !== undefined) out.kills = f.kills;
    // G8L-211 first-packet completeness: identity, level and exp fields of a full reach the screen fields.
    if (f.name !== undefined && f.name !== null) character.name = f.name;
    if (f.job !== undefined && f.job !== null) { character.classId = f.job; derived.jobId = f.job; }
    if (Array.isArray(f.lv) && f.lv.length === 2) {
      character.baseLevel = f.lv[0]; character.jobLevel = f.lv[1]; derived.baseLevel = f.lv[0]; derived.jobLevel = f.lv[1];
    }
    if (Array.isArray(f.exp) && f.exp.length === 2) {
      character.baseExp = f.exp[0]; character.jobExp = f.exp[1]; derived.baseExp = f.exp[0]; derived.jobExp = f.exp[1];
    }
    if (Array.isArray(f.nxt) && f.nxt.length === 2) { derived.baseExpMax = f.nxt[0]; derived.jobExpMax = f.nxt[1]; }
    if (f.skp !== undefined && f.skp !== null) { character.skillPoint = f.skp; derived.skillPoint = f.skp; }
    // Farm session counters exist only while farming (farm is null otherwise; the screen keeps what it shows).
    if (f.farm && typeof f.farm === 'object') {
      if (f.farm.kills !== undefined && f.farm.kills !== null) out.kills = f.farm.kills;
      if (f.farm.gainB !== undefined && f.farm.gainB !== null) out.baseExpGained = f.farm.gainB;
      if (f.farm.gainJ !== undefined && f.farm.gainJ !== null) out.jobExpGained = f.farm.gainJ;
    }
    if (f.cycles !== undefined) derived.cycles = {...previous?.derived?.cycles, ...f.cycles};
    if (f.supply !== undefined) {
      derived.supplyCycle = f.supply == null ? null : {...previous?.derived?.supplyCycle, ...f.supply};
      derived.supplyPhase = f.supply?.phase ?? (['storageAuto', 'sellAuto', 'buyAuto', 'mapRoute'].includes(f.supply?.stage) ? 'SUPPLY' : null);
      if (f.supply?.item !== undefined) derived.supplyItemId = f.supply.item;
      if (f.supply?.amount !== undefined) derived.supplyItemAmount = f.supply.amount;
      if (f.phase === undefined && derived.supplyPhase && derived.supplyPhase !== 'IDLE') out.running = true;
    }
    if (f.phase !== undefined) {
      derived.runtimePhase = f.phase;
      // An authoritative full or farm/idle transition clears an older dashboard supply overlay.
      if (f.phase === 'AUTO_FARM' || f.phase === 'IDLE' || (full && f.supply === undefined)) {
        derived.supplyPhase = null;
        derived.supplyCycle = null;
      }
      const supplyPhase = derived.supplyPhase !== undefined ? derived.supplyPhase : previous?.derived?.supplyPhase;
      out.running = Boolean(supplyPhase && supplyPhase !== 'IDLE') || farmRunningPhases.has(f.phase);
    }
    if (f.map !== undefined) derived.map = f.map;
    // Stats, items and equipment (Native field names, see docs/g211/notify-wire-protocol.md):
    // stats{str,agi,vit,int,dex,luk,points}, inv{gen,d:[item]} and equip:[[pos,nameid,refine]] in the /api/state
    // shapes through nativeSlot/nativeEquipment, the converter the server read model uses.
    if (f.stats && typeof f.stats === 'object') {
      for (const key of ['str', 'agi', 'vit', 'int', 'dex', 'luk'])
        if (f.stats[key] !== undefined) { character[key] = f.stats[key]; derived[key] = f.stats[key]; }
      if (f.stats.points !== undefined) { character.statusPoint = f.stats.points; derived.statusPoint = f.stats.points; }
    }
    if (Array.isArray(f.inv?.d)) {
      const old = new Map((previous?.inventory ?? []).map(item => [item.inventoryIndex, item]));
      for (const item of old.values()) if (item.category !== undefined)
        itemCatalog.set(Number(item.itemId), Object.fromEntries(catalogKeys.filter(key => item[key] !== undefined).map(key => [key, item[key]])));
      const slots = new Map(full ? [] : old);
      for (const item of f.inv.d) {
        const slot = nativeSlot(item, f.inv.gen), index = slot.inventoryIndex;
        if (slot.amount === 0) slots.delete(index);
        else slots.set(index, { ...itemCatalog.get(Number(slot.itemId)), ...(old.get(index)?.itemId === slot.itemId ? withoutNativeSlot(old.get(index)) : {}), ...slot });
      }
      out.inventoryGeneration = f.inv.gen;
      out.inventory = [...slots.values()].map(item => ({ ...item, inventoryGeneration: f.inv.gen }));
      derived.inventory = out.inventory;
      derived.inventoryGeneration = f.inv.gen;
    }
    if (Array.isArray(f.equip))
      out.equipment = nativeEquipment(f.equip, out.inventory ?? previous?.inventory);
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
  const omit = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
  function retryAfterMs(value, now = Date.now()) {
    if (!value) return 0;
    if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value) * 1000;
    const at = Date.parse(value);
    return Number.isFinite(at) ? Math.max(0, at - now) : 0;
  }
  // One HTTP attempt only. The existing reconnect backoff owns every subsequent
  // attempt, including a 503/429 Retry-After. Native EventSource hides response headers.
  class StateEventSource {
    constructor(url, {fetcher = fetch} = {}) {
      this.readyState = 0;
      this.listeners = new Map();
      this.abort = new AbortController();
      this.run(url, fetcher);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    emit(type, event) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
      if (type === 'error') this.onerror?.(event);
    }
    close() { this.readyState = 2; this.abort.abort(); }
    async run(url, fetcher) {
      try {
        const response = await fetcher(url, {headers: {accept: 'text/event-stream'}, cache: 'no-store',
          credentials: 'same-origin', signal: this.abort.signal});
        if (this.readyState === 2) return;
        if (!response.ok) {
          await response.body?.cancel();
          throw Object.assign(new Error('state_stream_http'), {status: response.status,
            retryAfterMs: response.status === 503 || response.status === 429 ? retryAfterMs(response.headers.get('retry-after')) : 0});
        }
        if (!response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('state_stream_content_type');
        this.readyState = 1;
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let pending = '', type = 'message', data = [], id = '';
        const line = text => {
          if (!text) {
            if (data.length) this.emit(type, {data: data.join('\n'), lastEventId: id});
            type = 'message'; data = [];
            return;
          }
          const colon = text.indexOf(':'), key = colon < 0 ? text : text.slice(0, colon);
          const value = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '');
          if (key === 'event') type = value;
          if (key === 'data') data.push(value);
          if (key === 'id' && !value.includes('\0')) id = value;
        };
        try {
          while (this.readyState === 1) {
            const chunk = await reader.read();
            if (chunk.done) break;
            pending += decoder.decode(chunk.value, {stream: true});
            let at;
            while ((at = pending.search(/[\r\n]/)) >= 0) {
              if (pending[at] === '\r' && at === pending.length - 1) break;
              const width = pending[at] === '\r' && pending[at + 1] === '\n' ? 2 : 1;
              line(pending.slice(0, at)); pending = pending.slice(at + width);
              if (this.readyState !== 1) break;
            }
          }
        } finally { reader.releaseLock(); }
        if (this.readyState !== 2) throw new Error('state_stream_closed');
      } catch (error) {
        if (this.readyState === 2) return;
        this.readyState = 2;
        this.emit('error', error);
      }
    }
  }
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
    if (hot?.kills !== undefined) delete out.kills;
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
    let epoch = null, last = 0, supplyCycles = null, sawSupplyPhase = false, cid = null, gone = false, goneReason = null, hot = null, trusted = false, version = 0, positionVersion = 0, positionAt = null;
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
    // A live-position sample older than the newest position time already accepted (a full's pt) must not repaint.
    const acceptsPosition = (position) => {
      const incoming = Number(position?.updatedAt), shown = hot?.derived?.map;
      return !(positionAt !== null && Number.isFinite(incoming) && incoming < positionAt && (position?.map === undefined || shown === undefined || position.map === shown));
    };
    const lastId = () => (epoch === null ? null : `${epoch}:${last}`);
    // G8L-211 W2-B: accepted Native live fields reach the command bus, where waitJoin checks them (no reads).
    const observeLive = (type, f) => root.StateDelta?.commands?.observe?.(cid, type, f);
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
      // Why the character is not resident since the last gone (Native r: NOT_RESIDENT / FORGET), null once a full arrived.
      goneReason: () => (gone ? goneReason : null),
      version: () => version,
      adoptPosition(position) { adoptPosition(position?.map ?? hot?.derived?.map, position?.x, position?.y, Number(position?.updatedAt)); },
      positionVersion: () => positionVersion,
      acceptsPosition,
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
          // A requested/resume full of the same epoch and map whose position is older than the one already
          // shown (the mirror still holds the entry coordinate) must not move the character back.
          const shown = hot?.derived;
          const pt = Number(data.pt);
          const sameMap = data.f?.map === undefined || data.f.map === shown?.map;
          const keep = positionAt !== null && cid === data.cid && epoch === data.epoch && sameMap && !(pt >= positionAt) && Number.isFinite(Number(shown?.playerX));
          const keptPosition = keep ? { map: shown.map, x: shown.playerX, y: shown.playerY, at: positionAt, version: positionVersion } : null;
          gone = false; goneReason = null; trusted = true;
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
          const projected = project(f, cid, getState(), true, epoch);
          remember(projected, true);
          if (keptPosition) { adoptPosition(keptPosition.map, keptPosition.x, keptPosition.y, keptPosition.at); positionVersion = keptPosition.version; }
          else positionAt = Number.isFinite(pt) ? pt : null;
          apply(projected, { type, seq: last });
          observeLive('full', f);
          return 'full';
        }
        if (type === 'gone') {
          if (cid !== null && data.cid !== cid) return 'ignored';
          if (!Number.isSafeInteger(data.seq) || typeof data.epoch !== 'string') return 'ignored';
          if (epoch === data.epoch && data.seq <= last) return 'dup';
          epoch = data.epoch; last = data.seq; cid = data.cid; gone = true; trusted = true;
          goneReason = typeof data.r === 'string' && data.r ? data.r : 'NOT_RESIDENT';
          const offline = { character: { charId: cid }, derived: { runtimePhase: 'OFFLINE', supplyPhase: null, supplyCycle: null }, running: false, partial: true,
            removed: [['ownership'], ['automationControllerEpoch']] };
          remember(offline); apply(offline, { type, seq: last });
          observeLive('gone', {});
          return 'gone';
        }
        if (type === 'resync') { trusted = false; reconnect(lastId()); return 'resync'; }
        if (gone) {
          // Logout: Native closes with the final PHASE (r=RELEASED, resident:false) as the next seq after gone NOT_RESIDENT.
          // It is applied and the character stays offline; anything else waits for the full Native sends once resident.
          if (type !== 'delta' || data.epoch !== epoch || data.seq !== last + 1 || (data.cid !== undefined && data.cid !== cid) ||
            !(data.r === 'RELEASED' || data.f?.resident === false)) return 'wait';
          last = data.seq;
          const projected = project(data.f ?? {}, cid, getState(), false, epoch);
          projected.derived.runtimePhase = 'OFFLINE'; projected.running = false;
          remember(projected); apply(projected, { type, seq: last });
          return 'applied';
        }
        // RESERVED (Native #55 contract pending): `position` = {characterId,x,y,map,sentAt}, a Native position delta pushed on its
        // own. TODO(#55): event name and shape are a placeholder. It follows the position freshness rules (acceptsPosition /
        // positionAt): a sample older than the newest position already shown never moves the character back.
        if (type === 'position') {
          if (epoch === null || cid === null || Number(data.characterId) !== Number(cid)) return 'ignored';
          if (!Number.isFinite(Number(data.x)) || !Number.isFinite(Number(data.y))) return 'ignored';
          const at = Number(data.sentAt);
          if (!Number.isFinite(at)) return 'ignored';
          const mapName = typeof data.map === 'string' && data.map ? data.map : undefined;
          if (!acceptsPosition({ updatedAt: at, map: mapName })) return 'stale';
          const x = Number(data.x), y = Number(data.y);
          const partial = { character: { charId: cid, x, y, ...(mapName !== undefined ? { map: mapName } : {}) }, derived: { playerX: x, playerY: y, ...(mapName !== undefined ? { map: mapName } : {}) }, partial: true };
          remember(partial);
          positionAt = Number.isFinite(at) ? at : null;
          apply(partial, { type, seq: last });
          if (mapName !== undefined) observeLive('position', { map: mapName });
          return 'position';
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
        const projected = project(data.f ?? {}, cid, getState(), false, epoch);
        remember(projected);
        apply(projected, { type, seq: last });
        observeLive('delta', data.f ?? {});
        return 'applied';
      },
    };
  }
  // Resubscribe after an explicit degrade (no Native full): the first reopen after a drop is immediate (0..firstMs jitter, so a
  // Dashboard restart is not hit by every page at once) only if the connection had stayed up for stableMs; one that dropped sooner
  // (a server or proxy that accepts and drops at once) goes straight to the backoff, so a flapping stream is never retried faster
  // than the 1 s step. From then on a doubling backoff (base..cap) plus 0..50% jitter, only while the tab is visible; a hidden tab
  // stops and resumes with a fresh immediate try. A Retry-After is the floor of the wait plus the same 0..50% jitter (the jitter
  // never goes past capMs). Never polls /api/state. reset() (a full arrived, or the page reconnects at once itself) forgets the
  // backoff; the first reset() after a drop (or closed()) is when the connection came back. createConnectionLock mirrors the
  // immediate-try rule for its attempt count.
  function createResubscriber({ reopen, isVisible, random = Math.random, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, firstMs = 100, baseMs = 1000, capMs = 30_000, stableMs = 10_000 }) {
    let attempt = 0, timer = null, paused = false, retryAt = 0, down = false, upAt = -Infinity;
    const arm = () => {
      const jitter = random();
      const wait = attempt === 0 ? firstMs * jitter : baseMs * 2 ** (attempt - 1) * (1 + 0.5 * jitter);
      attempt += 1;
      const floor = Math.max(0, retryAt - now());
      // The cap applies to the wait including jitter (never above capMs); a Retry-After above the cap still holds.
      const delay = Math.max(Math.min(capMs, Math.round(wait)), floor && Math.max(floor, Math.min(capMs, Math.round(floor * (1 + 0.5 * jitter)))));
      timer = setTimer(() => {
        timer = null;
        if (!isVisible()) { paused = true; return; }
        reopen();
      }, delay);
      return delay;
    };
    return {
      // The stream degraded (again): schedule the next reopen, or wait for the tab to become visible.
      start(retryAfterMs = 0) {
        // The first drop since the connection came back: no immediate try if it lasted less than stableMs.
        if (!down) { down = true; if (now() - upAt < stableMs) attempt = 1; }
        retryAt = now() + Math.max(0, retryAfterMs);
        clearTimer(timer); timer = null; paused = false;
        if (!isVisible()) { paused = true; return 0; }
        return arm();
      },
      hidden() { if (timer !== null) { clearTimer(timer); timer = null; paused = true; } },
      // The page closed (or has not yet opened) its stream itself, as a lock.lost() without start() (service pages): the next
      // reset() is the connection coming back.
      closed() { down = true; },
      visible() {
        if (!paused) return 0;
        paused = false; attempt = 0;
        return arm();
      },
      reset() { clearTimer(timer); timer = null; paused = false; attempt = 0; retryAt = 0; if (down) { down = false; upAt = now(); } },
      retryRemaining: () => Math.max(0, retryAt - now()),
      waiting: () => timer !== null || paused,
    };
  }
  // The push stream dropped (error/close/degraded; a Native gone is not a drop): the screen is locked until a full arrives again. Tracks the current
  // reconnect attempt number (1-based) for the lock text; if no full arrived within deadlineMs of the drop, onTimeout() sends the player to the login page.
  // `down`/`upAt` mirror createResubscriber (which is told the same events: lost() with start() or closed(), restored()/resume()
  // with reset()), so the count knows whether the try scheduled after a drop is the uncounted immediate one.
  function createConnectionLock({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), deadlineMs = 30_000, stableMs = 10_000, isVisible = () => true, onChange = () => {}, onTimeout = () => {} } = {}) {
    let locked = false, attempts = 0, timer = null, probing = false, expired = false, immediate = false, down = false, upAt = -Infinity;
    const arm = () => {
      clearTimer(timer);
      timer = setTimer(() => { timer = null; if (locked && isVisible()) { expired = true; onTimeout(); } }, deadlineMs);
    };
    const up = () => { if (down) { down = false; upAt = now(); } };
    return {
      lost() {
        if (expired) return false;
        const failedImmediate = immediate;
        // The first drop since the connection came back: the next try is immediate only if it had stayed up for stableMs.
        immediate = !down && isVisible() && now() - upAt >= stableMs;
        down = true;
        // Already locked: a reconnect attempt failed and the next one is being scheduled (attempt number N+1).
        if (locked) {
          // The try made on returning to the foreground failed: the deadline restarts from this failure.
          if (probing) { probing = false; if (isVisible()) arm(); }
          // The immediate first retry after the drop failed (e.g. the Dashboard is restarting): still attempt 1.
          else if (failedImmediate) return false;
          attempts += 1;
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
      pause() { if (!locked) return false; clearTimer(timer); timer = null; probing = false; immediate = false; return true; },
      // The tab is visible again and one reconnect is made at once: a fresh deadline starts now (and restarts if that try fails).
      // That try is the connection coming back, so the retry after it fails is the counted backoff, not another immediate try.
      resume() { if (!locked || expired) return false; probing = true; up(); arm(); return true; },
      restored() {
        if (!expired) up();
        if (!locked || expired) return false;
        locked = false; attempts = 0; probing = false; immediate = false; clearTimer(timer); timer = null;
        onChange({ locked, attempts });
        return true;
      },
      isLocked: () => locked,
      isExpired: () => expired,
      attempts: () => attempts,
    };
  }
  function traceStatePush(type, event, receivedAt) {
    let sent = NaN;
    try { sent = Number(JSON.parse(event.data).ts); } catch {}
    (root.__stateLatency ??= []).push({ type, wireMs: receivedAt - sent, applyMs: Date.now() - receivedAt });
    if (root.__stateLatency.length > 200) root.__stateLatency.shift();
  }
  // A live stream waiting for a Native baseline has its own deadline, separate
  // from dropped-connection backoff. Repeated degraded events never extend it.
  function createFullWait({ onWaiting, onTimeout, setTimer = setTimeout, clearTimer = clearTimeout, deadlineMs = 30_000 }) {
    let timer = null, deadline = 0, waitingStream = null;
    const expire = () => { clearTimer(timer); timer = null; const stream = waitingStream; waitingStream = null; onTimeout(stream); };
    return {
      waiting: () => timer !== null,
      expireIfDue() {
        if (timer === null || Date.now() < deadline) return false;
        expire(); return true;
      },
      start(stream) {
        if (timer !== null) return;
        onWaiting();
        waitingStream = stream; deadline = Date.now() + deadlineMs;
        timer = setTimer(expire, deadlineMs);
      },
      cancel() { clearTimer(timer); timer = null; waitingStream = null; },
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

  // Command results pushed on the state stream (`command` events, the row of a command this page enqueued). Controllers wait here
  // instead of polling: wait() resolves with the first row satisfying `until` (default terminal) or null at timeoutMs (one-shot
  // timer); a row pushed before wait() still counts (the push can overtake the POST response). Nothing here reads the network.
  // W2-B (指令結果推送合約 v0.4 §1.1, §1.4, §9.1): only status + reasonCode classify (rule A1). Copy of dashboard/command-outcome.mjs
  // (a classic script cannot import it); test-command-bus-rank asserts parity.
  const TERMINAL_COMMAND = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']);
  const PROGRESS_REASONS = new Set(['GACHA_EXECUTING', 'STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING', 'AUCTION_SAVE_PENDING']);
  const UNCERTAIN_REASONS = new Set(['SERVICE_ENTRY_RESULT_UNKNOWN', 'MERCHANT_RESULT_UNKNOWN', 'REFINE_RESULT_UNKNOWN',
    'CARD_SYNTHESIS_RESULT_UNKNOWN', 'STORAGE_RESULT_UNKNOWN', 'STORAGE_ACCOUNT_CONFLICT', 'JOB_CHANGE_RESULT_UNKNOWN', 'GACHA_RESULT_UNKNOWN',
    'AUCTION_RESULT_UNKNOWN', 'AUCTION_INTENT_UNKNOWN', 'AUCTION_RECEIPT_UNKNOWN', 'AUCTION_SAVE_LIFECYCLE_LOST', 'AUCTION_SAVE_TIMEOUT',
    'AUCTION_SESSION_DIVERGED', 'AUCTION_CONFIRM_FAILED', 'AGENT_QUARANTINED_RESULT_UNKNOWN', 'RUNTIME_RESTARTED_RESULT_UNKNOWN']);
  function commandOutcome(command) {
    const status = command?.status, reason = command?.reasonCode || null;
    if (status === 'CONFIRMED' || status === 'REJECTED') return status;
    if (status === 'CANCELLED' || status === 'FAILED') return UNCERTAIN_REASONS.has(reason) ? 'UNKNOWN_CLOSED' : 'REJECTED';
    return status === 'ACCEPTED' && UNCERTAIN_REASONS.has(reason) ? 'UNCERTAIN' : 'PENDING';
  }
  // PENDING(0) < UNCERTAIN(1) < terminal(2): a lower rank never replaces a higher one (B6).
  const outcomeRank = (outcome) => (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome) ? 2 : outcome === 'UNCERTAIN' ? 1 : 0);
  const rankOf = (command) => outcomeRank(commandOutcome(command));
  const isSettled = (command) => commandOutcome(command) !== 'PENDING';
  // Native live fields a join may read (wire protocol `f`); a full replaces them, a delta merges.
  const LIVE_FIELDS = ['map', 'mode', 'phase', 'rev', 'owner', 'own', 'resident'];
  function createCommandBus({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), keep = 64, keepMs = 10 * 60_000 } = {}) {
    const waiters = new Map(), seen = new Map(), live = new Map(), joins = new Set(), watched = new Map();
    const isTerminal = (command) => TERMINAL_COMMAND.has(command?.status);
    const trim = () => {
      const limit = now() - keepMs;
      for (const [id, entry] of seen) if (entry.at < limit || seen.size > keep) seen.delete(id); else break;
    };
    const watch = (id, charId) => { // B3/C8 bookkeeping: who observes which id, for which character
      const entry = watched.get(id) ?? { count: 0, at: 0, charId: null };
      entry.count += 1; entry.at = now(); if (Number.isSafeInteger(charId) && charId > 0) entry.charId = charId;
      watched.set(id, entry); return () => { if (--entry.count <= 0) watched.delete(id); };
    };
    const evaluate = (filter) => { for (const join of [...joins]) if (filter(join)) join.check(); };
    return {
      isTerminal, isSettled, outcome: commandOutcome,
      // B5: a pushed row is used as sent (no controller/snapshot merge). B6: a lower rank is ignored. B2: the same
      // (commandId, status, reasonCode) twice notifies nobody; a later copy carrying a receipt the first lacked (rt:1) is kept.
      deliver(data) {
        const command = data?.command ? { ...data.command } : null, id = String(command?.commandId ?? '');
        if (!id || !command) return false;
        const prior = seen.get(id)?.command;
        if (prior && rankOf(command) < rankOf(prior)) return false;
        if (prior && prior.status === command.status && (prior.reasonCode ?? null) === (command.reasonCode ?? null)) {
          if (!prior.receipt && command.receipt) seen.get(id).command = command;
          return false;
        }
        seen.delete(id); seen.set(id, { command, at: now() }); trim();
        for (const listener of [...(waiters.get(id) ?? [])]) listener(command);
        evaluate((join) => join.id === id);
        return true;
      },
      latest: (commandId) => seen.get(String(commandId))?.command ?? null,
      forget(commandId) { seen.delete(String(commandId)); },
      // B3: watched ids whose last seen row is not terminal (UNCERTAIN included), newest first, at most 8.
      pending(limit = 8) {
        return [...watched].filter(([id]) => !isTerminal(seen.get(id)?.command))
          .sort((a, b) => b[1].at - a[1].at).slice(0, limit).map(([id]) => id);
      },
      charOf: (commandId) => watched.get(String(commandId))?.charId ?? seen.get(String(commandId))?.command?.charId ?? null,
      // Native live fields per character, from the delta client's accepted full/delta/position/gone (no reads).
      observe(charId, type, fields = {}) {
        const cid = Number(charId); if (!Number.isSafeInteger(cid) || cid <= 0) return;
        const prior = type === 'full' || type === 'gone' ? {} : (live.get(cid) ?? {});
        const next = { ...prior, version: (live.get(cid)?.version ?? 0) + 1, gone: type === 'gone' };
        for (const key of LIVE_FIELDS) if (fields?.[key] !== undefined && fields[key] !== null) next[key] = fields[key];
        live.set(cid, next); evaluate((join) => join.charId === cid);
      },
      live: (charId) => live.get(Number(charId)) ?? null,
      // timeoutMs: null retains an observer until completion or explicit cancellation.
      wait(commandId, { timeoutMs = 60_000, until = isTerminal, onUpdate = null, signal = null, charId = null } = {}) {
        const id = String(commandId);
        return new Promise((resolve) => {
          let timer = null, finished = false, unwatch = null;
          const finish = (value) => {
            if (finished) return;
            finished = true;
            clearTimer(timer); signal?.removeEventListener('abort', cancel); unwatch?.();
            waiters.get(id)?.delete(listener); if (!waiters.get(id)?.size) waiters.delete(id);
            resolve(value);
          };
          const cancel = () => finish(null);
          const listener = (command) => { onUpdate?.(command); if (until(command)) finish(command); };
          if (signal?.aborted) { finish(null); return; }
          if (!waiters.has(id)) waiters.set(id, new Set());
          waiters.get(id).add(listener);
          unwatch = watch(id, charId);
          signal?.addEventListener('abort', cancel, { once: true });
          if (timeoutMs !== null) timer = setTimer(() => finish(null), timeoutMs);
          const earlier = seen.get(id)?.command;
          if (earlier) listener(earlier);
        });
      },
      // §5.4 waitJoin: resolves {command, live} once predicate(command | null, live | null) holds, evaluated when this command's
      // row is delivered and after every live update of charId; null at timeoutMs (the flow's one deadline). No reads, no loop.
      waitJoin(commandId, predicate, { charId, timeoutMs = 60_000, signal = null } = {}) {
        const id = String(commandId), cid = Number(charId);
        return new Promise((resolve) => {
          let timer = null, unwatch = null;
          const join = { id, charId: cid, check() {
            const result = { command: seen.get(id)?.command ?? null, live: live.get(cid) ?? null };
            if (predicate(result.command, result.live)) done(result);
          } };
          const done = (value) => {
            if (!joins.delete(join)) return;
            clearTimer(timer); signal?.removeEventListener('abort', cancel); unwatch?.(); resolve(value);
          };
          const cancel = () => done(null);
          joins.add(join); unwatch = watch(id, cid);
          if (signal?.aborted) { done(null); return; }
          signal?.addEventListener('abort', cancel, { once: true });
          if (timeoutMs !== null) timer = setTimer(() => done(null), timeoutMs);
          join.check();
        });
      },
    };
  }

  // C8 (§9.2): one read of every pending command when results may have been lost: (1) the first accepted full after each open(),
  // (2) an accepted full with a new epoch (once per connection generation and epoch), (3) a full marked cr:1 (command frames were
  // dropped while congested; once per drain), and a command frame with lost>0 (C9). read(charId, commandId) is one GET whose row
  // goes to deliver. A 503 waits its Retry-After once, and only if the id still has an observer (inside the waiter's deadline).
  function createCommandReplay({ bus, read, charId, setTimer = setTimeout, maxRetryMs = 10_000 }) {
    let generation = 0, firstFull = false, lastEpoch = null, replayedFor = null;
    async function readOne(id, retried = false) {
      const cid = bus.charOf(id) ?? charId();
      if (!Number.isSafeInteger(cid) || cid <= 0) return;
      try { const command = await read(cid, id); if (command) bus.deliver({ command }); } catch (error) {
        const wait = Number(error?.retryAfterMs);
        if (retried || error?.status !== 503 || !Number.isFinite(wait) || wait < 0 || wait > maxRetryMs) return;
        setTimer(() => { if (bus.pending().includes(id)) void readOne(id, true); }, wait);
      }
    }
    const replay = () => { const ids = bus.pending(); for (const id of ids) void readOne(id); return ids.length; };
    return {
      opened() { generation += 1; firstFull = true; },
      full(data) { // an accepted full; returns the number of reads started
        const epoch = typeof data?.epoch === 'string' ? data.epoch : null, key = `${generation}:${epoch}`;
        const epochChanged = lastEpoch !== null && epoch !== null && epoch !== lastEpoch, first = firstFull;
        firstFull = false;
        if (epoch !== null) lastEpoch = epoch;
        if ((first || epochChanged) && replayedFor !== key) { replayedFor = key; return replay(); }
        if (data?.cr === 1) return replay();
        return 0;
      },
      lost: () => replay(),
    };
  }

  // G8L-211 hotfix: a pushed/partial body never overwrites a known value with undefined/null.
  // Fields that are cleared on purpose (null = "no longer applies") stay clearable.
  const PUSH_CLEARABLE_FIELDS = new Set(['supplyCycle', 'supplyPhase', 'endedAt', 'activeTask', 'grindTarget', 'removed', 'error', 'mapFieldError']);
  function pushedValueOmitted(previous, incoming, field, value) {
    if (PUSH_CLEARABLE_FIELDS.has(field)) return false;
    if (value === undefined || value === null)
      return previous?.[field] !== undefined && previous?.[field] !== null;
    // Coordinates sent with an explicit null map belong to no map: keep the previous position.
    return ['playerX', 'playerY', 'x', 'y'].includes(field) && Boolean(incoming) && Object.hasOwn(incoming, 'map') &&
      incoming.map === null && previous?.map !== undefined && previous?.map !== null;
  }
  function withoutOmittedFields(previous, incoming) {
    if (!previous || !incoming) return incoming;
    const kept = {};
    for (const [field, value] of Object.entries(incoming))
      if (!pushedValueOmitted(previous, incoming, field, value)) kept[field] = value;
    return kept;
  }
  // LOG title: — until a real position arrives; never "null (0, 0)".
  function logPositionLabel(live, mapFieldError = '', mapNames = {}) {
    const map = live?.map;
    if (map === undefined || map === null || map === '') return '—';
    const name = mapNames[map] ?? map;
    if (mapFieldError) return `${name} · ${mapFieldError}`;
    const known = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    // A map without coordinates is no position yet: keep the dash until x/y arrive.
    return known(live.playerX) && known(live.playerY) ? `${name} (${Number(live.playerX)}, ${Number(live.playerY)})` : '—';
  }
  // Player text for the two non-final outcomes (§6.5); same wording as dashboard/command-outcome.mjs COMMAND_OUTCOME_TEXT.
  const COMMAND_OUTCOME_TEXT = Object.freeze({ UNCERTAIN: '結果未定，勿重送', UNKNOWN_CLOSED: '結果未定（已結案），請以目前的背包、倉庫與金錢為準' });
  // Player text for a refused hunt/stop: reason codes map to Chinese, any other code-like text shows the generic line.
  const AUTOMATION_REASON_TEXT = Object.freeze({
    nothing_to_stop: '目前沒有進行中的掛機。', ownership_conflict: '角色目前由其他控制來源持有', agent_not_owner: '角色目前由其他控制來源持有',
    active_client: '角色目前由其他控制來源持有', active_openkore: '角色目前由其他控制來源持有', already_owned: '角色目前由其他控制來源持有',
    stale_revision: '角色狀態剛更新，請再按一次', revision_conflict: '角色狀態剛更新，請再按一次', invalid_transition: '目前的狀態不能執行這個操作',
    quarantined: '角色暫時無法執行，請稍後再試', command_rejected: '已有指令正在執行，這次操作已拒絕',
    idempotency_conflict: '這次操作已送出，請稍候', ownership_not_found: '找不到角色的自動代理狀態，請重新整理頁面',
    farm_map_not_released: '此地圖尚未開放自動掛機', farm_map_not_farmable: '此地圖不能掛機', farm_target_unresolved: '請先選擇掛機地圖',
    farm_route_unavailable: '目前無法自動前往此掛機地圖', farm_activation_settling: '掛機正在切換，請稍候', farm_relocation_in_progress: '角色正在進行其他傳送，請等目前傳送結束後再重試。',
  });
  const AUTOMATION_REASON_FALLBACK = '這次操作沒有完成，請稍後再試';
  function automationReasonText(code) {
    const text = String(code ?? '').trim();
    if (Object.hasOwn(AUTOMATION_REASON_TEXT, text)) return AUTOMATION_REASON_TEXT[text];
    return !text || /^[A-Za-z0-9_.:-]+$/.test(text) ? AUTOMATION_REASON_FALLBACK : text;
  }
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    const settled = bus.isSettled(command) ? command
      : await bus.wait(command.commandId, {until: bus.isSettled, charId: command.charId});
    if (!isCurrent()) return false;
    applyController(settled?.controller);
    sync();
    if (!settled) throw new Error('尚未收到遊戲伺服器確認，指令狀態未定');
    const outcome = bus.outcome(settled);
    if (outcome === 'UNCERTAIN') {
      void bus.wait(command.commandId, {timeoutMs: null, charId: command.charId}).then(final => {
        if (!final || !isCurrent()) return;
        sync(); const later = bus.outcome(final);
        query('#automationNotice').textContent = later === 'CONFIRMED' ? '遊戲伺服器已確認掛機指令' : COMMAND_OUTCOME_TEXT[later] ?? automationReasonText(final.reasonCode ?? final.status);
      });
      throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNCERTAIN), {status: 409});
    }
    if (outcome === 'UNKNOWN_CLOSED') throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED), {status: 409});
    if (outcome !== 'CONFIRMED') throw Object.assign(new Error(automationReasonText(settled.reasonCode || settled.status)), {status: 409, reasonCode: settled.reasonCode || settled.status});
    query('#automationNotice').textContent = '遊戲伺服器已確認掛機指令';
    return true;
  }
  function currentAutomationController(state, controller = state?.ownership, epoch = state?.automationControllerEpoch) {
    if (!controller || state?.derived?.runtimePhase === 'OFFLINE') return null;
    const native = state?.automationNative, cid = state?.character?.charId;
    if (cid !== undefined && Number(controller.charId) !== Number(cid)) return null;
    if (native && (epoch !== native.epoch ||
      (native.revision != null && Number(controller.revision) < Number(native.revision)))) return null;
    return controller;
  }
  function withAutomationController(state, controller, scope = state?.automationNative) {
    if (!currentAutomationController(state, controller, scope?.epoch)) return state;
    return {...state, ownership: controller, automationControllerEpoch: scope?.epoch};
  }
  function syncAutomationControls(state, {query, taskInProgress, message, rejected}) {
    const controller = currentAutomationController(state);
    const actions = controller?.actions, blockers = controller?.actionBlockers ?? {};
    const activeTask = taskInProgress(state?.derived);
    const offline = state?.derived?.runtimePhase === 'OFFLINE';
    query('#start').disabled = offline || (actions ? actions.startFarm !== true : activeTask || Boolean(state?.running));
    query('#stop').disabled = offline || (actions ? actions.stopFarm !== true : activeTask || !state?.running);
    query('#start').title = blockers.startFarm ? message(blockers.startFarm) : '';
    query('#stop').title = blockers.stopFarm ? message(blockers.stopFarm) : '';
    query('#automationNotice').textContent = rejected
      ? '連線名額已滿，稍後自動重試'
      : blockers.startFarm && !state?.running ? message(blockers.startFarm)
      : activeTask ? '目前正在執行任務，完成後會自動恢復掛機。' : '';
  }
  root.StateDelta = { automationReasonText, settleAutomationCommand, withAutomationController, syncAutomationControls, project, nativeSlot, nativeEquipment, pushedValueOmitted, withoutOmittedFields, logPositionLabel, retryAfterMs, StateEventSource, patchPartial, removePaths, createLabelHold, createDeltaClient, createStreamSession, createResubscriber, createConnectionLock, createFullWait, traceStatePush, createCommandBus, createCommandReplay, commandOutcome, outcomeRank, isSettled, COMMAND_OUTCOME_TEXT, commands: createCommandBus(), SUPPLY_LABEL };
})(globalThis);
