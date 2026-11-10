import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { applySightEvent, createTimeline, createServerClock, createSightSession } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';

const unit = (id = 2, kd = 'mob') => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0,
  x: 0, y: 0, dir: 0, st: 0, spd: 100, opt: 0, lv: 7, nm: '波利', src: 'sight' });
const base = (extra = {}) => ({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0,
  ts: 1000, map: 'prontera', self: unit(1, 'pc'), why: 'OPEN', ...extra });
const attack = (extra = {}) => ({ e: 'act', at: 1000, s: 2, t: 1, amo: 432, dmo: 288,
  dmg: 37, dmg2: 0, div: 1, ty: 0, ...extra });
function populated() {
  const store = createEntityStore();
  store.base(base());
  applySightEvent(store, unit());
  return store;
}

test('in is idempotent, updates the same live entity and preserves optional name', () => {
  const store = populated(), first = store.get(2);
  applySightEvent(store, { ...unit(), x: 4 });
  const { nm: _nm, ...again } = unit();
  applySightEvent(store, { ...again, x: 8, lv: 9 });
  assert.equal(store.get(2), first);
  assert.equal(store.values(1000).length, 2);
  assert.equal(store.get(2).x, 8);
  assert.equal(store.get(2).nm, '波利');
  assert.equal(store.get(2).lv, 9);
});

for (const why of [0, 1, 2, 3, 4]) {
  test(`out ${why} follows RBL lifetime and releases lookup immediately`, () => {
    const store = populated();
    applySightEvent(store, { e: 'out', id: 2, why, at: 1100 });
    assert.equal(store.get(2), undefined);
    const end = why === 0 ? 2100 : why === 1 ? 6100 : 1100;
    assert.equal(store.values(1100).some(e => e.id === 2), why < 2);
    if (why < 2) assert.equal(store.values(end - 1).some(e => e.id === 2), true);
    assert.equal(store.values(end).some(e => e.id === 2), false);
  });
}

test('PC corpse remains, mob death waits for last hit plus 200 ms only while sync is future', () => {
  const store = populated();
  applySightEvent(store, attack({ s: 1, t: 2, div: 2, ty: 8 }));
  applySightEvent(store, { e: 'out', id: 2, why: 1, at: 1100 });
  assert.equal(store.values(1831).find(e => e.id === 2)?.action, 'idle');
  assert.equal(store.values(1832).find(e => e.id === 2)?.action, 'die');
  assert.equal(store.values(6831).some(e => e.id === 2), true);
  assert.equal(store.values(6832).some(e => e.id === 2), false);
  applySightEvent(store, { e: 'out', id: 1, why: 1, at: 2000 });
  assert.equal(store.values(90000).find(e => e.id === 1)?.action, 'die');
  const stale = populated();
  applySightEvent(stale, attack({ s: 1, t: 2 }));
  applySightEvent(stale, { e: 'out', id: 2, why: 1, at: 2000 });
  assert.equal(stale.values(2000).find(e => e.id === 2)?.action, 'die');
});

test('retiring an old GID never deletes its replacement or routes a late hit to it', () => {
  const store = populated();
  applySightEvent(store, attack({ s: 1, t: 2 }));
  applySightEvent(store, { e: 'out', id: 2, why: 1, at: 1100 });
  applySightEvent(store, { ...unit(), at: 1200, cls: 1113 });
  const replacement = store.get(2);
  assert.equal(store.values(1700).filter(e => e.id === 2).length, 2);
  assert.equal(replacement.deathAt, undefined);
  store.values(7000);
  assert.equal(store.get(2), replacement);
  assert.equal(store.get(2).cls, 1113);
});

test('mv uses t0 and spd, stop snaps, in.w starts moving and out freezes its position', () => {
  const store = populated();
  applySightEvent(store, { e: 'mv', id: 2, fx: 0, fy: 0, tx: 4, ty: 0, t0: 1000, at: 1000 });
  assert.equal(store.values(1200).find(e => e.id === 2).x, 2);
  assert.equal(store.values(900).find(e => e.id === 2).x, 0);
  assert.equal(store.values(1500).find(e => e.id === 2).x, 4);
  applySightEvent(store, { e: 'stop', id: 2, x: 1, y: 3, at: 1250 });
  assert.deepEqual([store.values(1300).find(e => e.id === 2).x, store.get(2).y], [1, 3]);
  applySightEvent(store, { ...unit(), w: { tx: 4, ty: 0, t0: 1000 } });
  applySightEvent(store, { e: 'out', id: 2, why: 0, at: 1200 });
  assert.equal(store.values(1500).find(e => e.id === 2).x, 2);
});

test('walking delay fast-forwards mobs by at most one cell, PCs by full elapsed path', () => {
  const s = populated();
  for (const id of [1, 2]) applySightEvent(s, { e: 'mv', id, at: 1300, t0: 1000, fx: 0, fy: 0, tx: 4, ty: 0 });
  assert.equal(s.values(1300).find(e => e.id === 2)?.x, 1);
  assert.equal(s.values(1300).find(e => e.id === 1)?.x, 3);
  applySightEvent(s, { e: 'mv', id: 2, at: 1300, t0: 1300, fx: 0, fy: 0, tx: 2, ty: 2 });
  assert.ok(Math.abs(s.values(1441.4).find(e => e.id === 2).x - 1) < 1e-10);
});

