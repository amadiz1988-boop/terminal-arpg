#!/usr/bin/env node
// TELEPORT_VALIDATION_SYSTEM_V1 (release line). Headless; catalog mode issues
// only reads plus the read-only Native admission probe. Live mutation requires
// --execute, the dedicated G8L-89 identity and a JSON checkpoint.
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ScenarioApi } from './player-scenario-runner.mjs';
import { TELEPORT_TOOL_VERSION, buildDestinationInventory, buildTeleportGraph, compareAdmission,
  nativeTownFlagMaps, SERVICE_HUB_MAP } from './lib/player-scenario/teleport-graph.mjs';
import { assertTeleportIdentity, executeTeleportEdge, pollCommand, readTeleportSnapshot,
  publicSnapshot } from './lib/player-scenario/teleport-scenarios.mjs';
import { selectSmoke30, selectUnknownMapCases, selectWingCases } from './lib/player-scenario/teleport-smoke-profile.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PROFILES = ['catalog', 'smoke', 'classes', 'representative', 'full', 'negative', 'wings', 'services'];
const TERMINAL_RESULTS = new Set(['PASS', 'EXPECTED_REJECT']);
const CLASS_PAIRS = [['TOWN', 'TOWN'], ['TOWN', 'FIELD'], ['FIELD', 'TOWN'], ['TOWN', 'DUNGEON'],
  ['DUNGEON', 'TOWN'], ['FIELD', 'FIELD'], ['FIELD', 'DUNGEON'], ['DUNGEON', 'FIELD'],
  ['DUNGEON', 'DUNGEON'], ['HUB', 'TOWN'], ['HUB', 'FIELD'], ['HUB', 'DUNGEON'], ['TOWN', 'SERVICE'],
  ['FIELD', 'SERVICE'], ['DUNGEON', 'SERVICE'], ['SERVICE', 'SERVICE'], ['SERVICE', 'TOWN'],
  ['SERVICE', 'FIELD'], ['SERVICE', 'DUNGEON']];

export function parseTeleportCli(argv) {
  const options = { profile: 'catalog', execute: false, origin: 'http://127.0.0.1:8788',
    credentials: '.local/ro-stack/ci824-teleport-credentials.json', json: null, markdown: null,
    resume: null, retryFailed: false, batchSize: 50, batchIndex: null, batchCount: null,
    sourceMap: null, destinationMap: null, mapClass: null, timeoutMs: 180000,
    accelerateCooldown: false, prepareLevel: null, prepareZeny: null, prepareWings: false,
    prepareSavePoint: false, includeNativeInventory: false, perClass: 2, help: false };
  const values = { '--profile': 'profile', '--origin': 'origin', '--credentials': 'credentials',
    '--json': 'json', '--markdown': 'markdown', '--resume': 'resume', '--batch-size': 'batchSize',
    '--batch-index': 'batchIndex', '--batch-count': 'batchCount', '--source-map': 'sourceMap',
    '--destination-map': 'destinationMap', '--class': 'mapClass', '--timeout': 'timeoutMs',
    '--prepare-level': 'prepareLevel', '--prepare-zeny': 'prepareZeny', '--per-class': 'perClass' };
  const flags = { '--execute': 'execute', '--retry-failed': 'retryFailed',
    '--accelerate-cooldown': 'accelerateCooldown', '--prepare-wings': 'prepareWings',
    '--prepare-save-point': 'prepareSavePoint', '--include-native-inventory': 'includeNativeInventory',
    '--help': 'help' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') { options.execute = false; continue; }
    if (arg in flags) { options[flags[arg]] = true; continue; }
    if (!(arg in values) || argv[i + 1] === undefined || argv[i + 1].startsWith('--'))
      throw new Error(`INVALID_OPTION:${arg}`);
    options[values[arg]] = argv[++i];
  }
  for (const key of ['batchSize', 'batchIndex', 'batchCount', 'timeoutMs', 'prepareLevel', 'prepareZeny', 'perClass'])
    if (options[key] !== null) options[key] = Number(options[key]);
  if (!PROFILES.includes(options.profile)) throw new Error('INVALID_PROFILE');
  if (options.execute && options.profile !== 'catalog' && !options.json) throw new Error('LIVE_JSON_CHECKPOINT_REQUIRED');
  if (!Number.isSafeInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 10000)
    throw new Error('INVALID_BATCH_SIZE');
  if ((options.batchIndex === null) !== (options.batchCount === null) ||
      (options.batchCount !== null && (!Number.isSafeInteger(options.batchCount) || options.batchCount < 1 ||
        !Number.isSafeInteger(options.batchIndex) || options.batchIndex < 1 || options.batchIndex > options.batchCount)))
    throw new Error('INVALID_BATCH_SLICE');
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 180000)
    throw new Error('INVALID_TIMEOUT');
  if ((options.prepareLevel !== null || options.prepareZeny !== null || options.prepareWings ||
      options.prepareSavePoint || options.accelerateCooldown) && !options.execute)
    throw new Error('FIXTURE_REQUIRES_EXECUTE');
  return options;
}

