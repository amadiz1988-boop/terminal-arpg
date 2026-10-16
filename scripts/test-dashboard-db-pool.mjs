import assert from 'node:assert/strict';
import {
  createDashboardDatabase,
  formatMysqlResult,
  isRetryableDatabaseError,
} from '../ops/ro-stack/dashboard-db.mjs';

assert.equal(formatMysqlResult([[1, 'two', null]]), '1\ttwo\tNULL');
assert.equal(formatMysqlResult([[[1]], [['two']]]), '1\ntwo');
const header = { affectedRows: 1, insertId: 0 };
const formatCases = [
  [[header, header, [[1, 3, 10]]], '1\t3\t10'],
  [[header, [[1, 3, 10]], header], '1\t3\t10'],
  [[[[1, 2]], header, [[3, 4], [5, 6]]], '1\t2\n3\t4\n5\t6'],
  [[[], [[1, 3, 10]]], '1\t3\t10'],
  [[header, [], [[1, 3, 10]], [], header], '1\t3\t10'],
  [[[], []], ''],
  [[header, [], header], ''],
  [[header, header], ''],
  [header, ''],
  [[], ''],
  [null, ''],
  [undefined, ''],
  [[[0, '', Buffer.from('text'), null]], '0\t\ttext\tNULL'],
  [[header, [[0, '', Buffer.from('text'), null]], header], '0\t\ttext\tNULL'],
];
for (const [result, expected] of formatCases) {
  assert.equal(formatMysqlResult(result), expected);
}
assert.equal(isRetryableDatabaseError({ code: 'ECONNRESET' }), true);
assert.equal(isRetryableDatabaseError({ code: 'ER_DUP_ENTRY' }), false);

const database = createDashboardDatabase({
  host: '127.0.0.1',
  port: 3307,
  user: 'test',
  password: 'test',
  database: 'test',
  poolSize: 100,
  queueLimit: 1_000,
  connectTimeoutMs: 99_999,
});
assert.deepEqual(database.config, {
  connectionLimit: 16,
  queueLimit: 256,
  connectTimeout: 15_000,
  acquireTimeout: 2_500,
  idleTimeout: 60_000,
});
// Replace only the transport: queryText and the formatter still execute.
// No socket or database connection is opened.
const connection = { release() {}, query: async () => [[header, header, [[1, 3, 10]], header], []] };
database.pool.getConnection = async () => connection;
assert.equal(await database.queryText('SET @fixture=1; SELECT 1,3,10;'), '1\t3\t10');
connection.query = async () => [[header, header], []];
assert.equal(await database.queryText('SET @fixture=1; SET @fixture=2;'), '');
await database.close();
await database.close();

console.log(`DASHBOARD_DB_POOL_PASS formatCases=${formatCases.length + 2} queryTextCases=2`);
