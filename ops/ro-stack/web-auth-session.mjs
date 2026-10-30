import { ACTIVE_ACCOUNT_SQL } from './web-auth-throttle.mjs';
import { setDatabaseWriteAccount, withDatabaseWriteContext } from './database-write-admission.mjs';
import {directLoopbackRequest} from './dashboard-query-monitor.mjs';
import {LOCAL_ADMIN_CLI} from './local-admin-player-session.mjs';
import {
  SUPPORT_SESSION_CREATED_FROM,
  SUPPORT_SESSION_MODE,
} from './support-session.mjs';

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
