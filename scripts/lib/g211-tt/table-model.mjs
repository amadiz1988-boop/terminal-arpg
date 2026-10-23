// G8L-211 TT: checks over the TABLE itself (not over a running command): is every row complete, is every legacy reason still true,
// does a wired row still wait in the #276 allowlist, do the route registry (#260) and the table describe the same routes.
import { LEGACY_REASONS, nativeActionsOf } from '../../../ops/ro-stack/command-table.mjs';
import { mutant } from './mutant.mjs';
import { checkRowDeadline } from './deadlines.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED = ['id', 'method', 'path', 'kind', 'entry', 'stopFarm', 'reasons', 'flow', 'owner', 'status'];
// letter used in the failure line, PLAN §6.2
const LETTER = { 'waits-native': 'W', 'reads-world': 'R', 'not-gated': 'G', 'no-native-result': 'N', 'stop-first-in-web': 'S', 'no-reason-text': 'T', 'not-in-commandRoutes': 'C' };
// Calls that read the world/read model inside a handler (PLAN §6.2 R): the list can only grow.
export const READ_WORLD_CALLS = Object.freeze(['readCharacterControllerStatus', 'loadCanonicalConfig', 'readPublicState']);

// ctx: { cells:Set (StateApply.CELLS names), owners:Set, today:'YYYY-MM-DD', rules:{ packageDue, reasonOwner } (deadlines.mjs) }
export function checkRowComplete(row, examples, ctx) {
  const failures = [];
  const bad = text => failures.push(`ROW_INCOMPLETE:${row.id ?? '?'} ${text}`);
  for (const field of REQUIRED) if (row[field] === undefined || row[field] === null || row[field] === '') bad(`missing ${field}`);
  if (row.id !== undefined && !/^[a-z0-9]+(\.[A-Za-z0-9]+)+$/.test(row.id)) bad(`id "${row.id}" is not domain.action`);
  if (row.method !== undefined && !['POST', 'PUT'].includes(row.method)) bad(`method ${row.method}`);
  if (row.kind !== undefined && !['native', 'web'].includes(row.kind)) bad(`kind ${row.kind}`);
  if (row.flow !== undefined && !/^F\d{3}$/.test(row.flow)) bad(`flow ${row.flow} is not an F number`);
  if (row.owner !== undefined && !ctx.owners.has(row.owner)) bad(`owner ${row.owner} is not a known pack`);
  // film (control ruling 2): the only value is 'travel'; null = no film. Missing is incomplete, anything else or a web row is ROW_FILM.
  if (row.film === undefined) bad('missing film');
  else if (!mutant('M34') && row.film !== null && row.film !== 'travel') failures.push(`ROW_FILM:${row.id} film "${row.film}" is not travel or null: the film has ONE start signal (command.stage==='travel')`);
  else if (row.film === 'travel' && row.kind !== 'native') failures.push(`ROW_FILM:${row.id} a web row has no Native result frame to carry stage travel`);
  // filmFollow (ruling 1): 'phase' = after the command is terminal Native announces the later journey in a PHASE/arv delta carrying the same
  // marker (stage travel, dest.by player). Only a travel-film row of a native command can have one; absent = null.
  if (row.filmFollow !== undefined && row.filmFollow !== null && (!mutant('M46')) && (row.filmFollow !== 'phase' || row.film !== 'travel' || row.kind !== 'native'))
    failures.push(`ROW_FILMFOLLOW:${row.id} filmFollow "${row.filmFollow}" must be phase, on a native row that has film travel`);
  if (!(row.reasons === 'auto' || Array.isArray(row.reasons))) bad('reasons must be "auto" or a list');
  if (row.kind === 'native' && row.status === 'wired' && !row.native) bad('a wired native row needs its Native action');
  for (const cell of row.cells ?? []) if (!ctx.cells.has(cell)) bad(`unknown cell ${cell}`);
  if (row.status === 'wired') {
    if (row.entry?.gate !== true) bad('a wired row must enter through the gate (entry.gate)');
    if (row.legacy !== undefined || row.until !== undefined) bad('a wired row carries legacy/until');
  } else if (row.status === 'legacy') {
    if (!DATE.test(String(row.until ?? ''))) bad('legacy needs until=YYYY-MM-DD');
    else if (row.until < ctx.today) failures.push(`LEGACY_EXPIRED:${row.id} until=${row.until} today=${ctx.today}`);
    if (!Array.isArray(row.legacy)) bad('legacy needs a reason list');
    else {
      for (const reason of row.legacy) if (!LEGACY_REASONS.includes(reason)) bad(`legacy reason "${reason}" is not one of the fixed set`);
      if (!row.legacy.length) failures.push(`STALE_LEGACY:- ${row.id} no reason left: the row must become wired`);
    }
  } else if (row.status !== undefined) bad(`status ${row.status}`);
  if (ctx.rules) failures.push(...checkRowDeadline(row, ctx.rules));
  if (!mutant('M20')) {
    if ((examples?.valid ?? []).length < 1) bad('needs at least 1 valid example');
    if ((examples?.invalid ?? []).length < 2) bad('needs at least 2 invalid examples');
  }
  return failures;
}

