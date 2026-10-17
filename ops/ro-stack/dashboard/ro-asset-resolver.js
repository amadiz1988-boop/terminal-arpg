(() => {
  'use strict';
  const refreshAfterMs = 60000;
  const loggedMissing = new Set();
  let state = { version: '', checkedAt: 0, indexes: {}, lookups: {}, npcsByMap: new Map(), itemNames: null, itemEntries: new Set(), missNames: new Set() };
  let loading = null;
  let legacyItemIcons = new Set();

  const normalize = (value) => String(value ?? '').trim().toLocaleLowerCase('zh-Hant');
  const looseItemNameSeparators = /[\s_'’-]+/gu;
  const normalizeLooseItemName = (value) => normalize(value).replace(looseItemNameSeparators, '');
  const aliases = (entry) => [
    entry.itemId, entry.skillId, entry.mobId, entry.npcId, entry.navigationId,
    entry.classId, entry.viewId, entry.npcKey, entry.mapId, entry.key,
    entry.aegisName, entry.internalName, entry.scriptName, entry.zhHantName,
    entry.canonicalZhHant, entry.enName, ...(entry.aliases ?? []),
  ].filter((value) => value !== null && value !== undefined);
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
    const lookups = {};
    const itemNames = { exact: new Map(), loose: new Map() };
    for (const [kind, entries] of Object.entries(payload.indexes ?? {})) {
      const lookup = new Map();
      const nameKind = kind === 'items' || kind === 'equipment';
      let order = kind === 'items' ? 0 : 1e7;
      for (const entry of entries) {
        const candidate = nameKind ? { entry, order: order++ } : null;
        for (const value of aliases(entry)) {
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
    state = {
      version: payload.version, checkedAt: Date.now(), indexes: payload.indexes, lookups, npcsByMap,
      itemNames, itemEntries: new Set(payload.indexes?.items ?? []), missNames: new Set(),
    };
  }
  async function load(force = false) {
    if (!force && state.version && Date.now() - state.checkedAt < refreshAfterMs) return state.version;
    if (loading) return loading;
    loading = fetch('/api/ro-assets', {
      cache: 'no-store',
      headers: state.version ? { 'if-none-match': `"${state.version}"` } : {},
    }).then(async (response) => {
      if (response.status === 304) {
        state.checkedAt = Date.now();
        return state.version;
      }
      if (!response.ok) throw new Error('RO 原廠資產索引讀取失敗');
      rebuild(await response.json());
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
      for (const value of priority.map((key) => query[key])) {
        const found = find(kind, value);
        if (found) return found;
      }
      return null;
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
  function resolveItem(query) {
    const runtimeName = typeof query === 'object'
      ? String(query.name ?? '').trim()
      : String(query ?? '').trim();
    const slotMatch = runtimeName.match(/^(.*?)\s+\[(\d+)\]\s*$/u);
    const baseName = slotMatch?.[1]?.trim() ?? runtimeName;
    const requestedSlots = slotMatch ? Number(slotMatch[2]) : null;
    let indexed = find('items', query) ?? find('equipment', query);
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
    const aegisName = typeof query === 'object' ? query.aegisName : query;
    if (legacyItemIcons.has(aegisName)) return {
      kind: 'items', query, name: typeof query === 'object' ? query.name ?? null : null,
      aegisName, asset: { webPath: `/ro/client/items/${encodeURIComponent(aegisName)}.png` },
      assetStatus: 'ready', translationStatus: 'runtime-name', verificationGrade: 'D', diagnosticCode: null,
    };
    return missing('items', query);
  }
  // G8L-203: rAthena job IDs -> showcase body keys for every 1st and 2nd job.
  // A key without a manifest body (see docs) resolves to no body layer, which
  // keeps the novice fallback instead of a wrong job.
  const paperDollJobs = {
    0: 'novice', 1: 'swordsman', 2: 'mage', 3: 'archer', 4: 'acolyte', 5: 'merchant', 6: 'thief',
    7: 'knight', 8: 'priest', 9: 'wizard', 10: 'blacksmith', 11: 'hunter', 12: 'assassin',
    14: 'crusader', 15: 'monk', 16: 'sage', 17: 'rogue', 18: 'alchemist', 19: 'bard', 20: 'dancer',
    21: 'taekwon', 4046: 'taekwon', 23: 'supernovice', 24: 'gunslinger', 25: 'ninja',
  };
  // G8L-211 W-LOOK (costume paperdoll v5 §3.2.2): the shown look {top,mid,low,robe} (Native lk) per layer.
  // [layer, look cell, costume kind, costume position bit, normal position bit, showcase manifest slot]
  const lookLayers = [['headTop', 'top', 'head', 1024, 256, 'headTop'], ['headMid', 'mid', 'head', 2048, 512, 'headMid'],
    ['headLow', 'low', 'head', 4096, 1, 'headLow'], ['garment', 'robe', 'robe', 8192, 4, 'garment']];
  const lookActions = ['stand', 'walk', 'sit', 'attack', 'bowAttack'];
  const costumeMissingCap = 128;
  const costumeMissingKeys = new Set();
  function noteCostumeMissing(key) {
    if (costumeMissingKeys.has(key)) return;
    costumeMissingKeys.add(key);
    if (costumeMissingKeys.size > costumeMissingCap) costumeMissingKeys.delete(costumeMissingKeys.values().next().value);
    console.debug('MISSING_COSTUME_VIEW', key);
  }
  const lookOf = (character) => (character?.look && typeof character.look === 'object' ? character.look : null);
  const sexKey = (character) => (character?.sex === 'F' ? 'female' : 'male');
  // What the costume loader must load for this look (the non-zero cells; head by sex, robe by <job>-<sex>).
  function costumeNeeds(characterState, actions = ['stand']) {
    const character = characterState?.character ?? characterState;
    const look = lookOf(character);
    if (!look) return [];
    const sex = sexKey(character), job = paperDollJobs[Number(character.classId)];
    const needs = new Map();
    for (const [, cell, kind] of lookLayers) {
      const view = Number(look[cell]);
      if (!Number.isSafeInteger(view) || view <= 0 || (kind === 'robe' && !job)) continue;
      const key = kind === 'head' ? sex : `${job}-${sex}`;
      const id = `${kind}:${view}:${key}`;
      const need = needs.get(id) ?? { kind, view, key, actions: [] };
      for (const action of actions) if (!need.actions.includes(action)) need.actions.push(action);
      needs.set(id, need);
    }
    return [...needs.values()];
  }
  function resolvePaperDoll(characterState, manifest) {
    const character = characterState?.character ?? characterState;
    const equipment = characterState?.equipment ?? [];
    if (!character || !manifest) return { layers: [], missing: ['character-or-manifest'], source: null, verification: 'X' };
    const sex = character.sex === 'F' ? 'female' : 'male';
    const job = paperDollJobs[Number(character.classId)];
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
      hair: manifest.hair?.[`${sex}-${hair}`] ?? null,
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
    // G8L-211 W-LOOK (costume paperdoll v5 §3.2.2). The layers above are state A: no look (Native before lk, a full capped
    // to null, no full yet) or the costume index not ready (loading / absent) = today's drawing. State B, like the original
    // client (it only knows View ids): per layer v = look[cell]; 0 = nothing; the costume View (still loading = the state A
    // art of that action as a placeholder, never a costume URL); else the same View in the showcase manifest (head only);
    // else the same View stored as the worn normal item; else nothing, logged once per View. Only peek: no load from here.
    // "Nothing" as roBrowser: vthibault/roBrowser master src/Renderer/Entity/EntityRender.js renderElement() returns
    // without drawing when the layer's spr/act is unset or not loaded (`if (!files.spr || !files.act) return;`,
    // `if (!spr || !act) return;`, about L289-303).
    const look = lookOf(character), sprites = window.CostumeSprites;
    if (look && sprites?.indexState?.() === 'ready') {
      const viewOf = (item) => {
        if (!item) return NaN;
        const resolved = resolve('equipment', item);
        const view = Number(item.viewId ?? resolved?.paperDollAsset?.viewId ?? resolved?.viewId);
        return Number.isFinite(view) ? view : NaN;
      };
      const normalAt = { headTop, headMid, headLow, garment: equipment.find((item) => (Number(item.equipMask ?? item.equipTarget) & 4) !== 0 || item.slot === 'garment') };
      for (const [name, cell, kind, costumeBit, , slot] of lookLayers) {
        const view = Number(look[cell]);
        if (!Number.isSafeInteger(view) || view <= 0) { layers[name] = null; continue; }
        const key = kind === 'head' ? sex : `${job}-${sex}`;
        const stand = sprites.peek(kind, view, key, 'stand');
        if (stand.state === 'ready' || stand.state === 'loading') {
          const placeholder = layers[name], layer = {};
          for (const action of lookActions) {
            const found = action === 'stand' ? stand : sprites.peek(kind, view, key, action);
            if (found.state === 'ready') layer[action] = found.asset;
            else if (found.state === 'loading' && placeholder?.[action]) layer[action] = placeholder[action];
          }
          layers[name] = Object.keys(layer).length ? layer : null;
          continue;
        }
        const byView = kind === 'head' ? manifest.equipment?.headgearByView?.[String(view)]?.[sex] : null;
        if (byView) { layers[name] = byView; continue; }
        const normal = normalAt[name];
        const costumeItem = equipment.find((item) => (Number(item.equipMask ?? item.equipTarget) & costumeBit) !== 0);
        const sameView = normal && (viewOf(normal) === view || !costumeItem
          || (Number.isFinite(viewOf(costumeItem)) && viewOf(costumeItem) !== view));
        const stored = sameView
          ? (kind === 'head' ? headgearAsset(normal, slot) : manifest.equipment?.garment?.[String(normal.itemId)]?.[sex] ?? null)
          : null;
        if (!stored) noteCostumeMissing(`${kind}:${view}`);
        layers[name] = stored ?? null;
      }
      layers.head = layers.headTop;
    }
    return {
      layers,
      layerOrder: manifest.layerOrder ?? ['headTopBack', 'headMidBack', 'headLowBack', 'weaponBack', 'hairBack', 'shieldBack', 'body', 'garment', 'shieldFront', 'weaponFront', 'hairFront', 'headLowFront', 'headMidFront', 'headTopFront', 'costume'],
      missing: Object.entries(layers).filter(([, value]) => !value).map(([key]) => key),
      source: '/ro/client/showcase/manifest.json', verification: 'A',
    };
  }

  window.roAssetResolver = Object.freeze({
    load, reload: () => load(true), version: () => state.version,
    registerItemManifest(keys) { legacyItemIcons = new Set(keys ?? []); },
    resolveItemAsset: resolveItem,
    resolveEquipmentAsset: (query) => resolve('equipment', query),
    resolveSkillAsset: (query) => resolve('skills', query),
    resolveMonsterAsset: (query) => resolve('monsters', query),
    resolveMonsterDisplayName,
    resolveNpcAsset: (query) => resolve('npcs', query),
    resolveNpcAssetsForMap: (mapId) =>
      (state.npcsByMap.get(mapId) ?? []).map((npc) => resolve('npcs', npc.npcId)),
    resolveMapAsset: (query) => resolve('maps', query),
    resolvePaperDoll,
    costumeNeeds,
    costumeMissing: () => [...costumeMissingKeys],
  });
})();
