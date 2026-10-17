// G8L-211 I-21: combat backpressure for one SSE viewer. Native's combat stream is never replayed for a congested
// reader. Frames written while it is congested are held as they are, up to one Native replay, and written in order
// on drain; only what is past that limit collapses into one explained gap. The newest base restarts cs and the hold.
// An ev of another epoch without its base keeps no base: the client then asks for one itself (a real reconnect).
import { COMBAT_FRAME_LIMITS as L } from './dashboard/combat-frame.mjs';

// One Native replay: 64 events in at most 8 frames of 4 KiB. Native answers every connect with full + base + that
// replay in one burst, which passes Node's 16 KiB high-water mark (#248 review MAJOR-1); a reader that drains at
// once must still get all of it. A reader that does not drain costs at most this per viewer until congestedClose.
export const COMBAT_HOLD = Object.freeze({ events: L.replay, bytes: L.replay / L.events * L.bytes });

export function holdCombat(hold, event, bytes) {
  if (!hold || event.k === 'base') hold = { frames: [], events: 0, bytes: 0, skip: null };
  const count = event.k === 'ev' && Array.isArray(event.ev) ? event.ev.length : 0;
  if (!hold.skip && hold.events + count <= COMBAT_HOLD.events && hold.bytes + bytes <= COMBAT_HOLD.bytes) {
    hold.frames.push(event); hold.events += count; hold.bytes += bytes;
  } else hold.skip = skipCombat(hold.skip, event);
  return hold;
}

export function heldCombatFrames(hold) {
  return hold ? [...hold.frames, ...combatSkipFrames(hold.skip)] : [];
}

export function skipCombat(skip, event) {
  if (event.k === 'base') return { event, base: event, from: 0, to: 0 };
  if (!skip || skip.event.epoch !== event.epoch) skip = { event, base: null, from: 0, to: 0 };
  const cs = event.k === 'gap' ? [event.from, event.to]
    : event.k === 'ev' && Array.isArray(event.ev) ? event.ev.map(item => item?.cs) : [];
  const valid = cs.filter(value => Number.isSafeInteger(value) && value > 0);
  if (!valid.length) return skip;
  return { event, base: skip.base, from: Math.min(skip.from || Infinity, ...valid), to: Math.max(skip.to, ...valid) };
}

export function combatSkipFrames(skip) {
  if (!skip) return [];
  const { v, t, type, cid, aid, epoch, ts } = skip.event;
  const gap = skip.to ? [{ v, t, type, cid, aid, epoch, ts, k: 'gap', from: skip.from, to: skip.to, dropped: skip.to - skip.from + 1, why: 'SLOW_VIEWER' }] : [];
  return skip.base ? [skip.base, ...gap] : gap;
}
