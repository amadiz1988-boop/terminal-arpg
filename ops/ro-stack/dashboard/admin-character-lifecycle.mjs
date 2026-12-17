import { createHash, randomUUID } from 'node:crypto';
import { serverCommandGrant } from '../command-gate.mjs';
import { enqueueCommand } from '../command-queue-writer.mjs';
import { AdminRecoveryError, authorizeAdminRecovery, parseRecoveryCharId,
  parseRecoveryRequestId } from './admin-quarantine-recovery.mjs';

// Real-character unload / reload (G8L-211). Native owns the state change and re-checks everything against the live
// session; this transport only admits, backs up, audits and queues. No test identity is read on this path.
export const ADMIN_CHARACTER_ACTIONS = Object.freeze({
  unload: 'admin_character_unload', reload: 'admin_character_reload' });
export const ADMIN_CHARACTER_BACKUP_TABLES = Object.freeze(['char', 'inventory', 'cart_inventory', 'skill', 'persistent_agent_state']);
const COMMAND_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SERVER_OWNED = 'SERVER_AGENT';
const RELOADABLE_RUNTIME = new Set(['INACTIVE', 'ACTIVE', 'CLEAN_SHUTDOWN']);
const FAILED_STATUS = new Set(['REJECTED', 'FAILED', 'CANCELLED', 'UNCERTAIN']);

function parseState(output) {
  if (!output) return null;
  const row = output.split('\t');
  return { accountId: Number(row[0]), revision: Number(row[1]), controlOwner: row[2], ownershipState: row[3],
    runtimeState: row[4], agentEnabled: row[5] === '1', online: row[6] === '1',
    pendingCommands: Number(row[7]), agentMode: row[8], targetMap: row[9] };
}

export function authorizeAdminCharacterLifecycle(input) {
  const context = authorizeAdminRecovery(input);
  if (context.context !== 'ADMIN_TRANSPORT') throw new AdminRecoveryError(403, 'admin_auth_required');
  return context;
}

// The body names the character's account on purpose: a mistyped char id must not reach another player's character.
export function parseAdminCharacterBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'accountId' && key !== 'requestId') ||
      !Number.isSafeInteger(body.accountId) || body.accountId <= 0)
    throw new AdminRecoveryError(422, 'invalid_payload');
  return { accountId: body.accountId, requestId: parseRecoveryRequestId(body.requestId) };
}