export async function loadIdentity(path) {
  const credentials = JSON.parse(await readFile(resolve(ROOT, path), 'utf8'));
  const accountId = Number(credentials.accountId), charId = Number(credentials.charId);
  if (credentials.username !== 'jobtest_ci824_teleport' || credentials.characterName !== 'CI824_TELEPORT_TEST' ||
      !Number.isSafeInteger(accountId) || !Number.isSafeInteger(charId))
    throw new Error('DEDICATED_TELEPORT_IDENTITY_REQUIRED');
  if (charId === 150105 || accountId === 2000163) throw new Error('TEST_PLAYER_150105_FORBIDDEN');
  return { accountId, charId, characterName: credentials.characterName, username: credentials.username };
}

function representativeEdges(edges, perClass) {
  const chosen = new Map();
  for (const [from, to] of CLASS_PAIRS) {
    const candidates = edges.filter((edge) => edge.sourceClass === from && edge.destinationClass === to &&
      edge.expected === 'CONFIRMED').sort((a, b) => (a.expectedFee ?? 0) - (b.expectedFee ?? 0) ||
      a.caseId.localeCompare(b.caseId));
    for (const edge of candidates.slice(0, perClass)) chosen.set(edge.caseId, edge);
  }
  return [...chosen.values()];
}

export function selectEdges(graph, options) {
  let edges = options.profile === 'smoke' ? selectSmoke30(graph)
    : options.profile === 'wings' ? selectWingCases(graph)
      : options.profile === 'classes' ? representativeEdges(graph.edges, 1)
        : options.profile === 'representative' ? representativeEdges(graph.edges, options.perClass ?? 2)
          : options.profile === 'full' ? graph.edges.filter((edge) => edge.expected === 'CONFIRMED')
            : options.profile === 'services' ? graph.edges.filter((edge) => edge.expected === 'CONFIRMED' &&
              (edge.destinationClass === 'SERVICE' || edge.sourceClass === 'SERVICE'))
              : options.profile === 'negative' ? [...graph.edges.filter((edge) => edge.expected === 'EXPECTED_REJECT' &&
                ['ALREADY_ON_TARGET_MAP', 'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY'].includes(edge.reason)),
              ...selectUnknownMapCases(graph)] : graph.edges;
  if (options.sourceMap) edges = edges.filter((edge) => edge.sourceMap === options.sourceMap || edge.sourceKey === options.sourceMap);
  if (options.destinationMap) edges = edges.filter((edge) => edge.destinationMap === options.destinationMap ||
    edge.destinationKey === options.destinationMap);
  if (options.mapClass) edges = edges.filter((edge) => [edge.sourceClass, edge.destinationClass]
    .some((value) => String(value).toLowerCase() === options.mapClass.toLowerCase()));
  if (options.batchCount)
    edges = edges.filter((_, index) => index % options.batchCount === options.batchIndex - 1);
  return edges;
}

