import { createHash } from 'node:crypto';
import { requestIntent, withRequestIntent } from './command-request-intent.mjs';
import { ADMISSION_INVALID, NO_STORED_COMMAND, stampAdmission } from './command-admission-mark.mjs';
import { databaseQueueFull } from './dashboard-query-monitor.mjs';
import { commandRoutes, commandRoutePatterns } from './command-table.mjs';
import { commandRouteKeys, isAbandonIntent } from './command-table.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;

// Request admission precedes mutable inventory resolution. Native's durable UUID
// uniqueness still owns execution after cache expiry or Dashboard restart.
// The store is per character: one character's commands can never fill another's.
// Replies are kept long enough for client retries; maxEntries is twice the per-character
// command cap over the retention window, so a capped player never hits 503.
// What a refusal means (W2 fix12: opt-in; the server states it, the browser reads only `admission`; see command-admission-mark.mjs).
// The field is claimed only by a site that proves the main command and every preceding side effect are not written
// (a check before the operation, a refusal decided from reads, a gate before the INSERT). Everything else carries nothing:
//   - a bare Error, a status-less failure, an unmarked 4xx/5xx: no claim.
//   - once this request has written (intent.wrote), no mark survives, and a full DB queue is "unknown".
// Marked resend (the client never saw the first answer):
//   - 409 idempotency_conflict and 429 (cap) say nothing about the first copy: unknown, no lookup.
//   - a refusal marked 'invalid' (a check of the request body alone) that consulted no SQL and no live read: refused, 0 SQL.
//     A mark that depends on memory state (rate, capacity, cache, session, world) is a claim about this attempt only.
//   - any other HTTP refusal (and any 5xx): one durable lookup (stored -> return it; otherwise unknown). An empty lookup is
//     NOT proof: the first copy may be in flight between its world read and its INSERT (fix13, DECISIONS "fix12 風險 2 裁定").
//     The definite answer for that case is the abandon terminal (I-54, W2-F).
//   - a failure that is not an HTTP answer, or a full DB queue: unknown, no lookup.
const refusalCode = error => error?.reasonCode ?? error?.code ?? error?.message;

