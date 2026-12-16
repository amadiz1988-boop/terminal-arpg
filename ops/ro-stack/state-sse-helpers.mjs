// G8L-211: moved state projection, safety-net comparison and viewer bookkeeping helpers.
import { createHash } from 'node:crypto';
import { encodeSseEvent } from './combat-sse.mjs';

const MAX_TAKEN_CHARACTERS = 512;

// Timestamps change on every read; they must not count as a state change.
const VOLATILE_KEYS = new Set(['ageMs', 'freshness', 'updatedAt', 'authoritativeAt', 'generatedAt', 'serverTime']);
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const key of Object.keys(value).sort())
    if (!VOLATILE_KEYS.has(key) && value[key] !== undefined) result[key] = stable(value[key]);
  return result;
}
export function stateHash(value) {
  return createHash('sha256').update(JSON.stringify(stable(value ?? null))).digest('hex');
}

// A named event (not a comment) so EventSource can see it and judge staleness.
// eyeMaint: 1 only while the server-wide 奧丁之眼維護 switch is on (state-sse-rollout.json odinEyeMaintenance); absent otherwise, so the frame is unchanged.
export const heartbeatFrame = (timestamp, mirror = null, eyeMaint = false) =>
  encodeSseEvent({ event: 'heartbeat', data: { timestamp, ...(mirror ? { epoch: mirror.epoch, seq: mirror.seq } : {}), ...(eyeMaint ? { eyeMaint: 1 } : {}) } });

// Same field order as readStateSseFingerprints in dashboard.mjs; null when the mirror lacks a field.
// The tail is current HP, SP, zeny, weight and (when emitted) the farm-session kills.
export function mirrorFingerprint(f) {
  if (!f || f.phase === undefined || f.mode === undefined || f.owner === undefined || f.own === undefined || f.map === undefined || !f.supply) return null;
  if (!Array.isArray(f.hp) || !Array.isArray(f.sp) || f.zeny === undefined || !Array.isArray(f.weight)) return null;
  const parts = [f.phase, f.mode, f.owner, f.own, f.map, f.supply.item ?? '', f.supply.amount ?? '', f.hp[0], f.sp[0], f.zeny, f.weight[0]];
  if (f.kills !== undefined) parts.push(f.kills);
  return parts.map((part) => String(part ?? '')).join('|');
}

// Session token of one web connection (not a credential): client generated, URL/line safe.
export const validToken = (value) => /^[A-Za-z0-9._:-]{1,64}$/.test(String(value ?? ''));

const safetyFingerprint = (value) => value && typeof value === 'object' ? value.full ?? null : value ?? null;

// A read /api/state body (DB export) is cold: its position keys are dropped where it enters a viewer, so neither a full, a patch
// nor the change hash can carry or react to a DB coordinate. Position reaches the page only from Native (freshestPosition).
const BODY_POSITION_KEYS = Object.freeze({ character: ['map', 'x', 'y'], derived: ['map', 'playerX', 'playerY'] });
export function coldBody(body) {
  if (!isObject(body)) return body;
  const result = { ...body };
  for (const [part, keys] of Object.entries(BODY_POSITION_KEYS)) {
    if (!isObject(body[part])) continue;
    result[part] = { ...body[part] };
    for (const key of keys) delete result[part][key];
  }
  return result;
}

// Native alone supplies live position and its watermark. An action-read body supplies cold fields;
// neither a newer body timestamp nor absent Native coordinates grants it live authority.
export function freshestPosition(mirror, body) {
  const f = mirror.f ?? {}, changed = { ...mirror.changedAt, ...mirror.sentAt };
  const hasMirror = Number.isFinite(f.x) && Number.isFinite(f.y);
  const pt = hasMirror ? Math.max(...['x', 'y', 'map'].map((key) => Number(changed[key] ?? mirror.updatedAt ?? 0))) : undefined;
  let state = body;
  if (body) {
    state = { ...body };
    if (body.derived) state.derived = { ...body.derived, map: f.map, playerX: f.x, playerY: f.y };
    if (body.character) state.character = { ...body.character, map: f.map, x: f.x, y: f.y };
  }
  return { f, state, pt };
}

