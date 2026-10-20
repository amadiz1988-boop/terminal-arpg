// G8L-211 TT-W fix2 (review M1): "program -> table". The table's own route sets (commandRoutes / isPlayerCommandRoute) are derived FROM the
// table, so they cannot tell that a route is missing from it. This file reads the request handlers themselves:
//   (1) every POST/PUT route of handleDashboardRequest / handleGachaRequest is a table row or an explicit NOT_COMMAND_ROUTES entry
//       (a route that reaches the Native command queue and has neither is ROW_MISSING);
//   (2) every row's Native action name exists in the pinned Native contract (persistent_agent_commands.json) and is enqueue-admitted;
//   (3) every row of the generic ownership route carries an action the route really accepts, and every row of a route that dispatches on
//       `action` (item-action, social, automation) matches the values that route's code accepts, both ways.
// Part 1 first runs the checks on small synthetic sources (a good one and bad ones), then on the real files.
// Prefixes: ROW_MISSING: ROUTE_UNCLASSIFIED: ROUTE_UNPARSED: ROW_ORPHAN: NOT_COMMAND_* STALE_LEGACY:Q ROW_NATIVE_* ROW_ACTION_* ROW_MATCH_UNCHECKED:
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMAND_TABLE, PACKAGE_DUE, commandRoutes, nativeActionsOf, ownershipActionsFrom } from '../ops/ro-stack/command-table.mjs';
import { NOT_COMMAND_ROUTES } from './g211-tt/registers.mjs';
import { reachGraph, scanHandler, checkRoutes, routeKey, discriminatorsOf, DISCRIMINATOR_SOURCES, checkNotCommandRegister } from './lib/g211-tt/route-scan.mjs';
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
const MINI_NOT = [{ key: 'POST /api/b', why: 'a read-only helper' }, { key: 'POST prefix:/api/g/', why: 'group, no queue' }];
const mini = () => scanHandler(MINI, 'handleDashboardRequest');

test('scan: reads the routes of a handler from the code - exact, list, regex variable, prefix group; GET is not a route; the queue is reached through calls and carriers', () => {
  const { routes, unparsed } = mini();
  assert.deepEqual(unparsed, []);
  assert.deepEqual(routes.map(routeKey), ['POST /api/a', 'POST /api/b', 'PUT /api/c1', 'PUT /api/c2', 'POST regex:^\\/api\\/x\\/(\\d+)\\/y$', 'POST prefix:/api/g/']);
  const reached = Object.fromEntries(routes.map(route => [routeKey(route), route.sinks.length > 0]));
  assert.deepEqual(reached, { 'POST /api/a': true, 'POST /api/b': false, 'PUT /api/c1': true, 'PUT /api/c2': true, 'POST regex:^\\/api\\/x\\/(\\d+)\\/y$': true, 'POST prefix:/api/g/': false });
  assert.ok(reachGraph(MINI).sinkFns.has('queueThing') && reachGraph(MINI).sinkFns.has('carrier') && !reachGraph(MINI).sinkFns.has('readThing'));
});

test('M1: every route of the program is a row or an explicit NOT_COMMAND entry - the good sample is green', () => {
  const { routes, unparsed } = mini();
  assert.deepEqual(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT }), []);
});

test('M1: a new route that reaches the Native command queue and has no row is ROW_MISSING (the review sample E3: POST /api/skill-boost)', () => {
  const source = MINI.replace("    return json(response, 404, {});", "    if (url.pathname === '/api/skill-boost' && request.method === 'POST') return json(response, 202, await queueThing(account));\n    return json(response, 404, {});");
  const { routes, unparsed } = scanHandler(source, 'handleDashboardRequest');
  const failures = checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT });
  assert.ok(failures.some(line => line.startsWith('ROW_MISSING:POST /api/skill-boost')), lines(failures));
  // ... even when somebody registers the route in the flow registry and adds it to commandRoutes by hand: the scan does not ask them
  assert.equal(failures.length, 1, lines(failures));
});

test('M1: a new route that does not reach the queue is still ROUTE_UNCLASSIFIED until somebody decides (row or NOT_COMMAND with a reason)', () => {
  const source = MINI.replace("    return json(response, 404, {});", "    if (url.pathname === '/api/hello' && request.method === 'POST') return json(response, 200, await readThing());\n    return json(response, 404, {});");
  const { routes, unparsed } = scanHandler(source, 'handleDashboardRequest');
  const failures = checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: MINI_NOT });
  assert.ok(has(failures, 'ROUTE_UNCLASSIFIED:POST /api/hello'), lines(failures));
  assert.deepEqual(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/hello', why: 'greeting' }] }), []);
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/hello', why: ' ' }] }), 'NOT_COMMAND_WHY:POST /api/hello'));
});

test('M1: a route behind a regex variable, a list, a prefix group or a PUT is found as well (not only literal POST paths)', () => {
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
  assert.ok(has(checkRoutes({ routes, rows: MINI_ROWS, notCommand: MINI_NOT.filter(entry => !entry.key.includes('prefix')) }), 'ROUTE_UNCLASSIFIED:POST prefix:/api/g/'));
});

