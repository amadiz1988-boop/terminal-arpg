import { createHash, randomUUID } from 'node:crypto';
import { serverCommandGrant } from '../command-gate.mjs';
import { enqueueCommand } from '../command-queue-writer.mjs';

export const ADMIN_RECOVERY_ACTION = 'recover_quarantined_to_idle';
const COMMAND_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export class AdminRecoveryError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function authorizeAdminRecovery({ adminContext, originAllowed, supportSession }) {
  if (supportSession) throw new AdminRecoveryError(403, 'support_admin_boundary');
  if (!originAllowed) throw new AdminRecoveryError(403, 'origin_denied');
  if (!adminContext?.actorAdminId) throw new AdminRecoveryError(403, 'admin_auth_required');
  return adminContext;
}

export function parseRecoveryCharId(value) {
  if (!/^[1-9][0-9]{0,9}$/.test(String(value ?? ''))) {
    throw new AdminRecoveryError(422, 'invalid_char_id');
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id > 4294967295) {
    throw new AdminRecoveryError(422, 'invalid_char_id');
  }
  return id;
}

export function parseRecoveryRequestId(value) {
  if (value == null) return randomUUID();
  if (!COMMAND_PATTERN.test(String(value))) {
    throw new AdminRecoveryError(422, 'invalid_request_id');
  }
  return String(value).toLowerCase();
}

function parseState(output) {
  if (!output) return null;
  const row = output.split('\t');
  return {
    accountId: Number(row[0]), revision: Number(row[1]),
    controlOwner: row[2], ownershipState: row[3], runtimeState: row[4],
    agentEnabled: row[5] === '1', online: row[6] === '1',
    pendingRecovery: Number(row[7]), lastMap: row[8], hp: Number(row[9]),
    agentMode: row[10], taskType: row[11], targetMap: row[12],
    lastErrorCode: row[13], pendingAccepted: Number(row[14] ?? 0),
  };
}

