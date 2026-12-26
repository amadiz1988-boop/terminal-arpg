// G8L-211 S11-A: the page's end of Native's sight lane. Loaded on the first open intent, so a closed eye costs one null check per frame.
// Native decides whether the eye is open (M51): a click only asks, and the session follows the pushed state `f.eye`, whatever a request is doing.
// Closing is local first, then one off to Native. Legacy has no eye; the push -> handler shape follows its Engine/MapEngine/Entity.js (:293, :416).
import { commandOutcome } from './command-outcome.mjs';
import { commandAdmissionRefused, commandPath, requestCommandJson } from './command-post.mjs';
import { CLOSED_VIEW, createSightSession, createTimeline } from './rift-viewer/rift-core.js';
import { createSightStates } from './odin-sight-states.mjs';
import { createOdinMapCells } from './odin-map-cells.mjs';
import { stateFetch } from './state-write.mjs';

// conf/persistent_agent_commands.json:44 admits 2 odin_eye per second per character.
export const SEND_GAP_MS = 500;
// Case added by this project: base may beat eye:on while the owner is congested (Native persistent_agent_notify.hpp:1026-1031, 1769-1776).
// The hold uses the relay's per-viewer byte cap (notify-wire-protocol.md) and the timeline's queue cap, whichever is reached first.
export const HOLD_MAX_BYTES = 512 * 1024, HOLD_MAX_ITEMS = 4096, HOLD_WAIT_MS = 3000;
// M57: one open intent costs at most 3 requests. A failed request waits 1 s (Native's window is a fixed second), and one that brought no base
// within 5 s counts as failed. Past that the eye closes and says so.
export const REQUEST_MAX_ATTEMPTS = 3, REQUEST_RETRY_GAP_MS = 1000, REQUEST_SETTLE_MS = 5000, GAVE_UP_CODE = 'ODIN_EYE_UNAVAILABLE';
// M57: Native closing an eye the player still wants asks again at most 3 times a minute, whatever those requests answered. Past that the eye closes and says so.
export const REASK_MAX = 3, REASK_WINDOW_MS = 60000;
const RATE_LIMITED = 'ODIN_EYE_RATE_LIMITED';
const TRACE_LIMIT = 16;
const SWEEP_TICKS = 30; // tick: a view nobody asked for is still built this often
const encoder = new TextEncoder();

