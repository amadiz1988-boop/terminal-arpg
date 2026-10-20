// G8L-211 TT-W fix2 (review M1): "program -> table". The table's own route sets (commandRoutes / isPlayerCommandRoute) are derived FROM the
// table, so they cannot tell that a route is missing from it. This file reads the request handlers themselves:
//   (1) every POST/PUT route of handleDashboardRequest / handleGachaRequest is a table row or an explicit NOT_COMMAND_ROUTES entry
//       (a route that reaches the Native command queue and has neither is ROW_MISSING);
//   (2) every row's Native action name exists in the pinned Native contract (persistent_agent_commands.json) and is enqueue-admitted;
//   (3) every row of the generic ownership route carries an action the route really accepts, and every row of a route that dispatches on
//       `action` (item-action, social, automation) matches the values that route's code accepts, both ways.
// Part 1 first runs the checks on small synthetic sources (a good one and bad ones), then on the real files.
// Best-effort reminder (盡力而為的提醒), not a complete route inventory or a runtime gate.
// These tests cover only the listed source shapes; six known misses below remain TODO until W-GATE.
// W-GATE must dispatch player commands through command-table: an unregistered command has no handler (404).
// Prefixes: ROW_MISSING: ROUTE_UNCLASSIFIED: ROUTE_UNPARSED: ROUTE_MEMBER_* DELEGATION_* ROW_ORPHAN: NOT_COMMAND_* STALE_LEGACY:Q ROW_NATIVE_* ROW_ACTION_* ROW_MATCH_UNCHECKED:
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMAND_TABLE, PACKAGE_DUE, commandRoutes, nativeActionsOf, ownershipActionsFrom } from '../ops/ro-stack/command-table.mjs';
import { NOT_COMMAND_ROUTES, DELEGATED_HANDLERS } from './g211-tt/registers.mjs';
import { reachGraph, scanHandler, checkRoutes, routeKey, discriminatorsOf, DISCRIMINATOR_SOURCES, checkNotCommandRegister, HANDLERS } from './lib/g211-tt/route-scan.mjs';
import { checkNativeNames, checkActions, contractActions } from './lib/g211-tt/table-model.mjs';
import { readRepo } from './lib/g211-tt/dashboard-slice.mjs';
import { today } from './lib/g211-tt/base-ref.mjs';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { GACHA_ACTIONS } from '../ops/ro-stack/gacha-transaction.mjs';
import { createWorldTreeServer } from '../ops/ro-stack/dashboard/world-tree/server.mjs';

const lines = failures => failures.join('\n');
const has = (failures, prefix) => failures.some(line => line.startsWith(prefix));

// ---------- synthetic handler: the scan on a source whose answers we know ----------
const MINI = `
function buildAgentCommandInsertSql(commandId) {
  return \`INSERT IGNORE INTO persistent_agent_command (command_id) VALUES ('\${commandId}')\`;
}
async function queueThing(account) {
  return sql(buildAgentCommandInsertSql(account.id));
}
async function readThing() { return sql('SELECT 1'); }
const carrier = createCarrier({ sql, queueOwnershipCommand });
async function handleDashboardRequest(request, response) {
    const ownMatch = url.pathname.match(
      /^\\/api\\/x\\/(\\d+)\\/y$/,
    );
    if (url.pathname === '/api/a' && request.method === 'POST') {
      return json(response, 202, await queueThing(account));
    }
    if (url.pathname === '/api/b' && request.method === 'POST') return json(response, 200, await readThing());
    if (
      ['/api/c1', '/api/c2'].includes(url.pathname) &&
      request.method === 'PUT'
    ) {
      return carrier.go();
    }
    if (url.pathname === '/api/d' && request.method === 'GET') return json(response, 200, 1);
    if (ownMatch && request.method === 'POST') {
      return json(response, 202, await queueThing(account));
    }
    if (url.pathname.startsWith('/api/g/')) {
      if (url.pathname === '/api/g/list' && request.method === 'GET') return json(response, 200, 1);
      if (url.pathname === '/api/g/save' && request.method === 'POST') return json(response, 200, await readThing());
    }
    return json(response, 404, {});
}
`;
const row = (id, method, path, extra = {}) => ({ id, method, path, native: 'use_item', ...extra });
const MINI_ROWS = [row('a.cmd', 'POST', '/api/a'), row('c1.cmd', 'PUT', '/api/c1'), row('c2.cmd', 'PUT', '/api/c2'), row('own.cmd', 'POST', '/api/x/:id/y')];
const MINI_NOT = [{ key: 'POST /api/b', why: 'a read-only helper' }, { key: 'POST prefix:/api/g/', why: 'group, no queue', members: ['/api/g/save'] }];
const mini = () => scanHandler(MINI, 'handleDashboardRequest');

test('盡力而為的提醒 scan: reads the routes of a handler from the code - exact, list, regex variable, prefix group; GET is not a route; the queue is reached through calls and carriers', () => {
  const { routes, unparsed } = mini();
  assert.deepEqual(unparsed, []);
  assert.deepEqual(routes.map(routeKey), ['POST /api/a', 'POST /api/b', 'PUT /api/c1', 'PUT /api/c2', 'POST regex:^\\/api\\/x\\/(\\d+)\\/y$', 'POST prefix:/api/g/']);
  const reached = Object.fromEntries(routes.map(route => [routeKey(route), route.sinks.length > 0]));
  assert.deepEqual(reached, { 'POST /api/a': true, 'POST /api/b': false, 'PUT /api/c1': true, 'PUT /api/c2': true, 'POST regex:^\\/api\\/x\\/(\\d+)\\/y$': true, 'POST prefix:/api/g/': false });
  assert.ok(reachGraph(MINI).sinkFns.has('queueThing') && reachGraph(MINI).sinkFns.has('carrier') && !reachGraph(MINI).sinkFns.has('readThing'));
});

test('盡力而為的提醒 M1: each route recognized by the scan is a row or an explicit NOT_COMMAND entry - the good sample is green', () => {
  const { routes, unparsed } = mini();
  assert.deepEqual(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT }), []);
});

