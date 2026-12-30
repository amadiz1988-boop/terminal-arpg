// G8L-211 S11-A (M36): each guard of the eye's lane, removed at the call and changed in its body, must turn a public-entry scenario red.
// Files are rewritten in memory as the fixture serves them (the browser's equivalent of registerHooks): the tree is never touched.
// A ✖ printed by a scenario under a mutant is that mutant being caught, not a new red; this file's own verdict is the only result.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, test} from 'node:test';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {SCENARIOS} from './lib/odin-sight-scenarios.mjs';

const LINK = '/odin-sight-link.mjs', APP = '/app.js', EYE = '/odin-eye.js';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = file => readFileSync(new URL('.' + file, dash), 'utf8');
const PLAN3 = 'plan3 closing', PLAN6 = 'plan6 closed', EYE_FIRST = 'plan2 eye:on first', BASE_FIRST = 'plan2 base first', EXPIRE = 'plan2 three seconds',
  DEBOUNCE = 'plan1 rapid', RECONNECT = 'plan4 disconnect', GAP = 'plan5 ss gap', CONFIRMED = 'M51 CONFIRMED', REJECTED = 'M51 Native REJECTED', POST = 'M51 refused',
  UNKNOWN = 'M51 unknown', STALE = 'a duplicate', ITEMS = 'hold over 4096', BYTES = 'hold over 512', LATEST = 'plan2 hold keeps', NOBASE = 'plan2 event without',
  OFF = 'M51 Native eye off', END = 'Native end frame closes', OLDER = 'an eye off older', MISSING = 'section6-1 full without', NULL = 'section6-1 full with eye:null',
  BEFORE_ON = 'click before the first full that', HELD_CUT = 'disconnect while frames', REQUEST_CUT = 'disconnect between',
  SEND_CUT = 'disconnect while a debounced', CLOSE_CUT = 'closed during', BROKEN = 'broken sight', MODULE_LATE = 'closed again', MODULE_FAIL = 'module load failure',
  TICK = 'eye frame advances', REASK = 'plan1 on-off-on', END_HOLD = 'end frame while',
  PERF_FRAME = 'sim perf each eye frame', PERF_PACKET = 'sim perf an open eye', PERF_HOLD = 'sim perf a held packet', PERF_CLOSING = 'sim perf closing', PERF_CLOSED = 'sim perf a page never opened';
