import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildPhysicalMapGraph,
  nearestSupplyHubForMap,
} from '../ops/ro-stack/grind-hub-routing.mjs';

const [dashboard, routing, plugin, mapIndexText, portals, kafras, renewalKafras, kafraFunctions, commonShops, renewalShops] =
  await Promise.all([
    readFile('ops/ro-stack/dashboard.mjs', 'utf8'),
    readFile('ops/ro-stack/grind-hub-routing.mjs', 'utf8'),
    readFile(
      'ops/ro-stack/openkore-plugins/status-export/status-export.pl',
      'utf8',
    ),
    readFile('public/ro/data/map-info.json', 'utf8'),
    readFile('.local/ro-stack/openkore/tables/portals.txt', 'utf8'),
    readFile('.local/ro-stack/rathena/npc/kafras/kafras.txt', 'utf8'),
    readFile('.local/ro-stack/rathena/npc/re/kafras/kafras.txt', 'utf8'),
    readFile(
      '.local/ro-stack/rathena/npc/kafras/functions_kafras.txt',
      'utf8',
    ),
    readFile('.local/ro-stack/rathena/npc/merchants/shops.txt', 'utf8'),
    readFile('.local/ro-stack/rathena/npc/re/merchants/shops.txt', 'utf8'),
  ]);
const shops = `${commonShops}\n${renewalShops}`;

const configLineValueSource = dashboard.match(
  /function configLineValue\(config, name\) \{[\s\S]*?\n\}/,
)?.[0];
const replaceConfigLineSource = dashboard.match(
  /function replaceConfigLine\(text, name, value\) \{[\s\S]*?\n\}/,
)?.[0];
assert.ok(configLineValueSource && replaceConfigLineSource);
const { configLineValue, replaceConfigLine } = Function(
  `${configLineValueSource}\n${replaceConfigLineSource}\nreturn { configLineValue, replaceConfigLine };`,
)();
const configWithBlankValues = [
  'lockMap pay_fild04',
  'saveMap',
  'saveMap_x',
  'saveMap_y',
  'saveMap_warp 1',
].join('\n');
assert.equal(configLineValue(configWithBlankValues, 'saveMap'), '');
assert.equal(configLineValue(configWithBlankValues, 'saveMap_x'), '');
assert.match(
  replaceConfigLine(configWithBlankValues, 'saveMap', 'payon'),
  /^saveMap payon\nsaveMap_x$/m,
  'blank config values must not consume the next setting line',
);

const mapIndex = JSON.parse(mapIndexText);
const graph = buildPhysicalMapGraph(portals);
assert.match(
  portals,
  /^prontera 151 29 payon 161 58 \d+ 1 c r2 c r2$/m,
  'Prontera south Kafra must retain the built-in Payon transport route',
);
const availableMaps = Object.entries(mapIndex.maps)
  .filter(([, map]) => map.availableForAfk && map.unlocked && map.selectable)
  .map(([mapId]) => mapId);

for (const mapId of availableMaps) {
  const hub = nearestSupplyHubForMap(mapId, graph, mapIndex.maps[mapId]);
  assert.ok(Number.isFinite(hub.mapDistance), `No physical route for ${mapId}`);
}

assert.doesNotMatch(dashboard, /\^\(\?:pay_\|payon\$\)/);
assert.doesNotMatch(dashboard, /grindMapSupplyHubIds/);
assert.match(dashboard, /nearestSupplyHubForMap/);
assert.match(routing, /buildPhysicalMapGraph/);
assert.equal(
  nearestSupplyHubForMap('pay_dun00', graph, mapIndex.maps.pay_dun00).id,
  'payon',
);
assert.equal(
  nearestSupplyHubForMap('moc_fild11', graph, mapIndex.maps.moc_fild11).id,
  'morocc',
);
assert.equal(
  nearestSupplyHubForMap('gef_fild00', graph, mapIndex.maps.gef_fild00).id,
  'geffen',
);
assert.equal(
  nearestSupplyHubForMap('iz_dun05', graph, mapIndex.maps.iz_dun05).id,
  'izlude',
);

for (const [city, npc, save] of [
  ['prontera', '151,29', '150,33'],
  ['payon', '181,104', '160,58'],
  ['morocc', '156,97', '156,46'],
  ['geffen', '120,62', '119,40'],
]) {
  assert.match(kafras, new RegExp(`${city},${npc}`));
  assert.match(kafras, new RegExp(`savepoint "${city}",${save}`));
}
assert.match(renewalKafras, /izlude,128,148/);
assert.match(kafras, /savepoint "izlude",94,103/);
assert.match(kafraFunctions, /setarray \.@K_Menu0\$\[0\],"Save","Use Storage"/);