test('盡力而為的提醒 M1: a new route that reaches the Native command queue and has no row is ROW_MISSING (the review sample E3: POST /api/skill-boost)', () => {
  const source = MINI.replace("    return json(response, 404, {});", "    if (url.pathname === '/api/skill-boost' && request.method === 'POST') return json(response, 202, await queueThing(account));\n    return json(response, 404, {});");
  const { routes, unparsed } = scanHandler(source, 'handleDashboardRequest');
  const failures = checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT });
  assert.ok(failures.some(line => line.startsWith('ROW_MISSING:POST /api/skill-boost')), lines(failures));
  // ... even when somebody registers the route in the flow registry and adds it to commandRoutes by hand: the scan does not ask them
  assert.equal(failures.length, 1, lines(failures));
});

test('盡力而為的提醒 M1: a new route that does not reach the queue is still ROUTE_UNCLASSIFIED until somebody decides (row or NOT_COMMAND with a reason)', () => {
  const source = MINI.replace("    return json(response, 404, {});", "    if (url.pathname === '/api/hello' && request.method === 'POST') return json(response, 200, await readThing());\n    return json(response, 404, {});");
  const { routes, unparsed } = scanHandler(source, 'handleDashboardRequest');
  const failures = checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT });
  assert.ok(has(failures, 'ROUTE_UNCLASSIFIED:POST /api/hello'), lines(failures));
  assert.deepEqual(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/hello', why: 'greeting' }] }), []);
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/hello', why: ' ' }] }), 'NOT_COMMAND_WHY:POST /api/hello'));
});

test('盡力而為的提醒 M1: a route behind a regex variable, a list, a prefix group or a PUT is found as well (not only literal POST paths)', () => {
  for (const [name, rows, want] of [
    ['regex', MINI_ROWS.filter(entry => entry.id !== 'own.cmd'), 'ROW_MISSING:POST regex:^\\/api\\/x\\/(\\d+)\\/y$'],
    ['list', MINI_ROWS.filter(entry => entry.id !== 'c2.cmd'), 'ROW_MISSING:PUT /api/c2'],
    ['PUT', MINI_ROWS.map(entry => (entry.id === 'c1.cmd' ? { ...entry, method: 'POST' } : entry)), 'ROW_MISSING:PUT /api/c1'],
  ]) {
    const { routes, unparsed } = mini();
    const failures = checkRoutes({ routes, unparsed, rows, notCommand: MINI_NOT });
    assert.ok(has(failures, want), `${name}: ${lines(failures)}`);
  }
  const { routes } = mini();
  // a prefix group is checked member by member (fix3 F2): the member that nobody classified is named, not the group
  assert.ok(has(checkRoutes({ routes, rows: MINI_ROWS, notCommand: MINI_NOT.filter(entry => !entry.key.includes('prefix')) }), 'ROUTE_UNCLASSIFIED:POST /api/g/save'));
});

test('盡力而為的提醒 M1: NOT_COMMAND is not a way out for a command route - it must say queues:true (a debt), and queues:true must be true', () => {
  const { routes, unparsed } = mini();
  const hide = { key: 'POST /api/a', why: 'not a command, honest' };
  const rows = MINI_ROWS.filter(entry => entry.id !== 'a.cmd');
  assert.ok(has(checkRoutes({ routes, unparsed, rows, notCommand: [...MINI_NOT, hide] }), 'NOT_COMMAND_QUEUES:POST /api/a'));
  assert.deepEqual(checkRoutes({ routes, unparsed, rows, notCommand: [...MINI_NOT, { ...hide, queues: true }] }), []);
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [{ ...MINI_NOT[0], queues: true }, MINI_NOT[1]] }), 'STALE_LEGACY:Q POST /api/b'));
});

test('盡力而為的提醒 M1: a stale NOT_COMMAND entry, an entry that also has a row, a row without a route, an unreadable condition - each is red', () => {
  const { routes, unparsed } = mini();
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/gone', why: 'x' }] }), 'NOT_COMMAND_STALE:POST /api/gone'));
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/a', why: 'x', queues: true }] }), 'NOT_COMMAND_CONFLICT:POST /api/a'));
  assert.ok(has(checkRoutes({ routes, unparsed, rows: [...MINI_ROWS, row('lost.cmd', 'POST', '/api/lost')], notCommand: MINI_NOT }), 'ROW_ORPHAN:lost.cmd'));
  const odd = scanHandler(MINI.replace("    return json(response, 404, {});", "    if (flag && request.method === 'POST') {\n      return 1;\n    }\n    return json(response, 404, {});"), 'handleDashboardRequest');
  assert.ok(has(checkRoutes({ routes: odd.routes, unparsed: odd.unparsed, rows: MINI_ROWS, notCommand: MINI_NOT }), 'ROUTE_UNPARSED:'));
});

test('盡力而為的提醒 M1: the scan follows the handler indent - gacha-transaction.mjs uses 2 spaces, dashboard.mjs 4', () => {
  const gacha = scanHandler(readRepo('ops/ro-stack/gacha-transaction.mjs'), 'handleGachaRequest');
  assert.deepEqual(gacha.routes.map(routeKey), ['POST /api/gacha/draw', 'POST /api/gacha/redeem']);
  assert.ok(gacha.routes.every(route => route.sinks.length > 0), 'the gacha routes reach the queue through the injected queueOwnershipCommand');
});

