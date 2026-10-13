#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverPlayerActions, coverageReport, generateDefinitions } from './lib/test-tooling/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter, liveReadOnlyAdapter } from './lib/test-tooling/protocol-check.mjs';
import { readNativeReference, fixtureCommands } from './lib/test-tooling/native-reference.mjs';
import { createAccountLeases, FilePool, MemoryPool, memoryFixtureAdapter, activeTestLease } from './lib/test-tooling/account-pool.mjs';
import { productionWriteGate, sqlFixtureAdapter } from './lib/test-tooling/sql-fixture.mjs';
import { latencyReport, latencyTrend, plainSummary } from './lib/test-tooling/latency.mjs';
import { productionSafety, PRODUCTION_ROOT } from './lib/test-tooling/production-safety.mjs';
import { commonActionDefinitions } from './lib/test-tooling/common-actions.mjs';
import { serviceActionDefinitions } from './lib/test-tooling/service-actions.mjs';
import { priorityGate } from './lib/test-tooling/priority-gate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runRoot = path.resolve(root, '../gb-184-run');
const parse = args => {
  const options = {};
  const flags = new Set(['execute', 'production', 'help']);
  const values = new Set(['mode', 'definitions', 'output', 'native-root', 'pool', 'owner', 'role',
    'scenario', 'database', 'operation', 'lease', 'origin', 'timeout', 'char', 'samples', 'thresholds', 'previous',
    'current', 'summary-output', 'deployed-sha', 'ratio', 'absolute-ms', 'chrome', 'sample-ms']);
  for (let index = 0; index < args.length; index++) {
    const key = args[index].replace(/^--/, '');
    if (flags.has(key)) options[key] = true;
    else if (values.has(key) && args[index + 1] && !args[index + 1].startsWith('--')) options[key] = args[++index];
    else throw new Error(`INVALID_OPTION:${args[index]}`);
  }
  return options;
};
const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const emit = async (data, output) => {
  const text = JSON.stringify(data, null, 2) + '\n';
  if (output) await writeFile(path.resolve(output), text, { mode: 0o600 });
  console.log(JSON.stringify(data));
};

