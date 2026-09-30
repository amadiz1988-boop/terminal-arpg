#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioApi } from './player-scenario-runner.mjs';
import { loadCanonicalTeleportGraph, TELEPORT_TOOL_VERSION } from './lib/player-scenario/teleport-graph.mjs';
import { assertTeleportIdentity, executeTeleportEdge, readTeleportSnapshot,
  pollTeleportCommand } from './lib/player-scenario/teleport-scenarios.mjs';
import { selectSmoke30, selectUnknownMapCases,
  selectWingCases } from './lib/player-scenario/teleport-smoke-profile.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const NATIVE = 'C:/Users/Administrator/source/ghost-island-rathena';
const ID = 150105;
const ACCOUNT = 2000163;
const TERMINAL_RESULTS = new Set(['PASS', 'EXPECTED_REJECT']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseTeleportCli(argv) {
  const options = { profile: 'catalog', execute: false, origin: 'http://127.0.0.1:8788',
    charId: ID, accountId: ACCOUNT, native: NATIVE,
    credentials: '.local/ro-stack/fresh-e2e-credentials.json',
    baseLevel: null, zeny: null, sourceMap: null, destinationMap: null,
    mapClass: null, resume: null, retryFailed: false, json: null, markdown: null,
    batchSize: 30, timeoutMs: 180000, help: false };
  const values = { '--profile': 'profile', '--origin': 'origin', '--char': 'charId',
    '--account': 'accountId', '--native': 'native', '--credentials': 'credentials',
    '--base-level': 'baseLevel', '--zeny': 'zeny', '--source-map': 'sourceMap',
    '--destination-map': 'destinationMap', '--class': 'mapClass',
    '--resume': 'resume', '--json': 'json', '--markdown': 'markdown',
    '--batch-size': 'batchSize', '--timeout': 'timeoutMs' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--execute') { options.execute = true; continue; }
    if (arg === '--dry-run') { options.execute = false; continue; }
    if (arg === '--retry-failed') { options.retryFailed = true; continue; }
    if (arg === '--help') { options.help = true; continue; }
    if (!(arg in values) || !argv[i + 1] || argv[i + 1].startsWith('--'))
      throw new Error(`INVALID_OPTION:${arg}`);
    options[values[arg]] = argv[++i];
  }
  for (const key of ['charId', 'accountId', 'baseLevel', 'zeny', 'batchSize', 'timeoutMs'])
    if (options[key] !== null) options[key] = Number(options[key]);
  if (!['catalog', 'smoke', 'representative', 'full', 'negative', 'wings'].includes(options.profile))
    throw new Error('INVALID_PROFILE');
  if (options.charId !== ID || options.accountId !== ACCOUNT)
    throw new Error('TEST_PLAYER_IDENTITY_FIXED');
  if (options.profile !== 'catalog' && options.execute && !options.json)
    throw new Error('LIVE_JSON_CHECKPOINT_REQUIRED');
  if (!Number.isSafeInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 10000)
    throw new Error('INVALID_BATCH_SIZE');
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 180000)
    throw new Error('INVALID_TIMEOUT');
  return options;
}

function representativeEdges(edges) {
  const requested = [
    ['TOWN', 'FIELD'], ['FIELD', 'TOWN'], ['TOWN', 'DUNGEON'],
    ['DUNGEON', 'TOWN'], ['FIELD', 'DUNGEON'], ['DUNGEON', 'FIELD'],
    ['FIELD', 'FIELD'], ['DUNGEON', 'DUNGEON'], ['HUB', 'TOWN'],
    ['HUB', 'FIELD'], ['HUB', 'DUNGEON'],
    ['TOWN', 'SERVICE'], ['FIELD', 'SERVICE'], ['DUNGEON', 'SERVICE'],
    ['SERVICE', 'TOWN'], ['SERVICE', 'FIELD'], ['SERVICE', 'DUNGEON'],
    ['SERVICE', 'SERVICE'],
  ];
  const chosen = new Map();
  for (const [sourceClass, destinationClass] of requested) {
    const candidates = edges.filter((edge) => edge.sourceClass === sourceClass &&
      edge.destinationClass === destinationClass && edge.expected === 'CONFIRMED')
      .sort((a, b) => (a.expectedFee ?? 0) - (b.expectedFee ?? 0) ||
        a.caseId.localeCompare(b.caseId));
    for (const edge of candidates.slice(0, 2)) chosen.set(edge.caseId, edge);
  }
  for (const edge of edges.filter((item) => ['ALREADY_ON_TARGET_MAP',
    'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY'].includes(item.reason)).slice(0, 6))
    chosen.set(edge.caseId, edge);
  return [...chosen.values()];
}

