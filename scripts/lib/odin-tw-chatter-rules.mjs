// G8L-211 TW NPC chatter (user 12/06 R4: RO's own emotions on the TalesWeaver NPCs, local, random, rare, at most 2-3 on the screen, only on TW heads):
// the rules as public-entry scenarios over a module (ops/ro-stack/dashboard/odin-tw-chatter.mjs, or a mutant of it: test-g211-odin-tw-chatter-mutations.mjs).
// Each drives createTwChatter with stand-ins of Legacy's entities on a made-up clock (no wall clock). Expected numbers are the work order's
// (R3: every 8-25 s, groups take turns; R4: at most 3, only TW heads) and Legacy's (Emotions.js ids, EntityAction.js:134 tick), not read from the module.
import assert from 'node:assert/strict';
import { createRblFeed } from '../../ops/ro-stack/dashboard/odin-rbl-feed.mjs';
import MemoryManager from '../../ops/ro-stack/dashboard/vendor/rbl/Core/MemoryManager.js'; // Legacy's own (verbatim upstream), for freeLook

const TALK = [0, 1, 2, 5, 9, 15, 18, 20, 29, 33], ALONE = [2, 9, 20, 5];
const HERO = [100, 100, 0];
const tw = (GID, x = 100, y = 100, job = 19000) => ({ GID, job, position: [x, y, 0], animation: { tick: 1_000_000 } });

// Runs the chatter from `from` to `to` (ms, every 50 ms) over `list` (a function of the tick, or an array); returns [tick, event] per emotion.
function run(mod, list, { to = 60000, r = 0, from = 0, hero = HERO, released = [], keep, held = null, step = 50, chatterOut = null } = {}) {
  const out = [];
  let now = from, entities = [];
  const chatter = mod.createTwChatter({
    each: cb => entities.forEach(cb), hero: () => (hero ? { position: hero } : null), emit: event => out.push([now, event]),
    release: job => released.push([now, job]), hold: (job, on) => { if (held) { if (on) { assert.ok(!held.has(job), 'held once'); held.add(job); } else { assert.ok(held.has(job), 'let go only when held'); held.delete(job); } } },
    ...(keep === undefined ? {} : { keep }),
    rand: typeof r === 'function' ? r : () => r,
  });
  if (chatterOut) chatterOut.chatter = chatter;
  for (; now <= to; now += step) {
    entities = typeof list === 'function' ? list(now) : list;
    const back = chatter.frame(now);
    if (back !== null) assert.deepEqual(back, out.at(-1)[1], 'frame returns the event it emitted');
  }
  return out;
}

