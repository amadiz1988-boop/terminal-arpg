// G8L-211 fix6: m3/m4 and original gacha command lifetime. Component fixtures only; no Native/runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createGachaHub, createGachaClient} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import * as gachaClient from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {waitPastDeadline} from '../ops/ro-stack/dashboard/command-wait.mjs';
import {readJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import {commandAdmissionRefused} from '../ops/ro-stack/dashboard/command-post.mjs';
import {commandOutcome, isSettled, isTerminalOutcome, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const app = readFileSync(new URL('poc/gacha-v1/app.js', root), 'utf8');
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
const within = p => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(Error('observer did not finish')), 700).unref())]);
const part = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
function rig({status = 'QUEUED', reasonCode = null} = {}) {
  const timers = new Map(); let timerId = 0;
  const c = {AbortController, setTimeout: (fn, ms) => {timers.set(++timerId, {fn, ms}); return timerId;}, clearTimeout: id => timers.delete(id)};
  c.globalThis = c; loadDashboardCore({files: ['state-delta'], autoRequires: false, context: c});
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
  const ctx = {AbortController, waitPastDeadline, readJson, commandAdmissionRefused, commandOutcome, isSettled, isTerminalOutcome, COMMAND_OUTCOME_TEXT,
    commandResults: () => bus, globalThis: {StateDelta: c.StateDelta}, LIVE: true, client, liveEntry: entry, servicePush: null,
    busy: false, revealOpen: false, transactionMessage: '', redeemSnapshot: null, page: 'gacha',
    pools: {machines: {refine: {label: '精鍊', prizes: []}}}, gods: {}, exchange: {}, cardCatalog: {},
    renderPages() {renderings.push(ctx.transactionMessage);}, wallet() {}, loadGachaPage: () => ctx.refreshEntry(),
    canRetryPending: () => true, canTransact: () => true,
    connectServicePush: opts => {ctx.pushOptions = opts; return {stop() {ctx.stops = (ctx.stops || 0) + 1;}};},
    fetch: async (url, options) => {requests.push({url, options}); return {ok: true, json: async () => entry};},
    addEventListener: (name, fn) => listeners.set(name, fn), window: {addEventListener: (name, fn) => listeners.set(name, fn)},
    GachaReveal: class {constructor(options) {reveals.push(options);} close() {}},
    el: (tag, cls, text) => {const node = {tag, textContent: text, append() {}}; buttons.push(node); return node;},
    $: () => ({}), gachaHub: createGachaHub({read: async () => {}})};
  // Execute production controller functions as-is, not a reimplementation. New scope code is included when present.
  const scopeStart = app.indexOf('let liveScope');
  const scope = scopeStart < 0 ? '' : app.slice(scopeStart, app.indexOf('async function refreshEntry(', scopeStart));
  runInNewContext(scope + '\n' + part('async function refreshEntry(', 'function renderPages()') + '\n' + part('const closedReason =', 'const canTransact =') + '\nthis.closedReason = closedReason;', ctx);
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
  h.ctx.transactionMessage = '抽卡完成，請以目前背包與餘額為準';
  assert.match(h.ctx.closedReason('draw', 'refine'), /讀取失敗/, 'an old terminal notice must not hide arrival recovery failure');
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

test('scope: a same-character entry returned after leaving is discarded too', async () => {
  const h = rig(); let resolve;
  h.ctx.fetch = async () => new Promise(r => {resolve = r;});
  const run = h.ctx.liveTransaction('draw', {}); await flush(); h.push('CONFIRMED'); await flush();
  h.abort(); resolve({ok: true, json: async () => ({charId: 7, accountId: 8, onHub: true, available: false})}); await within(run);
  assert.equal(h.ctx.liveEntry.available, true, 'same character does not make a departed response current');
  assert.equal(h.reveals.length, 0); assert.ok(h.client.pending);
});

test('scope: character changed during GET without an abort cannot be overwritten by the old response', async () => {
  const h = rig(); let resolve;
  h.ctx.fetch = async () => new Promise(r => {resolve = r;});
  const run = h.ctx.liveTransaction('draw', {}); await flush(); h.push('CONFIRMED'); await flush();
  h.ctx.liveEntry = {...h.ctx.liveEntry, charId: 99};
  resolve({ok: true, json: async () => ({charId: 7, accountId: 8, onHub: true})}); await within(run);
  assert.equal(h.ctx.liveEntry.charId, 99, 'scope identity must still be checked after the bounded read');
  assert.equal(h.reveals.length, 0); assert.equal(h.client.pending.charId, 7);
});

const redeemPayload = {inventoryGeneration: 1, source: 'inventory', itemId: 4001, amount: 1, inventoryIndex: 2,
  itemIdentity: {internalId: 1, itemId: 4001, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0,0,0,0], options: Array.from({length: 5}, () => ({id: 0, value: 0, param: 0}))}};
