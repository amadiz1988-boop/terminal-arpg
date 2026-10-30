import test from 'node:test';
import assert from 'node:assert/strict';
import {barrier, routeFixture} from './lib/sse-preauth-route-fixture.mjs';

// D5-A: DECISIONS.md 2026-10-30, SQL-preauth C is not the viewer limit.
const busy = response => {
  assert.equal(response.statusCode, 503);
  assert.equal(response.headers['retry-after'], '1');
  assert.deepEqual(response.body, {error: 'SSE_ADMISSION_BUSY', code: 'SSE_ADMISSION_BUSY'});
};

test('C full rejects all connect entry paths and query accountId before session SELECT/cold cache', {timeout: 15_000}, async t => {
  const held = barrier(); let cold = 0;
  const h = routeFixture({auth: () => held.promise, cache: async () => {cold++;}});
  t.after(async () => {held.resolve(''); await h.drain(); h.close();});
  h.attempt(); h.attempt();
  // One event-loop turn drains the finite middleware chain; no wall-clock wait.
  await new Promise(setImmediate);
  for (const path of ['/api/state-stream?delta=1&accountId=1', '/api/session?view=entry&accountId=2',
    '/api/combat-stream?accountId=3']) {
    const refused = h.attempt(path);
    await new Promise(setImmediate);
    busy(refused.response);
    await refused.done;
  }
  assert.equal(h.calls.length, 2, 'only C session SELECTs');
  assert.equal(cold, 0);
});
