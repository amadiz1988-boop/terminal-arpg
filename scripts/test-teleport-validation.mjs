import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDestinationInventory, buildTeleportGraph, compareAdmission, nativeTownFlagMaps,
  WEB_POLICY } from './lib/player-scenario/teleport-graph.mjs';
import { executeTeleportEdge } from './lib/player-scenario/teleport-scenarios.mjs';
import { G8L89_TELEPORT_SMOKE_30, selectSmoke30, selectUnknownMapCases,
  selectWingCases } from './lib/player-scenario/teleport-smoke-profile.mjs';
import { loadIdentity, parseTeleportCli, selectEdges, summarize } from './teleport-validation.mjs';
import { assertAnimationAutomation, assertCooldownCompletion, assertCooldownProjection } from './teleport-ui-validation.mjs';

const availability = {
  towns: [{ map: 'prontera', name: 'Prontera', locationClass: 'ACTUAL_TOWN' },
    { map: 'izlude', name: 'Izlude', locationClass: 'ACTUAL_TOWN' },
    { map: 'prt_fild05', name: 'Field hub', locationClass: 'FIELD_SAVE_HUB' }],
  maps: [{ map: 'prt_fild08', minLevel: 1, farmSelectionAvailable: true },
    { map: 'prt_fild06', minLevel: 2, farmSelectionAvailable: true },
    { map: 'prt_fild05', minLevel: 3, farmSelectionAvailable: true },
    { map: 'prt_maze01', minLevel: 70, farmSelectionAvailable: true }],
  destinationList: { wild: [{ map: 'prt_fild08' }, { map: 'prt_fild06' }, { map: 'prt_fild05' }],
    caves: [{ map: 'prt_maze01' }] },
};
const inventory = buildDestinationInventory(availability);
assert.equal(inventory.find((row) => row.key === 'prt_maze01').mapClass, 'DUNGEON');
assert.equal(inventory.find((row) => row.key === 'town:prt_fild05').mapClass, 'TOWN');
assert.equal(inventory.find((row) => row.key === 'prt_fild05').mapClass, 'FIELD', 'dual role keeps both keys');
const projection = { policy: { ...WEB_POLICY }, entries: [
  { mapId: 'prontera', kind: 'town', admitted: true, reason: 'ADMITTED', requiredLevel: 1, flags: { town: true } },
  { mapId: 'izlude', kind: 'town', admitted: true, reason: 'ADMITTED', requiredLevel: 1, flags: { town: true } },
  { mapId: 'prt_fild05', kind: 'town', admitted: true, reason: 'ADMITTED', requiredLevel: 1, flags: { town: false } },
  { mapId: 'prt_fild08', kind: 'farm', admitted: true, reason: 'ADMITTED', requiredLevel: 1,
    habitat: { fieldSpawnRows: 2, dungeonSpawnRows: 0 } },
  { mapId: 'prt_fild06', kind: 'farm', admitted: true, reason: 'ADMITTED', requiredLevel: 2,
    habitat: { fieldSpawnRows: 2, dungeonSpawnRows: 0 } },
  { mapId: 'prt_fild05', kind: 'farm', admitted: true, reason: 'ADMITTED', requiredLevel: 3,
    habitat: { fieldSpawnRows: 2, dungeonSpawnRows: 0 } },
  { mapId: 'prt_maze01', kind: 'farm', admitted: true, reason: 'ADMITTED', requiredLevel: 70,
    habitat: { fieldSpawnRows: 0, dungeonSpawnRows: 3 } },
  { mapId: 'g8l_hub', kind: 'town', admitted: false, reason: 'WORLD_MAP_DESTINATION_UNAVAILABLE', requiredLevel: null,
    flags: { town: true } }],
  nativeInventory: [{ mapId: 'moc_fild01', farmMinLevel: 5 }] };
const townFlags = nativeTownFlagMaps(projection);
assert.deepEqual([...townFlags].sort(), ['g8l_hub', 'izlude', 'prontera']);
const clean = compareAdmission(inventory, projection);
assert.equal(clean.CONFLICT.length, 0);
assert.deepEqual(clean.NATIVE_ONLY, ['moc_fild01']);
assert.equal(clean.COOLDOWN_CLASS_DIFFERENCES.length, 1, 'save hub without MF_TOWN is reported');
const levelMismatch = compareAdmission(inventory, { ...projection, entries: projection.entries.map((entry) =>
  entry.mapId === 'prt_maze01' ? { ...entry, requiredLevel: 71 } : entry) });
assert.equal(levelMismatch.CONFLICT[0].reason, 'REQUIRED_LEVEL_MISMATCH');
assert.equal(compareAdmission(inventory, { ...projection, policy: { ...WEB_POLICY, farmCooldownSeconds: 30 } })
  .CONFLICT[0].reason, 'POLICY_CONSTANT_MISMATCH');
