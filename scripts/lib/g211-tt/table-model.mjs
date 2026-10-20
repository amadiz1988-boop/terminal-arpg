// G8L-211 TT: checks over the TABLE itself (not over a running command): is every row complete, is every legacy reason still true,
// does a wired row still wait in the #276 allowlist, do the route registry (#260) and the table describe the same routes.
import { LEGACY_REASONS } from '../../../ops/ro-stack/command-table.mjs';
import { mutant } from './mutant.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED = ['id', 'method', 'path', 'kind', 'entry', 'stopFarm', 'reasons', 'flow', 'owner', 'status'];
// letter used in the failure line, PLAN §6.2
const LETTER = { 'waits-native': 'W', 'reads-world': 'R', 'not-gated': 'G', 'no-native-result': 'N', 'stop-first-in-web': 'S', 'no-reason-text': 'T', 'not-in-commandRoutes': 'C' };
// Calls that read the world/read model inside a handler (PLAN §6.2 R): the list can only grow.
export const READ_WORLD_CALLS = Object.freeze(['readCharacterControllerStatus', 'loadCanonicalConfig', 'readPublicState']);

// ctx: { cells:Set (StateApply.CELLS names), owners:Set, today:'YYYY-MM-DD' }
export function checkRowComplete(row, examples, ctx) {
  const failures = [];
  const bad = text => failures.push(`ROW_INCOMPLETE:${row.id ?? '?'} ${text}`);
  for (const field of REQUIRED) if (row[field] === undefined || row[field] === null || row[field] === '') bad(`missing ${field}`);
  if (row.id !== undefined && !/^[a-z0-9]+(\.[A-Za-z0-9]+)+$/.test(row.id)) bad(`id "${row.id}" is not domain.action`);
  if (row.method !== undefined && !['POST', 'PUT'].includes(row.method)) bad(`method ${row.method}`);
  if (row.kind !== undefined && !['native', 'web'].includes(row.kind)) bad(`kind ${row.kind}`);
  if (row.flow !== undefined && !/^F\d{3}$/.test(row.flow)) bad(`flow ${row.flow} is not an F number`);
  if (row.owner !== undefined && !ctx.owners.has(row.owner)) bad(`owner ${row.owner} is not a known pack`);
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
    case 'no-native-result': return ctx.actions && row.native ? ctx.actions[row.native]?.resultFrame !== true : null;
    case 'stop-first-in-web': return Boolean(row.stopFarm) && !(ctx.actions?.[row.native]?.stopPrefix === true);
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
  // F numbers: every literal registry entry of a row's path must carry one of that path's row flows
  const reported = new Set();
  for (const entry of literals) {
    const group = rows.filter(row => methodOk(entry.method, row.method) && normal(row.path) === normal(entry.path));
    if (!group.length || group.some(row => row.flow === entry.flow) || reported.has(`${group[0].id}|${entry.flow}`)) continue;
    reported.add(`${group[0].id}|${entry.flow}`);
    failures.push(`ROW_FLOW:${group[0].id} registry (${entry.file ?? '?'}) says ${entry.flow}, rows say ${[...new Set(group.map(row => row.flow))].join('/')}`);
  }
  return failures;
}
