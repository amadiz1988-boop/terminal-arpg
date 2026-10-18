// G8L-211 fix6: m3/m4 and original gacha command lifetime. Component fixtures only; no Native/runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createGachaHub} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {waitPastDeadline} from '../ops/ro-stack/dashboard/command-wait.mjs';
import {commandOutcome, isSettled, isTerminalOutcome, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const app = readFileSync(new URL('poc/gacha-v1/app.js', root), 'utf8');
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
const within = p => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(Error('observer did not finish')), 700).unref())]);
const part = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
function rig({status = 'QUEUED', reasonCode = null} = {}) {
  const timers = new Map(); let timerId = 0;
  const c = {AbortController, setTimeout: (fn, ms) => {timers.set(++timerId, {fn, ms}); return timerId;}, clearTimeout: id => timers.delete(id)};
  c.globalThis = c; runInNewContext(readFileSync(new URL('state-delta.js', root), 'utf8'), c);
  const bus = c.StateDelta.createCommandBus({setTimer: c.setTimeout, clearTimer: c.clearTimeout});
  const listeners = new Map(), requests = [], reveals = [], renderings = [], buttons = [];
  let pending = {charId: 7, operation: 'draw', body: {commandId: 'gacha-6'}};
  const row = {commandId: 'gacha-6', charId: 7, status, reasonCode};
  const client = {get pending() {return pending;}, submit: async () => ({command: row}),
    isUncertain(r) {if (commandOutcome(r) === 'UNCERTAIN') {pending.uncertain = true; return true;} return false;},
    closeUnknown(r) {if (commandOutcome(r) !== 'UNKNOWN_CLOSED') return false; pending = null; return true;},
    settle(r) {if (!isTerminalOutcome(commandOutcome(r))) return false; pending = null; return true;},
    readback: async () => ({command: row})};
  const entry = {charId: 7, accountId: 8, onHub: true, available: true, native: {admission: {service_gacha_draw: true}, machines: {refine: {available: true, prices: {'1': 5}}}}};
  const ctx = {AbortController, waitPastDeadline, commandOutcome, isSettled, isTerminalOutcome, COMMAND_OUTCOME_TEXT,
    commandResults: () => bus, globalThis: {StateDelta: c.StateDelta}, LIVE: true, client, liveEntry: entry, servicePush: null,
    busy: false, revealOpen: false, transactionMessage: '', redeemSnapshot: null, page: 'gacha',
    pools: {machines: {refine: {label: '精鍊', prizes: []}}}, cardCatalog: null,
    renderPages() {renderings.push(ctx.transactionMessage);}, wallet() {},
    canRetryPending: () => true, canTransact: () => true,
    connectServicePush: opts => {ctx.pushOptions = opts; return {stop() {ctx.stops = (ctx.stops || 0) + 1;}};},
    fetch: async (url, options) => {requests.push({url, options}); return {ok: true, json: async () => entry};},
    addEventListener: (name, fn) => listeners.set(name, fn), window: {addEventListener: (name, fn) => listeners.set(name, fn)},
    GachaReveal: class {constructor(options) {reveals.push(options);} close() {}},
    el: (tag, cls, text) => {const node = {tag, textContent: text, append() {}}; buttons.push(node); return node;},
    $: () => ({}), gachaHub: createGachaHub({read: async () => {}})};
  // Execute production controller functions as-is, not a reimplementation. New scope code is included when present.
  const scopeStart = app.indexOf('let liveScope');
  const scope = scopeStart < 0 ? '' : app.slice(scopeStart, app.indexOf('async function refreshEntry()', scopeStart));
  runInNewContext(scope + '\n' + part('async function refreshEntry()', 'function renderPages()') + '\n' + part('const closedReason =', 'const canTransact =') + '\nthis.closedReason = closedReason;', ctx);
  return {ctx, client, bus, timers, requests, reveals, renderings, buttons, listeners,
    fire() {for (const [id, {fn}] of [...timers]) {timers.delete(id); fn();}},
    push(status, reasonCode = null) {bus.deliver({command: {...row, status, reasonCode, receipt: {operation: 'GACHA_DRAW', reason: reasonCode, request: {machineId: 'refine'}, rewards: [], currencySpent: 5}}});},
    abort() {listeners.get('pagehide')?.();}};
}

test('m3: known refusal reuses shared Chinese mapping; unknown is generic Chinese', async () => {
  const h = rig();
  const known = await h.ctx.settleLive({status: 'REJECTED', reasonCode: 'ownership_conflict', receipt: {reason: 'ownership_conflict'}});
  assert.equal(known, '伺服器拒絕交易：角色目前由其他控制來源持有');
  const g = rig();
  const unknown = await g.ctx.settleLive({status: 'REJECTED', reasonCode: 'NEW_NATIVE_SECRET', receipt: {reason: 'NEW_NATIVE_SECRET'}});
  assert.equal(unknown, '伺服器拒絕交易：這次操作沒有完成，請稍後再試');
  h.ctx.liveEntry.available = false; h.ctx.liveEntry.reason = 'NEW_ENTRY_CODE';
  assert.doesNotMatch(h.ctx.closedReason('draw', 'refine'), /NEW_ENTRY_CODE/);
});

