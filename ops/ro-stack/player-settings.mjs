import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { queryInventory } from './character-query.mjs';
import { nearestSupplyHubForMap, supplyHubs } from './grind-hub-routing.mjs';
import { FARM_MAP_SOURCE } from './persistent-agent/web-canary.mjs';
import { readFile } from './static-file-content-cache.mjs';
import { instanceId } from './web-auth-session.mjs';
import { huntSafetyCommandEnabled } from './dashboard/config-capabilities.mjs';
import { huntListEditRules } from './dashboard/farm-execution-profile.mjs';

// G8L-211 W2 M9a: the player's hunting target (grind-target.json) and supply cycle (supply-cycle.json), B15, moved verbatim
// from dashboard.mjs together with the observation config cache both read through.

// dashboard.mjs imports it and calls configurePlayerSettings once at boot to hand over what it owns (paths, map graph, SQL
// runner, the grind-target commit tail, command writers); it only runs while serving requests. The cache and the supply
// constants are plain values, so dashboard may hand observationConfigCache around from boot on.
let instancesRoot, physicalMapGraph, mapRoutingIndex, farmMapEligibility, HttpError, sql, grindTargetGeneration, commitGrindTarget,
  queueCharacterCommand, ensureWorker;
export function configurePlayerSettings(deps) {
  ({ instancesRoot, physicalMapGraph, mapRoutingIndex, farmMapEligibility, HttpError, sql, grindTargetGeneration, commitGrindTarget,
    queueCharacterCommand, ensureWorker } = deps);
}
export { observationConfigCache, readGrindTarget, normalizeGrindTarget, writeJsonAtomic, saveGrindTarget, saveSupplyCycle };

const observationConfigCache = new Map();

async function readGrindTarget(account) {
  const key = `grind:${Number(account.accountId)}`,
    now = Date.now(),
    cached = observationConfigCache.get(key);
  if (cached?.value !== undefined && now - cached.at < 1_000)
    return cached.value;
  if (cached?.pending) return await cached.pending;
  // W3-HF4 (review3 m1): a read that a commit overtook (generation moved, or the entry was replaced) does not publish.
  const generation = grindTargetGeneration(key);
  const pending = (async () => {
    try {
      return normalizeGrindTarget(JSON.parse(
        await readFile(
          join(instancesRoot, instanceId(account.accountId), 'grind-target.json'),
          'utf8',
        ),
      ));
    } catch {
      return null;
    }
  })();
  const entry = {
    at: cached?.at ?? 0,
    value: cached?.value,
    pending,
  };
  observationConfigCache.set(key, entry);
  try {
    const value = await pending;
    if (observationConfigCache.get(key) === entry && grindTargetGeneration(key) === generation)
      observationConfigCache.set(key, { at: Date.now(), value, pending: null });
    return value;
  } catch (error) {
    if (observationConfigCache.get(key) === entry) observationConfigCache.delete(key);
    throw error;
  }
}

// MOB_SELECTION_REMOVED / LEGACY_MOBID_IGNORED: only targetMap is read.
// A legacy mobId in an old grind-target.json is ignored, never exposed,
// never a filter and never used to reject or rewrite the map.
function normalizeGrindTarget(value) {
  return /^[a-z0-9_]{1,31}$/.test(value?.mapId ?? '')
    ? {
        mapId: value.mapId,
        name: String(value.name ?? value.mapId),
        levelRange: value.levelRange ?? null,
        updatedAt: Number(value.updatedAt ?? 0),
        source: Object.values(FARM_MAP_SOURCE).includes(String(value.source ?? ''))
          ? String(value.source)
          : null,
        legacyUnclassified: !Object.values(FARM_MAP_SOURCE).includes(
          String(value.source ?? ''),
        ),
      }
    : null;
}

async function readCharacterSavePoint(accountId, charId = null) {
  const output = await sql(
    `SELECT save_map,save_x,save_y FROM \`char\` WHERE account_id=${Number(accountId)} AND ${Number.isSafeInteger(Number(charId)) && Number(charId) > 0 ? `char_id=${Number(charId)}` : 'char_num=0'} LIMIT 1;`,
  );
  if (!output) return null;
  const [map, xText, yText] = output.split('\t'),
    x = Number(xText),
    y = Number(yText);
  return /^[a-z0-9_]{1,31}$/.test(map) &&
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y)
    ? { map, x, y }
    : null;
}

