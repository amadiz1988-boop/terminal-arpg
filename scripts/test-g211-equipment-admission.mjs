// F146 (J-D6 slice A): /api/session non-entry views (the page uses view=equipment on character select).
// Rule under test: classify and admit BEFORE any cold SQL read, and answer only what the consumer reads.
//   (a) no session / no character / foreign character id / pool at its existing limit  -> 0 cold reads
//   (b) non-entry reply carries account + supportSession + equipment only (consumer table: REPORT.md)
//   (c) entry reply is unchanged key for key (green before and after the change)
// The real route block is executed (TS-AST slice, same technique as test-local-admin-player-session.mjs);
// every dependency that reads the database goes through one counted fake transport under the real
// createDashboardDatabase, so "cold reads" are statements that reached the transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createDashboardDatabase} from '../ops/ro-stack/dashboard-db.mjs';
import * as monitor from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {ITEM_ACTIONS} from '../ops/ro-stack/command-table.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const nodes = [];
(function visit(node) { nodes.push(node); ts.forEachChild(node, visit); })(ast);
const sessionRoute = nodes.find(n => ts.isIfStatement(n) && n.expression.getText(ast) === "url.pathname === '/api/session'").getText(ast);

const OWN = {accountId: 7, username: 'fixture_user', sex: 'M', characterId: 22, characterName: 'Fixture', classId: 4, hair: 3, hairColor: 2,
  baseLevel: 50, jobLevel: 20};
