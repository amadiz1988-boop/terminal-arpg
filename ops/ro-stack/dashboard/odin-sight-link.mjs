// G8L-211 S11-A: the page's end of Native's sight lane. Loaded on the first open intent, so a closed eye costs one null check per frame.
// Native decides whether the eye is open (M51): a click only asks, and the session opens on the pushed state `f.eye`. Closing is local
// first, then best effort to Native. Legacy has no eye; the push -> handler shape follows its Engine/MapEngine/Entity.js (:293, :416).
import { commandOutcome } from './command-outcome.mjs';
import { commandAdmissionRefused, commandPath, requestCommandJson } from './command-post.mjs';
import { createSightSession } from './rift-viewer/rift-core.js';
import { stateFetch } from './state-write.mjs';

// conf/persistent_agent_commands.json:44 admits 2 odin_eye per second per character.
export const SEND_GAP_MS = 500;
// Case added by this project: base may beat eye:on while the owner is congested (Native persistent_agent_notify.hpp:1026-1031, 1769-1776).
// The hold uses the relay's per-viewer byte cap (notify-wire-protocol.md) and the timeline's queue cap, whichever is reached first.
export const HOLD_MAX_BYTES = 512 * 1024, HOLD_MAX_ITEMS = 4096, HOLD_WAIT_MS = 3000;
const TRACE_LIMIT = 16;
const encoder = new TextEncoder();

export function createOdinSightLink({ charId, viewerToken, ready, closeView, changed, notify, trace, commands }) {
  let wanted = false, session = null, nativeEye = null, lossy = false;
  let held = [], heldBytes = 0, heldItems = 0, holdTimer = null, seen = null, seenAt = null;
  let sentOn = null, lastSentAt = -Infinity, desired = null, sendTimer = null, fresh = false, lastOnId = null, onPending = false;
  const counts = { hold_dropped: 0, hold_oversize: 0, hold_expired: 0 }, traced = { hold_dropped: 0, hold_oversize: 0, hold_expired: 0 };
  const marked = new Set();

  // One record per metric per hold, and a page-long ceiling; counts keep the true totals.
  function mark(metric) {
    counts[metric] += 1;
    if (marked.has(metric) || traced[metric] >= TRACE_LIMIT) return;
    marked.add(metric); traced[metric] += 1;
    trace(metric, 1, { held: held.length, heldBytes });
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
    session = null;
    closing?.destroy();
  }
  function buildSession() {
    session = createSightSession({ onChange(open) {
      if (open) flush();
      changed();
    } });
    fresh = true; // Whatever Native sent earlier went to a destroyed session: this one needs its own base.
  }
  function flush() {
    const frames = held, incomplete = lossy;
    clearHold();
    lossy = false;
    for (const { frame, at } of frames) session.ingest(frame, at);
    // Dropped frames never come back, and the timeline now waits for a base: ask Native for one.
    if (incomplete) { fresh = true; requestSend(true); }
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

  function flushSend() {
    sendTimer = null;
    if (desired === null || (desired === sentOn && !(desired && fresh))) return;
    const on = desired, id = globalThis.crypto.randomUUID(), cid = charId(), token = viewerToken();
    if (!(cid > 0) || !token) return;
    fresh = false; sentOn = on; lastSentAt = performance.now();
    if (on) { lastOnId = id; onPending = true; }
    requestCommandJson(stateFetch, commandPath(cid), { method: 'POST', charId: cid, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'odin_eye', commandId: id, on, viewerToken: token }) })
      .catch(error => { if (commandAdmissionRefused(error)) refused(id, error.code); });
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
    sendTimer = null; desired = null;
  }
  // Native closed the eye, or refused to open it: the same local close, and nothing to tell Native.
  function closeLocally() {
    wanted = false;
    cancelSend();
    destroySession();
    closeView();
  }
  function refused(id, code) {
    if (id !== lastOnId || !wanted || session?.isOpen() === true) return;
    sentOn = false; onPending = false;
    closeLocally();
    notify(code);
  }
  const unsubscribe = commands?.subscribe?.((command) => {
    if (command?.action !== 'odin_eye') return;
    session?.applyResult(command);
    const outcome = commandOutcome(command);
    if (command.commandId === lastOnId && outcome !== 'PENDING' && outcome !== 'UNCERTAIN') onPending = false;
    if (outcome === 'REJECTED') refused(command.commandId, command.reasonCode);
  }) ?? null;

  return {
    setWanted(on) {
      if (on === wanted) return;
      wanted = on;
      if (on) {
        buildSession();
        // Still on at Native and no off on the way: only the base is missing, and the request below brings it.
        if (nativeEye === true && sentOn !== false) session.applyState({ eye: { on: true } });
        if (ready()) requestSend(true);
        return;
      }
      destroySession();
      if (sentOn === true || nativeEye === true) requestSend(false);
      else cancelSend();
    },
    // Pushed full/delta after the delta client accepted it. Absent key = unchanged; null = trimmed from a big full, Native sends it by delta.
    state(fields) {
      if (!fields || !Object.hasOwn(fields, 'eye') || fields.eye === null) return;
      const on = fields.eye?.on === true;
      nativeEye = on;
      if (!wanted) return;
      if (on) {
        // An off of ours is still ahead of this value: Native's answer to the on after it opens the eye instead.
        if (sentOn === false) return;
        // Rebuilt after the hold expired, or the stream came back with the eye on: this session has no base yet.
        const rebuilt = session === null;
        if (rebuilt) buildSession();
        if (rebuilt || sentOn === null) requestSend(true);
        session.applyState({ eye: fields.eye });
      } else if (session?.isOpen() === true) {
        // Native answers an on with its receipt first (process_odin_eye), so an off before that receipt is older than the on.
        if (onPending) return;
        sentOn = false;
        closeLocally();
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
        sentOn = false;
        closeLocally();
        return false;
      }
      return session.ingest(frame, at);
    },
    streamClosed() {
      cancelSend();
      destroySession();
      sentOn = null; nativeEye = null; lastOnId = null; onPending = false;
    },
    // Called from the eye's existing rAF. S11 consumes no cue (combat-timeline schedules numbers and sound), but undrained cues would fill the queue.
    tick(t) {
      if (session?.isOpen() !== true) return;
      session.due(t);
      seen = session.view(t);
      seenAt = t;
    },
    // A blocked timeline waits for its next base (rift-core): whoever draws never gets the half scene. The frame's drawing reuses its tick's pass.
    view(t) {
      const view = seen !== null && seenAt === t ? seen : session?.view(t) ?? null;
      return view?.blocked && view.entities.length ? { ...view, entities: [], units: [] } : view;
    },
    accepting: () => session !== null,
    isOpen: () => session?.isOpen() === true,
    diagnostics: () => ({ wanted, session: session !== null, held: held.length, heldBytes, heldItems, holding: holdTimer !== null,
      sentOn, nativeEye, lossy, ...counts, result: session?.diagnostics().result ?? null }),
    destroy() {
      unsubscribe?.();
      cancelSend();
      destroySession();
    },
  };
}
