// G8L-211: same-origin SSE for the player's /api/state payload. Every read point is exactly one of:
//  (a) forward what Native pushed (full / delta / gone / position; a Native full is forwarded as it is, never followed by a re-read),
//  (b) a read caused by a user action: the connect / resume / drain full of that viewer, and one identified result read
//      for an explicit queued action; the bare V1 wake fan-out is the accepted transition exception,
//  (c) the log-only safety net (compare + log, fixed budget, no viewers no run, never reaches the screen).
// Nothing re-reads on a timer (the 5 s full reread, the 30 s cold reload, the session revalidation and the legacy fingerprint
// reload are all gone). The session is validated once when the stream connects (dashboard.mjs route), never while it is open.
// A frame is written only when the payload hash changes.
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { encodeSseEvent } from './combat-sse.mjs';

export class StateSseRollout {
  constructor({ configPath, clock = Date.now, cacheMs = 1_000 } = {}) {
    this.configPath = configPath;
    this.clock = clock;
    this.cacheMs = cacheMs;
    this.cached = null;
  }

  async enabled() {
    return (await this.settings()).enabled;
  }

  // `delta` (default ON; only an explicit false turns it off) switches viewers to pushed full/delta events; `safetyNetMs` is
  // then clamped to 5000-10000. With delta off the fingerprint cadence stays 500 ms.
  async settings() {
    const now = this.clock();
    if (this.cached && now - this.cached.at < this.cacheMs) return this.cached.value;
    let value = { enabled: true, delta: true, safetyNetMs: 5_000 };
    try {
      const file = JSON.parse(await readFile(this.configPath, 'utf8'));
      const delta = file.delta !== false;
      value = {
        enabled: file.enabled !== false, delta,
        safetyNetMs: delta ? Math.min(10_000, Math.max(5_000, Number(file.safetyNetMs) || 5_000)) : SAFETY_NET_OFF_MS,
      };
    } catch (error) {
      if (error.code !== 'ENOENT') value = { enabled: false, delta: false, safetyNetMs: SAFETY_NET_OFF_MS };
    }
    this.cached = { at: now, value };
    return value;
  }
}

const SAFETY_NET_OFF_MS = 500;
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
const heartbeatFrame = (timestamp, mirror = null) =>
  encodeSseEvent({ event: 'heartbeat', data: mirror ? { timestamp, epoch: mirror.epoch, seq: mirror.seq } : { timestamp } });

// Same field order as readStateSseFingerprints in dashboard.mjs; null when the mirror lacks a field.
// The tail is current HP, SP, zeny and weight (the cur half of the [cur,max] pairs).
export function mirrorFingerprint(f) {
  if (!f || f.phase === undefined || f.mode === undefined || f.owner === undefined || f.own === undefined || f.map === undefined || !f.supply) return null;
  if (!Array.isArray(f.hp) || !Array.isArray(f.sp) || f.zeny === undefined || !Array.isArray(f.weight)) return null;
  return [f.phase, f.mode, f.owner, f.own, f.map, f.supply.item ?? '', f.supply.amount ?? '', f.hp[0], f.sp[0], f.zeny, f.weight[0]].map((part) => String(part ?? '')).join('|');
}

// Session token of one web connection (not a credential): client generated, URL/line safe.
export const validToken = (value) => /^[A-Za-z0-9._:-]{1,64}$/.test(String(value ?? ''));

// Legacy viewers compare only the original seven fingerprint fields; `full` (delta mode safety net) adds hp|sp|zeny|weight.
const fingerprintParts = (value) =>
  value && typeof value === 'object' ? { legacy: value.legacy ?? null, full: value.full ?? null } : { legacy: value ?? null, full: value ?? null };

// A full is built from two position sources: the Native mirror (exact only as of the last full/position delta,
// so it can still hold the entry coordinate) and the /api/state body (live status export). The newer sample wins
// and `pt` names its time, so a safety-net full never carries a coordinate older than one already shown.
export function freshestPosition(mirror, body) {
  const f = mirror.f ?? {}, changed = { ...mirror.changedAt, ...mirror.sentAt }, d = body?.derived;
  const hasMirror = Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y));
  const mirrorAt = hasMirror ? Math.max(...['x', 'y', 'map'].map((key) => Number(changed[key] ?? mirror.updatedAt ?? 0))) : null;
  const bodyAt = Number(d?.updatedAt ?? d?.freshness?.authoritativeAt);
  const usable = d && Number.isFinite(Number(d.playerX)) && Number.isFinite(Number(d.playerY)) && Number.isFinite(bodyAt) && (f.map === undefined || d.map === f.map);
  if (usable && (!hasMirror || bodyAt > mirrorAt)) return { f: { ...f, x: Number(d.playerX), y: Number(d.playerY) }, state: body, pt: bodyAt };
  let state = body;
  if (usable && (Number(d.playerX) !== Number(f.x) || Number(d.playerY) !== Number(f.y))) {
    state = { ...body, derived: { ...d, playerX: f.x, playerY: f.y } };
    if (body.character) state.character = { ...body.character, x: f.x, y: f.y };
  }
  return { f, state, pt: mirrorAt ?? undefined };
}

