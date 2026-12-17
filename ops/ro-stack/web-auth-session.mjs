import { ACTIVE_ACCOUNT_SQL } from './web-auth-throttle.mjs';
import { setDatabaseWriteAccount, withDatabaseWriteContext } from './database-write-admission.mjs';
import {directLoopbackRequest} from './dashboard-query-monitor.mjs';
import {LOCAL_ADMIN_CLI} from './local-admin-player-session.mjs';
import {
  SUPPORT_SESSION_CREATED_FROM,
  SUPPORT_SESSION_MODE,
} from './support-session.mjs';
import { createHash, randomBytes, createHmac } from 'node:crypto';
import { redactSupportAuditEvent, redactSupportActionAudit } from './support-session.mjs';

export function createWebAuthSession(deps) {
  const clock = deps.clock ?? Date.now;

  function allowLogin(request, username) {
    const client = deps.clientAddress(request);
    return deps.consumeRateLimit(deps.loginClientAttempts, client, 300000, 40) &&
      !deps.loginFailures.isBlocked(client, username);
  }

  async function sessionAccount(request) {
    const token = deps.cookie(request, 'ro_session');
    if (!token) return null;
    const hash = deps.tokenHash(token), cached = deps.sessionCache.get(hash);
    if (!cached) return null;
    if (cached.expiresAt <= clock()) { invalidate(hash); return null; }
    if (cached.account?.supportCreatedFrom === LOCAL_ADMIN_CLI && !directLoopbackRequest(request)) return null;
    setDatabaseWriteAccount(cached.account);
    if (cached.account?.supportSessionId)
      await deps.recordSupportUsed(deps.supportContextFromAccount(cached.account), request);
    return cached.account;
  }

  function invalidate(hash) {
    deps.sessionCache.delete(hash);
    deps.closeSession?.(hash);
  }

  // G8L-211 leak-guard: an entry is only dropped on logout or when the same token comes back expired, so every login that was never
  // logged out stayed until restart. Drop expired entries here (connect / reconnect only, at most once a minute, memory only, 0 SQL).
  let sweptAt = -Infinity;
  function sweepExpired(now) {
    if (now - sweptAt < 60_000) return;
    sweptAt = now;
    for (const [hash, cached] of deps.sessionCache) if (cached.expiresAt <= now) invalidate(hash);
  }

  // Only login / initial connect / reconnect may consult web_sessions.
  // Reconnect must still check DB-side revocation and login.state: sessionCache
  // has local logout/support invalidation, but no push for external changes.
  async function connectAccount(request) {
    const token = deps.cookie(request, 'ro_session');
    if (!token) return null;
    const now = clock(), hash = deps.tokenHash(token), cached = deps.sessionCache.get(hash);
    const output =
      await deps.sql(`SELECT l.account_id,l.userid,l.sex,c.char_id,c.name,c.char_num,c.hair,c.hair_color,s.expires_at,j.value,c.class,c.base_level,c.job_level,
    s.support_session_id,s.actor_admin_id,s.effective_char_id,s.support_reason,s.support_mode,s.created_from,s.created_at,s.support_revoked_at
    FROM web_sessions s JOIN login l ON l.account_id=s.account_id
    LEFT JOIN \`char\` c ON c.account_id=l.account_id AND ((s.support_session_id IS NOT NULL AND c.char_id=s.effective_char_id) OR (s.support_session_id IS NULL AND c.char_num=0))
    LEFT JOIN char_reg_str j ON j.char_id=c.char_id AND j.\`key\`='terminal_target_job$' AND j.\`index\`=0
    WHERE s.token_hash='${hash}' AND ${ACTIVE_ACCOUNT_SQL} LIMIT 1;`);
    if (!output) { invalidate(hash); return null; }
    const row = output.split('\t');
    const expiresAt = Number(row[8]);
    const supportSessionId = row[13] && row[13] !== 'NULL' ? row[13] : null;
    const supportRevokedAt = row[20] && row[20] !== 'NULL' ? Number(row[20]) : null;
    if (supportSessionId && row[18] === LOCAL_ADMIN_CLI && !directLoopbackRequest(request)) return null;
    if (supportRevokedAt || expiresAt <= now) {
      if (supportSessionId && !supportRevokedAt && expiresAt <= now) {
        const expired = {
          supportSessionId,
          actorAdminId: row[14],
          accountId: Number(row[0]),
          characterId: Number(row[15]),
          reason: row[16] ?? '',
          mode: row[17] ?? SUPPORT_SESSION_MODE.OBSERVE_ONLY,
          createdFrom: row[18] ?? SUPPORT_SESSION_CREATED_FROM,
          createdAt: Number(row[19]),
          expiresAt,
        };
        await deps.sql(`UPDATE web_sessions SET support_revoked_at=${now} WHERE token_hash='${hash}' AND support_revoked_at IS NULL;`).catch(() => {});
        await deps.recordSupportSessionEvent({
          ...expired,
          effectiveAccountId: expired.accountId,
          effectiveCharId: expired.characterId,
          eventType: 'SUPPORT_SESSION_EXPIRED',
          occurredAt: now,
        }).catch(() => {});
      }
      invalidate(hash);
      return null;
    }
    const account = {
      accountId: Number(row[0]),
      username: row[1],
      sex: row[2],
      characterId: row[3] && row[3] !== 'NULL' ? Number(row[3]) : null,
      characterName: row[4] && row[4] !== 'NULL' ? row[4] : null,
      characterSlot: Number(row[5] ?? 0),
      hair: Number(row[6] ?? 0),
      hairColor: Number(row[7] ?? 0),
      targetJob: row[9] && row[9] !== 'NULL' ? row[9] : null,
      classId: Number(row[10] ?? 0),
      baseLevel: Number(row[11] ?? 1),
      jobLevel: Number(row[12] ?? 1),
    };
    if (supportSessionId) {
      account.supportSessionId = supportSessionId;
      account.actorAdminId = row[14];
      account.characterId = Number(row[15]);
      account.supportReason = row[16] ?? '';
      account.supportMode = row[17] ?? SUPPORT_SESSION_MODE.OBSERVE_ONLY;
      account.supportCreatedFrom = row[18] ?? SUPPORT_SESSION_CREATED_FROM;
      account.supportCreatedAt = Number(row[19]);
      account.supportExpiresAt = expiresAt;
    }
    setDatabaseWriteAccount(account);
    sweepExpired(now);
    deps.sessionCache.set(hash, { account, expiresAt });
    if (account.supportSessionId) await deps.recordSupportUsed(deps.supportContextFromAccount(account), request);
    else if (!cached) deps.noteWebActivity(account.accountId);
    return account;
  }

  async function attemptLogin(request, username, runLogin) {
    if (!allowLogin(request, username)) return { limited: true };
    try {
      return { limited: false, result: await withDatabaseWriteContext(runLogin, `login:${String(username).toLowerCase()}`) };
    } catch (error) {
      if (error instanceof Error && error.message === '帳號或密碼錯誤')
        deps.loginFailures.recordFailure(deps.clientAddress(request), username);
      throw error;
    }
  }

  return { allowLogin, sessionAccount, connectAccount, invalidate, attemptLogin };
}

