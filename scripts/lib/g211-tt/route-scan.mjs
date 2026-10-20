// G8L-211 TT: the PROGRAM's own list of POST/PUT routes, read from the request handlers (dashboard.mjs handleDashboardRequest,
// gacha-transaction.mjs handleGachaRequest) - NOT from the command table and NOT from isPlayerCommandRoute (both of those are
// derived from the table, so asking them "is this a command route?" is circular: no row = not a command route = no row needed).
// For every route statement the scan also answers one independent question: does the code behind it reach the Native command
// queue? (a call graph over the file's top-level functions; sinks = the function that builds `INSERT ... persistent_agent_command`
// and the injected `queueOwnershipCommand`; a service object built with a sink in its arguments carries the sink too).
// Pure functions over source text (the tests feed real files and synthetic ones).
import { mutant } from './mutant.mjs';

// Sinks only grow (a new way to enqueue a Native command must be named here, or the scan cannot see routes that use it).
export const SINK_INSERT = /INSERT\s+(?:IGNORE\s+)?INTO\s+persistent_agent_command\b/;
export const INJECTED_SINKS = Object.freeze(['queueOwnershipCommand']);
// The request handlers themselves are the thing being scanned: a function that calls the handler (the SSE loader does) must not
// "reach the queue" just because the handler contains every route.
export const HANDLERS = Object.freeze(['handleDashboardRequest', 'handleGachaRequest']);

const FN_START = /^(?:export )?(?:async )?function (\w+)\(/;
const STATEMENT_START = /^(?:const|let|var) (\w+)\s*=/;

// ---------- the call graph ----------
// -> { fns: Map name -> source, sinkFns: Set of names that reach a sink }
export function reachGraph(source) {
  const lines = source.split('\n');
  const fns = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const match = FN_START.exec(lines[i]);
    if (!match || HANDLERS.includes(match[1])) continue;
    // a one-line function (`function f() { return 1; }`) ends on its own line; otherwise the body ends at the next line that is exactly `}`
    const opens = (lines[i].match(/\{/g) ?? []).length, closes = (lines[i].match(/\}/g) ?? []).length;
    let j = i + 1;
    if (opens > 0 && opens === closes) j = i;
    else while (j < lines.length && lines[j] !== '}') j += 1;
    fns.set(match[1], lines.slice(i, j + 1).join('\n'));
  }
  // `const x = createSomething({ ..., queueOwnershipCommand, ... })` at column 0: x carries the sink to every route that uses it.
  for (let i = 0; i < lines.length; i += 1) {
    const match = STATEMENT_START.exec(lines[i]);
    if (!match || fns.has(match[1])) continue;
    let j = i + 1;
    while (j < lines.length && /^[\s})\]]/.test(lines[j]) && lines[j] !== '') j += 1;
    fns.set(match[1], lines.slice(i, j).join('\n'));
  }
  const names = [...fns.keys()];
  const direct = name => SINK_INSERT.test(fns.get(name)) || INJECTED_SINKS.some(sink => mentions(fns.get(name), sink));
  const edges = new Map(names.map(name => [name, names.filter(other => other !== name && mentions(fns.get(name), other))]));
  const reaching = new Set(names.filter(direct));
  for (let changed = true; changed;) {
    changed = false;
    for (const name of names) if (!reaching.has(name) && edges.get(name).some(other => reaching.has(other))) { reaching.add(name); changed = true; }
  }
  return { fns, sinkFns: reaching };
}
const mentions = (text, name) => new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(text);

// The sink names a block of code uses (empty = it does not reach the queue).
export function reachedSinks(text, graph) {
  if (mutant('M37')) return [];
  const out = [];
  for (const sink of INJECTED_SINKS) if (mentions(text, sink)) out.push(sink);
  if (SINK_INSERT.test(text)) out.push('INSERT persistent_agent_command');
  for (const name of graph.sinkFns) if (mentions(text, name)) out.push(name);
  return [...new Set(out)];
}

