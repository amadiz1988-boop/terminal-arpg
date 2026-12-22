// CI-824-TW World Tree service core, controller and Dashboard hook tests (no network, no runtime).
import assert from 'node:assert/strict';
import * as handler from '../ops/ro-stack/dashboard/world-tree/handlers/item_exchange.mjs';
import {availability, serviceSnapshot, servicePayload, validateServiceIntent, parseServiceReceipt, receiptMatches,
  readbackReady, WorldTreeServiceController} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import {createWorldTreeServer} from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import {WORLD_TREE_SERVICES, WORLD_TREE_ENTRY_KINDS} from '../ops/ro-stack/dashboard/world-tree/registry.generated.mjs';
import {SERVICE_KINDS, parseServiceEntryReceipt} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
let checks = 0;
const results = [];
const t = async (name, fn) => {
  if (process.argv.includes('--finite-ui-only') && !/^(finite UI|canonical production registry|loader registers)/.test(name)) return;
  try { await fn(); checks++; results.push({name, result: 'PASS'}); console.log('PASS', name); }
  catch (error) {
    if (process.argv.includes('--json')) console.log(JSON.stringify({result: 'FAIL', layer: 'CONTROLLER', firstBrokenTransition: name, error: error.message, results}));
    throw error;
  }
};
const svc = (id, npc, zeny, more = {}) => Object.freeze({serviceId: id, kind: id.toUpperCase(), npcName: npc, targetMap: 'g8l_hub',
  displayName: 'Exchange Clerk', title: '測試兌換', handlerId: 'item_exchange', action: 'service_item_exchange',
  operation: 'ITEM_EXCHANGE', open: 'ENABLED', fee: {status: 'SET', zeny}, environment: 'TEST_ONLY',
  params: {inputItemId: 909, inputQuantity: 3}, ...more});
const A = svc('exchange_test_a', 'G8L_WtExchangeA', 500);
const B = svc('exchange_test_b', 'G8L_WtExchangeB', 1200, {params: {inputItemId: 909, inputQuantity: 3}});
const PENDING = svc('card_removal', 'G8L_HubCardRemoval', 0, {open: 'DISABLED', fee: {status: 'PENDING'}});
const id = '11111111-2222-4333-8444-555555555555';
const world = ({map = 'g8l_hub', zeny = 10000, gen = 7, rev = 40, inv} = {}) => ({
  charId: 9, accountId: 3, maxAgeMs: 5000,
  state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: rev},
  live: {resident: true, accountId: 3, ageMs: 100, zeny, revision: rev, map},
  model: {character: {revision: rev, inventoryGeneration: gen}, inventory: inv ?? [
    {inventoryIndex: 0, inventoryGeneration: gen, itemId: 909, amount: 2, equipMask: 0},
    {inventoryIndex: 3, inventoryGeneration: gen, itemId: 909, amount: 5, equipMask: 0},
    {inventoryIndex: 4, inventoryGeneration: gen, itemId: 909, amount: 9, equipMask: 2},
    {inventoryIndex: 5, inventoryGeneration: gen, itemId: 501, amount: 9, equipMask: 0}]}});
const snap = (service = A, w = world()) => serviceSnapshot({service, handler, ...w});
const lines = [{inventoryIndex: 0, itemId: 909, quantity: 2}, {inventoryIndex: 3, itemId: 909, quantity: 1}];

