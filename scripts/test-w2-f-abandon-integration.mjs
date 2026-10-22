import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createCommandAbandon} from '../ops/ro-stack/command-abandon.mjs';
import {COMMAND_TABLE} from '../ops/ro-stack/command-table.mjs';
import {createCommandGate, commandWriteGrant} from '../ops/ro-stack/command-gate.mjs';
import {enqueueCommand} from '../ops/ro-stack/command-queue-writer.mjs';
import {createCommandResultPush, commandViewSql} from '../ops/ro-stack/command-result-push.mjs';
import {createItemActionAdmission} from '../ops/ro-stack/item-action-admission.mjs';

const id = '10000000-0000-4000-8000-000000000054', account = {accountId: 3, characterId: 7};
const path = '/api/ro/agents/7/ownership/commands', body = {commandId: id, action: 'abandon'};
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const HttpError = vm.runInNewContext(source.slice(source.indexOf('class HttpError extends Error {'),
  source.indexOf('\nconst serviceEntryAdmission')) + '\nHttpError', {Error});
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));};
const fastTimers = {setTimer: callback => {queueMicrotask(callback); return 1;}, clearTimer() {}};

function server() {
  const rows = new Map(), queries = [], frames = [], cleared = [];
  const sql = async text => {
    queries.push(text);
    if (text.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
      const match = /VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'([^']+)'/.exec(text);
      assert.ok(match, text);
      if (rows.has(match[1])) return '0';
      const terminal = match[7] === 'ABANDONED';
      if (terminal) assert.match(text, /,'ABANDONED','COMMAND_NOT_DELIVERED',CURRENT_TIMESTAMP\(3\),CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/);
      else assert.match(text, /,'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/);
      rows.set(match[1], {commandId: match[1], charId: Number(match[2]), action: match[3], payload: match[4], hash: match[5],
        expectedRevision: Number(match[6]), status: match[7], reasonCode: terminal ? 'COMMAND_NOT_DELIVERED' : '', confirmedAt: terminal ? 42 : '', accountId: 3});
      return '1';
    }
    if (text.startsWith('SELECT c.command_id,c.char_id') && text.includes('c.payload_hash,s.account_id')) {
      assert.equal(text, commandViewSql({ids: [id], admission: true}));
      assert.match(text, /WHERE c.command_id IN \('[0-9a-f-]+'\) LIMIT 1;$/);
      const row = rows.get(/IN \('([0-9a-f-]+)'\) LIMIT 1;/.exec(text)[1]);
      return row ? [row.commandId, row.charId, row.action, row.expectedRevision, row.status, row.reasonCode,
        row.resultingRevision ?? '', row.confirmedAt, row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '', 17, '', row.hash, row.accountId].join('\t') : '';
    }
    if (text.startsWith('SELECT c.payload_hash')) return rows.get(id)?.hash ?? '';
    throw Error(`Unexpected SQL: ${text}`);
  };
  const push = createCommandResultPush({sql, broker: {settings: {commandSource: 'native'},
    publish: frame => frames.push(frame), clearWake: (...args) => cleared.push(args)}});
  const abandon = createCommandAbandon({sql, push, HttpError, clock: () => 42});
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const submit = (input = body, who = account) => gate.dispatch({method: 'POST', path, body: input},
    () => admission(who, input, (a, b) => abandon(a, 7, b), path));
  const original = () => gate.dispatch({method: 'POST', path, body: {action: 'service_shop_buy'}},
    () => enqueueCommand(commandWriteGrant('service_shop_buy'), {commandId: id, charId: 7, action: 'service_shop_buy',
      payload: '{}', payloadHash: 'original-hash', expectedRevision: 4}, {sql}));
  return {rows, queries, frames, cleared, push, submit, original, sql};
}

test('I-54 abandon keeps its command-tracking flow and names the shared ownership route flow', () => {
  const row = COMMAND_TABLE.find(row => row.id === 'command.abandon');
  assert.equal(row.flow, 'F179');
  assert.equal(row.registryFlow, 'F105');
  const registry = JSON.parse(readFileSync(new URL('../docs/g211/flow-registry.json', import.meta.url), 'utf8'));
  const shared = registry.entries.find(entry => entry.kind === 'route' && entry.key.includes('ownership') && entry.flow === row.registryFlow);
  assert.ok(shared, 'registryFlow must name the real registered ownership route');
});

