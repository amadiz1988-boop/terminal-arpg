// G8L-211 TW NPC chatter (user 12/06 R4: RO's own emotions on the TalesWeaver NPCs, local, random, rare, at most 2-3 on the screen, only on TW heads):
// the rules as public-entry scenarios over a module (ops/ro-stack/dashboard/odin-tw-chatter.mjs, or a mutant of it: test-g211-odin-tw-chatter-mutations.mjs).
// Each drives createTwChatter with stand-ins of Legacy's entities on a made-up clock (no wall clock). Expected numbers are the work order's
// (R3: every 8-25 s, groups take turns; R4: at most 3, only TW heads) and Legacy's (Emotions.js ids, EntityAction.js:134 tick), not read from the module.
import assert from 'node:assert/strict';
import { createRblFeed } from '../../ops/ro-stack/dashboard/odin-rbl-feed.mjs';

const TALK = [0, 1, 2, 5, 9, 15, 18, 20, 29, 33], ALONE = [2, 9, 20, 5];
const HERO = [100, 100, 0];
const tw = (GID, x = 100, y = 100, job = 19000) => ({ GID, job, position: [x, y, 0], animation: { tick: 1_000_000 } });

// Runs the chatter from `from` to `to` (ms, every 50 ms) over `list` (a function of the tick, or an array); returns [tick, event] per emotion.
function run(mod, list, { to = 60000, r = 0, from = 0, hero = HERO } = {}) {
  const out = [];
  let now = from, entities = [];
  const chatter = mod.createTwChatter({
    each: cb => entities.forEach(cb), hero: () => (hero ? { position: hero } : null), emit: event => out.push([now, event]),
    rand: typeof r === 'function' ? r : () => r,
  });
  for (; now <= to; now += 50) {
    entities = typeof list === 'function' ? list(now) : list;
    const back = chatter.frame(now);
    if (back !== null) assert.deepEqual(back, out.at(-1)[1], 'frame returns the event it emitted');
  }
  return out;
}

export const RULES = [
  ['only TW class ids (19000-19998) ever show an emotion', mod => {
    const all = [tw(1, 100, 100, 18999), tw(2, 100, 100, 19999), tw(3, 100, 100, 1002), { ...tw(4), job: '19000' }, tw(5, 100, 100, 19000), tw(6, 100, 100, 19998)];
    const ids = new Set(run(mod, all, { to: 120000, r: 0.3 }).map(([, e]) => e.id));
    assert.deepEqual([...ids].sort(), [5, 6]);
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
];
