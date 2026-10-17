import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createItemActionAdmission, isPlayerCommandRoute, hasClientPath } from '../ops/ro-stack/item-action-admission.mjs';

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const account = { accountId: 20, characterId: 30 };
const input = () => ({ action: 'use', inventoryIndex: 2, inventoryGeneration: 7, commandId: randomUUID() });
const setup = (options = {}) => {
  let calls = 0;
  const submit = createItemActionAdmission({ HttpError,
    queueItemAction: async (_account, body) => { calls++; return { commandId: body.commandId, status: 'QUEUED' }; },
    ...options });
  return { submit, calls: () => calls };
};

test('same UUID/payload, including simultaneous duplicates, executes once and returns original result', async () => {
  const f = setup(), body = input();
  const replies = await Promise.all(Array.from({ length: 20 }, () => f.submit(account, body)));
  assert.equal(f.calls(), 1);
  for (const reply of replies) assert.equal(reply, replies[0]);
  assert.equal(await f.submit(account, body), replies[0]);
});
test('same UUID with a different payload conflicts before any second execution', async () => {
  const f = setup(), body = input();
  const first = f.submit(account, body);
  await assert.rejects(f.submit(account, { ...body, inventoryIndex: 3 }), { status: 409, message: 'idempotency_conflict' });
  await first;
  await assert.rejects(f.submit(account, { ...body, expectedRevision: 8 }), { status: 409 });
  assert.equal(f.calls(), 1);
});
test('object key order and UUID case do not change identity', async () => {
  const f = setup(), body = input();
  const first = await f.submit(account, body);
  assert.equal(await f.submit(account, { commandId: body.commandId.toUpperCase(), inventoryGeneration: 7,
    inventoryIndex: 2, action: 'use' }), first);
});
test('missing commandId is rejected without executing', async () => {
  const f = setup(), { commandId, ...body } = input();
  await assert.rejects(f.submit(account, body), { status: 422, message: 'invalid_command_id' });
  assert.equal(f.calls(), 0);
});