/** @type {Array<[Record<string, unknown>, (store: ReturnType<typeof createEntityStore>) => unknown, unknown]>} */
const stateCases = [
  [{ e: 'cast', s: 2, t: 1, x: 1, y: 2, sk: 28, ms: 600, el: 3 }, s => s.get(2).cast?.sk, 28],
  [{ e: 'cancel', id: 2 }, s => s.get(2).cast, null],
  [{ e: 'use', s: 1, t: 2, sk: 28, val: 500, ok: 1 }, s => s.get(2).use?.val, 500],
  [{ e: 'gnd', s: 2, sk: 18, lv: 3, x: 5, y: 6 }, s => s.get(2).gnd?.lv, 3],
  [{ e: 'unit', id: 2, x: 5, y: 6, kind: 126, src: 1 }, s => s.units.get(2)?.kind, 126],
  [{ e: 'unitdel', id: 2 }, s => s.units.has(2), false],
  [{ e: 'opt', id: 2, body: 1, health: 2, effect: 4 }, s => s.get(2).options, { body: 1, health: 2, effect: 4 }],
  [{ e: 'sc', id: 2, type: 5, on: 1, ms: 600 }, s => s.get(2).statuses.get(5)?.ms, 600],
  [{ e: 'sc', id: 2, type: 5, on: 0 }, s => s.get(2).statuses.has(5), false],
  [{ e: 'fx', id: 2, ef: 77 }, s => s.get(2).fx?.ef, 77],
  [{ e: 'emo', id: 2, emo: 3 }, s => s.get(2).emo?.emo, 3],
  [{ e: 'rec', kind: 5, amt: 42 }, s => s.recovery?.amt, 42],
  [{ e: 'hp', id: 2, hp: 3, mhp: 100 }, s => [s.get(2).hp, s.get(2).mhp], [3, 100]],
  [{ e: 'look', id: 2, look: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, s => s.get(2).look?.[11], 12],
];
for (const [event, read, expected] of stateCases) {
  test(`sight ${String(event.e)}${event.on === 0 ? ' off' : ''} saves authoritative state without inventing HP`, () => {
    const store = populated();
    applySightEvent(store, { e: 'cast', at: 1000, s: 2, t: 1, x: 0, y: 0, sk: 1, ms: 600, el: 0 });
    applySightEvent(store, { e: 'sc', at: 1000, id: 2, type: 5, on: 1 });
    applySightEvent(store, { e: 'unit', at: 1000, id: 2, kind: 1, x: 0, y: 0, src: 1 });
    applySightEvent(store, { at: 1100, ...event });
    assert.deepEqual(read(store), expected);
    assert.equal(store.get(2).cls, 1002, 'unit IDs are not actor IDs');
    if (event.e !== 'hp') assert.equal(store.get(2).hp, undefined);
  });
}

test('base clears actors, corpses, units, recovery and pending cues; end clears scene', () => {
  const timeline = createTimeline();
  timeline.ingest(base());
  timeline.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(), attack(), { e: 'unit', id: 7, at: 1000, kind: 1, x: 0, y: 0, src: 1 }] });
  timeline.advance(1300);
  timeline.ingest(base({ why: 'MAP', ts: 1100, map: 'geffen' }));
  assert.equal(timeline.view(1200).map, 'prontera');
  const view = timeline.view(1400);
  assert.equal(view.map, 'geffen');
  assert.deepEqual(view.entities.map(e => e.id), [1]);
  assert.equal(view.units.length, 0);
  assert.deepEqual(timeline.due(9000), []);
  timeline.ingest({ ...base(), k: 'end', ss: 1, ts: 9100, why: 'CLOSE' });
  assert.equal(timeline.view(9400).entities.length, 0);
});

test('act/skl schedule ordered motion and numbers from the existing combat planner, exactly once', () => {
  for (const event of [attack(), { ...attack(), e: 'skl', sk: 28, lv: 2 }]) {
    const timeline = createTimeline({ delayMs: 300 });
    timeline.ingest(base());
    timeline.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(), event] });
    assert.deepEqual(timeline.due(1299), []);
    assert.equal(timeline.due(1300)[0]?.kind, 'motion');
    assert.deepEqual(timeline.due(1731), []);
    assert.equal(timeline.due(1732).find(c => c.kind === 'hit')?.damage, 37);
    assert.deepEqual(timeline.due(2000), []);
  }
});

test('lane gates reject duplicates, gaps and old epochs until a new base; base is a pending-frame barrier', () => {
  const t = createTimeline({ delayMs: 0 });
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit()] }), false);
  assert.equal(t.ingest(base()), true);
  const ev = { ...base(), k: 'ev', ss: 1, ev: [unit()] };
  assert.equal(t.ingest(ev), true);
  assert.equal(t.ingest(ev), false);
  assert.equal(t.ingest({ ...ev, ss: 2, epoch: 'old' }), false);
  assert.equal(t.ingest({ ...ev, ss: 2 }), true, 'duplicate or foreign frame does not poison next sequence');
  assert.equal(t.ingest({ ...ev, ss: 4 }), false);
  assert.equal(t.ingest({ ...ev, ss: 3 }), false, 'gap waits for base');
  assert.equal(t.ingest(base({ epoch: 'b', ts: 1200 })), true);
  assert.deepEqual(t.view(1200).entities.map(e => e.id), [1]);
  t.reset();
  assert.equal(t.view(1200).entities.length, 0);
});

