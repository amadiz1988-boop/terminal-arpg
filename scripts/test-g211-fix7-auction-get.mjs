// G8L-211 fix7: real auction/mail transports, deterministic GET deadlines; no runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {mailMessage} from '../ops/ro-stack/dashboard/mail-panel.mjs';

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const snapshot = {accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', mail: [], attachments: [], items: {}};
const response = data => ({ok: true, status: 200, json: async () => data});
const storage = () => { const values = new Map(); return {getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k)}; };
const commandId = '623e4567-e89b-42d3-a456-426614174000';
const pendingKey = 'auction-command:8:7';

for (const stage of ['fetch', 'body']) test(`auction/mail ${stage}: timeout aborts one GET, retains data and permits one manual read`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const calls = []; let hang = false, late;
  const client = createAuctionClient({storage: storage(), fetcher: async (url, options) => {
    calls.push({url, options});
    if (!hang) return response(snapshot);
    const never = new Promise(resolve => { late = resolve; });
    return stage === 'fetch' ? never : {ok: true, json: () => never};
  }});
  await client.refresh(); hang = true;
  let error = null, settled = false;
  const read = client.refresh().catch(e => { error = e; }).finally(() => { settled = true; });
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true, 'GET must finish even if the transport ignores AbortSignal');
  await read;
  assert.equal(error?.code, 'READ_TIMEOUT');
  assert.equal(calls.at(-1).options.signal.aborted, true);
  assert.match(mailMessage(error.message), /讀取.*逾時/);
  assert.doesNotMatch(mailMessage(error.message), /READ_TIMEOUT/);
  assert.equal(client.raw, snapshot, 'failed read preserves last accepted snapshot');
  late(stage === 'fetch' ? response({...snapshot, revision: 1}) : {...snapshot, revision: 1});
  await flush(); assert.equal(client.raw.revision, 10, 'late response must not overwrite accepted data');
  t.mock.timers.tick(60_000); await flush(); assert.equal(calls.length, 2, 'timeout never retries');
  hang = false; await client.refresh(); assert.equal(calls.length, 3, 'one explicit click issues exactly one read');
  assert.ok(calls.every(c => c.options.method !== 'POST'));
  client.detach();
});

test('auction result check: timeout retains original pending ID, no command repost or automatic GET', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const saved = storage(), calls = [];
  const client = createAuctionClient({storage: saved, fetcher: async (url, options) => {
    calls.push({url, options});
    return url.includes('/snapshot?') ? response(snapshot) : new Promise(() => {});
  }});
  await client.refresh(); saved.setItem(pendingKey, JSON.stringify({commandId, action: 'auction_order_cancel'}));
  let result, settled = false;
  const check = client.reconcile().then(value => { result = value; settled = true; });
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true, 'manual original-ID check has its own HTTP deadline');
  await check; assert.equal(result.commandId, commandId); assert.equal(result.state, 'PENDING');
  assert.equal(client.pending.commandId, commandId, 'HTTP deadline is not a command rejection');
  assert.match(mailMessage(result.reason), /讀取.*逾時/);
  t.mock.timers.tick(60_000); await flush(); assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.options.method !== 'POST'));
  client.detach();
});

test('auction detach cancels a stuck opening GET immediately without old data commit', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let options, resolveRead;
  const client = createAuctionClient({storage: storage(), fetcher: (url, opts) => {
    options = opts; return new Promise(resolve => { resolveRead = resolve; });
  }});
  let settled = false, error;
  const read = client.refresh().catch(e => { error = e; }).finally(() => { settled = true; });
  await flush(); client.detach(); await flush();
  assert.equal(settled, true, 'detach must release an in-flight GET without waiting for its deadline');
  await read; assert.equal(error?.name, 'AbortError'); assert.equal(options.signal.aborted, true);
  resolveRead(response(snapshot)); await flush(); assert.equal(client.raw, null);
});

test('auction: a new explicit result check cancels the old HTTP observer without waiting for deadline', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const saved = storage(); let commandReads = 0;
  const client = createAuctionClient({storage: saved, fetcher: async url => {
    if (url.includes('/snapshot?')) return response(snapshot);
    commandReads++; return new Promise(() => {});
  }});
  await client.refresh(); saved.setItem(pendingKey, JSON.stringify({commandId, action: 'auction_order_cancel'}));
  let oldSettled = false;
  const old = client.reconcile().then(value => { oldSettled = true; return value; });
  await flush(); const next = client.reconcile(); await flush();
  assert.equal(oldSettled, true, 'begin() must abort the old HTTP request as well as the push waiter');
  assert.equal(await old, null);
  client.detach(); assert.equal(await next, null);
  assert.equal(commandReads, 2, 'each explicit action reads the same command once');
  assert.equal(client.pending.commandId, commandId);
});

test('auction GET preserves its existing HTTP error code/status contract', async () => {
  const client = createAuctionClient({storage: storage(), fetcher: async () => ({ok: false, status: 403, json: async () => ({code: 'ACCESS_DENIED', error: 'other'})})});
  await assert.rejects(client.refresh(), error => error.message === 'ACCESS_DENIED' && error.status === 403);
  client.detach();
});
