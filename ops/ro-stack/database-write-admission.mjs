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
export const DATABASE_WRITE_LIMITS = Object.freeze({ total: 64, waitingPerKey: 1, startWithinMs: 250 });

export function createDatabaseWriteAdmission({ now = () => performance.now(), metrics = {} } = {}) {
  const waiting = new Map(), perKey = new Map();
  const execution = new AsyncLocalStorage();
  let active = 0;
  const counts = metrics.writeAdmission = { admitted: 0, full: 0, keyed: 0, expired: 0, started: 0, completed: 0, failed: 0, peak: 0 };
  const failure = reason => {
    counts[reason]++;
    return Object.assign(new Error('服務忙碌，請稍後再試'), {
      code: 'DB_QUEUE_FULL', statusCode: 503, retryAfter: 1, databaseWriteNotStarted: true,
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
  function expire(job) {
    if (remove(job)) job.reject(failure('expired'));
  }
  function drain() {
    if (active) return;
    const job = waiting.keys().next().value;
    if (!job) return;
    // Timers can run late. Check again immediately before invoking the DB work.
    if (now() >= job.deadline) { expire(job); drain(); return; }
    remove(job);
    active++;
    job.lease.active = true;
    counts.started++;
    // Clear the waiting timer before dispatch. Once started, only the actual
    // outcome releases the slot; a deadline cannot claim a sent SQL was refused.
    Promise.resolve().then(job.operation).then(value => {
      counts.completed++;
      job.resolve(value);
    }, error => {
      counts.failed++;
      job.reject(error);
    }).finally(() => { job.lease.active = false; active--; drain(); });
  }
  function run(key, operation) {
    // A logical account write may contain several SQL calls. They belong to
    // its already-started slot; rejecting a necessary continuation is unsafe.
    if (execution.getStore()?.active) return Promise.resolve().then(operation);
    if (active + waiting.size >= DATABASE_WRITE_LIMITS.total) return Promise.reject(failure('full'));
    if (key !== null && (perKey.get(key) ?? 0) >= DATABASE_WRITE_LIMITS.waitingPerKey) return Promise.reject(failure('keyed'));
    return new Promise((resolve, reject) => {
      const lease = { active: false };
      const job = { key, lease, operation: AsyncResource.bind(() => execution.run(lease, operation)), resolve, reject,
        deadline: now() + DATABASE_WRITE_LIMITS.startWithinMs, timer: null };
      waiting.set(job, true);
      perKey.set(key, (perKey.get(key) ?? 0) + 1);
      counts.admitted++;
      counts.peak = Math.max(counts.peak, active + waiting.size);
      job.timer = setTimeout(() => expire(job), DATABASE_WRITE_LIMITS.startWithinMs);
      drain();
    });
  }
  return Object.freeze({ run, stats: () => ({ ...counts, active, waiting: waiting.size, keys: perKey.size }) });
}
