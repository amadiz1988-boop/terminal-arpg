// G8L-211: client logic for the pushed full/delta/resync stream (classic script,
// exposes globalThis.StateDelta). Pure of DOM so it is testable under node:vm.
(function (root) {
  const farmRunningPhases = new Set(['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'RETURN_TO_FARM']);
  const SUPPLY_LABEL = '補給中';

  // G8L-211 P-EQUIP: Native inventory slots and the worn list in the /api/state item shapes (the server read model imports the
  // same two functions). Native slot (persistent_agent_notify.hpp item_json): i index, id nameid, n amount, eq worn mask (always,
  // since Native #67); rf refine, at broken flag, b bound, c cards, o options only when non-zero. Absent means 0 and a slot
  // object replaces the whole slot, so every derived field is written on each slot.
  const equipSlotBits = [
    [1024, 'costumeHeadTop'], [2048, 'costumeHeadMid'], [4096, 'costumeHeadLow'], [8192, 'costumeGarment'],
    [256, 'headTop'], [512, 'headMid'], [1, 'headLow'], [2, 'rightHand'], [4, 'garment'], [8, 'accessoryRight'],
    [16, 'armor'], [32, 'leftHand'], [64, 'shoes'], [128, 'accessoryLeft'],
  ];
  const equipSlotOf = mask => equipSlotBits.find(([bit]) => (Number(mask) & bit) !== 0)?.[1] ?? 'unknown';
  // catalog: item facts {category, name, aegisName, equipTarget, slotCount, equipLocations} (dashboard inventoryItemFacts):
  // the server read model passes them; a pushed browser slot carries them itself (P-INVHYDRATE, the stream broker adds them).
  // equipTarget is the catalog equip mask, else the worn mask (as serverAgentInventoryItems).
  function nativeSlot(item, generation, catalog = item.category === undefined ? undefined : item) {
    const equipMask = Number(item.eq ?? 0);
    const out = {...item, inventoryIndex: item.i ?? item.inventoryIndex, itemId: item.id ?? item.itemId,
      amount: item.n ?? item.amount, inventoryGeneration: generation, equipped: equipMask !== 0, equipMask,
      refine: Number(item.rf ?? 0), cardIds: Array.isArray(item.c) ? item.c.map(Number) : []};
    if (catalog) Object.assign(out, {category: catalog.category, equipTarget: Number(catalog.equipTarget ?? equipMask),
      usable: catalog.category === 'consumable', equippable: catalog.category === 'equipment', mergeable: catalog.category === 'card'},
      Object.fromEntries(['name', 'aegisName', 'slotCount', 'equipLocations'].filter(key => catalog[key] !== undefined).map(key => [key, catalog[key]])));
    return out;
  }
  // Catalog facts of an item id seen in an /api/state body; a full's d:[] empties the bag, so later slots take them from here.
  const catalogKeys = ['category', 'name', 'aegisName', 'usable', 'equippable', 'mergeable', 'equipTarget', 'slots'];
  const itemCatalog = new Map();
  // G8L-211 P-INVHYDRATE: item facts pushed as `itemfacts` events (each id once per connection, ahead of the frame using it) = the catalog of a Native slot; capped like the server's record (oldest out).
  const ITEM_FACTS_CAP = 4096, itemFacts = new Map();
  function rememberItemFacts(items) {
    const ids = new Set(items.map(facts => Number(facts?.id)).filter(Number.isFinite));
    for (const facts of items) if (ids.has(Number(facts?.id)) && typeof facts.category === 'string') { itemFacts.delete(Number(facts.id)); itemFacts.set(Number(facts.id), facts); }
    for (const id of itemFacts.keys()) { if (itemFacts.size <= ITEM_FACTS_CAP) break; itemFacts.delete(id); }
    return ids;
  }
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

  // G8L-211 P-IR-0: the supply overlay of one frame (supplyCycle, supplyPhase), or undefined when the frame leaves it. The title bar
  // (project) and the server wing check apply it per frame in push order: a supply stage while the phase stays AUTO_FARM counts;
  // an AUTO_FARM/IDLE phase, or a full without supply, ends it.
  function supplyOverlay(f, full, previousCycle) {
    let out;
    if (f.supply !== undefined) out = {supplyCycle: f.supply == null ? null : {...previousCycle, ...f.supply},
      supplyPhase: f.supply?.phase ?? (['storageAuto', 'sellAuto', 'buyAuto', 'mapRoute'].includes(f.supply?.stage) ? 'SUPPLY' : null)};
    if (f.phase !== undefined && (f.phase === 'AUTO_FARM' || f.phase === 'IDLE' || (full && f.supply === undefined)))
      out = {supplyCycle: null, supplyPhase: null};
    return out;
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
    // An authoritative full or farm/idle transition clears an older dashboard supply overlay.
    const overlay = supplyOverlay(f, full, previous?.derived?.supplyCycle);
    if (overlay) Object.assign(derived, overlay);
    if (f.supply !== undefined) {
      if (f.supply?.item !== undefined) derived.supplyItemId = f.supply.item;
      if (f.supply?.amount !== undefined) derived.supplyItemAmount = f.supply.amount;
      if (f.phase === undefined && derived.supplyPhase && derived.supplyPhase !== 'IDLE') out.running = true;
    }
    if (f.phase !== undefined) {
      derived.runtimePhase = f.phase;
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
        const slot = nativeSlot(item, f.inv.gen, itemFacts.get(Number(item.id ?? item.itemId))), index = slot.inventoryIndex;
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
  // The `patch` event: only the /api/state fields that changed after a result wake. What Native pushes (position, HP/SP, zeny,
  // weight, phase, inventory, equipment) stays Native's; null when nothing is left. `del` names fields gone from the re-read body
  // ([key] or [character|derived, key]); they are carried as `removed` and deleted by the merge, minus whatever Native owns.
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
    const observeLive = (type, f) => root.StateDelta?.commands?.observe?.(cid, type, f); // W2-B: live fields for waitJoin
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
        // Item facts belong to item ids: no seq, no gap. Shown slots lacking them (re-sent after a dropped frame) get them now.
        if (type === 'itemfacts') {
          if (!Array.isArray(data.items)) return 'ignored';
          const ids = rememberItemFacts(data.items), shown = hot?.inventory;
          const bare = item => ids.has(Number(item.itemId)) && item.category === undefined;
          if (!shown?.some(bare)) return 'facts';
          const inventory = shown.map(item => bare(item) ? { ...item, ...nativeSlot(item, item.inventoryGeneration, itemFacts.get(Number(item.itemId))) } : item);
          const partial = { character: { charId: cid }, derived: { inventory }, inventory, partial: true };
          remember(partial); apply(partial, { type, seq: last }); return 'facts';
        }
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
        // RESERVED (Native #55 pending): `position` = {characterId,x,y,map,sentAt}, a Native position delta; TODO(#55): event name and
        // shape are a placeholder. Position freshness rules apply (acceptsPosition / positionAt): an older sample never moves it back.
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
  // Resubscribe after an explicit degrade (no Native full): the first reopen is immediate (0..firstMs jitter) only if the connection
  // stayed up for stableMs, else the backoff goes on where it was (never faster than the 1 s step): doubling base..cap plus 0..50% jitter,
  // visible tab only; a tab that went to the background starts afresh when it comes back. Retry-After is the floor of the wait (jitter
  // never past capMs). Never polls /api/state. reset() (a full arrived) does not forget the backoff (G8L-211 P0 F011: a server that
  // answers with a full and closes again must not be retried at the first step forever); only a connection that stayed up for stableMs
  // does, judged at the next drop, or hidden(). The first reset() after a drop (or closed()) is the connection coming back.
  function createResubscriber({ reopen, isVisible, random = Math.random, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, firstMs = 100, baseMs = 1000, capMs = 30_000, stableMs = 10_000 }) {
    let attempt = 0, timer = null, paused = false, retryAt = 0, down = false, upAt = -Infinity;
    const arm = () => {
      const jitter = random();
      const wait = attempt === 0 ? firstMs * jitter : baseMs * 2 ** (attempt - 1) * (1 + 0.5 * jitter);
      attempt += 1;
      const floor = Math.max(0, retryAt - now());
      // The cap applies to the wait including jitter (never above capMs); a Retry-After above the cap still holds.
      const delay = Math.max(Math.min(capMs, Math.round(wait)), floor && Math.max(floor, Math.min(capMs, Math.round(floor * (1 + 0.5 * jitter)))));
      timer = setTimer(() => { timer = null; if (!isVisible()) { paused = true; return; } reopen(); }, delay);
      return delay;
    };
    return {
      start(retryAfterMs = 0) {
        // The first drop since the connection came back: stable for stableMs -> a fresh immediate try; shorter -> the backoff goes on.
        if (!down) { down = true; attempt = now() - upAt >= stableMs ? 0 : Math.max(1, attempt); }
        retryAt = now() + Math.max(0, retryAfterMs);
        clearTimer(timer); timer = null; paused = false;
        if (!isVisible()) { paused = true; return 0; }
        return arm();
      },
      hidden() { attempt = 0; if (timer !== null) { clearTimer(timer); timer = null; paused = true; } },
      // The page closed (or has not yet opened) its stream itself, as a lock.lost() without start() (service pages).
      closed() { down = true; },
      visible() {
        if (!paused) return 0;
        paused = false; attempt = 0;
        return arm();
      },
      reset() { clearTimer(timer); timer = null; paused = false; retryAt = 0; if (down) { down = false; upAt = now(); } },
      retryRemaining: () => Math.max(0, retryAt - now()),
      waiting: () => timer !== null || paused,
    };
  }
  // The push stream dropped (error/close/degraded; a Native gone is not a drop): the screen is locked until a full arrives again, with the
  // 1-based reconnect attempt number for the lock text; no full within deadlineMs of the drop -> onTimeout() (login page).
  // `down`/`upAt` mirror createResubscriber, so the count knows whether the try after a drop is the uncounted immediate one.
  // G8L-211 P0 F012: fulls that keep coming and dropping again never reach the deadline, so an unstable period (a drop until a connection
  // stays up for stableMs) also ends after maxDrops drops (onTimeout). Counted: losing a connection that had come back (a full unlocked
  // it) while visible; a failed reconnect try is no new drop. No timer: judged at each drop.
  function createConnectionLock({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), deadlineMs = 30_000, stableMs = 10_000, maxDrops = 6, isVisible = () => true, onChange = () => {}, onTimeout = () => {} } = {}) {
    let locked = false, attempts = 0, timer = null, probing = false, expired = false, immediate = false, down = false, upAt = -Infinity, drops = 0, everUp = false;
    const arm = () => {
      clearTimer(timer);
      timer = setTimer(() => { timer = null; if (locked && isVisible()) { expired = true; onTimeout(); } }, deadlineMs);
    };
    const up = () => { if (down) { down = false; upAt = now(); } };
    return {
      lost() {
        if (expired) return false;
        const failedImmediate = immediate;
        const stable = !down && now() - upAt >= stableMs; // first drop since it came back: the next try is immediate only if it stayed up
        immediate = stable && isVisible(); down = true;
        if (stable) drops = 0;
        if (everUp && !locked && isVisible() && ++drops > maxDrops) { expired = true; clearTimer(timer); timer = null; onTimeout(); return false; }
        // Already locked: a reconnect attempt failed and the next one is being scheduled (attempt number N+1).
        if (locked) {
          if (probing) { probing = false; if (isVisible()) arm(); } // the try on returning to the foreground failed: the deadline restarts
          else if (failedImmediate) return false; // the immediate first retry after the drop failed (e.g. a restart): still attempt 1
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
        if (!expired) { up(); everUp = true; }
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
  // One active web connection per character: `token` names this window's connection (kept across reconnects, renewed by
  // takeOver()); once the server says `taken` the window stops streaming until the player presses 「在這裡繼續」.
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

  // Command results pushed on the state stream (`command` events); controllers wait here, never poll: wait() resolves with the first
  // row satisfying `until` (default terminal; an earlier row counts) or null at timeoutMs (one-shot timer; null: none). No reads.
  // W2-B (合約 v0.4 §1.1, §1.4, §9.1): only status + reasonCode classify (rule A1); the classification below is a copy of the logic in
  // dashboard/command-outcome.mjs (a classic script cannot import it; parity asserted by test-command-bus-rank), the code lists are shared.
  const TERMINAL_COMMAND = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']);
  // K4/K5 (W-RESULT-a): the UNCERTAIN / PROGRESS lists and every player sentence come from ONE generated table (reason-text.json + the pinned
  // Native reason-codes.json); the same table feeds dashboard/command-outcome.mjs. Never edit the block by hand.
  // BEGIN GENERATED reason-text (scripts/gen-reason-text.mjs; edit reason-text.json, never this block)
  const DATA = {"generic":"這次操作沒有完成，請稍後再試","progressText":"處理中，請稍候","outcome":{"CHECKING":"結果確認中","UNCERTAIN":"結果未定，勿重送","UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準"},"uncertain":["AGENT_QUARANTINED_RESULT_UNKNOWN","AUCTION_CONFIRM_FAILED","AUCTION_INTENT_UNKNOWN","AUCTION_RECEIPT_UNKNOWN","AUCTION_RESULT_UNKNOWN","AUCTION_SAVE_LIFECYCLE_LOST","AUCTION_SAVE_TIMEOUT","AUCTION_SESSION_DIVERGED","CARD_SYNTHESIS_RESULT_UNKNOWN","GACHA_RESULT_UNKNOWN","JOB_CHANGE_RESULT_UNKNOWN","MANUAL_TRAVEL_RESULT_UNKNOWN","MERCHANT_RESULT_UNKNOWN","REFINE_RESULT_UNKNOWN","RUNTIME_RESTARTED_RESULT_UNKNOWN","SERVICE_ENTRY_RESULT_UNKNOWN","STORAGE_ACCOUNT_CONFLICT","STORAGE_RESULT_UNKNOWN","WORLD_MAP_TELEPORT_RESULT_UNKNOWN"],"progress":["AUCTION_SAVE_PENDING","GACHA_EXECUTING","STORAGE_EXECUTING","STORAGE_SAVE_PENDING"],"chains":{"base":["base"],"any":["base","item","skill","farmRoute","serviceEntry","teleport","hubReturn","jobChange","cardSynthesis","kafra","worldTree","mail","supplyWeight"],"item":["item","base"],"skill":["base","skill"],"farmRoute":["farmRoute"],"worldMapRefusal":["farmRoute","base"],"huntButton":["farmRoute","base","teleport","serviceEntry"],"teleportBlocked":["farmRoute","teleport","serviceEntry"],"teleport":["teleport","serviceEntry"],"serviceEntry":["serviceEntry"],"hubReturn":["hubReturn"],"jobChange":["jobChange"],"cardSynthesis":["cardSynthesis"],"kafra":["kafra"],"worldTree":["worldTree"],"mail":["mail"],"supplyWeight":["supplyWeight"]},"text":{"nothing_to_stop":"目前沒有進行中的掛機。","ownership_conflict":"角色目前由其他控制來源持有","agent_not_owner":"角色目前由其他控制來源持有","active_client":"角色目前由其他控制來源持有","active_openkore":"角色目前由其他控制來源持有","already_owned":"角色目前由其他控制來源持有","stale_revision":"角色狀態剛更新，請再按一次","revision_conflict":"角色狀態剛更新，請再按一次","invalid_transition":"目前的狀態不能執行這個操作","quarantined":"角色暫時無法執行，請稍後再試","command_rejected":"已有指令正在執行，這次操作已拒絕","idempotency_conflict":"這次操作已送出，請稍候","ownership_not_found":"找不到角色的自動代理狀態，請重新整理頁面","farm_map_not_released":"此地圖尚未開放自動掛機","farm_map_not_farmable":"此地圖不能掛機","farm_target_unresolved":"請先選擇掛機地圖","farm_route_unavailable":"目前無法自動前往此掛機地圖","farm_activation_settling":"掛機正在切換，請稍候","farm_relocation_in_progress":"角色正在進行其他傳送，請等目前傳送結束後再重試。","task_already_active":"角色已在掛機中或正在進行其他動作","agent_quarantined":"角色暫時無法執行，請稍後再試","not_resident":"角色目前不在線上，請稍後再試","WORLD_MAP_TELEPORT_COOLDOWN":"傳送冷卻中，請稍候幾秒再重試。","WORLD_MAP_BUSY":"角色正在進行其他傳送或行動，請等目前動作結束後再重試。","WORLD_MAP_DESTINATION_UNAVAILABLE":"這個地點目前無法前往","SERVER_AGENT_REQUIRED":"角色自主尚未接管此角色，無法傳送","LEVEL_TOO_LOW":"等級不足，無法前往這個地圖","INSUFFICIENT_ZENY":"Zeny 不足，無法支付傳送費","PLAYER_STATE_UNAVAILABLE":"角色狀態暫時無法確認，請稍後再試","ALREADY_ON_TARGET_MAP":"角色已經在這個地圖","FARM_MAP_NOT_ELIGIBLE":"此地圖目前不能掛機","MANUAL_TRAVEL_STOP_UNCONFIRMED":"掛機尚未確認停止，請稍後再試","MANUAL_TRAVEL_SETTLEMENT_TIMEOUT":"傳送尚未確認完成，請稍後確認角色位置","agent_position_unavailable":"角色位置暫時無法確認，請稍後再試","SERVER_AGENT_IDLE_REQUIRED":"請等角色停止目前的行動後再試","SAVED_TOWN_REQUIRES_PRESENCE":"角色需要在該城鎮才能設為儲存據點","HUB_SAVE_REQUIRED":"儲存據點只能設在世界樹","LEGACY_OPENKORE_MIGRATION_REQUIRED":"此角色尚未切換到伺服器代理，暫時無法操作","character_required":"請先選擇角色","invalid_command_id":"這次操作的識別碼無效，請重新整理頁面後再試","SERVICE_ENTRY_INTENT_INVALID":"服務請求內容無效，請重新整理頁面後再重試。","SERVICE_ENTRY_ADMISSION_UNAVAILABLE":"服務入口暫時無法使用，請稍後再試","KAFRA_INTENT_INVALID":"倉庫操作內容有誤，請重新選擇物品","KAFRA_SELECTION_STALE":"資料已更新，請重新選擇物品","KAFRA_SCHEMA_UNAVAILABLE":"倉庫服務尚未開放","KAFRA_READBACK_STALE":"正在等待最新背包與倉庫資料","MERCHANT_SELECTION_STALE":"商店或背包內容已變更，請重新選擇","MERCHANT_CATALOG_UNAVAILABLE":"商店資料暫時無法使用，請稍後再試","MERCHANT_SCHEMA_UNAVAILABLE":"商店服務尚未開放","MERCHANT_CATALOG_INVALID":"商店資料暫時無法使用，請稍後再試","REFINE_SELECTION_STALE":"資料已更新，請重新選擇要精煉的裝備","CARD_SYNTHESIS_SELECTION_STALE":"資料已更新，請重新選擇","JOB_CHANGE_INTENT_INVALID":"轉職內容有誤，職業沒有變更","rollout_disabled":"系統自動任務尚未開放給測試帳號","rollout_not_allowlisted":"此角色尚未開放自動任務","rollout_schema_unavailable":"自動任務開放設定尚未就緒","rollout_identity_invalid":"角色識別資料無效，無法啟動自動任務","WORLD_MAP_STATUS_SYNCING":"角色狀態正在更新，請稍後再按一次","WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE":"這個地圖的補給落點尚未開放，暫時無法前往","MANUAL_TRAVEL_RESULT_UNKNOWN":"傳送沒有完成；掛機是否已停止尚未確認，請確認角色狀態後再試","MANUAL_TRAVEL_STOPPED_ONLY":"已停止目前的行動，傳送尚未送出，請再按一次傳送。","INVENTORY_INDEX_UNAVAILABLE":"背包資料尚未就緒，請稍後再試","SUPPLY_IN_PROGRESS":"補給中，完成後再操作","invalid_request_id":"這次操作的識別碼無效，請重新整理頁面後再試","farm_intent_cancelled":"這次傳送已被取消，請重新選擇","farm_arrival_not_confirmed":"尚未確認角色已抵達，請稍後再試","farm_activation_invalid":"掛機設定有誤，請重新選擇掛機地圖","OPENKORE_HANDOFF_RETIRED":"這個操作已不再提供","invalid_stat":"能力值設定無效，請重新操作","invalid_skill":"技能無效，請重新選擇","invalid_item_identity":"道具資料已更新，請重新選擇","invalid_payload":"操作內容有誤，請重新整理頁面後再試","GACHA_INVENTORY_STALE":"背包內容已更新，請重新確認後再試","GACHA_MACHINE_INVALID":"扭蛋機無效，請重新選擇","GACHA_COUNT_INVALID":"抽取次數無效，請重新選擇","GACHA_POOL_VERSION_INVALID":"獎池已更新，請重新整理頁面","GACHA_PAYLOAD_INVALID":"轉蛋內容有誤，請重新選擇","GACHA_DISABLED":"轉蛋目前未開放","GACHA_WORLD_TREE_REQUIRED":"請先回到世界樹再使用轉蛋","GACHA_NATIVE_CONTRACT_PENDING":"轉蛋功能尚未就緒，請稍後再試","GACHA_CHARACTER_UNAVAILABLE":"找不到角色資料，暫時無法使用轉蛋","GACHA_COSTUME_LOCKED":"服飾尚未解鎖","GACHA_INSUFFICIENT_CURRENCY":"轉蛋代幣不足","GACHA_COINS_REQUIRED":"需要轉蛋代幣才能抽取","GACHA_POLICY_PENDING":"轉蛋規則尚未開放，請稍後再試","PLAYER_COMMAND_RATE_LIMITED":"操作太快，這次沒有送出","ITEM_ACTION_ADMISSION_CAPACITY":"目前操作的人太多，這次沒有送出，請稍後再試","AUCTION_REQUEST_INVALID":"拍賣操作內容有誤，請重新選擇","AUCTION_IDENTITY_INVALID":"拍賣物品資料已更新，請重新選擇","MAIL_CLAIM_SELECTION_INVALID":"領取的信件選擇有誤，請重新選擇","AUCTION_FIELD_INVALID":"拍賣欄位內容無效，請重新輸入","emergency_disabled":"自動任務目前暫停開放","eden_course_a_disabled":"這個自動任務目前未開放","UNKNOWN_COMBAT_PROFILE":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_EXECUTOR_UNAVAILABLE":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_ATTACK_MODE_UNSUPPORTED":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_WEAPON_POLICY_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","FARM_FLY_WING_POLICY_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","ATTACK_DISTANCE_CONTRACT_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_SKILL_ONLY_REQUIRES_SKILL":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_HYBRID_REQUIRES_BOTH":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_NO_ATTACK_METHOD":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","HP_POTION_REQUIRES_SURVIVAL":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","ATTACK_SKILL_SLOTS_REQUIRE_SKILL_ENABLED":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","SELF_RECOVERY_SKILLS_REQUIRE_SURVIVAL":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","AUCTION_PAYLOAD_INVALID":"拍賣操作內容有誤，請重新選擇","AUCTION_RESTART_INTERRUPTED":"伺服器重新啟動，拍賣操作已中斷，請重新確認後再試","AUCTION_RESTART_VOIDED":"伺服器重新啟動，這次拍賣操作已作廢，請重新操作","AUTO_FARM_START_CONFIRM_FAILED":"掛機沒有成功開始，請稍後再試","FARM_START_SUPERSEDED_BY_STOP":"掛機啟動已被停止指令取代","GACHA_CHAR_TIMEOUT":"轉蛋沒有完成，請稍後再試","INVALID_MAP_SWITCH_INTENT":"地圖切換內容無效，請重新選擇","NAVIGATION_START_CONFIRM_FAILED":"前往目的地沒有成功開始，請稍後再試","OWNERSHIP_RELEASE":"角色控制權已釋放，這次操作已取消","SERVICE_CANCELLED":"服務操作已取消","SERVICE_CANCEL_COMMAND_UPDATE_FAILED":"服務取消沒有完成，請稍後再試","SERVICE_COMPLETE_CAS_FAILED":"服務狀態保存失敗，請稍後重新核對","SERVICE_NPC_NOT_FOUND":"找不到服務 NPC，請稍後再試","SERVICE_RESTART_AMBIGUOUS":"伺服器重新啟動，服務結果無法確認，請重新核對","SERVICE_START_INVALID":"服務無法開始，請重新開啟服務","SUPPLY_POLICY_PERSIST_FAILED":"補給規則保存失敗，請稍後再試","quarantine_recovery_cancelled":"角色復原流程已取消，請稍後再試","FARM_ARRIVAL_ACTIVATION_FAILED":"抵達後掛機沒有成功開始，請稍後再試","FARM_ARRIVAL_EXPIRED":"抵達已逾時，掛機沒有開始，請重新操作","FARM_ARRIVAL_LIFECYCLE_CHANGED":"角色狀態已改變，掛機沒有開始，請重新操作","FARM_ARRIVAL_STATE_CONFIRM_FAILED":"抵達後狀態保存失敗，掛機沒有開始，請稍後再試","FARM_RETURN_CLOCK_UNAVAILABLE":"暫時無法確認時間，這次沒有傳送，請稍後再試","FARM_RETURN_COOLDOWN_STORAGE_UNAVAILABLE":"傳送冷卻無法記錄，這次沒有傳送，請稍後再試","FARM_RETURN_DESTINATION_UNAVAILABLE":"返回的地點目前無法使用，請稍後再試","FARM_RETURN_FUNDS_BLOCKED":"Zeny 不足，無法返回掛機地圖","FARM_RETURN_LIMIT":"返回次數已達上限，請稍後再試","FARM_RETURN_MOVED":"角色已移動，返回已取消","FARM_RETURN_SAFE_LANDING_UNAVAILABLE":"返回的地點附近找不到可安全落腳的位置，請稍後再試","FARM_RETURN_TELEPORT_REJECTED":"返回傳送被拒絕，請稍後再試"},"scopes":{"item":{"slot_conflict":"這個部位已穿著其他裝備，請先卸下原本的裝備","class_restricted":"目前的職業不能穿這件裝備","not_equippable":"這個道具目前無法穿上","already_equipped":"這件裝備已經穿在身上","not_equipped":"這件裝備目前沒有穿著","invalid_item":"找不到這個道具，背包可能已變動","item_not_found":"找不到這個道具，背包可能已變動","stale_inventory":"背包剛更新，請再操作一次","STALE_INVENTORY_GENERATION":"背包剛更新，請再操作一次","item_not_usable":"角色目前無法使用這個道具","card_not_card":"選擇的道具不是卡片","target_not_cardable":"這件裝備沒有可插卡的孔","target_not_identified":"裝備尚未鑑定，不能插卡","target_equipped":"裝備穿著中，請先卸下再插卡","no_free_card_slot":"這件裝備的卡片孔已滿","card_incompatible":"這張卡片不能插在這件裝備上","native_rejected":"伺服器拒絕了這次道具操作"},"skill":{"insufficient_skill_points":"技能點數不足","insufficient_points":"技能點數不足","skill_max_level":"這個技能已達等級上限","skill_cap_reached":"這個技能已達等級上限","skill_not_available":"目前無法學習這個技能","skill_prerequisite_not_met":"尚未符合技能學習條件"},"farmRoute":{"farm_route_unavailable":"目前無法自動前往此掛機地圖","farm_target_invalid":"目前無法自動前往此掛機地圖","hub_unreachable":"目前無法自動前往此掛機地圖","route_unavailable":"目前無法自動前往此掛機地圖","no_direct_route":"目前無法自動前往此掛機地圖","route_unrepresentable":"目前無法自動前往此掛機地圖","service_destination_unavailable":"目前無法自動前往此掛機地圖","post_service_route_unreachable":"目前無法自動前往此掛機地圖","SUPPLY_REQUIRED":"角色需要先完成補給，所選掛機地圖已保留","SUPPLY_PREFLIGHT_UNAVAILABLE":"補給狀態暫時無法確認，所選掛機地圖已保留","SUPPLY_HOME_REQUIRED":"請先設定有效的儲存主城；所選掛機地圖已保留","SUPPLY_SERVICE_UNAVAILABLE":"城內服務暫時無法使用；所選掛機地圖已保留","SUPPLY_POLICY_UNAVAILABLE":"補給規則暫時無法確認；所選掛機地圖已保留","SUPPLY_NOT_REQUIRED":"補給需求已解除；正在重新確認切圖","farm_map_not_released":"此地圖尚未開放自動掛機","ATTACK_SKILL_CONDITION_UNSUPPORTED":"攻擊技能設定含掛機不支援的條件（例如「對自身施放」），請到技能設定調整後再試","farm_relocation_in_progress":"上一次傳送仍在處理中，請稍候再試"},"serviceEntry":{"SERVICE_ENTRY_COMBAT_RESTRICTED":"決鬥或 PK 狀態中無法進入服務。","SERVICE_ENTRY_DUEL_RESTRICTED":"角色正在決鬥中，無法前往服務。請先結束或離開決鬥後再重試。","SERVICE_ENTRY_PK_RESTRICTED":"角色處於 PK 狀態，無法前往服務。請等 PK 狀態解除後再重試。","SERVICE_ENTRY_ACTIVITY_BUSY":"角色正在執行其他行動（任務、對話、移動、補給或其他服務），請等目前行動結束後再重試。","SERVICE_ENTRY_SCHEMA_UNAVAILABLE":"服務資料尚未就緒，請稍後再重試。","SERVICE_ENTRY_NPC_UNAVAILABLE":"服務 NPC 目前無法使用，請稍後再重試。","SERVICE_ENTRY_COOLDOWN":"前往服務的冷卻時間尚未結束，請稍候幾秒再重試。","SERVICE_ENTRY_REQUEST_TOO_EARLY":"前往服務的請求過於頻繁，請稍候幾秒再重試。","invalid_payload":"服務請求內容無效，請重新整理頁面後再重試。","invalid_transition":"角色目前的狀態無法前往服務，請先停止自動行動後再重試。","storage_error":"伺服器暫時無法保存角色狀態，請稍後再重試。","not_found":"找不到角色的自動代理狀態，請重新整理頁面後再重試。","stale_revision":"角色狀態已更新，請重新整理後再重試。","ownership_conflict":"角色目前由其他控制端操作，無法前往服務。","already_owned":"角色目前由其他控制端操作，無法前往服務。","active_client":"角色目前在遊戲客戶端登入中，無法由網頁前往服務。","active_openkore":"角色目前由舊版自動程式控制，無法前往服務。","agent_not_owner":"角色自主尚未接管此角色，請先確認角色自主狀態。","SERVICE_CHARACTER_DEAD":"角色已死亡，請先復活後再前往服務。","SERVICE_ENTRY_ORIGIN_CHANGED":"角色在出發前已移動到其他地圖，請重新開啟服務。","SERVICE_ENTRY_ARRIVAL_UNCONFIRMED":"無法確認角色已抵達服務位置，請重試核對。","SERVICE_ENTRY_FALLBACK_UNAVAILABLE":"目前所在地圖無法傳送到服務處，請移動到一般城鎮或野外後再重試。","SERVICE_ENTRY_MAP_RESTRICTED":"目前所在地圖（攻城、對戰或副本）禁止傳送到服務處。","SERVICE_ENTRY_TELEPORT_RESTRICTED":"目前所在地圖或角色狀態禁止傳送，請移動到其他地圖後再重試。","SERVICE_ENTRY_NO_LEGAL_CELL":"服務處附近沒有可站立的位置，請稍後再重試。","SERVICE_ENTRY_TELEPORT_REJECTED":"傳送到服務處被拒絕，請稍後再重試。","SERVICE_ENTRY_STATE_INVALID":"服務流程狀態異常，請重新開啟服務。","SERVICE_ENTRY_RESTART_INTERRUPTED":"伺服器重新啟動中斷了前往服務的流程，請重新開啟服務。","SERVICE_ENTRY_RESULT_UNKNOWN":"前往服務的結果無法確認，角色已暫停保護，請稍後重新核對。","SERVICE_TIMEOUT":"前往服務逾時，請重試。","SERVICE_STUCK":"角色在前往服務途中受阻，請重試。","SERVICE_UNREACHABLE":"找不到前往服務處的路徑，請重試。","SERVICE_EXECUTING_CAS_FAILED":"服務流程狀態保存失敗，角色已暫停保護，請稍後重新核對。","SERVICE_LIFECYCLE_INVALID":"角色已離線或控制權變更，前往服務已中止。","SERVICE_FAILURE_STATE_CAS_FAILED":"服務失敗狀態保存失敗，角色已暫停保護，請稍後重新核對。","SERVICE_ENTRY_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","SERVICE_ENTRY_CONFIRM_FAILED":"前往服務未完成，角色位置以地圖為準。","AGENT_QUARANTINED_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","RUNTIME_RESTARTED_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","AGENT_QUARANTINED_RESULT_UNKNOWN":"結果未定，勿重送","RUNTIME_RESTARTED_RESULT_UNKNOWN":"結果未定，勿重送","SERVICE_ENTRY_INTENT_INVALID":"服務請求內容無效，請重新整理頁面後再重試。","SERVICE_ENTRY_BUSY":"前一次前往服務仍在處理中，請稍候再重試。","SERVICE_ENTRY_RATE_LIMIT":"前往服務的請求過於頻繁，請稍候幾秒再重試。","SERVICE_ENTRY_CAPACITY":"服務入口目前人數較多，請稍後再重試。","SERVICE_ENTRY_ADMISSION_UNAVAILABLE":"服務入口暫時無法使用，請稍後再重試。","idempotency_conflict":"同一請求內容不一致，請重新整理頁面後再重試。","login_required":"登入已失效，請重新登入。","ownership_not_found":"找不到角色的自動代理狀態，請重新整理頁面後再重試。","command_not_found":"找不到這次前往服務的請求紀錄，請重試。","SERVICE_ENTRY_REJECTED":"伺服器拒絕前往服務，請重試。","SERVICE_ENTRY_WAIT_TIMEOUT":"等待伺服器確認逾時，請重試核對。","SERVICE_CHARACTER_UNAVAILABLE":"目前沒有可用的角色，請先選擇角色。","SERVICE_IDENTITY_WAIT_TIMEOUT":"角色資料載入逾時，請重試。","SERVICE_PREVIOUS_ENTRY_PENDING":"前一次服務仍在核對，請返回該服務重試。","SERVICE_PREVIOUS_FAILURE_UNRESOLVED":"前一次服務失敗的狀態尚未解除，請稍候再重試。","SERVICE_PRESENTATION_INVALID":"服務畫面紀錄無效，請重新整理頁面後再重試。","SERVICE_OWNER_UNAVAILABLE":"角色自主尚未接管此角色，請先確認角色自主狀態。","SERVICE_CONTROLLER_UNAVAILABLE":"角色即時狀態尚未就緒，請重試。","SERVICE_ANIMATION_INCOMPLETE":"傳送動畫未能完整播放，請重試播放；角色狀態將重新核對。","SERVICE_RECEIPT_MISMATCH":"伺服器回應與這次請求不符，請重試核對。","SERVICE_STATUS_UNKNOWN":"伺服器回應狀態無法辨識，請重試核對。","SERVICE_CONTEXT_UNAVAILABLE":"服務畫面尚未就緒，請重新整理頁面。","SERVICE_SURFACE_UNAVAILABLE":"服務畫面尚未就緒，請重試。","SERVICE_SNAPSHOT_PENDING":"服務資料同步中，請按重試。","COMMAND_UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準","WORLD_TREE_TELEPORT_BUSY":"另一個世界樹傳送正在進行，請等目前傳送結束後再重試。","SUPPLY_IN_PROGRESS":"伺服器尚未能中斷補給，請稍後再重試。","WORLD_MAP_TELEPORT_PREPARE_REFUSED":"傳送準備時角色狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PREPARE_LOST":"傳送準備途中被中斷，沒有傳送，也沒有扣費，請重新操作。","WORLD_MAP_TELEPORT_PREPARE_NOT_SENT":"傳送沒有送出（伺服器連線中斷），沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT":"傳送前角色狀態或位置已改變，沒有傳送，也沒有扣費，請重新操作。","WORLD_MAP_TELEPORT_AUTHORITY_CHANGED":"傳送前角色的控制狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED":"目的地無法落腳或 Zeny 不足，沒有傳送，也沒有扣費。","WORLD_MAP_TELEPORT_REJECTED":"傳送失敗，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_STORAGE_NOT_ADMITTED":"傳送資料尚未就緒，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE":"傳送冷卻無法記錄，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_DESTINATION_UNAVAILABLE":"目的地目前無法傳送，請改選其他地點或稍後再試。","WORLD_MAP_SAFE_LANDING_UNAVAILABLE":"目的地附近找不到可安全落腳的位置，沒有傳送，請稍後再試。","INSUFFICIENT_ZENY":"Zeny 不足，沒有傳送，也沒有扣費。","FARM_INTENT_INVALID":"掛機設定無效，沒有傳送，請重新設定後再試。","ACCOUNT_AUTOMATION_LIMIT":"這個帳號同時掛機的角色數已達上限，請先讓其他角色停止後再試。","STALE":"角色狀態已更新，請重新整理後再重試。","SUPPLY_INTENT_PERSIST_FAILED":"補給設定保存失敗，沒有傳送，請稍後再試。"},"teleport":{"invalid_transition":"角色目前正在進行其他行動（任務、對話、移動或自動行動），無法傳送，請等目前行動結束後再重試。","ownership_conflict":"角色目前由其他控制端操作，無法傳送。","already_owned":"角色目前由其他控制端操作，無法傳送。","active_client":"角色目前在遊戲客戶端登入中，無法由網頁傳送。","active_openkore":"角色目前由舊版自動程式控制，無法傳送。","agent_not_owner":"角色自主尚未接管此角色，請先確認角色自主狀態後再傳送。","RUNTIME_RESTARTED_RESULT_UNKNOWN":"伺服器重新啟動，傳送結果未定，目前無法確認：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。","WORLD_MAP_TELEPORT_RESULT_UNKNOWN":"伺服器連線中斷，傳送結果確認中：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。"},"hubReturn":{"ARRIVED":"已回到世界樹","SUPERSEDED":"已由較新的操作接手傳送","ALREADY_ON_HUB":"角色已在世界樹","TRAVELING":"正在傳送到世界樹…","HUB_RETURN_TIMEOUT":"伺服器尚未確認抵達世界樹，請稍後手動重試。","HUB_RETURN_BUSY":"正在傳送到世界樹，請稍候。","WORLD_TREE_TELEPORT_BUSY":"另一個世界樹傳送正在進行，請等目前傳送結束後再重試。","SERVER_AGENT_REQUIRED":"角色自主尚未接管此角色，無法回到世界樹。","farm_relocation_in_progress":"角色正在進行其他傳送，請等目前傳送結束後再重試。","WORLD_MAP_BUSY":"角色正在進行其他傳送或行動，請等目前動作結束後再重試。","WORLD_MAP_TELEPORT_COOLDOWN":"傳送冷卻中，請稍候幾秒再重試。","WORLD_MAP_TELEPORT_REJECTED":"傳送被伺服器拒絕，請稍後再重試。","COMMAND_UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準","SUPPLY_IN_PROGRESS":"伺服器尚未能中斷補給，請稍後再重試。","invalid_transition":"角色目前的行動無法中斷，請稍候再重試。","PLAYER_STATE_UNAVAILABLE":"角色狀態尚未就緒，請稍後再重試。"},"jobChange":{"JOB_CHANGE_SKILL_POINTS_UNSPENT":"請先使用剩餘技能點數，再進行轉職","JOB_CHANGE_BASE_LEVEL_REQUIRED":"Base Lv 未達轉職等級","JOB_CHANGE_JOB_LEVEL_REQUIRED":"Job Lv 未達轉職等級","JOB_CHANGE_CURRENT_JOB_CHANGED":"角色職業已變更，請重新開啟轉職服務","JOB_CHANGE_BRANCH_INVALID":"目前職業不能轉為此職業","JOB_CHANGE_SELECTION_STALE":"資料已更新，請重新開啟轉職服務","JOB_CHANGE_SERVICE_UNAVAILABLE":"轉職服務目前無法使用","JOB_CHANGE_RULES_UNCONFIRMED":"轉職服務尚未開放","JOB_CHANGE_READBACK_UNAVAILABLE":"角色資料同步中，請稍後再試"},"cardSynthesis":{"ZENY_INSUFFICIENT":"Zeny 不足","INVENTORY_FULL":"背包沒有空格","WEIGHT_LIMIT":"負重不足","CARD_SYNTHESIS_INPUT_BOUND":"含綁定卡片","CARD_SYNTHESIS_INPUT_RENTAL":"含租賃卡片","CARD_SYNTHESIS_CROSS_POOL":"含其他卡池的卡片","CARD_SYNTHESIS_INPUT_UNTRADEABLE":"含交易限制的卡片","CARD_SYNTHESIS_CARD_NOT_OPEN":"含未開放合成的卡片","CARD_SYNTHESIS_INPUT_COUNT_INVALID":"卡片數量不符","STALE_INVENTORY_GENERATION":"背包已變動，請重新選擇","CARD_SYNTHESIS_SELECTION_STALE":"資料已更新，請重新選擇","CARD_SYNTHESIS_IDENTITY_UNAVAILABLE":"道具資料不足，暫不可合成","CARD_SYNTHESIS_INPUT_INELIGIBLE":"此卡不可作為材料","CARD_SYNTHESIS_BATCH_INVALID":"合成次數不符"},"kafra":{"KAFRA_SELECTION_STALE":"資料已更新，請重新選擇物品","stale_revision":"角色狀態已更新，請重新選擇","STALE_INVENTORY_GENERATION":"背包已更新，請重新選擇物品","STALE_STORAGE_GENERATION":"倉庫已更新，請重新選擇物品","STORAGE_ADMISSION_REJECTED":"伺服器拒絕存入，請確認物品限制與倉庫容量","INVENTORY_CAPACITY_REJECTED":"伺服器拒絕領出，請確認背包空間與負重","OVERWEIGHT":"負重超過限制，無法領出","INVENTORY_FULL":"背包空間不足","STORAGE_FULL":"倉庫空間不足","KAFRA_SCHEMA_UNAVAILABLE":"倉庫服務尚未開放","KAFRA_READBACK_STALE":"正在等待最新背包與倉庫資料","KAFRA_OWNER_UNAVAILABLE":"角色目前無法使用倉庫","KAFRA_SERVICE_UNAVAILABLE":"目前無法進行倉庫交易"},"worldTree":{"ZENY_INSUFFICIENT":"Zeny 不足","INVENTORY_FULL":"背包沒有空格","WEIGHT_LIMIT":"負重不足","ITEM_INSUFFICIENT":"所需物品不足","STALE_INVENTORY_GENERATION":"背包已變動，請重新選擇","SERVICE_SELECTION_STALE":"資料已更新，請重新選擇","SERVICE_FEE_PENDING":"此服務費用尚未設定，暫不開放","SERVICE_NOT_OPEN":"此服務目前未開放","SERVICE_NOT_AT_NPC":"請先前往服務 NPC","SERVICE_RESULT_UNKNOWN":"伺服器結果待核對","SERVICE_PENDING_ELSEWHERE":"另一個視窗的請求仍在核對，請在原視窗查看結果","ITEM_EXCHANGE_PARAMS_INVALID":"兌換設定無效"},"mail":{"LOADING":"正在讀取信件…","READ_TIMEOUT":"讀取逾時，請按「重新整理」手動再讀一次。","READ_CANCELLED":"已停止讀取。","EMPTY":"信箱是空的","MAIL_TEXT_PENDING":"上次寄信結果待確認，請重新開啟寫信以確認同一封信。","AUCTION_COMMAND_PENDING":"上一筆附件領取仍待確認，請稍後重新整理。","AUCTION_READ_MODEL_STALE":"角色資料尚未同步，請重新整理。","AUCTION_WORLD_TREE_REQUIRED":"領取附件需位於世界樹，請先回到世界樹並停止掛機。","AUCTION_UNAVAILABLE":"信箱服務尚未就緒，請稍後重新整理。","MAIL_PROTECTED_OR_MISSING":"信件尚有未領附件或已不存在。","MAIL_ATTACHMENT_LIMIT":"每次最多 20 個附件。","login_required":"請先登入角色。"},"supplyWeight":{"CONFIG_REVISION_CONFLICT":"設定已在其他地方更新，已載入最新版本並保留你的修改，請再按一次儲存","SUPPLY_WEIGHT_SUM_EXCEEDED":"藥水百分比加身上物品必須低於回城負重，請調低後再儲存","SUPPLY_WEIGHT_INVALID":"藥水百分比格式有誤（範圍、小數位數、重複或不支援的藥水）","CONFIG_EXECUTOR_UNAVAILABLE":"伺服器尚未支援百分比補給，設定未啟用","SUPPLY_WEIGHT_NATIVE_UNAVAILABLE":"遊戲伺服器尚未支援百分比補給，為避免改用瓶數採購已拒絕儲存","SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE":"無法取得角色負重或藥水重量，舊的瓶數設定維持原狀"}}};
  const ReasonText = (() => {
    const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const clean = (code) => String(code ?? '').trim();
    const table = (scope) => (scope === 'base' ? DATA.text : DATA.scopes[scope]);
    const chainOf = (chain) => (Array.isArray(chain) ? chain : DATA.chains[chain ?? 'any'] ?? [chain]);
    const UNCERTAIN = Object.freeze(new Set(DATA.uncertain)), PROGRESS = Object.freeze(new Set(DATA.progress));
    // The sentence of a code for one screen (a chain of scopes, first hit wins), undefined when no screen words it.
    function known(code, chain) {
      const key = clean(code);
      for (const name of chainOf(chain)) { const t = table(name); if (t && has(t, key)) return t[key]; }
      return undefined;
    }
    // Always a sentence: the wording, else the kind's line (uncertain / in progress), else the generic line. Never the code.
    function text(code, chain) {
      const hit = known(code, chain);
      if (hit !== undefined) return hit;
      const key = clean(code);
      return UNCERTAIN.has(key) ? DATA.outcome.UNCERTAIN : PROGRESS.has(key) ? DATA.progressText : DATA.generic;
    }
    // A reason of any origin, ready to show: the wording, else prose that is already Chinese, else the fallback. Never a code; empty stays empty.
    function display(value, chain, fallback = DATA.generic) {
      const hit = known(value, chain);
      if (hit !== undefined) return hit;
      const raw = clean(value);
      return !raw ? '' : /[\u4e00-\u9fff]/.test(raw) ? raw : fallback;
    }
    return Object.freeze({
      GENERIC: DATA.generic, OUTCOME_TEXT: Object.freeze({ ...DATA.outcome }), PROGRESS_TEXT: DATA.progressText, UNCERTAIN, PROGRESS,
      known, text, display, scope: (name) => Object.freeze({ ...table(name) }), chains: Object.freeze({ ...DATA.chains }),
      codeLike: (value) => /^[A-Za-z0-9_.:-]+$/.test(clean(value)),
    });
  })();
  root.ReasonText = ReasonText;
  // END GENERATED reason-text
  const UNCERTAIN_REASONS = ReasonText.UNCERTAIN, PROGRESS_REASONS = ReasonText.PROGRESS;
  function commandOutcome(command) {
    const status = command?.status, reason = command?.reasonCode || null;
    if (status === 'CONFIRMED' || status === 'REJECTED') return status;
    if (status === 'CANCELLED' || status === 'FAILED') return UNCERTAIN_REASONS.has(reason) ? 'UNKNOWN_CLOSED' : 'REJECTED';
    return status === 'ACCEPTED' && UNCERTAIN_REASONS.has(reason) ? 'UNCERTAIN' : 'PENDING';
  }
  const outcomeRank = (outcome) => (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome) ? 2 : outcome === 'UNCERTAIN' ? 1 : 0);
  const rankOf = (command) => outcomeRank(commandOutcome(command));
  const isSettled = (command) => commandOutcome(command) !== 'PENDING';
  // B6 rank PENDING(0) < UNCERTAIN(1) < terminal(2). LIVE_FIELDS: Native live fields (`f`) a join may read; full replaces, delta merges.
  const LIVE_FIELDS = ['map', 'mode', 'phase', 'rev', 'owner', 'own', 'resident'];
  // K1 (W-RESULT-a): a terminal row is accepted once; a later terminal row that differs is dropped, counted and handed to onConflict
  // (both sources can answer in `both` mode). The log of dropped rows keeps the newest CONFLICT_LOG_MAX; onConflict(listener) is the hook.
  const CONFLICT_LOG_MAX = 32;
  function createCommandBus({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), keep = 64, keepMs = 10 * 60_000 } = {}) {
    const waiters = new Map(), seen = new Map(), live = new Map(), joins = new Set(), watched = new Map();
    let conflictCount = 0, conflictListener = null; const conflictLog = [];
    const character = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
    const seenKey = (id, charId) => `${id}|${character(charId)}`;
    const seenEntry = (id, charId = watched.get(id)?.charId) => character(charId)
      ? seen.get(seenKey(id, charId)) ?? seen.get(seenKey(id, null))
      : [...seen.values()].reverse().find((entry) => entry.id === id);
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
    const evaluate = (filter, command) => { for (const join of [...joins]) if (filter(join)) join.check(command); };
    return {
      isTerminal, isSettled, outcome: commandOutcome,
      // B5: a row is used as sent. B6: a lower rank is ignored. B2: a repeat notifies nobody; a later copy with a receipt is kept.
      deliver(data) {
        const command = data?.command ? { ...data.command } : null, id = String(command?.commandId ?? '');
        if (!id || !command) return false;
        const expectedChar = character(watched.get(id)?.charId), actualChar = character(command.charId);
        if (expectedChar && actualChar && expectedChar !== actualChar) {
          // Joins may explicitly close a malformed receipt; never retain it as this character's state.
          evaluate((join) => join.id === id, command);
          return false;
        }
        // An unobserved foreign row cannot poison this character's rank or cached terminal.
        const key = seenKey(id, command.charId), prior = seen.get(key)?.command;
        if (prior && rankOf(command) < rankOf(prior)) return false;
        // The stage of an accept receipt (ACCEPTED + stage) is part of the key of a non-terminal row; a terminal row is keyed by status + reason.
        if (prior && prior.status === command.status && (prior.reasonCode ?? null) === (command.reasonCode ?? null) &&
          (rankOf(command) === 2 || (prior.stage ?? null) === (command.stage ?? null))) {
          if (!prior.receipt && command.receipt) seen.get(key).command = command;
          return false;
        }
        if (prior && rankOf(prior) === 2) { // K1: the first terminal wins; terminal against a different terminal is a conflict
          const entry = { commandId: id, charId: character(command.charId) || null, action: command.action ?? prior.action ?? null,
            first: { status: prior.status, reasonCode: prior.reasonCode ?? null }, second: { status: command.status, reasonCode: command.reasonCode ?? null } };
          conflictCount += 1; conflictLog.push(entry); if (conflictLog.length > CONFLICT_LOG_MAX) conflictLog.shift();
          conflictListener?.(entry);
          return false;
        }
        seen.delete(key); seen.set(key, { id, command, at: now() }); trim();
        for (const listener of [...(waiters.get(id) ?? [])]) listener(command);
        evaluate((join) => join.id === id);
        return true;
      },
      stats: () => ({ conflicts: conflictCount, recent: [...conflictLog] }),
      // The hook for the server-side mismatch record (W-RESULT-b); one listener, null clears. Unused in web mode.
      onConflict(listener) { conflictListener = typeof listener === 'function' ? listener : null; },
      latest: (commandId) => seenEntry(String(commandId))?.command ?? null,
      forget(commandId) { for (const [key, entry] of seen) if (entry.id === String(commandId)) seen.delete(key); },
      pending(limit = 8) { // B3: watched ids whose last row is not terminal (UNCERTAIN included), newest first, at most 8
        return [...watched].filter(([id]) => !isTerminal(seenEntry(id)?.command))
          .sort((a, b) => b[1].at - a[1].at).slice(0, limit).map(([id]) => id);
      },
      charOf: (commandId) => watched.get(String(commandId))?.charId ?? seenEntry(String(commandId))?.command?.charId ?? null,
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
          const earlier = seenEntry(id, charId)?.command;
          if (earlier) listener(earlier);
        });
      },
      // §5.4 waitJoin: {command, live} once predicate(command|null, live|null) holds (checked per row and live update of charId).
      waitJoin(commandId, predicate, { charId, timeoutMs = 60_000, signal = null } = {}) {
        const id = String(commandId), cid = Number(charId);
        return new Promise((resolve) => {
          let timer = null, unwatch = null;
          const join = { id, charId: cid, check(incoming) {
            const result = { command: incoming ?? seenEntry(id, cid)?.command ?? null, live: live.get(cid) ?? null };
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
  // Player text for non-final outcomes and hunt/stop refusals: ReasonText (the generated table above); any code-like text shows the generic line.
  const COMMAND_OUTCOME_TEXT = ReasonText.OUTCOME_TEXT;
  const AUTOMATION_REASON_FALLBACK = ReasonText.GENERIC;
  // (code, message): body.code first, else the server's own (generic) line. knownReasonText: the text for a known code or undefined.
  function automationReasonText(code, message) {
    const text = String(code ?? '').trim();
    const known = ReasonText.known(text, 'base');
    if (known !== undefined) return known;
    if (message !== undefined && String(message ?? '').trim() !== text) return automationReasonText(message);
    return !text || ReasonText.codeLike(text) ? AUTOMATION_REASON_FALLBACK : text;
  }
  const knownReasonText = (code) => ReasonText.known(code, 'base');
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
  root.StateDelta = { automationReasonText, knownReasonText, withAutomationController, syncAutomationControls, project, supplyOverlay, nativeSlot, nativeEquipment, pushedValueOmitted, withoutOmittedFields, retryAfterMs, StateEventSource, patchPartial, removePaths, createDeltaClient, createStreamSession, createResubscriber, createConnectionLock, createCommandBus, commandOutcome, outcomeRank, isSettled, COMMAND_OUTCOME_TEXT, commands: createCommandBus(), SUPPLY_LABEL };
})(globalThis);
