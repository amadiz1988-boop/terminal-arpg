// G8L-211 W-NEAR WN-8 (nearby DESIGN v4 §3.1a/§3.1c, §6 WN-8): the near state a page ends with is the same whether it
// applied every Native frame itself (path A) or started from an SSE full carrying the relay mirror (path B: new
// connection, backpressure drain, a Native full forwarded by the relay, a connection in the middle of the continuation,
// a Last-Event-ID resume). Frames come from FakeHub (Native NearDiff shape, drops unknown lines) through the real
// PaNotifyRelay and StateSseBroker; the page is the real StateDelta client + NearState + app.js merge.
// G211_FAKEHUB_NEAR_BATCH_BYTES=<n> makes FakeHub cut bigger batches (mutation run only: the size assertion must FAIL).
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadBrowserState, pageClient, nearPipeline, sseEvents, wireNearConstant, mob, pc} from './g211-near-fixtures.mjs';

// Read per test (a missing doc row fails the size assertions, not the whole file).
const limit = name => { try { return wireNearConstant(name); } catch { return NaN; } };
const NEAR_BATCH_MAX_BYTES = limit('NEAR_BATCH_MAX_BYTES');
const NEAR_STATE_MAX_BYTES = limit('NEAR_STATE_MAX_BYTES');
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const plain = value => JSON.parse(JSON.stringify(value ?? null));
const shown = page => {
  const d = page.state()?.derived ?? {};
  return plain({near: d.near, monsters: d.monsters, players: d.players, mapPlayerCount: d.mapPlayerCount});
};
const STREAM_TYPES = ['full', 'delta', 'gone', 'heartbeat', 'resync'];
function feeder(page, response) {
  let at = 0;
  const seen = [];
  return {seen, feed() {
    for (const event of sseEvents(response, at)) if (STREAM_TYPES.includes(event.event)) { seen.push(event); page.handle(event.event, event.data); }
    at = response.writes.length;
  }};
}

const names = ['風之旅人', '劍士阿明', '小魔法師', '聖職者', '弓手', '商人小安', '盜賊', '騎士團長', '十一個字的名字到底多長', '雪', '月'];
// Enough entities for a continuation of at least two batches.
const view0 = {u: 7,
  m: Array.from({length: 20}, (_, i) => mob(5 + i, 90 + i, 110 - i, i === 1 ? 1 : 0)),
  p: Array.from({length: 10}, (_, i) => pc(150070 + i, 95 + i, 105 - i, names[i]))};
// Players only move (3 cells on the wire), one monster leaves, one engages.
const view1 = {...view0, m: view0.m.filter(t => t[0] !== 7).map(t => (t[0] === 8 ? [8, 1002, t[2], t[3], 1] : t)),
  p: view0.p.map(t => (t[0] === 150071 ? [150071, 96, 94, t[3], 0] : t))};
// Monster 9 leaves (a dm the drained viewer of B2 misses while it is congested).
const view1b = {...view1, m: view1.m.filter(t => t[0] !== 9)};
const view2 = {...view1b, u: 8, p: view1b.p.map(t => (t[0] === 150070 ? [150070, 106, 104, t[3], 0] : t))};
// Worst case of §3.1c: 48 players, every name 11 Chinese characters (NAME_LENGTH 24 = 23 bytes in a 2-byte client
// encoding), 7-digit char ids and 3-digit coordinates.
const crowd = {u: 120, lost: 3, m: [], p: Array.from({length: 48}, (_, i) =>
  pc(1500100 + i, 100 + i, 300 - i, '長名字的玩家角色名稱' + '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸'[i % 20], 0))};

function scenario(view) {
  const pipe = nearPipeline();
  if (process.env.G211_FAKEHUB_NEAR_BATCH_BYTES) pipe.hub.nearBatchBytes = Number(process.env.G211_FAKEHUB_NEAR_BATCH_BYTES);
  pipe.hub.nearView = view;
  return pipe;
}
const pathA = (ctx, pipe) => {
  const direct = pageClient(ctx);
  for (const frame of pipe.native) direct.handle(frame.t, frame);
  return direct;
};

// One page per run, one viewer per character (a new one replaces the old). Steps: SUB, a same-map teleport full (r:1,
// continuation in batches), two NEARBY samples. join: when the page under test connects (token K = reload, other = takeover).
function run({join = null, drain = false} = {}) {
  const ctx = loadBrowserState(), pipe = scenario(view0);
  let page = pageClient(ctx), response = pipe.open({token: 'tok-near-k'}), feed = feeder(page, response);
  pipe.pump();
  const steps = [() => pipe.hub.teleport(7, {x: 101}), () => pipe.hub.setNear(7, view1), () => pipe.hub.setNear(7, view1b),
    () => pipe.hub.setNear(7, view2)];
  steps.forEach((step, i) => {
    // B2: the step-1 write is the one the socket refuses (still delivered); the step-2 dm is dropped until the drain full.
    if (drain && i === 1) response.backpressure = true;
    step();
    if (join?.step === i) {
      pipe.pump(join.after ?? Infinity);
      page = pageClient(ctx); response = pipe.open({token: join.token ?? 'tok-near-k'}); feed = feeder(page, response);
    }
    pipe.pump();
    if (drain && i === 2) { response.backpressure = false; response.handlers.drain(); }
  });
  feed.feed();
  return {ctx, pipe, page, fulls: feed.seen.filter(e => e.event === 'full'), direct: pathA(ctx, pipe)};
}

