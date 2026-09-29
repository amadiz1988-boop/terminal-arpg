// Result, failure and artifact helpers for AUTO_FARM validation.
import { createHash } from 'node:crypto';

export const TOOL_VERSION = 'AUTO_FARM_VALIDATION_SYSTEM_V1';

export const STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  BLOCKED: 'BLOCKED',
  NOT_OBSERVED: 'NOT_OBSERVED',
  NOT_RUN: 'NOT_RUN',
  DRY_RUN: 'DRY_RUN',
});

export const FAILURE_LAYER = Object.freeze([
  'FIXTURE', 'COMMAND_SUBMISSION', 'COMMAND_TERMINAL', 'PA_STATE', 'TARGET_SELECTION', 'NAVIGATION',
  'TARGET_LOST', 'COMBAT', 'KILL_ATTRIBUTION', 'LOOT', 'INVENTORY_READBACK', 'SUPPLY_TRIGGER',
  'SUPPLY_NAVIGATION', 'MERCHANT_TRANSACTION', 'SUPPLY_RETURN', 'DEATH', 'RESPAWN', 'RECOVERY',
  'RECONNECT', 'EVENT_LEDGER', 'READ_MODEL', 'WEB_PROJECTION', 'BROWSER_RENDER', 'TIME_DISPLAY',
  'MAP_TITLE', 'TIMEOUT', 'DEPENDENCY_FAIL_TELEPORT', 'INVARIANT',
]);

export function failure({ layer, lastConfirmedGood = null, expected, actual, transition = null,
  commandId = null, traceId = null, targetIdentity = null, eventCursor = null, pre = null, post = null }) {
  if (!FAILURE_LAYER.includes(layer)) throw new Error('UNKNOWN_FAILURE_LAYER:' + layer);
  return {
    LAST_CONFIRMED_GOOD: lastConfirmedGood,
    EXPECTED: expected,
    ACTUAL: actual,
    FIRST_BROKEN_TRANSITION: transition ?? (lastConfirmedGood ? lastConfirmedGood + ' -> ' + expected : expected),
    FAILURE_LAYER: layer,
    commandId,
    traceId,
    targetIdentity,
    eventCursor,
    PRE: pre,
    POST: post,
  };
}

// Compact snapshot for PRE/POST evidence (no inventory detail, no credentials).
export function snapshot(state) {
  if (!state) return null;
  const { inventory, ...rest } = state;
  return { ...rest, inventoryItems: Array.isArray(inventory) ? inventory.length : undefined };
}

export class ScenarioResult {
  constructor(id, meta = {}) {
    this.id = id;
    this.meta = meta;
    this.status = STATUS.NOT_RUN;
    this.startedAt = Date.now();
    this.endedAt = null;
    this.steps = [];
    this.commands = [];
    this.failure = null;
    this.findings = [];
    this.metrics = {};
    this.evidence = {};
    this.invariants = [];
    this.model = null;
  }

  step(name, ok, detail = null) {
    this.steps.push({ name, ok: Boolean(ok), detail, at: Date.now() });
    return ok;
  }

  finding(code, detail = null) {
    this.findings.push({ code, detail });
  }

  fail(details) {
    if (!this.failure) this.failure = failure(details);
    this.status = STATUS.FAIL;
    return this;
  }

  block(reason, detail = null) {
    this.status = STATUS.BLOCKED;
    this.blockedReason = reason;
    if (detail) this.evidence.blocked = detail;
    return this;
  }

  finish(status = null) {
    this.endedAt = Date.now();
    if (status) this.status = status;
    else if (this.status === STATUS.NOT_RUN) this.status = STATUS.PASS;
    if (this.invariants.some((entry) => entry.status === 'FAIL') && this.status === STATUS.PASS) {
      const failed = this.invariants.filter((entry) => entry.status === 'FAIL');
      this.fail({ layer: 'INVARIANT', lastConfirmedGood: this.steps.filter((step) => step.ok).at(-1)?.name ?? null,
        expected: 'all invariants PASS', actual: failed.map((entry) => entry.id + '=' + entry.value).join(', ') });
    }
    return this;
  }

  toJSON() {
    return { id: this.id, status: this.status, blockedReason: this.blockedReason ?? null, meta: this.meta,
      startedAt: this.startedAt, endedAt: this.endedAt, durationMs: (this.endedAt ?? Date.now()) - this.startedAt,
      steps: this.steps, commands: this.commands, failure: this.failure, findings: this.findings,
      invariants: this.invariants, model: this.model, metrics: this.metrics, evidence: this.evidence };
  }
}

