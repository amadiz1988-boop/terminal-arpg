// G8L-211 W-SETTLE: wait for this character's next Native live push to reach a confirmed revision.
// Event-driven on the relay mirror only: it never reads the DB, never re-reads on a timer and never
// subscribes (a SUB would take the viewer's hub token). Native exports the live-status row before it
// pushes the frame (notify_confirmed_impl), so once the mirror shows `rev >= revision` one DB read sees it.
// Resolves true when reached, false when nothing will come (no relay, no channel, gone/released) or at the cap.
export const LIVE_REVISION_WAIT_MS = 3000;

export function awaitLiveRevision(relay, charId, revision, timeoutMs = LIVE_REVISION_WAIT_MS,
  { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const id = Number(charId), target = Number(revision);
  if (!relay || !Number.isSafeInteger(id) || !Number.isSafeInteger(target)) return Promise.resolve(false);
  const reached = () => {
    const rev = Number(relay.mirror(id)?.f?.rev);
    return Number.isSafeInteger(rev) && rev >= target;
  };
  if (reached()) return Promise.resolve(true);
  // No viewer holds this character's channel: no push can arrive, so do not wait at all.
  if (typeof relay.watching === 'function' && !relay.watching(id)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let timer = null, off = null;
    const finish = (value) => {
      if (!off) return;
      off(); off = null;
      clearTimer(timer);
      resolve(value);
    };
    off = relay.onEvent((event) => {
      if (Number(event?.cid) !== id) return;
      if (event.type === 'gone' || event.type === 'released') finish(false);
      else if (reached()) finish(true);
    });
    timer = setTimer(() => finish(false), Math.max(0, Number(timeoutMs) || 0));
    timer?.unref?.();
  });
}
