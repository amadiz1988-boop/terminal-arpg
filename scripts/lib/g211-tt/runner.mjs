// G8L-211 TT-W: the checks. Each returns an array of failure lines, empty = pass; every line starts with a fixed prefix
// (docs/g211/tt.md) so a failing row says WHICH rule broke. Anything else thrown (ANCHOR:, TypeError) is a framework bug.
// What is real and what is not (STRICT 派工 7 條 #3): the admission wrapper, relay, command bus, state-delta/state-apply and the
// dirty-cell table run as production code; the only fakes are Native (it answers from a script and decides nothing) and the
// database (memory-db.mjs, never looser than SQL). G211_TT_MUTANT weakens one rule in memory (mutant.mjs).
import { PaNotifyRelay } from '../../../ops/ro-stack/pa-notify-relay.mjs';
import { createCommandResultPush } from '../../../ops/ro-stack/command-result-push.mjs';
import { FakeTransport, full as fullFrame, delta as deltaFrame } from '../../g211-notify-fixtures.mjs';
import { createMemoryDb } from './memory-db.mjs';
import { createRealPage, CID } from './page.mjs';
import { reasonText as defaultReasonText } from './reason-text.mjs';
import { mutant } from './mutant.mjs';
import { COMMAND_TABLE, nativeActionsOf, writeActionsOf } from '../../../ops/ro-stack/command-table.mjs';
import { runCommandPage as runCommandPageProcess } from './command-page.mjs';
import { checkClassified } from '../../check-no-state-polling.mjs';
import { A4_LEGACY_ALLOWLIST } from '../../no-polling-allowlist.mjs';

export const ACCOUNT = Object.freeze({ accountId: 3, characterId: CID });
const CJK = /[一-鿿]/;
const CODE_LIKE = /[A-Z_]{4,}/;
export const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const base = cell => String(cell).split(':')[0];
export const concretePath = (path, charId = 1) => path.replace(':id', String(charId));
const abandonControl = row => row.id === 'command.abandon' && row.protocol === 'abandon' && row.kind === 'web' && row.native === null;
const webOwnControl = row => row.kind === 'web' && row.protocol === 'web-own' && row.native === null &&
  COMMAND_TABLE.some(registered => registered.id === row.id && registered.protocol === 'web-own' &&
    writeActionsOf(registered).every(action => /^web_[a-z_]+$/.test(action)) && same(writeActionsOf(row), writeActionsOf(registered)));
const actionOf = row => webOwnControl(row) ? writeActionsOf(row)[0] : abandonControl(row) ? 'abandon' : nativeActionsOf(row)[0] ?? 'web';
// webReasons: a Web-owned refusal of a web-own control, or (push-sweep V3) of a native row whose Web side refuses before Native is asked
// (explore.move MOVE_HUB_BUSY, the hub backpressure 503).
const ownsWebReasons = row => webOwnControl(row) || row.kind === 'native';
const reasonsOf = (row, env) => [...expandReasons(row, env), ...(ownsWebReasons(row) ? row.webReasons ?? [] : [])];
const kindOf = (row, env, code) => ownsWebReasons(row) && row.webReasons?.includes(code) ? 'REJECT' : env.kindOf(code);
const bytesOf = value => Buffer.byteLength(JSON.stringify(value));

// ---------- environment ----------
// kinds: code -> 'REJECT' | 'UNCERTAIN' | 'PROGRESS' (from the pinned reason-codes copy); reasonsFor(row): expands reasons:'auto'.
// film(page) -> { accepted(reply), result(command), started() } | undefined: the page's REAL film-start decision (A3e); wired film rows bring
// theirs in scripts/g211-tt/entries.mjs. pageFiles: { repo file -> source => source } changes a page source IN MEMORY for A4 (bad samples).
export function createRealEnv({ kinds = {}, relayClass = PaNotifyRelay, pageOptions = {}, reasonText = defaultReasonText, reasonsFor = null, commandSource = 'both', film = null, pageFiles = {}, commandPage = runCommandPageProcess } = {}) {
  return {
    kinds, reasonText, reasonsFor,
    makeFilm: page => film?.(page) ?? null,
    commandPage: options => commandPage({ ...options, pageFiles }),
    kindOf: code => kinds[code],
    makePage: () => createRealPage({ ...pageOptions, reasonText }),
    makeRelay() {
      const transport = new FakeTransport();
      const relay = new relayClass({ transport, commandSource });
      const events = [];
      relay.onEvent(event => events.push(event));
      relay.subscribe(CID, 'tok');
      transport.emit(fullFrame(1));
      let seq = 1;
      return { relay, transport, events, nextDelta: f => deltaFrame(++seq, f) };
    },
  };
}

