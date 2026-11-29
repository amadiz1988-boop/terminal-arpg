// G8L-211 B4 of test-g211-eye-alloc: the beam's text capture and the dust pool, bounded outright (not ratcheted).
// Scenario only (the harness is test-g211-eye-alloc.mjs's); not a test file (LESSONS C8).
// Numbers are the user's of 11/28: a pass every >= 100 ms, 16 spans taken at most, dust pool 256; at most 40 rect reads in a frame (PLAN S-D).
import assert from 'node:assert/strict';

export const DUST_MAX = 256, TAKEN_MAX = 16, RECTS_MAX = 40, PASS_MAX = 120, EVERY_MS = 100, FRAME_MS = 16;

export function beamCapture(meter, h, { measureFrames }) {
  let takenMax = 0, lit = 0, dustMax = 0, dark = 0, litFrames = 0, frame = 0, lastRead = -1e9, startAt = -1e9, gap = 1e9, pass = 0, passMax = 0, frames3 = 0, spanMax = 0, span = 0;
  const run = measureFrames(meter, h, 300, {
    before: n => { frame = n; if (n % 12 === 0) for (const beam of h.eye.field().beams) beam.kick = h.now(); },
    probe: () => {
      const state = h.eye.state(), rects = meter.snapshot()['dom.getBoundingClientRect'] ?? 0;
      takenMax = Math.max(takenMax, state.taken); dustMax = Math.max(dustMax, state.dust);
      const on = h.eye.field().beams.filter(b => b.I > .12).length; lit = Math.max(lit, on);
      if (on) litFrames++; else dark += rects;
      // consecutive read frames are one pass continuing; an idle frame in between starts a new pass
      if (rects) {
        if (frame - lastRead > 1) { gap = Math.min(gap, (frame - startAt) * FRAME_MS); startAt = frame; pass = 0; span = 0; }
        pass += rects; span++; passMax = Math.max(passMax, pass); spanMax = Math.max(spanMax, span); lastRead = frame;
      }
    },
  });
  const rects = run.counts['dom.getBoundingClientRect'] ?? 0;
  assert.ok(lit >= 4 && litFrames > 0 && rects > 0, `beams were lit and the capture read rects: ${lit} ${rects}`);
  assert.equal(passMax, PASS_MAX, 'one pass reads up to 120 chars: ' + passMax);
  assert.ok(spanMax >= 3, 'a 120-read pass runs over at least 3 frames: ' + spanMax);
  assert.ok(rects <= RECTS_MAX, 'at most 40 rect reads in a frame: ' + rects);
  assert.ok((run.counts['dom.createRange'] ?? 0) <= 1 && (run.counts['dom.createTreeWalker'] ?? 0) <= 1, 'one range and one walker at most');
  assert.ok(takenMax > 0 && takenMax <= TAKEN_MAX, 'taken spans: ' + takenMax + ' dust ' + dustMax);
  assert.equal(dark, 0, 'no beam lit: no rect read');
  assert.ok(gap >= EVERY_MS, 'a capture pass at most every 100 ms: ' + gap);
  assert.ok(dustMax > 0 && dustMax <= DUST_MAX, 'dust spawned and stayed inside the pool: ' + dustMax);
  return run;
}
