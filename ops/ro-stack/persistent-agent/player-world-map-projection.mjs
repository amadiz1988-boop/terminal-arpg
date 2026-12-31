import { inflateSync } from 'node:zlib';
import { KAFRA_CONTENT } from './kafra-content.mjs';
import { buildWorldMapDestinationList } from './world-map-destination-list.mjs';
import { worldMapTeleportCost, worldMapTeleportDecision } from './world-map-teleport-policy.mjs';
import { VIEW_SPOTS, viewRow } from '../view-spots.mjs';

const mapIdPattern = /^[a-z0-9_]{1,31}$/;
const fieldSaveHubs = new Set(['cmd_fild07', 'prt_fild05']);
const nonFlagTowns = new Set(['morocc', 'moscovia']);

// Match the loaded-script extraction rules in Native's Kafra catalog generator.
export function parseKafraSavedPoints(sources) {
  const byMap = new Map();
  for (const { path, text } of sources) {
    const lines = String(text).split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const declaration = lines[index].match(/^([a-z0-9_]+),\d+,\d+,\d+\s+script\s+(.+?)\t[^\t]+,\{\s*$/i);
      if (!declaration) continue;
      const start = index, body = [];
      while (++index < lines.length && !/^}\s*$/.test(lines[index])) body.push(lines[index]);
      if (index === lines.length) throw new Error(`Unclosed Kafra script: ${path}:${start + 1}`);
      const script = body.join('\n');
      const kafra = script.match(/callfunc\s+"F_Kafra"\s*,\s*(\d+)\s*,\s*(\d+)/);
      const directSave = /select\("Save(?::|"\))/.test(script);
      if (!kafra && !directSave) continue;
      if (kafra) {
        const welcome = Number(kafra[1]), menu = Number(kafra[2]);
        if (welcome === 2 || [2, 5, 6, 9].includes(menu)) continue;
        if (![0, 1, 3, 4, 7, 8, 10].includes(menu))
          throw new Error(`Unclassified Kafra menu: ${path}:${start + 1} (${menu})`);
      }
      for (const match of script.matchAll(/savepoint\s+"([a-z0-9_]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*1\s*,\s*1\s*;/g)) {
        const [, map, xText, yText] = match;
        if (!mapIdPattern.test(map) || map !== declaration[1])
          throw new Error(`Kafra save map differs from service map: ${path}:${start + 1}`);
        const point = { map, x: Number(xText), y: Number(yText),
          npc: declaration[2].split('::').at(-1), source: path,
          line: start + 1 + script.slice(0, match.index).split('\n').length };
        const candidates = byMap.get(map) ?? [];
        if (!candidates.some((row) => row.x === point.x && row.y === point.y))
          candidates.push(point);
        byMap.set(map, candidates);
      }
    }
  }
  for (const candidates of byMap.values())
    candidates.sort((a, b) => a.x - b.x || a.y - b.y);
  return byMap;
}

function passableTownCell(mapCache, map, x, y) {
  const cached = mapCache.get(map);
  if (!cached || x <= 0 || y <= 0 || x >= cached.width - 1 || y >= cached.height - 1)
    return false;
  try {
    const cells = inflateSync(cached.compressed);
    return cells.length === cached.width * cached.height &&
      [0, 3].includes(cells[y * cached.width + x]);
  } catch { return false; }
}

function playerSummary(summary, kind) {
  if (kind === 'town') return { id: summary.id, name: summary.name, category: 'TOWN' };
  return {
    id: summary.id, name: summary.name, category: summary.category,
    dungeon: summary.dungeon,
    levelRange: summary.levelRange, fullLevelRange: summary.fullLevelRange,
    normalMonsterCount: summary.normalMonsterCount,
    primaryMonsters: summary.primaryMonsters,
  };
}

