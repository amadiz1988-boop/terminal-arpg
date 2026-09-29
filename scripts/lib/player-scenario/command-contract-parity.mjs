// Command contract parity between the Dashboard command builder and the
// canonical Native command contract (conf/persistent_agent_commands.json).
// Read-only, static source analysis. It never dispatches a command.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const DEFAULT_DASHBOARD_PATH = join(ROOT, 'ops', 'ro-stack', 'dashboard.mjs');
export const DEFAULT_NATIVE_CONTRACT_PATH = join(
  process.env.GI_NATIVE_SOURCE_ROOT ?? 'C:\\Users\\Administrator\\source\\ghost-island-rathena',
  'conf', 'persistent_agent_commands.json',
);

export const PARITY = Object.freeze({ PASS: 'PASS', FAIL: 'FAIL', UNKNOWN: 'UNKNOWN', NOT_EXPOSED: 'NOT_EXPOSED' });

export function extractOwnershipActions(source) {
  const match = /const ownershipActions = new Set\(\[([\s\S]*?)\]\);/.exec(source);
  if (!match) return null;
  return new Set([...match[1].matchAll(/'([a-z_]+)'/g)].map((entry) => entry[1]));
}

export function extractFunctionBody(source, name) {
  const start = source.indexOf('async function ' + name + '(');
  if (start < 0) return null;
  const rest = source.slice(start + 1);
  const next = rest.search(/\n(?:async )?function |\nexport /);
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
}

function actionTests(condition) {
  const positive = [];
  const negative = [];
  for (const match of condition.matchAll(/action\s*===\s*'([a-z_]+)'/g)) positive.push({ kind: 'eq', value: match[1] });
  for (const match of condition.matchAll(/action\.startsWith\('([a-z_]+)'\)/g)) positive.push({ kind: 'prefix', value: match[1] });
  for (const match of condition.matchAll(/action\s*!==\s*'([a-z_]+)'/g)) negative.push(match[1]);
  return { positive, negative };
}

export function conditionApplies(condition, action) {
  const { positive, negative } = actionTests(condition);
  if (negative.includes(action)) return false;
  if (positive.length === 0) return true;
  return positive.some((test) => (test.kind === 'eq' ? action === test.value : action.startsWith(test.value)));
}

function braceDelta(line) {
  const stripped = line.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  let delta = 0;
  for (const char of stripped) {
    if (char === '{') delta += 1;
    else if (char === '}') delta -= 1;
  }
  return delta;
}

// Returns { fieldsByLine: [{ fields, conditions }] } for every payloadObject assignment.
export function extractPayloadAssignments(body) {
  const lines = body.split(/\r?\n/);
  const stack = [];
  const assignments = [];
  let depth = 0;
  let pending = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const leadingCloses = /^}+/.exec(trimmed)?.[0].length ?? 0;
    if (leadingCloses) {
      depth -= leadingCloses;
      while (stack.length && stack[stack.length - 1].depth >= depth + 1) stack.pop();
    }
    const startsCondition = /^(?:}\s*)?(?:else\s+)?if\s*\(/.test(trimmed);
    if (startsCondition || pending != null) pending = (pending ?? '') + ' ' + trimmed;
    const active = stack.map((entry) => entry.condition);
    // A brace-less "if (...)\n statement;" guards only the next statement.
    if (pending != null && !startsCondition && !/\{\s*$/.test(trimmed) && /;\s*$/.test(trimmed)) active.push(pending);
    const assign = /payloadObject\.([A-Za-z_]+)\s*=(?!=)/.exec(trimmed);
    if (assign) assignments.push({ fields: [assign[1]], conditions: active, line: index });
    const literal = /payloadObject\s*=\s*(?:taskId > 0 \? )?\{([^}]*)\}?/.exec(trimmed);
    if (literal && !assign) {
      let text = literal[1];
      if (!trimmed.includes('}')) {
        for (let look = index + 1; look < lines.length && !lines[look].includes('}'); look += 1) text += ',' + lines[look];
      }
      const fields = [...text.matchAll(/(?:^|[,{\s])([A-Za-z_]+)\s*(?=[:,]|$)/g)].map((entry) => entry[1]);
      assignments.push({ fields: [...new Set(fields)], conditions: active, line: index });
    }
    const remaining = braceDelta(trimmed) + leadingCloses;
    if (pending != null && /\{\s*$/.test(trimmed)) {
      stack.push({ condition: pending, depth: depth + 1 });
      pending = null;
    } else if (pending != null && /\)\s*$/.test(trimmed) === false && /;\s*$/.test(trimmed)) {
      pending = null; // single-line if without braces
    }
    depth += remaining;
  }
  return assignments;
}

