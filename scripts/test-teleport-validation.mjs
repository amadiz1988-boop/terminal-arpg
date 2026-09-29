import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDestinationInventory, buildTeleportGraph,
  loadCanonicalTeleportGraph } from './lib/player-scenario/teleport-graph.mjs';
import { executeTeleportEdge } from './lib/player-scenario/teleport-scenarios.mjs';
import { parseTeleportCli, runTeleportValidation, selectEdges } from './teleport-validation.mjs';
import { G8L89_TELEPORT_SMOKE_30, selectSmoke30,
  selectUnknownMapCases, selectWingCases } from
  './lib/player-scenario/teleport-smoke-profile.mjs';
import { assertAnimationAutomation, assertCooldownCompletion,
  assertCooldownProjection } from './teleport-ui-validation.mjs';

const catalog = new Map([
  ['prontera', { map: 'prontera', name: '普隆德拉', kind: 'town',
    townTeleportAvailable: true, landing: { x: 150, y: 33 } }],
  ['prt_fild08', { map: 'prt_fild08', name: '普隆德拉原野', kind: 'farm',
    farmSelectionAvailable: true, minLevel: 1, landing: { x: 20, y: 186 } }],
  ['prt_maze01', { map: 'prt_maze01', name: '普隆德拉迷宮', kind: 'farm',
    farmSelectionAvailable: true, minLevel: 10, landing: { x: 17, y: 111 } }],
  ['blocked', { map: 'blocked', kind: 'farm', farmSelectionAvailable: false,
    availabilityReason: 'MAP_ACCESS_RESTRICTED' }],
]);
const mapInfo = { maps: {
  prontera: { category: 'TOWN' },
  prt_fild08: { category: 'SERVICE_ONLY', monsters: [
    { sourceFiles: ['npc/re/mobs/fields/prontera.txt'] }] },
  prt_maze01: { category: 'SERVICE_ONLY', monsters: [
    { sourceFiles: ['npc/re/mobs/dungeons/prt_maze.txt'] }] },
} };
const inventory = buildDestinationInventory({ catalog, mapInfo,
  sourceIndex: { maps: [] }, baseLevel: 7 });
const graph = buildTeleportGraph(inventory, { baseLevel: 7, zeny: 0 });
assert.equal(inventory.find((row) => row.mapId === 'prt_fild08').mapClass, 'FIELD');
assert.equal(inventory.find((row) => row.mapId === 'prt_maze01').mapClass, 'DUNGEON');
assert.equal(graph.summary.TOTAL_EDGES, graph.summary.LEGAL_EDGES + graph.summary.REJECT_EDGES);
assert.equal(graph.edges.find((edge) => edge.caseId === 'prontera>prt_maze01').reason,
  'LEVEL_TOO_LOW');
assert.equal(graph.edges.find((edge) => edge.caseId === 'prontera>blocked').reason,
  'MAP_ACCESS_RESTRICTED');
assert.equal(graph.edges.find((edge) => edge.caseId === 'prontera>service:KAFRA').expected,
  'CONFIRMED');
assert.equal(graph.edges.find((edge) => edge.caseId === 'prt_fild08>prt_fild08').sourceMode,
  'AUTO_FARM');
const exactZeny = buildTeleportGraph(inventory, { baseLevel: 67, zeny: 100 });
assert.equal(exactZeny.edges.find((row) => row.caseId === 'prontera>prt_maze01').expectedFee, 100);
assert.equal(exactZeny.edges.find((row) => row.caseId === 'prontera>prt_maze01').expected,
  'CONFIRMED');
const insufficientZeny = buildTeleportGraph(inventory, { baseLevel: 67, zeny: 99 });
assert.equal(insufficientZeny.edges.find((row) => row.caseId === 'prontera>prt_maze01').reason,
  'INSUFFICIENT_ZENY');
const cooldownGraph = buildTeleportGraph(inventory,
  { baseLevel: 67, zeny: 100, availableAt: 100, nowSeconds: 1 });
assert.equal(cooldownGraph.edges.find((row) => row.caseId === 'prontera>prt_maze01').reason,
  'WORLD_MAP_TELEPORT_COOLDOWN');
assert.equal(selectEdges(graph, { profile: 'full', sourceMap: 'prontera' }).length,
  graph.edges.filter((edge) => edge.sourceMap === 'prontera' && edge.expected === 'CONFIRMED').length);
assert.throws(() => parseTeleportCli(['--profile', 'full', '--execute']),
  /LIVE_JSON_CHECKPOINT_REQUIRED/);