assert.equal(compareAdmission(inventory, null).CONFLICT[0].reason, 'NATIVE_PROJECTION_UNAVAILABLE');

const low = buildTeleportGraph(inventory, { baseLevel: 7, zeny: 0, availableAt: 0, nowSeconds: 0 }, townFlags);
assert.equal(low.summary.TOTAL_EDGES, low.summary.LEGAL_EDGES + low.summary.REJECT_EDGES);
assert.equal(low.edges.find((edge) => edge.caseId === 'town:prontera>prt_maze01').reason, 'LEVEL_TOO_LOW');
assert.equal(low.edges.find((edge) => edge.caseId === 'town:prontera>town:prontera').reason, 'ALREADY_ON_TARGET_MAP');
assert.equal(low.edges.find((edge) => edge.caseId === 'prt_fild08>prt_fild08').sourceMode, 'AUTO_FARM');
assert.equal(low.edges.find((edge) => edge.caseId === 'town:prontera>service:KAFRA').animation, 'REQUIRED');
assert.equal(low.edges.find((edge) => edge.caseId === 'service:KAFRA>service:REFINE').animation, 'SUPPRESSED');
const high = buildTeleportGraph(inventory, { baseLevel: 99, zeny: 700, availableAt: 0, nowSeconds: 0 }, townFlags);
assert.equal(high.edges.find((edge) => edge.caseId === 'town:prontera>prt_maze01').expectedFee, 700, 'exact Zeny');
assert.equal(buildTeleportGraph(inventory, { baseLevel: 99, zeny: 699 }, townFlags).edges
  .find((edge) => edge.caseId === 'town:prontera>prt_maze01').reason, 'INSUFFICIENT_ZENY');
assert.equal(high.edges.find((edge) => edge.caseId === 'prt_fild08>town:prontera').expectedCooldownSeconds, 0,
  'field to town is free of cooldown');
assert.equal(high.edges.find((edge) => edge.caseId === 'town:prt_fild05>town:prontera').expectedCooldownSeconds, 0,
  'save hub without MF_TOWN follows the Native field rule');
assert.equal(high.edges.find((edge) => edge.caseId === 'town:izlude>town:prontera').expectedCooldownSeconds, 30);
const cooldown = buildTeleportGraph(inventory, { baseLevel: 99, zeny: 700, availableAt: 100, nowSeconds: 1 }, townFlags);
assert.equal(cooldown.edges.find((edge) => edge.caseId === 'town:izlude>prt_fild08').reason, 'WORLD_MAP_TELEPORT_COOLDOWN');

assert.equal(G8L89_TELEPORT_SMOKE_30.length, 30);
const smoke = selectSmoke30(high);
assert.equal(smoke.length, 30);
assert.equal(smoke[24].action, 'use-fly-wing');
assert.equal(smoke[13].reason, 'WORLD_MAP_TELEPORT_COOLDOWN');
assert.ok(smoke.some((edge) => edge.reason === 'EDGE_NOT_IN_WEB_LIST'), 'missing smoke routes fail visibly');
assert.equal(selectWingCases(high).length, 6);
assert.ok(selectUnknownMapCases(high).every((edge) => edge.reason === 'WORLD_MAP_DESTINATION_UNAVAILABLE'));
assert.equal(selectEdges(high, { profile: 'full' }).every((edge) => edge.expected === 'CONFIRMED'), true);
const batches = [1, 2, 3].map((batchIndex) => selectEdges(high, { profile: 'full', batchIndex, batchCount: 3 }).length);
assert.equal(batches.reduce((a, b) => a + b, 0), high.summary.LEGAL_EDGES, 'batches partition the full matrix');

assert.throws(() => parseTeleportCli(['--profile', 'full', '--execute']), /LIVE_JSON_CHECKPOINT_REQUIRED/);
assert.throws(() => parseTeleportCli(['--prepare-level', '99']), /FIXTURE_REQUIRES_EXECUTE/);
assert.throws(() => parseTeleportCli(['--batch-index', '2']), /INVALID_BATCH_SLICE/);
const identityDir = await mkdtemp(join(tmpdir(), 'g8l89-identity-'));
try {
  const file = join(identityDir, 'credentials.json');
  await writeFile(file, JSON.stringify({ username: 'jobtest_ci824_teleport', characterName: 'CI824_TELEPORT_TEST',
    accountId: 2000163, charId: 150105 }));
  await assert.rejects(() => loadIdentity(file), /TEST_PLAYER_150105_FORBIDDEN/);
  await writeFile(file, JSON.stringify({ username: 'jobtest_v3', characterName: 'x', accountId: 1, charId: 2 }));
  await assert.rejects(() => loadIdentity(file), /DEDICATED_TELEPORT_IDENTITY_REQUIRED/);
} finally { await rm(identityDir, { recursive: true, force: true }); }