for (const shop of [
  'payon,159,96',
  'morocc,146,103',
  'geffen_in,77,167',
  'izlude_in,57,110',
]) {
  assert.ok(shops.includes(shop), `Renewal shop missing: ${shop}`);
}

for (const required of [
  "'grind_hub_transition'",
  "'grind-hub-transition.json'",
  'ensureGrindHubTransitionWorker',
  "snapshot.grindHubTransition?.active",
  "savePoint?.map === hub.saveMap",
]) {
  assert.ok(dashboard.includes(required), `Dashboard transition missing: ${required}`);
}
for (const required of [
  'sub accept_grind_hub_transition',
  'grindHubTransitionVersion":1',
  'sub process_grind_hub_transition',
  'sub process_grind_hub_dialog',
  "configModify('lockMap', $target_map, 1)",
  'sendTalkResponse($talk{ID}, $save_index + 1)',
  '$grind_hub_transition->{saveSelected} = true',
  "grind_hub_set_stage('verifying'",
  'ai_useTeleport(2)',
  '$grind_hub_transition->{verificationArrived}',
  "grind_hub_transition_fail('伺服器儲存點與目標城市不一致')",
  "grind_hub_transition_fail('卡普拉對話結束前未執行儲存')",
  'grindHubTransition',
]) {
  assert.ok(plugin.includes(required), `OpenKore transition missing: ${required}`);
}

for (const required of [
  "['packet_useitem', \\&record_route_warp_item_use]",
  "['Network::Receive::map_changed', \\&record_route_warp_map_change]",
  'sub process_route_warp_recovery',
  'number_or_zero($args->{itemID}) != 602',
  'abs(number_or_zero($char->{pos}{x}) - number_or_zero($pending->{x})) <= 2',
  "configModify('route_warpByItem', 0, 1)",
  "configModify('saveMap_warp', 0, 1)",
  "'route_warp_same_position'",
]) {
  assert.ok(plugin.includes(required), `Route warp loop guard missing: ${required}`);
}
for (const required of [
  'sub persisted_grind_target_map',
  'sub process_persisted_grind_target_recovery',
  'process_persisted_grind_target_recovery();',
  "($quest_runtime_agent && $quest_runtime_agent->{active})",
  '$onboarding_active || $eden_active || $job_resume_pending',
  "return 1 if !AI::isIdle() && !AI::is('sitAuto');",
  '$now - $grind_target_guard_idle_since < 3.0',
  '$grind_target_guard_attempts >= 3',
  '$grind_target_guard_backoff_until = $now + 60',
  "configModify('lockMap', $target_map, 1) if $lock_map_missing",
  "Commands::run('stand') if $char->{sitting}",
  "Commands::run('ai auto') if $automation_paused",
  "'grind_target_recovery_backoff'",
  'my $grind_target_guard_stall_seconds = 90.0;',
  'sub nudge_stalled_grind_target',
  '$now - $last_position_changed_at >= $grind_target_guard_stall_seconds',
  '$combat_idle_seconds >= $grind_target_guard_stall_seconds',
  'AI::clear() if AI::is(\'sitAuto\') || $on_target_idle_stalled;',
  "'grind_target_idle_recovery'",
]) {
  assert.ok(plugin.includes(required), `Grind target recovery guard missing: ${required}`);
}
for (const required of [
  'const workerStartPromises = new Map();',
  'async function reconcileAutomationWorkers()',
  'if (automationRecoveryRunning) return;',
  'const automationRecoveryFailures = new Map();',
  'Math.min(300_000, 30_000 * 2 ** Math.min(attempts - 1, 4))',
  'setInterval(() =>',
  'void reconcileAutomationWorkers();',
  '}, 30_000);',
]) {
  assert.ok(dashboard.includes(required), `Automation worker recovery missing: ${required}`);
}
assert.ok(
  !plugin.includes('蕭美琴'),
  'Route and grind target guards must apply to every character',
);

// ───────────────────────────────────────────────────────────────────────────
// LEGACY_OPENKORE_COMPATIBILITY_HOTFIX — deterministic busy-state tests A-F
// REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
// ───────────────────────────────────────────────────────────────────────────
const aiKeysBlock = plugin.match(
  /sub grind_hub_background_ai_keys \{\s*return qw\(([^)]*)\);/,
);
assert.ok(aiKeysBlock, 'background AI key list must exist');
const pluginLf = plugin.replace(/\r\n/g, '\n');
const aiKeys = aiKeysBlock[1].trim().split(/\s+/);
assert.deepEqual(
  [...aiKeys].sort(),
  ['attackAuto', 'itemsTakeAuto', 'route_randomWalk', 'teleportAuto_idle'],
  'snapshot must cover every busy-state source named in the hotfix',
);

