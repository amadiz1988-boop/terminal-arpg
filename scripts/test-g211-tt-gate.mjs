// W-GATE G0: real runtime table lookup and write authority, no source scanner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { COMMAND_TABLE, nativeActionsOf, ownershipActionsFrom } from '../ops/ro-stack/command-table.mjs';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { GACHA_ACTIONS } from '../ops/ro-stack/gacha-transaction.mjs';
const { createCommandGate, commandWriteGrant, serverCommandGrant, SERVER_SOURCES } = await import(process.env.G211_GATE_MODULE ?? '../ops/ro-stack/command-gate.mjs');
const { enqueueCommand } = await import(process.env.G211_WRITER_MODULE ?? '../ops/ro-stack/command-queue-writer.mjs');
import { NON_COMMAND_ROUTES } from '../ops/ro-stack/route-table.mjs';
import { runWithHandlerNativeWaitContext, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const gate = () => createCommandGate({ mode: 'enforce' });
const sample = path => path.replaceAll(':id', '123').replaceAll(':uuid', '123e4567-e89b-42d3-a456-000000000001').replaceAll(':key', 'test-key').replaceAll(':voice', 'voice-id');
const row = action => ({ commandId: '123e4567-e89b-42d3-a456-000000000001', charId: 7, action,
  payload: '{}', payloadHash: 'a'.repeat(64), expectedRevision: 1 });
const sqlRig = () => { const queries = []; return { queries, sql: async (...args) => { queries.push(args); return '1'; } }; };
const write = (action, db, grant = commandWriteGrant(action)) => enqueueCommand(grant, row(action), { sql: db.sql, escapeSql: String });
const routes = [...COMMAND_TABLE, ...NON_COMMAND_ROUTES];
// Collision exceptions come from the data, never from the lookup implementation under test.
const declared = routes.map(entry => ({ method: entry.method, pattern: new RegExp(entry.pattern ?? '^' + entry.path.split('/').map(part => {
  if (part === ':id') return '[0-9]+';
  if (part === ':uuid') return '[0-9a-f-]{36}';
  if (part === ':key') return '[A-Za-z0-9._:-]{1,96}';
  return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}).join('/') + '$') }));
const isDeclared = (method, path) => declared.some(entry => entry.method === method && entry.pattern.test(path));
const run = (g, method, path, body = {}, handler = () => ({ status: 202 })) => g.dispatch({ method, path, body }, handler);

for (const entry of routes) {
  test(`GATE_FALSE_404: ${entry.method} ${entry.path} ${entry.id ?? ''}`, async () => {
    const result = await run(gate(), entry.method, sample(entry.path), entry.match ?? {});
    assert.notEqual(result.status, 404);
  });
  test(`GATE_404: mutations ${entry.method} ${entry.path} ${entry.id ?? ''}`, async () => {
    const g = gate(), path = sample(entry.path);
    const variants = [path + '/x', path + '/', path.slice(0, -1) + '~', '/api/' + path.slice(5).toUpperCase(), path.replace('/api/', '/api/%2F')];
    if (entry.path.includes(':id')) variants.push(path.replace('123', 'not-a-number'));
    for (const changed of variants) {
      if (isDeclared(entry.method, changed)) continue;
      let calls = 0;
      const result = await run(g, entry.method, changed, {}, () => { calls++; });
      assert.deepEqual(result, { status: 404, body: { error: 'route_not_registered' } }, changed);
      assert.equal(calls, 0);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      if (isDeclared(method, path)) continue;
      let calls = 0;
      assert.equal((await run(g, method, path, {}, () => { calls++; })).status, 404);
      assert.equal(calls, 0);
    }
  });
}

test('GATE_404: seed 0x211, 200 unknown paths × four write methods, 0 handlers/SQL', async () => {
  const g = gate(), db = sqlRig(); let seed = 0x211, handlers = 0;
  for (let i = 0; i < 200; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const result = await run(g, method, `/api/unregistered-${seed.toString(16)}`, {}, () => { handlers++; return db.sql('unexpected'); });
      assert.equal(result.status, 404);
    }
  }
  assert.equal(handlers, 0); assert.equal(db.queries.length, 0);
});