// ---------- A: commands ----------
// entryFactory({db, native}) -> { submit({account, method, path, body, resend}) -> Promise<{status, data, mark?}> }
// `native` answers from a script and decides nothing: waitFor() never settles and is recorded as a violation.
export function createFakeNative() {
  const waits = [];
  return { waits, waitFor(id) { waits.push(id); return new Promise(() => {}); } };
}
const drain = () => new Promise(resolve => setImmediate(resolve)); // every microtask runs first; no clock
async function settle(promise) {
  let done = false, value, error;
  promise.then(result => { done = true; value = result; }, failure => { done = true; error = failure; });
  await drain(); await drain();
  return { done, value, error };
}

export async function checkA1(row, ex, entryFactory) {
  const failures = [];
  for (const [index, invalid] of (ex.invalid ?? []).entries()) {
    const db = createMemoryDb(), native = createFakeNative();
    const entry = entryFactory({ db, native });
    const label = `${row.id} invalid#${index}`;
    const result = await settle(entry.submit({ account: ACCOUNT, method: row.method, path: concretePath(row.path, CID), body: invalid.body }));
    if (!result.done) { failures.push(`A1_RESULT:${label} the entry did not answer`); continue; }
    if (result.error) { failures.push(`A1_RESULT:${label} threw ${result.error?.message}`); continue; }
    const reply = result.value;
    if (![400, 422].includes(reply.status)) failures.push(`A1_RESULT:${label} status=${reply.status}`);
    if (reply.mark !== 'invalid') failures.push(`A1_RESULT:${label} admission=${reply.mark ?? 'none'}`);
    if (invalid.code !== undefined && reply.data?.code !== invalid.code) failures.push(`A1_RESULT:${label} code=${reply.data?.code}`);
    if (!mutant('M1') && db.log.length) failures.push(`A1_SQL:${label} statements=${db.log.length}`);
  }
  return failures;
}

export async function checkA2(row, ex, entryFactory) {
  const failures = [];
  for (const [index, body] of (ex.valid ?? []).entries()) {
    const db = createMemoryDb(), native = createFakeNative();
    const entry = entryFactory({ db, native });
    const label = `${row.id} valid#${index}`;
    const first = await settle(entry.submit({ account: ACCOUNT, method: row.method, path: concretePath(row.path, CID), body }));
    if (!mutant('M4') && native.waits.length) failures.push(`A2_NATIVE_WAIT:${label} waited for Native (${native.waits.length}x)`);
    else if (!first.done) { failures.push(`A2_NATIVE_WAIT:${label} the entry had not answered after the microtasks drained`); continue; }
    if (first.error || !first.value) { failures.push(`A2_STATUS:${label} threw ${first.error?.message}`); continue; }
    const reply = first.value;
    if (reply.status !== 202 || reply.data?.commandId !== body.commandId) failures.push(`A2_STATUS:${label} status=${reply.status} commandId=${reply.data?.commandId}`);
    const writes = db.writes();
    if (writes.length < 1 || writes.length > (mutant('M2') ? 2 : 1)) failures.push(`A2_WRITES:${label} writes=${writes.length}`);
    if (!mutant('M3') && db.worldReads().length) failures.push(`A2_WORLD_READ:${label} reads=${db.worldReads().map(entry => entry.table).join(',')}`);
    if (row.kind === 'native') {
      if (!mutant('M5') && !nativeActionsOf(row).includes(writes[0]?.action)) failures.push(`A2_ACTION:${label} wrote action=${writes[0]?.action} expected=${row.native}`);
    } else if (abandonControl(row)) {
      // Only the registered delivery control may write an already-terminal tombstone, never a queued game action.
      const write = writes[0];
      const terminalInsert = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,reason_code,requested_at,confirmed_at\) VALUES \('[0-9a-f-]+',\d+,'abandon','\{\}','[0-9a-f]{64}',0,'ABANDONED','COMMAND_NOT_DELIVERED',CURRENT_TIMESTAMP\(3\),CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/;
      if (write?.action !== 'abandon' || !terminalInsert.test(write?.text ?? '') || db.reads().length ||
          reply.data?.status !== 'ABANDONED' || reply.data?.reasonCode !== 'COMMAND_NOT_DELIVERED')
        failures.push(`A2_ACTION:${label} delivery control did not write/return exactly one terminal tombstone`);
    } else if (webOwnControl(row)) {
      const write = writes[0];
      const queuedInsert = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES \('[0-9a-f-]+',\d+,'web_[a-z_]+','(?:[^']|'')*','[0-9a-f]{64}',0,'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\);$/;
      if (writes.length !== 1 || !writeActionsOf(row).includes(write?.action) || !queuedInsert.test(write?.text ?? '') ||
          db.reads().length || reply.data?.status !== 'QUEUED')
        failures.push(`A2_ACTION:${label} Web-owned admission must write its registered QUEUED action once with zero reads`);
    } else if (writes.some(entry => entry.table === 'persistent_agent_command')) failures.push(`A2_ACTION:${label} a web row wrote a Native command`);
    // A2b: the same commandId again. Nothing more is written and the same receipt comes back.
    const afterFirst = db.log.length;
    const second = await settle(entry.submit({ account: ACCOUNT, method: row.method, path: concretePath(row.path, CID), body, resend: true }));
    if (!second.done || second.error) { failures.push(`A2B_REPLY:${label} the resend did not answer`); continue; }
    const extra = db.log.slice(afterFirst);
    if (!mutant('M21') && extra.some(entry => entry.kind === 'write')) failures.push(`A2B_REWRITE:${label} writes on resend=${extra.filter(entry => entry.kind === 'write').length}`);
    if (!same(second.value.data, reply.data)) failures.push(`A2B_REPLY:${label} the resend did not return the first receipt`);
  }
  return failures;
}

