// G8L-211 S11-A (M36): each guard of the eye's lane, removed at the call and changed in its body, must turn a public-entry scenario red.
// Files are rewritten in memory as the fixture serves them (the browser's equivalent of registerHooks): the tree is never touched.
// A ✖ printed by a scenario under a mutant is that mutant being caught, not a new red; this file's own verdict is the only result.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {after, test} from 'node:test';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {SCENARIOS} from './lib/odin-sight-scenarios.mjs';

const LINK = '/odin-sight-link.mjs', APP = '/app.js', EYE = '/odin-eye.js';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = file => readFileSync(new URL('.' + file, dash), 'utf8');
const PLAN3 = 'plan3 closing', PLAN6 = 'plan6 closed', EYE_FIRST = 'plan2 eye:on first', BASE_FIRST = 'plan2 base first', EXPIRE = 'plan2 three seconds',
  DEBOUNCE = 'plan1 rapid', RECONNECT = 'plan4 disconnect', GAP = 'plan5 ss gap', CONFIRMED = 'M51 CONFIRMED', REJECTED = 'M51 Native REJECTED', POST = 'M51 refused',
  UNKNOWN = 'M51 unknown', STALE = 'a duplicate', ITEMS = 'hold over 4096', BYTES = 'hold over 512', LATEST = 'plan2 hold keeps', NOBASE = 'plan2 event without',
  OFF = 'M51 Native eye off', END = 'Native end frame', OLDER = 'an eye off older', MISSING = 'section6-1 full without', NULL = 'section6-1 full with eye:null',
  BEFORE = 'click before the first full:', BEFORE_ON = 'click before the first full that', HELD_CUT = 'disconnect while frames', REQUEST_CUT = 'disconnect between',
  SEND_CUT = 'disconnect while a debounced', CLOSE_CUT = 'closed during', LATE_RESULT = 'M51 late result', BROKEN = 'broken sight', MODULE_LATE = 'closed again', MODULE_FAIL = 'module load failure',
  SCENE = 'the scene turns', TICK = 'eye frame advances', REASK = 'plan1 on-off-on', END_HOLD = 'end frame while',
  PERF_FRAME = 'sim perf each eye frame', PERF_PACKET = 'sim perf an open eye', PERF_HOLD = 'sim perf a held packet', PERF_CLOSING = 'sim perf closing', PERF_CLOSED = 'sim perf a page never opened';
