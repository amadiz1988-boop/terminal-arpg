// Offline standalone dependency and preview resolution regression. No server, DB, or Native runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync, statSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {freemem} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

function assertMemoryFloor() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Taipei', hour: 'numeric', hourCycle: 'h23'}).format(new Date()));
  let away = false;
  try {away = Number(readFileSync('E:/codex-task-data/USER-AWAY.txt', 'utf8').split(/\r?\n/)[0]) > Date.now() / 1000;} catch {}
  const floor = hour >= 18 && !away ? 6.4 : 3;
  assert.ok(freemem() >= floor * 2 ** 30, `STOP: available memory below ${floor} GiB`);
}
assertMemoryFloor();
const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const previewURL = new URL('poc/gacha-v1/preview-server.mjs', dashboard);
const commandId = '423e4567-e89b-42d3-a456-426614174000';
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
// Observe actual ESM evaluation order; never supply or preload either missing dependency.
assert.equal(globalThis.StateDelta, undefined, 'standalone starts without Dashboard index');
assert.equal(globalThis.CommandTracking, undefined, 'standalone starts without classic tracking script');
const hook = registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (url === new URL('state-delta-commands.js', dashboard).href)
    return {...loaded, source: 'globalThis.__standaloneTrackingReady = !!globalThis.CommandTracking;\n' + String(loaded.source)};
  return loaded;
}});
const {connectServicePush} = await import(new URL('service-push.mjs', dashboard));
hook.deregister();

function harness(t, {readCommand = async () => null} = {}) {
  assertMemoryFloor();
  const timers = new Map(), reads = [], streams = [], bus = globalThis.StateDelta.createCommandBus();
  globalThis.StateDelta.commands = bus;
  const abort = new AbortController();
  const watch = (id = commandId) => bus.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal});
  class FakeEventSource {
    constructor(url) { this.url = url; this.listeners = new Map(); this.closed = false; streams.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    emit(type, data) { this.listeners.get(type)?.({data: JSON.stringify(data)}); }
    close() { this.closed = true; }
  }
  const events = () => ({hidden: false, addEventListener() {}, removeEventListener() {}});
  const connection = connectServicePush({characterId: 7, EventSourceImpl: FakeEventSource,
    documentImpl: events(), windowImpl: events(), newToken: () => 'standalone-stream',
    setTimer(fn, ms) { const token = {}; timers.set(token, {fn, ms}); return token; },
    clearTimer(token) { timers.delete(token); },
    readCommand(cid, id) { reads.push([cid, id]); return readCommand(cid, id); }});
  t.after(() => { abort.abort(); connection.stop(); assert.equal(timers.size, 0, 'connection timers released'); });
  const full = (seq = 1, extra = {}) => streams.at(-1).emit('full', {cid: 7, epoch: 'native-a', seq, f: {map: 'g8l_hub'}, ...extra});
  return {bus, reads, streams, timers, watch, full};
}

test('standalone C8: first full reads the watched original command once, not every full/delta', async t => {
  const h = harness(t);
  const watched = h.watch();
  assert.deepEqual(h.reads, [], 'connect itself never reads commands');
  h.full(); await flush();
  assert.deepEqual(h.reads, [[7, commandId]], 'first accepted full must replay original watched command');
  h.full(2); h.full(2);
  h.streams[0].emit('delta', {cid: 7, epoch: 'native-a', seq: 3, f: {zeny: 22}});
  await flush();
  assert.equal(h.reads.length, 1, 'ordinary full and delta are not reconnects');
  h.bus.deliver({command: {commandId, charId: 7, status: 'CONFIRMED'}});
  assert.equal((await watched).commandId, commandId);
  assert.deepEqual(h.bus.pending(), []);
  console.log('MEASURE firstFullReads=1 ordinaryFullDeltaReads=0 streams=1');
});

test('standalone C9: lost frame reads only the original watched id and delivers its terminal row', async t => {
  const h = harness(t, {readCommand: async (charId, id) => ({commandId: id, charId, status: 'CONFIRMED'})});
  h.full(); await flush();
  assert.equal(h.reads.length, 0, 'no watched command means no C8 read');
  const watched = h.watch();
  h.streams[0].emit('command', {cid: 7, lost: 1, command: {commandId: 'unobserved', charId: 7, status: 'CONFIRMED'}});
  await flush();
  assert.deepEqual(h.reads, [[7, commandId]], 'lost frame must read original watched id exactly once');
  assert.equal((await watched).status, 'CONFIRMED', 'real bus consumes command GET result');
  h.streams[0].emit('command', {cid: 7, lost: 1}); await flush();
  assert.equal(h.reads.length, 1, 'terminal id is not read again');
  assert.equal(h.streams.length, 1, 'backpressure recovery does not resubscribe');
  console.log('MEASURE lostReads=1 terminalReads=0 resubscriptions=0');
});

