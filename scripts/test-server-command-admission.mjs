import {registerAdmissionCacheCases} from './lib/server-command-admission-cache-cases.mjs';
import * as httpTransport from '../ops/ro-stack/dashboard/http-read.mjs';
import * as commandTransport from '../ops/ro-stack/dashboard/command-post.mjs';
import {browserRecoveryFixture} from './lib/browser-recovery-fixture.mjs';
const browserRecovery = browserRecoveryFixture(); // One origin for the real module-level CommandTracking journal.
const appImports = text => text.replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(__httpTransport)')
  .replace(/import\('\/command-post\.mjs[^']*'\)/g, 'Promise.resolve(__commandTransport)');
const trackingSource = readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8');
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
// Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
const guardApi = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit };
import { createItemActionAdmission, isPlayerCommandRoute, hasClientPath } from '../ops/ro-stack/item-action-admission.mjs';
import { admissionVerdict, withAdmission } from '../ops/ro-stack/command-admission-mark.mjs';
import { queueFullResponse, databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { createCommandGate } from '../ops/ro-stack/command-gate.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { petPreferenceRequest, petsDisabledBody } from '../ops/ro-stack/pet-feature.mjs';
import { createVoiceMessageService } from '../ops/ro-stack/voice-message-service.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { createCommandAdmission, HUNT_FARM_BASE } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { OPENKORE_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const DashboardHttpError = vm.runInNewContext(source.slice(source.indexOf('class HttpError extends Error {'), source.indexOf('\nconst serviceEntryAdmission')) + '\nHttpError', { Error });
class HttpError extends DashboardHttpError { get status() { return this.statusCode; } }
const account = { accountId: 20, characterId: 30 };
const input = () => ({ action: 'use', inventoryIndex: 2, inventoryGeneration: 7, commandId: randomUUID() });
const setup = (options = {}) => {
  let calls = 0;
  const submit = createItemActionAdmission({ HttpError,
    queueItemAction: async (_account, body) => { calls++; return { commandId: body.commandId, status: 'QUEUED' }; },
    ...options });
  return { submit, calls: () => calls };
};

registerAdmissionCacheCases({test, assert, setup, input, account, HttpError});

const refusalSource = source.slice(source.indexOf('const PLAYER_REFUSAL_CODES'), source.indexOf('// END PLAYER_REFUSAL_CODES'));
const playerRefusalCode = vm.runInNewContext(refusalSource + '\nplayerRefusalCode');
const publicErrorMessage = vm.runInNewContext(source.slice(source.indexOf('function publicErrorMessage('), source.indexOf('\nconst requestBodyCache')) + '\npublicErrorMessage', { Error });
const errorApi = { queueFullResponse, databaseQueueFull, playerRefusalCode, publicErrorMessage, httpErrorStatus, codedErrorBody };
test('real item route uses admission and returns cached HTTP reply on duplicate requests', async () => {
  const start = source.indexOf("    if (url.pathname === '/api/item-action' && request.method === 'POST') {");
  const block = source.slice(start, source.indexOf('\n    }', start) + 6);
  const f = setup(), body = input(), replies = [];
  const context = { ...guardApi, url: { pathname: '/api/item-action' }, request: { method: 'POST' }, account,
    response: {}, requestBody: async () => body, queueItemAction: async () => { return { commandId: body.commandId }; },
    json: (_r, status, data) => { replies.push({ status, data }); return data; } };
  const route = vm.runInNewContext(`(async () => { ${block} })`, context);
  await f.submit(account, body, route); await f.submit(account, body, route);
  assert.equal(replies.length, 1); assert.equal(replies[0].status, 202);
  assert.equal(replies[0].data.commandId, body.commandId);
});
test('real saved-town route retains caller UUID and dedupes before changed world state', async () => {
  const start = source.indexOf("    if (url.pathname === '/api/saved-town' && request.method === 'POST') {");
  const block = source.slice(start, source.indexOf('\n    }', start) + 6);
  const body = { commandId: randomUUID(), mapId: 'g8l_hub' }, f = setup();
  let reads = 0, calls = 0;
  const context = { ...guardApi, url: { pathname: '/api/saved-town' }, request: { method: 'POST' }, account,
    response: {}, requestBody: async () => body, queueItemAction: async () => { return { commandId: body.commandId }; }, HttpError,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', json: (_r, status, data) => ({ status, data }),
    readCharacterControllerStatus: async () => { reads++; assert.equal(reads, 1); return {
      available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: 7,
      liveStatus: { fresh: true, map: 'g8l_hub' } }; },
    queueOwnershipCommand: async (_a, _c, command) => { calls++; assert.equal(command.commandId, body.commandId); return command; } };
  const route = vm.runInNewContext(`(async () => { ${block} })`, context);
  assert.equal((await f.submit(account, body, route, '/api/saved-town')).status, 202);
  assert.equal((await f.submit(account, body, route, '/api/saved-town')).status, 202);
  assert.equal(reads, 1); assert.equal(calls, 1);
});

test('central HTTP dispatcher applies admission to every command namespace', async () => {
  const at = source.indexOf('    const reply = account && isPlayerCommandRoute');
  const core = source.slice(at, source.indexOf('\n  } catch (error)', at));
  const paths = ['/api/item-action', '/api/social', '/api/automation', '/api/job-change',
    '/api/status-point', '/api/skill-point', '/api/skill-automation', '/api/supply-cycle',
    '/api/grind-target', '/api/world-map-teleport', '/api/saved-town', '/api/npc-dialog',
    '/api/character-reset', '/api/job-target', '/api/onboarding/resume',
    '/api/onboarding/advance', '/api/onboarding/graduate',
    '/api/gacha/draw', '/api/gacha/redeem', '/api/ro/agents/30/ownership/commands',
    '/api/quest-runtime/job-commit', '/api/assassin-quest/commit'];
  for (const path of paths) {
    const f = setup(), body = input(); let calls = 0;
    const route = vm.runInNewContext(`(async () => { ${core} })`, {
      ...guardApi, url: { pathname: path }, request: { method: 'POST' }, account, response: {},
      requestBody: async () => body, isPlayerCommandRoute, submitPlayerCommand: f.submit, admissionVerdict,
      playerCommandCap: () => {},
      dispatch: async () => { calls++; return { status: 202, data: { done: calls } }; },
      json: (_r, status, data) => ({ status, data }),
    });
    assert.equal((await route()).status, 202, path); await route(); assert.equal(calls, 1, path);
    body.action = 'changed'; await assert.rejects(route(), { status: 409 });
    delete body.commandId; await assert.rejects(route(), { status: 422 });
  }
  for (const path of ['/api/account', '/api/web-presence', '/api/web-experience/telemetry'])
    assert.equal(isPlayerCommandRoute(path, 'POST'), false);
});

test('HTTP writes obey local, remote, disconnected and omitted-token takeover', () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) });
  const old = 'old-token-123456', current = 'new-token-123456';
  assert.equal(broker.canWrite(30, undefined), true, 'headless caller before a web claim');
  const viewer = { optIn: true, characterId: 30, token: current };
  broker.viewers.add(viewer);
  assert.equal(broker.canWrite(30, old), false);
  assert.equal(broker.canWrite(30, ''), false);
  assert.equal(broker.canWrite(30, current), true);
  broker.markTaken(30, old);
  broker.viewers.delete(viewer);
  assert.equal(broker.canWrite(30, old), false, 'disconnected losing token stays rejected');
  assert.equal(broker.canWrite(30, undefined), false, 'omitting the losing token cannot bypass the decision');
  assert.equal(broker.canWrite(31, undefined), true, 'other character unaffected');
  assert.equal(broker.canWrite(30, current), true, 'winner may reconnect');
  // Stale-tab guard only, not authorization (the session cookie is): an unused token is admitted while no tab holds.
  assert.equal(broker.canWrite(30, 'unused-token-1234'), true);
});