async function realRig({request, submitOptions = {}} = {}) {
  const h = rig(); await h.ctx.refreshEntry(); h.requests.length = 0;
  h.ctx.liveEntry.native.revision = 10; h.ctx.liveEntry.native.admission.service_gacha_redeem = true;
  const saved = new Map(), storage = {getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v), removeItem: k => saved.delete(k)};
  const client = createGachaClient({storage, redeemRate: itemId => itemId === 4001 ? 1 : null, newId: () => 'real-gacha', request: request ?? (async () => ({ok: true, json: async () => ({command: {commandId: 'real-gacha', charId: 7, expectedRevision: 10, status: 'QUEUED'}})}))});
  const submit = client.submit.bind(client);
  client.submit = (operation, entry, payload, options) => submit(operation, entry, payload, {...options, ...submitOptions});
  h.ctx.client = client;
  const terminal = (status = 'CONFIRMED') => ({commandId: 'real-gacha', charId: 7, expectedRevision: 10, status,
    reasonCode: status === 'CONFIRMED' ? null : 'ownership_conflict', resultingRevision: 11, confirmedAt: 1,
    receipt: {schema: 'g8l125-gacha-receipt/1', commandId: 'real-gacha', requestId: 'real-gacha', operation: 'GACHA_REDEEM',
      accountId: 8, charId: 7, resultingRevision: 11, status, outcome: status, request: redeemPayload,
      reason: status === 'CONFIRMED' ? 'OK' : 'ownership_conflict', mutated: status === 'CONFIRMED',
      currencyItemId: 60000, prices: [], rewards: [],
      currencyBefore: 10, currencyAfter: status === 'CONFIRMED' ? 11 : 10, currencyDelta: status === 'CONFIRMED' ? 1 : 0,
      picklog: status === 'CONFIRMED' ? [{itemId: 4001, amount: -1, type: 'N'}, {itemId: 60000, amount: 1, type: 'N'}] : [],
      inventoryGenerationAfter: 2, redeem: {source: 'inventory', itemId: 4001, amount: 1, sourceIndex: 2, itemIdentity: redeemPayload.itemIdentity,
        storageGenerationBefore: null, storageGenerationAfter: null,
        inventoryGenerationBefore: 1, sourceAmountBefore: 2, sourceAmountAfter: 1}}});
  return {...h, realClient: client, terminal, storage};
}

test('real client: UNCERTAIN then valid REJECTED clears pending, malformed mutated rejection does not', async () => {
  const h = await realRig(); const run = h.ctx.liveTransaction('redeem', redeemPayload); await flush();
  h.bus.deliver({command: {commandId: 'real-gacha', charId: 7, status: 'ACCEPTED', reasonCode: 'GACHA_RESULT_UNKNOWN'}}); await flush();
  const rejected = h.terminal('REJECTED');
  assert.equal(h.realClient.settle({...rejected, receipt: {...rejected.receipt, mutated: true}}, 8), false);
  h.bus.deliver({command: rejected}); await within(run);
  assert.equal(h.realClient.pending, null); assert.equal(h.ctx.transactionMessage, '伺服器拒絕交易：角色目前由其他控制來源持有');
  assert.equal(h.requests.length, 0);
});