const B_RUNS = [
  ['B1 new connection (same page reloads: attach -> mirror full)', {join: {step: 1}}, 'connect'],
  ['B2 backpressure drain (mirror full)', {drain: true}, 'drain'],
  ['B3 takeover by another tab (the relay forwards the Native full it asked for)', {join: {step: 0, token: 'tok-near-other'}}, null],
  ['B4 connects right after the Native full (mirror holds only u)', {join: {step: 0, after: 1}}, 'connect'],
  ['B4 connects after the first continuation batch', {join: {step: 0, after: 2}}, 'connect'],
];
for (const [label, options, reason] of B_RUNS)
  test(`WN-8 path A == path B: ${label}`, () => {
    const {ctx, pipe, page, fulls, direct} = run(options);
    const want = shown(direct);
    assert.equal(want.monsters?.length, 18, `ANCHOR:path A monsters ${want.monsters?.length}`);
    assert.equal(want.players?.length, 10);
    assert.equal(want.players.find(p => p.id === 150071).name, names[1], 'path A: the 3-cell move kept the name');
    assert.ok(pipe.native.some(frame => frame.f?.near?.p?.some(t => t.length === 3)), 'ANCHOR:a 3-cell player went over the wire');
    assert.ok(fulls.length >= 1, 'ANCHOR:the page got an SSE full');
    if (reason) assert.ok(fulls.some(e => e.data.reason === reason), `ANCHOR:full reasons ${fulls.map(e => e.data.reason)}`);
    if (options.drain) assert.ok(pipe.broker.metrics.droppedWrites >= 1, 'ANCHOR:B2 dropped a write while congested');
    if (options.join?.after) {
      const first = fulls[0].data.f.near;
      assert.ok(first.m.length + first.p.length < 30, `ANCHOR:the first SSE full holds a partial set (${first.m.length + first.p.length})`);
    }
    for (const event of fulls) assert.ok(ctx.NearState.isCanonicalNear(event.data.f.near), `SSE full (${event.data.reason}) near: ${JSON.stringify(event.data.f.near)}`);
    assert.deepEqual(shown(page), want, label);
    // §3.1c: every Native frame's near value is one batch: at most NEAR_BATCH_MAX_BYTES (the number Native NN-2 also reads).
    const batches = pipe.native.filter(frame => frame.f?.near !== undefined && !frame.f.near.r).length;
    assert.ok(batches >= 3, `ANCHOR:continuation batches ${batches}`);
    for (const frame of pipe.native) if (frame.f?.near !== undefined)
      assert.ok(bytes(frame.f.near) <= NEAR_BATCH_MAX_BYTES, `Native frame seq ${frame.seq} near ${bytes(frame.f.near)} B > ${NEAR_BATCH_MAX_BYTES}`);
    pipe.close();
  });

test('WN-8 resume: a Last-Event-ID inside the ring replays the deltas (no full, no reset), same result as path A', () => {
  const ctx = loadBrowserState();
  const pipe = scenario(view0);
  const first = pageClient(ctx), firstResponse = pipe.open({token: 'tok-resume-near'}), firstFeed = feeder(first, firstResponse);
  pipe.pump();
  firstFeed.feed();
  const lastId = first.client.lastId();
  assert.ok(lastId, 'ANCHOR:first viewer lastId');
  pipe.relay.subscribe(7, 'tok-resume-near'); // keeps the channel (and its ring) while the page is away
  for (const viewer of [...pipe.broker.viewers]) pipe.broker.close(viewer);
  pipe.hub.setNear(7, view1);
  pipe.pump();
  const resumedResponse = pipe.open({token: 'tok-resume-near', lastEventId: lastId, resume: true}), resumedFeed = feeder(first, resumedResponse);
  resumedFeed.feed();
  assert.ok(resumedFeed.seen.some(e => e.event === 'delta') && !resumedFeed.seen.some(e => e.event === 'full'), `resume replays deltas only: ${resumedFeed.seen.map(e => e.event)}`);
  assert.deepEqual(shown(first), shown(pathA(ctx, pipe)));
  pipe.close();
});

test('WN-8 48 players with long Chinese names: every Native batch <= NEAR_BATCH_MAX_BYTES, the SSE full state <= NEAR_STATE_MAX_BYTES', () => {
  const ctx = loadBrowserState();
  const pipe = scenario(crowd);
  const page = pageClient(ctx), response = pipe.open({token: 'tok-crowd'}), feed = feeder(page, response);
  pipe.pump();
  // A reload of the same page (same token): attach finds the mirror and sends it as the SSE full.
  const late = pageClient(ctx), lateFeed = feeder(late, pipe.open({token: 'tok-crowd'}));
  pipe.pump();
  feed.feed(); lateFeed.feed();
  const batches = pipe.native.filter(frame => frame.f?.near !== undefined).map(frame => bytes(frame.f.near));
  assert.ok(batches.length >= 3, `ANCHOR:the crowd needs several continuation batches: ${batches}`);
  for (const size of batches) assert.ok(size <= NEAR_BATCH_MAX_BYTES, `batch ${size} B > ${NEAR_BATCH_MAX_BYTES}`);
  const full = lateFeed.seen.find(e => e.event === 'full' && e.data.f.near?.p?.length === 48);
  assert.ok(full, 'ANCHOR:SSE full with the 48 players');
  const stateBytes = bytes(full.data.f.near);
  console.log(`WN-8 measured: native near batches ${batches.join(',')} B (max ${Math.max(...batches)}); SSE full near state ${stateBytes} B (48 players)`);
  assert.ok(stateBytes <= NEAR_STATE_MAX_BYTES, `SSE full near ${stateBytes} B > ${NEAR_STATE_MAX_BYTES}`);
  assert.deepEqual(shown(late), shown(pathA(ctx, pipe)));
  assert.equal(shown(late).players.length, 48);
  assert.equal(shown(late).near.lost, 3);
  pipe.close();
});