export function buildPlayerWorldMapProjection({ mapInfo, catalog, mapCache,
  townFlagMaps, sourceIndex, savedPointSources, mapNames = {}, graph = new Map() }) {
  const savedPoints = parseKafraSavedPoints(savedPointSources);
  const normalSpawns = new Set(sourceIndex.maps.filter((row) =>
    row.monsters?.length > 0).map((row) => row.map));
  const positioned = new Set(mapInfo.worldMap.regions.flatMap((region) => region.mapIds));
  const rows = new Map(), farmRows = new Map(), townRows = new Map();
  const unresolvedTowns = [];
  for (const map of positioned) {
    const summary = mapInfo.maps[map], row = catalog.get(map);
    if (!summary || !row) continue;
    if (row.kind === 'farm' && row.farmable === true &&
        row.farmSelectionAvailable === true && row.normalMonsterCount > 0 &&
        summary.unlocked === true && normalSpawns.has(map)) {
      farmRows.set(map, row);
      rows.set(map, row);
    }
  }
  for (const [map, candidates] of savedPoints) {
    const legal = candidates.filter((point) => passableTownCell(mapCache, map, point.x, point.y));
    if (!legal.length) continue;
    const savedPoint = map === 'prontera'
      ? legal.find((point) => point.x === 116 && point.y === 73)
      : legal[0];
    if (!savedPoint) continue;
    const summary = mapInfo.maps[map] ?? { id: map, name: mapNames[map] ?? map };
    const locationClass = fieldSaveHubs.has(map) ? 'FIELD_SAVE_HUB'
      : townFlagMaps.has(map) || nonFlagTowns.has(map) ? 'ACTUAL_TOWN' : 'SERVICE_HUB';
    const row = { map, name: summary.name, kind: 'town', locationClass, townFlag: townFlagMaps.has(map), // MF_TOWN：Native 對這種城鎮接受任意落點；沒有的（夢羅克、莫斯科等）只接受卡普拉存點（command-admission.mjs）
      kafraSaveService: true, farmable: false, farmSelectionAvailable: false,
      townTeleportAvailable: true, minLevel: null,
      landing: { x: savedPoint.x, y: savedPoint.y, source: savedPoint.source },
      savedPoint: { map, x: savedPoint.x, y: savedPoint.y },
      saveDestinations: legal.map(({ x, y }) => ({ x, y })) };
    townRows.set(map, row);
    if (!rows.has(map)) rows.set(map, row);
  }
  // Izlude's rAthena save command uses a conditional map expression, so it is
  // not part of Native's static Kafra catalog. Its existing MF_TOWN path stays.
  const izlude = KAFRA_CONTENT.izlude;
  const izludeCatalog = catalog.get('izlude');
  if (!townRows.has('izlude') && izludeCatalog?.townTeleportAvailable &&
      passableTownCell(mapCache, 'izlude', izlude.saveX, izlude.saveY)) {
    const row = { ...izludeCatalog, locationClass: 'ACTUAL_TOWN', townFlag: townFlagMaps.has('izlude'),
      landing: { x: izlude.saveX, y: izlude.saveY, source: 'rathena-kafra-save:izlude' },
      savedPoint: { map: 'izlude', x: izlude.saveX, y: izlude.saveY } };
    townRows.set('izlude', row);
    if (!rows.has('izlude')) rows.set('izlude', row);
  }
  // The World Tree is an unconditional return destination, independent of
  // Kafra save scripts, map-cache entries and ordinary map eligibility.
  const hub = { map: 'g8l_hub', name: '世界樹', kind: 'town', townFlag: false,
    locationClass: 'SERVICE_HUB', kafraSaveService: false,
    farmable: false, farmSelectionAvailable: false, townTeleportAvailable: true,
    minLevel: null, landing: { x: 200, y: 170, source: 'world-tree:g8l_hub' },
    savedPoint: { map: 'g8l_hub', x: 200, y: 170 } };
  townRows.set(hub.map, hub);
  rows.set(hub.map, hub);
  for (const map of positioned)
    if (townFlagMaps.has(map) && !townRows.has(map))
      unresolvedTowns.push({ map, reason: 'NO_PERMANENT_KAFRA_SAVE_SERVICE' });
  const regions = mapInfo.worldMap.regions.flatMap((region) => {
    const mapIds = region.mapIds.filter((map) => rows.has(map));
    if (!mapIds.length) return [];
    const mapId = mapIds.includes(region.mapId) ? region.mapId : mapIds[0];
    return [{ regionId: region.regionId, mapId, mapIds,
      name: mapInfo.maps[mapId].name,
      labelKind: rows.get(mapId).kind === 'town' ? 'town' : region.labelKind,
      position: region.position,
      levelRange: rows.get(mapId).kind === 'farm'
        ? mapInfo.maps[mapId].levelRange : null }];
  });
  const maps = Object.fromEntries([...rows].map(([map, row]) =>
    [map, playerSummary(mapInfo.maps[map] ?? { id: map, name: row.name }, row.kind)]));
  const destinationList = buildWorldMapDestinationList({ farmRows, townRows,
    sourceIndex, graph });
  return {
    rows, farmRows, townRows, viewRows: Object.keys(VIEW_SPOTS).map(viewRow), savedPoints, unresolvedTowns, destinationList,
    hiddenMapCount: positioned.size - [...rows.keys()].filter((map) => positioned.has(map)).length,
    worldMap: { image: mapInfo.worldMap.image, width: mapInfo.worldMap.width,
      height: mapInfo.worldMap.height, regions, maps },
  };
}