test('M1: NOT_COMMAND is not a way out for a command route - it must say queues:true (a debt), and queues:true must be true', () => {
  const { routes, unparsed } = mini();
  const hide = { key: 'POST /api/a', why: 'not a command, honest' };
  const rows = MINI_ROWS.filter(entry => entry.id !== 'a.cmd');
  assert.ok(has(checkRoutes({ routes, unparsed, rows, notCommand: [...MINI_NOT, hide] }), 'NOT_COMMAND_QUEUES:POST /api/a'));
  assert.deepEqual(checkRoutes({ routes, unparsed, rows, notCommand: [...MINI_NOT, { ...hide, queues: true }] }), []);
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [{ ...MINI_NOT[0], queues: true }, MINI_NOT[1]] }), 'STALE_LEGACY:Q POST /api/b'));
});

test('M1: a stale NOT_COMMAND entry, an entry that also has a row, a row without a route, an unreadable condition - each is red', () => {
  const { routes, unparsed } = mini();
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/gone', why: 'x' }] }), 'NOT_COMMAND_STALE:POST /api/gone'));
  assert.ok(has(checkRoutes({ routes, unparsed, rows: MINI_ROWS, notCommand: [...MINI_NOT, { key: 'POST /api/a', why: 'x', queues: true }] }), 'NOT_COMMAND_CONFLICT:POST /api/a'));
  assert.ok(has(checkRoutes({ routes, unparsed, rows: [...MINI_ROWS, row('lost.cmd', 'POST', '/api/lost')], notCommand: MINI_NOT }), 'ROW_ORPHAN:lost.cmd'));
  const odd = scanHandler(MINI.replace("    return json(response, 404, {});", "    if (flag && request.method === 'POST') {\n      return 1;\n    }\n    return json(response, 404, {});"), 'handleDashboardRequest');
  assert.ok(has(checkRoutes({ routes: odd.routes, unparsed: odd.unparsed, rows: MINI_ROWS, notCommand: MINI_NOT }), 'ROUTE_UNPARSED:'));
});

test('M1: the scan follows the handler indent - gacha-transaction.mjs uses 2 spaces, dashboard.mjs 4', () => {
  const gacha = scanHandler(readRepo('ops/ro-stack/gacha-transaction.mjs'), 'handleGachaRequest');
  assert.deepEqual(gacha.routes.map(routeKey), ['POST /api/gacha/draw', 'POST /api/gacha/redeem']);
  assert.ok(gacha.routes.every(route => route.sinks.length > 0), 'the gacha routes reach the queue through the injected queueOwnershipCommand');
});

// ---------- the real handlers ----------
const dashboardSource = readRepo('ops/ro-stack/dashboard.mjs'), gachaSource = readRepo('ops/ro-stack/gacha-transaction.mjs');
const sources = { dashboard: dashboardSource, chatContract: readRepo('ops/ro-stack/dashboard/public-chat-contract.mjs') };
const scanned = () => {
  const dashboard = scanHandler(dashboardSource, 'handleDashboardRequest'), gacha = scanHandler(gachaSource, 'handleGachaRequest');
  return { routes: [...dashboard.routes, ...gacha.routes], unparsed: [...dashboard.unparsed, ...gacha.unparsed] };
};

test('M1 (real code): the scan sees the routes it must - anchors, so a scan that silently finds nothing cannot pass', () => {
  const { routes, unparsed } = scanned();
  assert.deepEqual(unparsed, []);
  const keys = new Set(routes.map(routeKey));
  assert.ok(routes.length >= 40, `ANCHOR: ${routes.length} routes`);
  for (const key of ['POST /api/item-action', 'POST /api/automation', 'POST /api/status-point', 'POST /api/skill-point', 'PUT /api/config', 'POST /api/gacha/draw',
    'POST regex:^\\/api\\/ro\\/agents\\/(\\d+)\\/ownership\\/commands$', 'POST /api/social', 'POST /api/preferences']) assert.ok(keys.has(key), `ANCHOR: ${key}`);
  const queue = routes.filter(route => route.sinks.length).length;
  assert.ok(queue >= 20 && queue < routes.length, `ANCHOR: ${queue} of ${routes.length} routes reach the queue`);
  assert.ok(routes.find(route => routeKey(route) === 'POST /api/status-point').sinks.length, 'a route that only calls a service object built with queueOwnershipCommand still counts');
  assert.ok(!routes.find(route => routeKey(route) === 'POST /api/preferences').sinks.length);
});

test('M1 (real code): every POST/PUT route of the request handlers is a table row or a NOT_COMMAND_ROUTES entry; every entry and row is still real', () => {
  const { routes, unparsed } = scanned();
  const failures = checkRoutes({ routes, unparsed, rows: COMMAND_TABLE, notCommand: NOT_COMMAND_ROUTES });
  assert.deepEqual(failures, [], lines(failures));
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
test('M1 (real code): the debts in NOT_COMMAND_ROUTES (queues:true) have an owner pack, a deadline not before that pack and are not expired; the rest need only a reason', () => {
  const failures = checkNotCommandRegister(NOT_COMMAND_ROUTES, { packageDue: PACKAGE_DUE, today: today() });
  assert.deepEqual(failures, [], lines(failures));
});

test('M1 (real code): every member of commandRoutes (the isPlayerCommandRoute set) is a route the program still has', () => {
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
