// G8L-211 W-GATE (queues debt 11-06): the routes W-GATE Q6 (DECISIONS 2026-10-21) calls server sources - character creation and the admin
// agent surface - are not player commands and get no command-table row. They leave the queues:true debt only because the gate binds each
// of them to ONE SERVER_SOURCES id: inside such a request only that source's actions can be written, every other action is refused, and a
// route naming an unregistered source stops the gate from starting. The route register (route-scan.mjs) accepts `serverSource` in place of
// queues:true under the same rules. rAthena: a client action reaches the server only through a registered handler (clif.cpp:25740
// clif_parse / packet_db); server-built actions are not client packets (char creation = char-server CH_MAKE_CHAR, char_clif.cpp:1251).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCommandGate, commandWriteGrant, serverCommandGrant, SERVER_SOURCES } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { NOT_COMMAND_ROUTES, NON_COMMAND_ROUTES } from '../ops/ro-stack/route-table.mjs';
import { PACKAGE_DUE } from '../ops/ro-stack/command-table.mjs';
import { checkRoutes, checkNotCommandRegister } from './lib/g211-tt/route-scan.mjs';

// The decision (W-GATE Q6), written down independently of route-table.mjs: route key -> source, and the concrete paths a request uses.
const Q6 = Object.freeze([
  { key: 'POST /api/characters', source: 'char.bootstrap', paths: ['/api/characters'] },
  { key: String.raw`POST regex:^\/api\/admin\/characters\/(\d{1,10})\/agent\/(autonomy|farm)$`, source: 'admin.agent',
    paths: ['/api/admin/characters/123/agent/autonomy', '/api/admin/characters/123/agent/farm'] },
]);
const row = action => ({ commandId: '123e4567-e89b-42d3-a456-000000000001', charId: 7, action, payload: '{}', payloadHash: 'a'.repeat(64), expectedRevision: 1 });
const sqlRig = () => { const queries = []; return { queries, sql: async (...args) => { queries.push(args); return '1'; } }; };
// The dashboard's one queue writer (dashboard.mjs queueOwnershipCommand -> enqueueCommand(commandWriteGrant(action), ...)) - the same call here.
const write = (action, db, grant = () => commandWriteGrant(action)) => Promise.resolve().then(() => enqueueCommand(grant(), row(action), { sql: db.sql, escapeSql: String }));
const sourceOf = id => SERVER_SOURCES.find(source => source.id === id);