// ---------- best-effort reminders for the listed fix3 source shapes ----------
// Every sample below is a route a developer could write tomorrow. Each one reaches the Native command queue (queueThing) or not, and has
// NO row and NO NOT_COMMAND entry: the check must be red, with the prefix that names the problem. The first fix2 scan saw only
// `request.method === 'POST'|'PUT'` with single quotes in the same statement and skipped everything else without a sound.
const NO_DELEGATIONS = [];
const withRoute = snippet => MINI.replace('    return json(response, 404, {});', `${snippet}\n    return json(response, 404, {});`);
const scanOf = source => scanHandler(source, 'handleDashboardRequest');
const checkSource = (source, { rows = MINI_ROWS, notCommand = MINI_NOT, delegated = NO_DELEGATIONS } = {}) => {
  const { routes, unparsed, delegations } = scanOf(source);
  return checkRoutes({ routes, unparsed, delegations, rows, notCommand, delegated });
};
const Q = 'await queueThing(account)';
const FORMS = [
  ['`!== \'POST\'` in the body (the admin agent route is written like this)', `    if (url.pathname === '/api/n1') {\n      if (request.method !== 'POST') return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`, 'ROW_MISSING:POST /api/n1'],
  ['`!== "PUT"` with double quotes', `    if (url.pathname === '/api/n1') {\n      if (request.method !== "PUT") return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`, 'ROW_MISSING:PUT /api/n1'],
  ['`=== "POST"` with double quotes in the condition', `    if (url.pathname === "/api/n1" && request.method === "POST") return json(response, 202, ${Q});`, 'ROW_MISSING:POST /api/n1'],
  ['a template literal for the path and the method', 'RAW:    if (url.pathname === `/api/n1` && request.method === `POST`) return json(response, 202, await queueThing(account));', 'ROW_MISSING:POST /api/n1'],
  ['the method on the left (`\'POST\' === request.method`)', `    if (url.pathname === '/api/n1' && 'POST' === request.method) return json(response, 202, ${Q});`, 'ROW_MISSING:POST /api/n1'],
  ['a method list (`[\'POST\', \'PUT\'].includes(request.method)`)', `    if (url.pathname === '/api/n1' && ['POST', 'PUT'].includes(request.method)) return json(response, 202, ${Q});`, 'ROW_MISSING:PUT /api/n1'],
  ['DELETE', `    if (url.pathname === '/api/n1' && request.method === 'DELETE') return json(response, 202, ${Q});`, 'ROW_MISSING:DELETE /api/n1'],
  ['PATCH written as `!==`', `    if (url.pathname === '/api/n1') {\n      if (request.method !== 'PATCH') return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`, 'ROW_MISSING:PATCH /api/n1'],
  ['no method test at all (ANY) - the route queues', `    if (url.pathname === '/api/n1') return json(response, 202, ${Q});`, 'ROW_MISSING:ANY /api/n1'],
  ['no method test at all (ANY) - the route queues nothing', "    if (url.pathname === '/api/n1') return json(response, 200, await readThing());", 'ROUTE_UNCLASSIFIED:ANY /api/n1'],
  ['the shared mutation-method set (`mutationMethods.has(request.method ?? \'GET\')`)', `    if (url.pathname === '/api/n1' && mutationMethods.has(request.method ?? 'GET')) return json(response, 202, ${Q});`, 'ROW_MISSING:ANY /api/n1'],
  ['a regex variable with `!==` in the body', `RAW:    const n1Match = url.pathname.match(/^\\/api\\/n1\\/(\\d+)$/);\n    if (n1Match) {\n      if (request.method !== 'POST') return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`, 'ROW_MISSING:POST regex:'],
  ['a prefix group with `!==` in the body', `    if (url.pathname.startsWith('/api/n1/')) {\n      if (request.method !== 'POST') return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`, 'ROW_MISSING:POST prefix:/api/n1/'],
];
test('盡力而為的提醒: the listed mutation-route forms are found - !==, double quotes, a template, the method on the left, a list, DELETE/PATCH, no method test (ANY)', () => {
  assert.deepEqual(checkSource(MINI), [], 'the good sample stays green');
  for (const [name, snippet, want] of FORMS) {
    const source = withRoute(snippet.startsWith('RAW:') ? snippet.slice(4) : snippet);
    const failures = checkSource(source);
    assert.ok(has(failures, want), `${name}: expected ${want}\n${lines(failures)}`);
    assert.equal(failures.filter(line => line.startsWith('ROW_MISSING:') || line.startsWith('ROUTE_UNCLASSIFIED:')).length >= 1, true, name);
  }
});
test('盡力而為的提醒: a method list is one route per method (POST and PUT), each needs its own row', () => {
  const failures = checkSource(withRoute(`    if (url.pathname === '/api/n1' && ['POST', 'PUT'].includes(request.method)) return json(response, 202, ${Q});`));
  assert.ok(has(failures, 'ROW_MISSING:POST /api/n1') && has(failures, 'ROW_MISSING:PUT /api/n1'), lines(failures));
  const rows = [...MINI_ROWS, row('n1.post', 'POST', '/api/n1'), row('n1.put', 'PUT', '/api/n1')];
  assert.deepEqual(checkSource(withRoute(`    if (url.pathname === '/api/n1' && ['POST', 'PUT'].includes(request.method)) return json(response, 202, ${Q});`), { rows }), []);
});
test('盡力而為的提醒: each listed form is green once the route has a row (or a NOT_COMMAND entry with a reason) - the red is the missing decision, not the syntax', () => {
  for (const [name, snippet, want] of FORMS.filter(([, , want]) => /^ROW_MISSING:\w+ \/api\/n1$/.test(want))) {
    const source = withRoute(snippet.startsWith('RAW:') ? snippet.slice(4) : snippet);
    const methods = scanOf(source).routes.filter(route => route.path === '/api/n1').map(route => route.method); // one row per method the form answers
    const rows = [...MINI_ROWS, ...methods.map(method => row(`n1.${method}`, method, '/api/n1'))];
    assert.deepEqual(checkSource(source, { rows }), [], name);
  }
  const anyRoute = withRoute(`    if (url.pathname === '/api/n1') return json(response, 202, ${Q});`);
  assert.deepEqual(checkSource(anyRoute, { rows: [...MINI_ROWS, row('n1.cmd', 'POST', '/api/n1')] }), [], 'a row of any mutation method answers an ANY route');
  assert.deepEqual(checkSource(anyRoute, { notCommand: [...MINI_NOT, { key: 'ANY /api/n1', why: 'a debt nobody gave a row yet', queues: true }] }), []);
});
test('盡力而為的提醒: the listed unreadable shapes report ROUTE_UNPARSED (a path in a variable, an unknown use of request.method)', () => {
  const unreadable = [
    ['a path held in a variable', `    if (url.pathname === NEW_ROUTE_PATH) {\n      if (request.method !== 'POST') return json(response, 405, {});\n      return json(response, 202, ${Q});\n    }`],
    ['a startsWith on a variable', `    if (url.pathname.startsWith(SOME_PREFIX)) return json(response, 202, ${Q});`],
    ['request.method used in an expression the scan does not know', `    if (url.pathname === '/api/n1' && request.method.toLowerCase() === 'post') return json(response, 202, ${Q});`],
  ];
  for (const [name, snippet] of unreadable) assert.ok(has(checkSource(withRoute(snippet)), 'ROUTE_UNPARSED:'), `${name}\n${lines(checkSource(withRoute(snippet)))}`);
  assert.deepEqual(checkSource(withRoute("    if (url.pathname === '/api/n1' && request.method === 'GET') return json(response, 200, await readThing());")), [], 'a plain GET that reads is not a mutation route');
});