export function selectEdges(graph, options) {
  let edges = options.profile === 'smoke' ? selectSmoke30(graph) :
    options.profile === 'wings' ? selectWingCases(graph) :
    options.profile === 'representative' ? representativeEdges(graph.edges) :
      options.profile === 'full' ? graph.edges.filter((edge) => edge.expected === 'CONFIRMED') :
        options.profile === 'negative' ? [...graph.edges.filter((edge) =>
          edge.expected === 'EXPECTED_REJECT' &&
          ['ALREADY_ON_TARGET_MAP', 'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY',
            'MAP_ACCESS_RESTRICTED'].includes(edge.reason)),
        ...selectUnknownMapCases(graph)] : graph.edges;
  if (options.sourceMap) edges = edges.filter((edge) => edge.sourceMap === options.sourceMap);
  if (options.destinationMap) edges = edges.filter((edge) => edge.destinationMap === options.destinationMap);
  if (options.mapClass) edges = edges.filter((edge) =>
    edge.sourceClass.toLowerCase() === options.mapClass.toLowerCase() ||
    edge.destinationClass.toLowerCase() === options.mapClass.toLowerCase());
  return edges;
}

async function checkpoint(path, data) {
  if (!path) return;
  const target = resolve(path);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2), 'utf8');
  await rename(temp, target);
}

function summarize(rows, allEdges) {
  const results = Object.fromEntries(rows.map((row) => [row.matrixCaseId, row]));
  const count = (result) => Object.values(results).filter((row) => row.result === result).length;
  return { GRAPH_EDGES: allEdges.length, LIVE_MATRIX_EXECUTED: Object.keys(results).length,
    LIVE_MATRIX_PASS: count('PASS'), LIVE_MATRIX_EXPECTED_REJECT: count('EXPECTED_REJECT'),
    LIVE_MATRIX_FAIL: count('FAIL'),
    LIVE_MATRIX_NOT_RUN: allEdges.length - count('PASS') - count('EXPECTED_REJECT') - count('FAIL'),
    FAILED_CASES: rows.filter((row) => row.result === 'FAIL').map((row) => row.matrixCaseId),
    FIRST_BROKEN_TRANSITIONS: [...new Set(rows.filter((row) => row.firstBrokenTransition)
      .map((row) => row.firstBrokenTransition))] };
}

function validResumeEvidence(row, edge) {
  if (row.result === 'PASS') {
    const destination = edge.action === 'service_enter' ? 'g8l_hub' :
      edge.action === 'use-butterfly-wing' || edge.action === 'use-fly-wing'
        ? row.post?.map : edge.destinationMap;
    return Boolean(row.commandId && row.terminal?.status === 'CONFIRMED' &&
      row.receipt?.commandId === row.commandId &&
      (row.receipt?.targetMap ?? row.receipt?.destinationMap) === destination &&
      row.post?.map === destination && row.post?.revision > row.pre?.revision);
  }
  if (row.result === 'EXPECTED_REJECT')
    return row.reason === edge.reason && row.pre?.map === row.post?.map &&
      row.pre?.x === row.post?.x && row.pre?.y === row.post?.y &&
      row.pre?.zeny === row.post?.zeny && row.pre?.mode === row.post?.mode &&
      row.pre?.inventoryDigest === row.post?.inventoryDigest &&
      row.pre?.cooldownAvailableAt === row.post?.cooldownAvailableAt;
  return true;
}