const parseEventId = (value) => {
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
const patchFrame = (cid, ts, reason, changed) =>
  encodeSseEvent({ event: 'patch', data: { v: 1, t: 'patch', cid, ts, reason, s: changed.s, ...(changed.del.length ? { del: changed.del } : {}) } });

// Safety-net miss log: one JSON object per line and per field ({"event":"g211.safety_miss",...}); scripts/g211-export-safety-misses.mjs reads it.
export const SAFETY_MISS_EVENT = 'g211.safety_miss';
export const SAFETY_KEYS = Object.freeze(['phase', 'mode', 'owner', 'own', 'map', 'supply', 'supply', 'hp', 'sp', 'zeny', 'weight']);
export const SAFETY_FIELD_PATHS = Object.freeze(['phase', 'mode', 'owner', 'own', 'character.map', 'supply.item', 'supply.amount', 'character.hp', 'character.sp', 'character.zeny', 'character.weight']);
export const safetyMissLine = ({ characterId, field, server, native, detectedAt, epoch, seq }) =>
  JSON.stringify({ event: SAFETY_MISS_EVENT, characterId, field, serverValueHash: createHash('sha256').update(String(server)).digest('hex').slice(0, 12), serverValue: String(server).slice(0, 40), nativeValue: String(native).slice(0, 40), detectedAt, epoch, seq });

export const FULL_RETRY_MAX = 4;
// Wake reads share the dashboard DB pool (dashboard-db.mjs: default 8, at most 16 connections) with every other query, so they
// may use the pool size minus a headroom for those queries; never a fixed fan-out of their own.
export const WAKE_POOL_HEADROOM = 3;
const DEFAULT_DB_POOL_SIZE = 8, MAX_DB_POOL_SIZE = 16;
export function wakeLoadLimit(poolSize = DEFAULT_DB_POOL_SIZE) {
  const size = Math.min(MAX_DB_POOL_SIZE, Math.max(1, Math.floor(Number(poolSize)) || DEFAULT_DB_POOL_SIZE));
  return Math.max(1, size - WAKE_POOL_HEADROOM);
}
export const MAXIMUM_WAKE_LOADS = wakeLoadLimit();

export class StateSseBroker {
  constructor({
    loadState,
    checkChanges = null,
    onViewerHeartbeat = null,
    heartbeatMs = 15_000,
    changeCheckMs = 500,
    refreshMs = 5_000,
    maximumViewersPerAccount = 4,
    maximumViewers = 512,
    congestedCloseMs = 30_000,
    takenTtlMs = 30 * 60_000,
    minimumLoadIntervalMs = 1_000,
    wakeLoadIntervalMs = 200,
    trace = false,
    maximumConcurrentLoads = 8,
    maximumConcurrentWakeLoads = MAXIMUM_WAKE_LOADS,
    fullRetryMax = FULL_RETRY_MAX,
    loadTimeoutMs = 10_000,
    maximumFailures = 3,
    clock = Date.now,
    relay = null,
    settingsProvider = null,
    fullWaitMs = 1_500,
    safetyGraceMs = 2_000,
    safetyBudget = 25,
    log = (line) => console.warn(line),
  }) {
    this.relay = relay;
    this.congestedCloseMs = congestedCloseMs;
    this.takenTtlMs = takenTtlMs;
    this.taken = new Map(); // characterId -> Map(token -> expiresAt): connections that lost the character
    this.settingsProvider = settingsProvider;
    this.settings = { delta: false, safetyNetMs: SAFETY_NET_OFF_MS };
    this.fullWaitMs = fullWaitMs;
    this.safetyGraceMs = safetyGraceMs;
    this.log = log;
    // characterId -> count of installed bodies (wake reads and ordinary loads); a read that straddles a newer install is dropped.
    this.bodyGen = new Map();
    this.lastCheckAt = 0;
    this.reportedMisses = new Map();
    this.safetyBudget = Math.max(1, Math.floor(Number(safetyBudget) || 25)); // characters compared per safety tick
    this.safetyCursor = 0;
    relay?.onEvent((event) => this.publish(event));
    relay?.onTaken?.(({ cid, token }) => this.markTaken(cid, token));
    this.loadState = loadState;
    this.checkChanges = checkChanges;
    this.onViewerHeartbeat = onViewerHeartbeat;
    this.lastSettingsAt = 0;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    this.refreshMs = refreshMs;
    this.maximumViewersPerAccount = maximumViewersPerAccount;
    this.maximumViewers = maximumViewers;
    this.minimumLoadIntervalMs = minimumLoadIntervalMs;
    // A command-result wake is a real change signal: its load may follow the previous one after this short gap.
    this.wakeLoadIntervalMs = wakeLoadIntervalMs;
    this.expectedWakes = new Map();
    // A command-result wake reads a pushed character once (not once per viewer) in its own bounded pool, so a burst of
    // commands on many characters does not queue behind the global cap. characterId -> { at, lastAt, running, again, timer }.
    this.wakeReads = new Map();
    this.wakeQueue = new Set();
    this.activeWakeLoads = 0;
    this.maximumConcurrentWakeLoads = maximumConcurrentWakeLoads;
    this.fullRetryMax = fullRetryMax;
    // Per-hop latency (off by default): hop -> { n, sum, max }; a function is called per sample instead of aggregating.
    this.trace = trace;
    this.latency = new Map();
    this.maximumConcurrentLoads = maximumConcurrentLoads;
    this.loadTimeoutMs = loadTimeoutMs;
    this.maximumFailures = maximumFailures;
    this.activeLoads = 0;
    this.clock = clock;
    this.viewers = new Set();
    this.byCharacter = new Map();
    this.pendingLoads = new Set();
    this.fingerprints = new Map();
    this.timer = null;
    this.heartbeatTimer = null;
    this.checking = false;
    this.metrics = { accepted: 0, rejected: 0, wakes: 0, checks: 0, frames: 0, unchanged: 0, errors: 0, timeouts: 0, deferred: 0, mismatches: 0, published: 0, replayed: 0, fulls: 0, safetyMisses: 0, taken: 0, takenRejected: 0, congested: 0, congestedClosed: 0, staleClosed: 0, droppedWrites: 0, safetyChecks: 0, safetyCompared: 0, wakeReads: 0, staleWakeReads: 0, staleReads: 0, patches: 0, fullRetries: 0, degraded: 0 };
  }

  // `optIn` (the client sent delta=1) is a new client: it holds the character through one connection
  // (newest wins, the older gets `taken`) and, with the flag on, uses pushed full/delta. Legacy clients
  // (no opt-in) keep the old behaviour. `resume` re-claims the character with an existing token.
  subscribe({ response, accountId, characterId, request, query = '', headers = {}, lastEventId = request?.headers?.['last-event-id'] ?? null, lastCid = null, optIn = false, token = null, resume = false, forceFull = false, sessionHash = null, presenceId = null }) {
    const delta = optIn && Boolean(this.relay) && this.settings.delta;
    characterId = Number(characterId);
    if (optIn) {
      if (!validToken(token)) { token = randomUUID(); resume = false; }
      if (this.isTaken(characterId, token) || (resume && this.holderOf(characterId, token))) {
        this.metrics.takenRejected += 1;
        this.rejectTaken(response, characterId, headers);
        return false;
      }
    } else token = null;
    // A last id from another character is no basis for a replay.
    if (lastCid !== null && lastCid !== undefined && lastCid !== '' && Number(lastCid) !== characterId) lastEventId = null;
    // The limits are judged before anything is taken over: a 429 must not cost the old window its character.
    // The opt-in viewers this one would replace do not count.
    const replaced = (viewer) => optIn && viewer.optIn && viewer.characterId === characterId;
    const sameAccount = [...this.viewers].filter((viewer) => viewer.accountId === Number(accountId) && !replaced(viewer)).length;
    const error =
      sameAccount >= this.maximumViewersPerAccount ? 'state_stream_account_limit'
        : [...this.viewers].filter((viewer) => !replaced(viewer)).length >= this.maximumViewers ? 'state_stream_global_limit' : null;
    if (error) {
      this.metrics.rejected += 1;
      response.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30', ...headers });
      response.end(JSON.stringify({ error }));
      return false;
    }
    // Keep the subscription only across this synchronous replacement, never after the last viewer leaves.
    const previous = delta && [...this.viewers].find(v => replaced(v) && v.relayAttached);
    if (previous) this.relay.subscribe(characterId, previous.token);
    // Same node: newest connection wins, immediately (the hub only matters for other nodes).
    if (optIn) for (const viewer of [...this.viewers]) if (replaced(viewer)) this.takeFrom(viewer, token);
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...headers,
    });
    response.write(`retry: 5000\n: connected\n\n`);
    const viewer = {
      response, request, query,
      accountId: Number(accountId),
      characterId,
      optIn, token, resume, forceFull, sessionHash, presenceId,
      dirty: true, computing: false, hash: null, lastLoadAt: 0, lastSuccessAt: 0, failures: 0, trailing: null, closed: false,
      delta, wantFull: null, fullDeadline: 0, congested: false, congestedAt: 0, relayAttached: false,
    };
    this.viewers.add(viewer);
    if (!this.byCharacter.has(characterId)) this.byCharacter.set(characterId, new Set());
    this.byCharacter.get(characterId).add(viewer);
    this.metrics.accepted += 1;
    const close = () => this.close(viewer);
    response.once?.('close', close);
    response.once?.('error', close);
    if (delta) this.attach(viewer, resume && !forceFull ? parseEventId(lastEventId) : null, resume);
    if (previous) this.relay.unsubscribe(characterId);
    this.start();
    void this.flush([viewer]);
    return true;
  }

  // Another connection of this node holds the character with a different token.
  holderOf(characterId, token) {
    for (const viewer of this.viewers) if (viewer.optIn && viewer.characterId === characterId && viewer.token !== token) return viewer;
    return null;
  }

  isTaken(characterId, token) {
    const tokens = this.taken.get(characterId);
    const expires = tokens?.get(token);
    if (expires === undefined) return false;
    if (expires > this.clock()) return true;
    tokens.delete(token);
    return false;
  }

  rememberTaken(characterId, token) {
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

  takenFrame(characterId) {
    return encodeSseEvent({ event: 'taken', data: { v: 1, cid: characterId } });
  }

  // A connection that lost the character gets `taken` and is ended; its token is remembered so a
  // later resume (phone screen back on) is answered with `taken` instead of stealing it back.
  takeFrom(viewer, byToken = null) {
    if (viewer.token === byToken) return this.close(viewer);
    this.metrics.taken += 1;
    this.rememberTaken(viewer.characterId, viewer.token);
    try { viewer.response.write(this.takenFrame(viewer.characterId)); } catch {}
    this.close(viewer);
  }

  // Answer a connection that already lost the character: one `taken` event, then the stream ends.
  rejectTaken(response, characterId, headers) {
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store', connection: 'keep-alive', 'x-accel-buffering': 'no', ...headers });
    response.write(`retry: 5000\n${this.takenFrame(characterId)}`);
    response.end();
  }

  // The hub reports that another node took the character over (or answered a RESUME with TAKEN).
  markTaken(characterId, token) {
    if (!validToken(token)) return;
    this.rememberTaken(characterId, token);
    for (const viewer of [...this.viewers])
      if (viewer.optIn && viewer.characterId === characterId && viewer.token === token) this.takeFrom(viewer, null);
  }

  // Pushed-mode connect: replay from the relay ring when Last-Event-ID is still covered,
  // otherwise queue a full (mirror + /api/state body).
  attach(viewer, last, resume = false) {
    // A full the hub answers inside subscribe() belongs to the connect full below, not to a native one.
    viewer.attaching = true;
    viewer.relayAttached = true;
    this.relay.subscribe(viewer.characterId, viewer.token, { resume, lastSeq: last?.seq ?? null });
    viewer.attaching = false;
    if (viewer.closed) return;
    const terminal = this.relay.terminal(viewer.characterId);
    if (terminal) { viewer.gone = true; viewer.dirty = false; this.write(viewer, this.deltaFrame(terminal)); return; }
    const mirror = this.relay.mirror(viewer.characterId);
    const events = last && mirror && last.epoch === mirror.epoch ? this.relay.replay(viewer.characterId, last.epoch, last.seq) : null;
    if (events) {
      for (const event of events) this.write(viewer, this.deltaFrame(event));
      // Also acknowledge an empty replay so the client can restore hot authority immediately.
      this.write(viewer, heartbeatFrame(this.clock(), mirror));
      this.metrics.replayed += events.length;
      viewer.dirty = false;
      viewer.lastSuccessAt = viewer.lastLoadAt = this.clock();
      return;
    }
    // A client that asks for a full (a locked screen resubscribing) gets one even when its ids are still covered.
    this.requireFull(viewer, last ? 'resume' : viewer.forceFull ? 'resubscribe' : 'connect');
    if (mirror) this.hotFull(viewer, mirror, viewer.wantFull);
    if (!mirror) this.relay.requestSnapshot(viewer.characterId);
  }

  detach(viewer) {
    if (!viewer.relayAttached) return;
    viewer.relayAttached = false;
    this.relay.unsubscribe(viewer.characterId);
  }

  requireFull(viewer, reason) {
    viewer.wantFull = reason;
    viewer.fullTries = 0;
    viewer.fullDeadline = this.clock() + this.fullWaitMs;
    viewer.dirty = true;
  }

  deltaFrame(event) {
    const { type, cid, epoch, seq, ts, u, r, f, expected, got, reason, retryMs } = event;
    const data = type === 'resync' ? { v: 1, t: type, cid, epoch, expected, got, reason } : { v: 1, t: type, cid, epoch, seq, ts, u, r, f, retryMs };
    return encodeSseEvent({ event: type, id: ['resync', 'reject'].includes(type) ? undefined : `${epoch}:${seq}`, data });
  }

  // Backpressure: a slow reader gets no further pushes; once drained it receives one full.
  write(viewer, frame) {
    if (viewer.closed) return false;
    if (viewer.congested) { this.metrics.droppedWrites += 1; return false; }
    let accepted;
    try { accepted = viewer.response.write(frame); } catch { this.metrics.staleClosed += 1; this.close(viewer); return false; }
    if (accepted === false) {
      viewer.congested = true;
      viewer.congestedAt = this.clock();
      this.metrics.congested += 1;
      viewer.response.once?.('drain', () => {
        viewer.congested = false;
        if (viewer.closed) return;
        if (viewer.delta) {
          const mirror = this.relay.mirror(viewer.characterId);
          // The drain full is Native's mirror plus the body the viewer already holds: no re-read after it.
          if (mirror) { this.hotFull(viewer, mirror, 'drain'); return; }
          if (viewer.gone) this.write(viewer, this.deltaFrame(this.relay.terminal(viewer.characterId)));
          else this.requireFull(viewer, 'drain');
        }
        viewer.hash = null; viewer.dirty = !viewer.gone;
        void this.flush([viewer]);
      });
    }
    return true;
  }

  // Hot-field baselines bypass API admission and its load throttle.
  hotFull(viewer, mirror, reason) {
    if (viewer.closed || viewer.congested) return;
    viewer.wantFull = null;
    viewer.degraded = false;
    viewer.fullTries = 0;
    viewer.gone = false;
    viewer.hotRevision = (viewer.hotRevision ?? 0) + 1;
    this.bumpBodyGen(viewer.characterId);
    viewer.fullId = mirror.epoch + ':' + mirror.seq;
    viewer.lastSuccessAt = this.clock();
    if (viewer.body) viewer.hash = stateHash(viewer.body);
    this.metrics.fulls += 1;
    const position = freshestPosition(mirror, viewer.body);
    this.write(viewer, encodeSseEvent({ event: 'full', id: viewer.fullId, data: { v: 1, t: 'full', cid: viewer.characterId, epoch: mirror.epoch, seq: mirror.seq, pt: position.pt, f: position.f, reason, ...(viewer.body ? { state: position.state } : {}) } }));
  }

  // Cheap when `trace` is off: one property test.
  sample(hop, ms) {
    if (!this.trace || !Number.isFinite(ms)) return;
    if (typeof this.trace === 'function') { this.trace(hop, ms); return; }
    const entry = this.latency.get(hop) ?? { n: 0, sum: 0, max: 0 };
    entry.n += 1; entry.sum += ms; entry.max = Math.max(entry.max, ms);
    this.latency.set(hop, entry);
  }

  // Index by character: one full visits only its viewers, with no global recompute fan-out.
  publish(event) {
    this.metrics.published += 1;
    if (this.trace && event.ts) this.sample('hub-to-dashboard', this.clock() - Number(event.ts));
    const targets = this.byCharacter.get(event.cid);
    if (!targets) return;
    for (const viewer of targets) {
      if (!viewer.delta || viewer.closed) continue;
      if (['full', 'delta', 'gone'].includes(event.type)) viewer.hotRevision = (viewer.hotRevision ?? 0) + 1;
      if (['position','command','social','voice','gameplay','service'].includes(event.type)) {
        this.write(viewer, encodeSseEvent({event: event.type, data: {...event, characterId: event.cid}}));
      } else if (event.type === 'full') {
        if (viewer.attaching) continue;
        const id = event.epoch + ':' + event.seq;
        if (viewer.fullId === id && !viewer.wantFull) continue;
        // A Native full is forwarded as it is (with the body this viewer already holds); it is never followed by a re-read.
        // Only a viewer that has no body yet is still waiting for its connect read, which is already queued.
        this.hotFull(viewer, event, viewer.wantFull ?? event.reason);
      } else if (event.type === 'gone') {
        viewer.gone = true; viewer.wantFull = null; viewer.dirty = false;
        this.write(viewer, this.deltaFrame(event));
      } else if (event.type === 'reject') {
        this.requireFull(viewer, 'reject');
        this.write(viewer, this.deltaFrame(event));
      } else {
        if (event.type === 'resync') this.requireFull(viewer, 'resync');
        if (event.type === 'resync' || !viewer.wantFull) {
          this.write(viewer, this.deltaFrame(event));
          if (this.trace && event.ts) this.sample('hub-to-write', this.clock() - Number(event.ts));
        }
      }
    }
  }

  applySettings(settings) {
    const was = this.settings.delta;
    this.settings = { delta: Boolean(settings?.delta), safetyNetMs: settings?.safetyNetMs ?? SAFETY_NET_OFF_MS };
    if (!was || this.settings.delta) return;
    // Flag switched off: pushed viewers fall back to the fingerprint path immediately.
    for (const viewer of this.viewers) {
      if (!viewer.delta) continue;
      this.detach(viewer);
      Object.assign(viewer, { delta: false, wantFull: null, gone: false, dirty: true, hash: null });
    }
    void this.flush();
  }

  // Logout / revocation: end that session's streams now.
  closeSession(sessionHash) {
    if (!sessionHash) return;
    for (const viewer of [...this.viewers]) if (viewer.sessionHash === sessionHash) this.close(viewer);
  }

  close(viewer) {
    if (viewer.closed) return;
    viewer.closed = true;
    clearTimeout(viewer.trailing);
    this.viewers.delete(viewer);
    this.pendingLoads.delete(viewer);
    const siblings = this.byCharacter.get(viewer.characterId);
    siblings?.delete(viewer);
    if (!siblings?.size) {
      this.byCharacter.delete(viewer.characterId);
      this.reportedMisses.delete(viewer.characterId);
      this.fingerprints.delete(viewer.characterId);
      const wakeState = this.wakeReads.get(viewer.characterId);
      if (wakeState && !wakeState.running) { clearTimeout(wakeState.timer); this.wakeReads.delete(viewer.characterId); }
      this.wakeQueue.delete(viewer.characterId);
    }
    this.detach(viewer);
    if (!viewer.response.writableEnded) viewer.response.end();
    if (this.viewers.size) return;
    clearInterval(this.timer);
    clearInterval(this.heartbeatTimer);
    this.timer = this.heartbeatTimer = null;
    this.fingerprints.clear();
    this.reportedMisses.clear();
  }

  // Runs only while at least one stream is connected.
  start() {
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), this.changeCheckMs);
      this.timer.unref?.();
    }
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        // A heartbeat vouches for the data; withhold it when loads stop succeeding so the client polls.
        const now = this.clock();
        this.sweepStale(now);
        if (this.trace === true && this.latency.size) {
          this.log(`STATE_SSE_LATENCY ${JSON.stringify(Object.fromEntries([...this.latency].map(([hop, e]) => [hop, { n: e.n, avgMs: Math.round(e.sum / e.n), maxMs: Math.round(e.max) }])))}`);
          this.latency.clear();
        }
        for (const viewer of [...this.viewers]) {
          if (viewer.presenceId && this.onViewerHeartbeat) { try { this.onViewerHeartbeat(viewer); } catch {} }
          // While a full is pending the mirror seq is ahead of the client's; leave it out so no spurious tail-gap reconnect.
          const mirror = viewer.delta && !viewer.wantFull ? this.relay.mirror(viewer.characterId) : null;
          // A pushed viewer is vouched for by the live hub mirror (no periodic reload keeps lastSuccessAt fresh).
          const pushed = viewer.delta && this.relay?.healthy && mirror;
          // A legacy viewer is never reloaded on a timer, so its last load says nothing about the link: it is vouched for until a load fails.
          const vouched = viewer.delta ? pushed || now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, this.settings.safetyNetMs) : viewer.failures === 0;
          if (vouched && !viewer.congested && !viewer.degraded) {
            try { this.write(viewer, heartbeatFrame(now, mirror)); } catch { this.metrics.staleClosed += 1; this.close(viewer); }
          }
        }
      }, this.heartbeatMs);
      this.heartbeatTimer.unref?.();
    }
  }

  // Viewers that cannot be reached any more are released (the refcount and UNSUB follow from close): a
  // socket that is gone, or a reader that has not drained for congestedCloseMs.
  sweepStale(now = this.clock()) {
    for (const viewer of [...this.viewers]) {
      const socket = viewer.response.socket;
      if (viewer.response.destroyed || viewer.response.writableEnded || socket?.destroyed) {
        this.metrics.staleClosed += 1;
        this.close(viewer);
      } else if (viewer.congested && now - viewer.congestedAt >= this.congestedCloseMs) {
        this.metrics.congestedClosed += 1;
        this.close(viewer);
      }
    }
  }

  // The web enqueued this character's command: its result wake is expected, and the identity-less
  // PA_RESULT_V1 datagram may then move this character's viewers onto the fast path.
  // The hint lives until the command ends (clearWake) or the TTL, which must outlast the command's longest wait
  // (waitForCommandResult: 12 s) plus a margin; a character's own wake reload that shows a change also consumes it.
  expectWake(characterId, commandId = null, ttlMs = WAKE_HINT_TTL_MS) {
    const id = Number(characterId);
    const entry = this.expectedWakes.get(id) ?? { until: 0, ids: new Set() };
    entry.ids.add(commandId ?? '');
    entry.until = Math.max(entry.until, this.clock() + ttlMs);
    entry.actionRead = false;
    this.expectedWakes.set(id, entry);
  }

  // Identified results admit one state read for the queued explicit action.
  // A repeated wake never retries until a projection becomes ready.
  consumeActionWake(characterId) {
    const entry = this.expectedWakes.get(Number(characterId));
    if (!entry || entry.until <= this.clock() || entry.actionRead) return false;
    entry.actionRead = true;
    return true;
  }

  // The command ended (terminal status read): drop it from the character's hint. The hint then only survives a short
  // grace, because the identity-less result datagram can arrive just after the web reads the terminal status.
  clearWake(characterId, commandId = null) {
    const id = Number(characterId);
    const entry = this.expectedWakes.get(id);
    if (!entry) return;
    entry.ids.delete(commandId ?? '');
    if (!entry.ids.size) entry.until = Math.min(entry.until, this.clock() + WAKE_HINT_GRACE_MS);
  }

  // The wake reload showed a change. A change carries no command identity, so it can only use up the anonymous hint; every
  // named command id stays until that command ends (clearWake: only that id is removed) or the TTL.
  spendWake(characterId) {
    const entry = this.expectedWakes.get(characterId);
    if (!entry) return;
    entry.ids.delete('');
    if (!entry.ids.size) this.expectedWakes.delete(characterId);
  }

  // A viewer that already holds a full and a body takes a wake as a changed-fields patch from one read per character.
  wakeReadable(viewer) {
    return viewer.delta && !viewer.closed && !viewer.gone && !viewer.congested && !viewer.wantFull && Boolean(viewer.fullId) && Boolean(viewer.body);
  }

  // PA_RESULT_V1 carries no character id (see docs/pa-command-wakeup-local.md), so a bare wake reaches only the characters
  // that have an unexpired expectWake hint; wake({characterId}) reaches that character's viewers. Both go through byCharacter.
  wake({ characterId = null } = {}) {
    this.metrics.wakes += 1;
    const now = this.clock();
    // An identified wake (V2) touches that character only: no scan of the hints. A bare one visits the unexpired hints (expired
    // ones are dropped by the regular tick, not here).
    const targets = characterId !== null ? [Number(characterId)] : [...this.expectedWakes].filter(([, entry]) => entry.until > now).map(([id]) => id);
    const dirtied = [];
    for (const id of targets) {
      let reads = false;
      for (const viewer of this.byCharacter.get(id) ?? []) {
        if (this.wakeReadable(viewer)) { reads = true; continue; }
        viewer.dirty = true;
        viewer.wakeAt ||= now;
        viewer.wakeHint = true;
        // A trailing timer armed for the slow (periodic) interval must not hold a fast wake back.
        if (viewer.trailing) { clearTimeout(viewer.trailing); viewer.trailing = null; }
        dirtied.push(viewer);
      }
      if (reads) this.scheduleWakeRead(id, now);
    }
    void this.flush(dirtied);
  }

  scheduleWakeRead(characterId, now = this.clock()) {
    const state = this.wakeReads.get(characterId) ?? {};
    this.wakeReads.set(characterId, state);
    state.at ||= now;
    if (state.running) { state.again = true; return; }
    const wait = (state.lastAt ?? -Infinity) + Math.min(this.wakeLoadIntervalMs, this.minimumLoadIntervalMs) - now;
    if (wait > 0) {
      if (!state.timer) {
        state.timer = setTimeout(() => { state.timer = null; void this.runWakeRead(characterId); }, wait);
        state.timer.unref?.();
      }
      return;
    }
    clearTimeout(state.timer);
    state.timer = null;
    void this.runWakeRead(characterId);
  }

  async runWakeRead(characterId) {
    const state = this.wakeReads.get(characterId);
    if (!state || state.running) return;
    const readers = [...(this.byCharacter.get(characterId) ?? [])].filter((viewer) => this.wakeReadable(viewer));
    if (!readers.length) { this.wakeReads.delete(characterId); return; }
    if (this.activeWakeLoads >= this.maximumConcurrentWakeLoads) { this.wakeQueue.add(characterId); return; }
    this.wakeQueue.delete(characterId);
    state.running = true;
    state.again = false;
    state.lastAt = this.clock();
    const wakeAt = state.at;
    state.at = 0;
    this.sample('wake-to-load-start', state.lastAt - wakeAt);
    this.activeWakeLoads += 1;
    this.metrics.wakeReads += 1;
    const gen = this.bodyGen.get(characterId) ?? 0;
    let timer;
    try {
      const result = await Promise.race([
        this.loadState(readers[0]),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('state_load_timeout'), { timeout: true })), this.loadTimeoutMs);
          timer.unref?.();
        }),
      ]);
      this.sample('wake-load', this.clock() - state.lastAt);
      if (readers[0].closed) return;
      if (result.status !== 200) return this.close(readers[0]);
      if (Number(result.body?.character?.charId) !== characterId) { this.metrics.mismatches += 1; return this.close(readers[0]); }
      // A newer full/body supersedes this result. Dropping it never starts another read.
      if ((this.bodyGen.get(characterId) ?? 0) !== gen) { this.metrics.staleWakeReads += 1; return; }
      this.bumpBodyGen(characterId);
      let sent = false;
      for (const viewer of [...(this.byCharacter.get(characterId) ?? [])]) {
        if (!this.wakeReadable(viewer)) continue;
        const previous = viewer.body;
        viewer.body = viewer === readers[0] ? result.body : structuredClone(result.body);
        viewer.failures = 0;
        viewer.lastSuccessAt = this.clock();
        const hash = stateHash(viewer.body);
        if (hash === viewer.hash) { this.metrics.unchanged += 1; continue; }
        viewer.hash = hash;
        const changed = diffBody(previous, viewer.body);
        if (!changed) continue;
        this.metrics.frames += 1;
        this.metrics.patches += 1;
        this.write(viewer, patchFrame(characterId, this.clock(), 'wake', changed));
        sent = true;
      }
      if (sent) { this.sample('wake-to-frame', this.clock() - wakeAt); this.spendWake(characterId); }
    } catch (error) {
      this.metrics.errors += 1;
      if (error?.timeout) this.metrics.timeouts += 1;
      readers[0].failures += 1;
      if (readers[0].failures >= this.maximumFailures) this.close(readers[0]);
    } finally {
      clearTimeout(timer);
      this.activeWakeLoads -= 1;
      state.running = false;
      if (!this.byCharacter.has(characterId)) this.wakeReads.delete(characterId);
      else if (state.again) this.scheduleWakeRead(characterId);
      for (const queued of this.wakeQueue) {
        if (this.activeWakeLoads >= this.maximumConcurrentWakeLoads) break;
        void this.runWakeRead(queued);
      }
    }
  }

  async tick() {
    if (this.checking || !this.viewers.size) return;
    this.sweepStale();
    if (!this.viewers.size) return;
    this.checking = true;
    try {
      const startedAt = this.clock();
      // The rollout file is read once per subscribe (dashboard.mjs route) and on the safety-net cadence, not every tick.
      if (this.settingsProvider && startedAt - this.lastSettingsAt >= Math.max(this.settings.safetyNetMs, 5_000)) {
        this.lastSettingsAt = startedAt;
        this.applySettings(await this.settingsProvider());
      }
      // The only periodic work is the budgeted, log-only safety net for pushed characters: every safetyNetMs it compares at most
      // safetyBudget characters (a rotating slice, so the cost per tick is fixed whatever the viewer count) and only logs; it never
      // reaches the screen. No viewers, no run. There is no change check, reload or session check for any viewer (legacy ones included).
      const pushedIds = [];
      for (const [id, set] of this.byCharacter) for (const viewer of set) if (viewer.delta) { pushedIds.push(id); break; }
      const safetyDue = this.settings.delta && this.relay?.healthy && pushedIds.length > 0 && startedAt - this.lastCheckAt >= this.settings.safetyNetMs;
      const slice = [];
      if (safetyDue) {
        const start = this.safetyCursor % pushedIds.length;
        for (let i = 0; i < Math.min(this.safetyBudget, pushedIds.length); i += 1) slice.push(pushedIds[(start + i) % pushedIds.length]);
        this.safetyCursor = (start + slice.length) % pushedIds.length;
        this.lastCheckAt = startedAt;
        this.metrics.safetyChecks += 1;
        this.metrics.safetyCompared += slice.length;
      }
      if (this.checkChanges && slice.length) {
        this.metrics.checks += 1;
        const current = await this.checkChanges(slice);
        for (const id of slice) {
          if (!this.byCharacter.has(id)) continue;
          const next = fingerprintParts(current.get(id));
          this.checkSafetyNet(id, next.full);
          this.fingerprints.set(id, next);
        }
      }
    } catch {
      this.metrics.errors += 1;
    } finally {
      this.checking = false;
    }
    const now = this.clock();
    for (const [id, entry] of this.expectedWakes) if (entry.until <= now) this.expectedWakes.delete(id);
    for (const viewer of this.viewers) {
      if (viewer.gone) continue;
      // No viewer is ever re-read on a timer, pushed or not (G8L-211 E1: the 5 s full reread is gone, it is not a fallback either).
      // Only a command-result wake, a pending connect full or a drain re-reads; a lost hub ends in the client's lock / login redirect.
      if (viewer.wantFull && now >= viewer.fullDeadline && !viewer.computing) {
        // Retry only the Native snapshot request using the cached connect body.
        // A timeout must never re-enter the API load path.
        if (viewer.body) {
          const hash = stateHash(viewer.body);
          if (!this.writeFull(viewer, viewer.body, hash) && hash !== viewer.hash) {
            // Deliver the already-read initial body at most once. This is not
            // Native ownership confirmation and cannot unlock a locked page.
            viewer.hash = hash;
            this.metrics.frames += 1;
            this.write(viewer, encodeSseEvent({ event: 'state', id: 'fallback', data: viewer.body }));
          }
        }
        else this.close(viewer);
      }
    }
    await this.flush();
  }

  // Observable load picture: legacyViewers (not pushed) should normally be 0; periodicReads is the number of timer-driven full
  // rereads, which no longer exist (always 0, kept so a dashboard can alarm on it).
  stats() {
    let legacyViewers = 0;
    for (const viewer of this.viewers) if (!viewer.delta) legacyViewers += 1;
    return { ...this.metrics, viewers: this.viewers.size, pushedViewers: this.viewers.size - legacyViewers, legacyViewers, periodicReads: 0 };
  }

  bumpBodyGen(characterId) {
    this.bodyGen.set(characterId, (this.bodyGen.get(characterId) ?? 0) + 1);
  }

  // Pushed viewers: the DB fingerprint must agree with the mirror. The DB export trails a push,
  // so each mismatched field has its own safetyGraceMs. Unrelated activity cannot renew it. A miss is only logged
  // and counted: the safety net never sends, snapshots or reloads anything to the screen.
  checkSafetyNet(id, dbFingerprint) {
    const pushed = [...(this.byCharacter.get(id) ?? [])].filter((viewer) => viewer.delta);
    if (!pushed.length) return;
    const mirror = this.relay.mirror(id);
    if (!mirror) return;
    const mirrored = mirrorFingerprint(mirror.f);
    if (mirrored === null || dbFingerprint === null || mirrored === dbFingerprint) { this.reportedMisses.delete(id); return; }
    const keys = SAFETY_KEYS;
    const db = dbFingerprint.split('|'), native = mirrored.split('|');
    const missed = keys.map((key, i) => (db[i] !== native[i] && this.clock() - (mirror.changedAt?.[key] ?? mirror.updatedAt) >= this.safetyGraceMs ? i : -1)).filter((i) => i >= 0);
    if (!missed.length) return;
    const signature = missed.map((i) => i + ':' + db[i] + '#' + native[i]).join('|');
    if (this.reportedMisses.get(id) === signature) return;
    this.reportedMisses.set(id, signature);
    this.metrics.safetyMisses += 1;
    const detectedAt = new Date(this.clock()).toISOString();
    for (const i of missed) this.log(safetyMissLine({ characterId: id, field: SAFETY_FIELD_PATHS[i], server: db[i], native: native[i], detectedAt, epoch: mirror.epoch, seq: mirror.seq }));
  }

  // Pushed viewer after a /api/state load. true = handled; false = write the legacy `state`
  // event (the hub never answered, or the mirror is untrusted) so the page still updates.
  // A full is written only when one is required (a requested baseline, or no earlier body); otherwise only the changed fields.
  writeFull(viewer, body, hash, wakeAt = 0, previous = undefined) {
    const mirror = this.relay.mirror(viewer.characterId);
    let reason = viewer.wantFull;
    if (!reason) {
      if (hash === viewer.hash) { this.metrics.unchanged += 1; return true; }
      reason = wakeAt ? 'wake' : 'refresh';
    }
    if (!mirror) {
      if (viewer.wantFull) {
        if (this.clock() < viewer.fullDeadline) return true;
        // Bounded retries of the requested full with exponential backoff, then an explicit degrade (no periodic reloads).
        if ((viewer.fullTries ?? 0) < this.fullRetryMax) {
          viewer.fullTries = (viewer.fullTries ?? 0) + 1;
          viewer.fullDeadline = this.clock() + this.fullWaitMs * 2 ** viewer.fullTries;
          this.metrics.fullRetries += 1;
          this.relay.requestSnapshot(viewer.characterId);
          return false; // the page still gets the API fallback state (written once: the hash dedupes the retries)
        }
        viewer.degraded = true;
        this.metrics.degraded += 1;
        this.log(`STATE_SSE_FULL_DEGRADED ${JSON.stringify({ characterId: viewer.characterId, reason: viewer.wantFull, retries: viewer.fullTries })}`);
        this.write(viewer, encodeSseEvent({ event: 'degraded', data: { v: 1, t: 'degraded', cid: viewer.characterId, reason: 'no_mirror' } }));
      }
      viewer.wantFull = null;
      return false;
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
    this.write(viewer, encodeSseEvent({ event: 'full', id: viewer.fullId, data }));
    return true;
  }

  async flush(targets = this.viewers) {
    const jobs = [];
    for (const viewer of targets) {
      if (!viewer.dirty || viewer.computing || viewer.closed || viewer.congested || viewer.gone) continue;
      if (this.activeLoads >= this.maximumConcurrentLoads) { this.pendingLoads.add(viewer); continue; }
      this.pendingLoads.delete(viewer);
      jobs.push(this.recompute(viewer));
    }
    await Promise.all(jobs);
  }

  pumpLoads() {
    while (this.pendingLoads.size && this.activeLoads < this.maximumConcurrentLoads) {
      const viewer = this.pendingLoads.values().next().value;
      this.pendingLoads.delete(viewer);
      void this.recompute(viewer);
    }
  }

  loadIntervalFor(viewer) {
    return viewer.wakeHint ? Math.min(this.wakeLoadIntervalMs, this.minimumLoadIntervalMs) : this.minimumLoadIntervalMs;
  }

  // Wake-driven dirties are coalesced: at most one load per viewer per
  // minimumLoadIntervalMs (trailing timer) and maximumConcurrentLoads overall.
  async recompute(viewer) {
    if (!viewer.dirty || viewer.computing || viewer.closed || viewer.congested || viewer.gone) return;
    const wait = viewer.lastLoadAt + this.loadIntervalFor(viewer) - this.clock();
    if (wait > 0 || this.activeLoads >= this.maximumConcurrentLoads) {
      this.metrics.deferred += 1;
      if (!viewer.trailing) {
        viewer.trailing = setTimeout(() => {
          viewer.trailing = null;
          void this.recompute(viewer);
        }, Math.max(wait, 50));
        viewer.trailing.unref?.();
      }
      return;
    }
    viewer.dirty = false;
    viewer.computing = true;
    viewer.lastLoadAt = this.clock();
    const wakeAt = viewer.wakeAt;
    viewer.wakeAt = 0;
    viewer.wakeHint = false;
    if (wakeAt) this.sample('wake-to-load-start', viewer.lastLoadAt - wakeAt);
    this.activeLoads += 1;
    const hotRevision = viewer.hotRevision ?? 0;
    const gen = this.bodyGen.get(viewer.characterId) ?? 0;
    let timer;
    try {
      const result = await Promise.race([
        this.loadState(viewer),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('state_load_timeout'), { timeout: true })), this.loadTimeoutMs);
          timer.unref?.();
        }),
      ]);
      if (viewer.closed || viewer.gone) return;
      if (wakeAt) this.sample('wake-load', this.clock() - viewer.lastLoadAt);
      // Session gone (logout): end the stream; the client falls back to its
      // poll, which handles the auth error as before.
      if (result.status !== 200) return this.close(viewer);
      // Character switch: the replay now answers for another character. Close so
      // the client reconnects and the stream is re-keyed.
      if (Number(result.body?.character?.charId) !== viewer.characterId) {
        this.metrics.mismatches += 1;
        return this.close(viewer);
      }
      viewer.failures = 0;
      viewer.lastSuccessAt = this.clock();
      if ((viewer.hotRevision ?? 0) !== hotRevision && !this.relay?.mirror(viewer.characterId)) {
        viewer.dirty = false; // Reconnect owns the next initial read.
        return;
      }
      // A pushed viewer: a wake read installed a newer body while this ordinary read was out. This result is older and must not
      // overwrite it (it would send the stale values after the fresh ones); no replacement read is started.
      // A connect read already in flight may supply its first cold body while
      // Native supplies the current hot mirror. It is still the same one read.
      if (viewer.delta && viewer.body && (this.bodyGen.get(viewer.characterId) ?? 0) !== gen) {
        this.metrics.staleReads += 1;
        viewer.dirty = false;
        return;
      }
      const previous = viewer.body;
      viewer.body = result.body;
      this.bumpBodyGen(viewer.characterId);
      const hash = stateHash(result.body);
      const frames = this.metrics.frames;
      if (viewer.delta && this.writeFull(viewer, result.body, hash, wakeAt, previous)) {
        if (wakeAt && this.metrics.frames !== frames) { this.sample('wake-to-frame', this.clock() - wakeAt); this.spendWake(viewer.characterId); }
        return;
      }
      if (hash === viewer.hash) {
        this.metrics.unchanged += 1;
        return;
      }
      viewer.hash = hash;
      this.metrics.frames += 1;
      // A pushed-mode viewer's state is an API fallback, not a Native subscription confirmation: mark it.
      this.write(viewer, encodeSseEvent({ event: 'state', id: viewer.delta ? 'fallback' : 'legacy', data: result.body }));
      if (wakeAt) { this.sample('wake-to-frame', this.clock() - wakeAt); this.spendWake(viewer.characterId); } // the wake reload showed the change: the anonymous hint is spent
    } catch (error) {
      this.metrics.errors += 1;
      if (error?.timeout) this.metrics.timeouts += 1;
      viewer.failures += 1;
      if (viewer.failures >= this.maximumFailures) this.close(viewer);
    } finally {
      clearTimeout(timer);
      this.activeLoads -= 1;
      viewer.computing = false;
      // Waiting viewers first, so a viewer that reloads quickly cannot keep the queue starved.
      this.pumpLoads();
      if (!viewer.closed && viewer.dirty) void this.recompute(viewer);
    }
  }
}