export function createItemActionAdmission({ HttpError, queueItemAction, recoverReplay = async () => null,
  now = () => performance.now(), retentionMs = 120 * 1000,
  maxEntries = 2 * PLAYER_COMMAND_MAX * retentionMs / PLAYER_COMMAND_WINDOW_MS,
} = {}) {
  const characters = new Map();
  const expired = (entry, time) => entry.settled && time - entry.finished >= retentionMs;
  const prune = (entries, time) => { for (const [id, entry] of entries) if (expired(entry, time)) entries.delete(id); };
  let sweptAt = now();
  // options.resend: the client marked this POST as a retry of a request whose answer it never saw.
  // Only then may a refusal by the changed world be answered from the durable first acceptance,
  // with one read (DECISIONS 2026-10-18 W2 SQL boundary). First attempts and memory-only refusals pay no SQL.
  return async (account, input, operation = queueItemAction, namespace = '/api/item-action', options = {}) => {
    if (!account?.characterId) throw new HttpError(409, 'character_required', 0, '', options.resend ? '' : 'refused'); // the session, not the body: no claim on a resend
    const body = JSON.parse(JSON.stringify(input ?? {}));
    if (!uuid.test(String(body.commandId))) throw new HttpError(422, 'invalid_command_id', 0, '', 'invalid');
    body.commandId = body.commandId.toLowerCase();
    const owner = `${Number(account.accountId)}:${Number(account.characterId)}`;
    const hash = createHash('sha256').update(namespace + '\0' + JSON.stringify(stable(body))).digest('hex');
    const time = now();
    if (time - sweptAt >= retentionMs) {
      sweptAt = time;
      for (const [id, entries] of characters) { prune(entries, time); if (!entries.size) characters.delete(id); }
    }
    let entries = characters.get(owner);
    // The control owns a separate in-memory receipt, but still writes the ORIGINAL database primary key.
    const cacheId = isAbandonIntent(namespace, body) ? `abandon:${body.commandId}` : body.commandId;
    const prior = entries?.get(cacheId);
    if (prior && !expired(prior, time) && prior.hash !== hash)
      throw new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict');
    // Same UUID, same request: cached replies never spend another admission slot (DECISIONS 2026-10-21).
    if (prior && !expired(prior, time)) return prior.promise;
    try { options.admit?.(); }
    catch (error) { throw options.resend ? stampAdmission(error, 'unknown') : error; }
    if (!entries) characters.set(owner, entries = new Map());
    if (prior) entries.delete(cacheId);
    if (entries.size >= maxEntries) prune(entries, time);
    // Never discard an active/unexpired identity to admit another mutation.
    // Coded (P-IR-0): the browser tells "never reached the DB" from a network failure and may retry.
    if (entries.size >= maxEntries) {
      // A first attempt has no earlier copy: refused. A marked resend may be the copy of a first one another process stored.
      const full = new HttpError(503, 'ITEM_ACTION_ADMISSION_CAPACITY', 0, 'ITEM_ACTION_ADMISSION_CAPACITY');
      if (!options.resend) full.admission = 'refused';
      throw full;
    }
    const entry = { hash, settled: false, finished: 0, promise: null };
    entries.set(cacheId, entry);
    const forgetRefusal = () => {
      if (entries.get(cacheId) !== entry) return;
      entries.delete(cacheId);
      if (!entries.size && characters.get(owner) === entries) characters.delete(owner);
    };
    const intent = requestIntent(account, body, namespace, { resend: options.resend === true });
    entry.promise = Promise.resolve().then(() => withRequestIntent(intent, async () => {
      // refuse(verdict) re-throws the thrown refusal / returns a stamped copy of the replied one; undefined = keep the site's own field.
      const judge = async (status, code, bodyOnly, refuse) => {
        const wrote = intent.wrote;
        if (!options.resend) return refuse(wrote ? 'unknown' : undefined);
        if (code === 'idempotency_conflict' || status === 429) return refuse('unknown');
        if (bodyOnly && !wrote && !intent.worldRead) return refuse('refused');
        let stored = null;
        // A failing lookup must not hide the real refusal; only a payload conflict outranks it.
        try { stored = await recoverReplay(account, body, namespace); }
        catch (error) { if ((error?.statusCode ?? error?.status) === 409) throw error; return refuse('unknown'); }
        if (stored === NO_STORED_COMMAND) return refuse('unknown');
        return stored ?? refuse('unknown');
      };
      let reply;
      try { reply = await operation(account, body); }
      catch (error) {
        if (databaseQueueFull(error)) throw stampAdmission(error, intent.wrote || options.resend ? 'unknown' : 'refused');
        const status = error?.statusCode ?? error?.status;
        if (!(status >= 400 && status < 600)) throw stampAdmission(error, 'unknown');
        return judge(status, refusalCode(error), error?.admission === ADMISSION_INVALID, verdict => { if (verdict) stampAdmission(error, verdict); throw error; });
      }
      if (!(reply?.status >= 400 && reply.status < 600)) return reply;
      // A reply may carry the field itself (a route that refused before writing); the verdict of a marked resend outranks it.
      return judge(reply.status, reply.data?.code, false, verdict => {
        if (!verdict) return reply;
        const { admission: _first, ...data } = reply.data ?? {};
        return stampAdmission({ ...reply, data }, verdict);
      });
    })).then(reply => {
      // A complete 429 is a known pre-INSERT refusal, not an unknown command.
      // Keep ambiguous failures (including 503) coalesced under their original ID.
      if (reply?.status === 429) forgetRefusal();
      return reply;
    }, error => {
      if ((error?.statusCode ?? error?.status) === 429) forgetRefusal();
      throw error;
    }).finally(() => { entry.settled = true; entry.finished = now(); });
    return entry.promise;
  };
}

// Gameplay commands, including command-producing orchestration routes and the settings save (PUT /api/config, W-ADMIT-a).
// Presence, telemetry, media uploads and account lifecycle are not game commands. The route list is one source: the command
// table (command-table.mjs, G8L-211 TT-W).
export function isPlayerCommandRoute(path, method) {
  if (method !== 'POST') return commandRouteKeys.has(`${method} ${path}`);
  return commandRoutes.has(path) || commandRoutePatterns.some(pattern => pattern.test(path));
}

export function hasClientPath(value) {
  return Boolean(value && typeof value === 'object' && Object.entries(value).some(
    ([key, entry]) => key === 'route' || key === 'waypoints' || hasClientPath(entry)));
}

// One per-character cap on all web write commands, never stricter than the original
// client: rAthena conf/battle/items.conf item_use_interval: 100 (ms) is the fastest the
// client may act (skill.conf min_skill_delay_limit: 100 matches), so 1000/100 = 10 per
// second. Over the cap: 429, not executed, only logged. AFK potions are native-side.
export const PLAYER_COMMAND_WINDOW_MS = 1000, PLAYER_COMMAND_MAX = 1000 / 100; // items.conf item_use_interval=100
export function createPlayerCommandCap({ consume, HttpError, store = new Map(), log = console.warn }) {
  return (account, path) => {
    if (!account?.characterId) return;
    if (consume(store, String(account.characterId), PLAYER_COMMAND_WINDOW_MS, PLAYER_COMMAND_MAX)) return;
    log(`[G8L-211] PLAYER_COMMAND_RATE_LIMITED char=${Number(account.characterId)} path=${path}`);
    // P-IR-0: coded so the browser can tell the player this one press was not sent.
    throw new HttpError(429, '操作太快，這次沒有送出', 1, 'PLAYER_COMMAND_RATE_LIMITED', 'refused');
  };
}