export function dashboardFieldsForAction(assignments, action) {
  const fields = new Set();
  for (const entry of assignments) {
    if (entry.conditions.every((condition) => conditionApplies(condition, action))) {
      for (const field of entry.fields) fields.add(field);
    }
  }
  return fields;
}

export function analyzeParity({ dashboardSource, nativeContract, actions = null }) {
  const explicit = Array.isArray(actions) && actions.length > 0;
  const allowed = extractOwnershipActions(dashboardSource);
  const body = extractFunctionBody(dashboardSource, 'queueOwnershipCommand');
  if (!allowed || !body) {
    return { result: PARITY.UNKNOWN, reason: 'DASHBOARD_COMMAND_BUILDER_NOT_FOUND', actions: [] };
  }
  const assignments = extractPayloadAssignments(body);
  const contractByAction = new Map((nativeContract?.commands ?? []).map((command) => [command.action, command]));
  const targetActions = explicit ? actions : [...contractByAction.keys()].filter((action) => action.startsWith('service_'));
  const rows = targetActions.map((action) => {
    const contract = contractByAction.get(action) ?? null;
    const required = Object.keys(contract?.payload?.required ?? {});
    const optional = Object.keys(contract?.payload?.optional ?? {});
    const dashboardAllowed = allowed.has(action);
    const sent = dashboardAllowed ? [...dashboardFieldsForAction(assignments, action)].sort() : [];
    const missingRequired = dashboardAllowed ? required.filter((field) => !sent.includes(field)) : required;
    const unknownFields = contract?.strictUnknownFields
      ? sent.filter((field) => !required.includes(field) && !optional.includes(field))
      : [];
    const problems = [];
    if (!contract) problems.push('NATIVE_CONTRACT_MISSING');
    else if (!contract.enqueueAdmitted) problems.push('NATIVE_ENQUEUE_NOT_ADMITTED');
    if (!dashboardAllowed) problems.push('DASHBOARD_ACTION_NOT_ALLOWED');
    if (dashboardAllowed && missingRequired.length) problems.push('DASHBOARD_PAYLOAD_MISSING_REQUIRED');
    if (unknownFields.length) problems.push('DASHBOARD_PAYLOAD_UNKNOWN_FIELD');
    // Without an explicit request, an action the Web does not expose is informational.
    const notExposedOnly = !explicit && problems.length === 1 && problems[0] === 'DASHBOARD_ACTION_NOT_ALLOWED';
    return {
      action,
      result: notExposedOnly ? PARITY.NOT_EXPOSED : problems.length ? PARITY.FAIL : PARITY.PASS,
      problems,
      dashboardAllowed,
      nativeAdmitted: Boolean(contract?.enqueueAdmitted),
      required,
      dashboardFields: sent,
      missingRequired,
      unknownFields,
      firstBrokenTransition: problems.length && !notExposedOnly
        ? (problems.includes('NATIVE_CONTRACT_MISSING') || problems.includes('NATIVE_ENQUEUE_NOT_ADMITTED')
          ? 'Command -> Native Receive'
          : 'Controller -> Command')
        : null,
    };
  });
  return {
    result: rows.some((row) => row.result === PARITY.FAIL) ? PARITY.FAIL : PARITY.PASS,
    reason: null,
    actions: rows,
  };
}

export function loadParity({ dashboardPath = DEFAULT_DASHBOARD_PATH, nativeContractPath = DEFAULT_NATIVE_CONTRACT_PATH, actions = null } = {}) {
  let dashboardSource;
  let nativeContract;
  try { dashboardSource = readFileSync(dashboardPath, 'utf8'); }
  catch { return { result: PARITY.UNKNOWN, reason: 'DASHBOARD_SOURCE_UNREADABLE', actions: [] }; }
  try { nativeContract = JSON.parse(readFileSync(nativeContractPath, 'utf8')); }
  catch { return { result: PARITY.UNKNOWN, reason: 'NATIVE_CONTRACT_UNREADABLE', actions: [] }; }
  return { ...analyzeParity({ dashboardSource, nativeContract, actions }), dashboardPath, nativeContractPath };
}