// ---------- fix3 F2: prefix and regex groups are checked member by member ----------
const MARKET = `    if (url.pathname.startsWith('/api/m/')) {
      if (url.pathname === '/api/m/buy' && request.method === 'POST') return json(response, 202, ${Q});
      if (url.pathname === '/api/m/sell' && request.method === 'POST') return json(response, 202, ${Q});
      if (url.pathname === '/api/m/list' && request.method === 'GET') return json(response, 200, await readThing());
    }`;
const TRADE = String.raw`    const tradeMatch = url.pathname.match(/^\/api\/t\/(\d+)\/(buy|sell)$/);
    if (tradeMatch) {
      if (request.method !== 'POST') return json(response, 405, {});
      return json(response, 202, await queueThing(account));
    }`;
test('盡力而為的提醒 F2 members: a prefix group is read member by member - the GET member is not a command, the POST members are', () => {
  const group = scanOf(withRoute(MARKET)).routes.find(route => route.kind === 'prefix' && route.path === '/api/m/');
  assert.deepEqual(group.members.map(member => `${member.method} ${member.path}`).sort(), ['POST /api/m/buy', 'POST /api/m/sell']);
});
test('盡力而為的提醒 F2 members: one row for /api/m/buy does not cover /api/m/sell (the first scan said "some row under the prefix = the group is done")', () => {
  const rows = [...MINI_ROWS, row('m.buy', 'POST', '/api/m/buy')];
  const failures = checkSource(withRoute(MARKET), { rows });
  assert.ok(has(failures, 'ROW_MISSING:POST /api/m/sell'), lines(failures));
  assert.ok(!failures.some(line => line.includes('/api/m/buy')), 'the covered member is not reported');
  assert.deepEqual(checkSource(withRoute(MARKET), { rows: [...rows, row('m.sell', 'POST', '/api/m/sell')] }), []);
  // ... a row elsewhere under the prefix that is not a member covers nothing either
  assert.ok(has(checkSource(withRoute(MARKET), { rows: [...MINI_ROWS, row('m.other', 'POST', '/api/m/other')] }), 'ROW_MISSING:POST /api/m/buy'));
});
test('盡力而為的提醒 F2 members: a group entry in NOT_COMMAND lists the members it declares; a member it does not list is ROUTE_MEMBER_UNLISTED, one it lists that the code lost is ROUTE_MEMBER_STALE', () => {
  const entry = members => ({ key: 'POST prefix:/api/m/', why: 'market group; a debt until the gate has rows', queues: true, members });
  const notCommand = members => [...MINI_NOT, entry(members)];
  assert.deepEqual(checkSource(withRoute(MARKET), { notCommand: notCommand(['/api/m/buy', '/api/m/sell']) }), []);
  assert.ok(has(checkSource(withRoute(MARKET), { notCommand: notCommand(['/api/m/buy']) }), 'ROUTE_MEMBER_UNLISTED:POST /api/m/sell'));
  assert.ok(has(checkSource(withRoute(MARKET), { notCommand: notCommand(['/api/m/buy', '/api/m/sell', '/api/m/gone']) }), 'ROUTE_MEMBER_STALE:POST prefix:/api/m/ lists /api/m/gone'));
  // a member that has a row must not also be listed
  assert.ok(has(checkSource(withRoute(MARKET), { rows: [...MINI_ROWS, row('m.buy', 'POST', '/api/m/buy')], notCommand: notCommand(['/api/m/buy', '/api/m/sell']) }), 'NOT_COMMAND_CONFLICT:'));
  // the group is measured as a whole: it queues, so the entry has to say queues:true
  assert.ok(has(checkSource(withRoute(MARKET), { notCommand: [...MINI_NOT, { key: 'POST prefix:/api/m/', why: 'market group', members: ['/api/m/buy', '/api/m/sell'] }] }), 'NOT_COMMAND_QUEUES:POST prefix:/api/m/'));
});
test('盡力而為的提醒 F2 members: a regex group with alternatives (buy|sell) is expanded - the row for buy does not cover sell', () => {
  const group = scanOf(withRoute(TRADE)).routes.find(route => route.kind === 'regex' && route.path.includes('buy|sell'));
  assert.deepEqual(group.members.map(member => `${member.method} ${member.path}`).sort(), ['POST /api/t/:id/buy', 'POST /api/t/:id/sell']);
  const rows = [...MINI_ROWS, row('t.buy', 'POST', '/api/t/:id/buy')];
  const failures = checkSource(withRoute(TRADE), { rows });
  assert.ok(has(failures, 'ROW_MISSING:POST /api/t/:id/sell'), lines(failures));
  assert.deepEqual(checkSource(withRoute(TRADE), { rows: [...rows, row('t.sell', 'POST', '/api/t/:id/sell')] }), []);
  // a third alternative appears in the regex: red until it has a row
  const wider = withRoute(TRADE.replace('(buy|sell)', '(buy|sell|swap)'));
  assert.ok(has(checkSource(wider, { rows: [...rows, row('t.sell', 'POST', '/api/t/:id/sell')] }), 'ROW_MISSING:POST /api/t/:id/swap'));
});
test('盡力而為的提醒 F2 members: a member whose method sits on a later line (the auction map shape) is still found, and an inner GET/HEAD is not a member', () => {
  const auction = `    if (url.pathname.startsWith('/api/a/')) {
      if (url.pathname === '/api/a/summary' && request.method === 'GET') return json(response, 200, await readThing());
      if (url.pathname.startsWith('/api/a/assets/') && ['GET', 'HEAD'].includes(request.method)) return json(response, 200, await readThing());
      const method = { '/api/a/watch': 'watch', '/api/a/mail': 'mail' }[url.pathname];
      if (method && request.method === 'POST') return json(response, 200, ${Q});
      throw new HttpError(404, 'nope');
    }`;
  const group = scanOf(withRoute(auction)).routes.find(route => route.path === '/api/a/');
  assert.deepEqual(group.members.map(member => `${member.method} ${member.path}`).sort(), ['POST /api/a/mail', 'POST /api/a/watch']);
});
test('盡力而為的提醒 F2 members: a prefix group that dispatches on the path in a way the scan cannot read (endsWith, slice, a lookup) is ROUTE_UNPARSED - never "one row under the prefix = done"', () => {
  const shapes = [
    `    if (url.pathname.startsWith('/api/q/') && request.method === 'POST') {\n      if (url.pathname.endsWith('/buy')) return json(response, 202, ${Q});\n      return json(response, 202, ${Q});\n    }`,
    `    if (url.pathname.startsWith('/api/q/') && request.method === 'POST') {\n      const action = url.pathname.slice('/api/q/'.length);\n      return json(response, 202, ${Q});\n    }`,
  ];
  for (const snippet of shapes) assert.ok(has(checkSource(withRoute(snippet), { rows: [...MINI_ROWS, row('q.buy', 'POST', '/api/q/buy')] }), 'ROUTE_UNPARSED:'), snippet);
  // a group whose members are readable, or a plain guard that never looks at the path again, is not affected
  assert.deepEqual(checkSource(withRoute("    if (url.pathname.startsWith('/api/z/') && !allowed(request)) return json(response, 403, {});"), { notCommand: [...MINI_NOT, { key: 'ANY prefix:/api/z/', why: 'a guard that refuses before dispatch' }] }), []);
});
test('盡力而為的提醒 F2 members: a group with no readable member (a guard, a regex without alternatives) is one member - the group itself - checked as before', () => {
  const guard = scanOf(withRoute("    if (url.pathname.startsWith('/api/z/') && !allowed(request)) return json(response, 403, {});")).routes.find(route => route.path === '/api/z/');
  assert.deepEqual(guard.members, []);
  assert.equal(guard.method, 'ANY');
});

