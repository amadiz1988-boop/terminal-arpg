import mysql from 'mysql2/promise';
import { currentStateLoadSignal, trackStateLoadQuery } from './state-load-context.mjs';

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

function resultSets(result) {
  if (!Array.isArray(result) || result.length === 0) return [];
  const arrays = result.filter(Array.isArray);
  const firstNonEmpty = arrays.find((entry) => entry.length > 0);
  if (!firstNonEmpty) return [];
  return Array.isArray(firstNonEmpty[0]) ? arrays : [arrays];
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
  acquireTimeoutMs = 2_500,
  idleTimeoutMs = 60_000,
}) {
  const connectionLimit = boundedPositiveInteger(poolSize, 8, 16);
  const boundedQueueLimit = boundedPositiveInteger(queueLimit, 64, 256);
  const connectTimeout = boundedPositiveInteger(connectTimeoutMs, 2_500, 15_000);
  const acquireTimeout = boundedPositiveInteger(acquireTimeoutMs, 2_500, 15_000);
  const idleTimeout = boundedPositiveInteger(idleTimeoutMs, 60_000, 300_000);
  let closed = false;

  const pool = mysql.createPool({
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

  // mysql2 connectTimeout covers the handshake, not time spent in its queue.
  // Time out acquisition only: a timed-out mutation must never execute later.
  const getConnection = pool.getConnection.bind(pool);
  pool.getConnection = ({ signal } = {}) => new Promise((resolve, reject) => {
    let expired = false;
    const timeoutError = Object.assign(new Error('DB_POOL_ACQUIRE_TIMEOUT'), { code: 'DB_POOL_ACQUIRE_TIMEOUT' });
    const timer = setTimeout(() => {
      expired = true;
      // A cancellable load must also account for the underlying pool wait.
      if (!signal) reject(timeoutError);
    }, acquireTimeout);
    Promise.resolve().then(() => { signal?.throwIfAborted(); return getConnection(); }).then((connection) => {
      clearTimeout(timer);
      if (expired) { connection.release(); reject(timeoutError); }
      else resolve(connection);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  function queryText(statement, options) {
    return trackStateLoadQuery(() => executeQueryText(statement, options));
  }

  // Statements running or waiting for a connection (a cancelled one still holds its slot until it settles). The
  // pool rejects the next one once this reaches connectionLimit + queueLimit, so callers can refuse a cold read
  // before issuing it.
  let inFlight = 0;
  const capacity = connectionLimit + boundedQueueLimit;
  const saturated = () => inFlight >= capacity;
  const countedQueryText = (statement, options) => {
    inFlight += 1;
    return queryText(statement, options).finally(() => { inFlight -= 1; });
  };

  async function executeQueryText(statement, { signal = currentStateLoadSignal() } = {}) {
    signal?.throwIfAborted();
    if (closed) throw new Error('DB_POOL_CLOSED');
    if (typeof statement !== 'string' || statement.length > 1_048_576)
      throw new Error('DB_STATEMENT_INVALID');

    const readOnly = /^\s*(SELECT|SHOW|DESCRIBE|EXPLAIN|WITH)\b/i.test(statement);
    const attempts = readOnly ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      let connection;
      try {
        signal?.throwIfAborted();
        connection = await pool.getConnection({ signal });
        signal?.throwIfAborted();
        // mysql2 cannot cancel a server query via AbortSignal. Keep awaiting it
        // (and holding the load slot), then discard it; never launch another SQL.
        const [result] = await connection.query(statement);
        signal?.throwIfAborted();
        return formatMysqlResult(result);
      } catch (error) {
        signal?.throwIfAborted();
        if (
          attempt + 1 >= attempts ||
          !isRetryableDatabaseError(error)
        )
          throw error;
      } finally {
        connection?.release();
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
    queryText: countedQueryText,
    saturated,
    close,
    config: Object.freeze({
      connectionLimit,
      queueLimit: boundedQueueLimit,
      connectTimeout,
      acquireTimeout,
      idleTimeout,
    }),
  });
}
