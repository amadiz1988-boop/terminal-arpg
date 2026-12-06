// G8L-211 tw.play relay (Tokyo Caddy over WireGuard to the same Dashboard as play.g8land.com).
// Rule: a second public host must behave like the first — the player's own address reaches rate limits, and Google /
// Discord sign-in works on whichever configured host the player is on, with the whole flow on that one host's URI.
// Provider endpoints are faked; no network, database or Dashboard runtime is used.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { runInNewContext } from 'node:vm';
import { clientAddress } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { createGoogleAccountAuth, createGoogleRouteHandler } from '../ops/ro-stack/google-account-auth.mjs';
import { createDiscordAccountAuth } from '../ops/ro-stack/discord-account-auth.mjs';

const at = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });

test('client address: table of peers and proxy headers', () => {
  const rows = [
    // [peer, headers, expected, why]
    ['203.0.113.5', {}, '203.0.113.5', 'direct remote peer'],
    ['203.0.113.5', { 'x-forwarded-for': '198.51.100.1' }, '203.0.113.5', 'remote peer cannot forward'],
    ['203.0.113.5', { 'cf-connecting-ip': '198.51.100.1', 'cf-ray': 'r' }, '203.0.113.5', 'remote peer cannot claim cloudflare'],
    ['127.0.0.1', {}, '127.0.0.1', 'direct local'],
    ['127.0.0.1', { 'cf-connecting-ip': '198.51.100.2', 'cf-ray': 'r' }, '198.51.100.2', 'cloudflare tunnel'],
    ['127.0.0.1', { 'cf-connecting-ip': '198.51.100.2', 'cf-ray': 'r', 'x-forwarded-for': '10.0.0.9' }, '198.51.100.2', 'cloudflare wins over xff'],
    ['127.0.0.1', { 'cf-connecting-ip': '198.51.100.2' }, '127.0.0.1', 'cf ip without cf-ray is not trusted'],
    ['127.0.0.1', { 'cf-connecting-ip': '198.51.100.2', 'x-forwarded-for': '198.51.100.3' }, '198.51.100.3', 'relay: cf ip without ray ignored'],
    ['127.0.0.1', { 'cf-connecting-ip': ' ', 'cf-ray': 'r', 'x-forwarded-for': '198.51.100.3' }, '198.51.100.3', 'blank cf ip falls to relay'],
    ['127.0.0.1', { 'x-forwarded-for': '198.51.100.4' }, '198.51.100.4', 'tw.play relay'],
    ['127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.5' }, '198.51.100.5', 'relay appends the real peer last'],
    ['127.0.0.1', { 'x-forwarded-for': ' 6.6.6.6 ,  2001:db8::7 ' }, '2001:db8::7', 'ipv6 player, spaces'],
    ['127.0.0.1', { 'x-forwarded-for': '' }, '127.0.0.1', 'empty xff'],
    ['127.0.0.1', { 'x-forwarded-for': '1.2.3.4, ' }, '127.0.0.1', 'empty last hop'],
    ['::1', { 'x-forwarded-for': '198.51.100.6' }, '198.51.100.6', 'ipv6 loopback'],
    ['::ffff:127.0.0.1', { 'x-forwarded-for': '198.51.100.7' }, '198.51.100.7', 'mapped loopback'],
    ['127.0.0.2', { 'x-forwarded-for': '198.51.100.8' }, '127.0.0.2', 'only the listed loopbacks are local proxies'],
    [undefined, { 'x-forwarded-for': '198.51.100.9' }, 'unknown', 'no socket address'],
  ];
  for (const [peer, headers, expected, why] of rows) assert.equal(clientAddress(at(peer, headers)), expected, why);
  assert.equal(clientAddress({ socket: { remoteAddress: '127.0.0.1' } }), '127.0.0.1', 'no headers object');
});