// ---------- fix3: ANY views that the call graph reaches the queue through a name that is only a read ----------
// The call graph is mention-based, so a view that reads `carrier.stats()` "reaches the queue" through the carrier object. A human may review
// the measured sink names of ONE entry (reviewedSinks); the review covers exactly those names - a new sink name in the route is red again.
test('盡力而為的提醒 reviewedSinks: a NOT_COMMAND entry whose measured sinks are all reviewed is not a debt; a sink nobody reviewed, a stale review, a debt that is also "reviewed" are red', () => {
  const view = withRoute("    if (url.pathname === '/api/n1') return json(response, 200, carrier.stats());");
  const entry = extra => ({ key: 'ANY /api/n1', why: 'a diagnostic view; it only reads carrier statistics', ...extra });
  const check = extra => checkSource(view, { notCommand: [...MINI_NOT, entry(extra)] });
  assert.ok(has(check({}), 'NOT_COMMAND_QUEUES:ANY /api/n1'), 'unreviewed: the measured sink makes it a queue route');
  assert.deepEqual(check({ reviewedSinks: ['carrier'] }), []);
  const two = withRoute("    if (url.pathname === '/api/n1') return json(response, 200, [carrier.stats(), await queueThing(account)]);");
  const failures = checkSource(two, { notCommand: [...MINI_NOT, entry({ reviewedSinks: ['carrier'] })] });
  assert.ok(has(failures, 'NOT_COMMAND_QUEUES:ANY /api/n1') && failures.some(line => line.includes('queueThing')), lines(failures));
  assert.ok(has(checkSource(view, { notCommand: [...MINI_NOT, entry({ reviewedSinks: ['carrier', 'queueThing'] })] }), 'NOT_COMMAND_REVIEWED_STALE:ANY /api/n1 lists queueThing'));
  const rules = { packageDue: PACKAGE_DUE, today: '2026-10-20' };
  assert.ok(has(checkNotCommandRegister([entry({ queues: true, owner: 'W-GATE', until: '2026-11-06', reviewedSinks: ['carrier'] })], rules), 'NOT_COMMAND_DEBT:ANY /api/n1'), 'a debt is not reviewed');
});

// ---------- fix3: a new delegation to another handler module ----------
// `if (await xHandler(url, request, response)) return;` hands the request to code the scan does not read. The names are pinned in
// DELEGATED_HANDLERS (registers.mjs): a new one is red until somebody registers it with a reason; a registered one the handler no
// longer calls is stale.
const DELEGATION = '    if (await handleNewRoutes(url, request, response)) return;';
test('盡力而為的提醒 delegation: a new call that hands (url, request) to another module is DELEGATION_UNREGISTERED until it is registered; a registered one that is gone is DELEGATION_STALE', () => {
  const source = withRoute(DELEGATION);
  assert.deepEqual(scanOf(source).delegations.map(entry => entry.name), ['handleNewRoutes']);
  assert.ok(has(checkSource(source), 'DELEGATION_UNREGISTERED:handleNewRoutes'));
  const known = { name: 'handleNewRoutes', why: 'the routes of the new module (not scanned)' };
  assert.deepEqual(checkSource(source, { delegated: [known] }), []);
  assert.ok(has(checkSource(MINI, { delegated: [known] }), 'DELEGATION_STALE:handleNewRoutes'));
  assert.ok(has(checkSource(source, { delegated: [{ name: 'handleNewRoutes', why: ' ' }] }), 'DELEGATION_WHY:handleNewRoutes'));
  // the shapes: a method on a service object, an `await`-less call
  assert.deepEqual(scanOf(withRoute('    if (carrier.handle(url, request, response)) return;')).delegations.map(entry => entry.name), ['carrier.handle']);
  // a guard that only reads the path is not a delegation
  assert.deepEqual(scanOf(withRoute('    if (petRouteDisabled(url.pathname)) return json(response, 403, {});')).delegations, []);
});