export function defaultProtocolDefinitions(inventory) {
  const definitions = [];
  const id = '12345678-1234-4123-8123-123456789012';
  const stateDeclarations = ['normalizeGameEntryState', 'applyGameEntryLeanState', 'mergeDashboardState',
    'mergeProjectedDerived', 'mergePartialCharacter', 'stateDomainIsFresh', 'mergeDomainRevisions',
    'reportInvalidCharacterStatPayload', 'finiteNumber', 'characterBaseStatKeys', 'liveFieldsByStateDomain',
    'stateDomainForLiveField', 'applyCombatStreamState', 'agentOwnsCharacter', 'characterCommandMeta'];
  const stateBindings = () => ({ lastState: { character: { charId: 1 }, derived: { domainRevisions: { inventory: 10 } } },
    controllerState: null, sessionStartedAt: 0, sessionEndedAt: null, currentRunning: false,
    lastInvalidCharacterStatSignature: '',
    noops: ['renderMinimap', 'setCharacterHeader', 'setMusicContext'], fixedReturns: { 'crypto.randomUUID': id },
    selectors: { '#status': {}, '#start': {}, '#stop': {}, '#automationNotice': {}, '#game': { dataset: {} } } });
  const stateAfter = extra => ({ account: { accountId: 1 }, character: { charId: 1, str: 2, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0 },
    derived: { str: 2, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0, skills: [{ id: 1, level: 2 }], domainRevisions: { inventory: 11, stat: 11 } },
    inventory: [{ itemId: 501, inventoryIndex: 2, inventoryGeneration: 8, amount: 1 }], ...extra });
  const mutation = (action, name, body, bindings = {}, extra = {}) => {
    const readback = stateAfter(extra), receipt = { commandId: id, resultingRevision: 11, outcome: 'CONFIRMED' };
    return { actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name,
      bindings: { ...stateBindings(), ...bindings }, declarations: stateDeclarations,
      expectedRequest: { url: action.endpoint, method: 'POST', body },
      expectedResponse: { accepted: true, commandId: id }, httpStatus: 202,
      terminal: { commandId: id, beforeRevision: 10, receiptRequired: true, receipt, readback },
      commandResult: { commandId: id, status: 'CONFIRMED', resultingRevision: 11, receipt },
      updateFrom: 'readback', updateFunction: 'applyGameEntryLeanState', updateArguments: 'normalizeGameEntryState(__response)',
      stateChecks: [{ expression: 'lastState.inventory[0].inventoryGeneration', equals: 8 },
        { expression: 'lastState.derived.domainRevisions.inventory', equals: 11 }] };
  };
  for (const action of inventory.actions) {
    if (action.kind === 'request' && action.owner === 'pollLivePosition') {
      const response = { available: true, map: 'prontera', x: 12, y: 34, updatedAt: 1000 };
      definitions.push({ actionId: action.id, sourceHash: action.sourceHash, status: 'READY',
        name: '小地圖位置來源閉環', bindings: { id: 1, minimapLive: null,
          lastState: { character: { charId: 1 }, derived: {} }, noops: ['renderMinimap'] },
        declarations: ['positionSampleUnchanged', 'applyLivePosition'], updateFunction: 'applyLivePosition',
        expectedRequest: { url: '/api/live-position?characterId=1', method: 'GET', body: null },
        expectedResponse: response, stateChecks: [{ expression: 'lastState.derived.playerX', equals: 12 },
          { expression: 'lastState.derived.playerY', equals: 34 }, { expression: 'lastState.derived.updatedAt', equals: 1000 }] });
    }
    if (action.kind === 'incoming' && action.event === 'ready') definitions.push({
      actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name: 'SSE ready 來源閉環',
      event: 'ready', expectedEvent: { cursor: 12, combatRevision: 7 }, bindings: {
        source: 'fixture', combatStream: 'fixture', combatStreamActive: false, combatStreamFailures: 0,
        eventCursor: 0, combatStreamRevision: 0, eventTimer: null, noops: ['clearTimeout'],
        selectors: { '#logLatency': { textContent: '' } } },
      stateChecks: [{ expression: 'eventCursor', equals: 12 }, { expression: 'combatStreamActive', equals: true }] });
    if (action.kind === 'incoming' && action.event === 'combat_delta') definitions.push({
      actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name: 'SSE 戰鬥事件及權威 revision 投影',
      event: 'combat_delta', expectedEvent: { eventId: 'fixture-event-1', characterId: 1, fromCursor: 12,
        cursor: 13, combatRevision: 8, timestamp: 1000, lines: [], live: { hp: 600, domainRevisions: { combat: 11 } } },
      declarations: ['rememberCombatEventId', 'mergeCombatLive', 'renderEventDelta', 'mergeProjectedDerived',
        'stateDomainIsFresh', 'mergeDomainRevisions', 'characterBaseStatKeys', 'liveFieldsByStateDomain', 'stateDomainForLiveField'],
      bindings: { source: 'fixture', combatStream: 'fixture', combatStreamSeenIds: new Set(),
        combatStreamSnapshotCursor: 12, combatStreamRevision: 7, combatStreamLastEventId: '', eventCursor: 12,
        lastState: { character: { charId: 1 }, derived: { hp: 1000, domainRevisions: { combat: 10 } } },
        noops: ['setCharacterHeader', 'renderJobChange', 'renderTaskActionLog', 'renderMinimap'],
        selectors: { '#logLatency': { textContent: '' }, '#log': {} } },
      stateChecks: [{ expression: 'eventCursor', equals: 13 }, { expression: 'combatStreamRevision', equals: 8 },
        { expression: 'lastState.derived.hp', equals: 600 },
        { expression: 'lastState.derived.domainRevisions.combat', equals: 11 },
        { expression: 'combatStreamSeenIds.has("fixture-event-1")', equals: true }] });
    if (action.kind !== 'request') continue;
    if (action.owner === 'pollEvents') definitions.push({ actionId: action.id, sourceHash: action.sourceHash,
      status: 'READY', name: 'log 游標與事件更新', declarations: ['eventApiUrl', 'renderGameplayLogDelta'],
      bindings: { eventCursor: null, gameplayLogCursor: null, gameplayStatusKey: '', webViewerId: 'fixture',
        fixedReturns: { currentWebInterest: 'COMBAT_PAGE', currentWebViewMode: 'high', eventNode: { fixtureNode: true } },
        selectors: { '#log': { memoryChildren: true, childElementCount: 0, scrollHeight: 0 } } },
      expectedRequest: { url: '/api/events?viewer=fixture&interest=COMBAT_PAGE&view=high', method: 'GET', body: null },
      expectedResponse: { gameplayLog: { cursor: 'log-1', events: [{ id: 1, at: 1000, line: 'fixture-event' }] } },
      updateFunction: 'renderGameplayLogDelta', updateArguments: '__response.gameplayLog',
      stateChecks: [{ expression: 'gameplayLogCursor', equals: 'log-1' }, { expression: "$('#log').childElementCount", equals: 1 }] });
    if (action.endpoint === '/api/status-point') {
      const payload = { commandId: id, characterId: 1, stat: 'str', expectedRevision: 10 };
      const definition = mutation(action, '能力加點訊號及狀態投影', payload, { payload, latencyTrace: null });
      definition.stateChecks.push({ expression: 'lastState.derived.str', equals: 2 }); definitions.push(definition);
    }
    if (action.endpoint === '/api/skill-point') {
      const definition = mutation(action, '技能加點訊號及狀態投影', { skillId: 1, commandId: id, characterId: 1, expectedRevision: 10 }, { skillId: 1 });
      definition.stateChecks.push({ expression: 'lastState.derived.skills[0].level', equals: 2 }); definitions.push(definition);
    }
    if (action.endpoint === '/api/item-action') for (const operation of ['use', 'equip', 'unequip']) {
      const definition = mutation(action, `道具 ${operation} exact identity`, { action: operation, binId: 3,
        itemKey: 'fixture-item', inventoryIndex: 2, inventoryGeneration: 8, commandId: id, characterId: 1, expectedRevision: 10 },
      { action: operation, trackedIdentity: { binId: 3, itemKey: 'fixture-item', inventoryIndex: 2 },
        before: { inventoryGeneration: 8 }, identity: {}, experience: null },
      { inventory: [{ itemId: 501, inventoryIndex: 2, inventoryGeneration: 8,
        amount: operation === 'use' ? 1 : 2, equipped: operation === 'equip' }] });
      definition.stateChecks.push({ expression: 'lastState.inventory[0].equipped', equals: operation === 'equip' },
        { expression: 'lastState.inventory[0].amount', equals: operation === 'use' ? 1 : 2 });
      definitions.push(definition);
    }
    if (action.endpoint === '/api/social' && action.argumentSource?.join('').includes("action: 'chat'"))
      definitions.push(mutation(action, '聊天 command identity', { action: 'chat', channel: 'public', message: 'fixture', commandId: id },
        { channel: 'public', message: 'fixture', commandId: id }));
  }
  return [...definitions, ...commonActionDefinitions(inventory, { mutation, stateBindings, stateDeclarations, stateAfter }),
    ...serviceActionDefinitions(inventory)];
}