function supplyHubForMap(mapId) {
  const normalizedMapId = String(mapId ?? '');
  return normalizedMapId
    ? nearestSupplyHubForMap(
        normalizedMapId,
        physicalMapGraph,
        mapRoutingIndex.maps?.[normalizedMapId],
      )
    : supplyHubs.prontera;
}

function configLineValue(config, name) {
  return config.match(new RegExp(`^${name}(?:[\\t ]+(.*))?$`, 'm'))?.[1]?.trim() ?? '';
}

async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const pendingPath = `${path}.pending-${randomUUID()}`;
  await writeFile(pendingPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(pendingPath, path);
}

function applySupplyHub(config, mapId) {
  const hub = supplyHubForMap(mapId);
  config = replaceConfigLine(config, 'storageAuto_npc', hub.storageNpc);
  config = replaceConfigLine(config, 'sellAuto_npc', hub.shopNpc);
  return config.replace(
    /^buyAuto 501\s*\{[\s\S]*?^\}/m,
    (block) => block.replace(/^\s*npc\s+.*$/m, `\tnpc ${hub.shopNpc}`),
  );
}

async function ensureGrindHubTransitionWorker() {
  throw new HttpError(409, 'SERVER_AGENT_REQUIRED');
}

function countAuthoritativeRedPotions(inventory) {
  if (!Array.isArray(inventory))
    throw new HttpError(503, '角色背包狀態無法確認');
  let count = 0;
  for (const item of inventory) {
    if (Number(item?.itemId ?? item?.id) !== 501) continue;
    const amount = Number(item?.amount ?? 0);
    if (!Number.isFinite(amount) || amount < 0)
      throw new HttpError(503, '角色背包狀態無法確認');
    count += amount;
  }
  return count;
}

function grindTargetRedPotionShortage(count, redPotionMin) {
  const threshold = Math.max(1, Number(redPotionMin ?? 20));
  if (!Number.isFinite(count) || !Number.isFinite(threshold))
    throw new HttpError(503, '角色背包狀態無法確認');
  return count < threshold;
}

async function authoritativeGrindRedPotions(charId) {
  const id = Number(charId);
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new HttpError(503, '角色背包狀態無法確認');
  let inventory;
  try {
    inventory = await queryInventory(id);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, '角色背包狀態無法確認');
  }
  if (!Array.isArray(inventory))
    throw new HttpError(503, '角色背包狀態無法確認');
  return countAuthoritativeRedPotions(inventory);
}