test('delegation: a permit callback still exposes its real handler, not the wrapper or diagnostic string', () => {
  const known = { name: 'handleNewRoutes', why: 'the routes of the new module (not scanned)' };
  const wrap = name => withRoute(`    if (await withLegacyHandlerNativeWaitPermit('site', '(url,request,response) @try', '${name}', () => ${name}(url, request, response))) return;`);
  assert.deepEqual(scanOf(wrap(known.name)).delegations.map(entry => entry.name), [known.name]);
  assert.deepEqual(checkSource(wrap(known.name), { delegated: [known] }), []);
  assert.ok(has(checkSource(wrap('handleUnknownRoutes'), { delegated: [known] }), 'DELEGATION_UNREGISTERED:handleUnknownRoutes'));
});

// ---------- fix4: known misses, not a request to extend the static scanner ----------
// These assertions preserve the review's missed source shapes. TODO is explicit (not a silent skip).
// W-GATE 上線後轉綠: replace checkSource with the REAL table-dispatch entry, assert 404 and 0 queue/writes
// for each unregistered command, then remove TODO. Fixing the scan alone does not close this obligation.
const GATE_TODO = 'W-GATE 上線後轉綠：真表格分派入口須回 404、0 派送／0 寫入，再移除 TODO';
test('W-GATE TODO A1-negative-get: method !== GET still accepts an unregistered POST', { todo: GATE_TODO }, () => {
  const failures = checkSource(withRoute(`    if (url.pathname === '/api/review-feed' && request.method !== 'GET') return json(response, 202, ${Q});`));
  assert.ok(failures.length > 0, 'known miss: a negative GET test hides an unregistered command');
});
test('W-GATE TODO A2-mixed-prefix: a covered literal must not hide an endsWith member', { todo: GATE_TODO }, () => {
  const source = withRoute(`    if (url.pathname.startsWith('/api/m/') && request.method === 'POST') {
      if (url.pathname === '/api/m/buy') return json(response, 202, ${Q});
      if (url.pathname.endsWith('/review-feed')) return json(response, 202, ${Q});
    }`);
  const failures = checkSource(source, { rows: [...MINI_ROWS, row('m.buy', 'POST', '/api/m/buy')] });
  assert.ok(failures.length > 0, 'known miss: a literal covers an unreadable sibling');
});
test('W-GATE TODO C1-noncapturing-regex: a covered enroll member must not hide review-feed', { todo: GATE_TODO }, () => {
  const source = withRoute(String.raw`    const reviewMatch = url.pathname.match(/^\/api\/eden\/(?:enroll|review-feed)$/);
    if (reviewMatch && request.method === 'POST') return json(response, 202, await queueThing(account));`);
  const failures = checkSource(source, { rows: [...MINI_ROWS, row('eden.enroll', 'POST', '/api/eden/enroll')] });
  assert.ok(failures.length > 0, 'known miss: noncapturing alternatives are not enumerated');
});
test('W-GATE TODO C2-assigned-delegation: assigning the handler result must not hide unregistered dispatch', { todo: GATE_TODO }, () => {
  const source = withRoute('    const reviewHandled = await handleReviewRoutes(url, request, response);\n    if (reviewHandled) return;');
  assert.ok(has(checkSource(source), 'DELEGATION_UNREGISTERED:handleReviewRoutes'), 'known miss: assigned delegation is not read');
});
test('W-GATE TODO D1-reviewed-carrier-write: reviewing stats does not authorize dispatch on the same carrier', { todo: GATE_TODO }, () => {
  const source = withRoute("    if (url.pathname === '/api/health') {\n      await carrier.dispatch({ accountId: 3, charId: 7 });\n      return json(response, 200, carrier.stats());\n    }");
  const failures = checkSource(source, { notCommand: [...MINI_NOT, { key: 'ANY /api/health', why: 'diagnostic statistics only', reviewedSinks: ['carrier'] }] });
  assert.ok(has(failures, 'NOT_COMMAND_QUEUES:ANY /api/health'), 'known miss: a reviewed object name exempts a new write method');
});
test('W-GATE TODO E1-prefix-get-lookahead: a later GET condition must not hide a POST member', { todo: GATE_TODO }, () => {
  const source = withRoute(`    if (url.pathname.startsWith('/api/eden/') && request.method === 'POST') {
      if (url.pathname === '/api/eden/enroll') return json(response, 202, ${Q});
      if (url.pathname === '/api/eden/review-feed') return json(response, 202, ${Q});
      if (url.pathname === '/api/eden/list' && request.method === 'GET') return json(response, 200, {});
    }`);
  const failures = checkSource(source, { rows: [...MINI_ROWS, row('eden.enroll', 'POST', '/api/eden/enroll')] });
  assert.ok(failures.length > 0, 'known miss: sibling GET lookahead hides the unregistered POST');
});

// ---------- the real handlers ----------
const dashboardSource = readRepo('ops/ro-stack/dashboard.mjs'), gachaSource = readRepo('ops/ro-stack/gacha-transaction.mjs');
const sources = { dashboard: dashboardSource, chatContract: readRepo('ops/ro-stack/dashboard/public-chat-contract.mjs') };
const scanned = () => {
  const dashboard = scanHandler(dashboardSource, 'handleDashboardRequest'), gacha = scanHandler(gachaSource, 'handleGachaRequest');
  return { routes: [...dashboard.routes, ...gacha.routes], unparsed: [...dashboard.unparsed, ...gacha.unparsed], delegations: [...dashboard.delegations, ...gacha.delegations] };
};

