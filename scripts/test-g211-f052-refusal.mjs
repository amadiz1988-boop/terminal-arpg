import test from 'node:test';
import assert from 'node:assert/strict';
import {serverFixture, payload, refusal} from './lib/f052-fixture.mjs';

// DECISIONS.md 2026-10-26 02:5x F052: fixed refusal, zero world reads/actions, including resends.
test('F052 production refuses every controller state and resend without world reads or commands', {timeout: 10000}, async () => {
  for (const controller of [
    {available: true, controller: 'SERVER_AGENT'},
    {available: true, controller: 'OPENKORE'},
    {available: false}, null, new Error('world reader must not run'),
  ]) {
    for (const headers of [{}, {'x-command-resend': '1'}]) {
      const h = serverFixture({controller}), body = payload();
      for (let repeat = 0; repeat < 2; repeat++) {
        const reply = await h.post(body, headers);
        assert.equal(reply.status, 409);
        assert.deepEqual(reply.body, refusal);
        assert.equal(Object.hasOwn(reply.body, 'command'), false);
        assert.deepEqual(h.calls, {controller: 0, live: 0, revision: 0, sql: 0, replay: 0, queue: 0, stop: 0, wait: 0, write: 0});
      }
    }
  }
});

test('F052 preserves auth, origin, takeover and request-format refusals before dispatch', {timeout: 10000}, async () => {
  for (const [options, body, status, message] of [
    [{authenticated: false}, payload(), 401, '請先登入'],
    [{originAllowed: false}, payload(), 403, '拒絕跨站操作'],
    [{canWrite: false}, payload(), 409, 'state_session_taken'],
    [{}, {mode: 'attack'}, 422, 'invalid_command_id'],
    [{}, '{', 400, 'JSON 格式錯誤'],
  ]) {
    const h = serverFixture(options), reply = await h.post(body);
    assert.equal(reply.status, status);
    assert.equal(reply.body.error, message);
    assert.equal(Object.values(h.calls).every(count => count === 0), true);
  }
});

test('F052 isolated-test retains its existing diagnostic queue and 202 response', {timeout: 10000}, async () => {
  const h = serverFixture({mode: 'isolated-test'}), body = payload();
  assert.deepEqual(await h.post(body), {status: 202, body: {isolated: true, mode: 'attack'}});
  assert.equal(h.calls.queue, 1);
  assert.equal(h.calls.controller, 0);
});