// ---------- A3 / A4: pushed results ----------
const commandFrame = (row, id, status, reasonCode = null, receipt = null, stage = undefined) =>
  ({ v: 1, t: 'command', cid: CID, epoch: 'e1', command: { commandId: id, charId: CID, action: actionOf(row), status, reasonCode, receipt, ...(stage ? { stage } : {}) } });
const withoutType = event => { const { type: _type, ...rest } = event; return rest; };

function expandReasons(row, env) {
  if (Array.isArray(row.reasons)) return row.reasons;
  if (!env.reasonsFor) throw new Error(`A3_NOREASONS:${row.id} reasons:'auto' needs the pinned command-actions.json (TT-N)`);
  return env.reasonsFor(row);
}

async function runScenarios(row, ex, env, page, counter) {
  const failures = [];
  const next = () => uid(++counter.n);
  const { relay: _relay, transport, events } = env.makeRelay();
  // Non-delivery is committed by Web, not emitted by Native. Exercise its real existing command-frame producer.
  const webPush = abandonControl(row) || webOwnControl(row) ? createCommandResultPush({
    sql: () => {throw Error('A3_WORLD_READ:delivery push read the database');}, clock: () => 1,
    broker: {byCharacter: new Map([[CID, [{delta: true, closed: false}]]]),
      relay: {position: () => ({epoch: 'e1'})}, publish: event => events.push(event)},
  }) : null;
  const relayed = frame => {
    const before = events.length;
    if (webPush) webPush.publishSettled(frame.command, JSON.stringify(frame.command.receipt));
    else transport.emit(frame);
    return events.slice(before).find(event => event.type === 'command');
  };
  // A3a success: the relay forwards the frame as received; the bus finishes the command; only the row's cells turn dirty.
  const confirmed = ex.push?.confirmed ?? {};
  const id = next();
  const control = abandonControl(row), resultStatus = control ? 'ABANDONED' : 'CONFIRMED', resultOutcome = control ? 'REJECTED' : 'CONFIRMED';
  const frame = commandFrame(row, id, resultStatus, control ? 'COMMAND_NOT_DELIVERED' : null, confirmed.receipt ?? null);
  const event = relayed(frame);
  if (!event) failures.push(`A3_RELAY_BYTES:${row.id} the relay dropped a valid command frame`);
  else {
    const expectedFrame = webPush ? {...frame, ts: 1, mt: 1} : frame;
    if (!mutant('M6') && !same(withoutType(event), expectedFrame)) failures.push(`A3_RELAY_BYTES:${row.id} relayed=${bytesOf(withoutType(event))}B sent=${bytesOf(expectedFrame)}B`);
    const delivered = page.deliver(event.command);
    if (!delivered.accepted || page.outcome(event.command) !== resultOutcome) failures.push(`A3_RESULT:${row.id} the page did not finish the command (outcome=${page.outcome(event.command)})`);
    if (control && page.text(event.command) !== '沒有送達，請再試一次') failures.push(`A3_TEXT:${row.id} missing non-delivery sentence`);
    const applied = page.applyDelta(confirmed.f ?? {}, { target: confirmed.target ?? {}, command: event.command });
    if (applied.dirty === 'all') failures.push(`A3_EXTRA_CELL:${row.id} dirty=all`);
    else {
      const got = [...new Set([...applied.dirty].map(base))].sort(), want = [...new Set(row.cells ?? [])].sort();
      const extra = got.filter(cell => !want.includes(cell)), missing = want.filter(cell => !got.includes(cell));
      if (!mutant('M7') && extra.length) failures.push(`A3_EXTRA_CELL:${row.id} ${extra.join(',')}`);
      if (missing.length) failures.push(`A3_MISSING_CELL:${row.id} ${missing.join(',')}`);
    }
    // A3d: the same result twice (web + native both pushed it) notifies once; an older state never overwrites a newer one.
    const again = relayed(frame);
    const repeat = page.deliver(again.command);
    if (!mutant('M10') && (repeat.accepted || repeat.notifications !== 1)) failures.push(`A3_DUP:${row.id} the same result notified ${repeat.notifications}x`);
    const older = page.deliver({ ...event.command, status: 'ACCEPTED', reasonCode: null, receipt: null });
    if (!mutant('M10') && (older.accepted || older.notifications !== 1)) failures.push(`A3_DUP:${row.id} an older state replaced the result`);
  }
  if (row.kind === 'web' && !webOwnControl(row)) return failures;
  // A3b refusals / A3c unknown results: every pinned reason and each explicitly registered Web-owned refusal.
  const reasons = reasonsOf(row, env);
  for (const code of reasons) {
    const kind = kindOf(row, env, code);
    if (!kind) { failures.push(`A3_KIND:${row.id} ${code} is not in the pinned reason-codes copy`); continue; }
    const cid = next();
    if (kind === 'REJECT') {
      const shown = relayed(commandFrame(row, cid, 'REJECTED', code));
      if (!shown) { failures.push(`A3_RELAY_BYTES:${row.id} ${code} dropped`); continue; }
      page.deliver(shown.command);
      const text = page.text(shown.command);
      const bad = !text || !CJK.test(text) || (!mutant('M8') && CODE_LIKE.test(text));
      if (bad) failures.push(`A3_TEXT:${row.id} ${code} shows "${text}"`);
    } else if (kind === 'UNCERTAIN') {
      const shown = relayed(commandFrame(row, cid, 'ACCEPTED', code));
      if (!shown) { failures.push(`A3_RELAY_BYTES:${row.id} ${code} dropped`); continue; }
      page.deliver(shown.command);
      const outcome = page.outcome(shown.command);
      const text = page.text(shown.command);
      if (outcome !== 'UNCERTAIN' && !(mutant('M9') && outcome === 'CONFIRMED')) failures.push(`A3_UNCERTAIN:${row.id} ${code} outcome=${outcome}`);
      else if (outcome === 'UNCERTAIN' && (!CJK.test(text) || CODE_LIKE.test(text))) failures.push(`A3_UNCERTAIN:${row.id} ${code} shows "${text}"`);
    }
  }
  if (page.fetchLog.some(call => call.method !== 'GET')) failures.push(`A3_UNCERTAIN:${row.id} the page re-sent a command by itself`);
  if (page.fetchLog.length) failures.push(`A3_FETCH:${row.id} fetches during the push=${page.fetchLog.map(call => `${call.method} ${call.url}`).join(',')}`);
  return failures;
}