test('real ownership route rejects client paths and resolves only destination intents', async () => {
  const a = source.indexOf("    if (ownershipCommandsMatch && request.method === 'POST') {");
  const block = source.slice(a, source.indexOf('\n    }', a) + 6);
  let body, calls = 0, captured;
  const context = { ...guardApi, ownershipCommandsMatch: ['', '30'], request: { method: 'POST' }, account, hasClientPath,
    response: {}, HttpError, requestBody: async () => body,
    readCharacterControllerStatus: async () => ({ liveStatus: { fresh: true, map: 'prontera' } }),
    serverAgentWarpGraph: async () => new Map(),
    buildTerminalRoute: (_g, from, to, x, y) => [{ map: from, x: 10, y: 11, portalTo: to }, { map: to, x, y }],
    queueOwnershipCommand: async (_a, _c, _b, resolved) => { calls++; captured = resolved; return { status: 'QUEUED' }; },
    json: (_r, status, data) => ({ status, data }),
  };
  const route = vm.runInNewContext(`(async () => { ${block} })`, context);
  for (const forbidden of [{ route: [] }, { waypoints: [] }, { steps: [{ route: [] }] }, { steps: [{ steps: [{ waypoints: [] }] }] }, { _resumeMode: 'AUTO_FARM' }]) {
    body = { action: 'start_navigation', targetMap: 'geffen', x: 5, y: 6, ...forbidden };
    await assert.rejects(route(), { status: 422, message: 'client_path_forbidden' });
  }
  assert.equal(calls, 0);
  body = { commandId: randomUUID(), action: 'start_navigation', targetMap: 'geffen', x: 5, y: 6 };
  assert.equal((await route()).status, 202);
  assert.equal(captured.route.at(-1).map, 'geffen'); assert.equal(captured.route.at(-1).x, 5);
});

test('complete HTTP handler checks auth, replay and takeover before item dispatch', async () => {
  const normalized = source.replaceAll('\r\n', '\n');
  const start = normalized.indexOf('async function handleDashboardRequest(');
  const handler = normalized.slice(start, normalized.indexOf('\n}\n', start) + 2);
  const f = setup(); let currentAccount = account, allowWrite = true, mutations = 0;
  const c = { ...guardApi, ...errorApi, URL, performance, HttpError,
    console: { error: (...args) => { throw args.at(-1); } },
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, sessionAccount: async () => currentAccount,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false,
    stateSseBroker: { canWrite: () => allowWrite }, handleGachaRequest: async () => false,
    queueOwnershipCommand: async () => { throw Error('unexpected native queue'); },
    getOwnershipCommand: async () => null, getOwnershipCommandView: async () => null, readGachaNativeModel: async () => null, gachaLive: async () => null, jobChangeReaders: { readLive: async () => null },
    worldTree: { serviceForRoute: () => null }, discordAccountAuth: { requiresAccessCheck: false },
    playerCommandCap: () => {},
    submitPlayerCommand: f.submit, isPlayerCommandRoute, admissionVerdict,
    requestBody: async request => request.body,
    queueItemAction: async () => { mutations++; return { commandId: 'original', status: 'QUEUED' }; },
    json: (_r, status, data) => ({ status, data }),
  };
  const handle = vm.runInNewContext(handler + '\nhandleDashboardRequest', c);
  const gate = createCommandGate({ mode: 'log' });
  const run = (request, response) => gate.request(request, response, c.requestBody, c.json, () => handle(request, response));
  const request = { method: 'POST', url: '/api/item-action', headers: {}, body: input() };
  const response = { once() {} };
  assert.equal((await run(request, response)).status, 202);
  assert.equal((await run(request, response)).data.commandId, 'original');
  assert.equal(mutations, 1);
  allowWrite = false;
  assert.equal((await run(request, response)).data.code, 'state_session_taken');
  assert.equal(mutations, 1);
  currentAccount = null;
  assert.equal((await run(request, response)).status, 401);
});

test('real browser transport retains UUID on retry and opens the existing takeover dialog', async () => {
  const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('let stateStreamSession = null;'), app.indexOf('const characterBaseStatKeys'));
  const sent = []; let denied = false, locked = 0;
  const c = vm.createContext({ __httpTransport: httpTransport, __commandTransport: commandTransport, performance, Headers, URL, AbortController, crypto: { randomUUID }, inventoryLoading: false, connectionLock: null, setTimeout, clearTimeout,
    lastState: null, // app.js api() reads the current character from it (declared at app.js:588)
    location: { href: 'https://example.test/' }, stateStreamTakenOver: () => { locked++; },
    fetch: async (_url, options) => {
      sent.push(options);
      return { ok: !denied, status: denied ? 409 : 202,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(denied ? { code: 'state_session_taken' } : { ok: true }) };
    }, session: { isTaken: () => false, generation: () => 0, connect: () => ({ token: 'page-token-1234', resume: true }) }, // stream accepted
  });
  vm.runInContext(trackingSource, c);
  vm.runInContext(appImports(code) + '\nstateStreamSession = session;', c);
  c.options = { method: 'POST', body: JSON.stringify({ action: 'start' }) };
  await vm.runInContext("api('/api/automation', options)", c);
  await vm.runInContext("api('/api/automation', options)", c);
  assert.equal(sent[0].headers.get('x-state-token'), 'page-token-1234');
  assert.equal(JSON.parse(sent[0].body).commandId, JSON.parse(sent[1].body).commandId);
  assert.match(JSON.parse(sent[0].body).commandId, /^[0-9a-f-]{36}$/);
  denied = true;
  await assert.rejects(vm.runInContext("api('/api/automation', options)", c));
  assert.equal(locked, 1);
  // Module writes (state-write.mjs) read the same token and lock through the same dialog.
  assert.equal(c.stateWriter.token(), 'page-token-1234');
  c.stateWriter.takenOver();
  assert.equal(locked, 2);
});

