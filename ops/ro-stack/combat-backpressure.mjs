// G8L-211 I-21: combat backpressure for one SSE viewer. Native's combat stream is not replayed for a slow
// reader; frames skipped while it is congested collapse into the newest base (it restarts cs) and one
// explained gap over the skipped cs of that epoch, written on drain. cs continues and nothing is shown twice.
// An ev of another epoch without its base keeps no base: the client then asks for one itself (a real reconnect).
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