export async function checkA3(row, ex, env) {
  if (row.kind === 'web' && !ex.push) return [];
  return runScenarios(row, ex, env, env.makePage(), { n: 100 });
}

// A4: after any result the page asks the server for nothing. It runs the P-GUARD page fixture (scripts/g211-page-fixture.mjs, scenario
// `command`): the REAL page, one press, the pushed results (CONFIRMED, the row's first refusal, the row's first unknown result), then
// 5 virtual seconds. Any API read after the first result is A4_REFRESH (GET /api/state, service reads, /ownership/commands/:id...), and
// so is the fixture's own IDLE_REPEAT_READ verdict (the same endpoint read twice). Not seeing the result at all is A4_RESULT.
export async function checkA4(row, ex, env) {
  const view = (n, status, reasonCode = null, receipt = null) => ({ commandId: uid(n), charId: CID, action: actionOf(row), status, reasonCode, receipt });
  const views = [abandonControl(row) ? view(900, 'ABANDONED', 'COMMAND_NOT_DELIVERED')
    : view(900, 'CONFIRMED', null, ex.push?.confirmed?.receipt ?? null)];
  let reasons = [];
  try { reasons = row.kind === 'web' && !webOwnControl(row) ? [] : reasonsOf(row, env); } catch { /* A3 reports A3_NOREASONS; A4 still checks the success result */ }
  const refusal = reasons.find(code => kindOf(row, env, code) === 'REJECT'), unknown = reasons.find(code => kindOf(row, env, code) === 'UNCERTAIN');
  // W-HUNT-a: `hunt` answers twice. The CONFIRMED row is the route receipt (progress); the arrival fields under closedThrough end the command
  // (state-delta-commands.js decorateCommands). The row belongs to the page's own character: the fixture fills charId.
  if (actionOf(row) === 'hunt') views.splice(0, 1, ...[['FARM_STARTED', null, 'CONFIRMED'], ['FARM_BLOCKED', 'WORLD_MAP_BUSY', 'REJECTED']].map(([st, rc, finalStatus], i) => {
    const { charId: _page, ...route } = view(903 + i, 'CONFIRMED', null, { route: 'TRAVEL', map: 'pay_fild01', prevMap: 'prontera' });
    return { ...route, seq: 41 + i, finalStatus, arrival: { closedThrough: 41 + i, arv: { cmd: route.commandId, st, rc } } };
  }));
  if (refusal) views.push(view(901, 'REJECTED', refusal));
  if (unknown) views.push(view(902, 'ACCEPTED', unknown));
  const result = await env.commandPage({ path: concretePath(row.path, CID), body: ex.valid[0], views });
  const failures = [];
  if (!mutant('M36') && !result.resultSeen) failures.push(`A4_RESULT:${row.id} the page did not take the pushed result(s): nothing after it can be trusted`);
  if ((result.receipts ?? []).some(status => status !== 'ACCEPTED')) failures.push(`A4_RESULT:${row.id} the route receipt must stay progress until the arrival: ${result.receipts.join(', ')}`);
  if (!mutant('M11') && result.afterResult.length) failures.push(`A4_REFRESH:${row.id} read after the result: ${result.afterResult.map(call => `${call.method} ${call.path}`).join(', ')}`);
  if (!mutant('M33')) for (const violation of result.violations) failures.push(`A4_REFRESH:${row.id} ${violation.code} ${violation.endpoint ?? violation.label} x${violation.count}`);
  return failures;
}

