import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loginTestPlayer} from '../ops/ro-stack/test-player-login.mjs';
import {GameClient} from '../ops/ro-stack/tests/player-tooling/lib/game-client.mjs';

const identity = {accountId: 900001, charId: 190001, username: 'g8l_cli_test', isTest: true};
const frame = (seq, f, t = seq === 1 ? 'full' : 'delta') => ({v: 1, t, cid: identity.charId, epoch: 'native-one', seq, f});
function harness(options = {}) {
  const requests = [], output = [];
  let controller;
  const body = new ReadableStream({start(c) { controller = c; }});
  const push = (type, value) => controller.enqueue(new TextEncoder().encode(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`));
  const full = () => push('full', frame(1, {phase: 'IDLE', hp: [40, 40], sp: [10, 10], map: 'g8l_hub', standbyReason: 'MANUAL_STOP'}));
  const fetcher = async (url, request = {}) => {
    const path = new URL(url).pathname;
    requests.push({path, ...request});
    if (path === '/api/account') return Response.json({account: {accountId: identity.accountId}, testIdentity: options.marker === false ? undefined : identity},
      {headers: {'set-cookie': 'ro_session=secret-cookie; HttpOnly; Path=/'}});
    if (path === '/api/session') return Response.json({account: {accountId: identity.accountId, username: identity.username,
      characterId: options.foreign ? 150069 : identity.charId}});
    if (path === '/api/state-stream') {
      full();
      return new Response(body, {headers: {'content-type': 'text/event-stream'}});
    }
    if (path === '/api/automation' || path === '/api/world-map-teleport') {
      const payload = JSON.parse(request.body), commandId = payload.commandId;
      if (options.onPost) await options.onPost({push, commandId, payload});
      return Response.json({accepted: true, commandId}, {status: 202});
    }
    throw Error('UNEXPECTED_FETCH');
  };
  const client = new GameClient({origin: 'http://127.0.0.1:8788', fetcher, emit: row => output.push(row), deadlineMs: 1000});
  return {client, requests, output, push, full, controller};
}

for (const row of ['', '900001\t190001\t0\tg8l_cli_test', '900001\t150069\t1\tg8l_cli_test',
  '900001\t150075\t1\tg8l_cli_test', '0\t190001\t1\tg8l_cli_test']) {
  test(`server test login refuses before password/session work: ${row || 'absent'}`, async () => {
    let called = false;
    await assert.rejects(loginTestPlayer({sql: async () => row, escapeSql: x => x}, identity.username,
      async () => { called = true; return {}; }), /TEST_PLAYER_REQUIRED/);
    assert.equal(called, false);
  });
}

test('server gate uses persisted flag and existing primary-character relationship; returns verified marker', async () => {
  const queries = [];
  const result = await loginTestPlayer({sql: async sql => {queries.push(sql); return '900001\t190001\t1\tg8l_cli_test';}, escapeSql: x => x},
    identity.username, async () => ({account: {accountId: 900001}, token: 'secret', registered: false}));
  assert.deepEqual(result.testIdentity, identity);
  assert.match(queries[0], /web_account_flags/);
  assert.match(queries[0], /char_num=0/);
  assert.equal(queries.length, 1);
  await assert.rejects(loginTestPlayer({sql: async () => '900001\t190001\t1\tg8l_cli_test', escapeSql: x => x},
    identity.username, async () => ({account: {accountId: 900002}})), /TEST_PLAYER_REQUIRED/);
});

test('real gate is wired inside the existing throttled login callback and marker is returned', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf("if (url.pathname === '/api/account' && request.method === 'POST')"), source.indexOf('if (await handleAdminFixtureNavigationRequest'));
  assert.match(handler, /body\.testOnly === true/);
  assert.match(handler, /loginTestPlayer/);
  assert.match(handler, /testIdentity: result\.testIdentity/);
  assert.ok(handler.indexOf('attemptLogin') < handler.indexOf('loginTestPlayer'));
});

for (const options of [{marker: false}, {foreign: true}]) test('CLI fails closed on old server or foreign session before subscribing', async () => {
  const h = harness(options);
  try {
    await assert.rejects(h.client.login(identity.username, 'secret-password'), /TEST_PLAYER_REQUIRED/);
    assert.equal(h.requests.some(r => r.path === '/api/state-stream'), false);
  } finally {h.client.close();}
});

test('login/status use actual Native projection and status formatter, never cold HP or repeated reads', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const status = h.client.status();
    assert.equal(status.state, '待機中');
    assert.deepEqual(status.hp, [40, 40]);
    assert.deepEqual(status.sp, [10, 10]);
    assert.equal(status.map, 'g8l_hub');
    assert.equal(status.charId, identity.charId);
    const count = h.requests.length;
    h.client.status(); h.client.status();
    assert.equal(h.requests.length, count);
    assert.equal(h.requests[0].body.includes('"testOnly":true'), true);
    assert.equal(h.requests[2].headers.get('cookie'), 'ro_session=secret-cookie');
    assert.doesNotMatch(JSON.stringify(h.output), /secret-password|secret-cookie|ro_session|x-state-token/);
  } finally {h.client.close();}
});

test('202 is acceptance only, SSE can finish before HTTP, and command uses the stream token', async () => {
  const h = harness({onPost: async ({push, commandId}) => {
    push('delta', frame(2, {phase: 'AUTO_FARM'}));
    push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId, status: 'CONFIRMED', action: 'stop_farm'}});
  }});
  try {
    await h.client.login(identity.username, 'secret-password');
    const result = await h.client.command('stop');
    assert.equal(result.status, 'CONFIRMED');
    assert.equal(h.client.status().state, '掛機中');
    const post = h.requests.find(r => r.path === '/api/automation');
    assert.equal(JSON.parse(post.body).action, 'stop');
    assert.ok(post.headers.get('x-state-token'));
    assert.equal(h.requests.filter(r => r.method === 'POST').length, 2);
  } finally {h.client.close();}
});

test('deadline reports checking without ending, polling or resending; late push still settles', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const done = h.client.command('start');
    const commandId = h.client.currentCommandId;
    h.client.checking(commandId);
    assert.equal(h.output.some(r => r.event === 'checking'), true);
    assert.equal(h.requests.filter(r => r.path === '/api/automation').length, 1);
    h.push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId, status: 'CONFIRMED', action: 'hunt', seq: 7, payload: {intentVersion: 2}}});
    h.push('delta', frame(2, {phase: 'SUPPLY', closedThrough: 6}));
    h.push('delta', frame(3, {phase: 'AUTO_FARM', closedThrough: 7, arv: {cmd: commandId, st: 'FARM_STARTED', rc: 'OK', closedThrough: 7}}));
    assert.equal((await done).status, 'CONFIRMED');
    assert.equal(h.client.status().state, '掛機中');
    assert.equal(h.requests.length, 4);
  } finally {h.client.close();}
});

test('gap closes instead of accepting stale state or issuing writes/reloads', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const ended = h.client.whenClosed;
    h.push('delta', frame(4, {phase: 'AUTO_FARM'}));
    await ended;
    assert.equal(h.client.status().state, null);
    await assert.rejects(h.client.command('start'), /NOT_CONNECTED/);
    assert.equal(h.requests.length, 3);
    assert.equal(h.output.some(r => r.event === 'disconnected' && r.lost === 1), true);
  } finally {h.client.close();}
});

test('watch stays on the same push and has no automatic fetch; unknown actions fail before POST', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    await h.client.watch(0);
    await assert.rejects(h.client.command('arbitrary_gm'), /UNKNOWN_ACTION/);
    await assert.rejects(h.client.command('supply'), /MANUAL_SUPPLY_UNAVAILABLE/);
    assert.equal(h.requests.length, 3);
  } finally {h.client.close();}
});