async function saveGrindTarget(account, requestedMapId) {
  const mapId = String(requestedMapId ?? '').trim();
  if (!/^[a-z0-9_]{1,31}$/.test(mapId))
    throw new HttpError(400, 'farm_target_unresolved');
  // MOB_SELECTION_REMOVED: the player selects the MAP only. All canonical maps
  // stay visible, but only a map with at least one monster spawn is farm
  // selectable. No town-name rule, no region unlock, no rollout/static
  // allowlist, and no default-map fallback.
  const eligibility = farmMapEligibility(mapId);
  if (!eligibility.map) throw new HttpError(400, 'farm_target_unresolved');
  if (!eligibility.farmable) throw new HttpError(409, 'farm_map_not_farmable');
  if (!eligibility.farmSelectionAvailable)
    throw new HttpError(409, 'farm_map_not_released');
  const map = eligibility.map;

  const id = await ensureWorker(account);
  const [snapshot, supplyCycle, savePoint] = await Promise.all([
    ensureGrindHubTransitionWorker(account, id),
    readSupplyCycle(account),
    readCharacterSavePoint(account.accountId),
  ]);
  if (!snapshot) throw new HttpError(409, '角色狀態尚未同步');
  if (
    snapshot.grindHubTransition?.active
  )
    throw new HttpError(409, '現在還不能更換掛機地圖，請稍後再試');
  const hp = Number(snapshot.hp ?? 0),
    maxHp = Number(snapshot.maxHp ?? 0);
  if (maxHp > 0 && hp * 100 < maxHp * 60)
    throw new HttpError(409, 'HP 低於 60%，請先恢復後再出發');
  const redPotions = await authoritativeGrindRedPotions(account.characterId);
  if (grindTargetRedPotionShortage(redPotions, supplyCycle.redPotionMin))
    throw new HttpError(409, '紅色藥水不足，請先完成補給後再出發');

  const target = {
    mapId,
    name: map.name,
    levelRange: map.levelRange,
    source: FARM_MAP_SOURCE.PLAYER_OVERRIDE,
    updatedAt: Date.now(),
  };
  const previousTarget = await readGrindTarget(account);
  await commitGrindTarget(account, () => target);
  const configPath = join(instancesRoot, id, 'control', 'config.txt');
  let config = await readFile(configPath, 'utf8');
  const originalConfig = config;
  const hub = supplyHubForMap(mapId),
    savePointMatchesHub = savePoint?.map === hub.saveMap;
  const routeSettings = [
    ['lockMap', savePointMatchesHub ? mapId : ''],
    ['lockMap_x', ''],
    ['lockMap_y', ''],
    ['lockMap_randX', ''],
    ['lockMap_randY', ''],
    ['route_warpByItem', '1'],
    ['route_warpByItem_chaining', '0'],
    ['route_warpByItem_minDistance', '150'],
    ['route_warpItem_minGain', '40'],
    ['saveMap_warp', '1'],
    ['saveMap_warp_minDistance', '80'],
  ];
  if (savePoint)
    routeSettings.push(
      ['saveMap', savePoint.map],
      ['saveMap_x', String(savePoint.x)],
      ['saveMap_y', String(savePoint.y)],
    );
  for (const [name, value] of routeSettings)
    config = replaceConfigLine(config, name, value);
  await writeFile(configPath, config, 'utf8');
  if (!savePointMatchesHub) {
    const transition = {
      version: 1,
      stage: 'requested',
      active: true,
      createdAt: Date.now(),
      target,
      previousTarget,
      previousSavePoint: savePoint,
      hub,
      priorConfig: {
        lockMap: configLineValue(originalConfig, 'lockMap'),
        saveMap: configLineValue(originalConfig, 'saveMap'),
        saveMapX: configLineValue(originalConfig, 'saveMap_x'),
        saveMapY: configLineValue(originalConfig, 'saveMap_y'),
        storageNpc: configLineValue(originalConfig, 'storageAuto_npc'),
        sellNpc: configLineValue(originalConfig, 'sellAuto_npc'),
      },
    };
    await writeJsonAtomic(
      join(instancesRoot, id, 'grind-hub-transition.json'),
      transition,
    );
    await queueCharacterCommand(
      account,
      'grind_hub_transition',
      JSON.stringify({ mapId, hubId: hub.id }),
    );
    return {
      ...target,
      hubTransition: {
        active: true,
        hubId: hub.id,
        hubName: hub.name,
        stage: 'requested',
      },
    };
  }
  config = applySupplyHub(config, mapId);
  await writeFile(configPath, config, 'utf8');
  await queueCharacterCommand(account, 'supply_cycle_reload', '1');
  return target;
}