// A3e (control rulings 2 and DECISIONS "g211-plan-fix 待裁 11 件" no. 1): the travel film starts on ONE marker - stage 'travel' - that Native pushes
// in one of two carriers: (1) a result frame of the command (`command.stage`), ACCEPTED or CONFIRMED, while the command is not terminal;
// (2) for a row with filmFollow 'phase' (a player-started supply-then-hunt), a PHASE/arv delta { cmd, phase, stage, dest:{by,map} } after the
// command is terminal, and only when dest.by is 'player'. Never the 202, `route`, the status, the PHASE NAME (RETURN_TO_FARM), a system trip
// or another stage value. The page's real "start the film" decision is the adapter env.makeFilm(page) -> { accepted(reply), result(command),
// phase(delta), started() }: result() hands the relayed command to the page, phase() the pushed delta, started() counts the films it began.
// A film row without an adapter - or a filmFollow row whose adapter cannot take a delta - is a red line (A3E_NO_ADAPTER).
export async function checkA3e(row, ex, env) {
  const page = env.makePage();
  const film = env.makeFilm?.(page) ?? null;
  if (!film) return row.film === 'travel' ? [`A3E_NO_ADAPTER:${row.id} a film row needs the page film-start decision (scripts/g211-tt/entries.mjs)`] : [];
  const failures = [];
  const { transport, events } = env.makeRelay();
  let n = 300;
  const send = (status, { reason = null, receipt = null, stage, id = uid(++n) } = {}) => {
    const before = events.length;
    transport.emit(commandFrame(row, id, status, reason, receipt, stage));
    const event = events.slice(before).find(entry => entry.type === 'command');
    if (!event) { failures.push(`A3_RELAY_BYTES:${row.id} the relay dropped a command frame (${status} ${stage ?? 'no stage'})`); return { id, started: 0 }; }
    const was = film.started();
    film.result(event.command);
    return { id, event, started: film.started() - was };
  };
  const expect = (label, prefix, outcome, want) => {
    if (outcome.started !== want) failures.push(`${prefix}:${row.id} ${label}: ${outcome.started} film(s) started, expected ${want}`);
  };
  // the 202 (accepted, queued): the HTTP answer never starts a film
  film.accepted({ status: 202, data: { commandId: uid(++n), status: 'QUEUED' } });
  if (!mutant('M28') && film.started() !== 0) failures.push(`A3E_202:${row.id} the 202 started ${film.started()} film(s)`);
  // everything that is NOT a stage:'travel' frame
  const refusal = (Array.isArray(row.reasons) ? row.reasons : []).find(code => env.kindOf(code) === 'REJECT') ?? 'INSUFFICIENT_ZENY';
  expect('REJECTED before any stage', 'A3E_NO_STAGE', send('REJECTED', { reason: refusal }), 0);
  expect('CONFIRMED without a stage', 'A3E_NO_STAGE', send('CONFIRMED'), 0);
  for (const route of ['TRAVEL', 'START', 'SUPPLY']) expect(`CONFIRMED receipt route ${route} without a stage`, 'A3E_NO_STAGE', send('CONFIRMED', { receipt: { route } }), 0);
  expect('ACCEPTED with another stage value', 'A3E_NO_STAGE', send('ACCEPTED', { stage: 'enter' }), 0);
  if (row.film !== 'travel') return failures;
  // the one signal, ACCEPTED or CONFIRMED
  if (!mutant('M29')) {
    expect('ACCEPTED + stage travel', 'A3E_STAGE_MISSED', send('ACCEPTED', { stage: 'travel' }), 1);
    expect('CONFIRMED + route TRAVEL + stage travel', 'A3E_STAGE_MISSED', send('CONFIRMED', { receipt: { route: 'TRAVEL' }, stage: 'travel' }), 1);
  }
  // once per command: the same frame again, and the terminal frame after the stage frame, start nothing more
  if (!mutant('M30')) {
    const first = send('ACCEPTED', { stage: 'travel' });
    if (first.event) {
      expect('the same stage frame a second time', 'A3E_REPLAY', send('ACCEPTED', { stage: 'travel', id: first.id }), 0);
      expect('the terminal frame after the stage frame', 'A3E_REPLAY', send('CONFIRMED', { stage: 'travel', receipt: { route: 'TRAVEL' }, id: first.id }), 0);
    }
  }
  if (row.filmFollow === 'phase') failures.push(...checkFollowUp(row, film, send, () => uid(++n)));
  return failures;
}