await t('availability fails closed: DISABLED, FEE_PENDING, zero fee, OPEN', () => {
  assert.equal(availability(PENDING), 'DISABLED');
  assert.equal(availability({...PENDING, open: 'ENABLED'}), 'FEE_PENDING');
  assert.equal(availability({...A, fee: {status: 'SET', zeny: 0}}), 'FEE_PENDING');
  assert.equal(availability(A), 'OPEN');
});
await t('pending service never reads player data and is not available', () => {
  const s = snap(PENDING);
  assert.deepEqual([s.consistent, s.available, s.reason], [false, false, 'SERVICE_NOT_OPEN']);
  assert.equal(snap({...PENDING, open: 'ENABLED'}).reason, 'SERVICE_FEE_PENDING');
});
await t('snapshot: unequipped inputs only, fee from config, away from NPC unavailable, stale fails', () => {
  const s = snap();
  assert.deepEqual([s.consistent, s.available, s.fee, s.options.owned], [true, true, 500, 7]);
  assert.equal(snap(A, world({map: 'prontera'})).reason, 'SERVICE_NOT_AT_NPC');
  const w = world(); w.model.inventory[1].inventoryGeneration = 6;
  assert.equal(snap(A, w).reason, 'SERVICE_SNAPSHOT_STALE');
  const o = world(); o.state.controlOwner = 'PLAYER';
  assert.equal(snap(A, o).reason, 'SERVICE_OWNER_UNAVAILABLE');
});
await t('payload carries no fee or result; insufficient items, Zeny and stale selections are refused', () => {
  const p = servicePayload(snap(), handler, A, {inputs: lines}, id);
  assert.deepEqual(Object.keys(p).sort(), ['action', 'commandId', 'expectedRevision', 'inputs', 'inventoryGeneration', 'npcName', 'targetMap']);
  assert.throws(() => servicePayload(snap(A, world({inv: [{inventoryIndex: 0, inventoryGeneration: 7, itemId: 909, amount: 2, equipMask: 0}]})), handler, A, {inputs: lines}, id), /ITEM_INSUFFICIENT/);
  assert.throws(() => servicePayload(snap(A, world({zeny: 499})), handler, A, {inputs: lines}, id), /ZENY_INSUFFICIENT/);
  assert.throws(() => servicePayload(snap(), handler, A, {inputs: [{inventoryIndex: 4, itemId: 909, quantity: 3}]}, id), /STALE/);
  assert.throws(() => servicePayload(snap(), handler, A, {inputs: [{inventoryIndex: 0, itemId: 909, quantity: 3}]}, id), /STALE/);
  assert.throws(() => servicePayload(snap(), handler, PENDING, {inputs: lines}, id), /STALE/);
});
const body = {action: 'service_item_exchange', commandId: id, expectedRevision: 40, npcName: A.npcName, targetMap: 'g8l_hub', inventoryGeneration: 7, inputs: lines};
await t('server admission rejects client fee, result and reward fields, wrong NPC and stale generation', () => {
  assert.deepEqual(validateServiceIntent(snap(), handler, A, body).inputs, lines);
  for (const extra of [{zenyCost: 0}, {resultItemId: 607}, {reward: 1}])
    assert.throws(() => validateServiceIntent(snap(), handler, A, {...body, ...extra}), /STALE/);
  assert.throws(() => validateServiceIntent(snap(), handler, A, {...body, npcName: B.npcName}), /STALE/);
  assert.throws(() => validateServiceIntent(snap(), handler, A, {...body, inventoryGeneration: 6}), /STALE/);
  assert.throws(() => validateServiceIntent(snap(), handler, A, {...body, inputs: [{...lines[0], result: 1}, lines[1]]}), /STALE/);
});
const receipt = {status: 'CONFIRMED', operation: 'ITEM_EXCHANGE', commandId: id, npcName: A.npcName, targetMap: 'g8l_hub',
  inputs: lines, resultItemId: 607, resultAmount: 1, zenyCost: 500, zenyBefore: 10000, zenyAfter: 9500,
  inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41};
const after = world({zeny: 9500, gen: 8, rev: 41, inv: [{inventoryIndex: 3, inventoryGeneration: 8, itemId: 909, amount: 4, equipMask: 0},
  {inventoryIndex: 6, inventoryGeneration: 8, itemId: 607, amount: 1, equipMask: 0}]});
await t('receipt: fee must equal configured fee, Zeny arithmetic, generation advance, echoed inputs', () => {
  assert.ok(parseServiceReceipt(handler, A, receipt));
  assert.equal(parseServiceReceipt(handler, B, {...receipt, npcName: B.npcName}), null, 'B charges 1200, not 500');
  assert.equal(parseServiceReceipt(handler, A, {...receipt, zenyAfter: 9600}), null);
  assert.equal(parseServiceReceipt(handler, A, {...receipt, inventoryGenerationAfter: 7}), null);
  assert.equal(parseServiceReceipt(handler, A, {...receipt, zenyCost: 0, zenyAfter: 10000}), null);
  const pending = {...servicePayload(snap(), handler, A, {inputs: lines}, id), charId: 9, accountId: 3};
  assert.ok(receiptMatches(handler, A, receipt, pending));
  assert.equal(receiptMatches(handler, A, {...receipt, inputs: [lines[1], lines[0]]}, pending), false);
  assert.ok(readbackReady(handler, A, snap(A, after), receipt, pending));
  assert.equal(readbackReady(handler, A, snap(), receipt, pending), false);
});

