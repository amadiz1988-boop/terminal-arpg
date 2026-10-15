import { createHash, timingSafeEqual } from 'node:crypto';

// Constant-time comparison that does not leak the secret length. An empty
// expected secret never matches, so an unset token cannot be satisfied.
export function secretsMatch(supplied, expected) {
  const left = createHash('sha256').update(String(supplied ?? '')).digest();
  const right = createHash('sha256').update(String(expected ?? '')).digest();
  const equal = timingSafeEqual(left, right);
  return equal && String(expected ?? '') !== '';
}

// Sliding-window limiter that counts failures only. isBlocked() never records,
// so successful requests and read-only checks do not consume the budget.
export function createFailureLimiter({ windowMs, max, maxKeys = 10_000, clock = Date.now }) {
  const store = new Map();
  const recent = (key, at) => (store.get(key) ?? []).filter((time) => at - time < windowMs);
  return {
    isBlocked(key) {
      return recent(String(key), clock()).length >= max;
    },
    recordFailure(key) {
      const at = clock();
      const name = String(key);
      const list = recent(name, at);
      if (list.length < max) list.push(at);
      store.delete(name);
      store.set(name, list);
      if (store.size > maxKeys) {
        for (const [stored, times] of store)
          if (!times.some((time) => at - time < windowMs)) store.delete(stored);
        while (store.size > maxKeys) store.delete(store.keys().next().value);
      }
    },
    size() {
      return store.size;
    },
  };
}

export const ACTIVE_ACCOUNT_SQL = 'l.state=0';
export const SESSION_RECHECK_MS = 60_000;

export function sessionRecheckExpiry(sessionExpiresAt, now) {
  return Math.min(Number(sessionExpiresAt), Number(now) + SESSION_RECHECK_MS);
}

// Failed password checks only. One client cannot spend another client's budget,
// and a distributed flood still hits the per-account ceiling.
export function createLoginFailureGate({
  windowMs = 300_000,
  clientMax = 10,
  identityMax = 100,
  clock = Date.now,
} = {}) {
  const byClient = createFailureLimiter({ windowMs, max: clientMax, clock });
  const byIdentity = createFailureLimiter({ windowMs, max: identityMax, clock });
  const identity = (username) => String(username).toLowerCase();
  const clientKey = (client, username) => String(client) + '|' + identity(username);
  return {
    isBlocked(client, username) {
      return byClient.isBlocked(clientKey(client, username)) || byIdentity.isBlocked(identity(username));
    },
    recordFailure(client, username) {
      byClient.recordFailure(clientKey(client, username));
      byIdentity.recordFailure(identity(username));
    },
  };
}

export function createAdminTokenGate({ windowMs = 300_000, max = 10, clock = Date.now } = {}) {
  const failures = createFailureLimiter({ windowMs, max, clock });
  return {
    isBlocked(client) {
      return failures.isBlocked(String(client));
    },
    allow(client, supplied, expected) {
      const token = String(expected ?? '');
      const given = String(supplied ?? '');
      if (!token || !given) return false;
      if (failures.isBlocked(String(client))) return false;
      if (secretsMatch(given, token)) return true;
      failures.recordFailure(String(client));
      return false;
    },
  };
}

export const adminTokenGate = createAdminTokenGate();