test('GATE_ACTION: browser cannot send server-only or unknown ownership actions', async () => {
  const g = gate(), db = sqlRig();
  const playerActions = new Set(COMMAND_TABLE.filter(entry => entry.path === '/api/ro/agents/:id/ownership/commands').map(entry => entry.match.action));
  const actions = new Set([...ownershipActionsFrom({ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION }), ...EMOTION_ACTIONS, ...GACHA_ACTIONS, 'unknown']);
  for (const action of [...actions].filter(action => !playerActions.has(action))) {
    let handlers = 0;
    const result = await run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action }, () => { handlers++; return db.sql('unexpected'); });
    assert.deepEqual(result, { status: 404, body: { error: 'command_not_registered' } });
    assert.equal(handlers, 0);
  }
  assert.equal(db.queries.length, 0);
});

test('GATE_ACTION: registered Web abandon control can only write a terminal, never enqueue Native work', async () => {
  const g = gate(), db = sqlRig();
  await run(g, 'POST', '/api/ro/agents/7/ownership/commands', {action: 'abandon'}, async () => {
    const grant = commandWriteGrant('abandon');
    for (const options of [{}, {parameterized: true}, {recovery: {sessionId: 's', accountId: 3}}]) {
      await assert.rejects(async () => enqueueCommand(grant, {...row('abandon'), ...options}, {sql: db.sql, ...options}));
      assert.equal(db.queries.length, 0);
    }
    await assert.rejects(async () => write('service_shop_buy', db), /COMMAND_WRITE_UNGRANTED/);
    await enqueueCommand(grant, {...row('abandon'), abandon: true}, {sql: db.sql});
    assert.equal(db.queries.length, 1);
    assert.match(db.queries[0][0], /,'ABANDONED','COMMAND_NOT_DELIVERED',CURRENT_TIMESTAMP\(3\),CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/);
    assert.doesNotMatch(db.queries[0][0], /QUEUED|UPDATE|SELECT .* FROM/);
    for (const options of [{parameterized: true}, {recovery: {sessionId: 's', accountId: 3}}]) {
      await assert.rejects(async () => enqueueCommand(grant, {...row('abandon'), abandon: true, ...options}, {sql: db.sql, ...options}));
      assert.equal(db.queries.length, 1);
    }
  });
});

test('GATE_WRITE: no ticket, forged ticket, mismatched action, GET/delegated writes have 0 SQL', async () => {
  const db = sqlRig(), g = gate();
  for (const grant of [null, {}, Object.freeze({ action: 'use_item', rowId: 'item.use' })])
    await assert.rejects(async () => write('use_item', db, grant), /COMMAND_WRITE_UNGRANTED/);
  await run(g, 'POST', '/api/item-action', { action: 'use' }, async () => {
    await write('use_item', db);
    await assert.rejects(async () => write('equip_item', db, commandWriteGrant('use_item')), /COMMAND_WRITE_UNGRANTED/);
    await assert.rejects(async () => write('equip_item', db), /COMMAND_WRITE_UNGRANTED/);
  });
  assert.equal(db.queries.length, 1);
  db.queries.length = 0;
  await assert.rejects(run(g, 'GET', '/api/health', {}, () => write('use_item', db)), /COMMAND_WRITE_UNGRANTED/);
  await assert.rejects(run(g, 'POST', '/api/preferences', {}, () => write('use_item', db)), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 0);
  await assert.rejects(async () => serverCommandGrant('not.registered', 'use_item'), /COMMAND_WRITE_UNGRANTED/);
});