function harness(script, {store = new Map(), snapshots = [snap()]} = {}) {
  const posts = [], gets = [];
  const request = async (path, options) => {
    if (path === '/api/exchange_test_a') { gets.push(path); return snapshots.length > 1 ? snapshots.shift() : snapshots[0]; }
    if (options?.method === 'POST') { posts.push(JSON.parse(options.body)); if (script.post) return script.post(); return {}; }
    gets.push(path);
    return {command: script.command()};
  };
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)};
  const c = new WorldTreeServiceController({service: A, handler, request, storage, wait: async () => {}, newId: () => id});
  return {c, posts, gets, store, setSnapshots: s => { snapshots = s; }};
}
const rejected = reason => () => ({commandId: id, action: 'service_item_exchange', status: 'REJECTED', reasonCode: reason});
await t('rapid double click sends exactly one command', async () => {
  const h = harness({command: rejected('ZENY_INSUFFICIENT')});
  await h.c.read(); h.c.select({inputs: lines});
  const [a, b] = await Promise.all([h.c.submit(), h.c.submit()]);
  assert.equal(h.posts.length, 1); assert.equal(b, false); assert.equal(a, true);
  assert.deepEqual([h.c.state, h.c.detail], ['REJECTED', 'ZENY_INSUFFICIENT']);
});
await t('a selection made 60 s after the window opened is read again and sent once; a bag that changed meanwhile is refused', async () => {
  for (const changed of [false, true]) {
    const h = harness({command: rejected('INVENTORY_FULL')});
    let now = 0; h.c.now = () => now;
    await h.c.read(); now = 60_000; h.c.select({inputs: lines});
    if (changed) h.setSnapshots([snap(A, world({gen: 8}))]);
    await h.c.submit();
    assert.deepEqual([h.posts.length, h.c.detail], changed ? [0, 'SERVICE_SELECTION_STALE'] : [1, 'INVENTORY_FULL']);
  }
});
await t('native rejections (items, capacity, weight) unlock without changes and are reported', async () => {
  for (const reason of ['ITEM_INSUFFICIENT', 'INVENTORY_FULL', 'WEIGHT_LIMIT']) {
    const h = harness({command: rejected(reason)});
    await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
    assert.deepEqual([h.c.state, h.c.detail, h.store.size, h.posts.length], ['REJECTED', reason, 0, 1]);
  }
});
await t('disconnect after send keeps the command id; reopening only re-reads it', async () => {
  const h = harness({post: () => { throw Error('socket hang up'); }, command: () => ({commandId: id, action: 'service_item_exchange', status: 'QUEUED'})});
  await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
  assert.equal(h.c.state, 'PENDING_VERIFICATION'); assert.equal(h.posts.length, 1);
  const reopened = harness({post: () => { throw Error('must not repost'); }, command: rejected('INVENTORY_FULL')}, {store: h.store});
  await reopened.c.resume();
  assert.equal(reopened.posts.length, 0); assert.deepEqual([reopened.c.state, reopened.c.detail], ['REJECTED', 'INVENTORY_FULL']);
  assert.equal(h.store.size, 0);
});
await t('a second window cannot start a new request while one is pending', async () => {
  const h = harness({post: () => { throw Error('offline'); }, command: () => ({commandId: id, action: 'service_item_exchange', status: 'ACCEPTED'})});
  await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
  const other = harness({command: () => ({commandId: id, action: 'service_item_exchange', status: 'ACCEPTED'})}, {store: h.store});
  await other.c.resume();
  assert.ok(other.c.pending); assert.equal(other.c.select({inputs: lines}), false); assert.equal(await other.c.submit(), false);
  assert.equal(other.posts.length, 0);
  const stale = harness({command: rejected('NONE')}, {store: h.store});
  await stale.c.read(); stale.c.select({inputs: lines});
  assert.equal(await stale.c.submit(), false);
  assert.deepEqual([stale.c.state, stale.c.detail, stale.posts.length], ['REJECTED', 'SERVICE_PENDING_ELSEWHERE', 0]);
});
await t('unknown result stays uncertain and never resends', async () => {
  const context={setTimeout,clearTimeout};context.globalThis=context;loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  const previous=globalThis.StateDelta,bus=context.StateDelta.createCommandBus();globalThis.StateDelta={commands:bus};
  try{
    const h = harness({command: () => ({commandId: id,charId:9,action: 'service_item_exchange', status: 'ACCEPTED', reasonCode: 'SERVICE_ENTRY_RESULT_UNKNOWN'})});
    await h.c.read();h.c.select({inputs:lines});const running=h.c.submit();
    for(let n=0;n<12;n++)await new Promise(r=>setImmediate(r));await h.c.checkResult();
    assert.deepEqual([h.c.state, h.c.detail, h.posts.length], ['PENDING_VERIFICATION', 'SERVICE_RESULT_UNKNOWN', 1]);
    assert.equal(bus.pending().length,1);bus.deliver({command:{commandId:id,charId:9,action:'service_item_exchange',status:'REJECTED',reasonCode:'INVENTORY_FULL'}});
    await running;assert.equal(h.c.state,'REJECTED');assert.equal(h.posts.length,1);
  }finally{globalThis.StateDelta=previous;}
});
await t('unverifiable mutation receipt remains locked across refresh and later ordinary rejection', async () => {
  // Explicit REJECTED is terminal under v0.4 A1; unverifiable confirmed mutation is the ambiguity being protected.
  const h = harness({command:()=>({commandId:id,action:'service_item_exchange',status:'CONFIRMED',resultingRevision:41,receipt:{...receipt,zenyCost:1}})});
  await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
  assert.equal(h.c.state, 'PENDING_VERIFICATION');
  assert.ok(h.c.pending); assert.equal(h.c.select({inputs: lines}), false);
  const reopened = harness({command: rejected('INVENTORY_FULL')}, {store: h.store});
  await reopened.c.resume();
  assert.equal(reopened.c.state, 'PENDING_VERIFICATION');
  assert.ok(reopened.c.pending); assert.equal(reopened.posts.length, 0);
});
await t('request is persisted before POST and every poll uses the original ID', async () => {
  let h;
  h = harness({post: () => {
    const saved = JSON.parse(h.store.get(h.c.key('pending', 9)));
    assert.equal(saved.commandId, id); assert.equal(saved.npcName, A.npcName);
  }, command: () => ({commandId: id, action: 'service_item_exchange', status: 'CONFIRMED', resultingRevision: 41, receipt})});
  await h.c.read(); h.c.select({inputs: lines}); h.setSnapshots([snap(), snap(A, after)]);
  await h.c.submit(); assert.equal(h.c.state, 'CONFIRMED');
  assert.equal(h.posts[0].commandId, id);
  assert.ok(h.gets.filter(p => p.includes('/commands/')).every(p => p.endsWith('/' + id)));
});
await t('confirmed receipt with stale readback stays pending through refresh without resend', async () => {
  const script = {command: () => ({commandId: id, action: 'service_item_exchange', status: 'CONFIRMED', resultingRevision: 41, receipt})};
  const h = harness(script); h.c.polls = 1;
  await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
  assert.equal(h.c.state, 'PENDING_VERIFICATION'); assert.ok(h.c.pending);
  const reopened = harness(script, {store: h.store}); reopened.c.polls = 1;
  await reopened.c.resume();
  assert.equal(reopened.c.state, 'PENDING_VERIFICATION'); assert.equal(reopened.posts.length, 0);
  reopened.setSnapshots([snap(A, after)]); await reopened.c.checkResult();
  assert.equal(reopened.c.state, 'CONFIRMED');
});
await t('confirmed receipt + readback finishes; closing and reopening replays the same result without a request', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_item_exchange', status: 'CONFIRMED', resultingRevision: 41, receipt})});
  await h.c.read(); h.c.select({inputs: lines}); h.setSnapshots([snap(), snap(A, after)]);
  await h.c.submit();
  assert.equal(h.c.state, 'CONFIRMED'); assert.deepEqual(h.c.detail, {receipt, replay: false});
  const reopened = harness({post: () => { throw Error('must not repost'); }, command: () => { throw Error('must not poll'); }},
    {store: h.store, snapshots: [snap(A, after)]});
  await reopened.c.resume();
  assert.deepEqual([reopened.c.state, reopened.c.detail.receipt.resultItemId, reopened.c.detail.replay], ['CONFIRMED', 607, true]);
  reopened.c.acknowledge();
  assert.equal(reopened.c.state, 'IDLE'); assert.equal(h.store.size, 0);
});
await t('receipt that does not match the request is never shown as success', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_item_exchange', status: 'CONFIRMED', resultingRevision: 41, receipt: {...receipt, zenyCost: 1}})});
  await h.c.read(); h.c.select({inputs: lines}); await h.c.submit();
  assert.deepEqual([h.c.state, h.c.detail], ['PENDING_VERIFICATION', 'RECEIPT_NOT_VERIFIABLE']);
});