test('base resets retired objects, persistent status, ground units and recovery', () => {
  const s = populated();
  for (const [event] of stateCases) applySightEvent(s, { at: 1100, ...event });
  applySightEvent(s, { e: 'out', at: 1100, id: 2, why: 1 });
  s.base(base({ map: 'geffen' }));
  assert.deepEqual(s.values(1200).map(e => e.id), [1]);
  assert.equal(s.recovery, null);
  assert.equal(s.units.size, 0);
  assert.equal(s.get(1).statuses.size, 0);
});

test('delayed hit retains old target identity after GID reuse', () => {
  const t = createTimeline({ delayMs: 0 });
  t.ingest(base());
  t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(), attack({ s: 1, t: 2 }),
    { e: 'out', at: 1100, id: 2, why: 1 }, { ...unit(), at: 1200, cls: 1113 }] });
  t.due(1200);
  const fresh = t.store.get(2);
  const hit = t.due(1432).find(c => c.kind === 'hit');
  assert.ok(hit, 'last-hit number is emitted');
  assert.notEqual(hit.target, fresh);
  assert.equal(hit.target.cls, 1002);
});

test('reappearing PC replaces its permanent corpse; reused kind/class clears transient state', () => {
  const s = populated();
  applySightEvent(s, { e: 'out', id: 1, why: 1, at: 1100 });
  applySightEvent(s, { ...unit(1, 'pc'), at: 1200 });
  assert.equal(s.values(1300).filter(e => e.id === 1).length, 1);
  applySightEvent(s, { e: 'cast', s: 2, at: 1100, sk: 28, t: 1, x: 0, y: 0, ms: 600, el: 0 });
  applySightEvent(s, { ...unit(), cls: 1113, at: 1200 });
  assert.equal(s.get(2).cast, undefined);
});

test('use with an absent target never attaches a target effect to its visible caster', () => {
  const s = populated();
  applySightEvent(s, { e: 'use', at: 1100, s: 1, t: 777, sk: 28, val: 500, ok: 1 });
  assert.equal(s.get(1).use, undefined);
  applySightEvent(s, { e: 'use', at: 1100, s: 0, t: 2, sk: 28, val: 500, ok: 1 });
  assert.equal(s.get(2).use?.val, 500);
});

test('new epoch resets playback watermark as well as the clock', () => {
  const t = createTimeline({ delayMs: 0 });
  t.ingest(base({ ts: 10000 })); t.view(10000);
  t.ingest(base({ epoch: 'b', ts: 1000 }));
  t.ingest({ ...base(), epoch: 'b', k: 'ev', ss: 1, ev: [{ ...unit(), at: 2000 }] });
  assert.equal(t.view(1000).entities.length, 1);
  assert.equal(t.view(2000).entities.length, 2);
});

test('clock offset and 300 ms delay govern playback; queue exhaustion waits for a new base', () => {
  const t = createTimeline({ maxQueued: 2 });
  t.ingest(base(), 1500);
  assert.equal(t.view(1799).entities.length, 0);
  assert.equal(t.view(1800).entities.length, 1);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(2), unit(3), unit(4)] }, 1500), false);
  assert.equal(t.view(2000).entities.length, 0);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 2, ev: [unit()] }), false);
  assert.equal(t.ingest(base({ ts: 2000 }), 2500), true);
  assert.equal(t.view(2800).entities.length, 1);
});

test('expanded attack cues share the queue cap and expose loss while awaiting base', () => {
  const t = createTimeline({ delayMs: 0, maxQueued: 2 });
  t.ingest(base()); t.view(1000);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(), attack()] }), true);
  assert.deepEqual(t.due(1000), []);
  const view = t.view(1000);
  assert.equal(view.entities.length, 0);
  assert.equal(view.blocked, true);
  assert.ok(view.lost >= 3, 'expanded cues are counted, not silently truncated');
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 2, ev: [] }), false);
  assert.equal(t.ingest(base()), true);
  assert.equal(t.view(1000).blocked, false);
});

test('undrained ready cues count against the same queue cap', () => {
  const t = createTimeline({ delayMs: 0, maxQueued: 4 });
  t.ingest(base()); t.view(1000);
  t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(), attack()] });
  t.view(2000);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 2, ev: [unit(3), unit(4)] }), false);
  assert.equal(t.view(2000).blocked, true);
  assert.ok(t.view(2000).lost >= 5);
});

test('R1 base barrier precedes earlier capture times and ev preserves non-monotone at order', () => {
  const t = createTimeline({ delayMs: 0 });
  assert.equal(t.ingest(base({ ts: 1100 })), true);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ts: 1110,
    ev: [{ ...unit(), at: 1090 }, { e: 'hp', id: 2, hp: 7, mhp: 10, at: 1089 }] }), true);
  assert.deepEqual(t.view(1099).entities, [], 'base remains a presentation barrier');
  const view = t.view(1200);
  assert.deepEqual(view.entities.map(e => e.id), [1, 2]);
  assert.equal(view.entities.find(e => e.id === 2)?.hp, 7);
  const u = createTimeline({ delayMs: 0 });
  u.ingest(base()); u.view(1000);
  u.ingest({ ...base(), k: 'ev', ss: 1, ev: [{ ...unit(), at: 1050 },
    { e: 'hp', id: 2, hp: 7, mhp: 10, at: 1049 }] });
  assert.equal(u.view(1200).entities.find(e => e.id === 2)?.hp, 7);
});

