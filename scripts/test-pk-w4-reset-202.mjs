// G8L-211 PK-W4 W-S-11 batch 1 (F136): POST /api/character-reset answers 202 with the queued command and never waits
// for Native's result; the result reaches the page only as the pushed command frame (page code unchanged). A resend
// answers with the stored row (no second command, no wait). Only the safe-stop wait before a reset of a farming
// character stays (a compound flow, out of this batch). Offline: the real queueCharacterReset source under node:vm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function fn(name) {
  const start = source.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} exists`);
  return source.slice(start + 1, source.indexOf('\n}', start + 1) + 2);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
const ID = '00000000-0000-4000-8000-0000000000aa';
const account = { accountId: 1, characterId: 2 };
// The route's own status choice, taken from the source.
const routeStatus = vm.runInNewContext(`(result) => ${source.match(/json\(response, (result\.command\.status === 'CONFIRMED' \? 200 : 202), result\);/)[1]}`);

function harness({ prior = null, mode = 'PERSISTENT_IDLE' } = {}) {
  const waits = [], queued = [];
  let stopped = false;
  const context = vm.createContext({
    HttpError, Number, String, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    commandIdPattern: /^[0-9a-f-]{36}$/,
    assertHandlerNativeWaitAllowed() {}, withLegacyHandlerNativeWaitPermit: (_site, _at, _kind, work) => work(),
    refuseWhileSupplying() {}, withStatCommandLock: (_id, work) => work(),
    readOwnershipCommand: async () => { if (!prior) throw new HttpError(404, 'command_not_found'); return prior; },
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
    readCharacterResetCooldowns: async () => ({ stat: { available: true }, skill: { available: true } }),
    readAgentStateRow: async () => ({ agentMode: stopped ? 'PERSISTENT_IDLE' : mode, revision: 8 }),
    queueOwnershipCommand: async (_a, _cid, request) => {
      queued.push(request.action);
      return { commandId: request.commandId ?? 'stop-id', action: request.action, status: 'QUEUED' };
    },
    waitForResetCommand: async (_a, _cid, commandId) => { waits.push(commandId); stopped = true; return { commandId, status: 'CONFIRMED' }; },
  });
  vm.runInContext(fn('queueCharacterReset'), context);
  return { run: (type = 'stat') => context.queueCharacterReset(account, type, ID), waits, queued };
}

test('idle character: one reset command, 202 QUEUED, no wait for Native', async () => {
  const h = harness();
  const result = await h.run();
  assert.deepEqual(h.queued, ['reset_character_stat']);
  assert.deepEqual(h.waits, [], 'the handler does not await the reset result');
  assert.equal(result.command.commandId, ID);
  assert.equal(result.command.status, 'QUEUED');
  assert.equal(routeStatus(result), 202);
});

test('resend of a stored command answers with that row: no second command, no wait', async () => {
  for (const status of ['QUEUED', 'ACCEPTED', 'CONFIRMED', 'REJECTED']) {
    const prior = { commandId: ID, action: 'reset_character_skill', status };
    const h = harness({ prior });
    const result = await h.run('skill');
    assert.equal(result.command, prior, `${status}: the stored row is the answer`);
    assert.deepEqual(h.queued, [], `${status}: exactly one command overall`);
    assert.deepEqual(h.waits, [], `${status}: no wait`);
    assert.equal(routeStatus(result), status === 'CONFIRMED' ? 200 : 202);
  }
});

test('resend with another action stays 409 idempotency_conflict', async () => {
  const h = harness({ prior: { commandId: ID, action: 'reset_character_stat', status: 'QUEUED' } });
  await assert.rejects(h.run('skill'), error => error.statusCode === 409 && error.message === 'idempotency_conflict');
  assert.deepEqual(h.queued, []);
});

test('farming character: only the safe-stop wait remains, then the reset is queued without a result wait', async () => {
  const h = harness({ mode: 'AUTO_FARM' });
  const result = await h.run();
  assert.deepEqual(h.queued, ['stop_farm', 'reset_character_stat'], 'stop first, then reset (order holds)');
  assert.deepEqual(h.waits, ['stop-id'], 'the stop is the only wait');
  assert.equal(result.command.status, 'QUEUED');
});