async function checkpoint(path, data) {
  if (!path) return;
  const target = resolve(path);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2), 'utf8');
  await rename(temp, target);
}

function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

export function summarize(rows, edges) {
  const byCase = new Map(rows.map((row) => [row.matrixCaseId, row]));
  const selected = edges.map((edge) => byCase.get(edge.caseId)).filter(Boolean);
  const count = (result) => selected.filter((row) => row.result === result).length;
  const totals = selected.map((row) => row.timings?.totalMs ?? row.durationMs);
  return { SELECTED_EDGES: edges.length, LIVE_MATRIX_EXECUTED: selected.length,
    LIVE_MATRIX_PASS: count('PASS'), LIVE_MATRIX_EXPECTED_REJECT: count('EXPECTED_REJECT'),
    LIVE_MATRIX_FAIL: count('FAIL'),
    LIVE_MATRIX_NOT_RUN: edges.length - count('PASS') - count('EXPECTED_REJECT') - count('FAIL'),
    FAILED_CASES: selected.filter((row) => row.result === 'FAIL').map((row) => row.matrixCaseId),
    FIRST_BROKEN_TRANSITIONS: [...new Set(selected.filter((row) => row.result !== 'PASS' &&
      row.result !== 'EXPECTED_REJECT').map((row) => row.firstBrokenTransition).filter(Boolean))],
    P50: percentile(totals, 50), P95: percentile(totals, 95), P99: percentile(totals, 99),
    STAGE_P50: Object.fromEntries(['requestToAcceptedMs', 'acceptedToNativeMs', 'nativeToArrivalMs']
      .map((key) => [key, percentile(selected.map((row) => row.timings?.[key]), 50)])),
    TEST_ACCELERATION_USED: selected.some((row) => row.acceleration?.length) ? 'COOLDOWN_RESET' : 'NO' };
}

function validResumeEvidence(row) {
  if (row.result === 'PASS')
    return Boolean(row.commandId && row.terminal?.status === 'CONFIRMED' && row.receipt?.commandId === row.commandId &&
      row.post && row.pre);
  if (row.result === 'EXPECTED_REJECT')
    return row.pre?.map === row.post?.map && row.pre?.zeny === row.post?.zeny &&
      row.pre?.x === row.post?.x && row.pre?.y === row.post?.y;
  return true;
}

function createAdminFixture(origin) {
  const token = process.env.RO_LOCAL_ADMIN_TOKEN;
  async function call(path, init = {}) {
    if (!token) throw new Error('LOCAL_ADMIN_TOKEN_REQUIRED');
    const response = await fetch(`${origin}${path}`, { ...init, headers: { 'content-type': 'application/json',
      'x-ro-local-admin-token': token, host: new URL(origin).host } });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok, body };
  }
  return async function apply(profile, targetValue) {
    const requestId = randomUUID();
    const submit = await call('/api/admin/test-fixture/teleport', { method: 'POST',
      body: JSON.stringify({ profile, requestId, ...(targetValue === undefined ? {} : { targetValue }) }) });
    if (submit.status !== 202) return { profile, state: 'DENIED', reason: submit.body?.error ?? submit.status };
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(500);
      const result = await call(`/api/admin/test-fixture/teleport/${requestId}`);
      if (['CONFIRMED', 'REJECTED', 'FAILED'].includes(result.body?.state))
        return { profile, targetValue, requestId, ...result.body };
    }
    return { profile, targetValue, requestId, state: 'TIMEOUT' };
  };
}

async function readAdmissionProjection(api, charId, includeNativeInventory, timeoutMs) {
  const response = await api.request('/api/world-map-admission', { method: 'POST',
    body: JSON.stringify({ includeNativeInventory }) });
  const commandId = response.body?.command?.commandId;
  if (!response.ok || !commandId) return { projection: null, reason: response.body?.error ?? `HTTP_${response.status}` };
  const command = await pollCommand(api, charId, commandId, timeoutMs);
  if (command.status !== 'CONFIRMED' || !command.receipt)
    return { projection: null, reason: command.reasonCode ?? command.status, commandId };
  return { projection: command.receipt, commandId, entryCount: response.body.entryCount };
}