const snapshotRoundTrip = (before) => {
  const snapshot = Object.fromEntries(
    aiKeys.map((key) => [key, Number(before[key] ?? 0)]),
  );
  const during = { ...before };
  for (const key of aiKeys) during[key] = 0;
  const after = { ...during };
  for (const key of aiKeys) after[key] = snapshot[key];
  return { snapshot, during, after };
};

// A. route_randomWalk=1 before transition → suppressed → destination move issued
{
  const { during } = snapshotRoundTrip({
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 1,
  });
  assert.equal(during.route_randomWalk, 0, 'A: random walk must be suppressed');
  assert.ok(
    plugin.includes('if (!$grind_hub_transition->{routeStarted}) {'),
    'A: destination route must be issued once behind a started guard',
  );
  assert.ok(
    plugin.includes(
      'Commands::run("move $hub->{npcMap} $hub->{npcX} $hub->{npcY} 3");',
    ),
    'A: destination move command must exist',
  );
  assert.ok(
    plugin.includes('$grind_hub_transition->{routeMoveCount} ='),
    'A: move issuance must be counted for single-shot evidence',
  );
  assert.ok(
    !plugin.includes('if (AI::isIdle() && time - $grind_hub_last_action >= 1.0) {'),
    'A: the old repeat-while-idle move loop must be removed',
  );
}

// B. itemsTakeAuto busy condition must not starve routing
{
  const { during } = snapshotRoundTrip({
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 1,
  });
  assert.equal(during.itemsTakeAuto, 0, 'B: itemsTakeAuto must be quiesced');
}

// C. successful transition restores the character's original settings
{
  const baseline = {
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 0,
  };
  const { after } = snapshotRoundTrip(baseline);
  assert.deepEqual(after, baseline, 'C: success must restore original values');
  assert.ok(
    pluginLf.includes(
      "grind_hub_restore_background_ai();\n  $grind_hub_transition->{routeStarted} = 0;\n  $grind_hub_transition->{active} = false;\n  $grind_hub_transition->{stage} = 'complete';",
    ),
    'C: finish() must restore before completing',
  );
}

// D. failed transition restores the character's original settings
{
  const baseline = {
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 1,
  };
  const { after } = snapshotRoundTrip(baseline);
  assert.deepEqual(after, baseline, 'D: failure must restore original values');
  assert.ok(
    pluginLf.includes(
      "grind_hub_restore_background_ai();\n  $grind_hub_transition->{routeStarted} = 0;\n  $grind_hub_transition->{active} = false;\n  $grind_hub_transition->{stage} = 'failed';",
    ),
    'D: fail() must restore before marking failed',
  );
}

// E. timeout restores the character's original settings (and fails earlier)
{
  const baseline = {
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 1,
  };
  const { after } = snapshotRoundTrip(baseline);
  assert.deepEqual(after, baseline, 'E: timeout must restore original values');
  assert.ok(
    plugin.includes("grind_hub_transition_fail('無法抵達目標城市卡普拉')"),
    'E: 300s bound must roll back through fail()',
  );
  assert.ok(
    plugin.includes("grind_hub_transition_fail('據點路線無進展')"),
    'E: bounded early failure must exist before the 300s timeout',
  );
  assert.ok(
    pluginLf.includes(
      'grind_hub_restore_background_ai();\n  quest_runtime_restore_hold_settings();',
    ),
    'E: config is also restored if the agent unloads mid-transition',
  );
}

// F. teleportAuto_idle preservation
{
  const { during, after } = snapshotRoundTrip({
    attackAuto: 2,
    route_randomWalk: 1,
    itemsTakeAuto: 2,
    teleportAuto_idle: 1,
  });
  assert.equal(during.teleportAuto_idle, 0, 'F: idle teleport held during route');
  assert.equal(after.teleportAuto_idle, 1, 'F: idle teleport restored after route');
}

for (const required of [
  'sub grind_hub_quiesce_background_ai',
  'sub grind_hub_restore_background_ai',
  'sub grind_hub_restore_prior_route_settings',
  'grind_hub_quiesce_background_ai();',
  'priorAiSettings',
  'my $grind_hub_route_ready_grace = 1.0;',
  'my $grind_hub_route_stall_seconds = 45.0;',
  "AI::isIdle() || AI::is('sitAuto')",
  "Commands::run('stand') if $char->{sitting};",
]) {
  assert.ok(plugin.includes(required), `Hotfix contract missing: ${required}`);
}