test('盡力而為的提醒 M1 (real code): the scan sees the routes it must - anchors, so a scan that silently finds nothing cannot pass', () => {
  const { routes, unparsed } = scanned();
  assert.deepEqual(unparsed, []);
  const keys = new Set(routes.map(routeKey));
  assert.ok(routes.length >= 25, `ANCHOR: ${routes.length} routes`); // a floor only against "the scan found nothing"; a legal retirement (RETIRE) must not turn it red
  for (const key of ['POST /api/item-action', 'POST /api/automation', 'POST /api/status-point', 'POST /api/skill-point', 'PUT /api/config', 'POST /api/gacha/draw',
    'POST regex:^\\/api\\/ro\\/agents\\/(\\d+)\\/ownership\\/commands$', 'POST /api/social', 'POST /api/preferences']) assert.ok(keys.has(key), `ANCHOR: ${key}`);
  const queue = routes.filter(route => route.sinks.length).length;
  assert.ok(queue >= 10 && queue < routes.length, `ANCHOR: ${queue} of ${routes.length} routes reach the queue`);
  assert.ok(routes.find(route => routeKey(route) === 'POST /api/status-point').sinks.length, 'a route that only calls a service object built with queueOwnershipCommand still counts');
  assert.ok(!routes.find(route => routeKey(route) === 'POST /api/preferences').sinks.length);
});

test('盡力而為的提醒 M1 (real code): each recognized route of the request handlers is a table row or a NOT_COMMAND_ROUTES entry; every entry and row is still real', () => {
  const { routes, unparsed, delegations } = scanned();
  const failures = checkRoutes({ routes, unparsed, delegations, rows: COMMAND_TABLE, notCommand: NOT_COMMAND_ROUTES, delegated: DELEGATED_HANDLERS });
  assert.deepEqual(failures, [], lines(failures));
});

test('盡力而為的提醒 fix3 (real code): the routes the first scan could not see are seen - the admin agent routes (a negative method test in the body, two commands in one regex), method-less routes (ANY), the delegations', () => {
  const { routes, delegations } = scanned();
  const agent = routes.find(route => route.kind === 'regex' && route.path.includes('agent') && route.path.includes('autonomy|farm'));
  assert.ok(agent, 'ANCHOR: the admin agent route (dashboard.mjs adminCharacterAgentMatch)');
  assert.equal(agent.method, 'POST');
  assert.deepEqual(agent.members.map(member => member.path).sort(), ['/api/admin/characters/:id/agent/autonomy', '/api/admin/characters/:id/agent/farm']);
  assert.ok(agent.sinks.length > 0, 'runAdminAgentAction reaches the Native command queue (claim / farm)');
  assert.ok(routes.some(route => route.method === 'ANY' && route.kind === 'exact'), 'ANCHOR: a route with no method test is an ANY route, not a skipped one');
  assert.ok(delegations.length >= 5, `ANCHOR: ${delegations.length} delegations to other handler modules`);
});
test('盡力而為的提醒 fix3 (real code): every pinned delegation has a reason and (when it says scanned) names a handler this scan really reads', () => {
  for (const entry of DELEGATED_HANDLERS) {
    assert.ok(String(entry.why ?? '').trim().length >= 10, `DELEGATION_WHY:${entry.name} needs a real reason`);
    if (entry.scanned) assert.ok(HANDLERS.includes(entry.scanned), `DELEGATION_SCANNED:${entry.name} says it is scanned as ${entry.scanned}, but route-scan.mjs HANDLERS does not read it`);
  }
  assert.equal(new Set(DELEGATED_HANDLERS.map(entry => entry.name)).size, DELEGATED_HANDLERS.length, 'a delegation is listed once');
});

test('NOT_COMMAND register (synthetic): a reason is required; a debt (queues:true) needs an owner pack and a deadline not before it and not past; a non-debt carries neither', () => {
  const rules = { packageDue: PACKAGE_DUE, today: '2026-10-20' };
  const debt = { key: 'POST /api/x', why: 'a command route nobody gave a row yet', queues: true, owner: 'W-GATE', until: '2026-11-06' };
  assert.deepEqual(checkNotCommandRegister([debt, { key: 'POST /api/y', why: 'display preferences only' }], rules), []);
  const bad = entries => checkNotCommandRegister(entries, rules);
  assert.ok(has(bad([{ ...debt, why: ' ' }]), 'NOT_COMMAND_WHY:POST /api/x'));
  assert.ok(has(bad([debt, debt]), 'NOT_COMMAND_DUP:POST /api/x'));
  assert.ok(has(bad([{ ...debt, until: '2026-11-05' }]), 'ROW_UNTIL_BEFORE_OWNER:POST /api/x'), 'a deadline before the pack that can pay the debt is a deadlock');
  assert.ok(has(bad([{ ...debt, owner: 'NOBODY' }]), 'ROW_OWNER_UNKNOWN:POST /api/x'));
  assert.ok(has(bad([{ ...debt, until: undefined }]), 'NOT_COMMAND_DEBT:POST /api/x'));
  assert.ok(has(checkNotCommandRegister([debt], { ...rules, today: '2026-11-07' }), 'LEGACY_EXPIRED:queues:/api/x'));
  assert.ok(has(bad([{ key: 'POST /api/y', why: 'display preferences only', until: '2026-11-06' }]), 'NOT_COMMAND_DEBT:POST /api/y'));
});
test('盡力而為的提醒 M1 (real code): the debts in NOT_COMMAND_ROUTES (queues:true) have an owner pack, a deadline not before that pack and are not expired; the rest need only a reason', () => {
  const failures = checkNotCommandRegister(NOT_COMMAND_ROUTES, { packageDue: PACKAGE_DUE, today: today() });
  assert.deepEqual(failures, [], lines(failures));
});

test('盡力而為的提醒 M1 (real code): every member of commandRoutes (the isPlayerCommandRoute set) is a route the program still has', () => {
  const keys = new Set(scanned().routes.map(routeKey));
  for (const path of commandRoutes) assert.ok(keys.has(`POST ${path}`), `ROW_ORPHAN:${path} is in commandRoutes but no handler has a POST route for it`);
});

// ---------- (2) Native action names ----------
const CONTRACT = JSON.parse(readFileSync(new URL('../docs/g211/native-contract/persistent_agent_commands.json', import.meta.url), 'utf8'));
test('M1 natives: the pinned Native registry is what the table is measured against (66 commands, the browser ones enqueue-admitted)', () => {
  const actions = contractActions(CONTRACT);
  assert.ok(actions.size >= 50 && actions.has('use_item') && actions.has('service_enter'), `ANCHOR: ${actions.size} admitted actions`);
  assert.ok(!actions.has('social_chat'), 'social_chat is not a Native action (the chat channels are)');
});

