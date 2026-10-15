import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIVE_ACCOUNT_SQL,
  SESSION_RECHECK_MS,
  createFailureLimiter,
  createAdminTokenGate,
  createLoginFailureGate,
  secretsMatch,
  sessionRecheckExpiry,
} from '../ops/ro-stack/web-auth-throttle.mjs';

test('secretsMatch accepts only the exact secret', () => {
  assert.equal(secretsMatch('token-a', 'token-a'), true);
  assert.equal(secretsMatch('token-b', 'token-a'), false);
  assert.equal(secretsMatch('token-a-longer', 'token-a'), false);
  assert.equal(secretsMatch('', ''), false);
  assert.equal(secretsMatch(undefined, 'token-a'), false);
});

test('failure limiter blocks after max failures and recovers after the window', () => {
  let now = 1_000;
  const limiter = createFailureLimiter({ windowMs: 300_000, max: 3, clock: () => now });
  for (let i = 0; i < 2; i += 1) limiter.recordFailure('a');
  assert.equal(limiter.isBlocked('a'), false);
  limiter.recordFailure('a');
  assert.equal(limiter.isBlocked('a'), true);
  assert.equal(limiter.isBlocked('b'), false);
  now += 300_001;
  assert.equal(limiter.isBlocked('a'), false);
});

test('checking a key never consumes its budget', () => {
  const limiter = createFailureLimiter({ windowMs: 60_000, max: 1 });
  for (let i = 0; i < 50; i += 1) assert.equal(limiter.isBlocked('victim'), false);
  limiter.recordFailure('attacker');
  assert.equal(limiter.isBlocked('attacker'), true);
  assert.equal(limiter.isBlocked('victim'), false);
});

test('one client failing does not block the same username from another client', () => {
  const perClient = createFailureLimiter({ windowMs: 300_000, max: 2 });
  for (let i = 0; i < 2; i += 1) perClient.recordFailure('1.1.1.1|alice');
  assert.equal(perClient.isBlocked('1.1.1.1|alice'), true);
  assert.equal(perClient.isBlocked('2.2.2.2|alice'), false);
});

test('limiter memory stays bounded', () => {
  const limiter = createFailureLimiter({ windowMs: 300_000, max: 2, maxKeys: 100 });
  for (let i = 0; i < 1_000; i += 1) limiter.recordFailure('k' + i);
  assert.ok(limiter.size() <= 100);
});

test('login failure gate keeps the client budget and the account ceiling apart', () => {
  let now = 5_000;
  const gate = createLoginFailureGate({ clock: () => now });
  for (let i = 0; i < 9; i += 1) gate.recordFailure('1.1.1.1', 'Alice');
  assert.equal(gate.isBlocked('1.1.1.1', 'alice'), false);
  gate.recordFailure('1.1.1.1', 'alice');
  assert.equal(gate.isBlocked('1.1.1.1', 'alice'), true);
  assert.equal(gate.isBlocked('2.2.2.2', 'alice'), false);
  for (let i = 0; i < 90; i += 1) gate.recordFailure('9.9.9.' + (i % 50), 'alice');
  assert.equal(gate.isBlocked('8.8.8.8', 'alice'), true);
  assert.equal(gate.isBlocked('8.8.8.8', 'bob'), false);
  now += 300_001;
  assert.equal(gate.isBlocked('1.1.1.1', 'alice'), false);
  assert.equal(gate.isBlocked('8.8.8.8', 'alice'), false);
});

test('session recheck expires at the earlier of the session and 60 seconds', () => {
  assert.equal(ACTIVE_ACCOUNT_SQL, 'l.state=0');
  assert.equal(SESSION_RECHECK_MS, 60_000);
  assert.equal(sessionRecheckExpiry(1_000_000, 10_000), 70_000);
  assert.equal(sessionRecheckExpiry(50_000, 10_000), 50_000);
});

test('admin token gate blocks one key after ten failures', () => {
  let now = 1_000;
  const gate = createAdminTokenGate({ clock: () => now });
  for (let i = 0; i < 10; i += 1) assert.equal(gate.allow('a', 'bad', 'secret'), false);
  assert.equal(gate.allow('a', 'secret', 'secret'), false);
  assert.equal(gate.allow('b', 'secret', 'secret'), true);
  assert.equal(gate.allow('c', '', 'secret'), false);
  assert.equal(gate.allow('c', 'secret', ''), false);
  assert.equal(gate.allow('c', 'secret', 'secret'), true);
  now += 300_001;
  assert.equal(gate.allow('a', 'secret', 'secret'), true);
});

test('admin token gate exposes lockout for 429 and resets after the window', () => {
  let now = 1_000;
  const gate = createAdminTokenGate({ clock: () => now, max: 3 });
  assert.equal(gate.isBlocked('a'), false);
  for (let i = 0; i < 3; i += 1) gate.allow('a', 'x'.repeat(i + 1), 'secret');
  assert.equal(gate.isBlocked('a'), true);
  assert.equal(gate.isBlocked('b'), false);
  now += 300_001;
  assert.equal(gate.isBlocked('a'), false);
  assert.equal(gate.allow('a', 'secret', 'secret'), true);
});