// G8L-211 W2 M6a: the password, rate-limit, registration-gate, request-binary and support-audit helpers below moved
// verbatim from dashboard.mjs. dashboard.mjs imports them and calls configureWebAuthHttp once at boot to hand over what
// it owns (SQL runner, HttpError, secrets, scrypt); they are only called while serving requests, after that.
let sql, escapeSql, HttpError, secrets, scryptAsync;
export function configureWebAuthHttp(deps) {
  ({ sql, escapeSql, HttpError, secrets, scryptAsync } = deps);
}
export {
  tokenHash,
  webPasswordDigest,
  createWebPassword,
  internalGamePassword,
  consumeRateLimit,
  assertRegistrationAllowed,
  instanceId,
  requestBinary,
  recordSupportSessionEvent,
  recordSupportActionEvent,
  supportActionAuditForResponse,
  recordSupportUsed,
  supportContextFromAccount,
};

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}
async function webPasswordDigest(password, salt) {
  return Buffer.from(await scryptAsync(password, Buffer.from(salt, 'hex'), 64));
}
async function createWebPassword(accountId, password) {
  const salt = randomBytes(16).toString('hex'),
    digest = await webPasswordDigest(password, salt);
  await sql(
    `INSERT INTO web_accounts (account_id,password_salt,password_hash,migrated_at) VALUES (${Number(accountId)},'${salt}','${digest.toString('hex')}',${Date.now()}) ON DUPLICATE KEY UPDATE password_salt=VALUES(password_salt),password_hash=VALUES(password_hash),migrated_at=VALUES(migrated_at);`,
  );
}
function internalGamePassword() {
  return `Ro_${randomBytes(8).toString('hex')}`;
}
function consumeRateLimit(store, key, windowMs, maximum, now = Date.now()) {
  const recent = (store.get(key) ?? []).filter((time) => now - time < windowMs);
  if (recent.length >= maximum) {
    store.set(key, recent);
    return false;
  }
  recent.push(now);
  store.set(key, recent);
  if (store.size > 10000) {
    for (const [storedKey, attempts] of store) {
      if (!attempts.some((time) => now - time < windowMs))
        store.delete(storedKey);
    }
  }
  return true;
}

