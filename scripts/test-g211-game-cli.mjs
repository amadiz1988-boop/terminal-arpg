import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {parse} from 'parse5';
import {Readable, Writable} from 'node:stream';
import {runGameCli} from '../ops/ro-stack/tests/player-tooling/game-cli.mjs';
import {loginTestPlayer} from '../ops/ro-stack/account-is-test-login.mjs';
import {createWebAuthSession} from '../ops/ro-stack/web-auth-session.mjs';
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
    if (options.fetcher) {
      const response = await options.fetcher(path, request);
      if (response) return response;
    }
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

test('CLI dashboard scripts are the dependency-complete index.html subsequence', context => {
  const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
  const required = ['skill-family.js', 'state-delta.js', 'command-tracking.js', 'state-delta-commands.js'];
  const sources = new Map(required.map(name => [readFileSync(new URL(name, dashboard), 'utf8'), name]));
  const browserScripts = [];
  const visit = node => {
    if (node.tagName === 'script') {
      const src = node.attrs.find(attr => attr.name === 'src')?.value;
      if (src) browserScripts.push(new URL(src, 'http://dashboard.test').pathname.slice(1));
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(parse(readFileSync(new URL('index.html', dashboard), 'utf8')));
  const loaded = [], run = vm.runInContext;
  context.mock.method(vm, 'runInContext', (source, ...args) => {
    if (sources.has(source)) loaded.push(sources.get(source));
    return run(source, ...args);
  });
  const h = harness();
  try {
    for (const name of required) assert.equal(loaded.includes(name), true, `${name} dependency loaded`);
    assert.deepEqual(loaded, browserScripts.filter(name => required.includes(name)), 'browser order, no omissions or duplicates');
  } finally {h.client.close();}
});

test('CLI real skill full resolves baseline and keeps delta/heartbeat in the same isolated VM', {timeout: 5000}, async () => {
  const hostStateDelta = globalThis.StateDelta, hostTracking = globalThis.CommandTracking;
  const full = frame(1, {phase: 'IDLE', hp: [40, 40], sp: [10, 10], map: 'g8l_hub',
    skp: 3, sk: {reset: true, more: false, rows: [[1, 9, true]], removed: []}});
  const h = harness({fetcher: async path => path === '/api/state-stream'
    ? new Response(new ReadableStream({start(controller) {
      controller.enqueue(new TextEncoder().encode(`event: full\ndata: ${JSON.stringify(full)}\n\n`));
    }}), {headers: {'content-type': 'text/event-stream'}}) : null});
  try {
    await assert.doesNotReject(h.client.login(identity.username, 'secret-password'), 'real skill full must resolve baseline');
    assert.equal(h.client.delta.hasFull(), true);
    assert.equal(h.client.closed, false);
    assert.equal(h.client.status().nativeId, 'native-one:1');
    assert.deepEqual(h.client.status().hp, [40, 40]);
    assert.equal(h.client.state.derived.skillsReady, true);
    assert.equal(h.client.state.derived.basicSkillLevel, 9);
    assert.equal(h.client.state.derived.skillPoint, 3);
    h.client.stream.emit('delta', {data: JSON.stringify(frame(2, {hp: [35, 40],
      sk: {reset: false, more: false, rows: [[1, 10, false]], removed: []}}))});
    h.client.stream.emit('heartbeat', {data: JSON.stringify({cid: identity.charId, epoch: 'native-one', seq: 2})});
    assert.deepEqual(h.client.status().hp, [35, 40]);
    assert.equal(h.client.state.derived.basicSkillLevel, 10);
    assert.equal(h.client.status().nativeId, 'native-one:2');
    assert.equal(h.client.closed, false);
    assert.equal(h.output.some(row => row.event === 'disconnected'), false);
    assert.equal(h.requests.length, 3, 'no polling or reconnect');
    assert.equal(globalThis.StateDelta, hostStateDelta);
    assert.equal(globalThis.CommandTracking, hostTracking);
  } finally {h.client.close();}
});

for (const row of ['', '900001\t190001\t0\tg8l_cli_test', '900001\t150069\t1\tg8l_cli_test',
  '900001\t150075\t1\tg8l_cli_test', '0\t190001\t1\tg8l_cli_test']) {
  test(`server test login refuses before password/session work: ${row || 'absent'}`, async () => {
    let called = false;
    await assert.rejects(loginTestPlayer({sql: async () => row, escapeSql: x => x}, identity.username,
      async () => { called = true; return {}; }), /帳號或密碼錯誤/);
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
    identity.username, async () => ({account: {accountId: 900002}})), /帳號或密碼錯誤/);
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

const serverSource = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const serverAst = ts.createSourceFile('dashboard.mjs', serverSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
let loginHandler;
const findLogin = node => {
  if (ts.isIfStatement(node) && node.expression.getText(serverAst) === "url.pathname === '/api/account' && request.method === 'POST'")
    loginHandler = node.getText(serverAst);
  ts.forEachChild(node, findLogin);
};
findLogin(serverAst);

for (const testOnly of [undefined, false, true]) test(`actual login handler preserves ordinary login, testOnly=${testOnly}`, async () => {
  let calls = 0, flagReads = 0, sent;
  const realLogin = async (...args) => {calls++; assert.equal(args[0], identity.username); assert.equal(args[1], 'secret-password');
    return {account: {accountId: identity.accountId}, token: 'private-token', registered: false};};
  const bindings = {url: new URL('http://localhost/api/account'), request: {method: 'POST'}, response: {},
    requestBody: async () => ({username: identity.username, password: 'secret-password', testOnly}),
    webAuthSession: {attemptLogin: async (request, username, run) => ({limited: false, result: await run()})},
    serializedLoginOrRegister: realLogin, clientAddress: () => 'fixture', developerRegistrationAllowed: () => false,
    sql: async () => {flagReads++; return '900001\t190001\t1\tg8l_cli_test';}, escapeSql: x => x,
    loginTestPlayer, sessionCookie: () => 'private-cookie', json: (response, status, body) => {sent = {status, body};}};
  await vm.runInNewContext(`(async () => {${loginHandler}})()`, bindings, {timeout: 1000});
  assert.equal(calls, 1);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.account.accountId, identity.accountId);
  assert.equal(flagReads, testOnly === true ? 1 : 0);
  assert.equal(Object.hasOwn(sent.body, 'testIdentity'), testOnly === true);
});

test('202 alone cannot settle or synthesize behavior; only matching pushed result settles', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const done = h.client.command('stop');
    const commandId = h.client.currentCommandId;
    assert.equal(h.client.sd.commands.isTerminal(h.client.sd.commands.latest(commandId)), false);
    assert.equal(h.output.some(r => r.event === 'result'), false);
    h.push('command', {characterId: identity.charId, command: {commandId: 'someone-else', charId: identity.charId, status: 'CONFIRMED'}});
    h.push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId, status: 'CONFIRMED', seq: 8}});
    const result = await done;
    assert.equal(result.commandId, commandId);
    assert.equal(result.commandSeq, 8);
    assert.equal(result.epoch, 'native-one');
    assert.equal(result.seq, 1);
    assert.equal(h.client.status().state, '待機中');
  } finally {h.client.close();}
});