for (const projection of ['behind', 'ahead']) test(`real client: late terminal receipt settles with ${projection} projection without old readback/reveal`, async () => {
  const h = await realRig(); const run = h.ctx.liveTransaction('redeem', redeemPayload); await flush();
  h.fire(); await flush(); if (projection === 'ahead') h.ctx.liveEntry.native.revision = 99;
  h.bus.deliver({command: h.terminal()}); await within(run);
  assert.equal(h.realClient.pending, null, 'valid Native receipt must not wait for an obsolete exact projection');
  assert.equal(h.requests.length, 0); assert.equal(h.reveals.length, 0);
});

test('scope: queued arrival read cannot acquire a fresh scope after pagehide', async () => {
  const h = rig(); const hub = createGachaHub({read: () => h.ctx.refreshEntry()});
  hub.adopt({onHub: false}); hub.pushed('g8l_hub'); h.abort(); await flush();
  assert.equal(h.requests.length, 0);
});

for (const stale of [false, true]) test(`m4: leave/reenter during the previous arrival read (${stale ? 'stale' : 'failed'}) gives manual recovery`, async () => {
  let finish, reads = 0;
  const hub = createGachaHub({read: () => {reads++; return new Promise((resolve, reject) => {finish = () => {if (stale) {hub.adopt({onHub: false}); resolve();} else reject(Error('network'));};});}});
  hub.adopt({onHub: false}); hub.pushed('g8l_hub'); await flush(); hub.pushed('field'); hub.pushed('g8l_hub'); finish(); await flush();
  assert.equal(reads, 1, 'no automatic retry of an old in-flight read');
  assert.equal(hub.recovery(), 'error', 'new arrival must not stay in perpetual loading');
});

test('deadline releases UI busy while retaining the original observer; actual tab click aborts it', async () => {
  const h = rig(); const run = h.ctx.liveTransaction('draw', {}); await flush(); h.fire(); await flush();
  assert.equal(h.ctx.busy, false, 'deadline ends spinner, pending still blocks duplicate transaction');
  const button = {dataset: {page: 'exchange'}}; h.ctx.document = {querySelectorAll: () => [button]};
  runInNewContext(part("document.querySelectorAll('#pages button').forEach((b) => (b.onclick", '// LIVE reads'), h.ctx);
  button.onclick(); await within(run); assert.equal(h.bus.pending().length, 0);
});

test('recovered uncertain draw cannot run old readback or reveal when first lookup is terminal', async () => {
  const h = rig({status: 'CONFIRMED'}); h.client.pending.uncertain = true;
  h.ctx.client.readback = async () => ({command: {commandId: 'gacha-6', charId: 7, status: 'CONFIRMED', receipt: {operation: 'GACHA_DRAW', request: {machineId: 'refine'}, rewards: []}}});
  await h.ctx.queryPending(); assert.equal(h.requests.length, 0); assert.equal(h.reveals.length, 0);
});

test('manual query takes over an expired observer without duplicate settlement or stale side effects', async () => {
  const h = await realRig(); const original = h.ctx.liveTransaction('redeem', redeemPayload); await flush(); h.fire(); await flush();
  assert.equal(h.bus.pending().length, 1); const query = h.ctx.queryPending(); await flush(); await within(original);
  assert.equal(h.bus.pending().length, 1, 'one replacement observer, not two waiters for the same command');
  h.bus.deliver({command: h.terminal()}); await within(query);
  assert.equal(h.realClient.pending, null); assert.equal(h.bus.pending().length, 0);
  assert.equal(h.requests.length, 0); assert.equal(h.reveals.length, 0);
});

test('scope: BFCache pageshow renews only the view, no read until a deliberate query', async () => {
  const h = rig(); let lookups = 0; h.client.pending.uncertain = true;
  h.ctx.client.readback = async () => {lookups++; return {command: {status: 'REJECTED', reasonCode: 'ownership_conflict', receipt: {reason: 'ownership_conflict'}}};};
  h.abort(); h.listeners.get('pageshow')?.({persisted: true}); await flush(); assert.equal(lookups, 0); assert.equal(h.requests.length, 0);
  await h.ctx.queryPending(); assert.equal(lookups, 1); assert.equal(h.client.pending, null); assert.equal(h.ctx.busy, false);
});