function registrationClientHash(client) {
  return createHmac('sha256', secrets.databasePassword)
    .update(String(client))
    .digest('hex');
}
async function assertRegistrationAllowed(client) {
  try {
    const now = Date.now();
    const clientHash = registrationClientHash(client);
    const output = await sql(`START TRANSACTION;
  SELECT touched_at INTO @registration_gate_lock
  FROM web_rate_limit_locks
  WHERE limit_name='registration'
  FOR UPDATE;
  DELETE FROM web_registration_events WHERE created_at<${now - 86400000};
  INSERT INTO web_registration_events (client_hash,created_at)
  SELECT '${clientHash}',${now}
  WHERE
    (SELECT COUNT(*) FROM web_registration_events WHERE client_hash='${clientHash}' AND created_at>=${now - 3600000})<5
    AND
    (SELECT COUNT(*) FROM web_registration_events WHERE created_at>=${now - 600000})<600;
  SET @registration_accepted=ROW_COUNT();
  UPDATE web_rate_limit_locks SET touched_at=${now} WHERE limit_name='registration';
  SELECT @registration_accepted,
    (SELECT COUNT(*) FROM web_registration_events WHERE client_hash='${clientHash}' AND created_at>=${now - 3600000}),
    (SELECT COUNT(*) FROM web_registration_events WHERE created_at>=${now - 600000});
  COMMIT;`);
    const [accepted, clientCount] = output.trim().split('\n').pop().split(/[\t,]/).map(Number); // G8L-254: retain numeric-only legacy comma compatibility; the shared formatter now emits tabs.
    if (accepted === 1) return;
    throw new HttpError(429, '新帳號建立過於頻繁，請稍後再試', clientCount >= 5 ? 3600 : 600, 'REGISTRATION_RATE_LIMITED');
  } catch (error) {
    if (!(error instanceof HttpError)) console.error('REGISTRATION_GATE_UNAVAILABLE');
    throw error;
  }
}
function instanceId(accountId) {
  return `player_${accountId}`;
}

function requestBinary(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      reject(new Error('語音檔案太大'));
      request.resume();
      return;
    }
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
    });
    request.on('end', () => {
      if (total > maxBytes) reject(new Error('語音檔案太大'));
      else resolve(Buffer.concat(chunks));
    });
    request.on('error', reject);
  });
}

const supportUsedAt = new Map();