test('I-54 same PK: abandon wins, late original INSERT cannot enqueue gameplay; one committed push even with Native source', async () => {
  const s = server();
  const result = await s.submit();
  assert.equal(result.status, 'ABANDONED');
  assert.equal(s.queries.length, 1, 'successful abandon is exactly one write, no read');
  assert.equal(s.frames.length, 1);
  assert.deepEqual(s.frames[0].command, result);
  assert.equal(await s.original(), '0');
  assert.equal(s.rows.size, 1);
  assert.equal(s.rows.get(id).status, 'ABANDONED');
  assert.equal((await s.push.readAdmission(account, 7, id, 'original-hash')).status, 'ABANDONED');
  assert.equal((await s.submit()).status, 'ABANDONED');
  assert.equal(s.frames.length, 1, 'same request receipt does not publish a second terminal');
});

test('I-54 original wins: abandon returns the original status/receipt without changing it or publishing non-delivery', async () => {
  for (const status of ['QUEUED', 'ACCEPTED', 'CONFIRMED', 'REJECTED']) {
    const s = server();
    assert.equal(await s.original(), '1');
    Object.assign(s.rows.get(id), {status, receipt: {operation: 'BUY', status}, resultingRevision: 5});
    const result = await s.submit();
    assert.equal(result.action, 'service_shop_buy');
    assert.equal(result.status, status);
    assert.deepEqual(result.receipt, {operation: 'BUY', status});
    assert.equal(result.resultingRevision, 5);
    assert.equal(s.rows.size, 1);
    assert.equal(s.frames.length, 0);
    assert.equal(s.queries.length, 3, 'original write, losing control write, single owner-verified read');
  }
});

test('I-54 conflicting owner/character cannot take an existing command; malformed controls write nothing', async () => {
  for (const changes of [{accountId: 4}, {charId: 8}]) {
    const s = server(); await s.original(); Object.assign(s.rows.get(id), changes);
    await assert.rejects(s.submit(), {statusCode: 409});
    assert.equal(s.rows.get(id).action, 'service_shop_buy');
    assert.equal(s.frames.length, 0);
  }
  for (const input of [{...body, expectedRevision: 1}, {...body, payload: {}}, {...body, commandId: 'bad'}]) {
    const s = server(); await assert.rejects(s.submit(input), {statusCode: 422});
    assert.equal(s.queries.length, 0);
  }
});

test('I-54 Kafra/gacha stored-copy validation returns the verified tombstone rather than rejecting its different hash', async () => {
  const s = server(); await s.submit();
  const start = source.indexOf('    const storedCopy = async () => {');
  assert.ok(start >= 0);
  const end = source.indexOf('\n    // G8L-211 P-ASYNC-Q', start);
  const storedCopy = vm.runInNewContext(`(() => {${source.slice(start, end)}; return storedCopy;})()`, {
    sql: s.sql, commandId: id, charId: 7, account, payloadHash: 'original-hash', escapeSql: String, HttpError,
    commandResultPush: s.push, getOwnershipCommandView: () => {throw Error('extra read is forbidden');},
  });
  assert.equal((await storedCopy()).status, 'ABANDONED');
  assert.equal(s.queries.length, 2, 'one control INSERT and one private admission SELECT');
});

function browser() {
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  const session = c.StateDelta.createStreamSession(() => 'same-token');
  c.stateWriter = {token: () => session.connect().token, isCurrent: () => !session.isTaken()};
  const exhaust = () => c.CommandTracking.post(async () => {throw Error('lost');}, {commandId: id, charId: 7, ...fastTimers});
  return {c, session, exhaust};
}

test('I-54 real C8: first full/ordinary lost/404 cannot abandon; exhausted resend + reconnect 404 attempts once and releases observer', async () => {
  const {c, exhaust} = browser(), bus = c.StateDelta.createCommandBus();
  const pending = bus.wait(id, {charId: 7, timeoutMs: null});
  let reads = 0, controls = 0;
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7,
    read: async () => {reads++; throw Object.assign(Error('not found'), {status: 404});},
    abandon: async (cid, key) => {controls++; assert.equal(cid, 7); assert.equal(key, id);
      return {commandId: id, charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};}});
  await assert.rejects(exhaust(), {acceptanceExhausted: true});
  replay.opened(); replay.full({epoch: 'first'}); await flush();
  replay.lost(); await flush();
  assert.equal(controls, 0);
  replay.closed(); replay.opened(); replay.full({epoch: 'first'}); await flush();
  assert.equal(controls, 1);
  assert.equal((await pending).status, 'ABANDONED');
  assert.equal(bus.pending().length, 0);
  replay.opened(); replay.full({epoch: 'first'}); await flush();
  assert.equal(reads, 3);
  assert.equal(controls, 1);
  replay.closed(); c.CommandTracking.cancelAll();
});

