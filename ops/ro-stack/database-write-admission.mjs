import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

const requestScope = new AsyncLocalStorage();
export function withDatabaseWriteContext(operation, key = null) {
  return requestScope.run({ key }, operation);
}
export function setDatabaseWriteAccount(account) {
  const scope = requestScope.getStore();
  if (scope && account?.accountId > 0) scope.key = `account:${Number(account.accountId)}`;
}
export function currentDatabaseWriteScopeKey() { return requestScope.getStore()?.key ?? null; }

// N=1000 does not justify retaining 1000 writes: match the existing pool queue
// budget (64), including the active writer. One next write per owner prevents a
// single character consuming that budget. 250ms leaves 50ms of the 300ms command
// target for dispatch; this is a start budget, never an SQL execution timeout.
// G8L-211 write-lane: one write per owner key at a time, up to `concurrent` owners at once (half the default 8-connection
// pool, so reads keep connections). One owner's slow write never holds another owner's command (rAthena: a walk request
// is handled in memory, clif.cpp clif_parse_WalkToXY; persistence is staggered per character, pc.cpp pc_autosave).
export const DATABASE_WRITE_LIMITS = Object.freeze({ total: 64, waitingPerKey: 1, startWithinMs: 250, concurrent: 4 });

const EVENT_LIMIT = 200, SLOW_MS = 100;
const HISTOGRAM_BOUNDS_MS = Object.freeze([1, 5, 10, 25, 50, 100, 250, 1000]);
// Never retain key suffixes, arbitrary labels, SQL, or request payloads.
function keyClass(key) {
  if (key === null) return 'unowned';
  if (typeof key !== 'string') return 'other';
  if (key.startsWith('char:')) return 'character';
  if (key.startsWith('account:')) return 'account';
  if (key.startsWith('login:')) return 'login';
  return 'other';
}