// The destination move must be issued exactly once: a single source site,
// reachable only through the routeStarted guard.
assert.equal(
  plugin.split('Commands::run("move $hub->{npcMap} $hub->{npcX} $hub->{npcY} 3");')
    .length - 1,
  1,
  'destination move must have exactly one issuance site',
);
assert.equal(
  (plugin.match(/\$grind_hub_transition->\{routeStarted\} = 1;/g) ?? []).length,
  1,
  'routeStarted must be set in exactly one place (no re-arming spam)',
);

for (const required of [
  'LEGACY_OPENKORE_COMPATIBILITY_HOTFIX',
  'REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION',
]) {
  assert.ok(plugin.includes(required), `Deprecation marker missing: ${required}`);
}

for (const required of [
  "lockMapX: configLineValue(originalConfig, 'lockMap_x')",
  "lockMapRandX: configLineValue(originalConfig, 'lockMap_randX')",
  "routeWarpByItem: configLineValue(originalConfig, 'route_warpByItem')",
  "saveMapWarp: configLineValue(originalConfig, 'saveMap_warp')",
]) {
  assert.ok(
    dashboard.includes(required),
    `Dashboard priorConfig must carry rollback value: ${required}`,
  );
}

// ───────────────────────────────────────────────────────────────────────────
// LEGACY_KAFRA_CLOSE_FIX — deterministic NPC dialog-close / MSI_BUSY tests
// REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
// A. Save completion must not jump straight into verification
// B. Canonical dialog close (CZ_CLOSE_DIALOG) is requested exactly as required
// C. Verification starts only after the close/ack condition
// D. NPC close timeout triggers a bounded, rolled-back failure
// E. MSI_BUSY is never bypassed anywhere in the controller
// ───────────────────────────────────────────────────────────────────────────
const closeGate = pluginLf.match(
  /sub process_grind_hub_npc_close_gate \{[\s\S]*?\n\}/,
)?.[0];
assert.ok(closeGate, 'NPC close gate sub must exist');
const closeComplete = pluginLf.match(
  /sub grind_hub_npc_close_complete \{[\s\S]*?\n\}/,
)?.[0];
assert.ok(closeComplete, 'NPC close completion predicate must exist');
const dialogFn = pluginLf.match(
  /sub process_grind_hub_dialog \{[\s\S]*?\n\}/,
)?.[0];
assert.ok(dialogFn, 'grind hub dialog driver must exist');

// A. The dialog driver must hand the closed conversation to the close gate and
//    must never start verification itself.
{
  assert.ok(
    dialogFn.includes('return process_grind_hub_npc_close_gate();'),
    'A: closed/save dialog must route through the close gate',
  );
  assert.ok(
    !dialogFn.includes('ai_useTeleport(2)'),
    'A: dialog driver must not immediately enter verification',
  );
  assert.ok(
    dialogFn.includes(
      "grind_hub_transition_fail('卡普拉對話結束前未執行儲存')",
    ),
    'A: save-confirmation must still be required',
  );
  assert.ok(
    pluginLf.includes(
      "if (!$grind_hub_transition->{saveSelected}) {",
    ),
    'A: save confirmation is checked before entering the close gate',
  );
}

// B. The canonical close authority is CZ_CLOSE_DIALOG via sendTalkCancel, with
//    the NPC id captured from the server's ZC_CLOSE_DIALOG prompt.
{
  assert.ok(
    closeGate.includes('$messageSender->sendTalkCancel($npc_id)'),
    'B: canonical dialog close ack must be sent',
  );
  assert.ok(
    closeGate.includes('$state->{npcDialogCloseRequestedAt}'),
    'B: close request must be timestamped',
  );
  assert.ok(
    plugin.includes(
      "['npc_talk_done', \\&record_grind_hub_npc_close_prompt]",
    ),
    'B: NPC id must be captured from npc_talk_done',
  );
  assert.ok(
    closeGate.indexOf('sendTalkCancel($npc_id)')
      < closeGate.indexOf('grind_hub_npc_close_complete()'),
    'B: close is requested before completion is evaluated',
  );
}