async function stopToIdle(api, charId, timeoutMs) {
  const snapshot = await readTeleportSnapshot(api, charId);
  if (snapshot.mode === 'PERSISTENT_IDLE' && !snapshot.farmRunning) return { result: 'PASS' };
  const response = await api.request('/api/automation', { method: 'POST', body: JSON.stringify({ action: 'stop' }) });
  const id = response.body?.command?.commandId ?? response.body?.commandId;
  if (id) await pollCommand(api, charId, id, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const after = await readTeleportSnapshot(api, charId);
    if (after.mode === 'PERSISTENT_IDLE' && !after.farmRunning) return { result: 'PASS', commandId: id ?? null };
    await sleep(700);
  }
  return { result: 'NOT_RUN', reason: 'STOP_TO_IDLE_TIMEOUT' };
}

async function readyCooldown(api, charId, destinationKey, graph, options, fixture, acceleration) {
  const deadline = Date.now() + options.timeoutMs;
  while (Date.now() < deadline) {
    const snapshot = await readTeleportSnapshot(api, charId);
    const destination = graph.inventory.find((row) => row.key === destinationKey);
    const rows = destination?.kind === 'town' ? snapshot.availability?.towns : snapshot.availability?.maps;
    const listed = rows?.find((row) => row.map === destination?.mapId);
    if (!listed || listed.buttonState !== 'WORLD_MAP_TELEPORT_COOLDOWN') return { result: 'PASS' };
    if (options.accelerateCooldown) {
      const result = await fixture('TELEPORT_COOLDOWN_RESET_V1');
      acceleration.push({ profile: 'TELEPORT_COOLDOWN_RESET_V1', state: result.state, requestId: result.requestId });
      if (result.state !== 'CONFIRMED') return { result: 'NOT_RUN', reason: `COOLDOWN_RESET_${result.state}` };
      continue;
    }
    await sleep(Math.min(1000, Math.max(250, snapshot.cooldownAvailableAt * 1000 - Date.now() + 200)));
  }
  return { result: 'NOT_RUN', reason: 'LEGITIMATE_COOLDOWN_WAIT_TIMEOUT' };
}

