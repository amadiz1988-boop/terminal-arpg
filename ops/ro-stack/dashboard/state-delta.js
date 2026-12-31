// G8L-211: client logic for the pushed full/delta/resync stream (classic script,
// exposes globalThis.StateDelta). Pure of DOM so it is testable under node:vm.
(function (root) {
  const skillFamily = () => {
    if (!root.StateDelta?.skillFamily) throw new Error('StateDelta missing skill-family.js');
    return root.StateDelta.skillFamily;
  };
  const skillKeys = ['skills', 'skillsReady', 'basicSkillLevel', 'basicSkillUpgradable', 'skillPoint'];
  const hasSkillFacts = body => ['character', 'derived'].some(part => skillKeys.some(key => Object.hasOwn(body?.[part] ?? {}, key)));
  const withoutSkillFacts = body => hasSkillFacts(body) ? skillFamily().withoutSkillFacts(body) : body;
  const farmRunningPhases = new Set(['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'SUPPLY_REST', 'RETURN_TO_FARM']);
  const SUPPLY_LABEL = '補給中';
  // I-22: pc_nextbaseexp / pc_nextjobexp return these sentinels exactly when pc_is_maxbaselv / pc_is_maxjoblv
  // (src/map/pc.cpp, src/config/const.hpp). The notify frame carries that pair as nxt. No nxt means unknown.
  const MAX_LEVEL_BASE_EXP = 99999999, MAX_LEVEL_JOB_EXP = 999999999;
  const levelMaxedFromNext = nxt => Array.isArray(nxt) && nxt.length === 2
    ? {baseLevelMaxed: Number(nxt[0]) === MAX_LEVEL_BASE_EXP, jobLevelMaxed: Number(nxt[1]) === MAX_LEVEL_JOB_EXP} : {};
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
      usable: catalog.category === 'consumable', equippable: catalog.category === 'equipment', mergeable: catalog.category === 'card' && catalog.equipLocations?.length !== 0},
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
  const nativeSlotKeys = ['i', 'id', 'n', 'eq', 'rf', 'at', 'b', 'c', 'o', 'fv'];
  const withoutNativeSlot = item => Object.fromEntries(Object.entries(item).filter(([key]) => !nativeSlotKeys.includes(key)));
  // equip:[[pos,nameid,refine],...] -> equipment entries; the bag slot worn at exactly pos lends its identity.
  function equipmentEntry(pos, itemId, refine, slot) {
    return {itemId: Number(itemId), equipMask: Number(pos), equipTarget: Number(slot?.equipTarget ?? 0), slot: equipSlotOf(pos),
      amount: 1, refine: Number(refine ?? 0), inventoryIndex: slot?.inventoryIndex ?? null,
      inventoryGeneration: slot?.inventoryGeneration ?? null, aegisName: slot?.aegisName ?? null, name: slot?.name};
  }
  function nativeEquipment(worn, inventory = []) {
    return worn.filter(Array.isArray).map(([pos, itemId, refine]) => {
      const slot = inventory.find(item => Number(item.equipMask) === Number(pos) && Number(item.itemId) === Number(itemId));
      return equipmentEntry(pos, itemId, refine, slot);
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
  // G8L-211 PK-N6: the shown farm target (顯示目標) is Native's pushed grind.map only, undefined without it. The player's intent that
  // steers a start (玩家意圖) is the server's resolveFarmIntent (persistent-agent/web-canary.mjs) and is never shown.
  // G8L-211 PK-N6: seconds left of Native's pushed teleport cooldown (derived.teleportAvailableAt, server epoch s) on the server clock
  // (roServerTime: the last full's ts and the monotonic clock then), never the phone's Date.now(). null without either (an older Native).
  function teleportCooldownLeft(derived, clock = root.roServerTime, perfNow = root.performance?.now()) {
    const at = derived?.teleportAvailableAt;
    if (!Number.isSafeInteger(at) || !Number.isFinite(clock?.serverMs) || !Number.isFinite(clock?.localMs) || !Number.isFinite(perfNow)) return null;
    return Math.max(0, Math.ceil(at - (clock.serverMs + perfNow - clock.localMs) / 1000));
  }
  function farmTargetDisplay(f) { return typeof f?.grind?.map === 'string' && f.grind.map ? f.grind.map : undefined; }
  // LOOK-CONTRACT §1.2: packet order; invalid tuples never partially overwrite a prior look.
  function nativeLook(value) {
    if (!Array.isArray(value) || value.length !== 12 || !Array.from(value).every(Number.isInteger)) return undefined;
    return Object.fromEntries(['job', 'hair', 'weapon', 'shield', 'headBottom', 'headTop', 'headMid', 'hairColor', 'clothesColor', 'robe', 'sex', 'body'].map((key, i) => [key, value[i]]));
  }
  // Native fields (DESIGN 3.1) -> the partial /api/state shape mergeDashboardState accepts.
  function project(f, cid, previous, full = false, epoch = previous?.automationNative?.epoch, closeController = false) {
    const character = { charId: cid }, look = nativeLook(f.look);
    if (look) character.look = look;
    const derived = {};
    if (Array.isArray(f.pb)) derived.passiveBuffs = f.pb.filter(value =>
      Array.isArray(value) && value.length === 3 && value.every(n => Number.isSafeInteger(n) && n > 0));
    else if (full) derived.passiveBuffs = null;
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
    pair(f.slots, 'inventorySlots', 'inventoryMaxSlots', derived); // 整理背包 (bag-tidy.mjs)
    if (f.zeny !== undefined) { character.zeny = f.zeny; derived.zeny = f.zeny; }
    if (f.wallet !== undefined) derived.wallet = f.wallet;
    if (f.walletTw !== undefined) derived.walletTw = f.walletTw; // TW代幣 (item 60001)
    if (f.walletEnchant !== undefined) derived.walletEnchant = f.walletEnchant; // 附魔石 (no item id yet: 0 until the server pushes it)
    if (Number.isSafeInteger(f.tpAt)) derived.teleportAvailableAt = f.tpAt; // PK-N6: Native's teleport cooldown deadline (server epoch s, 0 = none)
    if (f.map !== undefined) character.map = f.map;
    if (f.x !== undefined) { character.x = f.x; derived.playerX = f.x; }
    if (f.y !== undefined) { character.y = f.y; derived.playerY = f.y; }
    const out = { character, derived, partial: true };
    if (epoch !== undefined) {
      const prior = previous?.automationNative?.epoch === epoch && Number(previous.automationNative.charId) === Number(cid) ? previous.automationNative : null;
      out.automationNative = {charId: cid, epoch, lifecycle: (prior?.lifecycle ?? 0) + Number(closeController),
        revision: f.rev ?? prior?.revision ?? null};
      if (!previous?.automationNative) out.automationControllerEpoch = epoch;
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
    if (Array.isArray(f.nxt) && f.nxt.length === 2) { derived.baseExpMax = f.nxt[0]; derived.jobExpMax = f.nxt[1]; Object.assign(derived, levelMaxedFromNext(f.nxt)); }
    if (f.skp !== undefined && f.skp !== null) { character.skillPoint = f.skp; derived.skillPoint = f.skp; }
    // Farm session counters exist only while farming (farm is null otherwise; the screen keeps what it shows).
    if (f.farm && typeof f.farm === 'object') {
      if (f.farm.kills !== undefined && f.farm.kills !== null) out.kills = f.farm.kills;
      if (f.farm.gainB !== undefined && f.farm.gainB !== null) out.baseExpGained = f.farm.gainB;
      if (f.farm.gainJ !== undefined && f.farm.gainJ !== null) out.jobExpGained = f.farm.gainJ;
      if (Number.isFinite(f.farm.upMs)) derived.farmUpMs = f.farm.upMs;
      if (Number.isFinite(f.farm.pickups)) derived.pickups = f.farm.pickups;
    }
    // Native's farm target (grind.map, null while no farm session runs): the only source of the screen's 目標. A null never clears it,
    // so a supply trip does not blank the target; the next non-null frame (a map change) replaces it.
    const shownTarget = farmTargetDisplay(f);
    if (shownTarget) derived.grindMap = shownTarget;
    if (f.cycles !== undefined) derived.cycles = {...previous?.derived?.cycles, ...f.cycles}; if (typeof f.supplyOwns === 'boolean') derived.supplyFlowOwns = f.supplyOwns; else if (full) derived.supplyFlowOwns = null; // P-ASYNC-1: Native's supply owner flag (supply-travel-guard.js); a full without it clears an older one
    // An authoritative full or farm/idle transition clears an older dashboard supply overlay.
    const overlay = supplyOverlay(f, full, previous?.derived?.supplyCycle);
    if (overlay) Object.assign(derived, overlay);
    if (f.supply !== undefined) {
      if (f.supply?.item !== undefined) derived.supplyItemId = f.supply.item;
      if (f.supply?.amount !== undefined) derived.supplyItemAmount = f.supply.amount;
      // G8L-287 A: Native pa_field_supply (supply in the field, 9 storages). G8L-211 F1: Native #384 writes field in every
      // supply object, so one without it is an older Native: off, even after a newer one said on.
      derived.fieldSupply = f.supply?.field === true; derived.portableService = f.supply?.portable === true;
      if (f.phase === undefined && derived.supplyPhase && derived.supplyPhase !== 'IDLE') out.running = true;
    }
    if (f.potion !== undefined) derived.potion = f.potion; // G8L-211 the three endless potions (Native potion_json); null = switched off
    if (f.phase !== undefined) {
      derived.runtimePhase = f.phase;
      const supplyPhase = derived.supplyPhase !== undefined ? derived.supplyPhase : previous?.derived?.supplyPhase;
      out.running = Boolean(supplyPhase && supplyPhase !== 'IDLE') || farmRunningPhases.has(f.phase);
    }
    if (f.map !== undefined) derived.map = f.map;
    // Native owns the current reason (full/PHASE); null or a legacy PHASE without it clears. Unrelated deltas keep it; arv is history only.
    if (full || f.phase !== undefined || f.standbyReason !== undefined)
      derived.standbyReason = typeof f.standbyReason === 'string' ? { code: f.standbyReason } : null;
    // Stats, items and equipment (Native field names, see docs/g211/notify-wire-protocol.md):
    // stats{str,agi,vit,int,dex,luk,points}, inv{gen,d:[item]} and equip:[[pos,nameid,refine]] in the /api/state
    // shapes through nativeSlot/nativeEquipment, the converter the server read model uses.
    if (f.stats && typeof f.stats === 'object') {
      for (const key of ['str', 'agi', 'vit', 'int', 'dex', 'luk'])
        if (f.stats[key] !== undefined) { character[key] = f.stats[key]; derived[key] = f.stats[key]; }
      // What makes the figures of 能力 and 裝備 (Native's clif_initialstatus values): only the ones it sends.
      for (const key of ['attack', 'attackBonus', 'def', 'defBonus', 'matk', 'matkBonus', 'mdef', 'mdefBonus', 'hit', 'flee', 'fleeBonus', 'critical', 'aspd',
        'strBonus', 'agiBonus', 'vitBonus', 'intBonus', 'dexBonus', 'lukBonus']) if (f.stats[key] !== undefined) derived[key] = f.stats[key];
      if (f.stats.points !== undefined) { character.statusPoint = f.stats.points; derived.statusPoint = f.stats.points; }
    }
    const sameCharacter = previous?.character?.charId === undefined || Number(previous.character.charId) === Number(cid);
    const sameEpoch = sameCharacter && previous?.automationNative?.epoch === epoch;
    const bag = sameCharacter ? previous?.inventory : undefined;
    if (Array.isArray(f.inv?.d)) { // Compact frames cannot certify service-only identity, even for an untouched same-id slot.
      const old = new Map((bag ?? []).map(({itemIdentity, ...item}) => [item.inventoryIndex, item]));
      for (const item of old.values()) if (item.category !== undefined)
        itemCatalog.set(Number(item.itemId), Object.fromEntries(catalogKeys.filter(key => item[key] !== undefined).map(key => [key, item[key]])));
      const slots = new Map(full ? [] : old);
      let changedMask = 0;
      for (const item of f.inv.d) {
        const slot = nativeSlot(item, f.inv.gen, itemFacts.get(Number(item.id ?? item.itemId))), index = slot.inventoryIndex;
        changedMask |= Number(old.get(index)?.equipMask) | slot.equipMask;
        if (slot.amount === 0) slots.delete(index);
        else slots.set(index, { ...itemCatalog.get(Number(slot.itemId)), ...(old.get(index)?.itemId === slot.itemId ? withoutNativeSlot(old.get(index)) : {}), ...slot });
      }
      out.inventoryGeneration = f.inv.gen;
      out.inventory = [...slots.values()].map(item => ({ ...item, inventoryGeneration: f.inv.gen }));
      derived.inventory = out.inventory;
      derived.inventoryGeneration = f.inv.gen;
      // inv.d is a full bag or a slot patch. Only changed masks replace previously worn entries.
      const prior = full || !sameCharacter ? null : previous?.equipment;
      if (!prior || changedMask) {
        out.equipment = prior?.filter(item => !(item.equipMask & changedMask)) ?? [];
        for (const item of out.inventory) {
          if ((!prior || item.equipMask & changedMask) && item.equipMask && equipSlotOf(item.equipMask) !== 'unknown')
            out.equipment.push(equipmentEntry(item.equipMask, item.itemId, item.refine, item));
        }
      }
    } else if (full && sameEpoch && f.inv && Array.isArray(bag)) {
      // Same-epoch MAP full: Native did not send a new slot set.
      out.inventory = derived.inventory = bag;
      out.equipment = previous.equipment ?? [];
    } else if (Array.isArray(f.equip)) {
      const worn = nativeEquipment(f.equip, full ? [] : bag);
      const mask = worn.reduce((bits, item) => bits | item.equipMask, 0);
      out.equipment = !full && worn.length && sameCharacter
        ? [...(previous?.equipment ?? []).filter(item => !(item.equipMask & mask)), ...worn] : worn;
    } else if (full) out.equipment = [];
    if (full && !out.inventory) out.inventory = derived.inventory = [];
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
  function removePaths(target, paths) {
    if (!target || !Array.isArray(paths)) return target;
    for (const path of paths) {
      if (path.length === 1) delete target[path[0]];
      else if (target[path[0]] && typeof target[path[0]] === 'object') delete target[path[0]][path[1]];
    }
    return target;
  }
  // Ordering rules of DESIGN 3.4. Callbacks: apply(partialState, meta), fullState(body, event),
  // reconnect(lastId|null), flashSupply(), getState() (current dashboard state).
  function createDeltaClient({ apply, fullState, reconnect, flashSupply, getState = () => null }) {
    let epoch = null, last = 0, supplyCycles = null, sawSupplyPhase = false, cid = null, gone = false, goneReason = null, hot = null, trusted = false, version = 0;
    let skills = null;
    const skillState = () => skills ??= skillFamily().createSkillController(
      () => ({cid, epoch, last, gone, hot}), {remember, apply, repair: () => reconnect(lastId())});
    const remember = (partial, reset = false) => {
      version += 1;
      hot = { ...(reset ? {} : hot), ...partial, character: { ...(reset ? {} : hot?.character), ...partial.character }, derived: { ...(reset ? {} : hot?.derived), ...partial.derived } };
      removePaths(hot, partial.removed);
    };
    const lastId = () => (epoch === null ? null : `${epoch}:${last}`);
    const observeLive = (type, f) => root.StateDelta?.commands?.observe?.(cid, type, f); // W2-B: live fields for waitJoin
    // The character the ids belong to; sent as ?lastCid= so a reconnect for another character never replays.
    const lastCid = () => (epoch === null ? null : cid);
    const noteCycles = (f) => {
      const supply = f.cycles?.supply;
      if (f.phase === 'SUPPLY' || f.phase === 'SUPPLY_REST' || f.phase === 'INVENTORY_MAINTENANCE') sawSupplyPhase = true;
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
      release() {
        skills?.release();
        epoch = null; last = 0; cid = null; gone = false; goneReason = null; hot = null; trusted = false;
      },
      // True once a full gave this client its baseline; a healthy connection alone does not mean the hot data is current.
      hasFull: () => epoch !== null,
      // Only pushed behavior counts, never a cold HTTP read model or a gone epoch.
      behavior(characterId = cid) {
        if (Number(characterId) !== Number(cid) || hot?.running === undefined) return null;
        const {runtimePhase, supplyPhase, supplyCycle, standbyReason} = hot.derived;
        return {running: hot.running, derived: {runtimePhase, supplyPhase, supplyCycle, standbyReason}};
      },
      // Why the character is not resident since the last gone (Native r: NOT_RESIDENT / FORGET), null once a full arrived.
      goneReason: () => (gone ? goneReason : null),
      version: () => version,
      authoritative(body, since = null, skillsOnly = false) { // skillsOnly: service/game-entry fence only Native skill paths
        if (skills || hasSkillFacts(body)) body = skillState().authoritative(body);
        if (skillsOnly || !hot || (body.character?.charId !== undefined && Number(body.character.charId) !== Number(cid))) return body;
        // Read-model timestamps never compete with Native position freshness, even while disconnected.
        body = { ...body, character: omit(body.character ?? {}, ['map', 'x', 'y']), derived: omit(body.derived ?? {}, ['map', 'playerX', 'playerY']) };
        if (!trusted && (since === null || since === version)) return { ...body,
          character: { ...body.character, ...Object.fromEntries(['map', 'x', 'y'].filter(key => Object.hasOwn(hot.character, key)).map(key => [key, hot.character[key]])) },
          derived: { ...body.derived, ...Object.fromEntries(['map', 'playerX', 'playerY', 'skills', 'skillsReady'].filter(key => Object.hasOwn(hot.derived, key)).map(key => [key, hot.derived[key]])) } };
        const result = { ...body, ...hot, partial: body.partial, character: { ...body.character, ...hot.character }, derived: { ...body.derived, ...hot.derived } };
        result.removed = [...(body.removed ?? []), ...(hot.removed ?? [])].filter(path =>
          !Object.hasOwn(path.length === 1 ? hot : hot[path[0]] ?? {}, path.at(-1)));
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
          if (cid !== null && data.cid !== cid) { supplyCycles = null; sawSupplyPhase = false; }
          if (epoch === data.epoch && cid === data.cid && data.seq < last) return 'dup';
          if (skills || Object.hasOwn(data.f ?? {}, 'sk') || root.StateDelta.skillFamily) skillState().beginFull(data);
          gone = false; goneReason = null; trusted = true;
          epoch = data.epoch;
          last = data.seq;
          cid = data.cid;
          const body = data.state ? withoutSkillFacts(data.state) : null, f = data.f ?? {};
          if (body) {
            const positioned = ['map', 'x', 'y'].some(key => Object.hasOwn(body.character ?? {}, key)) || ['map', 'playerX', 'playerY'].some(key => Object.hasOwn(body.derived ?? {}, key));
            fullState(positioned ? { ...withoutSkillFacts(body), ...(body.character ? { character: omit(body.character, ['map', 'x', 'y']) } : {}), ...(body.derived ? { derived: omit(body.derived, ['map', 'playerX', 'playerY']) } : {}) } : body, data);
          }
          noteCycles(f);
          const projected = project(f, cid, getState(), true, epoch);
          skills?.full(projected, f);
          remember(projected, true);
          apply(projected, { type, seq: last });
          observeLive('full', f);
          return 'full';
        }
        if (type === 'gone') {
          if (cid !== null && data.cid !== cid) return 'ignored';
          if (!Number.isSafeInteger(data.seq) || typeof data.epoch !== 'string') return 'ignored';
          if (epoch === data.epoch && data.seq <= last) return 'dup';
          epoch = data.epoch; last = data.seq; cid = data.cid; gone = true; trusted = true;
          skills?.revoke(true);
          goneReason = typeof data.r === 'string' && data.r ? data.r : 'NOT_RESIDENT';
          // Availability is not behavior: close the press lifetime while retaining Native's last phase/revision.
          const unavailable = {...project({}, cid, getState(), false, epoch, true), inventory: [], equipment: [],
            removed: [['ownership'], ['automationControllerEpoch']]};
          unavailable.derived.inventory = unavailable.inventory;
          remember(unavailable); apply(unavailable, { type, seq: last });
          observeLive('gone', {});
          return 'gone';
        }
        if (type === 'resync') { trusted = false; skills?.revoke(); reconnect(lastId()); return 'resync'; }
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
        if (type === 'heartbeat') {
          if (epoch !== null && data.epoch === epoch && Number.isSafeInteger(data.seq)) {
            if (data.seq > last) { trusted = false; skills?.revoke(); reconnect(lastId()); return 'tail-gap'; }
            if (data.seq === last) trusted = true;
          }
          return 'ok';
        }
        if (type !== 'delta') return 'ignored';
        if (epoch === null) return 'wait';
        if (cid !== null && data.cid !== undefined && data.cid !== cid) return 'ignored';
        if (data.epoch !== epoch) { trusted = false; skills?.revoke(true); epoch = null; last = 0; reconnect(null); return 'epoch'; }
        if (data.seq <= last) return 'dup';
        if (data.seq > last + 1) { trusted = false; skills?.revoke(); reconnect(lastId()); return 'gap'; }
        last = data.seq;
        trusted = true;
        noteCycles(data.f ?? {});
        const projected = project(data.f ?? {}, cid, getState(), false, epoch);
        if (skills || Object.hasOwn(data.f ?? {}, 'sk')) skillState().delta(projected, data.f ?? {});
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
  // Transport receipt is not a Native baseline. Silence starts at open/receipt; recovery starts only at lost().
  const connectionHealth = Object.freeze({
    silenceMs: 30_000, recoveryMs: 30_000, shownMs: 3_000,
    receive(type, raw, characterId) {
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      return type === 'heartbeat' || type === 'itemfacts' || Number(data.cid ?? data.characterId) === Number(characterId) ? data : null;
    },
  });
  // PK-W3 R3: a phone can cut a hidden page's stream with no error (readyState stays 1). Shown again, the page tells the server
  // (POST /api/web-presence) and the server writes this stream one frame at once (catch-up, full or heartbeat). No frame within
  // shownMs: one reconnect. One-shot, armed only by being shown; any frame, hiding again or closing clears it. Never a poll.
  function createShownProbe({ onSilent, setTimer = setTimeout, clearTimer = clearTimeout, ms = connectionHealth.shownMs }) {
    let timer = null;
    const clear = () => { if (timer !== null) clearTimer(timer); timer = null; };
    return { shown() { clear(); timer = setTimer(() => { timer = null; onSilent(); }, ms); }, clear };
  }
  // Real disconnect deadlines/drop history stay here; healthy admission is factored into command-tracking.js.
  function createConnectionLock({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), deadlineMs = connectionHealth.recoveryMs, stableMs = 10_000, maxDrops = 6, isVisible = () => true, onChange = () => {}, onTimeout = () => {}, admissionPolicy = (...args) => root.CommandTracking.streamAdmission(...args) } = {}) {
    let locked = false, attempts = 0, timer = null, probing = false, expired = false, immediate = false, down = false, upAt = -Infinity, drops = 0, everUp = false, capacity = false;
    const arm = () => {
      clearTimer(timer);
      timer = setTimer(() => { timer = null; if (locked && isVisible()) { expired = true; onTimeout(); } }, deadlineMs);
    };
    const up = () => { if (down) { down = false; upAt = now(); } };
    const admissionState = {refusals: 0};
    const waiting = () => {clearTimer(timer); timer = null; capacity = true; probing = false; immediate = false;};
    const hold = () => {locked = true; attempts = Math.max(1, attempts); onChange({locked, attempts});};
    const exhaust = () => {locked = true; expired = true; clearTimer(timer); timer = null; onChange({locked, attempts}); onTimeout(); return false;};
    const admit = kind => admissionPolicy(kind, {expired, locked, capacity}, admissionState, waiting, hold, exhaust);
    return {
      admission: () => admit('admission'), waiting() { if (expired) return false; if (locked) waiting(); return true; }, capacity: () => admit('capacity'),
      lost() {
        if (expired) return false;
        if (capacity) { capacity = false; if (locked && isVisible()) arm(); }
        const failedImmediate = immediate;
        const stable = !down && now() - upAt >= stableMs; // first drop since it came back: the next try is immediate only if it stayed up
        immediate = stable && isVisible(); down = true;
        if (stable) drops = 0;
        if (everUp && !locked && isVisible() && ++drops > maxDrops) { expired = true; clearTimer(timer); timer = null; onTimeout(); return false; }
        if (locked) {
          if (probing) { probing = false; if (isVisible()) arm(); } // the try on returning to the foreground failed: the deadline restarts
          else if (failedImmediate) return false; // the immediate first retry after the drop failed (e.g. a restart): still attempt 1
          attempts += 1;
          onChange({ locked, attempts });
          return false;
        }
        locked = true; attempts = 1;
        if (isVisible()) arm();
        onChange({ locked, attempts });
        return true;
      },
      pause() { if (!locked) return false; clearTimer(timer); timer = null; probing = false; immediate = false; return true; },
      resume() { if (!locked || expired) return false; probing = true; up(); if (!capacity) arm(); return true; },
      restored() {
        if (!expired) { up(); everUp = true; admissionState.refusals = 0; }
        if (!locked || expired) return false;
        locked = false; attempts = 0; probing = false; immediate = false; capacity = false; clearTimer(timer); timer = null;
        onChange({ locked, attempts });
        return true;
      },
      isLocked: () => locked, isExpired: () => expired, attempts: () => attempts,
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
  const TERMINAL_COMMAND = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED', 'ABANDONED']);
  // K4/K5 (W-RESULT-a): the UNCERTAIN / PROGRESS lists and every player sentence come from ONE generated table (reason-text.json + the pinned
  // Native reason-codes.json); the same table feeds dashboard/command-outcome.mjs. Never edit the block by hand.
  // BEGIN GENERATED reason-text (scripts/gen-reason-text.mjs; edit reason-text.json, never this block)
  const DATA = {"generic":"這次操作沒有完成，請稍後再試","progressText":"處理中，請稍候","outcome":{"ABANDONED":"沒有送達，請再試一次","CHECKING":"結果確認中","UNCERTAIN":"結果未定，勿重送","UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準"},"uncertain":["AGENT_QUARANTINED_RESULT_UNKNOWN","AUCTION_CONFIRM_FAILED","AUCTION_INTENT_UNKNOWN","AUCTION_RECEIPT_UNKNOWN","AUCTION_RESULT_UNKNOWN","AUCTION_SAVE_LIFECYCLE_LOST","AUCTION_SAVE_TIMEOUT","AUCTION_SESSION_DIVERGED","CARD_SYNTHESIS_RESULT_UNKNOWN","GACHA_RESULT_UNKNOWN","JOB_CHANGE_RESULT_UNKNOWN","MANUAL_TRAVEL_RESULT_UNKNOWN","MERCHANT_RESULT_UNKNOWN","REFINE_RESULT_UNKNOWN","RUNTIME_RESTARTED_RESULT_UNKNOWN","SERVICE_ENTRY_RESULT_UNKNOWN","STORAGE_ACCOUNT_CONFLICT","STORAGE_RESULT_UNKNOWN","WORLD_MAP_TELEPORT_RESULT_UNKNOWN"],"progress":["AUCTION_SAVE_PENDING","GACHA_EXECUTING","STORAGE_EXECUTING","STORAGE_LOADING","STORAGE_SAVE_PENDING"],"chains":{"portable":["portable","base"],"wardrobe":["wardrobe","item","base"],"base":["base","standby"],"any":["base","item","skill","farmRoute","serviceEntry","teleport","hubReturn","jobChange","cardSynthesis","kafra","worldTree","mail","supplyWeight","standby"],"item":["item","base"],"skill":["base","skill"],"farmRoute":["farmRoute"],"worldMapRefusal":["farmRoute","base"],"huntButton":["farmRoute","base","teleport","serviceEntry","standby"],"teleportBlocked":["farmRoute","teleport","serviceEntry","standby"],"teleport":["teleport","serviceEntry","standby"],"serviceEntry":["serviceEntry","cardSynthesis","base","standby"],"hubReturn":["hubReturn"],"chat":["chat"],"huntAvoid":["huntAvoid","base","standby"],"jobChange":["jobChange"],"cardSynthesis":["cardSynthesis"],"kafra":["kafra"],"worldTree":["worldTree"],"mail":["mail"],"supplyWeight":["supplyWeight"],"fieldStandby":["fieldSupply","base","standby"]},"text":{"NOT_COSTUME":"這個道具不能登錄到圖鑑","ALREADY_REGISTERED":"這件已經在圖鑑裡了，道具沒有扣掉","COSTUME_ENCHANTED":"這件有附魔，登錄後附魔會消失","COSTUME_ITEM_LOCKED":"這件上鎖了，先解鎖才能登錄","NOT_UNLOCKED":"這件還沒登錄到圖鑑","WARDROBE_SLOT_CLOSED":"這個部位還沒開放","WARDROBE_CABINET_INVALID":"沒有這個方案，請重新打開時裝圖鑑","CABINET_EMPTY":"這個方案還是空的，先搭好再存進來","WARDROBE_UNSAVED":"現在這套還沒存，換過去就不見了","WARDROBE_STAR_FULL":"星號最多 99 件，先取消一件","WARDROBE_SAVE_FULL":"這個角色的存檔快滿了，這次沒有存，東西沒有扣掉，請告訴管理員","WARDROBE_SAVE_FAILED":"沒有存成功，東西沒有扣掉，請再試一次","WARDROBE_OFF":"時裝圖鑑還沒開放","WATCH_LIMIT":"每類最多關注 10 筆，請先移除其他關注","WATCH_TARGET_NOT_FOUND":"找不到這筆關注標的，請重新選擇","MAIL_PROTECTED_OR_MISSING":"信件尚有未領附件或已不存在","WEB_COMMAND_EXPIRED":"這次操作等候過久，尚未執行，請重新操作","WEB_COMMAND_FAILED":"操作失敗，請再試一次","COMMAND_NOT_DELIVERED":"沒有送達，請再試一次","nothing_to_stop":"目前沒有進行中的掛機。","ownership_conflict":"角色目前由其他控制來源持有","agent_not_owner":"角色目前由其他控制來源持有","active_client":"角色目前由其他控制來源持有","active_openkore":"角色目前由其他控制來源持有","already_owned":"角色目前由其他控制來源持有","stale_revision":"角色狀態剛更新，請再按一次","revision_conflict":"角色狀態剛更新，請再按一次","invalid_transition":"目前的狀態不能執行這個操作","quarantined":"角色暫時無法執行，請稍後再試","command_rejected":"已有指令正在執行，這次操作已拒絕","idempotency_conflict":"這次操作已送出，請稍候","ownership_not_found":"找不到角色的自動代理狀態，請重新整理頁面","farm_map_not_released":"此地圖尚未開放自動掛機","farm_map_not_farmable":"此地圖不能掛機","farm_target_unresolved":"請先選擇掛機地圖","farm_route_unavailable":"目前無法自動前往此掛機地圖","farm_activation_settling":"掛機正在切換，請稍候","farm_relocation_in_progress":"角色正在進行其他傳送，請等目前傳送結束後再重試。","task_already_active":"角色已在掛機中或正在進行其他動作","agent_quarantined":"角色暫時無法執行，請稍後再試","not_resident":"角色目前不在線上，請稍後再試","ODIN_EYE_NOT_RESIDENT":"角色目前不在地圖上，無法打開奧丁之眼","ODIN_EYE_RATE_LIMITED":"奧丁之眼切換太頻繁，請稍候再試","ODIN_EYE_STALE_VIEWER":"連線已更新，請重新打開奧丁之眼","ODIN_EYE_UNAVAILABLE":"奧丁之眼暫時打不開，請稍後再試","ODIN_STRIKE_BUSY":"角色正在補給或使用服務，請結束後再出招","ODIN_STRIKE_DEAD":"角色倒下了，現在不能出招","ODIN_STRIKE_EYE_CLOSED":"請先打開奧丁之眼","ODIN_STRIKE_MAP":"這張地圖不能使用諸神黃昏斷界","ODIN_STRIKE_NOT_READY":"神力還沒滿","ODIN_STRIKE_NO_TARGET":"附近的怪物不夠多","ODIN_STRIKE_OFF":"諸神黃昏斷界目前沒有開放","EXPLORE_NOT_STANDBY":"只有待機中才能探索","EXPLORE_MAP_NOT_ALLOWED":"這張地圖不能探索","EXPLORE_WARP_TOO_FAR":"再靠近一點","EXPLORE_SHIP_AWAY":"船還沒到，請等下一班","EXPLORE_SHIP_CLOSED":"已截止登船，請等下一班","EXPLORE_EYE_CLOSED":"請先全開奧丁之眼再探索","EXPLORE_RATE_LIMITED":"移動太頻繁，請稍候","MOVE_HUB_BUSY":"移動指令太多，請稍候再試","EXPLORE_WARP_UNKNOWN":"這個入口目前不能進入","WORLD_MAP_TELEPORT_COOLDOWN":"傳送冷卻中，請稍候幾秒再重試。","WORLD_MAP_BUSY":"角色正在進行其他傳送或行動，請等目前動作結束後再重試。","WORLD_MAP_DESTINATION_UNAVAILABLE":"這個地點目前無法前往","STORY_GO_NONE":"翅膀沒有反應，再問一次手札看看。","WEATHER_EVENT_OVER":"這場氣象已經結束了，請看下一場。","SERVER_AGENT_REQUIRED":"角色自主尚未接管此角色，無法傳送","LEVEL_TOO_LOW":"等級不足，無法前往這個地圖","INSUFFICIENT_ZENY":"Zeny 不足，無法支付傳送費","PLAYER_STATE_UNAVAILABLE":"角色狀態暫時無法確認，請稍後再試","ALREADY_ON_TARGET_MAP":"角色已經在這個地圖","FARM_ALL_MONSTERS_AVOIDED":"這張地圖的怪物全部被設為避開，請調整避開清單","FARM_MAP_NOT_ELIGIBLE":"此地圖目前不能掛機","MANUAL_TRAVEL_STOP_UNCONFIRMED":"掛機尚未確認停止，請稍後再試","MANUAL_TRAVEL_SETTLEMENT_TIMEOUT":"傳送尚未確認完成，請稍後確認角色位置","agent_position_unavailable":"角色位置暫時無法確認，請稍後再試","GRIND_TARGET_BUSY":"掛機地圖設定正在更新，請稍後再選一次","FARM_START_REQUIRES_STOP":"掛機中，請先停止再換掛機圖","SERVER_AGENT_IDLE_REQUIRED":"請等角色停止目前的行動後再試","SAVED_TOWN_REQUIRES_PRESENCE":"角色需要在該城鎮才能設為儲存據點","HUB_SAVE_REQUIRED":"儲存據點只能設在世界樹","LEGACY_OPENKORE_MIGRATION_REQUIRED":"此角色尚未切換到伺服器代理，暫時無法操作","character_required":"請先選擇角色","CHARACTER_REQUIRED":"請先選擇角色","invalid_destination":"目的地內容無效，請重新選擇地圖","command_not_registered":"這項操作目前無法使用，請重新整理頁面","NEXT_DESTINATION_SET":"補給完成後會前往所選的掛機地圖","NEXT_DESTINATION_UNCHANGED":"補給完成後會前往原本選擇的掛機地圖","invalid_command_id":"這次操作的識別碼無效，請重新整理頁面後再試","SERVICE_ENTRY_INTENT_INVALID":"服務請求內容無效，請重新整理頁面後再重試。","SERVICE_ENTRY_ADMISSION_UNAVAILABLE":"服務入口暫時無法使用，請稍後再試","KAFRA_INTENT_INVALID":"倉庫操作內容有誤，請重新選擇物品","KAFRA_SELECTION_STALE":"資料已更新，請重新選擇物品","KAFRA_SCHEMA_UNAVAILABLE":"倉庫服務尚未開放","KAFRA_READBACK_STALE":"正在等待最新背包與倉庫資料","MERCHANT_SELECTION_STALE":"商店或背包內容已變更，請重新選擇","MERCHANT_CATALOG_UNAVAILABLE":"商店資料暫時無法使用，請稍後再試","MERCHANT_SCHEMA_UNAVAILABLE":"商店服務尚未開放","MERCHANT_CATALOG_INVALID":"商店資料暫時無法使用，請稍後再試","REFINE_SELECTION_STALE":"資料已更新，請重新選擇要精煉的裝備","CARD_SYNTHESIS_SELECTION_STALE":"資料已更新，請重新選擇","JOB_CHANGE_INTENT_INVALID":"轉職內容有誤，職業沒有變更","rollout_disabled":"系統自動任務尚未開放給測試帳號","rollout_not_allowlisted":"此角色尚未開放自動任務","rollout_schema_unavailable":"自動任務開放設定尚未就緒","rollout_identity_invalid":"角色識別資料無效，無法啟動自動任務","WORLD_MAP_STATUS_SYNCING":"角色狀態正在更新，請稍後再按一次","WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE":"這個地圖的補給落點尚未開放，暫時無法前往","MANUAL_TRAVEL_RESULT_UNKNOWN":"傳送沒有完成；掛機是否已停止尚未確認，請確認角色狀態後再試","MANUAL_TRAVEL_STOPPED_ONLY":"已停止目前的行動，傳送尚未送出，請再按一次傳送。","INVENTORY_INDEX_UNAVAILABLE":"背包資料尚未就緒，請稍後再試","SUPPLY_IN_PROGRESS":"補給中，完成後再操作","invalid_request_id":"這次操作的識別碼無效，請重新整理頁面後再試","farm_intent_cancelled":"這次傳送已被取消，請重新選擇","farm_arrival_not_confirmed":"尚未確認角色已抵達，請稍後再試","farm_activation_invalid":"掛機設定有誤，請重新選擇掛機地圖","OPENKORE_HANDOFF_RETIRED":"這個操作已不再提供","invalid_stat":"能力值設定無效，請重新操作","invalid_skill":"技能無效，請重新選擇","invalid_item_identity":"道具資料已更新，請重新選擇","invalid_payload":"操作內容有誤，請重新整理頁面後再試","GACHA_INVENTORY_STALE":"背包內容已更新，請重新確認後再試","GACHA_MACHINE_INVALID":"扭蛋機無效，請重新選擇","GACHA_COUNT_INVALID":"抽取次數無效，請重新選擇","GACHA_POOL_VERSION_INVALID":"獎池已更新，請重新整理頁面","GACHA_PAYLOAD_INVALID":"轉蛋內容有誤，請重新選擇","GACHA_DISABLED":"轉蛋目前未開放","GACHA_WORLD_TREE_REQUIRED":"請先回到世界樹再使用轉蛋","GACHA_NATIVE_CONTRACT_PENDING":"轉蛋功能尚未就緒，請稍後再試","GACHA_CHARACTER_UNAVAILABLE":"找不到角色資料，暫時無法使用轉蛋","GACHA_COSTUME_LOCKED":"服飾尚未解鎖","GACHA_INSUFFICIENT_CURRENCY":"轉蛋代幣不足","GACHA_COINS_REQUIRED":"需要轉蛋代幣才能抽取","GACHA_POLICY_PENDING":"轉蛋規則尚未開放，請稍後再試","PLAYER_COMMAND_RATE_LIMITED":"操作太快，這次沒有送出","ITEM_ACTION_ADMISSION_CAPACITY":"目前操作的人太多，這次沒有送出，請稍後再試","AUCTION_REQUEST_INVALID":"拍賣操作內容有誤，請重新選擇","AUCTION_IDENTITY_INVALID":"拍賣物品資料已更新，請重新選擇","MAIL_CLAIM_SELECTION_INVALID":"領取的信件選擇有誤，請重新選擇","AUCTION_FIELD_INVALID":"拍賣欄位內容無效，請重新輸入","emergency_disabled":"自動任務目前暫停開放","eden_course_a_disabled":"這個自動任務目前未開放","UNKNOWN_COMBAT_PROFILE":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_EXECUTOR_UNAVAILABLE":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_ATTACK_MODE_UNSUPPORTED":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_WEAPON_POLICY_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","FARM_FLY_WING_POLICY_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","ATTACK_DISTANCE_CONTRACT_INVALID":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","PROFILE_SKILL_ONLY_REQUIRES_SKILL":"「只用技能」需要啟用攻擊技能。請到冒險 › 設定 › 技能選招，或改用普攻。","PROFILE_HYBRID_REQUIRES_BOTH":"「普攻＋技能」需要同時開啟兩者。請到冒險 › 設定 › 技能重選攻擊方式。","PROFILE_NO_ATTACK_METHOD":"普攻已關閉，無法出發。請到冒險 › 設定 › 技能重選攻擊方式。","HP_POTION_REQUIRES_SURVIVAL":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","ATTACK_SKILL_MONSTERS_CONDITION_UNSUPPORTED":"怪物數門檻無效。請到冒險 › 設定 › 技能重選怪物數，或選「不限隻數」。","ATTACK_SKILL_LEVEL_INVALID":"攻擊技能等級無效。請到冒險 › 設定 › 技能重新選擇已學等級。","ATTACK_SKILL_ID_UNSUPPORTED":"找不到攻擊技能。請到冒險 › 設定 › 技能重新加入已學的招式。","ATTACK_SKILL_PERCENT_CONDITION_UNSUPPORTED":"攻擊技能的血量或魔力門檻無效。請到冒險 › 設定 › 技能重新選擇條件。","ATTACK_SKILL_SLOTS_REQUIRE_SKILL_ENABLED":"攻擊技能與攻擊方式不符。請到冒險 › 設定 › 技能選擇「普攻＋技能」或「只用普攻」並儲存。","SELF_RECOVERY_SKILLS_REQUIRE_SURVIVAL":"狩獵設定目前無法開始掛機，請先檢查狩獵設定","AUCTION_PAYLOAD_INVALID":"拍賣操作內容有誤，請重新選擇","AUCTION_RESTART_INTERRUPTED":"伺服器重新啟動，拍賣操作已中斷，請重新確認後再試","AUCTION_RESTART_VOIDED":"伺服器重新啟動，這次拍賣操作已作廢，請重新操作","AUTO_FARM_START_CONFIRM_FAILED":"掛機沒有成功開始，請稍後再試","FARM_START_SUPERSEDED_BY_STOP":"掛機啟動已被停止指令取代","GACHA_CHAR_TIMEOUT":"轉蛋沒有完成，請稍後再試","INVALID_MAP_SWITCH_INTENT":"地圖切換內容無效，請重新選擇","NAVIGATION_START_CONFIRM_FAILED":"前往目的地沒有成功開始，請稍後再試","OWNERSHIP_RELEASE":"角色控制權已釋放，這次操作已取消","SERVICE_CANCELLED":"服務操作已取消","SERVICE_CANCEL_COMMAND_UPDATE_FAILED":"服務取消沒有完成，請稍後再試","SERVICE_COMPLETE_CAS_FAILED":"服務狀態保存失敗，請稍後重新核對","SERVICE_NPC_NOT_FOUND":"找不到服務 NPC，請稍後再試","SERVICE_RESTART_AMBIGUOUS":"伺服器重新啟動，服務結果無法確認，請重新核對","SERVICE_START_INVALID":"服務無法開始，請重新開啟服務","SUPPLY_POLICY_PERSIST_FAILED":"補給規則保存失敗，請稍後再試","quarantine_recovery_cancelled":"角色復原流程已取消，請稍後再試","FARM_ARRIVAL_ACTIVATION_FAILED":"抵達後掛機沒有成功開始，請稍後再試","FARM_ARRIVAL_EXPIRED":"抵達已逾時，掛機沒有開始，請重新操作","FARM_ARRIVAL_LIFECYCLE_CHANGED":"角色狀態已改變，掛機沒有開始，請重新操作","FARM_ARRIVAL_STATE_CONFIRM_FAILED":"抵達後狀態保存失敗，掛機沒有開始，請稍後再試","FARM_RETURN_CLOCK_UNAVAILABLE":"暫時無法確認時間，這次沒有傳送，請稍後再試","FARM_RETURN_COOLDOWN_STORAGE_UNAVAILABLE":"傳送冷卻無法記錄，這次沒有傳送，請稍後再試","FARM_RETURN_DESTINATION_UNAVAILABLE":"返回的地點目前無法使用，請稍後再試","FARM_RETURN_FUNDS_BLOCKED":"Zeny 不足，無法返回掛機地圖","FARM_RETURN_LIMIT":"返回次數已達上限，請稍後再試","FARM_RETURN_MOVED":"角色已移動，返回已取消","FARM_RETURN_SAFE_LANDING_UNAVAILABLE":"返回的地點附近找不到可安全落腳的位置，請稍後再試","FARM_RETURN_TELEPORT_REJECTED":"返回傳送被拒絕，請稍後再試","AUCTION_ACTION_INVALID":"拍賣操作類型無效，請重新選擇要進行的交易","AUCTION_BUYER_ZENY_SHORT":"買方 Zeny 不足，無法支付這筆拍賣交易","AUCTION_CLOSE_RECEIPT_UNCERTAIN":"拍賣結案紀錄尚未確認，請先核對交易結果，勿重送","AUCTION_ESCROW_CHANGED":"拍賣託管內容已變更，請重新核對這筆交易","AUCTION_FEE_ZENY_SHORT":"Zeny 不足，無法支付拍賣手續費","AUCTION_FILL_MISMATCH":"交付物品不符合收購單條件，請重新選擇物品","AUCTION_INTENT_ID_REUSED":"這筆拍賣請求的識別碼已被使用，請先核對原交易","AUCTION_ITEM_BOUND":"綁定物品不能上架拍賣","AUCTION_ITEM_BROKEN":"損壞的裝備不能上架拍賣，請先修理","AUCTION_ITEM_EQUIPPED":"穿著中的裝備不能上架拍賣，請先卸下","AUCTION_ITEM_PET_EGG":"寵物蛋不能上架拍賣","AUCTION_ITEM_RENTAL":"租賃物品不能上架拍賣","AUCTION_ITEM_RESTRICTED":"這個物品受到交易限制，不能上架拍賣","AUCTION_ITEM_UNIDENTIFIED":"未鑑定的裝備不能上架拍賣，請先鑑定","AUCTION_ITEM_UNIQUE_ID_MISSING":"拍賣物品缺少唯一識別資料，暫時無法上架","AUCTION_ITEM_UNKNOWN":"無法辨識這個拍賣物品，請重新選擇","AUCTION_LISTING_CHANGED":"拍賣商品內容已變更，請重新確認商品","AUCTION_LISTING_CLOSED":"這筆拍賣商品已結束，無法再交易","AUCTION_LISTING_LIMIT":"拍賣上架筆數已達上限，請先處理現有商品","AUCTION_LISTING_NOT_FOUND":"找不到這筆拍賣商品，請重新選擇","AUCTION_NOT_IN_HUB":"請先回到世界樹再進行拍賣交易","AUCTION_ORDER_CLOSED":"這筆收購單已結束，無法再交付物品","AUCTION_ORDER_ESCROW_SHORT":"收購單的託管金額不足，無法完成這筆交付","AUCTION_ORDER_ITEM_INELIGIBLE":"這個物品不符合收購單的物品限制","AUCTION_ORDER_LIMIT":"收購單筆數已達上限，請先處理現有收購單","AUCTION_ORDER_NOT_FOUND":"找不到這筆收購單，請重新選擇","AUCTION_ORDER_QUANTITY_EXCEEDED":"交付數量超過收購單剩餘需求，請調整數量","AUCTION_OWN_LISTING":"不能購買自己帳號上架的拍賣商品","AUCTION_OWN_ORDER":"不能向自己帳號的收購單交付物品","AUCTION_PRESAVE_TIMEOUT":"拍賣前的角色存檔確認逾時，請先核對交易狀態","AUCTION_PRICE_CHANGED":"拍賣價格已變更，請重新確認交易金額","AUCTION_PRICE_INVALID":"拍賣價格不符合規定，請調整金額","AUCTION_QUANTITY_INVALID":"拍賣物品數量無效，請重新輸入","AUCTION_READBACK_UNAVAILABLE":"暫時無法核對拍賣交易資料，請稍後查看交易結果","AUCTION_SCHEMA_UNAVAILABLE":"拍賣資料尚未就緒，服務暫時無法使用","AUCTION_SESSION_REJECTED":"目前的角色連線無法進行拍賣交易，請確認登入狀態","AUCTION_STATE_CHANGED":"拍賣交易狀態已變更，請重新核對交易","AUCTION_TOTAL_LIMIT":"拍賣總金額不符合交易額度限制，請重新確認價格與數量","AUTH_REQUEST_REJECTED":"角色接管的登入驗證遭到拒絕，請確認登入狀態","AUTH_SESSION_LOST":"角色的登入連線已中斷，暫時無法繼續操作","AUTO_FARM_LIFECYCLE_INVALID":"角色連線或控制狀態已變更，掛機流程無法繼續","AUTO_FARM_STOP_CONFIRM_FAILED":"尚未能確認掛機已停止，請先核對角色目前狀態","AUTO_QUEST_LIFECYCLE_INVALID":"角色連線或控制狀態已變更，自動任務無法繼續","AUTO_QUEST_RESTORE_INVALID":"自動任務的復原資料無效，暫時無法接續任務","AUTO_QUEST_START_CONFIRM_FAILED":"尚未能確認自動任務已開始，請先核對任務狀態","BATTLEGROUND_MEMBERSHIP_REQUIRED":"請先加入戰場隊伍，再使用戰場聊天","BUY_CONFIRMATION_FAILED":"尚未能確認購買結果，請先核對背包與 Zeny，勿重送","BUY_ITEM_NOT_IN_SHOP":"這間商店沒有販售所選物品，請重新選擇","BUY_ITEM_OR_CAPACITY_REJECTED":"購買物品受到限制或背包容量不足，請檢查物品與空格","CARD_INSERT_CONFIRM_STATE_FAILED":"插卡後的狀態未能確認，請先核對裝備與卡片，勿重送","CARD_SYNTHESIS_CATALOG_INVALID":"卡片合成目錄內容有誤，暫時無法合成","CARD_SYNTHESIS_CATALOG_UNAVAILABLE":"卡片合成目錄暫時無法取得，請稍後再試","CARD_SYNTHESIS_DUPLICATE_SLOT":"同一背包格被重複選為合成材料，請重新選擇","CARD_SYNTHESIS_INPUT_DELETE_FAILED":"合成材料的扣除未能完成，請先核對卡片與合成結果，勿重送","CARD_SYNTHESIS_INPUT_EQUIPPED":"所選合成材料處於裝備中，請重新選擇可用卡片","CARD_SYNTHESIS_POOL_INVALID":"所選卡片合成池無效，請重新選擇卡池","CARD_SYNTHESIS_SCHEMA_UNAVAILABLE":"卡片合成資料尚未就緒，服務暫時無法使用","CARD_SYNTHESIS_SERVICE_INVALID":"卡片合成服務內容無效，請重新開啟合成服務","CHANNEL_MEMBERSHIP_OR_NATIVE_REJECT":"尚未加入這個頻道，或伺服器目前不允許傳送頻道訊息","CHARACTER_NOT_FOUND":"找不到這個角色的資料，暫時無法繼續操作","CHARACTER_RESET_CONFIRM_STATE_FAILED":"重置後的角色狀態未能確認，請先核對點數與設定，勿重送","CHAR_RECONNECT_RECONCILE_FAILED":"角色重新連線後的狀態核對失敗，暫時無法接續操作","CHAT_MUTED_BY_NATIVE_POLICY":"角色目前受聊天限制，無法傳送訊息","CLAIM_CONFIRM_FAILED":"尚未能確認角色接管結果，請先核對角色控制狀態","CLAN_MEMBERSHIP_REQUIRED":"請先加入氏族，再使用氏族聊天","DEATH_MAINTENANCE_INVENTORY_UNSAFE":"死亡後整理背包仍未解除空格限制，暫時無法繼續","DEATH_MAINTENANCE_SELL_BLOCKED":"死亡後的自動販售受阻，請檢查販售設定與背包物品","DEATH_MAINTENANCE_STORAGE_BLOCKED":"死亡後的自動存倉受阻，請檢查倉庫空間與物品限制","DEATH_MAINTENANCE_SUPPLY_BLOCKED":"死亡後仍有補給需求未完成，請檢查補給設定","DEATH_RECOVERY_DISABLED":"死亡後自動復原目前未開放","DEATH_RECOVERY_HP_UNSAFE":"死亡復原後的生命值尚未達到安全條件，暫時無法繼續","DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY":"Zeny 不足，死亡復原後無法返回掛機地圖","DEATH_RETURN_INVALID_CONTEXT":"死亡復原的返回資料無效，暫時無法返回掛機地圖","DUPLICATE_OWNERSHIP":"偵測到重複的角色控制權，暫時無法繼續操作","ECONOMY_FIXTURE_CONFIRM_FAILED":"經濟測試資料的變更結果未能確認，請先核對測試角色","EDEN_COURSE_A_DISABLED":"這個伊甸園自動任務目前未開放","EMERGENCY_DISABLED":"自動任務已暫停開放，暫時無法繼續執行","EMOTION_BLOCKED":"角色目前的狀態無法使用表情","EMOTION_NOT_ALLOWED":"這個表情目前不允許使用，請選擇其他表情","EMOTION_RATE_LIMITED":"表情使用過於頻繁，請稍候再使用","EMOTION_SKILL_REQUIRED":"尚未學會使用表情所需的技能","ACTION_ALREADY_SITTING":"已經坐著了","ACTION_ALREADY_STANDING":"已經站著了","ACTION_BLOCKED_WHILE_HUNTING":"掛機中無法做動作","ACTION_NOT_ALLOWED":"此動作無法使用","ACTION_RATE_LIMITED":"動作太快，請稍候再試","ACTION_REJECTED_BY_NATIVE":"角色目前無法做這個動作","GLOBAL_CHAT_RATE_LIMITED":"全服頻道發言太快，請稍候再送","CHATROOM_EYE_CLOSED":"請先打開奧丁之眼，再開或加入聊天室","CHATROOM_NOT_STANDBY":"待機中才能開或加入聊天室","CHATROOM_MAP_NOT_ALLOWED":"這張地圖不能開或加入聊天室","CHATROOM_MUTED":"角色目前被禁言，無法開聊天室","CHATROOM_SKILL_REQUIRED":"基本技能等級不足，無法開聊天室","CHATROOM_NPC_NEAR":"離 NPC 太近，換個位置再開聊天室","CHATROOM_ALREADY_IN_ROOM":"已經在聊天室裡了","CHATROOM_VENDING":"擺攤中不能使用聊天室","CHATROOM_MAP_NOCHAT":"這張地圖不能開聊天室","CHATROOM_CELL_NOCHAT":"這個位置不能開聊天室，換個位置再試","CHATROOM_LIMIT_EXCEEDED":"聊天室數量超過上限","CHATROOM_NOT_FOUND":"找不到這個聊天室，可能已經關閉","CHATROOM_OTHER_MAP":"這個聊天室不在同一張地圖","CHATROOM_FULL":"此聊天室人數超過上限，無法進入","CHATROOM_WRONG_PASSWORD":"密碼錯誤","CHATROOM_KICKED":"被拒絕進入此聊天室","CHATROOM_NO_ZENY":"金錢不足","CHATROOM_LEVEL_TOO_LOW":"等級不足","CHATROOM_LEVEL_TOO_HIGH":"等級太高","CHATROOM_NOT_IN_ROOM":"目前不在聊天室裡","CHATROOM_NPC_ROOM":"NPC 的等候室暫不開放加入","CHATROOM_JOIN_FAILED":"沒有加入聊天室，請稍後再試","USE_ITEM_IN_CHAT_ROOM":"在聊天室裡不能使用道具，離開聊天室後再用","EQUIP_CONFIRM_STATE_FAILED":"穿上裝備後的狀態未能確認，請先核對目前裝備，勿重送","FARM_ARRIVAL_COMPENSATE_FAILED":"抵達掛機地圖後的復原處理失敗，請先核對角色位置與掛機狀態","FARM_CANCEL_SETTLE_FAILED":"取消掛機的收尾未能完成，請先核對角色目前的行動","FIXTURE_501_AMBIGUOUS":"背包有多格紅色藥水，測試無法確定要調整哪一格","FIXTURE_501_PROTECTED":"測試用紅色藥水帶有裝備、綁定或租賃限制，無法調整","FIXTURE_ALREADY_OWNED":"這個測試角色已有其他測試持有，無法再次接管","FIXTURE_AUTHORITY_DENIED":"目前沒有執行這項測試操作的權限","FIXTURE_CAPACITY_REQUIRED":"測試需要可用的背包空格，請先整理測試角色背包","FIXTURE_CASE_INVALID":"所選測試情境無效，請確認測試設定","FIXTURE_COMMAND_CAS_REJECTED":"測試指令紀錄已變更，無法套用這次測試操作","FIXTURE_CONFIRM_PENDING":"測試結果仍待確認，請先核對原測試，勿重送","FIXTURE_PAYLOAD_INVALID":"測試操作內容無效，請確認測試參數","FIXTURE_PREIMAGE_MISSING":"缺少測試前的原始資料，無法進行測試復原","FIXTURE_RESIDENT_REQUIRED":"測試角色必須先由伺服器接管並保持在線","GACHA_COUNTER_STALE":"轉蛋次數紀錄已更新，請先核對目前次數與抽取結果","GACHA_REQUEST_CONFLICT":"這筆轉蛋請求與原紀錄不一致，請先核對原抽取結果","GACHA_STORAGE_ERROR":"轉蛋資料保存發生錯誤，請先核對代幣與抽取結果，勿重送","GACHA_STORAGE_NOT_READY":"轉蛋資料尚未就緒，暫時無法使用轉蛋","GACHA_WEEK_CHANGED":"轉蛋週期已切換，請重新確認本週獎池與次數","GUILD_DATA_UNAVAILABLE":"公會資料暫時無法取得，請稍後再傳送訊息","GUILD_MEMBERSHIP_REQUIRED":"請先加入公會，再使用公會聊天","GUILD_NATIVE_REJECT":"伺服器拒絕了這次公會訊息，請確認目前公會與聊天狀態","HUB_ARRIVAL_OR_SERVICE_ROUTE_FAILED":"尚未能抵達世界樹或接續服務路線，請核對角色位置","IDLE_RESPAWN_NATIVE_FAILED":"待機角色的復活處理未能完成，請核對角色生死狀態","IDLE_RESPAWN_SAVEPOINT_INVALID":"待機角色的復活據點無效，暫時無法復活返回","INVENTORY_GENERATION_UNAVAILABLE":"背包更新資料尚未就緒，暫時無法核對物品","ITEM_LOCKED":"這個道具上鎖了，請先解鎖","INVENTORY_IDENTITY_MISMATCH":"背包物品的識別資料不符，請重新選擇物品","INVENTORY_ITEM_MISMATCH":"背包格內的物品與所選物品不符，請重新選擇","INVENTORY_MAINTENANCE_UNRESOLVED":"背包整理仍有未解決項目，請檢查空格與物品限制","INVENTORY_QUANTITY_INVALID":"背包物品數量不符合這次操作，請重新確認數量","INVENTORY_STORAGE_DISABLED":"自動存倉未啟用，請整理背包或檢查存倉設定","JOB_CHANGE_COMPLETE_CAS_FAILED":"轉職完成狀態未能保存，請先核對目前職業，勿重送","JOB_CHANGE_EXECUTION_CAS_FAILED":"轉職執行狀態未能保存，請先核對這次轉職進度","JOB_CHANGE_JOB_UNAVAILABLE":"所選職業目前無法轉職，請重新選擇可用職業","JOB_CHANGE_NATIVE_REJECTED":"伺服器拒絕了這次轉職，請確認目前職業與轉職條件","JOB_CHANGE_REJECT_CAS_FAILED":"轉職拒絕結果未能保存，請先核對目前職業與轉職紀錄","M1_ACCEPTANCE_FIXTURE_CONFIRM_FAILED":"指令驗收測試的準備結果未能確認，請核對測試角色資料","MAIL_CLAIM_ALREADY_CLAIMED":"這封信件的附件已領取，無法重複領取","MAIL_CLAIM_CAPACITY":"背包空格不足，無法領取信件附件","MAIL_CLAIM_INVALID":"信件附件領取內容無效，請重新選擇信件","MAIL_CLAIM_NOT_FOUND":"找不到要領取的信件附件，請重新確認信件","MAIL_CLAIM_NOT_OWNER":"這封信件的附件不屬於目前角色，無法領取","MAIL_CLAIM_STALE":"信件附件資料已變更，請重新確認領取內容","MAIL_CLAIM_ZENY_LIMIT":"領取附件會超過 Zeny 持有上限，請先整理金錢","MAP_EXIT_DEATH_HANDOFF_COMPENSATE_FAILED":"離開地圖時的死亡接續復原失敗，請核對角色位置與生死狀態","MERCHANT_TYPE_UNSUPPORTED":"目前不支援這種類型的商店交易","MESSAGE_REJECTED_BY_NATIVE_POLICY":"訊息受到伺服器聊天規則限制，無法傳送","NAVIGATION_COMPLETE_CAS_FAILED":"前往目的地的完成狀態未能保存，請核對角色目前位置","NAVIGATION_FAILURE_STATE_CAS_FAILED":"前往目的地的失敗狀態未能保存，請核對角色目前位置與行動","NAVIGATION_LIFECYCLE_INVALID":"角色連線或控制狀態已變更，移動流程無法繼續","NAVIGATION_RESTORE_INVALID":"移動流程的復原資料無效，暫時無法接續前往目的地","NAVIGATION_RESUME_FARM_FAILED":"移動結束後未能恢復掛機，請核對角色位置與掛機狀態","NEXT_DESTINATION_REPLACED":"這個下一站已被較新的目的地設定取代","NPC_CLOSE_CONFIRM_FAILED":"尚未能確認對話已關閉，請先核對目前對話狀態","NPC_FAILURE_STATE_CAS_FAILED":"對話失敗狀態未能保存，請先核對目前對話進度","NPC_INPUT_CONFIRM_FAILED":"尚未能確認對話輸入結果，請先核對目前對話，勿重送","NPC_INPUT_FAILED":"對話輸入未能完成，請先核對目前對話內容","NPC_INTERACTION_RESTORE_INVALID":"對話復原資料無效，暫時無法接續原對話","NPC_INTERACTION_START_CONFIRM_FAILED":"尚未能確認對話已開始，請先核對目前對話狀態","NPC_LIFECYCLE_INVALID":"角色連線或控制狀態已變更，對話流程無法繼續","NPC_NEXT_CONFIRM_FAILED":"尚未能確認對話已進入下一段，請先核對對話內容，勿重送","NPC_NEXT_FAILED":"對話未能進入下一段，請先核對目前對話內容","NPC_SELECT_CONFIRM_FAILED":"尚未能確認對話選項的結果，請先核對對話內容，勿重送","NPC_SELECT_FAILED":"對話選項未能送交處理，請先核對目前對話選項","PARTY_MEMBERSHIP_OR_NATIVE_REJECT":"尚未加入隊伍，或伺服器目前不允許傳送隊伍訊息","REQUEST_TOO_LARGE":"一次選太多了，東西沒有動，請分成兩次","SNAPSHOT_TOO_LARGE":"東西太多，內容一次送不完，已經記錄下來，請通知管理員","PORTABLE_BUSY":"角色正在補給或使用其他服務，請稍後再試","PORTABLE_MAP_CHANGING":"角色正在換地圖，請稍後再試","PORTABLE_SERVICE_OFF":"隨身倉庫和商店目前沒有開放","PRIVATE_TARGET_UNAVAILABLE_OR_REJECTED":"私人訊息的對象目前無法接收，或伺服器拒絕傳送","QUARANTINE_IDLE_RECOVERY_CONFIRM_FAILED":"尚未能確認角色已復原為待機中，請先核對角色狀態","QUARANTINE_IDLE_RECOVERY_VALIDATION_FAILED":"角色尚未通過安全復原檢查，暫時無法回到待機中","QUEST_COMPLETE_STATE_CAS_FAILED":"任務完成狀態未能保存，請先核對任務進度","QUEST_FAILURE_STATE_CAS_FAILED":"任務失敗狀態未能保存，請先核對目前任務狀態","QUEST_NAVIGATION_STEP_CAS_FAILED":"任務移動步驟未能保存，請先核對角色位置與任務進度","QUEST_PHASE_CAS_FAILED":"任務階段未能保存，請先核對目前任務進度","QUEST_SEQUENCE_COMPLETE_STATE_CAS_FAILED":"連續任務的完成狀態未能保存，請先核對任務進度","QUEST_SEQUENCE_START_CONFIRM_FAILED":"尚未能確認連續任務已開始，請先核對目前任務狀態","QUEST_SEQUENCE_STEP_CAS_FAILED":"連續任務的步驟未能保存，請先核對目前任務進度","RECOVERY_BLOCKED_SUPPLY_UNREACHABLE":"復原時無法前往補給地點，暫時無法恢復掛機","RECOVERY_FARM_RULES_INVALID":"復原時的掛機規則無效，請檢查掛機設定","REFINE_BLESSING_INVALID":"精煉祝福設定無效，請重新選擇保護選項","REFINE_BLESSING_MISSING":"所需精煉祝福不足，請確認保護材料數量","REFINE_COMPLETED":"本次精煉處理已結束，請以裝備的實際結果為準","REFINE_FIXTURE_CONFIRM_FAILED":"精煉測試的資料變更未能確認，請先核對測試裝備與材料","REFINE_INSUFFICIENT_ZENY":"Zeny 不足，無法支付精煉費用","REFINE_ITEM_INVALID":"所選物品無法進行這次精煉，請重新選擇裝備","REFINE_LEVEL_UNAVAILABLE":"這個精煉等級目前沒有可用的精煉方案","REFINE_MATERIAL_MISSING":"精煉材料不足，請確認所需材料數量","REFINE_MATERIAL_OR_OPTION_INVALID":"精煉材料或選項不符合規定，請重新選擇","REFINE_OPTION_INVALID":"所選精煉方式無效，請重新選擇精煉選項","REFINE_PACKET_VERSION_UNAVAILABLE":"目前伺服器版本不支援這項精煉操作","REFINE_SCHEMA_UNAVAILABLE":"精煉資料尚未就緒，服務暫時無法使用","REFINE_SERVICE_INVALID":"精煉服務內容無效，請重新開啟精煉服務","REFINE_TEN_COOLDOWN":"全身 +10 剛做過，請等 30 秒再按","JOB_FULL_RESET_DISABLED":"技能已全部學滿，不需要重置","REFINE_TEN_NOTHING":"身上的裝備已經全部 +10 以上","REFINE_UNSUPPORTED":"目前不支援這項精煉操作","RELEASE_CAS_FAILED":"角色控制權的釋放狀態未能保存，請先核對目前控制狀態","RESPAWN_NATIVE_FAILED":"復活處理未能完成，請核對角色目前的生死狀態","RESPAWN_SAVEPOINT_INVALID":"復活據點資料無效，暫時無法復活返回","ROLLOUT_DISABLED":"角色自動任務目前未開放","ROLLOUT_NOT_ALLOWLISTED":"此角色尚未列入自動任務開放名單","ROLLOUT_SCHEMA_UNAVAILABLE":"自動任務的開放設定尚未就緒","SAVED_TOWN_ARRIVAL_OR_SERVICE_ROUTE_FAILED":"尚未能抵達儲存城鎮或接續服務路線，請核對角色位置","SAVE_POINT_CONFIRMATION_FAILED":"尚未能確認儲存據點的設定結果，請先核對目前據點","SAVE_POINT_SERVICE_REJECTED":"伺服器拒絕設定儲存據點，請確認所在位置與服務條件","SELL_CONFIRMATION_FAILED":"尚未能確認販售結果，請先核對背包與 Zeny，勿重送","SELL_ITEM_NOT_FOUND":"背包中找不到要販售的物品，請重新選擇","SELL_PRICE_OR_ZENY_CAP_REJECTED":"販售價格無效或所得會超過 Zeny 上限，請核對交易金額","SELL_RESTRICTED_OR_INVALID":"所選物品無效或受到販售限制，請重新選擇","SERVER_COMMAND_CONFIRM_STATE_FAILED":"伺服器指令的執行狀態未能確認，請先核對操作結果，勿重送","SERVICE_ACTION_INVALID":"服務操作類型無效，請重新選擇服務項目","SERVICE_FAILURE_RECEIPT_UNCONFIRMED":"服務失敗的回報紀錄尚未確認，請先核對服務結果，勿重送","SERVICE_INTERACTION_RESTORE_INVALID":"服務對話的復原資料無效，暫時無法接續服務","SERVICE_NPC_DISAPPEARED":"服務對象已不在原處，暫時無法繼續這項服務","SERVICE_NPC_UNAVAILABLE":"服務對象目前無法互動，請稍後再開啟服務","SHOP_OPEN_REJECTED":"商店未能開啟，請確認目前商店服務是否可用","SKILL_POINT_CONFIRM_STATE_FAILED":"技能配點後的狀態未能確認，請先核對技能等級與剩餘點數，勿重送","SOCIAL_ACTION_NOT_IMPLEMENTED":"目前尚未提供這項社交操作","SOCIAL_CONFIRM_STATE_FAILED":"社交操作的狀態未能確認，請先核對訊息或操作結果，勿重送","STALE_INVENTORY_SLOT":"所選背包格已變動，請重新選擇物品","STALE_STORAGE_SLOT":"所選倉庫格已變動，請重新選擇物品","STATE_CAS_FAILED":"角色狀態已變更，這次狀態保存未能完成，請先核對操作結果","STATE_READ_FAILED":"暫時無法讀取角色狀態，請稍後再確認","STAT_POINT_CONFIRM_STATE_FAILED":"能力配點後的狀態未能確認，請先核對能力值與剩餘點數，勿重送","STORAGE_ACCESS_DENIED":"無法使用倉庫","STORAGE_CONTEXT_INVALID":"倉庫操作的服務狀態無效，請重新開啟倉庫","STORAGE_EQUIPPED_ITEM_REJECTED":"穿著中的裝備不能存入倉庫，請先卸下","STORAGE_IDENTITY_MISMATCH":"倉庫物品的識別資料不符，請重新選擇物品","STORAGE_INTERACTION_REQUIRED":"倉庫需要互動確認","STORAGE_MENU_MISMATCH":"目前的倉庫選單與操作不符，請重新開啟倉庫服務","STORAGE_MENU_REJECTED":"倉庫選單操作遭到拒絕，請確認目前服務選項","STORAGE_NOT_READY":"倉庫尚未就緒，請稍後再操作","STORAGE_NPC_CLICK_REJECTED":"無法與倉庫服務對象互動，請確認角色位置與服務條件","STORAGE_OPEN_REJECTED":"伺服器拒絕開啟倉庫，請確認目前角色與服務狀態","STORAGE_OWNER_MISMATCH":"倉庫所屬角色與目前角色不符，無法進行這次操作","STORAGE_PROJECTION_UNAVAILABLE":"倉庫顯示資料尚未就緒，暫時無法核對物品","STORAGE_SCHEMA_UNAVAILABLE":"倉庫資料尚未就緒，服務暫時無法使用","STORAGE_SCRIPT_NOT_READY":"倉庫服務對話尚未就緒，暫時無法進行倉庫操作","SUPPLY_BLOCK_PERSIST_FAILED":"補給受阻的狀態未能保存，請先核對補給進度與角色狀態","SUPPLY_BUY_ITEM_UNAVAILABLE":"補給商店沒有可購買的所需物品，請檢查補給設定","SUPPLY_BUY_OVER_WEIGHT_NOTHING_STORABLE":"補給品買不下，請整理背包","SUPPLY_BUY_OVER_WEIGHT_NO_STORAGE":"補給品買不下，請整理背包或開啟自動存倉","SUPPLY_BUY_TRANSACTION_FAILED":"補給購買交易未能完成，請先核對背包與 Zeny","SUPPLY_CAPACITY_OR_ITEMS_UNRESOLVED":"補給後的容量限制或所需物品仍未解決，請檢查背包與補給設定","SUPPLY_INTENT_UNAVAILABLE":"補給請求資料暫時無法取得，無法接續這次補給","SUPPLY_INTERRUPTED_BY_TRAVEL":"補給已被這次傳送操作中斷，請核對角色位置與補給進度","SUPPLY_INVENTORY_SLOTS_BLOCKED":"背包空格不足，補給無法繼續，請先整理背包","SUPPLY_INVENTORY_WEIGHT_BLOCKED":"背包空間限制尚未解除，補給無法繼續","SUPPLY_PAID_ARRIVAL_RECONCILIATION_REQUIRED":"補給後付費傳送的抵達結果需要核對，請先確認角色位置與 Zeny，勿重送","SUPPLY_PARENT_INTENT_INVALID":"補給所接續的原始請求無效，暫時無法繼續補給","SUPPLY_RESTART_RETRY_REQUIRED":"伺服器重新啟動後，補給需要重新確認才能接續，請核對目前進度","SUPPLY_RESTART_ROUTE_UNAVAILABLE":"伺服器重新啟動後找不到可用補給路線，請檢查補給地點","SUPPLY_RETRY_PERSIST_FAILED":"補給重試紀錄未能保存，請先核對補給進度，勿重送","SUPPLY_RETURN_CLOCK_UNAVAILABLE":"暫時無法確認補給返回的時間條件，無法接續返回流程","SUPPLY_RETURN_DESTINATION_UNAVAILABLE":"補給後要返回的目的地目前無法使用","SUPPLY_RETURN_FARM_RESUME_FAILED":"補給返回後未能恢復掛機，請核對角色位置與掛機狀態","SUPPLY_RETURN_FUNDS_BLOCKED":"Zeny 不足，補給後無法支付返回費用","SUPPLY_RETURN_LIFECYCLE_CHANGED":"角色連線或控制狀態已變更，補給返回流程無法繼續","SUPPLY_RETURN_RECEIPT_PERSIST_FAILED":"補給返回的結果紀錄未能保存，請核對角色位置與 Zeny，勿重送","SUPPLY_RETURN_SAFE_LANDING_UNAVAILABLE":"補給返回地點附近沒有可安全落腳的位置","SUPPLY_RETURN_STATE_CONFIRM_FAILED":"補給返回後的狀態未能確認，請先核對角色位置與掛機狀態","SUPPLY_RETURN_TELEPORT_REJECTED":"伺服器拒絕了補給返回傳送，請確認目的地與角色狀態","SUPPLY_RETURN_TIMEOUT":"補給返回的抵達確認逾時，請先核對角色位置，勿重送","SUPPLY_SELL_ITEM_PROTECTED_OR_PRICE_UNAVAILABLE":"補給販售物品受到保護或售價無法確認，請檢查販售設定","SUPPLY_SELL_TRANSACTION_FAILED":"補給販售交易未能完成，請先核對背包與 Zeny","SUPPLY_SERVICE_DISABLED":"自動補給服務目前未啟用，請檢查補給設定","SUPPLY_SERVICE_ROUTE_FAILED":"前往補給服務的路線受阻，請核對角色位置與服務地點","SUPPLY_SHOP_ROUTE_UNAVAILABLE":"目前找不到前往補給商店的可用路線","SUPPLY_SHOP_UNAVAILABLE":"補給商店目前無法使用，請確認補給商店設定","SUPPLY_STAGE_INVALID":"補給流程階段無效，暫時無法接續補給","SUPPLY_STAGE_RETURN_UNAVAILABLE":"補給返回階段未能保存，請先核對補給進度與角色位置","SUPPLY_STAGE_SAVE_UNAVAILABLE":"補給流程階段未能保存，暫時無法接續前往補給地點","SUPPLY_STAGE_SHOP_UNAVAILABLE":"補給買賣階段未能保存，請先核對補給進度","SUPPLY_STAGE_STORAGE_UNAVAILABLE":"補給存倉階段未能保存，請先核對背包與倉庫物品","SUPPLY_STORAGE_CAPACITY_OR_TRANSACTION_FAILED":"補給存倉受到容量限制或交易未能完成，請核對背包與倉庫","SUPPLY_WITHDRAW_TARGET_UNMET":"倉庫領出的物品尚未達到補給目標，請檢查倉庫存量與補給設定","SUPPLY_WITHDRAW_TRANSACTION_FAILED":"補給領倉交易未能完成，請先核對背包與倉庫物品","TARGET_REJECTED_BY_NATIVE_POLICY":"所選訊息對象不符合伺服器規則，無法傳送","TEST_FIXTURE_COMMAND_CONFIRM_FAILED":"測試指令的執行結果未能確認，請先核對測試角色資料","TRANSPORT_ATTACH_FAILED":"未能接續傳送服務，請先核對角色目前位置與服務進度","TRANSPORT_DESTINATION_REJECTED":"傳送服務不接受所選目的地，請重新確認目的地","TRANSPORT_SERVICE_REJECTED":"伺服器拒絕了這次傳送服務，請確認服務條件與角色狀態","UNEQUIP_CONFIRM_STATE_FAILED":"卸下裝備後的狀態未能確認，請先核對目前裝備，勿重送","USE_ITEM_CONFIRM_STATE_FAILED":"使用道具後的狀態未能確認，請先核對道具數量與角色狀態，勿重送","VOICE_DURATION_EXCEEDS_MAX":"語音長度超過上限，請縮短後再傳送","VOICE_REJECTED_BY_NATIVE_POLICY":"語音受到伺服器聊天規則限制，無法傳送","VOICE_SENDER_IN_CHAT_ROOM":"角色正在聊天室中，暫時無法傳送這種語音訊息","VOICE_SENDER_MUTED":"角色目前被禁言，無法傳送語音訊息","WHISPER_BLOCKED":"這次密語受到限制，無法傳送給對方","WHISPER_RATE_LIMITED":"密語傳送過於頻繁，請稍候再傳送","WHISPER_SENDER_MUTED":"角色目前被禁言，無法傳送密語","WHISPER_TARGET_OFFLINE":"密語對象目前不在線上，無法傳送","atcommand_permission_denied":"目前沒有執行這項測試管理指令的權限","insufficient_status_points":"能力點數不足，無法完成這次配點","m1_fixture_audit_unavailable":"測試稽核紀錄暫時無法使用，無法核對測試資料變更","m1_fixture_authoritative_grant_failed":"伺服器未能完成測試物品發放，請先核對測試角色背包","m1_fixture_quantity_failed":"測試物品數量未能調整完成，請先核對測試角色背包","native_reset_rejected":"伺服器拒絕了這次重置，請確認目前角色與重置條件","reset_storage_unavailable":"重置資料暫時無法保存，請先核對角色點數與設定","skill_not_learnable":"目前不符合這個技能的學習條件，無法配點","stat_cap_reached":"這項能力值已達目前上限，無法繼續配點","FARM_RETURN_RESTRICTED":"目前地圖或角色狀態限制傳送，暫時無法返回掛機地圖","ATTACK_SKILL_NOT_ADMITTED":"攻擊技能不符合掛機使用條件，請檢查技能設定","ATTACK_SKILL_RANGE_INVALID":"攻擊技能的施放距離設定無效，請調整狩獵設定","ATTACK_SKILL_SLOTS_INVALID":"攻擊技能設定未通過。請到冒險 › 設定 › 技能檢查等級、怪物數與施放條件。","AUCTION_CANCEL_NOT_READY":"這筆拍賣尚未能取消，請先確認目前交易狀態","AUCTION_OWNER_MISMATCH":"這筆拍賣操作的所屬角色不符，請確認目前角色","AUCTION_RECONCILE_PENDING":"前一筆拍賣仍在核對中，請先等候原交易結果","AUCTION_RECONCILE_UNCERTAIN":"前一筆拍賣結果尚未確定，請先核對原交易，勿重送","CAPABILITY_NOT_NATIVE":"伺服器目前不支援這項補給或地圖切換能力","DEATH_RETURN_IN_PROGRESS":"角色正在死亡復原後返回，請等返回完成再選地圖，不用重設技能。","FARM_ALREADY_ACTIVE":"角色目前已在掛機中，無法重複開始","FARM_INTENT_MISSING":"缺少這次掛機的目的地設定，請重新選擇掛機地圖","FARM_MAP_ACCESS_RESTRICTED":"角色不符合這個掛機地圖的進入條件，請選擇其他地圖","FARM_MAP_LEVEL_TOO_LOW":"角色等級未達這個掛機地圖的要求，請選擇其他地圖","GACHA_BATCH_LIMIT":"這次轉蛋抽取或兌換數量超過單次上限，請減少數量","GACHA_BUSY":"前一筆轉蛋操作仍在處理中，請先等候結果","GACHA_CAPACITY_REJECTED":"背包空格不足，無法進行這次轉蛋操作","GACHA_CARD_NOT_ELIGIBLE":"所選物品不符合轉蛋卡片兌換規則，請重新選擇","GACHA_COUNTER_OVERFLOW":"轉蛋次數將超過可記錄的上限，無法繼續抽取","GACHA_DRAW_INVALID":"轉蛋抽取設定無效，請重新選擇抽取內容","GACHA_LIVE_STATUS_STALE":"角色即時狀態尚未同步，暫時無法進行轉蛋操作","GACHA_POOL_UNAVAILABLE":"轉蛋獎池暫時無法使用，請稍後再試","GACHA_RATIO_REMAINDER":"卡片數量不符合完整兌換比例，請調整兌換數量","GACHA_SOURCE_BOUND":"綁定卡片不能用來兌換轉蛋代幣","GACHA_SOURCE_EQUIPPED":"所選兌換物品處於裝備中，無法用來兌換轉蛋代幣","GACHA_SOURCE_IDENTITY_MISMATCH":"所選兌換物品的資料或數量已變更，請重新選擇","GACHA_SOURCE_RENTAL":"租賃卡片不能用來兌換轉蛋代幣","GACHA_SOURCE_UNTRADEABLE":"受交易限制的卡片不能用來兌換轉蛋代幣","GACHA_STORAGE_ACCOUNT_CONFLICT":"同帳號的其他角色正在使用相關資料，暫時無法進行轉蛋操作","GACHA_STORAGE_STALE":"倉庫物品已變更，請重新選擇要兌換的卡片","HP_POTION_CONTRACT_INVALID":"生命藥水使用設定無效，請檢查狩獵的補血設定","HUNT_SAFETY_CONTRACT_INVALID":"狩獵安全設定無效，請檢查保命與停止條件","HUNT_TARGET_UNAVAILABLE":"掛機目標目前無法使用，請重新選擇掛機地圖","MAIL_CLAIM_SLOTS_SHORT":"背包空格不足，無法領取這批信件附件","MAIL_CLAIM_STACK_LIMIT":"信件附件會超過物品堆疊上限，請先整理背包","MAIL_CLAIM_WEIGHT_SHORT":"背包剩餘空格不足，無法領取這批信件附件","MAIL_PRUNE_NOT_CONFIRMED":"信件清理的確認條件不符，請先核對信件與附件狀態","MATERIAL_PROVENANCE_AMBIGUOUS":"無法明確區分精煉測試材料與原有物品，暫時無法調整材料","NEXT_DESTINATION_JOURNEY_ENDED":"目前旅程已結束，無法再替這次旅程設定下一站","NO_ELIGIBLE_NORMAL_FARM_MONSTER":"這個地圖沒有符合掛機條件的一般魔物，請選擇其他地圖","PA_AUTOFARM_IDENTITY_UNBOUND":"自動掛機測試尚未綁定指定角色，無法開始測試","PROFILE_CONTRACT_INCOMPLETE":"狩獵設定缺少必要項目，請補齊後再開始掛機","PROFILE_CONTRACT_INVALID":"狩獵設定內容無效，請檢查並重新儲存設定","PROFILE_SKILL_EXECUTOR_UNAVAILABLE":"伺服器目前無法執行所選掛機技能設定，請檢查技能選擇","QUARANTINE_HUNT_BUSY":"角色正在載入或復原中，暫時無法重新開始掛機","QUARANTINE_HUNT_CHARACTER_ONLINE":"角色已在其他連線登入，暫時無法復原並開始掛機","QUEST_ALREADY_COMPLETED":"這個任務已完成，無法再次開始","QUEST_NOT_AVAILABLE_OR_PROFILE_INVALID":"任務目前不可接取或自動任務設定無效，請確認任務條件","QUEST_OBJECTIVE_MISMATCH":"所選任務目標與目前任務要求不符，請重新確認目標","QUEST_PREREQUISITE_INCOMPLETE":"尚未完成這個任務所需的前置條件","QUEST_SEQUENCE_ALREADY_ACTIVE":"這組連續任務已在進行中，無法重複開始","QUEST_SEQUENCE_ALREADY_COMPLETED":"這組連續任務已完成，無法再次開始","QUEST_SEQUENCE_BASELINE_FAILED":"無法建立連續任務的起始狀態，請先核對目前任務進度","QUEST_SEQUENCE_CONFLICT":"這組連續任務與目前任務狀態衝突，請先核對進度","QUEST_SEQUENCE_INVALID":"連續任務設定無效，請重新選擇任務","RECOVERY_NATIVE_COMMAND_PENDING":"先前指令仍在收尾，暫時無法復原角色，請先等候原結果","REFINE_FIXTURE_ALREADY_ACTIVE":"精煉測試已在進行中，請先處理原測試","REFINE_FIXTURE_BASELINE_INVALID":"精煉測試的原始基準資料無效，無法安全復原","REFINE_FIXTURE_CAPACITY_BLOCKED":"背包空格不足，無法準備精煉測試材料","REFINE_FIXTURE_LEGACY_STATE":"偵測到舊版精煉測試狀態，無法直接接續這次測試","REFINE_FIXTURE_MATERIAL_CONSUMED":"精煉測試材料已消耗，請核對目前測試裝備與材料","REFINE_FIXTURE_NOT_ACTIVE":"目前沒有進行中的精煉測試，無法執行測試清理","REFINE_FIXTURE_RECIPE_MISMATCH":"精煉測試配方與目前設定不符，無法繼續測試","REFINE_FIXTURE_RESIDUAL_REMOVED":"精煉測試的剩餘材料已清理，請核對測試角色背包","REFINE_FIXTURE_STORAGE_NOT_READY":"精煉測試所需的倉庫狀態尚未就緒","REFINE_FIXTURE_TARGET_AMBIGUOUS":"無法唯一辨識精煉測試裝備，請確認指定裝備的位置與識別資料","REFINE_FIXTURE_TARGET_INVALID":"指定裝備不符合精煉測試條件，請檢查測試裝備","REFINE_FIXTURE_TARGET_MISSING":"找不到指定的精煉測試裝備，請確認背包內容","REFINE_FIXTURE_TARGET_REFINE_MISMATCH":"指定裝備的精煉等級不符合測試要求","REFINE_FIXTURE_TARGET_UNCERTAIN":"精煉測試裝備的狀態尚未確定，請先核對裝備結果","REFINE_FIXTURE_ZENY_LIMIT":"精煉測試的金錢調整會超過 Zeny 上限，請檢查測試基準","SAVED_TOWN_DESTINATION_INVALID":"所選儲存城鎮無效，請重新選擇可用城鎮","SAVE_POINT_FIXED_WORLD_TREE":"儲存據點固定為世界樹，無法改設其他地點","SELF_RECOVERY_SKILL_SLOTS_INVALID":"自身回復技能設定未通過。請到冒險 › 設定 › 技能重選回復技能和血量門檻。","STORAGE_ACCOUNT_CONFLICT":"同帳號的其他角色正在使用倉庫，請等該操作結束後再使用","SUPPLY_ITEM_LOW":"補給物品不足，請先確認補給設定與物品來源","SUPPLY_ITEM_NOT_REQUIRED":"目前不需要補充這個物品，請重新確認補給需求","SUPPLY_PAID_ARRIVAL_UNAVAILABLE":"找不到可接續的補給付費傳送紀錄，請先核對角色位置與原操作","SUPPLY_PAYLOAD_INVALID":"補給操作內容無效，請重新確認補給設定","SUPPLY_RETRY_LIMIT":"補給重試次數已達上限，請先檢查補給受阻原因","SUPPLY_SHOP_ROUTE_INVALID":"補給商店路線設定無效，請重新選擇補給商店","SUPPLY_STATE_UNAVAILABLE":"補給狀態暫時無法取得，請稍後再確認","SUPPLY_TARGET_INVALID":"補給目標設定無效，請重新確認補給地點與物品","TOWN_DESTINATION_REQUIRED":"這項傳送需要選擇城鎮目的地，請重新選擇","admin_auth_required":"這項操作需要有效的管理員授權，目前無法執行","admin_character_account_mismatch":"這個角色不屬於目前的帳號，管理操作沒有執行","admin_character_audit_unavailable":"管理操作的紀錄暫時無法寫入，操作沒有執行，請稍後再試","admin_character_conflict":"這個角色正在處理其他操作，管理操作沒有執行，請稍後再試","admin_character_not_resident":"這個角色目前沒有載入，無法卸載","admin_character_not_unloaded":"這個角色還在使用中，請先卸載後再重新載入","admin_character_player_connected":"玩家正在遊戲中，為避免中斷已拒絕這項管理操作","admin_character_reload_failed":"這個角色重新載入失敗，請稍後再試或聯絡管理員","economy_fixture_audit_unavailable":"經濟測試稽核紀錄暫時無法使用，無法核對測試變更","economy_fixture_basic_skill_unavailable":"經濟測試所需的基本技能尚未就緒，請檢查測試角色技能","economy_fixture_cleanup_precondition_failed":"尚未符合經濟測試的清理條件，請核對測試角色狀態","economy_fixture_preimage_or_capacity_blocked":"經濟測試缺少原始資料或容量不足，無法安全調整物品","economy_fixture_storage_not_ready":"經濟測試所需的倉庫狀態尚未就緒","fixture_gm_group_unavailable":"測試所需的管理權限群組無法使用，暫時無法執行測試指令","fixture_lifecycle_conflict":"測試角色的連線或控制狀態已變更，無法執行這次測試指令","life_schema_unavailable":"角色復原所需的狀態資料尚未就緒，暫時無法復原","m1_fixture_authority_denied":"目前沒有準備指令驗收測試資料的權限","m1_fixture_capacity_blocked":"背包空格不足，無法準備指令驗收測試資料","m1_fixture_invalid_payload":"指令驗收測試的準備參數無效，請確認測試設定","m1_fixture_item_protected":"指定測試物品受到保護，無法調整該物品","m1_fixture_item_unavailable":"指定的驗收測試物品目前無法使用，請檢查物品設定","m1_fixture_quantity_invalid":"驗收測試物品的指定數量無效，請調整測試參數","refine_fixture_audit_unavailable":"精煉測試稽核紀錄暫時無法使用，無法核對測試變更","reset_cooldown_active":"角色重置仍在冷卻中，請等冷卻結束後再操作","resident_test_character_required":"這項測試需要由伺服器接管且在線的測試角色","test_fixture_audit_unavailable":"測試指令稽核紀錄暫時無法使用，無法核對指令結果","test_fixture_command_scope_denied":"這項指令不在允許的測試範圍內，無法執行","test_fixture_identity_required":"缺少必要的測試身分資料，無法執行測試指令","test_fixture_mail_invalid":"測試信件內容無效，請確認信件與附件參數","test_fixture_target_protected":"指定對象受到測試保護，無法對其執行測試指令","test_fixture_target_unregistered":"指定對象尚未登記為可用測試對象，無法執行測試指令","FARM_ARRIVAL_SUPERSEDED":"這次操作已被取代，請以角色目前狀態為準","AMMO_REQUIRED":"彈藥欄是空的。背包裡有箭或子彈也要先裝備，再按「玩家狩獵」。","AMMO_UNAVAILABLE":"裝備的彈藥已用完，請補充後再開始","AMMO_TYPE_MISMATCH":"裝備的彈藥種類與武器不符，請換成正確的彈藥後再開始","SUPPLY_POLICY_UNAVAILABLE":"補給設定暫時無法讀取，請稍後再開始","SUPPLY_SERVICE_UNAVAILABLE":"補給的商店或倉庫暫時無法使用，請稍後再開始","SUPPLY_TARGET_NOT_REACHED":"補給數量沒有補齊，請檢查金錢與商店後再開始","RELOCATION_FAILED":"前往目的地失敗，請核對角色位置後再開始","RELOCATION_LEG_INVALID":"移動路線的階段不正確，請重新開始","RELOCATION_RESUME_FARM_FAILED":"回到掛機地圖後沒有恢復掛機，請再開始一次","POST_DEATH_RESUME_FARM_FAILED":"死亡返回後沒有恢復掛機，請再開始一次","SUPPLY_INTENT_PERSIST_FAILED":"補給設定沒有保存成功，請稍後再開始","REFINE_RESULT_UNKNOWN":"精煉結果尚未確認，請先核對裝備","OVERWEIGHT":"背包空間不足，無法繼續，請先整理背包","STALE_STORAGE_GENERATION":"倉庫內容剛更新，這次存取沒有完成，請核對後再試","STORAGE_RESULT_UNKNOWN":"倉庫操作的結果尚未確認，請先核對倉庫與背包","NAVIGATION_DEAD":"移動途中角色死亡，移動已停止","ROUTE_TIMEOUT":"移動逾時還沒有抵達，請核對角色位置後再試","MAP_ATTACH_FAILED":"角色沒有進入地圖，移動無法繼續，請稍後再試","UNEXPECTED_MAP":"角色到了非預期的地圖，移動已停止，請核對位置後再試","INVALID_DESTINATION":"移動目的地無效，請重新選擇","ROUTE_PORTAL_UNREACHABLE":"路線上的傳送點到不了，請重新選擇可到達的目的地","SAME_MAP_PORTAL_DESTINATION_MISSING":"同張地圖的傳送出口找不到，移動已停止，請重新選擇目的地","STUCK_RETRY_EXHAUSTED":"角色卡住，無法繼續移動，請換個位置後再試","PATH_RETRY_EXHAUSTED":"找不到可走的路，無法繼續移動，請換個位置後再試","DEATH_MAINTENANCE_UNAVAILABLE":"死亡後的整理無法進行，已留在世界樹待機，請稍後再開始","FREQUENT_DEATH_STANDBY":"短時間內死亡次數過多，已留在世界樹待機，請換一張比較安全的地圖或稍後再開始","DEATH_RETURN_FUNDS_BLOCKED":"Zeny 不足，死亡後無法返回掛機地圖","DEATH_MAINTENANCE_INTENT_PERSIST_FAILED":"死亡後的整理設定沒有保存成功，已留在世界樹待機，請稍後再開始","DEATH_RESPAWN_IDLE":"角色已在存檔點復活，沒有自動返回，請再開始掛機","DEATH_RETURN_BLOCKED":"死亡後無法返回掛機地圖，請核對位置與設定後再開始","INVENTORY_MAJOR_OVERWEIGHT":"背包空間受限，已暫停攻擊，請整理背包，空間足夠後會自動繼續","INVENTORY_STOP_PICKUP_SLOTS":"背包滿了，東西撿不起來","INVENTORY_STOP_PICKUP_WEIGHT":"背包空間受限，暫停撿取物品，請先整理背包","AUTO_FARM_RESTORE_INVALID":"重啟後掛機設定無法還原，請重新設定後再開始","FARM_RESTORE_INVALID":"保存的掛機設定無法讀取，請重新設定後再開始","SUPPLY_RESTART_INTENT_INVALID":"重啟後補給設定無法還原，請重新設定後再開始","QUARANTINE_READMISSION_CONFIRMED":"角色已恢復可操作，先前的掛機沒有自動接續，請再開始","RECOVERY_BLOCKED_NO_LEGAL_ACTION":"沒有可以執行的恢復方式，請檢查藥水與設定","FARM_CHASE_NO_PROGRESS":"追擊目標一直沒有進展，請換個位置或目標再開始","ACCOUNT_AUTOMATION_LIMIT":"這個帳號同時掛機的角色數已達上限，請先讓其他角色停止後再開始","INITIAL_HUNT_RULES_INVALID":"初次掛機的設定無效，沒有開始，請重新設定","FARM_INTENT_INVALID":"狩獵設定未通過，沒有開始掛機。請到冒險 › 設定 › 技能檢查攻擊方式和條件，儲存後重選地圖。","INITIAL_HUNT_OFF_TARGET":"角色不在初次掛機的地圖上，沒有開始，請先移動到位","INITIAL_HUNT_SUPPLY_REQUIRED":"初次掛機前需要先補給，請補完後再開始","CARD_SYNTHESIS_BATCH_INVALID":"卡片合成次數不符，這次合成沒有進行，請重新選擇","CARD_SYNTHESIS_CARD_NOT_OPEN":"選的卡片含未開放合成的卡片，這次合成沒有進行","CARD_SYNTHESIS_CROSS_POOL":"選的卡片含其他卡池的卡片，這次合成沒有進行","CARD_SYNTHESIS_INPUT_BOUND":"選的卡片含綁定卡片，這次合成沒有進行","CARD_SYNTHESIS_INPUT_COUNT_INVALID":"選的卡片數量不符，這次合成沒有進行","CARD_SYNTHESIS_INPUT_RENTAL":"選的卡片含租賃卡片，這次合成沒有進行","CARD_SYNTHESIS_INPUT_UNTRADEABLE":"選的卡片含交易限制的卡片，這次合成沒有進行","CARD_SYNTHESIS_RESULT_UNKNOWN":"卡片合成的結果尚未確認，請先查看背包，不要重複合成","COLLECT_ITEM_TIMEOUT":"任務要收集的物品逾時沒有收齊，請核對任務進度","DEATH_RECOVERY_FAILED":"任務途中角色死亡後沒有恢復，請核對角色狀態與任務進度","RECOVERY_FAILED":"任務途中的恢復沒有成功，請核對角色狀態與任務進度","SUPPLY_RECOVERY_FAILED":"任務途中的補給沒有成功，請檢查補給設定與任務進度","DEATH_RETURN_CLOCK_UNAVAILABLE":"暫時無法確認返回的時間條件，死亡後沒有返回掛機地圖","DEATH_RETURN_DESTINATION_UNAVAILABLE":"掛機地圖目前無法傳送，死亡後沒有返回，請改選地圖","DEATH_RETURN_FARM_RESUME_FAILED":"死亡後已返回掛機地圖，但沒有恢復掛機，請核對角色位置後再開始","DEATH_RETURN_LIFECYCLE_CHANGED":"角色連線或控制狀態已改變，死亡後的返回沒有繼續","DEATH_RETURN_RECEIPT_PERSIST_FAILED":"死亡後返回的結果紀錄沒有保存，請核對角色位置與 Zeny，不要重複傳送","DEATH_RETURN_SAFE_LANDING_UNAVAILABLE":"掛機地圖找不到安全落點，死亡後沒有返回，也沒有扣費","DEATH_RETURN_STATE_CONFIRM_FAILED":"死亡後返回的狀態沒有確認，請先核對角色位置","DEATH_RETURN_TELEPORT_REJECTED":"死亡後返回掛機地圖的傳送失敗，角色留在原地，沒有扣費","DEATH_RETURN_TIMEOUT":"死亡後返回的抵達確認逾時，請先核對角色位置，不要重複傳送","INITIAL_HUNT_TAKEOVER_FAILED":"角色交給伺服器代管沒有完成，初次狩獵沒有開始，請按玩家狩獵","INVENTORY_CAPACITY_REJECTED":"背包空間不足，這次領出沒有完成，請先整理背包","INVENTORY_FULL":"背包沒有空格，請先整理背包","MERCHANT_RESULT_UNKNOWN":"商店買賣的結果尚未確認，請先核對背包與 Zeny，不要重複操作","QUEST_ACCEPT_REJECTED":"接取任務被拒絕，請確認任務條件","QUEST_CHARACTER_DEAD":"任務途中角色死亡，任務沒有完成","QUEST_COMBAT_START_FAILED":"任務需要的戰鬥沒有開始，請核對角色位置與任務進度","QUEST_COMPLETE_NPC_CLICK_FAILED":"交付任務時沒有和 NPC 對話成功，請核對角色位置","QUEST_COMPLETE_REJECTED":"交付任務被拒絕，請確認任務條件是否已完成","QUEST_MAP_ATTACH_FAILED":"任務途中角色沒有進入地圖，請核對角色位置","QUEST_NAVIGATION_ARRIVAL_MISMATCH":"任務移動抵達的位置與預期不符，請核對角色位置","QUEST_NAVIGATION_STEP_INVALID":"任務移動的路線步驟無效，請核對任務進度","QUEST_NPC_CLICK_FAILED":"任務途中沒有和 NPC 對話成功，請核對角色位置","QUEST_NPC_MISSING":"找不到任務要對話的 NPC，請核對任務進度","QUEST_REWARD_NOT_CONFIRMED":"任務獎勵尚未確認，請先查看背包與任務進度","QUEST_ROUTE_FAILED":"找不到前往任務地點的路線，請核對角色位置","QUEST_SEQUENCE_COMBAT_MAP_MISMATCH":"連續任務的戰鬥地圖與目前地圖不符，請核對角色位置","QUEST_SEQUENCE_COMBAT_START_FAILED":"連續任務需要的戰鬥沒有開始，請核對任務進度","QUEST_SEQUENCE_DIALOG_NEXT_FAILED":"連續任務的對話沒有接下去，請核對任務進度","QUEST_SEQUENCE_DIALOG_STATE_MISMATCH":"連續任務的對話狀態與預期不符，請核對任務進度","QUEST_SEQUENCE_EXPECTED_MAP_MISMATCH":"連續任務預期的地圖與目前地圖不符，請核對角色位置","QUEST_SEQUENCE_FARM_UNTIL_MAP_MISMATCH":"連續任務要狩獵的地圖與目前地圖不符，請核對角色位置","QUEST_SEQUENCE_FARM_UNTIL_START_FAILED":"連續任務需要的狩獵沒有開始，請核對任務進度","QUEST_SEQUENCE_FRAME_DEPTH":"連續任務的步驟層數超過限制，請重新選擇任務","QUEST_SEQUENCE_FRAME_INVALID":"連續任務的步驟設定無效，請重新選擇任務","QUEST_SEQUENCE_INVALID_MENU":"連續任務的對話選項無效，請核對任務進度","QUEST_SEQUENCE_ITEM_MISSING":"連續任務需要的物品不在背包裡，請確認物品","QUEST_SEQUENCE_ITEM_USE_REJECTED":"連續任務使用物品被拒絕，請確認物品與角色狀態","QUEST_SEQUENCE_MENU_SELECT_FAILED":"連續任務的對話選項沒有選成功，請核對任務進度","QUEST_SEQUENCE_NPC_CLICK_FAILED":"連續任務沒有和 NPC 對話成功，請核對角色位置","QUEST_SEQUENCE_NPC_MAP_INVALID":"連續任務的 NPC 所在地圖無效，請核對任務進度","QUEST_SEQUENCE_NPC_MISSING":"找不到連續任務要對話的 NPC，請核對任務進度","QUEST_SEQUENCE_NPC_RANGE_INVALID":"連續任務的 NPC 不在可對話的距離內，請核對角色位置","QUEST_SEQUENCE_REWARD_MISSING":"連續任務的獎勵沒有出現在背包，請先查看背包與任務進度","QUEST_SEQUENCE_ROUTE_FAILED":"找不到連續任務下一步的路線，請核對角色位置","QUEST_SEQUENCE_STATE_MISMATCH":"連續任務的進度與預期不符，請核對任務進度","QUEST_STEP_TIMEOUT":"任務步驟逾時沒有完成，請核對任務進度","REFINE_REJECTED":"精煉被拒絕，請確認裝備、材料與費用","REWARD_INVENTORY_FULL":"背包空間不足，任務獎勵無法領取，請先整理背包","STALE_INVENTORY_GENERATION":"背包剛更新，這次操作沒有完成，請核對後再試","STORAGE_ADMISSION_REJECTED":"此道具目前無法存入倉庫，請確認道具限制與倉庫空間。","SUPPLY_WEIGHT_INVALID":"藥水補給的百分比設定有誤，請重新設定補給","TARGET_MONSTER_UNRESOLVED_OR_TIMEOUT":"任務要打的魔物找不到或逾時沒有打完，請核對任務進度","UNSPECIFIED":"伺服器沒有提供原因，請核對角色目前狀態後再開始","WEIGHT_LIMIT":"背包空間不足，這次合成沒有進行，請先整理背包","WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE":"傳送冷卻無法記錄，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_AUTHORITY_CHANGED":"傳送前角色的控制狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PREPARE_LOST":"傳送準備途中被中斷，沒有傳送，也沒有扣費，請重新操作。","WORLD_MAP_TELEPORT_PREPARE_NOT_SENT":"傳送沒有送出（伺服器連線中斷），沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PREPARE_REFUSED":"傳送準備時角色狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED":"目的地無法落腳或 Zeny 不足，沒有傳送，也沒有扣費。","WORLD_MAP_TELEPORT_REJECTED":"傳送失敗，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT":"傳送前角色狀態或位置已改變，沒有傳送，也沒有扣費，請重新操作。"},"scopes":{"wardrobe":{"class_restricted":"目前的職業不能穿這件時裝","not_equippable":"這件不能穿在這個部位","item_not_found":"背包裡找不到這件時裝，可能已經變動","invalid_transition":"角色現在不能換時裝，請稍後再試"},"portable":{"SERVICE_CHARACTER_DEAD":"角色倒下了，復活後再試","STORAGE_NOT_READY":"倉庫還在存檔，請稍後再試","STORAGE_OPEN_REJECTED":"倉庫沒有打開，東西沒有動，請再試一次","STORAGE_FULL":"倉庫沒有空格了","STORAGE_STACK_FULL":"這種道具在倉庫已經疊到上限","STORAGE_ITEM_REJECTED":"這個道具不能存取","STORAGE_EQUIPPED_ITEM_REJECTED":"裝備中的道具不能存","INVENTORY_CAPACITY_REJECTED":"背包滿了","BUY_ITEM_OR_CAPACITY_REJECTED":"背包滿了","INVENTORY_IDENTITY_MISMATCH":"道具已經變動，請重新選擇","STORAGE_IDENTITY_MISMATCH":"道具已經變動，請重新選擇","STALE_INVENTORY_SLOT":"道具已經變動，請重新選擇","INVENTORY_ITEM_MISMATCH":"道具已經變動，請重新選擇","INVENTORY_QUANTITY_INVALID":"道具已經變動，請重新選擇","STALE_INVENTORY_GENERATION":"道具已經變動，請重新選擇","SELL_ITEM_NOT_FOUND":"道具已經變動，請重新選擇","ITEM_LOCKED":"有上鎖的道具，請先解鎖","SELL_RESTRICTED_OR_INVALID":"有不能賣的道具","SELL_PRICE_OR_ZENY_CAP_REJECTED":"賣出後 Zeny 會超過上限，沒有賣出","SHOP_OPEN_REJECTED":"商店沒有打開，請再試一次","BUY_ITEM_NOT_IN_SHOP":"商店沒有賣這個","INSUFFICIENT_ZENY":"Zeny 不夠","RUNTIME_RESTARTED_INTERRUPTED":"連線中斷，東西沒有動，請再試一次","OWNERSHIP_RELEASE":"連線中斷，東西沒有動，請再試一次","AGENT_QUARANTINED_INTERRUPTED":"連線中斷，東西沒有動，請再試一次","STORAGE_RESULT_UNKNOWN":"結果無法確認，請看目前的背包和倉庫","MERCHANT_RESULT_UNKNOWN":"結果無法確認，請看目前的背包和倉庫","RUNTIME_RESTARTED_RESULT_UNKNOWN":"結果無法確認，請看目前的背包和倉庫","STORAGE_LOADING":"倉庫開啟中…"},"huntRoute":{"START":"遊戲伺服器已受理，正在開始掛機","TRAVEL":"遊戲伺服器已受理，正在前往掛機地圖","SUPPLY":"遊戲伺服器已受理，先補給，完成後會自動前往掛機地圖"},"worldMapFarm":{"NEXT_DESTINATION_SET":"補給完成後會前往 {name}","START":"已在 {name}，正在開始掛機","SUPPLY":"已保留 {name}，正在完成補給並等待返程掛機","TRAVEL":"正在前往 {name}，抵達後自動開始掛機","FINISHED":"這次傳送已結束，請以角色目前位置為準"},"standby":{"STORAGE_FULL":"倉庫已滿，請整理倉庫","INVENTORY_FULL_NO_STORAGE":"背包格數已滿，請整理背包或開啟自動存倉","INVENTORY_FULL_NOTHING_STORABLE":"背包格數已滿，請整理背包","SUPPLY_RETRY_EXHAUSTED":"補給重試已用盡，掛機已停止，請檢查補給設定","STORAGE_ITEM_REJECTED":"有物品無法存入倉庫，掛機已停止，請檢查背包物品"},"item":{"slot_conflict":"這個部位已穿著其他裝備，請先卸下原本的裝備","class_restricted":"目前的職業不能穿這件裝備","not_equippable":"這個道具目前無法穿上","already_equipped":"這件裝備已經穿在身上","not_equipped":"這件裝備目前沒有穿著","invalid_item":"找不到這個道具，背包可能已變動","item_not_found":"找不到這個道具，背包可能已變動","stale_inventory":"背包剛更新，請再操作一次","STALE_INVENTORY_GENERATION":"背包剛更新，請再操作一次","item_not_usable":"角色目前無法使用這個道具","card_not_card":"選擇的道具不是卡片","target_not_cardable":"這件裝備沒有可插卡的孔","target_not_identified":"裝備尚未鑑定，不能插卡","target_equipped":"裝備穿著中，請先卸下再插卡","no_free_card_slot":"這件裝備的卡片孔已滿","card_incompatible":"這張卡片不能插在這件裝備上","native_rejected":"伺服器拒絕了這次道具操作"},"skill":{"insufficient_skill_points":"技能點數不足","insufficient_points":"技能點數不足","skill_max_level":"這個技能已達等級上限","skill_cap_reached":"這個技能已達等級上限","skill_not_available":"目前無法學習這個技能","skill_prerequisite_not_met":"尚未符合技能學習條件"},"farmRoute":{"farm_route_unavailable":"目前無法自動前往此掛機地圖","farm_target_invalid":"目前無法自動前往此掛機地圖","hub_unreachable":"目前無法自動前往此掛機地圖","route_unavailable":"目前無法自動前往此掛機地圖","no_direct_route":"目前無法自動前往此掛機地圖","route_unrepresentable":"目前無法自動前往此掛機地圖","service_destination_unavailable":"目前無法自動前往此掛機地圖","post_service_route_unreachable":"目前無法自動前往此掛機地圖","SUPPLY_REQUIRED":"角色需要先完成補給，所選掛機地圖已保留","SUPPLY_PREFLIGHT_UNAVAILABLE":"補給狀態暫時無法確認，所選掛機地圖已保留","SUPPLY_HOME_REQUIRED":"請先設定有效的儲存主城；所選掛機地圖已保留","SUPPLY_SERVICE_UNAVAILABLE":"城內服務暫時無法使用；所選掛機地圖已保留","SUPPLY_POLICY_UNAVAILABLE":"補給規則暫時無法確認；所選掛機地圖已保留","SUPPLY_NOT_REQUIRED":"補給需求已解除；正在重新確認切圖","farm_map_not_released":"此地圖尚未開放自動掛機","ATTACK_SKILL_CONDITION_UNSUPPORTED":"攻擊技能設定含掛機不支援的條件（例如「對自身施放」），請到技能設定調整後再試","farm_relocation_in_progress":"上一次傳送仍在處理中，請稍候再試"},"serviceEntry":{"COMMAND_NOT_DELIVERED":"沒有送達，請再試一次","RECOVERY_NATIVE_COMMAND_PENDING":"先前指令仍在收尾，暫時無法復原角色，請先等候原結果","SERVICE_CANCEL_COMMAND_UPDATE_FAILED":"服務取消沒有完成，請稍後再試","STORAGE_ADMISSION_REJECTED":"此道具目前無法存入倉庫，請確認道具限制與倉庫空間。","SUPPLY_STAGE_SAVE_UNAVAILABLE":"補給流程狀態無法保存，請核對角色現況。","SERVICE_ENTRY_COMBAT_RESTRICTED":"決鬥或 PK 狀態中無法進入服務。","SERVICE_ENTRY_DUEL_RESTRICTED":"角色正在決鬥中，無法前往服務。請先結束或離開決鬥後再重試。","SERVICE_ENTRY_PK_RESTRICTED":"角色處於 PK 狀態，無法前往服務。請等 PK 狀態解除後再重試。","SERVICE_ENTRY_ACTIVITY_BUSY":"角色正在執行其他行動（任務、對話、移動、補給或其他服務），請等目前行動結束後再重試。","SERVICE_ENTRY_SCHEMA_UNAVAILABLE":"服務資料尚未就緒，請稍後再重試。","SERVICE_ENTRY_NPC_UNAVAILABLE":"服務 NPC 目前無法使用，請稍後再重試。","SERVICE_ENTRY_COOLDOWN":"前往服務的冷卻時間尚未結束，請稍候幾秒再重試。","SERVICE_ENTRY_REQUEST_TOO_EARLY":"前往服務的請求過於頻繁，請稍候幾秒再重試。","invalid_payload":"服務請求內容無效，請重新整理頁面後再重試。","invalid_transition":"角色目前的狀態無法前往服務，請先停止自動行動後再重試。","storage_error":"伺服器暫時無法保存角色狀態，請稍後再重試。","not_found":"找不到角色的自動代理狀態，請重新整理頁面後再重試。","stale_revision":"角色狀態已更新，請重新整理後再重試。","ownership_conflict":"角色目前由其他控制端操作，無法前往服務。","already_owned":"角色目前由其他控制端操作，無法前往服務。","active_client":"角色目前在遊戲客戶端登入中，無法由網頁前往服務。","active_openkore":"角色目前由舊版自動程式控制，無法前往服務。","agent_not_owner":"角色自主尚未接管此角色，請先確認角色自主狀態。","SERVICE_CHARACTER_DEAD":"角色已死亡，請先復活後再前往服務。","SERVICE_ENTRY_ORIGIN_CHANGED":"角色在出發前已移動到其他地圖，請重新開啟服務。","SERVICE_ENTRY_ARRIVAL_UNCONFIRMED":"無法確認角色已抵達服務位置，請重試核對。","SERVICE_ENTRY_FALLBACK_UNAVAILABLE":"目前所在地圖無法傳送到服務處，請移動到一般城鎮或野外後再重試。","SERVICE_ENTRY_MAP_RESTRICTED":"目前所在地圖（攻城、對戰或副本）禁止傳送到服務處。","SERVICE_ENTRY_TELEPORT_RESTRICTED":"目前所在地圖或角色狀態禁止傳送，請移動到其他地圖後再重試。","SERVICE_ENTRY_NO_LEGAL_CELL":"服務處附近沒有可站立的位置，請稍後再重試。","SERVICE_ENTRY_TELEPORT_REJECTED":"傳送到服務處被拒絕，請稍後再重試。","SERVICE_ENTRY_STATE_INVALID":"服務流程狀態異常，請重新開啟服務。","SERVICE_ENTRY_RESTART_INTERRUPTED":"伺服器重新啟動中斷了前往服務的流程，請重新開啟服務。","SERVICE_ENTRY_RESULT_UNKNOWN":"前往服務的結果無法確認，角色已暫停保護，請稍後重新核對。","SERVICE_TIMEOUT":"前往服務逾時，請重試。","SERVICE_STUCK":"角色在前往服務途中受阻，請重試。","SERVICE_UNREACHABLE":"找不到前往服務處的路徑，請重試。","SERVICE_EXECUTING_CAS_FAILED":"服務流程狀態保存失敗，角色已暫停保護，請稍後重新核對。","SERVICE_LIFECYCLE_INVALID":"角色已離線或控制權變更，前往服務已中止。","SERVICE_FAILURE_STATE_CAS_FAILED":"服務失敗狀態保存失敗，角色已暫停保護，請稍後重新核對。","SERVICE_ENTRY_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","SERVICE_ENTRY_CONFIRM_FAILED":"前往服務未完成，角色位置以地圖為準。","AGENT_QUARANTINED_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","RUNTIME_RESTARTED_INTERRUPTED":"前往服務被中斷，角色位置以地圖為準。","AGENT_QUARANTINED_RESULT_UNKNOWN":"結果未定，勿重送","RUNTIME_RESTARTED_RESULT_UNKNOWN":"結果未定，勿重送","SERVICE_ENTRY_INTENT_INVALID":"服務請求內容無效，請重新整理頁面後再重試。","SERVICE_ENTRY_BUSY":"前一次前往服務仍在處理中，請稍候再重試。","SERVICE_ENTRY_RATE_LIMIT":"前往服務的請求過於頻繁，請稍候幾秒再重試。","SERVICE_ENTRY_CAPACITY":"服務入口目前人數較多，請稍後再重試。","SERVICE_ENTRY_ADMISSION_UNAVAILABLE":"服務入口暫時無法使用，請稍後再重試。","idempotency_conflict":"同一請求內容不一致，請重新整理頁面後再重試。","login_required":"登入已失效，請重新登入。","ownership_not_found":"找不到角色的自動代理狀態，請重新整理頁面後再重試。","command_not_found":"找不到這次前往服務的請求紀錄，請重試。","SERVICE_ENTRY_REJECTED":"伺服器拒絕前往服務，請重試。","SERVICE_ENTRY_WAIT_TIMEOUT":"等待伺服器確認逾時，請重試核對。","SERVICE_CHARACTER_UNAVAILABLE":"目前沒有可用的角色，請先選擇角色。","SERVICE_IDENTITY_WAIT_TIMEOUT":"角色資料載入逾時，請重試。","SERVICE_PREVIOUS_ENTRY_PENDING":"前一次服務仍在核對，請返回該服務重試。","SERVICE_PREVIOUS_FAILURE_UNRESOLVED":"前一次服務失敗的狀態尚未解除，請稍候再重試。","SERVICE_PRESENTATION_INVALID":"服務畫面紀錄無效，請重新整理頁面後再重試。","SERVICE_OWNER_UNAVAILABLE":"角色自主尚未接管此角色，請先確認角色自主狀態。","SERVICE_CONTROLLER_UNAVAILABLE":"角色即時狀態尚未就緒，請重試。","SERVICE_RECEIPT_MISMATCH":"伺服器回應與這次請求不符，請重試核對。","SERVICE_STATUS_UNKNOWN":"伺服器回應狀態無法辨識，請重試核對。","SERVICE_CONTEXT_UNAVAILABLE":"服務畫面尚未就緒，請重新整理頁面。","SERVICE_SURFACE_UNAVAILABLE":"服務畫面尚未就緒，請重試。","SERVICE_SNAPSHOT_PENDING":"服務資料同步中，請按重試。","COMMAND_UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準","WORLD_TREE_TELEPORT_BUSY":"另一個世界樹傳送正在進行，請等目前傳送結束後再重試。","SUPPLY_IN_PROGRESS":"伺服器尚未能中斷補給，請稍後再重試。","WORLD_MAP_TELEPORT_PREPARE_REFUSED":"傳送準備時角色狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PREPARE_LOST":"傳送準備途中被中斷，沒有傳送，也沒有扣費，請重新操作。","WORLD_MAP_TELEPORT_PREPARE_NOT_SENT":"傳送沒有送出（伺服器連線中斷），沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT":"傳送前角色狀態或位置已改變，沒有傳送，也沒有扣費，請重新操作。","WORLD_MAP_TELEPORT_AUTHORITY_CHANGED":"傳送前角色的控制狀態已改變，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED":"目的地無法落腳或 Zeny 不足，沒有傳送，也沒有扣費。","WORLD_MAP_TELEPORT_REJECTED":"傳送失敗，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_TELEPORT_STORAGE_NOT_ADMITTED":"傳送資料尚未就緒，沒有傳送，也沒有扣費，請稍後再試。","WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE":"傳送冷卻無法記錄，角色留在原地，沒有扣費，請稍後再試。","WORLD_MAP_DESTINATION_UNAVAILABLE":"目的地目前無法傳送，請改選其他地點或稍後再試。","WORLD_MAP_SAFE_LANDING_UNAVAILABLE":"目的地附近找不到可安全落腳的位置，沒有傳送，請稍後再試。","INSUFFICIENT_ZENY":"Zeny 不足，沒有傳送，也沒有扣費。","ATTACK_SKILL_MONSTERS_CONDITION_UNSUPPORTED":"怪物數門檻無效。請到冒險 › 設定 › 技能重選怪物數，或選「不限隻數」。","ATTACK_SKILL_LEVEL_INVALID":"攻擊技能等級無效。請到冒險 › 設定 › 技能重新選擇已學等級。","ATTACK_SKILL_ID_UNSUPPORTED":"找不到攻擊技能。請到冒險 › 設定 › 技能重新加入已學的招式。","ATTACK_SKILL_PERCENT_CONDITION_UNSUPPORTED":"攻擊技能的血量或魔力門檻無效。請到冒險 › 設定 › 技能重新選擇條件。","PROFILE_SKILL_ONLY_REQUIRES_SKILL":"「只用技能」需要啟用攻擊技能。請到冒險 › 設定 › 技能選招，或改用普攻。","PROFILE_HYBRID_REQUIRES_BOTH":"「普攻＋技能」需要同時開啟兩者。請到冒險 › 設定 › 技能重選攻擊方式。","PROFILE_NO_ATTACK_METHOD":"普攻已關閉，無法出發。請到冒險 › 設定 › 技能重選攻擊方式。","ATTACK_SKILL_SLOTS_REQUIRE_SKILL_ENABLED":"攻擊技能與攻擊方式不符。請到冒險 › 設定 › 技能選擇「普攻＋技能」或「只用普攻」並儲存。","ATTACK_SKILL_SLOTS_INVALID":"攻擊技能設定未通過。請到冒險 › 設定 › 技能檢查等級、怪物數與施放條件。","SELF_RECOVERY_SKILL_SLOTS_INVALID":"自身回復技能設定未通過。請到冒險 › 設定 › 技能重選回復技能和血量門檻。","FARM_INTENT_INVALID":"狩獵設定未通過，沒有傳送。請到冒險 › 設定 › 技能檢查攻擊方式和條件，儲存後重選地圖。","ACCOUNT_AUTOMATION_LIMIT":"這個帳號同時掛機的角色數已達上限，請先讓其他角色停止後再試。","STALE":"角色狀態已更新，請重新整理後再重試。","SUPPLY_INTENT_PERSIST_FAILED":"補給設定保存失敗，沒有傳送，請稍後再試。"},"teleport":{"invalid_transition":"角色目前正在進行其他行動（任務、對話、移動或自動行動），無法傳送，請等目前行動結束後再重試。","ownership_conflict":"角色目前由其他控制端操作，無法傳送。","already_owned":"角色目前由其他控制端操作，無法傳送。","active_client":"角色目前在遊戲客戶端登入中，無法由網頁傳送。","active_openkore":"角色目前由舊版自動程式控制，無法傳送。","agent_not_owner":"角色自主尚未接管此角色，請先確認角色自主狀態後再傳送。","RUNTIME_RESTARTED_RESULT_UNKNOWN":"伺服器重新啟動，傳送結果未定，目前無法確認：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。","WORLD_MAP_TELEPORT_RESULT_UNKNOWN":"伺服器連線中斷，傳送結果確認中：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。"},"hubReturn":{"ARRIVED":"已回到世界樹","SUPERSEDED":"已由較新的操作接手傳送","ALREADY_ON_HUB":"角色已在世界樹","TRAVELING":"正在傳送到世界樹…","HUB_RETURN_TIMEOUT":"伺服器尚未確認抵達世界樹，請稍後手動重試。","HUB_RETURN_BUSY":"正在傳送到世界樹，請稍候。","WORLD_TREE_TELEPORT_BUSY":"另一個世界樹傳送正在進行，請等目前傳送結束後再重試。","SERVER_AGENT_REQUIRED":"角色自主尚未接管此角色，無法回到世界樹。","farm_relocation_in_progress":"角色正在進行其他傳送，請等目前傳送結束後再重試。","WORLD_MAP_BUSY":"角色正在進行其他傳送或行動，請等目前動作結束後再重試。","WORLD_MAP_TELEPORT_COOLDOWN":"傳送冷卻中，請稍候幾秒再重試。","WORLD_MAP_TELEPORT_REJECTED":"傳送被伺服器拒絕，請稍後再重試。","COMMAND_UNKNOWN_CLOSED":"結果未定（已結案），請以目前的背包、倉庫與金錢為準","SUPPLY_IN_PROGRESS":"伺服器尚未能中斷補給，請稍後再重試。","invalid_transition":"角色目前的行動無法中斷，請稍候再重試。","PLAYER_STATE_UNAVAILABLE":"角色狀態尚未就緒，請稍後再重試。","MANUAL_TRAVEL_STOPPED_ONLY":"已停止目前的行動，傳送尚未送出，請再按一次回世界樹。","MANUAL_TRAVEL_RESULT_UNKNOWN":"傳送沒有完成；掛機是否已停止尚未確認，請確認角色狀態後再試","MANUAL_TRAVEL_SETTLEMENT_TIMEOUT":"傳送尚未確認完成，請稍後確認角色位置"},"jobChange":{"JOB_CHANGE_SKILL_POINTS_UNSPENT":"請先使用剩餘技能點數，再進行轉職","JOB_CHANGE_BASE_LEVEL_REQUIRED":"Base Lv 未達轉職等級","JOB_CHANGE_JOB_LEVEL_REQUIRED":"還不能轉職，請繼續掛機後再試","JOB_CHANGE_CURRENT_JOB_CHANGED":"角色職業已變更，請重新開啟轉職服務","JOB_CHANGE_BRANCH_INVALID":"目前職業不能轉為此職業","JOB_CHANGE_SELECTION_STALE":"資料已更新，請重新開啟轉職服務","JOB_CHANGE_SERVICE_UNAVAILABLE":"轉職服務目前無法使用","JOB_CHANGE_RULES_UNCONFIRMED":"轉職服務尚未開放","JOB_CHANGE_READBACK_UNAVAILABLE":"角色資料同步中，請稍後再試"},"cardSynthesis":{"ZENY_INSUFFICIENT":"Zeny 不足","INVENTORY_FULL":"背包沒有空格","WEIGHT_LIMIT":"背包空間不足","CARD_SYNTHESIS_INPUT_BOUND":"含綁定卡片","CARD_SYNTHESIS_INPUT_RENTAL":"含租賃卡片","CARD_SYNTHESIS_CROSS_POOL":"含其他卡池的卡片","CARD_SYNTHESIS_INPUT_UNTRADEABLE":"含交易限制的卡片","CARD_SYNTHESIS_CARD_NOT_OPEN":"含未開放合成的卡片","CARD_SYNTHESIS_INPUT_COUNT_INVALID":"卡片數量不符","STALE_INVENTORY_GENERATION":"背包已變動，請重新選擇","CARD_SYNTHESIS_SELECTION_STALE":"資料已更新，請重新選擇","CARD_SYNTHESIS_IDENTITY_UNAVAILABLE":"道具資料不足，暫不可合成","CARD_SYNTHESIS_INPUT_INELIGIBLE":"此卡不可作為材料","CARD_SYNTHESIS_BATCH_INVALID":"合成次數不符"},"kafra":{"KAFRA_SELECTION_STALE":"資料已更新，請核對後重新選擇物品","stale_revision":"角色狀態已更新，請重新選擇","STALE_INVENTORY_GENERATION":"背包已更新，請核對後重新選擇物品","STALE_STORAGE_GENERATION":"倉庫已更新，請核對後重新選擇物品","STORAGE_ADMISSION_REJECTED":"伺服器拒絕存入，請確認物品限制與倉庫容量","INVENTORY_CAPACITY_REJECTED":"伺服器拒絕領出，請確認背包空間","OVERWEIGHT":"背包空間不足，無法領出","INVENTORY_FULL":"背包空間不足","STORAGE_FULL":"倉庫空間不足","STORAGE_STACK_FULL":"這種道具在倉庫已經疊到上限","STORAGE_ITEM_REJECTED":"這個道具不能存取","KAFRA_SCHEMA_UNAVAILABLE":"倉庫服務尚未開放","KAFRA_READBACK_STALE":"正在等待最新背包與倉庫資料","KAFRA_OWNER_UNAVAILABLE":"角色目前無法使用倉庫","KAFRA_SERVICE_UNAVAILABLE":"目前無法進行倉庫交易"},"worldTree":{"ZENY_INSUFFICIENT":"Zeny 不足","INVENTORY_FULL":"背包沒有空格","WEIGHT_LIMIT":"背包空間不足","ITEM_INSUFFICIENT":"所需物品不足","STALE_INVENTORY_GENERATION":"背包已變動，請重新選擇","SERVICE_SELECTION_STALE":"資料已更新，請重新選擇","SERVICE_FEE_PENDING":"此服務費用尚未設定，暫不開放","SERVICE_NOT_OPEN":"此服務目前未開放","SERVICE_NOT_AT_NPC":"請先前往服務 NPC","SERVICE_RESULT_UNKNOWN":"伺服器結果待核對","SERVICE_PENDING_ELSEWHERE":"另一個視窗的請求仍在核對，請在原視窗查看結果","ITEM_EXCHANGE_PARAMS_INVALID":"兌換設定無效"},"mail":{"WEB_COMMAND_EXPIRED":"這次操作等候過久，尚未執行，請重新操作","WEB_COMMAND_FAILED":"操作失敗，請再試一次","LOADING":"正在讀取信件…","READ_TIMEOUT":"讀取逾時，請按「重新整理」手動再讀一次。","READ_CANCELLED":"已停止讀取。","EMPTY":"信箱是空的","MAIL_TEXT_PENDING":"上次寄信結果待確認，請重新開啟寫信以確認同一封信。","MAIL_TEXT_DISABLED":"目前只提供系統信件，暫不開放玩家寫信。","AUCTION_COMMAND_PENDING":"上一筆附件領取仍待確認，請稍後重新整理。","AUCTION_READ_MODEL_STALE":"角色資料尚未同步，請重新整理。","AUCTION_WORLD_TREE_REQUIRED":"領取附件需位於世界樹，請先回到世界樹並停止掛機。","AUCTION_UNAVAILABLE":"信箱服務尚未就緒，請稍後重新整理。","MAIL_PROTECTED_OR_MISSING":"信件尚有未領附件或已不存在。","MAIL_ATTACHMENT_LIMIT":"每次最多 20 個附件。","login_required":"請先登入角色。"},"supplyWeight":{"CONFIG_REVISION_CONFLICT":"設定已在其他地方更新，已載入最新版本並保留你的修改，請再按一次儲存","SUPPLY_WEIGHT_SUM_EXCEEDED":"藥水百分比設定超出範圍，請調低後再儲存","SUPPLY_WEIGHT_INVALID":"藥水百分比格式有誤（範圍、小數位數、重複或不支援的藥水）","CONFIG_EXECUTOR_UNAVAILABLE":"伺服器尚未支援百分比補給，設定未啟用","SUPPLY_WEIGHT_NATIVE_UNAVAILABLE":"遊戲伺服器尚未支援百分比補給，為避免改用瓶數採購已拒絕儲存","SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE":"無法取得角色資料，舊的瓶數設定維持原狀"},"fieldSupply":{"STORAGE_FULL":"9 個倉庫都滿了，請整理倉庫"},"chat":{"CHAT_EMOJI_NOT_OPEN":"這個表情符號要等伺服器更新後才能送出","GLOBAL_CHAT_RATE_LIMITED":"全服頻道發言太快，請稍候再送"},"emote":{"CAPABILITY_NOT_NATIVE":"此功能尚未開放","EMOTION_NOT_ALLOWED":"此表情無法使用","MOTION_NOT_ALLOWED":"此動作無法使用","EMOTION_SKILL_REQUIRED":"需要基本技能 Lv.2 才能使用表情","EMOTION_BLOCKED":"角色目前無法使用表情","EMOTION_RATE_LIMITED":"表情使用過快，請稍候再送","ACTION_RATE_LIMITED":"動作太快，請稍候再試","ACTION_BLOCKED_WHILE_HUNTING":"掛機中無法做動作","ACTION_ALREADY_SITTING":"已經坐著了","ACTION_ALREADY_STANDING":"已經站著了","ACTION_NOT_ALLOWED":"此動作無法使用","ACTION_REJECTED_BY_NATIVE":"角色目前無法做這個動作","CHAT_NOT_CONNECTED":"對話尚未連線"},"chatRoom":{"CHATROOM_TITLE_EMPTY":"請輸入聊天室的名稱","CHATROOM_TITLE_TOO_LONG":"聊天室名稱太長（最多 36 位元組，中文約 12 字）","CHATROOM_PASSWORD_TOO_LONG":"密碼太長（最多 8 位元組）","CHATROOM_TEXT_CONTROL_CHARACTER":"包含不允許的字元","CHATROOM_LIMIT_INVALID":"人數上限不正確","CHATROOM_REQUEST_INVALID":"聊天室資料不正確","CHATROOM_NOT_ALLOWED_HERE":"待機中、在可探索的城鎮打開奧丁之眼，才能開聊天室"},"huntAvoid":{"STALE_REVISION":"角色狀態剛更新，避開清單尚未套用，請再儲存一次","stale_revision":"角色狀態剛更新，避開清單尚未套用，請再儲存一次","INVALID_TRANSITION":"角色目前不在掛機中，避開清單會在下次開始掛機時生效","invalid_transition":"角色目前不在掛機中，避開清單會在下次開始掛機時生效"}}};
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
  function commandOutcome(command, {onUnregistered = null} = {}) {
    const status = command?.status, reason = command?.reasonCode || null;
    if (status === 'CONFIRMED' || status === 'REJECTED') return status;
    if (TERMINAL_COMMAND.has(status)) return UNCERTAIN_REASONS.has(reason) && status !== 'ABANDONED' ? 'UNKNOWN_CLOSED' : 'REJECTED';
    if (status === 'ACCEPTED' && reason !== null && !UNCERTAIN_REASONS.has(reason) && !PROGRESS_REASONS.has(reason)) onUnregistered?.(reason);
    return status === 'ACCEPTED' && UNCERTAIN_REASONS.has(reason) ? 'UNCERTAIN' : 'PENDING';
  }
  const outcomeRank = (outcome) => (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome) ? 2 : outcome === 'UNCERTAIN' ? 1 : 0);
  const rankOf = (command) => outcomeRank(commandOutcome(command));
  const isSettled = (command) => commandOutcome(command) !== 'PENDING';
  // B6 rank PENDING(0) < UNCERTAIN(1) < terminal(2). LIVE_FIELDS: Native live fields (`f`) a join may read; full replaces, delta merges.
  const LIVE_FIELDS = ['map', 'mode', 'phase', 'rev', 'owner', 'own', 'resident', 'job', 'lv', 'skp'];
  // K1 (W-RESULT-a): a terminal row is accepted once; a later terminal row that differs is dropped, counted and handed to onConflict
  // (both sources can answer in `both` mode). The log of dropped rows keeps the newest CONFLICT_LOG_MAX; onConflict(listener) is the hook.
  const CONFLICT_LOG_MAX = 32;
  function createCommandBus({ setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(), keep = 64, keepMs = 10 * 60_000 } = {}) {
    const waiters = new Map(), seen = new Map(), live = new Map(), joins = new Set(), watched = new Map(), subscribers = new Set();
    const notify = command => {
      for (const entry of subscribers) if (entry.charId === null || Number(command.charId) === entry.charId) {
        try { entry.listener(command); } catch (error) { root.console?.warn('COMMAND_SUBSCRIBER_FAILED', error); }
      }
    };
    let conflictCount = 0, conflictListener = null; const conflictLog = [];
    const character = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
    const seenKey = (id, charId) => `${id}|${character(charId)}`;
    const seenEntry = (id, charId = watched.get(id)?.charId) => character(charId)
      ? seen.get(seenKey(id, charId)) ?? seen.get(seenKey(id, null))
      : [...seen.values()].reverse().find((entry) => entry.id === id);
    const trim = () => {
      const limit = now() - keepMs;
      for (const [id, entry] of seen) if (entry.at < limit || seen.size > keep) seen.delete(id); else break;
    };
    const isTerminal = (command) => TERMINAL_COMMAND.has(command?.status);
    const watch = (id, charId) => { // B3/C8 bookkeeping: who observes which id, for which character
      const entry = watched.get(id) ?? { count: 0, at: 0, charId: null };
      entry.count += 1; entry.at = now(); if (Number.isSafeInteger(charId) && charId > 0) entry.charId = charId;
      watched.set(id, entry); return () => { if (--entry.count <= 0) watched.delete(id); };
    };
    const evaluate = (filter, command) => { for (const join of [...joins]) if (filter(join)) join.check(command); };
    return {
      isTerminal, isSettled, outcome: commandOutcome,
      // Screen consumers share this accepted-result pipeline, including receipt enrichment and K1 deduplication.
      subscribe(listener, {charId = null, signal = null} = {}) {
        const entry = {listener, charId}, remove = () => {subscribers.delete(entry); signal?.removeEventListener('abort', remove);};
        if (signal?.aborted) return remove;
        if (subscribers.size >= 256) { root.console?.warn('COMMAND_SUBSCRIBERS_FULL', {lost: 1}); return remove; }
        subscribers.add(entry); signal?.addEventListener('abort', remove, {once: true}); return remove;
      },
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
          try {
          if (!prior.receipt && command.receipt) {
            seen.get(key).command = command;
            evaluate((join) => join.id === id);
          }
          return false;
          } finally {
            // Retain the repeat/enrichment branch and notify screens only after its cached row and joins are current.
            if (!prior.receipt && command.receipt) notify(command);
          }
        }
        if (prior && rankOf(prior) === 2) { // K1: the first terminal wins; terminal against a different terminal is a conflict
          const entry = { commandId: id, charId: character(command.charId) || null, action: command.action ?? prior.action ?? null,
            first: { status: prior.status, reasonCode: prior.reasonCode ?? null }, second: { status: command.status, reasonCode: command.reasonCode ?? null } };
          conflictCount += 1; conflictLog.push(entry); if (conflictLog.length > CONFLICT_LOG_MAX) conflictLog.shift();
          conflictListener?.(entry);
          return false;
        }
        seen.delete(key); seen.set(key, { id, command, at: now() }); trim();
        root.CommandTracking?.completeRecovery?.(command);
        notify(command);
        for (const listener of [...(waiters.get(id) ?? [])]) listener(command);
        evaluate((join) => join.id === id);
        return true;
      },
      stats: () => ({ conflicts: conflictCount, recent: [...conflictLog] }),
      // The hook for the server-side mismatch record (W-RESULT-b); one listener, null clears. Unused in web mode.
      onConflict(listener) { conflictListener = typeof listener === 'function' ? listener : null; },
      latest: (commandId) => seenEntry(String(commandId))?.command ?? null,
      forget(commandId) { for (const [key, entry] of seen) if (entry.id === String(commandId)) seen.delete(key); },
      pending(limit = 8, charId = null) { // B3: watched ids whose last row is not terminal (UNCERTAIN included), newest first, at most 8
        return [...watched].filter(([id, entry]) => (charId === null || entry.charId === charId) && !isTerminal(seenEntry(id)?.command))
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
  const isNotDelivered = (command, intent) => command?.status === 'ABANDONED' && command.action === 'abandon' && command.reasonCode === 'COMMAND_NOT_DELIVERED' && command.commandId === intent?.commandId && command.charId === intent?.charId;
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
  // field: Native pa_field_supply is on, so the storage reasons speak of the 9 storages (reason-text.json scope fieldSupply).
  const knownReasonText = (code, field) => ReasonText.known(code, field ? 'fieldStandby' : 'base');
  function currentAutomationController(state, controller = state?.ownership, epoch = state?.automationControllerEpoch) {
    if (!controller || state?.derived?.runtimePhase === 'OFFLINE') return null;
    const native = state?.automationNative, cid = state?.character?.charId;
    if (cid !== undefined && Number(controller.charId) !== Number(cid)) return null;
    if (native && (epoch !== native.epoch ||
      (native.revision != null && Number(controller.revision) < Number(native.revision)))) return null;
    return controller;
  }
  function withAutomationController(state, controller, scope = state?.automationNative) {
    if (state?.automationNative && (Number(scope?.charId) !== Number(state.automationNative.charId) || scope?.lifecycle !== state.automationNative.lifecycle)) return state;
    if (!currentAutomationController(state, controller, scope?.epoch)) return state;
    return {...state, ownership: controller, automationControllerEpoch: scope?.epoch};
  }
  // Cold reads are not Native behavior; keep their loading hint outside the three-state title.
  const renderNativeBehavior = (behavior, show, unavailable) => behavior ? show(behavior) : unavailable();
  function syncAutomationControls(state, {query, taskInProgress, message, rejected, unavailable = false, nativeClient}) {
    const behavior = nativeClient?.behavior(state?.character?.charId);
    if (nativeClient) { unavailable = !behavior; state = behavior ? {...state, ...behavior, derived: {...state?.derived, ...behavior.derived}} : state; }
    const controller = unavailable ? null : currentAutomationController(state);
    const actions = controller?.actions, blockers = controller?.actionBlockers ?? {};
    const activeTask = !unavailable && taskInProgress(state?.derived);
    const offline = state?.derived?.runtimePhase === 'OFFLINE', held = !unavailable && root.StateDelta.heldPressNotice?.(state, offline || activeTask), locked = unavailable || root.StateDelta.pressLocked?.(state) === true; // W1 hotfix: the held refusal of the last hunt press; a press waits for its own result (state-delta-commands.js)
    query('#start').disabled = locked || offline || (actions ? actions.startFarm !== true : activeTask || Boolean(state?.running));
    query('#stop').disabled = locked || offline || (actions ? actions.stopFarm !== true : activeTask || !state?.running);
    query('#start').title = blockers.startFarm ? message(blockers.startFarm) : '';
    query('#stop').title = blockers.stopFarm ? message(blockers.stopFarm) : '';
    query('#automationNotice').textContent = rejected
      ? '連線名額已滿，稍後自動重試'
      : unavailable ? '正在讀取角色即時狀態'
      : blockers.startFarm && !state?.running ? message(blockers.startFarm)
      : activeTask ? '目前正在執行任務，完成後會自動恢復掛機。' : state?.running || offline ? '' : held ?? knownReasonText(state?.derived?.standbyReason?.code, state?.derived?.fieldSupply) ?? '';
  }
  root.StateDelta = { ...root.StateDelta, connectionHealth, renderNativeBehavior, automationReasonText, knownReasonText, withAutomationController, syncAutomationControls, project, farmTargetDisplay, teleportCooldownLeft, nativeLook, levelMaxedFromNext, supplyOverlay, nativeSlot, nativeEquipment, retryAfterMs, StateEventSource, removePaths, createDeltaClient, createStreamSession, createResubscriber, createShownProbe, createConnectionLock, createCommandBus, commandOutcome, outcomeRank, isSettled, isNotDelivered, COMMAND_OUTCOME_TEXT, commands: createCommandBus(), SUPPLY_LABEL };
})(globalThis);