test('GATE_WRITE: every command row grants its own native actions; web rows grant none', async () => {
  const g = gate(), db = sqlRig();
  for (const entry of COMMAND_TABLE) {
    await run(g, entry.method, sample(entry.path), entry.match ?? {}, async () => {
      for (const action of nativeActionsOf(entry)) await write(action, db);
      await assert.rejects(async () => write('not_registered', db), /COMMAND_WRITE_UNGRANTED/);
    });
  }
  assert.equal(db.queries.length, COMMAND_TABLE.reduce((n, r) => n + nativeActionsOf(r).length, 0));
});

test('GATE_WRITE: all registered server sources have explicit actions and one write each', async () => {
  const db = sqlRig(); let count = 0;
  for (const source of SERVER_SOURCES) {
    assert.ok(source.id && source.why && source.owner && source.until && source.source);
    for (const action of source.actions) { await write(action, db, serverCommandGrant(source.id, action)); count++; }
    await assert.rejects(async () => serverCommandGrant(source.id, 'unknown'), /COMMAND_WRITE_UNGRANTED/);
  }
  assert.equal(db.queries.length, count);
});

test('GATE_LOG: default allows unknown route/action but issues no fabricated ticket; bounded newest logs', async () => {
  const g = createCommandGate(); let handlers = 0;
  for (let i = 0; i < 100; i++) await run(g, 'POST', '/api/' + 'x'.repeat(150) + i, {}, () => { handlers++; });
  await run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action: 'claim_agent' }, () => { handlers++; });
  const stats = g.stats();
  assert.equal(handlers, 101); assert.equal(stats.route_not_registered, 100); assert.equal(stats.command_not_registered, 1);
  assert.equal(stats.records.length, 64); assert.equal(stats.lost, 37);
  assert.ok(stats.records.every(record => record.path.length <= 96 && /^\d{4}-\d{2}-\d{2}T/.test(record.at)));
  assert.equal(stats.records.at(-1).code, 'command_not_registered');
});

test('GATE_ORDER: actual dashboard entry rejects before OAuth, account resolution or delegated handlers', async () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('const dashboardServer = createServer(');
  const end = source.indexOf('\nlet dashboardShuttingDown', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const door = gate();
  const context = { URL, performance, commandGate: door, runWithHandlerNativeWaitContext, requestBody: async () => ({}),
    json: (_response, status, body) => ({ status, body }),
    runWithWebLatencyTrace: (_request, _response, run) => run(),
    compressReadonly: (_request, _response, run) => run(),
    createServer: handler => ({ listen() {}, handler }),
    handleDashboardRequest: () => calls.push('handler') };
  assert.equal(context.runWithHandlerNativeWaitContext, runWithHandlerNativeWaitContext, 'entry fixture uses the real Native wait scope');
  const server = vm.runInNewContext(source.slice(start, end) + '\ndashboardServer', context);
  const result = await server.handler({ url: '/api/not-registered', method: 'POST', headers: { host: 'fixture' } }, { once() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 404, body: { error: 'route_not_registered' } });
  assert.deepEqual(calls, []);
});

test('GATE_SCOPE: tickets cannot escape or cross concurrent requests; GET cannot claim a server source', async () => {
  const g = gate(), db = sqlRig(); let saved, resume;
  await run(g, 'POST', '/api/item-action', { action: 'use' }, () => {
    saved = commandWriteGrant('use_item'); resume = AsyncLocalStorage.snapshot();
  });
  await assert.rejects(async () => write('use_item', db, saved), /COMMAND_WRITE_UNGRANTED/);
  await assert.rejects(async () => resume(() => write('use_item', db, saved)), /COMMAND_WRITE_UNGRANTED/);
  await run(g, 'POST', '/api/item-action', { action: 'use' }, async () => {
    const grant = commandWriteGrant('use_item');
    await assert.rejects(async () => write('use_item', db, { ...grant }), /COMMAND_WRITE_UNGRANTED/);
    await assert.rejects(run(g, 'POST', '/api/item-action', { action: 'equip' }, () => write('use_item', db, grant)), /COMMAND_WRITE_UNGRANTED/);
    await write('use_item', db, grant);
  });
  for (const path of ['/api/health', '/api/preferences']) await assert.rejects(run(g, path.endsWith('health') ? 'GET' : 'POST', path, {},
    () => write('auction_mail_prune', db, serverCommandGrant('auction.prune', 'auction_mail_prune'))), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 1);
});