const supplyCycleDefaults = Object.freeze({
  returnWeight: 75,
  store: true,
  sell: true,
  buy: true,
  redPotionMin: 20,
  redPotionMax: 100,
  rules: [],
});
const redPotionNpcPrice = 10;
const supplyRuleActions = new Set([
  'default',
  'ignore',
  'discard',
  'sell',
  'store',
  'keep',
]);
const permanentInventoryItemIds = new Set([601, 602, 60201, 60202, 60203]);
function normalizeSupplyCycle(input = {}) {
  const returnWeight = Math.trunc(Number(input.returnWeight)),
    redPotionMin = Math.trunc(Number(input.redPotionMin)),
    redPotionMax = Math.trunc(Number(input.redPotionMax)),
    rules = Array.isArray(input.rules)
      ? input.rules
          .slice(0, 100)
          .map((rule) => ({
            itemId: Math.trunc(Number(rule?.itemId)),
            action: String(rule?.action ?? 'default'),
          }))
          .filter(
            (rule) =>
              rule.itemId > 0 &&
              rule.itemId !== 501 &&
              !permanentInventoryItemIds.has(rule.itemId) &&
              rule.itemId <= 1_000_000 &&
              supplyRuleActions.has(rule.action),
          )
      : [];
  const normalized = {
    returnWeight: Number.isInteger(returnWeight)
      ? Math.min(88, Math.max(40, returnWeight))
      : supplyCycleDefaults.returnWeight,
    store: input.store !== false,
    sell: input.sell !== false,
    buy: input.buy !== false,
    redPotionMin: Number.isInteger(redPotionMin)
      ? Math.min(500, Math.max(0, redPotionMin))
      : supplyCycleDefaults.redPotionMin,
    redPotionMax: Number.isInteger(redPotionMax)
      ? Math.min(1_000, Math.max(0, redPotionMax))
      : supplyCycleDefaults.redPotionMax,
    rules: [...new Map(rules.map((rule) => [rule.itemId, rule])).values()],
  };
  normalized.redPotionMax = Math.max(
    normalized.redPotionMin,
    normalized.redPotionMax,
  );
  return normalized;
}
function replaceConfigLine(text, name, value) {
  const pattern = new RegExp(`^${name}(?:[\\t ]+.*)?$`, 'm'),
    line = value === '' ? name : `${name} ${value}`;
  return pattern.test(text)
    ? text.replace(pattern, line)
    : `${text.trimEnd()}\n${line}\n`;
}
async function readSupplyCycle(account) {
  const target = join(
    instancesRoot,
    instanceId(account.accountId),
    'supply-cycle.json',
  ),
    key = `supply:${Number(account.accountId)}`,
    now = Date.now(),
    cached = observationConfigCache.get(key);
  if (cached?.value !== undefined && now - cached.at < 1_000)
    return cached.value;
  if (cached?.pending) return await cached.pending;
  const pending = readFile(target, 'utf8')
    .then((content) => normalizeSupplyCycle(JSON.parse(content)))
    .catch(() => ({ ...supplyCycleDefaults, rules: [] }));
  observationConfigCache.set(key, {
    at: cached?.at ?? 0,
    value: cached?.value,
    pending,
  });
  const value = await pending;
  observationConfigCache.set(key, { at: Date.now(), value, pending: null });
  return value;
}
async function saveSupplyCycle(account, input) {
  const settings = normalizeSupplyCycle(input),
    id = await ensureWorker(account),
    folder = join(instancesRoot, id),
    control = join(folder, 'control'),
    configPath = join(control, 'config.txt'),
    pickupPath = join(control, 'pickupitems.txt'),
    itemControlPath = join(control, 'items_control.txt');
  const grindTarget = await readGrindTarget(account),
    supplyHub = supplyHubForMap(grindTarget?.mapId);
  let config = await readFile(configPath, 'utf8');
  for (const [name, value] of [
    ['itemsTakeAuto', 2],
    ['itemsMaxWeight', 89],
    ['itemsMaxWeight_sellOrStore', settings.returnWeight],
    ['storageAuto', settings.store ? 1 : 0],
    ['storageAuto_npc', supplyHub.storageNpc],
    ['storageAuto_npc_type', 1],
    ['storageAuto_keepOpen', 0],
    ['relogAfterStorage', 0],
    ['minStorageZeny', 0],
    ['sellAuto', settings.sell ? 1 : 0],
    ['sellAuto_npc', supplyHub.shopNpc],
    ['sellAuto_npc_steps', 's'],
  ])
    config = replaceConfigLine(config, name, value);
  const buyBlock = `buyAuto 501 {
\tnpc ${supplyHub.shopNpc}
\tnpc_steps b
\tisMarket 0
\tstandpoint
\tdistance 3
\tprice ${redPotionNpcPrice}
\tminAmount ${settings.redPotionMin}
\tmaxAmount ${settings.redPotionMax}
\tbatchSize ${settings.redPotionMax}
\tonlyIdentified 0
\tzeny >= ${redPotionNpcPrice}
\tminDistance
\tmaxDistance
\tdisabled ${settings.buy ? 0 : 1}
\tdcOnEmpty 0
}`;
  config = config.replace(
    /^buyAuto(?:\s+[^\r\n{]+)?\s*\{[\s\S]*?^\}/m,
    buyBlock,
  );
  await writeFile(configPath, config, 'utf8');

  const pickupLines = [
    '# Managed by the player supply-cycle settings.',
    'all 1',
    '601 1 # Permanent Fly Wing',
    '602 1 # Permanent Butterfly Wing',
  ];
  for (const rule of settings.rules) {
    if (rule.action === 'ignore') pickupLines.push(`${rule.itemId} 0`);
    if (rule.action === 'discard') pickupLines.push(`${rule.itemId} -1`);
  }
  await writeFile(pickupPath, `${pickupLines.join('\n')}\n`, 'utf8');

  const managedStart = '# BEGIN PLAYER SUPPLY RULES',
    managedEnd = '# END PLAYER SUPPLY RULES';
  let itemControl = await readFile(itemControlPath, 'utf8');
  itemControl = replaceConfigLine(
    itemControl,
    '501',
    `${settings.redPotionMax} 0 0 # Red Potion`,
  );
  itemControl = replaceConfigLine(
    itemControl,
    '601',
    '30000 0 0 # Permanent Fly Wing',
  );
  itemControl = replaceConfigLine(
    itemControl,
    '602',
    '30000 0 0 # Permanent Butterfly Wing',
  );
  itemControl = itemControl.replace(
    new RegExp(`${managedStart}[\\s\\S]*?${managedEnd}\\s*`, 'g'),
    '',
  );
  const itemLines = [managedStart];
  for (const rule of settings.rules) {
    if (rule.action === 'sell') itemLines.push(`${rule.itemId} 0 0 1`);
    if (rule.action === 'store') itemLines.push(`${rule.itemId} 0 1 0`);
    if (rule.action === 'keep') itemLines.push(`${rule.itemId} 30000 0 0`);
  }
  itemLines.push(managedEnd);
  await writeFile(
    itemControlPath,
    `${itemControl.trimEnd()}\n\n${itemLines.join('\n')}\n`,
    'utf8',
  );
  await writeFile(
    join(folder, 'supply-cycle.json'),
    `${JSON.stringify(settings, null, 2)}\n`,
    'utf8',
  );
  observationConfigCache.set(`supply:${Number(account.accountId)}`, {
    at: Date.now(),
    value: settings,
    pending: null,
  });
  await queueCharacterCommand(account, 'supply_cycle_reload', '1');
  return settings;
}

// G8L-211 W2 M9b: applying the saved avoid list to a running farm (B15 settings) moved verbatim from dashboard.mjs. The rest of
// the settings and preferences stay there: their source-slice tests end on savePlayerConfig, configureSavedNativeSupplyPolicy
// and safeTarget, which do not move. dashboard.mjs calls configurePlayerConfig once at boot.
let getOwnershipStatus, queueOwnershipCommand;
export function configurePlayerConfig(deps) {
  ({ getOwnershipStatus, queueOwnershipCommand } = deps);
}
export { queueActiveFarmAvoidUpdate };

// G8L-211 avoid-mob list, "effective on save": while AUTO_FARM runs, the saved list goes to Native through the existing
// start_farm with the minimal payload (Native REPORT §三: targetMap + huntSafety.avoidMobIds[, priorityMobIds]). Queue only, no wait: the
// result (CONFIRMED / FARM_ALL_MONSTERS_AVOIDED / STALE_REVISION ...) arrives on the command push, so the page gets the commandId.
// A standby character needs nothing: its next start_farm carries the list. The saved config stays valid whatever happens here.
async function queueActiveFarmAvoidUpdate(account, config) {
  if (!huntSafetyCommandEnabled()) return null;
  try {
    const charId = Number(account.characterId);
    const ownership = await getOwnershipStatus(account, charId);
    if (ownership.agentMode !== 'AUTO_FARM' || !ownership.targetMap) return null;
    const rules = huntListEditRules(ownership.targetMap, config.combat?.huntSafety, ownership.targetRules?.huntSafety);
    if (!rules) return null;
    const commandId = randomUUID();
    const command = await queueOwnershipCommand(account, charId,
      { action: 'start_farm', targetMap: ownership.targetMap, expectedRevision: ownership.revision, commandId }, null,
      { avoidEdit: true, rules });
    return { commandId: command.commandId, charId, status: command.status };
  } catch (error) {
    return { commandId: null, error: error?.publicCode || error?.message || 'AVOID_APPLY_FAILED' };
  }
}