export async function protocolSource(inventory, action, definition, sourceRoot = root) {
  const files = definition.sourceFiles ?? ['ops/ro-stack/dashboard/app.js'];
  if (definition.sourceFiles && !files.includes(action.file)) throw new Error('CLIENT_ACTION_SOURCE_REQUIRED');
  if (files.some(file => !inventory.files.some(entry => entry.file === file))) throw new Error('UNDISCOVERED_CLIENT_SOURCE');
  return (await Promise.all(files.map(file => readFile(path.join(sourceRoot, file), 'utf8')))).join('\n');
}

export async function runTool(command, options = {}, dependencies = {}) {
  if (!['inventory', 'generate', 'protocol', 'latency', 'trend', 'summary', 'browser-last', 'native-reference', 'gm-plan', 'accounts', 'production-gate'].includes(command))
    throw new Error('Usage: test-tooling.mjs inventory|generate|protocol|latency|trend|summary|browser-last|native-reference|gm-plan|accounts|production-gate [--output <file>]');
  if (command === 'browser-last') {
    const { runBrowserLast } = await import('./lib/test-tooling/browser-last.mjs');
    const current = await readJson(options.current), lease = options.lease ? await readJson(options.lease) : null;
    return runBrowserLast({ protocol: current.protocol ?? current, latency: current.latency, lease,
      scenario: options.scenario ? await readJson(options.scenario) : null,
      origin: options.origin ?? 'http://127.0.0.1:8788', execute: options.execute ?? false,
      chrome: options.chrome, output: options.output ? path.dirname(path.resolve(options.output)) : null,
      verifyLease: async lease => {
        try { return activeTestLease(lease, await readJson(options.pool ?? path.join(runRoot, 'production-account-pool.json'))); }
        catch { return false; }
      },
      cookie: process.env.G8L_TEST_SESSION_COOKIE, sampleMs: Number(options['sample-ms'] ?? 5000) });
  }
  if (command === 'trend') {
    const current = await readJson(options.current), previous = await readJson(options.previous);
    return latencyTrend(current.latency ?? current, previous.latency ?? previous,
      { ratio: Number(options.ratio ?? 1.2), absoluteMs: Number(options['absolute-ms'] ?? 20) });
  }
  if (command === 'summary') {
    const current = await readJson(options.current);
    const previous = options.previous ? await readJson(options.previous) : null;
    const trend = previous ? latencyTrend(current.latency, previous.latency ?? previous) : null;
    const text = plainSummary(current.protocol ?? current, current.latency, trend);
    if (options['summary-output']) await writeFile(options['summary-output'], text, { mode: 0o600 });
    return { result: 'SUMMARY_WRITTEN', text };
  }
  if (command === 'production-gate') {
    return { result: 'PRODUCTION_GATE_READ_ONLY', ...(await productionWriteGate(
      'C:/Users/Administrator/ghost-island-production/ro-stack')) };
  }
  if (command === 'native-reference' || command === 'gm-plan') {
    const reference = await readNativeReference(options['native-root'] ?? process.env.RO_NATIVE_SOURCE_ROOT ??
      'C:/Users/Administrator/source/ghost-island-rathena');
    if (command === 'native-reference') return reference;
    return { result: 'DRY_RUN', commands: fixtureCommands(options.scenario ? await readJson(options.scenario) : {}, reference),
      execution: 'Use existing canonical test_fixture_atcommand transport; unavailable scopes remain BLOCKED' };
  }
  if (command === 'accounts') {
    const mode = options.mode ?? 'memory';
    const operation = options.operation ?? 'fixture';
    if (options.production && mode !== 'sql') throw new Error('PRODUCTION_SQL_MODE_REQUIRED');
    if (!['memory', 'sql'].includes(mode)) throw new Error('INVALID_ACCOUNT_MODE');
    const scenario = options.scenario ? await readJson(options.scenario) : {};
    if (mode === 'sql' && !options.execute) return { result: 'DRY_RUN', writes: 0,
      database: options.database, operation, scenario, production: Boolean(options.production),
      required: options.production ? '--execute; isolation/hash/finalize/lease; per-write CONTROL_LOG push' :
        '--execute; environment DB credentials; actual g8l_test_* database' };
    let db;
    const safety = options.production ? (dependencies.safety ?? productionSafety({ repoRoot: root, runRoot,
      nativeRoot: options['native-root'], owner: options.owner ?? 'G8L-184' })) : null;
    try {
      if (mode === 'sql') {
        if (!dependencies.db && (!process.env.G8L_TEST_DB_USER || !process.env.G8L_TEST_DB_PASSWORD || !process.env.G8L_TEST_PASSWORD))
          throw new Error('DB_AND_ACCOUNT_CREDENTIAL_ENV_REQUIRED');
        const mysql = await import('mysql2/promise');
        db = dependencies.db ?? await mysql.createConnection({ host: process.env.G8L_TEST_DB_HOST ?? '127.0.0.1',
          port: Number(process.env.G8L_TEST_DB_PORT ?? (options.production ? 3307 : 3306)), user: process.env.G8L_TEST_DB_USER,
          password: process.env.G8L_TEST_DB_PASSWORD, database: options.database });
      }
      const adapter = db ? sqlFixtureAdapter(db, { execute: true, isolatedDatabase: options.database,
        host: process.env.G8L_TEST_DB_HOST ?? '127.0.0.1', password: process.env.G8L_TEST_PASSWORD,
        production: Boolean(options.production), productionRoot: dependencies.productionRoot ?? PRODUCTION_ROOT,
        ...(safety ? { verifyProductionIsolation: safety.verifyProductionIsolation,
          beforeProductionWrite: safety.beforeProductionWrite, onWrite: safety.onWrite } : {}) }) : memoryFixtureAdapter();
      const pool = createAccountLeases({ adapter, store: dependencies.store ?? (db ?
        new FilePool(options.pool ?? (options.production ? path.join(runRoot, 'production-account-pool.json') :
          path.join(root, '.local/g8l184-account-pool.json'))) : new MemoryPool()) });
      const complete = result => ({ ...result, ...(safety?.result() ?? { productionWrites: 0 }) });
      if (operation === 'release') return complete(await pool.release(await readJson(options.lease)));
      if (operation === 'reclaim') return complete(await pool.reclaim());
      const request = { owner: options.owner ?? 'G8L-184', role: options.role ?? 'TEST_PLAYER', scenario };
      if (operation === 'acquire') return complete(await pool.acquire(request));
      if (operation !== 'fixture') throw new Error('INVALID_ACCOUNT_OPERATION');
      return complete(await pool.withFixture(request, async lease => ({ result: mode === 'memory' ? 'MEMORY_FIXTURE_PASS' : 'SQL_FIXTURE_PASS',
        accountId: lease.accountId, charId: lease.charId, role: lease.role, cleanup: 'PASS' })));
    } catch (error) {
      error.writeEvidence = safety?.result() ?? { productionWrites: 0 };
      throw error;
    } finally { await db?.end(); }
  }
  const inventory = await discoverPlayerActions(root);
  if (command === 'inventory') return inventory;
  if (command === 'generate') return { sourceDigest: inventory.sourceDigest, definitions: generateDefinitions(inventory) };
  const mode = options.mode ?? 'mock';
  if (!['mock', 'source', 'live'].includes(mode)) throw new Error('INVALID_PROTOCOL_MODE');
  if (mode === 'live' && !options.definitions) throw new Error('EXPLICIT_LIVE_READONLY_DEFINITIONS_REQUIRED');
  const supplied = options.definitions ? await readJson(options.definitions) : null;
  const definitions = supplied ? (supplied.definitions ?? supplied) : defaultProtocolDefinitions(inventory);
  const sources = new Map();
  const results = [];
  const samples = command === 'latency' ? Number(options.samples ?? 20) : 1;
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 100) throw new Error('INVALID_SAMPLE_COUNT');
  for (let sample = 0; sample < samples; sample++) for (const definition of definitions) {
    const action = inventory.actions.find(a => a.id === definition.actionId);
    if (!action) { results.push({ actionId: definition.actionId, result: 'UNCOVERED', reason: 'ACTION_REMOVED_OR_CHANGED' }); continue; }
    const sourceKey = JSON.stringify(definition.sourceFiles ?? ['ops/ro-stack/dashboard/app.js']);
    if (!sources.has(sourceKey)) sources.set(sourceKey, await protocolSource(inventory, action, definition));
    const sourceText = sources.get(sourceKey);
    const adapter = mode === 'live' ? liveReadOnlyAdapter(options.origin ?? 'http://127.0.0.1:8788',
      { cookie: process.env.G8L_TEST_SESSION_COOKIE }) : mockProtocolAdapter(definition);
    results.push(await runProtocolDefinition({ action, definition, sourceText, adapter,
      mode, timeoutMs: Number(options.timeout ?? 5000) }));
  }
  const coverage = coverageReport(inventory, definitions);
  const protocol = { schema: 'player-protocol-result-v1', mode, sourceDigest: inventory.sourceDigest,
    result: results.some(r => ['FAIL', 'BLOCKED', 'UNCOVERED'].includes(r.result)) ? 'FAIL'
      : coverage.result === 'COVERED' ? 'PROTOCOL_PASS' : 'INCOMPLETE_COVERAGE', coverage, results,
    productionWrites: 0, browser: 'NOT_RUN', outputHint: runRoot };
  protocol.priorityGate = priorityGate(inventory, defaultProtocolDefinitions(inventory), definitions, results,
    command === 'latency' ? 20 : 1);
  if (command !== 'latency') return protocol;
  const deployedSha = options['deployed-sha'] ?? null;
  if (deployedSha && !/^[a-f0-9]{40}$/.test(deployedSha)) throw new Error('INVALID_DEPLOYED_SHA');
  if (deployedSha && mode !== 'live') throw new Error('SOURCE_MEASUREMENT_IS_NOT_DEPLOYED_LATENCY');
  if (deployedSha) {
    const { deploymentState } = await import('../ops/ro-stack/dev-console/providers.mjs');
    if (deploymentState().webGitSha !== deployedSha) throw new Error('DEPLOYED_SHA_READBACK_MISMATCH');
  }
  const latency = latencyReport(results, { mode, sourceDigest: inventory.sourceDigest, deployedSha,
    ...(options.thresholds ? { thresholds: await readJson(options.thresholds) } : {}) });
  const previous = options.previous ? await readJson(options.previous) : null;
  const trend = previous ? latencyTrend(latency, previous.latency ?? previous) : null;
  const summary = plainSummary(protocol, latency, trend);
  if (options['summary-output']) await writeFile(options['summary-output'], summary, { mode: 0o600 });
  return { schema: 'player-test-tooling-report-v1', result: protocol.result, protocol, latency, trend, summary };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2), options = parse(args);
    const result = await runTool(command, options);
    await emit(result, options.output);
    if (['FAIL', 'BLOCKED', 'UNCOVERED', 'INCOMPLETE_COVERAGE', 'REGRESSION_WARNING', 'LATENCY_WARNING'].includes(result.result) ||
        result.latency?.warnings?.length || result.trend?.warnings?.length) process.exitCode = 2;
  } catch (e) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: e.message, ...(e.writeEvidence ?? { productionWrites: 0 }) }));
    process.exitCode = 2;
  }
}