test('GATE_SCOPE_STANDALONE: background tickets cannot enter GET, delegated or command requests', async () => {
  const g = gate(), db = sqlRig(), grant = serverCommandGrant('auction.prune', 'auction_mail_prune');
  for (const [method, path, body] of [['GET', '/api/health', {}], ['POST', '/api/preferences', {}],
    ['POST', '/api/auction/mail/text', {}], ['POST', '/api/item-action', { action: 'use' }]]) {
    await assert.rejects(run(g, method, path, body, () => write('auction_mail_prune', db, grant)), /COMMAND_WRITE_UNGRANTED/);
    assert.equal(db.queries.length, 0);
  }
  await write('auction_mail_prune', db, grant);
  assert.equal(db.queries.length, 1);
});

test('GATE_DIALECT: a valid player ticket cannot select a server-only INSERT form', async () => {
  const db = sqlRig();
  await run(gate(), 'POST', '/api/item-action', { action: 'use' }, async () => {
    for (const options of [{ parameterized: true }, {}]) {
      const data = { ...row('use_item'), ...(!options.parameterized ? { recovery: { sessionId: 'x', accountId: 1 } } : {}) };
      await assert.rejects(async () => enqueueCommand(commandWriteGrant('use_item'), data, { sql: db.sql, ...options }), /COMMAND_WRITE_UNGRANTED/);
    }
  });
  assert.equal(db.queries.length, 0);
});

test('GATE_BOUNDARY: numeric ids and exact route endings are mandatory, no prefix wildcard', async () => {
  const g = gate();
  for (const path of ['/api/ro/agents/no/ownership/commands', '/api/ro/agents/7/ownership/commands/x',
    '/api/admin/not-registered', '/api/auction/not-registered', '/api/item-action/', '/api/ITEM-ACTION', '/api/%69tem-action']) {
    let handlers = 0;
    assert.deepEqual(await run(g, 'POST', path, { action: 'service_enter' }, () => { handlers++; }),
      { status: 404, body: { error: 'route_not_registered' } }, path);
    assert.equal(handlers, 0);
  }
});

test('GATE_BODY: malformed or oversized command body returns JSON without entering handler', async () => {
  const g = gate(); let handlers = 0;
  for (const statusCode of [400, 413]) {
    const result = await g.request({ method: 'POST', url: '/api/item-action', headers: {} }, {},
      async () => { throw Object.assign(new Error('body invalid'), { statusCode }); },
      (_response, status, body) => ({ status, body }), () => { handlers++; });
    assert.equal(result.status, statusCode);
  }
  assert.equal(handlers, 0);
});

test('GATE_LOG_WRITE: Q5 observation preserves only existing actions on a registered ownership route', async () => {
  const db = sqlRig(), g = createCommandGate({ mode: 'log' });
  await run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action: 'claim_agent' }, () => write('claim_agent', db));
  await assert.rejects(run(g, 'POST', '/api/missing', { action: 'claim_agent' }, () => write('claim_agent', db)), /COMMAND_WRITE_UNGRANTED/);
  await assert.rejects(run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action: 'not_registered' },
    () => write('not_registered', db)), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 1);
});

