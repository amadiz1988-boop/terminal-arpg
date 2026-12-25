(() => {
  'use strict';
  const refreshAfterMs = 60000;
  const loggedMissing = new Set();
  let state = { version: '', checkedAt: 0, indexes: {}, lookups: {}, npcsByMap: new Map(), itemNames: null, itemEntries: new Set(), missNames: new Set() };
  let loading = null, lookFactory = null, lookQueries = null;
  // Legacy DBManager.js:2895-2900: only the numeric item ID selects the icon.
  let itemIconIds = new Set();
  const resolveItemIcon = itemId => {
    const id = idKey(itemId);
    return itemIconIds.has(id) ? `/ro/client/rbl/item/${id}.png` : null;
  };

  // rAthena job id -> showcase body key (generated from scripts/data/ro-job-table.json).
  const jobBodyKeys = Object.freeze({
    // job-table:begin keys
    0: 'novice',
    1: 'swordsman',
    2: 'mage',
    3: 'archer',
    4: 'acolyte',
    5: 'merchant',
    6: 'thief',
    7: 'knight',
    8: 'priest',
    9: 'wizard',
    10: 'blacksmith',
    11: 'hunter',
    12: 'assassin',
    13: 'knight',
    14: 'crusader',
    15: 'monk',
    16: 'sage',
    17: 'rogue',
    18: 'alchemist',
    19: 'bard',
    20: 'dancer',
    21: 'crusader',
    23: 'supernovice',
    24: 'gunslinger',
    25: 'ninja',
    4001: 'novice',
    4002: 'swordsman',
    4003: 'mage',
    4004: 'archer',
    4005: 'acolyte',
    4006: 'merchant',
    4007: 'thief',
    4008: 'lordknight',
    4009: 'highpriest',
    4010: 'highwizard',
    4011: 'whitesmith',
    4012: 'sniper',
    4013: 'assassincross',
    4014: 'lordknight',
    4015: 'paladin',
    4016: 'champion',
    4017: 'professor',
    4018: 'stalker',
    4019: 'creator',
    4020: 'clown',
    4021: 'gypsy',
    4022: 'paladin',
    4046: 'taekwon',
    4047: 'stargladiator',
    4049: 'soullinker',
    4054: 'runeknight',
    4055: 'warlock',
    4056: 'ranger',
    4057: 'archbishop',
    4058: 'mechanic',
    4059: 'guillotinecross',
    4060: 'runeknight',
    4061: 'warlock',
    4062: 'ranger',
    4063: 'archbishop',
    4064: 'mechanic',
    4065: 'guillotinecross',
    4066: 'royalguard',
    4067: 'sorcerer',
    4068: 'minstrel',
    4069: 'wanderer',
    4070: 'sura',
    4071: 'genetic',
    4072: 'shadowchaser',
    4073: 'royalguard',
    4074: 'sorcerer',
    4075: 'minstrel',
    4076: 'wanderer',
    4077: 'sura',
    4078: 'genetic',
    4079: 'shadowchaser',
    4080: 'runeknight',
    4081: 'runeknight',
    4082: 'royalguard',
    4083: 'royalguard',
    4084: 'ranger',
    4085: 'ranger',
    4086: 'mechanic',
    4087: 'mechanic',
    // job-table:end keys
  });
  const normalize = (value) => String(value ?? '').trim().toLocaleLowerCase('zh-Hant');
  const looseItemNameSeparators = /[\s_'’-]+/gu;
  const aliases = (entry) => [
    entry.itemId, entry.skillId, entry.mobId, entry.npcId, entry.navigationId,
    entry.classId, entry.viewId, entry.npcKey, entry.mapId, entry.key,
    entry.aegisName, entry.internalName, entry.scriptName, entry.zhHantName,
    entry.canonicalZhHant, entry.enName, ...(entry.aliases ?? []),
  ].filter((value) => value !== null && value !== undefined);
  // G8L-211: items/equipment have two numeric id spaces that must never share a key space: itemId (the
  // primary key) and viewId (a sprite number that often equals ANOTHER entry's itemId). Names/aliases live in
  // the string lookup; ids live in byItemId/byViewId. A numeric query only ever reads byItemId.
  const itemKinds = new Set(['items', 'equipment']);
  const nameAliases = (kind, entry) => itemKinds.has(kind) ? aliases({ ...entry, itemId: null, viewId: null }) : aliases(entry);
  const idKey = (value) => {
    if (typeof value === 'number') return Number.isInteger(value) ? value : null;
    const text = String(value ?? '').trim();
    return /^[0-9]+$/u.test(text) ? Number(text) : null;
  };
  // G8L-211 P-RENDER: name-fallback index for resolveItem, built once per loaded payload in the same
  // pass as the lookups. The old fallback re-normalized every alias of 5,558 catalog entries per call
  // (170-200 ms on a miss) and ran on every pushed frame. Candidate order (items, then equipment, catalog
  // order) is kept so results are identical to the linear scan.
  const missNamesCap = 512;
  function addItemName(map, key, candidate) {
    const list = map.get(key);
    if (!list) map.set(key, [candidate]);
    else if (list[list.length - 1] !== candidate) list.push(candidate);
  }
  function rebuild(payload) {
    if (lookFactory) lookQueries = lookFactory(payload.indexes ?? {});
    const lookups = {};
    const byItemId = { items: new Map(), equipment: new Map() };
    const byViewId = { items: new Map(), equipment: new Map() };
    const itemNames = { exact: new Map(), loose: new Map() };
    for (const [kind, entries] of Object.entries(payload.indexes ?? {})) {
      const lookup = new Map();
      const nameKind = kind === 'items' || kind === 'equipment';
      let order = kind === 'items' ? 0 : 1e7;
      for (const entry of entries) {
        const candidate = nameKind ? { entry, order: order++ } : null;
        if (itemKinds.has(kind)) {
          const id = idKey(entry.itemId), view = idKey(entry.viewId);
          if (id !== null && !byItemId[kind].has(id)) byItemId[kind].set(id, entry);
          if (view !== null && !byViewId[kind].has(view)) byViewId[kind].set(view, entry);
        }
        for (const value of nameAliases(kind, entry)) {
          const key = normalize(value);
          if (key && !lookup.has(key)) lookup.set(key, entry);
          if (candidate) {
            addItemName(itemNames.exact, key, candidate);
            addItemName(itemNames.loose, key.replace(looseItemNameSeparators, ''), candidate);
          }
        }
      }
      lookups[kind] = lookup;
    }
    const npcsByMap = new Map();
    for (const npc of payload.indexes?.npcs ?? []) {
      const list = npcsByMap.get(npc.map) ?? [];
      list.push(npc);
      npcsByMap.set(npc.map, list);
    }
    itemIconIds = new Set(payload.itemIconIds);
    state = {
      version: payload.version, checkedAt: Date.now(), indexes: payload.indexes, lookups, npcsByMap,
      itemNames, itemEntries: new Set(payload.indexes?.items ?? []), missNames: new Set(), byItemId, byViewId,
    };
  }
  // Legacy InventoryCommon.js:796: a slot can load its image without delaying the surrounding UI.
  function createItemIconImage(itemId) {
    const image = document.createElement('img');
    image.alt = '';
    image.onerror = () => image.remove();
    const paint = () => {
      const url = resolveItemIcon(itemId);
      if (url) image.src = url;
      return url;
    };
    if (!paint()) void load().then(() => { if (!paint()) image.remove(); }, () => image.remove());
    return image;
  }
  async function load(force = false) {
    if (!force && state.version && Date.now() - state.checkedAt < refreshAfterMs) return state.version;
    if (loading) return loading;
    loading = globalThis.CommandTracking.boundedAsset(async signal => {
      const response = await fetch('/api/ro-assets', {
        cache: 'default', signal,
        headers: state.version ? { 'if-none-match': `"${state.version}"` } : {},
      });
      signal.throwIfAborted();
      if (response.status === 304) {
        state.checkedAt = Date.now();
        return state.version;
      }
      if (!response.ok) throw new Error('RO 原廠資產索引讀取失敗');
      const payload = await response.json();
      signal.throwIfAborted();
      rebuild(payload);
      return state.version;
    }).finally(() => { loading = null; });
    return loading;
  }
  function missing(kind, query) {
    const key = `${kind}:${normalize(typeof query === 'object' ? JSON.stringify(query) : query)}`;
    if (!loggedMissing.has(key)) {
      loggedMissing.add(key);
      console.debug('MISSING_RO_ASSET', { kind, query });
    }
    return { kind, query, name: null, asset: null, assetStatus: 'missing', translationStatus: 'missing', verificationGrade: 'X', diagnosticCode: 'MISSING_RO_ASSET' };
  }
  function find(kind, query) {
    if (query && typeof query === 'object') {
      const priority = [
        'itemId', 'skillId', 'mobId', 'npcId', 'mapId', 'classId', 'viewId',
        'key', 'npcKey', 'aegisName', 'internalName', 'scriptName', 'name',
        'zhHantName', 'canonicalZhHant', 'enName',
      ];
      // A real itemId is authoritative for items/equipment: a miss must not fall through to viewId.
      const hasItemId = itemKinds.has(kind) && idKey(query.itemId) > 0;
      for (const field of priority) {
        if (hasItemId && field === 'viewId') continue;
        const found = itemKinds.has(kind) && (field === 'itemId' || field === 'viewId')
          ? state[field === 'itemId' ? 'byItemId' : 'byViewId']?.[kind]?.get(idKey(query[field])) ?? null
          : find(kind, query[field]);
        if (found) return found;
      }
      return null;
    }
    if (itemKinds.has(kind)) {
      const id = idKey(query);
      if (id !== null) return state.byItemId?.[kind]?.get(id) ?? null;
    }
    return state.lookups[kind]?.get(normalize(query)) ?? null;
  }
  function assetFor(kind, entry) {
    let asset = null;
    if (kind === 'items' || kind === 'equipment') asset = entry.icon;
    if (kind === 'skills') asset = entry.icon;
    if (kind === 'monsters') asset = entry.thumbnail ?? entry.sprite;
    if (kind === 'npcs') asset = entry.sprite;
    if (kind === 'maps') asset = entry.miniMap ?? entry.worldMap;
    if (kind === 'paperDoll') asset = entry.body;
    return typeof asset === 'string' ? { webPath: asset } : asset ?? null;
  }
  function resolve(kind, query) {
    const entry = find(kind, query);
    if (!entry) return missing(kind, query);
    const assetStatus = entry.assetStatus ?? 'missing';
    return { ...entry, kind, name: entry.canonicalZhHant ?? entry.zhHantName ?? entry.enName ?? null, asset: assetFor(kind, entry), diagnosticCode: assetStatus === 'missing' ? 'MISSING_RO_ASSET' : null };
  }
  function resolveMonsterDisplayName(query) {
    return resolve('monsters', query)?.name ?? null;
  }
  function itemNameCandidates(normalizedBase) {
    const names = state.itemNames;
    if (!names) return [];
    const exact = names.exact.get(normalizedBase) ?? [];
    const loose = names.loose.get(normalizedBase.replace(looseItemNameSeparators, '')) ?? [];
    if (!loose.length) return exact.map(({ entry }) => entry);
    const merged = new Map();
    for (const candidate of [...exact, ...loose]) merged.set(candidate.order, candidate);
    return [...merged.values()].sort((a, b) => a.order - b.order).map(({ entry }) => entry);
  }
  // What a TW monster card is good for (items.json cardType, the first line of its text says it in full): null for an RO card and for one that has no use yet.
  function cardKind(query) {
    const row = resolveItem(query);
    return row?.cardType ? { type: row.cardType, name: row.description.split('\n')[0] } : null;
  }
  // The same as a coloured label, 主動 beside a name or 主 in the corner of a cell; a screen reader says 主動技 (game-glass.css .card-kind).
  function cardKindMark(query, corner = false) {
    const kind = cardKind(query);
    if (!kind) return null;
    const mark = Object.assign(document.createElement('em'), { className: 'card-kind', textContent: kind.name.slice(0, corner ? 1 : 2) });
    for (const [name, value] of [['data-kind', kind.type], ['role', 'img'], ['aria-label', kind.name]]) mark.setAttribute(name, value);
    return mark;
  }
  function resolveItem(query) {
    const runtimeName = typeof query === 'object'
      ? String(query.name ?? '').trim()
      : String(query ?? '').trim();
    const slotMatch = runtimeName.match(/^(.*?)\s+\[(\d+)\]\s*$/u);
    const baseName = slotMatch?.[1]?.trim() ?? runtimeName;
    const requestedSlots = slotMatch ? Number(slotMatch[2]) : null;
    // A real itemId is compared across items AND equipment first and is final (no viewId/name fallthrough).
    const isObject = query && typeof query === 'object';
    const queryId = idKey(isObject ? query.itemId : query);
    let indexed = queryId !== null && (queryId > 0 || !isObject)
      ? state.byItemId?.items?.get(queryId) ?? state.byItemId?.equipment?.get(queryId)
      : find('items', query) ?? find('equipment', query);
    if (!indexed && baseName) {
      const normalizedBase = normalize(baseName);
      const candidates = state.missNames.has(normalizedBase) ? [] : itemNameCandidates(normalizedBase);
      if (!candidates.length && state.itemNames) {
        if (state.missNames.size >= missNamesCap) state.missNames.clear();
        state.missNames.add(normalizedBase);
      }
      indexed = requestedSlots === null
        ? candidates[0]
        : candidates.find((entry) => Number(entry.slots ?? 0) === requestedSlots) ?? candidates[0];
    }
    if (indexed) {
      const kind = state.itemEntries.has(indexed) ? 'items' : 'equipment';
      let resolved = resolve(kind, indexed.itemId);
      if (resolved.translationStatus === 'english-fallback' && /[\u3400-\u9fff]/u.test(runtimeName)) {
        resolved = { ...resolved, name: runtimeName, translationStatus: 'runtime-zh-hant', fallback: false };
      }
      return requestedSlots === null
        ? resolved
        : { ...resolved, name: `${resolved.name} [${requestedSlots}]` };
    }
    return missing('items', query);
  }
  // G8L-211 U6: one name path for every item screen. Order: catalog zh-Hant -> runtime name that is zh -> caller alias
  // (known English runtime names) -> ID index name (TW iteminfo; Korean names are never shown) -> "道具 #編號".
  // Legacy DBManager.js:2895-2900 looks the name up by ID in the same iteminfo row as the icon; the browser here cannot hold the
  // whole table (~190 KiB gzip), so IDs a screen lacks are asked in one batched /api/ro-item-names request.
  const hasLetters = text => /[㐀-鿿]/u.test(text);
  const nameCache = new Map(), nameAsked = new Set(), nameDone = new Set(), nameWaiting = new Set(), nameBound = new Set();
  let nameTimer = null, nameFlight = Promise.resolve();
  const flushNames = () => { nameTimer = null; return nameFlight = nameFlight.then(sendNames); };
  async function sendNames() {
    const ids = [...nameWaiting].sort((a, b) => a - b);
    nameWaiting.clear();
    for (let at = 0; at < ids.length; at += 100) {
      const chunk = ids.slice(at, at + 100);
      try {
        const result = await globalThis.CommandTracking.boundedAsset(async signal => {
          const response = await fetch(`/api/ro-item-names?ids=${chunk.join(',')}`, { signal });
          if (!response.ok) throw new Error('道具名稱讀取失敗');
          return response.json();
        });
        for (const [id, name] of Object.entries(result.names ?? {})) if (typeof name === 'string' && hasLetters(name)) nameCache.set(Number(id), name);
        for (const id of chunk) nameDone.add(id);
      } catch {
        for (const id of chunk) nameAsked.delete(id); // a later render may ask again
      }
    }
    for (const bound of Array.from(nameBound)) { // snapshot copy, as before (draw() may touch the set)
      if (!bound.node.isConnected) nameBound.delete(bound);
      else if (bound.draw()) nameBound.delete(bound);
    }
  }
  function lookupItemName(item, aliases) {
    const object = item !== null && typeof item === 'object';
    const id = idKey(object ? item.itemId : item);
    // The server's stand-in for a name it lacks (「道具 #2403」, 「物品 #2403」) is no name: it is asked by ID like the rest.
    const runtime = object ? String(item.name ?? '').trim().replace(/^(道具|物品) #\d+$/u, '') : id === null ? String(item ?? '').trim() : '';
    const resolved = id !== null || runtime ? resolveItem(object ? item : id ?? runtime) : null;
    if (resolved?.name && hasLetters(resolved.name)) return { name: resolved.name, final: true };
    if (runtime && hasLetters(runtime)) return { name: runtime, final: true };
    if (runtime && aliases?.[runtime]) return { name: aliases[runtime], final: true };
    if (id === null || id <= 0) return { name: '道具 #?', final: true };
    if (nameCache.has(id)) return { name: nameCache.get(id), final: true };
    if (!nameAsked.has(id)) {
      nameAsked.add(id);
      nameWaiting.add(id);
      nameTimer ??= setTimeout(flushNames, 0);
    }
    return { name: `道具 #${id}`, final: nameDone.has(id) };
  }
  const resolveItemName = (item, aliases) => lookupItemName(item, aliases).name;
  const itemLabel = (item, aliases) => `${Number(item?.refine) > 0 ? `+${Number(item.refine)} ` : ''}${resolveItemName(item, aliases)}`;
  // Text that must follow the late name: redraws when the batched answer lands.
  function bindItemName(node, item, format = name => name, aliases) {
    const draw = () => {
      const { name, final } = lookupItemName(item, aliases);
      node.textContent = format(name);
      return final;
    };
    if (!draw()) nameBound.add({ node, draw });
    return node;
  }
  // For text built before it is shown (logs): wait for the names of these IDs, then call the sync resolver.
  async function ensureItemNames(ids) {
    for (const id of ids) lookupItemName({ itemId: id });
    if (nameTimer) { clearTimeout(nameTimer); void flushNames(); }
    await nameFlight;
  }
  // G8L-211 item description: Legacy ItemInfo.js:264 shows identifiedDescriptionName from the iteminfo row; the table is ~865 KiB gzip,
  // so a popup asks for its one ID when it opens (/api/ro-item-desc). Resolves to zh-Hant lines (^RRGGBB kept) or null (no zh-Hant text:
  // the caller keeps its own fallback line). A failed request is not cached, so the next open asks again.
  const descCache = new Map(), descFlight = new Map();
  function loadItemDescription(item) {
    const id = idKey(item !== null && typeof item === 'object' ? item.itemId : item);
    if (id === null || id <= 0) return Promise.resolve(null);
    if (descCache.has(id)) return Promise.resolve(descCache.get(id));
    if (!descFlight.has(id)) {
      descFlight.set(id, globalThis.CommandTracking.boundedAsset(async signal => {
        const response = await fetch(`/api/ro-item-desc?ids=${id}`, { signal });
        if (!response.ok) throw new Error('道具說明讀取失敗');
        const lines = (await response.json()).descriptions?.[id];
        const ok = Array.isArray(lines) && lines.length && lines.every(line => typeof line === 'string') && hasLetters(lines.join(''));
        descCache.set(id, ok ? lines : null);
        return descCache.get(id);
      }).catch(() => null).finally(() => descFlight.delete(id)));
    }
    return descFlight.get(id);
  }
  // G8L-211 R4: Legacy loads a head palette (data/palette/머리/머리<style>_<sex>_<n>.pal) for hair colour n > 0 and the sprite's own for 0
  // (DBManager.js:1662 getHeadPalPath, EntityView.js:696 UpdateHeadPalette). The manifest carries each palette baked (manifest.hairColor); a colour
  // it does not carry draws the sprite palette, as a palette Legacy cannot load does (EntityRender.js:793-794).
  function hairSheets(manifest, sex, style, color) {
    const base = manifest.hair?.[`${sex}-${style}`];
    const baked = color > 0 ? manifest.hairColor?.[`${sex}-${style}`]?.[color] : null;
    if (!base || !baked) return base ?? null;
    return Object.fromEntries(Object.entries(base).map(([action, sheet]) => [action, baked[action] ? { ...sheet, ...baked[action] } : sheet]));
  }
  function resolvePaperDoll(characterState, manifest) {
    const character = characterState?.character ?? characterState;
    const equipment = characterState?.equipment ?? [];
    if (!character || !manifest) return { layers: [], missing: ['character-or-manifest'], source: null, verification: 'X' };
    if (character.look && lookQueries) return resolveLookPaperDoll(character.look, equipment, manifest);
    const sex = character.sex === 'F' ? 'female' : 'male';
    // G8L-203: rAthena job IDs -> showcase body keys for every 1st and 2nd job.
    // A key without a manifest body (see docs) resolves to no body layer, which
    // keeps the novice fallback instead of a wrong job.
    const jobs = jobBodyKeys;
    const job = jobs[Number(character.classId)];
    const hair = Math.max(1, Math.min(42, Number(character.hair) || 1));
    const equipmentAt = (bit, slots, excluded = []) => equipment.find((item) =>
      !excluded.includes(item)
      && ((Number(item.equipMask ?? item.equipTarget) & bit) !== 0 || slots.includes(item.slot)));
    const headTop = equipmentAt(256, ['headTop']);
    const headMid = equipmentAt(512, ['headMid'], [headTop]);
    const headLow = equipmentAt(1, ['headLow', 'headLower'], [headTop, headMid]);
    const rightHand = equipment.find((item) => item.slot === 'rightHand');
    const leftHand = equipment.find((item) => item.slot === 'leftHand');
    const weapon = rightHand ? resolve('equipment', rightHand) : null;
    const shield = leftHand ? resolve('equipment', leftHand) : null;
    const weaponType = normalize(rightHand?.weaponType ?? weapon?.weaponType);
    const weaponKey = weapon?.paperDollAsset?.key
      ?? ({ bow: 'bow', dagger: 'dagger', '1hsword': 'sword', '2hsword': 'twoHandSword', '1hspear': 'spear', '2hspear': 'twoHandSpear', '1haxe': 'axe', '2haxe': 'twoHandAxe', mace: 'club', staff: 'rod', revolver: 'revolver' })[weaponType]
      ?? null;
    const weaponFallbackKey = weapon?.paperDollAsset?.fallbackKey ?? null;
    const shieldKey = shield?.paperDollAsset?.key
      ?? ({ 1: 'guard', 2: 'buckler', 3: 'shield', 4: 'mirrorShield' })[Number(leftHand?.viewId ?? shield?.viewId)]
      ?? null;
    const headgearAsset = (item, slot) => {
      if (!item) return null;
      const resolved = resolve('equipment', item);
      const viewId = Number(item.viewId ?? resolved?.paperDollAsset?.viewId ?? resolved?.viewId);
      const byView = manifest.equipment?.headgearByView?.[String(viewId)];
      if (byView?.slot === slot && byView?.[sex]) return byView[sex];
      return manifest.equipment?.[slot]?.[String(item.itemId)]?.[sex] ?? null;
    };
    const layers = {
      body: manifest.body?.[`${job}-${sex}`] ?? null,
      hair: hairSheets(manifest, sex, hair, Number(character.hairColor) || 0),
      head: headgearAsset(headTop, 'headTop'),
      headTop: headgearAsset(headTop, 'headTop'),
      headMid: headgearAsset(headMid, 'headMid'),
      headLow: headgearAsset(headLow, 'headLow'),
      weapon: weaponKey
        ? manifest.equipment?.weapon?.[weaponKey]?.[`${job}-${sex}`]
          ?? manifest.equipment?.weapon?.[weaponFallbackKey]?.[`${job}-${sex}`]
          ?? null
        : null,
      shield: shieldKey ? manifest.equipment?.shield?.[shieldKey]?.[`${job}-${sex}`] ?? null : null,
      garment: null, costume: null,
    };
    return {
      layers,
      layerOrder: manifest.layerOrder ?? ['headTopBack', 'headMidBack', 'headLowBack', 'weaponBack', 'hairBack', 'shieldBack', 'body', 'garment', 'shieldFront', 'weaponFront', 'hairFront', 'headLowFront', 'headMidFront', 'headTopFront', 'costume'],
      missing: Object.entries(layers).filter(([, value]) => !value).map(([key]) => key),
      source: '/ro/client/showcase/manifest.json', verification: 'A',
    };
  }

  // Only asset lookup here: Native has already resolved every appearance rule.
  function resolveLookPaperDoll(look, equipment, manifest) {
    const query = (kind, options) => lookQueries.lookAsset(kind, look[kind], options);
    const invisible = query('job').invisible, sex = query('sex').spriteId === 0 ? 'female' : 'male';
    const jobs = jobBodyKeys;
    const job = jobs[query('job').spriteId], bodyKey = `${job}-${sex}`;
    const weaponKeys = {1:'dagger',2:'sword',3:'twoHandSword',4:'spear',5:'twoHandSpear',6:'axe',7:'twoHandAxe',8:'club',10:'rod',11:'bow',17:'revolver'};
    const weaponLayer = result => {
      if (!result.spriteId) return null;
      const asset = state.byItemId?.equipment?.get(result.itemId)?.paperDollAsset;
      return manifest.equipment?.weaponByView?.[result.spriteId]?.[bodyKey]
        ?? manifest.equipment?.weapon?.[asset?.key ?? weaponKeys[result.spriteId]]?.[bodyKey]
        ?? manifest.equipment?.weapon?.[asset?.fallbackKey]?.[bodyKey] ?? null;
    };
    const headLayer = (kind, slot) => {
      const result = query(kind);
      if (!result.spriteId) return null;
      const byView = manifest.equipment?.headgearByView?.[result.spriteId];
      return byView?.slot === slot ? byView[sex] ?? null : manifest.equipment?.[slot]?.[result.itemId]?.[sex] ?? null;
    };
    const left = equipment.find(item => item.slot === 'leftHand' || (Number(item.equipMask) & 32) !== 0);
    const shield = query('shield', {leftItemId:left?.itemId});
    const leftWeapon = lookQueries.itemView(left?.itemId).type === 'Weapon';
    const shieldKeys = {1:'guard',2:'buckler',3:'shield',4:'mirrorShield'};
    const layers = {
      body: manifest.body?.[bodyKey] ?? null, hair: look.hair === 0 ? null : hairSheets(manifest, sex, query('hair').spriteId, query('hairColor').spriteId),
      head: headLayer('headTop','headTop'), headTop: headLayer('headTop','headTop'),
      headMid: headLayer('headMid','headMid'), headLow: headLayer('headBottom','headLow'),
      weapon: weaponLayer(query('weapon')),
      // G8L-211 R2: the weapon view's swing trail (Legacy files.weapon_trail, DBManager.js:2542-2560 getWeaponTrail), its own main layer.
      weaponTrail: manifest.equipment?.weaponTrailByView?.[query('weapon').spriteId]?.[bodyKey] ?? null,
      shield: leftWeapon ? weaponLayer(shield) : shield.spriteId ? manifest.equipment?.shield?.[shieldKeys[shield.spriteId]]?.[bodyKey] ?? null : null,
      garment: null, costume: null,
    };
    if (invisible) for (const key of Object.keys(layers)) layers[key] = null;
    return {layers, invisible, layerOrder:manifest.layerOrder, missing:Object.entries(layers).filter(([,v]) => !v).map(([key]) => key),
      source:'/ro/client/showcase/manifest.json',verification:'A'};
  }

  let appearanceSource, appearanceApi;
  async function appearanceLookAssets() {
    const { createLookAssets } = await import('./ro-look-assets.mjs');
    if (appearanceSource !== state.indexes) {
      appearanceSource = state.indexes;
      appearanceApi = createLookAssets(appearanceSource);
    }
    return appearanceApi;
  }

  window.roAssetResolver = Object.freeze({
    configureLookAssets(factory) { lookFactory = factory; lookQueries = factory(state.indexes); },
    lookAsset: (kind, value, options) => lookQueries.lookAsset(kind, value, options),
    load, reload: () => load(true), version: () => state.version,
    appearanceLookAssets,
    resolveItemIcon, createItemIconImage,
    twCards: () => [...(state.byItemId?.items.values() ?? [])].filter(entry => entry.cardSet === 'tw').map(entry => ({ itemId: entry.itemId, name: entry.zhHantName })),
    resolveItemAsset: resolveItem, cardKind, cardKindMark,
    resolveItemName, itemLabel, bindItemName, ensureItemNames, loadItemDescription,
    resolveEquipmentAsset: (query) => resolve('equipment', query),
    resolveSkillAsset: (query) => resolve('skills', query),
    resolveMonsterAsset: (query) => resolve('monsters', query),
    resolveMonsterDisplayName,
    resolveNpcAsset: (query) => resolve('npcs', query),
    resolveNpcAssetsForMap: (mapId) =>
      (state.npcsByMap.get(mapId) ?? []).map((npc) => resolve('npcs', npc.npcId)),
    resolveMapAsset: (query) => resolve('maps', query),
    resolvePaperDoll,
  });
})();
