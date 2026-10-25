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
