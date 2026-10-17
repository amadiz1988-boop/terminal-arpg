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
import * as gacha from '../ops/ro-stack/gacha-transaction.mjs';
import { readGachaEntry } from '../ops/ro-stack/gacha-media.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { createGachaClient, GACHA_POLICY, previewGachaCost, previewGachaWeek, gachaRedeemChoices, gachaRedeemPayload, gachaRedeemReadback } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';

const source = fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const account = { accountId: 2000001, characterId: 150001 };
const draw = (overrides = {}) => ({ commandId: randomUUID(), expectedRevision: 7,
  machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 9, ...overrides });
class HttpError extends Error { constructor(status, message) { super(message); this.statusCode = status; } }
function fixture() {
  const rows = new Map(), wakes = []; let inserts = 0, admissions = 0;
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
  // G8L-211: queue/read tell the push broker which Native command to expect and when its wake hint ends.
  const stateSseBroker = { expectWake: (charId, commandId) => wakes.push({ op: 'expect', charId, commandId }),
    clearWake: (charId, commandId) => wakes.push({ op: 'clear', charId, commandId }) };
  const deps = { ...gacha, sql, HttpError, createHash, randomUUID, stateSseBroker,
    notifyPersistentAgentCommand: createCommandWakeNotifier(0),
    escapeSql: (value) => String(value).replaceAll("'", "''"),
    decodeHexText: (hex) => Buffer.from(hex, 'hex').toString(),
    farmOperations: { assertCurrent() {} }, ownershipActions: new Set(gacha.GACHA_ACTIONS),
    rolloutGatedActions: new Set(), commandIdPattern: /^[0-9a-f-]{36}$/i,
    worldTree: { ownsAction: () => false }, isKafraAction: () => false,
    runtimeMode: 'isolated-test', recordRolloutEvent: async () => {},
    parseOwnershipCommandRow: runInNewContext(section('function parseOwnershipCommandRow(', 'async function getOwnershipStatus(') + ';parseOwnershipCommandRow'),
    jobChangeReaders: { readLive: async () => live },
    readGachaEntry: async (viewer, readLive) => { admissions++; return readGachaEntry(viewer, readLive, {
      enabled: true, readNative: async () => ({ available: nativeAvailable, charId: Number(viewer.characterId),
        accountId: Number(viewer.accountId), revision: 7, inventoryGeneration: 9,
        admission: Object.fromEntries(gacha.GACHA_ACTIONS.map(a => [a, true])),
        machines: { refine: { admission: { '1': true, '10': true } } } }),
    }); },
  };
  const functions = runInNewContext(`(function() { ${section('async function getOwnershipCommand(', '// P2I canonical job-commit transport.')}
    return { queueOwnershipCommand, getOwnershipCommand }; })()`, { ...deps, AUCTION_ACTIONS, Object, JSON });
  return { ...functions, rows, wakes, get inserts() { return inserts; }, get admissions() { return admissions; },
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

test('real queue checks admission once; duplicate ids read original receipt even after leaving hub', async () => {
  const prev = process.env.GACHA_TRANSACTIONS_ENABLED; process.env.GACHA_TRANSACTIONS_ENABLED = 'true';
  try {
    const f = fixture(), body = { ...draw(), action: 'service_gacha_draw' };
    await Promise.all([f.queueOwnershipCommand(account, account.characterId, body), f.queueOwnershipCommand(account, account.characterId, body)]);
    assert.equal(f.inserts, 1);
    assert.ok(f.wakes.length > 0 && f.wakes.every(w => w.op === 'expect' && w.charId === account.characterId && w.commandId === body.commandId),
      'queued command registers its wake hint with the push broker');
    const row = f.rows.get(body.commandId); row.receipt = rejected(row); row.status = 'REJECTED';
    row.reasonCode = 'GACHA_POLICY_PENDING'; row.resultingRevision = 7; row.confirmedAt = '2026-10-14T20:00:00+08:00';
    f.move('prontera'); const before = f.admissions;
    const retry = await f.queueOwnershipCommand(account, account.characterId, body);
    assert.ok(f.wakes.some(w => w.op === 'clear' && w.commandId === body.commandId), 'the terminal read ends the wake hint');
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
    jobChangeReaders: { readLive: async () => ({ fresh: true, map: 'g8l_hub' }) },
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
  await assert.rejects(c.submit('redeem', entry, payload), /timeout/);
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
  assert.equal(c.settle(downgraded, account.accountId), false);
  assert.equal(sent.length, 1);
  assert.equal(c.settle(mk('CONFIRMED', 'OK', { ...redeemReceipt('CONFIRMED'), mutated: null }), account.accountId), false);
  const receipt = { ...redeemReceipt('CONFIRMED'), currencyDelta: 2, currencyAfter: 12, inventoryGenerationAfter: 10,
    picklog: [{ itemId: 4001, amount: -2, type: 'N' }, { itemId: 60000, amount: 2, type: 'N' }],
    redeem: { ...redeemReceipt('CONFIRMED').redeem, amount: 2, sourceAmountAfter: 4,
      inventoryGenerationBefore: 9, storageGenerationBefore: 34, storageGenerationAfter: 35 } };
  const command = mk('CONFIRMED', 'OK', receipt);
  const snapshot = { consistent: true, accountId: account.accountId, charId: account.characterId, revision: 77,
    inventoryGeneration: 10, storageGeneration: 35, inventory: [{ itemId: 60000, amount: 12 }],
    storage: [{ itemId: 4001, amount: 4, storageIndex: 12, itemIdentity: ident }] };
  assert.equal(c.settle(command, account.accountId), false);
  for (const bad of [{ ...snapshot, accountId: 1 }, { ...snapshot, storageGeneration: 34 },
    { ...snapshot, inventoryGeneration: 9 }, { ...snapshot, storage: [{ ...snapshot.storage[0], amount: 6 }] },
    { ...snapshot, inventory: [{ itemId: 60000, amount: 13 }] }]) assert.equal(c.settle(command, account.accountId, bad), false);
  assert.equal(c.settle(command, account.accountId, snapshot), true);
  assert.equal(c.pending, null);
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
  await assert.rejects(c.submit('redeem', entry, payload), /timeout/);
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
    ${part('const canTransact =', 'const save =')}
    ${part('async function settleLive(', 'function renderPages()')}
    return { liveTransaction, queryPending, pendingControls, canTransact, message: () => transactionMessage };
  })()`, { LIVE: true, liveEntry, client, redeemSnapshot: null, Object, JSON, setTimeout,
    refreshEntry: async () => {}, renderPages() {}, el: (tag, cls, text) => ({ tag, text }) });
}
const pageEntry = () => ({ available: true, accountId: account.accountId, charId: account.characterId,
  native: { revision: 7, inventory: [], admission: { service_gacha_draw: true } } });
const pageStorage = () => {
  const saved = new Map();
  return { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) };
};
const pagePayload = { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 9 };
const pageButtons = (page) => { const buttons = []; page.pendingControls({ append: (...nodes) => buttons.push(...nodes) }); return buttons; };

// Render the actual LIVE draw/exchange functions; only DOM and asset edges are injected.
function noticeHarness(entry, machineIndex = 0) {
  const node = (tag, cls = '', text = '') => ({ tag, className: cls, textContent: text, children: [],
    append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; },
    setAttribute() {} });
  const root = node('main'), client = { pending: null };
  const part = (start, end) => appSource.slice(appSource.indexOf(start), appSource.indexOf(end, appSource.indexOf(start)));
  const page = runInNewContext(`(() => {
    let liveEntry = entry, transactionMessage = '', busy = false, showNotice = false;
    let selectedRedeem = 'storage:3', redeemAmount = 1;
    ${part('const closedReason =', 'const save =')}
    ${part('function renderGacha()', "document.querySelectorAll('#pages button')").replace('function renderExchangeIOS(', 'function realRenderExchangeIOS(')}
    return { renderGacha, renderExchange, setEntry: value => { liveEntry = value; },
      setMessage: value => { transactionMessage = value; } };
  })()`, { LIVE: true, entry, client, machineIndex, el: node, $: () => root, playFilm() {}, pendingControls() {},
    machineKeys: () => ['refine', 'head_top_a'], SRC: {}, GACHA_POLICY, Number, Object,
    pools: { machines: { refine: { label: '精鍊' }, head_top_a: { label: '頭上服飾' } } },
    gods: { machines: [{}, {}] }, exchange: { scene: {} }, redeemSnapshot: {}, cardCatalog: {},
    gachaRedeemChoices: () => [{ source: 'storage', tier: 'NORMAL', row: { storageIndex: 3, itemId: 4001, amount: 2 } }],
    COIN: '', renderExchangeIOS: (host, o) => { const b = node('button', 'pull', '兌換'); b.disabled = o.disabled; b.items = o.items; host.append(b); },
    redeemSelection: null, redeemBatchRunning: false,
    window: { roAssetResolver: { resolveItemAsset: () => ({ name: '卡片' }) } } });
  const all = (n = root) => typeof n === 'object' ? [n, ...n.children.flatMap(c => all(c))] : [];
  return { ...page, client, hints: () => all().filter(n => n.className === 'hint').map(n => n.textContent),
    buttons: () => all().filter(n => n.tag === 'button' && n.className === 'pull') };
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
      if (entry.onHub) assert.ok(page.hints().at(-1).includes(reason));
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
  page.renderGacha(); assert.ok(page.hints()[0].includes('GACHA_COSTUME_LOCKED'));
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
  entry.native.machines.refine.tenReason = 'GACHA_COSTUME_LOCKED'; page.renderGacha(); assert.equal(page.hints()[0], '抽取暫時無法使用（GACHA_COSTUME_LOCKED）');
  page.renderExchange(); assert.equal(page.hints().at(-1), '');
});
test('pending transactions and missing quotes use their own status instead of a preparation notice', async () => {
  const entry = await noticeEntry(), page = noticeHarness(entry);
  page.client.pending = { charId: account.characterId };
  page.renderGacha(); assert.deepEqual(page.hints(), ['']);
  assert.ok(page.buttons().every(b => b.disabled));
  page.setMessage('原指令收據尚未確認'); page.renderExchange();
  assert.equal(page.hints().at(-1), '原指令收據尚未確認');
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

test('reload authoritative command_not_found clears storage and reopens new transaction controls', async () => {
  const storage = pageStorage(), entry = pageEntry();
  const first = createGachaClient({ storage, request: async () => { throw Error('timeout'); } });
  await assert.rejects(first.submit('draw', entry, pagePayload));
  const reload = createGachaClient({ storage, request: async () => ({ ok: false, status: 404,
    json: async () => ({ error: 'command_not_found' }) }) });
  const page = appHarness(reload, entry); await page.queryPending();
  assert.equal(reload.pending, null); assert.equal(page.canTransact('draw'), true);
  assert.equal(createGachaClient({ storage }).pending, null);
});

test('query errors preserve pending except exact authoritative 404 command_not_found', async () => {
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
  assert.equal(c.isUncertain({ commandId, status: 'ACCEPTED', receipt: { commandId, status: 'ACCEPTED', outcome: 'UNCERTAIN' } }), true);
  const reload = createGachaClient({ storage, request }), page = appHarness(reload, entry);
  const [query, retry] = pageButtons(page); assert.equal(query.disabled, false); assert.equal(retry.disabled, true);
  retry.onclick(); await nextTurn(); assert.equal(posts, 1);
  await page.queryPending(); assert.equal(reload.pending.uncertain, true);
  await assert.rejects(reload.submit('draw', entry, pagePayload), /GACHA_RESULT_UNKNOWN/);
  assert.equal(posts, 1);
});

// G8L-171 multi-select batch: real redeemBatch/liveTransaction with stubbed edges.
function batchHarness({ snapshots, outcomes }) {
  const a = appSource.indexOf('async function settleLive('), b = appSource.indexOf('function renderPages()', a);
  const sent = [], reveals = [];
  let snapIdx = 0;
  const ctx = { LIVE: true, liveEntry: { available: true, accountId: 1, charId: 2, native: { admission: { service_gacha_redeem: true } } },
    client: { pending: null }, redeemSnapshot: null, cardCatalog: {}, Object, JSON, Number, setTimeout, sent, reveals, outcomes,
    refreshEntry: async () => { ctx.redeemSnapshot = snapshots[Math.min(snapIdx++, snapshots.length - 1)]; },
    gachaRedeemChoices: (snap) => snap.rows.map(row => ({ source: row.source, tier: 'NORMAL', row: Object.assign(row, { [row.source === 'storage' ? 'storageIndex' : 'inventoryIndex']: row.idx }) })),
    gachaRedeemPayload: (snap, c, amount) => { if (!snap.rows.includes(c.row) || amount > c.row.amount) throw Error('GACHA_SELECTION_STALE'); return { itemId: c.row.itemId, idx: c.row.idx, amount }; },
    GachaReveal: function (o) { reveals.push(o); this.show = () => {}; }, renderPages() { ctx.renderCount = (ctx.renderCount || 0) + 1; }, el: (tag, cls, text) => ({ tag, text }) };
  const src = appSource.slice(a, b).replace(/async function liveTransaction\(operation, payload\) \{[\s\S]*?\r?\n\}\r?\n(?=\/\/ G8L-171)/,
    'async function liveTransaction(operation, payload) { sent.push(payload); const o = outcomes[sent.length - 1]; if (!o.ok && o.msg) transactionMessage = o.msg; return o; }\n');
  const page = runInNewContext(`(() => { let busy = false, revealOpen = false, transactionMessage = '';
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
  let reads = 0; const realRefresh = h.ctx.refreshEntry;
  h.ctx.refreshEntry = async () => { if (++reads === 2) throw Error('KAFRA_READ_FAILED'); return realRefresh(); };
  const r = await h.page.redeemBatch([{ source: 'inventory', itemId: 4001, itemIdentity: idA, amount: 3 }, { source: 'storage', itemId: 4054, itemIdentity: idB, amount: 1 }]);
  assert.equal(r.done, 1); assert.equal(r.coins, 3); assert.match(r.stopped, /KAFRA_READ_FAILED/);
  assert.match(h.page.message(), /已完成 1／2 筆.*KAFRA_READ_FAILED/);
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

// G8L-171 #177 review F4: run the real split-view component (renderExchangeIOS) on a small fake DOM with fake timers.
function fakeDom() {
  const listeners = new Map(), on = (target) => (ev, fn) => { const k = target + ':' + ev; listeners.set(k, [...(listeners.get(k) || []), fn]); };
  const off = (target) => (ev, fn) => { const k = target + ':' + ev; listeners.set(k, (listeners.get(k) || []).filter(x => x !== fn)); };
  class El {
    constructor(tag) { this.tag = tag; this.className = ''; this._text = ''; this.children = []; this.parent = null; this.attrs = {}; this.ls = {}; this.disabled = false; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); }
    append(...n) { for (const c of n) { if (typeof c === 'object') c.parent = this; this.children.push(c); } }
    replaceChildren(...n) { for (const c of this.children) if (typeof c === 'object') c.parent = null; this.children = []; this.append(...n); }
    remove() { if (this.parent) { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; } }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(ev, fn) { (this.ls[ev] ||= []).push(fn); }
    fire(ev, extra = {}) { const e = { type: ev, target: this, preventDefault() {}, stopPropagation() { this.stopped = true; }, ...extra };
      for (let n = this; n && !e.stopped; n = n.parent) { if (n.inert) return; for (const fn of n.ls[ev] || []) fn(e); if (ev === 'click' && n.onclick && !e.stopped) n.onclick(e); }
      if (!e.stopped) for (const fn of listeners.get('document:' + ev) || []) fn(e); }
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n.tag === 'main'; }
    removeAttribute(k) { delete this.attrs[k]; }
    click(detail = 1) { if (!this.disabled) this.fire('click', { detail }); }
    focus() { doc.activeElement = this; }
    has(c) { return this.className.split(/\s+/).includes(c); }
    all(pred = () => true) { return this.children.filter(c => typeof c === 'object').flatMap(c => [...(pred(c) ? [c] : []), ...c.all(pred)]); }
    querySelectorAll(sel) { return this.all(c => c.has(sel.slice(1))); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  let now = 0, seq = 0; const timers = new Map();
  const clock = { setTimeout: (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; }, clearTimeout: (id) => timers.delete(id),
    tick(ms) { const end = now + ms; for (;;) { const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break; timers.delete(next[0]); now = next[1].at; next[1].fn(); } now = end; }, pending: () => timers.size };
  const fireGlobal = (target, ev) => { for (const fn of listeners.get(target + ':' + ev) || []) fn({ type: ev }); };
  const doc = { activeElement: null, createElement: t => new El(t), addEventListener: on('document'), removeEventListener: off('document'),
    fire(ev, extra = {}) { const e = { type: ev, target: doc, preventDefault() {}, stopPropagation() {}, ...extra }; for (const fn of listeners.get('document:' + ev) || []) fn(e); },
    listenerCount: ev => (listeners.get('document:' + ev) || []).length };
  return { El, clock, fireGlobal, window: { addEventListener: on('window') }, document: doc };
}
function exchangeUi(items, opt = {}) {
  const a = appSource.indexOf('// One hold timer for the whole page.'), b = appSource.indexOf('let redeemSelection = null;');
  const c = appSource.indexOf('// G8L-171 card exchange, iOS-style'), d = appSource.indexOf('function renderExchangeIOS(');
  assert.ok(a > 0 && b > a && c > 0 && d > c);
  const dom = fakeDom(), confirmed = [];
  const run = runInNewContext(`(() => { ${appSource.slice(c, b)}
    return renderExchangeIOS; })()`, { window: dom.window, document: dom.document, setTimeout: dom.clock.setTimeout, clearTimeout: dom.clock.clearTimeout, Math, Object, String });
  const root = new dom.El('main');
  const render = () => run(root, { variant: 'c', items, rates: GACHA_POLICY.rates, selection: opt.selection || (opt.selection = {}), onConfirm: (p, coins) => confirmed.push({ p, coins }) });
  render();
  const rowOf = name => root.querySelectorAll('.iosx-row').find(r => r.querySelector('.n').textContent === name);
  const count = name => Number(rowOf(name).querySelector('.iosx-step').children.find(c => c.tag === 'b').textContent);
  const btn = (name, cls) => rowOf(name).querySelector('.iosx-step').children.find(c => c.className === cls);
  return { dom, root, render, rowOf, count, btn, confirmed, sel: opt.selection, total: () => root.querySelector('.iosx-sum').children.find(c => c.tag === 'b').textContent };
}
const uiItems = [
  { key: 'inventory:3', name: '綠棉蟲卡片', tier: 'NORMAL', source: 'inventory', amount: 6 },
  { key: 'inventory:4', name: '幽靈波利卡片', tier: 'BOSS', source: 'inventory', amount: 1 },
  { key: 'storage:9', name: '盜蟲卡片', tier: 'NORMAL', source: 'storage', amount: 7 },
  { key: 'storage:10', name: '海盜之王卡片', tier: 'MVP', source: 'storage', amount: 2 }];
test('exchange UI: backpack and storage are two sections on one page; rows show only name and count, type by colour class', () => {
  const ui = exchangeUi(uiItems);
  const secs = ui.root.querySelectorAll('.iosx-sec');
  assert.deepEqual(secs.map(s => s.querySelector('.t').textContent), ['背包', '倉庫']);
  assert.deepEqual(secs[0].querySelectorAll('.iosx-row').length, 2); assert.deepEqual(secs[1].querySelectorAll('.iosx-row').length, 2);
  for (const r of ui.root.querySelectorAll('.iosx-row')) {
    assert.doesNotMatch(r.querySelector('.iosx-name').textContent, /背包|倉庫|NORMAL|BOSS|MVP/);
    assert.match(r.querySelector('.iosx-name').textContent, /^.+卡片×\d+$/);
  }
  assert.ok(ui.rowOf('綠棉蟲卡片').has('tier-normal')); assert.ok(ui.rowOf('幽靈波利卡片').has('tier-boss')); assert.ok(ui.rowOf('海盜之王卡片').has('tier-mvp'));
  assert.equal(ui.root.querySelectorAll('input').length, 0);
});
test('exchange UI: tapping selects multiple cards, highlights them and totals tokens with the real rates', () => {
  const ui = exchangeUi(uiItems);
  for (let i = 0; i < 3; i++) ui.rowOf('綠棉蟲卡片').click();
  ui.rowOf('幽靈波利卡片').click(); ui.rowOf('幽靈波利卡片').click(); // capped at owned (1)
  ui.rowOf('盜蟲卡片').fire('keydown', { key: 'Enter' });               // keyboard select (F5)
  assert.equal(ui.count('綠棉蟲卡片'), 3); assert.equal(ui.count('幽靈波利卡片'), 1); assert.equal(ui.count('盜蟲卡片'), 1);
  assert.ok(ui.rowOf('綠棉蟲卡片').has('sel') && ui.rowOf('盜蟲卡片').has('sel') && !ui.rowOf('海盜之王卡片').has('sel'));
  assert.ok(ui.rowOf('綠棉蟲卡片').querySelector('.iosx-step').has('on'));
  assert.equal(ui.total(), '+' + (3 * GACHA_POLICY.rates.NORMAL + 1 * GACHA_POLICY.rates.BOSS + 1 * GACHA_POLICY.rates.NORMAL));
  assert.match(ui.root.querySelector('.iosx-sum').textContent, /已選 5 張/);
});
test('exchange UI: +/- hold repeats and always stops (pointerup, cancel, leave, blur, hidden tab, re-render, bounds)', () => {
  const ui = exchangeUi(uiItems), { clock, fireGlobal } = ui.dom;
  ui.btn('盜蟲卡片', 'p').fire('pointerdown'); assert.equal(ui.count('盜蟲卡片'), 1);
  clock.tick(1000); const held = ui.count('盜蟲卡片'); assert.ok(held > 2, 'hold should repeat');
  fireGlobal('window', 'pointerup'); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), held); assert.equal(clock.pending(), 0);
  for (const stop of [() => fireGlobal('window', 'pointercancel'), () => fireGlobal('window', 'blur'), () => fireGlobal('document', 'visibilitychange'), () => ui.render()]) {
    ui.sel['storage:9'] = 1; ui.render();
    ui.btn('盜蟲卡片', 'p').fire('pointerdown'); clock.tick(400); const v = ui.count('盜蟲卡片');
    stop(); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), v); assert.equal(clock.pending(), 0);
  }
  ui.sel['storage:9'] = 1; ui.render(); const plus = ui.btn('盜蟲卡片', 'p');
  plus.fire('pointerdown'); plus.fire('pointerleave'); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), 2);
  ui.btn('盜蟲卡片', 'p').fire('pointerdown'); clock.tick(60000);                 // never released: stops itself at the cap
  assert.equal(ui.count('盜蟲卡片'), 7); assert.equal(clock.pending(), 0);
  ui.btn('盜蟲卡片', 'm').fire('pointerdown'); clock.tick(60000);
  assert.equal(ui.count('盜蟲卡片'), 0); assert.equal(clock.pending(), 0);
});
test('exchange UI: long-press opens a quantity sheet; 兌換 asks for confirmation before anything is sent', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  const row = ui.rowOf('盜蟲卡片'); row.fire('pointerdown'); clock.tick(500); row.fire('pointerup');
  const sheet = ui.root.querySelector('.iosx-sheet'); assert.ok(sheet);
  sheet.querySelector('.iosx-quick').children.find(b => b.textContent === '全部').click();
  assert.equal(ui.count('盜蟲卡片'), 7); assert.equal(ui.root.querySelector('.iosx-sheet'), null);
  ui.rowOf('綠棉蟲卡片').click();
  ui.root.querySelector('.iosx-go').click();
  const alert = ui.root.querySelector('.iosx-alert'); assert.ok(alert); assert.equal(ui.confirmed.length, 0);
  assert.match(alert.textContent, /將 8 張卡片換成 8 個轉蛋貨幣/);
  assert.deepEqual(alert.querySelectorAll('.iosx-confirm-list').flatMap(l => l.children).map(li => li.textContent), ['綠棉蟲卡片背包×1', '盜蟲卡片倉庫×7']);
  alert.querySelector('.iosx-alert-btns').children[0].click();                // 取消
  assert.equal(ui.root.querySelector('.iosx-alert'), null); assert.equal(ui.confirmed.length, 0);
  ui.root.querySelector('.iosx-go').click();
  ui.root.querySelector('.iosx-alert').querySelector('.iosx-alert-btns').children[1].click(); // 兌換
  assert.equal(ui.confirmed.length, 1); assert.equal(ui.confirmed[0].coins, 8);
  assert.deepEqual(ui.confirmed[0].p.map(x => [x.item.key, x.amount]), [['inventory:3', 1], ['storage:9', 7]]);
});