const QUEUE_FULL = {status: 503, body: {error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL'}, headers: {'retry-after': '1'}};

function harness({poolSize = 2, queueLimit = 1} = {}) {
  const database = createDashboardDatabase({host: 'x', port: 1, user: 'x', password: 'x', database: 'x', poolSize, queueLimit});
  const statements = [];
  const holds = [];
  const connection = {
    release() {},
    query(statement) {
      statements.push(statement);
      const rows = /FROM inventory/.test(statement) ? [[1101, 2, 1, 0]] : [];
      const hold = holds.shift();
      return hold ? hold.promise.then(() => [rows, []]) : Promise.resolve([rows, []]);
    },
  };
  database.pool.getConnection = async () => connection;
  const read = (text) => database.queryText(text);
  // Fill the pool's whole existing limit (connectionLimit + queueLimit) with statements that do not finish.
  async function fillToLimit() {
    const gates = [];
    for (let i = 0; i < poolSize + queueLimit; i += 1) {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      holds.push({promise});
      gates.push({release, done: read(`SELECT ${i} FROM held`)});
    }
    await new Promise(resolve => setImmediate(resolve));
    return async () => { for (const g of gates) g.release(); await Promise.all(gates.map(g => g.done)); };
  }
  const identity = (name) => ({
    view: async (account = null) => {
      if (account && !account.supportSessionId) await read(`SELECT * FROM ${name}_identity WHERE account_id=${account.accountId}`);
      return {configured: true, linked: false, identity: null, managementAllowed: Boolean(account && !account.supportSessionId)};
    },
  });
  async function call(path, account, {support = null, extra = {}} = {}) {
    let reply;
    const context = {
      url: new URL('http://localhost' + path), account, request: {headers: {}}, response: {},
      json: (_response, status, data, headers = {}) => { reply = {status, data, headers}; return reply; },
      supportRequestContext: support, supportContextView: s => ({...s}),
      isAdminSurfaceHost: () => false,
      discordAccountAuth: identity('discord'), googleAccountAuth: identity('google'),
      pushReadModel: {snapshot: () => null}, // cold fixture has no pushed Native appearance
      queryCharacter: async (accountId, characterId) => {
        await read(`SELECT * FROM \`char\` WHERE account_id=${accountId} AND char_id=${characterId}`);
        return {charId: characterId, name: 'Fixture'};
      },
      queryEquipment: async (characterId) => {
        const output = await read(`SELECT nameid,equip,amount,refine FROM inventory WHERE char_id=${Number(characterId)} AND equip<>0;`);
        return output.split('\n').filter(Boolean).map(line => {
          const [itemId, equipMask, amount, refine] = line.split('\t').map(Number);
          return {itemId, equipMask, slot: 'rightHand', amount, refine, aegisName: null, name: 'fixture'};
        });
      },
      combatSseStateForAccount: async () => ({enabled: false, eligible: false, transport: 'polling'}),
      accountCharacterReleaseUsed: async (accountId) => { await read(`SELECT 1 FROM release WHERE account_id=${accountId}`); return false; },
      accountHasPassword: async () => true,
      characterAutonomyEligibility: () => ({eligible: false}),
      publicObservationPolicy: () => ({mode: 'fixture'}),
      webExperienceTelemetry: {publicConfig: () => ({enabled: false})},
      ITEM_ACTIONS, // same source as dashboard.mjs (command-table.mjs), not a copy
      databasePool: database, DB_QUEUE_FULL_REPLY: QUEUE_FULL, ...extra,
    };
    await vm.runInNewContext(`(async () => {${sessionRoute}})()`, context, {timeout: 1000});
    // the route runs in a vm realm: compare plain JSON, as the client would receive it
    return JSON.parse(JSON.stringify(reply));
  }
  return {database, statements, call, fillToLimit};
}

const FORBIDDEN_FOR_NON_ENTRY = ['discord', 'google', 'combatSse', 'observationPolicy', 'webExperienceTelemetry',
  'character', 'characterRelease', 'credentials', 'characterAutonomy'];

// ---- (a) admission: zero cold reads before the request is classified as worth reading -------------------------
test('(a) no session: equipment view answers without any cold read', {timeout: 10000}, async () => {
  for (const view of ['equipment', '']) {
    const h = harness();
    const reply = await h.call(`/api/session${view ? '?view=' + view : ''}`, null);
    assert.equal(reply.status, 200);
    assert.equal(h.statements.length, 0, `view=${view || '(none)'} issued: ${h.statements.join(' | ')}`);
    assert.equal(reply.data.account, null);
    assert.deepEqual(reply.data.equipment, []);
  }
});

test('(a) session without a selected character: no cold read', {timeout: 10000}, async () => {
  const h = harness();
  const reply = await h.call('/api/session?view=equipment', {...OWN, characterId: null, characterName: null});
  assert.equal(reply.status, 200);
  assert.equal(h.statements.length, 0, h.statements.join(' | '));
  assert.deepEqual(reply.data.equipment, []);
});

test('(a) a character id named by the request is never read; only the session character is', {timeout: 10000}, async () => {
  const h = harness();
  const reply = await h.call('/api/session?view=equipment&char_id=999&characterId=999&charId=999', OWN);
  assert.equal(reply.status, 200);
  const inventory = h.statements.filter(s => /FROM inventory/.test(s));
  assert.equal(inventory.length, 1);
  assert.match(inventory[0], /char_id=22\b/);
  assert.equal(h.statements.some(s => /999/.test(s)), false);
});

test('(a) pool at its existing limit: refused in the existing 503 DB_QUEUE_FULL shape with zero new cold reads', {timeout: 10000}, async () => {
  for (const path of ['/api/session?view=equipment', '/api/session']) {
    const h = harness();
    const release = await h.fillToLimit();
    const before = h.statements.length;
    const reply = await h.call(path, OWN);
    const issued = h.statements.slice(before);
    await release();
    assert.deepEqual(issued, [], `${path} issued: ${issued.join(' | ')}`);
    assert.equal(reply.status, 503);
    assert.deepEqual(reply.data, {error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL'});
    assert.equal(reply.headers['retry-after'], '1');
  }
});

test('(a) below the limit the same request is admitted and costs exactly one read (the equipment rows)', {timeout: 10000}, async () => {
  const h = harness();
  const reply = await h.call('/api/session?view=equipment', OWN);
  assert.equal(reply.status, 200);
  assert.equal(h.statements.length, 1, h.statements.join(' | '));
  assert.match(h.statements[0], /FROM inventory WHERE char_id=22\b/);
  assert.equal(reply.data.equipment.length, 1);
});

test('(a) the pool reports saturation exactly at connectionLimit + queueLimit and recovers', {timeout: 10000}, async () => {
  const database = createDashboardDatabase({host: 'x', port: 1, user: 'x', password: 'x', database: 'x', poolSize: 2, queueLimit: 3});
  const finish = [];
  database.pool.getConnection = async () => ({release() {}, query: () => new Promise(resolve => finish.push(resolve)).then(() => [[], []])});
  assert.equal(database.saturated(), false);
  const pending = [], seen = [];
  for (let i = 0; i < 5; i += 1) {
    pending.push(database.queryText(`SELECT ${i}`));
    await new Promise(resolve => setImmediate(resolve));
    seen.push(database.saturated());
  }
  assert.deepEqual(seen, [false, false, false, false, true]);
  for (const resolve of finish) resolve();
  await Promise.all(pending);
  assert.equal(database.saturated(), false);
});

test('(a) view=equipment counts as a connection attempt so a pool rejection mid-flight is still the coded 503', () => {
  const get = (path) => ({url: new URL('http://localhost' + path), method: 'GET'});
  assert.equal(monitor.connectionAttemptPath(...Object.values(get('/api/session?view=equipment'))), true);
  assert.equal(monitor.connectionAttemptPath(...Object.values(get('/api/session?view=entry'))), true);
  const error = new Error('Queue limit reached.');
  assert.deepEqual(monitor.queueFullResponse(error, new URL('http://localhost/api/session?view=equipment'), 'GET'), QUEUE_FULL);
});

// ---- (b) payload: non-entry replies carry what the consumers read, nothing else --------------------------------
test('(b) non-entry reply is exactly account + supportSession + equipment', {timeout: 10000}, async () => {
  for (const path of ['/api/session?view=equipment', '/api/session']) {
    const h = harness();
    const reply = await h.call(path, OWN);
    assert.equal(reply.status, 200);
    assert.deepEqual(Object.keys(reply.data), ['account', 'supportSession', 'equipment'], path);
    for (const key of FORBIDDEN_FOR_NON_ENTRY) assert.equal(Object.hasOwn(reply.data, key), false, `${path} still has ${key}`);
    // what hydrateCharacterSelectionEquipment (app.js) and the paper-doll resolver read
    assert.deepEqual(reply.data.account, {...OWN, adminSurface: false});
    assert.equal(reply.data.supportSession, null);
    assert.deepEqual(reply.data.equipment.map(item => [item.itemId, item.slot]), [[1101, 'rightHand']]);
    // the identity links and the combat rollout are not read at all
    assert.equal(h.statements.some(s => /discord_identity|google_identity/.test(s)), false);
  }
});

test('(b) support session context stays on non-entry replies (player-scenario-runner reads it)', {timeout: 10000}, async () => {
  const h = harness();
  const support = {supportSessionId: 's1', actorAdminId: 'a', effectiveCharId: 22};
  const reply = await h.call('/api/session', {...OWN, supportSessionId: 's1'}, {support});
  assert.deepEqual(reply.data.supportSession, support);
});

// ---- (c) entry reply: identical key for key, before and after -------------------------------------------------
test('(c) entry reply with a session: every key and value as before', {timeout: 10000}, async () => {
  const h = harness();
  const reply = await h.call('/api/session?view=entry', OWN);
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.data), ['account', 'supportSession', 'character', 'characterRelease', 'credentials',
    'characterAutonomy', 'observationPolicy', 'itemActions', 'combatSse', 'webExperienceTelemetry', 'discord', 'google']);
  assert.deepEqual(reply.data, {
    account: {...OWN, adminSurface: false}, supportSession: null,
    character: {charId: 22, name: 'Fixture'}, characterRelease: {used: false},
    credentials: {password: true, google: false, discord: false}, characterAutonomy: {eligible: false},
    observationPolicy: {mode: 'fixture'}, itemActions: ITEM_ACTIONS, combatSse: null, webExperienceTelemetry: {enabled: false},
    discord: {configured: true, linked: false, identity: null, managementAllowed: true},
    google: {configured: true, linked: false, identity: null, managementAllowed: true},
  });
  assert.equal(Object.hasOwn(reply.data, 'equipment'), false);
});

test('(c) entry reply without a session: every key and value as before', {timeout: 10000}, async () => {
  const h = harness();
  const reply = await h.call('/api/session?view=entry', null);
  assert.deepEqual(Object.keys(reply.data), ['account', 'supportSession', 'character', 'observationPolicy', 'itemActions', 'combatSse',
    'webExperienceTelemetry', 'discord', 'google']);
  assert.deepEqual(reply.data, {
    account: null, supportSession: null, character: null, observationPolicy: {mode: 'fixture'}, itemActions: ITEM_ACTIONS,
    combatSse: null, webExperienceTelemetry: {enabled: false},
    discord: {configured: true, linked: false, identity: null, managementAllowed: false},
    google: {configured: true, linked: false, identity: null, managementAllowed: false},
  });
});

test('(c) entry reply for a support session: password probe skipped, link views as before', {timeout: 10000}, async () => {
  const h = harness();
  const support = {supportSessionId: 's1'};
  const reply = await h.call('/api/session?view=entry', {...OWN, supportSessionId: 's1'}, {support});
  assert.deepEqual(reply.data.credentials, {password: false, google: false, discord: false});
  assert.deepEqual(reply.data.supportSession, support);
  assert.equal(reply.data.combatSse, null);
});
