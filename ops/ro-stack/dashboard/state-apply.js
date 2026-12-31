// G8L-211 W6-A: pushed field -> screen cell -> handler table (classic script, exposes globalThis.StateApply).
// Pure of DOM, no timers and no fetch, so it is testable under node:vm. The frame request is injected by the caller;
// W6-B wires it to app.js (the one-shot requestAnimationFrame is registered there). DESIGN: g211-w6-design v2.1 §2.
// Nothing calls this file yet (W6-A adds it only; the script tag and the app.js handlers come with W6-B).
(function (root) {
  const ALL = 'all';
  const STAT_KEYS = Object.freeze(['str', 'agi', 'vit', 'int', 'dex', 'luk']);
  // dashboard.mjs accepts inventoryIndex 0..199 (rAthena MAX_INVENTORY; past 100 with items that take no slot); worn slots: StateDelta equipSlotBits (14) + 'unknown'.
  const MAX_INVENTORY = 200;
  const EQUIP_SLOT_COUNT = 15;
  // rAthena exports every Type: Ammo item as IT_AMMO (10); renderSkillTree reads its amount (app.js skillResourceState).
  const AMMO_ITEM_TYPE = 10;

  // Screen cells and the app.js handler that writes only these nodes (DESIGN §2.2). keyed: one cell per
  // stat key / inventoryIndex / equip slot, named '<cell>:<key>'.
  const CELLS = Object.freeze({
    vitals: {handler: 'renderVitals', nodes: ['#hpText', '#spText', '#hpBar', '#spBar']},
    weight: {handler: 'renderWeight', nodes: ['#weight']},
    zeny: {handler: 'renderZeny', nodes: ['#zeny']},
    wallet: {handler: 'wallet', nodes: ['#wallet']}, // standalone gacha page consumes the same pushed model
    location: {handler: 'renderLocation', nodes: ['#location']},
    minimap: {handler: 'renderMinimap', nodes: ['#minimap', '#mapPlayerCount']},
    music: {handler: 'setMusicContext', nodes: []},
    jobRoute: {handler: 'renderJobRouteStatus', nodes: ['#jobRouteStatus']},
    level: {handler: 'renderLevel', nodes: ['#base', '#baseExp', '#baseBar']},
    identity: {handler: 'renderIdentity', nodes: ['#name', '#paperdollName', '#jobName', '#appearanceMeta']},
    jobChange: {handler: 'renderJobChange', nodes: []},
    paperdoll: {handler: 'renderPaperdoll', nodes: []},
    skillPoints: {handler: 'renderSkillPoints', nodes: ['#skillPoints']},
    skills: {handler: 'renderSkillTree', nodes: []},
    stat: {handler: 'renderStatRow', nodes: ['[data-stat-row]'], keyed: true},
    statusPoint: {handler: 'renderStatusPoint', nodes: ['#points', '#statusPointValue']},
    derivedStats: {handler: 'renderDerivedStats', nodes: ['[data-derived-row]']},
    counters: {handler: 'renderCounters', nodes: ['#kills', '#baseExpGained', '#duration', '#deaths']},
    afk: {handler: 'renderAfkStatus', nodes: []},
    automation: {handler: 'syncAutomationControls', nodes: []},
    supplyStage: {handler: 'renderSupplyStage', nodes: ['#supplyStage']},
    inv: {handler: 'renderInventoryRow', nodes: ['#inventoryList', '#equipmentInventoryList'], keyed: true},
    invOrder: {handler: 'orderInventoryRows', nodes: ['#inventoryList', '#equipmentInventoryList']},
    invTotal: {handler: 'renderInventoryTotal', nodes: ['#inventoryTotal']},
    supplyRules: {handler: 'renderSupplyRules', nodes: []},
    equip: {handler: 'renderEquipSlot', nodes: ['.equip-slot'], keyed: true},
    notice: {handler: 'renderRestartNotice', nodes: ['#supportDebugBanner']},
    services: {handler: 'setServices', nodes: ['#services']},
    loot: {handler: 'setLoot', nodes: ['#lootSummary', '#lootTotal']},
    supplyForm: {handler: 'renderSupplyForm', nodes: []},
    grind: {handler: 'syncGrindTargetSummary', nodes: []},
    mailMeta: {handler: 'renderMailMeta', nodes: ['#mailPanel']},
    watchMeta: {handler: 'renderWatchMeta', nodes: ['#market', '#orders']},
  });

  // Model path (what project()/an /api/state body writes; 'character.x' / 'derived.x' / top-level key) -> cells.
  // compare: 'value' = dirty only when the merged value changed; 'incoming' = dirty when the incoming body carries
  // it (world/items: the merged state keeps them, so only a body that brings them repaints); 'inventory' /
  // 'equipment' = keyed diff; 'meta' = no cell; 'removed' = the cells of each deleted path. serviceOnly: dirty only for a
  // service frame state (options.service), a partial push carrying it changes the model only.
  const statPaths = Object.fromEntries(STAT_KEYS.flatMap(key => [
    [`character.${key}`, {cells: [`stat:${key}`]}], [`derived.${key}`, {cells: [`stat:${key}`]}],
    [`derived.${key}Bonus`, {cells: [`stat:${key}`]}]]));
  const derivedStatPaths = Object.fromEntries(['attack', 'attackBonus', 'def', 'defBonus', 'matk', 'matkBonus', 'mdef',
    'mdefBonus', 'hit', 'flee', 'fleeBonus', 'critical', 'aspd'].map(key => [`derived.${key}`, {cells: ['derivedStats']}]));
  const allStatCells = [...STAT_KEYS.map(key => `stat:${key}`), 'statusPoint'];
  const MODEL_CELLS = Object.freeze({
    'character.hp': {cells: ['vitals']}, 'character.maxHp': {cells: ['vitals']},
    'character.sp': {cells: ['vitals']}, 'character.maxSp': {cells: ['vitals']},
    'derived.hp': {cells: ['vitals']}, 'derived.maxHp': {cells: ['vitals']},
    'derived.sp': {cells: ['vitals']}, 'derived.maxSp': {cells: ['vitals']},
    'derived.weight': {cells: ['weight']}, 'derived.maxWeight': {cells: ['weight']},
    'derived.inventorySlots': {cells: []}, 'derived.inventoryMaxSlots': {cells: []}, // shown by bag-tidy.mjs ('inventory-state'), no cell
    // G8L-287: supply.field / supply.portable are read when the hunt settings (hunt-settings.js) and the bag (gear-bag.js, bag-tidy.mjs) draw, no cell.
    'derived.fieldSupply': {cells: []}, 'derived.portableService': {cells: []},
    'derived.potion': {cells: []}, // shown by the hunt settings page (hunt-settings.js potions()), no cell
    'character.zeny': {cells: ['zeny', 'skills']}, 'derived.zeny': {cells: ['zeny', 'skills']},
    'derived.wallet': {cells: ['wallet']}, 'derived.walletTw': {cells: ['wallet']}, 'derived.walletEnchant': {cells: ['wallet']},
    'character.map': {cells: ['location', 'minimap', 'music', 'jobRoute']},
    'derived.map': {cells: ['location', 'minimap', 'music', 'jobRoute']},
    'character.x': {cells: ['location', 'minimap']}, 'character.y': {cells: ['location', 'minimap']},
    'derived.playerX': {cells: ['location', 'minimap']}, 'derived.playerY': {cells: ['location', 'minimap']},
    'derived.monsters': {cells: ['minimap']}, 'derived.players': {cells: ['minimap']},
    'derived.mapPlayerCount': {cells: ['minimap']},
    'character.baseLevel': {cells: ['level', 'jobChange']}, 'character.jobLevel': {cells: ['level', 'jobChange']},
    'derived.baseLevel': {cells: ['level', 'jobChange']}, 'derived.jobLevel': {cells: ['level', 'jobChange']},
    'character.baseExp': {cells: ['level']}, 'character.jobExp': {cells: ['level']},
    'derived.baseExp': {cells: ['level']}, 'derived.jobExp': {cells: ['level']},
    'derived.baseExpMax': {cells: ['level']}, 'derived.jobExpMax': {cells: ['level']},
    'derived.baseLevelMaxed': {cells: ['level']}, 'derived.jobLevelMaxed': {cells: ['level']},
    'character.name': {cells: ['identity']},
    'character.classId': {cells: ['identity', 'skills', 'jobChange', 'paperdoll']},
    'derived.jobId': {cells: ['identity', 'skills', 'jobChange', 'paperdoll']},
    'character.skillPoint': {cells: ['skillPoints', 'skills']}, 'derived.skillPoint': {cells: ['skillPoints', 'skills']},
    'derived.skills': {cells: ['skills']}, 'derived.skillsReady': {cells: ['skills']},
    'derived.passiveBuffs': {cells: ['skills']},
    'derived.basicSkillLevel': {cells: ['skills', 'jobChange']}, 'derived.basicSkillUpgradable': {cells: ['skills']},
    ...statPaths,
    'character.statusPoint': {cells: allStatCells}, 'derived.statusPoint': {cells: allStatCells},
    ...derivedStatPaths,
    kills: {cells: ['counters']}, baseExpGained: {cells: ['counters']}, jobExpGained: {cells: ['counters']},
    'derived.farmUpMs': {cells: ['counters']}, 'derived.pickups': {cells: ['loot']},
    'derived.runtimePhase': {cells: ['afk', 'automation', 'supplyStage']},
    'derived.agentMode': {cells: ['afk', 'automation']},
    running: {cells: ['afk', 'automation']},
    automationNative: {cells: ['automation']}, automationControllerEpoch: {cells: ['automation']},
    ownership: {cells: ['automation']},
    'derived.supplyCycle': {cells: ['afk', 'supplyStage']}, 'derived.supplyPhase': {cells: ['afk', 'supplyStage']},
    'derived.supplyItemId': {cells: ['afk', 'supplyStage']}, 'derived.supplyItemAmount': {cells: ['afk', 'supplyStage']},
    'derived.cycles': {cells: ['afk', 'counters']},
    // Native current standbyReason (PHASE group), including null, paints only #automationNotice.
    'derived.standbyReason': {cells: ['automation']},
    inventory: {compare: 'inventory'}, 'derived.inventory': {compare: 'inventory'},
    inventoryGeneration: {compare: 'inventory'}, 'derived.inventoryGeneration': {compare: 'inventory'},
    equipment: {compare: 'equipment'},
    'character.look': {cells: ['paperdoll']},
    notice: {cells: ['notice']},
    world: {compare: 'incoming', when: incoming => Object.hasOwn(incoming, 'world'), cells: ['services']},
    items: {compare: 'incoming', when: incoming => Array.isArray(incoming.items), cells: ['loot']},
    supplyCycle: {cells: ['supplyForm']},
    grindTarget: {cells: ['grind']}, // the body still carries the Web file; the cell repaints from derived.grindMap only
    'derived.grindMap': {cells: ['grind']},
    // Service frame state rows (job change NPC, grind hub move; r14e7). renderJobChange draws the NPC dialog and route.
    'derived.npcDialog': {cells: ['jobChange']}, 'derived.jobRoute': {cells: ['jobChange', 'jobRoute']},
    grindHubTransition: {cells: ['grind']},
    // Retired screen fields: known model paths, no remaining cells to paint.
    onboarding: {cells: [], serviceOnly: true}, questRuntime: {cells: [], serviceOnly: true},
    // Merge guard input (mergeDashboardState) and the command meta; no screen reads it.
    domainRevisions: {compare: 'meta'}, 'derived.domainRevisions': {compare: 'meta'},
    // gone frame / patch del (DESIGN §2.3): the model drops these paths; dirty = the cells of each deleted path.
    removed: {compare: 'removed'},
    // Generation keys: a change is decided by generationChanged() (whole page), never by a cell.
    partial: {compare: 'meta'}, 'character.charId': {compare: 'meta'}, account: {compare: 'meta'},
  });

  // Native notify f keys (docs/g211/notify-wire-protocol.md, persistent_agent_notify_glue.inc) -> the model paths
  // project() writes. A field listed here reaches a cell through MODEL_CELLS.
  const NATIVE_FIELDS = Object.freeze({
    phase: ['derived.runtimePhase', 'running'],
    mode: ['derived.agentMode'], // F111: label/disabled input only, never screen text (projection lands in W6-B)
    rev: ['automationNative'],
    map: ['character.map', 'derived.map'],
    x: ['character.x', 'derived.playerX'],
    y: ['character.y', 'derived.playerY'],
    hp: ['character.hp', 'character.maxHp', 'derived.hp', 'derived.maxHp'],
    sp: ['character.sp', 'character.maxSp', 'derived.sp', 'derived.maxSp'],
    zeny: ['character.zeny', 'derived.zeny'],
    wallet: ['derived.wallet'],
    walletTw: ['derived.walletTw'],
    walletEnchant: ['derived.walletEnchant'],
    weight: ['derived.weight', 'derived.maxWeight'],
    slots: ['derived.inventorySlots', 'derived.inventoryMaxSlots'],
    supply: ['derived.supplyCycle', 'derived.supplyPhase', 'derived.supplyItemId', 'derived.supplyItemAmount', 'derived.fieldSupply',
      'derived.portableService', 'running'],
    cycles: ['derived.cycles'],
    standbyReason: ['derived.standbyReason'], // current state, never inferred from the last arv
    inv: ['inventory', 'inventoryGeneration', 'derived.inventory', 'derived.inventoryGeneration'],
    stats: [...STAT_KEYS.flatMap(key => [`character.${key}`, `derived.${key}`]), 'character.statusPoint', 'derived.statusPoint',
      ...Object.keys(derivedStatPaths)], // stats.d (N-STATS2) -> derived.attack...
    equip: ['equipment'],
    look: ['character.look'],
    exp: ['character.baseExp', 'character.jobExp', 'derived.baseExp', 'derived.jobExp'],
    lv: ['character.baseLevel', 'character.jobLevel', 'derived.baseLevel', 'derived.jobLevel'],
    nxt: ['derived.baseExpMax', 'derived.jobExpMax', 'derived.baseLevelMaxed', 'derived.jobLevelMaxed'],
    name: ['character.name'],
    job: ['character.classId', 'derived.jobId'],
    skp: ['character.skillPoint', 'derived.skillPoint'],
    pb: ['derived.passiveBuffs'],
    sk: ['derived.skills', 'derived.skillsReady', 'derived.basicSkillLevel', 'derived.basicSkillUpgradable'], // Native committed skill table
    grind: ['derived.grindMap'], // Native farm target (W-GT): the only source of 目標
    farm: ['kills', 'baseExpGained', 'jobExpGained', 'derived.farmUpMs', 'derived.pickups'],
    kills: ['kills'],
    near: ['derived.monsters', 'derived.players', 'derived.mapPlayerCount'], // F119
    notice: ['notice'], // restart-notice N-A / W-A
  });

  // Known and deliberately not painted (DESIGN §2.3): 0 DOM, 0 log. W7 reads this list for "unknown, log only".
  const KNOWN_NOT_DRAWN = Object.freeze({
    buffs: 'F058: no buff row on screen; a new row is a new screen (user decision)',
    dead: 'phase carries the screen state',
    respawning: 'phase carries the screen state',
    dest: 'N-NEXTDEST supply journey destination metadata; no independent screen cell (current location comes from map/x/y)',
    cstream: 'P-LOGVIEW combat pipeline (one event, one pipeline)',
    owner: 'command bus only (F111)',
    own: 'command bus only (F111)',
    rstate: 'command bus only (F111)',
    resident: 'command bus only (gone/RELEASED handling)',
    closedThrough: 'command_seq closure watermark for the command bus; no drawn cell',
    arv: 'last arrival outcome is history, not the current standby reason (N-ARRIVE-W2)',
    cw: '時裝圖鑑 (G8L-289): read by the stream listener (wardrobe-session.mjs); no drawn cell of the state table',
    eye: 'Odin eye lane switch: read by the stream listener (odin-sight-link.mjs); no drawn cell',
    explore: 'town explore stick and enter card: read by the stream listener (odin-explore.mjs); no drawn cell',
    chatroom: 'chat room the body sits in: read by the stream listener (chat-room.mjs); no drawn cell',
    strike: '諸神黃昏斷界 power {n, full}, null = switched off: read by the stage (odin-strike); no drawn cell',
    potion: 'three endless potions, null = switched off: state-delta keeps derived.potion for the hunt settings page; no drawn cell',
    tpAt: 'PK-N6 teleport cooldown deadline: state-delta keeps derived.teleportAvailableAt for the world map arrival; no drawn cell',
  });

  // 'cells' (painted through the table), 'known' (known, not painted) or 'unknown'.
  function classifyNativeField(name) {
    if (Object.hasOwn(NATIVE_FIELDS, name)) return 'cells';
    if (Object.hasOwn(KNOWN_NOT_DRAWN, name)) return 'known';
    return 'unknown';
  }
  // W6-D gate: Native field list \ (table ∪ known-not-drawn) must be empty.
  const uncoveredNativeFields = names => [...new Set(names)].filter(name => classifyNativeField(name) === 'unknown');

  const CELL_LIMIT = Object.values(CELLS).filter(cell => !cell.keyed).length + STAT_KEYS.length + MAX_INVENTORY + EQUIP_SLOT_COUNT;

  const isObject = value => value !== null && typeof value === 'object';
  function same(a, b) {
    if (a === b) return true;
    if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return Number.isNaN(a) && Number.isNaN(b);
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  // project() restamps inventoryGeneration on every retained slot of each inv delta; that alone is no change of the row.
  const sameRow = (a, b) => {
    if (!a || !b) return a === b;
    const {inventoryGeneration: _ga, ...restA} = a, {inventoryGeneration: _gb, ...restB} = b;
    return same(restA, restB);
  };
  const at = (state, path) => {
    const dot = path.indexOf('.');
    return dot < 0 ? state?.[path] : state?.[path.slice(0, dot)]?.[path.slice(dot + 1)];
  };
  const listOf = state => Array.isArray(state?.inventory) ? state.inventory
    : Array.isArray(state?.derived?.inventory) ? state.derived.inventory : [];

  function inventoryCells(previous, next, cells) {
    const before = listOf(previous), after = listOf(next);
    const oldRows = new Map(before.map(item => [item.inventoryIndex, item]));
    const newRows = new Map(after.map(item => [item.inventoryIndex, item]));
    for (const index of new Set([...oldRows.keys(), ...newRows.keys()]))
      if (!sameRow(oldRows.get(index), newRows.get(index))) cells.add(`inv:${index}`);
    if (before.length !== after.length) cells.add('invTotal');
    const kept = [...newRows.keys()].filter(index => oldRows.has(index));
    const keptBefore = [...oldRows.keys()].filter(index => newRows.has(index));
    if (kept.some((index, i) => index !== keptBefore[i])) cells.add('invOrder');
    const ids = list => [...new Set(list.map(item => Number(item.itemId)))].sort((a, b) => a - b).join(',');
    if (ids(before) !== ids(after)) cells.add('supplyRules');
    // renderSkillTree needs: worn weapon types and the amount of worn ammo.
    const worn = list => list.filter(item => item.equipped).map(item => [item.inventoryIndex, item.itemId, item.weaponType ?? '',
      Number(item.itemType) === AMMO_ITEM_TYPE ? Number(item.amount) : '']).sort((a, b) => a[0] - b[0]).join('|');
    if (worn(before) !== worn(after)) cells.add('skills');
  }

  function equipmentCells(previous, next, cells) {
    const bySlot = list => {
      const out = new Map();
      for (const item of Array.isArray(list) ? list : []) {
        const slot = String(item.slot ?? 'unknown');
        out.set(slot, [...(out.get(slot) ?? []), item]);
      }
      return out;
    };
    const before = bySlot(previous?.equipment), after = bySlot(next?.equipment);
    for (const slot of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(slot) ?? [], b = after.get(slot) ?? [];
      if (a.length !== b.length || a.some((item, i) => !sameRow(item, b[i]))) cells.add(`equip:${slot}`);
    }
    const wornList = map => [...map.entries()].map(([slot, items]) => `${slot}=${items.map(item => item.itemId).join('+')}`).sort().join('|');
    if (wornList(before) !== wornList(after)) cells.add('paperdoll');
  }

  const generationOf = state => [state?.account?.id ?? state?.account?.accountId ?? state?.account ?? null,
    state?.character?.charId ?? null];
  // A new character or account (or the first state) repaints the whole page, like a full.
  function generationChanged(previous, next) {
    if (!previous) return true;
    const [accountA, charA] = generationOf(previous), [accountB, charB] = generationOf(next);
    if (charA !== null && charB !== null && Number(charA) !== Number(charB)) return true;
    return !same(accountA, accountB);
  }

  // incoming: the body handed to applyPushed (project() output, a service state, a GET body); previous/next: the
  // state before/after mergeDashboardState and StateDelta.removePaths(incoming.removed). Returns ALL (whole page,
  // synchronously) or a Set of cells.
  // options.full: the caller got a full (project() marks it partial too). options.service: a service frame state
  // (app.js 'service' listener; no partial flag), painted cell by cell like a partial, plus its serviceOnly rows.
  // options.onUnknown(paths): model paths outside the table; the caller logs each once (W6-B/W6-C fall back to ALL).
  function dirtyCells(incoming, previous, next, options = {}) {
    if (!isObject(incoming)) return new Set();
    if (options.full || (incoming.partial !== true && !options.service) || generationChanged(previous, next)) return ALL;
    const cells = new Set(), unknown = [];
    let inventoryDone = false;
    const visit = (path, deleted = false) => {
      const rule = MODEL_CELLS[path];
      if (!rule) { unknown.push(path); return; }
      if (rule.serviceOnly && !options.service) return;
      const compare = rule.compare ?? 'value';
      if (compare === 'meta') return;
      if (compare === 'removed') {
        if (deleted) return; // a deleted 'removed' key is model bookkeeping, not a screen path
        if (!Array.isArray(incoming.removed)) { unknown.push(path); return; }
        for (const removed of incoming.removed) {
          if (Array.isArray(removed) && (removed.length === 1 || removed.length === 2) && removed.every(part => typeof part === 'string'))
            visit(removed.join('.'), true);
          else unknown.push(path);
        }
      } else if (compare === 'inventory') {
        if (!inventoryDone) inventoryCells(previous, next, cells);
        inventoryDone = true;
      } else if (compare === 'equipment') equipmentCells(previous, next, cells);
      else if (compare === 'incoming') { if (rule.when(incoming)) rule.cells.forEach(cell => cells.add(cell)); }
      else if (!same(at(previous, path), at(next, path))) rule.cells.forEach(cell => cells.add(cell));
    };
    for (const [key, value] of Object.entries(incoming)) {
      if ((key === 'character' || key === 'derived') && isObject(value) && !Array.isArray(value))
        for (const sub of Object.keys(value)) visit(`${key}.${sub}`);
      else visit(key);
    }
    if (unknown.length) { options.onUnknown?.(unknown); return ALL; }
    return cells.size > CELL_LIMIT ? ALL : cells;
  }

  // Command frame / service command (DESIGN §2.4): the cells of the one thing the command changed. target is what the
  // page queued it with ({stat} / {inventoryIndex} / {slot}); the frame itself does not carry it. Other services
  // (shop, refine, Kafra, ...) are painted by their own window, and their bag/zeny change arrives as f.inv/f.zeny.
  function commandCells(command, target = {}) {
    const action = String(command?.action ?? '');
    if (['web_mail_read', 'web_mail_star', 'web_mail_delete'].includes(action)) return ['mailMeta'];
    if (['web_watch_add', 'web_watch_remove'].includes(action)) return ['watchMeta'];
    if (action === 'allocate_stat_point')
      return STAT_KEYS.includes(target.stat) ? [`stat:${target.stat}`, 'statusPoint'] : [];
    if (action === 'reset_character_stat') return [...allStatCells];
    if (action === 'allocate_skill_point' || action === 'reset_character_skill') return ['skills'];
    if (['use_item', 'equip_item', 'unequip_item', 'card_insert', 'item_lock'].includes(action)) {
      const indexes = [target.inventoryIndex, target.cardInventoryIndex, target.targetInventoryIndex].flat()
        .filter(index => index !== null && index !== undefined && index !== '' && Number.isInteger(Number(index)));
      const cells = [...new Set(indexes.map(index => `inv:${Number(index)}`))];
      if (target.slot) cells.push(`equip:${target.slot}`);
      return cells;
    }
    return [];
  }

  // Once per key, bounded (keeps the newest keys); for unknown fields and handler errors.
  function createOnceLog(limit = 64) {
    const seen = new Set();
    return key => {
      if (seen.has(key)) return false;
      seen.add(key);
      if (seen.size > limit) seen.delete(seen.values().next().value);
      return true;
    };
  }

  // One dirty Set, at most one flush per frame (DESIGN §2.1). requestFrame/cancelFrame: injected (W6-B: the app.js
  // one-shot requestAnimationFrame). handlers: {vitals(){}, stat(key){}, inv(index){}, equip(slot){}, ...};
  // paintAll(): the whole page (full, new character, ALL). generation(): the character generation; a flush scheduled
  // under another generation is dropped. report(code, cell, error): once per cell + message.
  function createApplyScheduler({requestFrame, cancelFrame, handlers = {}, paintAll = () => {}, generation = () => null,
    report = () => {}, limit = CELL_LIMIT} = {}) {
    if (typeof requestFrame !== 'function' || typeof cancelFrame !== 'function') throw new TypeError('requestFrame/cancelFrame required');
    const pending = new Set(), once = createOnceLog();
    const stats = {frames: 0, flushes: 0, cells: 0, dropped: 0, wholePage: 0, overflow: 0};
    let frame = null, frameGeneration = null;
    const fail = (code, cell, error) => {
      const message = String(error?.message ?? error ?? '');
      if (once(`${code}|${cell}|${message}`)) report(code, cell, error);
    };
    function cancel() {
      pending.clear();
      if (frame !== null) cancelFrame(frame);
      frame = null;
    }
    function flushAll() {
      cancel();
      stats.wholePage += 1;
      try { paintAll(); } catch (error) { fail('PUSH_RENDER_FAILED', ALL, error); }
      return true;
    }
    function run(cell) {
      const colon = cell.indexOf(':');
      const name = colon < 0 ? cell : cell.slice(0, colon);
      const handler = handlers[name];
      if (typeof handler !== 'function') { fail('PUSH_RENDER_NO_HANDLER', cell, name); return; }
      const key = colon < 0 ? undefined : cell.slice(colon + 1);
      try { handler(name === 'inv' ? Number(key) : key); stats.cells += 1; } catch (error) { fail('PUSH_RENDER_FAILED', cell, error); }
    }
    function flush() {
      frame = null;
      if (!same(generation(), frameGeneration)) { stats.dropped += pending.size; pending.clear(); return; }
      const cells = [...pending];
      pending.clear();
      stats.flushes += 1;
      for (const cell of cells) run(cell);
    }
    function mark(cells) {
      if (cells === ALL) return flushAll();
      for (const cell of cells ?? []) pending.add(cell);
      if (pending.size > limit) { stats.overflow += 1; return flushAll(); }
      if (pending.size && frame === null) {
        frameGeneration = generation();
        stats.frames += 1;
        frame = requestFrame(flush);
      }
      return false;
    }
    return {mark, flushAll, cancel, pending: () => [...pending], scheduled: () => frame !== null, stats};
  }

  root.StateApply = Object.freeze({ALL, STAT_KEYS, CELLS, MODEL_CELLS, NATIVE_FIELDS, KNOWN_NOT_DRAWN, CELL_LIMIT,
    classifyNativeField, uncoveredNativeFields, dirtyCells, commandCells, createApplyScheduler, createOnceLog});
})(globalThis);
