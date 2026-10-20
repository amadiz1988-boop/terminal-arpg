// W-GATE G0: real runtime table lookup and write authority, no source scanner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { COMMAND_TABLE, nativeActionsOf } from '../ops/ro-stack/command-table.mjs';
const { createCommandGate, commandWriteGrant, serverCommandGrant, SERVER_SOURCES } = await import(process.env.G211_GATE_MODULE ?? '../ops/ro-stack/command-gate.mjs');
const { enqueueCommand } = await import(process.env.G211_WRITER_MODULE ?? '../ops/ro-stack/command-queue-writer.mjs');
import { NON_COMMAND_ROUTES } from '../ops/ro-stack/route-table.mjs';

const gate = () => createCommandGate({ mode: 'enforce' });
const sample = path => path.replaceAll(':id', '123').replaceAll(':uuid', '123e4567-e89b-42d3-a456-000000000001').replaceAll(':key', 'test-key');
const row = action => ({ commandId: '123e4567-e89b-42d3-a456-000000000001', charId: 7, action,
  payload: '{}', payloadHash: 'a'.repeat(64), expectedRevision: 1 });
const sqlRig = () => { const queries = []; return { queries, sql: async (...args) => { queries.push(args); return '1'; } }; };
const write = (action, db, grant = commandWriteGrant(action)) => enqueueCommand(grant, row(action), { sql: db.sql, escapeSql: String });
const routes = [...COMMAND_TABLE, ...NON_COMMAND_ROUTES];
const run = (g, method, path, body = {}, handler = () => ({ status: 202 })) => g.dispatch({ method, path, body }, handler);

for (const entry of routes) {
  test(`GATE_FALSE_404: ${entry.method} ${entry.path} ${entry.id ?? ''}`, async () => {
    const result = await run(gate(), entry.method, sample(entry.path), entry.match ?? {});
    assert.notEqual(result.status, 404);
  });
  test(`GATE_404: mutations ${entry.method} ${entry.path} ${entry.id ?? ''}`, async () => {
    const g = gate(), path = sample(entry.path);
    const variants = [path + '/x', path + '/', path.slice(0, -1) + '~', path.toUpperCase(), path.replace('/api/', '/api/%2F')];
    if (entry.path.includes(':id')) variants.push(path.replace('123', 'not-a-number'));
    for (const changed of variants) {
      if (g.lookup(entry.method, changed).kind !== 'unknown') continue;
      let calls = 0;
      const result = await run(g, entry.method, changed, {}, () => { calls++; });
      assert.deepEqual(result, { status: 404, body: { error: 'route_not_registered' } }, changed);
      assert.equal(calls, 0);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      if (g.lookup(method, path).kind !== 'unknown') continue;
      let calls = 0;
      assert.equal((await run(g, method, path, {}, () => { calls++; })).status, 404);
      assert.equal(calls, 0);
    }
  });
}

test('GATE_404: seed 0x211, 200 unknown paths × four write methods, 0 handlers/SQL', async () => {
  const g = gate(), db = sqlRig(); let seed = 0x211, handlers = 0;
  for (let i = 0; i < 200; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const result = await run(g, method, `/api/unregistered-${seed.toString(16)}`, {}, () => { handlers++; return db.sql('unexpected'); });
      assert.equal(result.status, 404);
    }
  }
  assert.equal(handlers, 0); assert.equal(db.queries.length, 0);
});

test('GATE_ACTION: browser cannot send server-only or unknown ownership actions', async () => {
  const g = gate(), db = sqlRig();
  for (const action of ['claim_agent', 'start_farm', 'stop', 'run_server_command', 'social_voice', 'unknown']) {
    let handlers = 0;
    const result = await run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action }, () => { handlers++; return db.sql('unexpected'); });
    assert.deepEqual(result, { status: 404, body: { error: 'command_not_registered' } });
    assert.equal(handlers, 0);
  }
  assert.equal(db.queries.length, 0);
});