async function prepareSource(api, edge, graph, options, fixture, acceleration) {
  const charId = options.identity.charId;
  const snapshot = await readTeleportSnapshot(api, charId);
  const source = graph.inventory.find((row) => row.key === edge.sourceKey);
  if (!source) return { result: 'NOT_RUN', reason: 'SOURCE_NOT_IN_WEB_LIST' };
  const physical = source.kind === 'service' || source.kind === 'hub' ? SERVICE_HUB_MAP : source.mapId;
  const wantMode = edge.sourceMode ?? 'PERSISTENT_IDLE';
  const needsServiceContext = source.kind === 'service' && edge.destinationKind !== 'service';
  if (snapshot.map === physical && !needsServiceContext) {
    if (wantMode === 'AUTO_FARM') return snapshot.mode === 'AUTO_FARM' ? { result: 'PASS' }
      : { result: 'NOT_RUN', reason: 'ACTIVE_FARM_SOURCE_REQUIRED' };
    return stopToIdle(api, charId, options.timeoutMs);
  }
  const idle = await stopToIdle(api, charId, options.timeoutMs);
  if (idle.result !== 'PASS') return idle;
  const setupDestination = source.kind === 'service' ? source.key
    : source.kind === 'hub' ? 'service:KAFRA' : source.key;
  const setupTarget = graph.inventory.find((row) => row.key === setupDestination);
  const current = graph.inventory.find((row) => row.kind !== 'service' && row.kind !== 'hub' &&
    row.mapId === snapshot.map) ?? { key: snapshot.map, mapId: snapshot.map, kind: 'other', mapClass: 'OTHER' };
  const setupEdge = graph.edges.find((edge) => edge.sourceKey === current.key && edge.destinationKey === setupDestination) ??
    { caseId: `SETUP:${snapshot.map}>${setupDestination}`, sourceKey: current.key, sourceMap: snapshot.map,
      sourceClass: current.mapClass, destinationKey: setupDestination, destinationMap: setupTarget.mapId,
      destinationKind: setupTarget.kind, destinationClass: setupTarget.mapClass,
      serviceKind: setupTarget.serviceKind ?? null, sourceMode: 'PERSISTENT_IDLE',
      action: setupTarget.kind === 'service' ? 'service_enter' : setupTarget.kind === 'town' ? 'world-map-teleport' : 'grind-target',
      expected: 'CONFIRMED', expectedFee: null, expectedCooldownSeconds: null };
  if (setupEdge.expected !== 'CONFIRMED' && setupEdge.reason !== 'ALREADY_ON_TARGET_MAP')
    return { result: 'NOT_RUN', reason: `SOURCE_SETUP_${setupEdge.reason}` };
  if (setupEdge.action !== 'service_enter') {
    const cooldown = await readyCooldown(api, charId, setupDestination, graph, options, fixture, acceleration);
    if (cooldown.result !== 'PASS') return cooldown;
  }
  const setup = await executeTeleportEdge(api, { ...setupEdge, sourceMap: snapshot.map,
    sourceMode: 'PERSISTENT_IDLE', expected: 'CONFIRMED' }, { charId, timeoutMs: options.timeoutMs });
  if (setup.result !== 'PASS') return { result: 'NOT_RUN', reason: `SOURCE_SETUP_${setup.firstBrokenTransition}:${setup.reason}`, setup };
  if (wantMode === 'AUTO_FARM') return { result: 'PASS', setup };
  const stopped = await stopToIdle(api, charId, options.timeoutMs);
  return stopped.result === 'PASS' ? { result: 'PASS', setup } : stopped;
}

