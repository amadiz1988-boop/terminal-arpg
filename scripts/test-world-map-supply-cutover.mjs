import { expandNativeSource } from './lib/pa-source.mjs';
import { nativeFunctionSource } from './lib/pa-source.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadWarpGraph, buildTerminalRoute } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { SUPPLY_TOWN_SERVICES } from '../ops/ro-stack/persistent-agent/supply-town-services.mjs';
import { worldMapTeleportDecision } from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = resolve(import.meta.dirname, '..');
const native = process.env.RO_RATHENA_ROOT ?? 'C:/Users/Administrator/source/ghost-island-rathena';
const graph = await loadWarpGraph(native);
const shopSources = [
  await readFile(join(native, 'npc/re/merchants/Dealer_Update.txt'), 'utf8'),
  await readFile(join(native, 'npc/re/merchants/shops.txt'), 'utf8'),
  await readFile(join(native, 'npc/merchants/shops.txt'), 'utf8'),
].join('\n');
const towns = Object.entries(SUPPLY_TOWN_SERVICES);
assert.equal(towns.length, 7);
for (const [town, service] of towns) {
  assert.match(shopSources, new RegExp(`^${service.map},${service.x},${service.y},[^\\n]*\\tshop\\t${service.npc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\t[^\\n]*501:-1`, 'm'), town);
  const route = buildTerminalRoute(graph, town, service.map, service.x, service.y);
  assert.ok(route?.length > 0, `${town}: city-local route missing`);
  assert.equal(route[0].map, town);
  assert.equal(route.at(-1).map, service.map);
  assert.equal(route.at(-1).x, service.x);
  assert.equal(route.at(-1).y, service.y);
}
const decision = (kind, currentIsTown, availableAt = 0) =>
  worldMapTeleportDecision({ kind, currentMap: currentIsTown ? 'prontera' : 'pay_fild04',
    currentIsTown, targetMap: kind === 'town' ? 'geffen' : 'mjolnir_07',
    baseLevel: 67, minLevel: 55, zeny: 550, availableAt, nowSeconds: 1000 });
assert.equal(decision('town', false, 9999).allowed, true);
assert.equal(decision('town', false, 9999).cooldownSeconds, 0);
assert.equal(decision('town', true).cooldownSeconds, 30);
assert.equal(decision('farm', true).cooldownSeconds, 60);
assert.equal(decision('farm', false).cost, 0); // G8L-197 15:26: only a World Tree departure is charged
assert.equal(worldMapTeleportDecision({ kind: 'farm', currentMap: 'g8l_hub', currentIsTown: true,
  targetMap: 'mjolnir_07', baseLevel: 67, minLevel: 55, zeny: 550, availableAt: 0, nowSeconds: 1000 }).cost, 550);