// M1 (a): a registered, still-valid request whose action is missing from the inventory is a census gap.
// log records wouldRefuse and lets the write through; enforce throws. Forged, expired, GET and out-of-request writes stay refused.
test('GATE_LOG_CENSUS: log records and allows an unlisted action inside a registered request; enforce throws', async () => {
  const db = sqlRig(), logGate = createCommandGate({ mode: 'log' });
  await run(logGate, 'POST', '/api/item-action', { action: 'use' }, () => write('not_in_inventory', db));
  assert.equal(db.queries.length, 1);
  const census = logGate.stats().writeAuthority;
  assert.equal(census.wouldRefuse, 1);
  assert.equal(census.refused, 0);
  assert.equal(census.records.at(-1).action, 'not_in_inventory');
  assert.match(census.records.at(-1).at, /^\d{4}-\d{2}-\d{2}T/);
  await assert.rejects(async () => write('not_in_inventory', db), /COMMAND_WRITE_UNGRANTED/);
  const forged = Object.freeze({ action: 'not_in_inventory', rowId: 'item.use' });
  await assert.rejects(run(logGate, 'POST', '/api/item-action', { action: 'use' },
    () => write('not_in_inventory', db, forged)), /COMMAND_WRITE_UNGRANTED/);
  let expired;
  await run(logGate, 'POST', '/api/item-action', { action: 'use' }, () => { expired = commandWriteGrant('use_item'); });
  await assert.rejects(async () => write('use_item', db, expired), /COMMAND_WRITE_UNGRANTED/);
  await assert.rejects(run(logGate, 'GET', '/api/health', {}, () => write('use_item', db)), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 1);
  // The forged ticket and the GET are inside this gate. The no-request write and the expired ticket have no scope, so they
  // stay refused without landing on a gate's books.
  assert.equal(logGate.stats().writeAuthority.refused, 2);
  assert.equal(logGate.stats().writeAuthority.wouldRefuse, 1);
  const enforceGate = createCommandGate({ mode: 'enforce' });
  await assert.rejects(run(enforceGate, 'POST', '/api/item-action', { action: 'use' },
    () => write('not_in_inventory', db)), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 1);
  assert.equal(enforceGate.stats().writeAuthority.wouldRefuse, 0);
  assert.equal(enforceGate.stats().writeAuthority.refused, 1);
});

// m1: the handler matches a UUID case-insensitively; the front door must admit the same spelling.
test('GATE_CASE: admin UUID routes admit the uppercase spelling the handler already accepts', async () => {
  const g = gate();
  const upper = '123E4567-E89B-42D3-A456-000000000001';
  for (const path of [`/api/admin/support-sessions/${upper}/revoke`]) {
    let calls = 0;
    const result = await run(g, 'POST', path, {}, () => { calls++; return { status: 202 }; });
    assert.notEqual(result.status, 404, path);
    assert.equal(calls, 1, path);
  }
});

