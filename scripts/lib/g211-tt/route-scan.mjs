// G8L-211 TT: best-effort route reminders (盡力而為的提醒), not a complete inventory or runtime guarantee.
// W-GATE owns table dispatch: an unregistered player command must have no handler (404).
// Source shapes recognized in the request handlers (dashboard.mjs handleDashboardRequest,
// gacha-transaction.mjs handleGachaRequest) - NOT from the command table and NOT from isPlayerCommandRoute (both of those are
// derived from the table, so asking them "is this a command route?" is circular: no row = not a command route = no row needed).
// For every route statement the scan also answers one independent question: does the code behind it reach the Native command
// queue? (a call graph over the file's top-level functions; sinks = the function that builds `INSERT ... persistent_agent_command`
// and the injected `queueOwnershipCommand`; a service object built with a sink in its arguments carries the sink too).
// Pure functions over source text (the tests feed real files and synthetic ones).
import { mutant } from './mutant.mjs';
import { SERVER_SOURCES } from '../../../ops/ro-stack/command-gate.mjs';
import { ITEM_ACTIONS } from '../../../ops/ro-stack/command-table.mjs';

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
// (`url.pathname === '/x'`, `['/a','/b'].includes(url.pathname)`), a prefix (`startsWith('/x/')`) or a variable whose definition
// `const xMatch = url.pathname.match(/re/)` is in the handler. The METHOD comes from the condition, else from the body.
//
// Best-effort recognized shapes (fix3); this list is not exhaustive. See the six TODO witnesses in test-g211-tt-routes.mjs.
//   - every `request.method` use is read: `=== 'X'`, `!== 'X'` (the body rejects the others = X is the accepted method), either quote style or a
//     template literal, the method on the left, `['A','B'].includes(request.method)`, the shared `mutationMethods.has(request.method ?? 'GET')`.
//     Any other use of request.method (`.toLowerCase()`, a variable) is ROUTE_UNPARSED;
//   - POST, PUT, PATCH and DELETE are mutation methods (dashboard.mjs mutationMethods); a statement that names a route and no method at all is
//     an ANY route - it needs a row or a NOT_COMMAND entry like any other (a view, an SSE endpoint and a guard are listed with their reason);
//   - a GET/HEAD/OPTIONS-only statement is a view; one that reaches the Native command queue is ROUTE_UNPARSED (a view must not queue);
//   - a path the scan cannot read (a variable, a template with ${}), when the statement mutates or reaches the queue, is ROUTE_UNPARSED;
//   - a prefix / regex group is read member by member (`members`): inner `/api/...` paths with their own methods, and the alternatives of a
//     regex like (buy|sell). A row for one member never covers the others;
//   - a call that hands (url, request) to another handler module is a DELEGATION: the module is not read, so its name must be registered.
export const MUTATION_METHODS = Object.freeze(['POST', 'PUT', 'PATCH', 'DELETE']);
const READ_METHODS = Object.freeze(['GET', 'HEAD', 'OPTIONS']);
const LITERAL = /(['"`])(\/api\/[^'"`$\\]*)\1/g;

function conditionOf(lines, start) {
  const text = lines.slice(start, start + 12).join('\n');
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

// Every use of `request.method` in a text -> { accepted: Set of method names a test mentions, unknown: a use the scan cannot read, anyMutation: the shared set }
export function methodUses(text) {
  if (mutant('M53')) return { accepted: new Set([...text.matchAll(/request\.method === '(POST|PUT)'/g)].map(match => match[1])), unknown: false, anyMutation: false };
  const accepted = new Set();
  let unknown = false, anyMutation = false;
  for (const match of text.matchAll(/request\.method\b/g)) {
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 48), before = text.slice(Math.max(0, match.index - 120), match.index);
    let found;
    if (mutant('M61') && /^\s*(?:!==|!=)/.test(after)) continue; // M61: a negative method test is not read at all
    const quotes = mutant('M67') ? /^\s*(?:===|!==|==|!=)\s*(')([A-Za-z]+)\1/ : /^\s*(?:===|!==|==|!=)\s*(['"`])([A-Za-z]+)\1/; // M67: single quotes only
    if ((found = quotes.exec(after))) accepted.add(found[2].toUpperCase());
    else if ((found = /(['"`])([A-Za-z]+)\1\s*(?:===|!==|==|!=)\s*$/.exec(before))) accepted.add(found[2].toUpperCase());
    else if (!mutant('M68') && (found = /\[([^[\]]*)\]\s*\.includes\(\s*$/.exec(before))) { // M68: a method list is not read
      const names = [...found[1].matchAll(/(['"`])([A-Za-z]+)\1/g)].map(item => item[2].toUpperCase());
      if (names.length) names.forEach(name => accepted.add(name)); else unknown = true;
    } else if ((found = /\b(\w+)\.has\(\s*$/.exec(before))) {
      if (found[1] === 'mutationMethods') anyMutation = true; else unknown = true;
    } else unknown = true;
  }
  return { accepted, unknown: unknown && !mutant('M63'), anyMutation }; // M63: an unknown use of request.method is silently accepted
}

// -> the methods a statement answers: mutation methods, ['ANY'] (no method test) or [] (a view)
function methodsOf(condition, text) {
  const inCondition = methodUses(condition), whole = methodUses(text);
  const named = inCondition.accepted.size ? inCondition.accepted : whole.accepted;
  const mutation = [...named].filter(name => (mutant('M62') ? ['POST', 'PUT'] : MUTATION_METHODS).includes(name)); // M62: DELETE / PATCH are not mutation methods
  if (mutation.length) return { methods: mutation, unknown: whole.unknown, view: false };
  if (named.size) return { methods: [], unknown: whole.unknown || [...named].some(name => !READ_METHODS.includes(name)), view: true };
  return { methods: ['ANY'], unknown: whole.unknown, view: false };
}

// Alternatives of a simple regex: ^\/api\/t\/(\d+)\/(buy|sell)$ -> ['/api/t/:id/buy', '/api/t/:id/sell']; null when the regex is not that simple
export function expandRegex(source) {
  const body = source.replace(/^\^/, '').replace(/\$$/, '');
  let paths = [''], last = 0, alternatives = false;
  const literal = text => {
    const plain = text.replaceAll('\\/', '/');
    if (/[\\^$.*+?{}|()[\]]/.test(plain)) return null;
    paths = paths.map(path => path + plain);
    return plain;
  };
  for (const group of body.matchAll(/\(([^()]*)\)/g)) {
    if (literal(body.slice(last, group.index)) === null) return null;
    if (/^[\w-]+(?:\|[\w-]+)+$/.test(group[1])) { alternatives = true; paths = group[1].split('|').flatMap(item => paths.map(path => path + item)); } else paths = paths.map(path => `${path}:id`);
    last = group.index + group[0].length;
  }
  return literal(body.slice(last)) === null || !alternatives ? null : paths;
}

// The members of a group: inner /api/ paths with the method the nearest `request.method` test after them names (4 lines), or the group's own
// method(s) when nothing is named. A member whose test is a view (GET/HEAD) is not a command.
function membersOf(route, textLines) {
  if (route.kind === 'regex') return (mutant('M64') ? [] : expandRegex(route.path) ?? []).map(path => ({ method: route.method, path })); // M64: regex alternatives are not expanded
  if (route.kind !== 'prefix' || mutant('M65')) return []; // M65: the inner members of a prefix group are not collected
  const members = new Map();
  textLines.forEach((line, index) => {
    for (const found of line.matchAll(LITERAL)) {
      const path = found[2];
      if (path === route.path || !path.startsWith(route.path)) continue;
      const window = textLines.slice(index, index + 4);
      const test = window.find(item => item.includes('request.method')) ?? '';
      const uses = methodUses(test);
      const names = [...uses.accepted];
      if (names.length && !names.some(name => MUTATION_METHODS.includes(name))) continue; // a view
      const methods = names.length ? names.filter(name => MUTATION_METHODS.includes(name)) : [route.method];
      for (const method of methods) if (method === route.method || route.method === 'ANY') members.set(`${method} ${path}`, { method, path });
    }
  });
  // A literal lookup is a route only when its selected method is tested and invoked.
  // Read the whole map, not the four-line lookahead used for literal if branches.
  const text = textLines.join('\n');
  for (const lookup of text.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*\{([^{}]*)\}\s*\[\s*url\.pathname\s*\]\s*;/g)) {
    const name = lookup[1], after = text.slice(lookup.index + lookup[0].length).split('\n');
    const start = after.findIndex(line => new RegExp(`^\\s*if \\(\\s*${name}\\s*&&`).test(line));
    if (start < 0) continue;
    const condition = conditionOf(after, start);
    const indent = /^ */.exec(after[start])[0].length;
    const dispatch = after.slice(start, blockEnd(after, start, after.length, indent)).join('\n');
    if (!condition || !new RegExp(`\\[\\s*${name}\\s*\\]\\s*\\(`).test(dispatch)) continue;
    const { methods, unknown, view } = methodsOf(condition, dispatch);
    if (unknown || view || methods.includes('ANY')) continue;
    for (const item of lookup[2].matchAll(/(['"`])(\/api\/[^'"`$\\]*)\1\s*:\s*(['"`])\w+\3/g)) {
      const path = item[2];
      if (!path.startsWith(route.path) || path === route.path) continue;
      for (const method of methods) if (method === route.method || route.method === 'ANY') members.set(`${method} ${path}`, { method, path, lookup: true, text: dispatch });
    }
  }
  return [...members.values()];
}

// Paths a condition EXCLUDES (a guard: `!url.pathname.startsWith('/api/')`, `url.pathname !== '/x'`, `![...].includes(url.pathname)`) are not routes.
function negatedPaths(condition) {
  const out = new Set();
  if (mutant('M66')) return out; // M66: a guard's excluded path is taken for a route
  for (const match of condition.matchAll(/!\s*url\.pathname\.startsWith\(\s*(['"`])(\/api\/[^'"`]*)\1\s*\)/g)) out.add(match[2]);
  for (const match of condition.matchAll(/url\.pathname\s*!==?\s*(['"`])(\/api\/[^'"`]*)\1/g)) out.add(match[2]);
  for (const match of condition.matchAll(/(['"`])(\/api\/[^'"`]*)\1\s*!==?\s*url\.pathname/g)) out.add(match[2]);
  for (const match of condition.matchAll(/!\s*\[([^[\]]*)\]\s*\.includes\(\s*url\.pathname\s*\)/g)) for (const item of match[1].matchAll(LITERAL)) out.add(item[2]);
  return out;
}

// Calls in a condition that hand both `url` and `request` over: `await xHandler(url, request, response)`, `carrier.handle(url, request, ...)`.
function delegationsIn(text) {
  const out = [];
  for (const call of text.matchAll(/([A-Za-z_$][\w$.]*)\(/g)) {
    if (['if', 'await', 'typeof', 'function', 'return'].includes(call[1])) continue;
    let depth = 0, end = -1;
    for (let i = call.index + call[0].length - 1; i < text.length; i += 1) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')' && (depth -= 1) === 0) { end = i; break; }
    }
    const args = text.slice(call.index + call[0].length, end < 0 ? text.length : end);
    // Only direct request arguments belong to this call; callbacks are scanned as their own calls below.
    let level = 0, quote = null, directText = '';
    for (let i = 0; i < args.length; i += 1) {
      const char = args[i];
      if (quote) { if (char === '\\') i += 1; else if (char === quote) quote = null; continue; }
      if (['\'', '"', '`'].includes(char)) { quote = char; directText += ' '; continue; }
      if ('([{'.includes(char)) { level += 1; directText += ' '; continue; }
      if (')]}'.includes(char)) { level -= 1; continue; }
      if (level === 0) directText += char;
    }
    const direct = directText.split(',').map(arg => arg.trim());
    if (direct.includes('url') && direct.includes('request')) out.push(call[1]);
  }
  return out;
}

// -> { routes: [{ method, kind:'exact'|'prefix'|'regex', path, line, text, sinks, members }], unparsed: [{ line, why }], delegations: [{ name, line, sinks }] }
export function scanHandler(source, handlerName, graph = reachGraph(source)) {
  const lines = source.split('\n');
  const start = lines.findIndex(line => new RegExp(`^(?:export )?(?:async )?function ${handlerName}\\(`).test(line));
  if (start < 0) throw new Error(`ANCHOR:function ${handlerName}`);
  let stop = start + 1;
  while (stop < lines.length && lines[stop] !== '}') stop += 1;
  const indent = Math.min(...lines.slice(start + 1, stop).filter(line => /^\s*if \(/.test(line)).map(line => /^ */.exec(line)[0].length));
  const handlerText = lines.slice(start, stop).join('\n');
  // variables the handler derives from the path: a readable `url.pathname.match(/re/)`, or anything else built from url.pathname (opaque)
  const regexVars = new Map(), opaqueVars = new Set();
  for (const found of handlerText.matchAll(/^ *(?:const|let) (\w+)\s*=\s*([^;]*?url\.pathname[^;]*);/gm)) {
    const readable = /^url\.pathname\.match\(\s*\/(.+)\/[a-z]*,?\s*\)$/s.exec(found[2].trim());
    if (readable) regexVars.set(found[1], readable[1]); else opaqueVars.add(found[1]);
  }
  const routes = [], unparsed = [], delegations = [];
  for (let i = start + 1; i < stop; i += 1) {
    const isIf = new RegExp(`^ {${indent}}if \\(`).test(lines[i]);
    if (!isIf) {
      // a statement that is not an `if` can still hand the request over (`await handler(url, request, response);`)
      if (new RegExp(`^ {${indent}}(?:return |await )`).test(lines[i])) for (const name of delegationsIn(lines[i])) delegations.push({ name, line: i + 1, sinks: reachedSinks(lines[i], graph) });
      continue;
    }
    const condition = conditionOf(lines, i);
    const end = blockEnd(lines, i, stop, indent);
    const textLines = lines.slice(i, end), text = textLines.join('\n');
    if (condition === null) { if (/url\.pathname|request\.method/.test(text)) unparsed.push({ line: i + 1, why: 'condition not balanced' }); continue; }
    for (const name of delegationsIn(condition)) delegations.push({ name, line: i + 1, sinks: reachedSinks(condition, graph) });
    const negated = negatedPaths(condition);
    const prefixes = [...condition.matchAll(/startsWith\(\s*(['"`])(\/api\/[^'"`]*)\1\s*\)/g)].map(match => match[2]).filter(path => !negated.has(path));
    const exact = [...condition.matchAll(LITERAL)].map(match => match[2]).filter(path => !negated.has(path) && !new RegExp(`startsWith\\(\\s*['"\`]${path.replace(/[/.]/g, '\\$&')}['"\`]\\s*\\)`).test(condition));
    const named = [...new Set(condition.match(/(?<![\w$.])[A-Za-z_$][\w$]*(?![\w$(])/g) ?? [])];
    const regexes = named.filter(name => regexVars.has(name)).map(name => regexVars.get(name));
    const opaque = named.some(name => opaqueVars.has(name));
    const paths = [...exact.map(path => ({ kind: 'exact', path })), ...prefixes.map(path => ({ kind: 'prefix', path })), ...regexes.map(path => ({ kind: 'regex', path }))];
    const { methods, unknown, view } = methodsOf(condition, text);
    const sinks = reachedSinks(text, graph);
    const mentionsPath = /url\.pathname/.test(condition) || opaque;
    if (unknown && (paths.length || mentionsPath)) { unparsed.push({ line: i + 1, why: 'request.method is used in a way the scan does not read' }); continue; }
    if (!paths.length) {
      // a literal mutation test with no route, or a path the scan cannot read on a statement that mutates / reaches the queue
      if (mutationTestIn(condition)) unparsed.push({ line: i + 1, why: 'a POST/PUT/PATCH/DELETE condition that names no route' });
      else if (!mutant('M69') && mentionsPath && (sinks.length || (methods.length && methods[0] !== 'ANY'))) unparsed.push({ line: i + 1, why: 'a path the scan cannot read on a statement that mutates or reaches the Native command queue' });
      continue;
    }
    if (condition.includes('${')) { unparsed.push({ line: i + 1, why: 'a template literal with ${} in the route condition' }); continue; }
    if (view) continue; // a GET/HEAD-only statement is a view: that a view writes nothing is test-g211-view-no-game-write's job, not a command route
    // a prefix that is only the front door of another handler module (`startsWith('/api/social/') && await voiceMessages.handle(url, request, ...)`): the delegation is the classification
    if (paths.every(path => path.kind === 'prefix') && delegationsIn(condition).length && !mutant('M56')) continue;
    for (const method of methods) for (const path of paths) {
      if (method === 'ANY' && mutant('M60')) continue; // M60: a route with no method test is skipped
      const route = { method, ...path, line: i + 1, text, sinks, members: [] };
      route.members = membersOf(route, textLines);
      // a prefix group whose body still looks at the path (endsWith, slice, split, a lookup) but has no member the scan can read: the commands inside
      // are invisible, so "some row under the prefix" would cover them all - refuse instead
      const rest = textLines.slice(1).join('\n').replace(condition, '');
      if (route.kind === 'prefix' && !route.members.length && !mutant('M75') && /url\.pathname\s*(?:\.\s*(?:endsWith|slice|split|replace|substring|substr|match|includes|indexOf|at)\b|\))|\[\s*url\.pathname\s*\]/.test(rest)) {
        unparsed.push({ line: i + 1, why: `the prefix group ${route.path} dispatches on the path in a way the scan does not read (no member found)` });
        continue;
      }
      routes.push(route);
      // Exact routes derived from real lookup dispatches also serve consumers of routes.map(routeKey).
      // Never synthesize these from commandRoutes / the command table.
      for (const member of route.members.filter(member => member.lookup)) routes.push({
        method: member.method, kind: 'exact', path: member.path, line: route.line,
        text: member.text, sinks: reachedSinks(member.text, graph), members: [],
      });
    }
  }
  return { routes, unparsed, delegations };
}
const mutationTestIn = text => MUTATION_METHODS.some(method => methodUses(text).accepted.has(method));

export const routeKey = route => `${route.method} ${route.kind === 'exact' ? '' : `${route.kind}:`}${route.path}`;

// ---------- the comparison with the table ----------
// rows: the command table; notCommand: registers NOT_COMMAND_ROUTES entries { key, why, queues?, owner?, until?, members? }
// A scanned route is: a row (some row of that method whose path it names / its regex matches / has its prefix), or listed in
// notCommand (an explicit decision with a reason), or RED. A notCommand entry that does not reach the queue must not say it does and
// vice versa (queues is MEASURED); an entry for a route that is not in the code (STALE) or that has a row (CONFLICT) is red.
// A GROUP (prefix, or a regex with alternatives) is compared member by member: every member has a row or is named in the entry's `members`.
const concreteOf = path => path.replace(':id', '1');
const methodOk = (routeMethod, rowMethod) => routeMethod === 'ANY' || routeMethod === rowMethod;
export function rowsOfRoute(route, rows) {
  return rows.filter(row => methodOk(route.method, row.method) && (
    route.kind === 'exact' ? row.path === route.path
      : route.kind === 'prefix' ? row.path.startsWith(route.path)
        : new RegExp(route.path).test(concreteOf(row.path))));
}
const memberRow = (member, rows) => rows.some(row => methodOk(member.method, row.method) && row.path === member.path);
// The registered server-source ids (command-gate.mjs SERVER_SOURCES): a `serverSource` outside them covers nothing (W-GATE review m1).
const SERVER_SOURCE_IDS = Object.freeze(SERVER_SOURCES.map(source => source.id));
export function checkRoutes({ routes, unparsed = [], delegations = [], rows, notCommand, delegated = [], serverSources = SERVER_SOURCE_IDS }) {
  const failures = unparsed.map(entry => `ROUTE_UNPARSED:line ${entry.line} ${entry.why}: the scan cannot classify it (extend route-scan.mjs, do not skip)`);
  const keys = new Set(routes.flatMap(route => [routeKey(route), ...route.members.map(member => `${member.method} ${member.path}`)]));
  const listed = new Map(notCommand.map(entry => [entry.key, entry]));
  const checkedEntries = new Set();
  const checkEntry = (route, entry, key) => {
    if (checkedEntries.has(key)) return;
    checkedEntries.add(key);
    if (!String(entry.why ?? '').trim()) failures.push(`NOT_COMMAND_WHY:${key} has no reason`);
    // reviewedSinks covers exactly the measured names of this route, including exact members.
    const reviewed = new Set(entry.reviewedSinks ?? []), unreviewed = route.sinks.filter(sink => !reviewed.has(sink) && !mutant('M74'));
    // serverSource (W-GATE Q6): every write of the route is a server-built one of that SERVER_SOURCES id; the gate binds the route to it
    // and refuses any other action, and createCommandGate refuses an id that is not registered. Only a registered id covers what the route reaches.
    const server = typeof entry.serverSource === 'string' && serverSources.includes(entry.serverSource);
    if (server && !route.sinks.length) failures.push(`NOT_COMMAND_SERVER_SOURCE_STALE:${key} no longer reaches the Native command queue: delete serverSource`);
    if (unreviewed.length && entry.queues !== true && !server && !mutant('M40')) failures.push(`NOT_COMMAND_QUEUES:${key} reaches the Native command queue (${unreviewed.slice(0, 3).join(', ')}) but is not declared queues:true (a command route needs a row; queues:true is a debt with an owner and a deadline; reviewedSinks only covers names a human reviewed)`);
    for (const name of reviewed) if (!route.sinks.includes(name) && !mutant('M57')) failures.push(`NOT_COMMAND_REVIEWED_STALE:${key} lists ${name} but the route does not reach it any more: delete it from reviewedSinks`);
    if (!route.sinks.length && entry.queues === true) failures.push(`STALE_LEGACY:Q ${key} no longer reaches the Native command queue: delete queues:true`);
  };
  const reported = new Set();
  for (const route of routes) {
    const key = routeKey(route);
    if (reported.has(key)) continue;
    reported.add(key);
    const entry = listed.get(key);
    const via = route.sinks.length > 0;
    const sinkText = route.sinks.slice(0, 3).join(', ');
    if (route.members.length && !mutant('M54')) {
      const named = new Set(entry?.members ?? []);
      let allRows = true;
      for (const member of route.members) {
        const hasRow = memberRow(member, rows);
        const memberKey = `${member.method} ${member.path}`, exactEntry = listed.get(memberKey);
        if (hasRow && (named.has(member.path) || exactEntry) && !mutant('M39')) failures.push(`NOT_COMMAND_CONFLICT:${key} member ${member.path} has a table row and is also named as not a command: delete the non-command entry`);
        if (hasRow) continue;
        allRows = false;
        if (exactEntry) {
          const exactRoute = routes.find(candidate => routeKey(candidate) === memberKey);
          checkEntry(exactRoute ?? route, exactEntry, memberKey);
          continue;
        }
        if (named.has(member.path)) continue;
        const where = `(in ${key}, line ${route.line})`;
        if (entry) { if (!mutant('M73')) failures.push(`ROUTE_MEMBER_UNLISTED:${member.method} ${member.path} ${where} is a member of a NOT_COMMAND group but has neither a table row nor a place in the entry's members: decide it (row, or list it with the others)`); }
        else failures.push(via && !mutant('M38')
          ? `ROW_MISSING:${member.method} ${member.path} ${where} reaches the Native command queue (${sinkText}) but has no row in the command table`
          : `ROUTE_UNCLASSIFIED:${member.method} ${member.path} ${where} is in the request handler but is neither a command-table row nor listed in NOT_COMMAND_ROUTES (add a row if it creates a command; else list it with a reason)`);
      }
      if (entry) {
        for (const name of named) if (!route.members.some(member => member.path === name) && !mutant('M72')) failures.push(`ROUTE_MEMBER_STALE:${key} lists ${name} but the code has no such member any more: delete it from members`);
        if (allRows && !mutant('M39')) failures.push(`NOT_COMMAND_CONFLICT:${key} every member has a table row: delete the list entry`);
      }
      if (!entry) continue;
    } else {
      const hasRow = rowsOfRoute(route, rows).length > 0;
      if (hasRow && entry && !mutant('M39')) failures.push(`NOT_COMMAND_CONFLICT:${key} has a table row and is listed as not a command: delete the list entry`);
      if (hasRow) continue;
      if (!entry) {
        failures.push(via && !mutant('M38')
          ? `ROW_MISSING:${key} (dashboard line ${route.line}) reaches the Native command queue (${sinkText}) but has no row in the command table`
          : `ROUTE_UNCLASSIFIED:${key} (line ${route.line}) is in the request handler but is neither a command-table row nor listed in NOT_COMMAND_ROUTES (add a row if it creates a command; else list it with a reason)`);
        continue;
      }
    }
    checkEntry(route, entry, key);
  }
  for (const entry of notCommand) if (!keys.has(entry.key) && !mutant('M41')) failures.push(`NOT_COMMAND_STALE:${entry.key} is not a mutation route of the request handlers any more: delete the list entry`);
  // every row's route is in the program (the other half: a row whose route vanished)
  for (const row of rows) {
    const live = routes.some(route => (route.members.length ? route.members.some(member => memberRow(member, [row])) : rowsOfRoute(route, [row]).length > 0));
    if (!live) failures.push(`ROW_ORPHAN:${row.id} ${row.method} ${row.path} is not a mutation route of the request handlers`);
  }
  // handler modules the request handler hands the request to: their routes are not read here, so the name is pinned
  const known = new Map(delegated.map(entry => [entry.name, entry]));
  const seen = new Set();
  for (const call of delegations) {
    if (seen.has(call.name)) continue;
    seen.add(call.name);
    if (!known.has(call.name) && !mutant('M55')) failures.push(`DELEGATION_UNREGISTERED:${call.name} (line ${call.line}) hands (url, request) to code the route scan does not read: register it in DELEGATED_HANDLERS with a reason (or add the handler to HANDLERS so it is scanned)`);
  }
  for (const entry of delegated) {
    if (!seen.has(entry.name) && !mutant('M70')) failures.push(`DELEGATION_STALE:${entry.name} is registered but the request handler no longer calls it: delete the entry`);
    if (!String(entry.why ?? '').trim()) failures.push(`DELEGATION_WHY:${entry.name} has no reason`);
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
  // queueItemAction now consumes the shared method+route projection. Keep literal support for synthetic scanner cases.
  '/api/item-action': sources => {
    const literal = /allowed = new Set\(\[([^\]]*)\]\)/.exec(sources.dashboard);
    if (literal) return need(new Set(quoted(literal[1])), '/api/item-action');
    const accepted = /(ITEM_ACTIONS|\[[^\]]*\bITEM_ACTIONS[^\]]*\])\.includes\(action\)/.exec(sources.dashboard)?.[1];
    return need(new Set(accepted ? [...ITEM_ACTIONS, ...quoted(accepted)] : []), '/api/item-action');
  },
  // the route itself: `body.action !== 'start' && body.action !== 'stop'` -> 400
  '/api/automation': sources => need(new Set([...routeText(sources, '/api/automation').matchAll(/body\.action !== '(\w+)'/g)].map(match => match[1])), '/api/automation'),
  // the route sends `emotion` to submitEmotion and everything else to submitPublicChat, which accepts only `chat` (normalizePublicChatRequest)
  '/api/social': sources => need(new Set([...[...routeText(sources, '/api/social').matchAll(/body\?\.action === '(\w+)'/g)].map(match => match[1]),
    ...[...sources.chatContract.matchAll(/body\.action !== '(\w+)'/g)].map(match => match[1])]), '/api/social'),
  // The mailMeta validator rejects actions outside this literal list. Not the command table's match.action values.
  '/api/auction/mail/meta': sources => {
    const validator = /\basync mailMeta\(account, body\)\s*\{([\s\S]*?)\n    \},/.exec(sources.auctionService ?? '')?.[1] ?? '';
    return need(new Set(quoted(/!\[([^\]]*)\]\.includes\(body\.action\)/.exec(validator)?.[1] ?? '')), '/api/auction/mail/meta validator');
  },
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
// `serverSource` (W-GATE Q6): one route per registered SERVER_SOURCES id, never a debt or a reviewed read (createCommandGate checks the id too).
export function checkNotCommandRegister(entries, { packageDue, today, serverSources = SERVER_SOURCE_IDS }) {
  const failures = [], seen = new Set(), sources = new Map();
  for (const entry of entries) {
    if (seen.has(entry.key)) failures.push(`NOT_COMMAND_DUP:${entry.key} is listed twice`);
    seen.add(entry.key);
    if (String(entry.why ?? '').trim().length < 10) failures.push(`NOT_COMMAND_WHY:${entry.key} needs a real reason`);
    if (entry.queues === true && (entry.reviewedSinks ?? []).length) failures.push(`NOT_COMMAND_DEBT:${entry.key} a queues:true debt cannot also be reviewed (reviewedSinks says it is only a read)`);
    if (entry.serverSource !== undefined) {
      if (typeof entry.serverSource !== 'string' || !entry.serverSource) failures.push(`NOT_COMMAND_SERVER_SOURCE:${entry.key} serverSource must name a SERVER_SOURCES id`);
      else if (!serverSources.includes(entry.serverSource)) failures.push(`NOT_COMMAND_SERVER_SOURCE_UNKNOWN:${entry.key} ${entry.serverSource} is not a registered SERVER_SOURCES id: register the source or drop serverSource`);
      else if (sources.has(entry.serverSource)) failures.push(`NOT_COMMAND_SERVER_SOURCE:${entry.key} ${entry.serverSource} already covers ${sources.get(entry.serverSource)}: one route per server source`);
      else sources.set(entry.serverSource, entry.key);
      if (entry.queues === true) failures.push(`NOT_COMMAND_SERVER_SOURCE:${entry.key} a server-source route is not a debt: drop queues:true or serverSource`);
      if ((entry.reviewedSinks ?? []).length) failures.push(`NOT_COMMAND_SERVER_SOURCE:${entry.key} a server-source route writes; it cannot also be reviewed as a read`);
    }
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