test('malformed explicit UUID is rejected without executing', async () => {
  const f = setup();
  for (const commandId of ['', 'not-uuid', 1, {}])
    await assert.rejects(f.submit(account, { ...input(), commandId }), { status: 422 });
  assert.equal(f.calls(), 0);
});
test('duplicate result is resolved before inventory changes can invalidate the original action', async () => {
  let present = true, calls = 0;
  const f = setup({ queueItemAction: async () => { calls++; if (!present) throw Error('gone'); present = false; return { used: true }; } });
  const body = input(), first = await f.submit(account, body);
  assert.equal(await f.submit(account, body), first); assert.equal(calls, 1);
});
test('ambiguous operation failure is retained, never repeated', async () => {
  let calls = 0;
  const f = setup({ queueItemAction: async () => { calls++; throw new HttpError(503, 'confirmation_unknown'); } });
  const body = input();
  await assert.rejects(f.submit(account, body), { status: 503 });
  await assert.rejects(f.submit(account, body), { status: 503 });
  assert.equal(calls, 1);
});
test('account and character identities isolate cached replies', async () => {
  const f = setup(), body = input();
  await f.submit(account, body);
  await f.submit({ ...account, characterId: 31 }, body);
  await f.submit({ ...account, accountId: 21 }, body);
  assert.equal(f.calls(), 3);
});
test('bounded store retains active and unexpired requests, then reclaims expired entries', async () => {
  let now = 0, release;
  const f = setup({ maxEntries: 1, now: () => now, retentionMs: 100,
    queueItemAction: () => new Promise(resolve => { release = resolve; }) });
  const body = input(), first = f.submit(account, body);
  await Promise.resolve(); now = 1000;
  await assert.rejects(f.submit(account, input()), { status: 503 });
  release({ accepted: true }); await first;
  await assert.rejects(f.submit(account, input()), { status: 503 });
  now += 100;
  assert.deepEqual(await f.submit(account, input(), async () => ({ next: true })), { next: true });
});
test('all command endpoint namespaces share payload-conflict semantics', async () => {
  const f = setup(), body = input();
  const result = await f.submit(account, body, async (_a, b) => ({ status: 202, data: b }), '/api/skill-point');
  assert.equal(await f.submit(account, body, () => { throw Error('duplicate'); }, '/api/skill-point'), result);
  await assert.rejects(f.submit(account, body, async () => ({}), '/api/npc-dialog'), { status: 409 });
});

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
test('real item route uses admission and returns cached HTTP reply on duplicate requests', async () => {
  const start = source.indexOf("    if (url.pathname === '/api/item-action' && request.method === 'POST') {");
  const block = source.slice(start, source.indexOf('\n    }', start) + 6);
  const f = setup(), body = input(), replies = [];
  const context = { url: { pathname: '/api/item-action' }, request: { method: 'POST' }, account,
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
  const context = { url: { pathname: '/api/saved-town' }, request: { method: 'POST' }, account,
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
    '/api/character-reset', '/api/job-target', '/api/onboarding/resume', '/api/eden/task',
    '/api/eden/enroll', '/api/onboarding/advance', '/api/onboarding/graduate',
    '/api/gacha/draw', '/api/gacha/redeem', '/api/ro/agents/30/ownership/commands',
    '/api/quest-runtime/job-action', '/api/quest-runtime/job-commit', '/api/assassin-quest/commit', '/api/assassin-quest/action'];
  for (const path of paths) {
    const f = setup(), body = input(); let calls = 0;
    const route = vm.runInNewContext(`(async () => { ${core} })`, {
      url: { pathname: path }, request: { method: 'POST' }, account, response: {},
      requestBody: async () => body, isPlayerCommandRoute, submitPlayerCommand: f.submit,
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
});

test('real ownership route rejects client paths and resolves only destination intents', async () => {
  const a = source.indexOf("    if (ownershipCommandsMatch && request.method === 'POST') {");
  const block = source.slice(a, source.indexOf('\n    }', a) + 6);
  let body, calls = 0, captured;
  const context = { ownershipCommandsMatch: ['', '30'], request: { method: 'POST' }, account, hasClientPath,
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
  const c = { URL, performance, HttpError, console: { error: (...args) => { throw args.at(-1); } },
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, sessionAccount: async () => currentAccount,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false,
    stateSseBroker: { canWrite: () => allowWrite }, handleGachaRequest: async () => false,
    queueOwnershipCommand: async () => { throw Error('unexpected native queue'); },
    getOwnershipCommand: async () => null, readGachaNativeModel: async () => null, jobChangeReaders: { readLive: async () => null },
    worldTree: { serviceForRoute: () => null }, discordAccountAuth: { requiresAccessCheck: false },
    playerCommandCap: () => {},
    submitPlayerCommand: f.submit, isPlayerCommandRoute,
    requestBody: async request => request.body,
    queueItemAction: async () => { mutations++; return { commandId: 'original', status: 'QUEUED' }; },
    json: (_r, status, data) => ({ status, data }),
    httpErrorStatus: e => e.status ?? e.statusCode ?? 500,
    codedErrorBody: e => ({ error: e.message }), publicErrorMessage: e => e.message,
  };
  const run = vm.runInNewContext(handler + '\nhandleDashboardRequest', c);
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
  const c = vm.createContext({ performance, Headers, URL, crypto: { randomUUID }, inventoryLoading: false, connectionLock: null, setTimeout, clearTimeout,
    location: { href: 'https://example.test/' }, stateStreamTakenOver: () => { locked++; },
    fetch: async (_url, options) => {
      sent.push(options);
      return { ok: !denied, status: denied ? 409 : 202,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(denied ? { code: 'state_session_taken' } : { ok: true }) };
    }, session: { isTaken: () => false, generation: () => 0, connect: () => ({ token: 'page-token-1234' }) },
  });
  vm.runInContext(code + '\nstateStreamSession = session;', c);
  c.options = { method: 'POST', body: JSON.stringify({ action: 'start' }) };
  await vm.runInContext("api('/api/automation', options)", c);
  await vm.runInContext("api('/api/automation', options)", c);
  assert.equal(sent[0].headers.get('x-state-token'), 'page-token-1234');
  assert.equal(JSON.parse(sent[0].body).commandId, JSON.parse(sent[1].body).commandId);
  assert.match(JSON.parse(sent[0].body).commandId, /^[0-9a-f-]{36}$/);
  denied = true;
  await assert.rejects(vm.runInContext("api('/api/automation', options)", c));
  assert.equal(locked, 1);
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
