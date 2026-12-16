// G8L-211: same-origin SSE for the player's /api/state payload. Every read point is exactly one of:
//  (a) forward what Native pushed (full / delta / gone; a Native full is forwarded as it is, never followed by a re-read),
//  (b) one identified result read caused by an explicit queued user action;
//      repeated V1/V2 hints never renew that read budget,
//  (c) the log-only safety net (compare + log, fixed budget, no viewers no run, never reaches the screen).
// Nothing re-reads on a timer (the 5 s full reread, the 30 s cold reload, the session revalidation and the legacy fingerprint
// reload are all gone). The session is validated once when the stream connects (dashboard.mjs route), never while it is open.
// A frame is written only when the payload hash changes.
import { randomUUID } from 'node:crypto';
import { encodeSseEvent } from './combat-sse.mjs';
import { hasStateLoadSlot, loadStateWithDeadline, stateLoadInterval } from './state-load-context.mjs';
import { createLiveProjection } from './pa-live-projection.mjs';
import {
  stateHash, heartbeatFrame, validToken, freshestPosition, coldBody, parseEventId,
  WAKE_HINT_TTL_MS, WAKE_HINT_GRACE_MS, MAXIMUM_WAKE_LOADS, writeFull, diffBody, patchFrame,
  holderOf, isTaken, rememberTaken, takenFrame, takeFrom, canWrite,
  rejectTaken, markTaken, checkSafetyNet, confirmSafetyPending, syncCommandSource, createItemFacts,
} from './state-sse-helpers.mjs';
export { StateSseRollout } from './state-sse-rollout.mjs';
export {
  stateHash, mirrorFingerprint, validToken, freshestPosition, coldBody, WAKE_HINT_TTL_MS,
  WAKE_HINT_GRACE_MS, diffBody, SAFETY_MISS_EVENT, SAFETY_KEYS, SAFETY_FIELD_PATHS,
  safetyMissLine, WAKE_POOL_HEADROOM, wakeLoadLimit, MAXIMUM_WAKE_LOADS,
} from './state-sse-helpers.mjs';

// PK-W3: a hidden viewer's heartbeat every 6th beat (60 s at 10 s): under a proxy's idle cut (100 s), fewer bytes than a reopen.
const HIDDEN_BEAT_EVERY = 6;

