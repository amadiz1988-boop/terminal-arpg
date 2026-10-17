// G8L-211 I-21: combat backpressure for one SSE viewer. Native's combat stream is never replayed for a congested
// reader. Frames written while it is congested are held up to one hold limit and written in order on drain. Past the
// limit the oldest held frames collapse into one explained gap and the newest are kept (D-1, live only): on drain
// the reader gets base, gap, newest. The newest base restarts cs and the hold. An ev of another epoch without its
// base keeps no base: the client starts live at that event (P-LOGVIEW), nothing reconnects.
import { COMBAT_FRAME_LIMITS as L } from './dashboard/combat-frame.mjs';

// Bytes are compared SSE-encoded ("event: combat", "data: ", characterId: about 50 B over the Native wire), so each
// of the 8 frames gets 128 B of encoding room (rv-248-r2). The relay drops Native's replay (P-LOGVIEW), so the hold
// only bounds live combat: a reader that does not drain costs at most this per viewer until congestedClose.
const SSE_FRAME_ROOM = 128;
export const COMBAT_HOLD = Object.freeze({ events: L.replay, bytes: L.replay / L.events * (L.bytes + SSE_FRAME_ROOM) });

const eventCount = event => event.k === 'ev' && Array.isArray(event.ev) ? event.ev.length : 0;

export function holdCombat(hold, event, bytes) {
  if (event.k === 'base') return { base: event, frames: [], events: 0, bytes: 0, skip: null };
  hold ??= { base: null, frames: [], events: 0, bytes: 0, skip: null };
  hold.frames.push({ event, bytes });
  hold.events += eventCount(event); hold.bytes += bytes;
  while (hold.frames.length && (hold.events > COMBAT_HOLD.events || hold.bytes > COMBAT_HOLD.bytes)) {
    const oldest = hold.frames.shift();
    hold.events -= eventCount(oldest.event); hold.bytes -= oldest.bytes;
    hold.skip = skipCombat(hold.skip, oldest.event);
  }
  return hold;
}

export function heldCombatFrames(hold) {
  if (!hold) return [];
  return [...(hold.base ? [hold.base] : []), ...combatSkipFrames(hold.skip), ...hold.frames.map(held => held.event)];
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