const dashboardSource = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/social-chat.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
function extractProductionHelper(name, end, context) {
  const start = dashboardSource.indexOf('async function ' + name + '(');
  const finish = dashboardSource.indexOf(end, start);
  assert.ok(start >= 0 && finish > start);
  return vm.runInNewContext(dashboardSource.slice(start, finish) + '\n' + name, context);
}
for (const action of ['next', 'close']) test('GATE_FANOUT: real first-job ' + action, async () => {
  const db = sqlRig();
  const bindings = {
    STATE_REVISION: Symbol('push-mirror.revision'),
    firstJobContent: { academy: {} }, readAgentStateRow: async () => assert.fail('first-job acceptance must not read state'),
    queueOwnershipCommand: async (_account, _id, body) => {
      await write(body.action, db);
      assert.equal(body.expectedRevision, bindings.STATE_REVISION, 'first-job uses the push mirror revision token');
      return { commandId: row().commandId };
    },
  };
  assert.equal(typeof bindings.STATE_REVISION, 'symbol', 'first-job fixture supplies the mirror revision token');
  const handler = extractProductionHelper('queueServerAgentJobChange', 'async function readSocialEvents(', bindings);
  await run(gate(), 'POST', '/api/job-change', {}, () => handler({ characterId: 7 }, { action }));
  assert.equal(db.queries.length, 1);
});
// W-HUNT-a: the player routes /api/grind-target and /api/automation no longer reach the rainbow coordinator (one admission,
// test-w-hunt-a-admission.mjs); only the admin transports still do (W-HUNT-b).
for (const path of ['/api/admin/characters/7/grind-target', '/api/admin/characters/7/agent/farm'])
  for (const branch of ['teleport', 'supply', 'arrived']) test('GATE_FANOUT: real farm ' + branch + ' via ' + path, async () => {
    const db = sqlRig();
    const bindings = {
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      farmOperations: { owns: () => true, activation: () => null }, teleportStepCommandId: () => row().commandId,
      playerWorldMapProjection: { farmRows: new Map([['target', { kind: 'farm', farmSelectionAvailable: true, landing: { x: 1, y: 1 } }]]) },
      nativeSupplyPolicyCommandEnabled: branch === 'supply', ensureIdleFarmSupplyPolicy: async (_a, controller) => controller,
      readFarmMapSupplyPreflight: async () => ({ allowed: false, reason: 'SUPPLY_REQUIRED' }),
      nativeSupplyServicePlan: async () => ({}), loadNativeSupplyPolicy: async () => ({}), buildCanonicalFarmRules: async () => ({}),
      playerWorldMapAvailability: async () => ({ maps: [{ map: 'target' }] }), worldMapSelectionRefusal: () => null,
      farmSelectionActivation: async () => ({}), writePersistedRelocation: async () => {}, clearPersistedRelocation: async () => {},
      readFile: async () => JSON.stringify({ mapId: 'origin', source: 'PLAYER' }), unlink: async () => {},
      writeJsonAtomic: async () => {}, join: () => '', instancesRoot: '', instanceId: () => '', observationConfigCache: new Map(),
      // W3-HF4: the grind-target commit section's module-level state and the real record normaliser
      grindTargetCommits: new Map(),
      normalizeGrindTarget: dashboardSource.includes('\nfunction normalizeGrindTarget(') ? vm.runInNewContext(dashboardSource.slice(
        dashboardSource.indexOf('\nfunction normalizeGrindTarget('), dashboardSource.indexOf('\nasync function readCharacterSavePoint(')) + '\nnormalizeGrindTarget',
        { FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER' }, Object, String, Number }) : undefined,
      coordinatorDeadlineMsForRouteSteps: () => 1,
      queueArrivedFarmActivation: async () => { await write('start_farm', db); return { commandId: row().commandId }; },
      FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER' }, mapRoutingIndex: {}, Date,
      queueOwnershipCommand: async (_account, _id, body) => {
        await write(body.action, db);
        return { commandId: row().commandId };
      },
    };
    assert.equal(bindings.assertHandlerNativeWaitAllowed, assertHandlerNativeWaitAllowed, 'farm fixture uses the real wait assertion');
    assert.equal(bindings.withLegacyHandlerNativeWaitPermit, withLegacyHandlerNativeWaitPermit, 'farm fixture uses real exact permits');
    const handler = extractProductionHelper('queuePlayerWorldMapTeleport', '\nconst auctionService = createAuctionService(', bindings);
    await run(gate(), 'POST', path, { action: 'start' }, () => handler({ characterId: 7, accountId: 1 },
      { agentMode: 'PERSISTENT_IDLE', revision: 1, liveStatus: { fresh: true, map: branch === 'arrived' ? 'target' : 'origin' } }, 'target'));
    assert.equal(db.queries.length, 1);
  });
for (const action of ['unload', 'reload']) test('GATE_DELEGATED: existing fixture lifecycle ' + action, async () => {
  let calls = 0;
  const result = await run(gate(), 'POST', '/api/admin/test-fixture/characters/7/' + action, {}, () => { calls++; return { status: 202 }; });
  assert.equal(result.status, 202);
  assert.equal(calls, 1);
});

test('GATE_WRITER_LEAK: production INSERT command text exists only in the authority writer', () => {
  const root = new URL('../ops/', import.meta.url), hits = [];
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'tests' || entry.name === 'node_modules') continue;
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.mjs') && /INSERT\s+(?:IGNORE\s+)?INTO\s+persistent_agent_command\b/i.test(readFileSync(path, 'utf8'))) hits.push(path.pathname);
    }
  }
  visit(root);
  assert.equal(hits.length, 1, hits.join('\n'));
  assert.ok(hits[0].endsWith('/command-queue-writer.mjs'));
});