// [guard, file, anchor, replacement, scenario that must go red]
const REBASE = 'r7 travel cover lifted';
const MUTANTS = [
  // web-perf-bisect r7: a cover lifted with no travel brings the eye's map back (app.js roTravelCover.lifted -> odin-sight-link rebase)
  ['r7 rebase: does nothing', LINK, `rebase() { if (!wanted || session === null) return; destroySession(); buildSession(); requestSend(true); },`, `rebase() {},`, REBASE],
  ['r7 rebase: keeps the old session', LINK, `return; destroySession(); buildSession(); requestSend(true); },`, `return; requestSend(true); },`, REBASE],
  ['r7 lifted: not wired', APP, `lifted: () => { if (odinRblStage?.active?.() === false) odinSightLink?.rebase?.(); },`, `lifted: () => {},`, REBASE],
  ['r7 lifted: asks while the stage shows the map', APP, `if (odinRblStage?.active?.() === false) odinSightLink?.rebase?.();`, `odinSightLink?.rebase?.();`, REBASE],
  // sight listener
  ['closed frame parse: delete the check', APP, `stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;`, `stateStreamSession.isTaken()) return;\n    let data;`, PLAN6],
  ['closed frame parse: accepting always true', LINK, `accepting: () => session !== null,`, `accepting: () => true,`, PLAN3],
  ['cid guard: delete', APP, `Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;\n    heard();\n    globalThis.roOdinSight.frame`, `Array.isArray(data)) return;\n    heard();\n    globalThis.roOdinSight.frame`, BROKEN],
  ['listener: delete the forward', APP, `globalThis.roOdinSight.frame(data, performance.now(), event.data);`, ``, EYE_FIRST],
  // f.eye routing
  ['eye routing: delete the call', APP, `if (result === 'full' || result === 'applied') globalThis.roOdinSight?.state?.(data.f);`, ``, EYE_FIRST],
  ['eye routing: not gated on the delta client', APP, `if (result === 'full' || result === 'applied') globalThis.roOdinSight?.state?.(data.f);`, `globalThis.roOdinSight?.state?.(data.f);`, STALE],
  ['eye:null: delete the check', LINK, `&& fields.eye !== null;`, `;`, NULL],
  ['missing eye: delete the check', LINK, `Boolean(fields) && Object.hasOwn(fields, 'eye') && fields.eye !== null;`, `Boolean(fields) && fields.eye !== null;`, MISSING],
  // full before send
  ['ready: delete the mark', APP, `if (result === 'full') stream.fullSeen = true;`, ``, 'plan1 click sends'],
  ['ready: always ready', APP, `ready: () => stateStream?.fullSeen === true,`, `ready: () => true,`, 'click while disconnected'],
  ['ready: delete the check', LINK, `if (ready()) requestSend(true);`, `requestSend(true);`, 'click while disconnected'],
  // lifecycle
  ['intent: delete from open', EYE, `      remember(st.full ? 2 : 1); safe(() => options.onIntent?.(true));`, `      remember(st.full ? 2 : 1);`, 'plan1 click sends'],
  ['intent: delete from close', EYE, `      remember(0); safe(() => options.onIntent?.(false));`, `      remember(0);`, PLAN3],
  ['intent: app ignores it', APP, `onIntent: on => { if (on) primeOdinMusic(); odinSightIntent(on); },`, `onIntent: () => {},`, 'plan1 click sends'],
  ['close: keep the session', LINK, `      destroySession();\n      if (sentOn === true || nativeEye === true) requestSend(false);`, `      if (sentOn === true || nativeEye === true) requestSend(false);`, PLAN3],
  ['close: destroy leaves the hold', LINK, `    seen = null;\n    clearHold();\n`, `    seen = null;\n`, HELD_CUT],
  ['close: destroy keeps the old session open', LINK, `    session = null;\n    closing?.destroy();`, `    closing?.destroy();`, PLAN3],
  ['close: no off to Native', LINK, `if (sentOn === true || nativeEye === true) requestSend(false);`, ``, PLAN3],
  ['stream close: delete from temporary close', APP, `commandReplayClient.value?.closed?.(true); stateStream?.close(); stateStream = null;\n  globalThis.roOdinSight?.streamClosed?.();`, `commandReplayClient.value?.closed?.(true); stateStream?.close(); stateStream = null;`, STALE],
  ['stream close: delete from the final close', APP, `commandReplayClient.value?.closed?.(); stateStream?.close(); stateStream = null;\n  globalThis.roOdinSight?.streamClosed?.();`, `commandReplayClient.value?.closed?.(); stateStream?.close(); stateStream = null;`, 'another page taking'],
  ['stream close: keeps the sent flag', LINK, `sentOn = null; nativeEye = null; attempts = 0;`, `nativeEye = null; attempts = 0;`, RECONNECT],
  ['stream close: keeps the session', LINK, `    streamClosed() {\n      cancelSend();\n      clearRequest();\n      destroySession();`, `    streamClosed() {\n      cancelSend();\n      clearRequest();`, HELD_CUT],
  ['stream close: keeps the debounced send', LINK, `    streamClosed() {\n      cancelSend();\n`, `    streamClosed() {\n`, SEND_CUT],
  // M51
  ['M51: click opens locally', LINK, `        if (ready()) requestSend(true);\n        return;`, `        session.applyState({ eye: { on: true } });\n        if (ready()) requestSend(true);\n        return;`, 'plan1 click sends'],
  ['M51: CONFIRMED opens locally', LINK, `    const outcome = commandOutcome(command);`, `    const outcome = commandOutcome(command);\n    if (outcome === 'CONFIRMED') session?.applyState({ eye: { on: true } });`, CONFIRMED],
  ['M51: REJECTED ignored', LINK, `    if (outcome !== 'CONFIRMED') requestFailed(request.id, command.reasonCode, outcome === 'REJECTED' && command.reasonCode !== RATE_LIMITED);\n    else if`, `    if (outcome === 'CONFIRMED') if`, REJECTED],
  ['M51: refused POST ignored', LINK, `.catch(error => requestFailed(id, error?.code, commandAdmissionRefused(error) && error?.code !== RATE_LIMITED));`, `.catch(() => {});`, POST],
  ['M51: any POST failure treated as refused', LINK, `commandAdmissionRefused(error) && error?.code !== RATE_LIMITED));`, `true));`, UNKNOWN],
  ['M51: refusal not said', LINK, `    notify(final ? code : GAVE_UP_CODE);\n`, ``, REJECTED],
  ['M51: refusal keeps the eye', LINK, `    attempts = 0;\n    closeLocally();\n`, `    attempts = 0;\n`, REJECTED],
  ['M51: result of an older on closes', LINK, `if (request?.id !== id) return;`, `if (request === null) return;`, 'a late POST failure'],
  ['eye off: ignored', LINK, `      } else if (session?.isOpen() === true) {\n        nativeClosed();\n`, `      } else if (session?.isOpen() === true) {\n`, OFF],
  ['end frame: ignored', LINK, `      if (frame.k === 'end') {\n        nativeClosed();\n        return false;\n      }\n`, ``, END],
  ['older eye off: closes', LINK, `    if (request?.on === true && !request.answered) { session?.applyState({ eye: { on: false } }); return; }\n`, ``, OLDER],
  ['older eye on: opens', LINK, `        if (sentOn === false) return;\n`, ``, OLDER],
  ['receipt: never settles', LINK, `    else if (request.on) request.answered = true;\n    else clearRequest();`, `    else if (!request.on) clearRequest();`, 'receipt and eye'],
  // resend
  ['send: delete the duplicate check', LINK, `    if (desired === false && sentOn === false) return;\n`, ``, 'plan1 off-on-off'],
  ['reconnect off: no resend', LINK, `// A new owner never inherits the eye: rebuild and ask once per stream (sight-contract.md §6.1).\n        if (session === null) buildSession();\n        requestSend(true);`, `// A new owner never inherits the eye: rebuild and ask once per stream (sight-contract.md §6.1).\n        if (session === null) buildSession();`, RECONNECT],
  ['reconnect off: resend every full', LINK, `      } else if (sentOn === null) {`, `      } else {`, EXPIRE],
  ['reconnect on: no base request', LINK, `if (rebuilt || sentOn === null) requestSend(true);`, ``, BEFORE_ON],
  ['expired on: no rebuild', LINK, `        if (rebuilt) buildSession();\n`, `        if (rebuilt) return;\n`, EXPIRE],
  // debounce
  ['debounce: a timer per request', LINK, `    if (sendTimer !== null) return;\n`, ``, 'on-off-on inside the gap sends one'],
  ['cancel: the timer keeps running', LINK, `    if (sendTimer !== null) clearTimeout(sendTimer);\n    sendTimer = null;\n  }\n  // Every way`, `    sendTimer = null;\n  }\n  // Every way`, 'the close at the re-ask'],
  ['close: a queued on still leaves', LINK, `    wanted = false;\n    cancelSend();\n`, `    wanted = false;\n`, 'the close at the re-ask'],
  ['flush: a refused base ends the request', LINK, `if (session.ingest(frame, at) && frame.k === 'base') base = true;`, `{ session.ingest(frame, at); if (frame.k === 'base') base = true; }`, 'a held base the timeline'],
  ['flush: the loss asks again', LINK, `    clearHold();\n    lossy = false;\n    let base = false;`, `    clearHold();\n    let base = false;`, "the hold's loss asks once"],
  ['eye off: a never-opened eye counts as closed', LINK, `} else if (session?.isOpen() === true) {`, `} else if (session !== null) {`, 'an eye off on an eye that never'],
  ['reask: the window ends a moment late', LINK, `at - reaskWindowFrom >= REASK_WINDOW_MS`, `at - reaskWindowFrom > REASK_WINDOW_MS`, 'the re-ask window ends'],
  ['reask: a new intent keeps the old window', LINK, `attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;\n      if (on) {`, `attempts = 0; reasks = 0;\n      if (on) {`, 'a new intent starts a re-ask'],
  ['reask: a new stream keeps the old window', LINK, `sentOn = null; nativeEye = null; attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;`, `sentOn = null; nativeEye = null; attempts = 0; reasks = 0;`, 'a new stream starts a re-ask'],
  ['frame: any accepted frame ends the request', LINK, `if (accepted && frame.k === 'base') baseArrived();`, `if (accepted) baseArrived();`, 'a flip inside the send gap'],
  ['facade: accepting is not strict', APP, `accepting: () => odinSightLink?.accepting() === true,`, `accepting: () => odinSightLink?.accepting(),`, 'the accepting query is a strict false'],
  ['eye off: the closed session lives on', LINK, `    reasks += 1;\n    destroySession();\n    buildSession();\n`, `    reasks += 1;\n    session?.applyState({ eye: { on: false } });\n`, 'a session Native closed is gone'],
  ['receipt: a Native off still waits for the base', LINK, `if (request?.on === true && !request.answered) {`, `if (request?.on === true) {`, 'after the receipt a Native off'],
  ['debounce: send at once', LINK, `    if (wait <= 0) flushSend();\n    else sendTimer = setTimeout(flushSend, wait);`, `    flushSend();`, DEBOUNCE],
  ['debounce: gap 100 ms', LINK, `export const SEND_GAP_MS = 500;`, `export const SEND_GAP_MS = 100;`, DEBOUNCE],
  ['debounce: first of the burst wins', LINK, `  function requestSend(on) {\n    desired = on;\n    if (sendTimer !== null) return;`, `  function requestSend(on) {\n    if (sendTimer !== null) return;\n    desired = on;`, REASK],
  // hold
  ['hold: not flushed on open', LINK, `      if (open) flush();\n`, ``, BASE_FIRST],
  ['hold: flushed backwards', LINK, `for (const { frame, at } of frames) if`, `for (const { frame, at } of frames.reverse()) if`, BASE_FIRST],
  ['hold: closed frames skip the hold', LINK, `if (session.isOpen() !== true) return hold(frame, at, raw);`, `if (session.isOpen() !== true) return false;`, BASE_FIRST],
  ['hold: new base keeps the old one', LINK, `if (frame.k === 'base') { clearHold(); lossy = false; }\n`, ``, LATEST],
  ['hold: events without a base', LINK, `if (frame.k !== 'base' && !held.length) return false; // Events belong to the base they follow.\n`, ``, NOBASE],
  ['hold: end ignored', LINK, `    if (frame.k === 'end') { clearHold(); lossy = false; return false; }\n`, ``, END_HOLD],
  ['hold cap: delete', LINK, `    while (held.length > 1 && (heldBytes > HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();\n`, ``, ITEMS],
  ['hold cap: bytes only', LINK, `(heldBytes > HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();`, `heldBytes > HOLD_MAX_BYTES) dropOldestEvent();`, ITEMS],
  ['hold cap: items only', LINK, `(heldBytes > HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();`, `heldItems > HOLD_MAX_ITEMS) dropOldestEvent();`, BYTES],
  ['hold cap: drops the base', LINK, `const [dropped] = held.splice(1, 1);`, `const [dropped] = held.splice(0, 1);`, ITEMS],
  ['hold cap: no trace', LINK, `    lossy = true;\n    mark('hold_dropped');`, `    lossy = true;\n    counts.hold_dropped += 1;`, ITEMS],
  ['hold cap: trace every drop', LINK, `if (marked.has(metric) || traced[metric] >= TRACE_LIMIT) return;`, `if (traced[metric] >= TRACE_LIMIT) return;`, 'hold over 4096 many'],
  ['hold cap: no new base requested', LINK, `    if (incomplete) requestSend(true);\n`, ``, ITEMS],
  ['hold oversize: kept', LINK, `    if (bytes > HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true; mark('hold_oversize'); return false; }\n`, ``, BYTES],
  ['hold timer: never set', LINK, `    holdTimer ??= setTimeout(expireHold, HOLD_WAIT_MS);\n`, ``, EXPIRE],
  ['hold timer: expiry keeps the session', LINK, `    mark('hold_expired');\n    destroySession();`, `    mark('hold_expired');`, EXPIRE],
  ['hold timer: expiry keeps the frames', LINK, `    mark('hold_expired');\n    destroySession();`, `    mark('hold_expired');\n    session = null;`, EXPIRE],
  ['hold timer: no trace', LINK, `    mark('hold_expired');\n`, `    counts.hold_expired += 1;\n`, EXPIRE],
  ['hold timer: 1000 ms', LINK, `HOLD_WAIT_MS = 3000;`, `HOLD_WAIT_MS = 1000;`, EXPIRE],
  ['hold timer: clear leaves it running', LINK, `    if (holdTimer !== null) clearTimeout(holdTimer);\n    holdTimer = null;\n  }\n  function destroySession`, `  }\n  function destroySession`, BASE_FIRST],
  // per-frame and scene. R3 (G8L-211 A1): 'scene: not told about the change' (link changed()) and 'scene: app does not forward the change' (app.js
  // changed -> sightChanged) only reached the self-written scene's redraw, archived with it (scripts/archive/self-written/); retired.
  // Also retired, each read only by that scene: 'scene: not gated on the lane' (st.sightAt is written, no live reader), 'perf frame: the drawing does its
  // own pass' (the eye frame no longer asks the view a second time) and 'gap link.destroy.call.del' (only the scene held the old session after the drop).
  ['frame: delete the eye call', EYE, `if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }`, ``, TICK],
  ['frame: app ignores it', APP, `tick: t => odinSightLink?.tick(t),`, `tick: () => {},`, 'eye frame advances queue'],
  ['view: half scene shown', LINK, `return view.blocked && view.entities.length ? { ...view, entities: [], units: [] } : view;`, `return view;`, GAP],
  // simulated per-frame and per-packet work (DECISIONS 11/06)
  ['perf frame: the eye ticks twice', EYE, `try { options.sightFrame(t); } catch`, `try { options.sightFrame(t); options.sightFrame(t); } catch`, PERF_FRAME],
  ['perf frame: due twice', LINK, `      session.due(t);\n`, `      session.due(t);\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: view twice', LINK, `      seen = session.view(t);\n`, `      seen = session.view(t);\n      session.view(t);\n`, PERF_FRAME],
  ['perf frame: reads layout', LINK, `      session.due(t);\n`, `      document.body.getBoundingClientRect();\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: starts a timer', LINK, `      session.due(t);\n`, `      setTimeout(() => {}, 0);\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: runs before the eye opens', LINK, `    tick(t) {\n      if (session?.isOpen() !== true) return;\n`, `    tick(t) {\n      if (session === null) return;\n`, PERF_HOLD],
  ['perf packet: parsed twice', APP, `globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;\n    try {data = JSON.parse(event.data);} catch {return;}`, `globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;\n    try {JSON.parse(event.data); data = JSON.parse(event.data);} catch {return;}`, PERF_PACKET],
  ['perf packet: reads layout', APP, `    heard();\n    globalThis.roOdinSight.frame(data`, `    document.body.getBoundingClientRect();\n    heard();\n    globalThis.roOdinSight.frame(data`, PERF_PACKET],
  ['perf packet: open path measures bytes', LINK, `      const accepted = session.ingest(frame, at);\n`, `      encoder.encode(raw);\n      const accepted = session.ingest(frame, at);\n`, PERF_PACKET],
  ['perf hold: measures bytes twice', LINK, `const bytes = encoder.encode(raw).length,`, `encoder.encode(raw);\n    const bytes = encoder.encode(raw).length,`, PERF_HOLD],
  ['perf closing: session keeps running', LINK, `      destroySession();\n      if (sentOn === true || nativeEye === true) requestSend(false);`, `      if (sentOn === true || nativeEye === true) requestSend(false);`, PERF_CLOSING],
  ['perf closing: frames still parsed', LINK, `accepting: () => session !== null,`, `accepting: () => true,`, PERF_CLOSING],
  ['perf closed page: frames parsed', APP, `stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;`, `stateStreamSession.isTaken()) return;\n    let data;`, PERF_CLOSED],
  // module load
  ['module: failed load is remembered', APP, `    odinSightLoad = null; // The next open intent asks for the module again.\n`, ``, MODULE_FAIL],
  ['module: intent while loading lost', APP, `    odinSightLink.setWanted(odinSightWanted);\n`, `    odinSightLink.setWanted(true);\n`, MODULE_LATE],
  ['closed load: module loaded up front', APP, `function odinSightIntent(on) {\n  odinSightWanted = on;`, `import('./odin-sight-link.mjs');\nfunction odinSightIntent(on) {\n  odinSightWanted = on;`, PLAN6],
  ['closed during disconnect: stays wanted', LINK, `      wanted = on;\n      attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;\n      if (on) {`, `      wanted = true;\n      attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;\n      if (on) {`, CLOSE_CUT],
  ['disconnect between: no second ask', LINK, `      } else if (sentOn === null) {`, `      } else if (false) {`, REQUEST_CUT],
  // --- PR #589 review MAJOR-5: its 32 survivors that were real gaps, under their review ids (a row without a mutant here: see REPORT-r3.md).
  ['gap link.clearHold.timer.del', LINK, `    if (holdTimer !== null) clearTimeout(holdTimer);\n`, ``, 'hold timer ends'],
  ['gap link.clearHold.timer.cond', LINK, `if (holdTimer !== null) clearTimeout(holdTimer);`, `if (holdTimer === null) clearTimeout(holdTimer);`, 'hold timer ends'],
  ['gap link.mark.ceiling.cond', LINK, `if (marked.has(metric) || traced[metric] >= TRACE_LIMIT) return;`, `if (marked.has(metric)) return;`, 'hold traces stop'],
  ['gap link.destroy.lossy.del', LINK, `    clearHold();\n    lossy = false;\n    const closing = session;`, `    clearHold();\n    const closing = session;`, 'destroying a session'],
  ['gap link.hold.oversize.bytes-ge', LINK, `if (bytes > HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true;`, `if (bytes >= HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true;`, 'hold byte limit'],
  ['gap link.hold.oversize.items-ge', LINK, `if (bytes > HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true;`, `if (bytes > HOLD_MAX_BYTES || items >= HOLD_MAX_ITEMS) { lossy = true;`, 'hold item limit'],
  ['gap link.hold.cap.floor', LINK, `while (held.length > 1 && (heldBytes`, `while (held.length > 2 && (heldBytes`, 'hold total'],
  ['gap link.hold.cap.bytes-ge', LINK, `(heldBytes > HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();`, `(heldBytes >= HOLD_MAX_BYTES || heldItems > HOLD_MAX_ITEMS)) dropOldestEvent();`, 'hold total'],
  ['gap link.send.id.del', LINK, `    if (!(cid > 0) || !token) return;\n`, ``, 'no viewer token'],
  ['gap link.send.id.cid', LINK, `if (!(cid > 0) || !token) return;`, `if (!token) return;`, 'no character yet'],
  ['gap link.send.id.token', LINK, `if (!(cid > 0) || !token) return;`, `if (!(cid > 0)) return;`, 'no viewer token'],
  ['gap link.refused.guard.wanted (closing forgets the on)', LINK, `      if (request?.on !== false) clearRequest();\n`, ``, 'closed with the on still open'],
  ['gap link.refused.guard.open (a base ends the on)', LINK, `      if (accepted && frame.k === 'base') baseArrived();\n`, ``, 'a late refusal'],
  ['gap link.sub.settle.id', LINK, `if (request === null || command.commandId !== request.id) return;`, `if (request === null) return;`, 'a receipt of another'],
  ['gap link.sub.settle.uncertain', LINK, `if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return;`, `if (outcome === 'PENDING') return;`, 'an uncertain'],
  ['gap link.sub.result.del', LINK, `    session?.applyResult(command);\n`, ``, 'request failed with the session open: rate'],
  ['gap link.wanted.off.native', LINK, `if (sentOn === true || nativeEye === true) requestSend(false);`, `if (sentOn === true) requestSend(false);`, 'closed when only'],
  ['gap link.wanted.off.else', LINK, `      else cancelSend();\n`, ``, 'closed with an on still'],
  ['gap link.state.guard.fields', LINK, `Boolean(fields) && Object.hasOwn(fields, 'eye')`, `Object.hasOwn(fields, 'eye')`, 'a refused off goes'],
  ['gap link.wanted.reopen.del', LINK, `    if (nativeEye === true && sentOn !== false) session.applyState({ eye: { on: true } });\n`, ``, 'off then on inside'],
  ['gap link.wanted.same.del', LINK, `      if (on === wanted) return;\n`, ``, 'a repeated open'],
  ['gap link.closed.native.del', LINK, `sentOn = null; nativeEye = null; attempts = 0;`, `sentOn = null; attempts = 0;`, 'a reconnected page'],
  ['gap link.closed.pending.del', LINK, `      cancelSend();\n      clearRequest();\n      destroySession();\n      sentOn = null;`, `      cancelSend();\n      destroySession();\n      sentOn = null;`, 'disconnect with a request'],
  ['gap app.intent.off.del', APP, `  if (!on) return;\n  odinSightLoad ??=`, `  odinSightLoad ??=`, 'closing after a failed'],
  ['gap app.intent.load.once', APP, `  odinSightLoad ??= import('./odin-sight-link.mjs')`, `  odinSightLoad = import('./odin-sight-link.mjs')`, 'clicks while the module'],
  ['gap app.sight.guard.data', APP, `if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;\n    heard();\n    globalThis.roOdinSight.frame`, `if (typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;\n    heard();\n    globalThis.roOdinSight.frame`, 'the JSON value null'],
  ['gap app.sight.heard.del', APP, `    heard();\n    globalThis.roOdinSight.frame(data`, `    globalThis.roOdinSight.frame(data`, 'a sight frame counts'],
  ['gap eye.frame.tick.nocatch', EYE, `if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }`, `if (options.sightFrame) options.sightFrame(t);`, 'a failing lane'],
  // --- The request lifecycle (MAJOR-1, MAJOR-2, MINOR-1): one judgement, one mutant.
  ['request: a timer outlives the request', LINK, `    if (requestTimer !== null) clearTimeout(requestTimer);\n`, ``, 'closed while the retry'],
  ['request: timer check inverted', LINK, `if (requestTimer !== null) clearTimeout(requestTimer);`, `if (requestTimer === null) clearTimeout(requestTimer);`, 'closed while the retry'],
  ['request: the base does not end it', LINK, `  function baseArrived() {\n    clearRequest();\n`, `  function baseArrived() {\n`, 'the base stops'],
  ['request: the base does not refill the tries', LINK, `    clearRequest();\n    attempts = 0;\n  }`, `    clearRequest();\n  }`, 'the base stops'],
  ['request: a base from the hold does not end it', LINK, `    if (base) baseArrived();\n`, ``, 'a base from the hold'],
  ['request: any base ends it, refused or not', LINK, `if (accepted && frame.k === 'base') baseArrived();`, `if (frame.k === 'base') baseArrived();`, 'a base the timeline'],
  ['request: tries are not counted', LINK, `    attempts += 1;\n`, ``, 'nothing answers'],
  ['request: no deadline', LINK, `    requestTimer = setTimeout(() => requestFailed(id, GAVE_UP_CODE, false), REQUEST_SETTLE_MS);\n`, ``, 'nothing answers'],
  ['request: deadline 4 s', LINK, `REQUEST_SETTLE_MS = 5000`, `REQUEST_SETTLE_MS = 4000`, 'nothing answers'],
  ['request: 4 tries', LINK, `REQUEST_MAX_ATTEMPTS = 3`, `REQUEST_MAX_ATTEMPTS = 4`, 'request failed with the session open: lost'],
  ['request: 2 tries', LINK, `REQUEST_MAX_ATTEMPTS = 3`, `REQUEST_MAX_ATTEMPTS = 2`, 'request failed with the session open: lost'],
  ['request: limit off by one', LINK, `if (!final && attempts < REQUEST_MAX_ATTEMPTS) {`, `if (!final && attempts <= REQUEST_MAX_ATTEMPTS) {`, 'request failed with the session open: lost'],
  ['request: retry gap 500 ms', LINK, `REQUEST_RETRY_GAP_MS = 1000`, `REQUEST_RETRY_GAP_MS = 500`, 'request failed with the session open: rate'],
  ['request: a refused rate limit is final', LINK, `commandAdmissionRefused(error) && error?.code !== RATE_LIMITED));`, `commandAdmissionRefused(error)));`, 'request failed with the session open: a refused'],
  ['request: a rate-limit receipt is final', LINK, `outcome === 'REJECTED' && command.reasonCode !== RATE_LIMITED);`, `outcome === 'REJECTED');`, 'request failed with the session open: rate'],
  ['request: an unknown close is final', LINK, `outcome === 'REJECTED' && command.reasonCode !== RATE_LIMITED);`, `command.reasonCode !== RATE_LIMITED);`, 'an unknown-closed'],
  ['request: every failure is retried', LINK, `if (!final && attempts < REQUEST_MAX_ATTEMPTS) {`, `if (attempts < REQUEST_MAX_ATTEMPTS) {`, 'request failed with the session open: a refusal'],
  ['request: retry builds no session', LINK, `        if (session === null) buildSession();\n        requestSend(true);\n      }, REQUEST_RETRY_GAP_MS);`, `        requestSend(true);\n      }, REQUEST_RETRY_GAP_MS);`, 'the hold ran out'],
  ['request: retry sends nothing', LINK, `        if (session === null) buildSession();\n        requestSend(true);\n      }, REQUEST_RETRY_GAP_MS);`, `        if (session === null) buildSession();\n      }, REQUEST_RETRY_GAP_MS);`, 'request failed with the session open: rate'],
  ['request: giving up leaves no trace', LINK, `    if (!final) mark('request_gave_up');\n`, ``, 'request failed with the session open: lost'],
  ['request: a refusal also traces giving up', LINK, `if (!final) mark('request_gave_up');`, `mark('request_gave_up');`, 'request failed with the session open: a refusal'],
  // 統推掃尾 V4 (user 12/15 R3): retries used up = broken (維護中); the status line; the server-wide switch
  ['maintenance: giving up is not broken', LINK, `    if (!final) setBroken(true);`, ``, 'sight status'],
  ['maintenance: the Native-close limit is not broken', LINK, `      notify(GAVE_UP_CODE);\n      setBroken(true);`, `      notify(GAVE_UP_CODE);`, 'Native closing again'],
  ['maintenance: a new stream does not end it', LINK, `if (broken && (afterStreamClose || (pushed && nativeEye) || moved)) setBroken(false);`, `if (broken && ((pushed && nativeEye) || moved)) setBroken(false);`, 'request failed with the session open: lost three times'],
  // ui-fixes (R49): the hero pushed on another map ends 維護中; the same map or no map does not
  ['maintenance: another map does not end it', LINK, `if (broken && (afterStreamClose || (pushed && nativeEye) || moved)) setBroken(false);`, `if (broken && (afterStreamClose || (pushed && nativeEye))) setBroken(false);`, 'map change ends'],
  ['maintenance: any map push ends it', LINK, `map !== null && lastMap !== null && map !== lastMap;`, `map !== null;`, 'map change ends'],
  ['maintenance: the map is never remembered', LINK, `      if (map !== null) lastMap = map;
`, ``, 'map change ends'],
  ['status: the retry in flight is counted one too many', LINK, `const retries = retryGap ? attempts : attempts - 1;`, `const retries = attempts;`, 'sight status'],
  ['status: no wait text for the first try', LINK, `: '連線中';\n  }`, `: null;\n  }`, 'sight status'],
  ['maintenance flag: the heartbeat is not read', APP, `globalThis.roOdinSight?.maintenanceFlag?.(data.eyeMaint === 1);`, ``, 'server-wide'],
  ['maintenance flag: the eye is not told', APP, `odinEyeMaintFlag = on; odinDamageView?.maintenanceChanged?.(); },`, `odinEyeMaintFlag = on; },`, 'server-wide'],
  ['maintenance: the eye does not ask the link', APP, `maintenance: () => odinEyeMaintFlag || odinSightLink?.broken() === true,`, `maintenance: () => odinEyeMaintFlag,`, 'request failed with the session open: lost three times'],
  ['request: giving up keeps the tries used', LINK, `    attempts = 0;\n    closeLocally();`, `    closeLocally();`, 'after giving up'],
  ['request: gave-up text not used', LINK, `notify(final ? code : GAVE_UP_CODE);`, `notify(code);`, 'request failed with the session open: lost'],
  ['request: refusal says the generic text', LINK, `notify(final ? code : GAVE_UP_CODE);`, `notify(GAVE_UP_CODE);`, REJECTED],
  ['request: Native left on after giving up', LINK, `    if (nativeEye === true) requestSend(false);\n  }\n  // Native closed`, `  }\n  // Native closed`, 'request failed with the session open: lost'],
  ['request: an off after every refusal', LINK, `    if (nativeEye === true) requestSend(false);\n  }\n  // Native closed`, `    requestSend(false);\n  }\n  // Native closed`, 'a refused on, then Native'],
  ['request: an off failure is treated as an on', LINK, `    if (!on) {\n`, `    if (false) {\n`, 'a refused off goes'],
  ['request: a failed off is forgotten', LINK, `      sentOn = null;\n      return;`, `      return;`, 'a refused off goes'],
  ['request: a Native close leaves the retry running', LINK, `    cancelSend();\n    clearRequest();\n    destroySession();\n    closeView();`, `    cancelSend();\n    destroySession();\n    closeView();`, 'Native closing again'],
  ['request: Native close while pending ignored (MAJOR-2)', LINK, `{ session?.applyState({ eye: { on: false } }); return; }`, `return;`, 'Native off while an on'],
  ['request: end frame while pending ignored', LINK, `      if (frame.k === 'end') {\n        nativeClosed();\n        return false;\n      }\n`, `      if (frame.k === 'end') return false;\n`, 'Native end frame while'],
  ['request: answered is not looked at', LINK, `if (request?.on === true && !request.answered) {`, `if (request?.on === true) {`, 'after the receipt'],
  ['request: Native close forgets it closed', LINK, `    nativeEye = false; // An end frame says so before the eye delta does.\n`, ``, 'Native end frame on an open'],
  ['request: a pending receipt counts as an answer', LINK, `if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return;`, `if (outcome === 'UNCERTAIN') return;`, 'an uncertain'],
  ['request: a confirmed off stays open', LINK, `    else if (request.on) request.answered = true;\n    else clearRequest();`, `    else if (request.on) request.answered = true;`, 'a confirmed off'],
  ['request: a new intent keeps the tries used', LINK, `      wanted = on;\n      attempts = 0; reasks = 0;`, `      wanted = on;\n      reasks = 0;`, 'a new open intent'],
  ['request: closing keeps a waiting retry', LINK, `if (request?.on !== false) clearRequest();`, `if (request?.on === true) clearRequest();`, 'closed while the retry'],
  ['request: closing forgets an open off', LINK, `if (request?.on !== false) clearRequest();`, `clearRequest();`, 'an open off survives'],
  ['request: a new stream keeps the tries used', LINK, `sentOn = null; nativeEye = null; attempts = 0;`, `sentOn = null; nativeEye = null;`, 'a new stream gets'],
  ['off again: no resend on a push', LINK, `        if (nativeEye === true && attempts < REQUEST_MAX_ATTEMPTS) requestSend(false);\n`, ``, 'a refused off goes'],
  ['off again: not asking whether Native is on', LINK, `if (nativeEye === true && attempts`, `if (attempts`, 'a refused off, then Native'],
  ['off again: no limit', LINK, ` && attempts < REQUEST_MAX_ATTEMPTS) requestSend(false);`, `) requestSend(false);`, 'a refused off stops'],
  ['state: no eye still acts', LINK, `      if (!pushed) return;\n`, ``, MISSING],
  // --- The lines this round rewrote that the review had caught: their judgements stay covered.
  ['rewritten: any eye value opens', LINK, `if (pushed) nativeEye = fields.eye?.on === true;`, `if (pushed) nativeEye = Boolean(fields.eye);`, EXPIRE],
  ['rewritten: the value is not recorded', LINK, `      if (pushed) nativeEye = fields.eye?.on === true;\n`, ``, STALE],
  ['rewritten: every push counts as an eye value', LINK, `const pushed = Boolean(fields) && Object.hasOwn(fields, 'eye') && fields.eye !== null;`, `const pushed = true;`, MISSING],
  ['rewritten: a closed eye still follows pushes', LINK, `      if (!wanted) {\n`, `      if (false) {\n`, CLOSE_CUT],
  ['rewritten: an open eye ignores pushes', LINK, `      if (!wanted) {\n`, `      if (wanted) {\n`, EYE_FIRST],
  ['rewritten: on and off swapped', LINK, `      if (nativeEye) {\n`, `      if (!nativeEye) {\n`, EYE_FIRST],
  ['rewritten: a whole hold asks again', LINK, `if (incomplete) requestSend(true);`, `if (!incomplete) requestSend(true);`, 'a whole hold opens'],
  ['rewritten: end test inverted', LINK, `      if (frame.k === 'end') {\n        nativeClosed();`, `      if (frame.k !== 'end') {\n        nativeClosed();`, EYE_FIRST],
  ['rewritten: the gap is not recorded', LINK, `    sentOn = on; lastSentAt = performance.now();\n`, `    sentOn = on;\n`, DEBOUNCE],
  ['rewritten: the sent intent is not recorded', LINK, `    sentOn = on; lastSentAt = performance.now();\n`, `    lastSentAt = performance.now();\n`, 'plan1 off-on-off'],
  ['rewritten: an off is never sent', LINK, `if (desired === false && sentOn === false) return;`, `if (desired === false) return;`, PLAN3],
  ['rewritten: an on after an off is never sent', LINK, `if (desired === false && sentOn === false) return;`, `if (sentOn === false) return;`, OLDER],
  ['rewritten: open and close swapped', LINK, `reaskWindowFrom = -Infinity;\n      if (on) {\n`, `reaskWindowFrom = -Infinity;\n      if (!on) {\n`, 'plan1 click sends'],
  ['rewritten: refusal test inverted', LINK, `.catch(error => requestFailed(id, error?.code, commandAdmissionRefused(error) &&`, `.catch(error => requestFailed(id, error?.code, !commandAdmissionRefused(error) &&`, POST],
  ['rewritten: reconnect asks without a session', LINK, `// A new owner never inherits the eye: rebuild and ask once per stream (sight-contract.md §6.1).\n        if (session === null) buildSession();\n`, `// A new owner never inherits the eye: rebuild and ask once per stream (sight-contract.md §6.1).\n`, RECONNECT],
  ['rewritten: closing path drops the session', LINK, `    clearRequest();\n    destroySession();\n    closeView();`, `    clearRequest();\n    closeView();`, REJECTED],
  // --- MINOR-2.
  ['intent: app clears it', APP, `closeView: () => odinDamageView?.closeKeepingIntent(),`, `closeView: () => odinDamageView?.close(),`, REJECTED],
  ['intent: eye clears it anyway', EYE, `closeKeepingIntent: () => { const kept = readStored(storage); close(); remember(kept); },`, `closeKeepingIntent: () => { close(); },`, REJECTED],
  // R4: Native's close with the intent still up.
  ['reask: no new on', LINK, `    buildSession();\n    requestSend(true);\n  }\n  const unsubscribe`, `    buildSession();\n  }\n  const unsubscribe`, 'Native closing a live'],
  ['reask: closes for good (old behaviour)', LINK, `    reasks += 1;\n    destroySession();\n    buildSession();\n    requestSend(true);`, `    sentOn = false;\n    closeLocally();`, 'Native closing a live'],
  ['reask: old session stays open', LINK, `    reasks += 1;\n    destroySession();\n    buildSession();`, `    reasks += 1;`, 'Native closing a live'],
  ['reask: no session to hold the base', LINK, `    destroySession();\n    buildSession();\n    requestSend(true);\n  }\n  const unsubscribe`, `    destroySession();\n    requestSend(true);\n  }\n  const unsubscribe`, 'Native closing a live'],
  ['reask: an off instead', LINK, `    buildSession();\n    requestSend(true);\n  }\n  const unsubscribe`, `    buildSession();\n    requestSend(false);\n  }\n  const unsubscribe`, 'M51 Native eye off'],
  ['reask: receipt opens it', LINK, `    else if (request.on) request.answered = true;`, `    else if (request.on) { request.answered = true; session?.applyState({ eye: { on: true } }); }`, 'Native closing a live'],
  ['reask: no limit', LINK, `    if (reasks >= REASK_MAX) {`, `    if (reasks >= Infinity) {`, 'Native closing again'],
  ['reask: limit one early', LINK, `    if (reasks >= REASK_MAX) {`, `    if (reasks >= REASK_MAX - 1) {`, 'Native closing again'],
  ['reask: limit one late', LINK, `    if (reasks >= REASK_MAX) {`, `    if (reasks > REASK_MAX) {`, 'Native closing again'],
  ['reask: count never moves', LINK, `    reasks += 1;\n`, ``, 'Native closing again'],
  ['reask: window never restarts', LINK, `    if (at - reaskWindowFrom >= REASK_WINDOW_MS) { reaskWindowFrom = at; reasks = 0; }\n`, ``, 'Native closing again'],
  ['reask: window always restarts', LINK, `    if (at - reaskWindowFrom >= REASK_WINDOW_MS) {`, `    if (at - reaskWindowFrom >= 0) {`, 'Native closing again'],
  ['reask: limit is silent', LINK, `      closeLocally();\n      notify(GAVE_UP_CODE);\n      setBroken(true);\n      return;`, `      closeLocally();\n      setBroken(true);\n      return;`, 'Native closing again'],
  ['reask: limit leaves no trace', LINK, `      mark('request_gave_up');\n      closeLocally();\n      notify(GAVE_UP_CODE);`, `      closeLocally();\n      notify(GAVE_UP_CODE);`, 'Native closing again'],
  ['reask: limit keeps the picture', LINK, `      closeLocally();\n      notify(GAVE_UP_CODE);\n      setBroken(true);\n      return;`, `      notify(GAVE_UP_CODE);\n      setBroken(true);\n      return;`, 'Native closing again'],
  ['reask: a new intent keeps the count', LINK, `      attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;`, `      attempts = 0;`, 'Native closing again'],
  ['reask: a new stream keeps the count', LINK, `nativeEye = null; attempts = 0; reasks = 0; reaskWindowFrom = -Infinity;`, `nativeEye = null; attempts = 0;`, 'a new stream starts a re-ask'],
  ['reask: refusal clears the intent', LINK, `    attempts = 0;\n    closeLocally();\n    notify(final ? code : GAVE_UP_CODE);`, `    attempts = 0;\n    closeLocally();\n    localStorage.removeItem('ghostIsland.odinEye.open');\n    notify(final ? code : GAVE_UP_CODE);`, 'Native end frame on an open'],
  // --- MINOR-6.
  ['closed view: not the core one', LINK, `session?.view(t) ?? CLOSED_VIEW;`, `session?.view(t) ?? null;`, PLAN3],
];
// --- Server side (MAJOR-3, MAJOR-4): the cases run alone under a rewritten source, in a process of their own.
const DASHBOARD = 'ops/ro-stack/dashboard.mjs', TABLE = 'ops/ro-stack/command-table.mjs', OBSERVATORY = 'ops/ro-stack/web-experience/player-web-observatory.mjs';
const SERVER_MUTANTS = [
  ['srv.viewSwitch.cond', DASHBOARD, `const viewSwitch = action === 'odin_eye' || strike || land;`, `const viewSwitch = action !== 'odin_eye';`],
  ['srv.viewSwitch.false', DASHBOARD, `const viewSwitch = action === 'odin_eye' || strike || land;`, `const viewSwitch = false;`],
  ['srv.expected.del', DASHBOARD, `const expectedRevision = allocation || viewSwitch ? 0 : stateRevision`, `const expectedRevision = allocation ? 0 : stateRevision`],
  ['srv.payload.del', DASHBOARD, `  if (viewSwitch) {\n    // Exactly Native's`, `  if (false) {\n    // Exactly Native's`],
  ['srv.validate.del', DASHBOARD, `body.viewerToken.length > 128)\n      throw new HttpError(422, 'invalid_payload');\n    payloadObject = strike`, `body.viewerToken.length > 128)\n      void 0;\n    payloadObject = strike`],
  ['srv.validate.on', DASHBOARD, `: typeof body.on !== 'boolean') || typeof body.viewerToken`, `: false) || typeof body.viewerToken`],
  ['srv.validate.tokenType', DASHBOARD, `|| typeof body.viewerToken !== 'string' || !body.viewerToken ||`, `|| !body.viewerToken ||`],
  ['srv.validate.tokenEmpty', DASHBOARD, `typeof body.viewerToken !== 'string' || !body.viewerToken || body.viewerToken.length > 128)`, `typeof body.viewerToken !== 'string' || body.viewerToken.length > 128)`],
  ['srv.validate.tokenLong', DASHBOARD, `!body.viewerToken || body.viewerToken.length > 128)`, `!body.viewerToken)`],
  ['srv.validate.tokenBound', DASHBOARD, `body.viewerToken.length > 128)`, `body.viewerToken.length >= 128)`],
  ['srv.payload.extra', DASHBOARD, `: { on: body.on, viewerToken: body.viewerToken };`, `: { ...body };`],
  ['srv.actionset.del', TABLE, `'stop', 'stop_farm', 'odin_eye',`, `'stop', 'stop_farm',`],
  // 諸神黃昏斷界 (odin_strike)
  ['srv.strike.viewSwitch', DASHBOARD, `const viewSwitch = action === 'odin_eye' || strike || land;`, `const viewSwitch = action === 'odin_eye' || land;`],
  ['srv.strike.tempo', DASHBOARD, `strike ? !['std', 'slow', 'short', 'finger'].includes(body.tempo) :`, `strike ? false :`],
  ['srv.strike.short', DASHBOARD, `!['std', 'slow', 'short', 'finger'].includes(body.tempo)`, `!['std', 'slow', 'finger'].includes(body.tempo)`],
  ['srv.strike.finger', DASHBOARD, `!['std', 'slow', 'short', 'finger'].includes(body.tempo)`, `!['std', 'slow', 'short'].includes(body.tempo)`],
  ['srv.strike.payload.extra', DASHBOARD, `strike ? { viewerToken: body.viewerToken, tempo: body.tempo } :`, `strike ? { ...body } :`],
  ['srv.strike.actionset.del', TABLE, `'odin_eye', 'odin_strike', 'odin_strike_land', 'explore_move',`, `'odin_eye', 'odin_strike_land', 'explore_move',`],
  ['srv.land.viewSwitch', DASHBOARD, `const viewSwitch = action === 'odin_eye' || strike || land;`, `const viewSwitch = action === 'odin_eye' || strike;`],
  ['srv.land.strikeId', DASHBOARD, `land ? !commandIdPattern.test(String(body.strikeId ?? '')) :`, `land ? false :`],
  ['srv.land.payload.extra', DASHBOARD, `land ? { viewerToken: body.viewerToken, strikeId: body.strikeId } :`, `land ? { ...body } :`],
  ['srv.land.actionset.del', TABLE, `'odin_strike', 'odin_strike_land', 'explore_move',`, `'odin_strike', 'explore_move',`],
  ['srv.observatory.domain.del', OBSERVATORY, `'MAIN_THREAD_UI_STALL', 'ODIN_SIGHT',`, `'MAIN_THREAD_UI_STALL',`],
  ['srv.observatory.metric.del', OBSERVATORY, `'link_load_failed', 'request_gave_up'],`, `'link_load_failed'],`],
];

