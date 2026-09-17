import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { ControlError, createFileAuditWriter } from './actions.mjs';
import {
  ActionResult,
  OPS_API_VERSION,
  OpsAction,
  ReasonCode,
  StackOperation,
  assertAuditRecord,
} from './contracts.mjs';
import { collectServices } from './provider.mjs';

const execFileAsync = promisify(execFile);

const PROJECT_API_IDS = Object.freeze({
  login: 'login-server',
  char: 'char-server',
  map: 'map-server',
});

// The only operator actions the browser may select. Each stage invokes the
// canonical production lifecycle script; no arbitrary command is ever accepted.
const STACK_OPERATIONS = Object.freeze({
  start: Object.freeze({
    auditAction: OpsAction.START_SERVICE,
    operation: StackOperation.STARTING,
    // `stop` first clears a stale runtime state file so a fresh start always
    // converges; it is a no-op when nothing is tracked.
    stages: Object.freeze([
      Object.freeze({ action: 'stop', timeoutMs: 120000, verifyStopped: true }),
      Object.freeze({ action: 'start', timeoutMs: 360000 }),
    ]),
    verify: 'healthy',
  }),
  stop: Object.freeze({
    auditAction: OpsAction.STOP_SERVICE,
    operation: StackOperation.STOPPING,
    stages: Object.freeze([
      Object.freeze({ action: 'stop', timeoutMs: 120000, verifyStopped: true }),
    ]),
    verify: 'stopped',
  }),
  restart: Object.freeze({
    auditAction: OpsAction.RESTART_SERVICE,
    operation: StackOperation.RESTARTING,
    stages: Object.freeze([
      Object.freeze({ action: 'stop', timeoutMs: 120000, verifyStopped: true }),
      Object.freeze({ action: 'start', timeoutMs: 360000 }),
    ]),
    verify: 'healthy',
  }),
});

export const STACK_ACTION_NAMES = Object.freeze(Object.keys(STACK_OPERATIONS));

function summarizeStackService(service) {
  const listener = service?.evidence?.find((entry) => entry.type === 'listener');
  const processEntry = service?.evidence?.find((entry) => entry.type === 'process');
  return {
    state: service?.state ?? 'unknown',
    portListening: listener?.status === 'pass',
    processRunning: processEntry?.status === 'pass',
  };
}

export function verifyStackSnapshot(services, expectation) {
  const snapshot = Object.fromEntries(
    Object.entries(PROJECT_API_IDS).map(([key, serviceId]) => [
      key,
      summarizeStackService(services.find((service) => service.serviceId === serviceId)),
    ]),
  );
  const entries = Object.values(snapshot);
  const satisfied =
    expectation === 'healthy'
      ? entries.every((entry) => entry.portListening && entry.processRunning)
      : entries.every((entry) => !entry.portListening && !entry.processRunning);
  return { satisfied, services: snapshot };
}

