import { createHash } from 'node:crypto';
import { requestIntent, withRequestIntent } from './command-request-intent.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;

// Request admission precedes mutable inventory resolution. Native's durable UUID
// uniqueness still owns execution after cache expiry or Dashboard restart.
// The store is per character: one character's commands can never fill another's.
// Replies are kept long enough for client retries; maxEntries is twice the per-character
// command cap over the retention window, so a capped player never hits 503.
// A refusal after which an earlier copy of the same UUID may still have been stored: any HTTP refusal
// the operation produced except the in-memory rate cap (429, definitely pre-INSERT, 0 SQL) and a
// different payload under the same UUID (409 idempotency_conflict, final). Non-HTTP errors are bugs.
function refusedByWorld(status, code) {
  return status >= 400 && status < 600 && status !== 429 && code !== 'idempotency_conflict';
}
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
  // with one read (DECISIONS 2026-10-18 W2 SQL boundary). First attempts and in-memory refusals pay no SQL.
  return async (account, input, operation = queueItemAction, namespace = '/api/item-action', options = {}) => {
    if (!account?.characterId) throw new HttpError(409, 'character_required');
    const body = JSON.parse(JSON.stringify(input ?? {}));
    if (!uuid.test(String(body.commandId))) throw new HttpError(422, 'invalid_command_id');
    body.commandId = body.commandId.toLowerCase();
    const owner = `${Number(account.accountId)}:${Number(account.characterId)}`;
    const hash = createHash('sha256').update(namespace + '\0' + JSON.stringify(stable(body))).digest('hex');
    const time = now();
    if (time - sweptAt >= retentionMs) {
      sweptAt = time;
      for (const [id, entries] of characters) { prune(entries, time); if (!entries.size) characters.delete(id); }
    }
    let entries = characters.get(owner);
    const prior = entries?.get(body.commandId);
    if (prior && !expired(prior, time)) {
      if (prior.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict');
      return prior.promise;
    }
    if (!entries) characters.set(owner, entries = new Map());
    if (prior) entries.delete(body.commandId);
    if (entries.size >= maxEntries) prune(entries, time);
    // Never discard an active/unexpired identity to admit another mutation.
    // Coded (P-IR-0): the browser tells "never reached the DB" from a network failure and may retry.
    if (entries.size >= maxEntries) throw new HttpError(503, 'ITEM_ACTION_ADMISSION_CAPACITY', 0, 'ITEM_ACTION_ADMISSION_CAPACITY');
    const entry = { hash, settled: false, finished: 0, promise: null };
    entries.set(body.commandId, entry);
    const forgetRefusal = () => {
      if (entries.get(body.commandId) !== entry) return;
      entries.delete(body.commandId);
      if (!entries.size && characters.get(owner) === entries) characters.delete(owner);
    };
    entry.promise = Promise.resolve().then(() => withRequestIntent(requestIntent(account, body, namespace), async () => {
      const recover = async refusal => {
        if (!options.resend) return refusal();
        let stored = null;
        // A failing lookup must not hide the real refusal; only a payload conflict outranks it.
        try { stored = await recoverReplay(account, body, namespace); }
        catch (error) { if ((error?.statusCode ?? error?.status) === 409) throw error; }
        return stored ?? refusal();
      };
      let reply;
      try { reply = await operation(account, body); }
      catch (error) {
        if (!refusedByWorld(error?.statusCode ?? error?.status, refusalCode(error))) throw error;
        return recover(() => { throw error; });
      }
      return refusedByWorld(reply?.status, reply?.data?.code) ? recover(() => reply) : reply;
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

// Gameplay commands, including command-producing orchestration routes. Settings,
// presence, telemetry, media uploads and account lifecycle are not game commands.
const commandRoutes = new Set([
  '/api/item-action', '/api/social', '/api/status-point', '/api/skill-point',
  '/api/skill-automation', '/api/supply-cycle', '/api/grind-target',
  '/api/world-map-teleport', '/api/saved-town', '/api/job-change', '/api/job-target',
  '/api/npc-dialog', '/api/character-reset', '/api/automation',
  '/api/onboarding/resume', '/api/onboarding/advance', '/api/onboarding/graduate',
  '/api/eden/enroll', '/api/eden/task', '/api/gacha/draw', '/api/gacha/redeem',
  '/api/quest-runtime/job-commit', '/api/assassin-quest/commit', '/api/assassin-quest/action', '/api/quest-runtime/dispatch',
]);
export function isPlayerCommandRoute(path, method) {
  return method === 'POST' && (commandRoutes.has(path) ||
    /^\/api\/ro\/agents\/\d+\/ownership\/commands$/.test(path) ||
    /^\/api\/quest-runtime\//.test(path));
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
    throw new HttpError(429, '操作太快，這次沒有送出', 1, 'PLAYER_COMMAND_RATE_LIMITED');
  };
}
