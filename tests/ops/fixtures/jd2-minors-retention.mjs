import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createWebOwnCommandExecutor} from '../../../ops/ro-stack/web-own-command-executor.mjs';
import {commandId, createDatabase, NOW} from './jd2-web-own-db.mjs';

// Run the production predicate in a real SQL engine, not the old fixture's
// hard-coded cutoff. Only MySQL date syntax and DELETE LIMIT are adapted;
// SQLite evaluates every WHERE clause. This is not an InnoDB/EXPLAIN test.
export async function retentionGuards() {
  const f = createDatabase(), day = 86_400_000, old = NOW - 8 * day;
  f.seed(2, {action: 'start_farm', status: 'CONFIRMED', confirmedAt: old});
  f.seed(3, {status: 'CONFIRMED', confirmedAt: NOW});
  f.seed(4, {status: 'REJECTED', confirmedAt: NOW - 7 * day});
  f.seed(5, {charId: 9, status: 'CONFIRMED', confirmedAt: old});
  f.seed(6, {status: 'CONFIRMED', confirmedAt: null});
  f.seed(7, {status: 'CONFIRMED', confirmedAt: old});
  f.seed(8, {status: 'REJECTED', confirmedAt: old});
  const pool = {async getConnection() {
    const db = await f.pool.getConnection();
    return {...db, async query(sql, values) {
      if (!sql.startsWith('DELETE FROM persistent_agent_command')) return db.query(sql, values);
      // A concurrent durable intent can arrive after the empty QUEUED scan.
      // An old timestamp on an unfinished row must never make it disposable.
      f.seed(1, {confirmedAt: old});
      const engine = new DatabaseSync(':memory:');
      try {
        engine.exec('CREATE TABLE persistent_agent_command(command_id TEXT PRIMARY KEY, char_id INTEGER, action TEXT, command_status TEXT, confirmed_at INTEGER)');
        const insert = engine.prepare('INSERT INTO persistent_agent_command VALUES(?,?,?,?,?)');
        for (const row of f.state.commands.values()) insert.run(row.commandId, row.charId, row.action, row.status, row.confirmedAt);
        const parameters = [];
        if (sql.includes('char_id=?')) parameters.push(values[0]);
        const date = 'DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)';
        if (sql.includes(date)) parameters.push(values[1]);
        if (sql.includes('LIMIT ?')) parameters.push(values.at(-1));
        const select = sql.replace('DELETE FROM', 'SELECT command_id FROM').replace(date, `(${NOW} - ? * 86400000)`);
        const ids = engine.prepare(select).all(...parameters).map(row => row.command_id);
        for (const id of ids) f.state.commands.delete(id);
        return [{affectedRows: ids.length}];
      } finally { engine.close(); }
    }};
  }};
  const executor = createWebOwnCommandExecutor({pool, push: {publishSettled() {assert.fail('retention does not execute work');}}, handlers: {}, clock: () => NOW, recoverMax: 20, log: line => f.logs.push(line)});
  await executor.kick(7);
  for (const [n, label] of [[1, 'STATUS'], [2, 'ACTION'], [3, 'AGE'], [4, 'AGE_BOUNDARY'], [5, 'CHARACTER'], [6, 'NULL_DATE']])
    assert.ok(f.state.commands.has(commandId(n)), `JD2_RETENTION_${label}: protected receipt must survive`);
  for (const n of [7, 8]) assert.ok(!f.state.commands.has(commandId(n)), 'JD2_RETENTION_ELIGIBLE: both old terminal outcomes must be deleted');
  assert.equal(executor.metrics.cleaned, 2);
  assert.deepEqual(f.logs, []); assert.deepEqual(f.boundaryErrors, []);
}