test('tree uses the exact existing player travel address and hub payload', async () => {
  const h = harness({onPost: async ({push, commandId, payload}) => {
    assert.equal(payload.mapId, 'g8l_hub');
    assert.equal(payload.requestId, commandId);
    push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId, status: 'CONFIRMED'}});
    push('delta', frame(2, {map: 'g8l_hub', mode: 'PERSISTENT_IDLE'}));
  }});
  try {
    await h.client.login(identity.username, 'secret-password');
    assert.equal((await h.client.command('回世界樹')).status, 'CONFIRMED');
    assert.equal(h.requests.at(-1).path, '/api/world-map-teleport');
  } finally {h.client.close();}
});

for (const type of ['taken', 'degraded', 'reject']) test(`stream ${type} locks writes and does not reconnect`, async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    h.push(type, {cid: identity.charId});
    await h.client.whenClosed;
    await assert.rejects(h.client.command('stop'), /NOT_CONNECTED/);
    assert.equal(h.requests.length, 3);
  } finally {h.client.close();}
});

test('oversize SSE frame is bounded and closes with explicit loss', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    h.push('delta', frame(2, {map: 'x'.repeat(128 * 1024)}));
    await h.client.whenClosed;
    assert.equal(h.output.at(-1).event, 'disconnected');
    assert.equal(h.output.at(-1).lost, 1);
  } finally {h.client.close();}
});