test('fallback stream session keeps one token for stream and writes until takeover (m3)', () => {
  const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const at = app.indexOf('stateStreamSession = globalThis.StateDelta?.createStreamSession');
  const c = vm.createContext({ crypto: { randomUUID } });
  vm.runInContext(app.slice(at, app.indexOf('\n  };', at) + 5), c);
  const first = c.stateStreamSession.connect().token;
  assert.equal(c.stateStreamSession.connect().token, first);
  c.stateStreamSession.takeOver();
  assert.notEqual(c.stateStreamSession.connect().token, first);
});

test('per-character command cap is derived from rAthena item_use_interval and only limits the 11th write per second', async () => {
  const normalized = source.replaceAll('\r\n', '\n');
  assert.match(readFileSync(new URL('../ops/ro-stack/item-action-admission.mjs', import.meta.url), 'utf8'), /PLAYER_COMMAND_WINDOW_MS = 1000, PLAYER_COMMAND_MAX = 1000 \/ 100; \/\/ items\.conf item_use_interval=100/);
  assert.match(normalized, /playerCommandCap\(account, url\.pathname\)/);
  const rathena = 'C:/Users/Administrator/.codex/worktrees/g211-server-guard-native/conf/battle/items.conf';
  if (existsSync(rathena)) assert.match(readFileSync(rathena, 'utf8'), /^item_use_interval: 100\s*$/m);
  const startFn = normalized.indexOf('function consumeRateLimit(');
  const consume = vm.runInNewContext('(' + normalized.slice(startFn, normalized.indexOf('\n}\n', startFn) + 2) + ')');
  const store = new Map(); const t0 = 1_000_000;
  // AFK potion use is native-side (persistent_agent.cpp next_hp_potion_tick, 500 ms) and never reaches HTTP.
  for (let i = 0; i < 10; i++) assert.equal(consume(store, '150111', 1000, 10, t0 + i * 100), true, 'client-max rate 1 per 100 ms passes');
  assert.equal(consume(store, '150111', 1000, 10, t0 + 950), false, '11th within one second is limited');
  assert.equal(consume(store, '150112', 1000, 10, t0 + 950), true, 'other character unaffected');
  assert.equal(consume(store, '150111', 1000, 10, t0 + 1000), true, 'window slides');
});

// #216 review B1/B2: page modules outside app.js api() write through state-write.mjs. The actual handler and
// the actual StateSseBroker answer them while this tab's stream holds the character; GETs are not guarded.
const dashboardModule = path => new URL(`../ops/ro-stack/dashboard/${path}`, import.meta.url).href;
function liveHandler(broker, gets = {}, extra = {}) {
  const normalized = source.replaceAll('\r\n', '\n');
  const start = normalized.indexOf('async function handleDashboardRequest(');
  const handler = normalized.slice(start, normalized.indexOf('\n}\n', start) + 2);
  const command = body => ({ commandId: body.commandId ?? body.requestId, charId: 30, status: 'REJECTED', reasonCode: 'TEST_STOP' });
  const sessionCapabilities = createSessionCapabilityCache({ load: async () => ({
    controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true,
  }) });
  const connected = sessionCapabilities.connect(account);
  const commandAdmission = createCommandAdmission({ capabilities: sessionCapabilities,
    mapRow: (kind, mapId) => kind === 'town' && mapId === 'g8l_hub' ? { landing: { x: 0, y: 0 } } : null,
    farmProfile: async () => ({ ...HUNT_FARM_BASE }), currentRevision: () => 3,
    enqueue: (...args) => ctx.queueOwnershipCommand(...args),
    refuse: (status, code, mark) => new HttpError(status, code, 0, code, mark) });
  const preferences = vm.runInNewContext(source.slice(source.indexOf('const defaultPreferences ='),
    source.indexOf('\nfunction safeTarget(')) + '\n({savePreferences})', {
    preferenceCache: new Map(), Date,
    sql: async query => {
      if (query.startsWith('SELECT music_enabled,') && query.includes('FROM web_preferences WHERE account_id=20 LIMIT 1;')) return '';
      assert.match(query, /^INSERT INTO web_preferences \(account_id,music_enabled,/);
      assert.match(query, /ON DUPLICATE KEY UPDATE music_enabled=VALUES\(music_enabled\)/);
      return '';
    },
  });
  const ctx = {
    ...guardApi, ...errorApi, URL, performance, HttpError,
    sessionCapabilities, commandAdmission, commandRow: id => COMMAND_TABLE.find(row => row.id === id), OPENKORE_OWNER,
    console: { error: (...args) => { if (args.at(-1)?.name === 'ReferenceError') throw args.at(-1); } },
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, sessionAccount: async () => account,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false, handleGachaRequest: async () => false,
    getOwnershipCommand: async () => null, getOwnershipCommandView: async () => null, readGachaNativeModel: async () => null, gachaLive: async () => null, jobChangeReaders: { readLive: async () => null },
    worldTree: { serviceForRoute: () => null }, discordAccountAuth: { requiresAccessCheck: false },
    stateSseBroker: broker, playerCommandCap: () => {}, isPlayerCommandRoute, hasClientPath, admissionVerdict,
    submitPlayerCommand: createItemActionAdmission({ HttpError }), SERVER_AGENT_OWNER: 'SERVER_AGENT',
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
    queueCanaryAutomation: async (_a, _s, body) => ({ command: command(body) }),
    queueManualRainbowIntent: async (_a, _m, _k, { requestId }) => ({ command: command({ requestId }) }),
    // P-ASYNC-1 supply guard at the town route entry: never supplying here (test-town-reset-supply-guard covers it).
    refuseWhileSupplying: () => {},
    queueOwnershipCommand: async (_a, _c, body) => command(body),
    savePlayerConfig: async (_a, body) => ({ revision: body.expectedRevision + 1 }),
    petPreferenceRequest, petsDisabledBody,
    savePreferences: preferences.savePreferences,
    voiceMessages: createVoiceMessageService({ sql: async () => '', voiceRoot: '.', runtimeMode: 'isolated-test', env: {},
      requestBody: async request => request.body, json: (...args) => ctx.json(...args), now: () => 0 }),
    requestBody: async request => request.body,
    // The production json() states a definite refusal on a command route (W2 fix11); the fake server must say the same.
    json: (r, status, data) => ({ status, data: r?.playerCommandRoute ? withAdmission(status, data, r.admissionVerdict) : data }),
    ...extra,
  };
  const handle = vm.runInNewContext(handler + '\nhandleDashboardRequest', ctx);
  const gate = createCommandGate({ mode: 'log' });
  const run = (request, response) => gate.request(request, response, ctx.requestBody, ctx.json, () => handle(request, response));
  const replies = [];
  const fetch = async (path, options = {}) => {
    await connected;
    const method = String(options.method ?? 'GET').toUpperCase();
    // Routes without a stub here may fail after the guard; only the guard decision is read from those.
    const reply = (method === 'GET' ? { status: 200, data: gets[path] ?? {} } : await run({ method, url: path,
      headers: Object.fromEntries(new Headers(options.headers)), body: JSON.parse(options.body ?? '{}') }, { once() {} })) ??
      { status: 404, data: {} };
    if (method !== 'GET') replies.push({ path, status: reply.status, code: reply.data?.code ?? reply.data?.error,
      token: new Headers(options.headers).get('x-state-token'), body: JSON.parse(options.body ?? '{}') });
    return new Response(JSON.stringify(reply.data), { status: reply.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, replies, recovery: browserRecovery };
}
test('preferences fixture executes production normalization, persistence and cached readback', async () => {
  const server = liveHandler(new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) }));
  const response = await server.fetch('/api/preferences', { method: 'POST', body: JSON.stringify({
    musicVolume: 999, soundVolume: -8, masterVolume: '23.6', musicEnabled: 'false',
    damageFloatSize: 900, damageFloatScale: -4, damageFloatOpacity: 999,
    damageFloatWeight: 123, damageFloatFont: 'untrusted', damageFloatPositionX: -3,
    damageFloatPositionY: 104, damageFloatArc: 400,
  }) });
  assert.equal(response.status, 200);
  const { preferences: value } = await response.json();
  assert.equal(value.musicVolume, 100);
  assert.equal(value.soundVolume, 0);
  assert.equal(value.masterVolume, 24);
  assert.equal(value.musicEnabled, true, 'non-boolean input retains the stored/default boolean');
  assert.equal(value.damageFloatSize, 28);
  assert.equal(value.damageFloatScale, 10);
  assert.equal(value.damageFloatOpacity, 100);
  assert.equal(value.damageFloatWeight, 800);
  assert.equal(value.damageFloatFont, 'classic');
  assert.equal(value.damageFloatPositionX, 0);
  assert.equal(value.damageFloatPositionY, 100);
  assert.equal(value.damageFloatArc, 200);
  const later = await server.fetch('/api/preferences', { method: 'POST', body: '{}' });
  assert.deepEqual((await later.json()).preferences, value, 'a later empty update retains the saved normalized values');
});