// The second carrier. The command is terminal first (CONFIRMED, supply leg, no stage); the way back arrives as a PHASE/arv delta.
function checkFollowUp(row, film, send, newId) {
  if (typeof film.phase !== 'function') return [`A3E_NO_ADAPTER:${row.id} a filmFollow row needs film.phase(delta): the page must take the PHASE/arv delta that carries the travel marker`];
  const failures = [];
  const delta = (cmd, over = {}) => ({ cmd, phase: 'RETURN_TO_FARM', stage: 'travel', dest: { by: 'player', map: 'prt_fild08' }, ...over });
  const phase = (label, prefix, change, want, skip = false) => {
    const before = film.started();
    film.phase(change);
    const started = film.started() - before;
    if (!skip && started !== want) failures.push(`${prefix}:${row.id} ${label}: ${started} film(s) started, expected ${want}`);
  };
  const settled = () => { const id = newId(); send('CONFIRMED', { id, receipt: { route: 'SUPPLY' } }); return id; };
  const first = settled();
  phase('PHASE delta with stage travel and dest.by player after a terminal supply result', 'A3E_PHASE_MISSED', delta(first), 1, mutant('M49'));
  phase('the same delta a second time', 'A3E_REPLAY', delta(first), 0, mutant('M50'));
  // fix3 (sol F3): the marker is the ONLY condition. Forbidding "the phase name alone" is not enough - an adapter that also requires the name
  // RETURN_TO_FARM would pass every sample above. The same marker + dest.by player with any other phase name, or none, must play too.
  for (const name of ['AUTO_FARM', 'ARRIVED_AT_FARM', 'SUPPLY', undefined]) phase(`the marker with dest.by player and phase name ${name ?? '(none)'} (the name is not a condition)`, 'A3E_PHASE_NAMEGATE', delta(settled(), { phase: name }), 1, mutant('M52'));
  phase('RETURN_TO_FARM + dest.by player without the marker (the phase name is not a signal)', 'A3E_PHASE_NOSIGNAL', delta(settled(), { stage: undefined }), 0, mutant('M47'));
  phase('another stage value', 'A3E_PHASE_NOSIGNAL', delta(settled(), { stage: 'enter' }), 0, mutant('M47'));
  phase('the marker with dest.by system (an automatic supply trip is not played)', 'A3E_PHASE_AUTO', delta(settled(), { dest: { by: 'system', map: 'prt_fild08' } }), 0, mutant('M48'));
  phase('the marker without any dest', 'A3E_PHASE_AUTO', delta(settled(), { dest: undefined }), 0, mutant('M48'));
  // a command that already played its film from the result frame: its later PHASE marker does not play it again
  const played = send('ACCEPTED', { stage: 'travel' });
  if (played.started === 1) phase('PHASE marker for a command whose film already started from its result frame', 'A3E_REPLAY', delta(played.id), 0, mutant('M50'));
  return failures;
}

// ---------- B: fields ----------
export function checkB1(keys, { NATIVE_FIELDS, KNOWN_NOT_DRAWN }) {
  const failures = [];
  for (const key of keys) {
    const drawn = Object.hasOwn(NATIVE_FIELDS, key), known = Object.hasOwn(KNOWN_NOT_DRAWN, key);
    if (drawn && known) failures.push(`B1_BOTH:${key} is in NATIVE_FIELDS and KNOWN_NOT_DRAWN`);
    else if (!drawn && !known && !mutant('M12')) failures.push(`B1_UNMAPPED:${key} is in neither NATIVE_FIELDS nor KNOWN_NOT_DRAWN`);
  }
  return failures;
}