const PLAY = 'https://play.example/auth/google/callback';
const TW = 'https://tw.play.example/auth/google/callback';
const json = (body) => ({ ok: true, json: async () => body });
const response = () => ({ status: 0, headers: {}, writeHead(s, h) { this.status = s; this.headers = h; }, end() {} });
const req = (host, cookie = '') => ({ headers: { host, cookie }, method: 'GET' });
function googleFixture(redirect) {
  const states = new Map(); const exchanged = [];
  const store = {
    async createState(row) { states.set(row.stateHash, row); },
    async consumeState(input) {
      const row = states.get(input.stateHash); assert.ok(row, 'state exists');
      assert.equal(row.redirectUri, input.redirectUri, 'state redeemed on the URI it was issued for');
      states.delete(input.stateHash); return { intent: row.intent, accountId: row.accountId };
    },
    async finish() { return { accountId: 7, registered: false }; },
  };
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('token')) { exchanged.push(new URLSearchParams(String(init.body)).get('redirect_uri')); return json({ access_token: 't', token_type: 'Bearer', scope: 'openid profile' }); }
    return json({ sub: '4242', name: 'P' });
  };
  const env = { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: redirect };
  const auth = createGoogleAccountAuth({ env, store, fetchImpl });
  return { auth, states, exchanged, handler: createGoogleRouteHandler({ auth, getAccount: async () => null, originAllowed: () => true }) };
}
async function signIn(fx, host) {
  const start = response();
  await fx.handler(new URL(`https://${host}/auth/google`), req(host), start);
  if (start.status !== 303) return { status: start.status };
  const location = new URL(start.headers.location);
  const state = location.searchParams.get('state');
  const browser = String(start.headers['set-cookie']).split(';')[0].split('=')[1];
  const done = response();
  await fx.handler(new URL(`https://${host}/auth/google/callback?code=x&state=${state}`), req(host, 'gi_google_flow=' + browser), done);
  return { status: done.status, redirectUri: location.searchParams.get('redirect_uri'), landed: done.headers.location, cookies: done.headers['set-cookie'] };
}

test('one configured URI: unchanged — its host signs in, the other host is refused', async () => {
  const fx = googleFixture(PLAY);
  assert.deepEqual(await signIn(fx, 'tw.play.example'), { status: 403 });
  const play = await signIn(fx, 'play.example');
  assert.equal(play.status, 303); assert.equal(play.redirectUri, PLAY); assert.equal(play.landed, '/?google=logged_in');
  assert.deepEqual(fx.exchanged, [PLAY]);
});

for (const [label, list] of [['space', `${PLAY} ${TW}`], ['comma', `${PLAY},${TW}`], ['comma+space, reversed', ` ${TW} , ${PLAY} `]]) {
  test(`two configured URIs (${label}): each host runs the whole flow on its own URI`, async () => {
    const fx = googleFixture(list);
    for (const [host, uri] of [['tw.play.example', TW], ['play.example', PLAY], ['TW.PLAY.EXAMPLE', TW]]) {
      const r = await signIn(fx, host);
      assert.equal(r.status, 303, host); assert.equal(r.redirectUri, uri, host); assert.equal(r.landed, '/?google=logged_in', host);
      assert.ok(r.cookies.some((c) => c.startsWith('ro_session=') && c.includes('Secure')), host);
      assert.equal(fx.exchanged.at(-1), uri, host);
    }
    assert.deepEqual(await signIn(fx, 'evil.example'), { status: 403 });
    assert.equal(fx.states.size, 0);
  });
}

test('a state issued on one host cannot be redeemed on the other', async () => {
  const fx = googleFixture(`${PLAY} ${TW}`);
  const start = response();
  await fx.handler(new URL('https://tw.play.example/auth/google'), req('tw.play.example'), start);
  const state = new URL(start.headers.location).searchParams.get('state');
  const browser = String(start.headers['set-cookie']).split(';')[0].split('=')[1];
  const done = response();
  await fx.handler(new URL(`https://play.example/auth/google/callback?code=x&state=${state}`), req('play.example', 'gi_google_flow=' + browser), done);
  assert.notEqual(done.headers.location, '/?google=logged_in');
  assert.deepEqual(fx.exchanged, []);
});

test('host match includes the port (local dev callback beside the public one)', async () => {
  const LOCAL = 'http://localhost:8788/auth/google/callback';
  const fx = googleFixture(`${TW} ${LOCAL}`);
  const r = await signIn(fx, 'localhost:8788');
  assert.equal(r.status, 303); assert.equal(r.redirectUri, LOCAL); assert.deepEqual(fx.exchanged, [LOCAL]);
  assert.deepEqual(await signIn(fx, 'localhost'), { status: 403 });
});

test('a typo in a later URI does not turn a foreign host into "not configured"', async () => {
  const fx = googleFixture(`${PLAY} https://tw.play.example/auth/google/typo`);
  assert.deepEqual(await signIn(fx, 'evil.example'), { status: 403 });
  assert.equal((await signIn(fx, 'play.example')).status, 303);
  assert.deepEqual(await signIn(fx, 'tw.play.example'), { status: 503 });
});