// G8L-211 W2 M11: playerWorldMapAvailability moved verbatim from dashboard.mjs.
export function createPlayerWorldMapAvailability({
  playerWorldMapProjection, pushReadModel, readPersistentAgentLiveStatusView, sql, worldMapTownFlagMaps,
}) {
async function playerWorldMapAvailability(account) {
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    return { maps: [], towns: [], worldMap: playerWorldMapProjection.worldMap,
      destinationList: playerWorldMapProjection.destinationList,
      player: null, cooldownSeconds: 60 };
  // G8L-211 單一真相：等級、Zeny、儲存據點只讀 Native 推送（f.lv／f.zeny／authoritativeSavePoint），沒有就未知／未設定，不回退 DB。
  // PK-N6：冷卻到期也讀推送（f.tpAt）；只有還沒推這欄的舊 Native 才走原本那一句 char_reg_num（每次開窗一次，不輪詢）。
  const pushed = pushReadModel.snapshot(account);
  const pushedAvailableAt = Number.isSafeInteger(pushed?.teleportAvailableAt) ? pushed.teleportAvailableAt : null;
  const [cooldown, live] = await Promise.all([
    pushedAvailableAt ?? sql(`SELECT COALESCE(r.value,0) FROM \`char\` c LEFT JOIN char_reg_num r ON r.char_id=c.char_id AND r.\`key\`='world_teleport_available_at' AND r.\`index\`=0 WHERE c.char_id=${charId} AND c.account_id=${Number(account.accountId)} LIMIT 1;`),
    readPersistentAgentLiveStatusView(charId),
  ]);
  const nativeInt = value => Number.isSafeInteger(value) ? value : null;
  const baseLevel = nativeInt(pushed?.baseLevel), zeny = nativeInt(pushed?.zeny);
  const { map: savedMap, x: savedX, y: savedY } = pushReadModel.savePoint(charId) ?? {};
  const availableText = String(cooldown ?? '').split('	')[0];
  const currentMap = live?.fresh ? String(live.map ?? '') : null;
  const availableAt = Number(availableText) || 0;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const currentIsTown = worldMapTownFlagMaps.has(currentMap) ||
    playerWorldMapProjection.townRows.has(currentMap);
  const savedTownRow = playerWorldMapProjection.townRows.get(savedMap);
  const savedTown = savedMap === 'g8l_hub' && Number(savedX) === 200 && Number(savedY) === 170
    ? { map: savedMap, name: savedTownRow?.name ?? '世界樹',
      x: Number(savedX), y: Number(savedY) } : null;
  const rows = [...playerWorldMapProjection.farmRows.values(),
    ...playerWorldMapProjection.townRows.values()].map((row) => {
    const playerRow = { map: row.map, name: row.name, kind: row.kind,
      locationClass: row.locationClass ?? null,
      farmable: row.kind === 'farm',
      farmSelectionAvailable: row.kind === 'farm',
      minLevel: row.minLevel,
      ...(row.kind === 'town' ? { savedPoint: row.map === 'g8l_hub' ? { x: 200, y: 170 } : null,
        saveAvailable: row.map === 'g8l_hub' } : {}) };
    if (!currentMap || baseLevel === null || zeny === null)
      return { ...playerRow, buttonState: 'PLAYER_STATE_UNAVAILABLE', cost: null };
    const decision = worldMapTeleportDecision({ kind: row.kind,
      currentMap, targetMap: row.map, baseLevel, minLevel: row.minLevel,
      zeny, currentIsTown, availableAt, nowSeconds });
    const sameMapIdleFarmStart = row.kind === 'farm' &&
      decision.reason === 'ALREADY_ON_TARGET_MAP' &&
      live?.agentMode === 'PERSISTENT_IDLE';
    return { ...playerRow, buttonState: sameMapIdleFarmStart ? 'AVAILABLE' : decision.reason,
      cost: decision.cost ?? worldMapTeleportCost({ kind: row.kind, currentMap, baseLevel, minLevel: row.minLevel }),
      cooldownRemaining: decision.cooldownRemaining ?? 0,
      cooldownSeconds: decision.cooldownSeconds ?? 0,
      currentZeny: zeny };
  });
  // 觀賞區（view-spots.mjs）：不進城鎮清單，只有天氣事件的「去看看」用。伺服器對它一律看冷卻，所以當作城鎮間移動來判斷
  const viewSpots = (playerWorldMapProjection.viewRows ?? []).map(({ map, targetMap }) => {
    const decision = currentMap && baseLevel !== null && zeny !== null ? worldMapTeleportDecision({ kind: 'town',
      currentMap, targetMap, baseLevel, zeny, currentIsTown: true, availableAt, nowSeconds })
      : { reason: 'PLAYER_STATE_UNAVAILABLE' };
    return { map, name: playerWorldMapProjection.farmRows.get(map)?.name ?? '野外', kind: 'view', buttonState: decision.reason,
      cost: 0, cooldownRemaining: decision.cooldownRemaining ?? 0, cooldownSeconds: decision.cooldownSeconds ?? 0 };
  });
  return { maps: rows.filter((row) => row.kind === 'farm'),
    towns: rows.filter((row) => row.kind === 'town'), viewSpots,
    player: { baseLevel, zeny, currentMap, phase: live?.fresh ? live.phase : null,
      currentX: live?.fresh ? Number(live.x) : null,
      currentY: live?.fresh ? Number(live.y) : null,
      availableAt, savedTown, savedTownSetupRequired: !savedTown },
    worldMap: playerWorldMapProjection.worldMap,
    destinationList: playerWorldMapProjection.destinationList,
    cooldownSeconds: 60 };
}
  return playerWorldMapAvailability;
}