export function percentiles(values = []) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
  if (!sorted.length) return { count: 0, p50: null, p95: null, p99: null, max: null };
  const at = (rank) => sorted[Math.min(sorted.length - 1, Math.ceil((rank / 100) * sorted.length) - 1)];
  return { count: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: sorted.at(-1) };
}

export function replayInput(run) {
  return {
    toolVersion: TOOL_VERSION,
    profile: run.profile,
    testCharacter: run.testCharacter,
    seed: run.seed ?? null,
    scenarios: run.scenarios.map((scenario) => ({ id: scenario.id, meta: scenario.meta,
      actions: scenario.evidence?.actions ?? null, commandIds: scenario.commands.map((entry) => entry.commandId).filter(Boolean) })),
    options: run.replayOptions ?? {},
  };
}

export function buildArtifact(run) {
  const scenarios = run.scenarios.map((scenario) => (scenario.toJSON ? scenario.toJSON() : scenario));
  const failures = scenarios.filter((scenario) => scenario.status === STATUS.FAIL);
  const artifact = {
    TOOL_VERSION,
    SOURCE_SHA: run.sourceSha ?? null,
    TEST_CHARACTER: run.testCharacter ?? null,
    PROFILE: run.profile,
    START_TIME: new Date(run.startedAt).toISOString(),
    END_TIME: new Date(run.endedAt ?? Date.now()).toISOString(),
    EXECUTE: Boolean(run.execute),
    POLICY: run.policy ?? null,
    STATE_COVERAGE: run.coverage ? { total: run.coverage.stateTotal, visited: run.coverage.stateVisited,
      percent: run.coverage.stateCoveragePercent, uncovered: run.coverage.uncoveredStates } : null,
    EDGE_COVERAGE: run.coverage ? { total: run.coverage.edgeTotal, visited: run.coverage.edgeVisited,
      percent: run.coverage.edgeCoveragePercent, uncovered: run.coverage.uncoveredEdges,
      invalid: run.coverage.invalidTransitions } : null,
    SCENARIOS: scenarios,
    INVARIANTS: run.invariantSummary ?? null,
    COMMANDS: run.ledger ?? [],
    FAILURES: failures.map((scenario) => ({ id: scenario.id, failure: scenario.failure })),
    FIRST_BROKEN_TRANSITIONS: failures.map((scenario) => scenario.failure?.FIRST_BROKEN_TRANSITION).filter(Boolean),
    METRICS: run.metrics ?? {},
    FIXTURE: run.fixture ?? null,
    CLEANUP: run.cleanup ?? null,
    REPLAY: replayInput(run),
  };
  artifact.ARTIFACT_SHA256 = createHash('sha256').update(JSON.stringify({ ...artifact, ARTIFACT_SHA256: undefined })).digest('hex');
  return artifact;
}

export function markdownSummary(artifact) {
  const lines = [];
  lines.push('# ' + artifact.TOOL_VERSION + ' — ' + artifact.PROFILE);
  lines.push('');
  lines.push('- Character: ' + JSON.stringify(artifact.TEST_CHARACTER));
  lines.push('- Source: ' + (artifact.SOURCE_SHA ?? 'UNKNOWN') + ' · Execute: ' + artifact.EXECUTE);
  lines.push('- Window: ' + artifact.START_TIME + ' → ' + artifact.END_TIME);
  if (artifact.STATE_COVERAGE)
    lines.push('- Coverage: states ' + artifact.STATE_COVERAGE.visited + '/' + artifact.STATE_COVERAGE.total +
      ', edges ' + artifact.EDGE_COVERAGE.visited + '/' + artifact.EDGE_COVERAGE.total);
  if (artifact.INVARIANTS)
    lines.push('- Invariants: ' + artifact.INVARIANTS.pass + ' pass, ' + artifact.INVARIANTS.fail + ' fail, ' +
      artifact.INVARIANTS.notApplicable + ' N/A');
  lines.push('');
  lines.push('| Scenario | Status | Detail |');
  lines.push('| --- | --- | --- |');
  for (const scenario of artifact.SCENARIOS) {
    const detail = scenario.failure
      ? scenario.failure.FAILURE_LAYER + ': ' + scenario.failure.FIRST_BROKEN_TRANSITION
      : scenario.blockedReason ?? (scenario.findings?.map((entry) => entry.code).join(', ') || '');
    lines.push('| ' + scenario.id + ' | ' + scenario.status + ' | ' + String(detail).replace(/\|/g, '/') + ' |');
  }
  lines.push('');
  lines.push('Artifact sha256: ' + artifact.ARTIFACT_SHA256);
  return lines.join('\n') + '\n';
}