let keepClock = 0;
export const RULES = [
  ['only TW class ids (19000-19998) ever show an emotion', mod => {
    const all = [tw(1, 100, 100, 18999), tw(2, 100, 100, 19999), tw(3, 100, 100, 1002), { ...tw(4), job: '19000' }, tw(5, 100, 100, 19000), tw(6, 100, 100, 19998)];
    const ids = new Set(run(mod, all, { to: 120000, r: 0.3 }).map(([, e]) => e.id));
    assert.deepEqual([...ids].sort((a, b) => a - b), [5, 6]);
  }],
  ['the first emotion is 8-25 s after an NPC is first seen', mod => {
    assert.equal(run(mod, [tw(1)], { r: 0 })[0][0], 8000);
    const late = run(mod, [tw(1)], { r: 0.999 })[0][0];
    assert.ok(late >= 24983 && late <= 25000 + 250, `first at ${late}`);
  }],
  ['an NPC shows its next emotion 8-25 s after its last', mod => {
    const ticks = run(mod, [tw(1)], { r: 0, to: 40000 }).map(([t]) => t);
    assert.deepEqual(ticks, [8000, 16000, 24000, 32000, 40000]);
  }],
  ['at most 3 emotions up at a time (each 3 s), starts at least 600 ms apart', mod => {
    const crowd = Array.from({ length: 10 }, (_, i) => tw(i + 1, 90 + i * 5, 100)); // apart: nobody answers
    const ticks = run(mod, crowd, { r: 0, to: 11000 }).map(([t]) => t);
    assert.deepEqual(ticks, [8000, 8750, 9500, 11000]);
  }],
  ['only the NPCs within 10 cells of the hero, and none without a hero', mod => {
    const ids = new Set(run(mod, [tw(1, 110, 90), tw(2, 111, 100), tw(3, 100, 89)], { r: 0, to: 30000 }).map(([, e]) => e.id));
    assert.deepEqual([...ids], [1]);
    assert.deepEqual(run(mod, [tw(1)], { r: 0, hero: null, to: 30000 }), []);
  }],
  ['alone: a calm emotion; in a group: a talk emotion, and a neighbour answers within 3-6 s', mod => {
    assert.equal(run(mod, [tw(1)], { r: 0, to: 9000 })[0][1].emo, ALONE[0]);
    assert.equal(run(mod, [tw(1)], { r: 0.999, to: 26000 })[0][1].emo, ALONE[3]);
    // 1 is seen at 0 (due 8000, then 16000); 2, four cells away, comes at 14000 (due 22000) and answers 1's 16000 at 19000.
    const pair = now => (now < 14000 ? [tw(1)] : [tw(1), tw(2, 104, 96)]);
    const out = run(mod, pair, { r: 0, to: 21000 });
    assert.deepEqual(out.map(([t, e]) => [t, e.id, e.emo]), [[8000, 1, ALONE[0]], [16000, 1, TALK[0]], [19000, 2, TALK[0]]]);
    assert.equal(run(mod, now => (now < 14000 ? [tw(1)] : [tw(1), tw(2, 105, 96)]), { r: 0, to: 21000 }).length, 2, 'five cells away is not a group');
    assert.equal(run(mod, [tw(1), tw(2, 104, 96)], { r: 0.999, to: 26000 })[0][1].emo, TALK[9]);
  }],
  ['the event is a sight emo that the feed hands to Legacy\'s EMOTION as GID / type', mod => {
    const got = [];
    const hooks = new Map([['EMOTION', pkt => got.push(pkt)]]);
    const feed = createRblFeed({ hooks, PACKET: { ZC: { EMOTION: 'EMOTION' } } });
    const [[, event]] = run(mod, [tw(7)], { r: 0, to: 8000 });
    assert.deepEqual(event, { e: 'emo', id: 7, emo: ALONE[0] });
    assert.equal(feed.feed(event), true);
    assert.deepEqual(got, [{ GID: 7, type: ALONE[0] }]);
  }],
  ['the idle loop of each NPC starts at its own frame: animation.tick moves back 0-30 s once, at first sight', mod => {
    const a = tw(1), b = tw(2), c = { ...tw(3), animation: undefined };
    let n = 0;
    run(mod, [a, b, c], { r: () => [0, 0.5, 0, 0.25, 0, 0.75][n++] ?? 0, to: 2000 });
    assert.equal(a.animation.tick, 1_000_000 - 15000);
    assert.equal(b.animation.tick, 1_000_000 - 7500);
  }],
  ['an NPC that leaves sight and comes back waits anew', mod => {
    const list = now => (now >= 5000 && now < 6000 ? [] : [tw(1)]);
    assert.equal(run(mod, list, { r: 0, to: 20000 })[0][0], 14000);
  }],
  ['the entities are looked at every 250 ms, not every frame', mod => {
    const list = now => (now < 100 ? [] : [tw(1)]);
    assert.equal(run(mod, list, { r: 0, to: 9000 })[0][0], 8250);
  }],
  // R6 (user 12/08): stand + one feature action (ACT 1), played once on the emotion's beat; Legacy's animation.next goes back to standing (ACT 0).
  ['the NPC whose turn it is plays its feature action once (ACT 1), then the Legacy next puts it back to standing (ACT 0)', mod => {
    const calls = new Map();
    const npc = (GID, x) => ({ ...tw(GID, x), setAction(option) { calls.set(GID, [...(calls.get(GID) ?? []), option]); } });
    const out = run(mod, [npc(1, 100), npc(2, 108)], { r: 0, to: 9000 });
    assert.deepEqual(out.map(([, e]) => e.id), [1, 2]);
    for (const gid of [1, 2]) assert.deepEqual(calls.get(gid), [{ action: 1, frame: 0, repeat: false, play: true, next: { action: 0, frame: 0, repeat: true, play: true } }]);
    const quiet = npc(3, 100);
    run(mod, [quiet], { r: 0, to: 7999 });
    assert.equal(calls.get(3), undefined, 'no feature before its turn');
  }],
  ['a TW look is released once no entity in the Legacy list wears it, and only then', mod => {
    const released = [];
    const list = now => (now < 1000 ? [tw(1, 100, 100, 19001), tw(2, 100, 100, 19001), tw(3, 100, 100, 19002), tw(4, 100, 100, 1002)]
      : now < 2000 ? [tw(2, 100, 100, 19001)] : []);
    run(mod, list, { r: 0, to: 3000, released, keep: 0 });
    assert.deepEqual(released, [[1000, 19002], [2000, 19001]]);
  }],
  // R41 R2i (中控 12/16): a look out of sight waits decoded (held from Legacy's 30 s clean) and is freed only past TW_KEEP, least recently worn first.
  // A walk of N laps past L looks, one look in sight at a time: loads = the times a look is worn while not in memory (first sight, or after its release).
  ['R41 R2i: laps along a route of looks within TW_KEEP: from the second lap on no look is loaded again; past TW_KEEP at most TW_KEEP wait, the oldest freed', mod => {
    assert.equal(mod.TW_KEEP, 24, 'TW_KEEP is 24 (中控 12/16)');
    const lap = (L, laps) => {
      const released = [], held = new Set(), inMem = new Set(); let loads = 0, seen = 0, worn = null;
      const list = now => { while (seen < released.length) inMem.delete(released[seen++][1]); const k = Math.floor(now / 1000); if (k >= L * laps) return []; const job = 19000 + (k % L); if (job !== worn) { worn = job; if (!inMem.has(job)) { loads++; inMem.add(job); } } return [tw(k + 1, 100, 100, job)]; };
      run(mod, list, { r: 0.99, to: L * laps * 1000 + 500, released, held, step: 250 });
      while (seen < released.length) inMem.delete(released[seen++][1]);
      return { loads, released, held, waiting: held.size, inMem: inMem.size };
    };
    const small = lap(6, 4);
    assert.equal(small.loads, 6, 'six looks, four laps: each loaded once');
    assert.deepEqual(small.released, [], 'none freed while within TW_KEEP');
    assert.equal(small.waiting, 6, 'all six wait, held from Legacy\'s clean');
    const big = lap(30, 2);
    assert.equal(big.waiting, 24, 'past TW_KEEP: 24 wait');
    assert.ok(big.inMem <= 24, 'in memory at the end: at most TW_KEEP');
    assert.deepEqual(big.released.slice(0, 2).map(([, job]) => job), [19000, 19001], 'the least recently worn freed first');
    assert.equal(big.loads, 60, '30 looks > TW_KEEP on one lap: each lap loads them again (the cap holds)');
  }],
  ['R41 R2i: a look worn again stops waiting; flush (a new map) frees all that wait', mod => {
    const released = [], held = new Set(), box = {};
    const list = now => (now < 1000 ? [tw(1, 100, 100, 19001), tw(2, 100, 100, 19002)] : now < 2000 ? [] : now < 3000 ? [tw(3, 100, 100, 19001)] : []);
    run(mod, list, { r: 0.99, to: 3500, released, held, chatterOut: box });
    assert.deepEqual(released, [], 'nothing freed under TW_KEEP');
    assert.deepEqual([...held].sort(), [19001, 19002], 'both wait again at the end');
    assert.deepEqual(box.chatter.unworn(), [19002, 19001], '19001 worn again went to the back');
    box.chatter.flush();
    assert.deepEqual(released.map(([, job]) => job), [19002, 19001], 'flush frees all, oldest first');
    assert.equal(held.size, 0, 'and lets go of them');
    assert.deepEqual(box.chatter.unworn(), [], 'none wait after flush');
  }],
  // freeLook (R7): the release above, through Legacy's real MemoryManager. A stand-in GL counts gl.isTexture, the synchronous GPU query that
  // MemoryManager.remove asks per frame (Core/MemoryManager.js:228, :233) and that cost up to 1.4 s a TW look (g211-tw-extract R7 profile).
  ['freeLook frees every texture of a TW look once, never asks gl.isTexture, and drops both entries', mod => {
    const calls = { isTexture: 0, deleted: [] };
    const gl = { isTexture: () => { calls.isTexture++; return true; }, deleteTexture: t => calls.deleted.push(t) };
    const tag = `rule-${Math.random()}`, spr = `${tag}.spr`, act = `${tag}.act`, pending = `${tag}-pending.spr`;
    const frames = [{ texture: 'f0' }, { texture: 'f1' }, { texture: null }, { texture: 'f3' }];
    MemoryManager.set(spr, { frames, texture: 'pal' });
    MemoryManager.set(act, { actions: [] });
    MemoryManager.get(pending); // still downloading: a slot, no data
    mod.freeLook(gl, [spr, act, pending, `${tag}-never.spr`], MemoryManager);
    assert.deepEqual(calls.deleted.toSorted((a, b) => a.localeCompare(b)), ['f0', 'f1', 'f3', 'pal'], 'each frame texture and the palette, once');
    assert.equal(calls.isTexture, 0, 'no synchronous GPU query');
    assert.deepEqual([spr, act, pending, `${tag}-never.spr`].map(MemoryManager.exist), [false, false, false, false], 'entries gone, none made');
    assert.deepEqual(frames.map(f => f.texture), [null, null, null, null], 'a frame still held elsewhere points at no deleted texture');
  }],
  // web-perf-bisect r3: every file Legacy frees (the stage puts removeWithoutQuery in MemoryManager.remove's place), not only a released TW look:
  // its timed clean (cleanChunk) asked gl.isTexture per frame too (359-416 ms of a 60 s walk, r3 profiles).
  ['removeWithoutQuery frees every texture of a .spr, a .pal and a .str once, never asks gl.isTexture, and Legacy remove still drops the entry', mod => {
    const calls = { isTexture: 0, deleted: [] };
    const gl = { isTexture: () => { calls.isTexture++; return true; }, deleteTexture: t => calls.deleted.push(t) };
    const tag = `rule-${Math.random()}`, frames = [{ texture: 'f0' }, { texture: null }, { texture: 'f2' }], layers = [{ materials: ['m0', null] }, { materials: ['m1'] }, {}];
    MemoryManager.set(`${tag}.spr`, { frames, texture: 'pal' });
    MemoryManager.set(`${tag}.pal`, { texture: 'p2' });
    MemoryManager.set(`${tag}.str`, { layers });
    const remove = mod.removeWithoutQuery(MemoryManager.remove, MemoryManager);
    for (const ext of ['.spr', '.pal', '.str', '-never.spr']) remove(gl, tag + ext);
    remove(gl, undefined); remove(gl, 42); // not in memory: Legacy's remove returns at once (MemoryManager.js:207-209), nothing is read as a name
    const slots = [MemoryManager.exist(undefined), MemoryManager.exist(42)];
    for (const name of ['undefined', '42']) if (MemoryManager.exist(name)) MemoryManager.remove(null, name); // r4: a mutant's slot must not fail the next mutant's run (shared memory)
    assert.deepEqual(calls.deleted.toSorted((a, b) => a.localeCompare(b)), ['f0', 'f2', 'm0', 'm1', 'p2', 'pal'], 'each texture once');
    assert.equal(calls.isTexture, 0, 'no synchronous GPU query');
    assert.deepEqual(slots, [false, false], 'no slot made');
    assert.deepEqual(['.spr', '.pal', '.str', '-never.spr'].map(ext => MemoryManager.exist(tag + ext)), [false, false, false, false], 'entries gone, none made');
    assert.deepEqual([frames.map(f => f.texture), layers[0].materials, layers[1].materials], [[null, null, null], [null, null], [null]], 'nothing points at a deleted texture');
    mod.dropTextures(null, { texture: 'x' }); mod.dropTextures(gl, null); mod.dropTextures(gl, 'blob:x');
    assert.equal(calls.deleted.length, 6, 'no GL, no data, a blob URL: nothing');
  }],
  // r3 (user 12/09: the work of the next page done behind the logo / film): Legacy's SpriteAtlas packs a sprite file on its first draw
  // (Renderer/SpriteAtlas.js:346); a look decoded ahead is packed as it comes in, and the pack and the next look each wait for an idle moment
  // (Legacy's MemoryManager.clean frees in idle chunks, Core/MemoryManager.js:140-157).
  ['preloadLooks packs each look as it comes in, the pack and the next look each in an idle moment of their own; a throw or a failure does not stop the rest', mod => {
    const calls = [], idle = [], packed = [];
    const client = { loadFile: (file, onload) => { calls.push(file); onload?.({ file }); } };
    let done = 0;
    const rows = [[19001, 100, 100, 'a'], [19002, 100, 100, 'b']];
    mod.preloadLooks({ rows, at: [100, 100], client, done: () => done++, pack: spr => { packed.push(spr.file); if (spr.file === 'a.spr') throw new Error('no room'); }, idle: run => idle.push(run) });
    assert.deepEqual([calls, packed, idle.length], [['a.act', 'a.spr'], [], 1], 'the .spr is in: its pack waits for an idle moment');
    idle.shift()();
    assert.deepEqual([packed, calls.length, idle.length], [['a.spr'], 2, 1], 'packed (a throw is no stop); the next look waits for another idle moment');
    idle.shift()();
    assert.deepEqual(calls, ['a.act', 'a.spr', 'b.act', 'b.spr']);
    idle.shift()();
    assert.deepEqual([packed, done], [['a.spr', 'b.spr'], 0]);
    idle.shift()();
    assert.deepEqual([done, idle.length], [1, 0], 'done once the last pack is through');
    const failed = []; let none = 0;
    mod.preloadLooks({ rows: [[19001, 100, 100, 'a']], at: [100, 100], client: { loadFile: (file, onload, onerror) => onerror?.() }, done: () => none++, pack: spr => failed.push(spr), idle: run => run() });
    assert.deepEqual([failed, none], [[], 1], 'a .spr that failed: nothing to pack, on to the next');
    const queue = [], late = []; let after = 0;
    const stop = mod.preloadLooks({ rows, at: [100, 100], client, done: () => after++, pack: spr => late.push(spr), idle: run => queue.push(run) });
    stop(); while (queue.length) queue.shift()();
    assert.deepEqual([late, after], [[], 0], 'stopped while waiting: nothing packed, no done');
  }],
  // createTwGate: what reaches Legacy (its entities, hence its downloads and GL textures).
  ['TW NPCs wait and are let in one every 300 ms, nearest to the hero first, at most 24 in Legacy at once', mod => {
    assert.equal(mod.TW_ADMIT_GAP, 300);
    const gate = mod.createTwGate({ hero: () => ({ position: HERO }) });
    const enter = (id, x = 100) => ({ e: 'in', kd: 'npc', id, cls: 19000 + (id % 900), x, y: 100 });
    assert.deepEqual(gate.admit(0), [], 'nobody waiting');
    assert.deepEqual(gate.pass(enter(1, 110)), [], 'an entry waits, not drawn (no download yet)');
    assert.deepEqual(gate.pass(enter(2, 103)), []);
    assert.deepEqual(gate.counts(), { shown: 0, held: 2 });
    assert.deepEqual(gate.admit(1000), [enter(2, 103)], 'the nearest first');
    assert.deepEqual(gate.admit(1299), [], 'not before 300 ms');
    assert.deepEqual(gate.admit(1300), [enter(1, 110)]);
    assert.deepEqual(gate.pass(enter(1, 110)), [enter(1, 110)], 'a shown NPC sent again passes');
    for (let id = 3; id <= 30; id++) gate.pass(enter(id));
    let now = 1300;
    for (let i = 0; i < 40; i++) gate.admit(now += 300);
    assert.deepEqual(gate.counts(), { shown: 24, held: 6 }, 'the cap holds');
    assert.deepEqual(gate.pass({ e: 'out', id: 99, why: 0 }), [{ e: 'out', id: 99, why: 0 }], 'an unknown leaving passes');
    assert.deepEqual(gate.pass({ e: 'out', id: 1, why: 0 }), [{ e: 'out', id: 1, why: 0 }], 'a shown one leaves at once');
    assert.equal(gate.admit(now += 300).length, 1, 'room again: the next one');
    assert.deepEqual(gate.admit(now += 300), [], 'full again');
    const far = mod.createTwGate({ hero: () => ({ position: HERO }), gap: 0 });
    far.pass(enter(7, 112)); far.pass(enter(8, 101)); far.pass(enter(9, 106));
    assert.deepEqual([0, 0, 0].map(t => far.admit(t)[0].id), [8, 9, 7], 'by distance to the hero');
  }],
  // R7 (user 12/08 19:40-19:45): decoded before entering, all there on the first frame.
  ['a waiting NPC whose look is decoded is let in at once, with no gap, up to the cap; the others still wait their turn', mod => {
    const ready = new Set([1, 2, 3]);
    const gate = mod.createTwGate({ hero: () => ({ position: HERO }), cap: 3, loaded: event => ready.has(event.id) });
    const enter = (id, x = 100) => ({ e: 'in', kd: 'npc', id, cls: 19000 + id, x, y: 100 });
    for (const id of [4, 1, 2, 5]) gate.pass(enter(id, 100 + id));
    assert.deepEqual(gate.admit(0).map(event => event.id), [1, 2, 4], 'both decoded ones at once, then the nearest waiting one on the gap');
    assert.deepEqual(gate.admit(1), [], 'full (cap 3)');
    gate.pass({ e: 'out', id: 4, why: 0 }); gate.pass(enter(3));
    assert.deepEqual(gate.admit(2).map(event => event.id), [3], 'decoded: no 300 ms wait');
    assert.deepEqual(mod.createTwGate({ hero: () => null }).admit(0), [], 'none waiting, nothing asked');
    const one = mod.createTwGate({ hero: () => null, cap: 1, loaded: () => true });
    one.pass(enter(1)); one.pass(enter(2));
    assert.deepEqual([one.admit(0).length, one.counts()], [1, { shown: 1, held: 1 }], 'decoded ones too: never over the cap');
  }],
  // r9 (r8.9 point 4): with decode, one coming into sight undecoded is decoded first (the stage: preloadLooks at an idle moment) and comes in as a
  // decoded one; a look that did not decode (done, still not loaded) comes in on the gap as before; leaving forgets it.
  ['with decode: the nearest undecoded NPC is decoded before it is let in; one that failed comes in on the gap; leaving or entering forgets it', mod => {
    const ready = new Set(), asked = [];
    const gate = mod.createTwGate({ hero: () => ({ position: HERO }), loaded: event => ready.has(event.id), decode: (event, done) => asked.push([event.id, done]) });
    const enter = (id, x = 100) => ({ e: 'in', kd: 'npc', id, cls: 19000 + id, x, y: 100 });
    gate.pass(enter(1, 101)); gate.pass(enter(2, 105));
    assert.deepEqual(gate.admit(0), [], 'nothing comes in undecoded');
    assert.deepEqual(asked.map(a => a[0]), [1], 'the nearest is decoded first');
    assert.deepEqual(gate.admit(100), [], 'the gap holds the next ask');
    assert.deepEqual(gate.admit(300), [], 'the next one is asked, still nobody in');
    assert.deepEqual(gate.admit(600), [], 'both decoding: none taken on the gap');
    assert.deepEqual(asked.map(a => a[0]), [1, 2], 'one decoding is not asked again');
    ready.add(1); asked[0][1]();
    assert.deepEqual(gate.admit(601).map(event => event.id), [1], 'decoded: in at once');
    asked[1][1](); // 2 did not decode
    assert.deepEqual(gate.admit(900).map(event => event.id), [2], 'a look that did not decode comes in on the gap, as before');
    assert.equal(asked.length, 2, 'not asked again');
    gate.pass(enter(3)); gate.admit(1200);
    gate.pass({ e: 'out', id: 3, why: 0 }); asked[2][1](); // left while decoding; its done comes late
    gate.pass(enter(3)); gate.admit(1500);
    assert.deepEqual(asked.map(a => a[0]), [1, 2, 3, 3], 'back in sight: decoded again (a late done does not count)');
    for (const id of [1, 2]) gate.pass({ e: 'out', id, why: 0 });
    ready.delete(1); gate.pass(enter(1)); gate.pass(enter(2, 102));
    gate.admit(1800); gate.admit(2100);
    assert.deepEqual(asked.slice(4).map(a => a[0]), [1, 2], 'shown, gone, back undecoded: decoded again');
  }],
  // r5 (中控 12/09, R7 changed): decoded ones come in TW_ADMIT_EACH (2) per frame; waiting() tells the arrival veil (Background hold) one is still to come.
  ['decoded NPCs are let in two per frame, nearest-gap ones as before; waiting() is true while a decoded one is held and there is room', mod => {
    assert.equal(mod.TW_ADMIT_EACH, 2, '中控 12/09: one or two per frame');
    const gate = mod.createTwGate({ hero: () => ({ position: HERO }), cap: 6, loaded: event => event.id < 10 });
    const enter = (id, x = 100) => ({ e: 'in', kd: 'npc', id, cls: 19000 + id, x, y: 100 });
    for (const id of [1, 2, 3, 4, 5]) gate.pass(enter(id));
    assert.equal(gate.waiting(), true, 'five decoded held');
    assert.deepEqual([0, 1, 2].map(t => gate.admit(t).map(event => event.id)), [[1, 2], [3, 4], [5]], 'two a frame, in order');
    assert.equal(gate.waiting(), false, 'all decoded ones in');
    gate.pass(enter(20));
    assert.equal(gate.waiting(), false, 'an undecoded one held, with room: the veil does not wait for it');
    gate.pass(enter(6));
    assert.equal(gate.waiting(), true, 'a decoded one behind an undecoded one');
    assert.deepEqual(gate.admit(3).map(event => event.id), [6], 'cap 6: the decoded one takes the last room; the undecoded one waits');
    assert.deepEqual([gate.waiting(), gate.counts()], [false, { shown: 6, held: 1 }], 'an undecoded one held does not keep the veil');
    const full = mod.createTwGate({ hero: () => null, cap: 1, loaded: () => true });
    full.pass(enter(1)); full.pass(enter(2)); full.admit(0);
    assert.equal(full.waiting(), false, 'no room: nothing more comes in, the veil does not wait for it');
  }],
  ['preloadLooks loads the looks in sight of the arrival one at a time, as EntityView does, nearest first, at most cap TW looks, then done', mod => {
    assert.equal(mod.PRELOAD_VIEW, 14);
    const calls = [], pending = [];
    const client = { loadFile: (file, onload, onerror, args) => { calls.push([file, args ?? null]); if (onload) pending.push([onload, onerror]); } };
    let done = 0;
    const rows = [[90, 100, 100, 'data/sprite/npc/4_f_01'], [19001, 101, 100, 'data/sprite/npc/tw_a'], [19002, 114, 100, 'data/sprite/npc/tw_b'],
      [19003, 100, 86, 'data/sprite/npc/tw_c'], [19004, 115, 100, 'data/sprite/npc/tw_far'], [90, 99, 99, 'data/sprite/npc/4_f_01']];
    mod.preloadLooks({ rows, at: [100, 100], client, done: () => done++, cap: 2 });
    assert.deepEqual(calls, [['data/sprite/npc/4_f_01.act', null], ['data/sprite/npc/4_f_01.spr', { to_rgba: true }]], 'one look at a time: .act, then .spr in RGBA');
    pending.shift()[0]();
    assert.deepEqual(calls.slice(2).map(c => c[0]), ['data/sprite/npc/tw_a.act', 'data/sprite/npc/tw_a.spr'], 'the next once the .spr is in');
    pending.shift()[1]();
    assert.deepEqual(calls.slice(4).map(c => c[0]), ['data/sprite/npc/tw_b.act', 'data/sprite/npc/tw_b.spr'], 'a failed one does not stop the rest');
    assert.equal(done, 0);
    pending.shift()[0]();
    assert.equal(calls.length, 6, 'cap 2 TW looks: tw_c (in sight) is not loaded; tw_far is out of sight; a look twice is loaded once');
    assert.equal(done, 1, 'done once all are in');
    const stopped = [];
    const stop = mod.preloadLooks({ rows, at: [100, 100], client: { loadFile: (file, onload) => { stopped.push(file); if (onload) pending.push([onload]); } }, done: () => done++ });
    stop(); pending.shift()[0]();
    assert.deepEqual([stopped.length, done], [2, 1], 'stopped: no next look, no done');
    const all = [];
    mod.preloadLooks({ rows, at: [100, 100], client: { loadFile: (file, onload) => { all.push(file); onload?.(); } }, done: () => done++, cap: 10 });
    assert.deepEqual(all.filter(file => file.endsWith('.spr')), ['4_f_01', 'tw_a', 'tw_b', 'tw_c'].map(name => `data/sprite/npc/${name}.spr`), 'in sight (14 cells, both ways): yes; 15 cells: no');
    mod.preloadLooks({ rows: [], at: [0, 0], client, done: () => done++ });
    assert.equal(done, 3, 'nothing to load: done at once');
  }],
  // web-perf-bisect r4 (user 12/09: the logo's bar counts the work done behind it): each look counts as its two files' bytes (odin-hub-npcs rows [4], [5]).
  ['preloadLooks reports the bytes of the looks done so far and of all of them: 0 first, after each look (a failed one too), all at the end; a look twice counts once', mod => {
    const seen = [], pending = [];
    const rows = [[90, 100, 100, 'a', 100, 10], [19001, 101, 100, 'b', 200, 20], [90, 99, 99, 'a', 100, 10], [19002, 130, 100, 'far', 999, 9], [19003, 100, 101, 'c']];
    mod.preloadLooks({ rows, at: [100, 100], client: { loadFile: (file, onload, onerror) => { if (onload) pending.push([onload, onerror]); } }, done: () => seen.push('done'), progress: (got, of) => seen.push([got, of]) });
    assert.deepEqual(seen, [[0, 330]], 'before the first look: 0 of a 110 + b 220 + c 0 (no sizes); the far one and the second a are not counted');
    pending.shift()[0]();
    pending.shift()[1]();
    assert.deepEqual(seen.slice(1), [[110, 330], [330, 330]], 'a in, then b failed: each counts once it is over');
    pending.shift()[0]();
    assert.deepEqual(seen.slice(3), [[330, 330], 'done'], 'all in: the whole, then done');
    const none = [];
    mod.preloadLooks({ rows: [], at: [0, 0], client: {}, done: () => none.push('done'), progress: (got, of) => none.push([got, of]) });
    assert.deepEqual(none, [[0, 0], 'done'], 'nothing: 0 of 0, done');
    const after = [], fails = [];
    const halt = mod.preloadLooks({ rows, at: [100, 100], client: { loadFile: (file, onload, onerror) => { after.push(file); if (onload) fails.push(onerror); } }, done: () => after.push('done'), progress: got => after.push(got) });
    halt(); fails.shift()();
    assert.deepEqual(after, [0, 'a.act', 'a.spr'], 'stopped, then its .spr failed: nothing more (no next look, no progress, no done)');
  }],
  // r4: looks decoded behind the logo for a hero elsewhere wait for the trip to the tree; Legacy's clean frees what was not read for 30 s
  // (Core/MemoryManager.js:27 _rememberTime, :120-127; MemoryItem.js:64 the data getter sets lastTimeUsed).
  ['keepLooks: Legacy\'s clean keeps the kept files however old, frees the others as before, makes no slot for a kept file it lacks; cleared, they go too', mod => {
    const real = Date.now, gl = { isTexture: () => false, deleteTexture: () => {} }, tag = `keep-${Math.random()}`, idleWas = globalThis.requestIdleCallback, cleanWas = MemoryManager.clean;
    globalThis.requestIdleCallback = run => run({ didTimeout: false, timeRemaining: () => 1 });
    try {
      const t0 = keepClock = Math.max(real(), keepClock + 100000); // Legacy's clean runs at most every 10 s (MemoryManager.js:113 _lastCheckTick): each run a later clock
      Date.now = () => t0 - 60000;
      for (const name of ['kept.act', 'kept.spr', 'other.act']) MemoryManager.set(`${tag}/${name}`, { name });
      Date.now = () => t0;
      const kept = mod.keepLooks(MemoryManager);
      kept.add(`${tag}/kept.act`); kept.add(`${tag}/kept.spr`); kept.add(`${tag}/never.spr`);
      MemoryManager.clean(gl, t0);
      assert.deepEqual(['kept.act', 'kept.spr', 'other.act', 'never.spr'].map(name => MemoryManager.exist(`${tag}/${name}`)), [true, true, false, false], 'kept stay, the other 60 s old one goes, no slot made');
      kept.clear();
      Date.now = () => t0 + 40000;
      MemoryManager.clean(gl, t0 + 40000);
      assert.deepEqual(['kept.act', 'kept.spr'].map(name => MemoryManager.exist(`${tag}/${name}`)), [false, false], 'let go: Legacy\'s 30 s rule again');
    } finally { Date.now = real; MemoryManager.clean = cleanWas; if (idleWas === undefined) delete globalThis.requestIdleCallback; else globalThis.requestIdleCallback = idleWas; }
  }],
  // r4: the stage's primeLooks (a hero away from the tree at login) is aheadLooks with Legacy's Client and its kept set (keepLooks)
  ['aheadLooks loads the looks as preloadLooks does, keeps each file it asks for, gives { loaded, total } bytes while under way and null once all are in', mod => {
    const kept = new Set(), pending = [];
    const rows = [[90, 100, 100, 'a', 100, 10], [19001, 101, 100, 'b', 200, 20]];
    const progress = mod.aheadLooks(kept, { rows, at: [100, 100], client: { loadFile: (file, onload) => { if (onload) pending.push(onload); } }, idle: run => run() });
    assert.deepEqual([[...kept], progress()], [['a.act', 'a.spr'], { loaded: 0, total: 330 }], 'the first look asked for and kept; nothing done yet');
    pending.shift()({});
    assert.deepEqual([[...kept], progress()], [['a.act', 'a.spr', 'b.act', 'b.spr'], { loaded: 110, total: 330 }], 'a in: its bytes; b asked for and kept');
    pending.shift()({});
    assert.equal(progress(), null, 'all in: nothing to wait for');
    assert.equal(mod.aheadLooks(new Set(), { rows: [], at: [0, 0], client: {} })(), null, 'nothing to load: null at once');
  }],
  ['lookDecoded: both files of the look are in Legacy\'s memory with data; asking makes no slot', mod => {
    const tag = `rule-${Math.random()}`;
    assert.equal(mod.lookDecoded(MemoryManager, tag), false);
    assert.equal(MemoryManager.exist(`${tag}.spr`), false, 'no slot made');
    MemoryManager.set(`${tag}.spr`, { frames: [] });
    assert.equal(mod.lookDecoded(MemoryManager, tag), false, '.act missing');
    MemoryManager.get(`${tag}.act`);
    assert.equal(mod.lookDecoded(MemoryManager, tag), false, '.act still loading');
    MemoryManager.set(`${tag}.act`, { actions: [] });
    assert.equal(mod.lookDecoded(MemoryManager, tag), true);
  }],
  ['a waiting NPC: its other events are dropped, its leaving forgets it; others pass untouched', mod => {
    const gate = mod.createTwGate({ hero: () => null, cap: 1 });
    const enter = (id, cls = 19000, kd = 'npc') => ({ e: 'in', kd, id, cls, x: 1, y: 1 });
    gate.pass(enter(1));
    assert.equal(gate.admit(0).length, 1);
    assert.deepEqual(gate.pass(enter(2)), []);
    assert.deepEqual(gate.pass({ e: 'emo', id: 2, emo: 1 }), []);
    assert.deepEqual(gate.pass({ e: 'out', id: 2, why: 0 }), []);
    assert.deepEqual(gate.counts(), { shown: 1, held: 0 });
    for (const other of [enter(3, 1002), enter(4, 18999), enter(5, 19999), enter(6, 19000, 'pc'), { e: 'mv', id: 1 }, { e: 'out', id: 9 }, { e: 'emo', id: 1, emo: 2 }])
      assert.deepEqual(gate.pass(other), [other]);
    assert.deepEqual(gate.pass({ e: 'out', id: 1, why: 0 }), [{ e: 'out', id: 1, why: 0 }], 'nothing held: the leaving alone');
    assert.deepEqual(gate.counts(), { shown: 0, held: 0 });
  }],
];