function mockApi({ receipt, commandStatus = 'CONFIRMED', map = 'izlude', zeny = 100, body }) {
  return { round: 0, traceId: 't',
    async state() { this.round += 1; return { ok: true, status: 200, state: { charId: 150200, map: 'prontera',
      inventory: [] } }; },
    async request(path, init = {}) {
      const after = this.round > 1;
      if (path.endsWith('/controller')) return { ok: true, status: 200, body: { charId: 150200,
        agentMode: 'PERSISTENT_IDLE', revision: after ? 3 : 2,
        liveStatus: { fresh: true, map: after ? map : 'prontera', x: after ? 20 : 116, y: after ? 30 : 73 } } };
      if (path === '/api/farm-map-availability') return { ok: true, status: 200, body: {
        player: { baseLevel: 99, zeny, availableAt: after ? 130 : 0 },
        towns: [{ map: 'izlude', buttonState: 'AVAILABLE', cost: 0 }], maps: [] } };
      if (init.method === 'POST') return body ?? { ok: true, status: 202, body: { command: { commandId: 'c1' } } };
      return { ok: true, status: 200, body: {} };
    },
    async command() { return { ok: true, body: { command: { status: commandStatus, receipt } } }; } };
}
const edge = { caseId: 'town:prontera>town:izlude', sourceKey: 'town:prontera', sourceMap: 'prontera',
  sourceClass: 'TOWN', destinationKey: 'town:izlude', destinationMap: 'izlude', destinationKind: 'town',
  destinationClass: 'TOWN', action: 'world-map-teleport', expected: 'CONFIRMED', expectedFee: 0,
  expectedCooldownSeconds: 30, sourceMode: 'PERSISTENT_IDLE' };
const good = { commandId: 'c1', status: 'CONFIRMED', sourceMap: 'prontera', destinationMap: 'izlude',
  zenyBefore: 100, zenyAfter: 100, fee: 0, cooldownApplied: true, cooldownStart: 100, cooldownEnd: 130 };
assert.equal((await executeTeleportEdge(mockApi({ receipt: good }), edge, { charId: 150200, timeoutMs: 2000 })).result, 'PASS');
assert.equal((await executeTeleportEdge(mockApi({ receipt: null }), edge, { charId: 150200, timeoutMs: 2000 }))
  .firstBrokenTransition, 'RECEIPT');
assert.equal((await executeTeleportEdge(mockApi({ receipt: { ...good, cooldownEnd: 160 } }), edge,
  { charId: 150200, timeoutMs: 2000 })).firstBrokenTransition, 'COOLDOWN');
assert.equal((await executeTeleportEdge(mockApi({ receipt: { ...good, fee: 10, zenyAfter: 90 } }), edge,
  { charId: 150200, timeoutMs: 2000 })).firstBrokenTransition, 'ZENY');
assert.equal((await executeTeleportEdge(mockApi({ receipt: good, commandStatus: 'ACCEPTED' }), edge,
  { charId: 150200, timeoutMs: 1000 })).result, 'FAIL', 'ACCEPTED is never success');
const reject = await executeTeleportEdge(mockApi({ map: 'prontera', body: { ok: false, status: 409,
  body: { error: 'LEVEL_TOO_LOW' } } }), { ...edge, expected: 'EXPECTED_REJECT', reason: 'LEVEL_TOO_LOW' },
{ charId: 150200, timeoutMs: 2000 });
assert.equal(reject.firstBrokenTransition, 'READ_MODEL', 'a reject that moves the cooldown is not accepted');

assert.equal(summarize([{ matrixCaseId: 'a', result: 'PASS', timings: { totalMs: 10 } }],
  [{ caseId: 'a' }, { caseId: 'b' }]).LIVE_MATRIX_NOT_RUN, 1);
assert.equal(assertCooldownProjection([{ buttonExists: true, disabled: true, label: '3 秒後' },
  { buttonExists: true, disabled: true, label: '3 秒後' }],
{ buttonState: 'WORLD_MAP_TELEPORT_COOLDOWN', cooldownRemaining: 3 }).result, 'FAIL');
assert.equal(assertCooldownCompletion({ buttonExists: true, disabled: true, label: '0 秒後可再次傳送' },
  { buttonState: 'AVAILABLE' }).result, 'FAIL');
assert.equal(typeof assertAnimationAutomation, 'function');
console.log(`TELEPORT_VALIDATION_SOURCE_PASS destinations=${inventory.length} edges=${high.summary.TOTAL_EDGES}`);