test('R2 typed boundaries reject malformed rows for every event kind without throwing', () => {
  const valid = [unit(), attack(), { e: 'skl', at: 1000, s: 2, t: 1, amo: 432, dmo: 288, dmg: 37, div: 1, ty: 8, sk: 28, lv: 1 },
    { e: 'out', id: 2, why: 0, at: 1000 },
    { e: 'mv', id: 2, fx: 0, fy: 0, tx: 2, ty: 2, t0: 1000, at: 1000 },
    { e: 'stop', id: 2, x: 0, y: 0, at: 1000 },
    ...stateCases.map(([event]) => ({ ...event, at: 1000 }))];
  for (const event of valid) {
    for (const field of Object.keys(event).filter(k => !['nm', 'e', 'at'].includes(k) && !(event.e === 'sc' && k === 'ms'))) {
      const malformed = { ...event }; delete malformed[field];
      const s = populated(), t = createTimeline({ delayMs: 0 });
      // in's look/hp/mhp/name are optional, all fields used here are required.
      t.ingest(base()); t.view(1000);
      assert.doesNotThrow(() => applySightEvent(s, malformed));
      assert.equal(s.diagnostics.rejected, 1, `${event.e}.${field} direct rejection`);
      assert.doesNotThrow(() => assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [malformed] }), false));
      assert.equal(t.view(1200).blocked, true);
      assert.ok(t.view(1200).lost > 0);
    }
  }
  for (const event of [null, {}, { e: 'look', id: 1, at: 1100 },
    { e: 'look', id: 1, at: 1100, look: [1] }, { ...unit(), spd: NaN },
    { ...unit(), w: { tx: 1, ty: 1 } }, { ...attack(), div: 1.5 }]) {
    const s = populated(), t = createTimeline({ delayMs: 0 });
    t.ingest(base()); t.view(1000);
    assert.doesNotThrow(() => applySightEvent(s, event));
    assert.equal(s.diagnostics.rejected, 1);
    assert.doesNotThrow(() => assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [event] }), false));
    const view = t.view(1200);
    assert.equal(view.blocked, true); assert.ok(view.lost > 0);
    assert.equal(view.diagnostics.rejected, 1);
  }
  const t = createTimeline();
  assert.equal(t.ingest(base({ self: { id: 1 } })), false, 'base.self uses the same typed validation');
});

test('R3 div and shared cue budgets reject before expansion, including the public 100000-hit probe', () => {
  for (const div of [100000, 32768, 32767]) {
    const t = createTimeline({ delayMs: 0, maxQueued: 4 });
    t.ingest(base()); t.view(1000);
    assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit(),
      { ...attack({ div, ty: 8 }), e: 'skl', sk: 28, lv: 1 }] }), true);
    assert.doesNotThrow(() => assert.deepEqual(t.due(1200), []));
    const view = t.view(1200);
    assert.equal(view.blocked, true); assert.ok(view.lost > 0);
    assert.equal(view.diagnostics.lastReason, div > 32767 ? 'attack_div' : 'expansion_budget');
    const s = populated();
    assert.equal(applySightEvent(s, { ...attack({ div, ty: 8 }), e: 'skl', sk: 28, lv: 1 }).length, 0);
    assert.equal(s.diagnostics.rejected, 1, 'direct consumer also has a bounded planner');
    assert.equal(s.get(2).motion, undefined, 'no partial mutation before budget rejection');
  }
  const t = createTimeline({ delayMs: 0, maxQueued: Number.MAX_SAFE_INTEGER });
  t.ingest(base()); t.view(1000);
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: Array.from({ length: 4097 }, (_, i) => unit(i + 2)) }), false);
  assert.equal(t.view(1200).blocked, true, 'configuration cannot remove the hard ceiling');
});

test('R4 unknown typed events have observable rejection; unknown envelopes retain their old behavior', () => {
  const t = createTimeline({ delayMs: 0 }), s = populated();
  t.ingest(base()); t.view(1000);
  assert.equal(t.ingest({ ...base(), k: 'future', ss: 1 }), false);
  assert.equal(t.view(1200).blocked, false, 'unknown envelope does not poison the lane');
  assert.equal(t.ingest({ ...base(), k: 'ev', ss: 1, ev: [{ e: 'future_unknown', id: 1, at: 1100 }] }), false);
  assert.equal(t.view(1200).diagnostics.lastReason, 'unknown_event');
  assert.equal(t.view(1200).diagnostics.rejected, 1);
  assert.ok(t.view(1200).lost > 0);
  assert.doesNotThrow(() => applySightEvent(s, { e: 'future_unknown', id: 1, at: 1100 }));
  assert.equal(s.diagnostics.lastReason, 'unknown_event');
  assert.equal(s.diagnostics.rejected, 1);
  assert.equal(t.ingest(base()), true);
  assert.equal(t.view(1200).blocked, false);
});