class HttpError extends Error { constructor(status, code) { super(code); this.status = status; } }
const reads = w => ({readState: async () => w.state, readLive: async () => w.live, readModel: async () => w.model, maxAgeMs: () => 5000, HttpError});
await t('Dashboard hook: only OPEN services become actions; pending is refused; second NPC routes to its own fee', async () => {
  const server = createWorldTreeServer({services: [A, B, PENDING], handlers: {item_exchange: handler}, ...reads(world())});
  assert.deepEqual([...server.actions], ['service_item_exchange']);
  assert.equal(server.serviceForRoute('/api/card_removal').serviceId, 'card_removal');
  const account = {characterId: 9, accountId: 3};
  assert.equal((await server.snapshotFor(account, PENDING)).reason, 'SERVICE_NOT_OPEN');
  await assert.rejects(server.payloadFor(account, {...body, action: 'service_card_removal', npcName: PENDING.npcName}), e => e.status === 403);
  assert.deepEqual((await server.payloadFor(account, body)).inputs, lines);
  await assert.rejects(server.payloadFor(account, {...body, zenyCost: 1}), e => e.status === 409 && e.message === 'SERVICE_SELECTION_STALE');
  const poorB = createWorldTreeServer({services: [A, B], handlers: {item_exchange: handler}, ...reads(world({zeny: 900}))});
  await assert.rejects(poorB.payloadFor(account, {...body, npcName: B.npcName}), e => e.message === 'ZENY_INSUFFICIENT');
  assert.ok(await poorB.payloadFor(account, body));
  assert.equal(server.parseReceipt('service_item_exchange', receipt).resultItemId, 607);
  assert.equal(server.parseReceipt('service_item_exchange', {...receipt, npcName: B.npcName}), null);
});
await t('canonical production registry adds nothing to existing service entry', () => {
  assert.equal(WORLD_TREE_SERVICES.length, 0); assert.equal(WORLD_TREE_ENTRY_KINDS.length, 0);
  // B2 (D31): AUCTION is a static service-entry kind (auction feature, service-entry-contract.mjs:4), not a generated World Tree
  // kind; the generated list stays empty. Exact list, and AUCTION keeps its fixed Hub NPC identity (service-entry-contract.mjs:32).
  assert.deepEqual([...SERVICE_KINDS], ['MERCHANT', 'REFINE', 'KAFRA', 'CARD_SYNTHESIS', 'JOB_CHANGE', 'AUCTION']);
  const auction = {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: id, serviceKind: 'AUCTION', npcName: 'G8L_HubAuction',
    targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP', travelMode: 'HUB_DIRECT', x: 1, y: 1, ready: true, resultingRevision: 2};
  assert.ok(parseServiceEntryReceipt(auction));
  for (const change of [{npcName: 'G8L_WtExchangeA'}, {targetMap: 'prontera', originMap: 'prontera', entryMode: 'CROSS_MAP', travelMode: 'TELEPORT'}])
    assert.equal(parseServiceEntryReceipt({...auction, ...change}), null);
  const server = createWorldTreeServer({...reads(world())});
  assert.equal(server.actions.size, 0); assert.equal(server.ownsAction('service_card_synthesis'), false);
  assert.equal(server.serviceForRoute('/api/card_synthesis'), null);
});
await t('loader registers only OPEN services with a READY handler through service entry', async () => {
  const {mountWorldTreeServices} = await import('../ops/ro-stack/dashboard/world-tree/loader.mjs');
  const skeleton = {HANDLER: {...handler.HANDLER, id: 'card_removal', status: 'SKELETON'}};
  const registered = [], loaded = [];
  const kinds = await mountWorldTreeServices({services: [A, B, PENDING, {...A, serviceId: 'x_open_skeleton', kind: 'X_OPEN_SKELETON', handlerId: 'card_removal'}],
    handlers: {item_exchange: handler, card_removal: skeleton},
    loadUi: async id => { loaded.push(id); return {}; }, register: (kind, binding) => registered.push([kind, typeof binding.mount])});
  assert.deepEqual(kinds, ['EXCHANGE_TEST_A', 'EXCHANGE_TEST_B']);
  assert.deepEqual(registered, [['EXCHANGE_TEST_A', 'function'], ['EXCHANGE_TEST_B', 'function']]);
  assert.deepEqual(loaded, ['item_exchange', 'item_exchange']);
});
await t('finite UI loader uses the known entry, rejects unknown ids and leaves the empty registry closed', async () => {
  const {loadWorldTreeUi, mountWorldTreeServices} = await import('../ops/ro-stack/dashboard/world-tree/loader.mjs');
  const ui = await loadWorldTreeUi('item_exchange');
  assert.equal(typeof ui.renderSelection, 'function');
  assert.equal(typeof ui.renderResult, 'function');
  for (const id of ['card_removal', '__proto__', 'constructor'])
    await assert.rejects(loadWorldTreeUi(id), /UNKNOWN_WORLD_TREE_UI_HANDLER:/);
  assert.deepEqual(await mountWorldTreeServices(), []);
});
console.log(`WORLD_TREE_CORE PASS checks=${checks}`);
if (process.argv.includes('--json')) console.log(JSON.stringify({result: 'PASS', layer: 'CONTROLLER', checks, results}));