test('missing / blank redirect config stays unconfigured', async () => {
  for (const value of [undefined, '', '  ', ',']) {
    const auth = createGoogleAccountAuth({ env: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: value }, store: {} });
    assert.equal(auth.configured, false, String(value));
  }
});

test('discord: two URIs route by host; view and access check come from one flow', async () => {
  const D_PLAY = 'https://play.example/auth/discord/callback', D_TW = 'https://tw.play.example/auth/discord/callback';
  const rows = [];
  const auth = createDiscordAccountAuth({
    env: { DISCORD_CLIENT_ID: 'c', DISCORD_CLIENT_SECRET: 's', DISCORD_REDIRECT_URI: `${D_PLAY} ${D_TW}` },
    store: { async createState(row) { rows.push(row.redirectUri); }, async identity() { return null; } },
  });
  for (const [host, uri] of [['tw.play.example', D_TW], ['play.example', D_PLAY]]) {
    const begin = await auth.begin(req(host), 'LOGIN');
    assert.equal(new URL(begin.location).searchParams.get('redirect_uri'), uri, host);
  }
  assert.deepEqual(rows, [D_TW, D_PLAY]);
  await assert.rejects(auth.begin(req('evil.example'), 'LOGIN'), { message: 'discord_redirect_origin_mismatch' });
  assert.equal(auth.configured, true);
  assert.equal(auth.requiresAccessCheck, false);
  const account = { accountId: 1 };
  const view = await auth.view(account);
  assert.equal(view.configured, true);
  assert.equal(auth.connectionView(account), view);
});

// net-fixes: the Dashboard listens on the WireGuard address itself (no netsh portproxy). Rule: only the configured relay
// peer may name the player (its last X-Forwarded-For hop); loopback rules and every other peer are unchanged.
test('client address: relay peer from RO_DASHBOARD_RELAY_PEER', () => {
  const saved = process.env.RO_DASHBOARD_RELAY_PEER;
  try {
    const rows = [
      // [env, peer, headers, expected, why]
      ['10.88.0.1', '10.88.0.1', { 'x-forwarded-for': '198.51.100.4' }, '198.51.100.4', 'relay peer names the player'],
      ['10.88.0.1', '10.88.0.1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.5' }, '198.51.100.5', 'last hop only'],
      ['10.88.0.1', '10.88.0.1', { 'cf-connecting-ip': '6.6.6.6', 'cf-ray': 'r' }, '10.88.0.1', 'relay peer cannot claim cloudflare'],
      ['10.88.0.1', '10.88.0.1', { 'cf-connecting-ip': '6.6.6.6', 'cf-ray': 'r', 'x-forwarded-for': '198.51.100.6' }, '198.51.100.6', 'xff wins over cf from relay'],
      ['10.88.0.1', '10.88.0.1', {}, '10.88.0.1', 'no xff'],
      ['10.88.0.1', '10.88.0.1', { 'x-forwarded-for': '1.2.3.4, ' }, '10.88.0.1', 'empty last hop'],
      [' 10.88.0.1 ', '10.88.0.1', { 'x-forwarded-for': '198.51.100.7' }, '198.51.100.7', 'env is trimmed'],
      ['10.88.0.1', '10.88.0.9', { 'x-forwarded-for': '198.51.100.8' }, '10.88.0.9', 'another wg peer is its own address'],
      ['10.88.0.1', '203.0.113.5', { 'x-forwarded-for': '198.51.100.8' }, '203.0.113.5', 'remote peer still cannot forward'],
      ['10.88.0.1', '127.0.0.1', { 'cf-connecting-ip': '198.51.100.2', 'cf-ray': 'r' }, '198.51.100.2', 'loopback cloudflare unchanged'],
      ['10.88.0.1', '127.0.0.1', { 'x-forwarded-for': '198.51.100.3' }, '198.51.100.3', 'loopback relay (portproxy) unchanged'],
      ['', '10.88.0.1', { 'x-forwarded-for': '198.51.100.4' }, '10.88.0.1', 'blank env: no relay peer'],
      ['', '', { 'x-forwarded-for': '198.51.100.4' }, '', 'blank env never matches a blank socket address'],
      [undefined, '10.88.0.1', { 'x-forwarded-for': '198.51.100.4' }, '10.88.0.1', 'unset env: no relay peer'],
      ['10.88.0.1', undefined, { 'x-forwarded-for': '198.51.100.4' }, 'unknown', 'no socket address'],
      ['unknown', undefined, { 'x-forwarded-for': '198.51.100.4' }, 'unknown', 'missing peer never matches by its placeholder'],
    ];
    for (const [env, peer, headers, expected, why] of rows) {
      if (env === undefined) delete process.env.RO_DASHBOARD_RELAY_PEER; else process.env.RO_DASHBOARD_RELAY_PEER = env;
      assert.equal(clientAddress(at(peer, headers)), expected, why);
    }
  } finally {
    if (saved === undefined) delete process.env.RO_DASHBOARD_RELAY_PEER; else process.env.RO_DASHBOARD_RELAY_PEER = saved;
  }
});