// `page` is a token (a writer that counts every takeover signal) or an appTab() (the actual app.js writer).
async function withPage(server, page, body) {
  const saved = globalThis.fetch, savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    savedLocks = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks'); let takeovers = 0;
  Object.defineProperty(globalThis, 'localStorage', {value: server.recovery.storage, configurable: true});
  Object.defineProperty(globalThis.navigator, 'locks', {value: server.recovery.locks, configurable: true});
  globalThis.fetch = server.fetch;
  globalThis.stateWriter = typeof page === 'string' ? { token: () => page, takenOver: () => { takeovers++; } } : page.writer;
  try { await body(); } finally {
    globalThis.fetch = saved; delete globalThis.stateWriter;
    if (savedStorage) Object.defineProperty(globalThis, 'localStorage', savedStorage); else delete globalThis.localStorage;
    if (savedLocks) Object.defineProperty(globalThis.navigator, 'locks', savedLocks); else delete globalThis.navigator.locks;
  }
  return typeof page === 'string' ? takeovers : page.locked();
}
// #216 r3 MINOR-1: the actual app.js writer and api() (source text) over a real StateDelta stream session.
// stateStreamTakenOver() is modelled by its first effect (app.js: markTaken, which stops the stream).
async function appTab(server, token) {
  await import(dashboardModule('service-push.mjs')); // loads state-delta.js (globalThis.StateDelta)
  const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const session = globalThis.StateDelta.createStreamSession(() => token);
  let locked = 0;
  const c = vm.createContext({ __httpTransport: httpTransport, __commandTransport: commandTransport, performance, Headers, URL, AbortController, crypto: { randomUUID }, inventoryLoading: false, connectionLock: null,
    setTimeout, clearTimeout, gameEntryBootstrap: {character: {accountId: account.accountId, charId: account.characterId}},
    lastState: { character: { charId: account.characterId } },
    location: { href: 'https://example.test/' }, fetch: (...args) => server.fetch(...args), session,
    stateStreamTakenOver: () => { locked++; session.markTaken(); } });
  vm.runInContext(trackingSource, c);
  vm.runInContext(appImports(app.slice(app.indexOf('let stateStreamSession = null;'), app.indexOf('const characterBaseStatKeys'))) + '\nstateStreamSession = session;', c);
  return { session, writer: c.stateWriter, locked: () => locked,
    api: (url, options) => { c.args = [url, options]; return vm.runInContext('api(...args)', c); } };
}
const memoryStorage = (map = new Map()) => ({ getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) });

test('module writes from the holding tab pass the real guard and carry commandIds (B1/B2)', async () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) });
  const token = 'tab-token-123456';
  broker.viewers.add({ optIn: true, characterId: 30, token });
  const server = liveHandler(broker, { '/api/ro/agents/30/ownership': { ownership: { charId: 30, agentMode: 'SERVICE_FAILED' } } });
  const { serviceRequest, ServiceEntrySession } = await import(dashboardModule('service-entry-session.mjs'));
  const { createHubReturn } = await import(dashboardModule('world-tree-return.mjs'));
  const { createFetchAdapter } = await import(dashboardModule('supply-weight-api.mjs'));
  const takeovers = await withPage(server, token, async () => {
    // Kafra, Merchant, Refine, Card Synthesis, Job Change and World Tree services share this command route.
    await serviceRequest('/api/ro/agents/30/ownership/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'service_enter', commandId: randomUUID(), expectedRevision: 3, serviceKind: 'KAFRA' }) });
    assert.equal(await new ServiceEntrySession({ storage: memoryStorage() }).enter('KAFRA', 30, () => 'ended'), false);
    assert.equal((await createHubReturn({ storage: memoryStorage() }).run(30)).status, 'FAILED');
    await createFetchAdapter().putConfig({ expectedRevision: 4, config: {} });
    // The server still refuses a command without an id: the 202s above are not a relaxed check.
    await assert.rejects(serviceRequest('/api/automation', { method: 'POST', body: JSON.stringify({ action: 'stop' }) }), { status: 422 });
  });
  assert.deepEqual(server.replies.map(r => [r.path, r.status]), [['/api/ro/agents/30/ownership/commands', 202],
    ['/api/automation', 202], ['/api/world-map-teleport', 202], ['/api/config', 200], ['/api/automation', 422]]);
  assert.match(server.replies[1].body.commandId, /^[0-9a-f-]{36}$/);
  assert.equal(server.replies[2].body.commandId, server.replies[2].body.requestId);
  assert.equal(takeovers, 0);
});

