export const ENTRY_COOLDOWN_MS = 8000;

// One Dashboard process owns admission. Durable command history is checked by
// the caller on every new operation; this cache is never cooldown authority.
export function createServiceEntryAdmission({
  HttpError,
  now = () => performance.now(),
  maxAccounts = 1024,
  maxInFlight = 64,
  requestsPerWindow = 8,
} = {}) {
  const accounts = new Map();
  let inFlight = 0;
  const busy = (code, seconds = 1) => new HttpError(429, code, seconds);
  return {
    async run({ accountId, charId, commandId, payloadHash }, operation) {
      const time = now();
      let entry = accounts.get(accountId);
      if (!entry) {
        // Sweep only at capacity; retain live operations and unexpired limits.
        if (accounts.size >= maxAccounts) {
          for (const [key, value] of accounts) {
            if (!value.active && time - value.started >= ENTRY_COOLDOWN_MS)
              accounts.delete(key);
          }
        }
        if (accounts.size >= maxAccounts) throw busy('SERVICE_ENTRY_CAPACITY');
        entry = { started: time, requests: 0, active: null };
        accounts.set(accountId, entry);
      }
      if (time - entry.started >= ENTRY_COOLDOWN_MS) {
        entry.started = time;
        entry.requests = 0;
      }
      if (entry.requests >= requestsPerWindow)
        throw busy('SERVICE_ENTRY_RATE_LIMIT', Math.max(1,
          Math.ceil((ENTRY_COOLDOWN_MS - (time - entry.started)) / 1000)));
      entry.requests += 1;
      if (entry.active) {
        if (entry.active.commandId === commandId) {
          if (entry.active.charId !== charId || entry.active.payloadHash !== payloadHash)
            throw new HttpError(409, 'idempotency_conflict');
          const active = entry.active;
          if (active.waiters >= requestsPerWindow) throw busy('SERVICE_ENTRY_BUSY');
          active.waiters += 1;
          try { return await active.promise; }
          finally { active.waiters -= 1; }
        }
        throw busy('SERVICE_ENTRY_BUSY');
      }
      if (inFlight >= maxInFlight) throw busy('SERVICE_ENTRY_CAPACITY');
      inFlight += 1;
      const active = { charId, commandId, payloadHash, promise: null, waiters: 0 };
      entry.active = active;
      active.promise = Promise.resolve().then(operation);
      try {
        return await active.promise;
      } finally {
        entry.active = null;
        inFlight -= 1;
      }
    },
  };
}