test('W-GATE Q6 register: the server-source routes are exactly the decided ones, carry no debt, and the runtime gate rows name the same source', () => {
  const declared = NOT_COMMAND_ROUTES.filter(entry => entry.serverSource !== undefined);
  assert.deepEqual(declared.map(entry => [entry.key, entry.serverSource]), Q6.map(entry => [entry.key, entry.source]));
  for (const entry of declared) {
    assert.equal(entry.queues, undefined, `${entry.key} is not a queues debt any more`);
    assert.equal(entry.owner, undefined); assert.equal(entry.until, undefined);
    assert.ok(sourceOf(entry.serverSource), `${entry.serverSource} is a registered server source`);
  }
  for (const { source, paths } of Q6) for (const path of paths) {
    const rows = NON_COMMAND_ROUTES.filter(entry => entry.method === 'POST' && new RegExp('^' + entry.path.replace(':id', '\\d+') + '$').test(path));
    assert.deepEqual(rows.map(entry => entry.serverSource), [source], `${path} gate row`);
  }
  const files = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(files, /return enqueueCommand\(commandWriteGrant\(action\), \{ commandId, charId, action, payload, payloadHash, expectedRevision \}/, 'ANCHOR: dashboard queue writer');
});

test('W-GATE Q6 gate: inside a server-source route only that source\'s actions are written; any other action or source is refused with 0 SQL', async () => {
  const gate = createCommandGate({ mode: 'enforce' });
  const outside = [...new Set(SERVER_SOURCES.flatMap(source => source.actions))];
  for (const { source, paths } of Q6) for (const path of paths) {
    const own = sourceOf(source).actions, db = sqlRig();
    assert.equal(gate.lookup('POST', path).kind, 'other', `${path} is not a command route`);
    let reached = 0;
    await gate.dispatch({ method: 'POST', path, body: {} }, async () => {
      reached++;
      for (const action of own) await write(action, db);
      for (const action of [...outside.filter(action => !own.includes(action)), 'use_item', 'social_voice'])
        await assert.rejects(write(action, db), /COMMAND_WRITE_UNGRANTED/, `${path} ${action}`);
      for (const other of SERVER_SOURCES.filter(entry => entry.id !== source))
        await assert.rejects(write(other.actions[0], db, () => serverCommandGrant(other.id, other.actions[0])), /COMMAND_WRITE_UNGRANTED/, `${path} as ${other.id}`);
    });
    assert.equal(reached, 1);
    assert.equal(db.queries.length, own.length, `${path}: one write per own action, none for refused ones`);
  }
  // the same writes outside any request (no route, no gate) are refused too
  const db = sqlRig();
  await assert.rejects(write('claim_agent', db), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 0);
});

test('W-GATE Q6 gate: a route naming a server source the registry does not have stops the gate from starting', () => {
  const gateOf = routes => createCommandGate({ mode: 'enforce', routes });
  assert.doesNotThrow(() => createCommandGate({ mode: 'enforce' }), 'the real NON_COMMAND_ROUTES start the gate');
  assert.throws(() => gateOf([{ method: 'POST', path: '/api/x', serverSource: 'char.bootstrap2' }]), /SERVER_SOURCE_UNKNOWN:POST \/api\/x char\.bootstrap2/);
  assert.throws(() => gateOf([{ method: 'POST', path: '/api/x', serverSource: '' }]), /SERVER_SOURCE_UNKNOWN/);
  // the injected rows are the ones the gate is built from: a registered source starts and binds, a plain row starts unbound
  const bound = gateOf([{ method: 'POST', path: '/api/x', serverSource: 'char.bootstrap' }]);
  assert.deepEqual(bound.lookup('POST', '/api/x').rows.map(entry => entry.serverSource), ['char.bootstrap']);
  assert.equal(gateOf([{ method: 'POST', path: '/api/x' }]).lookup('POST', '/api/x').kind, 'other');
});

// Synthetic register: one scanned route that reaches the queue, one that does not.
const queueing = { method: 'POST', kind: 'exact', path: '/api/a', line: 1, sinks: ['queueOwnershipCommand'], members: [] };
const reading = { method: 'POST', kind: 'exact', path: '/api/b', line: 2, sinks: [], members: [] };
const scan = (entry, route = queueing) => checkRoutes({ routes: [route], rows: [], notCommand: [entry] });
const register = (...entries) => checkNotCommandRegister(entries, { packageDue: PACKAGE_DUE, today: '2026-11-07' });
const has = (failures, prefix) => failures.some(line => line.startsWith(prefix));

test('serverSource register (synthetic): it covers a queueing route only as a non-debt, one route per source; a stale one, a debt or a "read" with it are red', () => {
  const entry = { key: 'POST /api/a', why: 'server-built writes of one source', serverSource: 'char.bootstrap' };
  assert.deepEqual(scan(entry), []);
  assert.deepEqual(register(entry), []);
  assert.ok(has(scan({ ...entry, serverSource: undefined }), 'NOT_COMMAND_QUEUES:POST /api/a'), 'without serverSource it is still a command route without a row');
  assert.ok(has(scan({ ...entry, key: 'POST /api/b' }, reading), 'NOT_COMMAND_SERVER_SOURCE_STALE:POST /api/b'));
  assert.ok(has(register(entry, { ...entry, key: 'POST /api/c' }), 'NOT_COMMAND_SERVER_SOURCE:POST /api/c'), 'two routes on one source');
  assert.ok(has(register({ ...entry, queues: true, owner: 'W-GATE', until: '2026-11-30' }), 'NOT_COMMAND_SERVER_SOURCE:POST /api/a'));
  assert.ok(has(register({ ...entry, reviewedSinks: ['queueOwnershipCommand'] }), 'NOT_COMMAND_SERVER_SOURCE:POST /api/a'));
  assert.ok(has(register({ ...entry, serverSource: '' }), 'NOT_COMMAND_SERVER_SOURCE:POST /api/a'));
});

test('serverSource register (unregistered id): an id SERVER_SOURCES does not have neither covers the queueing route nor passes the register', () => {
  const entry = { key: 'POST /api/a', why: 'server-built writes of one source', serverSource: 'voice.bogus' };
  assert.equal(sourceOf('voice.bogus'), undefined);
  assert.ok(has(scan(entry), 'NOT_COMMAND_QUEUES:POST /api/a'), 'an unregistered id is not coverage: still a command route without a row');
  assert.ok(has(register(entry), 'NOT_COMMAND_SERVER_SOURCE_UNKNOWN:POST /api/a voice.bogus'));
  // the default id set is the registry itself: a source only an injected set has is refused, a registered one passes
  assert.ok(has(checkNotCommandRegister([{ ...entry, serverSource: 'char.bootstrap' }], { packageDue: PACKAGE_DUE, today: '2026-11-07', serverSources: ['admin.agent'] }), 'NOT_COMMAND_SERVER_SOURCE_UNKNOWN:POST /api/a char.bootstrap'));
  assert.deepEqual(register({ ...entry, serverSource: 'admin.agent' }), []);
  assert.deepEqual(scan({ ...entry, serverSource: 'admin.agent' }), []);
});
