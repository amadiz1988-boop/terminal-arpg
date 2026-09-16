import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
  ActionResult,
  ControlOwner,
  OPS_API_VERSION,
  OpsAction,
  OwnershipState,
  ReasonCode,
  RuntimeLifecycle,
  assertAuditRecord,
} from './contracts.mjs';
import { collectCharacters } from './provider.mjs';
import { probeProcess, queryMariaDb, readJson } from './probes.mjs';

export class ControlError extends Error {
  constructor(statusCode, code, reasonCode = ReasonCode.ACTION_FAILED) {
    super(code);
    this.name = 'ControlError';
    this.statusCode = statusCode;
    this.code = code;
    this.reasonCode = reasonCode;
  }
}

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

export function createFileAuditWriter(path) {
  let pending = Promise.resolve();
  return (record) => {
    const normalized = assertAuditRecord(record);
    pending = pending.then(async () => {
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, `${JSON.stringify(normalized)}\n`, 'utf8');
    });
    return pending;
  };
}

export function createCharacterControl(config, options = {}) {
  const collect = options.collectCharacters ?? collectCharacters;
  const query = options.queryMariaDb ?? queryMariaDb;
  const inspectProcess = options.probeProcess ?? probeProcess;
  const loadState = options.readJson ?? readJson;
  const removeState = options.unlink ?? unlink;
  const terminateProcess = options.terminateProcess ?? ((pid) => process.kill(pid));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const waitTimeoutMs = options.waitTimeoutMs ?? 5000;
  const writeAudit =
    options.writeAudit ??
    createFileAuditWriter(join(config.runtimeRoot, 'ops-agent', 'audit.jsonl'));
  const activeTargets = new Set();

  async function audit({
    actionId,
    actor,
    target,
    requestedAt,
    revision,
    result,
    reasonCode = null,
    completedAt = null,
  }) {
    const record = assertAuditRecord({
      schemaVersion: OPS_API_VERSION,
      actionId,
      actor,
      action: OpsAction.STOP_CHARACTER,
      target,
      requestedAt,
      preconditionRevision: revision,
      result,
      reasonCode,
      completedAt,
    });
    await writeAudit(record);
    return record;
  }

  async function stopCharacter(input, actor = 'admin') {
    const actionId = randomUUID();
    const requestedAt = new Date(now()).toISOString();
    let accountId = 0;
    let characterId = 0;
    let revision = 0;
    let target = 'character:unknown';
    let locked = false;
    try {
      accountId = positiveInteger(input?.accountId, 'INVALID_ACCOUNT_ID');
      characterId = positiveInteger(input?.characterId, 'INVALID_CHARACTER_ID');
      revision = nonNegativeInteger(input?.expectedRevision, 'INVALID_REVISION');
      target = `character:${accountId}:${characterId}`;
      if (activeTargets.has(accountId)) {
        throw new ControlError(
          409,
          'ACTION_IN_PROGRESS',
          ReasonCode.ACTION_IN_PROGRESS,
        );
      }
      activeTargets.add(accountId);
      locked = true;

      const result = await collect(config);
      const character = result.characters.find(
        (entry) =>
          entry.accountId === accountId && entry.characterId === characterId,
      );
      if (!character) {
        throw new ControlError(404, 'TARGET_NOT_FOUND', ReasonCode.TARGET_NOT_FOUND);
      }
      if (String(input?.confirmation ?? '') !== character.characterName) {
        throw new ControlError(
          409,
          'CONFIRMATION_MISMATCH',
          ReasonCode.CONFIRMATION_MISMATCH,
        );
      }
      if (character.revision !== revision) {
        throw new ControlError(409, 'STALE_REVISION', ReasonCode.STALE_REVISION);
      }
      if (
        character.lifecycle !== RuntimeLifecycle.ACTIVE ||
        character.owner !== ControlOwner.OPENKORE ||
        character.ownershipState !== OwnershipState.OPENKORE ||
        character.actionAllowed !== true ||
        character.capabilities.stop !== true
      ) {
        throw new ControlError(
          409,
          'STOP_NOT_ALLOWED',
          ReasonCode.INVALID_TRANSITION,
        );
      }

      const statePath = join(
        config.runtimeRoot,
        'instances',
        `player_${accountId}`,
        'state.json',
      );
      const state = await loadState(statePath);
      const processResult = state
        ? await inspectProcess(
            {
              ...state,
              path: join(config.runtimeRoot, 'openkore', 'start.exe'),
              expectedName: 'start.exe',
            },
            { timeoutMs: config.timeoutMs },
          )
        : { state: 'missing' };
      if (processResult.state === 'mismatch') {
        throw new ControlError(
          409,
          'PROCESS_IDENTITY_MISMATCH',
          ReasonCode.PROCESS_IDENTITY_MISMATCH,
        );
      }
      if (processResult.state === 'unknown') {
        throw new ControlError(
          409,
          'PROCESS_EVIDENCE_INSUFFICIENT',
          ReasonCode.EVIDENCE_INSUFFICIENT,
        );
      }
      if (processResult.state !== 'running') {
        throw new ControlError(
          409,
          'PROCESS_NOT_RUNNING',
          ReasonCode.PROCESS_NOT_FOUND,
        );
      }
      const trackedStartedAt = Number(state.startedAt);
      const actualStartedAt = Date.parse(processResult.startedAt);
      if (
        processResult.pathMatched !== true ||
        !Number.isFinite(trackedStartedAt) ||
        !Number.isFinite(actualStartedAt) ||
        Math.abs(trackedStartedAt - actualStartedAt) > 10_000
      ) {
        throw new ControlError(
          409,
          'PROCESS_IDENTITY_MISMATCH',
          ReasonCode.PROCESS_IDENTITY_MISMATCH,
        );
      }

      await audit({
        actionId,
        actor,
        target,
        requestedAt,
        revision,
        result: ActionResult.ACCEPTED,
      });
      const changedAt = now();
      await query(
        config,
        `INSERT INTO web_automation (account_id,desired_running,updated_at) VALUES (${accountId},0,${changedAt}) ON DUPLICATE KEY UPDATE desired_running=0,updated_at=VALUES(updated_at);`,
      );
      terminateProcess(processResult.pid);

      const deadline = now() + waitTimeoutMs;
      let stopped = false;
      do {
        const current = await inspectProcess(
          {
            ...state,
            path: join(config.runtimeRoot, 'openkore', 'start.exe'),
            expectedName: 'start.exe',
          },
          { timeoutMs: config.timeoutMs },
        );
        if (current.state === 'missing') {
          stopped = true;
          break;
        }
        await sleep(100);
      } while (now() < deadline);
      if (!stopped) {
        throw new ControlError(504, 'ACTION_TIMEOUT', ReasonCode.ACTION_TIMEOUT);
      }
      await removeState(statePath).catch((error) => {
        if (error?.code !== 'ENOENT') throw error;
      });
      const confirmed = await audit({
        actionId,
        actor,
        target,
        requestedAt,
        revision,
        result: ActionResult.CONFIRMED,
        completedAt: new Date(now()).toISOString(),
      });
      return { ok: true, action: confirmed };
    } catch (error) {
      const controlError =
        error instanceof ControlError
          ? error
          : new ControlError(500, 'ACTION_FAILED', ReasonCode.ACTION_FAILED);
      await audit({
        actionId,
        actor,
        target,
        requestedAt,
        revision,
        result:
          controlError.reasonCode === ReasonCode.ACTION_TIMEOUT
            ? ActionResult.TIMEOUT
            : controlError.statusCode < 500
              ? ActionResult.REJECTED
              : ActionResult.FAILED,
        reasonCode: controlError.reasonCode,
        completedAt: new Date(now()).toISOString(),
      }).catch(() => {});
      throw controlError;
    } finally {
      if (locked) activeTargets.delete(accountId);
    }
  }

  return Object.freeze({ stopCharacter });
}