export const parseEventId = (value) => {
  const match = /^([^:\s]+):(\d+)$/.exec(String(value ?? '').trim());
  return match ? { epoch: match[1], seq: Number(match[2]) } : null;
};

// A command-result hint outlives the longest command wait (12 s in stat-command-queue.mjs) with a margin.
export const WAKE_HINT_TTL_MS = 17_000;
export const WAKE_HINT_GRACE_MS = 1_000;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// G8L-211: only the changed fields of a re-read /api/state body, against what the viewer already has. character and
// derived are compared key by key (their timestamps ride along only when something else changed); other top-level keys
// as a whole. A key that disappeared is named in `del` ([key] or [part, key] paths) so the client removes it; it is never
// silently kept. Returns { s, del } (either may be empty), or null when nothing changed.
export function diffBody(previous, next) {
  if (!isObject(previous) || !isObject(next)) return null;
  const out = {}, del = [];
  for (const key of Object.keys(next)) {
    if (VOLATILE_KEYS.has(key)) continue;
    if ((key === 'character' || key === 'derived') && isObject(previous[key]) && isObject(next[key])) {
      const part = {};
      for (const name of Object.keys(next[key])) if (!VOLATILE_KEYS.has(name) && !same(previous[key][name], next[key][name])) part[name] = next[key][name];
      let removed = false;
      for (const name of Object.keys(previous[key])) if (!VOLATILE_KEYS.has(name) && next[key][name] === undefined && previous[key][name] !== undefined) { del.push([key, name]); removed = true; }
      if (Object.keys(part).length || removed) {
        for (const name of VOLATILE_KEYS) if (next[key][name] !== undefined) part[name] = next[key][name];
        if (Object.keys(part).length) out[key] = part;
      }
    } else if (!same(previous[key], next[key])) out[key] = next[key];
  }
  for (const key of Object.keys(previous)) if (!VOLATILE_KEYS.has(key) && next[key] === undefined && previous[key] !== undefined && !(key in out)) del.push([key]);
  return Object.keys(out).length || del.length ? { s: out, del } : null;
}
export const patchFrame = (cid, ts, reason, changed) =>
  encodeSseEvent({ event: 'patch', data: { v: 1, t: 'patch', cid, ts, reason, s: changed.s, ...(changed.del.length ? { del: changed.del } : {}) } });

// Safety-net miss log: one JSON object per line and per field ({"event":"g211.safety_miss",...}); scripts/g211-export-safety-misses.mjs reads it.
export const SAFETY_MISS_EVENT = 'g211.safety_miss';
export const SAFETY_KEYS = Object.freeze(['phase', 'mode', 'owner', 'own', 'map', 'supply', 'supply', 'hp', 'sp', 'zeny', 'weight', 'kills']);
export const SAFETY_FIELD_PATHS = Object.freeze(['phase', 'mode', 'owner', 'own', 'character.map', 'supply.item', 'supply.amount', 'character.hp', 'character.sp', 'character.zeny', 'character.weight', 'state.kills']);
export const safetyMissLine = ({ characterId, field, server, native, detectedAt, epoch, seq, serverVersion = null }) =>
  JSON.stringify({ event: SAFETY_MISS_EVENT, code: 'STATE_SSE_SAFETY_MISS', characterId, field, serverValueHash: createHash('sha256').update(String(server)).digest('hex').slice(0, 12), serverValue: String(server).slice(0, 40), nativeValue: String(native).slice(0, 40), detectedAt, epoch, seq, serverVersion, nativeVersion: { epoch, seq } });

// Wake reads share the dashboard DB pool (dashboard-db.mjs: default 8, at most 16 connections) with every other query, so they
// may use the pool size minus a headroom for those queries; never a fixed fan-out of their own.
export const WAKE_POOL_HEADROOM = 3;
const DEFAULT_DB_POOL_SIZE = 8, MAX_DB_POOL_SIZE = 16;
export function wakeLoadLimit(poolSize = DEFAULT_DB_POOL_SIZE) {
  const size = Math.min(MAX_DB_POOL_SIZE, Math.max(1, Math.floor(Number(poolSize)) || DEFAULT_DB_POOL_SIZE));
  return Math.max(1, size - WAKE_POOL_HEADROOM);
}
export const MAXIMUM_WAKE_LOADS = wakeLoadLimit();