test('GATE_WRITE: no ticket, forged ticket, mismatched action, GET/delegated writes have 0 SQL', async () => {
  const db = sqlRig(), g = gate();
  for (const grant of [null, {}, Object.freeze({ action: 'use_item', rowId: 'item.use' })])
    await assert.rejects(async () => write('use_item', db, grant), /COMMAND_WRITE_UNGRANTED/);
  await run(g, 'POST', '/api/item-action', { action: 'use' }, async () => {
    await write('use_item', db);
    await assert.rejects(async () => write('equip_item', db), /COMMAND_WRITE_UNGRANTED/);
  });
  assert.equal(db.queries.length, 1);
  db.queries.length = 0;
  await assert.rejects(run(g, 'GET', '/api/health', {}, () => write('use_item', db)), /COMMAND_WRITE_UNGRANTED/);
  await assert.rejects(run(g, 'POST', '/api/preferences', {}, () => write('use_item', db)), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(db.queries.length, 0);
  await assert.rejects(async () => serverCommandGrant('not.registered', 'use_item'), /COMMAND_WRITE_UNGRANTED/);
});

test('GATE_WRITE: every command row grants its own native actions; web rows grant none', async () => {
  const g = gate(), db = sqlRig();
  for (const entry of COMMAND_TABLE) {
    await run(g, entry.method, sample(entry.path), entry.match ?? {}, async () => {
      for (const action of nativeActionsOf(entry)) await write(action, db);
      await assert.rejects(async () => write('not_registered', db), /COMMAND_WRITE_UNGRANTED/);
    });
  }
  assert.equal(db.queries.length, COMMAND_TABLE.reduce((n, r) => n + nativeActionsOf(r).length, 0));
});

test('GATE_WRITE: all registered server sources have explicit actions and one write each', async () => {
  const db = sqlRig(); let count = 0;
  for (const source of SERVER_SOURCES) {
    assert.ok(source.id && source.why && source.owner && source.until && source.source);
    for (const action of source.actions) { await write(action, db, serverCommandGrant(source.id, action)); count++; }
    await assert.rejects(async () => serverCommandGrant(source.id, 'unknown'), /COMMAND_WRITE_UNGRANTED/);
  }
  assert.equal(db.queries.length, count);
});

test('GATE_LOG: default allows unknown route/action but issues no fabricated ticket; bounded newest logs', async () => {
  const g = createCommandGate(); let handlers = 0;
  for (let i = 0; i < 100; i++) await run(g, 'POST', '/api/' + 'x'.repeat(150) + i, {}, () => { handlers++; });
  await run(g, 'POST', '/api/ro/agents/7/ownership/commands', { action: 'claim_agent' }, () => { handlers++; });
  const stats = g.stats();
  assert.equal(handlers, 101); assert.equal(stats.route_not_registered, 100); assert.equal(stats.command_not_registered, 1);
  assert.equal(stats.records.length, 64); assert.equal(stats.lost, 37);
  assert.ok(stats.records.every(record => record.path.length <= 96));
  assert.equal(stats.records.at(-1).code, 'command_not_registered');
});

test('GATE_ORDER: actual dashboard entry rejects before OAuth, account resolution or delegated handlers', async () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function handleDashboardRequest(');
  const end = source.indexOf('\nconst server =', start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const context = { URL, performance, commandGate: gate(), requestBody: async () => ({}),
    json: (_response, status, body) => ({ status, body }),
    discordRouteHandler: () => calls.push('discord'), googleRouteHandler: () => calls.push('google'),
    sessionAccount: () => calls.push('account'), recordRequestMetric() {}, metricDomain() {},
    petRouteDisabled: () => calls.push('pet'),
    console, HttpError: Error };
  const handler = vm.runInNewContext(source.slice(start, end) + '\nhandleDashboardRequest', context);
  const result = await handler({ url: '/api/not-registered', method: 'POST', headers: { host: 'fixture' } }, { once() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 404, body: { error: 'route_not_registered' } });
  assert.deepEqual(calls, []);
});

test('GATE_WRITER_LEAK: production INSERT command text exists only in the authority writer', () => {
  const root = new URL('../ops/', import.meta.url), hits = [];
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'tests' || entry.name === 'node_modules') continue;
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.mjs') && /INSERT\s+(?:IGNORE\s+)?INTO\s+persistent_agent_command\b/i.test(readFileSync(path, 'utf8'))) hits.push(path.pathname);
    }
  }
  visit(root);
  assert.equal(hits.length, 1, hits.join('\n'));
  assert.ok(hits[0].endsWith('/command-queue-writer.mjs'));
});
