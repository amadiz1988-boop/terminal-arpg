import assert from 'node:assert/strict';
import test from 'node:test';
import { createExternalIdentityStore } from '../ops/ro-stack/account-external-identity.mjs';
import { createOAuthAccountAuth, oauthStateHash } from '../ops/ro-stack/oauth-account-auth.mjs';
import { createGoogleAccountAuth } from '../ops/ro-stack/google-account-auth.mjs';
import { createDiscordAccountAuth } from '../ops/ro-stack/discord-account-auth.mjs';
import { createGoogleOAuth } from '../ops/ro-stack/google-oauth.mjs';

// Component contracts only. The real auth/store run against a bounded mysql2
// fixture, with no database, network, disk fixture or Dashboard runtime.
const now = 1800000000000;
const providers = ['google', 'discord'];
const subject = (provider) => provider === 'google' ? 'google-player-42' : '123456789012345678';
const cookieToken = (cookie) => cookie.split(';')[0].split('=')[1];
const request = (token = '', flow = '') => ({
  headers: { host: 'game.example', cookie: [token && 'ro_session=' + token, flow].filter(Boolean).join('; ') },
});

function fixture() {
  let db = {
    accounts: new Map([[42, { account_id: 42, state: 0, sex: 'M' }], [99, { account_id: 99, state: 0, sex: 'F' }]]),
    webAccounts: new Map([[42, { account_id: 42 }], [99, { account_id: 99 }]]),
    assets: new Map([[42, { characterId: 420, inventory: ['existing-item'], zeny: 12345 }]]),
    sessions: new Map([[oauthStateHash('old-session'), { account_id: 42, expires_at: now + 86400000 }]]),
    states: new Map(), identities: new Map(), activity: new Map(), nextAccountId: 900,
  };
  const events = [], invalidated = [], network = [], provisioned = [];
  let duplicateInsert = false;
  const key = (provider, id) => provider + ':' + id;
  const pool = { async getConnection() {
    let snapshot = null;
    return {
      async beginTransaction() { assert.equal(snapshot, null); snapshot = structuredClone(db); events.push('begin'); },
      async commit() { assert.ok(snapshot); snapshot = null; events.push('commit'); },
      async rollback() { assert.ok(snapshot); db = snapshot; snapshot = null; events.push('rollback'); },
      release() { assert.equal(snapshot, null); events.push('release'); },
      async query({ sql, values: v, rowsAsArray }) {
        assert.equal(rowsAsArray, false);
        let rows = [];
        if (sql.startsWith('SELECT s.* FROM web_sessions')) {
          const s = db.sessions.get(v[0]), a = s && db.accounts.get(s.account_id);
          if (s && s.expires_at > v[1] && a?.state === 0 && a.sex !== 'S') rows = [s];
        } else if (sql.startsWith('DELETE FROM web_oauth_state')) {
          for (const [hash, row] of db.states) if (row.expires_at <= v[0]) db.states.delete(hash);
        } else if (sql.startsWith('INSERT INTO web_oauth_state')) {
          const [state_hash, browser_hash, session_hash, provider, intent, account_id, redirect_uri, created_at, expires_at] = v;
          assert.ok(!db.states.has(state_hash));
          db.states.set(state_hash, { state_hash, browser_hash, session_hash, provider, intent, account_id, redirect_uri, created_at, expires_at, consumed_at: null });
        } else if (sql.startsWith('SELECT * FROM web_oauth_state')) {
          rows = db.states.has(v[0]) ? [db.states.get(v[0])] : [];
        } else if (sql.startsWith('UPDATE web_oauth_state SET consumed_at')) {
          db.states.get(v[1]).consumed_at = v[0];
        } else if (sql.startsWith('SELECT account_id FROM web_accounts')) {
          rows = db.webAccounts.has(v[0]) ? [db.webAccounts.get(v[0])] : [];
        } else if (sql.startsWith('SELECT * FROM account_external_identity')) {
          rows = db.identities.has(key(v[0], v[1])) ? [db.identities.get(key(v[0], v[1]))] : [];
        } else if (sql.startsWith('SELECT provider_user_id,display_name')) {
          rows = [...db.identities.values()].filter((row) => row.account_id === v[0] && row.provider === v[1]);
        } else if (sql.startsWith('SELECT account_id FROM login')) {
          const a = db.accounts.get(v[0]);
          if (a?.state === 0 && a.sex !== 'S') rows = [a];
        } else if (sql === 'FIXTURE PROVISION ACCOUNT') {
          assert.ok(snapshot, 'provision must use the store transaction connection');
          const account_id = db.nextAccountId++;
          db.accounts.set(account_id, { account_id, state: 0, sex: 'M' });
          db.webAccounts.set(account_id, { account_id });
          rows = [{ account_id }];
        } else if (sql.startsWith('INSERT INTO account_external_identity')) {
          assert.ok(snapshot);
          const [account_id, provider, provider_user_id, display_name, avatar_url, linked_at] = v;
          const duplicate = duplicateInsert || db.identities.has(key(provider, provider_user_id)) ||
            [...db.identities.values()].some((row) => row.account_id === account_id && row.provider === provider);
          if (duplicate) {
            duplicateInsert = false;
            throw Object.assign(new Error('private duplicate SQL'), { code: 'ER_DUP_ENTRY' });
          }
          db.identities.set(key(provider, provider_user_id), { id: key(provider, provider_user_id), account_id, provider, provider_user_id, display_name, avatar_url, linked_at, last_login_at: null });
        } else if (sql.startsWith('UPDATE account_external_identity')) {
          const row = db.identities.get(v[4]);
          row.display_name = v[0]; row.avatar_url = v[1];
          if (v[2] === 'LOGIN') row.last_login_at = v[3];
        } else if (sql.startsWith('DELETE FROM web_sessions')) {
          db.sessions.delete(v[0]);
        } else if (sql.startsWith('INSERT INTO web_sessions')) {
          assert.ok(!db.sessions.has(v[0]));
          db.sessions.set(v[0], { account_id: v[1], created_at: v[2], expires_at: v[3] });
        } else if (sql.startsWith('INSERT INTO web_account_activity')) {
          db.activity.set(v[0], { last_web_login_at: v[1], updated_at: v[2] });
        } else assert.fail('Unexpected fixture SQL: ' + sql);
        return [structuredClone(rows)];
      },
    };
  } };
  function auth(provider, { shared = false } = {}) {
    const upper = provider.toUpperCase();
    const redirectUri = 'https://game.example/auth/' + provider + '/callback';
    const fetchImpl = async (url, init) => {
      const tokenEndpoint = provider === 'google' ? 'https://oauth2.googleapis.com/token' : 'https://discord.com/api/oauth2/token';
      const identityEndpoint = provider === 'google' ? 'https://openidconnect.googleapis.com/v1/userinfo' : 'https://discord.com/api/v10/users/@me';
      assert.ok([...db.states.values()].some((row) => row.provider === provider && row.consumed_at === now));
      assert.deepEqual(events.slice(-3), ['begin', 'commit', 'release'], 'state must commit before provider redemption');
      network.push({ provider, url: String(url) });
      if (String(url) === tokenEndpoint) {
        assert.equal(init.method, 'POST');
        const body = new URLSearchParams(init.body);
        assert.equal(body.get('client_secret'), 'fixture-secret');
        assert.equal(body.get('redirect_uri'), redirectUri);
        return { ok: true, json: async () => ({ access_token: 'fixture-token', token_type: 'Bearer', scope: provider === 'google' ? 'openid profile' : 'identify' }) };
      }
      assert.equal(String(url), identityEndpoint);
      assert.equal(init.headers.authorization, 'Bearer fixture-token');
      return { ok: true, json: async () => provider === 'google'
        ? { sub: subject(provider), name: 'Fixture player', email: 'ignored@example.com' }
        : { id: subject(provider), username: 'Fixture player', email: 'ignored@example.com' } };
    };
    const options = {
      store: createExternalIdentityStore(pool, { provider }), now: () => now,
      env: { [upper + '_CLIENT_ID']: 'fixture-client', [upper + '_CLIENT_SECRET']: 'fixture-secret', [upper + '_REDIRECT_URI']: redirectUri },
      fetchImpl, invalidateSession: (hash) => invalidated.push(hash),
      provisionAccount: async (query, identity, context) => {
        assert.equal(context.provider, provider);
        assert.equal(identity.providerUserId, subject(provider));
        assert.ok(!Object.hasOwn(identity, 'email'));
        provisioned.push(provider);
        const [row] = await query('FIXTURE PROVISION ACCOUNT');
        return row.account_id;
      },
    };
    if (shared) return createOAuthAccountAuth({ ...options, provider, oauth: createGoogleOAuth({ clientId: 'fixture-client', clientSecret: 'fixture-secret', redirectUri, fetchImpl }) });
    return provider === 'google' ? createGoogleAccountAuth(options) : createDiscordAccountAuth(options);
  }
  return { auth, read: () => structuredClone(db), events, invalidated, network, provisioned,
    failNextIdentityInsert: () => { duplicateInsert = true; },
    seedIdentity(provider, accountId) {
      db.identities.set(key(provider, subject(provider)), { id: key(provider, subject(provider)), account_id: accountId, provider, provider_user_id: subject(provider), linked_at: now });
    },
    revokeSession: (token) => db.sessions.delete(oauthStateHash(token)),
  };
}