// net-fixes: the real server block of dashboard.mjs (sliced, run with node:http). Rule: every Dashboard listener keeps idle
// sockets 65 s (> the relay's 60 s) with headersTimeout above it; the relay listener exists only when configured and keeps
// retrying its bind (address not up yet / held by the old portproxy) instead of crashing the Dashboard.
const dashSource = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8').replace(/\r\n/g, '\n');
const slice = (from, to) => { const a = dashSource.indexOf(from); const b = dashSource.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return dashSource.slice(a, b + to.length); };
function loadServers(env, fastTimer) {
  const logs = [];
  // the real block, from its comment to the relay listen, run beside a dashboardServer made the way the real declaration makes it
  const code = 'let dashboardShuttingDown = false;\n' + slice('// G8L-211 net-fixes: the Tokyo relay keeps idle', 'relayServer?.listen(port, relayHost);') +
    '\n({ dashboardServer, relayServer, stop: () => { dashboardShuttingDown = true; } })';
  const context = {
    createServer, process: { env }, port: env.PORT, console: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    setTimeout: (fn) => fastTimer(fn), dashboardServer: createServer((_q, r) => r.end('ok')),
  };
  return { ...runInNewContext(code, context), logs };
}
const get = (host, port) => new Promise((resolve, reject) => {
  const q = httpRequest({ host, port, path: '/api/probe', agent: false, headers: { connection: 'keep-alive' } }, (r) => { r.resume(); r.on('end', () => resolve(r.headers)); });
  q.on('error', reject); q.end();
});
const listen = (server, port, host) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
const close = (server) => new Promise((resolve) => (server?.listening ? server.close(() => resolve()) : resolve()));
const freePort = async () => { const s = createServer(); await listen(s, 0, '127.0.0.1'); const p = s.address().port; await close(s); return p; };

test('dashboard listeners: keep-alive 65 s / headers 66 s; no relay listener unless configured', { timeout: 20000 }, async () => {
  for (const relay of [undefined, '', '  ']) {
    const { dashboardServer, relayServer } = loadServers({ PORT: 0, RO_DASHBOARD_RELAY_HOST: relay }, () => assert.fail('no retry'));
    assert.equal(relayServer, null, JSON.stringify(relay));
    assert.equal(dashboardServer.keepAliveTimeout, 65000);
    assert.equal(dashboardServer.headersTimeout, 66000);
    assert.ok(dashboardServer.headersTimeout > dashboardServer.keepAliveTimeout);
  }
  const port = await freePort();
  const { dashboardServer, relayServer, stop } = loadServers({ PORT: port, RO_DASHBOARD_RELAY_HOST: '127.0.0.2' }, (fn) => setTimeout(fn, 20).unref());
  await listen(dashboardServer, port, '127.0.0.1');
  try {
    await new Promise((resolve) => (relayServer.listening ? resolve() : relayServer.once('listening', resolve)));
    assert.equal(relayServer.keepAliveTimeout, 65000);
    assert.equal(relayServer.headersTimeout, 66000);
    for (const host of ['127.0.0.1', '127.0.0.2']) assert.equal((await get(host, port))['keep-alive'], 'timeout=65', host);
  } finally { stop(); await close(dashboardServer); await close(relayServer); }
});