function coverageReport(graph, edges, rows, options, contract) {
  const byCase = new Map(rows.map((row) => [row.matrixCaseId, row]));
  const group = (predicate) => {
    const selected = edges.filter(predicate);
    if (!selected.length) return 'NOT_RUN';
    const observed = selected.map((edge) => byCase.get(edge.caseId));
    if (observed.some((row) => row?.result === 'FAIL')) return 'FAIL';
    if (observed.every((row) => TERMINAL_RESULTS.has(row?.result))) return 'PASS';
    return 'NOT_RUN';
  };
  const route = (from, to) => group((edge) => edge.sourceClass === from && edge.destinationClass === to &&
    edge.expected === 'CONFIRMED');
  const filtered = Boolean(options.sourceMap || options.destinationMap || options.mapClass || options.batchCount);
  const contractPass = contract.CONFLICT.length === 0 && contract.MISSING.length === 0 &&
    contract.DUPLICATE.length === 0 && contract.UNCLASSIFIED.length === 0 &&
    graph.summary.DUPLICATE_DESTINATION.length === 0 && graph.summary.MISSING_POLICY.length === 0;
  return { TELEPORT_TOOL_VERSION, DESTINATION_COUNT: graph.summary.TOTAL_DESTINATIONS,
    MAP_CLASSES: Object.fromEntries(['TOWN', 'FIELD', 'DUNGEON', 'HUB', 'SERVICE', 'OTHER']
      .map((mapClass) => [mapClass, graph.inventory.filter((row) => row.mapClass === mapClass).length])),
    GRAPH_EDGES: graph.summary.TOTAL_EDGES, LEGAL_EDGES: graph.summary.LEGAL_EDGES,
    REJECT_EDGES: graph.summary.REJECT_EDGES,
    CONTRACT_MATRIX: contractPass ? 'PASS' : 'FAIL',
    WEB_ONLY: contract.WEB_ONLY.length, NATIVE_ONLY: contract.NATIVE_ONLY.length,
    POLICY_ONLY: contract.POLICY_ONLY.length, MISSING: contract.MISSING.length,
    DUPLICATE: contract.DUPLICATE.length, UNCLASSIFIED: contract.UNCLASSIFIED.length,
    CONFLICT: contract.CONFLICT.length,
    SMOKE_30: options.profile === 'smoke' && !filtered ? group(() => true) : 'NOT_RUN',
    CLASS_COVERAGE: options.profile === 'classes' && !filtered ? group(() => true) : 'NOT_RUN',
    FULL_LIVE_MATRIX: options.profile === 'full' && !filtered && edges.length === graph.summary.LEGAL_EDGES
      ? group(() => true) : 'NOT_RUN',
    TOWN_TO_FIELD: route('TOWN', 'FIELD'), FIELD_TO_TOWN: route('FIELD', 'TOWN'),
    FIELD_TO_FIELD: route('FIELD', 'FIELD'), FIELD_TO_DUNGEON: route('FIELD', 'DUNGEON'),
    DUNGEON_TO_FIELD: route('DUNGEON', 'FIELD'), DUNGEON_TO_DUNGEON: route('DUNGEON', 'DUNGEON'),
    HUB_TO_WORLD: group((edge) => edge.sourceClass === 'HUB' && ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.destinationClass)),
    WORLD_TO_HUB: group((edge) => ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.sourceClass) && edge.destinationClass === 'SERVICE'),
    SERVICE_ENTRY: group((edge) => edge.action === 'service_enter' && edge.sourceClass !== 'SERVICE'),
    SERVICE_SWITCH_IN_HUB: group((edge) => edge.sourceClass === 'SERVICE' && edge.destinationClass === 'SERVICE'),
    SERVICE_RETURN: group((edge) => edge.sourceClass === 'SERVICE' && ['TOWN', 'FIELD', 'DUNGEON'].includes(edge.destinationClass)),
    LEVEL_GATE: group((edge) => edge.reason === 'LEVEL_TOO_LOW'),
    ZENY_GATE: group((edge) => edge.reason === 'INSUFFICIENT_ZENY'),
    COOLDOWN_SERVER: group((edge) => edge.reason === 'WORLD_MAP_TELEPORT_COOLDOWN'),
    FLY_WING: group((edge) => edge.action === 'use-fly-wing'),
    BUTTERFLY_WING: group((edge) => edge.action === 'use-butterfly-wing'),
    ANIMATION_REQUIRED_CASES: edges.filter((edge) => edge.animation === 'REQUIRED').length,
    ANIMATION_SUPPRESSED_CASES: edges.filter((edge) => edge.animation === 'SUPPRESSED').length,
    TRACE_CORRELATION: rows.some((row) => row.traceCorrelation === 'COMMAND') ? 'COMMAND_ECHO' : 'PARTIAL',
  };
}

function markdownReport(output) {
  const lines = [`# ${TELEPORT_TOOL_VERSION}`, '', `Profile: ${output.profile}`,
    `Identity: account ${output.identity?.accountId} character ${output.identity?.charId}`, '',
    '| Coverage | Result |', '| --- | --- |'];
  for (const [key, value] of Object.entries({ ...output.coverage, ...output.summary }))
    lines.push(`| ${key} | ${typeof value === 'object' ? JSON.stringify(value) : value} |`);
  lines.push('', '| Case | Result | First broken transition | Reason | Command |', '| --- | --- | --- | --- | --- |');
  for (const row of output.rows)
    lines.push(`| ${row.matrixCaseId} | ${row.result} | ${row.firstBrokenTransition ?? ''} | ` +
      `${String(row.reason ?? '').replace(/\|/g, '\\|')} | ${row.commandId ?? ''} |`);
  return lines.join('\n') + '\n';
}