export function createDatabaseWriteAdmission({ now = () => performance.now(), metrics = {}, eventLoopDelaySample = () => null,
  concurrent = DATABASE_WRITE_LIMITS.concurrent } = {}) {
  const waiting = new Map(), perKey = new Map();
  const execution = new AsyncLocalStorage();
  let active = 0;
  const counts = metrics.writeAdmission = { admitted: 0, full: 0, keyed: 0, expired: 0, started: 0, completed: 0, failed: 0, peak: 0 };
  const events = [], queueWait = Array(HISTOGRAM_BOUNDS_MS.length + 1).fill(0), hold = [...queueWait];
  let eventCursor = 0, eventsLost = 0;
  // Started writes in start order (Set keeps insertion order) and their keys; the oldest is what a waiter queues behind.
  const holders = new Set(), activeKeys = new Set();
  const oldestHolder = () => holders.values().next().value ?? null;
  function observe(histogram, duration) {
    const index = HISTOGRAM_BOUNDS_MS.findIndex(bound => duration <= bound);
    histogram[index < 0 ? HISTOGRAM_BOUNDS_MS.length : index]++;
  }
  function holderSnapshot(subject = oldestHolder()) {
    return subject ? { operationClass: subject.operationClass, heldMs: Math.max(0, (subject.endedAt ?? now()) - subject.startedAt),
      ...(subject.state ? { state: subject.state } : {}) } : null;
  }
  function recordEvent(reason, key, queueWaitMs, operationHoldMs = 0, blockingHolder = oldestHolder()) {
    const category = keyClass(key);
    let delay = null, window = null;
    try {
      const sample = eventLoopDelaySample(), max = sample?.maxMs;
      delay = Number.isFinite(max) && max >= 0 ? max : null;
      if (Number.isFinite(sample?.windowStartMs) && Number.isFinite(sample?.windowEndMs)) {
        window = { startMs: sample.windowStartMs, endMs: sample.windowEndMs, statistic: 'max' };
      }
    } catch { /* Diagnostics must never prevent rejection or release of a write slot. */
      delay = null; window = null;
    }
    if (events.length === EVENT_LIMIT) eventsLost++;
    events[eventCursor] = { at: new Date().toISOString(), kind: reason === 'slow' ? 'slow' : 'rejected', reason,
      keyClass: category, operationClass: `${category}_write`, queueWaitMs, operationHoldMs,
      holder: holderSnapshot(blockingHolder), eventLoopDelayMs: Number.isFinite(delay) && delay >= 0 ? delay : null,
      eventLoopDelayWindow: window };
    eventCursor = (eventCursor + 1) % EVENT_LIMIT;
  }
  function finish(job) {
    const holder = job.holder;
    holders.delete(holder);
    holder.endedAt = now();
    const duration = Math.max(0, holder.endedAt - holder.startedAt);
    observe(hold, duration);
    const blockingHolder = job.queueWaitMs >= SLOW_MS ? job.blockingHolder : holder;
    if (duration >= SLOW_MS || job.queueWaitMs >= SLOW_MS) recordEvent('slow', job.key, job.queueWaitMs, duration, blockingHolder);
    return { ...holder, state: 'just_completed' };
  }
  function reject(reason, key) {
    recordEvent(reason, key, 0);
    return Promise.reject(failure(reason));
  }
  const failure = reason => {
    counts[reason]++;
    return Object.assign(new Error('服務忙碌，請稍後再試'), {
      code: 'DB_QUEUE_FULL', statusCode: 503, retryAfter: 1, databaseWriteNotStarted: true, reason,
    });
  };
  function remove(job) {
    if (!waiting.delete(job)) return false;
    clearTimeout(job.timer);
    const remaining = perKey.get(job.key) - 1;
    if (remaining) perKey.set(job.key, remaining);
    else perKey.delete(job.key);
    return true;
  }
  function expire(job, blockingHolder = oldestHolder()) {
    if (waiting.has(job)) {
      const duration = Math.max(0, now() - job.queuedAt);
      observe(queueWait, duration);
      recordEvent('expired', job.key, duration, 0, blockingHolder);
    }
    if (remove(job)) job.reject(failure('expired'));
  }
  function drain(completedHolder = null) {
    if (active >= concurrent) return;
    // Oldest waiting write whose owner is not already writing (FIFO per owner and across owners).
    let job;
    for (const candidate of waiting.keys()) if (!activeKeys.has(candidate.key)) { job = candidate; break; }
    if (!job) return;
    // Timers can run late. Check again immediately before invoking the DB work.
    if (now() >= job.deadline) { expire(job, completedHolder); drain(completedHolder); return; }
    remove(job);
    active++;
    activeKeys.add(job.key);
    job.lease.active = true;
    job.queueWaitMs = Math.max(0, now() - job.queuedAt);
    observe(queueWait, job.queueWaitMs);
    holders.add(job.holder = { operationClass: `${keyClass(job.key)}_write`, startedAt: now() });
    counts.started++;
    // Clear the waiting timer before dispatch. Once started, only the actual
    // outcome releases the slot; a deadline cannot claim a sent SQL was refused.
    Promise.resolve().then(job.operation).then(value => {
      counts.completed++;
      job.resolve(value);
    }, error => {
      counts.failed++;
      job.reject(error);
    }).finally(() => { const completedHolder = finish(job); activeKeys.delete(job.key); job.lease.active = false; active--; drain(completedHolder); });
  }
  function run(key, operation) {
    // A logical account write may contain several SQL calls. They belong to
    // its already-started slot; rejecting a necessary continuation is unsafe.
    if (execution.getStore()?.active) return Promise.resolve().then(operation);
    if (active + waiting.size >= DATABASE_WRITE_LIMITS.total) return reject('full', key);
    if (key !== null && (perKey.get(key) ?? 0) >= DATABASE_WRITE_LIMITS.waitingPerKey) return reject('keyed', key);
    return new Promise((resolve, reject) => {
      const lease = { active: false };
      const queuedAt = now();
      const job = { key, lease, operation: AsyncResource.bind(() => execution.run(lease, operation)), resolve, reject, queuedAt,
        blockingHolder: oldestHolder(),
        deadline: queuedAt + DATABASE_WRITE_LIMITS.startWithinMs, timer: null };
      waiting.set(job, true);
      perKey.set(key, (perKey.get(key) ?? 0) + 1);
      counts.admitted++;
      counts.peak = Math.max(counts.peak, active + waiting.size);
      job.timer = setTimeout(() => expire(job), DATABASE_WRITE_LIMITS.startWithinMs);
      drain();
    });
  }
  const histogram = counts => ({ boundsMs: [...HISTOGRAM_BOUNDS_MS], counts: [...counts] });
  return Object.freeze({ run, stats: () => ({ ...counts, active, waiting: waiting.size, keys: perKey.size,
    observability: { eventLimit: EVENT_LIMIT, slowThresholdMs: SLOW_MS, eventsLost,
      queueWaitMs: histogram(queueWait), operationHoldMs: histogram(hold),
      recentEvents: [...events.slice(eventCursor), ...events.slice(0, eventCursor)].map(event => ({ ...event,
        holder: event.holder && { ...event.holder }, eventLoopDelayWindow: event.eventLoopDelayWindow && { ...event.eventLoopDelayWindow } })),
      holder: holderSnapshot() } }) });
}