async function start(auth, intent = 'LOGIN', token = '', accountId = null) {
  const begin = await auth.begin(request(token), intent, accountId == null ? null : { accountId });
  const state = new URL(begin.location).searchParams.get('state');
  const callbackUrl = new URL('https://game.example/auth/' + auth.provider + '/callback?state=' + state + '&code=fixture-code');
  return { request: request(token, begin.cookie.split(';')[0]), callbackUrl };
}
const complete = (auth, flow) => auth.callback(flow.request, flow.callbackUrl);
function assertSession(f, result, oldToken = '') {
  const token = cookieToken(result.cookies[0]);
  assert.notEqual(token, oldToken);
  const db = f.read();
  assert.equal(db.sessions.get(oauthStateHash(token)).account_id, result.accountId);
  assert.equal(db.sessions.has(oauthStateHash(oldToken)), false);
  assert.ok(f.invalidated.includes(oauthStateHash(oldToken)));
  assert.match(result.cookies[0], /HttpOnly.*SameSite=Lax.*Secure/);
  assert.deepEqual(f.events.slice(-3), ['begin', 'commit', 'release']);
  return token;
}

for (const provider of providers) {
  test(provider + ': old player links both providers and returns to the same account/assets', async () => {
    const f = fixture(), assets = f.read().assets;
    let token = 'old-session';
    for (const p of [provider, ...providers.filter((p) => p !== provider)]) {
      const auth = f.auth(p), oldToken = token;
      const result = await complete(auth, await start(auth, 'LINK', token, 42));
      assert.deepEqual({ accountId: result.accountId, status: result.status }, { accountId: 42, status: 'linked' });
      token = assertSession(f, result, oldToken);
      assert.equal((await auth.view({ accountId: 42 })).linked, true);
    }
    for (const p of providers) {
      const result = await complete(f.auth(p), await start(f.auth(p)));
      assert.equal(result.accountId, 42); assert.equal(result.status, 'logged_in');
      assertSession(f, result);
    }
    assert.equal(f.read().identities.size, 2);
    assert.deepEqual(f.read().assets, assets);
    assert.equal(f.read().accounts.size, 2);
    assert.deepEqual(f.provisioned, []);
  });

  test(provider + ': new player provisions once and subsequent login reuses the account', async () => {
    const f = fixture(), auth = f.auth(provider);
    const first = await complete(auth, await start(auth));
    assert.equal(first.status, 'registered'); assert.equal(first.accountId, 900);
    const token = assertSession(f, first);
    const second = await complete(auth, await start(auth, 'LOGIN', token));
    assert.equal(second.status, 'logged_in'); assert.equal(second.accountId, first.accountId);
    assertSession(f, second, token);
    assert.deepEqual(f.provisioned, [provider]);
    assert.equal(f.read().accounts.size, 3); assert.equal(f.read().webAccounts.size, 3);
    assert.equal(f.read().identities.size, 1);
  });

  test(provider + ': linking another account identity rolls back without changing the player', async () => {
    const f = fixture(), auth = f.auth(provider); f.seedIdentity(provider, 99);
    const before = f.read();
    await assert.rejects(complete(auth, await start(auth, 'LINK', 'old-session', 42)), { message: provider + '_identity_already_linked', statusCode: 409 });
    assert.deepEqual(f.read().identities, before.identities);
    assert.deepEqual(f.read().sessions, before.sessions);
    assert.deepEqual(f.read().assets, before.assets);
    assert.deepEqual(f.events.slice(-3), ['begin', 'rollback', 'release']);
    assert.deepEqual(f.provisioned, []); assert.deepEqual(f.invalidated, []);
  });

  test(provider + ': changing the browser session rejects before provider requests', async () => {
    const f = fixture(), auth = f.auth(provider);
    const flow = await start(auth, 'LINK', 'old-session', 42);
    flow.request.headers.cookie = flow.request.headers.cookie.replace('old-session', 'changed-session');
    await assert.rejects(complete(auth, flow), { message: provider + '_oauth_state_invalid' });
    assert.equal(f.network.length, 0); assert.equal(f.read().identities.size, 0);
  });

  test(provider + ': revoked linking session rejects before provider requests', async () => {
    const f = fixture(), auth = f.auth(provider);
    const flow = await start(auth, 'LINK', 'old-session', 42); f.revokeSession('old-session');
    await assert.rejects(complete(auth, flow), { message: provider + '_link_session_required' });
    assert.equal(f.network.length, 0); assert.equal(f.read().identities.size, 0);
  });

  test(provider + ': cancellation consumes state and replay cannot redeem a code', async () => {
    const f = fixture(), auth = f.auth(provider), flow = await start(auth);
    flow.callbackUrl.searchParams.set('error', 'access_denied');
    await assert.rejects(complete(auth, flow), { message: provider + '_oauth_cancelled' });
    assert.ok([...f.read().states.values()].every((row) => row.consumed_at === now));
    flow.callbackUrl.searchParams.delete('error');
    await assert.rejects(complete(auth, flow), { message: provider + '_oauth_state_invalid' });
    assert.equal(f.network.length, 0); assert.deepEqual(f.provisioned, []);
  });

  test(provider + ': successful callback replay cannot provision or create another session', async () => {
    const f = fixture(), auth = f.auth(provider), flow = await start(auth);
    await complete(auth, flow); const before = f.read(), calls = f.network.length;
    await assert.rejects(complete(auth, flow), { message: provider + '_oauth_state_invalid' });
    assert.deepEqual(f.read(), before); assert.equal(f.network.length, calls);
    assert.deepEqual(f.provisioned, [provider]);
  });

  test(provider + ': duplicate identity insert rolls back the newly provisioned account/session', async () => {
    const f = fixture(), auth = f.auth(provider), before = f.read();
    const flow = await start(auth); f.failNextIdentityInsert();
    await assert.rejects(complete(auth, flow), { message: provider + '_identity_already_linked', statusCode: 409 });
    const after = f.read();
    for (const field of ['accounts', 'webAccounts', 'identities', 'sessions', 'assets', 'activity']) assert.deepEqual(after[field], before[field], field);
    assert.ok([...after.states.values()].every((row) => row.consumed_at === now));
    assert.deepEqual(f.events.slice(-3), ['begin', 'rollback', 'release']);
    assert.deepEqual(f.provisioned, [provider]); assert.deepEqual(f.invalidated, []);
    assert.equal(f.network.length, 2);
  });
}

test('direct shared OAuth auth composes with the real identity store', async () => {
  const f = fixture(), auth = f.auth('google', { shared: true });
  const result = await complete(auth, await start(auth));
  assert.equal(result.accountId, 900); assert.equal(result.status, 'registered');
  assertSession(f, result); assert.deepEqual(f.provisioned, ['google']);
});
