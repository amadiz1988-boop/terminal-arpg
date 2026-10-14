// Real Dashboard route/queue code with an isolated SQL transport fixture.
// No rAthena, DB, Production account, mutation executor or extra runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import * as gacha from '../ops/ro-stack/gacha-transaction.mjs';
import { readGachaEntry } from '../ops/ro-stack/gacha-media.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { createGachaClient } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';

const source = fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const account = { accountId: 2000001, characterId: 150001 };
const draw = (overrides = {}) => ({ commandId: randomUUID(), expectedRevision: 7,
  machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 9, ...overrides });
class HttpError extends Error { constructor(status, message) { super(message); this.statusCode = status; } }
function fixture() {
  const rows = new Map(); let inserts = 0, admissions = 0;
  let live = { fresh: true, map: 'g8l_hub' }, nativeAvailable = true;
  const sql = async (query) => {
    const id = /command_id='([^']+)'/.exec(query)?.[1];
    const scoped = query.includes('JOIN persistent_agent_state');
    if (scoped && !query.includes(`s.account_id=${account.accountId} `)) return '';
    const row = rows.get(id);
    if (query.startsWith('SELECT c.payload_hash') || query.startsWith('SELECT payload_hash')) return row?.hash || '';
    if (query.startsWith('SELECT HEX')) return row?.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '';
    if (query.startsWith('SELECT c.command_id')) return row ? [row.commandId, row.charId, row.action,
      row.expectedRevision, row.status, row.reasonCode || '', row.resultingRevision ?? '', '', row.confirmedAt || ''].join('\t') : '';
    if (query.startsWith('INSERT IGNORE')) {
      const m = /VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/.exec(query);
      assert.ok(m, query);
      if (!rows.has(m[1])) { inserts++; rows.set(m[1], { commandId: m[1], charId: Number(m[2]), action: m[3],
        payload: JSON.parse(m[4]), hash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED' }); }
      return '';
    }
    throw Error('unexpected fixture SQL: ' + query);
  };
  const deps = { ...gacha, sql, HttpError, createHash, randomUUID,
    escapeSql: (value) => String(value).replaceAll("'", "''"),
    decodeHexText: (hex) => Buffer.from(hex, 'hex').toString(),
    farmOperations: { assertCurrent() {} }, ownershipActions: new Set(gacha.GACHA_ACTIONS),
    rolloutGatedActions: new Set(), commandIdPattern: /^[0-9a-f-]{36}$/i,
    worldTree: { ownsAction: () => false }, isKafraAction: () => false,
    runtimeMode: 'isolated-test', recordRolloutEvent: async () => {},
    parseOwnershipCommandRow: (out) => { if (!out) return null; const r = out.split('\t'); return {
      commandId: r[0], charId: Number(r[1]), action: r[2], expectedRevision: Number(r[3]),
      status: r[4], reasonCode: r[5] || null, resultingRevision: r[6] ? Number(r[6]) : null, confirmedAt: r[8] || null,
    }; },
    jobChangeReaders: { readLive: async () => live },
    readGachaEntry: async (viewer, readLive) => { admissions++; return readGachaEntry(viewer, readLive, {
      enabled: true, readNative: async () => ({ available: nativeAvailable, charId: Number(viewer.characterId),
        accountId: Number(viewer.accountId), admission: Object.fromEntries(gacha.GACHA_ACTIONS.map(a => [a, true])) }),
    }); },
  };
  const functions = new Function('deps', `with(deps) { ${section('async function getOwnershipCommand(', '// P2I canonical job-commit transport.')}
    return { queueOwnershipCommand, getOwnershipCommand }; }`)(deps);
  return { ...functions, rows, get inserts() { return inserts; }, get admissions() { return admissions; },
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
    { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 9 });
  for (const change of [{ drawCount: 2 }, { inventoryGeneration: 0 }, { machineId: 'fake' }, { poolVersion: 'fake' }, { price: 5 }, { action: 'run_server_command' }]) {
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

test('inventory and storage are decided; inserted cards and Native mutation remain pending', async () => {
  assert.deepEqual(gacha.GACHA_REDEEM_SOURCES, ['inventory', 'storage']);
  assert.equal(Object.isFrozen(gacha.GACHA_REDEEM_SOURCES), true);
  assert.equal(Object.hasOwn(gacha.GACHA_PENDING_DECISIONS, 'redeemSource'), false);
  assert.equal(gacha.GACHA_PENDING_DECISIONS.redeemInsertedCards, null);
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

test('real queue checks admission once; duplicate ids read original receipt even after leaving hub', async () => {
  const prev = process.env.GACHA_TRANSACTIONS_ENABLED; process.env.GACHA_TRANSACTIONS_ENABLED = 'true';
  try {
    const f = fixture(), body = { ...draw(), action: 'service_gacha_draw' };
    await Promise.all([f.queueOwnershipCommand(account, account.characterId, body), f.queueOwnershipCommand(account, account.characterId, body)]);
    assert.equal(f.inserts, 1);
    const row = f.rows.get(body.commandId); row.receipt = rejected(row); row.status = 'REJECTED';
    row.reasonCode = 'GACHA_POLICY_PENDING'; row.resultingRevision = 7; row.confirmedAt = '2026-10-14T20:00:00+08:00';
    f.move('prontera'); const before = f.admissions;
    const retry = await f.queueOwnershipCommand(account, account.characterId, body);
    assert.deepEqual(retry.receipt, row.receipt); assert.equal(f.admissions, before); assert.equal(f.inserts, 1);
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
  const f = fixture(), deps = { ...gacha, ...f, HttpError, requestBody: async (req) => { let body = ''; for await (const c of req) body += c; return JSON.parse(body || '{}'); },
    json: (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); } };
  const route = new Function('deps', `with(deps) { return async function(request, response, account, url) {
    ${section("    if (['/api/gacha/draw'", "    if (url.pathname === '/api/gacha' && request.method === 'GET')")}
    return json(response,404,{error:'not_found'}); }; }`)(deps);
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
    assert.equal(f.inserts, 0);
    process.env.GACHA_TRANSACTIONS_ENABLED = 'true'; const body = draw();
    const queued = await post('/api/gacha/draw', body); assert.equal(queued.status, 202); assert.equal((await queued.json()).command.status, 'QUEUED');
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
  const entry = { available: true, charId: account.characterId, native: { revision: 7, admission: { service_gacha_draw: true } } };
  const body = draw(); delete body.commandId; delete body.expectedRevision;
  const c = createGachaClient(deps); await assert.rejects(c.submit('draw', entry, body), /timeout/);
  const retry = createGachaClient(deps); await assert.rejects(retry.submit('draw', entry, body), /timeout/);
  assert.deepEqual(sent[0], sent[1]);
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

test('client settles CONFIRMED redeem, keeps ACCEPTED/UNCERTAIN pending without retry', async () => {
  const saved = new Map(), sent = [];
  const storage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
  const c = createGachaClient({ storage, newId: randomUUID, request: async (u, o) => { sent.push(o.body); throw Error('timeout'); } });
  const entry = { available: true, charId: account.characterId, native: { revision: 7, admission: { service_gacha_redeem: true } } };
  const payload = gacha.normalizeGachaIntent('service_gacha_redeem', storageBody()).payload;
  await assert.rejects(c.submit('redeem', entry, payload), /timeout/);
  const body = JSON.parse(sent[0]);
  const mk = (status, reasonCode, receipt) => ({ commandId: body.commandId, charId: entry.charId, expectedRevision: 7, status,
    reasonCode, resultingRevision: 77, confirmedAt: status === 'CONFIRMED' ? '2026-10-14T20:00:00+08:00' : '',
    receipt: { ...receipt, commandId: body.commandId, request: payload } });
  const accepted = mk('ACCEPTED', 'GACHA_RESULT_UNKNOWN', redeemReceipt('ACCEPTED'));
  assert.equal(c.isUncertain(accepted), true);
  assert.equal(c.settle(accepted, account.accountId), false); assert.notEqual(c.pending, null);
  assert.equal(sent.length, 1);
  assert.equal(c.settle(mk('CONFIRMED', 'OK', { ...redeemReceipt('CONFIRMED'), mutated: null }), account.accountId), false);
  assert.equal(c.settle(mk('CONFIRMED', 'OK', redeemReceipt('CONFIRMED')), account.accountId), true);
  assert.equal(c.pending, null);
});