// G8L-171 #177 review 2 (N1-N6).
test('N1: keyboard focus returns to the same card row (by key) after each re-render', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.rowOf('盜蟲卡片').focus();
  for (let i = 0; i < 3; i++) doc.activeElement.fire('keydown', { key: 'Enter' });
  assert.equal(ui.count('盜蟲卡片'), 3);
  assert.equal(doc.activeElement, ui.rowOf('盜蟲卡片')); assert.equal(doc.activeElement.attrs['data-key'], 'storage:9');
  doc.activeElement.fire('keydown', { key: ' ' }); assert.equal(ui.count('盜蟲卡片'), 4);
  ui.btn('盜蟲卡片', 'p').focus(); ui.btn('盜蟲卡片', 'p').click(0);
  assert.equal(doc.activeElement, ui.btn('盜蟲卡片', 'p'));                   // focus stays on the same + button
});
test('N2: +/- work from the keyboard and Enter on − does not bubble to the row', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.sel['inventory:3'] = 3; ui.render();
  const minus = ui.btn('綠棉蟲卡片', 'm'); minus.focus();
  minus.fire('keydown', { key: 'Enter' }); assert.equal(ui.count('綠棉蟲卡片'), 3); // keydown alone never reaches the row
  minus.click(0); assert.equal(ui.count('綠棉蟲卡片'), 2);                           // browser keyboard click (detail 0)
  ui.btn('綠棉蟲卡片', 'm').click(0); ui.btn('綠棉蟲卡片', 'm').click(0); assert.equal(ui.count('綠棉蟲卡片'), 0);
  assert.equal(doc.activeElement, ui.rowOf('綠棉蟲卡片'));                           // − disabled at 0: focus falls back to the row
  ui.btn('綠棉蟲卡片', 'p').click(0); assert.equal(ui.count('綠棉蟲卡片'), 1);
  ui.btn('綠棉蟲卡片', 'p').click(1); assert.equal(ui.count('綠棉蟲卡片'), 1);       // pointer click is handled by pointerdown only
});
test('N3: Esc closes the confirm dialog and quantity sheet, focus moves in, dialogs never stack', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document, { clock } = ui.dom;
  ui.rowOf('綠棉蟲卡片').click();
  const go = () => ui.root.querySelector('.iosx-go');
  go().click(); go().click(); go().click();
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 1);
  const alert = ui.root.querySelector('.iosx-alert');
  assert.equal(doc.activeElement, alert.querySelector('.iosx-alert-btns').children[0]); // 取消 focused inside the dialog
  doc.activeElement.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(ui.confirmed.length, 0);
  assert.equal(doc.activeElement, go());
  const row = ui.rowOf('盜蟲卡片'); row.fire('pointerdown'); clock.tick(500); row.fire('pointerup');
  assert.equal(doc.activeElement, ui.root.querySelector('.iosx-done'));
  go().click(); assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 1);          // confirm cannot stack on the sheet
  const r2 = ui.rowOf('綠棉蟲卡片'); r2.fire('pointerdown'); clock.tick(500); r2.fire('pointerup');
  assert.equal(ui.root.querySelectorAll('.iosx-sheet').length, 1);                      // nor a second sheet
  doc.activeElement.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(doc.activeElement, ui.rowOf('盜蟲卡片'));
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
test('N6: a row long-press timer is cleared on re-render and never fires for a detached row', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  ui.rowOf('盜蟲卡片').fire('pointerdown'); clock.tick(200);
  ui.render(); clock.tick(1000);
  assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(clock.pending(), 0);
  ui.rowOf('盜蟲卡片').fire('pointerdown'); clock.tick(200);
  ui.rowOf('綠棉蟲卡片').fire('keydown', { key: 'Enter' });                          // internal draw() also clears it
  clock.tick(1000); assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(clock.pending(), 0);
});