export function createStackControl(config, options = {}) {
  if (!config?.projectRoot) {
    throw new TypeError('Stack control requires a project root');
  }
  const run = options.execFile ?? execFileAsync;
  const collect = options.collectServices ?? collectServices;
  const fileExists =
    options.access ??
    (async (path) => {
      await access(path);
      return true;
    });
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const verifyWaitMs = options.verifyWaitMs ?? 20000;
  const verifyPollMs = options.verifyPollMs ?? 500;
  const writeAudit =
    options.writeAudit ??
    createFileAuditWriter(join(config.runtimeRoot, 'ops-agent', 'audit.jsonl'));
  const scriptPath = join(
    config.projectRoot,
    'ops',
    'ro-stack',
    'ro-stack.ps1',
  );

  let operation = StackOperation.IDLE;
  let startedAt = null;
  let currentKind = null;
  let lastAction = null;

  function getState() {
    return Object.freeze({
      operation,
      startedAt:
        startedAt == null ? null : new Date(startedAt).toISOString(),
      currentAction: currentKind,
      lastAction,
    });
  }

  async function audit(entry) {
    const record = assertAuditRecord({
      schemaVersion: OPS_API_VERSION,
      preconditionRevision: 0,
      ...entry,
    });
    await writeAudit(record);
    return record;
  }

  async function runStage(stage) {
    const stageStartedAt = now();
    try {
      await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          stage.action,
        ],
        {
          timeout: stage.timeoutMs,
          windowsHide: true,
          maxBuffer: 1024 * 1024,
          cwd: config.projectRoot,
        },
      );
      return {
        action: stage.action,
        status: 'passed',
        durationMs: now() - stageStartedAt,
      };
    } catch (error) {
      const timedOut = error?.killed === true || error?.signal != null;
      return {
        action: stage.action,
        status: timedOut ? 'timeout' : 'failed',
        exitCode: Number.isInteger(error?.code) ? error.code : null,
        durationMs: now() - stageStartedAt,
      };
    }
  }

  async function waitForExpectation(expectation, timeoutMs) {
    const deadline = now() + timeoutMs;
    let snapshot = { satisfied: false, services: null };
    for (;;) {
      try {
        snapshot = verifyStackSnapshot(await collect(config), expectation);
      } catch {
        snapshot = { satisfied: false, services: null };
      }
      if (snapshot.satisfied || now() >= deadline) return snapshot;
      await sleep(verifyPollMs);
    }
  }

  async function runOperation(kind, actor = 'admin') {
    const plan = STACK_OPERATIONS[kind];
    if (!plan) {
      throw new ControlError(400, 'UNKNOWN_STACK_ACTION', ReasonCode.INVALID_TRANSITION);
    }
    if (operation !== StackOperation.IDLE) {
      const busy = new ControlError(
        409,
        'OPERATION_IN_PROGRESS',
        ReasonCode.OPERATION_IN_PROGRESS,
      );
      await audit({
        actionId: randomUUID(),
        actor,
        action: plan.auditAction,
        target: 'service:game-stack',
        requestedAt: new Date(now()).toISOString(),
        result: ActionResult.REJECTED,
        reasonCode: busy.reasonCode,
        completedAt: new Date(now()).toISOString(),
      }).catch(() => {});
      throw busy;
    }

    const actionId = randomUUID();
    const requestedAt = new Date(now()).toISOString();
    operation = plan.operation;
    startedAt = now();
    currentKind = kind;
    lastAction = null;
    let stage = null;

    try {
      await fileExists(scriptPath).catch(() => {
        throw new ControlError(
          500,
          'STACK_SCRIPT_UNAVAILABLE',
          ReasonCode.STACK_SCRIPT_UNAVAILABLE,
        );
      });

      if (kind === 'start') {
        // Starting an already-healthy stack is a no-op, not an outage.
        try {
          const current = verifyStackSnapshot(await collect(config), 'healthy');
          if (current.satisfied) {
            throw new ControlError(
              409,
              'ALREADY_RUNNING',
              ReasonCode.ALREADY_RUNNING,
            );
          }
        } catch (error) {
          if (error instanceof ControlError) throw error;
        }
      }

      await audit({
        actionId,
        actor,
        action: plan.auditAction,
        target: 'service:game-stack',
        requestedAt,
        result: ActionResult.ACCEPTED,
      });

      const stages = [];
      let failure = null;
      for (const plannedStage of plan.stages) {
        stage = plannedStage.action;
        const outcome = await runStage(plannedStage);
        stages.push(outcome);
        if (outcome.status !== 'passed') {
          failure = outcome;
          break;
        }
        if (plannedStage.verifyStopped) {
          const stopped = await waitForExpectation('stopped', verifyWaitMs);
          if (!stopped.satisfied) {
            failure = { action: plannedStage.action, status: 'failed' };
            break;
          }
        }
      }

      let verification = null;
      if (!failure) {
        stage = 'verify';
        try {
          const services = await collect(config);
          verification = verifyStackSnapshot(services, plan.verify);
          if (!verification.satisfied) failure = { action: 'verify', status: 'failed' };
        } catch {
          failure = { action: 'verify', status: 'failed' };
        }
      }

      const completedAt = new Date(now()).toISOString();
      const durationMs = now() - startedAt;
      const result = failure
        ? failure.status === 'timeout'
          ? ActionResult.TIMEOUT
          : ActionResult.FAILED
        : ActionResult.CONFIRMED;
      const reasonCode = failure
        ? failure.status === 'timeout'
          ? ReasonCode.ACTION_TIMEOUT
          : ReasonCode.VERIFICATION_FAILED
        : null;

      lastAction = {
        actionId,
        action: kind,
        result,
        requestedAt,
        completedAt,
        durationMs,
        failedStage: failure?.action ?? null,
        stages,
        verification,
      };

      await audit({
        actionId,
        actor,
        action: plan.auditAction,
        target: 'service:game-stack',
        requestedAt,
        result,
        reasonCode,
        completedAt,
        durationMs,
        failedStage: failure?.action ?? null,
      });

      if (failure) {
        return { ok: false, action: lastAction };
      }
      return { ok: true, action: lastAction };
    } catch (error) {
      const controlError =
        error instanceof ControlError
          ? error
          : new ControlError(500, 'ACTION_FAILED', ReasonCode.ACTION_FAILED);
      await audit({
        actionId,
        actor,
        action: plan.auditAction,
        target: 'service:game-stack',
        requestedAt,
        result:
          controlError.statusCode < 500
            ? ActionResult.REJECTED
            : ActionResult.FAILED,
        reasonCode: controlError.reasonCode,
        completedAt: new Date(now()).toISOString(),
        durationMs: now() - startedAt,
        failedStage: stage,
      }).catch(() => {});
      throw controlError;
    } finally {
      operation = StackOperation.IDLE;
      startedAt = null;
      currentKind = null;
    }
  }

  return Object.freeze({ runOperation, getState });
}

export const __test = Object.freeze({ STACK_OPERATIONS });
