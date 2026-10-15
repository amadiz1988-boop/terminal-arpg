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
    const now = this.clock();
    if (this.cached && now - this.cached.at < this.cacheMs) return this.cached.value;
    let value = true;
    try {
      value = JSON.parse(await readFile(this.configPath, 'utf8')).enabled !== false;
    } catch (error) {
      if (error.code !== 'ENOENT') value = false;
    }
    this.cached = { at: now, value };
    return value;
  }
}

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
const heartbeatFrame = (timestamp) => encodeSseEvent({ event: 'heartbeat', data: { timestamp } });

export class StateSseBroker {
  constructor({
    loadState,
    checkChanges = null,
    heartbeatMs = 15_000,
    changeCheckMs = 500,
    refreshMs = 5_000,
    maximumViewersPerAccount = 4,
    maximumViewers = 512,
    minimumLoadIntervalMs = 1_000,
    maximumConcurrentLoads = 8,
    loadTimeoutMs = 10_000,
    maximumFailures = 3,
    clock = Date.now,
  }) {
    this.loadState = loadState;
    this.checkChanges = checkChanges;
    this.heartbeatMs = heartbeatMs;
    this.changeCheckMs = changeCheckMs;
    this.refreshMs = refreshMs;
    this.maximumViewersPerAccount = maximumViewersPerAccount;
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
    this.metrics = { accepted: 0, rejected: 0, wakes: 0, checks: 0, frames: 0, unchanged: 0, errors: 0, timeouts: 0, deferred: 0, mismatches: 0 };
  }

  subscribe({ response, accountId, characterId, request, query = '', headers = {} }) {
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
    };
    this.viewers.add(viewer);
    this.metrics.accepted += 1;
    const close = () => this.close(viewer);
    response.once?.('close', close);
    response.once?.('error', close);
    this.start();
    void this.flush();
    return true;
  }

  close(viewer) {
    if (viewer.closed) return;
    viewer.closed = true;
    clearTimeout(viewer.trailing);
    this.viewers.delete(viewer);
    if (!viewer.response.writableEnded) viewer.response.end();
    if (this.viewers.size) return;
    clearInterval(this.timer);
    clearInterval(this.heartbeatTimer);
    this.timer = this.heartbeatTimer = null;
    this.fingerprints.clear();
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
        for (const viewer of this.viewers)
          if (now - viewer.lastSuccessAt < 3 * this.refreshMs) viewer.response.write(heartbeatFrame(now));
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
      if (this.checkChanges) {
        this.metrics.checks += 1;
        const ids = [...new Set([...this.viewers].map((viewer) => viewer.characterId))];
        const current = await this.checkChanges(ids);
        for (const id of ids) {
          const next = current.get(id) ?? null;
          if (this.fingerprints.has(id) && this.fingerprints.get(id) !== next)
            for (const viewer of this.viewers) if (viewer.characterId === id) viewer.dirty = true;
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
      if (now - viewer.lastLoadAt >= this.refreshMs) viewer.dirty = true;
    await this.flush();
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