function scenarioFor(prefix) {
  const hits = SCENARIOS.filter(row => row.name.startsWith(prefix) || row.mutantKey === prefix);
  assert.equal(hits.length, 1, `MUTATION_TOOL_ERROR scenario ${prefix}: ${hits.length} matches`);
  return hits[0];
}
// A wedged page says nothing about the mutant, and must not hold up the rest of the list: this one is reported as TIMEOUT.
const MUTANT_LIMIT_MS = 120000;
function withLimit(work) {
  let timer;
  const limit = new Promise(resolve => { timer = setTimeout(() => resolve({timedOut: true, caught: false, served: 0, why: `no verdict in ${MUTANT_LIMIT_MS} ms`}), MUTANT_LIMIT_MS); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
async function runMutant([, file, anchor, replacement, prefix]) {
  const scenario = scenarioFor(prefix);
  let served = 0;
  const transformAsset = (path, text) => {
    if (path !== file) return text;
    if (!text.includes(anchor)) throw Error(`MUTATION_TOOL_ERROR anchor missing at serve: ${anchor.slice(0, 70)}`);
    served += 1;
    return text.replace(anchor, () => replacement);
  };
  const session = await openSightPage({...scenario, transformAsset});
  try {
    // Mutants never reach the entry path of the page: a failure here is the tool's, not a catch.
    try { await session.enter(scenario); } catch (error) { return {caught: false, served, why: `MUTATION_TOOL_ERROR enter: ${error.message}`}; }
    await scenario.run(session);
    assert.deepEqual(session.errors, []);
    return {caught: false, served, why: 'scenario stayed green'};
  } catch (error) {
    return {caught: true, served, why: String(error.message).split('\n')[0].slice(0, 120)};
  } finally {
    await session.close().catch(() => {});
  }
}

after(closeSharedBrowser);
const shard = process.env.ODIN_SIGHT_MUTANT_ONLY ? new RegExp(process.env.ODIN_SIGHT_MUTANT_ONLY) : null;
test('every mutant has a live anchor and a scenario', () => {
  for (const [guard, file, anchor, , prefix] of MUTANTS) {
    assert.ok(source(file).includes(anchor), `MUTATION_TOOL_ERROR ${guard}: anchor missing`);
    scenarioFor(prefix);
  }
  for (const [guard, file, anchor] of SERVER_MUTANTS) assert.equal(readFileSync(new URL('../' + file, import.meta.url), 'utf8').split(anchor).length, 2, `MUTATION_TOOL_ERROR ${guard}: anchor must match once`);
});
// A separate context per mutant, so that a few share the browser; each result names what turned red.
const selected = MUTANTS.filter(mutant => !shard || shard.test(mutant[0]));
test('every guard mutant is caught', {timeout: Math.max(selected.length, 1) * MUTANT_LIMIT_MS}, async () => {
  const queue = [...selected], bad = [];
  const worker = async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const result = await withLimit(runMutant(mutant));
      console.log(`${result.timedOut ? 'TIMEOUT' : result.caught ? 'CAUGHT' : 'SURVIVED'} | ${mutant[0]} | ${mutant[4]} | ${result.why}`);
      if (!result.caught) bad.push(`${result.timedOut ? 'no verdict' : 'survived'} ${mutant[0]}: ${result.why}`);
      // A perf mutant must fail on its count: a wait that ran out only says the machine was busy.
      else if (mutant[0].startsWith('perf') && /timed out/.test(result.why)) bad.push(`no verdict ${mutant[0]}: ${result.why}`);
      else if (!result.served) bad.push(`MUTATION_TOOL_ERROR ${mutant[0]}: file never served`);
    }
  };
  // At most 2 browsers side by side (lane load, 11/06).
  await Promise.all(Array.from({length: Number(process.env.ODIN_SIGHT_MUTANT_WORKERS) || 2}, worker));
  assert.deepEqual(bad, []);
});
const ROOT = fileURLToPath(new URL('..', import.meta.url));
function runServerCases(mutation) {
  return new Promise(resolve => {
    const env = {...process.env, NODE_OPTIONS: '--max-old-space-size=1024', ...(mutation ? {ODIN_SIGHT_MUTATE: JSON.stringify(mutation)} : {})};
    const hook = mutation ? ['--import', new URL('./lib/odin-sight-server-mutate.mjs', import.meta.url).href] : [];
    const child = spawn(process.execPath, [...hook, 'scripts/lib/odin-sight-server-cases.mjs'], {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    const limit = setTimeout(() => child.kill(), MUTANT_LIMIT_MS);
    child.on('close', status => { clearTimeout(limit); resolve({status, first: out.split('\n').find(row => row.startsWith('FAIL')) ?? out.split('\n').find(Boolean) ?? ''}); });
  });
}
test('every server judgement mutant is caught by the server cases', {skip: Boolean(shard), timeout: (SERVER_MUTANTS.length + 1) * MUTANT_LIMIT_MS}, async () => {
  const control = await runServerCases(null);
  assert.equal(control.status, 0, `control: ${control.first}`);
  const bad = [];
  for (const [name, file, anchor, replacement] of SERVER_MUTANTS) {
    const result = await runServerCases({file: ROOT + file, anchor, replacement});
    const verdict = result.status === 0 ? 'SURVIVED' : /MUTATION_TOOL_ERROR/.test(result.first) ? 'TOOL' : result.status === null ? 'TIMEOUT' : 'CAUGHT';
    console.log(`${verdict} | ${name} | ${result.first.slice(0, 140)}`);
    if (verdict !== 'CAUGHT') bad.push(`${verdict} ${name}: ${result.first}`);
  }
  assert.deepEqual(bad, []);
});