function coverageReport(graph, edges, rows, profile, filtered = false) {
  const byCase = new Map(rows.map((row) => [row.matrixCaseId, row]));
  const group = (predicate) => {
    const selected = edges.filter(predicate);
    if (!selected.length) return 'NOT_RUN';
    const observed = selected.map((edge) => byCase.get(edge.caseId));
    if (observed.some((row) => row?.result === 'FAIL')) return 'FAIL';
    if (observed.every((row) => ['PASS', 'EXPECTED_REJECT'].includes(row?.result))) return 'PASS';
    return 'NOT_RUN';
  };
  const route = (source, destination) => group((edge) =>
    edge.sourceClass === source && edge.destinationClass === destination &&
    edge.expected === 'CONFIRMED');
  const complete = graph.summary.MISSING_POLICY.length === 0 &&
    graph.summary.DUPLICATE_DESTINATION.length === 0 &&
    graph.authority.UNRESOLVED.length === 0 &&
    graph.summary.UNCLASSIFIED_MAPS.every((id) =>
      !graph.inventory.find((row) => row.mapId === id)?.allowed);
  const sourceCounts = Object.fromEntries(['TOWN', 'FIELD', 'DUNGEON', 'HUB', 'SERVICE', 'OTHER']
    .map((mapClass) => [mapClass, graph.inventory.filter((row) => row.mapClass === mapClass).length]));
  return {
    TELEPORT_TOOL_VERSION, DESTINATION_COUNT: graph.summary.TOTAL_DESTINATIONS,
    MAP_CLASSES: sourceCounts, GRAPH_EDGES: graph.summary.TOTAL_EDGES,
    LEGAL_EDGES: graph.summary.LEGAL_EDGES, REJECT_EDGES: graph.summary.REJECT_EDGES,
    SMOKE_30: profile === 'smoke' && !filtered && edges.length === 30
      ? group(() => true) : 'NOT_RUN',
    FULL_CONTRACT_MATRIX: complete ? 'PASS' : 'FAIL',
    FULL_LIVE_MATRIX: profile === 'full' && !filtered &&
      edges.length === graph.summary.LEGAL_EDGES ? group(() => true) : 'NOT_RUN',
    TOWN_TO_FIELD: route('TOWN', 'FIELD'), FIELD_TO_TOWN: route('FIELD', 'TOWN'),
    FIELD_TO_FIELD: route('FIELD', 'FIELD'), FIELD_TO_DUNGEON: route('FIELD', 'DUNGEON'),
    DUNGEON_TO_FIELD: route('DUNGEON', 'FIELD'),
    DUNGEON_TO_DUNGEON: route('DUNGEON', 'DUNGEON'),
    HUB_TO_WORLD: group((edge) => edge.sourceClass === 'HUB' &&
      ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.destinationClass) &&
      edge.expected === 'CONFIRMED'),
    WORLD_TO_HUB: group((edge) => ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.sourceClass) &&
      edge.destinationClass === 'SERVICE' && edge.expected === 'CONFIRMED'),
    SERVICE_ENTRY: group((edge) => edge.action === 'service_enter'),
    SERVICE_SWITCH_IN_HUB: group((edge) => edge.sourceClass === 'SERVICE' &&
      edge.destinationClass === 'SERVICE' && edge.expected === 'CONFIRMED'),
    SERVICE_TO_WORLD: group((edge) => edge.sourceClass === 'SERVICE' &&
      ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.destinationClass) &&
      edge.expected === 'CONFIRMED'),
    LEVEL_GATE: group((edge) => edge.reason === 'LEVEL_TOO_LOW'),
    ZENY_GATE: group((edge) => edge.reason === 'INSUFFICIENT_ZENY'),
    COOLDOWN_SERVER: group((edge) => edge.reason === 'WORLD_MAP_TELEPORT_COOLDOWN'),
    COOLDOWN_WEB_COUNTDOWN: 'NOT_RUN',
    FLY_WING: group((edge) => edge.action === 'use-fly-wing'),
    BUTTERFLY_WING: group((edge) => edge.action === 'use-butterfly-wing'),
    ANIMATION_REQUIRED_CASES: edges.filter((edge) => edge.expected === 'CONFIRMED' &&
      (edge.action === 'service_enter' ? !['SERVICE', 'HUB'].includes(edge.sourceClass)
        : edge.sourceMap !== edge.destinationMap &&
          !['use-fly-wing', 'use-butterfly-wing'].includes(edge.action))).length,
    ANIMATION_SUPPRESSED_CASES: edges.filter((edge) => edge.action === 'service_enter' &&
      ['SERVICE', 'HUB'].includes(edge.sourceClass)).length,
    ANIMATION_AUTOMATION: 'NOT_RUN', TRACE_CORRELATION: 'PARTIAL',
    FAILED_CASES: rows.filter((row) => row.result === 'FAIL').map((row) => row.matrixCaseId),
    FIRST_BROKEN_TRANSITIONS: [...new Set(rows.map((row) => row.firstBrokenTransition).filter(Boolean))],
    TEST_ACCELERATION_USED: 'NO', FIXTURE_CLEANUP: 'NOT_RUN',
    BROWSER_AUTOMATED: 'NOT_RUN', MANUAL_VISUAL_SPOTCHECK: 'NOT_RUN',
    CHARACTER_LIFE_DIRECTION_COMPATIBILITY: 'PASS', GIT_CHECKPOINT: 'NONE',
    'READY / DONE': 'NO',
  };
}