// Another connection of this node holds the character with a different token.
export function holderOf(characterId, token) {
  for (const viewer of this.viewers) if (viewer.optIn && viewer.characterId === characterId && viewer.token !== token) return viewer;
  return null;
}

// Reuse the stream ownership decision for HTTP writes. A legacy headless
// caller is admitted only when no tab owns or has lost this character.
// This only stops a stale tab after a takeover; it is not authorization (the
// session cookie is). Any unused well-formed token is admitted while no tab holds.
export function canWrite(characterId, token) {
  if (!validToken(token)) {
    for (const old of this.taken.get(characterId)?.keys() ?? []) this.isTaken(characterId, old);
    return !this.holderOf(characterId, null) && !this.taken.get(characterId)?.size;
  }
  return !this.isTaken(characterId, token) && !this.holderOf(characterId, token);
}

export function isTaken(characterId, token) {
  const tokens = this.taken.get(characterId);
  const expires = tokens?.get(token);
  if (expires === undefined) return false;
  if (expires > this.clock()) return true;
  tokens.delete(token);
  return false;
}

export function rememberTaken(characterId, token) {
  const now = this.clock();
  for (const [id, tokens] of this.taken) {
    for (const [old, expires] of tokens) if (expires <= now) tokens.delete(old);
    if (!tokens.size) this.taken.delete(id);
  }
  let tokens = this.taken.get(characterId);
  if (!tokens) this.taken.set(characterId, (tokens = new Map()));
  tokens.set(token, now + this.takenTtlMs);
  while (tokens.size > 8) tokens.delete(tokens.keys().next().value);
  // Global cap: oldest-inserted characters go first (a dropped entry only loses the `taken` answer to a late resume).
  while (this.taken.size > MAX_TAKEN_CHARACTERS) this.taken.delete(this.taken.keys().next().value);
}

export function takenFrame(characterId) {
  return encodeSseEvent({ event: 'taken', data: { v: 1, cid: characterId } });
}

// A terminal write still obeys Node backpressure. Once detached, no viewer sweep owns this
// response: one deadline bounds the wait, and drain/close/error remove all of its resources.
function finishTaken(response, frame) {
  if (response.destroyed) return;
  if ((response.writableLength ?? 0) + Buffer.byteLength(frame) > this.maximumViewerBufferBytes) {
    this.metrics.overLimitClosed += 1;
    this.log('STATE_SSE_OVER_LIMIT taken');
    response.destroy?.();
    return;
  }
  try {
    if (response.write(frame) !== false) { response.end(); return; }
  } catch {
    try { response.end(); } finally { response.destroy?.(); }
    return;
  }
  let timer;
  const cleanup = () => {
    clearTimeout(timer);
    response.removeListener?.('drain', drained);
    response.removeListener?.('close', cleanup);
    response.removeListener?.('error', failed);
  };
  const drained = () => { cleanup(); if (!response.destroyed && !response.writableEnded) response.end(); };
  const failed = () => { cleanup(); response.destroy?.(); };
  response.once?.('drain', drained);
  response.once?.('close', cleanup);
  response.once?.('error', failed);
  timer = setTimeout(failed, this.congestedCloseMs);
  timer.unref?.();
}

// A connection that lost the character gets `taken` and is ended; its token is remembered so a
// later resume (phone screen back on) is answered with `taken` instead of stealing it back.
export function takeFrom(viewer, byToken = null) {
  this.metrics.taken += 1;
  // A shared token still loses its old viewer, but must remain usable by the new one.
  if (viewer.token !== byToken) this.rememberTaken(viewer.characterId, viewer.token);
  this.close(viewer, false); // Releases ownership; an already stalled reader is destroyed here.
  finishTaken.call(this, viewer.response, this.takenFrame(viewer.characterId));
}

// Answer a connection that already lost the character: one `taken` event, then the stream ends.
export function rejectTaken(response, characterId, headers) {
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store', connection: 'keep-alive', 'x-accel-buffering': 'no', ...headers });
  finishTaken.call(this, response, `retry: 5000\n${this.takenFrame(characterId)}`);
}