test('standalone C8/C9 keeps the existing eight-id cap with ten observers', async t => {
  const releases = []; let active = 0, maximum = 0;
  const h = harness(t, {readCommand: () => new Promise(resolve => {
    maximum = Math.max(maximum, ++active);
    releases.push(() => {active--; resolve(null);});
  })});
  for (let i = 0; i < 10; i++) void h.watch(`original-${i}`);
  try {
    h.full(); await flush();
    assert.equal(h.reads.length, 8, 'first full reads at most eight watched ids concurrently');
    assert.equal(new Set(h.reads.map(([, id]) => id)).size, 8, 'one read per id');
    h.streams[0].emit('command', {cid: 7, lost: 1}); await flush();
    assert.equal(h.reads.length, 8, 'lost recovery shares the same eight in-flight slots');
    for (const release of releases.splice(0)) release(); await flush();
    assert.equal(h.reads.length, 10, 'the final two IDs are not discarded by the concurrency cap');
    assert.equal(new Set(h.reads.map(([, id]) => id)).size, 10);
    assert.equal(maximum, 8, 'all recovery triggers share the eight-slot bound');
    for (const release of releases.splice(0)) release(); await flush();
    h.full(2); await flush();
    assert.equal(h.reads.length, 10, 'no automatic read loop after recovery');
    console.log('MEASURE watched=10 maximumActive=8 distinctReads=10 overlappingLostReads=0 ordinaryFullReads=0');
  } finally {for (const release of releases.splice(0)) release();}
});

test('standalone initializes tracking before commands and follows the original real-bus row', async t => {
  assert.equal(globalThis.__standaloneTrackingReady, true, 'CommandTracking must exist when commands module evaluates');
  assert.equal(typeof globalThis.StateDelta.followResult, 'function');
  const h = harness(t);
  const followed = globalThis.StateDelta.followResult(commandId, {charId: 7, deadlineMs: null});
  assert.deepEqual(h.bus.pending(), [commandId]);
  h.bus.deliver({command: {commandId, charId: 7, status: 'REJECTED', reasonCode: 'native_rejected'}});
  assert.equal((await followed).reasonCode, 'native_rejected');
  assert.deepEqual(h.bus.pending(), []);
});

function previewResolver() {
  const source = readFileSync(previewURL, 'utf8');
  const start = source.indexOf('const roots = {'), end = source.indexOf('\nhttp.createServer(');
  assert.ok(start > 0 && end > start, 'extract actual constants and resolve, excluding HTTP startup');
  const here = path.dirname(fileURLToPath(previewURL));
  return runInNewContext(source.slice(start, end) + '\n({resolve, types});', {
    path, here, repo: path.resolve(here, '../../../../..'), assetRoot: here, process: {env: {}}
  }, {timeout: 1000});
}

for (const filename of ['command-tracking.js', 'state-delta-commands.js', 'http-read.mjs']) {
  test(`preview resolve serves real shared module /${filename} without starting HTTP`, () => {
    const {resolve, types} = previewResolver();
    const [root, file] = resolve('/' + filename);
    assert.equal(file, fileURLToPath(new URL(filename, dashboard)), 'must resolve to real Dashboard module, not nonexistent PoC sibling');
    assert.ok(file.startsWith(root));
    assert.ok(existsSync(file) && statSync(file).isFile(), 'resolved static file actually exists');
    assert.match(types[path.extname(file)], /^text\/javascript/);
  });
}

test('preview resolves complete real app ESM dependency graph to the matching physical modules', () => {
  const {resolve, types} = previewResolver();
  const queue = [{url: new URL('/app.js', 'http://offline.invalid'), expected: new URL('poc/gacha-v1/app.js', dashboard)}];
  const visited = new Set();
  while (queue.length) {
    assert.ok(visited.size < 64, 'bounded static dependency graph');
    const {url, expected} = queue.shift();
    if (visited.has(url.href)) continue;
    visited.add(url.href);
    const [root, file] = resolve(url.pathname);
    assert.equal(file, fileURLToPath(expected), `${url.pathname} must map to its real imported module`);
    assert.ok(file.startsWith(root) && existsSync(file) && statSync(file).isFile(), `${url.pathname} exists`);
    assert.match(types[path.extname(file)], /^text\/javascript/);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\bimport\s+(?:[^;'"\n]+?\s+from\s*)?['"]([^'"]+)['"]/g)) {
      queue.push({url: new URL(match[1], url), expected: new URL(match[1], expected)});
    }
  }
  for (const filename of ['service-push.mjs', 'state-delta.js', 'state-delta-commands.js', 'command-tracking.js'])
    assert.ok([...visited].some(url => new URL(url).pathname === '/' + filename), `graph includes ${filename}`);
  const [, denied] = resolve('/dashboard.mjs');
  assert.ok(!existsSync(denied), 'unrelated server module remains outside whitelist');
  console.log(`MEASURE previewModuleURLs=${visited.size} serverStarts=0 networkRequests=0`);
});