test('scope: a disposed transaction cannot POST or acquire busy state before scope validation', async () => {
  const h = rig(); let posts = 0; h.ctx.client.submit = async () => {posts++; return {command: {status: 'QUEUED'}};};
  h.abort(); const run = h.ctx.liveTransaction('draw', {}); await flush(); assert.equal(posts, 0); assert.equal(h.ctx.busy, false); await within(run);
});

test('scope: queued recovery lookup cannot renew a disposed page', async () => {
  const h = rig(); let lookups = 0;
  h.ctx.client.readback = async () => {lookups++; return {command: {status: 'QUEUED'}};};
  h.abort(); const run = h.ctx.queryPending(); await flush(); assert.equal(lookups, 0);
  await within(run);
});

test('real client: deadline expiration survives reload and cannot become a fresh reveal', async () => {
  const h = await realRig(); const run = h.ctx.liveTransaction('redeem', redeemPayload); await flush(); h.fire(); await flush();
  assert.equal(h.realClient.pending.expired, true); h.abort(); await within(run);
  const recovered = createGachaClient({storage: h.storage, redeemRate: itemId => itemId === 4001 ? 1 : null, request: async () => ({ok: true, json: async () => ({command: h.terminal()})})});
  assert.equal(recovered.pending.expired, true); const g = rig(); g.ctx.client = recovered;
  await g.ctx.queryPending(); assert.equal(recovered.pending, null); assert.equal(g.requests.length, 0); assert.equal(g.reveals.length, 0);
});

test('real client: inventory redeem Native delete/add may advance generation by two, not exactly one', async () => {
  const h = await realRig(); await h.realClient.submit('redeem', h.ctx.liveEntry, redeemPayload);
  const command = h.terminal(); command.receipt.inventoryGenerationAfter = 3;
  assert.equal(h.realClient.settle(command, 8, null, {terminalOnly: true}), true);
  assert.equal(h.realClient.pending, null);
});

test('late redeem uses the submitted card canonical payout, not another tier, and fails closed without catalog', async () => {
  const h = await realRig(); await h.realClient.submit('redeem', h.ctx.liveEntry, redeemPayload);
  const command = h.terminal(), wrong = structuredClone(command);
  wrong.receipt.currencyDelta = 50; wrong.receipt.currencyAfter = 60; wrong.receipt.picklog[1].amount = 50;
  assert.equal(h.realClient.settle(wrong, 8, null, {terminalOnly: true}), false, 'NORMAL 4001 must not take MVP rate');
  const noCatalog = createGachaClient({storage: h.storage});
  assert.equal(noCatalog.settle(command, 8, null, {terminalOnly: true}), false, 'missing canonical lookup retains intent');
  assert.ok(noCatalog.pending); assert.equal(h.realClient.settle(command, 8, null, {terminalOnly: true}), true);
});

test('canonical rate lookup uses only a complete existing catalog and maps all three tiers', () => {
  assert.equal(typeof gachaClient.gachaRedeemRate, 'function');
  const catalog = {schema: 'ghost-island-card-synthesis-pools/2', pools: {
    NORMAL: {cards: [4001, ...Array.from({length: 591}, (_, i) => 10000 + i)]},
    BOSS: {cards: Array.from({length: 60}, (_, i) => 20000 + i)},
    MVP: {cards: Array.from({length: 57}, (_, i) => 30000 + i)}}};
  for (const [itemId, rate] of [[4001,1],[20000,10],[30000,50],[99999,null]]) assert.equal(gachaClient.gachaRedeemRate(catalog, itemId), rate);
  assert.equal(gachaClient.gachaRedeemRate(null, 4001), null);
  catalog.pools.MVP.cards[0] = 4001; assert.equal(gachaClient.gachaRedeemRate(catalog, 4001), null, 'duplicate identities fail closed');
});

