// Bounded source test for Google sign-in, OAuth self-registration and the
// character-autonomy eligibility rule (CI-824, 2026-10-02). Provider endpoints
// are faked; no network, database or Dashboard runtime is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createGoogleOAuth, googleIdentityFromUserInfo, googleAvatarUrl, GOOGLE_SCOPE } from '../ops/ro-stack/google-oauth.mjs';
import { createGoogleAccountAuth, createGoogleRouteHandler, GOOGLE_ERRORS } from '../ops/ro-stack/google-account-auth.mjs';
import { characterAutonomyEligibility, oauthStateHash } from '../ops/ro-stack/oauth-account-auth.mjs';
import { IdentityError } from '../ops/ro-stack/account-external-identity.mjs';

const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'server-only-secret', GOOGLE_REDIRECT_URI: 'https://game.example/auth/google/callback' };
const json = (body, ok = true) => ({ ok, json: async () => body });
const response = () => ({ status: 0, headers: {}, body: '', writeHead(s, h) { this.status = s; this.headers = h; }, end(b = '') { this.body = b; } });
const req = (extra = {}) => ({ headers: { host: 'game.example', cookie: '', ...extra.headers }, method: extra.method ?? 'GET' });

test('google client is unconfigured without credentials or with a foreign callback path', () => {
  assert.equal(createGoogleOAuth({}).configured, false);
  assert.equal(createGoogleOAuth({ clientId: 'a', clientSecret: 'b', redirectUri: 'https://game.example/auth/discord/callback' }).configured, false);
  assert.equal(createGoogleOAuth({ clientId: 'a', clientSecret: 'b', redirectUri: 'http://evil.example/auth/google/callback' }).configured, false);
  assert.throws(() => createGoogleOAuth({}).authorizationUrl('s'), { message: 'google_oauth_not_configured' });
});
test('authorization url requests only openid profile', () => {
  const url = new URL(createGoogleOAuth({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: 'x', redirectUri: env.GOOGLE_REDIRECT_URI }).authorizationUrl('state'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('scope'), GOOGLE_SCOPE);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), env.GOOGLE_REDIRECT_URI);
  assert.ok(!url.toString().includes('email'));
});
test('token exchange rejects bad payloads and redacts provider failures', async () => {
  const make = (fetchImpl) => createGoogleOAuth({ clientId: 'a', clientSecret: 'secret', redirectUri: env.GOOGLE_REDIRECT_URI, fetchImpl });
  assert.equal(await make(async () => json({ access_token: 't', token_type: 'Bearer', scope: 'openid https://www.googleapis.com/auth/userinfo.profile' })).exchangeCode('c'), 't');
  await assert.rejects(make(async () => json({ access_token: 't', token_type: 'Bearer', scope: 'profile' })).exchangeCode('c'), { message: 'google_token_invalid' });
  await assert.rejects(make(async () => json({ access_token: '', token_type: 'Bearer', scope: 'openid' })).exchangeCode('c'), { message: 'google_token_invalid' });
  await assert.rejects(make(async () => json({ error: 'secret leak' }, false)).exchangeCode('c'), (error) => error.message === 'google_token_exchange_failed' && !String(error.stack).includes('secret leak'));
});
test('identity uses the stable subject and filters avatars', async () => {
  const identity = googleIdentityFromUserInfo({ sub: '1234567890', name: '測試玩家', picture: 'https://lh3.googleusercontent.com/a/abc', email: 'x@example.com' });
  assert.deepEqual({ ...identity }, { provider: 'google', providerUserId: '1234567890', displayName: '測試玩家', avatarUrl: 'https://lh3.googleusercontent.com/a/abc' });
  assert.equal(googleAvatarUrl('https://evil.example/a.png'), null);
  assert.equal(googleAvatarUrl('http://lh3.googleusercontent.com/a'), null);
  assert.throws(() => googleIdentityFromUserInfo({ sub: 'bad sub!' }));
  const oauth = createGoogleOAuth({ clientId: 'a', clientSecret: 'b', redirectUri: env.GOOGLE_REDIRECT_URI, fetchImpl: async () => json({ sub: '' }) });
  await assert.rejects(oauth.fetchIdentity('t'), { message: 'google_identity_fetch_failed' });
});
test('login route returns 303 to Google with a secure HttpOnly flow cookie scoped to /auth/google', async () => {
  const auth = createGoogleAccountAuth({ env, store: { createState: async () => {} } });
  const route = createGoogleRouteHandler({ auth, getAccount: async () => null, originAllowed: () => true });
  const res = response();
  assert.equal(await route(new URL('https://game.example/auth/google'), req(), res), true);
  assert.equal(res.status, 303);
  assert.equal(new URL(res.headers.location).host, 'accounts.google.com');
  assert.match(res.headers['set-cookie'], /^gi_google_flow=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/auth\/google; Max-Age=600; Secure$/);
  assert.ok(!JSON.stringify(res).includes(env.GOOGLE_CLIENT_SECRET));
  assert.equal(await route(new URL('https://game.example/auth/discord'), req(), response()), false);
});
test('reauth and link require a signed-in, same-origin request', async () => {
  const auth = createGoogleAccountAuth({ env, store: { createState: async () => assert.fail('no state without session') } });
  let res = response();
  await createGoogleRouteHandler({ auth, getAccount: () => assert.fail('lookup'), originAllowed: () => false })(new URL('https://game.example/api/account/google/reauth'), req({ method: 'POST' }), res);
  assert.equal(res.status, 403);
  res = response();
  await createGoogleRouteHandler({ auth, getAccount: async () => null, originAllowed: () => true })(new URL('https://game.example/api/account/google/reauth'), req({ method: 'POST' }), res);
  assert.equal(res.status, 401);
  assert.equal(JSON.parse(res.body).code, 'google_link_session_required');
});
test('first Google login provisions through the shared callback and reports registered', async () => {
  const states = new Map();
  let provisionCalled = 0;
  const store = {
    async createState(state) { states.set(state.stateHash, state); },
    async consumeState(input) { const row = states.get(input.stateHash); assert.ok(row); states.delete(input.stateHash); return { intent: row.intent, accountId: row.accountId }; },
    async finish({ state, identity, provisionAccount }) {
      assert.equal(state.intent, 'LOGIN');
      assert.equal(identity.providerUserId, '42424242');
      assert.equal(typeof provisionAccount, 'function');
      return { accountId: await provisionAccount(null, identity, 1), registered: true };
    },
  };
  const fetchImpl = async (url) => String(url).includes('token')
    ? json({ access_token: 't', token_type: 'Bearer', scope: 'openid profile' })
    : json({ sub: '42424242', name: 'New' });
  const auth = createGoogleAccountAuth({ env, store, fetchImpl, provisionAccount: async (_q, _i, context) => { provisionCalled += 1; assert.equal(context.provider, 'google'); return 900; } });
  const begin = await auth.begin(req(), 'LOGIN');
  const state = new URL(begin.location).searchParams.get('state');
  const browser = begin.cookie.split(';')[0].split('=')[1];
  const res = response();
  await createGoogleRouteHandler({ auth, getAccount: async () => null, originAllowed: () => true })(
    new URL('https://game.example/auth/google/callback?code=abc&state=' + state), req({ headers: { cookie: 'gi_google_flow=' + browser } }), res);
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/?google=registered');
  assert.equal(provisionCalled, 1);
  assert.ok(states.size === 0 && oauthStateHash(state).length === 64);
});
test('callback failures redirect with a known code only', async () => {
  const auth = createGoogleAccountAuth({ env, store: {} });
  const res = response();
  await createGoogleRouteHandler({ auth, getAccount: async () => null, originAllowed: () => true })(new URL('https://game.example/auth/google/callback?state=bad'), req(), res);
  assert.equal(res.headers.location, '/?google=google_oauth_state_invalid');
  assert.ok(Object.hasOwn(GOOGLE_ERRORS, 'google_registration_unavailable'));
  assert.ok(new IdentityError('x') instanceof Error);
});
test('character autonomy needs both Google and Discord linked', () => {
  assert.equal(characterAutonomyEligibility({ google: { linked: true }, discord: { linked: true } }).eligible, true);
  assert.equal(characterAutonomyEligibility({ google: { linked: true }, discord: { linked: false } }).eligible, false);
  assert.equal(characterAutonomyEligibility({ google: { linked: false }, discord: { linked: true } }).eligible, false);
  assert.equal(characterAutonomyEligibility({}).eligible, false);
  assert.equal(characterAutonomyEligibility({}).implemented, false);
});
test('dashboard gates password self-registration and wires both providers', () => {
  const source = (readFileSync('ops/ro-stack/dashboard.mjs', 'utf8') + '\n' + readFileSync('ops/ro-stack/dashboard-db.mjs', 'utf8') + '\n' + readFileSync('ops/ro-stack/account-admission.mjs', 'utf8')).replace(/\r\n/g, '\n');
  assert.match(source, /passwordAccountRejection\(\{\n\s+enabled: passwordLoginEnabled, accountExists: false, password, passwordConfirm,/);
  assert.match(source, /function developerRegistrationAllowed\(request\) \{\n\s+if \(adminActorFromRequest\(request\)\) return true;/);
  assert.match(source, /function developerRegistrationAllowed\(request\) \{\n\s+if \(adminActorFromRequest\(request\)\) return true;\n\s+return loopbackRequest\(request\);/);
  assert.match(source, /if \(await googleRouteHandler\(url, request, response\)\) return;/);
  assert.match(source, /provisionAccount: provisionOAuthAccount,\n/);
  assert.match(source, /await ensureGuardedColumn\(sql, 'oauthIntent'\);/);
  assert.match(source, /characterAutonomy: characterAutonomyEligibility\(\{ google, discord \}\)/);
  assert.ok(source.includes("'帳號密碼註冊已關閉',"));
});