const SAMPLES = Object.freeze({
  phase: 'AUTO_FARM', mode: 'SERVER_AGENT', rev: 5, owner: 'SERVER_AGENT', own: 1, rstate: 'SERVER_AGENT', resident: true, arv: { r: 'X' },
  hp: [333, 500], sp: [70, 100], zeny: 4321, exp: [10, 20], lv: [31, 21], nxt: [100, 200], name: 'Zed', job: 7, skp: 4,
  farm: { kills: 3, gainB: 1, gainJ: 1 }, kills: 3, grind: { map: 'x' }, cstream: {}, inv: { gen: 2, d: [{ i: 0, id: 501, n: 299, eq: 0 }] },
  weight: [130, 2000], slots: [10, 100], supply: { item: 501, amount: 3 }, map: 'geffen', x: 101, y: 102, dead: false, respawning: false,
  cycles: { n: 2 }, stats: { str: 11 }, equip: [[2, 1201, 1]], buffs: [],
  closedThrough: 42, dest: { by: 'player', map: 'prt_fild08' },
  look: [4008, 23, 1201, 1, 0, 5016, 0, 8, 2, 10, 1, 0],
});
const SHAPE_SAMPLES = { 'pair<int,int>': [1, 2], int: 7, string: 'x', bool: true };
const sampleFor = ({ key, shape }) => Object.hasOwn(SAMPLES, key) ? SAMPLES[key] : (SHAPE_SAMPLES[shape] ?? {});
const INVENTORY_CELLS = ['inv', 'invOrder', 'invTotal', 'skills', 'weight', 'equip', 'paperdoll', 'derivedStats'];
function cellsOfKey(key, page) {
  const { NATIVE_FIELDS, MODEL_CELLS } = page.StateApply;
  const cells = new Set();
  for (const path of NATIVE_FIELDS[key] ?? []) {
    const entry = MODEL_CELLS[path];
    for (const cell of entry?.cells ?? []) cells.add(base(cell));
    if (entry?.compare === 'inventory') INVENTORY_CELLS.forEach(cell => cells.add(cell));
    if (entry?.compare === 'equipment') ['equip', 'paperdoll', 'derivedStats', 'inv'].forEach(cell => cells.add(cell));
  }
  return cells;
}
// fields: [{key, shape}] -> one pushed value per key through the real relay, projection, merge and dirty-cell table.
export async function checkB2(fields, env) {
  const failures = [];
  for (const field of fields) {
    const page = env.makePage();
    const { transport, events, nextDelta } = env.makeRelay();
    if (field.key === 'sk') {
      const samples = [
        {reset: true, rows: [[65000, 0, true]], removed: [], more: true},
        {reset: false, rows: [[1, 0, true]], removed: [], more: false},
        {reset: false, rows: [[1, 2, false]], removed: [65000], more: false},
        {reset: false, rows: [], removed: [1], more: false},
      ];
      for (const [index, sk] of samples.entries()) {
        transport.emit(nextDelta({sk}));
        const pushed = events.at(-1), {dirty, incoming} = page.applyDelta(pushed.f ?? {}, {event: pushed});
        const got = dirty === 'all' ? ['all'] : [...dirty], allowed = cellsOfKey('sk', page);
        if (got.some(cell => !allowed.has(base(cell)))) failures.push('B2_EXTRA_CELL:sk outside its exact dependencies');
        if (index > 0 && ['skills', 'jobChange'].some(cell => !got.includes(cell))) failures.push('B2_REQUIRED_CELL:sk skills/jobChange not dirtied');
        if (!Object.hasOwn(incoming.derived ?? {}, 'skills') || incoming.derived.skillsReady !== (index > 0)) failures.push('B2_SKILL_STATE:sk missing reducer paths/readiness');
        if (index === 0 && page.state.derived.skills.length !== 0) failures.push('B2_SKILL_STATE:sk exposed a baseline prefix');
        if (index === 3 && (page.state.derived.skills.length || Object.hasOwn(page.state.derived, 'basicSkillLevel'))) failures.push('B2_SKILL_STATE:sk removal left old aliases');
      }
      if (page.fetchLog.length) failures.push(`B2_FETCH:sk fetches=${page.fetchLog.length}`);
      continue;
    }
    transport.emit(nextDelta({ [field.key]: sampleFor(field) }));
    const pushed = events.find(event => event.type === 'delta');
    if (!pushed) { failures.push(`B2_RELAY:${field.key} the relay did not forward the delta`); continue; }
    const { dirty } = page.applyDelta(pushed.f ?? {});
    const drawn = Object.hasOwn(page.StateApply.NATIVE_FIELDS, field.key);
    const allowed = drawn ? cellsOfKey(field.key, page) : new Set();
    const got = dirty === 'all' ? ['all'] : [...new Set([...dirty].map(base))];
    const extra = got.filter(cell => !allowed.has(cell));
    if (!mutant('M13') && extra.length) failures.push(`B2_EXTRA_CELL:${field.key} ${extra.join(',')}${drawn ? '' : ' (known-not-drawn must dirty nothing)'}`);
    if (page.fetchLog.length) failures.push(`B2_FETCH:${field.key} fetches=${page.fetchLog.length}`);
  }
  return failures;
}