test('server clock preserves minimum-offset calibration and bounded recent window', () => {
  const clock = createServerClock();
  clock.observe(1000, 1100); clock.observe(2000, 2050); clock.observe(3000, 3200);
  assert.equal(clock.offset(), 50);
  assert.equal(clock.toLocal(4000), 4050);
  clock.observe(40000, 40200);
  assert.equal(clock.offset(), 200);
  clock.reset();
  assert.equal(clock.offset(), null);
});

// R4 / M51: Web trusts only Native's pushed eye state (Native #264 notify `eye`:{on}, receipt values.eye.on).
test('R4 eye is shown only from pushed state; rejected or failed odin_eye never opens it', () => {
  const changes = [], s = createSightSession({ timeline: createTimeline({ delayMs: 0 }), onChange: on => changes.push(on) });
  assert.equal(s.isOpen(), false);
  assert.equal(s.ingest(base(), 1000), false, 'closed eye ignores sight frames');
  for (const receipt of [{ action: 'odin_eye', status: 'REJECTED', reasonCode: 'ODIN_EYE_NOT_RESIDENT' },
    { action: 'odin_eye', status: 'FAILED' }, { action: 'odin_eye', status: 'CANCELLED' }, { action: 'odin_eye' }]) {
    assert.equal(s.applyResult(receipt), false);
  }
  assert.equal(s.diagnostics().result.rejected, 4);
  assert.equal(s.diagnostics().result.lastReason, 'unknown');
  assert.equal(s.applyResult({ action: 'odin_eye', status: 'CONFIRMED', eye: { on: true }, values: { eye: { on: true } } }), false,
    'a receipt is not the display source');
  assert.equal(s.diagnostics().result.rejected, 4, 'a CONFIRMED odin_eye result is not counted as rejected');
  assert.equal(s.applyState({ eye: null }), false);
  assert.equal(s.applyState({ eye: { on: 'true' } }), false);
  assert.equal(s.applyState({ hp: 1 }), false, 'delta without eye is unchanged');
  assert.equal(s.view(1000).open, false);
  assert.equal(s.applyState({ eye: { on: true } }), true);
  assert.equal(s.ingest(base(), 1000), true);
  assert.equal(s.view(1000).open, true);
  assert.equal(s.applyResult({ action: 'odin_eye', status: 'REJECTED' }), true, 'a rejected request leaves Native truth in place');
  assert.deepEqual(changes, [true]);
});

test('R4 closing the eye stops consuming and releases the lane with zero per-frame work', () => {
  const inner = createTimeline({ delayMs: 0 }), calls = { ingest: 0, view: 0, due: 0 };
  const timeline = { ...inner, ingest: (...a) => (calls.ingest++, inner.ingest(...a)),
    view: (...a) => (calls.view++, inner.view(...a)), due: (...a) => (calls.due++, inner.due(...a)) };
  const s = createSightSession({ timeline });
  s.applyState({ eye: { on: true } });
  assert.equal(s.ingest(base(), 1000), true);
  assert.equal(s.ingest({ ...base(), k: 'ev', ss: 1, ev: [unit()] }, 1001), true);
  assert.equal(s.view(1100).entities.length, 2);
  assert.equal(s.applyState({ eye: { on: false } }), false);
  assert.equal(inner.store.values(1100).length, 0, 'entities released');
  assert.equal(inner.store.map, null);
  const before = { ...calls };
  for (let i = 0; i < 100; i++) { s.view(2000 + i); s.due(2000 + i); s.ingest({ ...base(), k: 'ev', ss: 2 + i, ev: [unit()] }, 2000 + i); }
  assert.deepEqual(calls, before, 'no timeline work after close');
  assert.equal(s.view(3000).open, false);
  assert.equal(s.diagnostics().ignored, 100);
  s.applyState({ eye: { on: true } });
  s.destroy();
  assert.equal(s.isOpen(), false);
  assert.equal(s.applyState({ eye: { on: true } }), false, 'destroyed session stays shut');
  assert.equal(inner.store.values(1100).length, 0);
});

// Native #264 (526fb39c3) clif_sight.inc shapes: envelope carries `lost`, base.self may be walking (`w`),
// `in` has no hp/nm before PACKETVER gates, sc.ms is absent on 0x196, rec has no id.
test('R4 Native #264 wire shapes are accepted without translation', () => {
  const t = createSightSession({ timeline: createTimeline({ delayMs: 0 }) });
  t.applyState({ eye: { on: true } });
  const look = [4001, 1, 0, 0, 0, 0, 0, 3, 0, 0, 1, 0];
  const self = { id: 1, kd: 'pc', cls: 4001, x: 10, y: 10, dir: 0, st: 0, spd: 150, opt: 0, lv: 98, look, src: 'sight',
    w: { tx: 14, ty: 10, t0: 990 }, at: 1000 };
  assert.equal(t.ingest({ v: 1, t: 'sight', cid: 17, aid: 23, epoch: 'e', k: 'base', ss: 0, ts: 1000, lost: 3, why: 'OPEN', map: 'prontera', self }, 1000), true);
  const ev = [
    { e: 'in', id: 2, kd: 'mob', cls: 1002, x: 3, y: 3, dir: 0, st: 0, spd: 200, opt: 0, lv: 1, look, src: 'spawn', at: 1001 },
    { e: 'sc', id: 2, type: 77, on: 1, at: 1001 }, { e: 'sc', id: 2, type: 77, on: 0, at: 1002 },
    { e: 'cast', s: 1, t: 2, x: 3, y: 3, sk: 28, ms: 500, el: 0, at: 1002 }, { e: 'cancel', id: 1, at: 1003 },
    { e: 'rec', kind: 5, amt: 40, at: 1003 }, { e: 'unit', id: 90, x: 3, y: 3, kind: 129, src: 1, at: 1003 },
    { e: 'unitdel', id: 90, at: 1004 }, { e: 'out', id: 2, why: 1, at: 1005 },
  ];
  assert.equal(t.ingest({ v: 1, t: 'sight', cid: 17, aid: 23, epoch: 'e', k: 'ev', ss: 1, ts: 1006, lost: 3, ev }, 1006), true);
  const v = t.view(1100);
  assert.equal(v.diagnostics.rejected, 0);
  assert.equal(v.nativeLost, 3);
  const self1 = v.entities.find(e => e.id === 1);
  assert.ok(self1, 'self entity from base is present');
  assert.equal(self1.lv, 98);
  assert.ok(v.recovery, 'rec event is stored');
  assert.equal(v.recovery.amt, 40);
});