// The hub reports that another node took the character over (or answered a RESUME with TAKEN).
export function markTaken(characterId, token) {
  if (!validToken(token)) return;
  this.rememberTaken(characterId, token);
  for (const viewer of [...this.viewers])
    if (viewer.optIn && viewer.characterId === characterId && viewer.token === token) this.takeFrom(viewer, null);
}

// Pushed viewers: the DB fingerprint must agree with the mirror. The DB export trails a push,
// so each mismatched field has its own safetyGraceMs. Unrelated activity cannot renew it. A miss is only logged
// and counted: the safety net never sends, snapshots or reloads anything to the screen.
// The export can also lead: Native coalesces VITALS (coalesce_ms 300) while the live export may write the row first
// (整合預演 r2 §2). A mismatch against a row written within SAFETY_IN_FLIGHT_MS (coalesce + network margin) is held, and the
// next tick confirms it from the mirror alone (0 SQL): a pushed new value of that field since the sample clears it.
// A mirror that did not move is not proof of a lost push either: Native sends only net changes, so a value that went down and came
// back inside one coalesce window (hurt, then a potion 60 ms later) is never pushed, while the export may have sampled the dip
// (整合預演 r7 N1, character.hp). Such a field becomes a suspect and is decided by the next regular safety slice that reads this
// character (no extra SQL): the DB agrees with the mirror by then = cleared; it still disagrees = a real miss, reported at once.
export const SAFETY_IN_FLIGHT_MS = 1_000;
// persistent_agent_live_status.updated_at (datetime(3), same host clock); null when absent or unreadable.
const dbWrittenAt = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, sec, frac = '0'] = match;
  const at = new Date(+y, +mo - 1, +d, +h, +mi, +sec, Number(frac.padEnd(3, '0').slice(0, 3))).getTime();
  return Number.isFinite(at) ? at : null;
};
function reportSafetyMiss(id, missed, db, native, { epoch, seq }, serverVersion, detectedAt) {
  const signature = missed.map((i) => i + ':' + db[i] + '#' + native[i]).join('|');
  if (this.reportedMisses.get(id) === signature) return;
  this.reportedMisses.set(id, signature);
  this.metrics.safetyMisses += 1;
  for (const i of missed) this.log(safetyMissLine({ characterId: id, field: SAFETY_FIELD_PATHS[i], server: db[i], native: native[i], detectedAt, epoch, seq, serverVersion }));
}
export function checkSafetyNet(id, sample) {
  const pushed = [...(this.byCharacter.get(id) ?? [])].filter((viewer) => viewer.delta);
  if (!pushed.length) return;
  const mirror = this.live.mirror(id);
  if (!mirror) return;
  const dbFingerprint = safetyFingerprint(sample);
  const mirrored = mirrorFingerprint(mirror.f);
  if (mirrored === null || dbFingerprint === null || mirrored === dbFingerprint) { this.reportedMisses.delete(id); this.safetySuspect.delete(id); return; }
  const keys = SAFETY_KEYS, now = this.clock();
  const db = dbFingerprint.split('|'), native = mirrored.split('|');
  const missed = keys.map((key, i) => ((key !== 'kills' || db[i] !== '') && (db[i] ?? '') !== (native[i] ?? '') && now - (mirror.changedAt?.[key] ?? mirror.updatedAt) >= this.safetyGraceMs ? i : -1)).filter((i) => i >= 0);
  // This read is the recheck of a suspect: its fields were already held once and the mirror has not moved since, so they are
  // decided now (a row that keeps being rewritten must not postpone the verdict forever). Anything else still gets the hold.
  const suspect = this.safetySuspect.get(id);
  this.safetySuspect.delete(id);
  const rechecked = suspect ? missed.filter((i) => suspect.missed.includes(i) && suspect.native[i] === native[i]) : [];
  const fresh = missed.filter((i) => !rechecked.includes(i));
  const serverVersion = sample?.version ?? null;
  if (rechecked.length) reportSafetyMiss.call(this, id, rechecked, db, native, mirror, serverVersion, new Date(now).toISOString());
  if (!fresh.length) return;
  const writtenAt = dbWrittenAt(sample?.version?.updatedAt);
  if (writtenAt !== null && now - writtenAt < SAFETY_IN_FLIGHT_MS) {
    this.safetyPending.set(id, { at: now, missed: fresh, db, native, epoch: mirror.epoch, seq: mirror.seq, serverVersion });
    return;
  }
  reportSafetyMiss.call(this, id, fresh, db, native, mirror, serverVersion, new Date(now).toISOString());
}
// Held mismatches (at most one per pushed character, each from the previous safety slice): mirror only, no reads.
// A field whose mirror did not move turns into a suspect; the next safety slice that reads the character decides it.
export function confirmSafetyPending() {
  const now = this.clock();
  for (const [id, entry] of [...this.safetyPending]) {
    if (now - entry.at < SAFETY_IN_FLIGHT_MS) continue;
    this.safetyPending.delete(id);
    const mirror = this.byCharacter.has(id) ? this.live.mirror(id) : null;
    const current = mirror ? mirrorFingerprint(mirror.f)?.split('|') : null;
    if (!current) continue;
    // The field still holds the value compared then: no push of it has landed since the sample. That is only a suspicion
    // (see above): the verdict waits for the next regular safety read of this character, which costs no extra SQL.
    const still = entry.missed.filter((i) => current[i] === entry.native[i]);
    if (still.length) this.safetySuspect.set(id, { ...entry, missed: still });
  }
}