export async function runTeleportValidation(options, dependencies = {}) {
  const identity = dependencies.identity ?? await loadIdentity(options.credentials);
  options.identity = identity;
  const api = dependencies.api ?? new ScenarioApi({ ...options, charId: identity.charId,
    username: identity.username, supportSession: false }, `teleport-${Date.now()}`);
  const asserted = await assertTeleportIdentity(api, identity);
  const fixture = dependencies.fixture ?? createAdminFixture(options.origin);
  const preparation = [];
  if (options.execute) {
    if (options.prepareLevel !== null) preparation.push(await fixture('TELEPORT_BASE_LEVEL_V1', options.prepareLevel));
    if (options.prepareZeny !== null) preparation.push(await fixture('TELEPORT_ZENY_V1', options.prepareZeny));
    if (options.prepareWings) preparation.push(await fixture('TELEPORT_WINGS_V1'));
    if (options.prepareSavePoint) preparation.push(await fixture('TELEPORT_SAVE_POINT_V1'));
    if (preparation.some((entry) => entry.state !== 'CONFIRMED'))
      throw new Error(`FIXTURE_FAILED:${JSON.stringify(preparation.map((entry) => [entry.profile, entry.state, entry.reason]))}`);
  }
  const current = await readTeleportSnapshot(api, identity.charId);
  const admission = dependencies.projection !== undefined ? { projection: dependencies.projection }
    : await readAdmissionProjection(api, identity.charId, options.includeNativeInventory, options.timeoutMs);
  const inventory = buildDestinationInventory(current.availability);
  const graph = buildTeleportGraph(inventory, { baseLevel: current.baseLevel, zeny: current.zeny,
    availableAt: 0, nowSeconds: 0 }, nativeTownFlagMaps(admission.projection));
  const contract = compareAdmission(inventory, admission.projection);
  const edges = selectEdges(graph, options);
  const selectionHash = createHash('sha256').update(JSON.stringify(edges.map((edge) => edge.caseId))).digest('hex');
  const output = { toolVersion: TELEPORT_TOOL_VERSION, profile: options.profile, executed: options.execute,
    generatedAt: new Date().toISOString(), identity: { accountId: identity.accountId, charId: identity.charId,
      characterName: identity.characterName }, player: { baseLevel: current.baseLevel, zeny: current.zeny },
    preparation, admissionCommandId: admission.commandId ?? null, admissionReason: admission.reason ?? null,
    graph: graph.summary, townFlagMaps: graph.townFlagMaps, contract, selectionHash,
    selectedEdges: edges.length, rows: [] };
  if (options.resume) {
    const old = JSON.parse(await readFile(resolve(options.resume), 'utf8'));
    if (old.toolVersion !== TELEPORT_TOOL_VERSION || old.profile !== options.profile ||
        old.identity?.charId !== identity.charId || old.selectionHash !== selectionHash)
      throw new Error('RESUME_IDENTITY_OR_SELECTION_MISMATCH');
    if (!Array.isArray(old.rows) || old.rows.some((row) => !validResumeEvidence(row)))
      throw new Error('RESUME_EVIDENCE_INVALID');
    output.rows = old.rows;
  }
  output.summary = summarize(output.rows, edges);
  output.coverage = coverageReport(graph, edges, output.rows, options, contract);
  if (options.profile === 'catalog' || !options.execute) {
    output.result = output.coverage.CONTRACT_MATRIX;
    if (options.json) await checkpoint(options.json, { ...output, inventory, edges });
    if (options.markdown) await writeFile(resolve(options.markdown), markdownReport(output), 'utf8');
    return output;
  }
  let attempted = 0;
  for (const edge of edges) {
    const prior = output.rows.find((row) => row.matrixCaseId === edge.caseId);
    if (prior && TERMINAL_RESULTS.has(prior.result)) continue;
    if (prior?.result === 'FAIL' && !options.retryFailed && !prior.safeRetry) continue;
    if (attempted >= options.batchSize) break;
    attempted += 1;
    api.traceId = `g8l89-${edge.caseId.replace(/[^a-z0-9]+/gi, '-').slice(0, 48)}-${Date.now()}`;
    const acceleration = [];
    let row;
    if (edge.expected === 'NOT_RUN' || !edge.action) {
      row = { matrixCaseId: edge.caseId, result: 'NOT_RUN', firstBrokenTransition: 'CATALOG', reason: edge.reason };
    } else {
      const source = await prepareSource(api, edge, graph, options, fixture, acceleration);
      if (source.result !== 'PASS') {
        row = { matrixCaseId: edge.caseId, result: 'NOT_RUN', firstBrokenTransition: 'FIXTURE',
          reason: source.reason, setup: source.setup ?? null };
      } else {
        let ready = { result: 'PASS' };
        if (edge.expected === 'CONFIRMED' && ['world-map-teleport', 'grind-target'].includes(edge.action))
          ready = await readyCooldown(api, identity.charId, edge.destinationKey, graph, options, fixture, acceleration);
        if (edge.requiresActiveCooldown) {
          const snapshot = await readTeleportSnapshot(api, identity.charId);
          if (!(snapshot.cooldownAvailableAt * 1000 > Date.now() + 2000))
            ready = { result: 'NOT_RUN', reason: 'ACTIVE_COOLDOWN_REQUIRED' };
        }
        row = ready.result === 'PASS'
          ? await executeTeleportEdge(api, edge, { charId: identity.charId, timeoutMs: options.timeoutMs })
          : { matrixCaseId: edge.caseId, result: 'NOT_RUN', firstBrokenTransition: 'COOLDOWN', reason: ready.reason };
        if (source.setup) row.sourceSetupCommandId = source.setup.commandId ?? null;
      }
    }
    row.acceleration = acceleration;
    const index = output.rows.findIndex((entry) => entry.matrixCaseId === edge.caseId);
    if (index >= 0) output.rows[index] = row; else output.rows.push(row);
    output.summary = summarize(output.rows, edges);
    output.coverage = coverageReport(graph, edges, output.rows, options, contract);
    await checkpoint(options.json, output);
  }
  output.summary = summarize(output.rows, edges);
  output.coverage = coverageReport(graph, edges, output.rows, options, contract);
  output.result = output.summary.LIVE_MATRIX_FAIL > 0 ? 'FAIL'
    : output.summary.LIVE_MATRIX_NOT_RUN === 0 ? 'PASS' : 'INCOMPLETE';
  output.final = publicSnapshot(await readTeleportSnapshot(api, identity.charId));
  await checkpoint(options.json, output);
  if (options.markdown) await writeFile(resolve(options.markdown), markdownReport(output), 'utf8');
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseTeleportCli(process.argv.slice(2));
    if (options.help) {
      console.log('teleport-validation --profile catalog|smoke|classes|representative|full|negative|wings|services ' +
        '[--execute --json <file>] [--resume <file> --retry-failed --batch-size N --batch-index I --batch-count M] ' +
        '[--source-map ID --destination-map ID --class CLASS] [--accelerate-cooldown] ' +
        '[--prepare-level N --prepare-zeny N --prepare-wings --prepare-save-point] [--include-native-inventory]');
    } else {
      const output = await runTeleportValidation(options);
      console.log(JSON.stringify({ toolVersion: output.toolVersion, result: output.result, identity: output.identity,
        player: output.player, graph: { ...output.graph, UNCLASSIFIED_MAPS: output.graph.UNCLASSIFIED_MAPS.length,
          MISSING_POLICY: output.graph.MISSING_POLICY.length, DUPLICATE_DESTINATION: output.graph.DUPLICATE_DESTINATION.length },
        contract: Object.fromEntries(Object.entries(output.contract).map(([key, value]) => [key, value.length])),
        conflicts: output.contract.CONFLICT.slice(0, 20), summary: output.summary, coverage: output.coverage,
        outputFile: options.json }, null, 2));
      process.exitCode = output.result === 'PASS' ? 0 : output.result === 'FAIL' ? 1 : 2;
    }
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