test('a module write from the losing tab is refused and opens the takeover lock', async () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) });
  const old = 'old-token-123456';
  broker.viewers.add({ optIn: true, characterId: 30, token: 'new-token-123456' });
  broker.markTaken(30, old);
  const server = liveHandler(broker);
  const { serviceRequest } = await import(dashboardModule('service-entry-session.mjs'));
  const { createFetchAdapter } = await import(dashboardModule('supply-weight-api.mjs'));
  const takeovers = await withPage(server, old, async () => {
    await assert.rejects(serviceRequest('/api/ro/agents/30/ownership/commands', { method: 'POST',
      body: JSON.stringify({ action: 'service_enter', commandId: randomUUID() }) }), { status: 409 });
    await assert.rejects(createFetchAdapter().putConfig({ expectedRevision: 4, config: {} }), { status: 409 });
  });
  assert.deepEqual(server.replies.map(r => r.code), ['state_session_taken', 'state_session_taken']);
  assert.equal(takeovers, 2);
});

test('every page write transport outside app.js api() sends the stream token', () => {
  const read = path => readFileSync(new URL(`../ops/ro-stack/dashboard/${path}`, import.meta.url), 'utf8');
  // #216 r2 MINOR-2: these modules pass `method` through options, so any bare fetch( may be a write. The only
  // raw fetch allowed is listed per file and must be a GET (no options spread, no method).
  const rawGets = {}; // Preferences now uses the bounded GET helper; no direct fetch exemption remains.
  for (const file of ['service-entry-session.mjs', 'kafra-ui.mjs', 'merchant-ui.mjs', 'refine-session.mjs',
    'card-synthesis-session.mjs', 'world-tree/core.mjs', 'supply-weight-api.mjs', 'voice-message-ui.mjs',
    'auction-client.mjs', 'poc/gacha-v1/gacha-client.mjs', 'poc/auction-v1/live-bootstrap.mjs']) {
    const text = read(file);
    assert.match(text, /^import \{stateFetch\} from '(?:\.\/|(?:\.\.\/)+)state-write\.mjs';$/m, file);
    const raw = [...text.matchAll(/(?<![\w.])fetch\(/g)].map(m => text.slice(m.index, text.indexOf(')', m.index) + 1));
    assert.deepEqual(raw, rawGets[file] ?? [], `${file} raw fetch`);
  }
  assert.match(read('auction-client.mjs'), /createAuctionClient\(\{ fetcher = stateFetch,/);
  assert.match(read('poc/gacha-v1/gacha-client.mjs'), /createGachaClient\(\{ request = stateFetch,/);
  assert.match(read('player-web-observability.js'), /'x-state-token': globalThis\.stateWriter\?\.token\(\) \?\? ''/);
  assert.match(read('service-push.mjs'), /const writer = globalThis\.stateWriter = \{token: \(\) => session\.connect\(\)\.token, isCurrent: \(\) => !stopped && !session\.isTaken\(\),\s*\.\.\.\(accountId === null \? \{\} : \{recoveryScope: \(\) => \(\{accountId, charId: characterId\}\)\}\),\s*takenOver: \(\) => \{if \(session\.connect\(\)\.resume\) taken\(\);\}\}/);
});

test('standalone writer keeps the stream token, ignores early takeover, and invalidates after accepted takeover or stop', async t => {
  const { connectServicePush } = await import(dashboardModule('service-push.mjs'));
  const timers = new Map(), streams = [];
  const state = vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8') + '\nStateDelta', {
    setTimeout: (fn, ms) => { const key = {}; timers.set(key, { fn, ms }); return key; },
    clearTimeout: key => timers.delete(key),
  });
  class Stream {
    constructor(url) { this.url = url; this.listeners = new Map(); streams.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    emit(type, data) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.closed = true; }
  }
  const events = () => ({ hidden: false, addEventListener() {}, removeEventListener() {} });
  const previous = globalThis.stateWriter;
  let taken = 0;
  const connect = (accountId = null) => connectServicePush({ characterId: 30, accountId, stateDelta: state,
    EventSourceImpl: Stream, documentImpl: events(), windowImpl: events(),
    newToken: () => 'standalone-token-1234', onTaken: () => { taken++; },
    setTimer: (fn, ms) => { const key = {}; timers.set(key, { fn, ms }); return key; },
    clearTimer: key => timers.delete(key) });
  const connection = connect();
  t.after(() => { connection.stop(); if (previous === undefined) delete globalThis.stateWriter; else globalThis.stateWriter = previous; });
  const writer = globalThis.stateWriter;
  assert.equal(writer.token(), new URL(streams[0].url, 'https://example.test').searchParams.get('token'));
  assert.equal(writer.isCurrent(), true);
  assert.equal(Object.hasOwn(writer, 'recoveryScope'), false, 'without authenticated account identity there is no durable owner');
  writer.takenOver();
  assert.equal(taken, 0, 'before acceptance this tab never held the character');
  assert.equal(writer.isCurrent(), true);
  streams[0].emit('full', { cid: 30, epoch: 'native-a', seq: 1, f: { map: 'g8l_hub' } });
  writer.takenOver();
  assert.equal(taken, 1);
  assert.equal(writer.isCurrent(), false);
  assert.equal(streams[0].closed, true);
  writer.takenOver();
  assert.equal(taken, 1, 'takeover is idempotent');
  const replacement = { token: () => 'new-owner' };
  globalThis.stateWriter = replacement;
  connection.stop();
  assert.equal(globalThis.stateWriter, replacement, 'old stop cannot delete the new writer');
  const next = connect(20), nextWriter = globalThis.stateWriter;
  assert.deepEqual(nextWriter.recoveryScope(), {accountId: 20, charId: 30}, 'authenticated standalone owner keeps exact account and character identity');
  next.stop();
  assert.equal(nextWriter.isCurrent(), false);
  assert.equal(globalThis.stateWriter, undefined, 'stop releases its own writer');
  assert.equal(timers.size, 0, 'all connection timers are released');
});

test('one character filling its replay store cannot refuse another character (M1)', async () => {
  const f = setup({ maxEntries: 2 }), other = { ...account, characterId: 31 };
  const stuck = { ...account }; let release;
  const pending = () => new Promise(resolve => { release = resolve; });
  f.submit(stuck, input(), pending); f.submit(stuck, input(), pending);
  await Promise.resolve();
  await assert.rejects(f.submit(stuck, input()), { status: 503 });
  assert.equal((await f.submit(other, input())).status, 'QUEUED');
  assert.equal((await f.submit({ ...account, accountId: 21 }, input())).status, 'QUEUED');
  release();
});

// #216 r2: every page module write path, sent once through its own transport, from the tab whose stream holds
// the character. The actual handler and StateSseBroker must admit each (202 on command routes), never 409.
const postJson = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function moduleWritePaths() {
  const own = '/api/ro/agents/30/ownership/commands';
  const controller = async (file, name, extra = {}) =>
    new (await import(dashboardModule(file)))[name]({ storage: memoryStorage(), ...extra }).request;
  const { serviceRequest, ServiceEntrySession } = await import(dashboardModule('service-entry-session.mjs'));
  const { createHubReturn } = await import(dashboardModule('world-tree-return.mjs'));
  const { createFetchAdapter } = await import(dashboardModule('supply-weight-api.mjs'));
  const { createAuctionClient } = await import(dashboardModule('auction-client.mjs'));
  const { createGachaClient } = await import(dashboardModule('poc/gacha-v1/gacha-client.mjs'));
  const { stateFetch } = await import(dashboardModule('state-write.mjs'));
  const kafra = await controller('kafra-ui.mjs', 'KafraController'), merchant = await controller('merchant-ui.mjs', 'MerchantController');
  const refine = await controller('refine-session.mjs', 'RefineController');
  const card = await controller('card-synthesis-session.mjs', 'CardSynthesisController');
  const worldTree = await controller('world-tree/core.mjs', 'WorldTreeServiceController', { service: { kind: 'X' }, handler: {} });
  const gachaEntry = { charId: 30, available: true, native: { revision: 1, inventory: [], admission: { service_gacha_draw: true } } };
  const quiet = promise => promise.catch(() => {});
  return {
    kafra: () => quiet(kafra(own, postJson({ action: 'service_kafra', commandId: randomUUID() }))),
    merchant: () => quiet(merchant(own, postJson({ action: 'service_merchant', commandId: randomUUID() }))),
    refine: () => quiet(refine(own, postJson({ action: 'service_refine', commandId: randomUUID() }))),
    cardSynthesis: () => quiet(card(own, postJson({ action: 'service_card_synthesis', commandId: randomUUID() }))),
    worldTreeService: () => quiet(worldTree(own, postJson({ action: 'service_world_tree', commandId: randomUUID() }))),
    // fix11 (M5): since fix5 the stop's result is awaited from the push, as in production (a real 202 carries a QUEUED row and
    // the result arrives on the stream). This fake server never pushes: observe the one write, then cancel the wait.
    serviceEntryStop: async server => {
      const session = new ServiceEntrySession({ storage: memoryStorage() }), before = server.replies.length;
      const run = session.enter('KAFRA', 30, () => 'ended');
      for (let turn = 0; turn < 400 && server.replies.length === before; turn += 1) await new Promise(resolve => setImmediate(resolve));
      session.detach();
      return run;
    },
    jobChange: () => quiet(serviceRequest(own, postJson({ action: 'service_job_change', commandId: randomUUID() }))),
    // Same as the stop above: the teleport's result is awaited from the push, which this fake server never sends.
    worldTreeReturn: async server => {
      const hub = createHubReturn({ storage: memoryStorage() }), before = server.replies.length;
      const run = hub.run(30);
      for (let turn = 0; turn < 400 && server.replies.length === before; turn += 1) await new Promise(resolve => setImmediate(resolve));
      hub.detach();
      return run;
    },
    huntSettings: () => quiet(createFetchAdapter().putConfig({ expectedRevision: 4, config: {} })),
    auction: () => quiet(createAuctionClient({ storage: memoryStorage() }).write('watch', { auctionId: 1 })),
    gacha: () => quiet(createGachaClient({ storage: memoryStorage() }).submit('draw', gachaEntry, { machine: 'x', count: 1 })),
    // voice-message-ui and live-bootstrap keep their transport private; the static check above binds both to stateFetch.
    voiceReport: () => quiet(stateFetch(`/api/social/voice/${randomUUID()}/report`, postJson({ reason: 'spam' }))),
    preferences: () => quiet(stateFetch('/api/preferences', postJson({ musicVolume: 40 }))),
  };
}

test('each page module write path from the holding tab is admitted by the real guard, never 409 (#216 r2)', async () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) });
  const token = 'tab-token-123456';
  broker.viewers.add({ optIn: true, characterId: 30, token });
  const server = liveHandler(broker, { '/api/ro/agents/30/ownership': { ownership: { charId: 30, agentMode: 'SERVICE_FAILED' } } });
  const paths = await moduleWritePaths(), sent = {};
  const takeovers = await withPage(server, token, async () => {
    for (const [name, send] of Object.entries(paths)) {
      const before = server.replies.length;
      await send(server);
      sent[name] = server.replies.slice(before);
    }
  });
  for (const [name, replies] of Object.entries(sent)) {
    assert.equal(replies.length, 1, `${name} sends exactly one write`);
    const [reply] = replies;
    assert.equal(reply.token, token, `${name} carries the stream token`);
    assert.notEqual(reply.status, 409, `${name} ${reply.path} refused as another tab`);
    if (/\/ownership\/commands$|^\/api\/automation$|^\/api\/world-map-teleport$/.test(reply.path))
      assert.equal(reply.status, 202, `${name} ${reply.path}`);
  }
  assert.equal(sent.huntSettings[0].status, 200);
  assert.equal(takeovers, 0);
});

