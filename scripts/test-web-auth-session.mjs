import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoginFailureGate } from '../ops/ro-stack/web-auth-throttle.mjs';
import { createWebAuthSession } from '../ops/ro-stack/web-auth-session.mjs';
import { SUPPORT_SESSION_CREATED_FROM } from '../ops/ro-stack/support-session.mjs';

function supportContextFromAccount(account) {
  if (!account?.supportSessionId) return null;
  return {
    supportSessionId: account.supportSessionId,
    actorAdminId: account.actorAdminId,
    accountId: account.accountId,
    characterId: account.characterId,
    reason: account.supportReason,
    mode: account.supportMode,
    createdFrom: account.supportCreatedFrom,
    createdAt: account.supportCreatedAt,
    expiresAt: account.supportExpiresAt,
  };
}

function fields(values) {
  return values.map((value) => (value == null ? 'NULL' : String(value))).join('\t');
}

function accountRow(overrides = {}) {
  const values = {
    accountId: 7,
    username: 'player',
    sex: 'M',
    charId: 11,
    name: 'Hero',
    slot: 0,
    hair: 1,
    hairColor: 2,
    expiresAt: 2_000_000,
    targetJob: 'Knight',
    classId: 7,
    baseLevel: 40,
    jobLevel: 20,
    supportSessionId: null,
    actorAdminId: null,
    effectiveCharId: null,
    reason: null,
    mode: null,
    createdFrom: null,
    createdAt: null,
    revokedAt: null,
    ...overrides,
  };
  return fields([
    values.accountId, values.username, values.sex, values.charId, values.name, values.slot,
    values.hair, values.hairColor, values.expiresAt, values.targetJob, values.classId,
    values.baseLevel, values.jobLevel, values.supportSessionId, values.actorAdminId,
    values.effectiveCharId, values.reason, values.mode, values.createdFrom, values.createdAt,
    values.revokedAt,
  ]);
}

function harness(options = {}) {
  const sqlCalls = [];
  const events = [];
  const supportUsed = [];
  const presence = [];
  const blockedChecks = [];
  const rateChecks = [];
  const sessionCache = options.sessionCache ?? new Map();
  const loginClientAttempts = options.loginClientAttempts ?? new Map();
  const loginFailures = options.loginFailures ?? {
    isBlocked(client, username) {
      blockedChecks.push([client, username]);
      return false;
    },
    recordFailure(client, username) {
      blockedChecks.push(['record', client, username]);
    },
  };
  const session = createWebAuthSession({
    cookie: (request, name) => request?.cookies?.[name] ?? '',
    tokenHash: (token) => 'hash:' + token,
    sessionCache,
    sql: async (statement) => {
      sqlCalls.push(statement);
      if (options.sql) return options.sql(statement, sqlCalls);
      return null;
    },
    recordSupportUsed: async (context, request) => {
      supportUsed.push({ context, request });
    },
    recordSupportSessionEvent: async (event) => {
      events.push(event);
    },
    noteWebActivity: (accountId) => {
      presence.push(accountId);
    },
    supportContextFromAccount,
    clientAddress: (request) => request.client ?? 'client-a',
    consumeRateLimit: (store, key, windowMs, maximum, now = Date.now()) => {
      rateChecks.push({ key, windowMs, maximum });
      if (options.consumeRateLimit) return options.consumeRateLimit(store, key, windowMs, maximum, now);
      return true;
    },
    loginClientAttempts,
    loginFailures,
    clock: options.clock ?? (() => 1_000_000),
  });
  return { session, sqlCalls, events, supportUsed, presence, blockedChecks, rateChecks, sessionCache, loginFailures };
}

test('missing token and inactive account row are rejected before caching', async () => {
  const noToken = harness();
  assert.equal(await noToken.session.connectAccount({ cookies: {} }), null);
  assert.equal(noToken.sqlCalls.length, 0);

  const inactive = harness({ sql: () => null });
  const request = { cookies: { ro_session: 'token-1' } };
  assert.equal(await inactive.session.connectAccount(request), null);
  assert.equal(inactive.sessionCache.size, 0);
  assert.match(inactive.sqlCalls[0], /l\.state=0/);
  assert.match(inactive.sqlCalls[0], /token_hash='hash:token-1'/);
});

