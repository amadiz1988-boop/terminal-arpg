import assert from 'node:assert/strict';
import {commandId, deferred, harness} from './jd2-web-own-db.mjs';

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