test('CLI stdin/stdout is NDJSON; parser errors never echo user input or credential values', async () => {
  let text = '';
  await runGameCli({input: Readable.from(['help\nunknown secret-password\nquit\n']),
    output: new Writable({write(chunk, encoding, callback) {text += chunk; callback();}}),
    env: {G211_GAME_ORIGIN: 'http://127.0.0.1:8788', G211_TEST_PASSWORD: 'secret-password'}});
  const rows = text.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows[0].event, 'help');
  assert.equal(rows[1].code, 'UNKNOWN_ACTION');
  assert.doesNotMatch(text, /secret-password/);
});

test('pushed terminal completes even while POST headers remain pending', {timeout: 1500}, async () => {
  let release;
  const pending = new Promise(resolve => {release = resolve;});
  const h = harness({onPost: async ({push, commandId}) => {
    push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId, status: 'CONFIRMED'}});
    await pending;
  }});
  try {
    await h.client.login(identity.username, 'secret-password');
    assert.equal((await h.client.command('stop')).status, 'CONFIRMED');
  } finally {release(); h.client.close();}
});

test('tree completes on Native map/mode without a command row', async () => {
  const h = harness({onPost: async ({push}) => push('delta', frame(2, {map: 'g8l_hub', mode: 'PERSISTENT_IDLE'}))});
  try {
    await h.client.login(identity.username, 'secret-password');
    assert.equal((await h.client.command('tree')).status, 'ARRIVED');
    assert.equal(h.output.at(-1).event, 'arrival');
    const count = h.requests.length;
    await h.client.command('tree');
    assert.equal(h.requests.length, count, 'already on the pushed hub does not send travel');
  } finally {h.client.close();}
});

for (const settled of ['stopped_only', 'closed', 'ended']) test(`tree HTTP ${settled} is admission, never a fake pushed result`, async () => {
  const h = harness({fetcher: async path => path === '/api/world-map-teleport'
    ? Response.json({settled, code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'}, {status: 409}) : null});
  try {
    await h.client.login(identity.username, 'secret-password');
    assert.equal(await h.client.command('tree'), null);
    const row = h.output.find(row => row.event === 'admission');
    assert.equal(row.outcome, settled === 'closed' ? 'UNKNOWN_CLOSED' : 'REJECTED');
    assert.equal(h.output.some(row => row.event === 'result'), false);
    assert.equal(h.client.status().state, '待機中');
  } finally {h.client.close();}
});

test('authoritative full clears omitted HP/SP/map rather than keeping old live values', async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    h.client.stream.emit('full', {data: JSON.stringify(frame(2, {phase: 'IDLE'}, 'full'))});
    assert.deepEqual(h.client.status().hp, [null, null]);
    assert.deepEqual(h.client.status().sp, [null, null]);
    assert.equal(h.client.status().map, null);
  } finally {h.client.close();}
});

test('old stream callbacks cannot close or repaint an explicit new login', async () => {
  const h = harness(), next = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const old = h.client.stream;
    const oldCommand = h.client.command('stop');
    h.client.close();
    h.client.fetcher = next.client.fetcher;
    await h.client.login(identity.username, 'secret-password');
    old.emit('taken', {data: '{}'});
    old.emit('error', {});
    assert.equal(await oldCommand, null);
    assert.equal(h.client.closed, false);
    assert.equal(h.client.status().state, '待機中');
  } finally {h.client.close(); next.client.close();}
});

test('silent socket watchdog invalidates state without fetch or reconnect', async context => {
  context.mock.timers.enable({apis: ['setTimeout']});
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    context.mock.timers.tick(30_000);
    await h.client.whenClosed;
    assert.equal(h.client.status().state, null);
    assert.equal(h.requests.length, 3);
    assert.equal(h.output.at(-1).code, 'PUSH_SILENT');
  } finally {h.client.close(); context.mock.timers.reset();}
});