test('real client: terminalOnly rejects forged context and malformed receipt values without changing projection', async () => {
  const h = await realRig(); await h.realClient.submit('redeem', h.ctx.liveEntry, redeemPayload);
  const command = h.terminal(), native = JSON.stringify(h.ctx.liveEntry.native);
  const receipts = [{commandId: 'other'}, {requestId: 'other'}, {schema: 'other'}, {accountId: 99}, {charId: 99},
    {resultingRevision: 99}, {request: {...redeemPayload, amount: 2}}, {mutated: false}, {currencyAfter: 999},
    {currencyDelta: 2}, {currencyItemId: 123}, {prices: [1]}, {rewards: [{itemId: 4001, amount: 1}]},
    {picklog: []}, {picklog: [{itemId: 4001, amount: -1, type: 'N'}, {itemId: 60000, amount: 99, type: 'N'}]},
    {inventoryGenerationAfter: 1}, {redeem: {...command.receipt.redeem, sourceAmountAfter: 2}},
    {redeem: {...command.receipt.redeem, storageGenerationBefore: 1}}];
  for (const patch of receipts) assert.equal(h.realClient.settle({...command, receipt: {...command.receipt, ...patch}}, 8, null, {terminalOnly: true}), false);
  assert.ok(h.realClient.pending); assert.equal(h.realClient.settle(command, 8, null, {terminalOnly: true}), true);
  assert.equal(JSON.stringify(h.ctx.liveEntry.native), native, 'settlement never invents an unpushed balance');
});

