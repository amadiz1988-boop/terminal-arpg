// G8L-211: same-origin SSE for the player's /api/state payload. A viewer is
// re-read when the command-result wake fires (no identity: every viewer), when
// the shared change check sees its character's status fingerprint move, or at
// the regular state poll cadence; a frame is written only when the payload
// hash changes.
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

  // `delta` (default off) switches viewers to pushed full/delta events; `safetyNetMs` is
  // then clamped to 5000-10000. With delta off the fingerprint cadence stays 500 ms.
  async settings() {
    const now = this.clock();
    if (this.cached && now - this.cached.at < this.cacheMs) return this.cached.value;
    let value = { enabled: true, delta: false, safetyNetMs: SAFETY_NET_OFF_MS };
    try {
      const file = JSON.parse(await readFile(this.configPath, 'utf8'));
      const delta = file.delta === true;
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

export class StateSseBroker {
  constructor({
    loadState,
    checkChanges = null,
    heartbeatMs = 15_000,
    changeCheckMs = 500,
    refreshMs = 5_000,
    maximumViewersPerAccount = 4,
    maximumViewers = 512,
    congestedCloseMs = 30_000,
    takenTtlMs = 30 * 60_000,
    minimumLoadIntervalMs = 1_000,
    wakeLoadIntervalMs = 200,
    fastReloadsPerSecond = 10,
    trace = false,
    maximumConcurrentLoads = 8,
    loadTimeoutMs = 10_000,
    maximumFailures = 3,
    clock = Date.now,
    relay = null,
    settingsProvider = null,
    fullWaitMs = 1_500,
    safetyGraceMs = 2_000,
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
    this.lastCheckAt = 0;
    this.reportedMisses = new Map();
    relay?.onEvent((event) => this.publish(event));
    relay?.onTaken?.(({ cid, token }) => this.markTaken(cid, token));
    this.loadState = loadState;
    this.checkChanges = checkChanges;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    this.refreshMs = refreshMs;
    this.maximumViewersPerAccount = maximumViewersPerAccount;
    this.maximumViewers = maximumViewers;
    this.minimumLoadIntervalMs = minimumLoadIntervalMs;
    // A command-result wake is a real change signal: its load may follow the previous one after this short gap.
    this.wakeLoadIntervalMs = wakeLoadIntervalMs;
    this.expectedWakes = new Map();
    // Global budget for identity-free fast reloads (token bucket); hinted viewers bypass it.
    this.fastReloadsPerSecond = fastReloadsPerSecond;
    this.fastTokens = fastReloadsPerSecond;
    this.fastTokensAt = clock();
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
    this.metrics = { accepted: 0, rejected: 0, wakes: 0, checks: 0, frames: 0, unchanged: 0, errors: 0, timeouts: 0, deferred: 0, mismatches: 0, published: 0, replayed: 0, fulls: 0, safetyMisses: 0, taken: 0, takenRejected: 0, congested: 0, congestedClosed: 0, staleClosed: 0, droppedWrites: 0 };
  }

  // `optIn` (the client sent delta=1) is a new client: it holds the character through one connection
  // (newest wins, the older gets `taken`) and, with the flag on, uses pushed full/delta. Legacy clients
  // (no opt-in) keep the old behaviour. `resume` re-claims the character with an existing token.
  subscribe({ response, accountId, characterId, request, query = '', headers = {}, lastEventId = request?.headers?.['last-event-id'] ?? null, lastCid = null, optIn = false, token = null, resume = false }) {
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
      optIn, token, resume,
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
    if (delta) this.attach(viewer, resume ? parseEventId(lastEventId) : null, resume);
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
    this.requireFull(viewer, last ? 'resume' : 'connect');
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
          if (mirror) this.hotFull(viewer, mirror, 'drain');
          else if (viewer.gone) this.write(viewer, this.deltaFrame(this.relay.terminal(viewer.characterId)));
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
    viewer.gone = false;
    viewer.hotRevision = (viewer.hotRevision ?? 0) + 1;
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
      if (event.type === 'full') {
        if (viewer.attaching) continue;
        const id = event.epoch + ':' + event.seq;
        if (viewer.fullId === id && !viewer.wantFull) continue;
        this.hotFull(viewer, event, viewer.wantFull ?? event.reason);
        viewer.dirty = true;
        void this.flush([viewer]);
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

  refreshFor(viewer) {
    return viewer.delta && this.relay?.healthy ? this.settings.safetyNetMs : this.refreshMs;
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
          // While a full is pending the mirror seq is ahead of the client's; leave it out so no spurious tail-gap reconnect.
          const mirror = viewer.delta && !viewer.wantFull ? this.relay.mirror(viewer.characterId) : null;
          if (now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, viewer.delta ? this.settings.safetyNetMs : 0) && !viewer.congested) {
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

  // Extra hint: the web enqueued this character's command, so its result wake is expected and keeps the fast path.
  expectWake(characterId, ttlMs = 10_000) {
    this.expectedWakes.set(Number(characterId), this.clock() + ttlMs);
  }

  // PA_RESULT_V1 carries no identity, so a bare wake marks every viewer dirty; see loadIntervalFor for the rate bound.
  wake({ characterId = null } = {}) {
    this.metrics.wakes += 1;
    const now = this.clock();
    for (const [id, until] of this.expectedWakes) if (until <= now) this.expectedWakes.delete(id);
    for (const viewer of this.viewers) {
      if (characterId !== null && viewer.characterId !== Number(characterId)) continue;
      viewer.dirty = true;
      viewer.wakeAt ||= now;
      // An identified or expected wake always keeps the short gap; an identity-less one only while this viewer's wake reloads change it.
      if (characterId !== null || this.expectedWakes.has(viewer.characterId)) viewer.wakeHint = true;
      // A trailing timer armed for the slow (periodic) interval must not hold a fast wake back.
      if (viewer.trailing && this.fastWake(viewer)) { clearTimeout(viewer.trailing); viewer.trailing = null; }
    }
    void this.flush();
  }

  async tick() {
    if (this.checking || !this.viewers.size) return;
    this.sweepStale();
    if (!this.viewers.size) return;
    this.checking = true;
    try {
      if (this.settingsProvider) this.applySettings(await this.settingsProvider());
      const startedAt = this.clock();
      // With every viewer pushed and the hub up, the fingerprint compare is only a safety net.
      const relaxed = this.settings.delta && this.relay?.healthy && [...this.viewers].every((viewer) => viewer.delta);
      if (this.checkChanges && (!relaxed || startedAt - this.lastCheckAt >= this.settings.safetyNetMs)) {
        this.lastCheckAt = startedAt;
        this.metrics.checks += 1;
        const ids = [...new Set([...this.viewers].map((viewer) => viewer.characterId))];
        const current = await this.checkChanges(ids);
        for (const id of ids) {
          if (!this.byCharacter.has(id)) continue;
          const next = fingerprintParts(current.get(id));
          const before = this.fingerprints.get(id);
          // Legacy viewers react only to the original fields; hp/sp/zeny/weight drive the safety net alone.
          const legacyChanged = before !== undefined && before.legacy !== next.legacy;
          const fullChanged = before !== undefined && before.full !== next.full;
          for (const viewer of this.viewers)
            if (viewer.characterId === id && !viewer.delta && legacyChanged) viewer.dirty = true;
          this.checkSafetyNet(id, next.full, fullChanged);
          this.fingerprints.set(id, next);
        }
      }
    } catch {
      this.metrics.errors += 1;
    } finally {
      this.checking = false;
    }
    const now = this.clock();
    for (const viewer of this.viewers) {
      if (viewer.gone) continue;
      if (now - viewer.lastLoadAt >= this.refreshFor(viewer) || (viewer.wantFull && now >= viewer.fullDeadline)) viewer.dirty = true;
    }
    await this.flush();
  }

  // Pushed viewers: the DB fingerprint must agree with the mirror. The DB export trails a push,
  // so each mismatched field has its own safetyGraceMs. Unrelated activity cannot renew it. A miss is logged,
  // counted, and answered with a snapshot + full.
  checkSafetyNet(id, dbFingerprint, changed) {
    const pushed = [...this.viewers].filter((viewer) => viewer.delta && viewer.characterId === id);
    if (!pushed.length) return;
    const mirror = this.relay.mirror(id);
    if (!mirror) {
      if (changed) for (const viewer of pushed) viewer.dirty = true;
      return;
    }
    const mirrored = mirrorFingerprint(mirror.f);
    if (mirrored === null || dbFingerprint === null || mirrored === dbFingerprint) { this.reportedMisses.delete(id); return; }
    const keys = ['phase', 'mode', 'owner', 'own', 'map', 'supply', 'supply', 'hp', 'sp', 'zeny', 'weight'];
    const db = dbFingerprint.split('|'), native = mirrored.split('|');
    const overdue = keys.map((key, i) => db[i] !== native[i] && this.clock() - (mirror.changedAt?.[key] ?? mirror.updatedAt) >= this.safetyGraceMs ? i + ':' + db[i] + '#' + native[i] : null).filter(Boolean);
    if (!overdue.length) return;
    const signature = overdue.join('|');
    if (this.reportedMisses.get(id) === signature) return;
    this.reportedMisses.set(id, signature);
    this.metrics.safetyMisses += 1;
    this.log(`STATE_SSE_SAFETY_MISS ${JSON.stringify({ characterId: id, epoch: mirror.epoch, seq: mirror.seq, db: dbFingerprint, mirror: mirrored, misses: this.metrics.safetyMisses })}`);
    this.relay.requestSnapshot(id);
    for (const viewer of pushed) this.requireFull(viewer, 'safety-miss');
  }

  // Pushed viewer after a /api/state load. true = handled; false = write the legacy `state`
  // event (the hub never answered, or the mirror is untrusted) so the page still updates.
  writeFull(viewer, body, hash) {
    const mirror = this.relay.mirror(viewer.characterId);
    let reason = viewer.wantFull;
    if (!reason) {
      if (hash === viewer.hash) { this.metrics.unchanged += 1; return true; }
      reason = 'refresh';
    }
    if (!mirror) {
      if (viewer.wantFull && this.clock() < viewer.fullDeadline) return true;
      viewer.wantFull = null;
      return false;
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

  // A wake may use the short gap only while wake loads keep changing the viewer (or the wake is identified/expected):
  // an identity-less wake burst over unchanged state falls back to minimumLoadIntervalMs after one reload.
  fastWake(viewer) {
    return Boolean(viewer.wakeAt) && (viewer.wakeHint || !viewer.wakeQuiet);
  }

  // Identity-free wakes cannot tell whose state changed, so viewers that keep changing share a global fast-reload budget.
  takeFastToken() {
    const now = this.clock();
    this.fastTokens = Math.min(this.fastReloadsPerSecond, this.fastTokens + (now - this.fastTokensAt) * this.fastReloadsPerSecond / 1000);
    this.fastTokensAt = now;
    if (this.fastTokens < 1) return false;
    this.fastTokens -= 1;
    return true;
  }

  loadIntervalFor(viewer) {
    return this.fastWake(viewer) ? Math.min(this.wakeLoadIntervalMs, this.minimumLoadIntervalMs) : this.minimumLoadIntervalMs;
  }

  // Wake-driven dirties are coalesced: at most one load per viewer per
  // minimumLoadIntervalMs (trailing timer) and maximumConcurrentLoads overall.
  async recompute(viewer) {
    if (!viewer.dirty || viewer.computing || viewer.closed || viewer.congested || viewer.gone) return;
    let wait = viewer.lastLoadAt + this.loadIntervalFor(viewer) - this.clock();
    if (wait <= 0 && this.activeLoads < this.maximumConcurrentLoads && !viewer.wakeHint && this.clock() - viewer.lastLoadAt < this.minimumLoadIntervalMs && !this.takeFastToken()) {
      wait = viewer.lastLoadAt + this.minimumLoadIntervalMs - this.clock(); // over budget: fall back to the normal gap
    }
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
    const hashBefore = viewer.hash;
    if (wakeAt) this.sample('wake-to-load-start', viewer.lastLoadAt - wakeAt);
    this.activeLoads += 1;
    const hotRevision = viewer.hotRevision ?? 0;
    let timer, changed = false;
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
        viewer.dirty = true; // A fresh read after hub loss may use the normal fallback.
        changed = true;
        return;
      }
      viewer.body = result.body;
      const hash = stateHash(result.body);
      const frames = this.metrics.frames;
      if (viewer.delta && this.writeFull(viewer, result.body, hash)) {
        changed = viewer.hash !== hashBefore;
        if (wakeAt && this.metrics.frames !== frames) this.sample('wake-to-frame', this.clock() - wakeAt);
        return;
      }
      if (hash === viewer.hash) {
        this.metrics.unchanged += 1;
        return;
      }
      viewer.hash = hash;
      changed = true;
      this.metrics.frames += 1;
      // A pushed-mode viewer's state is an API fallback, not a Native subscription confirmation: mark it.
      this.write(viewer, encodeSseEvent({ event: 'state', id: viewer.delta ? 'fallback' : 'legacy', data: result.body }));
      if (wakeAt) this.sample('wake-to-frame', this.clock() - wakeAt);
    } catch (error) {
      this.metrics.errors += 1;
      if (error?.timeout) this.metrics.timeouts += 1;
      viewer.failures += 1;
      if (viewer.failures >= this.maximumFailures) this.close(viewer);
    } finally {
      clearTimeout(timer);
      this.activeLoads -= 1;
      viewer.computing = false;
      // A wake that arrived while this read was in flight is not covered by it: keep one more fast reload.
      if (wakeAt) viewer.wakeQuiet = !changed && !viewer.wakeAt;
      // Waiting viewers first, so a viewer that reloads quickly cannot keep the queue starved.
      this.pumpLoads();
      if (!viewer.closed && viewer.dirty) void this.recompute(viewer);
    }
  }
}
