// DESIGN.md §4 S3: hints are lossy identities, never another command/result queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channel, dashboardQueue } from './fixtures/command-hint-harness.mjs';

test('T-3a: a fresh Dashboard INSERT sends one CMD and the incumbent UDP hint; IGNORE sends neither', async () => {
  for (const [affected, expected] of [['1\t301', 1], ['0', 0]]) {
    const c = channel();
    const queue = await dashboardQueue(c.notify, { affected });
    await queue.submit();
    assert.deepEqual(c.writes, expected ? ['CMD 7\n'] : []);
    assert.deepEqual(c.datagrams, expected ? [['PA_WAKE_V1', 39110, '127.0.0.1']] : []);
    assert.equal(queue.calls.length, 1, 'no extra DB read for the hint');
  }
});