test('m4: arrival read failure becomes explicit recoverable error, no automatic retry', async () => {
  let reads = 0, changed = 0;
  const hub = createGachaHub({read: async () => {reads++; throw Error('network');}, changed: () => changed++});
  hub.adopt({onHub: false}); hub.pushed('g8l_hub'); await flush();
  assert.equal(hub.recovery?.(), 'error'); assert.ok(changed > 0);
  for (let i = 0; i < 20; i++) hub.pushed('g8l_hub'); await flush(); assert.equal(reads, 1);
  await hub.retryEntry(); assert.equal(reads, 2); assert.equal(hub.recovery(), 'error');
});

test('m4: stale entry is an error; one manual click makes one read and concurrent clicks coalesce', async () => {
  let reads = 0, finish;
  const hub = createGachaHub({read: async () => {reads++; if (reads === 1) hub.adopt({onHub: false}); else {await new Promise(r => {finish = r;}); hub.adopt({onHub: true});}}});
  hub.adopt({onHub: false}); hub.pushed('g8l_hub'); await flush();
  assert.equal(hub.recovery?.(), 'error');
  const a = hub.retryEntry(), b = hub.retryEntry(); await flush();
  assert.equal(reads, 2); assert.equal(hub.recovery(), 'reading'); finish(); await Promise.all([a,b]);
  assert.equal(hub.recovery(), null); assert.equal(hub.entry().onHub, true);
});

test('m4: production UI exposes error and explicit reread button, not perpetual loading', async () => {
  const h = rig(); h.ctx.liveEntry.onHub = false;
  let reads = 0;
  h.ctx.gachaHub = createGachaHub({read: async () => {reads++; throw Error('network');}});
  h.ctx.gachaHub.adopt(h.ctx.liveEntry); h.ctx.gachaHub.pushed('g8l_hub'); await flush();
  assert.match(h.ctx.closedReason('draw', 'refine'), /讀取失敗/);
  const root = {append() {}}; h.ctx.pendingControls(root);
  const retry = h.buttons.find(b => b.textContent === '重新讀取轉蛋狀態'); assert.ok(retry, 'error must have manual exit');
  await retry.onclick(); await flush(); assert.equal(reads, 2);
});

for (const initial of ['QUEUED', 'UNCERTAIN']) test(`gacha ${initial}: original command follows uncertainty/deadline to terminal, no stale readback/reveal`, async () => {
  const h = rig(initial === 'UNCERTAIN' ? {status: 'ACCEPTED', reasonCode: 'GACHA_RESULT_UNKNOWN'} : {});
  let done = false; const run = h.ctx.liveTransaction('draw', {}); void run.then(() => {done = true;}); await flush();
  if (initial === 'QUEUED') {h.fire(); await flush(); assert.ok(h.renderings.includes(COMMAND_OUTCOME_TEXT.CHECKING)); h.push('ACCEPTED', 'GACHA_RESULT_UNKNOWN'); await flush();}
  assert.equal(done, false); assert.ok(h.client.pending?.uncertain, 'uncertain is recorded, not settled');
  assert.equal(h.requests.length, 0, 'no reads on uncertainty/deadline');
  assert.equal(h.bus.pending().length, 1, 'original command retained for reconnect replay');
  h.push('CONFIRMED'); await within(run);
  assert.equal(h.client.pending, null); assert.equal(h.requests.length, 0, 'late terminal cannot trigger old readback');
  assert.equal(h.reveals.length, 0, 'late terminal cannot animate an expired intent');
  assert.equal(h.bus.pending().length, 0);
});

for (const afterDeadline of [false, true]) test(`scope abort ${afterDeadline ? 'after' : 'before'} deadline releases observer immediately without later push`, async () => {
  const h = rig(); const run = h.ctx.liveTransaction('draw', {}); await flush();
  if (afterDeadline) {h.fire(); await flush();}
  assert.equal(h.bus.pending().length, 1); h.abort(); await flush();
  assert.equal(h.bus.pending().length, 0, 'abort must remove watched command');
  assert.equal(h.timers.size, 0); await within(run); assert.ok(h.client.pending, 'abort never cancels Native command');
  const count = h.renderings.length; h.push('CONFIRMED'); await flush();
  assert.equal(h.renderings.length, count); assert.equal(h.requests.length, 0); assert.equal(h.reveals.length, 0);
});

test('scope: changed character discards a readback already in flight, no reveal', async () => {
  const h = rig(); let resolve;
  h.ctx.fetch = async () => {h.requests.push('entry'); return new Promise(r => {resolve = r;});};
  const run = h.ctx.liveTransaction('draw', {}); await flush(); h.push('CONFIRMED'); await flush();
  h.abort(); resolve({ok: true, json: async () => ({charId: 99, accountId: 100, onHub: true})}); await within(run);
  assert.equal(h.ctx.liveEntry.charId, 7, 'departed view cannot adopt late read');
  assert.equal(h.reveals.length, 0); assert.equal(h.client.pending?.charId, 7);
});

test('scope: page switches and close clean the scoped wait; waitPastDeadline receives AbortSignal', () => {
  assert.match(app, /signal:\s*scope\.signal/);
  assert.match(part("document.querySelectorAll('#pages button').forEach((b) => (b.onclick", '// LIVE reads'), /abortLiveScope\(/);
  assert.match(part("$('#closeBtn').onclick", '\nNONEXISTENT_END'), /abortLiveScope\(/);
});