// The measured truth of one legacy reason: true (still so), false (no longer so = stale), null (not measurable yet).
// ctx: { allowlist: entries|null (#276 not in main), routeBlock(path, method) -> source|null, commandRoutes:Set,
//        isPlayerCommandRoute(path, method), actions: object|null (pinned command-actions.json, TT-N) }
export function legacyEvidence(row, reason, ctx) {
  switch (reason) {
    case 'waits-native':
      return ctx.allowlist ? ctx.allowlist.some(entry => String(entry.site).includes(`route[${row.path}]`)) : null;
    case 'reads-world': {
      const block = ctx.routeBlock(row.path, row.method);
      return block === null || block === undefined ? null : READ_WORLD_CALLS.some(call => block.includes(call));
    }
    case 'not-gated': return row.entry?.gate !== true;
    // fix3 (sol F4): a family row (native is a list) has the evidence only when EVERY action of the family has it
    case 'no-native-result': { const names = nativeActionsOf(row); return ctx.actions && names.length ? (mutant('M58') ? names.every(name => ctx.actions[name]?.resultFrame !== true) : names.some(name => ctx.actions[name]?.resultFrame !== true)) : null; }
    case 'stop-first-in-web': { const names = nativeActionsOf(row); return Boolean(row.stopFarm) && !(names.length > 0 && names.every(name => ctx.actions?.[name]?.stopPrefix === true)); }
    case 'not-in-commandRoutes': {
      const concrete = row.path.replace(':id', '1');
      const caught = ctx.isPlayerCommandRoute(concrete, row.method);
      return !caught || (!ctx.commandRoutes.has(row.path) && /^\/api\/quest-runtime\//.test(row.path));
    }
    default: return null; // no-reason-text: needs the expanded reason list (pending the pinned command-actions.json)
  }
}
export function checkLegacyEvidence(row, ctx) {
  if (mutant('M22') || row.status !== 'legacy') return [];
  const failures = [];
  for (const reason of row.legacy ?? []) {
    if (legacyEvidence(row, reason, ctx) === false) failures.push(`STALE_LEGACY:${LETTER[reason] ?? reason} ${row.id}`);
  }
  return failures;
}

// A wired row cannot still be waiting for Native: its route must not have a route[] line in the #276 allowlist.
export function checkWiredNotInAllowlist(rows, allowlist) {
  if (!allowlist || mutant('M23')) return [];
  return rows.filter(row => row.status === 'wired' && allowlist.some(entry => String(entry.site).includes(`route[${row.path}]`)))
    .map(row => `RATCHET_WIRED_IN_ALLOWLIST:${row.id} ${row.path} is wired but still in handler-native-wait-allowlist.json`);
}

// The route registry (P-GUARD flow-registry.json, #260) against the table. null = the registry is not in main yet: disabled.
// Registry route keys are "<METHOD|ANY> <path>" where path is a literal ("/api/x", ":param" for a variable segment) or
// "re:<regex source>"; the table normalises its own ":id" the same way. A literal entry names ONE route; a regex entry covers the
// rows whose concrete path it matches (the generic ownership route).
const concrete = path => path.replace(':id', '1').replace(':param', '1');
const normal = path => path.replace(':id', ':param');
const parseKey = key => { const split = key.indexOf(' '); return { method: key.slice(0, split), path: key.slice(split + 1) }; };
// P-GUARD cuts long keys: a cut-off regex cannot be compiled and then matches nothing.
const safeRegex = source => { try { return new RegExp(source); } catch { return { test: () => false }; } };
const methodOk = (entryMethod, rowMethod) => entryMethod === 'ANY' || entryMethod === rowMethod;
export function checkRegistry(rows, registry, { isPlayerCommandRoute }) {
  if (!registry) return null;
  const failures = [];
  const routes = registry.entries.filter(entry => entry.kind === 'route').map(entry => ({ ...entry, ...parseKey(entry.key) }));
  const literals = routes.filter(entry => !entry.path.startsWith('re:'));
  const regexes = routes.filter(entry => entry.path.startsWith('re:')).map(entry => ({ ...entry, test: safeRegex(entry.path.slice(3)) }));
  // table -> registry: every row's route is in the registry
  for (const row of rows) {
    const hit = literals.some(entry => methodOk(entry.method, row.method) && normal(entry.path) === normal(row.path)) ||
      regexes.some(entry => methodOk(entry.method, row.method) && entry.test.test(concrete(row.path)));
    if (!hit) failures.push(`ROW_ORPHAN:${row.id} ${row.method} ${row.path} is not a route in the flow registry`);
  }
  // registry -> table: every player command route of the registry has a row
  for (const entry of literals) {
    if (!['ANY', 'POST'].includes(entry.method) || !isPlayerCommandRoute(concrete(entry.path), 'POST')) continue;
    if (!rows.some(row => normal(row.path) === normal(entry.path))) failures.push(`ROW_MISSING:${entry.method} ${entry.path} is a player command route with no row in the command table`);
  }
  // F numbers. The registry holds ONE F per route ("the main one"); the table is where the per-action F lives. A row's own F is
  // `flow`; when it is not the F the registry route carries, the row says which one the registry holds in `registryFlow`, and that
  // must be what every registry entry of the route (literal or regex) carries. UNTRIAGED never matches.
  const flowIds = Array.isArray(registry.flows) ? new Set(registry.flows.map(flow => flow.id)) : null;
  for (const row of rows) {
    if (flowIds && !flowIds.has(row.flow)) failures.push(`ROW_FLOW_UNKNOWN:${row.id} ${row.flow} is not a flow of the registry`);
    const sameRoute = rows.filter(other => other.method === row.method && normal(other.path) === normal(row.path));
    if (!mutant('M32') && row.registryFlow !== undefined && (row.registryFlow === row.flow || sameRoute.length < 2))
      failures.push(`ROW_REGISTRYFLOW_STRAY:${row.id} registryFlow ${row.registryFlow} ${row.registryFlow === row.flow ? 'equals the row flow' : 'on a route no other row shares'}: remove it`);
  }
  const reported = new Set();
  const compare = (entry, group) => {
    if (!group.length || group.some(row => (row.registryFlow ?? row.flow) === entry.flow) || reported.has(`${group[0].id}|${entry.flow}`)) return;
    reported.add(`${group[0].id}|${entry.flow}`);
    failures.push(`ROW_FLOW:${group[0].id} registry (${entry.file ?? '?'}) says ${entry.flow}, rows say ${[...new Set(group.map(row => row.registryFlow ?? row.flow))].join('/')}`);
  };
  if (mutant('M31')) return failures;
  for (const entry of literals) compare(entry, rows.filter(row => methodOk(entry.method, row.method) && normal(row.path) === normal(entry.path)));
  // a row whose own F is not on any entry of its route (and says nothing) is wrong too: group by what the entries of the route carry
  for (const row of rows) {
    const entries = [...literals.filter(entry => methodOk(entry.method, row.method) && normal(entry.path) === normal(row.path)),
      ...regexes.filter(entry => methodOk(entry.method, row.method) && entry.test.test(concrete(row.path)))];
    if (entries.length && !entries.some(entry => entry.flow === (row.registryFlow ?? row.flow)))
      failures.push(`ROW_FLOW:${row.id} registry says ${[...new Set(entries.map(entry => entry.flow))].join('/')}, the row says ${row.registryFlow ?? row.flow}${row.registryFlow ? ' (registryFlow)' : ' (add registryFlow if its own F differs)'}`);
  }
  return failures;
}

// ---------- Native action names and the action values of a route (review M1 b) ----------
// The Native side of a row. `contract` = the pinned Native registry (docs/g211/native-contract/persistent_agent_commands.json, Native's own
// "add ONE entry to commands[]" list): a browser-reachable action must be enqueue-admitted there.
export function contractActions(file) {
  return new Set((file?.commands ?? []).filter(command => command.enqueueAdmitted === true).map(command => command.action));
}
export function checkNativeNames(rows, { actions, ownershipPath }) {
  const failures = [];
  for (const row of rows) {
    if (row.kind === 'web') continue;
    const names = nativeActionsOf(row);
    if (!names.length) {
      // a dead route (RETIRE deletes it) has no stable Native action; anything else must name one
      if (row.owner !== 'RETIRE') failures.push(`ROW_NATIVE_UNKNOWN:${row.id} a native row names no Native action`);
      continue;
    }
    for (const name of names) {
      if (!mutant('M42') && !actions.has(name)) failures.push(`ROW_NATIVE_UNKNOWN:${row.id} native action "${name}" is not an enqueue-admitted command of the pinned Native registry`);
    }
    // the generic ownership route forwards `action` to Native as it is: the row's match and its Native action are the same word
    if (ownershipPath && row.path === ownershipPath && row.match?.action !== undefined && !(names.length === 1 && names[0] === row.match.action))
      failures.push(`ROW_NATIVE_MISMATCH:${row.id} the generic ownership route sends action "${row.match.action}" but the row says Native action ${names.join('/')}`);
  }
  return failures;
}

// ownershipActions: what the generic route accepts (dashboard.mjs: ownershipActions). discriminators: Map route path -> Set of the `action`
// values the code behind a route accepts (route-scan.mjs discriminatorsOf). Both directions: a row's match.action must be accepted, and
// every accepted value must have a row.
export function checkActions(rows, { ownershipPath, ownershipActions, discriminators }) {
  const failures = [];
  const dedicated = new Map();
  for (const row of rows) {
    const action = row.match?.action;
    if (action === undefined) continue;
    if (row.path === ownershipPath) {
      if (!mutant('M44') && !ownershipActions.has(action)) failures.push(`ROW_ACTION_UNKNOWN:${row.id} action "${action}" is not accepted by the generic ownership route (ownershipActions)`);
      continue;
    }
    const key = `${row.method} ${row.path}`;
    dedicated.set(key, [...(dedicated.get(key) ?? []), row]);
  }
  for (const [key, group] of dedicated) {
    const accepted = discriminators.get(key.split(' ')[1]);
    if (!accepted) { if (group.length > 1) failures.push(`ROW_MATCH_UNCHECKED:${key} has ${group.length} rows told apart by action but no source for the values the route accepts (route-scan.mjs DISCRIMINATOR_SOURCES)`); continue; }
    for (const row of group) if (!mutant('M44') && !accepted.has(row.match.action)) failures.push(`ROW_ACTION_UNKNOWN:${row.id} action "${row.match.action}" is not accepted by ${key} (it accepts ${[...accepted].join(', ')})`);
    for (const value of accepted) if (!mutant('M45') && !group.some(row => row.match.action === value)) failures.push(`ROW_ACTION_UNCOVERED:${key} accepts "${value}" but no row carries it`);
  }
  return failures;
}
