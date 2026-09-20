import mysql from 'mysql2/promise';
import { performance } from 'node:perf_hooks';

const RETRYABLE_ERRORS = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
]);

function boundedPositiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, maximum)
    : fallback;
}

function fieldText(value) {
  if (value === null || value === undefined) return 'NULL';
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return String(value);
}

function rowText(row) {
  return row.map(fieldText).join('\t');
}

function percentile(values, rank) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(rank * sorted.length) - 1))];
}

function createPoolMetrics({ connectionLimit, queueLimit, now = () => Date.now() }) {
  const querySamples = [];
  const acquireSamples = [];
  const errorTimes = [];
  const retryTimes = [];
  const state = {
    active: 0,
    waiting: 0,
    queuePeak: 0,
    sampleCount: 0,
    errors: 0,
    retries: 0,
    queueOverflows: 0,
    lastErrorAt: null,
  };
  const keep = (list, value, limit = 2048) => {
    list.push(value);
    if (list.length > limit) list.splice(0, list.length - limit);
  };
  const trimTimes = (list, at) => {
    const cutoff = at - 60 * 60 * 1000;
    while (list.length && list[0] < cutoff) list.shift();
  };
  return {
    beginAcquire() {
      const queued = state.active >= connectionLimit;
      if (queued) {
        state.waiting += 1;
        state.queuePeak = Math.max(state.queuePeak, state.waiting);
      }
      return { startedAt: performance.now(), queued };
    },
    acquired(token) {
      if (token.queued) state.waiting = Math.max(0, state.waiting - 1);
      state.active += 1;
      keep(acquireSamples, performance.now() - token.startedAt);
    },
    abandoned(token) {
      if (token.queued) state.waiting = Math.max(0, state.waiting - 1);
    },
    released() {
      state.active = Math.max(0, state.active - 1);
    },
    query(durationMs) {
      state.sampleCount += 1;
      keep(querySamples, durationMs);
    },
    error(error) {
      const at = now();
      state.errors += 1;
      state.lastErrorAt = new Date(at).toISOString();
      keep(errorTimes, at);
      if (String(error?.code ?? '') === 'POOL_ENQUEUELIMIT') state.queueOverflows += 1;
    },
    retry() {
      state.retries += 1;
      keep(retryTimes, now());
    },
    snapshot(windowName = '5m') {
      const at = now();
      trimTimes(errorTimes, at);
      trimTimes(retryTimes, at);
      const windowMs = windowName === '1h' ? 60 * 60 * 1000 : 5 * 60 * 1000;
      const errorsInWindow = errorTimes.filter((timestamp) => timestamp >= at - windowMs).length;
      const retriesInWindow = retryTimes.filter((timestamp) => timestamp >= at - windowMs).length;
      return {
        status: state.errors > 0 || state.waiting > 0 ? 'WARNING' : 'HEALTHY',
        limit: connectionLimit,
        active: state.active,
        idle: Math.max(0, connectionLimit - state.active),
        waiting: state.waiting,
        queuePeak: state.queuePeak,
        queueLimit,
        queueOverflowCount: state.queueOverflows,
        acquireLatencyMs: {
          p50: percentile(acquireSamples, 0.5),
          p95: percentile(acquireSamples, 0.95),
        },
        queryLatencyMs: {
          p50: percentile(querySamples, 0.5),
          p95: percentile(querySamples, 0.95),
        },
        errors: {
          window: windowName,
          last5m: windowName === '5m' ? errorsInWindow : errorTimes.filter((timestamp) => timestamp >= at - 5 * 60 * 1000).length,
          last1h: errorTimes.length,
          lifetime: state.errors,
        },
        retries: {
          window: windowName,
          last5m: windowName === '5m' ? retriesInWindow : retryTimes.filter((timestamp) => timestamp >= at - 5 * 60 * 1000).length,
          last1h: retryTimes.length,
          lifetime: state.retries,
        },
        sampleCount: state.sampleCount,
        lastErrorAt: state.lastErrorAt,
      };
    },
  };
}

function resultSets(result) {
  if (!Array.isArray(result) || result.length === 0) return [];
  if (Array.isArray(result[0]) && Array.isArray(result[0][0])) return result;
  return [result];
}

export function formatMysqlResult(result) {
  return resultSets(result)
    .flatMap((rows) =>
      Array.isArray(rows)
        ? rows.filter((row) => Array.isArray(row)).map(rowText)
        : [],
    )
    .join('\n');
}

export function isRetryableDatabaseError(error) {
  return RETRYABLE_ERRORS.has(String(error?.code ?? ''));
}

export function createDashboardDatabase({
  host,
  port,
  user,
  password,
  database,
  poolSize = 8,
  queueLimit = 64,
  connectTimeoutMs = 2_500,
  idleTimeoutMs = 60_000,
  poolFactory = mysql.createPool,
}) {
  const connectionLimit = boundedPositiveInteger(poolSize, 8, 16);
  const boundedQueueLimit = boundedPositiveInteger(queueLimit, 64, 256);
  const connectTimeout = boundedPositiveInteger(connectTimeoutMs, 2_500, 15_000);
  const idleTimeout = boundedPositiveInteger(idleTimeoutMs, 60_000, 300_000);
  let closed = false;
  const metrics = createPoolMetrics({
    connectionLimit,
    queueLimit: boundedQueueLimit,
  });

  const pool = poolFactory({
    host,
    port,
    user,
    password,
    database,
    charset: 'utf8mb4',
    connectTimeout,
    connectionLimit,
    queueLimit: boundedQueueLimit,
    waitForConnections: true,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    maxIdle: connectionLimit,
    idleTimeout,
    multipleStatements: true,
    rowsAsArray: true,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });

  async function queryText(statement) {
    if (closed) throw new Error('DB_POOL_CLOSED');
    if (typeof statement !== 'string' || statement.length > 1_048_576)
      throw new Error('DB_STATEMENT_INVALID');

    const readOnly = /^\s*(SELECT|SHOW|DESCRIBE|EXPLAIN|WITH)\b/i.test(statement);
    const attempts = readOnly ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const acquire = metrics.beginAcquire();
      let connection = null;
      let queryStartedAt = null;
      try {
        connection = await pool.getConnection();
        metrics.acquired(acquire);
        queryStartedAt = performance.now();
        const [result] = await connection.query(statement);
        return formatMysqlResult(result);
      } catch (error) {
        metrics.error(error);
        if (
          attempt + 1 >= attempts ||
          !isRetryableDatabaseError(error)
        )
          throw error;
        metrics.retry();
      } finally {
        if (queryStartedAt !== null) metrics.query(performance.now() - queryStartedAt);
        if (!connection) metrics.abandoned(acquire);
        connection?.release();
        if (connection) metrics.released();
      }
    }
    throw new Error('DB_QUERY_RETRY_EXHAUSTED');
  }

  async function close() {
    if (closed) return;
    closed = true;
    await pool.end();
  }

  return Object.freeze({
    pool,
    queryText,
    close,
    metrics: Object.freeze({ snapshot: (windowName) => metrics.snapshot(windowName) }),
    config: Object.freeze({
      connectionLimit,
      queueLimit: boundedQueueLimit,
      connectTimeout,
      idleTimeout,
    }),
  });
}