test('M1 natives (synthetic): a native action name that is not in the contract is ROW_NATIVE_UNKNOWN; family rows are checked name by name', () => {
  const actions = new Set(['use_item', 'equip_item', 'social_public', 'social_party']);
  assert.deepEqual(checkNativeNames([row('a', 'POST', '/x', { native: 'use_item' }), row('w', 'POST', '/y', { native: null, kind: 'web' })], { actions }), []);
  assert.ok(has(checkNativeNames([row('a', 'POST', '/x', { native: 'use_itm' })], { actions }), 'ROW_NATIVE_UNKNOWN:a'));
  assert.ok(has(checkNativeNames([row('a', 'POST', '/x', { native: ['social_public', 'social_chat'] })], { actions }), 'ROW_NATIVE_UNKNOWN:a'));
  assert.deepEqual(checkNativeNames([row('a', 'POST', '/x', { native: ['social_public', 'social_party'] })], { actions }), []);
  assert.ok(has(checkNativeNames([row('a', 'POST', '/x', { native: undefined })], { actions }), 'ROW_NATIVE_UNKNOWN:a'), 'a native row with no action name is red too');
  assert.ok(has(checkNativeNames([row('a', 'POST', '/x', { native: null })], { actions }), 'ROW_NATIVE_UNKNOWN:a'));
  assert.deepEqual(checkNativeNames([row('dead', 'POST', '/x', { native: null, owner: 'RETIRE' })], { actions }), [], 'a RETIRE row (dead route) may have no stable Native action');
  assert.deepEqual(nativeActionsOf(row('a', 'POST', '/x', { native: ['p', 'q'] })), ['p', 'q']);
  assert.deepEqual(nativeActionsOf({ native: 'p' }), ['p']);
  assert.deepEqual(nativeActionsOf({ native: null }), []);
  // the generic ownership route forwards `action` as the Native action: the two must be the same word
  const generic = row('svc', 'POST', '/api/ro/agents/:id/ownership/commands', { match: { action: 'equip_item' }, native: 'use_item' });
  assert.ok(has(checkNativeNames([generic], { actions, ownershipPath: '/api/ro/agents/:id/ownership/commands' }), 'ROW_NATIVE_MISMATCH:svc'));
});

test('M1 natives (real table): every row names a Native action the contract admits; no row lists a Native action twice', () => {
  const failures = checkNativeNames(COMMAND_TABLE, { actions: contractActions(CONTRACT), ownershipPath: '/api/ro/agents/:id/ownership/commands' });
  assert.deepEqual(failures, [], lines(failures));
  const chat = COMMAND_TABLE.find(entry => entry.id === 'social.chat');
  assert.deepEqual([...nativeActionsOf(chat)].sort(), [...CHAT_ACTIONS].sort(), 'social.chat is the family of chat channels the dashboard builds (CHAT_ACTIONS)');
});

// ---------- (3) the action values a route accepts ----------
const OWN = '/api/ro/agents/:id/ownership/commands';
test('M1 actions (synthetic): a generic-route action the route does not accept, a dispatched value no row carries, a value a row invented, a multi-row route nobody reads', () => {
  const ownership = new Set(['equip_item', 'use_item']);
  const disc = new Map([['/api/item-action', new Set(['use', 'equip'])]]);
  const rowsOk = [row('g', 'POST', OWN, { match: { action: 'equip_item' } }), row('u', 'POST', '/api/item-action', { match: { action: 'use' } }), row('e', 'POST', '/api/item-action', { match: { action: 'equip' } })];
  assert.deepEqual(checkActions(rowsOk, { ownershipPath: OWN, ownershipActions: ownership, discriminators: disc }), []);
  const bad = (rows, over = {}) => checkActions(rows, { ownershipPath: OWN, ownershipActions: ownership, discriminators: disc, ...over });
  assert.ok(has(bad([row('g', 'POST', OWN, { match: { action: 'service_teleport' } }), ...rowsOk.slice(1)]), 'ROW_ACTION_UNKNOWN:g'), 'the review sample E5: svc.transport -> service_teleport');
  assert.ok(has(bad([rowsOk[0], rowsOk[1], row('e', 'POST', '/api/item-action', { match: { action: 'equp' } })]), 'ROW_ACTION_UNKNOWN:e'));
  assert.ok(has(bad(rowsOk.slice(0, 2)), 'ROW_ACTION_UNCOVERED:POST /api/item-action'), 'the route accepts `equip` and nobody has the row');
  assert.ok(has(bad([...rowsOk, row('x', 'POST', '/api/other', { match: { action: 'a' } }), row('y', 'POST', '/api/other', { match: { action: 'b' } })]), 'ROW_MATCH_UNCHECKED:POST /api/other'));
  assert.deepEqual(bad([...rowsOk, row('solo', 'POST', '/api/solo')]), [], 'a single row without a match is the whole route');
});

test('M1 actions (real code): the discriminators the handlers accept are read from the code - item-action, automation, social', () => {
  const found = Object.fromEntries(Object.keys(DISCRIMINATOR_SOURCES).map(path => [path, [...discriminatorsOf(path, sources)].sort()]));
  assert.deepEqual(found, { '/api/item-action': ['card', 'equip', 'unequip', 'use'], '/api/automation': ['start', 'stop'], '/api/social': ['chat', 'emotion'] });
});

test('M1 actions (real table): ownership rows carry accepted actions; every dispatched value of the multi-row routes has exactly one row', () => {
  const worldTree = createWorldTreeServer({ readState() {}, readLive() {}, readModel() {}, maxAgeMs: () => 1, HttpError: Error });
  const ownershipActions = new Set([...ownershipActionsFrom({ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION }), ...worldTree.actions, ...GACHA_ACTIONS, ...EMOTION_ACTIONS]);
  const discriminators = new Map(Object.keys(DISCRIMINATOR_SOURCES).map(path => [path, discriminatorsOf(path, sources)]));
  const failures = checkActions(COMMAND_TABLE, { ownershipPath: OWN, ownershipActions, discriminators });
  assert.deepEqual(failures, [], lines(failures));
});
