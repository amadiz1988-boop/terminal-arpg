// G8L-197 (user decision 2026-10-14 13:21): one teleport press carries one client request id.
// A duplicate with the same id never starts a second stop/teleport; it returns the original
// result (or the original failure). Within one Dashboard process the in-flight promise is shared;
// after a restart the first teleport command, whose command_id is the request id, is the durable
// record (persistent_agent_command INSERT IGNORE + payload_hash), so no schema change is needed.
// Every side effect before that teleport (stop_farm) uses a command_id derived from the request id,
// and the cancel marker written before the first side effect carries the request id and stage, so a
// replay after a restart lands on the same rows instead of cancelling and stopping a second time.
import { createHash } from 'node:crypto';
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
    async run(key, task, { findDurable = async () => null, retryFailure = () => false } = {}) {
      prune();
      const hit = entries.get(key);
      if (hit) return hit.promise;
      const promise = (async () => {
        const durable = await findDurable();
        return durable ?? task();
      })();
      entries.set(key, { at: now(), promise });
      promise.catch(error => {
        if (entries.get(key)?.promise === promise && retryFailure(error)) entries.delete(key);
      });
      return promise;
    },
  };
}

// command_id is CHAR(36) UUID: 'teleport' keeps the request id, other steps get a UUID v5-shaped
// sha256 of `${requestId}:${step}`. Without a request id the caller generates a random id as before.
export function teleportStepCommandId(requestId, step) {
  if (!requestId) return undefined;
  if (step === 'teleport') return requestId;
  const h = createHash('sha256').update(`${requestId}:${step}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Reuse the persisted manual intent of the same press (same character, request id and target);
// any other press gets a new intent and must write its own cancel marker before stopping.
export function manualTravelIntent(marker, { charId, targetMap, kind, requestId }, newId) {
  const prior = marker?.cancelled === true && marker.characterId === charId ? marker.manualIntent : null;
  if (requestId && prior?.requestId === requestId && prior.targetMap === targetMap && prior.kind === kind)
    return { intent: prior, replay: true };
  return { intent: { intentId: newId(), targetMap, kind, ...(requestId ? { requestId, stage: 'STOPPING' } : {}) },
    replay: false };
}
