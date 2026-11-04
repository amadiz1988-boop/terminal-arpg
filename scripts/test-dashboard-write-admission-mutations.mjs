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
  ['remove-expired-event-call', "recordEvent('expired', job.key, duration);", ''],
  ['remove-slow-event-call', "recordEvent('slow', job.key, job.queueWaitMs, duration, blockingHolder);", ';'],
  ['forget-blocking-holder', 'job.queueWaitMs >= SLOW_MS ? job.blockingHolder : holder', 'holder'],
  ['remove-eventloop-window', 'eventLoopDelayWindow: window', 'eventLoopDelayWindow: null'],
  ['remove-total-limit', 'if (active + waiting.size >= DATABASE_WRITE_LIMITS.total)', 'if (false)'],
  ['reject-started-write', 'Promise.resolve().then(job.operation).then(value => {',
    "job.timer = setTimeout(() => job.reject(failure('expired')), DATABASE_WRITE_LIMITS.startWithinMs);\n    Promise.resolve().then(job.operation).then(value => {"],
  ['check-expiry-after-execution', 'if (remove(job)) job.reject(failure(\'expired\'));',
    "if (remove(job)) { job.operation(); job.reject(failure('expired')); }"],
  ['remove-key-limit', 'if (key !== null && (perKey.get(key) ?? 0) >= DATABASE_WRITE_LIMITS.waitingPerKey)', 'if (false)'],
  ['remove-last-start-check', 'if (now() >= job.deadline) { expire(job); drain(); return; }', ''],
  ['reuse-completed-lease', 'job.lease.active = false; active--; drain();', 'active--; drain();'],
];
for (const [name, from, to] of cases) {
  test(name + ' is killed by behavior assertions', { timeout: 30_000 }, () => {
    assert.ok(freemem() >= 4 * 1024 ** 3, 'mutation requires 4GiB free memory');
    const target = new URL('../ops/ro-stack/database-write-admission.mjs', import.meta.url).href;
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(target)}) return loaded;
        const source = String(loaded.source);
        if (source.split(${JSON.stringify(from)}).length !== 2) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}');
        return {...loaded, source: source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-reporter=tap', '--test-timeout=15000',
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
