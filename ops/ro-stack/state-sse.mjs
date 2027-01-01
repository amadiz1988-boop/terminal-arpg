// G8L-211: same-origin SSE for the player's /api/state payload. Every read point is exactly one of:
//  (a) forward what Native pushed (full / delta / gone / command; forwarded as it is, never followed by a re-read),
//  (b) the log-only safety net (compare + log, fixed budget, no viewers no run, never reaches the screen).
// Nothing re-reads on a timer or a wake (the 5 s full reread, the 30 s cold reload, the session revalidation, the legacy fingerprint
// reload and, G8L-211 PK-W4, the result-wake /api/state read are all gone). The session is validated once when the stream connects (dashboard.mjs route), never while it is open.
// A frame is written only when the payload hash changes.
import { randomUUID } from 'node:crypto';
import { encodeSseEvent } from './combat-sse.mjs';
import { GLOBAL_CHAT_NATIVE_RECEIPT } from './dashboard/public-chat-contract.mjs';
import { createLiveProjection } from './pa-live-projection.mjs';
import { shipsSetting } from './dashboard/odin-ship-on.mjs';
import { setWeatherOrders } from './dashboard/odin-weather-events.mjs';
import { ordersForViewer } from './dashboard/odin-weather-orders.mjs';
import {
  heartbeatFrame, validToken, freshestPosition, parseEventId, showViewer, holdsFrame,
  holderOf, isTaken, rememberTaken, takenFrame, takeFrom, canWrite,
  rejectTaken, markTaken, checkSafetyNet, confirmSafetyPending, syncCommandSource, createItemFacts,
} from './state-sse-helpers.mjs';
export { StateSseRollout } from './state-sse-rollout.mjs';
export {
  stateHash, mirrorFingerprint, validToken, freshestPosition, SAFETY_MISS_EVENT, SAFETY_KEYS, SAFETY_FIELD_PATHS,
  safetyMissLine,
} from './state-sse-helpers.mjs';

// PK-W3: a hidden viewer's heartbeat every 6th beat (60 s at 10 s): under a proxy's idle cut (100 s), fewer bytes than a reopen.
const HIDDEN_BEAT_EVERY = 6;

