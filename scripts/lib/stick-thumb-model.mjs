// G8L-211 stick feel (12/06 user: a real thumb never sits exactly on up/down/left/right, it rests on the edge of two sectors): human thumb
// tracks for the stick, as offsets in px from the ring's centre (y down), one sample per touch frame. Deterministic (a seeded PRNG), so a replay
// and a measurement read the same track. Models (RESEARCH.md "真人拇指模型"):
// - edge:  the thumb rests EDGE_DEG off the aimed direction (on the old 8 x 45 deg sectors' edge for a straight aim), wobbling +-WOBBLE_DEG.
// - drift: from the aim, the angle drifts 0.5..2 deg per 100 ms (a random walk reflected at +-DRIFT_MAX_DEG).
// - arc:   the thumb sways on an arc +-ARC_DEG around the aim (period ARC_MS) and its radius breathes +-20 %.
// - seam:  (tests only, not in MODELS) the thumb rests on its sector's new edge: SEAM_DEG off a straight aim, 45 - SEAM_DEG off a diagonal one, wobbling +-WOBBLE_DEG.
// Each sample also carries +-NOISE_PX of touch noise. Angles are degrees clockwise from screen up.
export const INTENTS = Object.freeze({ up: 0, 'up-right': 45, right: 90, 'down-right': 135, down: 180, 'down-left': 225, left: 270, 'up-left': 315 });
export const MODELS = Object.freeze(['edge', 'drift', 'arc']);
export const RADII = Object.freeze([12, 22, 34]); // px: just past the 8 px dead zone, mid, near the 38 px travel
export const FRAME_MS = 16, SEAM_DEG = 30, EDGE_DEG = 22, WOBBLE_DEG = 3, DRIFT_MAX_DEG = 25, ARC_DEG = 20, ARC_MS = 2000, NOISE_PX = 0.7;

export function prng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = text => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

// [[ms, dx, dy], ...] for holdMs, the first sample at 0 (the press).
export function thumbTrack({ intent, model, radius, holdMs = 3000, seed = 1 }) {
  const aim = INTENTS[intent];
  if (aim === undefined || !(MODELS.includes(model) || model === 'seam')) throw new Error(`unknown track ${intent}/${model}`);
  const rnd = prng(seed ^ hash(`${intent}/${model}/${radius}`)), side = rnd() < 0.5 ? -1 : 1;
  const rate = 0.5 + rnd() * 1.5; // drift: deg per 100 ms, 0.5..2
  let wobble = 0, drift = 0, sign = side;
  const rows = [];
  for (let t = 0; t <= holdMs; t += FRAME_MS) {
    let deg = aim, r = radius;
    if (model === 'edge') { wobble = Math.max(-WOBBLE_DEG, Math.min(WOBBLE_DEG, wobble + (rnd() - 0.5))); deg += side * EDGE_DEG + wobble; }
    if (model === 'seam') { wobble = Math.max(-WOBBLE_DEG, Math.min(WOBBLE_DEG, wobble + (rnd() - 0.5))); deg += side * (aim % 90 ? 45 - SEAM_DEG : SEAM_DEG) + wobble; }
    if (model === 'drift') {
      if (rnd() < 0.02) sign = -sign; // now and then the drift turns back
      drift += sign * rate * FRAME_MS / 100;
      if (Math.abs(drift) > DRIFT_MAX_DEG) { drift = Math.sign(drift) * (2 * DRIFT_MAX_DEG - Math.abs(drift)); sign = -sign; }
      deg += drift;
    }
    if (model === 'arc') { deg += side * ARC_DEG * Math.sin(2 * Math.PI * t / ARC_MS); r *= 1 + 0.2 * Math.sin(2 * Math.PI * t / (ARC_MS * 1.3)); }
    const rad = deg * Math.PI / 180, n = () => (rnd() * 2 - 1) * NOISE_PX;
    rows.push([t, r * Math.sin(rad) + n(), -r * Math.cos(rad) + n()]);
  }
  return rows;
}
// A ?stickdbg=1 export's press (odin-explore.mjs stickTrace: p rows [ms, dx, dy, camera], the last one dx null = the release) as a track.
export function recordedTrack(press) {
  const rows = (press?.p ?? []).filter(row => Number.isFinite(row?.[1]) && Number.isFinite(row?.[2]));
  return { rows: rows.map(([t, dx, dy]) => [t, dx, dy]), camera: rows[0]?.[3] ?? 0, holdMs: press?.p?.at(-1)?.[0] ?? rows.at(-1)?.[0] ?? 0 };
}