test('scope: page switches and close clean the scoped wait; waitPastDeadline receives AbortSignal', () => {
  assert.match(app, /signal:\s*scope\.signal/);
  assert.match(part("document.querySelectorAll('#pages button').forEach((b) => (b.onclick", '// LIVE reads'), /abortLiveScope\(/);
  assert.match(part("$('#closeBtn').onclick", '\nNONEXISTENT_END'), /abortLiveScope\(/);
});

// Like the wallet fixture, only the VM child needs the flag; keep the existing node:test/notify entry.
async function inGachaPage(commandId, body) {
 const fixture = new URL('./lib/gacha-wallet-fixture.mjs', import.meta.url).href;
 const script = `import assert from 'node:assert/strict';
   import {gachaPageFixture} from ${JSON.stringify(fixture)};
   const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
   const h = await gachaPageFixture({observe:true, commandId:${JSON.stringify(commandId)}, entry:{accountId:8,charId:7,consistent:true,revision:10,map:'g8l_hub',onHub:true,available:true,
     native:{revision:10,wallet:{balance:100},inventory:[],admission:{service_gacha_draw:true,service_gacha_redeem:true},machines:{refine:{available:true,prices:{'1':5}}}}}});
   try {${body}} finally {h.stop();}`;
 try {
   const {stdout} = await promisify(execFile)(process.execPath, ['--max-old-space-size=512', '--experimental-vm-modules',
     ...process.execArgv.filter(arg => arg.startsWith('--import=')), '--input-type=module', '-e', script],
     {cwd: new URL('../', import.meta.url), timeout:30000, windowsHide:true, maxBuffer:1024*1024});
   process.stdout.write(stdout);
 } catch(error) {throw Error(error.stderr || error.message, {cause:error});}
}

test('RV67 takeover during POST cannot trigger the departed reveal or GET',async()=>inGachaPage('00000000-0000-4000-8000-000000000067',`
 const {streams}=h;
 await h.ctx.refreshEntry();streams[0].emit('full',{cid:7,epoch:'rv67',seq:1,f:{map:'g8l_hub'}});h.requests.length=0;let finish;
 const fetch=h.context.fetch;
 h.context.fetch=(url,options)=>options?.method==='POST'?new Promise(r=>finish=data=>r(new Response(JSON.stringify(data)))):fetch(url,options);
 const run=h.ctx.liveTransaction('draw',{});await flush();
 streams[0].emit('taken',{cid:7});assert.equal(streams[0].closed,true);
 const scopeEnded=h.ctx.liveScope.signal.aborted;
 finish({command:{commandId:'00000000-0000-4000-8000-000000000067',charId:7,status:'CONFIRMED',receipt:{operation:'GACHA_DRAW',request:{machineId:'refine'},rewards:[],currencySpent:5}}});
 await run;console.log('RV67 takeover',JSON.stringify({reads:h.requests.length,reveals:h.reveals.length,pending:h.client.pending}));
 try{assert.equal(scopeEnded,true,'takeover must end the page scope, including reads outside command wait');assert.equal(h.requests.length,0,'takeover must invalidate the old intent, not merely inert the DOM');assert.equal(h.reveals.length,0);}finally{h.abort();}
`));
function acceptanceClock() {
 const timers = new Map(); let serial = 0;
 return {timers, setTimer(fn, ms) {timers.set(++serial, {fn, ms}); return serial;}, clearTimer: id => timers.delete(id),
   fire() {assert.equal(timers.size, 1, 'exactly one transport deadline or backoff'); const [id, task] = timers.entries().next().value; timers.delete(id); task.fn(); return task.ms;}};
}
for (const stage of ['headers', 'body']) test(`fix9 gacha POST ${stage}: three deadlines and exactly two backoffs retain identical body and ID`, async () => {
 const clock = acceptanceClock(), saved = new Map(), calls = [], owner = new AbortController();
 const client = createGachaClient({storage: {getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v), removeItem: k => saved.delete(k)},
   newId: () => 'deadline-post', request: (url, options) => {calls.push({url, ...options}); return stage === 'headers' ? new Promise(() => {}) : Promise.resolve({ok: true, json: () => new Promise(() => {})});}});
 const h = rig(); h.ctx.liveEntry.native.admission.service_gacha_redeem = true;
 let failure;
 const post = client.submit('redeem', h.ctx.liveEntry, redeemPayload, {...clock, random: () => 0.4, signal: owner.signal});
 void post.catch(error => {failure = error;});
 try {
   await flush(); const original = calls[0].body;
   for (let attempt = 0; attempt < 3; attempt++) {
     assert.equal(calls.length, attempt + 1); assert.equal(calls[attempt].body, original);
     assert.equal(JSON.parse(calls[attempt].body).commandId, 'deadline-post');
     assert.equal(clock.fire(), 12000, 'each attempt bounds both headers and JSON'); await flush();
     assert.equal(calls[attempt].signal.aborted, true, 'expired transport releases its owner');
     if (attempt < 2) {assert.equal(failure, undefined); assert.equal(clock.fire(), 300 * 2 ** attempt, 'exponential backoff with deterministic jitter'); await flush();}
   }
   assert.equal(failure?.code, 'REQUEST_TIMEOUT'); assert.equal(failure?.acceptanceUnknown, true);
   assert.match(failure.message, /結果未定/); assert.equal(client.pending.body.commandId, 'deadline-post');
   assert.equal(clock.timers.size, 0); assert.equal(calls.length, 3);
 } finally {owner.abort(); h.abort(); await post.catch(() => {});}
});

for (const [status, code] of [[400, 'invalid_payload'], [429, 'rate_limit'], [409, 'stale_revision'], [503, 'GACHA_DISABLED']]) test(`fix9 actual gacha HTTP ${status} ${code} ends admission wait without expiration or resend`, async () => {
 const calls = [], h = await realRig({request: async (url, options) => {calls.push({url, options}); return {ok: false, status, json: async () => ({error: code, admission: 'refused'})};}});
 const run = h.ctx.liveTransaction('redeem', redeemPayload); await flush();
 try {
   assert.equal(h.bus.pending().length, 0, 'explicit admission refusal has no terminal push to wait for');
   assert.equal(h.realClient.pending.expired, undefined, 'refusal is not a transport deadline');
   assert.equal(h.realClient.pending.body.commandId, 'real-gacha');
   assert.equal(h.ctx.busy, false); assert.match(h.ctx.transactionMessage, /未受理/);
   assert.equal(calls.length, 1, 'received HTTP refusal never resends'); assert.equal(h.requests.length, 0, 'no automatic GET');
   assert.equal(h.timers.size, 0, 'refused observer releases its deadline'); await within(run);
 } finally {h.abort(); await run;}
});

for (const deadlineFirst of [false, true]) test(`fix9 actual gacha exhausted acceptance keeps original push observer (${deadlineFirst ? 'deadline first' : 'exhaustion first'})`, async () => {
 const clock = acceptanceClock(), calls = [];
 const h = await realRig({submitOptions: {...clock, random: () => 0.4}, request: async (url, options) => {calls.push({url, options}); throw new TypeError('connection lost');}});
 const projection = JSON.stringify(h.ctx.liveEntry.native);
 let finished = false; const run = h.ctx.liveTransaction('redeem', redeemPayload); void run.then(() => {finished = true;}); await flush();
 try {
   if (deadlineFirst) {h.fire(); await flush();}
   assert.equal(clock.fire(), 300); await flush(); assert.equal(clock.fire(), 600); await flush();
   assert.equal(calls.length, 3); assert.ok(calls.every(call => call.options.body === calls[0].options.body));
   assert.equal(JSON.parse(calls[0].options.body).commandId, 'real-gacha');
   assert.equal(h.ctx.busy, false); assert.match(h.ctx.transactionMessage, /結果未定/);
   if (!deadlineFirst) {h.fire(); await flush(); assert.match(h.ctx.transactionMessage, /結果未定/, 'later observer deadline cannot erase exhausted acceptance feedback');}
   assert.equal(finished, false); assert.equal(h.bus.pending().length, 1, 'original observer remains until Native terminal');
   assert.equal(h.realClient.pending.body.commandId, 'real-gacha'); assert.equal(h.realClient.pending.expired, true);
   assert.equal(JSON.stringify(h.ctx.liveEntry.native), projection, 'no rollback or invented projection');
   assert.equal(h.requests.length, 0); assert.equal(h.reveals.length, 0); assert.equal(clock.timers.size, 0);
   h.bus.deliver({command: h.terminal()}); await within(run);
   assert.equal(h.realClient.pending, null); assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0);
   assert.equal(h.requests.length, 0, 'late terminal never GETs'); assert.equal(h.reveals.length, 0, 'late terminal never reveals');
   assert.equal(JSON.stringify(h.ctx.liveEntry.native), projection); assert.equal(calls.length, 3);
 } finally {h.abort(); await run;}
});

