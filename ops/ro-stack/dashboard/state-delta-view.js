// G8L-211 W2-B fix25: title-bar hold, healthy stream wait, latency trace and LOG position label, split out of state-delta.js
// (R5 800-line limit). Classic script loaded right after state-delta.js; it adds createLabelHold, traceStatePush, createFullWait and
// logPositionLabel to globalThis.StateDelta.
(function (root) {
  const {SUPPLY_LABEL} = root.StateDelta;
  // 補給中 stays visible at least minMs (the title bar's single writer is show()); flash() replays a missed supply.
  function createLabelHold({ minMs = 1500, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, write }) {
    let shown = null, latest = null, holdUntil = 0, timer = null;
    const put = (label) => { if (label != null && label !== shown) { shown = label; write(label); } };
    const settle = () => {
      timer = null;
      if (now() >= holdUntil) { holdUntil = 0; put(latest); } else arm();
    };
    const arm = () => { clearTimer(timer); timer = setTimer(settle, Math.max(0, holdUntil - now())); };
    return {
      show(label) {
        latest = label;
        if (label === SUPPLY_LABEL && shown !== SUPPLY_LABEL) holdUntil = now() + minMs;
        if (shown === SUPPLY_LABEL && label !== SUPPLY_LABEL && now() < holdUntil) { arm(); return; }
        clearTimer(timer);
        timer = null;
        put(label);
      },
      flash() {
        holdUntil = now() + minMs;
        put(SUPPLY_LABEL);
        arm();
      },
      cancel() { clearTimer(timer); timer = null; holdUntil = 0; },
      reset() { clearTimer(timer); timer = null; holdUntil = 0; shown = latest = null; },
      pending: () => timer !== null,
    };
  }
  function traceStatePush(type, event, receivedAt) {
    let sent = NaN;
    try { sent = Number(JSON.parse(event.data).ts); } catch {}
    (root.__stateLatency ??= []).push({ type, wireMs: receivedAt - sent, applyMs: Date.now() - receivedAt });
    if (root.__stateLatency.length > 200) root.__stateLatency.shift();
  }
  // The push stream dropped (error/close/degraded; a Native gone is not a drop): the screen is locked until a full arrives again, with the
  // 1-based reconnect attempt number for the lock text; no full within deadlineMs of the drop -> onTimeout() (login page).
  // `down`/`upAt` mirror createResubscriber, so the count knows whether the try after a drop is the uncounted immediate one.
  // G8L-211 P0 F012: fulls that keep coming and dropping again never reach the deadline, so an unstable period (a drop until a connection
  // stays up for stableMs) also ends after maxDrops drops (onTimeout). Counted: losing a connection that had come back (a full unlocked
  // it) while visible; a failed reconnect try is no new drop. No timer: judged at each drop.
  // Already locked: a reconnect attempt failed and the next one is being scheduled (attempt number N+1).
  // First drop: the first reconnect attempt (number 1) is scheduled at once, so the text never says 0.
  // A hidden tab keeps the lock but does not start the deadline; resume() starts it.
  // The tab went to the background: the deadline stops (no redirect while nobody looks).
  // The tab is visible again and one reconnect is made at once: a fresh deadline starts now (and restarts if that try fails).
  // That try is the connection coming back, so the retry after it fails is the counted backoff, not another immediate try.
  function streamAdmission(kind, {expired, locked, capacity}, state, waiting, hold, exhaust) {
    if (expired) return false;
    if (kind === 'waiting') { if (locked) waiting(); return true; }
    // Initial admission is not a refused attempt. A healthy heartbeat can end a disconnect deadline,
    // but neither proves a baseline nor resets refusal/drop/backoff history.
    if (kind === 'capacity') {
      // Initial refusal + two automatic Retry-After opportunities; only an accepted full/gone resets this budget.
      if (++state.refusals > 2) return exhaust();
      // A refusal during a genuine outage cannot extend its existing 30-second deadline.
      if (!locked || capacity) waiting();
    } else waiting();
    hold(); return true;
  }
  // Healthy baseline waiting is not a failure. Transport loss still belongs to the connection lock/watchdog.
  function createFullWait({ onWaiting }) {
    let waitingStream = null;
    return {
      waiting: () => waitingStream !== null,
      expireIfDue: () => false,
      start(stream) { if (waitingStream === null) onWaiting(); waitingStream = stream; },
      cancel() { waitingStream = null; },
    };
  }
  // LOG title: — until a real position arrives; never "null (0, 0)".
  function logPositionLabel(live, mapFieldError = '', mapNames = {}) {
    const map = live?.map;
    if (map === undefined || map === null || map === '') return '—';
    const name = mapNames[map] ?? map;
    if (mapFieldError) return `${name} · ${mapFieldError}`;
    const known = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    // A map without coordinates is no position yet: keep the dash until x/y arrive.
    return known(live.playerX) && known(live.playerY) ? `${name} (${Number(live.playerX)}, ${Number(live.playerY)})` : '—';
  }
  Object.assign(root.StateDelta, { createLabelHold, traceStatePush, streamAdmission, createFullWait, logPositionLabel });
})(globalThis);
