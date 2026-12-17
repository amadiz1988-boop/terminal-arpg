// G8L-211 PK-W4: the broker's wake/ordinary /api/state loads (deadline, slot caps, wake queue) are retired; only the
// request-local SQL cancellation context (withStateLoadSignal, used by dashboard-query-monitor) remains and is tested here.
import assert from 'node:assert/strict';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { currentStateLoadSignal, withStateLoadSignal } from '../ops/ro-stack/state-load-context.mjs';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('parallel SQL branches keep the load open until every underlying query has ended', { timeout: 2000 }, async t => {
  const one = deferred(), two = deferred(), aborted = deferred(); let active = 0;
  const db = createDashboardDatabase({ host: '127.0.0.1', port: 3308, user: 'fixture', database: 'fixture' });
  t.after(() => db.close());
  db.pool.getConnection = async () => ({ release() {}, query: async statement => {
    active++; currentStateLoadSignal().addEventListener('abort', () => aborted.resolve(), { once: true });
    await (statement.includes('LEFT JOIN char_reg_num') ? one.promise : two.promise); active--; return [[[1]]];
  } });
  // Two parallel SQL branches (the shape of playerWorldMapAvailability): Promise.all rejects on the first cancelled branch.
  const parallel = () => Promise.all([db.queryText('SELECT c.char_id FROM `char` c LEFT JOIN char_reg_num r ON 1 LIMIT 1;'),
    db.queryText('SELECT 2;')]);
  const controller = new AbortController(), cancel = new Error('fixture-cancel');
  let ended = false;
  const load = withStateLoadSignal(controller.signal, parallel)
    .finally(() => { ended = true; });
  const rejected = assert.rejects(load, error => error === cancel);
  try {
    await turn(); await turn();
    assert.equal(active, 2, 'both branches are running');
    controller.abort(cancel);
    await aborted.promise; one.resolve(); await turn(); await turn();
    assert.equal(active, 1);
    assert.equal(ended, false, 'a rejected Promise.all branch cannot end the load while its sibling runs');
  } finally { one.resolve(); two.resolve(); }
  await rejected;
  assert.equal(active, 0);
  assert.equal(currentStateLoadSignal(), undefined);
});