test('command routes from the holding tab without a commandId are still refused 422 (#216 r2)', async () => {
  const broker = new StateSseBroker({ loadState: async () => ({ status: 200, body: {} }) });
  const token = 'tab-token-123456';
  broker.viewers.add({ optIn: true, characterId: 30, token });
  const server = liveHandler(broker);
  const { serviceRequest } = await import(dashboardModule('service-entry-session.mjs'));
  const { stateFetch } = await import(dashboardModule('state-write.mjs'));
  await withPage(server, token, async () => {
    await assert.rejects(serviceRequest('/api/ro/agents/30/ownership/commands', postJson({ action: 'service_enter', serviceKind: 'KAFRA' })), { status: 422 });
    await assert.rejects(serviceRequest('/api/automation', postJson({ action: 'stop' })), { status: 422 });
    await stateFetch('/api/world-map-teleport', postJson({ targetMap: 'prontera' }));
    await stateFetch('/api/gacha/draw', postJson({ machine: 'x', count: 1 }));
  });
  assert.deepEqual(server.replies.map(r => [r.path, r.status, r.token]), [
    ['/api/ro/agents/30/ownership/commands', 422, token], ['/api/automation', 422, token],
    ['/api/world-map-teleport', 422, token], ['/api/gacha/draw', 422, token]]);
});

