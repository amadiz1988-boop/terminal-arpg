import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { ControlError, createFileAuditWriter } from './actions.mjs';
import {
  ActionResult,
  OPS_API_VERSION,
  OpsAction,
  OwnershipCommandAction,
  ReasonCode,
  assertAuditRecord,
} from './contracts.mjs';
import { executeMariaDb, queryMariaDb } from './probes.mjs';

// Canonical operator ownership command path.
//
// operator action -> ops-agent service authorization -> durable
// `persistent_agent_command` queue -> map-server PA ownership processing ->
// same CAS/state-machine semantics as the player Dashboard enqueue.
//
// This module only enqueues the existing durable PA command contract; it never
// writes ownership/state columns directly. rAthena map-server remains the only
// authority that transitions `persistent_agent_state`.

const AUDIT_ACTIONS = Object.freeze({
  [OwnershipCommandAction.RELEASE_AGENT]: OpsAction.RELEASE_AGENT,
  [OwnershipCommandAction.CLAIM_AGENT]: OpsAction.CLAIM_AGENT,
  [OwnershipCommandAction.START_FARM]: OpsAction.START_FARM,
});

const MAP_ID = /^[a-z0-9_]{1,31}$/;

function positiveInteger(value, code) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new ControlError(400, code, ReasonCode.INVALID_TRANSITION);
  }
  return parsed;
}

function nonNegativeInteger(value, code) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ControlError(400, code, ReasonCode.INVALID_TRANSITION);
  }
  return parsed;
}

function escapeSqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseRow(output) {
  if (!output) return null;
  const first = output.split(/\r?\n/)[0];
  if (!first) return null;
  return first.split('\t');
}

function buildPayload(action, input) {
  if (action === OwnershipCommandAction.START_FARM) {
    const targetMap = String(input?.targetMap ?? '');
    const mobId = Number(input?.mobId);
    const skillEnabled = input?.skillEnabled === true;
    const skillId = Number(input?.skillId ?? 0);
    if (!MAP_ID.test(targetMap) || !Number.isSafeInteger(mobId) || mobId <= 0) {
      throw new ControlError(422, 'INVALID_PAYLOAD', ReasonCode.INVALID_TRANSITION);
    }
    if (skillEnabled && (!Number.isSafeInteger(skillId) || skillId <= 0 || skillId > 65535)) {
      throw new ControlError(422, 'INVALID_PAYLOAD', ReasonCode.INVALID_TRANSITION);
    }
    // Field order matches the canonical Dashboard enqueue so payload_hash is
    // identical for identical commands across both control planes.
    return {
      targetMap,
      mobId,
      lootEnabled: input?.lootEnabled === true,
      skillEnabled,
      skillId: skillEnabled ? skillId : 0,
      survivalEnabled: input?.survivalEnabled === true,
      deathRecoveryEnabled: input?.deathRecoveryEnabled === true,
    };
  }
  // release_agent and claim_agent carry an empty payload object. The operator
  // surface never supplies account_id for claim; the native char owner is the
  // resolved identity and rAthena validates it during claim.
  return {};
}

function mapReasonCode(reason) {
  const code = String(reason ?? '').toUpperCase();
  if (code === 'STALE_REVISION') return ReasonCode.STALE_REVISION;
  if (['OWNERSHIP_CONFLICT', 'ACTIVE_OPENKORE', 'ACTIVE_CLIENT'].includes(code)) {
    return ReasonCode.OWNERSHIP_CONFLICT;
  }
  if (['INVALID_TRANSITION', 'NOT_FOUND', 'ALREADY_OWNED', 'AGENT_NOT_OWNER'].includes(code)) {
    return ReasonCode.INVALID_TRANSITION;
  }
  return ReasonCode.ACTION_FAILED;
}

