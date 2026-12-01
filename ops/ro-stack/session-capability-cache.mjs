// G8L-211 W-HUNT-a (P-ASYNC-5 §3.3, control ruling 5; conn-unify §3.5 M5): the session capability cache.
// Like the original server's pc_authok (pc.cpp:2101: the character is read once at login, memory is the truth afterwards),
// a command handler asks "may this character be commanded" from memory, never from the DB and never from the relay mirror.
// - Three cells only: controller (control owner + ownership state), resident, rollout allowed. No other pushed field, no
//   whole-state revision.
// - Read once when the session connects (the same admission the cold snapshot already pays); afterwards only Native pushes
//   change it: full/delta owner/own/resident (claim, release, attach, quarantine) and released/gone.
// - Bounded: one entry per character seen; above `max` the oldest is dropped and counted. A character with no entry is
//   unknown (the caller refuses 503 PLAYER_STATE_UNAVAILABLE); it is never guessed and never read on the command path.
// W-GATE uses this module as is (MASTER-PLAN :305); do not build a second one.
export const SESSION_CAPABILITY_MAX = 4096;
export const SERVER_AGENT = 'SERVER_AGENT';
export const SERVER_AGENT_TRANSITION = 'SERVER_AGENT_TRANSITION';

const positive = value => Number.isSafeInteger(value) && value > 0;
const text = value => (value === undefined || value === null ? null : String(value));

// load(account) -> { controlOwner, ownershipState, resident, rolloutAllowed, rolloutReason } for account.characterId.
export function createSessionCapabilityCache({ load, max = SESSION_CAPABILITY_MAX } = {}) {
  const limit = positive(max) ? max : SESSION_CAPABILITY_MAX;
  const entries = new Map(), loading = new Map();
  let dropped = 0, loadFailed = 0;
  const keep = (cid, entry) => {
    entries.delete(cid); entries.set(cid, entry);
    while (entries.size > limit) { entries.delete(entries.keys().next().value); dropped += 1; }
  };
  // SERVER_AGENT only when the owner AND the ownership state both say so; an owner mid-claim/release is not commandable.
  const controllerOf = entry => entry.ownershipState === SERVER_AGENT ? entry.controlOwner
    : entry.controlOwner === SERVER_AGENT ? SERVER_AGENT_TRANSITION : entry.controlOwner;
  const view = entry => Object.freeze({
    controller: controllerOf(entry),
    resident: entry.resident === true, rolloutAllowed: entry.rolloutAllowed === true, rolloutReason: entry.rolloutReason,
  });
  return {
    // The session's entry read: once per character (shared by concurrent connects). A push that arrived while the load ran wins.
    async connect(account) {
      const cid = Number(account?.characterId), aid = Number(account?.accountId);
      if (!positive(cid) || !positive(aid)) return;
      const current = entries.get(cid);
      // A released entry is no longer kept by pushes (the relay stopped receiving them): read it again, like pc_authok after map_quit.
      if (current?.accountId === aid && !current.released) return;
      let pending = loading.get(cid);
      if (!pending) {
        const pushed = {};
        pending = Promise.resolve().then(() => load(account)).then(value => {
          if (loading.get(cid)?.pushed !== pushed) return;
          keep(cid, { accountId: aid, controlOwner: text(value?.controlOwner), ownershipState: text(value?.ownershipState),
            resident: value?.resident === true, rolloutAllowed: value?.rolloutAllowed === true,
            rolloutReason: value?.rolloutAllowed === true ? null : text(value?.rolloutReason) ?? 'rollout_disabled', ...pushed });
        }).catch(() => { loadFailed += 1; }) // no entry: a press answers 503 PLAYER_STATE_UNAVAILABLE until the next connect
          .finally(() => { if (loading.get(cid)?.promise === pending) loading.delete(cid); });
        loading.set(cid, { promise: pending, pushed });
      } else pending = pending.promise;
      await pending;
    },
    // An accepted relay event (DeltaClient-equivalent checks already done by the relay). Only the three cells are read.
    accept(event) {
      const cid = Number(event?.cid);
      if (!positive(cid)) return;
      const entry = entries.get(cid), pending = loading.get(cid)?.pushed;
      if (!entry && !pending) return;
      const patch = {};
      if (event.type === 'released') { patch.controlOwner = null; patch.ownershipState = null; patch.resident = false; patch.released = true; }
      else if (event.type === 'gone') patch.resident = false;
      else if ((event.type === 'full' || event.type === 'delta') && event.f) {
        if (event.f.owner !== undefined) patch.controlOwner = text(event.f.owner);
        if (event.f.own !== undefined) patch.ownershipState = text(event.f.own);
        if (event.f.resident !== undefined) patch.resident = event.f.resident === true || event.f.resident === 1;
      } else return;
      if (pending) Object.assign(pending, patch);
      if (entry) keep(cid, { ...entry, ...patch });
    },
    // Memory only. null = unknown character (or another account's): the caller refuses, it never reads.
    read(account) {
      const cid = Number(account?.characterId), entry = entries.get(cid);
      return entry && entry.accountId === Number(account?.accountId) ? view(entry) : null;
    },
    stats: () => ({ size: entries.size, loading: loading.size, dropped, loadFailed, max: limit }),
  };
}