assert.throws(() => parseTeleportCli(['--char', '123']), /TEST_PLAYER_IDENTITY_FIXED/);
assert.equal(G8L89_TELEPORT_SMOKE_30.length, 30);
assert.equal(parseTeleportCli(['--profile', 'representative']).profile, 'representative');
assert.equal(selectEdges(graph, { profile: 'full' }).every((row) =>
  row.expected === 'CONFIRMED'), true);
assert.equal(assertCooldownProjection([{ buttonExists: true, disabled: true, label: '3 秒後' },
  { buttonExists: true, disabled: true, label: '3 秒後' }],
{ buttonState: 'WORLD_MAP_TELEPORT_COOLDOWN', cooldownRemaining: 3 }).result, 'FAIL');
assert.equal(assertCooldownCompletion({ buttonExists: true, disabled: true,
  label: '0 秒後可再次傳送' }, { buttonState: 'AVAILABLE' }).result, 'FAIL');
assert.equal(assertAnimationAutomation([
  { travelState: 'TELEPORT_CONFIRMED', busy: 'true', closeDisabled: true,
    authorityMap: 'prontera', video: [] },
  { travelState: 'ARRIVED', busy: 'false', closeDisabled: false,
    authorityMap: 'izlude', overlayVisible: false, mapPosition: '依斯魯得島', video: [] },
], [{ url: '/warp.ogg' }], { map: 'izlude' },
{ map: 'izlude', name: '依斯魯得島' }, ['FINAL_TELEPORT']).result, 'FAIL');

function mockApi({ target = 'izlude', reason = null, receipt = null }) {
  return {
    round: 0, traceId: 'test-teleport',
    async state() {
      this.round += 1;
      return { ok: true, status: 200, state: { charId: 150105, map: this.round > 1 ? target : 'prontera',
        x: this.round > 1 && !reason ? 20 : 150,
        y: this.round > 1 && !reason ? 186 : 33,
        mode: 'PERSISTENT_IDLE', inventory: [] },
      body: { character: { charId: 150105, baseLevel: 7, zeny: 100 } } };
    },
    async request(path, init = {}) {
      if (path.endsWith('/controller')) return { ok: true, status: 200,
        body: { agentMode: 'PERSISTENT_IDLE', revision: this.round > 1 ? 2 : 1,
          liveStatus: { fresh: true, map: this.round > 1 ? target : 'prontera',
            x: this.round > 1 && !reason ? 20 : 150,
            y: this.round > 1 && !reason ? 186 : 33, zeny: 100 } } };
      if (path === '/api/farm-map-availability') return { ok: true, status: 200,
        body: { player: { baseLevel: 7, zeny: 100, availableAt: 0 },
          maps: [], towns: [{ map: target, buttonState: 'AVAILABLE', cost: 0,
            cooldownSeconds: 30 }] } };
      if (init.method === 'POST') return reason
        ? { ok: false, status: 409, body: { error: reason } }
        : { ok: true, status: 202, body: { command: { commandId: 'test-command' } } };
      return { ok: true, status: 200, body: {} };
    },
    async command() { return { ok: true, body: { command: { status: 'CONFIRMED',
      commandId: 'test-command', receipt } } }; },
  };
}

const edge = { caseId: 'prontera>izlude', sourceMap: 'prontera',
  sourceClass: 'TOWN', destinationMap: 'izlude', destinationClass: 'TOWN',
  action: 'world-map-teleport', expected: 'CONFIRMED', expectedFee: 0,
  expectedCooldownSeconds: 30 };
const noReceipt = await executeTeleportEdge(mockApi({ receipt: null }), edge, { timeoutMs: 1000 });
assert.equal(noReceipt.result, 'FAIL');
assert.equal(noReceipt.firstBrokenTransition, 'RECEIPT');
const rejected = await executeTeleportEdge(mockApi({ reason: 'ALREADY_ON_TARGET_MAP',
  target: 'prontera' }), { ...edge, expected: 'EXPECTED_REJECT',
  reason: 'ALREADY_ON_TARGET_MAP' });
assert.equal(rejected.result, 'EXPECTED_REJECT');

const canonical = await loadCanonicalTeleportGraph(process.cwd(),
  'C:/Users/Administrator/source/ghost-island-rathena', { baseLevel: 7, zeny: 9880 });