test('relay listener: address held by another listener -> one retry log per error, binds once it is free', { timeout: 20000 }, async () => {
  const port = await freePort();
  const holder = createServer((_q, r) => r.end('portproxy'));
  await listen(holder, port, '127.0.0.2');
  let retries = 0, releaseAfter = 3;
  const timer = (fn) => { retries += 1; if (retries === releaseAfter) holder.close(); return setTimeout(fn, 20); };
  let relayServer, logs, stop = () => {};
  try {
    ({ relayServer, logs, stop } = loadServers({ PORT: port, RO_DASHBOARD_RELAY_HOST: ' 127.0.0.2 ' }, timer));
    await new Promise((resolve) => (relayServer.listening ? resolve() : relayServer.once('listening', resolve)));
    assert.ok(retries >= releaseAfter, `retried ${retries}`);
    assert.deepEqual(logs.filter((l) => l.startsWith('DASHBOARD_RELAY_LISTEN_RETRY')), [`DASHBOARD_RELAY_LISTEN_RETRY 127.0.0.2:${port} EADDRINUSE`]);
    assert.ok(logs.includes(`RO multiplayer dashboard relay listener on http://127.0.0.2:${port}`));
    assert.equal((await get('127.0.0.2', port))['keep-alive'], 'timeout=65');
  } finally { stop(); await close(holder); await close(relayServer); }
});

test('relay listener: no retry after shutdown starts', { timeout: 20000 }, async () => {
  const port = await freePort();
  const holder = createServer();
  await listen(holder, port, '127.0.0.2');
  let scheduled = 0; let run;
  let relayServer, stop = () => {};
  try {
    ({ relayServer, stop } = loadServers({ PORT: port, RO_DASHBOARD_RELAY_HOST: '127.0.0.2' }, (fn) => { scheduled += 1; run = fn; return { unref() {} }; }));
    await new Promise((resolve) => relayServer.once('error', () => setImmediate(resolve)));
    stop(); await close(holder); run();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(relayServer.listening, false);
    assert.equal(scheduled, 1);
    relayServer.emit('error', Object.assign(new Error('late'), { code: 'EADDRINUSE' })); // a bind error arriving after shutdown
    assert.equal(scheduled, 1, 'no retry is scheduled once shutdown started');
  } finally { await close(holder); await close(relayServer); }
});

// net-fixes item 9 (explore-release R1c): the page ping measures the network only. Rule: GET/ANY /api/probe is answered by the
// request handler before its first await (Access check, OAuth routes, session lookup), from the real handleDashboardRequest.
test('/api/probe answers before any await in handleDashboardRequest', async () => {
  const start = dashSource.indexOf('async function handleDashboardRequest(request, response) {');
  const body = dashSource.slice(start, dashSource.indexOf('\n}\n', start));
  const probeAt = body.indexOf("if (url.pathname === '/api/probe') return json(response, 200, { ok: true });");
  assert.ok(probeAt > 0, 'probe early return present');
  assert.ok(probeAt < body.indexOf('await '), 'probe returns before the first await');
  assert.equal(body.split("'/api/probe'").length, 2, 'exactly one probe branch (the late one is gone)');
  // run the handler head up to the probe branch: a probe returns {ok:true} without touching anything awaited
  const head = body.slice(body.indexOf('{') + 1, probeAt) + "if (url.pathname === '/api/probe') return json(response, 200, { ok: true });\n  } catch (e) { throw e; }";
  for (const [path, expected] of [['/api/probe', { status: 200, body: { ok: true } }], ['/api/probe?x=1', { status: 200, body: { ok: true } }], ['/api/probe/', null], ['/api/probes', null]]) {
    let out = null;
    const fn = runInNewContext(`(async function (request, response) {${head}})`, {
      performance, URL, recordRequestMetric() {}, metricDomain() {}, json: (_r, status, b) => (out = { status, body: b }),
    });
    await fn({ url: path, headers: { host: 'play.example' } }, { once() {} });
    assert.deepEqual(JSON.parse(JSON.stringify(out)), expected, path);
  }
});

test('event-loop lag summary reports p50 beside p95 / p99 (ms)', () => {
  const fn = runInNewContext(slice('function eventLoopLagSummary(', '\n  return summary;\n}') + '\neventLoopLagSummary', {
    eventLoopDelay: { mean: 3e6, max: 9e7, percentile: (q) => ({ 50: 2e6, 95: 4e7, 99: 8e7 })[q], reset() {} }, Date,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(fn())), { meanMs: 3, p50Ms: 2, maxMs: 90, p95Ms: 40, p99Ms: 80 });
});
