// G8L-211 P-ASYNC-Q: acceptance is not a SQL-call count. These component
// regressions cover the real helpers without starting Dashboard, DB or Native.
import { commandWriteGrant, enqueueCommand, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `missing helper: ${name}`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start);
  return source.slice(start, end + 2);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

test('fresh acceptance must not read the command table after INSERT', async () => {
  const bindings = {
    commandWriteGrant, enqueueCommand, STATE_REVISION: Symbol('state revision'), escapeSql: String,
    isKafraAction: () => false, isGachaAction: () => false,
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {},
  };
  assert.equal(bindings.commandWriteGrant, commandWriteGrant, 'boundary fixture uses the real grant');
  assert.equal(bindings.enqueueCommand, enqueueCommand, 'boundary fixture uses the real writer');
  const build = runInNewContext([
    fn('buildAgentCommandInsertSql'),
    'buildAgentCommandInsertSql',
  ].join('\n'), bindings);
  let sql;
  await assert.doesNotReject(async () => { sql = await withRegisteredCommand('equip_item', () => build('00000000-0000-4000-8000-000000000001', 7,
    'equip_item', '{}', 'a'.repeat(64), 3)); });
  // Design permits SELECT ROW_COUNT(), not a fresh command-table view/hash read.
  const afterInsert = sql.slice(sql.indexOf(';') + 1);
  assert.doesNotMatch(afterInsert, /\b(?:FROM|JOIN)\s+persistent_agent_command\b/i,
    'one driver call still contains a command-table read');
});

test('a missing push mirror must fail closed without a controller SQL read', async () => {
  let reads = 0;
  const controller = runInNewContext(`${fn('commandControllerStatus')}\ncommandControllerStatus`, {
    stateSseBroker: { relay: { position: () => null }, live: { mirror: () => null } }, OPENKORE_OWNER: 'OPENKORE',
    readAgentStateRow: async () => { reads += 1; return { controlOwner: 'SERVER_AGENT' }; },
    agentStateSchemaUnavailable: () => false,
  });
  const result = await controller({ accountId: 1, characterId: 7 });
  assert.equal(reads, 0, 'cold command acceptance must not fall back to DB');
  assert.equal(result.available, false);
});

test('stat acceptance returns after enqueue without any pending read or Native wait', async () => {
  let reads = 0, waits = 0, enqueues = 0;
  const commandId = '00000000-0000-4000-8000-000000000001';
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(['str']), commandIdPattern: /^[0-9a-f-]{36}$/,
    STATE_REVISION: Symbol('state revision'),
    withStatCommandLock: (_cid, operation) => operation(),
    getOwnershipCommand: async () => { reads += 1; throw new HttpError(404, 'not_found'); },
    readAgentStateRow: async () => { reads += 1; return { revision: 3 }; },
    sql: async () => { reads += 1; return ''; },
    queueOwnershipCommand: async () => { enqueues += 1; return { commandId, status: 'QUEUED' }; },
    waitForResetCommand: () => { waits += 1; return new Promise(() => {}); },
  });
  const pending = queue({ accountId: 1, characterId: 7 }, 'str', { commandId });
  const settled = await Promise.race([
    pending.then(() => true), new Promise((resolve) => setImmediate(() => resolve(false))),
  ]);
  assert.deepEqual({ settled, reads, waits, enqueues },
    { settled: true, reads: 0, waits: 0, enqueues: 1 });
});