// G8L-211 PK-N5 1b: a service snapshot (t:"svcsnap") stays on this server (service-snapshots.mjs); the page reads it through its
// account-checked GET, so no viewer is ever written one.
const SERVER_ONLY_EVENTS = new Set(['svcsnap']);
export class StateSseBroker {
  constructor({
    checkChanges = null,
    onViewerHeartbeat = null,
    // C-8: well inside the 15 s liveness window, also for a stream that just (re)attached.
    heartbeatMs = 10_000,
    changeCheckMs = 5_000,
    maximumViewers = 512,
    maximumViewerBufferBytes = 512 * 1024, // P0 (rule 7, rA WFIFO_MAX): cap of a viewer's unsent bytes, see write()
    congestedCloseMs = 30_000, // a viewer still waiting for drain this long is closed (rA stall_time)
    takenTtlMs = 30 * 60_000,
    trace = false,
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
    this.settings = { enabled: true, delta: false, safetyNetMs: 5_000, commandSource: 'web' };
    this.safetyGraceMs = safetyGraceMs;
    this.log = log;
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
    this.checkChanges = checkChanges;
    this.onViewerHeartbeat = onViewerHeartbeat;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    const capacity = Number(maximumViewers);
    if (!['number', 'string'].includes(typeof maximumViewers) || !/^\d+$/.test(String(maximumViewers)) || !Number.isSafeInteger(capacity) || capacity < 1)
      throw new RangeError('STATE_SSE_MAXIMUM_VIEWERS must be a positive safe integer');
    this.maximumViewers = capacity;
    // Per-hop latency (off by default): hop -> { n, sum, max }; a function is called per sample instead of aggregating.
    this.trace = trace;
    this.latency = new Map();
    this.clock = clock;
    this.viewers = new Set();
    this.byCharacter = new Map();
    this.fingerprints = new Map();
    this.timer = null;
    this.heartbeatTimer = null;
    this.checking = false;
    this.metrics = { accepted: 0, rejected: 0, checks: 0, frames: 0, errors: 0, published: 0, replayed: 0, fulls: 0, safetyMisses: 0, taken: 0, takenRejected: 0, stalled: 0, stalledClosed: 0, overLimitClosed: 0, staleClosed: 0, safetyChecks: 0, safetyCompared: 0 };
  }

  // Only Native full/delta clients are admitted. One connection holds the character;
  // `resume` reclaims an existing token without taking another holder over.
  subscribe({ response, accountId, characterId, request, query = '', headers = {}, lastEventId = request?.headers?.['last-event-id'] ?? null, lastCid = null, optIn = false, token = null, resume = false, forceFull = false, sessionHash = null, presenceId = null, isTest = false }) {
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
      optIn, token, resume, forceFull, sessionHash, presenceId, isTest: isTest === true, // 測試帳號才收得到測試專用的點播單（dashboard.mjs 查 web_account_flags.is_test）
      closed: false,
      delta, wantFull: null, stalledAt: null /* a write returned false (writableNeedDrain) until drain */, relayAttached: false,
      hidden: new URLSearchParams(query).get('interest') === 'HIDDEN', held: null, hiddenBeats: 0, fullBytes: 0,
      eyeHalf: new URLSearchParams(query).get('eye') === 'half',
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
    this.relay.view?.(viewer.characterId, !viewer.hidden); // a page may open its stream in the background
    this.relay.eye?.(viewer.characterId, viewer.eyeHalf); // or with its Odin's eye open by half
    const terminal = this.replayableGone(viewer.characterId);
    if (terminal) { viewer.gone = true; this.write(viewer, this.deltaFrame(terminal)); return; }
    const position = this.relay.position(viewer.characterId);
    const events = last && position && last.epoch === position.epoch ? this.relay.replay(viewer.characterId, last.epoch, last.seq) : null;
    if (events) {
      for (const event of events) this.write(viewer, this.deltaFrame(event, viewer));
      // Also acknowledge an empty replay so the client can restore hot authority immediately.
      this.write(viewer, heartbeatFrame(this.clock(), position, this.settings.odinEyeMaintenance));
      this.metrics.replayed += events.length;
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
  // response.write only means "wait for drain": no heartbeat meanwhile; the drain only clears the stall (nothing is read).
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
      viewer.onDrain = () => { viewer.stalledAt = null; };
      response.once?.('drain', viewer.onDrain);
    }
    return true;
  }

  // Hot-field baselines bypass API admission and its load throttle.
  hotFull(viewer, mirror, reason) {
    if (viewer.closed) return;
    viewer.wantFull = null;
    viewer.gone = false;
    viewer.fullId = mirror.epoch + ':' + mirror.seq;
    this.metrics.fulls += 1;
    const position = freshestPosition(mirror, null);
    const frame = this.facts.frames(viewer, position.f) + encodeSseEvent({ event: 'full', id: viewer.fullId, data: { v: 1, t: 'full', cid: viewer.characterId, epoch: mirror.epoch, seq: mirror.seq, pt: position.pt, f: position.f, reason } });
    viewer.held = null; viewer.fullBytes = Buffer.byteLength(frame);
    this.write(viewer, frame);
  }

  // PK-W3 (F013/F015): a hidden page keeps its stream; see showViewer / holdsFrame in state-sse-helpers.mjs.
  setHidden(viewer, hidden) { showViewer(this, viewer, hidden); }
  setEyeHalf(viewer, half) { viewer.eyeHalf = half; this.relay.eye?.(viewer.characterId, half); }
  holds(viewer, event) { return holdsFrame(viewer, event); }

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

  // G8L-211 NPC chat (npc-chat.mjs): one reply, only to this account's own viewer of its character.
  publishNpcChat(characterId, accountId, npcChat) { this.publishOwn(characterId, accountId, { npcChat }); }
  // The same for the NPC story (npc-story.mjs).
  publishStory(characterId, accountId, story) { this.publishOwn(characterId, accountId, { story }); }
  publishOwn(characterId, accountId, fields) {
    for (const viewer of this.byCharacter.get(characterId) ?? []) {
      if (!viewer.delta || viewer.closed || viewer.accountId !== accountId) continue;
      this.write(viewer, encodeSseEvent({event: 'social', data: {v: 1, t: 'social', cid: characterId, characterId, ...fields}}));
    }
  }

  // Index by character: one frame visits only its viewers, with no global fan-out.
  publish(event) {
    if (event.type === 'released') return; // Local cache lifecycle, never a Native wire frame.
    if (SERVER_ONLY_EVENTS.has(event.type)) return;
    if (!GLOBAL_CHAT_NATIVE_RECEIPT && event.type === 'social' && Array.isArray(event.events)) {
      const events = event.events.filter(entry => entry?.channel !== 'global');
      if (events.length !== event.events.length) {
        if (!events.length && !event.capabilities) return;
        event = { ...event, events };
      }
    }
    this.metrics.published += 1;
    if (this.trace && event.ts) this.sample('hub-to-dashboard', this.clock() - Number(event.ts));
    const targets = this.byCharacter.get(event.cid);
    if (!targets) return;
    for (const viewer of targets) {
      if (!viewer.delta || viewer.closed || this.holds(viewer, event)) continue;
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
        viewer.gone = true; viewer.wantFull = null;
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
      odinEyeMaintenance: settings?.odinEyeMaintenance === true, ...(settings?.weatherArt === true ? { weatherArt: true } : {}), ...(settings?.weatherForce === true ? { weatherForce: true } : {}), ...(settings?.weatherOrders?.length ? { weatherOrders: settings.weatherOrders } : {}), ...shipsSetting(settings?.ships),
    };
    setWeatherOrders(ordersForViewer(this.settings.weatherOrders ?? [], false)); // 伺服器端的事件表只放公開的點播單：自然力與觀賞點照它算，測試專用的不會推到所有人身上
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
    this.viewers.delete(viewer);
    const siblings = this.byCharacter.get(viewer.characterId);
    siblings?.delete(viewer);
    if (!siblings?.size) {
      this.byCharacter.delete(viewer.characterId);
      this.reportedMisses.delete(viewer.characterId);
      this.safetyPending.delete(viewer.characterId); this.safetySuspect.delete(viewer.characterId);
      this.fingerprints.delete(viewer.characterId);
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

  // shortcut: no-op kept only because queueOwnershipCommand (owned by the PK-N1 branch) still calls it; delete with that call.
  expectWake() {}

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
    // Pending full is answered only by Native; transport silence is handled by the client's existing watchdog.
  }
  // Observable load picture: legacyViewers (not pushed) should normally be 0; periodicReads is the number of timer-driven full
  // rereads, which no longer exist (always 0, kept so a dashboard can alarm on it).
  stats() {
    let legacyViewers = 0;
    for (const viewer of this.viewers) if (!viewer.delta) legacyViewers += 1;
    return { ...this.metrics, viewers: this.viewers.size, pushedViewers: this.viewers.size - legacyViewers, legacyViewers, periodicReads: 0 };
  }

  checkSafetyNet(id, sample) {
    return checkSafetyNet.call(this, id, sample);
  }

}