// [guard, file, anchor, replacement, scenario that must go red]
const MUTANTS = [
  // sight listener
  ['closed frame parse: delete the check', APP, `stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;`, `stateStreamSession.isTaken()) return;\n    let data;`, PLAN6],
  ['closed frame parse: accepting always true', LINK, `accepting: () => session !== null,`, `accepting: () => true,`, PLAN3],
  ['cid guard: delete', APP, `Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;\n    heard();\n    globalThis.roOdinSight.frame`, `Array.isArray(data)) return;\n    heard();\n    globalThis.roOdinSight.frame`, BROKEN],
  ['listener: delete the forward', APP, `globalThis.roOdinSight.frame(data, performance.now(), event.data);`, ``, EYE_FIRST],
  // f.eye routing
  ['eye routing: delete the call', APP, `if (result === 'full' || result === 'applied') globalThis.roOdinSight?.state?.(data.f);`, ``, EYE_FIRST],
  ['eye routing: not gated on the delta client', APP, `if (result === 'full' || result === 'applied') globalThis.roOdinSight?.state?.(data.f);`, `globalThis.roOdinSight?.state?.(data.f);`, STALE],
  ['eye:null: delete the check', LINK, `|| fields.eye === null) return;`, `) return;`, NULL],
  ['missing eye: delete the check', LINK, `if (!fields || !Object.hasOwn(fields, 'eye') || fields.eye === null) return;`, `if (!fields || fields.eye === null) return;`, MISSING],
  // full before send
  ['ready: delete the mark', APP, `if (result === 'full') stream.fullSeen = true;`, ``, 'plan1 click sends'],
  ['ready: always ready', APP, `ready: () => stateStream?.fullSeen === true,`, `ready: () => true,`, 'click while disconnected'],
  ['ready: delete the check', LINK, `if (ready()) requestSend(true);`, `requestSend(true);`, 'click while disconnected'],
  // lifecycle
  ['intent: delete from open', EYE, `      writeStored(storage, true);\n      safe(() => options.onIntent?.(true));`, `      writeStored(storage, true);`, 'plan1 click sends'],
  ['intent: delete from close', EYE, `      writeStored(storage, false);\n      safe(() => options.onIntent?.(false));`, `      writeStored(storage, false);`, PLAN3],
  ['intent: app ignores it', APP, `onIntent: on => odinSightIntent(on),`, `onIntent: () => {},`, 'plan1 click sends'],
  ['close: keep the session', LINK, `      destroySession();\n      if (sentOn === true || nativeEye === true) requestSend(false);`, `      if (sentOn === true || nativeEye === true) requestSend(false);`, PLAN3],
  ['close: destroy leaves the hold', LINK, `  function destroySession() {\n    clearHold();\n`, `  function destroySession() {\n`, HELD_CUT],
  ['close: destroy keeps the old session open', LINK, `    session = null;\n    closing?.destroy();`, `    closing?.destroy();`, PLAN3],
  ['close: no off to Native', LINK, `if (sentOn === true || nativeEye === true) requestSend(false);`, ``, PLAN3],
  ['stream close: delete from temporary close', APP, `commandReplayClient.value?.closed?.(true); stateStream?.close(); stateStream = null;\n  globalThis.roOdinSight?.streamClosed?.();`, `commandReplayClient.value?.closed?.(true); stateStream?.close(); stateStream = null;`, STALE],
  ['stream close: delete from the final close', APP, `commandReplayClient.value?.closed?.(); stateStream?.close(); stateStream = null;\n  globalThis.roOdinSight?.streamClosed?.();`, `commandReplayClient.value?.closed?.(); stateStream?.close(); stateStream = null;`, 'another page taking'],
  ['stream close: keeps the sent flag', LINK, `sentOn = null; nativeEye = null; lastOnId = null; onPending = false;`, `nativeEye = null; lastOnId = null; onPending = false;`, RECONNECT],
  ['stream close: keeps the session', LINK, `    streamClosed() {\n      cancelSend();\n      destroySession();`, `    streamClosed() {\n      cancelSend();`, HELD_CUT],
  ['stream close: keeps the debounced send', LINK, `    streamClosed() {\n      cancelSend();\n`, `    streamClosed() {\n`, SEND_CUT],
  // M51
  ['M51: click opens locally', LINK, `        if (ready()) requestSend(true);\n        return;`, `        session.applyState({ eye: { on: true } });\n        if (ready()) requestSend(true);\n        return;`, 'plan1 click sends'],
  ['M51: CONFIRMED opens locally', LINK, `    const outcome = commandOutcome(command);`, `    const outcome = commandOutcome(command);\n    if (outcome === 'CONFIRMED') session?.applyState({ eye: { on: true } });`, CONFIRMED],
  ['M51: REJECTED ignored', LINK, `    if (outcome === 'REJECTED') refused(command.commandId, command.reasonCode);`, ``, REJECTED],
  ['M51: refused POST ignored', LINK, `if (commandAdmissionRefused(error)) refused(id, error.code);`, ``, POST],
  ['M51: any POST failure treated as refused', LINK, `if (commandAdmissionRefused(error)) refused(id, error.code);`, `refused(id, error.code);`, UNKNOWN],
  ['M51: refusal not said', LINK, `    closeLocally();\n    notify(code);`, `    closeLocally();`, REJECTED],
  ['M51: refusal keeps the eye', LINK, `    sentOn = false; onPending = false;\n    closeLocally();`, `    sentOn = false; onPending = false;`, REJECTED],
  ['M51: result of an older on closes', LINK, `if (id !== lastOnId || !wanted || session?.isOpen() === true) return;`, `if (!wanted || session?.isOpen() === true) return;`, LATE_RESULT],
  ['eye off: ignored', LINK, `        if (onPending) return;\n        sentOn = false;\n        closeLocally();`, ``, OFF],
  ['end frame: ignored', LINK, `      if (frame.k === 'end') {\n        sentOn = false;\n        closeLocally();\n        return false;\n      }\n`, ``, END],
  ['older eye off: closes', LINK, `        if (onPending) return;\n`, ``, OLDER],
  ['older eye on: opens', LINK, `        if (sentOn === false) return;\n`, ``, OLDER],
  ['receipt: never settles', LINK, `if (command.commandId === lastOnId && outcome !== 'PENDING' && outcome !== 'UNCERTAIN') onPending = false;`, ``, OLDER],
  // resend
  ['new session: no fresh flag', LINK, `    fresh = true; // Whatever Native sent earlier went to a destroyed session: this one needs its own base.\n`, ``, REASK],
  ['send: delete the duplicate check', LINK, `if (desired === null || (desired === sentOn && !(desired && fresh))) return;`, `if (desired === null) return;`, 'plan1 off-on-off'],
  ['reconnect off: no resend', LINK, `        if (session === null) buildSession();\n        requestSend(true);`, `        if (session === null) buildSession();`, RECONNECT],
  ['reconnect off: resend every full', LINK, `      } else if (sentOn === null) {`, `      } else {`, EXPIRE],
  ['reconnect on: no base request', LINK, `if (rebuilt || sentOn === null) requestSend(true);`, ``, BEFORE_ON],
  ['expired on: no rebuild', LINK, `        if (rebuilt) buildSession();\n`, `        if (rebuilt) return;\n`, EXPIRE],
  // debounce
  // Not a mutant: removing `if (sendTimer !== null) return` only leaves an extra timer that finds nothing to send (flushSend re-checks desired). Reported as equivalent.
  ['debounce: send at once', LINK, `    if (wait <= 0) flushSend();\n    else sendTimer = setTimeout(flushSend, wait);`, `    flushSend();`, DEBOUNCE],
  ['debounce: gap 100 ms', LINK, `export const SEND_GAP_MS = 500;`, `export const SEND_GAP_MS = 100;`, DEBOUNCE],
  ['debounce: first of the burst wins', LINK, `  function requestSend(on) {\n    desired = on;\n    if (sendTimer !== null) return;`, `  function requestSend(on) {\n    if (sendTimer !== null) return;\n    desired = on;`, REASK],
  // hold
  ['hold: not flushed on open', LINK, `      if (open) flush();\n`, ``, BASE_FIRST],
  ['hold: flushed backwards', LINK, `for (const { frame, at } of frames) session.ingest(frame, at);`, `for (const { frame, at } of frames.reverse()) session.ingest(frame, at);`, BASE_FIRST],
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
  ['hold cap: no new base requested', LINK, `    if (incomplete) { fresh = true; requestSend(true); }\n`, ``, ITEMS],
  ['hold oversize: kept', LINK, `    if (bytes > HOLD_MAX_BYTES || items > HOLD_MAX_ITEMS) { lossy = true; mark('hold_oversize'); return false; }\n`, ``, BYTES],
  ['hold timer: never set', LINK, `    holdTimer ??= setTimeout(expireHold, HOLD_WAIT_MS);\n`, ``, EXPIRE],
  ['hold timer: expiry keeps the session', LINK, `    mark('hold_expired');\n    destroySession();`, `    mark('hold_expired');`, EXPIRE],
  ['hold timer: expiry keeps the frames', LINK, `    mark('hold_expired');\n    destroySession();`, `    mark('hold_expired');\n    session = null;`, EXPIRE],
  ['hold timer: no trace', LINK, `    mark('hold_expired');\n`, `    counts.hold_expired += 1;\n`, EXPIRE],
  ['hold timer: 1000 ms', LINK, `HOLD_WAIT_MS = 3000;`, `HOLD_WAIT_MS = 1000;`, EXPIRE],
  ['hold timer: clear leaves it running', LINK, `    if (holdTimer !== null) clearTimeout(holdTimer);\n    holdTimer = null;\n  }\n  function destroySession`, `  }\n  function destroySession`, BASE_FIRST],
  // per-frame and scene
  ['frame: delete the eye call', EYE, `if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }`, ``, TICK],
  ['frame: app ignores it', APP, `tick: t => odinSightLink?.tick(t),`, `tick: () => {},`, 'eye frame advances queue'],
  ['scene: not gated on the lane', EYE, ` && (!options.sightActive || safe(options.sightActive) === true));`, `);`, SCENE],
  ['scene: not told about the change', LINK, `      changed();\n`, ``, SCENE],
  ['scene: app does not forward the change', APP, `changed: () => odinDamageView?.sightChanged?.(),`, `changed: () => {},`, SCENE],
  ['view: half scene shown', LINK, `return view?.blocked && view.entities.length ? { ...view, entities: [], units: [] } : view;`, `return view;`, GAP],
  // simulated per-frame and per-packet work (DECISIONS 11/06)
  ['perf frame: the eye ticks twice', EYE, `try { options.sightFrame(t); } catch`, `try { options.sightFrame(t); options.sightFrame(t); } catch`, PERF_FRAME],
  ['perf frame: due twice', LINK, `      session.due(t);\n`, `      session.due(t);\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: view twice', LINK, `      seen = session.view(t);\n`, `      seen = session.view(t);\n      session.view(t);\n`, PERF_FRAME],
  ['perf frame: the drawing does its own pass', LINK, `const view = seen !== null && seenAt === t ? seen : session?.view(t) ?? null;`, `const view = session?.view(t) ?? null;`, PERF_FRAME],
  ['perf frame: reads layout', LINK, `      session.due(t);\n`, `      document.body.getBoundingClientRect();\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: starts a timer', LINK, `      session.due(t);\n`, `      setTimeout(() => {}, 0);\n      session.due(t);\n`, PERF_FRAME],
  ['perf frame: runs before the eye opens', LINK, `    tick(t) {\n      if (session?.isOpen() !== true) return;\n`, `    tick(t) {\n      if (session === null) return;\n`, PERF_HOLD],
  ['perf packet: parsed twice', APP, `try {data = JSON.parse(event.data);} catch {return;}\n    if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId`, `try {JSON.parse(event.data); data = JSON.parse(event.data);} catch {return;}\n    if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId`, PERF_PACKET],
  ['perf packet: reads layout', APP, `    heard();\n    globalThis.roOdinSight.frame(data`, `    document.body.getBoundingClientRect();\n    heard();\n    globalThis.roOdinSight.frame(data`, PERF_PACKET],
  ['perf packet: open path measures bytes', LINK, `      return session.ingest(frame, at);\n    },`, `      encoder.encode(raw);\n      return session.ingest(frame, at);\n    },`, PERF_PACKET],
  ['perf hold: measures bytes twice', LINK, `const bytes = encoder.encode(raw).length,`, `encoder.encode(raw);\n    const bytes = encoder.encode(raw).length,`, PERF_HOLD],
  ['perf closing: session keeps running', LINK, `      destroySession();\n      if (sentOn === true || nativeEye === true) requestSend(false);`, `      if (sentOn === true || nativeEye === true) requestSend(false);`, PERF_CLOSING],
  ['perf closing: frames still parsed', LINK, `accepting: () => session !== null,`, `accepting: () => true,`, PERF_CLOSING],
  ['perf closed page: frames parsed', APP, `stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() !== true) return;\n    let data;`, `stateStreamSession.isTaken()) return;\n    let data;`, PERF_CLOSED],
  // module load
  ['module: failed load is remembered', APP, `    odinSightLoad = null; // The next open intent asks for the module again.\n`, ``, MODULE_FAIL],
  ['module: intent while loading lost', APP, `    odinSightLink.setWanted(odinSightWanted);\n`, `    odinSightLink.setWanted(true);\n`, MODULE_LATE],
  ['closed load: module loaded up front', APP, `function odinSightIntent(on) {\n  odinSightWanted = on;`, `import('./odin-sight-link.mjs');\nfunction odinSightIntent(on) {\n  odinSightWanted = on;`, PLAN6],
  ['closed during disconnect: stays wanted', LINK, `      wanted = on;\n      if (on) {`, `      wanted = true;\n      if (on) {`, CLOSE_CUT],
  ['disconnect between: no second ask', LINK, `      } else if (sentOn === null) {`, `      } else if (false) {`, REQUEST_CUT],
];

function scenarioFor(prefix) {
  const hits = SCENARIOS.filter(row => row.name.startsWith(prefix) || row.mutantKey === prefix);
  assert.equal(hits.length, 1, `MUTATION_TOOL_ERROR scenario ${prefix}: ${hits.length} matches`);
  return hits[0];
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
});
// A separate context per mutant, so that a few share the browser; each result names what turned red.
test('every guard mutant is caught', {timeout: 590000}, async () => {
  const queue = MUTANTS.filter(mutant => !shard || shard.test(mutant[0])), bad = [];
  const worker = async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const result = await runMutant(mutant);
      console.log(`${result.caught ? 'CAUGHT' : 'SURVIVED'} | ${mutant[0]} | ${mutant[4]} | ${result.why}`);
      if (!result.caught) bad.push(`survived ${mutant[0]}: ${result.why}`);
      // A perf mutant must fail on its count: a wait that ran out only says the machine was busy.
      else if (mutant[0].startsWith('perf') && /timed out/.test(result.why)) bad.push(`no verdict ${mutant[0]}: ${result.why}`);
      else if (!result.served) bad.push(`MUTATION_TOOL_ERROR ${mutant[0]}: file never served`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  assert.deepEqual(bad, []);
});