// ---------- the route statements of one handler ----------
// A route statement is a top-level `if (` of the handler body (indent 4 in dashboard.mjs, 2 in gacha-transaction.mjs). Its CONDITION (the balanced parentheses) names the route: exact paths
// (`url.pathname === '/x'`, `['/a','/b'].includes(url.pathname)`), a prefix (`startsWith('/x/')`) or a `...Match` variable whose
// definition `const xMatch = url.pathname.match(/re/)` is in the handler. Methods come from the condition, or - for a prefix/regex
// group that dispatches the method inside - from the body.
function conditionOf(lines, start) {
  const text = lines.slice(start, start + 8).join('\n');
  let depth = 0, quote = null;
  for (let i = text.indexOf('('); i < text.length; i += 1) {
    const char = text[i];
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '\'' || char === '"' || char === '`') quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')' && (depth -= 1) === 0) return text.slice(text.indexOf('('), i + 1);
  }
  return null;
}

// The statement ends before the next line at the handler's own indent that starts something new (not the closing } ) ] / else / a comment).
function blockEnd(lines, start, limit, indent) {
  const top = new RegExp(`^ {${indent}}\\S`), continuation = new RegExp(`^ {${indent}}(?:[})\\]]|else\\b|\\/\\/|\\*)`);
  let end = start + 1;
  while (end < limit && !(top.test(lines[end]) && !continuation.test(lines[end]))) end += 1;
  return end;
}

