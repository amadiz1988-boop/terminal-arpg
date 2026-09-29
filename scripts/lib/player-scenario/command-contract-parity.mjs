// Command contract parity between the Dashboard command builder and the
// canonical Native command contract (conf/persistent_agent_commands.json).
// Read-only, static source analysis. It never dispatches a command.
//
// Static analysis limits are reported explicitly: when a payload is produced by
// a helper function, or a branch predicate cannot be resolved, the action is
// INCONCLUSIVE. INCONCLUSIVE is never reported as PASS or FAIL.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const DEFAULT_DASHBOARD_PATH = join(ROOT, 'ops', 'ro-stack', 'dashboard.mjs');
export const DEFAULT_NATIVE_CONTRACT_PATH = join(
  process.env.GI_NATIVE_SOURCE_ROOT ?? 'C:\\Users\\Administrator\\source\\ghost-island-rathena',
  'conf', 'persistent_agent_commands.json',
);

export const PARITY = Object.freeze({
  PASS: 'PASS', FAIL: 'FAIL', UNKNOWN: 'UNKNOWN', NOT_EXPOSED: 'NOT_EXPOSED', INCONCLUSIVE: 'INCONCLUSIVE',
});
const YES = 'YES';
const NO = 'NO';
const MAYBE = 'MAYBE';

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

const ORED_EQUALITY = /^\s*\w+\s*===\s*'[a-z_]+'(\s*\|\|\s*\w+\s*===\s*'[a-z_]+')*\s*$/;

// Resolves simple action predicates: arrow "[...].includes(x)", "x === 'a' || ...",
// function bodies returning the same, and "const S = new Set([...])" used as S.has(action).
export function resolvePredicates(sources = []) {
  const predicates = new Map();
  const sets = new Map();
  const literals = (text) => [...text.matchAll(/'([a-z_]+)'/g)].map((entry) => entry[1]);
  for (const source of sources) {
    for (const match of source.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*\(?(\w+)\)?\s*=>\s*\[([^\]]*)\]\.includes\(\2\)/g))
      predicates.set(match[1], new Set(literals(match[3])));
    for (const match of source.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*\(?(\w+)\)?\s*=>\s*([^;\n]+)/g)) {
      if (!predicates.has(match[1]) && ORED_EQUALITY.test(match[3])) predicates.set(match[1], new Set(literals(match[3])));
    }
    for (const match of source.matchAll(/(?:export\s+)?function\s+(\w+)\s*\((\w+)\)\s*\{\s*return\s+([^;]+);\s*\}/g)) {
      const listed = /^\[([^\]]*)\]\.includes\(\w+\)$/.exec(match[3].trim());
      if (listed) predicates.set(match[1], new Set(literals(listed[1])));
      else if (ORED_EQUALITY.test(match[3])) predicates.set(match[1], new Set(literals(match[3])));
    }
    for (const match of source.matchAll(/const\s+(\w+)\s*=\s*new Set\(\[([\s\S]*?)\]\)/g))
      sets.set(match[1], new Set(literals(match[2])));
  }
  return { predicates, sets };
}

function referencesAction(condition) {
  return /\baction\b/.test(condition);
}