test('non-test gate denial is indistinguishable from bad password and counts towards existing failures', async () => {
  let failures = 0;
  const auth = createWebAuthSession({clientAddress: () => 'fixture', consumeRateLimit: () => true,
    loginFailures: {isBlocked: () => false, recordFailure: () => {failures++;}}});
  await assert.rejects(auth.attemptLogin({}, identity.username, () => loginTestPlayer({sql: async () => '', escapeSql: x => x},
    identity.username, () => assert.fail('must not run ordinary login'))), /帳號或密碼錯誤/);
  assert.equal(failures, 1);
});

test('synthetic login/status/start/watch/stop/idle uses one stream and two player posts', async context => {
  const h = harness({onPost: async ({push, commandId, payload}) => {
    if (payload.action === 'start') {
      push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId,
        status: 'CONFIRMED', action: 'hunt', seq: 7, payload: {intentVersion: 2}}});
      push('delta', frame(2, {phase: 'AUTO_FARM', closedThrough: 7,
        arv: {cmd: commandId, st: 'FARM_STARTED', rc: 'OK', closedThrough: 7}}));
    } else {
      push('delta', frame(3, {phase: 'IDLE', standbyReason: 'MANUAL_STOP'}));
      push('command', {characterId: identity.charId, command: {commandId, charId: identity.charId,
        status: 'CONFIRMED', action: 'stop_farm', seq: 8}});
    }
  }});
  try {
    await h.client.login(identity.username, 'secret-password');
    h.output.push({event: 'status', ...h.client.status()});
    await h.client.command('開始掛機');
    await h.client.watch(0);
    assert.equal(h.client.status().state, '掛機中');
    await h.client.command('停止');
    h.output.push({event: 'status', ...h.client.status()});
    assert.equal(h.client.status().state, '待機中');
    assert.equal(h.requests.length, 5);
    for (const row of h.output) context.diagnostic(JSON.stringify({source: 'SYNTHETIC', ...row}));
  } finally {h.client.close();}
});

test('CLI rejects oversized input and marks output backpressure explicitly', async () => {
  let text = '';
  await runGameCli({input: Readable.from(['x'.repeat(4097) + '\n']),
    output: new Writable({write(chunk, encoding, callback) {text += chunk; callback();}}),
    env: {G211_GAME_ORIGIN: 'http://127.0.0.1:8788'}});
  assert.equal(JSON.parse(text).code, 'INPUT_TOO_LARGE');
  let ended;
  await runGameCli({input: Readable.from(['help\n']), output: {writableLength: 256 * 1024,
    write: () => assert.fail('must not grow the full output buffer'), end: text => {ended = JSON.parse(text);}},
  env: {G211_GAME_ORIGIN: 'http://127.0.0.1:8788'}});
  assert.equal(ended.code, 'OUTPUT_BACKPRESSURE');
  assert.equal(ended.lost, 1);
});

for (const status of ['ACCEPTED', 'CONFIRMED']) test(`tree ${status} receipt alone cannot replace pushed arrival`, async () => {
  const h = harness();
  try {
    await h.client.login(identity.username, 'secret-password');
    const done = h.client.command('tree'), commandId = h.client.currentCommandId;
    h.client.stream.emit('command', {data: JSON.stringify({characterId: identity.charId,
      command: {commandId, charId: identity.charId, status}})});
    h.client.checking(commandId);
    assert.equal(h.output.some(row => row.event === 'result'), false);
    assert.equal(h.output.at(-1).event, 'checking');
    h.client.stream.emit('delta', {data: JSON.stringify(frame(2, {map: 'g8l_hub', mode: 'PERSISTENT_IDLE'}))});
    assert.equal((await done).status, status === 'CONFIRMED' ? 'CONFIRMED' : 'ARRIVED');
  } finally {h.client.close();}
});