test('I-54 only a new connection first full qualifies, not a later epoch on the same reopened connection', async () => {
  const {c, exhaust} = browser(); let controls = 0;
  const bus = {pending: () => [id], charOf: () => 7, deliver() {}};
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7,
    read: async () => {throw Object.assign(Error('not found'), {status: 404});},
    abandon: async () => {controls++; return null;}});
  replay.opened(); replay.full({epoch: 'a'}); replay.opened(); replay.full({epoch: 'a'}); await flush();
  await assert.rejects(exhaust(), {acceptanceExhausted: true});
  replay.full({epoch: 'b'}); await flush();
  assert.equal(controls, 0, 'epoch-only recovery must not turn 404 into non-delivery');
  replay.closed(); c.CommandTracking.cancelAll();
});

test('I-54 eligibility is owner/character scoped, invalid after cancellation or same-token writer replacement', async () => {
  for (const invalidate of [c => {c.stateWriter = {...c.stateWriter};}, c => c.CommandTracking.cancelAll()]) {
    const {c, exhaust} = browser();
    await assert.rejects(exhaust(), {acceptanceExhausted: true});
    assert.equal(c.CommandTracking.takeAbandon(id, 8), false);
    invalidate(c);
    assert.equal(c.CommandTracking.takeAbandon(id, 7), false);
    c.CommandTracking.cancelAll();
  }
});

test('I-54 log compatibility cannot mint a delivery control from a different registered request', async () => {
  const gate = createCommandGate({mode: 'log'});
  await gate.dispatch({method: 'POST', path, body: {action: 'service_shop_buy'}}, () => {
    assert.throws(() => commandWriteGrant('abandon'), {message: 'COMMAND_WRITE_UNGRANTED'});
  });
  await gate.dispatch({method: 'GET', path, body}, () => {
    assert.throws(() => commandWriteGrant('abandon'), {message: 'COMMAND_WRITE_UNGRANTED'});
  });
});

test('I-54 lost control reply never resends abandon on subsequent real reconnects', async () => {
  const {c, exhaust} = browser(); let controls = 0;
  const bus = {pending: () => [id], charOf: () => 7, deliver() {throw Error('unknown response must not settle');}};
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => 7,
    read: async () => {throw Object.assign(Error('not found'), {status: 404});},
    abandon: async () => {controls++; throw Error('lost control acknowledgement');}});
  await assert.rejects(exhaust(), {acceptanceExhausted: true});
  for (let i = 0; i < 4; i++) {replay.opened(); replay.full({epoch: 'a'}); await flush();}
  assert.equal(controls, 1);
  replay.closed(); c.CommandTracking.cancelAll();
});

test('I-54 exhausted eligibility outlives transport cleanup but not an ownership-scope cancellation', async () => {
  const {c} = browser(), transport = new AbortController();
  await assert.rejects(c.CommandTracking.post(async () => {throw Error('lost');},
    {commandId: id, charId: 7, signal: transport.signal, isCurrent: () => !transport.signal.aborted, ...fastTimers}), {acceptanceExhausted: true});
  transport.abort(); // Real service callers release their one-shot HTTP scope in finally.
  assert.equal(c.CommandTracking.takeAbandon(id, 7), true);
  c.CommandTracking.cancelAll();
});

test('I-54 complete HTTP errors never create an abandon eligibility', async () => {
  const {c} = browser(); let attempts = 0;
  await assert.rejects(c.CommandTracking.post(async () => {attempts++; throw Object.assign(Error('HTTP'), {status: 503});},
    {commandId: id, charId: 7, ...fastTimers}), {status: 503});
  assert.equal(attempts, 1);
  assert.equal(c.CommandTracking.takeAbandon(id, 7), false);
  c.CommandTracking.cancelAll();
});
