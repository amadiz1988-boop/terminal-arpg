// G8L-285 deterministic fake hub, no sockets/DB/runtime. IDs and times are fixtures.
export const epoch = '12345678-1234-1234-1234-123456789abc';
export const atMs = 1760590000000;
export const envelope = (patch = {}) => ({ v: 1, t: 'combat', cid: 150001, aid: 2000001, epoch, ts: atMs + 100, ...patch });
export const base = (patch = {}) => envelope({ k: 'base', cs: 0, replay: 0, older: 0, ...patch });
export const item = (cs, patch = {}) => ({ cs, cursor: String(cs), eventId: `${epoch}:${cs}`,
  producerSequence: String(cs), executionEpoch: '3', eventType: 'COMBAT_HIT', map: 'prt_fild08',
  source: 'rathena.status.damage', atMs, facts: { mobId: 1002, entityId: 110000123,
    sourceEntityId: 150001, damage: 37, hpBefore: 50, hpAfter: 13, skillId: 0,
    attribution: 'RATHENA_SOURCE_MASTER', evidenceKind: 'STATUS_DAMAGE_APPLIED' }, ...patch });
export const events = (ev, patch = {}) => envelope({ k: 'ev', ev, ...patch });
export const gap = (from, to, patch = {}) => envelope({ k: 'gap', from, to,
  dropped: to - from + 1, why: 'RING_EVICTED', ...patch });
export function passingFixture() {
  return { sameClock: true, frames: [base(), events([item(1)]),
    base({ replay: 2 }), events([item(1, { replay: true }), item(2, { replay: true })]), events([item(3)])],
  logs: [1, 2, 3].map(cs => ({ cid: 150001, eventId: `${epoch}:${cs}`, logAtMs: atMs + cs * 100 })) };
}
