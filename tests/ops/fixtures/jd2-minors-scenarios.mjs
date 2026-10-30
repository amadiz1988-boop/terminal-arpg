import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {commandId, deferred, harness, NOW} from './jd2-web-own-db.mjs';
const require = createRequire(import.meta.url);

// Externally blocked SQL models lock contention without sleeping or a wall-clock claim.
export async function cleanupLast() {
  const f = harness(), entered = deferred(), release = deferred(); let first = true;
  for (let n = 1; n <= 17; n++) f.seed(n);
  f.setBeforeQuery(async ({sql}) => {
    if (first && sql.startsWith('DELETE FROM persistent_agent_command')) {
      first = false; entered.resolve(); await release.promise;
    }
  });
  const work = f.executor.kick(7); await entered.promise;
  try {
    assert.equal(f.frames.length, 17, 'JD2_EXECUTION_BEFORE_CLEANUP: all batches must publish before blocked maintenance');
    assert.ok(f.publishedDurable.every(row => row.status === 'CONFIRMED'), 'JD2_DURABLE_BEFORE_CLEANUP');
  } finally { release.resolve(); await work; }
  assert.deepEqual(f.boundaryErrors, []);
}

export async function inactiveReceipts() {
  const f = harness(), old = NOW - 8 * 86_400_000;
  f.seed(1, {status: 'CONFIRMED', confirmedAt: old});
  f.seed(2, {charId: 9, status: 'REJECTED', confirmedAt: old});
  assert.equal(await f.executor.recover(), 0); await f.executor.idle();
  assert.equal(f.state.commands.size, 2, 'JD2_INACTIVE_NO_GLOBAL_CLEANUP');
  assert.equal(f.statements.length, 1, 'JD2_INACTIVE_STARTUP_ONE_READ');
  await f.executor.kick(7);
  assert.ok(!f.state.commands.has(commandId(1)), 'JD2_ACTIVE_CLEANED');
  assert.ok(f.state.commands.has(commandId(2)), 'JD2_INACTIVE_OTHER_CHARACTER');
  await f.executor.kick(9);
  assert.equal(f.state.commands.size, 0, 'JD2_INACTIVE_NEXT_EVENT_CLEANUP');
  assert.equal(f.frames.length, 0); assert.deepEqual(f.boundaryErrors, []);
}

export async function errorPolicy(code, pending) {
  const f = harness(); f.seed(1); f.seed(2, {action: 'web_mail_star', payload: {accountId: 8, id: 42, action: 'star', value: true}});
  const {createWebOwnCommandExecutor} = require('../../../ops/ro-stack/web-own-command-executor.mjs');
  const {createAuctionWebHandlers} = require('../../../ops/ro-stack/auction-web-store.mjs');
  const handlers = {...createAuctionWebHandlers()}, read = handlers.web_mail_read; let failed = true, applies = 0;
  handlers.web_mail_read = async (db, command) => {
    applies++; const receipt = await read(db, command);
    if (failed) throw Object.assign(Error('injected storage failure'), {code});
    return receipt;
  };
  const executor = createWebOwnCommandExecutor({pool: f.pool, push: f.push, handlers, clock: () => NOW, log: () => {}});
  await executor.kick(7);
  assert.equal(f.state.mails.get(42).isRead, false, 'JD2_FAILURE_BUSINESS_ROLLBACK');
  assert.equal(f.state.commands.get(commandId(1)).status, pending ? 'QUEUED' : 'REJECTED', 'JD2_ERROR_POLICY');
  assert.equal(applies, ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(code) ? 3 : 1, 'JD2_ERROR_ATTEMPT_BOUND');
  if (pending) {
    assert.equal(f.frames.length, 0, 'JD2_TEMPORARY_NO_FALSE_TERMINAL');
    assert.equal(f.state.commands.get(commandId(2)).status, 'QUEUED');
    failed = false; await executor.kick(7);
    assert.equal(f.state.mails.get(42).isRead, true, 'JD2_NEXT_EVENT_RECOVERS');
  } else {
    assert.equal(f.state.commands.get(commandId(1)).reasonCode, 'WEB_COMMAND_FAILED', 'JD2_UNKNOWN_ERROR_HONEST_FAILURE');
  }
  assert.equal(f.state.commands.get(commandId(2)).status, 'CONFIRMED', 'JD2_NEXT_COMMAND_NOT_LOST');
  assert.equal(f.state.mails.get(42).isStarred, true);
  assert.equal(f.frames.length, 2); assert.ok(f.publishedDurable.every(row => ['CONFIRMED', 'REJECTED'].includes(row.status)));
  assert.deepEqual(f.boundaryErrors, []);
}

export async function kickDuringCleanup() {
  const f = harness(), entered = deferred(), release = deferred(); let first = true;
  f.seed(1);
  f.setBeforeQuery(async ({sql}) => {
    if (first && sql.startsWith('DELETE FROM persistent_agent_command')) {
      first = false; entered.resolve(); await release.promise;
    }
  });
  const work = f.executor.kick(7); await entered.promise;
  f.seed(2); const again = f.executor.kick(7); release.resolve();
  await Promise.all([work, again]); await f.executor.idle();
  assert.deepEqual(f.frames.map(frame => frame.command.commandId), [commandId(1), commandId(2)], 'JD2_KICK_DURING_CLEANUP');
  assert.deepEqual(f.boundaryErrors, []);
}
