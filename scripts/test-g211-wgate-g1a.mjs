import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { entryFactoryFor } from './g211-tt/entries.mjs';
import { createMemoryDb } from './lib/g211-tt/memory-db.mjs';

const account = { accountId: 3, characterId: 7 };
const cases = [
  ['stat.allocate', 'allocate_stat_point', { stat: 'STR' }, { stat: 'str' }],
  ['skill.allocate', 'allocate_skill_point', { skillId: '28' }, { skillId: 28 }],
];
const plain = value => JSON.parse(JSON.stringify(value));
function fixture(id, boundary = {}, db = createMemoryDb()) {
  const row = COMMAND_TABLE.find(row => row.id === id), factory = entryFactoryFor(row);
  assert.equal(typeof factory, 'function', `${id}: true entry required even while legacy`);
  const entry = factory({ db, boundary });
  return { row, db, entry, send: (body, options = {}) => entry.submit({ account, method: row.method, path: row.path, resend: false, body, ...options }) };
}

for (const [id, action, payload, normalized] of cases) {
  test(`T5 ${id}: simultaneous different requests keep their own body and trusted character`, { timeout: 30_000 }, async () => {
    const f = fixture(id), first = randomUUID(), second = randomUUID();
    const replies = await Promise.all([
      f.send({ ...payload, commandId: first }),
      f.send({ ...payload, commandId: second, accountId: 999 }, { account: { accountId: 3, characterId: 8 } }),
    ]);
    assert.deepEqual(replies.map(reply => reply.status), [202, 202]);
    assert.equal(f.db.rows.size, 2);
    for (const [commandId, charId] of [[first, 7], [second, 8]]) {
      const row = f.db.rows.get(commandId);
      assert.equal(row.charId, charId); assert.equal(row.action, action);
      assert.deepEqual(plain(row.payload), normalized);
    }
  });
}