async function recordSupportSessionEvent(event) {
  const safe = redactSupportAuditEvent(event);
  if (!safe.supportSessionId || !safe.actorAdminId || !safe.effectiveAccountId || !safe.effectiveCharId) return;
  await sql(`INSERT INTO web_support_session_events
    (event_type,support_session_id,actor_admin_id,effective_account_id,effective_char_id,reason,support_mode,created_from,trace_id,occurred_at)
    VALUES ('${escapeSql(safe.eventType)}','${escapeSql(safe.supportSessionId)}','${escapeSql(safe.actorAdminId)}',${safe.effectiveAccountId},${safe.effectiveCharId},'${escapeSql(safe.reason)}','${escapeSql(safe.mode)}','${escapeSql(safe.createdFrom)}',${safe.traceId ? `'${escapeSql(safe.traceId)}'` : 'NULL'},${safe.occurredAt});`, 'sync_monitoring_write');
}

async function recordSupportActionEvent(event) {
  const safe = redactSupportActionAudit(event);
  if (!safe.supportSessionId || !safe.actorAdminId || !safe.effectiveAccountId || !safe.effectiveCharId) return;
  await sql(`INSERT INTO web_support_session_action_events
    (support_session_id,actor_admin_id,effective_account_id,effective_char_id,action_key,resource,command_id,result,error_code,trace_id,occurred_at)
    VALUES ('${escapeSql(safe.supportSessionId)}','${escapeSql(safe.actorAdminId)}',${safe.effectiveAccountId},${safe.effectiveCharId},'${escapeSql(safe.actionKey)}','${escapeSql(safe.resource)}',${safe.commandId ? `'${escapeSql(safe.commandId)}'` : 'NULL'},'${escapeSql(safe.result)}',${safe.errorCode ? `'${escapeSql(safe.errorCode)}'` : 'NULL'},${safe.traceId ? `'${escapeSql(safe.traceId)}'` : 'NULL'},${safe.occurredAt});`);
}

function supportActionAuditForResponse(response, request, context, decision) {
  if (!context?.supportSessionId || !decision || decision.actionKey === 'read') return;
  response.supportActionAudit = {
    supportSessionId: context.supportSessionId,
    actorAdminId: context.actorAdminId,
    effectiveAccountId: context.accountId,
    effectiveCharId: context.characterId,
    actionKey: decision.actionKey,
    resource: decision.resource,
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    commandId: null,
  };
  response.once('finish', () => {
    const audit = response.supportActionAudit;
    recordSupportActionEvent({
      ...audit,
      result: response.statusCode >= 200 && response.statusCode < 300 ? 'PASS' : 'FAIL',
      errorCode: response.supportActionErrorCode ?? (response.statusCode >= 400 ? `HTTP_${response.statusCode}` : null),
      occurredAt: Date.now(),
    }).catch(() => {});
  });
}

async function recordSupportUsed(context, request) {
  const now = Date.now();
  const key = String(context?.supportSessionId ?? '');
  if (!key || (supportUsedAt.get(key) ?? 0) > now - 30_000) return;
  supportUsedAt.set(key, now);
  await recordSupportSessionEvent({
    eventType: 'SUPPORT_SESSION_USED',
    supportSessionId: key,
    actorAdminId: context.actorAdminId,
    effectiveAccountId: context.accountId,
    effectiveCharId: context.characterId,
    reason: context.reason,
    mode: context.mode,
    createdFrom: context.createdFrom,
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    occurredAt: now,
  }).catch(() => {});
}

function supportContextFromAccount(account) {
  if (!account?.supportSessionId) return null;
  return {
    supportSessionId: account.supportSessionId,
    actorAdminId: account.actorAdminId,
    accountId: account.accountId,
    characterId: account.characterId,
    reason: account.supportReason,
    mode: account.supportMode,
    createdFrom: account.supportCreatedFrom,
    createdAt: account.supportCreatedAt,
    expiresAt: account.supportExpiresAt,
  };
}
