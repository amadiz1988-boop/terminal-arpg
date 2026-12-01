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
  // LOG title: — until a real position arrives; never "null (0, 0)". mapNames: a name table or the page's name lookup (app.js mapDisplayName); the code when it has none.
  function logPositionLabel(live, mapFieldError = '', mapNames = {}) {
    const map = live?.map;
    if (map === undefined || map === null || map === '') return '—';
    const name = (typeof mapNames === 'function' ? mapNames(map) : mapNames[map]) ?? map;
    if (mapFieldError) return `${name} · ${mapFieldError}`;
    const known = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    // A map without coordinates is no position yet: keep the dash until x/y arrive.
    return known(live.playerX) && known(live.playerY) ? `${name} (${Number(live.playerX)}, ${Number(live.playerY)})` : '—';
  }
  // G8L-211 hotfix: a pushed/partial body never overwrites a known value with undefined/null.
  // Fields that are cleared on purpose (null = "no longer applies") stay clearable.
  const PUSH_CLEARABLE_FIELDS = new Set(['supplyCycle', 'supplyPhase', 'endedAt', 'activeTask', 'grindTarget', 'removed', 'error', 'mapFieldError', 'standbyReason']);
  function pushedValueOmitted(previous, incoming, field, value) {
    if (PUSH_CLEARABLE_FIELDS.has(field)) return false;
    if (value === undefined || value === null)
      return previous?.[field] !== undefined && previous?.[field] !== null;
    // Coordinates sent with an explicit null map belong to no map: keep the previous position.
    return ['playerX', 'playerY', 'x', 'y'].includes(field) && Boolean(incoming) && Object.hasOwn(incoming, 'map') &&
      incoming.map === null && previous?.map !== undefined && previous?.map !== null;
  }
  function withoutOmittedFields(previous, incoming) {
    if (!previous || !incoming) return incoming;
    const kept = {};
    for (const [field, value] of Object.entries(incoming))
      if (!pushedValueOmitted(previous, incoming, field, value)) kept[field] = value;
    return kept;
  }
  Object.assign(root.StateDelta, { createLabelHold, traceStatePush, createFullWait, logPositionLabel, pushedValueOmitted, withoutOmittedFields });
})(globalThis);