export class StateSseBroker {
  constructor({
    loadState,
    checkChanges = null,
    onViewerHeartbeat = null,
    // C-8: well inside the 15 s liveness window, also for a stream that just (re)attached.
    heartbeatMs = 10_000,
    changeCheckMs = 5_000,
    refreshMs = 5_000,
    maximumViewers = 512,
    maximumViewerBufferBytes = 512 * 1024, // P0 (rule 7, rA WFIFO_MAX): cap of a viewer's unsent bytes, see write()
    congestedCloseMs = 30_000, // a viewer still waiting for drain this long is closed (rA stall_time)
    takenTtlMs = 30 * 60_000,
    minimumLoadIntervalMs = 1_000,
    wakeLoadIntervalMs = 200,
    trace = false,
    maximumConcurrentLoads = 8,
    maximumConcurrentWakeLoads = MAXIMUM_WAKE_LOADS,
    loadTimeoutMs = 10_000,
    maximumFailures = 3,
    clock = Date.now,
    relay = null, live = undefined, itemFacts = null, itemFactsVersion = null, // itemId -> item facts for every pushed bag slot (cached per version()); none: the bare Native slot
    safetyGraceMs = 2_000,
    safetyBudget = 25,
    log = (line) => console.warn(line),
  }) {
    this.relay = relay; this.facts = createItemFacts(itemFacts, itemFactsVersion);
    this.congestedCloseMs = congestedCloseMs; this.maximumViewerBufferBytes = maximumViewerBufferBytes;
    this.takenTtlMs = takenTtlMs;
    this.taken = new Map(); // characterId -> Map(token -> expiresAt): connections that lost the character
    this.settings = { enabled: true, delta: false, safetyNetMs: 5_000, commandSource: 'web', wakeReread: true };
    this.safetyGraceMs = safetyGraceMs;
    this.log = log;
    // characterId -> count of installed bodies (wake reads and ordinary loads); a read that straddles a newer install is dropped.
    this.bodyGen = new Map();
    this.lastCheckAt = 0;
    this.reportedMisses = new Map();
    this.safetyPending = new Map(); // characterId -> mismatch against a just-written DB row, confirmed next tick (0 SQL)
    this.safetySuspect = new Map(); // characterId -> held mismatch whose mirror never moved, decided by the next regular safety read (<= 1 per pushed character)
    this.safetyBudget = Math.max(1, Math.floor(Number(safetyBudget) || 25)); // characters compared per safety tick
    this.safetyCursor = 0;
    // The consumer projection registers first (onEvent is an insertion-ordered Set): publish and every later listener read it updated.
    this.live = live ?? createLiveProjection({ relay, clock });
    relay?.onEvent((event) => this.publish(event));
    relay?.onTaken?.(({ cid, token }) => this.markTaken(cid, token));
    this.loadState = loadState;
    this.checkChanges = checkChanges;
    this.onViewerHeartbeat = onViewerHeartbeat;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    this.refreshMs = refreshMs;
    const capacity = Number(maximumViewers);
    if (!['number', 'string'].includes(typeof maximumViewers) || !/^\d+$/.test(String(maximumViewers)) || !Number.isSafeInteger(capacity) || capacity < 1)
      throw new RangeError('STATE_SSE_MAXIMUM_VIEWERS must be a positive safe integer');
    this.maximumViewers = capacity;
    this.minimumLoadIntervalMs = minimumLoadIntervalMs;
    // A command-result wake is a real change signal: its load may follow the previous one after this short gap.
    this.wakeLoadIntervalMs = wakeLoadIntervalMs;
    this.expectedWakes = new Map();
    // A command-result wake reads a pushed character once (not once per viewer),
    // with a wake sublimit inside the shared cap. characterId -> { at, lastAt, running, again, timer }.
    this.wakeReads = new Map();
    this.wakeQueue = new Set();
    this.activeWakeLoads = 0;
    this.maximumConcurrentWakeLoads = maximumConcurrentWakeLoads;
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
    this.preferWakeLoad = true;
    this.fingerprints = new Map();
    this.timer = null;
    this.heartbeatTimer = null;
    this.checking = false;
    this.metrics = { accepted: 0, rejected: 0, wakes: 0, checks: 0, frames: 0, unchanged: 0, errors: 0, timeouts: 0, deferred: 0, mismatches: 0, published: 0, replayed: 0, fulls: 0, safetyMisses: 0, taken: 0, takenRejected: 0, stalled: 0, stalledClosed: 0, overLimitClosed: 0, staleClosed: 0, safetyChecks: 0, safetyCompared: 0, wakeReads: 0, staleWakeReads: 0, staleReads: 0, patches: 0 };
  }