// Evaluates a branch condition for one action: YES, NO or MAYBE.
export function conditionApplies(condition, action, resolved = { predicates: new Map(), sets: new Map() }) {
  if (!referencesAction(condition)) return YES;
  const positive = [];
  const negative = [];
  let unresolved = false;
  for (const match of condition.matchAll(/action\s*===\s*'([a-z_]+)'/g)) positive.push(action === match[1]);
  for (const match of condition.matchAll(/action\.startsWith\('([a-z_]+)'\)/g)) positive.push(action.startsWith(match[1]));
  for (const match of condition.matchAll(/action\s*!==\s*'([a-z_]+)'/g)) negative.push(action === match[1]);
  for (const match of condition.matchAll(/(!?)(\w+)\(action\)/g)) {
    const values = resolved.predicates.get(match[2]);
    if (!values) { unresolved = true; continue; }
    (match[1] ? negative : positive).push(values.has(action));
  }
  for (const match of condition.matchAll(/(!?)(\w+)\.has\(action\)/g)) {
    const values = resolved.sets.get(match[2]);
    if (!values) { unresolved = true; continue; }
    (match[1] ? negative : positive).push(values.has(action));
  }
  if (negative.some(Boolean)) return NO;
  if (positive.length && !positive.some(Boolean)) return unresolved ? MAYBE : NO;
  return unresolved ? MAYBE : YES;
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

// Each assignment carries its guard chain: { condition, excludes[] } per level.
// "excludes" lists earlier conditions of the same if / else-if chain.
export function extractPayloadAssignments(body) {
  const lines = body.split(/\r?\n/);
  const stack = [];
  const assignments = [];
  const lastClosedAtDepth = new Map();
  let depth = 0;
  let pending = null;
  let pendingExcludes = [];
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    const leadingCloses = /^}+/.exec(trimmed)?.[0].length ?? 0;
    if (leadingCloses) {
      depth -= leadingCloses;
      while (stack.length && stack[stack.length - 1].depth >= depth + 1) {
        const closed = stack.pop();
        lastClosedAtDepth.set(closed.depth, closed);
      }
    }
    const elseIf = /^}\s*else\s+if\s*\(/.test(trimmed);
    const elseOnly = /^}\s*else\s*\{\s*$/.test(trimmed);
    const startsCondition = elseIf || /^if\s*\(/.test(trimmed);
    if (startsCondition) {
      const previous = elseIf ? lastClosedAtDepth.get(depth + 1) : null;
      pendingExcludes = previous ? [...previous.excludes, previous.condition] : [];
      pending = trimmed;
    } else if (pending != null) {
      pending += ' ' + trimmed;
    }
    const active = stack.map((entry) => ({ condition: entry.condition, excludes: entry.excludes }));
    // A brace-less "if (...)\n statement;" guards only the next statement.
    if (pending != null && !startsCondition && !/\{\s*$/.test(trimmed) && /;\s*$/.test(trimmed))
      active.push({ condition: pending, excludes: pendingExcludes });
    const assign = /payloadObject\.([A-Za-z_]+)\s*=(?!=)/.exec(trimmed);
    if (assign) assignments.push({ fields: [assign[1]], opaque: false, conditions: active, line: index });
    const whole = /(?:^|[^.\w])payloadObject\s*=(?!=)\s*(.*)$/.exec(trimmed);
    if (whole && !assign) {
      const rhs = whole[1];
      if (/^(?:taskId > 0 \? )?\{/.test(rhs)) {
        let text = rhs;
        if (!rhs.includes('}')) {
          for (let look = index + 1; look < lines.length && !lines[look].includes('}'); look += 1) text += ',' + lines[look];
        }
        const fields = [...text.matchAll(/(?:^|[,{\s])([A-Za-z_]+)\s*(?=[:,}]|$)/g)].map((entry) => entry[1]);
        assignments.push({ fields: [...new Set(fields)], opaque: /\.\.\./.test(text), conditions: active, line: index });
      } else {
        assignments.push({ fields: [], opaque: true, source: rhs.slice(0, 80), conditions: active, line: index });
      }
    }
    if (elseOnly) {
      const previous = lastClosedAtDepth.get(depth + 1);
      stack.push({ condition: 'else', excludes: previous ? [...previous.excludes, previous.condition] : [], depth: depth + 1 });
    } else if (pending != null && /\{\s*$/.test(trimmed)) {
      stack.push({ condition: pending, excludes: pendingExcludes, depth: depth + 1 });
      pending = null;
    } else if (pending != null && /;\s*$/.test(trimmed) && !startsCondition) {
      pending = null;
    }
    depth += braceDelta(trimmed) + leadingCloses;
  }
  return assignments;
}

function guardApplies(guard, action, resolved) {
  let state = guard.condition === 'else' ? YES : conditionApplies(guard.condition, action, resolved);
  if (state === NO) return NO;
  for (const excluded of guard.excludes) {
    if (!referencesAction(excluded)) continue; // non-action guards (server-internal paths) are not the browser path
    const other = conditionApplies(excluded, action, resolved);
    if (other === YES) return NO;
    if (other === MAYBE) state = MAYBE;
  }
  return state;
}

export function dashboardFieldsForAction(assignments, action, resolved = { predicates: new Map(), sets: new Map() }) {
  const fields = new Set();
  const inconclusive = [];
  for (const entry of assignments) {
    const states = entry.conditions.map((guard) => guardApplies(guard, action, resolved));
    if (states.includes(NO)) continue;
    const actionGuarded = entry.conditions.some((guard) => referencesAction(guard.condition));
    if (entry.opaque && !actionGuarded) continue; // e.g. serverResolvedPayload
    if (states.includes(MAYBE)) {
      inconclusive.push('UNRESOLVED_PREDICATE@' + entry.line);
      continue;
    }
    if (entry.opaque) inconclusive.push('HELPER_BUILT_PAYLOAD@' + entry.line + (entry.source ? ':' + entry.source : ''));
    for (const field of entry.fields) fields.add(field);
  }
  return { fields, inconclusive };
}

export function analyzeParity({ dashboardSource, nativeContract, actions = null, moduleSources = [] }) {
  const explicit = Array.isArray(actions) && actions.length > 0;
  const allowed = extractOwnershipActions(dashboardSource);
  const body = extractFunctionBody(dashboardSource, 'queueOwnershipCommand');
  if (!allowed || !body) {
    return { result: PARITY.UNKNOWN, reason: 'DASHBOARD_COMMAND_BUILDER_NOT_FOUND', actions: [] };
  }
  const resolved = resolvePredicates([dashboardSource, ...moduleSources]);
  const assignments = extractPayloadAssignments(body);
  const contractByAction = new Map((nativeContract?.commands ?? []).map((command) => [command.action, command]));
  const targetActions = explicit ? actions : [...contractByAction.keys()].filter((action) => action.startsWith('service_'));
  const rows = targetActions.map((action) => {
    const contract = contractByAction.get(action) ?? null;
    const required = Object.keys(contract?.payload?.required ?? {});
    const optional = Object.keys(contract?.payload?.optional ?? {});
    const dashboardAllowed = allowed.has(action);
    const analysis = dashboardAllowed
      ? dashboardFieldsForAction(assignments, action, resolved)
      : { fields: new Set(), inconclusive: [] };
    const sent = [...analysis.fields].sort();
    const inconclusive = analysis.inconclusive;
    const missingRequired = !dashboardAllowed ? required
      : inconclusive.length ? [] : required.filter((field) => !sent.includes(field));
    const unknownFields = contract?.strictUnknownFields && !inconclusive.length
      ? sent.filter((field) => !required.includes(field) && !optional.includes(field))
      : [];
    const problems = [];
    if (!contract) problems.push('NATIVE_CONTRACT_MISSING');
    else if (!contract.enqueueAdmitted) problems.push('NATIVE_ENQUEUE_NOT_ADMITTED');
    if (!dashboardAllowed) problems.push('DASHBOARD_ACTION_NOT_ALLOWED');
    if (dashboardAllowed && missingRequired.length) problems.push('DASHBOARD_PAYLOAD_MISSING_REQUIRED');
    if (unknownFields.length) problems.push('DASHBOARD_PAYLOAD_UNKNOWN_FIELD');
    const notExposedOnly = !explicit && problems.length === 1 && problems[0] === 'DASHBOARD_ACTION_NOT_ALLOWED';
    const result = notExposedOnly ? PARITY.NOT_EXPOSED
      : problems.length ? PARITY.FAIL
        : inconclusive.length ? PARITY.INCONCLUSIVE : PARITY.PASS;
    return {
      action,
      result,
      problems,
      inconclusive,
      dashboardAllowed,
      nativeAdmitted: Boolean(contract?.enqueueAdmitted),
      required,
      dashboardFields: sent,
      missingRequired,
      unknownFields,
      firstBrokenTransition: result === PARITY.FAIL
        ? (problems.includes('NATIVE_CONTRACT_MISSING') || problems.includes('NATIVE_ENQUEUE_NOT_ADMITTED')
          ? 'Command -> Native Receive'
          : 'Controller -> Command')
        : null,
    };
  });
  const overall = rows.some((row) => row.result === PARITY.FAIL) ? PARITY.FAIL
    : rows.some((row) => row.result === PARITY.INCONCLUSIVE) ? PARITY.INCONCLUSIVE : PARITY.PASS;
  return { result: overall, reason: null, actions: rows };
}

function localImportSources(dashboardPath, source) {
  const out = [];
  for (const match of source.matchAll(/from\s+'(\.{1,2}\/[^']+\.m?js)'/g)) {
    const file = resolve(dirname(dashboardPath), match[1]);
    if (existsSync(file)) {
      try { out.push(readFileSync(file, 'utf8')); } catch {}
    }
  }
  return out;
}

export function loadParity({ dashboardPath = DEFAULT_DASHBOARD_PATH, nativeContractPath = DEFAULT_NATIVE_CONTRACT_PATH, actions = null } = {}) {
  let dashboardSource;
  let nativeContract;
  try { dashboardSource = readFileSync(dashboardPath, 'utf8'); }
  catch { return { result: PARITY.UNKNOWN, reason: 'DASHBOARD_SOURCE_UNREADABLE', actions: [] }; }
  try { nativeContract = JSON.parse(readFileSync(nativeContractPath, 'utf8')); }
  catch { return { result: PARITY.UNKNOWN, reason: 'NATIVE_CONTRACT_UNREADABLE', actions: [] }; }
  const moduleSources = localImportSources(dashboardPath, dashboardSource);
  return { ...analyzeParity({ dashboardSource, nativeContract, actions, moduleSources }), dashboardPath, nativeContractPath };
}
