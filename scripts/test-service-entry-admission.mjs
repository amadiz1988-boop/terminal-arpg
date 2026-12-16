import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { queueFullResponse, databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { registeredQueue } from './fixtures/command-gate-runtime.mjs';
import { commandGate } from '../ops/ro-stack/command-gate.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { createItemActionAdmission, createPlayerCommandCap, isPlayerCommandRoute, hasClientPath } from '../ops/ro-stack/item-action-admission.mjs';
import { createServiceEntryAdmission, ENTRY_COOLDOWN_MS } from '../ops/ro-stack/service-entry-admission.mjs';
import { serviceEntryPayload, parseServiceEntryReceipt } from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import { createWorldTreeServer } from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { petRouteDisabled, petsDisabledBody } from '../ops/ro-stack/pet-feature.mjs';
import { isGachaAction } from '../ops/ro-stack/gacha-transaction.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { buildCommandView, commandViewSql, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent, requestIntent, withRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { WEB_OWN_ACTIONS } from '../ops/ro-stack/web-own-command-executor.mjs';

// Execute the actual Dashboard HTTP handler and command functions. Only external
// auth/rollout/SQL/I/O dependencies are injected; no Dashboard/runtime is started.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/web-auth-session.mjs', import.meta.url), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source seam: ${start}`);
  return source.slice(a, b);
}
const extracted = [
  between('class HttpError extends Error {', '\nconst serviceEntryAdmission'),
  between('function parseOwnershipCommandRow(', '\nasync function getOwnershipStatusOrNull('),
  between('async function queueServiceEntryCommand(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions ('),
  between('const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES'),
  between('function publicErrorMessage(', '\nconst requestBodyCache'),
  'const requestBodyCache = new WeakMap();',
  between('function requestBody(', '\n}') + '\n}',
  between('function consumeRateLimit(', '\n}') + '\n}',
  between('async function handleDashboardRequest(', '\nconst dashboardServer ='),
].join('\n');
const account = { accountId: 3, characterId: 7 };
const id = n => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`;
const intent = (n = 1, serviceKind = 'MERCHANT', expectedRevision = 20) =>
  ({ action: 'service_enter', commandId: id(n), expectedRevision, serviceKind });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const plain = value => JSON.parse(JSON.stringify(value));

function database() {
  const db = {
    time: 100000, rows: new Map(), queries: [], inserts: 0, gate: null,
    owners: new Map([[7, { accountId: 3, owner: 'SERVER_AGENT', enabled: true, revision: 20 }]]),
  };
  db.sql = async query => {
    db.queries.push(query);
    if (db.gate) await db.gate.promise;
    if (db.fail?.(query)) throw Error('fixture_transport_failure');
    const charId = Number(query.match(/(?:c\.)?char_id=(\d+)/)?.[1]);
    const accountId = Number(query.match(/(?:s\.)?account_id=(\d+)/)?.[1]);
    const commandId = query.match(/(?:c\.)?command_id(?:='| IN \(')([^']+)'/)?.[1]; // G8L-211 W2-A view: command_id IN ('<id>')
    const row = db.rows.get(commandId);
    const owned = row && row.charId === charId && db.owners.get(charId)?.accountId === accountId;
    if (query.startsWith('SELECT c.payload_hash')) return owned ? row.hash : '';
    if (query.startsWith('SELECT char_id,account_id')) {
      const owner = db.owners.get(charId);
      return owner?.accountId === accountId
        ? [charId, accountId, owner.owner, owner.owner, Number(owner.enabled), 'IDLE', owner.revision, '', '', 'fixture'].join('\t') : '';
    }
    const relevant = [...db.rows.values()].filter(r => r.action === 'service_enter' &&
      db.owners.get(r.charId)?.accountId === accountId);
    if (query.startsWith('SELECT c.command_id FROM')) {
      assert.match(query, /NOT IN \('CONFIRMED','REJECTED','CANCELLED'\) LIMIT 1;/);
      assert.match(query, /STRAIGHT_JOIN persistent_agent_command c FORCE INDEX \(ix_agent_command_pending\) ON c.char_id=s.char_id WHERE s.account_id=\d+/);
      assert.doesNotMatch(query, / OR /);
      assert.doesNotMatch(query, /requested_at|serviceKind/);
      return relevant.find(r => !['CONFIRMED', 'REJECTED', 'CANCELLED'].includes(r.status))?.commandId ?? '';
    }
    if (query.startsWith('SELECT GREATEST(1,CEIL')) {
      assert.match(query, /CURRENT_TIMESTAMP\(3\)/);
      assert.match(query, /GREATEST\(c.requested_at,COALESCE\(c.accepted_at,c.requested_at\)\)/);
      assert.match(query, /INTERVAL 750000 MICROSECOND/);
      assert.match(query, /ORDER BY .* DESC LIMIT 1;/);
      const latest = Math.max(-Infinity, ...relevant.map(r => Math.max(r.requestedAt, r.acceptedAt ?? r.requestedAt)));
      return latest + ENTRY_COOLDOWN_MS > db.time ? String(Math.ceil((latest + ENTRY_COOLDOWN_MS - db.time) / 1000)) : '';
    }
    if (query.startsWith('INSERT IGNORE INTO persistent_agent_command')) {
      assert.match(query, /'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/);
      const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/);
      assert.ok(m, query);
      if (!db.rows.has(m[1])) {
        db.inserts++;
        db.rows.set(m[1], { commandId: m[1], charId: Number(m[2]), action: m[3], payload: JSON.parse(m[4]),
          hash: m[5], revision: Number(m[6]), status: 'QUEUED', requestedAt: db.time, seq: db.inserts });
        return `1\t${db.inserts}`;
      }
      return `0\t${db.inserts}`;
    }
    // The private admission view carries payload_hash and the owning account; it is keyed by the global UUID.
    if (query.startsWith('SELECT c.command_id,c.char_id') && query.includes('c.payload_hash,s.account_id')) {
      assert.equal(query, commandViewSql({ ids: [commandId], admission: true }));
      return row ? [row.commandId, row.charId, row.action, row.revision, row.status, '', row.resultingRevision ?? '', '',
        row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '', row.seq, '',
        row.hash, db.owners.get(row.charId)?.accountId].join('\t') : '';
    }
    if (query.startsWith('SELECT c.command_id,c.char_id')) {
      assert.equal(query, commandViewSql({ ids: [commandId], charId, accountId }));
      return owned ? [row.commandId, row.charId, row.action, row.revision, row.status, '', row.resultingRevision ?? '', '',
        // Shared view: receipt at 8, seq at 9, safe intent at 10 (none for these service/stop commands).
        row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '', row.seq, ''].join('\t') : '';
    }
    if (query.startsWith('SELECT HEX(')) return owned && row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '';
    if (query.startsWith('SELECT payload_hash')) return row?.hash ?? '';
    throw Error(`Unexpected SQL: ${query}`);
  };
  db.finish = (commandId = id(1), status = 'CONFIRMED', acceptedAt = db.time) => {
    const row = db.rows.get(commandId);
    Object.assign(row, { status, acceptedAt, resultingRevision: row.revision + 1 });
    row.receipt = { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: row.payload.serviceKind,
      npcName: 'Tool Dealer', targetMap: 'prt_in', x: 126, y: 76, travelMode: 'TELEPORT', ready: true, resultingRevision: row.revision + 1 };
    db.owners.get(row.charId).revision = row.revision + 1;
  };
  return db;
}

function dashboard(db = database(), { gateMode = 'log', ...limits } = {}) {
  const errors = [], gate = createCommandGate({ mode: gateMode });
  const ctx = {
    Error, Number, Buffer, URL, httpErrorStatus, codedErrorBody, handleCrSupplyConfigTest: async () => false, performance, createHash, randomUUID, ENTRY_COOLDOWN_MS,
    activeRequestIntent, commandWriteGrant, enqueueCommand, allocationPayload, admissionVerdict, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    createServiceEntryAdmission: options => createServiceEntryAdmission({ ...options, now: () => db.time, ...limits }),
    AUCTION_ACTIONS, WEB_OWN_ACTIONS, serviceEntryPayload, parseServiceEntryReceipt, sql: db.sql,
    escapeSql: s => String(s).replaceAll("'", "''"), decodeHexText: hex => Buffer.from(hex, 'hex').toString('utf8'),
    farmOperations: { assertCurrent() {db.fenceChecks=(db.fenceChecks||0)+1;if(db.fenceError)throw db.fenceError;}, recordActivation() {} },
    readAuctionEntry: async (sql, actor) => { db.entryActors ??= [];db.entryActors.push(plain(actor));return {charId:actor.characterId, available:false, services:[], consistent:false}; },
    ownershipActions: new Set(['service_enter', 'stop', 'claim_agent', 'release_agent']),
    worldTree: createWorldTreeServer({ HttpError: Error }),
    rolloutGatedActions: new Set(['service_enter', 'claim_agent']),
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production', isKafraAction: () => false, isGachaAction, petRouteDisabled, petsDisabledBody, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION,
    readPersistentAgentRollout: async () => db.rollout ?? { allowed: true },
    // G8L-211 P-ASYNC-Q: queueOwnershipCommand reads the shared rollout gate and builds the fresh view with W2's builder.
    rolloutGate: { read: async () => db.rollout ?? { allowed: true }, allow() {} }, buildCommandView,
    recordRolloutEvent: async () => {},
    console: { error: (...args) => errors.push(args) },
    recordRequestMetric() {}, metricDomain: () => 'test',
    discordRouteHandler: async () => false, googleRouteHandler: async () => false, mutationOriginAllowed: r => r.originAllowed !== false,
    mutationMethods: new Set(['POST', 'PUT', 'DELETE']),
    sessionAccount: async r => r.account, supportContextFromAccount: () => null,
    handleAdminFixtureNavigationRequest: async () => false, handleAdminRescueRequest: async () => false,
    handleGachaRequest: async () => false, gachaLive: async () => null, jobChangeReaders: { readLive: async () => null },
    // G8L-211: command completion hints go to the push broker, not a polling loop.
    // G8L-211: ownership commands now pass the generic player-command cap and per-character
    // replay admission before service-entry admission; both run on the fixture clock.
    isPlayerCommandRoute, hasClientPath, createItemActionAdmission, createPlayerCommandCap, playerCommandNow: () => db.time, log: () => {},
    queueFullResponse, databaseQueueFull, stateSseBroker: { canWrite: () => true, expectWake: (...args) => (db.expectedWakes ??= []).push(args), clearWake: (...args) => (db.clearedWakes ??= []).push(args) },
    notifyPersistentAgentCommand: () => { db.wakes = (db.wakes || 0) + 1; }, handleAdminTestFixtureCommand: async () => false,
    discordAccountAuth: { requiresAccessCheck: false },
    json: (response, status, body, headers = {}) => {
      Object.assign(response, { statusCode: status, body: plain(body), headers });
      response.emit('finish');
      return response;
    },
  };
  ctx.commandResultPush = createCommandResultPush({ sql: db.sql, broker: ctx.stateSseBroker });
  const api = runInNewContext(`${extracted}\nconst serviceEntryAdmission = createServiceEntryAdmission({HttpError});
    const submitPlayerCommand = createItemActionAdmission({ HttpError, now: playerCommandNow });
    const playerCommandCap = createPlayerCommandCap({ consume: (store, key, windowMs, maximum) => consumeRateLimit(store, key, windowMs, maximum, playerCommandNow()), HttpError, log });
    ({queueOwnershipCommand, handleDashboardRequest, requestBody, HttpError});`, ctx);
  const queue = registeredQueue(api.queueOwnershipCommand);
  api.queueOwnershipCommand = (actor, charId, body, ...rest) => withRequestIntent(
    requestIntent(actor, body, `/api/ro/agents/${charId}/ownership/commands`),
    () => queue(actor, charId, body, ...rest));
  const handler = api.handleDashboardRequest;
  api.handleDashboardRequest = (request, response) => (gateMode === 'enforce' ? gate : commandGate).request(
    request, response, api.requestBody, ctx.json,
    () => handler(request, response));
  const handleDashboardRequest = api.handleDashboardRequest;
  return {
    db, errors, ...api, handleDashboardRequest,
    async post(body, identity = account, charId = identity?.characterId ?? 7, extra = {}) {
      const request = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
      Object.assign(request, { url: `/api/ro/agents/${charId}/ownership/commands`, method: 'POST',
        headers: { host: 'fixture.test' }, account: identity, ...extra });
      const response = new EventEmitter();
      await handleDashboardRequest(request, response);
      if (errors.at(-1)?.[1]?.name === 'ReferenceError') throw errors.at(-1)[1];
      assert.ok(response.body, errors.at(-1)?.[1]?.stack);
      return response;
    },
  };
}

test('G0 HTTP fixture rejects an unregistered command before SQL or service admission', async () => {
  const f = dashboard(database(), { gateMode: 'enforce' });
  const reply = await f.post({ ...intent(), action: 'unregistered_test_action' });
  assert.equal(reply.statusCode, 404);
  assert.equal(reply.body.error, 'command_not_registered');
  assert.equal(f.db.queries.length, 0);
  assert.equal(f.db.inserts, 0);
  assert.equal((await f.post(intent())).statusCode, 202);
  assert.equal(f.db.inserts, 1, 'an unknown action cannot poison the legitimate command ID');
});

test('G0 HTTP fixture rejects an unregistered route before SQL', async () => {
  const f = dashboard(database(), { gateMode: 'enforce' });
  const reply = await f.post(intent(), account, 7, { url: '/api/unregistered-test-route' });
  assert.equal(reply.statusCode, 404);
  assert.equal(reply.body.error, 'route_not_registered');
  assert.equal(f.db.queries.length, 0);
});

test('actual POST route: concurrent distinct IDs and alternating services enqueue once; 429 JSON + Retry-After', async () => {
  const f = dashboard();
  const responses = await Promise.all(Array.from({ length: 100 }, (_, i) => f.post(intent(i + 1, ['MERCHANT', 'REFINE', 'KAFRA'][i % 3]))));
  assert.equal(responses.filter(r => r.statusCode === 202).length, 1);
  // G8L-211: the generic per-character player-command cap (10/s) now rejects before service
  // admission; its 429 body is the generic public text. Only the first 10 reach service admission.
  const rejected = responses.filter(r => r.statusCode !== 202);
  for (const r of rejected) {
    assert.equal(r.statusCode, 429);
    assert.ok(Number(r.headers['retry-after']) > 0);
  }
  const capRejected = rejected.filter(r => !/^SERVICE_ENTRY_/.test(r.body.error));
  assert.equal(capRejected.length, 90);
  assert.equal(rejected.length - capRejected.length, 9);
  for (const r of rejected.filter(r => !capRejected.includes(r))) assert.match(r.body.error, /^SERVICE_ENTRY_(BUSY|RATE_LIMIT)$/);
  assert.equal(f.db.inserts, 1);
  assert.equal(f.db.expectedWakes.length, 1, 'enqueue registers one push wake hint, no polling');
  assert.ok(f.db.queries.length <= 9, `bounded SQL: ${f.db.queries.length}`);
});

test('concurrent identical IDs coalesce exact receipt; altered service or revision conflicts before enqueue', async () => {
  const f = dashboard(); f.db.gate = deferred();
  const first = f.queueOwnershipCommand(account, 7, intent());
  const replay = f.queueOwnershipCommand(account, 7, intent());
  await assert.rejects(f.queueOwnershipCommand(account, 7, intent(1, 'REFINE')), { statusCode: 409, message: 'idempotency_conflict' });
  await assert.rejects(f.queueOwnershipCommand(account, 7, intent(1, 'MERCHANT', 21)), { statusCode: 409 });
  f.db.gate.resolve();
  assert.deepEqual(plain(await replay), plain(await first));
  assert.equal(f.db.inserts, 1);
});

test('restart + reconnect retains cooldown, pending guard, and original confirmed receipt without new insert', async () => {
  const db = database(), before = dashboard(db);
  assert.equal((await before.post(intent())).statusCode, 202);
  db.time += 60000;
  const restarted = dashboard(db);
  assert.equal((await restarted.post(intent(2, 'KAFRA'))).body.error, 'SERVICE_ENTRY_BUSY');
  db.finish();
  const confirmed = await restarted.post(intent());
  assert.equal(confirmed.statusCode, 202);
  assert.deepEqual(confirmed.body.command.receipt, db.rows.get(id(1)).receipt);
  // A new intent uses a new commandId: the generic layer pins a rejected id to its first payload.
  assert.equal((await restarted.post(intent(3, 'REFINE', 21))).body.error, 'SERVICE_ENTRY_COOLDOWN');
  assert.equal(db.inserts, 1);
});

test('trusted later accepted_at is conservative: 749ms blocks and exact 750ms permits new service', async () => {
  const db = database(); await dashboard(db).post(intent());
  db.time += 2000; db.finish();
  db.time += 749;
  const f = dashboard(db);
  const denied = await f.post(intent(2, 'REFINE', 21));
  assert.equal(denied.statusCode, 429);
  assert.equal(denied.headers['retry-after'], '1');
  assert.equal(db.inserts, 1);
  db.time += 1;
  assert.equal((await f.post(intent(3, 'KAFRA', 21))).statusCode, 202);
  assert.equal(db.inserts, 2);
});

for (const status of ['QUEUED', 'ACCEPTED', 'UNKNOWN']) test(`${status} remains busy regardless of age after restart`, async () => {
  const db = database(); await dashboard(db).post(intent());
  db.rows.get(id(1)).status = status; db.time += 86400000;
  const r = await dashboard(db).post(intent(2, 'REFINE'));
  assert.equal(r.statusCode, 429); assert.equal(r.body.error, 'SERVICE_ENTRY_BUSY');
  assert.equal(db.inserts, 1);
});

test('requested_at protects rejected/unaccepted commands across restart; client timestamps are rejected', async () => {
  const db = database(); await dashboard(db).post(intent());
  db.rows.get(id(1)).status = 'REJECTED';
  const f = dashboard(db);
  assert.equal((await f.post(intent(2, 'KAFRA'))).body.error, 'SERVICE_ENTRY_COOLDOWN');
  assert.equal((await f.post({ ...intent(3), requested_at: 0 })).statusCode, 422);
  db.time += 750;
  assert.equal((await f.post(intent(4, 'REFINE'))).statusCode, 202);
});

test('persisted same-ID altered payload and revision reject; unchanged replay ignores new current revision', async () => {
  const db = database(); await dashboard(db).post(intent()); db.finish();
  const f = dashboard(db);
  for (const body of [intent(1, 'KAFRA'), intent(1, 'MERCHANT', 21)]) {
    const r = await f.post(body); assert.equal(r.statusCode, 409); assert.equal(r.body.error, 'idempotency_conflict');
  }
  // The generic layer pins a rejected id to the first (altered) payload, so replay the original after a restart.
  assert.equal((await dashboard(db).post(intent())).body.command.status, 'CONFIRMED');
  assert.equal(db.inserts, 1);
});

test('account-wide history survives character/session changes; unrelated authenticated accounts stay independent', async () => {
  const db = database(); await dashboard(db).post(intent());
  db.owners.set(8, { ...db.owners.get(7) });
  db.owners.set(9, { ...db.owners.get(7), accountId: 4 });
  const f = dashboard(db);
  assert.equal((await f.post(intent(2, 'KAFRA'), { accountId: 3, characterId: 8 })).body.error, 'SERVICE_ENTRY_BUSY');
  assert.equal((await f.post(intent(3), { accountId: 4, characterId: 9 })).statusCode, 202);
  assert.equal(db.inserts, 2);
});

test('auth/origin/malformed/foreign-char requests neither reach SQL nor poison legitimate user quota', async () => {
  const f = dashboard();
  for (let i = 0; i < 20; i++) {
    // G8L-211: each rejected request carries its own commandId (the generic replay layer pins an id
    // to its first payload) and the fixture clock moves one cap window, so the 10/s player cap stays out of the way.
    f.db.time += 1000;
    const n = 100 + i * 5;
    assert.equal((await f.post(intent(n), null)).statusCode, 401);
    assert.equal((await f.post(intent(n + 1), account, 7, { originAllowed: false })).statusCode, 403);
    assert.equal((await f.post('{')).statusCode, 400);
    assert.equal((await f.post({ ...intent(n + 3), expectedRevision: '20' })).statusCode, 422);
    assert.equal((await f.post(intent(n + 4), account, 8)).statusCode, 403);
  }
  assert.equal(f.db.queries.length, 0);
  assert.equal((await f.post(intent())).statusCode, 202);
});

test('durable ownership mismatch, stale revision, controller conflict and rollout gate prevent insert', async () => {
  for (const change of [{ accountId: 99 }, { revision: 21 }, { owner: 'CLIENT' }, { enabled: false }]) {
    const f = dashboard(); Object.assign(f.db.owners.get(7), change);
    assert.ok([404, 409].includes((await f.post(intent())).statusCode));
    assert.equal(f.db.inserts, 0);
  }
  const f = dashboard(); f.db.rollout = { allowed: false, reason: 'rollout_disabled' };
  assert.equal((await f.post(intent())).statusCode, 403);
  assert.equal(f.db.inserts, 0);
});

test('foreign account cannot replay or alter another account receipt', async () => {
  const db = database(); await dashboard(db).post(intent()); db.finish();
  const f = dashboard(db);
  const r = await f.post(intent(), { accountId: 4, characterId: 7 });
  assert.equal(r.statusCode, 404); assert.equal(r.body.error, 'ownership_not_found');
  assert.equal(db.inserts, 1);
});

test('transport failure after insert stays ambiguous; same-ID reconnect reads durable receipt once', async () => {
  const db = database(); db.fail = q => q.startsWith('SELECT c.command_id,c.char_id');
  const failed = await dashboard(db).post(intent());
  assert.notEqual(failed.statusCode, 429);
  assert.equal(db.inserts, 1);
  db.fail = null;
  assert.equal((await dashboard(db).post(intent())).body.command.commandId, id(1));
  assert.equal(db.inserts, 1);
});

test('all 429 paths are pre-insert, including bounded same-ID receipt rate', async () => {
  // Service admission itself (same-ID receipt rate), below the HTTP replay layer.
  const f = dashboard(); await f.post(intent());
  for (let i = 0; i < 7; i++) assert.equal((await f.queueOwnershipCommand(account, 7, intent())).commandId, id(1));
  const before = f.db.queries.length;
  await assert.rejects(f.queueOwnershipCommand(account, 7, intent()), { statusCode: 429, message: 'SERVICE_ENTRY_RATE_LIMIT' });
  assert.equal(f.db.queries.length, before); assert.equal(f.db.inserts, 1);
  // DECISIONS 2026-10-21: the same UUID returns its original receipt without spending the cap.
  const cached = dashboard();
  const original = await cached.post(intent());
  assert.equal(original.statusCode, 202);
  const queries = cached.db.queries.length;
  for (let i = 0; i < 11; i++) {
    const replay = await cached.post(intent());
    assert.equal(replay.statusCode, 202);
    assert.deepEqual(replay.body, original.body);
  }
  assert.equal(cached.db.queries.length, queries); assert.equal(cached.db.inserts, 1);
  cached.db.time += 1000;
  const laterReplay = await cached.post(intent());
  assert.equal(laterReplay.statusCode, 202); assert.deepEqual(laterReplay.body, original.body);
  assert.equal(cached.db.queries.length, queries); assert.equal(cached.db.inserts, 1);
  // Keep the independent distinct-ID cap coverage too: only the first ten reach service admission.
  const g = dashboard();
  assert.equal((await g.post(intent())).statusCode, 202);
  for (let n = 2; n <= 10; n++) {
    const denied = await g.post(intent(n));
    assert.equal(denied.statusCode, 429);
    assert.match(denied.body.error, /^SERVICE_ENTRY_(BUSY|RATE_LIMIT)$/);
  }
  const beforeCap = g.db.queries.length;
  const capped = await g.post(intent(11));
  assert.equal(capped.statusCode, 429); assert.equal(capped.body.code, 'PLAYER_COMMAND_RATE_LIMITED');
  assert.ok(Number(capped.headers['retry-after']) > 0);
  assert.equal(g.db.queries.length, beforeCap); assert.equal(g.db.inserts, 1);
});

test('state capacity is bounded, expires safely, and never evicts an active operation', async () => {
  const f = dashboard(database(), { maxAccounts: 1 });
  f.db.owners.set(8, { ...f.db.owners.get(7), accountId: 4 });
  await f.post(intent());
  assert.equal((await f.post(intent(2), { accountId: 4, characterId: 8 })).body.error, 'SERVICE_ENTRY_CAPACITY');
  f.db.time += 750;
  // New commandId: the replay layer keeps the earlier 429 for its own id.
  assert.equal((await f.post(intent(3), { accountId: 4, characterId: 8 })).statusCode, 202);
  const g = dashboard(database(), { maxAccounts: 1 }); g.db.gate = deferred();
  const active = g.queueOwnershipCommand(account, 7, intent());
  g.db.time += 16000;
  await assert.rejects(g.queueOwnershipCommand({ accountId: 4, characterId: 8 }, 8, intent(2)), { statusCode: 429, message: 'SERVICE_ENTRY_CAPACITY' });
  g.db.gate.resolve(); await active;
});

test('global in-flight capacity bounds DB work and releases after failed operation', async () => {
  const f = dashboard(database(), { maxInFlight: 1 }); f.db.gate = deferred();
  const first = f.queueOwnershipCommand(account, 7, intent());
  await assert.rejects(f.queueOwnershipCommand({ accountId: 4, characterId: 8 }, 8, intent(2)), { statusCode: 429, message: 'SERVICE_ENTRY_CAPACITY' });
  f.db.fail = () => true; f.db.gate.resolve(); await assert.rejects(first);
  f.db.fail = null;
  assert.equal((await f.post(intent())).statusCode, 202);
});

test('same-ID waiting callers stay bounded across multiple request windows', async () => {
  const f = dashboard(database(), { requestsPerWindow: 2 }); f.db.gate = deferred();
  const first = f.queueOwnershipCommand(account, 7, intent());
  const a = f.queueOwnershipCommand(account, 7, intent());
  f.db.time += 750;
  const b = f.queueOwnershipCommand(account, 7, intent());
  f.db.time += 750;
  await assert.rejects(f.queueOwnershipCommand(account, 7, intent()), { statusCode: 429, message: 'SERVICE_ENTRY_BUSY' });
  f.db.gate.resolve(); await Promise.all([first, a, b]); assert.equal(f.db.inserts, 1);
});

test('other ownership actions retain canonical path despite service cooldown or rate exhaustion', async () => {
  const f = dashboard(); await f.post(intent());
  for (let i = 0; i < 8; i++) await f.queueOwnershipCommand(account, 7, intent()).catch(() => {});
  const r = await f.post({ action: 'stop', commandId: id(90), expectedRevision: 20 });
  assert.equal(r.statusCode, 202); assert.equal(r.body.command.action, 'stop');
  const release = await f.post({ action: 'release_agent', commandId: id(91), expectedRevision: 20 });
  assert.equal(release.statusCode, 409);
  assert.equal(f.db.inserts, 2);
});

test('AUCTION actual POST retains HUNT fence, dedupe and strict route intent',async()=>{
  const f=dashboard();const body=intent(71,'AUCTION');
  assert.equal((await f.post(body)).statusCode,202);assert.ok(f.db.fenceChecks>=2);
  assert.equal((await f.post(body)).statusCode,202);assert.equal(f.db.inserts,1);
  const blocked=dashboard();blocked.db.fenceError=new blocked.HttpError(409,'FARM_FENCE_STALE');
  assert.equal((await blocked.post(body)).statusCode,409);assert.equal(blocked.db.inserts,0);
  const invalid=dashboard();assert.equal((await invalid.post({...body,targetMap:'g8l_hub'})).statusCode,422);assert.equal(invalid.db.inserts,0);
});
test('AUCTION GET projection is authenticated, account-bound and no-store',async()=>{
  const f=dashboard();
  async function get(actor){const request=Readable.from([]);Object.assign(request,{url:'/api/auction',method:'GET',headers:{host:'fixture.test'},account:actor});const response=new EventEmitter();await f.handleDashboardRequest(request,response);return response;}
  assert.equal((await get(null)).statusCode,401);assert.equal(f.db.entryActors,undefined);
  const reply=await get(account);assert.equal(reply.statusCode,200);assert.deepEqual(f.db.entryActors,[account]);assert.equal(reply.headers['cache-control'],'private, no-store');assert.equal(reply.body.available,false);
});