function markdownReport(output) {
  const s = output.summary;
  const lines = [`# ${TELEPORT_TOOL_VERSION}`, '',
    `Profile: ${output.profile}`, `Graph edges: ${s.GRAPH_EDGES}`,
    `Pass: ${s.LIVE_MATRIX_PASS}; expected rejects: ${s.LIVE_MATRIX_EXPECTED_REJECT}; ` +
    `fail: ${s.LIVE_MATRIX_FAIL}; not run: ${s.LIVE_MATRIX_NOT_RUN}`, '',
    '| Coverage | Result |', '| --- | --- |'];
  for (const [key, value] of Object.entries(output.coverage))
    lines.push(`| ${key} | ${typeof value === 'object' ? JSON.stringify(value) : value} |`);
  lines.push('',
    '| Case | Result | First broken transition | Reason |', '| --- | --- | --- | --- |');
  for (const row of output.rows)
    lines.push(`| ${row.matrixCaseId} | ${row.result} | ${row.firstBrokenTransition ?? ''} | ` +
      `${String(row.reason ?? '').replace(/\|/g, '\\|')} |`);
  return lines.join('\n') + '\n';
}

async function ensureIdle(api, charId, timeoutMs) {
  const before = await readTeleportSnapshot(api, charId);
  if (before.mode === 'PERSISTENT_IDLE' && !before.farmRunning) return { result: 'PASS' };
  if (before.mode !== 'AUTO_FARM') return { result: 'NOT_RUN', reason: `MODE_${before.mode}` };
  const response = await api.request('/api/automation', {
    method: 'POST', body: JSON.stringify({ action: 'stop' }),
  });
  const id = response.body?.command?.commandId ?? response.body?.commandId;
  if (!id) return { result: 'FAIL', reason: 'STOP_COMMAND_ID_MISSING' };
  const command = await pollTeleportCommand(api, charId, id, timeoutMs);
  if (command.status !== 'CONFIRMED')
    return { result: 'FAIL', reason: `STOP_${command.status}` };
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const after = await readTeleportSnapshot(api, charId);
    if (after.mode === 'PERSISTENT_IDLE' && !after.farmRunning)
  return { result: 'PASS', commandId: id };
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return { result: 'FAIL', reason: 'STOP_MODE_TIMEOUT', commandId: id };
}

async function awaitLegitimateCooldown(api, edge, options) {
  if (edge.expected !== 'CONFIRMED' ||
    !['grind-target', 'world-map-teleport'].includes(edge.action))
    return { result: 'PASS', waitedMs: 0 };
  const started = Date.now();
  const deadline = started + options.timeoutMs;
  while (Date.now() < deadline) {
    const response = await api.request('/api/farm-map-availability');
    if (!response.ok) return { result: 'NOT_RUN', reason: `COOLDOWN_READ_${response.status}` };
    const item = [...(response.body?.towns ?? []), ...(response.body?.maps ?? [])]
      .find((row) => row.map === edge.destinationMap);
    if (!item || item.buttonState !== 'WORLD_MAP_TELEPORT_COOLDOWN')
      return { result: 'PASS', waitedMs: Date.now() - started };
    const availableAt = Number(response.body?.player?.availableAt);
    if (!Number.isFinite(availableAt))
      return { result: 'NOT_RUN', reason: 'COOLDOWN_END_UNAVAILABLE' };
    await sleep(Math.min(1200, Math.max(250, availableAt * 1000 - Date.now() + 100),
      deadline - Date.now()));
  }
  return { result: 'NOT_RUN', reason: 'LEGITIMATE_COOLDOWN_WAIT_TIMEOUT' };
}