// G8L-171 #177 review 3 (N-A, N-B).
test('N-A: the confirm dialog makes the page inert and exchanges exactly what it showed', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.rowOf('綠棉蟲卡片').click();
  ui.root.querySelector('.iosx-go').click();
  const main = ui.root.querySelector('.iosx-main'), row = ui.rowOf('盜蟲卡片');
  assert.equal(main.inert, true); assert.equal(main.attrs['aria-hidden'], 'true');
  row.focus(); row.fire('keydown', { key: 'Enter' }); row.click();                // Shift+Tab back to a row, then Enter/click
  assert.equal(ui.count('盜蟲卡片'), 0);
  ui.sel['storage:9'] = 5;                                                           // even if the live selection changes anyway
  ui.root.querySelector('.iosx-alert').querySelector('.iosx-alert-btns').children[1].click();
  assert.equal(ui.confirmed.length, 1);
  assert.deepEqual(ui.confirmed[0].p.map(x => [x.item.key, x.amount]), [['inventory:3', 1]]);
  assert.equal(ui.confirmed[0].coins, 1);
  assert.equal(ui.root.querySelector('.iosx-main').inert, false); assert.equal(ui.root.querySelector('.iosx-main').attrs['aria-hidden'], undefined);
});
test('N-A: the quantity sheet also makes the page inert until it closes', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  const r = ui.rowOf('盜蟲卡片'); r.fire('pointerdown'); clock.tick(500); r.fire('pointerup');
  assert.ok(ui.root.querySelector('.iosx-sheet')); assert.equal(ui.root.querySelector('.iosx-main').inert, true);
  ui.rowOf('綠棉蟲卡片').fire('keydown', { key: 'Enter' }); assert.equal(ui.count('綠棉蟲卡片'), 0);
  ui.root.querySelector('.iosx-done').click();
  assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(ui.root.querySelector('.iosx-main').inert, false);
});
test('N-B: Esc on the document closes a dialog wherever focus is, and the listener is removed', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document, { clock } = ui.dom;
  ui.rowOf('綠棉蟲卡片').click(); ui.root.querySelector('.iosx-go').click();
  doc.activeElement = null; assert.equal(doc.listenerCount('keydown'), 1);
  doc.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(ui.confirmed.length, 0); assert.equal(doc.listenerCount('keydown'), 0);
  const r = ui.rowOf('盜蟲卡片'); r.fire('pointerdown'); clock.tick(500); r.fire('pointerup');
  doc.activeElement = null; doc.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(doc.listenerCount('keydown'), 0);
  doc.fire('keydown', { key: 'Escape' }); assert.equal(ui.confirmed.length, 0);   // no dialog: Esc does nothing
});