// fields: [{key, worstBytes}]; limits {frame, full}. Unmeasured (null) is a failure for a row that claims to be wired.
export function checkB3(fields, { frame, full = null }) {
  const failures = [];
  let sum = 0;
  for (const { key, worstBytes } of fields) {
    if (worstBytes === null || worstBytes === undefined) { failures.push(`B3_BYTES:${key} worst case not measured`); continue; }
    sum += worstBytes;
    if (!mutant('M14') && worstBytes > frame) failures.push(`B3_BYTES:${key} ${worstBytes}B > frame cap ${frame}B`);
  }
  if (!mutant('M14') && full !== null && sum > full) failures.push(`B3_BYTES:full ${sum}B > viewer cap ${full}B`);
  return failures;
}

// ---------- C: reason codes ----------
export function checkC1(codes, lookup, generic = {}) {
  const failures = [];
  for (const { code, kind, audience = 'player' } of codes) {
    if (audience !== 'player') continue;
    const text = lookup(code) ?? (kind === 'UNCERTAIN' || kind === 'PROGRESS' ? generic[kind] : undefined);
    if (!mutant('M15') && !text) failures.push(`C1_TEXT:${code} has no player text`);
    else if (text && (!CJK.test(text) || CODE_LIKE.test(text))) failures.push(`C1_TEXT:${code} shows "${text}"`);
  }
  return failures;
}

export function checkC3(rows, codes) {
  const failures = [];
  const player = new Set(codes.filter(entry => (entry.audience ?? 'player') === 'player').map(entry => entry.code));
  for (const row of rows) for (const { nativeCode } of row.replaces ?? []) {
    if (!mutant('M16') && !player.has(nativeCode)) failures.push(`C3_U4:${row.id} ${nativeCode} is not a player code of the pinned reason-codes copy`);
  }
  return failures;
}

// sets: {native:{uncertain,progress}, web:{outcome:{uncertain,progress}, delta:{uncertain,progress}}, webOnly:[codes the page makes itself]}
// knownGaps: codes Native classifies that the Web copies do not (a registered legacy debt); still missing = tolerated, fixed = stale.
export function checkC4({ native, web, webOnly = [] }, { knownGaps = [] } = {}) {
  if (mutant('M17')) return [];
  const failures = [];
  const diff = (a, b) => [...a].filter(code => !b.has(code));
  for (const kind of ['uncertain', 'progress']) {
    const truth = new Set(native[kind]);
    for (const [name, copy] of Object.entries(web)) {
      const have = new Set(copy[kind]);
      const missing = diff(truth, have).filter(code => !knownGaps.includes(code)), extra = diff(have, truth).filter(code => !webOnly.includes(code));
      if (missing.length) failures.push(`C4_KIND:${name} lacks ${kind} ${missing.join(',')}`);
      if (extra.length) failures.push(`C4_KIND:${name} has undeclared ${kind} ${extra.join(',')}`);
    }
  }
  for (const code of knownGaps) {
    const everywhere = Object.values(web).every(copy => copy.uncertain.includes(code) || copy.progress.includes(code));
    if (everywhere) failures.push(`STALE_LEGACY:C4 ${code} is classified in every Web copy now: delete it from the c4-classification group`);
  }
  return failures;
}

// A wired row runs the whole A suite; a legacy row runs A4 only (no read after the result; table-model.mjs measures its other reasons).
// A legacy A4 failure already there on 12/16 is listed in A4_LEGACY_ALLOWLIST (key "<code>:<row>", pkg + until, only shrinks; same
// rules as the poll allowlist). This is the single loop every row goes through: a row added to the table is tested the moment it exists.
export async function runRow(row, ex, env, entryFactory, { a4Allow = A4_LEGACY_ALLOWLIST, today } = {}) {
  if (row.status !== 'wired') {
    const failures = await checkA4(row, ex, env), keyOf = (line) => `${line.slice(0, line.indexOf(':'))}:${row.id}`;
    const problems = checkClassified(failures.map(keyOf), a4Allow.filter((entry) => entry.key.endsWith(`:${row.id}`)), today);
    return problems.map((p) => p.startsWith('new-poll::') ? failures.find((line) => keyOf(line) === p.slice(10)) : `A4_ALLOW:${p}`);
  }
  if (!entryFactory) return [`ENTRY_MISSING:${row.id} no entry adapter for ${JSON.stringify(row.entry)}`];
  return [...await checkA1(row, ex, entryFactory), ...await checkA2(row, ex, entryFactory), ...await checkA3(row, ex, env), ...await checkA4(row, ex, env), ...await checkA3e(row, ex, env)];
}
