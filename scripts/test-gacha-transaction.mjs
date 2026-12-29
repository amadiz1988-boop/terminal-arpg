// Real Dashboard route/queue code with an isolated SQL transport fixture.
// No rAthena, DB, Production account, mutation executor or extra runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { runInNewContext } from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { createCommandWakeNotifier } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { kafraSnapshot } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView, commandViewSql, parseCommandViewRows, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import * as gacha from '../ops/ro-stack/gacha-transaction.mjs';
import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
import {commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {waitPastDeadline} from '../ops/ro-stack/dashboard/command-wait.mjs';
import {commandAdmissionRefused} from '../ops/ro-stack/dashboard/command-post.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';
import { readGachaEntry, gachaHubLive } from '../ops/ro-stack/gacha-media.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createGachaClient, GACHA_POLICY, previewGachaCost, previewGachaWeek, gachaRedeemChoices, gachaRedeemPayload, gachaRedeemReadback, gachaRowsReached } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';

const source = fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const account = { accountId: 2000001, characterId: 150001 };
const draw = (overrides = {}) => ({ commandId: randomUUID(), expectedRevision: 7,
  machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v6', inventoryGeneration: 9, ...overrides });
class HttpError extends Error { constructor(status, message) { super(message); this.statusCode = status; } }
function fixture() {
  const rows = new Map(); let inserts = 0, admissions = 0;
  let live = { fresh: true, map: 'g8l_hub' }, nativeAvailable = true;
  const sql = async (query) => {
    const id = /command_id='([^']+)'/.exec(query)?.[1] ?? /command_id IN \('([^']+)'\)/.exec(query)?.[1];
    const row = rows.get(id);
    if (query.startsWith('SELECT c.command_id') && query.includes('c.payload_hash,s.account_id')) {
      assert.equal(query, commandViewSql({ids: [id], admission: true}));
      return row ? [row.commandId, row.charId, row.action, row.expectedRevision, row.status,
        row.reasonCode || '', row.resultingRevision ?? '', row.confirmedAt ? Date.parse(row.confirmedAt) : '',
        row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '',
        row.seq, '', row.hash, row.accountId ?? account.accountId].join('\t') : '';
    }
    const scoped = query.includes('JOIN persistent_agent_state');
    if (scoped && !query.includes(`s.account_id=${account.accountId} `)) return '';
    if (query.startsWith('SELECT c.payload_hash') || query.startsWith('SELECT payload_hash')) return row?.hash || '';
    if (query.startsWith('SELECT HEX')) return row?.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '';
    if (query.startsWith('SELECT c.command_id')) return row ? [row.commandId, row.charId, row.action,
      row.expectedRevision, row.status, row.reasonCode || '', row.resultingRevision ?? '', '', row.confirmedAt || ''].join('\t') : '';
    if (query.startsWith('INSERT IGNORE')) {
      const m = /VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/.exec(query);
      assert.ok(m, query);
      assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT(), LAST_INSERT_ID();'));
      if (!rows.has(m[1])) { inserts++; rows.set(m[1], { commandId: m[1], charId: Number(m[2]), action: m[3],
        payload: JSON.parse(m[4]), hash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED', seq: inserts }); return `1\t${inserts}`; }
      return `0\t${inserts}`; // Duplicate INSERT preserves the connection's previous LAST_INSERT_ID.
    }
    throw Error('unexpected fixture SQL: ' + query);
  };
  // G8L-211 PK-W4: the wake hint is gone (expectWake is a no-op); the push's in-flight list is what queue/read maintain.
  const stateSseBroker = { expectWake() {} };
  // Admission, ownership/hash validation, receipt decoding and terminal cleanup all use the real push module.
  const commandResultPush = createCommandResultPush({sql, broker: stateSseBroker,
    conflictError: () => new HttpError(409, 'idempotency_conflict')});
  // G8L-211 P-ASYNC-Q: names the sliced code now uses (mirror revision symbol, W2 view builder).
  const deps = { ...gacha, sql, HttpError, createHash, randomUUID, stateSseBroker, commandResultPush, activeRequestIntent, buildCommandView, allocationPayload, SERVER_AGENT_OWNER,
    notifyPersistentAgentCommand: createCommandWakeNotifier(),
    escapeSql: (value) => String(value).replaceAll("'", "''"),
    decodeHexText: (hex) => Buffer.from(hex, 'hex').toString(),
    farmOperations: { assertCurrent() {} }, ownershipActions: new Set(gacha.GACHA_ACTIONS),
    rolloutGatedActions: new Set(), commandIdPattern: /^[0-9a-f-]{36}$/i,
    worldTree: { ownsAction: () => false }, isKafraAction: () => false,
    runtimeMode: 'isolated-test', recordRolloutEvent: async () => {},
    parseOwnershipCommandRow: runInNewContext(section('function parseOwnershipCommandRow(', 'async function getOwnershipStatus(') + ';parseOwnershipCommandRow'),
    jobChangeReaders: { readLive: async () => live },
    // G8L-211: no relay mirror in this fixture, so the World Tree check falls back to the live row.
    gachaLive: gachaHubLive(() => null, async () => live),
    readGachaEntry: async (viewer, readLive) => { admissions++; return readGachaEntry(viewer, readLive, {
      enabled: true, readNative: async () => ({ available: nativeAvailable, charId: Number(viewer.characterId),
        accountId: Number(viewer.accountId), revision: 7, inventoryGeneration: 9,
        admission: Object.fromEntries(gacha.GACHA_ACTIONS.map(a => [a, true])),
        machines: { refine: { admission: { '1': true, '10': true } } } }),
    }); },
  };
  let functions;
  functions = runInNewContext(`(function() { ${section('async function readOwnershipCommand(', 'await sql(`CREATE TABLE IF NOT EXISTS web_sessions (')}
    return { queueOwnershipCommand, getOwnershipCommand }; })()`, { ...deps, AUCTION_ACTIONS, Object, JSON, commandWriteGrant, enqueueCommand });
  functions.queueOwnershipCommand = registeredQueue(functions.queueOwnershipCommand);
  return { ...functions, sql, rows, commandResultPush, get inserts() { return inserts; }, get admissions() { return admissions; },
    move(map, fresh = true) { live = { map, fresh }; }, closeNative() { nativeAvailable = false; } };
}
function rejected(row) {
  return { schema: 'g8l125-gacha-receipt/1', commandId: row.commandId, operation: row.action === 'service_gacha_draw' ? 'GACHA_DRAW' : 'GACHA_REDEEM',
    accountId: account.accountId, charId: row.charId, status: 'REJECTED', outcome: 'REJECTED', reason: 'GACHA_POLICY_PENDING',
    resultingRevision: row.expectedRevision, mutated: false, currencyItemId: 60000, currencyDelta: 0,
    currencyBefore: null, currencyAfter: null, inventoryGenerationAfter: null, weeklyCountBefore: null,
    weeklyCountAfter: null, prices: [], rewards: [], request: row.payload };
}

test('payload exactly matches Native draw/redeem contract and ignores no unexpected fields', () => {
  const body = draw(); assert.deepEqual(gacha.normalizeGachaIntent('service_gacha_draw', body).payload,
    { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v6', inventoryGeneration: 9 });
  for (const change of [{ drawCount: 2 }, { inventoryGeneration: 0 }, { machineId: 'fake' }, { poolVersion: 'fake' }, { poolVersion: 'g8l125-pools-v4' }, { poolVersion: 'g8l125-pools-v5' }, { price: 5 }, { action: 'run_server_command' }]) {
    const input = { ...body, ...change };
    assert.throws(() => gacha.normalizeGachaIntent('service_gacha_draw', input));
  }
  const redeem = { commandId: body.commandId, expectedRevision: 7, inventoryGeneration: 9 };
  assert.deepEqual(gacha.normalizeGachaIntent('service_gacha_redeem', redeem).payload, { inventoryGeneration: 9 });
  assert.throws(() => gacha.normalizeGachaIntent('service_gacha_redeem', { ...redeem, items: [{ itemId: 4001 }] }));
});

test('entry defaults closed even with flag on; fresh hub plus exact Native identity and admission required', async () => {
  const live = async () => ({ fresh: true, map: 'g8l_hub' });
  assert.equal((await readGachaEntry(account, live, { enabled: false })).available, false);
  assert.equal((await readGachaEntry(account, live, { enabled: true })).available, false);
  for (const row of [{ fresh: false, map: 'g8l_hub' }, { fresh: true, map: 'prontera' }])
    assert.equal((await readGachaEntry(account, async () => row, { enabled: true })).onHub, false);
  assert.equal((await readGachaEntry(account, live, { enabled: true,
    readNative: async () => ({ available: true, accountId: 1, charId: account.characterId }) })).available, false);
});

test('decided card policy preserves Native-only admission', async () => {
  assert.deepEqual(gacha.GACHA_REDEEM_SOURCES, ['inventory', 'storage']);
  assert.equal(Object.isFrozen(gacha.GACHA_REDEEM_SOURCES), true);
  assert.equal(Object.hasOwn(gacha.GACHA_PENDING_DECISIONS, 'redeemSource'), false);
  assert.deepEqual(gacha.GACHA_PENDING_DECISIONS, {});
  assert.equal(GACHA_POLICY.insertedCardsAllowed, false);
  const redeem = { commandId: randomUUID(), expectedRevision: 7, inventoryGeneration: 9 };
  for (const source of gacha.GACHA_REDEEM_SOURCES) {
    assert.throws(() => gacha.normalizeGachaIntent('service_gacha_redeem', {
      ...redeem, source, itemId: 4001, storageIndex: 0, storageGeneration: 1,
    }), /GACHA_PAYLOAD_INVALID/);
  }
  const entry = await readGachaEntry(account, async () => ({ fresh: true, map: 'g8l_hub' }), { enabled: true });
  assert.equal(entry.available, false);
  assert.equal(entry.reason, 'GACHA_NATIVE_CONTRACT_PENDING');
});

test('SQL fixture preserves the real public seq/intent columns before private admission identity', async () => {
  const f = fixture(), commandId = randomUUID();
  const row = { commandId, charId: account.characterId, action: 'service_gacha_draw', expectedRevision: 7,
    status: 'REJECTED', reasonCode: 'GACHA_POLICY_PENDING', resultingRevision: 7,
    confirmedAt: '2026-10-14T20:00:00+08:00', seq: 17, hash: 'fixture-payload-hash', accountId: account.accountId,
    payload: gacha.normalizeGachaIntent('service_gacha_draw', draw({ commandId })).payload };
  row.receipt = rejected(row); f.rows.set(commandId, row);
  const text = await f.sql(commandViewSql({ ids: [commandId], admission: true }));
  const columns = text.split('\t');
  assert.equal(columns.length, 13, 'eleven public columns precede private hash/owner');
  assert.equal(columns[9], '17'); assert.equal(columns[10], '');
  assert.equal(columns[11], row.hash); assert.equal(columns[12], String(account.accountId));
  const [parsed] = parseCommandViewRows(text);
  assert.equal(parsed.row.seq, 17); assert.equal(parsed.row.payload, null);
  assert.equal(parsed.row.confirmedAt, Date.parse(row.confirmedAt));
  const view = buildCommandView(parsed.row, parsed.raw);
  assert.deepEqual(view.receipt, row.receipt); assert.equal(view.seq, 17);
  assert.equal(Object.hasOwn(view, 'hash'), false); assert.equal(Object.hasOwn(view, 'accountId'), false);
});

test('SQL fixture returns real insert sequences and preserves stale session sequence on duplicate', async () => {
  const f = fixture(), action = 'service_gacha_draw';
  const write = registeredQueue(async (viewer, charId, body) => {
    const { payload } = gacha.normalizeGachaIntent(action, body);
    const payloadHash = createHash('sha256').update(`${action}\0${charId}\0${body.expectedRevision}\0${JSON.stringify(payload)}`).digest('hex');
    return enqueueCommand(commandWriteGrant(action), { commandId: body.commandId, charId, action,
      payload: JSON.stringify(payload), payloadHash, expectedRevision: body.expectedRevision }, {
      sql: f.sql, escapeSql: value => String(value).replaceAll("'", "''"), resultSeq: true, escapePayload: true,
    });
  });
  const first = { ...draw(), action }, second = { ...draw(), action };
  assert.equal(await write(account, account.characterId, first), '1\t1');
  assert.equal(await write(account, account.characterId, second), '1\t2');
  assert.equal(await write(account, account.characterId, first), '0\t2');
  assert.equal(f.inserts, 2); assert.equal(f.rows.size, 2);
  assert.equal(f.rows.get(first.commandId).seq, 1); assert.equal(f.rows.get(second.commandId).seq, 2);
  assert.deepEqual(f.rows.get(first.commandId).payload, gacha.normalizeGachaIntent(action, first).payload);
});

test('real queue checks admission once; duplicate ids read original receipt even after leaving hub', async () => {
  const prev = process.env.GACHA_TRANSACTIONS_ENABLED; process.env.GACHA_TRANSACTIONS_ENABLED = 'true';
  try {
    const f = fixture(), body = { ...draw(), action: 'service_gacha_draw' };
    await Promise.all([f.queueOwnershipCommand(account, account.characterId, body), f.queueOwnershipCommand(account, account.characterId, body)]);
    assert.equal(f.inserts, 1);
    assert.equal(f.commandResultPush.has(account.characterId, body.commandId), true, 'queued command is registered with the result push');
    assert.equal(f.commandResultPush.size(), 1);
    const row = f.rows.get(body.commandId); row.receipt = rejected(row); row.status = 'REJECTED';
    row.reasonCode = 'GACHA_POLICY_PENDING'; row.resultingRevision = 7; row.confirmedAt = '2026-10-14T20:00:00+08:00';
    f.move('prontera'); const before = f.admissions;
    const retry = await f.queueOwnershipCommand(account, account.characterId, body);
    assert.equal(f.commandResultPush.has(account.characterId, body.commandId), false, 'the terminal read ends the observation');
    assert.deepEqual(retry.receipt, row.receipt); assert.equal(retry.confirmedAt, Date.parse(row.confirmedAt));
    assert.equal(f.admissions, before); assert.equal(f.inserts, 1);
    row.accountId = 2;
    await assert.rejects(f.queueOwnershipCommand(account, account.characterId, body), /idempotency_conflict/);
    row.accountId = account.accountId;
    await assert.rejects(f.queueOwnershipCommand(account, account.characterId, { ...body, drawCount: 10 }), /idempotency_conflict/);
    await assert.rejects(f.getOwnershipCommand({ ...account, accountId: 2 }, account.characterId, body.commandId), /command_not_found/);
    await assert.rejects(f.queueOwnershipCommand(account, account.characterId, { ...body, commandId: randomUUID() }), /GACHA_WORLD_TREE_REQUIRED/);
    f.move('g8l_hub', false);
    await assert.rejects(f.queueOwnershipCommand(account, account.characterId, { ...body, commandId: randomUUID() }), /GACHA_WORLD_TREE_REQUIRED/);
    f.move('g8l_hub'); f.closeNative();
    await assert.rejects(f.queueOwnershipCommand(account, account.characterId, { ...body, commandId: randomUUID() }), /GACHA_NATIVE_CONTRACT_PENDING/);
  } finally { if (prev === undefined) delete process.env.GACHA_TRANSACTIONS_ENABLED; else process.env.GACHA_TRANSACTIONS_ENABLED = prev; }
});

test('actual Dashboard HTTP route rejects unauthenticated/disabled, queues once and reads Native rejection', async () => {
  const f = fixture(), deps = { ...gacha, ...f, getOwnershipCommandView: f.getOwnershipCommand, HttpError, requestBody: async (req) => { let body = ''; for await (const c of req) body += c; return JSON.parse(body || '{}'); },
    jobChangeReaders: { readLive: async () => ({ fresh: true, map: 'g8l_hub' }) },
    gachaLive: gachaHubLive(() => null, async () => ({ fresh: true, map: 'g8l_hub' })),
    json: (res, code, value, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(value)); } };
  const route = runInNewContext(`(async function(request, response, account, url) {
    ${section('    if (await handleGachaRequest(', '    const worldTreeService =')}
    return json(response,404,{error:'not_found'}); })`, { ...deps, Object, JSON });
  const server = http.createServer((req, res) => route(req, res, req.headers['x-fixture-auth'] ? account : null, new URL(req.url, 'http://fixture')).catch(e => deps.json(res, httpErrorStatus(e), { error: e.message })));
  const prev = process.env.GACHA_TRANSACTIONS_ENABLED;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = (path, body, auth = true) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { 'x-fixture-auth': 'fixture' } : {}) }, body: JSON.stringify(body) });
    delete process.env.GACHA_TRANSACTIONS_ENABLED;
    for (const path of ['/api/gacha/draw', '/api/gacha/redeem']) {
      assert.equal((await post(path, draw(), false)).status, 401);
      const r = await post(path, draw()); assert.equal(r.status, 503); assert.equal((await r.json()).error, 'GACHA_DISABLED');
    }
    for (const path of ['/api/gacha', '/api/gacha/commands/' + draw().commandId, '/api/gacha/assets/exchange/manifest.json']) {
      assert.equal((await fetch(base + path)).status, 401);
    }
    const entry = await fetch(base + '/api/gacha', { headers: { 'x-fixture-auth': 'fixture' } });
    assert.equal(entry.status, 200); assert.equal(entry.headers.get('cache-control'), 'private, no-store');
    assert.equal((await entry.json()).available, false);
    for (const method of ['GET', 'HEAD']) {
      const media = await fetch(base + '/api/gacha/assets/gods/not-recorded.png', { method, headers: { 'x-fixture-auth': 'fixture' } });
      assert.equal(media.status, 404);
    }
    assert.equal((await post('/api/gacha', draw())).status, 404);
    assert.equal((await fetch(base + '/api/merchant')).status, 404);
    assert.equal(f.inserts, 0);
    process.env.GACHA_TRANSACTIONS_ENABLED = 'true'; const body = draw();
    const queued = await post('/api/gacha/draw', body); assert.equal(queued.status, 202); assert.equal(queued.headers.get('cache-control'), 'private, no-store'); assert.equal((await queued.json()).command.status, 'QUEUED');
    const row = f.rows.get(body.commandId); row.receipt = rejected(row); row.status = 'REJECTED'; row.resultingRevision = 7;
    delete process.env.GACHA_TRANSACTIONS_ENABLED;
    const receipt = await fetch(base + '/api/gacha/commands/' + body.commandId, { headers: { 'x-fixture-auth': 'fixture' } });
    assert.equal(receipt.status, 200); assert.deepEqual((await receipt.json()).command.receipt, row.receipt);
  } finally { await new Promise(resolve => server.close(resolve)); if (prev === undefined) delete process.env.GACHA_TRANSACTIONS_ENABLED; else process.env.GACHA_TRANSACTIONS_ENABLED = prev; }
});

test('client retains UUID/payload through timeout and reload; validates rejection and rejects success claims', async () => {
  const saved = new Map(), sent = [];
  const storage = { getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v), removeItem: k => saved.delete(k) };
  const deps = { storage, newId: randomUUID, request: async (url, options) => { sent.push(JSON.parse(options.body)); throw Error('timeout'); } };
  const entry = { available: true, charId: account.characterId, native: { revision: 7, inventory: [], admission: { service_gacha_draw: true } } };
  const body = draw(); delete body.commandId; delete body.expectedRevision;
  const c = createGachaClient(deps); await assert.rejects(c.submit('draw', entry, body), error => error.acceptanceUnknown === true && error.cause.message === 'timeout');
  const retry = createGachaClient(deps); await assert.rejects(retry.submit('draw', entry, body), error => error.acceptanceUnknown === true && error.cause.message === 'timeout');
  assert.equal(sent.length, 6); for (const attempt of sent) assert.deepEqual(attempt, sent[0]);
  await assert.rejects(retry.submit('draw', entry, { ...body, drawCount: 10 }), /GACHA_COMMAND_PENDING/);
  const row = { ...sent[0], charId: entry.charId, action: 'service_gacha_draw', payload: body, status: 'REJECTED', resultingRevision: 7,
    reasonCode: 'GACHA_POLICY_PENDING', confirmedAt: '2026-10-14T20:00:00+08:00' };
  row.receipt = rejected(row);
  assert.equal(retry.settle({ ...row, receipt: { ...row.receipt, accountId: 2 } }, account.accountId), false);
  assert.equal(retry.settle({ ...row, status: 'CONFIRMED' }, account.accountId), false);
  assert.equal(retry.settle(row, account.accountId), true); assert.equal(retry.pending, null);
  assert.equal(gacha.parseGachaReceipt({ ...row.receipt, mutated: true }), null);
  assert.deepEqual(gacha.parseGachaReceipt(row.receipt), row.receipt);
});

const ident = { itemId: 4001, refine: 0, card: [0, 0, 0, 0], bound: 0 };
const storageBody = (o = {}) => ({ commandId: randomUUID(), expectedRevision: 7, inventoryGeneration: 9, source: 'storage',
  itemId: 4001, amount: 2, storageIndex: 12, storageGeneration: 34, itemIdentity: ident, ...o });
const inventoryBody = (o = {}) => ({ commandId: randomUUID(), expectedRevision: 7, inventoryGeneration: 9, source: 'inventory',
  itemId: 4001, amount: 2, inventoryIndex: 7, itemIdentity: ident, ...o });

test('redeem emits exact 7-field storage and 6-field inventory payloads; everything else is rejected', () => {
  const s = gacha.normalizeGachaIntent('service_gacha_redeem', storageBody()).payload;
  assert.deepEqual(Object.keys(s).sort(), ['amount', 'inventoryGeneration', 'itemId', 'itemIdentity', 'source', 'storageGeneration', 'storageIndex']);
  const i = gacha.normalizeGachaIntent('service_gacha_redeem', inventoryBody()).payload;
  assert.deepEqual(Object.keys(i).sort(), ['amount', 'inventoryGeneration', 'inventoryIndex', 'itemId', 'itemIdentity', 'source']);
  const bad = [
    [storageBody, { source: 'guild' }], [storageBody, { amount: 0 }], [storageBody, { amount: 2147483648 }],
    [storageBody, { storageGeneration: 0 }], [storageBody, { storageIndex: -1 }], [storageBody, { itemIdentity: null }],
    [storageBody, { itemIdentity: {} }], [storageBody, { inventoryIndex: 1 }], [storageBody, { price: 5 }], [storageBody, { currencyDelta: 6 }],
    [inventoryBody, { storageGeneration: 3 }], [inventoryBody, { inventoryIndex: undefined }], [inventoryBody, { storageIndex: 1 }],
  ];
  for (const [make, change] of bad) assert.throws(() => gacha.normalizeGachaIntent('service_gacha_redeem', make(change)), /GACHA_PAYLOAD_INVALID/);
  const b = storageBody(); delete b.storageGeneration;
  assert.throws(() => gacha.normalizeGachaIntent('service_gacha_redeem', b), /GACHA_PAYLOAD_INVALID/);
});

const redeemReceipt = (status, source = 'storage', o = {}) => {
  const storage = source === 'storage', confirmed = status === 'CONFIRMED';
  return { schema: 'g8l125-gacha-receipt/1', commandId: randomUUID(), operation: 'GACHA_REDEEM', accountId: 2000001, charId: 150001,
    resultingRevision: 77, status, outcome: confirmed ? 'CONFIRMED' : 'UNCERTAIN', reason: confirmed ? 'OK' : 'GACHA_RESULT_UNKNOWN',
    mutated: confirmed ? true : null, currencyItemId: 60000, currencyDelta: 6, currencyBefore: 10, currencyAfter: confirmed ? 16 : null,
    inventoryGenerationAfter: confirmed ? 6 : null, weeklyCountBefore: null, weeklyCountAfter: null, prices: [], rewards: [], request: {},
    redeem: { source, itemId: 4001, amount: 4, sourceIndex: 12, itemIdentity: ident, inventoryGenerationBefore: 5,
      storageGenerationBefore: storage ? 9 : null, storageGenerationAfter: storage && confirmed ? 10 : null,
      sourceAmountBefore: 6, sourceAmountAfter: confirmed ? 2 : null },
    picklog: confirmed ? [{ itemId: 4001, amount: -4, type: 'N' }, { itemId: 60000, amount: 6, type: 'N' }] : null, ...o };
};

test('CONFIRMED receipts must satisfy every Native invariant', () => {
  for (const source of ['storage', 'inventory']) {
    const ok = redeemReceipt('CONFIRMED', source);
    assert.deepEqual(gacha.parseGachaReceipt(ok), ok);
  }
  const base = redeemReceipt('CONFIRMED');
  const mutate = (fn) => { const r = structuredClone(base); fn(r); return gacha.parseGachaReceipt(r); };
  for (const fn of [
    r => { r.currencyAfter = 17; }, r => { r.currencyDelta = 0; r.currencyAfter = 10; },
    r => { r.redeem.sourceAmountAfter = 3; }, r => { r.inventoryGenerationAfter = 5; },
    r => { r.redeem.storageGenerationAfter = 11; }, r => { r.redeem.storageGenerationAfter = null; },
    r => { r.picklog.pop(); }, r => { r.picklog[0].amount = 4; }, r => { r.picklog[1].amount = 5; },
    r => { r.picklog[0].type = 'S'; }, r => { r.picklog = null; }, r => { r.mutated = null; },
    r => { r.accountId = null; }, r => { r.prices = [{ itemId: 1 }]; }, r => { r.rewards = [{ itemId: 1 }]; },
    r => { r.redeem.source = 'guild'; }, r => { r.operation = 'GACHA_DRAW'; },
  ]) assert.equal(mutate(fn), null);
  const inv = structuredClone(redeemReceipt('CONFIRMED', 'inventory')); inv.redeem.storageGenerationBefore = 9;
  assert.equal(gacha.parseGachaReceipt(inv), null);
});

test('ACCEPTED/UNCERTAIN intent receipt parses as pending, never success; context must match the command row', () => {
  const r = redeemReceipt('ACCEPTED');
  assert.deepEqual(gacha.parseGachaReceipt(r), r);
  for (const fn of [x => { x.mutated = false; }, x => { x.currencyAfter = 16; }, x => { x.picklog = []; }, x => { x.outcome = 'CONFIRMED'; },
    x => { x.inventoryGenerationAfter = 6; }, x => { x.operation = 'GACHA_DRAW'; }]) {
    const x = structuredClone(r); fn(x); assert.equal(gacha.parseGachaReceipt(x), null);
  }
  const command = { commandId: r.commandId, charId: r.charId, resultingRevision: 77, status: 'ACCEPTED', action: 'service_gacha_redeem' };
  assert.deepEqual(gacha.parseGachaReceipt(r, { command, account }), r);
  assert.equal(gacha.parseGachaReceipt(r, { command: { ...command, status: 'CONFIRMED' }, account }), null);
});

test('actual command row parser attaches Native ACCEPTED null revision and CONFIRMED null reason receipts', async () => {
  for (const status of ['ACCEPTED', 'CONFIRMED']) {
    const f = fixture(), r = redeemReceipt(status, 'storage', { reason: status === 'ACCEPTED' ? 'GACHA_EXECUTING' : 'OK' });
    f.rows.set(r.commandId, { commandId: r.commandId, charId: r.charId, action: 'service_gacha_redeem',
      expectedRevision: 77, status, reasonCode: status === 'CONFIRMED' ? null : 'GACHA_EXECUTING',
      resultingRevision: status === 'CONFIRMED' ? 77 : null,
      confirmedAt: status === 'CONFIRMED' ? '2026-10-15T00:00:00Z' : null, receipt: r });
    const value = await f.getOwnershipCommand(account, r.charId, r.commandId);
    assert.equal(value.resultingRevision, status === 'CONFIRMED' ? 77 : null);
    assert.equal(value.reasonCode, status === 'CONFIRMED' ? null : 'GACHA_EXECUTING');
    assert.deepEqual(value.receipt, r);
  }
});

test('client settles CONFIRMED redeem, keeps ACCEPTED/UNCERTAIN pending without retry', async () => {
  const saved = new Map(), sent = [];
  const storage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
  const c = createGachaClient({ storage, newId: randomUUID, request: async (u, o) => { sent.push(o.body); throw Error('timeout'); } });
  const entry = { available: true, charId: account.characterId, native: { revision: 7, admission: { service_gacha_redeem: true } } };
  const payload = gacha.normalizeGachaIntent('service_gacha_redeem', storageBody()).payload;
  await assert.rejects(c.submit('redeem', entry, payload), error => error.acceptanceUnknown === true && error.cause.message === 'timeout');
  const body = JSON.parse(sent[0]);
  const mk = (status, reasonCode, receipt) => ({ commandId: body.commandId, charId: entry.charId, expectedRevision: 7, status,
    reasonCode, resultingRevision: 77, confirmedAt: status === 'CONFIRMED' ? '2026-10-14T20:00:00+08:00' : '',
    receipt: { ...receipt, commandId: body.commandId, request: payload } });
  const accepted = mk('ACCEPTED', 'GACHA_RESULT_UNKNOWN', redeemReceipt('ACCEPTED'));
  assert.equal(c.isUncertain(accepted), true);
  assert.equal(c.settle(accepted, account.accountId), false); assert.notEqual(c.pending, null);
  await assert.rejects(c.submit('redeem', entry, payload), /GACHA_RESULT_UNKNOWN/);
  const downgraded = { ...mk('REJECTED', 'GACHA_POLICY_PENDING', {
    ...redeemReceipt('ACCEPTED'), status: 'REJECTED', outcome: 'REJECTED', reason: 'GACHA_POLICY_PENDING', mutated: false, currencyDelta: 0,
  }), confirmedAt: '2026-10-15T00:00:00+08:00' };
  // v0.4.1: UNCERTAIN < terminal REJECTED, not a downgrade. A malformed mutated refusal still cannot close it.
  assert.equal(c.settle({...downgraded, receipt: {...downgraded.receipt, mutated: true}}, account.accountId), false);
  assert.equal(c.settle(downgraded, account.accountId), true);
  assert.equal(c.pending, null);
  assert.equal(sent.length, 3); for (const attempt of sent) assert.equal(attempt, sent[0]);
  // Separate CONFIRMED fixture: seed the original pending intent again, without another HTTP request.
  saved.set('ghost-island.gacha.pending.v1', JSON.stringify({charId: entry.charId, operation: 'redeem', body}));
  const confirmedClient = createGachaClient({storage});
  assert.equal(confirmedClient.settle(mk('CONFIRMED', 'OK', { ...redeemReceipt('CONFIRMED'), mutated: null }), account.accountId), false);
  const receipt = { ...redeemReceipt('CONFIRMED'), currencyDelta: 2, currencyAfter: 12, inventoryGenerationAfter: 10,
    picklog: [{ itemId: 4001, amount: -2, type: 'N' }, { itemId: 60000, amount: 2, type: 'N' }],
    redeem: { ...redeemReceipt('CONFIRMED').redeem, amount: 2, sourceAmountAfter: 4,
      inventoryGenerationBefore: 9, storageGenerationBefore: 34, storageGenerationAfter: 35 } };
  const command = mk('CONFIRMED', 'OK', receipt);
  const snapshot = { consistent: true, accountId: account.accountId, charId: account.characterId, revision: 77,
    inventoryGeneration: 10, storageGeneration: 35, inventory: [{ itemId: 60000, amount: 12 }],
    storage: [{ itemId: 4001, amount: 4, storageIndex: 12, itemIdentity: ident }] };
  assert.equal(confirmedClient.settle(command, account.accountId), false);
  for (const bad of [{ ...snapshot, accountId: 1 }, { ...snapshot, storageGeneration: 34 },
    { ...snapshot, inventoryGeneration: 9 }, { ...snapshot, storage: [{ ...snapshot.storage[0], amount: 6 }] },
    { ...snapshot, inventory: [{ itemId: 60000, amount: 13 }] }]) assert.equal(confirmedClient.settle(command, account.accountId, bad), false);
  assert.equal(confirmedClient.settle(command, account.accountId, snapshot), true);
  assert.equal(confirmedClient.pending, null);
});

test('redeem readback confirms an emptied source slot while an identical card remains in another slot', () => {
  const identity = { internalId: 1, itemId: 4001, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0,
    favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0],
    options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) };
  for (const source of ['inventory', 'storage']) {
    const receipt = redeemReceipt('CONFIRMED', source);
    receipt.redeem = { ...receipt.redeem, itemIdentity: identity, sourceAmountBefore: 4, sourceAmountAfter: 0 };
    assert.deepEqual(gacha.parseGachaReceipt(receipt), receipt);
    const coin = { inventoryIndex: 0, inventoryGeneration: 6, itemId: 60000, amount: 16,
      itemIdentity: { ...identity, internalId: 2, itemId: 60000 } };
    const index = source === 'storage' ? 'storageIndex' : 'inventoryIndex';
    const remaining = { [index]: 13, inventoryGeneration: 6, itemId: 4001, amount: 2, itemIdentity: identity };
    const inventory = source === 'inventory' ? [coin, remaining] : [coin];
    const entries = source === 'storage' ? [remaining] : [];
    const snapshot = kafraSnapshot({ ...account, charId: account.characterId,
      state: { ...account, charId: account.characterId, agentEnabled: true, controlOwner: 'SERVER_AGENT',
        ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: 77 },
      live: { fresh: true, accountId: account.accountId, revision: 77, map: 'g8l_hub' },
      model: { character: { revision: 77, inventoryGeneration: 6 }, inventory },
      storageRow: { revision: 77, generation: 10, updatedAt: 1000, available: true,
        snapshot: { schemaVersion: 1, accountId: account.accountId, storId: 0, capacity: 600, usedSlots: entries.length, entries } },
      service: {}, now: 1000 });
    assert.equal(snapshot.consistent, true);
    assert.equal(gachaRedeemReadback(receipt, snapshot), true);
    const key = source === 'storage' ? 'storage' : 'inventory';
    assert.equal(gachaRedeemReadback(receipt, { ...snapshot,
      [key]: [...snapshot[key], { ...remaining, [index]: 12 }] }), false);
  }
});

test('ten-draw preview sums both tier boundaries and Taipei Monday resets', () => {
  for (const [before, total] of [[0, 50], [65, 75], [69, 95], [135, 150], [139, 190], [200, 200]])
    assert.equal(previewGachaCost('refine', 10, before), total);
  assert.equal(previewGachaCost('head_top_a', 10, 200), 50);
  assert.equal(previewGachaWeek(Date.parse('2026-10-18T23:59:59+08:00')), '2026-10-12');
  assert.equal(previewGachaWeek(Date.parse('2026-10-19T00:00:00+08:00')), '2026-10-19');
  assert.throws(() => gacha.normalizeGachaIntent('service_gacha_redeem', storageBody({ amount: 51 })), /GACHA_PAYLOAD_INVALID/);
  assert.equal(gacha.normalizeGachaIntent('service_gacha_redeem', storageBody({ amount: 50 })).payload.amount, 50);
});

test('live choices reuse all 709 confirmed cards and exact Native Kafra slot identity', () => {
  const catalog = JSON.parse(fs.readFileSync(new URL('../ops/ro-stack/dashboard/card-synthesis-pools.json', import.meta.url), 'utf8'));
  const identity = { internalId: 1, itemId: 4001, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0,
    favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0],
    options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) };
  const row = { itemId: 4001, amount: 60, inventoryIndex: 7, itemIdentity: identity };
  const snapshot = { consistent: true, inventoryGeneration: 9, storageGeneration: 34, inventory: [row], storage: [] };
  assert.equal(Object.values(catalog.pools).reduce((n, p) => n + p.cards.length, 0), 709);
  assert.equal(gachaRedeemChoices(snapshot, catalog).length, 1);
  const choice = gachaRedeemChoices(snapshot, catalog)[0];
  assert.deepEqual(gachaRedeemPayload(snapshot, choice, 50), gacha.normalizeGachaIntent('service_gacha_redeem', inventoryBody({ amount: 50, itemIdentity: identity })).payload);
  for (const change of [{ bound: 1 }, { expireTime: 1 }, { equip: 1 }, { cards: [4001, 0, 0, 0] }]) {
    assert.equal(gachaRedeemChoices({ ...snapshot, inventory: [{ ...row, itemIdentity: { ...identity, ...change } }] }, catalog).length, 0);
  }
  assert.equal(gachaRedeemChoices(snapshot, { ...catalog, pools: {} }).length, 0);
  const storageRow = { ...row, inventoryIndex: undefined, storageIndex: 12 };
  const stored = { ...snapshot, inventory: [], storage: [storageRow] };
  assert.equal(Object.keys(gachaRedeemPayload(stored, gachaRedeemChoices(stored, catalog)[0], 1)).length, 7);
});

test('pending UUID compares nested item identity instead of dropping its fields', async () => {
  const saved = new Map(); const storage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  const c = createGachaClient({ storage, request: async () => { throw Error('timeout'); } });
  const entry = { available: true, charId: account.characterId, native: { revision: 7, admission: { service_gacha_redeem: true } } };
  const payload = gacha.normalizeGachaIntent('service_gacha_redeem', storageBody()).payload;
  await assert.rejects(c.submit('redeem', entry, payload), error => error.acceptanceUnknown === true && error.cause.message === 'timeout');
  await assert.rejects(c.submit('redeem', entry, { ...payload, itemIdentity: { ...ident, refine: 1 } }), /GACHA_COMMAND_PENDING/);
});

// Execute the actual page functions and click handlers, with only DOM/HTTP edges replaced.
const appSource = fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');
function appHarness(client, liveEntry) {
  const part = (start, end) => {
    const a = appSource.indexOf(start), b = appSource.indexOf(end, a);
    assert.ok(a >= 0 && b > a); return appSource.slice(a, b);
  };
  return runInNewContext(`(() => {
    let busy = false, revealOpen = false, transactionMessage = '';
    ${part('let liveScope', 'async function refreshEntry(')}
    ${part('const canTransact =', 'const save =')}
    ${part('async function settleLive(', 'function renderPages()')}
    return { liveTransaction, queryPending, pendingControls, canTransact, message: () => transactionMessage };
  })()`, { LIVE: true, liveEntry, client, redeemSnapshot: null, Object, JSON, setTimeout, gachaHub: { onHub: () => true, recovery: () => null }, page: 'gacha', AbortController, addEventListener() {}, commandAdmissionRefused, commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT, waitPastDeadline, commandResults: () => null, StateDelta: globalThis.StateDelta,
    gachaRowsReached, refreshEntry: async () => true, refreshReadback: async () => true, pushedEntry: async () => {}, renderPages() {}, el: (tag, cls, text) => ({ tag, text }) });
}
const pageEntry = () => ({ available: true, accountId: account.accountId, charId: account.characterId,
  native: { revision: 7, inventory: [], admission: { service_gacha_draw: true } } });
const pageStorage = () => {
  const saved = new Map();
  return { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
};
const pagePayload = { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v6', inventoryGeneration: 9 };
const pageButtons = (page) => { const buttons = []; page.pendingControls({ append: (...nodes) => buttons.push(...nodes) }); return buttons; };

// Render the actual LIVE draw/exchange functions; only DOM and asset edges are injected.
function noticeHarness(entry, machineIndex = 0) {
  const node = (tag, cls = '', text = '') => ({ tag, className: cls, textContent: text, children: [],
    append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; },
    setAttribute() {} });
  const root = node('main'), client = { pending: null };
  const part = (start, end) => appSource.slice(appSource.indexOf(start), appSource.indexOf(end, appSource.indexOf(start)));
  const page = runInNewContext(`(() => {
    let liveEntry = entry, transactionMessage = '', busy = false, showNotice = false, catalogReadFailed = false;
    let selectedRedeem = 'storage:3', redeemAmount = 1;
    const gachaHub = { onHub: () => liveEntry ? liveEntry.onHub === true : null, recovery: () => null };
    ${part('const closedReason =', 'const save =')}
    ${part('const machineName =', 'function showPage(').replace('function renderExchangeIOS(', 'function realRenderExchangeIOS(')}
    return { renderGacha, renderExchange, setEntry: value => { liveEntry = value; },
      setMessage: value => { transactionMessage = value; } };
  })()`, { LIVE: true, entry, client, machineIndex, el: node, $: () => root, playFilm() {}, pendingControls() {},
    StateDelta: globalThis.StateDelta, machineKeys: () => ['refine', 'head_top_a'], SRC: {}, GACHA_POLICY, Number, Object,
    pools: { machines: { refine: { label: '精鍊' }, head_top_a: { label: '頭上服飾' } } },
    gods: { machines: [{}, {}] }, exchange: { scene: {} }, redeemSnapshot: {}, cardCatalog: {},
    gachaRedeemChoices: () => [{ source: 'storage', tier: 'NORMAL', row: { storageIndex: 3, itemId: 4001, amount: 2 } }],
    COIN: '', renderExchangeIOS: (host, o) => { const b = node('button', 'pull', '兌換'); b.disabled = o.disabled; b.items = o.items; host.append(b); },
    redeemSelection: null, redeemBatchRunning: false,
    window: { roAssetResolver: { resolveItemAsset: () => ({ name: '卡片' }) } } });
  const all = (n = root) => typeof n === 'object' ? [n, ...n.children.flatMap(c => all(c))] : [];
  return { ...page, client, hints: () => all().filter(n => n.className === 'hint').map(n => n.textContent),
    buttons: () => all().filter(n => n.tag === 'button' && /\bpull\b/.test(n.className)) };
}
async function noticeEntry(draw = true, redeem = true) {
  return readGachaEntry(account, async () => ({ fresh: true, map: 'g8l_hub' }), { enabled: true,
    readNative: async () => ({ available: true, accountId: account.accountId, charId: account.characterId,
      admission: { service_gacha_draw: draw, service_gacha_redeem: redeem },
      machines: Object.fromEntries(['refine', 'head_top_a'].map(key => [key,
        { available: draw, prices: { '1': 5, '10': 50 }, admission: { '1': draw, '10': draw } }])) }) });
}
test('available draw and warehouse exchange render no unavailable notice and enable their controls', async () => {
  const page = noticeHarness(await noticeEntry());
  page.renderGacha(); assert.deepEqual(page.hints(), ['']);
  assert.ok(page.buttons().every(b => b.disabled === false));
  page.renderExchange(); assert.equal(page.hints().at(-1), '');
  assert.equal(page.buttons()[0].disabled, false);
});
test('unavailable API entries render server reasons and keep both operations closed', async () => {
  for (const [enabled, map, readNative, reason] of [
    [false, 'g8l_hub', async () => null, 'GACHA_DISABLED'],
    [true, 'prontera', async () => null, 'GACHA_WORLD_TREE_REQUIRED'],
    [true, 'g8l_hub', async () => null, 'GACHA_NATIVE_CONTRACT_PENDING'],
  ]) {
    const entry = await readGachaEntry(account, async () => ({ fresh: true, map }), { enabled, readNative });
    assert.equal(entry.reason, reason);
    const page = noticeHarness(entry);
    for (const render of [page.renderGacha, page.renderExchange]) {
      render(); assert.ok(page.hints().at(-1));
      assert.ok(page.buttons().every(b => b.disabled === true));
      if (entry.onHub) { assert.ok(page.hints().at(-1).includes(globalThis.StateDelta.automationReasonText(reason))); assert.ok(!page.hints().at(-1).includes(reason)); }
      else assert.equal(page.hints().at(-1), '請先前往世界樹');
    }
  }
});
test('partial availability follows separate draw/redeem admission in either direction', async () => {
  for (const [draw, redeem] of [[true, false], [false, true]]) {
    const page = noticeHarness(await noticeEntry(draw, redeem));
    page.renderGacha(); assert.equal(page.buttons()[0].disabled, !draw);
    assert.equal(page.hints().at(-1), draw ? '' : '抽取暫時無法使用');
    page.renderExchange(); assert.equal(page.buttons()[0].disabled, !redeem);
    assert.equal(page.hints().at(-1), redeem ? '' : '卡片兌換暫時無法使用');
  }
});
test('costume lock text follows the selected Native quote and clears after unlock despite stale metadata', async () => {
  const entry = await noticeEntry(), quote = entry.native.machines.head_top_a;
  Object.assign(quote, { available: false, admission: { '1': false, '10': false }, reason: 'GACHA_COSTUME_LOCKED' });
  entry.native.decisionSource = 'historical costume-locked wording';
  const page = noticeHarness(entry, 1);
  page.renderGacha(); assert.equal(page.hints()[0], '抽取暫時無法使用（服飾尚未解鎖）');
  assert.ok(page.buttons().every(b => b.disabled));
  Object.assign(quote, { available: true, admission: { '1': true, '10': true } });
  page.renderGacha(); assert.deepEqual(page.hints(), ['']);
  assert.ok(page.buttons().every(b => b.disabled === false));
});
test('currency and single/ten restrictions do not announce that exchange or all draws are closed', async () => {
  const entry = await noticeEntry(), quote = entry.native.machines.refine;
  quote.admission['10'] = false; quote.tenReason = 'GACHA_INSUFFICIENT_CURRENCY';
  const page = noticeHarness(entry);
  page.renderGacha(); assert.deepEqual(page.buttons().map(b => b.disabled), [false, true]);
  assert.deepEqual(page.hints(), ['']);
  quote.available = false; quote.admission['1'] = false; quote.reason = 'GACHA_INSUFFICIENT_CURRENCY';
  page.renderGacha(); assert.equal(page.hints()[0], '轉蛋代幣不足（需要 5）');
  page.renderExchange(); assert.equal(page.hints().at(-1), '');
});
test('refused draw admission with null entry.reason shows the quote reason and its quoted price', async () => {
  const entry = await noticeEntry(false, true);
  assert.equal(entry.reason ?? null, null);
  Object.assign(entry.native.machines.refine, { reason: 'GACHA_INSUFFICIENT_CURRENCY', tenReason: 'GACHA_INSUFFICIENT_CURRENCY', prices: { '1': 7, '10': 70 } });
  const page = noticeHarness(entry);
  page.renderGacha(); assert.equal(page.hints()[0], '轉蛋代幣不足（需要 7）');
  delete entry.native.machines.refine.reason; page.renderGacha(); assert.equal(page.hints()[0], '轉蛋代幣不足（需要 70）');
  entry.native.machines.refine.prices = {}; page.renderGacha(); assert.equal(page.hints()[0], '轉蛋代幣不足');
  entry.native.machines.refine.tenReason = 'GACHA_COSTUME_LOCKED'; page.renderGacha(); assert.equal(page.hints()[0], '抽取暫時無法使用（服飾尚未解鎖）');
  page.renderExchange(); assert.equal(page.hints().at(-1), '');
});
test('pending transactions and missing quotes use their own status instead of a preparation notice', async () => {
  const entry = await noticeEntry(), page = noticeHarness(entry);
  page.client.pending = { charId: account.characterId };
  page.renderGacha(); assert.deepEqual(page.hints(), ['']);
  assert.ok(page.buttons().every(b => b.disabled));
  page.setMessage('還在確認結果，請稍候'); page.renderExchange();
  assert.equal(page.hints().at(-1), '還在確認結果，請稍候');
  page.setMessage(''); page.client.pending = null; delete entry.native.machines.refine;
  page.renderGacha(); assert.equal(page.hints()[0], '抽取狀態待同步');
});

test('page retry click resends original UUID/revision/payload after pre-enqueue timeout; query stays reachable', async () => {
  const sent = [], queried = [], entry = pageEntry(), storage = pageStorage();
  const c = createGachaClient({ storage, request: async (url, options) => {
    if (options.method === 'POST') { sent.push(options.body); throw Error('timeout before enqueue'); }
    queried.push(url); return { ok: true, json: async () => ({ command: { status: 'QUEUED' } }) };
  } });
  const page = appHarness(c, entry);
  await page.liveTransaction('draw', pagePayload);
  assert.equal(sent.length, 1); assert.equal(page.canTransact('draw'), false);
  // Read models can change after a timeout. A retry still carries the original intent.
  entry.native.revision = 99; entry.available = false; entry.native.admission.service_gacha_draw = false;
  const [query, retry] = pageButtons(page);
  assert.equal(query.disabled, false); assert.equal(retry.disabled, false);
  retry.onclick(); await nextTurn();
  assert.equal(sent.length, 2); assert.equal(sent[0], sent[1]);
  assert.equal(JSON.parse(sent[1]).expectedRevision, 7);
  query.onclick(); await nextTurn();
  assert.deepEqual(queried, ['/api/gacha/commands/' + JSON.parse(sent[0]).commandId]);
  assert.ok(c.pending);
  entry.charId++;
  assert.ok(pageButtons(page).every(b => b.disabled));
  await page.liveTransaction('draw', pagePayload); assert.equal(sent.length, 2);
});

test('reload command_not_found retains original unknown acceptance and blocks a new intent', async () => {
  const storage = pageStorage(), entry = pageEntry();
  const first = createGachaClient({ storage, request: async () => { throw Error('timeout'); } });
  await assert.rejects(first.submit('draw', entry, pagePayload));
  const reload = createGachaClient({ storage, request: async () => ({ ok: false, status: 404,
    json: async () => ({ error: 'command_not_found' }) }) });
  const page = appHarness(reload, entry); await page.queryPending();
  assert.deepEqual(reload.pending.body, first.pending.body); assert.equal(page.canTransact('draw'), false);
  assert.deepEqual(createGachaClient({ storage }).pending.body, first.pending.body);
});

test('query errors preserve original pending, including a not-found response', async () => {
  for (const [status, error] of [[500, 'command_not_found'], [404, 'not_found'], [403, 'forbidden']]) {
    const storage = pageStorage(), entry = pageEntry();
    const first = createGachaClient({ storage, request: async () => { throw Error('timeout'); } });
    await assert.rejects(first.submit('draw', entry, pagePayload));
    const reload = createGachaClient({ storage, request: async () => ({ ok: false, status, json: async () => ({ error }) }) });
    await appHarness(reload, entry).queryPending(); assert.ok(reload.pending);
  }
});

test('UNCERTAIN survives reload and not-found; page offers query and forbids retry', async () => {
  const storage = pageStorage(), entry = pageEntry(); let posts = 0;
  const request = async (url, options) => {
    if (options.method === 'POST') { posts++; throw Error('timeout'); }
    return { ok: false, status: 404, json: async () => ({ error: 'command_not_found' }) };
  };
  const c = createGachaClient({ storage, request });
  await assert.rejects(c.submit('draw', entry, pagePayload));
  const commandId = c.pending.body.commandId;
  assert.equal(c.isUncertain({ commandId, status: 'ACCEPTED', reasonCode: 'GACHA_EXECUTING', receipt: { commandId, status: 'ACCEPTED', outcome: 'UNCERTAIN' } }), false); assert.equal(c.isUncertain({ commandId, status: 'ACCEPTED', reasonCode: 'GACHA_RESULT_UNKNOWN', receipt: { commandId, status: 'ACCEPTED', outcome: 'UNCERTAIN' } }), true); // G8L-211 W2-B rule A1: the DB reason classifies, not the receipt outcome
  const reload = createGachaClient({ storage, request }), page = appHarness(reload, entry);
  const [query, retry] = pageButtons(page); assert.equal(query.disabled, false); assert.equal(retry.disabled, true);
  retry.onclick(); await nextTurn(); assert.equal(posts, 3);
  await page.queryPending(); assert.equal(reload.pending.uncertain, true);
  await assert.rejects(reload.submit('draw', entry, pagePayload), /GACHA_RESULT_UNKNOWN/);
  assert.equal(posts, 3);
});

// G8L-171 multi-select batch: real redeemBatch/liveTransaction with stubbed edges.
function batchHarness({ snapshots, outcomes }) {
  const a = appSource.indexOf('async function settleLive('), b = appSource.indexOf('function renderPages()', a);
  const sent = [], reveals = [];
  let snapIdx = 0;
  const ctx = { LIVE: true, machineKeys: () => ['head_top_a'], liveEntry: { available: true, accountId: 1, charId: 2, native: { admission: { service_gacha_redeem: true } } },
    client: { pending: null }, redeemSnapshot: null, cardCatalog: {}, Object, JSON, Number, setTimeout, sent, reveals, outcomes, gachaHub: { onHub: () => true, recovery: () => null }, page: 'exchange', AbortController, addEventListener() {}, gachaRowsReached, readbackEarly: false,
    refreshReadback: async () => { ctx.redeemSnapshot = snapshots[Math.min(snapIdx++, snapshots.length - 1)]; return true; },
    gachaRedeemChoices: (snap) => snap.rows.map(row => ({ source: row.source, tier: 'NORMAL', row: Object.assign(row, { [row.source === 'storage' ? 'storageIndex' : 'inventoryIndex']: row.idx }) })),
    gachaRedeemPayload: (snap, c, amount) => { if (!snap.rows.includes(c.row) || amount > c.row.amount) throw Error('GACHA_SELECTION_STALE'); return { itemId: c.row.itemId, idx: c.row.idx, amount }; },
    GachaReveal: function (o) { reveals.push(o); this.show = () => {}; }, renderPages() { ctx.renderCount = (ctx.renderCount || 0) + 1; }, el: (tag, cls, text) => ({ tag, text }) };
  const src = appSource.slice(a, b).replace(/async function liveTransaction\(operation, payload\) \{[\s\S]*?\r?\n\}\r?\n(?=\/\/ G8L-171)/,
    'async function liveTransaction(operation, payload) { sent.push(payload); const o = outcomes[sent.length - 1]; if (!o.ok && o.msg) transactionMessage = o.msg; return o; }\n');
  const page = runInNewContext(`(() => { let busy = false, revealOpen = false, transactionMessage = '';
    ${appSource.slice(appSource.indexOf('let liveScope'), appSource.indexOf('async function refreshEntry('))}
    ${appSource.slice(appSource.indexOf('const canTransact ='), appSource.indexOf('const save ='))}
    ${src}
    return { redeemBatch, message: () => transactionMessage, setMessage: v => { transactionMessage = v; } }; })()`, ctx);
  return { page, sent, reveals, ctx, renders: () => ctx.renderCount || 0 };
}
const idA = { itemId: 4001, unique: 1 }, idB = { itemId: 4054, unique: 2 };
test('multi-select exchange re-reads slots, re-matches by id and sends one command per pick', async () => {
  const s1 = { rows: [{ source: 'inventory', itemId: 4001, idx: 3, amount: 6, itemIdentity: idA }, { source: 'storage', itemId: 4054, idx: 9, amount: 1, itemIdentity: idB }] };
  // After the first redeem, slot indexes moved: the storage card must be found by id, not by its old index.
  const s2 = { rows: [{ source: 'inventory', itemId: 4001, idx: 3, amount: 3, itemIdentity: idA }, { source: 'storage', itemId: 4054, idx: 4, amount: 1, itemIdentity: idB }] };
  const { page, sent, reveals } = batchHarness({ snapshots: [s1, s2], outcomes: [{ ok: true, delta: 3 }, { ok: true, delta: 10 }] });
  const r = await page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }, { source: 'storage', itemId: 4054, itemIdentity: idB, amount: 1 }]);
  assert.deepEqual(sent, [{ itemId: 4001, idx: 3, amount: 3 }, { itemId: 4054, idx: 4, amount: 1 }]);
  assert.deepEqual({ ...r }, { done: 2, coins: 13, cards: 4, stopped: '' });
  assert.equal(reveals.length, 1); assert.equal(reveals[0].results[0].qty, 13);
});
test('multi-select exchange stops on the first failed command and on a changed card', async () => {
  const rows = [{ source: 'inventory', itemId: 4001, idx: 3, amount: 6, itemIdentity: idA }, { source: 'storage', itemId: 4054, idx: 9, amount: 1, itemIdentity: idB }];
  let h = batchHarness({ snapshots: [{ rows }], outcomes: [{ ok: false, msg: 'REJECTED' }, { ok: true, delta: 10 }] });
  let r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }, { source: 'storage', itemId: 4054, itemIdentity: idB, amount: 1 }]);
  assert.equal(h.sent.length, 1); assert.equal(r.done, 0); assert.equal(h.reveals.length, 0); assert.ok(h.page.message().includes('REJECTED'));
  h = batchHarness({ snapshots: [{ rows }, { rows: [rows[0]] }], outcomes: [{ ok: true, delta: 3 }] });
  r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }, { source: 'storage', itemId: 4054, itemIdentity: idB, amount: 1 }]);
  assert.equal(h.sent.length, 1); assert.equal(r.done, 1); assert.equal(r.coins, 3); assert.ok(r.stopped);
  assert.equal(h.reveals.length, 1); assert.equal(h.reveals[0].results[0].qty, 3);
  h = batchHarness({ snapshots: [{ rows: [{ ...rows[0], itemIdentity: { itemId: 4001, unique: 99 } }] }], outcomes: [] });
  r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }]);
  assert.equal(h.sent.length, 0); assert.equal(r.done, 0);
});

// G8L-171 #177 review F2/F3: batch errors are caught; stop reasons never reuse an older message.
test('multi-select exchange catches a failed slot re-read and reports it instead of rejecting', async () => {
  const rows = [{ source: 'inventory', itemId: 4001, idx: 3, amount: 6, itemIdentity: idA }, { source: 'storage', itemId: 4054, idx: 9, amount: 1, itemIdentity: idB }];
  const h = batchHarness({ snapshots: [{ rows }], outcomes: [{ ok: true, delta: 3 }] });
  let reads = 0; const realRefresh = h.ctx.refreshReadback;
  h.ctx.refreshReadback = async () => { if (++reads === 2) throw Error('KAFRA_READ_FAILED'); return realRefresh(); };
  const r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }, { source: 'storage', itemId: 4054, itemIdentity: idB, amount: 1 }]);
  assert.equal(r.done, 1); assert.equal(r.coins, 3); assert.equal(r.stopped, '讀取卡片失敗，請稍後手動確認');
  assert.match(h.page.message(), /已完成 1／2 筆.*讀取卡片失敗，請稍後手動確認/);
  assert.equal(h.reveals.length, 1); assert.ok(h.renders() > 0);
});
test('multi-select stop reason comes from the failing command, not a stale message', async () => {
  const rows = [{ source: 'inventory', itemId: 4001, idx: 3, amount: 6, itemIdentity: idA }];
  let h = batchHarness({ snapshots: [{ rows }], outcomes: [{ ok: false, reason: '有指令待確認' }] });
  h.page.setMessage('兌換完成：舊訊息');
  let r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 1 }]);
  assert.equal(r.stopped, '有指令待確認'); assert.ok(!h.page.message().includes('舊訊息'));
  h = batchHarness({ snapshots: [{ rows }], outcomes: [{ ok: false }] });
  h.page.setMessage('兌換完成：舊訊息');
  r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 1 }]);
  assert.equal(r.stopped, '兌換失敗'); assert.ok(!h.page.message().includes('舊訊息'));
});

test('N4: a busy batch keeps the selection and tells the player why nothing was sent', async () => {
  const rows = [{ source: 'inventory', itemId: 4001, idx: 3, amount: 6, itemIdentity: idA }];
  const h = batchHarness({ snapshots: [{ rows }], outcomes: [{ ok: true, delta: 1 }] });
  const kept = { 'inventory:3': 2 }; h.ctx.redeemSelection = kept; h.ctx.client.pending = { charId: 2 };
  const r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 1 }]);
  assert.equal(r.stopped, 'BUSY'); assert.equal(h.sent.length, 0); assert.equal(h.ctx.redeemSelection, kept);
  assert.match(h.page.message(), /未送出兌換：有指令待確認/); assert.ok(h.renders() > 0);
  h.ctx.client.pending = null;
  await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 1 }]);
  assert.equal(h.sent.length, 1); assert.notEqual(h.ctx.redeemSelection, kept); assert.deepEqual({ ...h.ctx.redeemSelection }, {});
  assert.doesNotMatch(appSource, /onConfirm: \(picks\) => \{ redeemSelection = \{\}/);
});
test('N5: re-match prefers the original stack, then any stack of the same card with enough cards', async () => {
  const a = { source: 'storage', itemId: 4001, idx: 2, amount: 5, itemIdentity: idA }, b = { source: 'storage', itemId: 4001, idx: 7, amount: 5, itemIdentity: idA };
  let h = batchHarness({ snapshots: [{ rows: [a, b] }], outcomes: [{ ok: true, delta: 2 }] });
  await h.page.redeemBatch([{ source: 'storage', itemId: 4001, itemIdentity: idA, amount: 2, slot: 7 }]);
  assert.equal(h.sent[0].idx, 7);
  h = batchHarness({ snapshots: [{ rows: [{ ...a }, { ...b, amount: 1 }] }], outcomes: [{ ok: true, delta: 2 }] });
  await h.page.redeemBatch([{ source: 'storage', itemId: 4001, itemIdentity: idA, amount: 2, slot: 7 }]);
  assert.equal(h.sent[0].idx, 2);                                                       // original stack too small: fall back
  h = batchHarness({ snapshots: [{ rows: [{ ...a, amount: 1 }, { ...b, amount: 1 }] }], outcomes: [] });
  const r = await h.page.redeemBatch([{ source: 'storage', itemId: 4001, itemIdentity: idA, amount: 2, slot: 7 }]);
  assert.equal(h.sent.length, 0); assert.ok(r.stopped);
});