test('connection cache retains the authoritative session expiry', async () => {
  const early = harness({
    clock: () => 1_000_000,
    sql: () => accountRow({ expiresAt: 1_030_000 }),
  });
  const request = { cookies: { ro_session: 'early' } };
  const account = await early.session.connectAccount(request);
  assert.equal(account.accountId, 7);
  assert.equal(early.sessionCache.get('hash:early').expiresAt, 1_030_000);

  const minute = harness({
    clock: () => 1_000_000,
    sql: () => accountRow({ expiresAt: 1_120_000 }),
  });
  await minute.session.connectAccount({ cookies: { ro_session: 'minute' } });
  assert.equal(minute.sessionCache.get('hash:minute').expiresAt, 1_120_000);
});

test('support fields, expiry event, and repeated support use are preserved', async () => {
  const fresh = harness({
    clock: () => 5_000,
    sql: () => accountRow({
      expiresAt: 9_000,
      supportSessionId: 'support-1',
      actorAdminId: 'admin-1',
      effectiveCharId: 22,
      reason: 'help',
      mode: 'PLAYER_ACTIONS',
      createdFrom: 'ADMIN_SUPPORT_UI',
      createdAt: 4_000,
    }),
  });
  const request = { cookies: { ro_session: 'support' } };
  const account = await fresh.session.connectAccount(request);
  assert.equal(account.supportSessionId, 'support-1');
  assert.equal(account.actorAdminId, 'admin-1');
  assert.equal(account.characterId, 22);
  assert.equal(account.supportReason, 'help');
  assert.equal(account.supportMode, 'PLAYER_ACTIONS');
  assert.equal(account.supportCreatedFrom, SUPPORT_SESSION_CREATED_FROM);
  assert.equal(account.supportCreatedAt, 4_000);
  assert.equal(account.supportExpiresAt, 9_000);
  assert.equal(fresh.supportUsed.length, 1);
  assert.equal(fresh.supportUsed[0].context.supportSessionId, 'support-1');
  assert.equal(fresh.presence.length, 0);

  fresh.sqlCalls.length = 0;
  const again = await fresh.session.sessionAccount(request);
  assert.equal(again, account);
  assert.equal(fresh.sqlCalls.length, 0);
  assert.equal(fresh.supportUsed.length, 2);

  const expired = harness({
    clock: () => 5_000,
    sql: (statement) => statement.startsWith('SELECT')
      ? accountRow({
        expiresAt: 4_000,
        supportSessionId: 'support-2',
        actorAdminId: 'admin-2',
        effectiveCharId: 33,
        reason: 'old',
        mode: 'ASSIST',
        createdFrom: 'ADMIN_SUPPORT_UI',
        createdAt: 1_000,
      })
      : 'ok',
  });
  assert.equal(await expired.session.connectAccount({ cookies: { ro_session: 'expired' } }), null);
  assert.match(expired.sqlCalls[1], /support_revoked_at=5000/);
  assert.equal(expired.events[0].eventType, 'SUPPORT_SESSION_EXPIRED');
  assert.equal(expired.events[0].supportSessionId, 'support-2');
  assert.equal(expired.events[0].effectiveAccountId, 7);
  assert.equal(expired.events[0].effectiveCharId, 33);
  assert.equal(expired.supportUsed.length, 0);
  assert.equal(expired.sessionCache.has('hash:expired'), false);
});

test('presence is recorded only when the session was not already cached', async () => {
  let now = 10_000;
  const sessionCache = new Map();
  const box = harness({
    sessionCache,
    clock: () => now,
    sql: () => accountRow({ expiresAt: now + 120_000 }),
  });
  await box.session.connectAccount({ cookies: { ro_session: 'player' } });
  assert.deepEqual(box.presence, [7]);
  await box.session.connectAccount({ cookies: { ro_session: 'player' } });
  assert.deepEqual(box.presence, [7]);

  now = box.sessionCache.get('hash:player').expiresAt + 1;
  await box.session.connectAccount({ cookies: { ro_session: 'player' } });
  assert.deepEqual(box.presence, [7]);
});