// readLiveRow: the pushed live row (PK-N5 #11, dashboard adminLive.row: a viewer's mirror or one bounded tool subscription;
// null = not resident; no relay / no answer = an explicit error, so neither admission nor RECOVERED is decided without it).
export function createAdminQuarantineRecoveryTransport({ sql, audit, issueGrant, backup, readLiveRow, maxLiveAgeMs = 15000, wake = () => {} }) {
  async function readState(charId) {
    const state = parseState(await sql(`SELECT s.account_id,s.revision,s.control_owner,s.ownership_state,
      s.runtime_state,s.agent_enabled,c.online,
      (SELECT COUNT(*) FROM persistent_agent_command p WHERE p.char_id=s.char_id
        AND p.action='recover_quarantined_to_idle' AND p.command_status IN ('QUEUED','ACCEPTED')),
      COALESCE(c.last_map,''),c.hp,COALESCE(s.agent_mode,''),COALESCE(s.task_type,''),
      COALESCE(s.target_map,''),COALESCE(s.last_error_code,''),
      (SELECT COUNT(*) FROM persistent_agent_command p WHERE p.char_id=s.char_id
        AND p.command_status='ACCEPTED' AND NOT (COALESCE(s.last_error_code,'')='AUTO_FARM_START_CONFIRM_FAILED'
          AND p.command_id=s.last_command_id AND p.action='start_farm')
        AND NOT (COALESCE(s.last_error_code,'')='REFINE_RESULT_UNKNOWN' AND p.command_id=COALESCE(s.last_command_id,'')
          AND p.action='service_refine_item' AND COALESCE(p.reason_code,'')='REFINE_RESULT_UNKNOWN'))
      FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id
      WHERE s.char_id=${charId} LIMIT 1;`));
    if (!state) return null;
    if (typeof readLiveRow !== 'function') throw new AdminRecoveryError(503, 'live_status_unavailable');
    const live = await readLiveRow(charId);
    return { ...state, resident: live?.resident === true,
      liveRevision: Number.isSafeInteger(live?.revision) ? live.revision : null,
      liveAgeMs: Number.isSafeInteger(live?.ageMs) ? live.ageMs : null };
  }

  async function submit({ charId: rawCharId, adminContext, originAllowed, supportSession,
    requestId: rawRequestId, expectedRevision }) {
    const timestamp = Date.now();
    let charId = 0;
    let beforeState = null;
    let commandId = null;
    let requestId = randomUUID();
    const actor = adminContext?.actorAdminId ?? null;
    const source = adminContext?.authMethod === 'LOCAL_ADMIN_TOKEN'
      ? 'LOCAL_DEVELOPER_ACTION' : 'ADMIN_BROWSER';
    try {
      authorizeAdminRecovery({ adminContext, originAllowed, supportSession });
      if (rawRequestId != null) requestId = parseRecoveryRequestId(rawRequestId);
      charId = parseRecoveryCharId(rawCharId);
      if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0))
        throw new AdminRecoveryError(422, 'invalid_payload');
      const prior = await sql(`SELECT char_id,action,expected_revision,command_status
        FROM persistent_agent_command WHERE command_id='${requestId}' LIMIT 1;`);
      if (prior) {
        const [priorCharId, action, revision, status] = prior.split('\t');
        if (Number(priorCharId) !== charId || action !== ADMIN_RECOVERY_ACTION ||
            expectedRevision !== undefined && Number(revision) !== expectedRevision)
          throw new AdminRecoveryError(409, 'idempotency_conflict');
        commandId = requestId;
        await audit({ adminIdentity: actor, source, requestId, charId, commandId,
          action: ADMIN_RECOVERY_ACTION, beforeState: null, result: 'REPLAY', afterState: null, timestamp });
        return { status: ['QUEUED', 'ACCEPTED'].includes(status) ? 202 : 200,
          body: { ok: false, charId, commandId, requestId, state: 'PENDING', commandStatus: status,
            resultUrl: `/api/admin/characters/${charId}/quarantine-recovery/${commandId}` } };
      }
      beforeState = await readState(charId);
      if (!beforeState) throw new AdminRecoveryError(404, 'character_not_found');
      if (expectedRevision !== undefined && expectedRevision !== beforeState.revision)
        throw new AdminRecoveryError(409, 'stale_revision');
      if (beforeState.ownershipState !== 'QUARANTINED' ||
          beforeState.runtimeState !== 'QUARANTINED') {
        throw new AdminRecoveryError(409, 'NOT_QUARANTINED');
      }
      if (!beforeState.agentEnabled || beforeState.controlOwner !== 'SERVER_AGENT' ||
          beforeState.online || beforeState.pendingRecovery !== 0 ||
          !beforeState.lastMap || beforeState.hp <= 0 ||
          !Number.isSafeInteger(beforeState.revision)) {
        throw new AdminRecoveryError(409, 'RECOVERY_PRECONDITION_BLOCKED');
      }
      if (beforeState.resident) throw new AdminRecoveryError(409, 'RECOVERY_PRECONDITION_BLOCKED');
      if (beforeState.pendingAccepted > 0)
        throw new AdminRecoveryError(409, 'RECOVERY_NATIVE_COMMAND_PENDING');
      let backupId;
      try { backupId = await backup?.({ charId, requestId, beforeState }); }
      catch { throw new AdminRecoveryError(503, 'BACKUP_FAILED'); }
      if (!backupId) throw new AdminRecoveryError(503, 'BACKUP_FAILED');
      await audit({ adminIdentity: actor, source, requestId, charId, commandId: null,
        action: ADMIN_RECOVERY_ACTION, beforeState, result: 'ADMITTED', afterState: { backupId }, timestamp });
      const sessionId = adminContext.sessionId || randomUUID();
      if (!COMMAND_PATTERN.test(sessionId)) throw new AdminRecoveryError(403, 'admin_auth_required');
      if (!adminContext.sessionId) {
        if (!issueGrant) throw new AdminRecoveryError(403, 'admin_auth_required');
        await issueGrant({ sessionId, actorAdminId: actor, authMethod: adminContext.authMethod });
      }
      commandId = requestId;
      const payload = JSON.stringify({ adminSessionId: sessionId, accountId: beforeState.accountId });
      const payloadHash = createHash('sha256')
        .update(`${ADMIN_RECOVERY_ACTION}\0${charId}\0${beforeState.revision}\0${payload}`)
        .digest('hex');
      const inserted = await enqueueCommand(serverCommandGrant('admin.rescue', ADMIN_RECOVERY_ACTION), {
        commandId, charId, action: ADMIN_RECOVERY_ACTION, payload, payloadHash, expectedRevision: beforeState.revision,
        recovery: { sessionId, accountId: beforeState.accountId },
      }, { sql });
      if (inserted !== '1') throw new AdminRecoveryError(409, 'COMMAND_ADMISSION_FAILED');
      wake(charId);
      await audit({ adminIdentity: actor, source, requestId, charId, commandId,
        action: ADMIN_RECOVERY_ACTION, beforeState, result: 'QUEUED', afterState: null, timestamp });
      return { status: 202, body: { ok: true, charId, commandId, requestId, state: 'QUEUED', backupId } };
    } catch (error) {
      await audit({ adminIdentity: actor, source, requestId, charId, commandId,
        action: ADMIN_RECOVERY_ACTION, beforeState, result: error.code ?? 'FAILED',
        afterState: null, timestamp });
      if (error instanceof AdminRecoveryError) {
        return { status: error.status, body: { ok: false, error: error.code, requestId } };
      }
      throw error;
    }
  }

  async function result({ charId: rawCharId, commandId, adminContext, originAllowed, supportSession,
    requestId: rawRequestId }) {
    authorizeAdminRecovery({ adminContext, originAllowed, supportSession });
    const requestId = parseRecoveryRequestId(rawRequestId);
    const source = adminContext.authMethod === 'LOCAL_ADMIN_TOKEN'
      ? 'LOCAL_DEVELOPER_ACTION' : 'ADMIN_BROWSER';
    const charId = parseRecoveryCharId(rawCharId);
    if (!COMMAND_PATTERN.test(String(commandId ?? ''))) {
      throw new AdminRecoveryError(422, 'invalid_command_id');
    }
    const output = await sql(`SELECT command_status,COALESCE(reason_code,''),expected_revision,COALESCE(resulting_revision,'')
      FROM persistent_agent_command WHERE command_id='${commandId}'
      AND char_id=${charId} AND action='${ADMIN_RECOVERY_ACTION}' LIMIT 1;`);
    if (!output) throw new AdminRecoveryError(404, 'command_not_found');
    const [commandStatus, reasonCode, expectedRaw, resultingRaw] = output.split('\t');
    const expectedRevision = expectedRaw ? Number(expectedRaw) : null;
    const resultingRevision = resultingRaw ? Number(resultingRaw) : null;
    const afterState = await readState(charId);
    const recovered = commandStatus === 'CONFIRMED' &&
      afterState?.controlOwner === 'SERVER_AGENT' &&
      afterState.ownershipState === 'SERVER_AGENT' &&
      afterState.runtimeState === 'ACTIVE' &&
      afterState.agentMode === 'PERSISTENT_IDLE' && afterState.resident &&
      !afterState.taskType && !afterState.targetMap && afterState.pendingRecovery === 0 &&
      Number.isSafeInteger(expectedRevision) && Number.isSafeInteger(resultingRevision) &&
      resultingRevision > expectedRevision && afterState.revision >= resultingRevision &&
      afterState.liveRevision === afterState.revision && afterState.liveAgeMs !== null &&
      afterState.liveAgeMs >= 0 && afterState.liveAgeMs <= maxLiveAgeMs;
    const state = recovered ? 'RECOVERED' : ['REJECTED', 'FAILED', 'CANCELLED', 'UNCERTAIN'].includes(commandStatus) ? 'FAILED' : 'PENDING';
    if (state !== 'PENDING') {
      await audit({ adminIdentity: adminContext.actorAdminId, source, requestId, charId, commandId,
        action: ADMIN_RECOVERY_ACTION, beforeState: null, result: state,
        afterState, timestamp: Date.now() });
    }
    return { status: 200, body: { ok: recovered, charId, commandId, requestId, state,
      commandStatus, reasonCode, expectedRevision, resultingRevision, afterState } };
  }

  return { submit, result };
}