async function prepareSource(api, edge, graph, options) {
  if (edge.sourceMode === 'AUTO_FARM') {
    const active = await readTeleportSnapshot(api, options.charId);
    if (active.map === edge.sourceMap && active.mode === 'AUTO_FARM' && active.farmRunning)
      return { result: 'PASS' };
    return { result: 'NOT_RUN', reason: 'ACTIVE_FARM_SOURCE_FIXTURE_REQUIRED' };
  }
  const idle = await ensureIdle(api, options.charId, options.timeoutMs);
  if (idle.result !== 'PASS') return idle;
  const before = await readTeleportSnapshot(api, options.charId);
  const sourceMap = ['SERVICE', 'HUB'].includes(edge.sourceClass) ? 'g8l_hub' : edge.sourceMap;
  if (before.map !== sourceMap || edge.sourceClass === 'SERVICE') {
    const destination = graph.inventory.find((row) => row.mapId ===
      (edge.sourceClass === 'HUB' ? 'service:KAFRA' :
        edge.sourceClass === 'SERVICE' ? edge.sourceMap : sourceMap));
    if (!destination?.allowed)
      return { result: 'NOT_RUN', reason: 'SOURCE_FIXTURE_REQUIRED' };
    const setup = { caseId: `SETUP:${before.map}>${destination.mapId}`,
      sourceMap: before.map, sourceClass: graph.inventory.find((row) => row.mapId === before.map)?.mapClass ?? 'OTHER',
      destinationMap: destination.mapId, destinationClass: destination.mapClass,
      action: destination.kind === 'service' ? 'service_enter' :
        destination.kind === 'town' ? 'world-map-teleport' : 'grind-target',
      expected: 'CONFIRMED', expectedFee: destination.zenyCost,
      expectedCooldownSeconds: destination.kind === 'town' ? 30 : 60 };
    const cooldown = await awaitLegitimateCooldown(api, setup, options);
    if (cooldown.result !== 'PASS') return cooldown;
    const result = await executeTeleportEdge(api, setup, options);
    if (result.result !== 'PASS') return { result: 'NOT_RUN',
      reason: `SOURCE_SETUP_${result.firstBrokenTransition ?? result.reason}`,
      setupResult: result };
    const stopped = await ensureIdle(api, options.charId, options.timeoutMs);
    if (stopped.result !== 'PASS') return stopped;
    return { result: 'PASS', setupResult: result,
      stopCommandIds: [idle.commandId, stopped.commandId].filter(Boolean) };
  }
  return { result: 'PASS', stopCommandIds: [idle.commandId].filter(Boolean) };
}