export function createOwnershipControl(config, options = {}) {
  const query = options.queryMariaDb ?? queryMariaDb;
  const execute = options.executeMariaDb ?? executeMariaDb;
  const now = options.now ?? Date.now;
  const nextCommandId = options.randomId ?? randomUUID;
  const sleep =
    options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const writeAudit =
    options.writeAudit ??
    createFileAuditWriter(join(config.runtimeRoot, 'ops-agent', 'audit.jsonl'));

  async function audit(record) {
    const normalized = assertAuditRecord(record);
    await writeAudit(normalized);
    return normalized;
  }

  async function readCommand(characterId, commandId) {
    const output = await query(
      config,
      `SELECT command_id,char_id,action,expected_revision,command_status,COALESCE(reason_code,''),COALESCE(resulting_revision,''),COALESCE(accepted_at,''),COALESCE(confirmed_at,''),payload_hash FROM persistent_agent_command WHERE command_id='${escapeSqlString(commandId)}' AND char_id=${characterId} LIMIT 1;`,
    );
    const row = parseRow(output);
    if (!row) return null;
    return {
      commandId: row[0],
      charId: Number(row[1]),
      action: row[2],
      expectedRevision: Number(row[3]),
      commandStatus: row[4],
      reasonCode: row[5] || null,
      resultingRevision: row[6] === '' ? null : Number(row[6]),
      acceptedAt: row[7] || null,
      confirmedAt: row[8] || null,
      payloadHash: row[9],
    };
  }

  async function resolveNativeAccount(characterId) {
    const output = await query(
      config,
      `SELECT account_id FROM \`char\` WHERE char_id=${characterId} LIMIT 1;`,
    );
    const row = parseRow(output);
    if (!row) throw new ControlError(404, 'TARGET_NOT_FOUND', ReasonCode.TARGET_NOT_FOUND);
    return Number(row[0]);
  }

  async function issueCommand(input, actor) {
    const action = String(input?.action ?? '');
    if (!Object.values(OwnershipCommandAction).includes(action)) {
      throw new ControlError(422, 'ACTION_NOT_ALLOWED', ReasonCode.INVALID_TRANSITION);
    }
    const characterId = positiveInteger(input?.characterId, 'INVALID_CHARACTER_ID');
    const accountId = positiveInteger(input?.accountId, 'INVALID_ACCOUNT_ID');
    const expectedRevision = nonNegativeInteger(input?.expectedRevision, 'INVALID_REVISION');

    // No arbitrary account impersonation: the supplied AID must own the CID in
    // the native character table, and must match the persisted PA row when one
    // exists.
    const nativeAccount = await resolveNativeAccount(characterId);
    if (nativeAccount !== accountId) {
      throw new ControlError(403, 'ACCOUNT_CHARACTER_MISMATCH', ReasonCode.OWNERSHIP_CONFLICT);
    }
    const stateOutput = await query(
      config,
      `SELECT account_id FROM persistent_agent_state WHERE char_id=${characterId} LIMIT 1;`,
    );
    const stateRow = parseRow(stateOutput);
    if (stateRow && Number(stateRow[0]) !== accountId) {
      throw new ControlError(403, 'ACCOUNT_CHARACTER_MISMATCH', ReasonCode.OWNERSHIP_CONFLICT);
    }

    const payloadObject = buildPayload(action, input);
    const payload = JSON.stringify(payloadObject);
    const payloadHash = createHash('sha256')
      .update(`${action}\0${characterId}\0${expectedRevision}\0${payload}`)
      .digest('hex');
    const commandId = String(nextCommandId()).toLowerCase();
    const requestedAt = new Date(now()).toISOString();
    const target = `character:${accountId}:${characterId}`;
    const actionId = String(nextCommandId()).toLowerCase();

    await execute(
      config,
      `INSERT IGNORE INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ('${escapeSqlString(commandId)}',${characterId},'${action}','${escapeSqlString(payload)}','${payloadHash}',${expectedRevision},'QUEUED',CURRENT_TIMESTAMP(3));`,
    );
    const command = await readCommand(characterId, commandId);
    if (
      !command ||
      command.action !== action ||
      command.expectedRevision !== expectedRevision ||
      command.payloadHash !== payloadHash
    ) {
      await audit({
        schemaVersion: OPS_API_VERSION,
        actionId,
        actor,
        action: AUDIT_ACTIONS[action],
        target,
        requestedAt,
        preconditionRevision: expectedRevision,
        result: ActionResult.REJECTED,
        reasonCode: ReasonCode.OWNERSHIP_CONFLICT,
        completedAt: new Date(now()).toISOString(),
      });
      throw new ControlError(409, 'IDEMPOTENCY_CONFLICT', ReasonCode.OWNERSHIP_CONFLICT);
    }
    await audit({
      schemaVersion: OPS_API_VERSION,
      actionId,
      actor,
      action: AUDIT_ACTIONS[action],
      target,
      requestedAt,
      preconditionRevision: expectedRevision,
      result: ActionResult.ACCEPTED,
      reasonCode: null,
      completedAt: null,
    });
    return {
      command,
      audit: {
        actionId,
        actor,
        target,
        requestedAt,
        preconditionRevision: expectedRevision,
      },
      payload,
    };
  }

  async function confirmCommand(issued, timeoutMs = 0) {
    const { command, audit: auditContext } = issued;
    const deadline = now() + Math.max(0, timeoutMs);
    let current = command;
    while (timeoutMs > 0 && current.commandStatus !== 'CONFIRMED' && current.commandStatus !== 'REJECTED' && now() < deadline) {
      await sleep(Math.min(500, Math.max(50, timeoutMs)));
      current = await readCommand(command.charId, command.commandId);
      if (!current) break;
    }
    const completedAt = new Date(now()).toISOString();
    if (current?.commandStatus === 'CONFIRMED') {
      await audit({
        schemaVersion: OPS_API_VERSION,
        actionId: auditContext.actionId,
        actor: auditContext.actor,
        action: AUDIT_ACTIONS[command.action],
        target: auditContext.target,
        requestedAt: auditContext.requestedAt,
        preconditionRevision: auditContext.preconditionRevision,
        result: ActionResult.CONFIRMED,
        reasonCode: null,
        completedAt,
      });
      return current;
    }
    if (current?.commandStatus === 'REJECTED') {
      await audit({
        schemaVersion: OPS_API_VERSION,
        actionId: auditContext.actionId,
        actor: auditContext.actor,
        action: AUDIT_ACTIONS[command.action],
        target: auditContext.target,
        requestedAt: auditContext.requestedAt,
        preconditionRevision: auditContext.preconditionRevision,
        result: ActionResult.REJECTED,
        reasonCode: mapReasonCode(current.reasonCode),
        completedAt,
      });
      return current;
    }
    await audit({
      schemaVersion: OPS_API_VERSION,
      actionId: auditContext.actionId,
      actor: auditContext.actor,
      action: AUDIT_ACTIONS[command.action],
      target: auditContext.target,
      requestedAt: auditContext.requestedAt,
      preconditionRevision: auditContext.preconditionRevision,
      result: ActionResult.TIMEOUT,
      reasonCode: ReasonCode.ACTION_TIMEOUT,
      completedAt,
    });
    return current ?? command;
  }

  return Object.freeze({ issueCommand, confirmCommand, readCommand, resolveNativeAccount });
}