// A connect/action read supplies cold fields only alongside a trusted Native mirror.
// A full is written only when one is required (a requested baseline, or no earlier body); otherwise only the changed fields.
export function writeFull(viewer, body, hash, wakeAt = 0, previous = undefined) {
  const mirror = this.live.mirror(viewer.characterId);
  let reason = viewer.wantFull;
  if (!reason) {
    if (hash === viewer.hash) { this.metrics.unchanged += 1; return true; }
    reason = wakeAt ? 'wake' : 'refresh';
  }
  if (!mirror) {
    // Keep the single connect read for the arriving full. Missing Native
    // fulls never request another snapshot or API read on a timer.
    return true;
  }
  if (!viewer.wantFull && viewer.fullId && previous) {
    viewer.hash = hash;
    const changed = diffBody(previous, body);
    if (!changed) return true;
    this.metrics.frames += 1;
    this.metrics.patches += 1;
    this.write(viewer, patchFrame(viewer.characterId, this.clock(), reason, changed));
    return true;
  }
  viewer.wantFull = null;
  viewer.hash = hash;
  this.metrics.frames += 1;
  this.metrics.fulls += 1;
  const position = freshestPosition(mirror, body);
  const data = { v: 1, t: 'full', cid: viewer.characterId, epoch: mirror.epoch, seq: mirror.seq, ts: this.clock(), pt: position.pt, reason, f: position.f, state: position.state };
  viewer.fullId = `${mirror.epoch}:${mirror.seq}`;
  viewer.initialBodyDelivered = true;
  this.write(viewer, encodeSseEvent({ event: 'full', id: viewer.fullId, data }));
  return true;
}

// The configured command-result source (web / both / native).
const COMMAND_SOURCES = ['both', 'native'];
// Normalizes the configured source and hands it to the relay in the same step, so the two cannot disagree.
export function syncCommandSource(relay, settings) {
  const source = COMMAND_SOURCES.includes(settings?.commandSource) ? settings.commandSource : 'web';
  relay?.setCommandSource?.(source);
  return source;
}

