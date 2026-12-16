function integer(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function parsePolicy(output) {
  if (!output) return null;
  const row = output.split('\t');
  return {
    globalEnabled: row[0] === '1',
    edenCourseAEnabled: row[1] === '1',
    emergencyDisabled: row[2] === '1',
    revision: integer(row[3]),
    updatedAt: row[4] || null,
  };
}

export async function readPersistentAgentRollout(sql, accountId, charId, {
  requireEdenCourseA = false,
} = {}) {
  const aid = integer(accountId);
  const cid = integer(charId);
  if (aid <= 0 || cid <= 0)
    return { allowed: false, reason: 'rollout_identity_invalid', policy: null };
  try {
    const [policyOutput, allowlistOutput] = await Promise.all([
      sql("SELECT global_enabled,eden_course_a_enabled,emergency_disabled,revision,updated_at FROM persistent_agent_rollout_policy WHERE policy_id=1 LIMIT 1;"),
      sql(`SELECT COUNT(*) FROM persistent_agent_rollout_allowlist WHERE enabled=1 AND course_key='eden_course_a_v1' AND (account_id=${aid} OR char_id=${cid});`),
    ]);
    const policy = parsePolicy(policyOutput);
    if (!policy) return { allowed: false, reason: 'rollout_disabled', policy: null };
    if (policy.emergencyDisabled)
      return { allowed: false, reason: 'emergency_disabled', policy };
    if (!policy.globalEnabled)
      return { allowed: false, reason: 'rollout_disabled', policy };
    if (requireEdenCourseA && !policy.edenCourseAEnabled)
      return { allowed: false, reason: 'eden_course_a_disabled', policy };
    if (integer(allowlistOutput) < 1)
      return { allowed: false, reason: 'rollout_not_allowlisted', policy };
    return { allowed: true, reason: null, policy };
  } catch (error) {
    if (/persistent_agent_rollout_(policy|allowlist).*doesn't exist|does not exist/i.test(String(error?.message ?? error)))
      return { allowed: false, reason: 'rollout_schema_unavailable', policy: null };
    throw error;
  }
}

// G8L-211 P-ASYNC-Q: the rollout gate shared by every command acceptance, so a command costs no rollout SQL. The policy
// row is one per server: read once on first use (one read shared by concurrent callers) and again only on reload()
// (POST /api/internal/config-reload, G8L-211 PK-W5), so emergency_disabled takes effect on that reload. Only "allowed" (aid,cid) results are kept, at most allowlistLimit
// (oldest dropped); "not allowed" is read every time. The kept results belong to one policy revision: ro-stack.ps1 setup
// rebuilds the allowlist in the same statement that bumps the revision, so a removed entry stops counting after
// that reload. Native checks the allowlist again for every gated command. A manual allowlist change must bump the policy
// revision in the same statement (as ro-stack.ps1 does); otherwise a cached "allowed" pair stays until it is evicted.
export function createRolloutGate({ sql, now = Date.now, allowlistLimit = 4_096 }) {
  let policy = null, policyAt = -Infinity, policyRead = null, allowedRevision = null;
  const allowed = new Map();
  const stats = { policyReads: 0, allowlistReads: 0, allowlistDropped: 0 };
  const key = (aid, cid) => aid + ':' + cid;
  const unavailable = (error) =>
    /persistent_agent_rollout_(policy|allowlist).*doesn't exist|does not exist/i.test(String(error?.message ?? error));
  function remember(aid, cid) {
    const k = key(aid, cid);
    allowed.delete(k);
    allowed.set(k, true);
    while (allowed.size > allowlistLimit) {
      allowed.delete(allowed.keys().next().value);
      stats.allowlistDropped += 1;
    }
  }
  async function currentPolicy() {
    if (policyAt > -Infinity) return policy;
    policyRead ??= (async () => {
      stats.policyReads += 1;
      const read = parsePolicy(await sql("SELECT global_enabled,eden_course_a_enabled,emergency_disabled,revision,updated_at FROM persistent_agent_rollout_policy WHERE policy_id=1 LIMIT 1;"));
      policy = read;
      policyAt = now();
      if (read?.revision !== allowedRevision) { allowed.clear(); allowedRevision = read?.revision ?? null; }
      return read;
    })().finally(() => { policyRead = null; });
    return policyRead;
  }
  async function read(accountId, charId, { requireEdenCourseA = false } = {}) {
    const aid = integer(accountId);
    const cid = integer(charId);
    if (aid <= 0 || cid <= 0)
      return { allowed: false, reason: 'rollout_identity_invalid', policy: null };
    try {
      const current = await currentPolicy();
      if (!current) return { allowed: false, reason: 'rollout_disabled', policy: null };
      if (current.emergencyDisabled)
        return { allowed: false, reason: 'emergency_disabled', policy: current };
      if (!current.globalEnabled)
        return { allowed: false, reason: 'rollout_disabled', policy: current };
      if (requireEdenCourseA && !current.edenCourseAEnabled)
        return { allowed: false, reason: 'eden_course_a_disabled', policy: current };
      if (!allowed.has(key(aid, cid))) {
        stats.allowlistReads += 1;
        const count = await sql(`SELECT COUNT(*) FROM persistent_agent_rollout_allowlist WHERE enabled=1 AND course_key='eden_course_a_v1' AND (account_id=${aid} OR char_id=${cid});`);
        if (integer(count) < 1)
          return { allowed: false, reason: 'rollout_not_allowlisted', policy: current };
        if (allowedRevision === current.revision) remember(aid, cid);
      }
      return { allowed: true, reason: null, policy: current };
    } catch (error) {
      if (unavailable(error))
        return { allowed: false, reason: 'rollout_schema_unavailable', policy: null };
      throw error;
    }
  }
  // The Web wrote this allowlist row itself (Web character bootstrap).
  function allow(accountId, charId) {
    const aid = integer(accountId), cid = integer(charId);
    if (aid > 0 && cid > 0 && allowedRevision !== null) remember(aid, cid);
  }
  // An explicit reload: the next read re-reads the policy row (a revision change also drops the kept allowlist answers).
  async function reload() { policyAt = -Infinity; return currentPolicy(); }
  return { read, allow, reload, stats: () => ({ ...stats, allowed: allowed.size, policyAgeMs: now() - policyAt }) };
}

export async function recordRolloutEvent(sql, {
  accountId = 0,
  charId = 0,
  eventType,
  errorCode = null,
  commandId = null,
  durationMs = null,
}) {
  const safeEvent = String(eventType ?? '').replace(/[^A-Z0-9_]/g, '').slice(0, 48);
  const safeError = errorCode
    ? `'${String(errorCode).replaceAll("'", "''").slice(0, 64)}'`
    : 'NULL';
  const safeCommand = commandId && /^[0-9a-f-]{36}$/i.test(commandId)
    ? `'${commandId.toLowerCase()}'`
    : 'NULL';
  const safeDuration = Number.isSafeInteger(Number(durationMs)) && Number(durationMs) >= 0
    ? String(Number(durationMs))
    : 'NULL';
  if (!safeEvent) return;
  await sql(
    `INSERT INTO persistent_agent_rollout_event (account_id,char_id,event_type,error_code,command_id,duration_ms) VALUES (${integer(accountId)},${integer(charId)},'${safeEvent}',${safeError},${safeCommand},${safeDuration});`,
  );
}

export async function readRolloutTelemetry(sql) {
  const output = await sql(`SELECT
    (SELECT COUNT(*) FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT' AND ownership_state='SERVER_AGENT'),
    (SELECT COUNT(*) FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT' AND agent_mode='AUTO_QUEST'),
    (SELECT COUNT(*) FROM persistent_agent_command WHERE command_status='REJECTED' AND reason_code IN ('ownership_conflict','active_client','active_openkore')),
    (SELECT COUNT(*) FROM persistent_agent_state WHERE ownership_state='QUARANTINED'),
    (SELECT COUNT(*) FROM persistent_agent_rollout_event WHERE event_type='RESTART_RECOVERY'),
    (SELECT COUNT(*) FROM persistent_agent_rollout_event WHERE event_type='DUPLICATE_COMMAND_REJECTED'),
    (SELECT ROUND(AVG(duration_ms)) FROM persistent_agent_rollout_event WHERE event_type='COURSE_A_COMPLETED' AND duration_ms IS NOT NULL),
    (SELECT COUNT(*) FROM persistent_agent_rollout_event WHERE event_type='REWARD_CONFIRMATION_FAILED');`);
  const row = output ? output.split('\t') : [];
  const failures = await sql(`SELECT COALESCE(error_code,'unknown'),COUNT(*) FROM persistent_agent_rollout_event WHERE event_type='QUEST_FAILURE' GROUP BY error_code ORDER BY error_code;`);
  return {
    activeServerAgents: integer(row[0]),
    activeAutoQuest: integer(row[1]),
    ownershipConflicts: integer(row[2]),
    quarantinedCount: integer(row[3]),
    questFailuresByCode: Object.fromEntries(
      failures ? failures.split(/\r?\n/).map((line) => {
        const [code, count] = line.split('\t');
        return [code, integer(count)];
      }) : [],
    ),
    restartRecoveries: integer(row[4]),
    duplicateCommandRejects: integer(row[5]),
    averageCourseACompletionMs: row[6] && row[6].toUpperCase() !== 'NULL'
      ? integer(row[6])
      : null,
    rewardConfirmationFailures: integer(row[7]),
  };
}