// eye / selfLv (S16-B): the mounted eye controller (effect, stop, sound, fxEra) and the own base level of the state push.
// mapCellsFetch (G8L-211 P1): the fetch the map-cells loader uses (odin-map-cells.mjs; the page's own fetch by default).
// brokenChanged / gaveUp (統推掃尾 V4, user 12/15): the retries ran out (requestFailed, nativeClosed) -> broken, which the eye shows as 維護中 and the
// page counts once; broken ends when a base arrives, Native's eye is seen on, the next stream's first push (the connection is a new one), or Native
// pushes the hero on another map (its MAP full: Legacy and rAthena start a map's sight anew after a map change, MapEngine.js onMapChange -> NOTIFY_ACTORINIT).
// rbl (G8L-211 07): the plan B packet feed of the session being built (odin-rbl-feed.mjs createRblFeed), or null; it is told of every event
// the timeline applies, one call each (a base as (undefined, frame)), and closed with the session (odin-rbl-stage.mjs open: Legacy's map is left and freed).
export function createOdinSightLink({ charId, viewerToken, ready, closeView, changed, notify, trace, commands, eye = () => null, selfLv = () => null,
  mapCellsFetch, rbl = () => null, brokenChanged = () => {}, gaveUp = () => {} }) {
  let broken = false, afterStreamClose = false, retryGap = false, lastMap = null;
  let wanted = false, session = null, nativeEye = null, lossy = false, states = null, cells = null, feed = null;
  // A map whose cells did not load walks on all-walkable cells (odin-map-cells FALLBACK_TYPE): said here, in the eye's own diagnostics and trace.
  let cellsFallback = null;
  let held = [], heldBytes = 0, heldItems = 0, holdTimer = null, seen = null, seenAt = null;
  let unread = 0, lateAt = 0; const late = { get entities() { return session.view(lateAt).entities; } }; // a view built only when it is read (tick)
  let sentOn = null, lastSentAt = -Infinity, desired = false, sendTimer = null;
  // The one request the page is waiting on: an on until its base arrives, an off until its receipt.
  let request = null, requestTimer = null, attempts = 0, reasks = 0, reaskWindowFrom = -Infinity;
  const counts = { hold_dropped: 0, hold_oversize: 0, hold_expired: 0, request_gave_up: 0, map_cells_fallback: 0 }, traced = { ...counts };
  const marked = new Set();

  // One record per metric per hold, and a page-long ceiling; counts keep the true totals.
  function mark(metric) {
    counts[metric] += 1;
    if (marked.has(metric) || traced[metric] >= TRACE_LIMIT) return;
    marked.add(metric); traced[metric] += 1;
    trace(metric, 1, { held: held.length, heldBytes });
  }
  // A blocked timeline waits for its next base (rift-core): whoever draws or presents never gets the half scene.
  function whole(view) {
    return view.blocked && view.entities.length ? { ...view, entities: [], units: [] } : view;
  }
  function clearHold() {
    held = []; heldBytes = 0; heldItems = 0; marked.clear();
    if (holdTimer !== null) clearTimeout(holdTimer);
    holdTimer = null;
  }
  function destroySession() {
    seen = null;
    clearHold();
    lossy = false;
    const closing = session;
    feed?.close(); // G8L-211 07: a closed eye feeds Legacy nothing more
    feed = null;
    states?.release(eye()); // S16-B: what this lane placed ends with it
    states = null;
    cells?.close(); // G8L-211 P1: a closed eye holds no map cells (ROBROWSER-MAP rule 4)
    cells = null;
    session = null;
    closing?.destroy();
  }
  function buildSession() {
    states = createSightStates({ selfLv });
    // The loader asks for nothing until the open eye's first frame focuses it on a map (odin-entities step).
    cells = createOdinMapCells({ fetch: mapCellsFetch, diagnose(detail) {
      cellsFallback = { map: detail.map, reason: detail.reason };
      counts.map_cells_fallback += 1;
      if (traced.map_cells_fallback < TRACE_LIMIT) { traced.map_cells_fallback += 1; trace('map_cells_fallback', 1, cellsFallback); }
    } });
    session = createSightSession({ timeline: createTimeline({ states, cells }), onChange(open) {
      if (open) flush();
      changed();
    } });
    feed = rbl() ?? null;
    if (feed) session.timeline.listen((event, frame) => feed.feed(event, frame)); // a base comes as (undefined, frame): the stage enters its map
    // Still on at Native and no off on the way: it pushes no eye again, only the base is missing, and the caller's request brings it (setWanted, rebase, a retry).
    if (nativeEye === true && sentOn !== false) session.applyState({ eye: { on: true } });
  }
  function flush() {
    const frames = held, incomplete = lossy;
    clearHold();
    lossy = false;
    let base = false;
    for (const { frame, at } of frames) if (session.ingest(frame, at) && frame.k === 'base') base = true;
    if (base) baseArrived();
    // Dropped frames never come back, and the timeline now waits for a base: ask Native for one.
    if (incomplete) requestSend(true);
  }
  function dropOldestEvent() {
    const [dropped] = held.splice(1, 1);
    heldBytes -= dropped.bytes; heldItems -= dropped.items;
    lossy = true;
    mark('hold_dropped');
  }
  function hold(frame, at, raw) {
    if (frame.k === 'end') { clearHold(); lossy = false; return false; }
    if (frame.k !== 'base' && !held.length) return false; // Events belong to the base they follow.
    const bytes = encoder.encode(raw).length, items = 1 + (Array.isArray(frame.ev) ? frame.ev.length : 0);
    if (frame.k === 'base') { clearHold(); lossy = false; }
    if (bytes > HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true; mark('hold_oversize'); return false; }
    held.push({ frame, at, bytes, items });
    heldBytes += bytes; heldItems += items;
    while (held.length > 1 && (heldBytes > HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();
    holdTimer ??= setTimeout(expireHold, HOLD_WAIT_MS);
    return true;
  }
  function expireHold() {
    holdTimer = null;
    mark('hold_expired');
    destroySession();
  }

  function clearRequest() {
    request = null; retryGap = false;
    if (requestTimer !== null) clearTimeout(requestTimer);
    requestTimer = null;
  }
  function baseArrived() {
    clearRequest();
    attempts = 0;
  }
  function setBroken(on) {
    if (broken === on) return;
    broken = on; afterStreamClose = false;
    if (on) gaveUp();
    brokenChanged(on);
  }
  function flushSend() {
    sendTimer = null;
    // Every on asked for wants an answer of its own: that answer is what brings this session's base.
    if (desired === false && sentOn === false) return;
    const on = desired, id = globalThis.crypto.randomUUID(), cid = charId(), token = viewerToken();
    if (!(cid > 0) || !token) return;
    sentOn = on; lastSentAt = performance.now();
    clearRequest();
    request = { id, on, answered: false };
    attempts += 1;
    requestTimer = setTimeout(() => requestFailed(id, GAVE_UP_CODE, false), REQUEST_SETTLE_MS);
    requestCommandJson(stateFetch, commandPath(cid), { method: 'POST', charId: cid, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'odin_eye', commandId: id, on, viewerToken: token }) })
      .catch(error => requestFailed(id, error?.code, commandAdmissionRefused(error) && error?.code !== RATE_LIMITED));
  }
  function requestSend(on) {
    desired = on;
    if (sendTimer !== null) return;
    const wait = lastSentAt + SEND_GAP_MS - performance.now();
    if (wait <= 0) flushSend();
    else sendTimer = setTimeout(flushSend, wait);
  }
  function cancelSend() {
    if (sendTimer !== null) clearTimeout(sendTimer);
    sendTimer = null;
  }
  // Every way a request can fail ends here. final: Native or the server said no, and asking again would get the same answer.
  function requestFailed(id, code, final) {
    if (request?.id !== id) return; // Finished or replaced: it says nothing about what the page waits for now.
    const { on } = request;
    clearRequest();
    if (!on) {
      // Native may still be pushing for a closed eye: the next push or the next stream sends the off again (state()).
      sentOn = null;
      return;
    }
    if (!final && attempts < REQUEST_MAX_ATTEMPTS) {
      retryGap = true;
      requestTimer = setTimeout(() => {
        requestTimer = null; retryGap = false;
        if (session === null) buildSession();
        requestSend(true);
      }, REQUEST_RETRY_GAP_MS);
      return;
    }
    if (!final) mark('request_gave_up');
    attempts = 0;
    closeLocally();
    notify(final ? code : GAVE_UP_CODE);
    if (!final) setBroken(true); // after the close: the eye's own close (maintenanceChanged) must not send an off of its own
    if (nativeEye === true) requestSend(false);
  }
  // Native closed the eye, or the page stopped asking: the same local close. Only the player's own close clears the stored intent.
  function closeLocally() {
    wanted = false;
    cancelSend();
    clearRequest();
    destroySession();
    closeView();
  }
  // A Native close counts at any time. Native answers an on with its receipt first (process_odin_eye), so before that receipt the close may be
  // older than the on: the picture still follows Native, and the request already out decides what comes next.
  // After the receipt it is Native's current state, not the player's choice (a new owner never inherits the eye, sight-contract.md §6.1): ask again.
  function nativeClosed() {
    nativeEye = false; // An end frame says so before the eye delta does.
    if (request?.on === true && !request.answered) { session?.applyState({ eye: { on: false } }); return; }
    const at = performance.now();
    if (at - reaskWindowFrom >= REASK_WINDOW_MS) { reaskWindowFrom = at; reasks = 0; }
    if (reasks >= REASK_MAX) {
      mark('request_gave_up');
      closeLocally();
      notify(GAVE_UP_CODE);
      setBroken(true);
      return;
    }
    reasks += 1;
    destroySession();
    buildSession();
    requestSend(true);
  }
  const unsubscribe = commands?.subscribe?.((command) => {
    if (command?.action !== 'odin_eye') return;
    session?.applyResult(command);
    if (request === null || command.commandId !== request.id) return;
    const outcome = commandOutcome(command);
    if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return;
    if (outcome !== 'CONFIRMED') requestFailed(request.id, command.reasonCode, outcome === 'REJECTED' && command.reasonCode !== RATE_LIMITED);
    else if (request.on) request.answered = true;
    else clearRequest();
  }) ?? null;

  // The wait screen's honest line (odin-eye.js sceneStatus): null when the link has nothing of its own to say (open, closed, or given up: 維護中).
  function statusText() {
    if (!wanted || broken || session?.isOpen() === true) return null;
    const retries = retryGap ? attempts : attempts - 1; // the 1 s wait before a retry already counts as that retry
    return retries >= 1 ? `重新連線中（第 ${retries} 次）` : '連線中';
  }

  return {
    setWanted(on) {
      if (on === wanted) return;
      wanted = on;
      attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;
      if (on) {
        buildSession();
        if (ready()) requestSend(true);
        return;
      }
      if (request?.on !== false) clearRequest();
      destroySession();
      if (sentOn === true || nativeEye === true) requestSend(false);
      else cancelSend();
    },
    // Pushed full/delta after the delta client accepted it. Absent key = unchanged; null = trimmed from a big full, Native sends it by delta.
    state(fields) {
      const pushed = Boolean(fields) && Object.hasOwn(fields, 'eye') && fields.eye !== null;
      if (pushed) nativeEye = fields.eye?.on === true;
      const map = typeof fields?.map === 'string' && fields.map ? fields.map : null, moved = map !== null && lastMap !== null && map !== lastMap;
      if (map !== null) lastMap = map;
      // a new stream's first push, Native's eye on (opened elsewhere), or the hero on another map (R49: given up during a 40 s map change)
      if (broken && (afterStreamClose || (pushed && nativeEye) || moved)) setBroken(false);
      if (!wanted) {
        // Closed and Native still on: this push is the chance to say so. flushSend drops it if the off is already out, so it is once per failure, not a poll.
        if (nativeEye === true && attempts < REQUEST_MAX_ATTEMPTS) requestSend(false);
        return;
      }
      if (!pushed) return;
      if (nativeEye) {
        // An off of ours is still ahead of this value: Native's answer to the on after it opens the eye instead.
        if (sentOn === false) return;
        // Rebuilt after the hold expired, or the stream came back with the eye on: this session has no base yet.
        const rebuilt = session === null;
        if (rebuilt) buildSession();
        if (rebuilt || sentOn === null) requestSend(true);
        session.applyState({ eye: fields.eye });
      } else if (session?.isOpen() === true) {
        nativeClosed();
      } else if (sentOn === null) {
        // A new owner never inherits the eye: rebuild and ask once per stream (sight-contract.md §6.1).
        if (session === null) buildSession();
        requestSend(true);
      }
    },
    frame(frame, at, raw) {
      if (session === null) return false;
      if (session.isOpen() !== true) return hold(frame, at, raw);
      if (frame.k === 'end') {
        nativeClosed();
        return false;
      }
      const accepted = session.ingest(frame, at);
      if (accepted && frame.k === 'base') baseArrived();
      // A hole in the lane (the server writes no sight frame to a hidden page: state-sse-helpers holdsFrame; a dropped or refused frame) leaves the timeline
      // waiting for a base, and Native does not know: ask for one. Only while frames still arrive, and not sooner than one request may take to answer.
      else if (!accepted && request === null && performance.now() - lastSentAt >= REQUEST_SETTLE_MS && session.timeline.blocked()) requestSend(true);
      return accepted;
    },
    streamClosed() {
      cancelSend();
      clearRequest();
      destroySession();
      sentOn = null; nativeEye = null; attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;
      afterStreamClose = broken;
    },
    // Called from the eye's existing rAF. S11 consumes no cue (combat-timeline schedules numbers and sound), but undrained cues would fill the queue.
    // g211-fps-main: a view copies a row for every entity in sight. The eye that drew from it is archived (odin-eye.js R3: Legacy is the scene, fed event by event through
    // session.due), so with no eye asking (presentSkills) none is built per frame: only when someone reads one (states.resume, link.view), and every SWEEP_TICKS, because
    // the same pass drops the corpses whose time is up (odin-entities.js values, expire).
    tick(t) {
      if (session?.isOpen() !== true) return;
      session.due(t);
      if (typeof eye()?.presentSkills !== 'function' && ++unread % SWEEP_TICKS) { lateAt = t; states.present(eye(), t, late); return; }
      seen = session.view(t);
      seenAt = t;
      states.present(eye(), t, seen); // S16-B: the state cues this tick applied go to the eye in this same frame
      // S15: the skill events (cast / use / gnd / unit) this tick applied, in this same frame and from this same pass (Legacy plays a skill as
      // its packet is applied: Entity.js onEntityCastSkill / onEntityUseSkill -> EffectManager.js:968-1036, :1524-1525 -> EffectManager.js:902).
      eye()?.presentSkills?.(whole(seen), t);
    },
    // The frame's drawing reuses its tick's pass.
    view(t) {
      const view = seen !== null && seenAt === t ? seen : session?.view(t) ?? CLOSED_VIEW;
      return whole(view);
    },
    accepting: () => session !== null,
    broken: () => broken,
    status: statusText,
    // web-perf-bisect r7: the stage left this session's map for a travel's destination (odin-rbl-stage prime) and the travel did not come (refused,
    // timed out): a new session, its base the map the hero is on, as after a Native close (nativeClosed).
    rebase() { if (!wanted || session === null) return; destroySession(); buildSession(); requestSend(true); },
    stateDiagnostics: () => states?.diagnostics() ?? null,
    isOpen: () => session?.isOpen() === true,
    diagnostics: () => ({ wanted, session: session !== null, held: held.length, heldBytes, heldItems, holding: holdTimer !== null,
      sentOn, nativeEye, lossy, broken, status: statusText(), request: request === null ? null : { on: request.on, answered: request.answered }, attempts, reasks, ...counts, result: session?.diagnostics().result ?? null,
      mapCells: cells?.state() ?? null, mapCellsFallback: cellsFallback }),
    destroy() {
      unsubscribe?.();
      cancelSend();
      clearRequest();
      destroySession();
    },
  };
}
