// G8L-211 P0 W-P0b mutation run (not part of CI, like test-g211-w2a-mutations.mjs): each mutant edits one key line of the
// W-P0a change in place, runs the tests that must catch it, and restores the file byte for byte (also on error). A mutant
// that leaves its tests green SURVIVES and fails this run. Memory guard: every run is --max-old-space-size=2048 with a timeout.
// usage: node scripts/test-g211-p0b-mutations.mjs [name-filter]
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELAY = 'ops/ro-stack/pa-notify-relay.mjs', SSE = 'ops/ro-stack/state-sse.mjs', APP = 'ops/ro-stack/dashboard/app.js', PUSH = 'ops/ro-stack/dashboard/service-push.mjs';
const REJECT = 'scripts/test-pa-notify-relay-reject.mjs', BACKOFF = 'scripts/test-pa-notify-relay-backoff.mjs', WAITING = 'scripts/test-g211-stream-waiting.mjs', REVIEW5 = 'scripts/test-g211-review5.mjs', RELAYTEST = 'scripts/test-pa-notify-relay.mjs';
const MUTANTS = [
  ['m1 REJECT retried by a 5 s relay timer again', RELAY, `    this.metrics.rejects += 1;\n`, `    this.metrics.rejects += 1;\n    this.setTimer(() => this.transport.subscribe(cid, token, false), 5000);\n`, [REJECT, REVIEW5]],
  ['m2 retryMs without jitter', RELAY, `retryMs: 5000 + Math.floor(this.random() * 5000)`, `retryMs: 5000`, [REJECT]],
  ['m2b retryMs jitter range too small', RELAY, `retryMs: 5000 + Math.floor(this.random() * 5000)`, `retryMs: 5000 + Math.floor(this.random() * 2500)`, [REJECT]],
  ['m3 REJECT keeps the channel', RELAY, `    this.channels.delete(cid);\n    this.transport.drop?.(cid);\n    this.metrics.rejects += 1;`, `    this.transport.drop?.(cid);\n    this.metrics.rejects += 1;`, [REJECT]],
  ['m4 REJECT keeps the transport subscription', RELAY, `    this.transport.drop?.(cid);\n    this.metrics.rejects += 1;`, `    this.metrics.rejects += 1;`, [REJECT]],
  ['m4b REJECT sends an UNSUB the hub never needed', RELAY, `    this.transport.drop?.(cid);\n    this.metrics.rejects += 1;`, `    this.transport.unsubscribe(cid, token);\n    this.metrics.rejects += 1;`, [REJECT, REVIEW5]],
  ['m5 broker keeps the stream open after a reject', SSE, `        this.write(viewer, this.deltaFrame(event));\n        this.close(viewer);\n      } else {`, `        this.write(viewer, this.deltaFrame(event));\n      } else {`, [REJECT, REVIEW5, WAITING]],
  ['m6 page ignores retryMs', APP, `    connectionDropped(retryMs, true);\n  });`, `    connectionDropped(0, true);\n  });`, [WAITING]],
  ['m7 page keeps its stream after a reject', APP, `    closeStateStreamTemporarily();\n    connectionDropped(retryMs, true);`, `    connectionDropped(retryMs, true);`, [WAITING]],
  ['m8 service page ignores retryMs', PUSH, `drop(Math.min(60_000, Math.max(0, Number(data?.retryMs) || 0)), true)`, `drop(0, true)`, [REJECT]],
  ['m9 TCP connect forgets the backoff again', RELAY, `      this.buffer = '';\n      this.lastRxAt = this.connectedAt = this.clock();`, `      this.buffer = ''; this.attempt = 0;\n      this.lastRxAt = this.connectedAt = this.clock();`, [BACKOFF, RELAYTEST]],
  ['m10 stable boundary >= becomes >', RELAY, `this.clock() - this.connectedAt >= this.stableMs`, `this.clock() - this.connectedAt > this.stableMs`, [BACKOFF]],
  ['m11 a stable connection never earns the first step', RELAY, `if (this.clock() - this.connectedAt >= this.stableMs) this.attempt = 0;`, `void 0;`, [BACKOFF, RELAYTEST]],
  ['m12 lost() does not judge the connection', RELAY, `      if (wasConnected) this.settleBackoff();\n`, ``, [BACKOFF, RELAYTEST]],
  ['m13 idle hub keeps the old backoff (last unsubscribe)', RELAY, `this.destroySocket(); this.attempt = 0; }`, `this.destroySocket(); }`, [BACKOFF]],
  ['m13b idle hub keeps the old backoff (last drop)', RELAY, `    this.attempt = 0; // nobody wants`, `    // nobody wants`, [BACKOFF]],
  ['m14 stableMs default 1 s', RELAY, `stableMs = 10_000, subWindow = 256,`, `stableMs = 1_000, subWindow = 256,`, [BACKOFF]],
  ['m15 window +1', RELAY, `this.inFlight.size < this.subWindow`, `this.inFlight.size <= this.subWindow`, [BACKOFF]],
  ['m15b window default 257', RELAY, `stableMs = 10_000, subWindow = 256,`, `stableMs = 10_000, subWindow = 257,`, [BACKOFF]],
  ['m16 a frame does not release its slot', RELAY, `      if (entry) this.release(Number(event.cid));\n`, ``, [BACKOFF]],
  ['m17 REJECT / TAKEN do not release a slot', RELAY, `        this.release(cid);\n        continue;`, `        continue;`, [BACKOFF]],
  ['m18 the PING ticker does not free silent slots', RELAY, `      this.expireSubs();\n      this.metrics.pings += 1;`, `      this.metrics.pings += 1;`, [BACKOFF]],
  ['m19 a user SUB waits in the queue', RELAY, `{ this.resubQueue.delete(characterId); this.send(this.subscriptionLine(characterId, entry)); this.inFlight.set(characterId, this.clock()); }`, `{ this.resubQueue.add(characterId); this.pumpSubs(); }`, [BACKOFF]],
  ['m20 timeout boundary >= becomes >', RELAY, `if (now - at >= this.silenceMs) { this.inFlight.delete(id); freed += 1; }`, `if (now - at > this.silenceMs) { this.inFlight.delete(id); freed += 1; }`, [BACKOFF]],
  ['m21 unsubscribe keeps the slot and the queue entry', RELAY, `    this.subscriptions.delete(characterId);\n    this.forgetSub(characterId);\n    if (this.connected) this.send(subLine('UNSUB'`, `    this.subscriptions.delete(characterId);\n    if (this.connected) this.send(subLine('UNSUB'`, [BACKOFF]],
  ['m22 a lost connection keeps its window', RELAY, `    this.resubQueue.clear(); this.inFlight.clear();\n`, ``, [BACKOFF]],
  ['m23 timeouts not counted', RELAY, `    this.metrics.subTimeouts += freed;\n`, ``, [BACKOFF]],
  ['m24 a released slot sends nothing', RELAY, `  release(characterId) { if (this.inFlight.delete(characterId)) this.pumpSubs(); }`, `  release(characterId) { this.inFlight.delete(characterId); }`, [BACKOFF]],
  ['m25 reconnect sends everything at once', RELAY, `      this.resubQueue = new Set(this.subscriptions.keys());\n      this.pumpSubs();`, `      for (const [id, entry] of this.subscriptions) { this.send(this.subscriptionLine(id, entry)); this.inFlight.set(id, this.clock()); }`, [BACKOFF]],
  ['m26 drop keeps the slot', RELAY, `    if (!this.subscriptions.delete(characterId)) return;\n    this.forgetSub(characterId);`, `    if (!this.subscriptions.delete(characterId)) return;`, [BACKOFF]],
];
const filter = process.argv[2] ?? '';
const run = (tests) => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=120000', '--test-concurrency=1', ...tests],
  { cwd: root, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' }, encoding: 'utf8', timeout: 300_000 });
const originals = new Map();
let survived = 0, ran = 0;
for (const [name, rel, find] of MUTANTS) // every anchor must still match exactly once before anything is mutated
  if (readFileSync(join(root, rel), 'utf8').split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
const all = [...new Set(MUTANTS.flatMap((m) => m[4]))];
const baseline = run(all);
console.log(`baseline (unmutated, ${all.length} files) ${baseline.status === 0 ? 'PASS' : 'FAIL'}`);
if (baseline.status !== 0) { console.log((baseline.stdout ?? '').slice(-3000)); process.exit(1); }
try {
  for (const [name, rel, find, replace, tests] of MUTANTS) {
    if (filter && !name.includes(filter)) continue;
    const file = join(root, rel);
    const text = originals.get(file) ?? readFileSync(file, 'utf8');
    originals.set(file, text);
    if (text.split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
    writeFileSync(file, text.replace(find, () => replace));
    let result;
    try { result = run(tests); } finally { writeFileSync(file, text); }
    ran += 1;
    const killed = result.status !== 0;
    if (!killed) survived += 1;
    const caught = [...new Set([...(result.stdout ?? '').matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]))].slice(0, 3);
    console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${name} (${rel})${killed ? ` <- ${caught.join(' | ') || `exit ${result.status}${result.signal ? ' ' + result.signal : ''}`}` : ''}`);
  }
} finally {
  for (const [file, text] of originals) writeFileSync(file, text);
}
console.log(`${ran} mutants, ${survived} survived`);
process.exit(survived ? 1 : 0);