test('R5 nativeLost resets when the Native epoch changes within one open eye', () => {
  const t = createSightSession({ timeline: createTimeline({ delayMs: 0 }) });
  t.applyState({ eye: { on: true } });
  const look = [4001, 1, 0, 0, 0, 0, 0, 3, 0, 0, 1, 0];
  const base = (epoch, lost) => ({ v: 1, t: 'sight', cid: 17, aid: 23, epoch, k: 'base', ss: 0, ts: 1000, lost, why: 'OPEN', map: 'prontera',
    self: { id: 1, kd: 'pc', cls: 4001, x: 10, y: 10, dir: 0, st: 0, spd: 150, opt: 0, lv: 98, look, src: 'sight', at: 1000 } });
  assert.equal(t.ingest(base('e1', 9), 1000), true);
  assert.equal(t.view(1100).nativeLost, 9);
  assert.equal(t.ingest({ v: 1, t: 'sight', cid: 17, aid: 23, epoch: 'e1', k: 'ev', ss: 1, ts: 1001, lost: 4, ev: [] }, 1001), true);
  assert.equal(t.view(1100).nativeLost, 9, 'same epoch keeps the high-water mark');
  assert.equal(t.ingest(base('e2', 2), 2000), true);
  assert.equal(t.view(2100).nativeLost, 2, 'new epoch must not inherit the old high-water mark');
});

// N5 (G8L-211 odin-n45-web): Native mv carries spd (clif_sight.inc:255, the original unit_walking packet's speed). Legacy writes it on every
// walking packet (Renderer/Entity/Entity.js:338-339 `this.walk.speed = unit.speed`), before MoveData walks (PACKETVER 20211103: 0x9fd
// NOTIFY_MOVEENTRY11, PacketStructure.js:12753 speed before :12779 MoveData; Entity.js:371-390). Expected positions: cells x speed
// (EntityWalk.js:26 diagonal 1.414), literals below.
const at = (store, id, t) => store.values(t).find(e => e.id === id) ?? {}; // a missing entity fails an assertion, not a TypeError
const mv = (extra = {}) => ({ e: 'mv', id: 2, fx: 0, fy: 0, tx: 4, ty: 0, t0: 1000, at: 1000, ...extra });

test('N5 mv.spd: a mv moves at its own speed, every later mv writes it again, and one without spd keeps the last one', () => {
  const store = populated();
  applySightEvent(store, mv({ spd: 200 }));
  assert.equal(store.get(2).spd, 200);
  assert.equal(at(store, 2, 1200).x, 1, '200 ms a cell, not in.spd 100');
  assert.equal(at(store, 2, 1400).x, 2);
  assert.deepEqual([at(store, 2, 1799).walking, at(store, 2, 1800).walking, at(store, 2, 1800).x], [true, false, 4]);
  applySightEvent(store, mv({ t0: 2000, at: 2000 }));
  assert.equal(store.get(2).spd, 200, 'older Native / own PLAYERMOVE: no spd, the old speed');
  assert.equal(at(store, 2, 2200).x, 1);
  applySightEvent(store, mv({ t0: 3000, at: 3000, spd: 50 }));
  assert.equal(at(store, 2, 3100).x, 2);
  applySightEvent(store, mv({ t0: 4000, at: 4000, tx: 2, ty: 2, spd: 200 }));
  assert.ok(Math.abs(at(store, 2, 4282.8).x - 1) < 1e-9, 'diagonal: (2 + 2 x 0.414) x 200 = 565.6 ms');
  assert.equal(store.diagnostics.rejected, 0);
});

test('N5 mv.spd through the real sight session: the wire mv changes the speed the scene is drawn at', () => {
  const t = createSightSession({ timeline: createTimeline({ delayMs: 0 }) });
  t.applyState({ eye: { on: true } });
  assert.equal(t.ingest(base(), 1000), true);
  const ev = [unit(), { e: 'mv', id: 2, fx: 0, fy: 0, tx: 4, ty: 0, t0: 1000, at: 1000, spd: 400 }];
  assert.equal(t.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'ev', ss: 1, ts: 1000, ev }, 1000), true);
  const v = t.view(1800);
  assert.equal(v.diagnostics.rejected, 0);
  assert.equal(v.entities.find(e => e.id === 2)?.x, 2, '800 ms at 400 ms a cell');
});

