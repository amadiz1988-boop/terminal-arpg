import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await import(new URL('../ops/ro-stack/dashboard/minimap-presence.js', import.meta.url));
const motion = globalThis.minimapPresence;
assert.ok(motion?.updateMotionTrack, 'motion helpers must be exposed');

// Normal snapshots use the delivery cadence as the render interval, while the
// browser keeps authoritative coordinates separate from render coordinates.
let track = motion.updateMotionTrack(null, 10, 10, 0, { authoritativeAt: 1000 });
track = motion.updateMotionTrack(track, 11, 10, 500, {
  authoritativeAt: 1500,
  statusIntervalMs: 500,
});
const midpoint = motion.sampleMotionTrack(track, 750);
assert.equal(midpoint.mode, 'interpolation');
assert.ok(midpoint.x > 10 && midpoint.x < 11, 'normal movement must interpolate');
assert.equal(track.toX, 11, 'authoritative target must remain intact');

// A late sample may be followed briefly, then the marker must hold instead of
// inventing a position for the duration of a 1-2 second delivery gap.
const extrapolated = motion.sampleMotionTrack(track, 1200);
assert.equal(extrapolated.mode, 'bounded-extrapolation');
assert.ok(extrapolated.x > 11 && extrapolated.x < 12, 'extrapolation must be bounded');
const held = motion.sampleMotionTrack(track, 1501);
assert.equal(held.mode, 'authoritative-hold');
assert.equal(held.x, 11, 'expired extrapolation must freeze at the last legal target');

// Large same-map corrections are treated as a snap (warp/death-like), while
// map changes are handled by the caller clearing all tracks.
const snapped = motion.updateMotionTrack(track, 30, 10, 700, {
  authoritativeAt: 1700,
});
assert.equal(snapped.since, 700);
assert.equal(snapped.until, 700);
assert.equal(motion.sampleMotionTrack(snapped, 701).x, 30);

const summary = motion.summarizeMotionGaps([500, 1000, 1200, 2000, 2400]);
assert.equal(summary.p50, 1200);
assert.equal(summary.p95, 2400);
assert.equal(summary.p99, 2400);
assert.equal(summary.max, 2400);
assert.equal(summary.countGt500Ms, 4);
assert.equal(summary.countGt1000Ms, 3);
assert.equal(summary.countGt2000Ms, 1);

const app = await readFile(resolve(root, 'ops/ro-stack/dashboard/app.js'), 'utf8');
assert.match(app, /globalThis\.minimapRUM/);
assert.match(app, /SNAPSHOT_INTERPOLATION/);
assert.match(app, /countGt2000Ms/);
assert.match(app, /minimapMotionLastAuthoritativeAt/);
assert.match(app, /positionPollMs/);
assert.match(app, /1000 \/ 60/);
assert.doesNotMatch(app, /authoritative.*=.*sampleMotionTrack/i);

console.log(JSON.stringify({
  result: 'MINIMAP_MOTION_SMOOTHING_PASS',
  model: 'SNAPSHOT_INTERPOLATION',
  maxExtrapolationMs: motion.motionConfig.maxExtrapolationMs,
  gapSummary: summary,
  authoritySeparation: true,
  serverRequestCadenceChanged: false,
}, null, 2));
