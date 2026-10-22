import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createCommandAbandon} from '../ops/ro-stack/command-abandon.mjs';
import {createCommandGate, commandWriteGrant} from '../ops/ro-stack/command-gate.mjs';
import {enqueueCommand} from '../ops/ro-stack/command-queue-writer.mjs';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {createItemActionAdmission} from '../ops/ro-stack/item-action-admission.mjs';
const id = '10000000-0000-4000-8000-000000000054', account = {accountId: 3, characterId: 7};
const path = '/api/ro/agents/7/ownership/commands', body = {commandId: id, action: 'abandon'};
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const HttpError = vm.runInNewContext(source.slice(source.indexOf('class HttpError extends Error {'),
  source.indexOf('\nconst serviceEntryAdmission')) + '\nHttpError', {Error});
const deferred = () => {let resolve; const promise = new Promise(done => {resolve = done;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));};

for (const winner of ['abandon', 'service_shop_buy']) test(`same-PK concurrent arrivals: ${winner} commits first`, async () => {
  const rows = new Map(), frames = [], queries = [], arrived = new Set();
  const barriers = new Map(['abandon', 'service_shop_buy'].map(action => [action, deferred()]));
  const sql = async text => {
    queries.push(text);
    if (text.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
      const match = /VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'([^']+)'/.exec(text);
      assert.ok(match, text);
      const terminal = match[7] === 'ABANDONED';
      assert.match(text, terminal
        ? /,'ABANDONED','COMMAND_NOT_DELIVERED',CURRENT_TIMESTAMP\(3\),CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/
        : /,'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/);
      arrived.add(match[3]);
      await barriers.get(match[3]).promise; // External SQL scheduling only; the INSERT below is one atomic PK operation.
      if (rows.has(match[1])) return '0';
      rows.set(match[1], {commandId: match[1], charId: Number(match[2]), action: match[3], payload: match[4], hash: match[5],
        expectedRevision: Number(match[6]), status: match[7], reasonCode: terminal ? 'COMMAND_NOT_DELIVERED' : '', confirmedAt: terminal ? 42 : '', accountId: 3});
      return '1';
    }
    assert.match(text, /^SELECT c\.command_id,c\.char_id/);
    assert.ok(text.includes('c.payload_hash,s.account_id'));
    assert.match(text, /WHERE c.command_id IN \('[0-9a-f-]+'\) LIMIT 1;$/);
    const row = rows.get(/IN \('([0-9a-f-]+)'\) LIMIT 1;/.exec(text)[1]);
    if (!row) return '';
    const columns = [row.commandId, row.charId, row.action, row.expectedRevision, row.status, row.reasonCode,
      row.resultingRevision ?? '', row.confirmedAt, row.receipt ? Buffer.from(JSON.stringify(row.receipt)).toString('hex') : '', '1', '', row.hash, row.accountId];
    assert.equal(columns.length, 13, 'fixture must return all public, sequence, intent, hash and owner columns');
    assert.equal(columns[11], row.hash); assert.equal(columns[12], row.accountId);
    return columns.join('\t');
  };
  const push = createCommandResultPush({sql, broker: {settings: {commandSource: 'native'}, publish: frame => frames.push(frame), clearWake() {}}});
  const abandon = createCommandAbandon({sql, push, HttpError, clock: () => 42});
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const control = gate.dispatch({method: 'POST', path, body}, () => admission(account, body, (a, b) => abandon(a, 7, b), path));
  const original = gate.dispatch({method: 'POST', path, body: {action: 'service_shop_buy'}},
    () => enqueueCommand(commandWriteGrant('service_shop_buy'), {commandId: id, charId: 7, action: 'service_shop_buy',
      payload: '{}', payloadHash: 'original-hash', expectedRevision: 4}, {sql}));
  try {
    await flush();
    assert.deepEqual([...arrived].sort(), ['abandon', 'service_shop_buy'], 'both real writers are in flight before either SQL commit');
    assert.equal(rows.size, 0);
    barriers.get(winner).resolve();
    if (winner === 'abandon') {
      assert.equal((await control).status, 'ABANDONED');
      barriers.get('service_shop_buy').resolve();
      assert.equal(await original, '0');
      assert.equal(frames.length, 1);
      assert.equal(frames[0].command.commandId, id);
      assert.equal(frames[0].command.reasonCode, 'COMMAND_NOT_DELIVERED');
      assert.equal(queries.length, 2, 'winning control does not read before inserting');
    } else {
      assert.equal(await original, '1');
      Object.assign(rows.get(id), {status: 'CONFIRMED', receipt: {operation: 'BUY'}, resultingRevision: 5});
      barriers.get('abandon').resolve();
      const result = await control;
      assert.equal(result.commandId, id); assert.equal(result.action, winner); assert.equal(result.status, 'CONFIRMED');
      assert.deepEqual(result.receipt, {operation: 'BUY'}); assert.equal(result.resultingRevision, 5);
      assert.equal(frames.length, 0, 'losing abandon never publishes non-delivery');
      assert.equal(queries.length, 3, 'two writes and one owner-verified original readback');
    }
    assert.equal(rows.size, 1); assert.equal(rows.get(id).action, winner);
  } finally {for (const barrier of barriers.values()) barrier.resolve(); await Promise.allSettled([control, original]);}
});
