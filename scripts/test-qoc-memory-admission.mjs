// G8L-211: admission must not trust an old relay generation or fetch a state row.
import { commandWriteGrant, enqueueCommand, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const account = { accountId: 1, characterId: 7 };
test('controller admission rejects an unhealthy relay even if an old mirror remains', async () => {
  let reads = 0;
  const run = runInNewContext(`${fn('commandControllerStatus')}; commandControllerStatus`, {
    stateSseBroker: { relay: { healthy: false, position: () => ({ epoch: 'old', f: { owner: 'SERVER_AGENT', rev: 5 } }) }, live: { mirror: () => ({ epoch: 'old', f: { owner: 'SERVER_AGENT', rev: 5 } }) } },
    readAgentStateRow: async () => { reads++; return {}; },
    agentStateSchemaUnavailable: () => false, OPENKORE_OWNER: 'OPENKORE',
  });
  assert.equal((await run(account)).available, false);
  assert.equal(reads, 0);
});
test('fresh SQL takes a numeric memory revision, not an INSERT SELECT of state', async () => {
  const bindings = {
    commandWriteGrant, enqueueCommand, STATE_REVISION: Symbol(), escapeSql: String, isKafraAction: () => false, isGachaAction: () => false,
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {},
  };
  assert.equal(bindings.commandWriteGrant, commandWriteGrant, 'memory fixture uses the real grant');
  assert.equal(bindings.enqueueCommand, enqueueCommand, 'memory fixture uses the real writer');
  const run = runInNewContext([fn('buildAgentCommandInsertSql'), 'buildAgentCommandInsertSql'].join('\n'), bindings);
  let sql;
  await assert.doesNotReject(async () => { sql = await withRegisteredCommand('equip_item', () => run('00000000-0000-4000-8000-000000000001', 7, 'equip_item', '{}', 'a'.repeat(64), 5)); });
  assert.doesNotMatch(sql, /FROM\s+persistent_agent_(?:command|state)/i);
  assert.match(sql, /VALUES/);
  assert.match(sql, /;\s*SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);\s*$/);
});
