// G8L-211 tw.play relay (Tokyo Caddy over WireGuard to the same Dashboard as play.g8land.com).
// Rule: a second public host must behave like the first — the player's own address reaches rate limits, and Google /
// Discord sign-in works on whichever configured host the player is on, with the whole flow on that one host's URI.
// Provider endpoints are faked; no network, database or Dashboard runtime is used.
import assert from 'node:assert/strict';
import test from 'node:test';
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
