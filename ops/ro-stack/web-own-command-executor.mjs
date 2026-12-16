// Web-owned commands use the existing durable queue and command result publisher.
// Claim, business writes and terminal CAS share one transaction; no leased state.
import { COMMAND_TABLE, writeActionsOf } from './command-table.mjs';

export const WEB_OWN_ACTIONS = Object.freeze(COMMAND_TABLE.filter(row => row.protocol === 'web-own').flatMap(writeActionsOf));
const terminal = status => status === 'CONFIRMED' || status === 'REJECTED';
const actionSql = () => WEB_OWN_ACTIONS.map(action => `'${action}'`).join(',');
const scanFields = 'command_id,char_id,action,payload,command_seq,ROUND(UNIX_TIMESTAMP(requested_at)*1000)';
const lockedFields = 'command_status,action,payload,command_seq,ROUND(UNIX_TIMESTAMP(requested_at)*1000),result_json,reason_code';
const retryable = error => ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error?.code);
const temporary = error => retryable(error) || ['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE',
  'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT',
  'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_SERVER_SHUTDOWN', 'ER_SERVER_OFFLINE_MODE'].includes(error?.code);
const positive = value => Number.isSafeInteger(value) && value > 0;

export function createWebOwnCommandExecutor({ pool, push, handlers, clock = Date.now, log = console.warn,
  executorConcurrency = 4, recoverMax = 2000, webOwnExpireMs = 15 * 60 * 1000, retentionDays = 7 } = {}) {
  if (![executorConcurrency, recoverMax, webOwnExpireMs, retentionDays].every(positive)) throw Error('invalid_web_own_limits');
  // failed: characters whose last drain threw; their next schedule scans instead of trusting handed rows (PK-W4 W-S-13).
  const chains = new Map(), waiting = [], idleWaiters = [], failed = new Set();
  let running = 0;
  const metrics = { executed: 0, rejected: 0, expired: 0, errors: 0, retries: 0, recovered: 0, cleaned: 0, peakConcurrency: 0 };
  const report = (code, error) => log(`${code} ${String(error?.code ?? error?.message ?? error).slice(0, 160)}`);
  const rowView = (command, status, reasonCode = null) => ({ commandId: command[0], charId: Number(command[1]),
    action: command[2], expectedRevision: 0, resultingRevision: null, seq: Number(command[4]),
    status, reasonCode, confirmedAt: clock() });
  function publish(row, raw) {
    try { push.publishSettled(row, raw); }
    catch (error) { metrics.errors++; report('WEB_OWN_PUSH_FAILED', error); }
  }
  async function query(sql, values) {
    const db = await pool.getConnection();
    try { const [rows] = await db.query(sql, values); return rows; }
    finally { db.release(); }
  }
  async function execute(command, failureReason = null) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const db = await pool.getConnection();
      let committing = false, released = false, applying = false;
      try {
        await db.beginTransaction();
        const [rows] = await db.query(`SELECT ${lockedFields} FROM persistent_agent_command WHERE command_id=? AND char_id=? FOR UPDATE`, [command[0], command[1]]);
        const stored = rows[0];
        if (!stored || stored[0] !== 'QUEUED') {
          await db.rollback();
          if ((attempt > 0 || failureReason) && stored && terminal(stored[0])) publish(rowView([command[0], command[1], stored[1], stored[2], stored[3]], stored[0], stored[6] ?? null), stored[5]);
          return;
        }
        const action = stored[1];
        if (!WEB_OWN_ACTIONS.includes(action)) throw Error('unregistered_web_own_action');
        command = [command[0], command[1], action, stored[2], stored[3], stored[4]];
        let status = 'CONFIRMED', reason = null, receipt = null;
        if (failureReason) {
          status = 'REJECTED'; reason = failureReason;
        } else if (clock() - Number(stored[4]) >= webOwnExpireMs) {
          status = 'REJECTED'; reason = 'WEB_COMMAND_EXPIRED';
        } else {
          applying = true;
          if (typeof handlers[action] !== 'function') throw Error('unregistered_web_own_handler');
          const payload = typeof stored[2] === 'string' ? JSON.parse(stored[2]) : stored[2];
          await db.query('SAVEPOINT web_own_apply');
          try {
            receipt = await handlers[action](db, { charId: Number(command[1]), accountId: payload.accountId,
              commandId: command[0], payload });
          } catch (error) {
            if (!((error.status ?? error.statusCode) >= 400 && (error.status ?? error.statusCode) < 500)) throw error;
            const row = COMMAND_TABLE.find(row => row.protocol === 'web-own' && writeActionsOf(row).includes(action));
            if (!row?.webReasons?.includes(error.message)) throw error;
            await db.query('ROLLBACK TO SAVEPOINT web_own_apply');
            status = 'REJECTED'; reason = error.message;
          }
        }
        const raw = receipt === null ? null : JSON.stringify(receipt);
        applying = false;
        const [changed] = await db.query("UPDATE persistent_agent_command SET command_status=?,reason_code=?,result_json=?,resulting_revision=NULL,confirmed_at=CURRENT_TIMESTAMP(3) WHERE command_id=? AND char_id=? AND command_status='QUEUED'", [status, reason, raw, command[0], command[1]]);
        if (changed.affectedRows !== 1) throw Error('web_own_terminal_cas');
        committing = true;
        await db.commit();
        metrics.executed++;
        if (status === 'REJECTED') metrics.rejected++;
        if (reason === 'WEB_COMMAND_EXPIRED') metrics.expired++;
        publish(rowView(command, status, reason), raw);
        return;
      } catch (error) {
        await db.rollback().catch(() => {});
        if (committing) {
          db.release(); released = true;
          // COMMIT may have succeeded before its response was lost. Re-read the
          // durable PK before any retry, never infer execution from the socket.
          const rows = await query(`SELECT ${lockedFields} FROM persistent_agent_command WHERE command_id=? AND char_id=?`, [command[0], command[1]]);
          const stored = rows[0];
          if (stored && terminal(stored[0])) {
            publish(rowView(command, stored[0], stored[6] ?? null), stored[5]);
            return;
          }
          if (stored?.[0] === 'QUEUED' && attempt < 2) { metrics.retries++; continue; }
        }
        if (retryable(error) && attempt < 2) { metrics.retries++; continue; }
        if (applying && !temporary(error) && !failureReason) {
          // The failed business transaction is gone. Claim again in a fresh
          // transaction before rejecting; never overwrite a concurrent result.
          report('WEB_OWN_HANDLER_FAILED', error);
          db.release(); released = true;
          return execute(command, 'WEB_COMMAND_FAILED');
        }
        throw error;
      } finally { if (!released) db.release(); }
    }
  }
  async function drainCharacter(cid, state) {
    do {
      do {
        state.again = false;
        const rows = state.rows ?? await query(`SELECT ${scanFields} FROM persistent_agent_command WHERE char_id=? AND command_status='QUEUED' AND action IN (${actionSql()}) ORDER BY command_seq LIMIT ?`, [cid, 16]);
        const recovering = state.rows !== null;
        state.rows = null;
        for (const command of rows) await execute(command);
        // Continue a full batch, but never turn a persistent SQL failure into an
        // unbounded retry. The next kick/reconnect/startup owns recovery instead.
        if (!recovering && rows.length === 16) state.again = true;
      } while (state.again);
      // Maintenance cannot hold this drain's results hostage. A kick received
      // during cleanup still owns another pass before the chain is released.
      try {
        const deleted = await query(`DELETE FROM persistent_agent_command WHERE char_id=? AND action IN (${actionSql()}) AND command_status IN ('CONFIRMED','REJECTED') AND confirmed_at<DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY) LIMIT ?`, [cid, retentionDays, recoverMax]);
        metrics.cleaned += deleted.affectedRows;
      } catch (error) { metrics.errors++; report('WEB_OWN_CLEANUP_FAILED', error); }
    } while (state.again);
  }
  function finishIdle() {
    if (!chains.size) for (const resolve of idleWaiters.splice(0)) resolve();
  }
  function pump() {
    while (running < executorConcurrency && waiting.length) {
      const [cid, state] = waiting.shift();
      running++;
      metrics.peakConcurrency = Math.max(metrics.peakConcurrency, running);
      void drainCharacter(cid, state).catch(error => { if (failed.size < 4096) failed.add(cid); metrics.errors++; report('WEB_OWN_EXECUTE_FAILED', error); })
        .finally(() => { running--; chains.delete(cid); state.resolve(); pump(); finishIdle(); });
    }
  }
  function schedule(cid, rows = null) {
    if (!positive(cid)) return Promise.resolve();
    if (failed.delete(cid)) rows = null;
    const prior = chains.get(cid);
    if (prior) { prior.again = true; return prior.promise; }
    // The queue is only a wake list. A rejected wake never discards its durable intent.
    if (chains.size >= 4096) { report('WEB_OWN_KICK_CAPPED', cid); return Promise.resolve(); }
    const state = { rows, again: false, promise: null, resolve: null };
    state.promise = new Promise(resolve => { state.resolve = resolve; });
    chains.set(cid, state); waiting.push([cid, state]); pump();
    return state.promise;
  }
  const kick = cid => schedule(Number(cid));
  // G8L-211 PK-W4 W-S-13: the HTTP edge hands over the row it just inserted (execute re-reads it FOR UPDATE), no QUEUED scan.
  const submit = (cid, commandId) => schedule(Number(cid), [[commandId, Number(cid)]]);
  return { kick, submit, drain: kick, metrics,
    idle: () => chains.size ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve(),
    async recover() {
      const rows = await query(`SELECT ${scanFields} FROM persistent_agent_command WHERE command_status='QUEUED' AND action IN (${actionSql()}) ORDER BY command_seq LIMIT ?`, [recoverMax]);
      const groups = new Map();
      for (const row of rows) { const cid = Number(row[1]); if (!groups.has(cid)) groups.set(cid, []); groups.get(cid).push(row); }
      await Promise.all([...groups].map(([cid, selected]) => schedule(cid, selected)));
      metrics.recovered += rows.length;
      if (rows.length === recoverMax) report('WEB_OWN_RECOVER_CAPPED', recoverMax);
      return rows.length;
    },
  };
}