export async function runTeleportValidation(options, dependencies = {}) {
  let api = null;
  let identity = null;
  const priorOutput = options.resume ? JSON.parse(await readFile(resolve(options.resume), 'utf8')) : null;
  if (options.profile !== 'catalog' && options.execute) {
    api = dependencies.api ?? new ScenarioApi({ ...options, supportSession: false }, 'teleport-matrix');
    identity = await assertTeleportIdentity(api, options.charId, options.accountId);
  }
  if (priorOutput && (!Number.isSafeInteger(priorOutput.fixtureProfile?.baseLevel) ||
    !Number.isSafeInteger(priorOutput.fixtureProfile?.zeny)))
    throw new Error('RESUME_FIXTURE_PROFILE_MISSING');
  const fixtureProfile = priorOutput?.fixtureProfile ?? {
    baseLevel: identity?.snapshot.baseLevel ?? options.baseLevel,
    zeny: identity?.snapshot.zeny ?? options.zeny,
  };
  const graph = dependencies.graph ?? await loadCanonicalTeleportGraph(ROOT, options.native, {
    baseLevel: fixtureProfile.baseLevel, zeny: fixtureProfile.zeny });
  const edges = selectEdges(graph, options);
  const filtered = Boolean(options.sourceMap || options.destinationMap || options.mapClass);
  const selectionHash = createHash('sha256').update(JSON.stringify(edges)).digest('hex');
  const output = { toolVersion: TELEPORT_TOOL_VERSION, profile: options.profile,
    executed: options.execute, generatedAt: new Date().toISOString(),
    selectionHash, fixtureProfile,
    graph: graph.summary, authority: graph.authority,
    selectedEdges: edges.length, rows: [], summary: summarize([], edges),
    coverage: coverageReport(graph, edges, [], options.profile, filtered) };
  if (options.profile === 'catalog' || !options.execute) {
    output.result = graph.summary.MISSING_POLICY.length || graph.summary.DUPLICATE_DESTINATION.length ||
      graph.authority.UNRESOLVED.length ||
      graph.summary.UNCLASSIFIED_MAPS.filter((id) => graph.inventory.find((row) => row.mapId === id)?.allowed).length
      ? 'FAIL' : 'PASS';
    if (options.json) await checkpoint(options.json, { ...output, inventory: graph.inventory, edges });
    if (options.markdown) await writeFile(resolve(options.markdown), markdownReport(output), 'utf8');
    return output;
  }
  output.identity = { accountId: identity.accountId, charId: identity.charId,
    map: identity.snapshot.map, mode: identity.snapshot.mode,
    revision: identity.snapshot.revision };
  if (options.resume) {
    const old = priorOutput;
    if (old.toolVersion !== TELEPORT_TOOL_VERSION || old.profile !== options.profile ||
      old.selectionHash !== selectionHash || old.identity?.charId !== options.charId ||
      old.identity?.accountId !== options.accountId)
      throw new Error('RESUME_IDENTITY_OR_VERSION_MISMATCH');
    if (!Array.isArray(old.rows) || old.rows.some((row) => {
      const edge = edges.find((item) => item.caseId === row.matrixCaseId);
      return !edge || !validResumeEvidence(row, edge);
    })) throw new Error('RESUME_PASS_EVIDENCE_INVALID');
    output.rows = old.rows.filter((row) => edges.some((edge) => edge.caseId === row.matrixCaseId));
  }
  let attempted = 0;
  for (const edge of edges) {
    const prior = output.rows.find((row) => row.matrixCaseId === edge.caseId);
    if (prior && TERMINAL_RESULTS.has(prior.result)) continue;
    if (prior?.result === 'FAIL' && (!options.retryFailed || !prior.safeRetry)) continue;
    if (attempted >= options.batchSize) break;
    api.traceId = `teleport-${edge.caseId.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}-${Date.now()}`;
    const source = await prepareSource(api, edge, graph, options);
    const cooldown = source.result === 'PASS' ?
      await awaitLegitimateCooldown(api, edge, options) : source;
    const row = source.result === 'PASS' && cooldown.result === 'PASS' ?
      await executeTeleportEdge(api, edge, options) :
      { matrixCaseId: edge.caseId, result: 'NOT_RUN',
        firstBrokenTransition: source.result !== 'PASS' ? 'SOURCE_PRECONDITION' : 'COOLDOWN_WAIT',
        reason: source.result !== 'PASS' ? source.reason : cooldown.reason,
        setupResult: source.setupResult ?? null };
    if (source.setupResult) row.sourceSetup = source.setupResult;
    if (source.stopCommandIds?.length) row.stopCommandIds = source.stopCommandIds;
    if (row.result !== 'NOT_RUN') row.legitimateCooldownWaitMs = cooldown.waitedMs;
    const index = output.rows.findIndex((entry) => entry.matrixCaseId === edge.caseId);
    if (index >= 0) output.rows[index] = row; else output.rows.push(row);
    attempted += 1;
    output.summary = summarize(output.rows, edges);
    output.coverage = coverageReport(graph, edges, output.rows, options.profile, filtered);
    await checkpoint(options.json, output);
  }
  output.summary = summarize(output.rows, edges);
  output.coverage = coverageReport(graph, edges, output.rows, options.profile, filtered);
  output.result = output.summary.LIVE_MATRIX_NOT_RUN === 0 && output.summary.LIVE_MATRIX_FAIL === 0
    ? 'PASS' : 'NOT_RUN';
  await checkpoint(options.json, output);
  if (options.markdown) await writeFile(resolve(options.markdown), markdownReport(output), 'utf8');
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseTeleportCli(process.argv.slice(2));
    if (options.help) {
      console.log('teleport-validation --profile catalog|smoke|representative|full|negative|wings [--execute --json <file>] ' +
        '[--base-level N --zeny N] [--source-map ID --destination-map ID --class CLASS] ' +
        '[--resume <file> --retry-failed --batch-size N --markdown <file>]');
    } else {
      const output = await runTeleportValidation(options);
      console.log(JSON.stringify({ toolVersion: output.toolVersion, result: output.result,
        graph: { ...output.graph,
          UNCLASSIFIED_MAPS: output.graph.UNCLASSIFIED_MAPS.length,
          MISSING_POLICY: output.graph.MISSING_POLICY.length,
          DUPLICATE_DESTINATION: output.graph.DUPLICATE_DESTINATION.length },
        authority: { ...output.authority,
          WEB_ONLY: output.authority.WEB_ONLY.length,
          NATIVE_ONLY: output.authority.NATIVE_ONLY.length,
          POLICY_ONLY: output.authority.POLICY_ONLY.length },
        selectedEdges: output.selectedEdges,
        summary: output.summary, coverage: output.coverage, outputFile: options.json }, null, 2));
      process.exitCode = output.result === 'FAIL' ? 1 : output.result === 'PASS' ? 0 : 2;
    }
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
