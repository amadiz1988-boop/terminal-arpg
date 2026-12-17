// G8L-211 P-STAT-0 (P-STAT ADDENDUM v4.2 A18), as changed by P-ASYNC-Q (DECISIONS「W2 review10 的 M1／M3 裁定」: the stat
// handler must not wait for Native): N-STAT admits a stat point by the stat domain key and writes the CONFIRMED receipt
// {stat,value,points,applied} to result_json. The handler now returns at the INSERT, so it never holds a CONFIRMED row and
// has nothing to read back: the receipt reaches the page on Native's command frame (PK-W4: the Web no longer reads on a wake);
// the Web's GET view of the row carries the same receipt (whitelist). These tests pin that contract: no readback reader is
// wired, the 202 carries no stat value (no pre-allocation value is possible), and the CONFIRMED view carries the receipt in one PK query.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as statQueue from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { createCommandResultPush, STATIC_RECEIPT_ACTIONS } from '../ops/ro-stack/command-result-push.mjs';
const { createServerAgentStatQueue, parseStatPointReceipt } = statQueue;

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const keys = ['str', 'agi', 'vit', 'int', 'dex', 'luk'];
function between(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

test('P-STAT-0 the dashboard stat queue is wired without any wait, lock, SQL or CONFIRMED readback', () => {
  const config = between(dashboard, 'const queueServerAgentStatPoint = createServerAgentStatQueue({', '\n});');
  let deps = null;
  runInNewContext(`${config}\n});`, {
    createServerAgentStatQueue: (value) => { deps = value; return () => {}; },
    HttpError, baseStats: new Set(keys), commandIdPattern: /x/, queueOwnershipCommand() {}, STATE_REVISION: Symbol('rev'),
  });
  assert.deepEqual(Object.keys(deps).sort(), ['HttpError', 'STATE_REVISION', 'baseStats', 'commandIdPattern', 'queueOwnershipCommand']);
});

test('P-STAT-0 the 202 carries the queued command and no stat value, so it can never show a pre-allocation value', async () => {
  const commandId = randomUUID();
  const STATE = Symbol('rev');
  const queue = createServerAgentStatQueue({ HttpError, baseStats: new Set(keys), commandIdPattern: /^[0-9a-f-]{36}$/,
    STATE_REVISION: STATE, queueOwnershipCommand: async (_a, _c, body) => {
      assert.equal(body.expectedRevision, STATE);
      return { commandId: body.commandId, charId: 7, action: 'allocate_stat_point', status: 'QUEUED', reasonCode: null, receipt: null };
    } });
  const result = await queue({ accountId: 1, characterId: 7 }, 'str', { commandId });
  assert.deepEqual(Object.keys(result).sort(), ['accepted', 'command', 'commandId', 'outcome', 'reason', 'rejected', 'stat']);
  assert.deepEqual([result.outcome, result.accepted, result.command.status], ['PENDING', true, 'QUEUED']);
});

test('P-STAT-0 the CONFIRMED command view carries the N-STAT receipt from the command row (one PK query per GET)', async () => {
  assert.ok(STATIC_RECEIPT_ACTIONS.includes('allocate_stat_point'));
  const id = randomUUID(), receipt = { stat: 'dex', value: 13, points: 0, applied: 3 };
  const queries = [];
  const sql = async (statement) => {
    queries.push(statement);
    const listed = /WHEN c\.action IN \(([^)]*)\) THEN c\.result_json/.exec(statement)?.[1]?.includes("'allocate_stat_point'");
    return [id, 7, 'allocate_stat_point', 1, 'CONFIRMED', '', 1, 1760000000000,
      listed ? Buffer.from(JSON.stringify(receipt)).toString('hex') : ''].join('\t');
  };
  const frames = [];
  const push = createCommandResultPush({ sql, log: () => {}, broker: { settings: {}, publish: (frame) => frames.push(frame),
    byCharacter: new Map([[7, new Set([{ delta: true, closed: false, accountId: 1 }])]]) } });
  push.register(7, id, 'allocate_stat_point');
  const view = await push.readView({ accountId: 1, characterId: 7 }, 7, id);
  assert.equal(queries.length, 1);
  assert.match(queries[0], new RegExp(`c\\.command_id IN \\('${id}'\\) AND c\\.char_id=7`));
  assert.deepEqual(view.receipt, receipt);
  assert.deepEqual(parseStatPointReceipt(JSON.stringify(view.receipt), 'dex', new Set(keys)), receipt);
  assert.equal(frames.length, 0, 'the result frame is Native\'s; the Web builds none');
});

test('P-STAT-0 receipt parser is strict and bounded', () => {
  const good = { stat: 'dex', value: 13, points: 0, applied: 3 };
  assert.deepEqual(parseStatPointReceipt(JSON.stringify(good), 'dex', new Set(keys)), good);
  assert.equal(parseStatPointReceipt(JSON.stringify(good), 'luk', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, stat: 'hp' }), 'hp', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, value: Number.MAX_SAFE_INTEGER + 1 }), 'dex', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, pad: 'x'.repeat(300) }), 'dex', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(undefined, 'dex', new Set(keys)), null);
});
