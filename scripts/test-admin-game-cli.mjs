import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync} from 'node:fs';
import {Readable, Writable} from 'node:stream';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import {AdminGameClient, runAdminGameCli} from '../ops/ro-stack/tests/player-tooling/admin-game-cli.mjs';
import {AdminAudit} from '../ops/ro-stack/tests/player-tooling/lib/admin-audit.mjs';
import {COMMAND_TABLE} from '../ops/ro-stack/command-table.mjs';
import {resolvePlayerCommand} from '../ops/ro-stack/local-admin-player-session.mjs';
import {hasClientPath} from '../ops/ro-stack/item-action-admission.mjs';
const base = tmpdir();
const target = {accountId: 900009, charId: 190009, username: 'other_slot', isTest: false};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
function harness(t, onPost) {
  const dir = mkdtempSync(join(base, 'audit-')), journal = new AdminAudit(dir), output = [], requests = [];
  let controller;
  const stream = new ReadableStream({start(c) {controller = c;}});
  const push = (type, data) => controller.enqueue(new TextEncoder().encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
  const terminal = (commandId, extra = {}) => push('command', {characterId: target.charId,
    command: {commandId, charId: target.charId, status: 'REJECTED', reasonCode: 'REAL_PLAYER_NOT_ALLOWED', ...extra}});
  const client = new AdminGameClient({origin: 'http://127.0.0.1:8788', journal, job: 'G8L-211 fixture', watchdogMs: 120_000, emit: r => output.push(r),
    fetcher: async (url, options) => {
      const path = new URL(url).pathname; requests.push({path, ...options});
      if (path === '/api/admin/local-player-sessions') {
        assert.equal(journal.query(100).at(-1).status, 'SENT');
        return Response.json({supportSession: {actorAdminId: 'server-actor', effectiveAccountId: target.accountId,
          effectiveCharId: target.charId, effectiveUsername: target.username, createdFrom: 'LOCAL_ADMIN_CLI'}},
        {status: 201, headers: {'set-cookie': 'ro_session=private-cookie; HttpOnly; Path=/'}});
      }
      if (path === '/api/session') return Response.json({account: {accountId: target.accountId, characterId: target.charId, username: target.username}});
      if (path === '/api/state-stream') {
        push('full', {v: 1, t: 'full', cid: target.charId, epoch: 'native-fixture', seq: 1, f: {phase: 'IDLE', hp: [4, 5], map: 'g8l_hub'}});
        return new Response(stream, {headers: {'content-type': 'text/event-stream'}});
      }
      assert.equal(journal.query(100).at(-1).status, 'SENT', 'durable before gameplay send');
      const payload = JSON.parse(options.body);
      assert.ok(resolvePlayerCommand({characterId: target.charId}, {method: options.method, path, body: payload}));
      return onPost ? onPost({path, options, payload, terminal, push}) : (terminal(payload.commandId), Response.json({accepted: true}, {status: 202}));
    }});
  t.after(() => {client.close(); journal.close(); rmSync(dir, {recursive: true, force: true});});
  return {client, journal, output, requests, terminal, push, dir};
}

test('admin numeric loopback only and mandatory audit path', () => {
  for (const origin of ['https://example.com', 'http://localhost:8788', 'http://127.0.0.1:8788/other', 'http://u:p@127.0.0.1'])
    assert.throws(() => new AdminGameClient({origin}), /ORIGIN_REQUIRED/);
  assert.throws(() => new AdminAudit(), /AUDIT_REQUIRED/);
});

test('arbitrary character uses server actor and cookie, creation token never follows into gameplay or evidence', async t => {
  const h = harness(t);
  await h.client.login(target.charId, 'private-admin-token');
  assert.equal(h.client.identity.charId, target.charId);
  assert.equal(h.client.status().hp[0], 4);
  await h.client.command('item.use', {index: 8, amount: 1, action: 'equip'});
  assert.equal(JSON.parse(h.requests[0].body).effectiveCharId, target.charId);
  assert.equal(h.requests[0].headers.get('x-ro-local-admin-token'), 'private-admin-token');
  for (const request of h.requests.slice(1)) {
    assert.equal(request.headers.get('x-ro-local-admin-token'), null);
    assert.equal(request.headers.get('cookie'), 'ro_session=private-cookie');
  }
  const rows = h.journal.query(100), sent = rows.find(r => r.command === 'item.use' && r.status === 'SENT');
  assert.equal(sent.actorAdminId, 'server-actor'); assert.equal(sent.job, 'G8L-211 fixture');
  assert.equal(sent.args.action, 'use'); assert.equal(sent.args.index, 8);
  assert.equal(rows.at(-1).reasonCode, 'REAL_PLAYER_NOT_ALLOWED');
  assert.doesNotMatch(JSON.stringify(rows) + JSON.stringify(h.output), /private-admin-token|private-cookie|ro_session/);
  await assert.rejects(h.client.request('https://example.com/api/session'), /ORIGIN_REQUIRED/);
});

test('every table id uses its actual method/path/match, including PUT and web-only semantics', async t => {
  const h = harness(t, ({payload, terminal}) => {
    const row = COMMAND_TABLE.find(r => r.id === payload.fixtureId);
    if (row.kind !== 'web') terminal(payload.commandId);
    return Response.json({saved: true}, {status: row.kind === 'web' ? 200 : 202});
  });
  await h.client.login(target.charId, 'private-admin-token');
  for (const row of COMMAND_TABLE) {
    const result = await h.client.command(row.id, {fixtureId: row.id});
    await h.client.admissionTask;
    const request = h.requests.at(-1), body = JSON.parse(request.body);
    assert.equal(request.path, row.path.replace(':id', String(target.charId)));
    assert.equal(request.method, row.method);
    for (const [key, value] of Object.entries(row.match ?? {})) assert.equal(body[key], value);
    assert.equal(result.status, row.kind === 'web' ? 'HTTP_COMPLETED' : 'REJECTED');
    if (row.method === 'PUT') assert.ok(request.headers.get('x-state-token'));
  }
});

test('actual player route dispatch uses original item/ownership handlers and preserves real supply refusal', async t => {
  const ast = ts.createSourceFile('dashboard.mjs', readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const statements = new Map(); let ownership;
  const visit = node => {
    if (ts.isIfStatement(node)) statements.set(node.expression.getText(ast), node.getText(ast));
    if (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === 'ownershipCommandsMatch')) ownership = node.getText(ast);
    ts.forEachChild(node, visit);
  }; visit(ast);
  const h = harness(t, async ({path, options, payload, terminal}) => {
    let response;
    const key = path === '/api/item-action' ? "url.pathname === '/api/item-action' && request.method === 'POST'" :
      path === '/api/supply-cycle' ? "url.pathname === '/api/supply-cycle' && request.method === 'POST'" : "ownershipCommandsMatch && request.method === 'POST'";
    const bindings = {url: new URL('http://127.0.0.1' + path), request: {method: options.method}, response: {},
      account: {accountId: target.accountId, characterId: target.charId}, requestBody: async () => payload, runtimeMode: 'production',
      hasClientPath, withLegacyHandlerNativeWaitPermit: (a, b, c, run) => run(),
      queueItemAction: async (account, body) => {assert.equal(body.action, 'use'); terminal(body.commandId, {status: 'CONFIRMED', receipt: {newAmount: 4}}); return {commandId: body.commandId};},
      queueOwnershipCommand: async (account, charId, body) => {assert.equal(charId, target.charId); assert.equal(body.action, 'service_storage_deposit'); terminal(body.commandId); return {commandId: body.commandId};},
      json: (unused, status, data) => {response = Response.json(data, {status});}};
    await vm.runInNewContext(`(async () => {${ownership}\n${statements.get(key)}})()`, bindings, {timeout: 1000});
    assert.ok(response, 'actual route answered'); return response;
  });
  await h.client.login(target.charId, 'private-admin-token');
  assert.equal((await h.client.command('item.use', {index: 8})).receipt.newAmount, 4); await h.client.admissionTask;
  assert.equal((await h.client.command('storage.deposit', {payload: {index: 8, amount: 2}})).reasonCode, 'REAL_PLAYER_NOT_ALLOWED'); await h.client.admissionTask;
  assert.equal((await h.client.command('supply.cycle', {})).reasonCode, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
});

test('202 is nonterminal; checking never polls or resends; late raw receipt and values survive', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const admitted = deferred();
  const h = harness(t, () => {admitted.resolve(); return Response.json({accepted: true}, {status: 202});});
  await h.client.login(target.charId, 'private-admin-token');
  const done = h.client.command('storage.deposit', {index: 8, amount: 2});
  await admitted.promise; await h.client.admissionTask;
  t.mock.timers.tick(60_000);
  assert.ok(h.output.some(r => r.event === 'checking'));
  assert.equal(h.output.some(r => r.event === 'result'), false);
  assert.equal(h.requests.length, 4);
  h.terminal(h.client.currentCommandId, {status: 'CONFIRMED', reasonCode: 'OK', receipt: {amount: 2, newAmount: 3}});
  const result = await done;
  assert.equal(result.status, 'CONFIRMED'); assert.equal(result.reasonCode, 'OK');
  assert.equal(result.receipt.newAmount, 3);
  assert.equal(h.requests.length, 4);
  t.mock.timers.reset();
});

test('Native terminal before HTTP cannot be replaced by later HTTP refusal', async t => {
  const release = deferred();
  const h = harness(t, ({terminal, payload}) => {
    terminal(payload.commandId, {status: 'CONFIRMED', receipt: {newAmount: 7}});
    return release.promise;
  });
  await h.client.login(target.charId, 'private-admin-token');
  const result = await h.client.command('item.use', {index: 8});
  assert.equal(result.status, 'CONFIRMED');
  release.resolve(Response.json({code: 'LATE_REFUSAL'}, {status: 403}));
  await h.client.admissionTask;
  const rows = h.journal.query(100).filter(r => r.commandId === result.commandId);
  assert.ok(rows.some(r => r.event === 'admission' && r.httpStatus === 403));
  assert.deepEqual(rows.filter(r => r.event === 'result').map(r => r.status), ['CONFIRMED']);
});

test('backend and local refusals audited; disconnect retains UNKNOWN and restart query needs no server', async t => {
  const h = harness(t, () => Response.json({code: 'SUPPLY_BUSY'}, {status: 409}));
  await h.client.login(target.charId, 'private-admin-token');
  assert.equal((await h.client.command('supply.cycle', {})).reasonCode, 'SUPPLY_BUSY');
  await assert.rejects(h.client.command('not.a.command', {}), /player_command_invalid/);
  await assert.rejects(h.client.command('item.use', {password: 'not-recordable'}), /CREDENTIAL_ARGUMENT/);
  h.client.fetcher = async () => Response.json({accepted: true}, {status: 202});
  const pending = h.client.command('item.use', {index: 9});
  await h.client.admissionTask; h.client.close('PUSH_CLOSED');
  assert.equal((await pending).status, 'UNKNOWN');
  h.journal.close();
  const restarted = new AdminAudit(h.dir);
  t.after(() => restarted.close());
  const rows = restarted.query(100);
  assert.ok(rows.some(r => r.status === 'REFUSED' && r.reasonCode === 'player_command_invalid'));
  assert.ok(rows.some(r => r.status === 'UNKNOWN'));
  assert.doesNotMatch(JSON.stringify(rows), /not-recordable/);
});

test('journal fsync precedes sends and exclusive writer prevents concurrent cap races', async t => {
  let syncs = 0; const realSync = fs.fsyncSync;
  const mock = t.mock.method(fs, 'fsyncSync', fd => {syncs++; return realSync(fd);}); syncBuiltinESMExports();
  t.after(() => {mock.mock.restore(); syncBuiltinESMExports();});
  const h = harness(t, ({payload, terminal}) => {
    assert.ok(syncs >= 6, 'intent and SENT must both fsync before any send');
    terminal(payload.commandId); return Response.json({}, {status: 202});
  });
  await h.client.login(target.charId, 'private-admin-token');
  assert.ok(syncs >= 4, 'login intent, SENT, admission and result are durable');
  await h.client.command('item.use', {});
  const second = new AdminAudit(h.dir);
  assert.throws(() => second.start({command: 'login'}), /AUDIT_WRITER_LOCKED/); second.close();
});

test('journal cap, record bounds, single reader limit and link rejection fail closed', t => {
  const h = harness(t);
  assert.throws(() => h.journal.query(101), /AUDIT_LIMIT/);
  assert.throws(() => h.journal.start({args: {text: 'x'.repeat(65536)}}), /AUDIT_RECORD_TOO_LARGE/);
  h.journal.close();
  writeFileSync(h.dir + '/journal.jsonl', ' '.repeat(16 * 1024 * 1024), {mode: 0o600}); // the journal's own mode; a looser file is refused as unsafe first
  const full = new AdminAudit(h.dir);
  assert.throws(() => full.start({command: 'login'}), /AUDIT_FULL/); full.close();
  // A mocked lstat is deterministic on Windows without creating a junction to another directory.
  t.mock.method(AdminAudit.prototype, 'stat', () => ({isSymbolicLink: () => true}));
  assert.throws(() => new AdminAudit(h.dir), /AUDIT_UNSAFE/);
});

test('CLI parser preserves spaces inside command JSON string values', async t => {
  const dir = mkdtempSync(join(base, 'audit-parser-')); t.after(() => rmSync(dir, {recursive: true, force: true}));
  let actual;
  // Parser-only unit boundary; route/Native-result tests above exercise the real command method.
  t.mock.method(AdminGameClient.prototype, 'login', async () => {});
  t.mock.method(AdminGameClient.prototype, 'command', async (id, args) => {actual = {id, args};});
  const output = new Writable({write(chunk, encoding, callback) {callback();}});
  await runAdminGameCli({input: Readable.from(['login 190009\ncmd social.chat {"message":"a  b   c"}\nquit\n']), output,
    env: {G211_ADMIN_AUDIT: dir, G211_ADMIN_JOB: 'G8L-211 parser', G211_GAME_ORIGIN: 'http://127.0.0.1:8788'}});
  assert.deepEqual(actual, {id: 'social.chat', args: {message: 'a  b   c'}});
});

test('offline CLI audit works without origin or token; input and output are bounded', async t => {
  const dir = mkdtempSync(join(base, 'audit-cli-')); t.after(() => rmSync(dir, {recursive: true, force: true}));
  mkdirSync(dir + '/private', {mode: 0o700});
  const journal = new AdminAudit(dir + '/private');
  journal.start({command: 'login', commandId: 'interrupted', charId: target.charId}); journal.close();
  let text = '';
  const output = new Writable({write(chunk, encoding, callback) {text += chunk; callback();}});
  await runAdminGameCli({input: Readable.from(['audit 100\nquit\n']), output, env: {G211_ADMIN_AUDIT: dir + '/private'}});
  assert.ok(text.includes('interrupted')); assert.doesNotMatch(text, /ORIGIN_REQUIRED/);
  text = '';
  await runAdminGameCli({input: Readable.from(['x'.repeat(8193) + '\n']), output,
    env: {G211_ADMIN_AUDIT: dir + '/private'}});
  assert.ok(text.includes('INPUT_TOO_LARGE'));
  let ended;
  await runAdminGameCli({input: Readable.from(['help\n']), output: {writableLength: 256 * 1024,
    write: () => assert.fail('unbounded output'), end: value => {ended = value;}}, env: {G211_ADMIN_AUDIT: dir + '/private'}});
  assert.match(ended, /OUTPUT_BACKPRESSURE/);
  assert.ok(readFileSync(dir + '/private/journal.jsonl').length < 65536);
});