  // Only Native full/delta clients are admitted. One connection holds the character;
  // `resume` reclaims an existing token without taking another holder over.
  subscribe({ response, accountId, characterId, request, query = '', headers = {}, lastEventId = request?.headers?.['last-event-id'] ?? null, lastCid = null, optIn = false, token = null, resume = false, forceFull = false, sessionHash = null, presenceId = null }) {
    if (!this.settings.enabled || !this.settings.delta || !optIn || !this.relay) {
      response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      response.end(JSON.stringify({ error: 'state_stream_disabled' }));
      return false;
    }
    const delta = true;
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
    // accountId comes from route authorization, never the query. Keep character ownership exclusive too.
    // Judge net occupancy before takeFrom: a rejected admission must preserve the old observer.
    const replaced = (viewer) => viewer.optIn && (viewer.accountId === Number(accountId) || viewer.characterId === characterId);
    const error = [...this.viewers].filter((viewer) => !replaced(viewer)).length >= this.maximumViewers ? 'state_stream_global_limit' : null;
    if (error) {
      this.metrics.rejected += 1;
      response.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30', ...headers });
      response.end(JSON.stringify({ error }));
      return false;
    }
    // Only the same cid can lend a temporary relay ref; a different old cid must UNSUB.
    const previous = [...this.viewers].find(v => replaced(v) && v.characterId === characterId && v.relayAttached);
    const viewer = {
      response, request, query,
      accountId: Number(accountId),
      characterId,
      optIn, token, resume, forceFull, sessionHash, presenceId,
      dirty: false, body: {character: {charId: characterId}}, computing: false, hash: null, lastLoadAt: 0, failures: 0, trailing: null, closed: false,
      delta, wantFull: null, stalledAt: null /* a write returned false (writableNeedDrain) until drain */, relayAttached: false,
      hidden: new URLSearchParams(query).get('interest') === 'HIDDEN', held: null, hiddenBeats: 0, fullBytes: 0,
    };
    let retained = false;
    try {
      if (request?.aborted || response.destroyed || response.writableEnded) return false;
      if (previous) { this.relay.subscribe(characterId, previous.token); retained = true; }
      for (const old of [...this.viewers]) if (replaced(old)) this.takeFrom(old, old.characterId === characterId ? token : null);
      this.viewers.add(viewer);
      if (!this.byCharacter.has(characterId)) this.byCharacter.set(characterId, new Set());
      this.byCharacter.get(characterId).add(viewer);
      viewer.onClose = () => this.close(viewer);
      response.once?.('close', viewer.onClose); response.once?.('error', viewer.onClose);
      request?.once?.('aborted', viewer.onClose);
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store',
        connection: 'keep-alive', 'x-accel-buffering': 'no', ...headers,
      });
      response.socket?.setKeepAlive?.(true, 15_000); response.socket?.setNoDelay?.(true); // X06: probe a half-open peer; no Nagle delay
      if (!this.write(viewer, `retry: 5000\n: connected\n\n`)) return false;
      if (request?.aborted || response.destroyed || response.writableEnded) this.close(viewer);
      if (!viewer.closed) this.attach(viewer, resume && !forceFull ? parseEventId(lastEventId) : null, resume);
      if (viewer.closed) return false;
      this.metrics.accepted += 1;
      this.start();
      void this.flush([viewer]);
      return true;
    } catch (error) { this.close(viewer); throw error; }
    finally { if (retained) this.relay.unsubscribe(characterId); }
  }

  holderOf(characterId, token) {
    return holderOf.call(this, characterId, token);
  }

  canWrite(characterId, token) { return canWrite.call(this, characterId, token); }
  isTaken(characterId, token) {
    return isTaken.call(this, characterId, token);
  }

  rememberTaken(characterId, token) {
    return rememberTaken.call(this, characterId, token);
  }

  takenFrame(characterId) {
    return takenFrame.call(this, characterId);
  }

  takeFrom(viewer, byToken = null) {
    return takeFrom.call(this, viewer, byToken);
  }

  rejectTaken(response, characterId, headers) {
    return rejectTaken.call(this, response, characterId, headers);
  }

  markTaken(characterId, token) {
    return markTaken.call(this, characterId, token);
  }

  // Pushed-mode connect: replay from the relay ring when Last-Event-ID is still covered,
  // otherwise forward the Native full. Connect never loads /api/state.
  attach(viewer, last, resume = false) {
    // A full the hub answers inside subscribe() belongs to the connect full below, not to a native one.
    viewer.attachingFull = null; viewer.attaching = true;
    viewer.relayAttached = true;
    this.relay.subscribe(viewer.characterId, viewer.token, { resume, lastSeq: last?.seq ?? null });
    viewer.attaching = false;
    if (viewer.closed) return;
    const terminal = this.replayableGone(viewer.characterId);
    if (terminal) { viewer.gone = true; viewer.dirty = false; this.write(viewer, this.deltaFrame(terminal)); return; }
    const position = this.relay.position(viewer.characterId);
    const events = last && position && last.epoch === position.epoch ? this.relay.replay(viewer.characterId, last.epoch, last.seq) : null;
    if (events) {
      for (const event of events) this.write(viewer, this.deltaFrame(event, viewer));
      // Also acknowledge an empty replay so the client can restore hot authority immediately.
      this.write(viewer, heartbeatFrame(this.clock(), position, this.settings.odinEyeMaintenance));
      this.metrics.replayed += events.length;
      viewer.dirty = false;
      viewer.lastLoadAt = this.clock();
      return;
    }
    // A client that asks for a full (a locked screen resubscribing) gets one even when its ids are still covered.
    this.requireFull(viewer, last ? 'resume' : viewer.forceFull ? 'resubscribe' : 'connect');
    // Every baseline is Native's answer to this viewer's own SUB or SNAP, never one put together here (rAthena LoadEndAck).
    if (viewer.attachingFull) this.hotFull(viewer, viewer.attachingFull, viewer.wantFull);
    else this.relay.requestSnapshot(viewer.characterId, { connect: true });
  }
  // The relay's copy of Native's last gone, only while the hub is up. With the hub down Native cannot be reached: the
  // viewer waits for the re-SUB answer (full or gone) and locks like a resident one (30 s rule), not unlocked by a cache.
  replayableGone(characterId) {
    return this.relay.healthy ? this.relay.terminal(characterId) : null;
  }
  detach(viewer) {
    if (!viewer.relayAttached) return;
    viewer.relayAttached = false;
    this.relay.unsubscribe(viewer.characterId);
  }
  requireFull(viewer, reason) {
    viewer.wantFull = reason;
  }
  // With the viewer: the itemfacts events of the bag slots in the frame go ahead of it (write() registers them once written).
  deltaFrame(event, viewer = null) {
    const { type, cid, epoch, seq, ts, u, r, expected, got, reason, retryMs, f } = event;
    const data = type === 'resync' ? { v: 1, t: type, cid, epoch, expected, got, reason } : { v: 1, t: type, cid, epoch, seq, ts, u, r, f, retryMs };
    return this.facts.frames(viewer, f) + encodeSseEvent({ event: type, id: ['resync', 'reject'].includes(type) ? undefined : `${epoch}:${seq}`, data });
  }

  // Backpressure (P0, rule 7; rA WFIFO_MAX): a frame is written in order, never dropped, unless it would take the unsent bytes past
  // maximumViewerBufferBytes: then that viewer alone is cut off and its page's gated reconnect gets one snapshot. A false from
  // response.write only means "wait for drain": no heartbeat or avoidable patch meanwhile; the drain flushes a dirty viewer, nothing else.
  write(viewer, frame) {
    if (viewer.closed) return false;
    const response = viewer.response;
    const pending = response.writableLength ?? 0, bytes = Buffer.byteLength(frame);
    if (pending + bytes > this.maximumViewerBufferBytes) {
      this.metrics.overLimitClosed += 1;
      this.log(`STATE_SSE_OVER_LIMIT cid=${viewer.characterId} pending=${pending} frame=${bytes}`);
      this.close(viewer);
      return false;
    }
    let accepted;
    try { accepted = response.write(frame); } catch { this.metrics.staleClosed += 1; this.close(viewer); return false; }
    this.facts.commit(viewer);
    if (accepted === false && viewer.stalledAt === null) {
      viewer.stalledAt = this.clock();
      this.metrics.stalled += 1;
      viewer.onDrain = () => {
        if (viewer.closed) return;
        viewer.stalledAt = null;
        if (viewer.dirty) void this.flush([viewer]);
      };
      response.once?.('drain', viewer.onDrain);
    }
    return true;
  }

  // Hot-field baselines bypass API admission and its load throttle.
  hotFull(viewer, mirror, reason) {
    if (viewer.closed) return;
    viewer.wantFull = null;
    viewer.gone = false;
    viewer.hotRevision = (viewer.hotRevision ?? 0) + 1;
    this.bumpBodyGen(viewer.characterId);
    viewer.fullId = mirror.epoch + ':' + mirror.seq;
    if (viewer.body) viewer.hash = stateHash(viewer.body);
    this.metrics.fulls += 1;
    const position = freshestPosition(mirror, viewer.body);
    const frame = this.facts.frames(viewer, position.f) + encodeSseEvent({ event: 'full', id: viewer.fullId, data: { v: 1, t: 'full', cid: viewer.characterId, epoch: mirror.epoch, seq: mirror.seq, pt: position.pt, f: position.f, reason } });
    viewer.held = null; viewer.fullBytes = Buffer.byteLength(frame);
    this.write(viewer, frame);
  }

  // PK-W3 (F013/F015): a hidden page keeps its stream (POST /api/web-presence says hidden / shown). While hidden its Native deltas
  // and the visual-only combat / sight frames are held, not written; command results, social, mail, service, gone, reject, resync and
  // fulls still go out, and heartbeats come once a minute (start()). Shown again it gets one catch-up on this same stream: the held
  // deltas from the relay ring when they are no bigger than its last full, otherwise Native's full. Never more than a reopen sent.
  setHidden(viewer, hidden) {
    if (viewer.closed || viewer.hidden === hidden) return;
    viewer.hidden = hidden; viewer.hiddenBeats = 0;
    if (hidden) return;
    const held = viewer.held, position = this.relay.position(viewer.characterId);
    viewer.held = null;
    if (held) {
      const events = position && position.epoch === held.epoch ? this.relay.replay(viewer.characterId, held.epoch, held.seq) : null;
      const frames = events?.map((event) => this.deltaFrame(event, viewer));
      if (!frames || frames.reduce((n, frame) => n + Buffer.byteLength(frame), 0) > viewer.fullBytes) {
        this.requireFull(viewer, 'resume');
        this.relay.requestSnapshot(viewer.characterId, { connect: true });
        return;
      }
      for (const frame of frames) this.write(viewer, frame);
      this.metrics.replayed += frames.length;
    }
    // Shown: the page's watchdog counts from now, so it hears from this stream at once.
    if (this.relay.healthy === true && viewer.stalledAt === null && !viewer.wantFull) this.write(viewer, heartbeatFrame(this.clock(), position, this.settings.odinEyeMaintenance));
  }
  // A hidden viewer that holds a baseline skips this frame (setHidden catches it up); the first held delta marks where.
  holds(viewer, event) {
    if (!viewer.hidden || viewer.wantFull || viewer.gone || !viewer.fullId || !['delta', 'combat', 'sight'].includes(event.type)) return false;
    if (event.type === 'delta' && !viewer.held) viewer.held = { epoch: event.epoch, seq: event.seq - 1 };
    return true;
  }

  // Cheap when `trace` is off: one property test.
  sample(hop, ms) {
    if (!this.trace || !Number.isFinite(ms)) return;
    if (typeof this.trace === 'function') { this.trace(hop, ms); return; }
    const entry = this.latency.get(hop) ?? { n: 0, sum: 0, max: 0 };
    entry.n += 1; entry.sum += ms; entry.max = Math.max(entry.max, ms);
    this.latency.set(hop, entry);
  }

  // Chat is an account-scoped projection, sent only after accepted state updates have reached its gate.
  publishChatReadiness(characterId, capabilities) {
    for (const viewer of this.byCharacter.get(characterId) ?? []) {
      if (!viewer.delta || viewer.closed) continue;
      this.write(viewer, encodeSseEvent({event: 'social', data: {v: 1, t: 'social', cid: characterId,
        characterId, capabilities: capabilities(viewer)}}));
    }
  }

  // Index by character: one full visits only its viewers, with no global recompute fan-out.
  publish(event) {
    if (event.type === 'released') return; // Local cache lifecycle, never a Native wire frame.
    this.metrics.published += 1;
    if (this.trace && event.ts) this.sample('hub-to-dashboard', this.clock() - Number(event.ts));
    const targets = this.byCharacter.get(event.cid);
    if (!targets) return;
    for (const viewer of targets) {
      if (!viewer.delta || viewer.closed || this.holds(viewer, event)) continue;
      if (['full', 'delta', 'gone'].includes(event.type)) viewer.hotRevision = (viewer.hotRevision ?? 0) + 1;
      if (['combat','sight','command','social','voice','gameplay','service','mail','diary'].includes(event.type)) {
        // Combat included: written as it comes like every frame (no hold or skip for a slow reader; past the cap it is closed).
        this.write(viewer, encodeSseEvent({event: event.type, data: {...event, characterId: event.cid}}));
      } else if (event.type === 'full') {
        if (viewer.attaching) { viewer.attachingFull = event; continue; }
        const id = event.epoch + ':' + event.seq;
        if (viewer.fullId === id && !viewer.wantFull) continue;
        // A Native full is forwarded without an API body or a follow-up read.
        this.hotFull(viewer, event, viewer.wantFull ?? event.reason);
      } else if (event.type === 'gone') {
        // Native answered: gone ends the baseline wait without ending the transport.
        viewer.gone = true; viewer.wantFull = null; viewer.dirty = false;
        this.write(viewer, this.deltaFrame(event));
      } else if (event.type === 'reject') {
        // Native refused the SUB (owner table full): tell the page when to come back (retryMs, like a 503 Retry-After) and end this
        // stream. The retry is the page's gated reconnect, not an open stream waiting for one (G8L-211 P0 F167).
        this.write(viewer, this.deltaFrame(event));
        this.close(viewer);
      } else {
        if (event.type === 'resync') this.requireFull(viewer, 'resync');
        if (event.type === 'resync' || !viewer.wantFull) {
          this.write(viewer, this.deltaFrame(event, viewer));
          if (this.trace && event.ts) this.sample('hub-to-write', this.clock() - Number(event.ts));
        }
      }
    }
  }

  applySettings(settings) {
    this.settings = {
      enabled: settings?.enabled !== false && settings?.delta !== false,
      delta: settings?.delta !== false, commandSource: syncCommandSource(this.relay, settings),
      safetyNetMs: Math.min(10_000, Math.max(5_000, Number(settings?.safetyNetMs) || 5_000)),
      odinEyeMaintenance: settings?.odinEyeMaintenance === true,
      wakeReread: settings?.wakeReread !== false,
    };
    // Existing streams stop too. No load or alternative transport is started.
    if (!this.settings.enabled) for (const viewer of [...this.viewers]) this.close(viewer);
  }

  // Logout / revocation: end that session's streams now.
  closeSession(sessionHash) {
    if (!sessionHash) return;
    for (const viewer of [...this.viewers]) if (viewer.sessionHash === sessionHash) this.close(viewer);
  }

  close(viewer, endResponse = true) {
    if (viewer.closed) return;
    viewer.closed = true;
    viewer.loadController?.abort(new Error('state_load_closed'));
    clearTimeout(viewer.trailing);
    this.viewers.delete(viewer);
    this.pendingLoads.delete(viewer);
    const siblings = this.byCharacter.get(viewer.characterId);
    siblings?.delete(viewer);
    if (!siblings?.size) {
      this.byCharacter.delete(viewer.characterId);
      // In-flight reads retain their closed viewer/abort signal, not a reusable cid generation.
      this.bodyGen.delete(viewer.characterId);
      this.reportedMisses.delete(viewer.characterId);
      this.safetyPending.delete(viewer.characterId); this.safetySuspect.delete(viewer.characterId);
      this.fingerprints.delete(viewer.characterId);
      const wakeState = this.wakeReads.get(viewer.characterId);
      wakeState?.loadController?.abort(new Error('state_load_closed'));
      if (wakeState && !wakeState.running) { clearTimeout(wakeState.timer); this.wakeReads.delete(viewer.characterId); }
      this.wakeQueue.delete(viewer.characterId);
    }
    for (const [event, listener] of [['close', viewer.onClose], ['error', viewer.onClose], ['drain', viewer.onDrain]])
      if (listener) viewer.response.removeListener?.(event, listener);
    if (viewer.onClose) viewer.request?.removeListener?.('aborted', viewer.onClose);
    this.detach(viewer);
    try { if ((endResponse || viewer.stalledAt !== null) && !viewer.response.writableEnded) viewer.response.end(); } catch { viewer.response.destroy?.(); }
    // A reader still waiting for drain (byte cap, 30 s stall, takeover, logout ...) is cut off like rA set_eof: its queued bytes go with
    // the socket instead of staying in an ended, undrained response outside every viewer limit.
    if (viewer.stalledAt !== null) viewer.response.destroy?.();
    if (this.viewers.size) return;
    clearInterval(this.timer);
    clearInterval(this.heartbeatTimer);
    this.timer = this.heartbeatTimer = null;
    this.fingerprints.clear();
    this.reportedMisses.clear();
    this.safetyPending.clear(); this.safetySuspect.clear();
  }

  // Runs only while at least one stream is connected.
  start() {
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), this.changeCheckMs);
      this.timer.unref?.();
    }
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        // A heartbeat proves transport/hub liveness, not possession of a Native baseline.
        const now = this.clock();
        this.sweepStale(now);
        if (this.trace === true && this.latency.size) {
          this.log(`STATE_SSE_LATENCY ${JSON.stringify(Object.fromEntries([...this.latency].map(([hop, e]) => [hop, { n: e.n, avgMs: Math.round(e.sum / e.n), maxMs: Math.round(e.max) }])))}`);
          this.latency.clear();
        }
        for (const viewer of [...this.viewers]) {
          if (viewer.presenceId && this.onViewerHeartbeat) { try { this.onViewerHeartbeat(viewer); } catch {} }
          // While a full is pending the relay seq is ahead of the client's; leave it out so no spurious tail-gap reconnect.
          if (viewer.hidden && (viewer.hiddenBeats++ % HIDDEN_BEAT_EVERY) !== 0) continue;
          // Held deltas: the position the page has (a later one is a tail gap, none at all reads as waiting for a full).
          const position = viewer.delta && !viewer.wantFull ? viewer.held ?? this.relay.position(viewer.characterId) : null;
          // Healthy waiting (including gone) is not transport failure. Omit seq/epoch until a baseline is held.
          // A dead hub is transport fact (rA set_eof): only the live hub vouches, never a recent write.
          const vouched = this.relay.healthy === true;
          if (vouched && viewer.stalledAt === null) {
            try { this.write(viewer, heartbeatFrame(now, position, this.settings.odinEyeMaintenance)); } catch { this.metrics.staleClosed += 1; this.close(viewer); }
          }
        }
      }, this.heartbeatMs);
      this.heartbeatTimer.unref?.();
    }
  }

  // Viewers that cannot be reached any more are released (the refcount and UNSUB follow from close): a
  // socket that is gone, or a reader still waiting for drain after congestedCloseMs (rA stall_time).
  // Runs on the existing heartbeat / change-check timers; no timer of its own.
  sweepStale(now = this.clock()) {
    for (const viewer of [...this.viewers]) {
      const socket = viewer.response.socket;
      if (viewer.response.destroyed || viewer.response.writableEnded || socket?.destroyed) {
        this.metrics.staleClosed += 1;
        this.close(viewer);
      } else if (viewer.stalledAt !== null && now - viewer.stalledAt >= this.congestedCloseMs) {
        this.metrics.stalledClosed += 1;
        this.log(`STATE_SSE_STALLED cid=${viewer.characterId} pending=${viewer.response.writableLength ?? 0} ms=${now - viewer.stalledAt}`);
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
    const key = commandId ?? '';
    if (!entry.ids.has(key)) (entry.unread ??= new Set()).add(key);
    entry.ids.add(key);
    entry.until = Math.max(entry.until, this.clock() + ttlMs);
    this.expectedWakes.set(id, entry);
  }

  // Identified results admit one state read for the queued explicit action.
  // A repeated wake never retries until a projection becomes ready.
  consumeActionWake(characterId) {
    const entry = this.expectedWakes.get(Number(characterId));
    if (!entry || entry.until <= this.clock() || !entry.unread?.size) return false;
    entry.unread.delete(entry.unread.values().next().value);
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
    return viewer.delta && !viewer.closed && !viewer.gone && viewer.stalledAt === null && !viewer.wantFull && Boolean(viewer.fullId) && Boolean(viewer.body);
  }

  // PA_RESULT_V1 carries no character id (see docs/pa-command-wakeup-local.md), so a bare wake reaches only the characters
  // that have an unexpired expectWake hint; wake({characterId}) reaches that character's viewers. Both go through byCharacter.
  wake({ characterId = null } = {}) {
    this.metrics.wakes += 1;
    // J-D3 S5 (F168/F169): with Native values the wake is only a hint; the Native delta already carries the values, like
    // rAthena clif_* sending the changed field itself (no client re-read). Hints stay for a rollback to wakeReread=true.
    if (!this.settings.wakeReread) return;
    const now = this.clock();
    // An identified wake (V2) touches that character only: no scan of the hints. A bare one visits the unexpired hints (expired
    // ones are dropped by the regular tick, not here).
    const targets = characterId !== null ? [Number(characterId)] : [...this.expectedWakes].filter(([, entry]) => entry.until > now).map(([id]) => id);
    const dirtied = [];
    for (const id of targets) {
      // One read budget belongs to an enqueued user action, never to the
      // number of result hints or viewers. Repeated V1/V2 hints cannot poll.
      if (!this.consumeActionWake(id)) continue;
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
    if (!this.settings.wakeReread) { clearTimeout(state.timer); this.wakeReads.delete(characterId); this.wakeQueue.delete(characterId); return; }
    const readers = [...(this.byCharacter.get(characterId) ?? [])].filter((viewer) => this.wakeReadable(viewer));
    if (!readers.length) {
      this.wakeQueue.delete(characterId);
      this.wakeReads.delete(characterId);
      // An already-admitted action still owes one read after backpressure clears.
      for (const viewer of this.byCharacter.get(characterId) ?? []) {
        if (viewer.stalledAt !== null && !viewer.closed) viewer.dirty = true;
      }
      return;
    }
    if (!hasStateLoadSlot(this) || this.activeWakeLoads >= this.maximumConcurrentWakeLoads) { this.wakeQueue.add(characterId); return; }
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
    try {
      const result = await loadStateWithDeadline(this, readers[0], state);
      this.sample('wake-load', this.clock() - state.lastAt);
      if (readers[0].closed) return;
      if (result.status !== 200) return this.close(readers[0]);
      if (Number(result.body?.character?.charId) !== characterId) { this.metrics.mismatches += 1; return this.close(readers[0]); }
      // A newer full/body supersedes this result. Dropping it never starts another read.
      if ((this.bodyGen.get(characterId) ?? 0) !== gen) { this.metrics.staleWakeReads += 1; return; }
      this.bumpBodyGen(characterId);
      let sent = false;
      for (const viewer of [...(this.byCharacter.get(characterId) ?? [])]) {
        if (!this.wakeReadable(viewer)) { if (viewer.stalledAt !== null && !viewer.closed) viewer.dirty = true; continue; } // read on drain
        const previous = viewer.body;
        viewer.body = coldBody(viewer === readers[0] ? result.body : structuredClone(result.body));
        viewer.failures = 0;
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
      readers[0].failures += 1;
      if (readers[0].failures >= this.maximumFailures) this.close(readers[0]);
    } finally {
      this.activeWakeLoads -= 1;
      state.running = false;
      if (!this.byCharacter.has(characterId)) this.wakeReads.delete(characterId);
      this.pumpLoads();
      if (this.byCharacter.has(characterId) && state.again) this.scheduleWakeRead(characterId);
    }
  }

  async tick() {
    if (this.checking || !this.viewers.size) return;
    this.sweepStale();
    if (!this.viewers.size) return;
    this.checking = true;
    try {
      const startedAt = this.clock();
      confirmSafetyPending.call(this);
      // The rollout settings are applied on subscribe and by POST /api/internal/config-reload (G8L-211 PK-W5), never re-read here.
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
          this.checkSafetyNet(id, current.get(id));
        }
      }
    } catch {
      this.metrics.errors += 1;
    } finally {
      this.checking = false;
    }
    const now = this.clock();
    for (const [id, entry] of this.expectedWakes) if (entry.until <= now) this.expectedWakes.delete(id);
    // Pending full is answered only by Native; transport silence is handled by the client's existing watchdog.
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

  checkSafetyNet(id, sample) {
    return checkSafetyNet.call(this, id, sample);
  }

  writeFull(viewer, body, hash, wakeAt = 0, previous = undefined) {
    return writeFull.call(this, viewer, body, hash, wakeAt, previous);
  }

  async flush(targets = this.viewers) {
    const jobs = [];
    for (const viewer of targets) {
      if (!viewer.dirty || viewer.computing || viewer.closed || viewer.stalledAt !== null || viewer.gone) continue;
      if (!hasStateLoadSlot(this)) { this.pendingLoads.add(viewer); continue; }
      this.pendingLoads.delete(viewer);
      jobs.push(this.recompute(viewer));
    }
    await Promise.all(jobs);
  }

  pumpLoads() {
    // Alternate eligible pools so a continuous stream of ordinary actions cannot
    // starve wake reads (or vice versa). Each Set retains FIFO order within a pool.
    while (hasStateLoadSlot(this)) {
      const wakeReady = this.wakeQueue.size && this.activeWakeLoads < this.maximumConcurrentWakeLoads;
      if (wakeReady && (this.preferWakeLoad || !this.pendingLoads.size)) {
        const queued = this.wakeQueue.values().next().value;
        this.wakeQueue.delete(queued);
        this.preferWakeLoad = false;
        void this.runWakeRead(queued);
      } else if (this.pendingLoads.size) {
        const viewer = this.pendingLoads.values().next().value;
        this.pendingLoads.delete(viewer);
        this.preferWakeLoad = true;
        void this.recompute(viewer);
      } else break;
    }
  }

  // Wake-driven dirties are coalesced: at most one load per viewer per
  // minimumLoadIntervalMs (trailing timer) and maximumConcurrentLoads overall.
  async recompute(viewer) {
    if (!viewer.dirty || viewer.computing || viewer.closed || viewer.stalledAt !== null || viewer.gone) return;
    if (!this.settings.wakeReread) { viewer.dirty = false; this.pendingLoads.delete(viewer); return; } // J-D3 S5: drain reads nothing
    const wait = viewer.lastLoadAt + stateLoadInterval(this, viewer) - this.clock();
    if (!hasStateLoadSlot(this)) { this.pendingLoads.add(viewer); return; }
    if (wait > 0) {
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
    try {
      const result = await loadStateWithDeadline(this, viewer);
      if (viewer.closed || viewer.gone) return;
      if (wakeAt) this.sample('wake-load', this.clock() - viewer.lastLoadAt);
      // An unauthorized connect/action response ends the stream.
      if (result.status !== 200) return this.close(viewer);
      // Character switch: the replay now answers for another character. Close so
      // the client reconnects and the stream is re-keyed.
      if (Number(result.body?.character?.charId) !== viewer.characterId) {
        this.metrics.mismatches += 1;
        return this.close(viewer);
      }
      viewer.failures = 0;
      if ((viewer.hotRevision ?? 0) !== hotRevision && !this.live.mirror(viewer.characterId)) {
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
      viewer.body = coldBody(result.body);
      this.bumpBodyGen(viewer.characterId);
      const hash = stateHash(viewer.body);
      const frames = this.metrics.frames;
      this.writeFull(viewer, viewer.body, hash, wakeAt, previous);
      if (wakeAt && this.metrics.frames !== frames) { this.sample('wake-to-frame', this.clock() - wakeAt); this.spendWake(viewer.characterId); }
    } catch (error) {
      this.metrics.errors += 1;
      viewer.failures += 1;
      if (viewer.failures >= this.maximumFailures) this.close(viewer);
    } finally {
      this.activeLoads -= 1;
      viewer.computing = false;
      // Waiting viewers first, so a viewer that reloads quickly cannot keep the queue starved.
      this.pumpLoads();
      if (!viewer.closed && viewer.dirty) void this.recompute(viewer);
    }
  }
}
