// G8L-197 (user decision 2026-10-14 13:21): one teleport press carries one client request id.
// A duplicate with the same id never starts a second stop/teleport; it returns the original
// result (or the original failure). Within one Dashboard process the in-flight promise is shared;
// after a restart the first teleport command, whose command_id is the request id, is the durable
// record (persistent_agent_command INSERT IGNORE + payload_hash), so no schema change is needed.
export const TELEPORT_REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const TELEPORT_REQUEST_TTL_MS = 10 * 60_000;

export function teleportRequestId(value, invalid = () => new Error('invalid_request_id')) {
  if (value === undefined || value === null) return null; // older callers: no dedupe, as before
  const id = String(value).toLowerCase();
  if (!TELEPORT_REQUEST_ID_PATTERN.test(id)) throw invalid();
  return id;
}

export function createTeleportRequestDedupe({ ttlMs = TELEPORT_REQUEST_TTL_MS, now = Date.now } = {}) {
  const entries = new Map();
  const prune = () => {
    for (const [key, entry] of entries) if (now() - entry.at > ttlMs) entries.delete(key);
  };
  return {
    get size() { return entries.size; },
    // findDurable(): result of the earlier press from durable storage, or null.
    async run(key, task, { findDurable = async () => null } = {}) {
      prune();
      const hit = entries.get(key);
      if (hit) return hit.promise;
      const promise = (async () => {
        const durable = await findDurable();
        return durable ?? task();
      })();
      entries.set(key, { at: now(), promise });
      promise.catch(() => {});
      return promise;
    },
  };
}