for (const spd of [0, -1, 1.5, NaN, Infinity, -Infinity, '200', null, true, 2 ** 53, {}, undefined]) {
  test(`N5 mv.spd ${typeof spd === 'object' && spd !== null ? '{}' : String(spd)} is not a speed: the mv still walks, at the old speed (N5-a, stricter than in)`, () => {
    const store = populated();
    applySightEvent(store, mv({ spd }));
    assert.equal(store.diagnostics.rejected, 0, 'the mv itself is kept');
    assert.equal(store.get(2).spd, 100);
    assert.equal(at(store, 2, 1200).x, 2);
  });
}

test('N5 mv.spd 1, the smallest positive integer, is a speed: 1 ms a cell (the boundary of N5-a)', () => {
  const store = populated();
  applySightEvent(store, mv({ spd: 1 }));
  assert.equal(store.get(2).spd, 1);
  assert.deepEqual([at(store, 2, 1002).x, at(store, 2, 1002).walking, at(store, 2, 1004).walking], [2, true, false]);
});

test('a mv moves the stored cell to the mv start whatever the entity was drawn at (walk(): entity.x / y = fx / fy)', () => {
  const store = populated();
  applySightEvent(store, mv({ fx: 3, fy: 5, tx: 6, ty: 5, spd: 200 }));
  assert.deepEqual([store.get(2).x, store.get(2).y], [3, 5]);
  applySightEvent(store, { e: 'stop', id: 2, x: 9, y: 9, at: 1100 });
  applySightEvent(store, mv({ fx: 1, fy: 2, tx: 1, ty: 2, t0: 1200, at: 1200 }));
  assert.deepEqual([store.get(2).x, store.get(2).y], [1, 2], 'no spd: same write');
});

test('N5 mv.spd mid-walk: the distance so far is at the old speed, the new route and the one-cell catch-up at the new one (EntityWalk.js:247,251-253)', () => {
  const store = populated();
  applySightEvent(store, mv());
  applySightEvent(store, mv({ fx: 2, tx: 6, t0: 1200, at: 1200, spd: 400 }));
  assert.equal(at(store, 2, 1200).walked, 2, '200 ms at 100 ms a cell');
  assert.deepEqual([at(store, 2, 1600).x, at(store, 2, 1600).walked], [3, 3]);
  const late = populated();
  applySightEvent(late, mv({ at: 1300, spd: 200 }));
  assert.equal(at(late, 2, 1300).x, 1, 'a mob catches up one new cell: start max(1000, 1300 - 200)');
});

// N5 hot path measured (review F2; 11/06 ruling M52 / M53): bytes store.apply allocates per mv, and keeps after gc, each case in its own child
// (--expose-gc and a young space no window fills, so no scavenge runs inside it; one case's JIT feedback cannot reach another). The child is
// given this process's --import preloads, so it runs the very code under test. Events are built before the window: only the store counts.
// R2: the child is not a test file, so it does not get NODE_TEST_CONTEXT: under node --test (notify, CI) that is child-v8, and with the
// inherited --import resource-deadline.mjs (which imports node:test) the child would answer in the runner's v8 protocol, not our JSON.
const ALLOC_CHILD = `import v8 from 'node:v8';
const [url, kind, count] = process.argv.slice(1);
const { createEntityStore } = await import(url);
const N = 20000, store = createEntityStore(), id = i => 2 + (i % +count);
for (let n = 2; n < 2 + +count; n++) store.apply({ e: 'in', at: 1, id: n, kd: 'mob', cls: 1002, x: 5, y: 5, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' });
const events = Array.from({ length: N }, (_, i) => (kind === 'stop' ? { e: 'stop', at: 1000 + i, id: id(i), x: i % 7, y: 3 }
  : { e: 'mv', at: 1000 + i, id: id(i), fx: i % 7, fy: 3, tx: (i + 3) % 7, ty: 4, t0: 1000 + i, ...(kind === 'spd' ? { spd: 200 + (i % 3) } : {}) }));
const run = () => { for (const event of events) store.apply(event); };
const used = () => v8.getHeapStatistics().used_heap_size;
run(); run(); gc(); gc();
const a = used(); run(); const b = used(); gc(); gc(); const c = used();
console.log(JSON.stringify({ allocated: (b - a) / N, retained: (c - a) / N }));`;
// What one walk costs (mv minus stop: the same validate / lookup / dispatch around it) at main 2ae620073, before N5, Node 24 (review F2 log:
// 385.3 - 169.2). The bound is that plus less than the smallest extra object: any object more per mv fails. A Node / V8 upgrade that
// changes object layout moves it; re-measure with the stop / none cases of this test on main and update the literal.
const WALK_BYTES = 216, ONE_OBJECT = 24;

