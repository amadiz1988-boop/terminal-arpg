// G8L-211 odin walk resume: a monster changing its walk mid-way, on the shipped page in Chromium. Every frame's move stays within the speed for the time that frame covers: no jump to the server's start.
// Time is the view's own `at`, the time the position on that frame was computed for, so a busy page only spaces the frames out. Waits are conditions with a ceiling.
// The three walks are stamped a second ahead: a packet later than the playhead (delayMs 300) reads an older position than the frame shows and jumps, in Legacy too (EntityWalk.js:337,:445-455), so the speed only holds for a packet on time, and a busy host must not make this one late.
// A long stall can end the first walk before the second is sent: its start then is the first walk's end, every frame is still held to the speed, and WALK-FRAMES says midWalk false so that the evidence shows it.
// ODIN_WALK_BROWSER_MUTANT='[anchor, replacement]' serves odin-entities.js with that change, in memory, for the negative control.
import assert from 'node:assert/strict';
import {after, test} from 'node:test';
import {LOOK, closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {POR, installWorld, openWorld} from './lib/odin-sight-view-scenarios.mjs';

const SPD = 300, CELLS = 30, CSS_PER_CELL = 35, ORIGIN_X = 18, ORIGIN_Y = 30, HOME = [171, 375]; // public/ro/client/monster-actions manifest origin; the scenario's scale.
const mutant = process.env.ODIN_WALK_BROWSER_MUTANT ? JSON.parse(process.env.ODIN_WALK_BROWSER_MUTANT) : null;

// A frame's `at`, recorded as the scene reads the view: the same frame number the draw recorder writes.
const frameClock = () => {
  const times = globalThis.__viewAt = {};
  const wrap = sight => ({...sight, view(t) {
    const v = sight.view(t);
    if (globalThis.__sightScope() === 'scene') times[globalThis.__sightProbe.work.sceneDraws] = v.at;
    return v;
  }});
  globalThis.roOdinSight = wrap(globalThis.roOdinSight);
};
// Every monster body drawn since `from`, in cells from the player, oldest first.
const frames = (s, from = 0) => s.evaluate(([first, originX, originY, cell]) => {
  const out = [];
  const seenPlayer = new Map();
  for (const r of globalThis.__sceneDraws) if (r.f >= first && r.src.includes('/showcase/') && !seenPlayer.has(r.f)) seenPlayer.set(r.f, r);
  for (const r of globalThis.__sceneDraws) {
    if (r.f < first || !r.src.includes('/monster-actions/')) continue;
    const [sx,, w,, x, y, dw] = r.a, player = seenPlayer.get(r.f), scale = dw / w;
    if (!player) continue;
    out.push({f:r.f, at:globalThis.__viewAt[r.f], action:Math.floor(sx / 1000), x:((x + originX * scale) * r.sx + r.tx - player.tx) / cell, y:(player.ty - (y + originY * scale) * r.sy - r.ty) / cell});
  }
  return out;
}, [from, ORIGIN_X, ORIGIN_Y, CSS_PER_CELL]);

after(closeSharedBrowser);
test('a monster that changes its walk half way moves no faster than its speed on every frame, straight on and turning, and ends on the server cell', {timeout:120000}, async () => {
  const transformAsset = mutant && ((path, text) => {
    if (path !== '/odin-entities.js') return text;
    assert.ok(text.includes(mutant[0]), `MUTATION_TOOL_ERROR anchor missing at serve: ${mutant[0]}`);
    console.log('MUTATION_APPLIED');
    return text.replace(mutant[0], () => mutant[1]);
  });
  const s = await openSightPage({transformAsset});
  try {
    await installWorld(s);
    await s.enter({});
    await s.evaluate(frameClock);
    const now = () => Date.now();
    await openWorld(s, [{e:'in', id:POR, at:now(), kd:'mob', cls:1002, x:HOME[0], y:HOME[1], dir:0, st:0, spd:SPD, opt:0, lv:1, look:LOOK, src:'sight', nm:'Poring'}]);
    await s.until('Poring on the page', async () => (await frames(s)).length > 0);
    const t0 = now() + 1000;
    s.ev(2, {e:'mv', id:POR, fx:HOME[0], fy:HOME[1], tx:HOME[0] + CELLS, ty:HOME[1], t0, at:t0});
    await s.until('half a cell along', async () => (await frames(s)).some(f => f.x >= HOME[0] - 170 + 0.5));
    // Straight on: the server's cell is 1 to 2 cells behind where the monster is at that time, 6 cells of server time from the end: the walk slows, and the old code would jump back.
    const first = now() + 1000, shown = Math.min(HOME[0] + CELLS, HOME[0] + (first - t0) / SPD), midWalk = shown < HOME[0] + CELLS;
    const backX = Math.floor(shown) - 1;
    s.ev(3, {e:'mv', id:POR, fx:backX, fy:HOME[1], tx:backX + 6, ty:HOME[1], t0:first, at:first});
    await s.until('heading for the second end', async () => (await frames(s)).at(-1)?.at >= first + 100);
    // Turning: the server's start is one row behind, so its time is at least the way from where the monster is.
    const second = now() + 1000, turnX = backX + 3, endY = HOME[1] + 7;
    s.ev(4, {e:'mv', id:POR, fx:turnX, fy:HOME[1] - 1, tx:turnX, ty:endY, t0:second, at:second});
    await s.until('at the end', async () => { const last = (await frames(s)).at(-1); return last && Math.abs(last.x - (turnX - 170)) < 1e-6 && Math.abs(last.y - (endY - 375)) < 1e-6 && last.action === 0; });
    const seen = await frames(s);
    const walked = seen.filter(f => f.at >= t0);
    assert.ok(walked.some(f => f.at < first) && walked.some(f => f.at >= first && f.at < second) && walked.some(f => f.at >= second), `frames of all three walks: ${walked.length}`);
    let fastest = 0, largest = 0;
    for (let i = 1; i < walked.length; i++) {
      const a = walked[i - 1], b = walked[i], moved = Math.hypot(b.x - a.x, b.y - a.y), allowed = (b.at - a.at) / SPD;
      largest = Math.max(largest, moved);
      if (allowed > 0) fastest = Math.max(fastest, moved / allowed);
      assert.ok(moved <= allowed + 1e-6, `frame ${b.f}: moved ${moved} cells in ${b.at - a.at} ms, allowed ${allowed}`);
    }
    console.log(`WALK-FRAMES ${JSON.stringify({frames:walked.length, midWalk, largestMove:largest, fastestOfSpeed:fastest})}`);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});
