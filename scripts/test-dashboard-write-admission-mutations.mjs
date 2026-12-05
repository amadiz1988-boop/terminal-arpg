import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const cases = [
  ['expired-reason-is-full', 'databaseWriteNotStarted: true, reason,',
    "databaseWriteNotStarted: true, reason: reason === 'expired' ? 'full' : reason,"],
  ['remove-event-ring-bound', 'eventCursor = (eventCursor + 1) % EVENT_LIMIT;', 'eventCursor++;'],
  ['remove-refusal-event-call', 'recordEvent(reason, key, 0);', ''],
  ['remove-expired-event-call', "recordEvent('expired', job.key, duration, 0, blockingHolder);", ''],
  ['remove-slow-event-call', "recordEvent('slow', job.key, job.queueWaitMs, duration, blockingHolder);", ';'],
  ['forget-blocking-holder', 'job.queueWaitMs >= SLOW_MS ? job.blockingHolder : holder', 'holder'],
  ['remove-eventloop-window', 'eventLoopDelayWindow: window', 'eventLoopDelayWindow: null'],
  ['remove-total-limit', 'if (active + waiting.size >= DATABASE_WRITE_LIMITS.total)', 'if (false)'],
  ['reject-started-write', 'Promise.resolve().then(job.operation).then(value => {',
    "job.timer = setTimeout(() => job.reject(failure('expired')), DATABASE_WRITE_LIMITS.startWithinMs);\n    Promise.resolve().then(job.operation).then(value => {"],
  ['check-expiry-after-execution', 'if (remove(job)) job.reject(failure(\'expired\'));',
    "if (remove(job)) { job.operation(); job.reject(failure('expired')); }"],
  ['remove-key-limit', 'if (key !== null && (perKey.get(key) ?? 0) >= DATABASE_WRITE_LIMITS.waitingPerKey)', 'if (false)'],
  ['remove-last-start-check', 'if (now() >= job.deadline) { expire(job, completedHolder); drain(completedHolder); return; }', ''],
  ['reuse-completed-lease', 'job.lease.active = false; active--; drain(completedHolder);', 'active--; drain(completedHolder);'],
  ['remove-late-holder-forward', 'expire(job, completedHolder);', 'expire(job);'],
  ['remove-late-holder-recursion', 'drain(completedHolder); return;', 'drain(); return;'],
  ['nested-lease-records-event', 'if (execution.getStore()?.active) return Promise.resolve().then(operation);',
    "if (execution.getStore()?.active) { recordEvent('slow', key, 0); return Promise.resolve().then(operation); }"],
  ['sampler-error-escapes', 'delay = null; window = null;', "throw Error('sample unavailable');"],
  ['dashboard-sampler-unwired-D1', 'eventLoopDelaySample: () =>', 'unusedEventLoopDelaySample: () =>', true],
  ['dashboard-reset-stale-window-D2', 'eventLoopDelay.reset(); eventLoopDelayWindowStartMs = Date.now();', 'eventLoopDelay.reset();', true],
  ['dashboard-sampler-full-summary', 'maxMs: eventLoopDelay.count > 0 ? Number(eventLoopDelay.max) / 1e6 : null,', '...eventLoopLagSummary(),', true],
  // G8L-211 write-lane: per-owner lanes and the CTE read classification.
  ['write-lane-single-lane', 'if (active >= concurrent) return;', 'if (active >= 1) return;'],
  ['write-lane-unbounded', 'if (active >= concurrent) return;', ''],
  ['write-lane-default-one', 'startWithinMs: 250, concurrent: 4 }', 'startWithinMs: 250, concurrent: 1 }'],
  ['write-lane-key-not-serialized', 'if (!activeKeys.has(candidate.key))', 'if (true)'],
  // A key that is never released blocks the older mock-clock cases forever (a hang, not an assertion): run the lane cases only.
  ['write-lane-key-never-released', 'activeKeys.delete(job.key); ', '', false, 'write-lane'],
  ['write-lane-blocking-holder-lost', 'blockingHolder: oldestHolder(),', 'blockingHolder: null,'],
  ['write-lane-cte-read-is-write', String.raw`/^\s*(?:SELECT|WITH\b(?![\s\S]*\b(?:INSERT|UPDATE|DELETE|REPLACE)\b))\b/i`, String.raw`/^\s*SELECT\b/i`, true],
  ['write-lane-cte-write-is-read', String.raw`WITH\b(?![\s\S]*\b(?:INSERT|UPDATE|DELETE|REPLACE)\b)`, String.raw`WITH\b`, true],
];
for (const [name, from, to, dashboard = false, only = null] of cases) {
  test(name + ' is killed by behavior assertions', { timeout: 30_000 }, () => {
    assert.ok(freemem() >= 4 * 1024 ** 3, 'mutation requires 4GiB free memory');
    const target = new URL(dashboard ? './test-dashboard-write-admission.mjs' : '../ops/ro-stack/database-write-admission.mjs', import.meta.url).href;
    const readCall = "readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8')";
    const hook = `import {registerHooks} from 'node:module';
      function mutate(source) {
        if (source.split(${JSON.stringify(from)}).length !== 2) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}');
        return source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)});
      }
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(target)}) return loaded;
        const source = String(loaded.source);
        // The dashboard is sliced rather than imported: mutate its read buffer in memory.
        if (${dashboard}) {
          const read = ${JSON.stringify(readCall)};
          if (source.split(read).length !== 2) throw Error('mutation anchor drift');
          return {...loaded, source: source.replace(read, '(' + mutate.toString() + ')(' + read + ')')};
        }
        return {...loaded, source: mutate(source)};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-reporter=tap', '--test-timeout=15000', ...(only ? ['--test-name-pattern=' + only] : []),
      fileURLToPath(new URL('./test-dashboard-write-admission.mjs', import.meta.url))],
    { encoding: 'utf8', timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /# skipped 0/);
    console.log('KILLED ' + name + ' exit=1 AssertionError');
  });
}
