import mysql from 'mysql2/promise';
import { currentStateLoadSignal, trackStateLoadQuery } from './state-load-context.mjs';
import { ensureGuardedColumn } from './guarded-column-alter.mjs';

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

// G8L-211 W2 M5: boot DDL moved verbatim from dashboard.mjs, same statements in the same order. dashboard.mjs runs
// CREATE TABLE web_sessions first, then this, then voice storage init and the novice ticket grant.
export async function ensureDashboardSchema(sql) {
await sql(`ALTER TABLE web_sessions
  ADD COLUMN IF NOT EXISTS support_session_id CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS actor_admin_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS effective_char_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS support_reason VARCHAR(256) NULL,
  ADD COLUMN IF NOT EXISTS support_mode ENUM('OBSERVE_ONLY','PLAYER_ACTIONS') NULL,
  ADD COLUMN IF NOT EXISTS created_from VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS support_revoked_at BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY IF NOT EXISTS support_session_idx (support_session_id);`);
await sql(`CREATE TABLE IF NOT EXISTS web_support_session_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_type ENUM('SUPPORT_SESSION_CREATED','SUPPORT_SESSION_USED','SUPPORT_SESSION_REVOKED','SUPPORT_SESSION_EXPIRED') NOT NULL,
  support_session_id CHAR(36) NOT NULL,
  actor_admin_id VARCHAR(128) NOT NULL,
  effective_account_id INT UNSIGNED NOT NULL,
  effective_char_id INT UNSIGNED NOT NULL,
  reason VARCHAR(256) NOT NULL,
  support_mode ENUM('OBSERVE_ONLY','PLAYER_ACTIONS') NOT NULL,
  created_from VARCHAR(64) NOT NULL,
  trace_id VARCHAR(96) NULL,
  occurred_at BIGINT UNSIGNED NOT NULL,
  KEY support_session_event_idx (support_session_id,occurred_at),
  KEY event_type_idx (event_type,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_support_session_action_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  support_session_id CHAR(36) NOT NULL,
  actor_admin_id VARCHAR(128) NOT NULL,
  effective_account_id INT UNSIGNED NOT NULL,
  effective_char_id INT UNSIGNED NOT NULL,
  action_key VARCHAR(96) NOT NULL,
  resource VARCHAR(192) NOT NULL,
  command_id VARCHAR(96) NULL,
  result VARCHAR(32) NOT NULL,
  error_code VARCHAR(96) NULL,
  trace_id VARCHAR(96) NULL,
  occurred_at BIGINT UNSIGNED NOT NULL,
  KEY support_action_event_idx (support_session_id,occurred_at),
  KEY action_result_idx (action_key,result,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_account_activity (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  last_web_login_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX last_login_idx (last_web_login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`INSERT INTO web_account_activity (account_id,last_web_login_at,updated_at)
SELECT account_id,MAX(created_at),${Date.now()} FROM web_sessions GROUP BY account_id
ON DUPLICATE KEY UPDATE
last_web_login_at=GREATEST(last_web_login_at,VALUES(last_web_login_at)),
updated_at=VALUES(updated_at);`);
await sql(`CREATE TABLE IF NOT EXISTS web_automation (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  desired_running TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX desired_idx (desired_running)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_accounts (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  password_salt CHAR(32) NOT NULL,
  password_hash CHAR(128) NOT NULL,
  migrated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS account_external_identity (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  provider VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_user_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(128) NOT NULL,
  avatar_url VARCHAR(512) NULL,
  linked_at BIGINT UNSIGNED NOT NULL,
  last_login_at BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_external_provider_user (provider,provider_user_id),
  UNIQUE KEY uq_external_account_provider (account_id,provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_oauth_state (
  state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider VARCHAR(32) NOT NULL,
  intent ENUM('LOGIN','LINK') NOT NULL,
  account_id INT UNSIGNED NULL,
  redirect_uri VARCHAR(512) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  consumed_at BIGINT UNSIGNED NULL,
  KEY ix_oauth_state_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
// REAUTH (2026-10-02): an OAuth-only account confirms 刪除角色 by signing in again.
await ensureGuardedColumn(sql, 'oauthIntent');
await sql(`CREATE TABLE IF NOT EXISTS web_account_reauth (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  provider VARCHAR(32) NOT NULL,
  verified_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_account_flags (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  is_test TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_rate_limit_locks (
  limit_name VARCHAR(32) NOT NULL PRIMARY KEY,
  touched_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_registration_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_hash CHAR(64) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  INDEX client_time_idx (client_hash,created_at),
  INDEX created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`INSERT IGNORE INTO web_rate_limit_locks (limit_name,touched_at)
VALUES ('registration',${Date.now()});`);
await sql(`INSERT IGNORE INTO web_account_flags (account_id,is_test,updated_at)
SELECT account_id,1,${Date.now()} FROM login
WHERE userid REGEXP '^(jobtest_|gate2_)';`);
await sql(`ALTER TABLE \`char\`
  ADD INDEX IF NOT EXISTS ranking_class_level_idx
  (\`class\`,base_level,job_level,base_exp,job_exp,char_id);`);
await sql(`CREATE TABLE IF NOT EXISTS web_preferences (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  music_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  sound_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  music_volume TINYINT UNSIGNED NOT NULL DEFAULT 40,
  sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 70,
  master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100,
  damage_floats_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  damage_float_size TINYINT UNSIGNED NOT NULL DEFAULT 14,
  damage_float_scale SMALLINT UNSIGNED NOT NULL DEFAULT 500,
  damage_float_opacity TINYINT UNSIGNED NOT NULL DEFAULT 100,
  damage_float_weight SMALLINT UNSIGNED NOT NULL DEFAULT 800,
  damage_float_font VARCHAR(16) NOT NULL DEFAULT 'classic',
  damage_float_position_x TINYINT UNSIGNED NOT NULL DEFAULT 72,
  damage_float_position_y TINYINT UNSIGNED NOT NULL DEFAULT 72,
  damage_float_arc SMALLINT UNSIGNED NOT NULL DEFAULT 100,
  pet_companion_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  pet_companion_species VARCHAR(32) NOT NULL DEFAULT 'bulbasaur',
  pet_companion_size SMALLINT UNSIGNED NOT NULL DEFAULT 72,
  pet_activity_level VARCHAR(8) NOT NULL DEFAULT 'normal',
  pet_idle_sleep_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  pet_reduce_activity_in_log TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  show_pet_in_profile TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  show_pet_in_ranking TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`ALTER TABLE web_preferences WAIT 5
  ADD COLUMN IF NOT EXISTS master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100, ALGORITHM=INSTANT, LOCK=NONE;`);
await sql(`ALTER TABLE web_preferences
  ADD COLUMN IF NOT EXISTS damage_floats_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER sound_volume,
  ADD COLUMN IF NOT EXISTS damage_float_size TINYINT UNSIGNED NOT NULL DEFAULT 14 AFTER damage_floats_enabled,
  ADD COLUMN IF NOT EXISTS damage_float_scale SMALLINT UNSIGNED NOT NULL DEFAULT 500 AFTER damage_float_size,
  ADD COLUMN IF NOT EXISTS damage_float_opacity TINYINT UNSIGNED NOT NULL DEFAULT 100 AFTER damage_float_scale,
  ADD COLUMN IF NOT EXISTS damage_float_weight SMALLINT UNSIGNED NOT NULL DEFAULT 800 AFTER damage_float_opacity,
  ADD COLUMN IF NOT EXISTS damage_float_font VARCHAR(16) NOT NULL DEFAULT 'classic' AFTER damage_float_weight,
  ADD COLUMN IF NOT EXISTS damage_float_position_x TINYINT UNSIGNED NOT NULL DEFAULT 72 AFTER damage_float_font,
  ADD COLUMN IF NOT EXISTS damage_float_position_y TINYINT UNSIGNED NOT NULL DEFAULT 72 AFTER damage_float_position_x,
  ADD COLUMN IF NOT EXISTS damage_float_arc SMALLINT UNSIGNED NOT NULL DEFAULT 100 AFTER damage_float_position_y;`);
await ensureGuardedColumn(sql, 'damageFloatScale');
await sql(`ALTER TABLE web_preferences
  ADD COLUMN IF NOT EXISTS pet_companion_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER damage_float_arc,
  ADD COLUMN IF NOT EXISTS pet_companion_species VARCHAR(32) NOT NULL DEFAULT 'bulbasaur' AFTER pet_companion_enabled,
  ADD COLUMN IF NOT EXISTS pet_companion_size SMALLINT UNSIGNED NOT NULL DEFAULT 72 AFTER pet_companion_enabled,
  ADD COLUMN IF NOT EXISTS pet_activity_level VARCHAR(8) NOT NULL DEFAULT 'normal' AFTER pet_companion_size,
  ADD COLUMN IF NOT EXISTS pet_idle_sleep_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER pet_activity_level,
  ADD COLUMN IF NOT EXISTS pet_reduce_activity_in_log TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER pet_idle_sleep_enabled,
  ADD COLUMN IF NOT EXISTS show_pet_in_profile TINYINT(1) UNSIGNED NOT NULL DEFAULT 0 AFTER pet_reduce_activity_in_log,
  ADD COLUMN IF NOT EXISTS show_pet_in_ranking TINYINT(1) UNSIGNED NOT NULL DEFAULT 0 AFTER show_pet_in_profile;`);
await ensureGuardedColumn(sql, 'petCompanionSize');
// VOLUNTARY_RELEASE ledger (docs/roadmap/character-autonomy-player-agency.md).
// One permanent row per released character; the character row itself is kept
// and moved out of the account's playable slots, never deleted. Each account may
// release at most once in its lifetime (user decision 2026-10-02, anti-reroll),
// enforced by the unique account key.
await sql(`CREATE TABLE IF NOT EXISTS web_character_releases (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  release_kind VARCHAR(32) NOT NULL,
  ownership VARCHAR(32) NOT NULL,
  char_name VARCHAR(30) NOT NULL,
  class_id INT UNSIGNED NOT NULL,
  base_level SMALLINT UNSIGNED NOT NULL,
  previous_char_num TINYINT NOT NULL,
  released_char_num TINYINT NOT NULL,
  released_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY account_once (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_character_grants (
  char_id INT UNSIGNED NOT NULL,
  grant_key VARCHAR(64) NOT NULL,
  granted_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (char_id,grant_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
}