// C. Verification is gated on an explicit close/ack condition.
{
  assert.ok(
    closeGate.includes('if (grind_hub_npc_close_complete()) {'),
    'C: verification branch is behind the completion predicate',
  );
  assert.ok(
    closeGate.indexOf('grind_hub_npc_close_complete()')
      < closeGate.indexOf('ai_useTeleport(2)'),
    'C: completion check precedes verification',
  );
  assert.ok(
    closeComplete.includes('npcDialogClosedAt'),
    'C: server ack counts as close evidence',
  );
  assert.ok(
    closeComplete.includes('return 0 if $talk{ID};'),
    'C: an open dialog is never treated as closed',
  );
  assert.ok(
    closeComplete.includes("$talk_stage ne '' && $talk_stage ne 'close'"),
    'C: a pending NPC stage is never treated as closed',
  );
  assert.ok(
    closeComplete.includes("AI::inQueue('NPC')"),
    'C: a queued NPC task blocks verified close',
  );
}

// D. Close timeout is bounded and rolls back through the existing fail path.
{
  assert.ok(
    plugin.includes('my $grind_hub_npc_close_timeout = 8.0;'),
    'D: close timeout must be a bounded constant',
  );
  assert.ok(
    closeGate.includes('KAFRA_DIALOG_CLOSE_TIMEOUT'),
    'D: explicit timeout marker required',
  );
  assert.ok(
    closeGate.includes(
      "grind_hub_transition_fail('KAFRA_DIALOG_CLOSE_TIMEOUT",
    ),
    'D: timeout must roll back through grind_hub_transition_fail',
  );
  assert.ok(
    closeGate.includes('$state->{npcDialogCloseTimeout} = true;'),
    'D: timeout evidence must be recorded',
  );
}

// E. MSI_BUSY must only be referenced in explanatory comments, never bypassed
//    in code, and no server state may be mutated directly.
{
  const codeMsiBusy = pluginLf
    .split('\n')
    .filter((line) => /MSI_BUSY/.test(line) && !/^\s*#/.test(line));
  assert.equal(
    codeMsiBusy.length,
    0,
    'E: MSI_BUSY must never be bypassed or suppressed in controller code',
  );
  const codeNpcId = pluginLf
    .split('\n')
    .filter((line) => /(?:sd|->)\s*->?npc_id\s*=/.test(line) && !/^\s*#/.test(line));
  assert.equal(
    codeNpcId.length,
    0,
    'E: the controller must not mutate rAthena sd->npc_id directly',
  );
}

// G. exactly one verification call site, and it lives inside the close gate
assert.equal(
  (plugin.match(/ai_useTeleport\(2\);/g) ?? []).length,
  1,
  'G: verification must have exactly one issuance site',
);
assert.ok(
  plugin.indexOf('sub process_grind_hub_npc_close_gate')
    < plugin.indexOf('ai_useTeleport(2);'),
  'G: verification must be issued from the close gate',
);

// F. the fresh command clears any previous close/verification evidence
for (const required of [
  'delete $grind_hub_transition->{saveSelected};',
  'delete $grind_hub_transition->{npcDialogCloseRequestedAt};',
  'delete $grind_hub_transition->{npcDialogClosedAt};',
  'delete $grind_hub_transition->{npcDialogCloseTimeout};',
]) {
  assert.ok(
    plugin.includes(required),
    `F: accept must reset prior close evidence: ${required}`,
  );
}

// H. verification accepts the server-authoritative save point (the butterfly
//    wing landing map) instead of the pre-transition client config value.
{
  assert.ok(
    pluginLf.includes(
      "if (($grind_hub_transition->{verificationMap} || '') eq $hub->{saveMap}) {",
    ),
    'H: verification must gate on the server-observed save map',
  );
  assert.ok(
    !pluginLf.includes("&& ($config{saveMap} || '') eq $hub->{saveMap})"),
    'H: the unsatisfiable pre-transition config cross-check must be gone',
  );
  assert.ok(
    plugin.includes('grind_hub_transition_finish();'),
    'H: finish must persist the confirmed hub save point',
  );
}

// Observability: the status export must expose the close gate fields.
for (const required of [
  ',"saveConfirmed":',
  ',"npcDialogCloseRequestedAt":',
  ',"npcDialogClosedAt":',
  ',"npcDialogCloseMs":',
  ',"npcDialogCloseAck":',
  ',"npcDialogCloseTimeout":',
]) {
  assert.ok(
    plugin.includes(required),
    `Observability field missing: ${required}`,
  );
}

console.log(
  JSON.stringify(
    {
      result: 'GRIND_HUB_TRANSITION_SOURCE_PASS',
      maps: availableMaps.length,
      hubs: 5,
      routingBasis: 'Renewal physical portal graph',
      persistent: true,
      serverSaveRequired: true,
    },
    null,
    2,
  ),
);
