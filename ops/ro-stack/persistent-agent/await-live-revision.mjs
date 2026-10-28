import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from './handler-native-wait-context.mjs';
// G8L-211 W-SETTLE: wait for this character's next Native live push to reach a confirmed revision.
// Event-driven on the pushed consumer projection (`live`) only: it never reads the DB, never re-reads on a timer and never
// subscribes (a SUB would take the viewer's hub token). Native exports the live-status row before it
// pushes the frame (notify_confirmed_impl), so once the projection shows `rev >= revision` one DB read sees it.
// Resolves true when reached, false when nothing will come (no relay, no channel, gone/released, superseded) or at the cap.
// `live` is the broker's consumer projection (pa-live-projection.mjs) the revision is read from; the relay only says whether a
// push can still come (watching) and when one did (onEvent).
// `onAbort(wake)` lets the caller end the wait early (a newer press supersedes this request) and returns its unsubscribe.
export const LIVE_REVISION_WAIT_MS = 3000;

export function awaitLiveRevision(relay, charId, revision, timeoutMs = LIVE_REVISION_WAIT_MS,
  { setTimer = setTimeout, clearTimer = clearTimeout, onAbort = null, live = null } = {}) {
  assertHandlerNativeWaitAllowed("awaitLiveRevisionOnRelay");
  const id = Number(charId), target = Number(revision);
  if (!relay || !Number.isSafeInteger(id) || !Number.isSafeInteger(target)) return Promise.resolve(false);
  // A relay without the projection can never reach a revision: say so at once instead of idling to the cap.
  if (!live) { console.warn('ALR_LIVE_MISSING awaitLiveRevision got a relay but no live projection; not waiting'); return Promise.resolve(false); }
  const reached = () => {
    const rev = Number(live?.mirror(id)?.f?.rev);
    return Number.isSafeInteger(rev) && rev >= target;
  };
  if (reached()) return Promise.resolve(true);
  // No viewer holds this character's channel: no push can arrive, so do not wait at all.
  if (typeof relay.watching === 'function' && !relay.watching(id)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false, timer = null, off = null, offAbort = null;
    const finish = (value) => {
      if (done) return;
      done = true;
      off?.(); offAbort?.();
      if (timer !== null) clearTimer(timer);
      resolve(value);
    };
    offAbort = onAbort?.(() => finish(false)) ?? null;
    if (done) { offAbort?.(); return; }
    off = withLegacyHandlerNativeWaitPermit("runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent", "", "PaNotifyRelay.onEvent", () => relay.onEvent((event) => {
      if (Number(event?.cid) !== id) return;
      if (event.type === 'gone' || event.type === 'released') finish(false);
      else if (reached()) finish(true);
    }));
    timer = setTimer(() => finish(false), Math.max(0, Number(timeoutMs) || 0));
    timer?.unref?.();
    // The cap holds even if the transport's onEvent returned no unsubscribe: `done` alone ends the wait.
  });
}