assert.equal(decision('farm', false, 1001).reason, 'WORLD_MAP_TELEPORT_COOLDOWN');
const nativeSource = expandNativeSource(await readFile(join(native, 'src/map/persistent_agent.cpp'), 'utf8'), native, undefined, null, true);
assert.match(nativeSource, /void process_set_saved_town\(/);
assert.match(nativeSource, /target_map != mapindex_id2name\(sd->mapindex\)/);
assert.match(nativeSource, /pc_setsavepoint\(sd, sd->mapindex, save_x, save_y\)/);
assert.match(nativeSource, /SUPPLY_RETURN_FUNDS_BLOCKED/);
assert.match(nativeSource, /supply_shop_purchase_cost\(sd, nd, supply_item_id, quantity\)/);
assert.match(nativeSource, /SUPPLY_RETURN_TELEPORT_CONFIRMED/);
assert.match(nativeSource, /process_supply_return_pending\(runtime\)/);
// G8L-207: confirmation UNKNOWN preserves possibly durable effects; only the same command may reconcile.
const teleportSource = nativeFunctionSource(nativeSource, 'void process_world_map_teleport(');
assert.match(teleportSource, /const bool atomic_v2 = true;/, 'atomic V2 remains permanent');
assert.match(teleportSource, /chrif_teleport_prepare\(sd,intent\)/);
const unknownConfirmation = nativeFunctionSource(teleportSource,
  'if (!persistent_agent_state_confirm_legacy_teleport(command, record.revision))');
assert.doesNotMatch(unknownConfirmation, /\bpc_\w+\s*\(/,
  'unknown confirmation must preserve the arrived balance, position and cooldown');
assert.match(unknownConfirmation, /runtime->teleport_command = command;\s*runtime->legacy_teleport_confirm_pending = true;\s*runtime->legacy_teleport_revision = record.revision;/,
  'unknown confirmation retains the original command and revision');
assert.match(unknownConfirmation, /return;\s*}$/);
const legacyConfirmation = nativeFunctionSource(nativeSource,
  'bool persistent_agent_state_confirm_legacy_teleport(');
assert.equal((legacyConfirmation.match(/WHERE `command_id`='%s' AND `char_id`='%u' AND `action`='world_map_teleport'/g) ?? []).length, 2,
  'legacy confirmation update and readback are scoped to the same command and character');
assert.equal((legacyConfirmation.match(/escape_sql\(command.command_id\)\.c_str\(\), command.char_id/g) ?? []).length, 2,
  'legacy confirmation binds the original command in both queries');
assert.match(legacyConfirmation, /sql_text\(0\) == "CONFIRMED" && sql_u64\(1\) == resulting_revision/);
const confirmedTeleport = nativeFunctionSource(nativeSource, 'bool persistent_agent_teleport_confirmed(');
assert.match(confirmedTeleport, /if\(!persistent_agent_state_confirm_teleport\(marker\)\)return false;/,
  'V2 confirmation UNKNOWN returns without projecting local effects');
assert.doesNotMatch(confirmedTeleport, /\bpc_\w+\s*\(/,
  'V2 confirmation must preserve the arrived balance, position and cooldown');
const receiptConfirmation = nativeFunctionSource(nativeSource,
  'bool persistent_agent_state_confirm_teleport(');
assert.match(receiptConfirmation, /const auto cid=marker.at\("commandId"\).get<std::string>\(\);/,
  'V2 reconciliation uses the receipt command');
assert.equal((receiptConfirmation.match(/WHERE `command_id`='%s'/g) ?? []).length, 2,
  'V2 confirmation update and readback are scoped to the same command');
assert.equal((receiptConfirmation.match(/escape_sql\(cid\)\.c_str\(\)/g) ?? []).length, 2,
  'V2 confirmation binds the receipt command in both queries');
assert.match(receiptConfirmation, /AND `char_id`='%u' AND `resulting_revision`='/);
assert.match(receiptConfirmation, /escape_sql\(cid\)\.c_str\(\),marker.at\("charId"\).get<uint32>\(\),marker.at\("revision"\).get<uint64>\(\)/);
assert.match(receiptConfirmation, /AND `char_id`='%u' AND `command_status`='CONFIRMED'",escape_sql\(cid\)\.c_str\(\),\s*marker.at\("charId"\).get<uint32>\(\)/);
assert.match(receiptConfirmation, /JSON_EXTRACT\(`result_json`,'\$\.receipt'\)=JSON_EXTRACT\('%s','\$\.receipt'\)/);
assert.match(receiptConfirmation, /pa_tp::same_intent\(marker,current\)&&\s*current.at\("committed"\)==true&&current.at\("receipt"\)==marker.at\("receipt"\)/,
  'V2 readback requires the same committed intent and immutable receipt');
assert.ok(nativeSource.indexOf('requested_supply_npc_name = candidate') <
  nativeSource.indexOf('runtime.farm_active = true'), 'supply NPC validated before farm activation');
const useItemSource = nativeFunctionSource(nativeSource, 'void process_use_item(');
assert.doesNotMatch(useItemSource, /reject_command_reason\(command, "SAVED_TOWN_REQUIRED"/);
assert.match(useItemSource, /persistent_agent_use_item\(\*runtime, request\.item_id, index\)/);
// G8L-211 cutover-hub: Native 730ce45a routes automatic supply through the World Tree hub, so a missing saved town no longer
// blocks it. The old setters (:91 `= save_map == nullptr`, :92 `? "SUPPLY_HOME_REQUIRED"`) are gone; the new property is that
// nothing can raise supply_home_required and that supply readiness / blocking is decided by the hub route.
const supplyHomeAssignments = [...nativeSource.matchAll(/\bsupply_home_required\s*=\s*([^;]+);/g)].map(match => match[1].trim());
assert.ok(supplyHomeAssignments.length > 0, 'supply_home_required anchors found');
assert.deepEqual([...new Set(supplyHomeAssignments)], ['false'], 'no Native path sets supply_home_required: supply no longer needs a saved town');
const survivalSource = nativeFunctionSource(nativeSource, 'bool handle_survival(PersistentAgentRuntime& runtime) {');
assert.match(survivalSource, /runtime\.supply_home_required = false;/, 'survival clears the saved-town gate (G112: Hub services decide)');
const supplyOutSource = nativeFunctionSource(nativeSource, 'bool handle_supply(PersistentAgentRuntime& runtime, map_session_data* sd) {');
assert.match(supplyOutSource, /if \(!supply_service_route_matches_hub\(runtime\)\) \{[\s\S]*?note_goal_blocked\(runtime, "SUPPLY_SERVICE_UNAVAILABLE"\);/,
  'no usable hub service route blocks supply with SUPPLY_SERVICE_UNAVAILABLE');
assert.match(supplyOutSource, /if \(!supply_enter_hub\(runtime, "MERCHANT"\) \|\| !resolve_supply_service_route_for_current\(runtime, service_route\)[\s\S]*?note_goal_blocked\(runtime, "HUB_ARRIVAL_OR_SERVICE_ROUTE_FAILED"\);/,
  'supply departs via the hub merchant entry, not the saved town');
assert.doesNotMatch(supplyOutSource, /SUPPLY_HOME_REQUIRED|SAVED_TOWN_\w+|save_point|pc_setpos_savepoint/,
  'automatic supply no longer reads or returns to the saved town');
const departureSource = nativeFunctionSource(nativeSource, 'bool supply_departure_feasible(PersistentAgentRuntime& runtime) {');
assert.match(departureSource, /return supply_service_route_matches_hub\(runtime\);\s*}$/, 'departure feasibility is the hub route check');
assert.doesNotMatch(departureSource, /save_point|MF_TOWN/);
const hubRouteSource = nativeFunctionSource(nativeSource, 'bool supply_service_route_matches_hub(const PersistentAgentRuntime& runtime) {');
assert.match(hubRouteSource, /supply_service_route\.front\(\)\.map != pa_service_hub::map_name/, 'route must start in the hub');
assert.match(hubRouteSource, /service_entry_npc_valid\("MERCHANT", runtime\.supply_npc_name,/, 'supply NPC must be a hub merchant');
assert.match(hubRouteSource, /return destination == pa_service_hub::map_name && /, 'route must end in the hub');
assert.doesNotMatch(hubRouteSource, /save_point/);
assert.match(nativeSource, /inline constexpr std::string_view map_name = "g8l_hub";/, 'hub map is g8l_hub');
const html = await readFile(join(root, 'ops/ro-stack/dashboard/index.html'), 'utf8');
const app = await playerPageSource();
const dashboard = await readFile(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8') + '\n' + await readFile(join(root, 'ops/ro-stack/persistent-agent/player-world-map-projection.mjs'), 'utf8');
for (const id of ['worldMapCategoryTabs', 'worldMapRegionIndex',
  'worldMapSavedTown', 'worldMapSavedTownHint', 'worldMapConfirm',
  'worldMapDetailBackdrop',
  'worldMapConfirmCancel', 'worldMapConfirmSubmit', 'worldMapArrivalToast'])
  assert.ok(html.includes(`id="${id}"`), id);
assert.doesNotMatch(html, /worldMapTownLabels|world-map-town-labels/);
assert.match(app, /selectedWorldMapCategory === 'towns'\) selectTownWorldMap\(row\.map\)/);
// G8L-211 cutover-hub (Web drift, not hub): f34d40cb3 (fix9/10) made the town confirm wait on the pushed arrival bound to its own command and abort signal.
assert.match(app, /waitForWorldMapAuthority\(state => state\.player\?\.currentMap === mapId, 30000, \{commandId, charId\}, travelSignal\)/);
assert.match(app, /worldMapTravelPresentation\.preflightAccepted\(/);
// 715af323b (C-1): while the page is locked waiting for the pushed result the film is not started.
assert.match(app, /playPresentation: destination => worldMapTravelWaiting \? Promise\.resolve\(\) : media\.play\(destination\)/);
assert.doesNotMatch(app, /worldMapFilmFallback|resolve\(playTravelCue\(key, options\)\)/);
assert.match(app, /detail\.replaceChildren\(\s*heading,\s*teleportInfo,\s*floorPicker/);
assert.doesNotMatch(html, /id="worldMapSaveCurrentTown"/);
assert.doesNotMatch(app, /saveCurrentWorldMapTown|worldMapSavePending/);
assert.match(dashboard, /'SAVED_TOWN_REQUIRES_PRESENCE'/);
assert.match(dashboard, /savedTownSetupRequired: !savedTown/);
assert.match(app, /worldMapSavedTownHint'\)\.classList\.toggle\('hidden',[\s\S]*?savedTownSetupRequired !== true/);
const worldQueue = dashboard.slice(dashboard.indexOf('async function queuePlayerWorldMapTeleport('),
  dashboard.indexOf('async function queueServerAgentRelocation('));
assert.match(worldQueue, /action: 'world_map_teleport'[\s\S]*?kind === 'farm'[\s\S]*?supplyPolicy: await loadNativeSupplyPolicy\(account\)/,
  'direct farm teleport carries the policy required by Native preflight');
assert.doesNotMatch(worldQueue, /SAVED_TOWN_REQUIRED/);
assert.match(dashboard, /async function buildCanonicalFarmRules\([\s\S]*?Object\.assign\(farmRules, services\)[\s\S]*?farmRules\.supplyServiceRoute/);
// 984e069e1 (W1 hotfix v2) removed the Web "in progress" record (stage WAIT_FARM); the same-map branch now queues the activation and returns at once.
const queueTeleportStart = dashboard.indexOf('async function queuePlayerWorldMapTeleport(');
const queueTeleportEnd = dashboard.indexOf('async function adoptWorldMapFarmTarget(');
assert.ok(queueTeleportStart >= 0 && queueTeleportEnd > queueTeleportStart, 'world-map teleport queue anchors found');
const queueTeleport = dashboard.slice(queueTeleportStart, queueTeleportEnd);
assert.match(queueTeleport, /if \(kind === 'farm' && currentMap === mapId\) \{[\s\S]*?queueArrivedFarmActivation\(account,\s*\{ targetMap: mapId, activation \}[\s\S]*?reason: 'WORLD_MAP_FARM_START_QUEUED'[\s\S]*?cost: 0, cooldownSeconds: 0/);
// Stop-then-teleport (was :120, the reconcileRelocations coordinator retired by 095a75d56 / "Native owns supply arrival/retry"): a running farm is
// stopped with nextFarmMap and Native continues the trip. Native preflights with the farm's stored supplyPolicy (stored wins over the payload),
// and the Web stores it on every farm start, failing closed, so the stop needs no policy of its own.
assert.match(queueTeleport, /action: 'stop_farm', expectedRevision: Number\(controller\.revision\),[\s\S]*?nativeSupplyPolicyCommandEnabled && kind === 'farm'\s*\? \{ nextFarmMap: mapId \} : null/,
  'running farm switch is stopped with the next map');
assert.match(dashboard, /async function buildCanonicalFarmRules\([\s\S]*?if \(nativeSupplyPolicyCommandEnabled\) \{\s*try \{ farmRules\.supplyPolicy = nativeSupplyPolicy\(config\); \}\s*catch \{ throw new HttpError\(503, 'SUPPLY_POLICY_UNAVAILABLE'\); \}/,
  'every Web-started farm stores its supply policy (fail-closed)');
assert.match(nativeSource, /stored_rules\.contains\("supplyPolicy"\)\s*\? stored_rules\.at\("supplyPolicy"\) : payload\.at\("supplyPolicy"\)/,
  'Native prefers the farm stored supply policy over the payload');
const stopFarmNative = nativeFunctionSource(nativeSource, 'void process_stop_farm(const PersistentAgentCommand& command) {');
assert.match(stopFarmNative, /payload\.contains\("nextFarmMap"\)[\s\S]*?resolve_m1_supply_policy\(runtime->second, payload, selected\)[\s\S]*?"SUPPLY_POLICY_UNAVAILABLE"/,
  'stop_farm with nextFarmMap runs the supply preflight on the resolved policy');
assert.doesNotMatch(dashboard, /async function reconcileRelocations\(/, 'the Web stop-then-teleport coordinator stays retired');
assert.match(dashboard, /async function queueArrivedFarmActivation[\s\S]*?action: 'start_farm'/);
const sameMapFarmStart = queueTeleport.indexOf("if (kind === 'farm' && currentMap === mapId) {");
const crossMapPreflight = queueTeleport.indexOf('readFarmMapSupplyPreflight(account, controller)');
assert.ok(sameMapFarmStart >= 0 && queueTeleport.split('readFarmMapSupplyPreflight(account, controller)').length === 2,
  'same-map start and cross-map preflight anchors found');
assert.ok(sameMapFarmStart < crossMapPreflight, 'same-map IDLE starts a farm before cross-map supply preflight');
assert.match(dashboard, /sameMapIdleFarmStart[\s\S]*?live\?\.agentMode === 'PERSISTENT_IDLE'/);
// 59b6c5ee3 (W-HUNT-a): the farm-map film starts only on Native's pushed route frame (stage 'travel'), never on the 202; a same-map start
// (and a supply-first trip) announces no film, so the map closes on the result without one.
assert.match(app, /worldMapFarmRoute\(commandId, charId, travelSignal, \(\) => \{[\s\S]*?worldMapTravelPresentation\.preflightAccepted\(\{ mapId, name: map\.name \}\);/);
assert.match(app, /const posted = api\('\/api\/grind-target'(?:(?!preflightAccepted)[\s\S])*?const arrival = result\.arrival/,
  'the 202 of the farm-map request never starts the film');
assert.match(app, /if \(!filmed\(\)\) \{[^\n]*\n\s*worldMapTravelPresentation\.preflightRejected\(\);\s*closeWorldMap\(\);/);
console.log(`WORLD_MAP_SUPPLY_CUTOVER_SOURCE_PASS towns=${towns.length} routes=${towns.length} tests=72`);