// readLiveRow: the pushed live row (PK-N5 #11, dashboard adminLive.row: a viewer's mirror or one bounded tool subscription;
// null = not resident; no relay / no answer = an explicit error, which refuses both operations).
export function createAdminCharacterLifecycleTransport({ sql, audit, issueGrant, backup, viewerDemand, readLiveRow, wake = () => {} }) {
  const readState = async charId => {
    const state = parseState(await sql(`SELECT s.account_id,s.revision,s.control_owner,s.ownership_state,
    s.runtime_state,s.agent_enabled,c.online,
    (SELECT COUNT(*) FROM persistent_agent_command p WHERE p.char_id=s.char_id AND p.command_status IN ('QUEUED','ACCEPTED')),
    COALESCE(s.agent_mode,''),COALESCE(s.target_map,'')
    FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id WHERE s.char_id=${charId} LIMIT 1;`));
    if (!state) return null;
    if (typeof readLiveRow !== 'function') throw new AdminRecoveryError(503, 'live_status_unavailable');
    return { ...state, resident: (await readLiveRow(charId))?.resident === true };
  };

  function assertUnloadable(state) {
    if (state.controlOwner !== SERVER_OWNED || state.ownershipState !== SERVER_OWNED || state.runtimeState !== 'ACTIVE' ||
        !state.agentEnabled || !state.online || !state.resident)
      throw new AdminRecoveryError(409, 'resident_character_required');
  }

  function assertReloadable(state) {
    if (state.controlOwner !== SERVER_OWNED || state.ownershipState !== SERVER_OWNED ||
        !RELOADABLE_RUNTIME.has(state.runtimeState) || state.agentEnabled || state.online || state.resident)
      throw new AdminRecoveryError(409, 'unloaded_character_required');
  }

  // A visible page is a player watching this character, and unloading would pull the character from under them.
  // Refused rather than kicked: the operator can retry, the player cannot undo a kick. Unknown viewers refuse too.
  function assertNotWatched(charId) {
    let demand;
    try { demand = viewerDemand(charId); }
    catch { throw new AdminRecoveryError(503, 'viewer_registry_unavailable'); }
    if (!Number.isSafeInteger(demand?.visibleViewerCount)) throw new AdminRecoveryError(503, 'viewer_registry_unavailable');
    if (demand.visibleViewerCount > 0) throw new AdminRecoveryError(409, 'character_being_watched');
  }

  async function submit({ operation, charId: rawCharId, adminContext, originAllowed, supportSession, body }) {
    authorizeAdminCharacterLifecycle({ adminContext, originAllowed, supportSession });
    const charId = parseRecoveryCharId(rawCharId);
    const { accountId, requestId } = parseAdminCharacterBody(body);
    const action = ADMIN_CHARACTER_ACTIONS[operation];
    const source = adminContext.authMethod === 'LOCAL_ADMIN_TOKEN' ? 'LOCAL_DEVELOPER_ACTION' : 'ADMIN_BROWSER';
    let beforeState = null;
    let commandId = null;
    const record = (result, afterState = null) => audit({ adminIdentity: adminContext.actorAdminId, source, requestId, charId,
      commandId, action, beforeState, result, afterState, timestamp: Date.now() });
    try {
      const prior = await sql(`SELECT char_id,action,command_status FROM persistent_agent_command WHERE command_id='${requestId}' LIMIT 1;`);
      if (prior) {
        const [priorCharId, priorAction, status] = prior.split('\t');
        if (Number(priorCharId) !== charId || priorAction !== action) throw new AdminRecoveryError(409, 'idempotency_conflict');
        commandId = requestId;
        await record('REPLAY');
        return { status: ['QUEUED', 'ACCEPTED'].includes(status) ? 202 : 200,
          body: { ok: false, charId, commandId, requestId, operation, state: 'PENDING', commandStatus: status } };
      }
      beforeState = await readState(charId);
      if (!beforeState) throw new AdminRecoveryError(404, 'character_not_found');
      if (beforeState.accountId !== accountId) throw new AdminRecoveryError(403, 'account_mismatch');
      if (operation === 'unload') assertUnloadable(beforeState);
      else assertReloadable(beforeState);
      if (beforeState.pendingCommands > 0) throw new AdminRecoveryError(409, 'command_pending');
      let backupId = null;
      if (operation === 'unload') {
        assertNotWatched(charId);
        try { backupId = await backup({ charId, requestId, beforeState, tables: ADMIN_CHARACTER_BACKUP_TABLES }); }
        catch { throw new AdminRecoveryError(503, 'BACKUP_FAILED'); }
        if (!backupId) throw new AdminRecoveryError(503, 'BACKUP_FAILED');
      }
      await record('ADMITTED', { backupId });
      const sessionId = adminContext.sessionId || randomUUID();
      if (!COMMAND_PATTERN.test(sessionId)) throw new AdminRecoveryError(403, 'admin_auth_required');
      if (!adminContext.sessionId) {
        if (!issueGrant) throw new AdminRecoveryError(403, 'admin_auth_required');
        await issueGrant({ sessionId, actorAdminId: adminContext.actorAdminId, authMethod: adminContext.authMethod });
      }
      const payload = JSON.stringify({ adminSessionId: sessionId, accountId });
      const payloadHash = createHash('sha256').update(`${action}\0${charId}\0${beforeState.revision}\0${payload}`).digest('hex');
      const inserted = await enqueueCommand(serverCommandGrant('admin.character', action), {
        commandId: requestId, charId, action, payload, payloadHash, expectedRevision: beforeState.revision }, { sql });
      if (inserted !== '1') throw new AdminRecoveryError(409, 'COMMAND_ADMISSION_FAILED');
      commandId = requestId;
      wake(charId);
      // The command is live from here on, so a lost audit row must not read as "not done"; Native audits the outcome too.
      const queuedAudited = await record('QUEUED').then(() => true, () => false);
      return { status: 202, body: { ok: true, charId, commandId, requestId, operation, state: 'QUEUED', backupId, queuedAudited } };
    } catch (error) {
      const known = error instanceof AdminRecoveryError;
      const audited = await record(known ? error.code : 'FAILED').then(() => true, () => false);
      if (known && audited) return { status: error.status, body: { ok: false, error: error.code, requestId } };
      return { status: 503, body: { ok: false, error: 'admin_character_unavailable', requestId } };
    }
  }

  async function result({ charId: rawCharId, requestId: rawRequestId, adminContext, originAllowed, supportSession }) {
    authorizeAdminCharacterLifecycle({ adminContext, originAllowed, supportSession });
    const charId = parseRecoveryCharId(rawCharId);
    const requestId = parseRecoveryRequestId(rawRequestId);
    const output = await sql(`SELECT action,command_status,COALESCE(reason_code,''),expected_revision,COALESCE(resulting_revision,'') FROM persistent_agent_command WHERE command_id='${requestId}' AND char_id=${charId} LIMIT 1;`);
    const [action, commandStatus, reasonCode, expectedRevision, resultingRevision] = String(output ?? '').split('\t');
    const operation = Object.keys(ADMIN_CHARACTER_ACTIONS).find(key => ADMIN_CHARACTER_ACTIONS[key] === action);
    if (!operation) throw new AdminRecoveryError(404, 'command_not_found');
    const row = await readState(charId);
    // CONFIRMED alone is not done: the character itself has to read back in the state the operation promised.
    const unloaded = !row?.agentEnabled && !row?.online && !row?.resident;
    const reloaded = row?.agentEnabled && row?.online && row?.resident;
    const done = commandStatus === 'CONFIRMED' && Boolean(row) && (operation === 'unload' ? unloaded : reloaded);
    const state = done ? (operation === 'unload' ? 'UNLOADED' : 'RELOADED') : FAILED_STATUS.has(commandStatus) ? 'FAILED' : 'PENDING';
    return { status: 200, body: { ok: done, charId, commandId: requestId, requestId, operation, state, commandStatus, reasonCode,
      expectedRevision: expectedRevision ? Number(expectedRevision) : null,
      resultingRevision: resultingRevision ? Number(resultingRevision) : null, afterState: row } };
  }

  return { submit, result };
}