// G8L-211 P-INVHYDRATE: like rAthena's inventory list on map entry, the browser learns what a bag slot is (dashboard inventoryItemFacts,
// the /api/state rule) without any follow-up read. A full or delta keeps only Native's index information (the frame stays small, #256);
// the item facts travel as bounded `itemfacts` events ahead of the frame that needs them, each item id once per connection.
// One lookup per item id and asset index version (not per viewer and frame); every cache and buffer here is capped.
export const ITEM_FACTS_CACHE_CAP = 4096; // lookups per asset index version, and ids remembered per connection
export const ITEM_FACTS_EVENT_BYTES = 6144; // one `itemfacts` event stays far below the socket's 16 KB high-water mark
export function createItemFacts(itemFacts, version = null, cap = ITEM_FACTS_CACHE_CAP) {
  const cache = new Map();
  let cached;
  const factsOf = (itemId) => {
    if (!version) return itemFacts(itemId);
    const now = version();
    if (now !== cached || cache.size >= cap) { cache.clear(); cached = now; }
    let facts = cache.get(itemId);
    if (facts === undefined) { facts = itemFacts(itemId); cache.set(itemId, facts); }
    return facts;
  };
  return {
    // `itemfacts` events for the item ids of f.inv.d this connection has not been sent. The ids are only remembered once the write
    // carrying them was made (commit). A connection cut off by the per-viewer cap takes its sent-set with it: the reconnect starts empty.
    frames(viewer, f) {
      if (!viewer) return ''; // a frame with no bag (gone, reject) written without a connection record
      viewer.factsPending = null;
      if (!itemFacts || !Array.isArray(f?.inv?.d)) return '';
      const sent = viewer.factsSent ?? new Set(), ids = new Set(), items = [];
      for (const slot of f.inv.d) {
        const id = Number(slot.id ?? slot.itemId);
        if (Number.isFinite(id) && !sent.has(id) && !ids.has(id)) { ids.add(id); items.push({ id, ...factsOf(id) }); }
      }
      if (!ids.size) return '';
      viewer.factsPending = ids;
      let out = '', batch = [], bytes = 0;
      const flush = () => { if (batch.length) out += encodeSseEvent({ event: 'itemfacts', data: { v: 1, t: 'itemfacts', items: batch } }); batch = []; bytes = 0; };
      for (const item of items) {
        const size = Buffer.byteLength(JSON.stringify(item));
        if (batch.length && bytes + size > ITEM_FACTS_EVENT_BYTES) flush();
        batch.push(item); bytes += size;
      }
      flush();
      return out;
    },
    commit(viewer) {
      const ids = viewer.factsPending; viewer.factsPending = null;
      if (!ids) return;
      const sent = viewer.factsSent ??= new Set();
      for (const id of ids) sent.add(id);
      for (const id of sent) { if (sent.size <= cap) break; sent.delete(id); } // oldest first
    },
    size: () => cache.size,
  };
}

// PK-W3 (F013/F015): a hidden page keeps its stream (POST /api/web-presence says hidden / shown). While hidden its Native deltas
// and the visual-only combat / sight frames are held, not written; command results, social, mail, service, gone, reject, resync and
// fulls still go out, and heartbeats come once a minute (start()). Shown again it gets one catch-up on this same stream: the held
// deltas from the relay ring when they are no bigger than its last full, otherwise Native's full. Never more than a reopen sent.
export function showViewer(broker, viewer, hidden) {
  if (viewer.closed || viewer.hidden === hidden) return;
  viewer.hidden = hidden;
  if (hidden) return;
  const held = viewer.held, position = broker.relay.position(viewer.characterId);
  viewer.held = null;
  if (held) {
    const events = broker.relay.replay(viewer.characterId, held.epoch, held.seq); // null: another epoch or out of the ring
    const frames = events?.map((event) => broker.deltaFrame(event, viewer));
    if (!frames || frames.reduce((n, frame) => n + Buffer.byteLength(frame), 0) > viewer.fullBytes) {
      broker.requireFull(viewer, 'resume');
      broker.relay.requestSnapshot(viewer.characterId, { connect: true });
      return;
    }
    for (const frame of frames) broker.write(viewer, frame);
    broker.metrics.replayed += frames.length;
  }
  // Shown: the page's watchdog counts from now, so it hears from this stream at once.
  if (broker.relay.healthy === true && viewer.stalledAt === null && !viewer.wantFull) broker.write(viewer, heartbeatFrame(broker.clock(), position, broker.settings.odinEyeMaintenance));
}
// A hidden viewer that holds a baseline skips this frame (showViewer catches it up); the first held delta marks where.
export function holdsFrame(viewer, event) {
  if (!viewer.hidden || viewer.wantFull || viewer.gone || !['delta', 'combat', 'sight'].includes(event.type)) return false;
  if (event.type === 'delta' && !viewer.held) viewer.held = { epoch: event.epoch, seq: event.seq - 1 };
  return true;
}
