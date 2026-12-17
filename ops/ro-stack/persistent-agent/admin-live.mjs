// G8L-211 PK-N5 D3: admin, rescue and fixture tools read a character's live row the way a viewer does, from Native's push, not
// from the persistent_agent_live_status export. rAthena gives a late comer the state by sending it (clif_inventorylist /
// LoadEndAck on connect); here a tool that finds no viewer subscribes to the hub for that character, takes the first full (Native
// answers every SUB with one, or gone when the character is not resident) and unsubscribes. An existing viewer's channel is used
// as it is: its mirror, or its next full when it waits for one; a tool never sends a SUB that would take a player's channel.
// Bounded (at most `limit` tool subscriptions at once) with a deadline; both end in an explicit error, never a poll or a DB read.
import { randomUUID } from 'node:crypto';
import { mirrorLiveRow } from '../dashboard-push-read-model.mjs';

export const ADMIN_LIVE_LIMIT = 8;
export const ADMIN_LIVE_TIMEOUT_MS = 3_000;

export function createAdminLive({ relay, live, fail, limit = ADMIN_LIVE_LIMIT, timeoutMs = ADMIN_LIVE_TIMEOUT_MS,
  // The deadline is the relay's own registered one-shot timer (the one its svcsnap assembly deadline uses), not a new timer.
  setTimer = (fn, ms) => relay.setTimer(fn, ms), clearTimer = (timer) => relay.clearTimer(timer),
  newToken = () => `admin-${randomUUID()}` }) {
  let active = 0;
  const waiters = new Map(); // characterId -> Set(settle)
  relay?.onEvent?.((event) => {
    if (!['full', 'gone', 'released', 'reject'].includes(event?.type)) return;
    const cid = Number(event.cid), set = waiters.get(cid);
    if (!set) return;
    // The row as this event left it, taken now for every waiter: one that finishes first may UNSUB (dropping the mirror)
    // before another one resumes (PK-N5 1c).
    const now = mirrorLiveRow({ relay, live }, cid, 0);
    for (const settle of [...set]) settle(now);
  });
  // The row of the next full (null: gone / end of this character's channel), or the deadline.
  const next = (cid) => new Promise((resolve, reject) => {
    const set = waiters.get(cid) ?? new Set();
    waiters.set(cid, set);
    const done = () => { clearTimer(timer); set.delete(settle); if (!set.size) waiters.delete(cid); };
    const settle = (row) => { done(); resolve(row); };
    const timer = setTimer(() => { done(); reject(fail(504, 'ADMIN_LIVE_TIMEOUT')); }, timeoutMs);
    set.add(settle);
  });
  // The pushed live row (dashboard parsePersistentAgentLiveStatusRow fields the views use), or null: not resident.
  async function row(charId) {
    const cid = Number(charId);
    if (!relay) throw fail(503, 'ADMIN_LIVE_UNAVAILABLE');
    const now = mirrorLiveRow({ relay, live }, cid, 0);
    if (now) return now;
    if (relay.watching(cid)) return next(cid);
    if (active >= limit) throw fail(503, 'ADMIN_LIVE_BUSY');
    active += 1;
    const waiting = next(cid);
    relay.subscribe(cid, newToken());
    const channel = relay.channels?.get(cid);
    try {
      return await waiting;
    } finally {
      active -= 1;
      // Only this tool's own channel: one a player opened meanwhile (TAKEN, then a new SUB) is theirs.
      if (channel && relay.channels?.get(cid) === channel) relay.unsubscribe(cid);
    }
  }
  return { row, active: () => active, waiting: () => waiters.size };
}
