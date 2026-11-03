// G8L-211 P0 W-P0a: each child mutates one source in memory through registerHooks / readFileSync.
// Shared product files are never written. Only assertion failures count as kills;
// anchor drift, syntax/runtime errors, signals and timeouts leave the runner red.
// usage: node scripts/test-g211-p0a-mutations.mjs [name-filter]
import { readFileSync } from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SSE = 'ops/ro-stack/state-sse.mjs', DELTA = 'ops/ro-stack/dashboard/state-delta.js', APP = 'ops/ro-stack/dashboard/app.js', PUSH = 'ops/ro-stack/dashboard/service-push.mjs';
const LIMIT = 'scripts/test-g211-viewer-limit.mjs', CONVERGE = 'scripts/test-g211-reconnect-converge.mjs', STORM = 'scripts/test-g211-full-storm.mjs', FACTS = 'scripts/test-g211-itemfacts-storm.mjs';
const MUTANTS = [
  ['m1 over the cap: no close', SSE, `      this.close(viewer);\n      return false;\n    }\n    let accepted;`, `      return false;\n    }\n    let accepted;`, [LIMIT]],
  ['m2 drain re-sends a full again', SSE, `        viewer.stalledAt = null;\n`, `        viewer.stalledAt = null;\n        if (!viewer.closed && this.live.mirror(viewer.characterId)) this.hotFull(viewer, this.live.mirror(viewer.characterId), 'drain');\n`, [LIMIT, STORM]],
  ['m3 cap boundary > becomes >=', SSE, `if (pending + bytes > this.maximumViewerBufferBytes)`, `if (pending + bytes >= this.maximumViewerBufferBytes)`, [LIMIT]],
  ['m4 frames dropped while waiting for drain', SSE, `    let accepted;\n    try { accepted = response.write(frame); }`, `    if (viewer.stalledAt !== null) return false;\n    let accepted;\n    try { accepted = response.write(frame); }`, [LIMIT, 'scripts/test-state-sse-command-replay.mjs']],
  ['m5 cap 16 KiB', SSE, `maximumViewerBufferBytes = 512 * 1024,`, `maximumViewerBufferBytes = 16 * 1024,`, [STORM]],
  ['m6 cap halved', SSE, `maximumViewerBufferBytes = 512 * 1024,`, `maximumViewerBufferBytes = 256 * 1024,`, [LIMIT]],
  ['m7 reconnect forwards the full twice', SSE, `        this.hotFull(viewer, event, viewer.wantFull ?? event.reason);`, `        this.hotFull(viewer, event, viewer.wantFull ?? event.reason); this.hotFull(viewer, event, 'again');`, [LIMIT]],
  ['m8 drain does not flush a dirty viewer', SSE, `        if (!viewer.closed && viewer.dirty) void this.flush([viewer]);\n`, ``, [LIMIT]],
  ['m9 reset() forgets the backoff again', DELTA, `      reset() { clearTimer(timer); timer = null; paused = false; retryAt = 0;`, `      reset() { clearTimer(timer); timer = null; paused = false; attempt = 0; retryAt = 0;`, [CONVERGE]],
  ['m10 no drop limit', DELTA, `++drops > maxDrops`, `++drops > Infinity`, [CONVERGE]],
  ['m11 stable judgement reversed', DELTA, `attempt = now() - upAt >= stableMs ? 0 : Math.max(1, attempt);`, `attempt = now() - upAt < stableMs ? 0 : Math.max(1, attempt);`, [CONVERGE]],
  ['m12 resubscriber stable boundary >= becomes >', DELTA, `attempt = now() - upAt >= stableMs ? 0 : Math.max(1, attempt);`, `attempt = now() - upAt > stableMs ? 0 : Math.max(1, attempt);`, [CONVERGE]],
  ['m12b lock stable boundary >= becomes >', DELTA, `const stable = !down && now() - upAt >= stableMs;`, `const stable = !down && now() - upAt > stableMs;`, [CONVERGE]],
  // G8L-211: 429 now carries Retry-After alongside 503 (app.js stream.onerror, the capacity flag). The mutant drops the 429,
  // so a capacity refusal reconnects at once instead of waiting out its Retry-After.
  ['m13 only 503 carries Retry-After', APP, `connectionDropped(error?.retryAfterMs ?? 0, error?.status === 429 || error?.status === 503);`, `connectionDropped(error?.status === 503 ? error.retryAfterMs : 0, error?.status === 503);`, ['scripts/test-g211-stream-waiting.mjs']],
  ['m14 drain does not clear the wait', SSE, `        viewer.stalledAt = null;\n`, ``, ['scripts/test-state-sse-takeover.mjs']],
  ['m15 no keepalive', SSE, `response.socket?.setKeepAlive?.(true, 15_000); `, ``, ['scripts/test-state-sse.mjs']],
  ['m16 service page reconnects after giving up', PUSH, `onTimeout: () => {close(); retry.reset(); onTimeout();}`, `onTimeout: () => {close(); onTimeout();}`, [CONVERGE], 'no reconnect at the recovery deadline'],
  ['m17 hidden drops counted', DELTA, `if (everUp && !locked && isVisible() && ++drops > maxDrops)`, `if (everUp && !locked && ++drops > maxDrops)`, [CONVERGE]],
  ['m18 drops counted before the first full', DELTA, `if (everUp && !locked && isVisible() && ++drops > maxDrops)`, `if (!locked && isVisible() && ++drops > maxDrops)`, [CONVERGE, 'scripts/test-g211-lock-drops-after-first-full.mjs']],
  ['m19 a stable connection does not restart the count', DELTA, `        if (stable) drops = 0;\n`, ``, [CONVERGE]],
  ['m21 failed tries counted as drops', DELTA, `if (everUp && !locked && isVisible() && ++drops > maxDrops)`, `if (everUp && isVisible() && ++drops > maxDrops)`, [CONVERGE, 'scripts/test-g211-snapback-r13b.mjs']],
  ['m22 coming back from the background keeps the backoff', DELTA, `      hidden() { attempt = 0; if`, `      hidden() { if`, ['scripts/test-g211-snapback-r14.mjs']],
  ['m24 close keeps the socket of a reader waiting for drain', SSE, `    if (viewer.stalledAt !== null) viewer.response.destroy?.();`, ``, [LIMIT]],
  ['m25 wake read skips a waiting viewer without owing it', SSE, `{ if (viewer.stalledAt !== null && !viewer.closed) viewer.dirty = true; continue; }`, `continue;`, [LIMIT]],
  ['m20 stall rule not closing', SSE, `now - viewer.stalledAt >= this.congestedCloseMs`, `now - viewer.stalledAt >= Infinity`, ['scripts/test-state-sse-takeover.mjs', 'scripts/test-g211-sub-storm.mjs']],
  // Merge with #256 (itemfacts): the sent-set follows the write, never a frame the cap cut off.
  ['m26 itemfacts never registered as sent', SSE, `    this.facts.commit(viewer);
`, ``, [FACTS]],
  ['m27 itemfacts registered before the cap check', SSE, `    const response = viewer.response;
`, `    this.facts.commit(viewer);
    const response = viewer.response;
`, [FACTS]],
  ['m28 hotFull sends no itemfacts ahead of the full', SSE, `this.write(viewer, this.facts.frames(viewer, position.f) + encodeSseEvent({ event: 'full'`, `this.write(viewer, encodeSseEvent({ event: 'full'`, [FACTS]],
];
const filter = process.argv[2] ?? '';
const run = (tests, hook = null) => {
  ensureFreeMemory(4 * 2 ** 30);
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-timeout=120000', '--test-concurrency=1', ...tests],
    { cwd: root, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' }, encoding: 'utf8', timeout: 300_000 });
  ensureFreeMemory(3 * 2 ** 30);
  return result;
};
let survived = 0, ran = 0;
for (const [name, rel, find] of MUTANTS) // every anchor must still match exactly once before anything is mutated
  if (readFileSync(join(root, rel), 'utf8').split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
const all = [...new Set(MUTANTS.flatMap((m) => m[4]))];
const baseline = run(all);
console.log(`baseline (unmutated, ${all.length} files) ${baseline.status === 0 ? 'PASS' : 'FAIL'}`);
if (baseline.status !== 0) { console.log((baseline.stdout ?? '').slice(-3000)); process.exit(1); }
  for (const [name, rel, find, replace, tests, expected] of MUTANTS) {
    if (filter && !name.includes(filter)) continue;
    const file = join(root, rel);
    const text = readFileSync(file, 'utf8');
    if (text.split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
    const hook = `import fs from 'node:fs';
      import {registerHooks,syncBuiltinESMExports} from 'node:module';
      import {fileURLToPath} from 'node:url'; import {resolve} from 'node:path';
      const file=${JSON.stringify(file)},from=${JSON.stringify(find)},to=${JSON.stringify(replace)};
      const own=path=>{try{return resolve(path instanceof URL?fileURLToPath(path):path)===file;}catch{return false;}};
      const mutate=source=>{const text=String(source);if(text.split(from).length!==2)throw Error('mutation anchor drift');return text.replace(from,()=>to);};
      const read=fs.readFileSync;fs.readFileSync=function(path,...args){const value=read.call(this,path,...args);if(!own(path))return value;const changed=mutate(value);return Buffer.isBuffer(value)?Buffer.from(changed):changed;};
      syncBuiltinESMExports();
      registerHooks({load(url,context,next){const result=next(url,context);return own(new URL(url))?{...result,source:mutate(result.source)}:result;}});`;
    const result = run(tests, hook);
    ran += 1;
    const output = (result.stdout ?? '') + (result.stderr ?? '');
    const killed = result.status === 1 && !result.error && !result.signal && /AssertionError|ERR_ASSERTION/.test(output)
      && (!expected || output.includes(expected))
      && !/SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor drift|testTimeoutFailure|cancelledByParent|ERR_TEST_TIMEOUT/.test(output);
    if (!killed) console.log(output.slice(-3000), result.error?.message ?? '');
    if (!killed) survived += 1;
    const caught = [...new Set([...(result.stdout ?? '').matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]))].slice(0, 3);
    console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${name} (${rel})${killed ? ` <- ${caught.join(' | ') || `exit ${result.status}${result.signal ? ' ' + result.signal : ''}`}` : ''}`);
  }
console.log(`${ran} mutants, ${survived} survived`);
process.exit(survived ? 1 : 0);