test('RV67 original command push must settle while POST response is stalled',async()=>inGachaPage('00000000-0000-4000-8000-000000000068',`
 let replyPost;
 const fetch=h.context.fetch;
 h.context.fetch=(url,options)=>options?.method==='POST'?new Promise(r=>replyPost=r):fetch(url,options);
 const run=h.ctx.liveTransaction('redeem',${JSON.stringify(redeemPayload)});await flush();h.fire();await flush();
 h.streams[0].emit('command',{cid:7,command:{commandId:'00000000-0000-4000-8000-000000000068',charId:7,status:'CANCELLED',reasonCode:'GACHA_RESULT_UNKNOWN'}});await flush();
 console.log('RV67 stalled POST',JSON.stringify({busy:h.ctx.busy,watched:h.bus.pending(),timers:h.timers.size,pending:h.ctx.client.pending?.body.commandId ?? null}));
 try{assert.equal(h.ctx.busy,false,'a pushed terminal must not be held hostage by the POST response');
   assert.equal(h.ctx.client.pending,null,'UNKNOWN_CLOSED closes the original intent before POST returns');
   assert.equal(h.bus.pending().length,0,'the terminal observer is released');}
 finally{h.abort();replyPost({ok:true,json:async()=>({command:{commandId:'00000000-0000-4000-8000-000000000068',charId:7,status:'QUEUED'}})});await run;}
`));