assert.ok(canonical.summary.TOTAL_DESTINATIONS > 0);
assert.ok(canonical.summary.TOTAL_EDGES > canonical.summary.TOTAL_DESTINATIONS);
assert.equal(canonical.inventory.find((row) => row.mapId === 'prt_fild08')?.mapClass, 'FIELD');
assert.equal(canonical.inventory.find((row) => row.mapId === 'prt_maze01')?.mapClass, 'DUNGEON');
const smoke = selectSmoke30(canonical);
assert.equal(smoke.length, 30);
assert.equal(smoke[24].action, 'use-fly-wing');
assert.equal(smoke[27].action, 'use-fly-wing');
assert.equal(smoke[13].reason, 'WORLD_MAP_TELEPORT_COOLDOWN');
assert.equal(smoke.filter((row) => row.reason === 'DESTINATION_NOT_IN_CATALOG').length, 0);
assert.equal(selectWingCases(canonical).length, 4);
assert.ok(selectUnknownMapCases(canonical).every((row) =>
  row.reason === 'WORLD_MAP_DESTINATION_UNAVAILABLE'));
const resumeDir = await mkdtemp(join(tmpdir(), 'g8l89-resume-test-'));
try {
  const catalogPath = join(resumeDir, 'catalog.json');
  const markdownPath = join(resumeDir, 'catalog.md');
  const catalogOutput = await runTeleportValidation(parseTeleportCli(['--profile', 'catalog',
    '--base-level', '7', '--zeny', '0', '--json', catalogPath,
    '--markdown', markdownPath]), { graph: { ...graph,
    authority: { WEB_ONLY: [], NATIVE_ONLY: [], POLICY_ONLY: [], UNRESOLVED: [] } } });
  assert.equal(catalogOutput.result, 'PASS');
  assert.equal(JSON.parse(await readFile(catalogPath, 'utf8')).edges.length,
    graph.summary.TOTAL_EDGES);
  assert.match(await readFile(markdownPath, 'utf8'), /FULL_CONTRACT_MATRIX/);
  const resumePath = join(resumeDir, 'result.json');
  const resumeEdge = { ...canonical.edges.find((row) => row.caseId === 'prontera>izlude') };
  const resumeGraph = { ...canonical, edges: [resumeEdge], summary: {
    ...canonical.summary, LEGAL_EDGES: 1 } };
  const selectionHash = createHash('sha256').update(JSON.stringify([resumeEdge])).digest('hex');
  await writeFile(resumePath, JSON.stringify({ toolVersion: 'TELEPORT_VALIDATION_SYSTEM_V1',
    profile: 'full', selectionHash, fixtureProfile: { baseLevel: 7, zeny: 100 },
    identity: { accountId: 2000163, charId: 150105 },
    rows: [{ matrixCaseId: resumeEdge.caseId, result: 'PASS',
      commandId: 'command-1', terminal: { status: 'CONFIRMED' },
      receipt: { commandId: 'command-1', targetMap: 'izlude' },
      pre: { map: 'prontera', revision: 1 },
      post: { map: 'izlude', revision: 2 } }] }));
  const resumeApi = {
    async login() { return { ok: true, body: { accountId: 2000163 } }; },
    async state() { return { ok: true, state: { charId: 150105, map: 'prontera', x: 150,
      y: 33, mode: 'PERSISTENT_IDLE', inventory: [] },
    body: { character: { baseLevel: 7, zeny: 100 } } }; },
    async request(path) {
      if (path === '/api/session') return { ok: true,
        body: { account: { accountId: 2000163 } } };
      if (path.endsWith('/controller')) return { ok: true,
        body: { agentMode: 'PERSISTENT_IDLE', revision: 1,
          liveStatus: { fresh: true, map: 'prontera', x: 150, y: 33, zeny: 100 } } };
      if (path === '/api/farm-map-availability') return { ok: true,
        body: { player: { baseLevel: 7, zeny: 100, availableAt: 0 }, maps: [], towns: [] } };
      throw new Error(`UNEXPECTED_MUTATION:${path}`);
    },
  };
  const resumed = await runTeleportValidation(parseTeleportCli(['--profile', 'full',
    '--execute', '--json', resumePath, '--resume', resumePath]),
  { api: resumeApi, graph: resumeGraph });
  assert.equal(resumed.summary.LIVE_MATRIX_PASS, 1);
  assert.equal(resumed.summary.LIVE_MATRIX_NOT_RUN, 0);
  const invalidResume = { ...resumed, rows: [{ ...resumed.rows[0], receipt: null }] };
  await writeFile(resumePath, JSON.stringify(invalidResume));
  await assert.rejects(() => runTeleportValidation(parseTeleportCli(['--profile', 'full',
    '--execute', '--json', resumePath, '--resume', resumePath]),
  { api: resumeApi, graph: resumeGraph }), /RESUME_PASS_EVIDENCE_INVALID/);
} finally { await rm(resumeDir, { recursive: true, force: true }); }
console.log(`TELEPORT_VALIDATION_SOURCE_PASS destinations=${canonical.summary.TOTAL_DESTINATIONS} edges=${canonical.summary.TOTAL_EDGES}`);