test('presence follows the live stream, never a pre-stream report; game writes stay guarded (#216 r2 MAJOR-1, F018)', async () => {
  const { SseViewerRegistry, ObservationInterest } = await import('../ops/ro-stack/web-observation.mjs');
  const { nativeTestRelay } = await import('./g211-notify-fixtures.mjs');
  const normalized = source.replaceAll('\r\n', '\n');
  const at = normalized.indexOf('function observationInterestFromInput(');
  const observationInterestFromInput = vm.runInNewContext(`(${normalized.slice(at, normalized.indexOf('\n}\n', at) + 2)})`, { ObservationInterest });
  const relay = nativeTestRelay();
  const broker = new StateSseBroker({ relay, heartbeatMs: 200, changeCheckMs: 60_000, loadState: async () => ({ status: 200, body: {} }) });
  broker.applySettings({ delta: true, safetyNetMs: 5_000 });
  // The product registry: presence is exactly this broker's live viewers, nothing else.
  const registry = new SseViewerRegistry(() => broker);
  const tokenA = 'tab-a-token-1234', tokenB = 'tab-b-token-1234';
  const open = token => {
    const response = { writes: [], writeHead() {}, write(frame) { response.writes.push(String(frame)); return true; }, end() {}, socket: {} };
    const accepted = broker.subscribe({ response, accountId: 20, characterId: 30, optIn: true, token });
    return { response, accepted, viewer: [...broker.viewers].find(v => v.token === token) };
  };
  const streamA = open(tokenA);
  assert.equal(streamA.accepted, true);
  const server = liveHandler(broker, {}, { observationInterestFromInput,
    updateWebPresence: async (a, viewerId, interest, token) => registry.update(a.characterId, viewerId, interest, token) });
  const { stateFetch } = await import(dashboardModule('state-write.mjs'));
  const startCommand = () => stateFetch('/api/automation', postJson({ action: 'start', commandId: randomUUID() }));
  const tabA = await appTab(server, tokenA), tabB = await appTab(server, tokenB);
  tabA.session.accepted();
  const lockedB = await withPage(server, tabB, async () => {
    // Tab B enters the game while A still holds and reports presence before opening the stream.
    const presence = await stateFetch('/api/web-presence', postJson({ viewerId: 'viewer-b', interest: ObservationInterest.COMBAT_PAGE, mode: 'high' }));
    assert.equal(presence.status, 200);
    // A report names nobody the stream has admitted, so it registers nothing.
    assert.equal(registry.demand(30).viewerCount, 1, 'a presence report before the stream registers no viewer');
    assert.equal([...broker.viewers].some(v => v.presenceId === 'viewer-b'), false);
    // The guard is unchanged for game state: B cannot write before its stream holds the character.
    assert.equal((await startCommand()).status, 409);
  });
  // r3 MINOR-1: B never held the character, so that 409 does not lock B; its stream takes over next.
  assert.equal(lockedB, 0);
  assert.equal(tabB.session.isTaken(), false);
  broker.takeFrom(streamA.viewer, tokenB);
  const streamB = open(tokenB);
  assert.equal(streamB.accepted, true);
  streamB.viewer.presenceId = 'viewer-b';
  assert.equal(registry.demand(30).viewerCount, 1, 'the admitted stream is the watcher');
  // The stream heartbeat writes nothing (F018): the broker's own heartbeat calls no presence callback.
  assert.equal(broker.onViewerHeartbeat, null, 'the heartbeat performs no presence work');
  const seen = streamB.response.writes.length;
  broker.start();
  const beat = await new Promise(resolve => {
    const timer = setInterval(() => { if (streamB.response.writes.length > seen) { clearInterval(timer); resolve(true); } }, 20);
    setTimeout(() => { clearInterval(timer); resolve(false); }, 5000);
  });
  assert.equal(beat, true, 'the broker heartbeat actually fired');
  assert.equal(registry.demand(30).viewerCount, 1, 'a heartbeat neither adds nor drops the watcher');
  // Presence disappears with the stream's own close, not a substitute: the closed viewer itself is gone.
  broker.close(streamB.viewer);
  assert.equal([...broker.viewers].some(v => v.presenceId === 'viewer-b'), false, 'presence disappears when the stream closes');
  assert.equal(registry.demand(30).viewerCount, 0, 'presence disappears when the stream closes');
  const lockedA = await withPage(server, tabA, async () => { assert.equal((await startCommand()).status, 409); });
  assert.equal(lockedA, 1);
  tabB.session.accepted();
  assert.equal((await withPage(server, tabB, async () => { assert.equal((await startCommand()).status, 202); })), 0);
  for (const viewer of [...broker.viewers]) broker.close(viewer);
  relay.stop();
});

// #216 r3 MINOR-1: a tab whose stream has not been accepted yet (refresh restoring a service window, a duplicated
// tab) may write before its subscription takes the character over. The real guard still refuses that write (409),
// but the tab never held the character: it must not lock itself; its own subscription takes over (newest wins).
// Real StateSseBroker.subscribe over the PaNotifyRelay; a stream is accepted on its first full (app.js accepted()).
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function liveStreams() {
  const { PaNotifyRelay } = await import('../ops/ro-stack/pa-notify-relay.mjs');
  const { FakeHub } = await import('./g211-notify-fixtures.mjs');
  const transport = new FakeHub().connect();
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  const broker = new StateSseBroker({ relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 30 } } }) });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const open = async session => {
    const response = { writes: [], writeHead() {}, write(chunk) { response.writes.push(String(chunk)); return true; },
      end() { response.writableEnded = true; }, once() {} };
    const { token, resume } = session.connect();
    broker.subscribe({ response, accountId: 20, characterId: 30, optIn: true, token, resume });
    await sleep(10);
    if (response.writes.some(chunk => chunk.includes('event: full\n'))) session.accepted();
    return response;
  };
  const taken = response => response.writes.some(chunk => chunk.includes('event: taken\n'));
  return { broker, open, taken, server: liveHandler(broker, { '/api/ro/agents/30/ownership': { ownership: { charId: 30, agentMode: 'SERVICE_FAILED' } } }),
    stop: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}
// Service window restore (service-entry.mjs restore → ServiceEntrySession.enter {restore:true}): GET ownership, then a write.
async function restoreServiceWindow() {
  const { ServiceEntrySession } = await import(dashboardModule('service-entry-session.mjs'));
  return new ServiceEntrySession({ storage: memoryStorage() }).enter('KAFRA', 30, () => 'ended', { restore: true });
}

