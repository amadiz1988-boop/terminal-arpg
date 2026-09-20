import assert from 'node:assert/strict';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';

let released = 0;
const fakePool = {
  async getConnection() {
    return {
      async query(statement) {
        assert.equal(statement, 'SELECT 1');
        return [[[1]], []];
      },
      release() { released += 1; },
    };
  },
  async end() {},
};
const db = createDashboardDatabase({
  host: 'test', port: 1, user: 'test', password: 'test', database: 'test',
  poolFactory: () => fakePool,
});
await db.queryText('SELECT 1');
const metrics = db.metrics.snapshot('5m');
assert.equal(released, 1);
assert.equal(metrics.limit, 8);
assert.equal(metrics.active, 0);
assert.equal(metrics.idle, 8);
assert.equal(metrics.waiting, 0);
assert.equal(metrics.sampleCount, 1);
assert.equal(metrics.errors.lifetime, 0);
assert.ok(Number.isFinite(metrics.acquireLatencyMs.p50));
assert.ok(Number.isFinite(metrics.queryLatencyMs.p50));
await db.close();
console.log(JSON.stringify({ result: 'DASHBOARD_DB_METRICS_PASS', checks: 9 }));