test('only the password error is counted, after the 40-request gate', async () => {
  let now = 50_000;
  const attempts = new Map();
  const order = [];
  const gate = createLoginFailureGate({ clock: () => now });
  const loginFailures = {
    isBlocked(client, username) {
      order.push('blocked');
      return gate.isBlocked(client, username);
    },
    recordFailure(client, username) {
      order.push('record');
      gate.recordFailure(client, username);
    },
  };
  function consumeRateLimit(store, key, windowMs, maximum, at = now) {
    order.push('rate:' + windowMs + ':' + maximum);
    const recent = (store.get(key) ?? []).filter((time) => at - time < windowMs);
    if (recent.length >= maximum) {
      store.set(key, recent);
      return false;
    }
    recent.push(at);
    store.set(key, recent);
    return true;
  }
  const box = harness({
    loginClientAttempts: attempts,
    loginFailures,
    consumeRateLimit,
    clock: () => now,
  });
  const request = { client: 'client-a' };
  for (let i = 0; i < 40; i += 1) {
    const outcome = await box.session.attemptLogin(request, 'User', async () => ({ account: { accountId: 1 } }));
    assert.equal(outcome.limited, false);
  }
  assert.equal(order.filter((item) => item === 'blocked').length, 40);
  const blocked = await box.session.attemptLogin(request, 'User', async () => {
    throw new Error('login should not run');
  });
  assert.equal(blocked.limited, true);
  assert.equal(order.filter((item) => item === 'blocked').length, 40);
  assert.equal(order.at(-1), 'rate:300000:40');

  const failureOrder = [];
  const failureGate = createLoginFailureGate({ clock: () => now });
  const failures = harness({
    clock: () => now,
    loginFailures: {
      isBlocked(client, username) {
        failureOrder.push('blocked');
        return failureGate.isBlocked(client, username);
      },
      recordFailure(client, username) {
        failureOrder.push('record:' + client);
        failureGate.recordFailure(client, username);
      },
    },
    consumeRateLimit(store, key, windowMs, maximum) {
      failureOrder.push('rate:' + windowMs + ':' + maximum);
      return true;
    },
  });
  await assert.rejects(
    () => failures.session.attemptLogin({ client: 'client-a' }, 'User', async () => {
      throw new Error('帳號目前無法登入');
    }),
    (error) => error.message === '帳號目前無法登入',
  );
  await assert.rejects(
    () => failures.session.attemptLogin({ client: 'client-a' }, 'User', async () => {
      throw '帳號或密碼錯誤';
    }),
    (error) => error === '帳號或密碼錯誤',
  );
  assert.equal(failureOrder.includes('record:client-a'), false);
  for (let i = 0; i < 10; i += 1) {
    await assert.rejects(
      () => failures.session.attemptLogin({ client: 'client-a' }, 'User', async () => {
        throw new Error('帳號或密碼錯誤');
      }),
      (error) => error.message === '帳號或密碼錯誤',
    );
  }
  const eleventh = await failures.session.attemptLogin({ client: 'client-a' }, 'User', async () => ({ ok: true }));
  assert.equal(eleventh.limited, true);
  const otherClient = await failures.session.attemptLogin({ client: 'client-b' }, 'User', async () => ({ ok: true }));
  assert.equal(otherClient.limited, false);
  for (let i = 0; i < 90; i += 1) {
    failureGate.recordFailure('client-c', 'User');
  }
  const identityBlocked = await failures.session.attemptLogin({ client: 'client-d' }, 'User', async () => ({ ok: true }));
  assert.equal(identityBlocked.limited, true);
  assert.equal(failureOrder[0], 'rate:300000:40');
  assert.equal(failureOrder[1], 'blocked');
});