test('refresh restoring a service window: a write before the new stream is accepted does not lock the new tab (#216 r3 MINOR-1)', async () => {
  const live = await liveStreams();
  try {
    // The page before the refresh still holds: its stream close has not reached the server yet.
    const before = await appTab(live.server, 'page-before-1234');
    await live.open(before.session);
    const after = await appTab(live.server, 'page-after-12345');
    assert.equal(await withPage(live.server, after, restoreServiceWindow), 0, 'the refreshed page is not locked');
    assert.deepEqual(live.server.replies.map(r => [r.path, r.status, r.code]), [['/api/automation', 409, 'state_session_taken']]);
    assert.equal(live.server.replies[0].body.action, 'stop');
    // An app.js api() write in the same window fails as retryable, still without locking.
    assert.equal(await withPage(live.server, after, () => assert.rejects(after.api('/api/automation', postJson({ action: 'start' })),
      { status: 409, code: 'state_session_taken', message: '連線接手中，請稍後再試' })), 0);
    assert.equal(after.session.isTaken(), false);
    // Its stream subscribes as a new connection and takes the character over.
    const stream = await live.open(after.session);
    assert.equal(stream.writes.some(chunk => chunk.includes('event: full\n')), true);
    assert.equal(live.broker.canWrite(30, 'page-after-12345'), true);
    assert.equal((await withPage(live.server, after, () => after.api('/api/automation', postJson({ action: 'start' })))), 0);
    assert.equal(live.server.replies.at(-1).status, 202);
  } finally { live.stop(); }
});

test('duplicated tab: its early write is refused without locking it; the old tab locks only after losing (#216 r3 MINOR-1)', async () => {
  const live = await liveStreams();
  try {
    const original = await appTab(live.server, 'tab-original-123'), copy = await appTab(live.server, 'tab-duplicate-12');
    const originalStream = await live.open(original.session);
    // The duplicate copies sessionStorage, so it restores the same service window while the original still holds.
    assert.equal(await withPage(live.server, copy, restoreServiceWindow), 0, 'the duplicate is not locked');
    assert.equal(live.server.replies.at(-1).status, 409);
    assert.equal(original.locked(), 0);
    await live.open(copy.session);
    assert.equal(live.taken(originalStream), true, 'newest connection wins');
    // The original held the character and lost it: its write is refused and locks it (the takeover dialog).
    await withPage(live.server, original, () => assert.rejects(original.api('/api/automation', postJson({ action: 'start' }))));
    assert.equal(live.server.replies.at(-1).status, 409);
    assert.equal(original.locked(), 1);
    assert.equal((await withPage(live.server, copy, () => copy.api('/api/automation', postJson({ action: 'start' })))), 0);
    assert.equal(live.server.replies.at(-1).status, 202);
  } finally { live.stop(); }
});

test('a tab whose stream really subscribed: every module write path is 202/not 409, a missing commandId is 422 (#216 r3)', async () => {
  const live = await liveStreams();
  try {
    const tab = await appTab(live.server, 'tab-subscribed-1');
    await live.open(tab.session);
    assert.equal(tab.session.connect().resume, true, 'stream accepted');
    const paths = await moduleWritePaths(), sent = {};
    const { serviceRequest } = await import(dashboardModule('service-entry-session.mjs'));
    const { stateFetch } = await import(dashboardModule('state-write.mjs'));
    const locked = await withPage(live.server, tab, async () => {
      for (const [name, send] of Object.entries(paths)) {
        const before = live.server.replies.length;
        await send(live.server);
        sent[name] = live.server.replies.slice(before);
      }
      sent.api = live.server.replies.length;
      await tab.api('/api/automation', postJson({ action: 'start' }));
      sent.api = live.server.replies.slice(sent.api);
      const before = live.server.replies.length;
      await assert.rejects(serviceRequest('/api/ro/agents/30/ownership/commands', postJson({ action: 'service_enter', serviceKind: 'KAFRA' })), { status: 422 });
      await assert.rejects(serviceRequest('/api/automation', postJson({ action: 'stop' })), { status: 422 });
      await stateFetch('/api/world-map-teleport', postJson({ targetMap: 'prontera' }));
      await stateFetch('/api/gacha/draw', postJson({ machine: 'x', count: 1 }));
      sent.missing = live.server.replies.slice(before);
    });
    for (const [name, replies] of Object.entries(sent).filter(([name]) => name !== 'missing')) {
      assert.equal(replies.length, 1, `${name} sends exactly one write`);
      assert.equal(replies[0].token, 'tab-subscribed-1', `${name} carries the stream token`);
      assert.notEqual(replies[0].status, 409, `${name} ${replies[0].path} refused as another tab`);
      if (/\/ownership\/commands$|^\/api\/automation$|^\/api\/world-map-teleport$/.test(replies[0].path))
        assert.equal(replies[0].status, 202, `${name} ${replies[0].path}`);
    }
    assert.deepEqual(sent.missing.map(r => [r.path, r.status]), [['/api/ro/agents/30/ownership/commands', 422],
      ['/api/automation', 422], ['/api/world-map-teleport', 422], ['/api/gacha/draw', 422]]);
    assert.equal(locked, 0);
    assert.equal(tab.session.isTaken(), false);
  } finally { live.stop(); }
});

test('standalone service page: a 409 before its first full keeps it connecting; after the full a 409 locks it (#216 r3 MINOR-1)', async () => {
  const live = await liveStreams();
  const { connectServicePush } = await import(dashboardModule('service-push.mjs'));
  const { stateFetch } = await import(dashboardModule('state-write.mjs'));
  const streams = [], noop = { addEventListener() {}, removeEventListener() {} };
  const page = connectServicePush({ characterId: 30, documentImpl: { hidden: false, ...noop }, windowImpl: noop, newToken: () => 'service-page-123',
    setTimer: () => null, clearTimer() {},
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const write = () => stateFetch('/api/gacha/draw', postJson({ machine: 'x', count: 1, commandId: randomUUID() }));
  const saved = globalThis.fetch;
  try {
    const holder = await appTab(live.server, 'main-tab-1234567');
    await live.open(holder.session);
    globalThis.fetch = live.server.fetch;
    assert.equal((await write()).status, 409);
    assert.equal(streams[0].closed, undefined, 'still connecting');
    streams[0].handlers.full({ data: JSON.stringify({ v: 1, cid: 30, epoch: 'e1', seq: 1, f: {} }) });
    assert.equal(page.isLocked(), false, 'its first full is accepted');
    assert.equal((await write()).status, 409);
    assert.equal(streams[0].closed, true);
    assert.equal(page.isLocked(), true);
  } finally { globalThis.fetch = saved; page.stop(); live.stop(); }
});