test('N5 mv hot path, measured: a mv with spd allocates what one without allocates, the same with 1 or 100 entities, and keeps nothing', { timeout: 120000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  // Both spellings: under --test a preload is one --import=X argument, run directly it is --import, X (as odin-fx-hook-legacy-cases.mjs:784).
  const preloads = process.execArgv.flatMap((arg, at, all) => (arg === '--import' ? [arg, all[at + 1]] : arg.startsWith('--import=') ? [arg] : []));
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const url = new URL('../ops/ro-stack/dashboard/odin-entities.js', import.meta.url).href;
  const measure = (kind, count) => JSON.parse(execFileSync(process.execPath, ['--expose-gc', '--min-semi-space-size=64', '--max-semi-space-size=64',
    '--max-old-space-size=512', ...preloads, '--input-type=module', '-e', ALLOC_CHILD, url, kind, String(count)], { encoding: 'utf8', timeout: 60000, env }).trim().split('\n').at(-1));
  const spd = measure('spd', 100), none = measure('none', 100), one = measure('spd', 1), stop = measure('stop', 100);
  const detail = JSON.stringify({ spd, none, one, stop });
  assert.ok(Math.abs(spd.allocated - none.allocated) < 1, `spd costs nothing more than no spd: ${detail}`);
  assert.ok(Math.abs(spd.allocated - one.allocated) < 1, `O(1): 100 entities cost what 1 costs: ${detail}`);
  for (const [name, m] of Object.entries({ spd, none, one })) assert.ok(Math.abs(m.retained) < 1, `${name} keeps nothing after gc: ${detail}`);
  assert.ok(spd.allocated - stop.allocated < WALK_BYTES + ONE_OBJECT, `one walk record, nothing more: ${detail}`);
});

test('N5 mv hot path: no new property on the entity, the walk record keeps its shape, one read of spd, no DOM read', () => {
  const reads = new Map();
  const counted = event => new Proxy(event, { get(target, key, receiver) { reads.set(key, (reads.get(key) ?? 0) + 1); return Reflect.get(target, key, receiver); } });
  let dom = 0;
  const trap = new Proxy({}, { get() { dom++; return undefined; }, has() { dom++; return false; } });
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = trap; globalThis.window = trap;
  try {
    const objects = entity => new Set(Object.values(entity).filter(value => value !== null && typeof value === 'object'));
    const run = (count, spd) => {
      const store = populated();
      for (let id = 3; id < 3 + count; id++) applySightEvent(store, unit(id));
      applySightEvent(store, mv({ t0: 900, at: 900 })); // the first walk adds headDir whatever spd says (walk(), before N5)
      const entity = store.get(2), keys = Object.keys(entity).join(), old = objects(entity);
      reads.clear();
      store.apply(counted(mv(spd === undefined ? {} : { spd })));
      const fresh = [...objects(entity)].filter(value => !old.has(value));
      return { spdReads: reads.get('spd') ?? 0, keys: Object.keys(entity).join() === keys, fresh: fresh.length, spd: typeof entity.spd,
        walk: Object.entries(entity.walk).map(([key, value]) => `${key}:${typeof value}`).join() };
    };
    const walk = 'fx:number,fy:number,tx:number,ty:number,t0:number,walked:number';
    for (const count of [0, 100]) {
      assert.deepEqual(run(count, 200), { spdReads: 1, keys: true, fresh: 1, spd: 'number', walk }, `${count} other entities`);
      assert.deepEqual(run(count, undefined), { spdReads: 1, keys: true, fresh: 1, spd: 'number', walk }, 'the walk record is the only object, with or without spd');
    }
    assert.equal(dom, 0);
  } finally { Object.assign(globalThis, saved); }
});

test('a mv after the last walk ended starts its distance over; one taken mid-walk keeps it (RBL EntityWalk.js:251-253, walk.dist)', () => {
  const store = populated();
  applySightEvent(store, mv());
  applySightEvent(store, mv({ fx: 4, tx: 6, t0: 1500, at: 1500 }));
  assert.equal(at(store, 2, 1500).walked, 0, 'the first walk was over at 1400');
  applySightEvent(store, mv({ fx: 5, tx: 8, t0: 1600, at: 1600 }));
  assert.equal(at(store, 2, 1600).walked, 1, 'mid-walk: one cell so far');
});

test('every entity event for an id that is not in the scene is ignored without touching anyone (EntityManager.get fails)', () => {
  const kinds = [
    { e: 'mv', id: 99, fx: 0, fy: 0, tx: 4, ty: 0, t0: 1000, spd: 50 }, { e: 'stop', id: 99, x: 1, y: 1 }, { e: 'out', id: 99, why: 1 },
    { e: 'hp', id: 99, hp: 1, mhp: 2 }, { e: 'look', id: 99, look: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, { e: 'cast', s: 99, t: 2, x: 0, y: 0, sk: 1, ms: 1, el: 0 },
    { e: 'cancel', id: 99 }, { e: 'use', s: 99, t: 98, sk: 28, val: 1, ok: 1 }, { e: 'gnd', s: 99, sk: 1, lv: 1, x: 0, y: 0 },
    { e: 'opt', id: 99, body: 1, health: 1, effect: 1 }, { e: 'sc', id: 99, type: 5, on: 1 }, { e: 'fx', id: 99, ef: 1 }, { e: 'emo', id: 99, emo: 1 }];
  const scene = store => JSON.stringify(store.values(1000), (key, value) => (value instanceof Map ? [...value] : key === 'identity' ? undefined : value));
  for (const event of kinds) {
    const store = populated();
    const before = scene(store);
    assert.doesNotThrow(() => assert.deepEqual(store.apply({ at: 1000, ...event }), []), event.e);
    assert.equal(scene(store), before, event.e);
    assert.equal(store.diagnostics.rejected, 0, event.e);
  }
});