// -> { routes: [{ method, kind:'exact'|'prefix'|'regex', path, line, text, sinks }], unparsed: [{ line, why }] }
export function scanHandler(source, handlerName, graph = reachGraph(source)) {
  const lines = source.split('\n');
  const start = lines.findIndex(line => new RegExp(`^(?:export )?(?:async )?function ${handlerName}\\(`).test(line));
  if (start < 0) throw new Error(`ANCHOR:function ${handlerName}`);
  let stop = start + 1;
  while (stop < lines.length && lines[stop] !== '}') stop += 1;
  const indent = Math.min(...lines.slice(start + 1, stop).filter(line => /^\s*if \(/.test(line)).map(line => /^ */.exec(line)[0].length));
  const regexOf = name => {
    const match = new RegExp(`const ${name}\\s*=\\s*url\\.pathname\\.match\\(\\s*/(.+)/[a-z]*,?\\s*\\)`).exec(lines.slice(start, stop).join('\n'));
    return match ? match[1] : null;
  };
  const routes = [], unparsed = [];
  for (let i = start + 1; i < stop; i += 1) {
    if (!new RegExp(`^ {${indent}}if \\(`).test(lines[i])) continue;
    const condition = conditionOf(lines, i);
    const end = blockEnd(lines, i, stop, indent);
    const text = lines.slice(i, end).join('\n');
    if (condition === null) { if (/request\.method === '(?:POST|PUT)'/.test(text)) unparsed.push({ line: i + 1, why: 'condition not balanced' }); continue; }
    const conditionMethods = [...new Set([...condition.matchAll(/request\.method === '(POST|PUT)'/g)].map(match => match[1]))];
    const exact = [...condition.matchAll(/'(\/api\/[^']*)'/g)].map(match => match[1]).filter(path => !new RegExp(`startsWith\\('${path.replace(/[/.]/g, '\\$&')}'\\)`).test(condition));
    const prefixes = [...condition.matchAll(/startsWith\('(\/api\/[^']*)'\)/g)].map(match => match[1]);
    const regexes = [...new Set([...condition.matchAll(/\b(\w+Match)\b/g)].map(match => regexOf(match[1])).filter(Boolean))];
    const paths = [...exact.map(path => ({ kind: 'exact', path })), ...prefixes.map(path => ({ kind: 'prefix', path })), ...regexes.map(path => ({ kind: 'regex', path }))];
    const methods = conditionMethods.length ? conditionMethods : [...new Set([...text.matchAll(/request\.method === '(POST|PUT)'/g)].map(match => match[1]))];
    if (!methods.length) continue;
    // `if (supportRequestContext && mutationMethods.has(...))`-style statements name no route; a literal method with no route is unparsed.
    if (!paths.length) { if (conditionMethods.length) unparsed.push({ line: i + 1, why: 'a POST/PUT condition that names no route' }); continue; }
    const sinks = reachedSinks(text, graph);
    for (const method of methods) for (const path of paths) routes.push({ method, ...path, line: i + 1, text, sinks });
  }
  return { routes, unparsed };
}

export const routeKey = route => `${route.method} ${route.kind === 'exact' ? '' : `${route.kind}:`}${route.path}`;

// ---------- the comparison with the table ----------
// rows: the command table; notCommand: registers NOT_COMMAND_ROUTES entries { key, why, queues?, owner?, until? }
// A scanned route is: a row (some row of that method whose path it names / its regex matches / has its prefix), or listed in
// notCommand (an explicit decision with a reason), or RED. A notCommand entry that does not reach the queue must not say it does and
// vice versa (queues is MEASURED); an entry for a route that is not in the code (STALE) or that has a row (CONFLICT) is red.
const concreteOf = path => path.replace(':id', '1');
export function rowsOfRoute(route, rows) {
  return rows.filter(row => row.method === route.method && (
    route.kind === 'exact' ? row.path === route.path
      : route.kind === 'prefix' ? row.path.startsWith(route.path)
        : new RegExp(route.path).test(concreteOf(row.path))));
}
export function checkRoutes({ routes, unparsed = [], rows, notCommand }) {
  const failures = unparsed.map(entry => `ROUTE_UNPARSED:line ${entry.line} ${entry.why}: the scan cannot classify it (extend route-scan.mjs, do not skip)`);
  const keys = new Set(routes.map(routeKey));
  const listed = new Map(notCommand.map(entry => [entry.key, entry]));
  const reported = new Set();
  for (const route of routes) {
    const key = routeKey(route);
    if (reported.has(key)) continue;
    reported.add(key);
    const hasRow = rowsOfRoute(route, rows).length > 0, entry = listed.get(key);
    if (hasRow && entry && !mutant('M39')) failures.push(`NOT_COMMAND_CONFLICT:${key} has a table row and is listed as not a command: delete the list entry`);
    if (hasRow) continue;
    if (!entry) {
      failures.push(route.sinks.length && !mutant('M38')
        ? `ROW_MISSING:${key} (dashboard line ${route.line}) reaches the Native command queue (${route.sinks.slice(0, 3).join(', ')}) but has no row in the command table`
        : `ROUTE_UNCLASSIFIED:${key} (line ${route.line}) is in the request handler but is neither a command-table row nor listed in NOT_COMMAND_ROUTES (add a row if it creates a command; else list it with a reason)`);
      continue;
    }
    if (!String(entry.why ?? '').trim()) failures.push(`NOT_COMMAND_WHY:${key} has no reason`);
    const queues = route.sinks.length > 0;
    if (queues && entry.queues !== true && !mutant('M40')) failures.push(`NOT_COMMAND_QUEUES:${key} reaches the Native command queue (${route.sinks.slice(0, 3).join(', ')}) but is not declared queues:true (a command route needs a row; queues:true is a debt with an owner and a deadline)`);
    if (!queues && entry.queues === true) failures.push(`STALE_LEGACY:Q ${key} no longer reaches the Native command queue: delete queues:true`);
  }
  for (const entry of notCommand) if (!keys.has(entry.key) && !mutant('M41')) failures.push(`NOT_COMMAND_STALE:${entry.key} is not a POST/PUT route of the request handlers any more: delete the list entry`);
  // every row's route is in the program (the other half: a row whose route vanished)
  for (const row of rows) {
    const live = routes.some(route => rowsOfRoute(route, [row]).length > 0);
    if (!live) failures.push(`ROW_ORPHAN:${row.id} ${row.method} ${row.path} is not a POST/PUT route of the request handlers`);
  }
  return failures;
}

// ---------- the action values a route accepts ----------
// A route that dispatches on `body.action` accepts a fixed set of values; the rows of that route (their `match.action`) must be exactly that
// set. The values are READ from the code behind the route (never from the table). `read(sources)` -> Set. Only grows: a new multi-row route
// has to say here where its accepted values live, or checkActions reports ROW_MATCH_UNCHECKED.
const quoted = text => [...text.matchAll(/'([A-Za-z_]+)'/g)].map(match => match[1]);
const routeText = (sources, path) => {
  const found = scanHandler(sources.dashboard, 'handleDashboardRequest').routes.find(route => route.kind === 'exact' && route.path === path);
  if (!found) throw new Error(`ANCHOR:route ${path}`);
  return found.text;
};
const need = (set, label) => { if (!set.size) throw new Error(`ANCHOR:${label} accepted values`); return set; };
export const DISCRIMINATOR_SOURCES = Object.freeze({
  // queueItemAction: `allowed = new Set(['use', 'equip', 'unequip', 'card'])`
  '/api/item-action': sources => need(new Set(quoted(/allowed = new Set\(\[([^\]]*)\]\)/.exec(sources.dashboard)?.[1] ?? '')), '/api/item-action'),
  // the route itself: `body.action !== 'start' && body.action !== 'stop'` -> 400
  '/api/automation': sources => need(new Set([...routeText(sources, '/api/automation').matchAll(/body\.action !== '(\w+)'/g)].map(match => match[1])), '/api/automation'),
  // the route sends `emotion` to submitEmotion and everything else to submitPublicChat, which accepts only `chat` (normalizePublicChatRequest)
  '/api/social': sources => need(new Set([...[...routeText(sources, '/api/social').matchAll(/body\?\.action === '(\w+)'/g)].map(match => match[1]),
    ...[...sources.chatContract.matchAll(/body\.action !== '(\w+)'/g)].map(match => match[1])]), '/api/social'),
});
export const discriminatorsOf = (path, sources) => {
  if (mutant('M43')) return new Set();
  const read = DISCRIMINATOR_SOURCES[path];
  if (!read) throw new Error(`ANCHOR:no discriminator source for ${path}`);
  return read(sources);
};

// ---------- the NOT_COMMAND_ROUTES register itself ----------
// Every entry: a unique key, a real reason. `queues:true` entries are debts: an owner pack with a due date, an `until` not before that
// date (a deadline earlier than the pack that can pay the debt is a deadlock) and not in the past. A non-debt carries neither owner nor until.
export function checkNotCommandRegister(entries, { packageDue, today }) {
  const failures = [], seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.key)) failures.push(`NOT_COMMAND_DUP:${entry.key} is listed twice`);
    seen.add(entry.key);
    if (String(entry.why ?? '').trim().length < 10) failures.push(`NOT_COMMAND_WHY:${entry.key} needs a real reason`);
    if (entry.queues !== true) {
      if (entry.owner !== undefined || entry.until !== undefined) failures.push(`NOT_COMMAND_DEBT:${entry.key} is not a debt (no queues:true) but carries an owner or a deadline`);
      continue;
    }
    const due = packageDue[entry.owner]?.due;
    if (!due) { failures.push(`ROW_OWNER_UNKNOWN:${entry.key} owner "${entry.owner}" has no PACKAGE_DUE`); continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.until ?? ''))) { failures.push(`NOT_COMMAND_DEBT:${entry.key} queues:true needs until=YYYY-MM-DD`); continue; }
    if (!mutant('M51') && entry.until < due) failures.push(`ROW_UNTIL_BEFORE_OWNER:${entry.key} until=${entry.until} is before ${entry.owner} due ${due}`);
    if (entry.until < today) failures.push(`LEGACY_EXPIRED:queues:${entry.key.split(' ')[1]} until=${entry.until} today=${today}`);
  }
  return failures;
}
