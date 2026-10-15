// G8L-211: same-origin SSE for the player's /api/state payload. A viewer is
// re-read when the command-result wake fires (no identity: every viewer), when
// the shared change check sees its character's status fingerprint move, or at
// the regular state poll cadence; a frame is written only when the payload
// hash changes.
import { createHash } from 'node:crypto';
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
    maximumViewersPerCharacter = 4,
    maximumViewers = 512,
    minimumLoadIntervalMs = 1_000,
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
    this.settingsProvider = settingsProvider;
    this.settings = { delta: false, safetyNetMs: SAFETY_NET_OFF_MS };
    this.fullWaitMs = fullWaitMs;
    this.safetyGraceMs = safetyGraceMs;
    this.log = log;
    this.lastCheckAt = 0;
    this.reportedMisses = new Map();
    relay?.onEvent((event) => this.publish(event));
    this.loadState = loadState;
    this.checkChanges = checkChanges;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    this.refreshMs = refreshMs;
    this.maximumViewersPerAccount = maximumViewersPerAccount;
    this.maximumViewersPerCharacter = maximumViewersPerCharacter;
    this.maximumViewers = maximumViewers;
    this.minimumLoadIntervalMs = minimumLoadIntervalMs;
    this.maximumConcurrentLoads = maximumConcurrentLoads;
    this.loadTimeoutMs = loadTimeoutMs;
    this.maximumFailures = maximumFailures;
    this.activeLoads = 0;
    this.clock = clock;
    this.viewers = new Set();
    this.fingerprints = new Map();
    this.timer = null;
    this.heartbeatTimer = null;
    this.checking = false;
    this.metrics = { accepted: 0, rejected: 0, wakes: 0, checks: 0, frames: 0, unchanged: 0, errors: 0, timeouts: 0, deferred: 0, mismatches: 0, published: 0, replayed: 0, fulls: 0, safetyMisses: 0, evicted: 0, congested: 0, droppedWrites: 0 };
  }

  subscribe({ response, accountId, characterId, request, query = '', headers = {}, lastEventId = request?.headers?.['last-event-id'] ?? null }) {
    const delta = Boolean(this.relay) && this.settings.delta;
    // Pushed mode: one stream per tab; a new tab evicts the oldest stream of the same
    // character / account instead of being refused.
    if (delta) {
      for (const [field, value, limit] of [['characterId', Number(characterId), this.maximumViewersPerCharacter], ['accountId', Number(accountId), this.maximumViewersPerAccount]]) {
        const same = [...this.viewers].filter((viewer) => viewer[field] === value);
        while (same.length && same.length >= limit) {
          this.metrics.evicted += 1;
          this.close(same.shift());
        }
      }
    }
    const sameAccount = [...this.viewers].filter((viewer) => viewer.accountId === Number(accountId)).length;
    const error =
      sameAccount >= this.maximumViewersPerAccount ? 'state_stream_account_limit'
        : this.viewers.size >= this.maximumViewers ? 'state_stream_global_limit' : null;
    if (error) {
      this.metrics.rejected += 1;
      response.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30', ...headers });
      response.end(JSON.stringify({ error }));
      return false;
    }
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
      characterId: Number(characterId),
      dirty: true, computing: false, hash: null, lastLoadAt: 0, lastSuccessAt: 0, failures: 0, trailing: null, closed: false,
      delta, wantFull: null, fullDeadline: 0, congested: false, relayAttached: false,
    };
    this.viewers.add(viewer);
    this.metrics.accepted += 1;
    const close = () => this.close(viewer);
    response.once?.('close', close);
    response.once?.('error', close);
    if (delta) this.attach(viewer, parseEventId(lastEventId));
    this.start();
    void this.flush();
    return true;
  }

  // Pushed-mode connect: replay from the relay ring when Last-Event-ID is still covered,
  // otherwise queue a full (mirror + /api/state body).
  attach(viewer, last) {
    this.relay.subscribe(viewer.characterId);
    viewer.relayAttached = true;
    const mirror = this.relay.mirror(viewer.characterId);
    const events = last && mirror && last.epoch === mirror.epoch ? this.relay.replay(viewer.characterId, last.epoch, last.seq) : null;
    if (events) {
      for (const event of events) this.write(viewer, this.deltaFrame(event));
      this.metrics.replayed += events.length;
      viewer.dirty = false;
      viewer.lastSuccessAt = viewer.lastLoadAt = this.clock();
      return;
    }
    this.requireFull(viewer, last ? 'resume' : 'connect');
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
    const { type, cid, epoch, seq, ts, u, r, f, expected, got, reason } = event;
    const data = type === 'resync' ? { v: 1, t: type, cid, epoch, expected, got, reason } : { v: 1, t: type, cid, epoch, seq, ts, u, r, f };
    return encodeSseEvent({ event: type, id: type === 'resync' ? undefined : `${epoch}:${seq}`, data });
  }

  // Backpressure: a slow reader gets no further pushes; once drained it receives one full.
  write(viewer, frame) {
    if (viewer.closed) return false;
    if (viewer.congested) { this.metrics.droppedWrites += 1; return false; }
    if (viewer.response.write(frame) === false) {
      viewer.congested = true;
      this.metrics.congested += 1;
      viewer.response.once?.('drain', () => {
        viewer.congested = false;
        if (viewer.delta && !viewer.closed) { this.requireFull(viewer, 'drain'); void this.flush(); }
      });
    }
    return true;
  }

  // Relay event for one character; serialized once, written to every pushed viewer.
  publish(event) {
    this.metrics.published += 1;
    const targets = [...this.viewers].filter((viewer) => viewer.delta && !viewer.closed && viewer.characterId === event.cid);
    if (!targets.length) return;
    if (event.type === 'full') {
      for (const viewer of targets) this.requireFull(viewer, viewer.wantFull ?? 'native');
      void this.flush();
      return;
    }
    const frame = this.deltaFrame(event);
    for (const viewer of targets) {
      if (event.type === 'resync') this.requireFull(viewer, 'resync');
      if (event.type === 'resync' || !viewer.wantFull) this.write(viewer, frame);
    }
    if (event.type === 'resync') void this.flush();
  }

  applySettings(settings) {
    const was = this.settings.delta;
    this.settings = { delta: Boolean(settings?.delta), safetyNetMs: settings?.safetyNetMs ?? SAFETY_NET_OFF_MS };
    if (!was || this.settings.delta) return;
    // Flag switched off: pushed viewers fall back to the fingerprint path immediately.
    for (const viewer of this.viewers) {
      if (!viewer.delta) continue;
      this.detach(viewer);
      Object.assign(viewer, { delta: false, wantFull: null, dirty: true });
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
        for (const viewer of this.viewers) {
          const mirror = viewer.delta ? this.relay.mirror(viewer.characterId) : null;
          if (now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, viewer.delta ? this.settings.safetyNetMs : 0) && !viewer.congested)
            viewer.response.write(heartbeatFrame(now, mirror));
        }
      }, this.heartbeatMs);
      this.heartbeatTimer.unref?.();
    }
  }

  // PA_RESULT_V1 carries no identity, so a bare wake marks every viewer dirty.
  wake({ characterId = null } = {}) {
    this.metrics.wakes += 1;
    for (const viewer of this.viewers)
      if (characterId === null || viewer.characterId === Number(characterId)) viewer.dirty = true;
    void this.flush();
  }

  async tick() {
    if (this.checking || !this.viewers.size) return;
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
          const next = current.get(id) ?? null;
          const changed = this.fingerprints.has(id) && this.fingerprints.get(id) !== next;
          for (const viewer of this.viewers)
            if (viewer.characterId === id && !viewer.delta && changed) viewer.dirty = true;
          this.checkSafetyNet(id, next, changed);
          this.fingerprints.set(id, next);
        }
      }
    } catch {
      this.metrics.errors += 1;
    } finally {
      this.checking = false;
    }
    const now = this.clock();
    for (const viewer of this.viewers)
      if (now - viewer.lastLoadAt >= this.refreshFor(viewer) || (viewer.wantFull && now >= viewer.fullDeadline)) viewer.dirty = true;
    await this.flush();
  }

  // Pushed viewers: the DB fingerprint must agree with the mirror. The DB export trails a push,
  // so only a mirror that has been stable for safetyGraceMs is judged. A miss is logged,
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
    if (this.clock() - mirror.changedAt < this.safetyGraceMs) return;
    const signature = `${dbFingerprint}#${mirrored}`;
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
    const data = { v: 1, t: 'full', cid: viewer.characterId, epoch: mirror.epoch, seq: mirror.seq, ts: this.clock(), reason, f: mirror.f, state: body };
    this.write(viewer, encodeSseEvent({ event: 'full', id: `${mirror.epoch}:${mirror.seq}`, data }));
    return true;
  }

  async flush() {
    await Promise.all([...this.viewers].map((viewer) => this.recompute(viewer)));
  }

  // Wake-driven dirties are coalesced: at most one load per viewer per
  // minimumLoadIntervalMs (trailing timer) and maximumConcurrentLoads overall.
  async recompute(viewer) {
    if (!viewer.dirty || viewer.computing || viewer.closed) return;
    const wait = viewer.lastLoadAt + this.minimumLoadIntervalMs - this.clock();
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
    this.activeLoads += 1;
    let timer;
    try {
      const result = await Promise.race([
        this.loadState(viewer),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('state_load_timeout'), { timeout: true })), this.loadTimeoutMs);
          timer.unref?.();
        }),
      ]);
      if (viewer.closed) return;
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
      const hash = stateHash(result.body);
      if (viewer.delta && this.writeFull(viewer, result.body, hash)) return;
      if (hash === viewer.hash) {
        this.metrics.unchanged += 1;
        return;
      }
      viewer.hash = hash;
      this.metrics.frames += 1;
      viewer.response.write(encodeSseEvent({ event: 'state', data: result.body }));
    } catch (error) {
      this.metrics.errors += 1;
      if (error?.timeout) this.metrics.timeouts += 1;
      viewer.failures += 1;
      if (viewer.failures >= this.maximumFailures) this.close(viewer);
    } finally {
      clearTimeout(timer);
      this.activeLoads -= 1;
      viewer.computing = false;
      if (!viewer.closed && viewer.dirty) void this.recompute(viewer);
      void this.flush();
    }
  }
}
