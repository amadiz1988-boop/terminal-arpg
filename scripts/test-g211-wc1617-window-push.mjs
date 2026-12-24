// G8L-211 W-C-16/17: after a refine / card synthesis the window comes from the snapshot Native pushes once the result is
// committed (Native persistent_agent_service.cpp complete_service / fail_service -> push_service_snapshot), not from 1~3 reads.
// Expected values have their own sources: the order is rAthena's (clif.cpp:22852-22880: clif_refine with the result, then
// clif_refineui_info, the window's list again); the window must equal, field for field, what the old read (GET /api/refine,
// /api/card_synthesis on the persistent_agent_live_* export rows, the real dashboard.mjs readers) gave at the same moment; the
// page reads once only without a usable push (lost, an older Native whose revision push comes first, no push channel).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { serviceWindowEvent, attachServiceWindowPush } from '../ops/ro-stack/persistent-agent/service-window-push.mjs';
import { readRefineSnapshot } from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import { readCardSynthesisSnapshot, loadCardSynthesisCatalog } from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import { refineSnapshot, refinePayload } from '../ops/ro-stack/dashboard/refine-contract.mjs';
import { cardSynthesisSnapshot, cardSynthesisPayload } from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import { RefineController } from '../ops/ro-stack/dashboard/refine-session.mjs';
import { CardSynthesisController } from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import { input as refineInput, receipt as refineReceipt, afterInput, commandId as refineId } from './fixtures/refine.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const busContext = { setTimeout, clearTimeout }; busContext.globalThis = busContext;
loadDashboardCore({ files: ['state-delta'], autoRequires: false, context: busContext });
const flush = async () => { for (let n = 0; n < 10; n++) await new Promise(r => setImmediate(r)); };
const CID = 7, AID = 8, EPOCH = 'e1', MAX = 15000;
const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));

// ---- one moment, both sources: the export rows Native wrote and the snapshot it pushed (test-pk-n5-service-snapshot.mjs way) ----
const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const fn = name => { const start = dashboard.indexOf(name); assert.ok(start >= 0, name); return dashboard.slice(start, dashboard.indexOf('\n}\n', start) + 2); };
const hex = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('hex');
function moment(kind, { map, zeny = 1000, inventory, extra = {}, revision = 20, generation = 10 }) {
  const status = { resident: true, hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny, map, x: 150, y: 180, runtimePhase: 'IDLE', supplyItemId: 501,
    supplyItemAmount: 2, inventorySlots: inventory.length, inventoryMaxSlots: 100, weight: 120, maxWeight: 2400, supplyRequired: false, supplyReason: '',
    controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE' };
  const character = { baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1000, jobExp: 200, baseExpNext: 5000, jobExpNext: 900,
    baseLevelMaxed: false, jobLevelMaxed: false, str: 10, agi: 11, vit: 12, int: 13, dex: 14, luk: 15, statusPoint: 3, skillPoint: 1 };
  const body = { schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision, inventoryGeneration: generation, status, character,
    inventory, skills: [{ skillId: 1, level: 9, upgradable: false, handle: 'NV_BASIC' }], quests: [], ...extra };
  const sorted = [...inventory].sort((x, y) => x.inventoryIndex - y.inventoryIndex);
  const rows = {
    live: [CID, AID, revision, '1', status.hp, status.maxHp, status.sp, status.maxSp, zeny, map, status.x, status.y, status.runtimePhase,
      status.supplyItemId, status.supplyItemAmount, status.controlOwner, status.ownershipState, status.runtimeState, status.agentMode,
      '2026-12-18 10:00:00.000', 0, status.weight, status.maxWeight, 'NULL'].join('\t'),
    character: [revision, generation, 50, 20, 4, 1000, 200, 10, 11, 12, 13, 14, 15, 3, 1, 5000, 900, 0, 0].join('\t'),
    inventory: identity => sorted.map(r => [r.inventoryIndex, generation, r.itemId, r.amount, r.equipMask, '1', r.refine, ...r.cardIds,
      ...(identity ? [hex(r.itemIdentity)] : [])].join('\t')).join('\n'),
    skill: '1\t9\t0\tNV_BASIC', quest: '',
  };
  return { body, rows };
}
function exportReaders(m, state, extraSql = () => '') {
  const queries = [];
  const sql = async q => {
    queries.push(q);
    if (q.includes('FROM persistent_agent_live_status')) return m.rows.live;
    if (q.includes('FROM persistent_agent_live_character')) return m.rows.character;
    if (q.includes('FROM persistent_agent_live_inventory')) return m.rows.inventory(q.includes('identity_json'));
    if (q.includes('FROM persistent_agent_live_skill')) return m.rows.skill;
    if (q.includes('FROM persistent_agent_live_quest')) return m.rows.quest;
    if (q.includes('FROM persistent_agent_live_entity')) return '';
    return extraSql(q);
  };
  const context = { Number, JSON, Promise, Buffer, sql, mirrorConfirms: () => false, stateSseBroker: {}, decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'),
    persistentAgentReadModelSchemaUnavailable: () => false, persistentAgentLiveStatusSchemaUnavailable: () => false };
  for (const name of ['parsePersistentAgentLiveStatusRow', 'parseLiveCharacterRow', 'parseLiveInventoryRows', 'parseLiveSkillRows', 'parseLiveEntityRows', 'parseLiveQuestRows'])
    context[name] = runInNewContext(`(${fn(`function ${name}(`)})`, context);
  const readLive = runInNewContext(`(${fn('async function readPersistentAgentLiveStatusRow(')})`, context);
  const readModel = runInNewContext(`(${fn('async function readServerAgentReadModel(')})`, context);
  // the state row is one more SELECT on the old path (readAgentStateRow)
  return { readState: async () => { queries.push('SELECT persistent_agent_state'); return state; }, readLive, readModel, sql, queries };
}
const owner = (revision = 20) => ({ charId: CID, accountId: AID, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  revision, agentMode: 'PERSISTENT_IDLE', targetRules: null });
const account = { characterId: CID, accountId: AID };
const snapEvent = (body, o = {}) => ({ type: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: body.serviceKind, sid: 1, rev: body.revision, gen: body.inventoryGeneration, ts: 1, body, ...o });

function refineMoment() {
  const fixture = refineInput(), catalog = fixture.row.catalog;
  const inventory = fixture.model.inventory.map(r => ({ inventoryIndex: r.inventoryIndex, itemId: r.itemId, amount: r.amount, equipMask: 0,
    identified: true, refine: r.refine, cardIds: [0, 0, 0, 0], itemIdentity: { itemId: r.itemId, uniqueId: `1${r.inventoryIndex}`, bound: 0, expireTime: 0, equip: 0 } }));
  const m = moment('REFINE', { map: 'prt_in', inventory, extra: { refine: catalog } });
  return { m, old: exportReaders(m, owner(), q => q.includes('information_schema') ? '1\t1' : q.includes('persistent_agent_live_refine') ? `20\t10\t${hex(catalog)}\t0` : '') };
}
const pools = loadCardSynthesisCatalog();
function cardMoment() {
  const pool = pools.pools.NORMAL;
  const inventory = [{ inventoryIndex: 0, itemId: pool.cards[0], amount: pool.inputCount, equipMask: 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0],
    itemIdentity: { itemId: pool.cards[0], uniqueId: '5', bound: 0, expireTime: 0, equip: 0 } }];
  const m = moment('CARD_SYNTHESIS', { map: 'g8l_hub', zeny: 0, inventory });
  return { m, old: exportReaders(m, owner()) };
}

test('same moment: the pushed refine window is field for field the old GET /api/refine (export rows); built with no read at all', async () => {
  const { m, old } = refineMoment();
  const before = await readRefineSnapshot(account, { ...old, maxAgeMs: MAX });
  const frame = serviceWindowEvent(snapEvent(m.body), MAX);
  assert.equal(before.consistent, true, JSON.stringify(before));
  same(frame.window, before);
  assert.deepEqual({ ...frame, window: undefined }, { type: 'service', cid: CID, epoch: EPOCH, serviceKind: 'REFINE', sid: 1, window: undefined });
  console.log(`MEASURE refine old GET: ${old.queries.length} SQL statements per read`);
  assert.ok(old.queries.some(q => q.includes('persistent_agent_live_refine')), 'the old side really read the export');
});

test('same moment: the pushed card synthesis window is field for field the old GET /api/card_synthesis (export rows)', async () => {
  const { m, old } = cardMoment();
  const before = await readCardSynthesisSnapshot(account, { readState: old.readState, readLive: old.readLive, readModel: id => old.readModel(id, true), maxAgeMs: MAX });
  const frame = serviceWindowEvent(snapEvent(m.body), MAX);
  assert.equal(before.consistent, true, JSON.stringify(before));
  same(frame.window, before);
  console.log(`MEASURE card synthesis old GET: ${old.queries.length} SQL statements per read`);
});

test('the frame: lost, damaged, inconsistent, another character or another kind never pass for a window', () => {
  const { m } = refineMoment();
  const lost = (event, why) => assert.deepEqual(serviceWindowEvent(event, MAX), { type: 'service', cid: CID, epoch: EPOCH, serviceKind: 'REFINE', sid: 1, lost: true }, why);
  lost({ ...snapEvent(m.body), body: undefined, lost: 300000 }, 'Native lost line');
  lost(snapEvent({ ...m.body, charId: 99 }), 'a body of another character');
  const card = cardMoment().m.body; // no catalog of its own: another character's body would be a consistent window of that character
  assert.equal(serviceWindowEvent(snapEvent(card), MAX).window?.charId, CID, "control: this character's card window");
  assert.deepEqual(serviceWindowEvent(snapEvent({ ...card, charId: 99, status: { ...card.status } }), MAX).lost, true, "another character's card body on this channel");
  lost(snapEvent({ ...m.body, serviceKind: 'MERCHANT' }, { serviceKind: 'REFINE' }), 'a body of another kind');
  lost(snapEvent({ ...m.body, revision: 21 }), 'the catalog is of another revision: inconsistent');
  lost(snapEvent({ ...m.body, character: undefined }), 'a body without the character part');
  lost(snapEvent({ ...m.body, status: { ...m.body.status, controlOwner: 'CLIENT' } }), 'not the server agent');
  assert.equal(serviceWindowEvent(snapEvent({ ...m.body, serviceKind: 'AUCTION' }), MAX), null, 'other kinds stay server-only');
  assert.equal(serviceWindowEvent(snapEvent({ ...m.body, serviceKind: 'MERCHANT' }), MAX).window, undefined, 'the shop and the storage: a notice without the content (test-portable-service.mjs)');
  assert.equal(serviceWindowEvent({ type: 'delta', cid: CID }, MAX), null);
});

// ---- the real relay on a fake socket: the window frame is out before the next Native line is handled ----
function hub() {
  const sockets = [];
  const open = () => { const s = Object.assign(new EventEmitter(), { write() { return true; }, destroy() { this.emit('close'); } }); sockets.push(s); return s; };
  const transport = new TcpHubTransport({ port: 39113, connect: open, clock: () => 1000, setTicker: () => 1, clearTicker() {}, setTimer: () => 1, clearTimer() {}, random: () => 0 });
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => 1, clearTimer() {} });
  const order = [];
  relay.onEvent(e => order.push(e.type)); // registered first, as the broker's own listener is
  transport.start(); relay.subscribe(CID, 'tok-7'); sockets.at(-1).emit('connect');
  const say = text => sockets.at(-1).emit('data', text);
  say(JSON.stringify({ v: 1, t: 'full', cid: CID, epoch: EPOCH, seq: 1, f: {} }) + '\n');
  return { relay, order, say };
}
const svcLines = body => { const raw = Buffer.from(JSON.stringify(body)), parts = Math.ceil(raw.length / 5880);
  return Array.from({ length: parts }, (_, i) => JSON.stringify({ v: 1, t: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: body.serviceKind, sid: 3,
    rev: body.revision, gen: body.inventoryGeneration, ts: 1, part: i + 1, parts, d: raw.subarray(i * 5880, (i + 1) * 5880).toString('base64') })); };

test('order: snapshot then revision push in one chunk -> the page gets the window before the revision push', () => {
  const { m } = refineMoment(), h = hub(), published = [];
  const broker = { byCharacter: new Map([[CID, new Set([{}])]]), publish: e => { published.push(e); h.order.push(e.type + ':' + (e.window ? 'window' : 'lost')); } };
  attachServiceWindowPush({ relay: h.relay, broker, maxAgeMs: MAX });
  const lines = [...svcLines({ ...m.body, pad: 'x'.repeat(9000) }), JSON.stringify({ v: 1, t: 'delta', cid: CID, epoch: EPOCH, seq: 2, f: { rev: 21 } })];
  assert.ok(lines.length >= 3, 'a snapshot of more than one part');
  h.say(lines.join('\n') + '\n');
  assert.deepEqual(h.order.slice(1), ['svcsnap', 'service:window', 'delta']);
  assert.equal(published.length, 1);
});

test('nobody watching: nothing built, nothing published; a watched lost snapshot goes as lost', () => {
  const { m } = refineMoment(), h = hub(), published = [];
  const viewers = new Map();
  attachServiceWindowPush({ relay: h.relay, broker: { byCharacter: viewers, publish: e => published.push(e) }, maxAgeMs: MAX });
  h.say(svcLines(m.body).join('\n') + '\n');
  assert.equal(published.length, 0);
  viewers.set(CID, new Set([{}]));
  h.say(JSON.stringify({ v: 1, t: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: 'REFINE', sid: 4, rev: 20, gen: 10, ts: 1, part: 0, parts: 0, lost: 400000 }) + '\n');
  assert.deepEqual(published.map(e => e.lost), [true]);
});

// ---- the page: RefineController / CardSynthesisController ----
const storage = () => { const m = new Map(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const send = (target, detail) => target.dispatchEvent(Object.assign(new Event('native:service'), { detail }));
const refineAfter = () => refineSnapshot(afterInput(refineReceipt()));
const refineBefore = () => refineSnapshot(refineInput());
const refineConfirmed = { command: { commandId: refineId, charId: CID, action: 'service_refine_item', status: 'CONFIRMED', resultingRevision: 23, receipt: refineReceipt() } };

function refinePage({ channel = true, reads: answers = [] } = {}) {
  const results = busContext.StateDelta.createCommandBus(), store = storage(), target = new EventTarget(), states = [];
  let reads = 0;
  const c = new RefineController({ storage: store, results, newId: () => refineId, update: s => states.push(s), request: async (path, options) => {
    if (path === '/api/refine') { reads++; return answers.length ? answers.shift() : refineBefore(); }
    if (options?.method === 'POST') return { command: { commandId: refineId, charId: CID, action: 'service_refine_item', status: 'QUEUED' } };
    return { command: { commandId: refineId, charId: CID, action: 'service_refine_item', status: 'ACCEPTED' } };
  } });
  if (channel) c.listenWindows(target);
  return { c, results, store, target, states, reads: () => reads };
}
// Submits one refine (its fresh read is the pre-POST check, not a readback) and returns once the POST is out.
async function submitRefine(p) {
  await p.c.resume(); const s = p.c.snapshot;
  p.c.select(s.items[0], s.items[0].options[0], false, s.services[0]);
  const running = p.c.submit(); await flush();
  return { running, readsBefore: p.reads() };
}
const lateRefine = [
  ['window after the result', async p => { p.results.deliver(refineConfirmed); await flush(); send(p.target, { serviceKind: 'REFINE', window: refineAfter() }); p.results.observe(CID, 'delta', { rev: 23 }); }, 0, 'CONFIRMED'],
  ['window before the result', async p => { send(p.target, { serviceKind: 'REFINE', window: refineAfter() }); p.results.deliver(refineConfirmed); }, 0, 'CONFIRMED'],
  ['window lost: one read', async p => { p.results.deliver(refineConfirmed); await flush(); send(p.target, { serviceKind: 'REFINE', lost: true }); }, 1, 'CONFIRMED', [refineAfter()]],
  ['older Native (its revision push, no window): one read', async p => { p.results.deliver(refineConfirmed); await flush(); p.results.observe(CID, 'delta', { rev: 23 }); }, 1, 'CONFIRMED', [refineAfter()]],
  ['an older window then the revision push: ignored, one read', async p => { p.results.deliver(refineConfirmed); await flush();
    send(p.target, { serviceKind: 'REFINE', window: { ...refineAfter(), revision: 22 } }); await flush(); p.results.observe(CID, 'delta', { rev: 23 }); }, 1, 'CONFIRMED', [refineAfter()]],
  ['another character\'s window then the revision push: ignored, one read', async p => { p.results.deliver(refineConfirmed); await flush();
    send(p.target, { serviceKind: 'REFINE', window: { ...refineAfter(), charId: 99 } }); await flush(); p.results.observe(CID, 'delta', { rev: 23 }); }, 1, 'CONFIRMED', [refineAfter()]],
  ['another kind\'s window then the revision push: ignored, one read', async p => { p.results.deliver(refineConfirmed); await flush();
    send(p.target, { serviceKind: 'CARD_SYNTHESIS', window: refineAfter() }); await flush(); p.results.observe(CID, 'delta', { rev: 23 }); }, 1, 'CONFIRMED', [refineAfter()]],
  ['lost and the read still stale: reconciling, never a second read', async p => { p.results.deliver(refineConfirmed); await flush();
    send(p.target, { serviceKind: 'REFINE', lost: true }); await flush(); p.results.observe(CID, 'delta', { rev: 23 }); }, 1, 'RECONCILING', [refineBefore(), refineAfter()]],
];
for (const [name, act, readbacks, end, answers = []] of lateRefine) test(`refine: ${name}`, async () => {
  const p = refinePage();
  const { running, readsBefore } = await submitRefine(p);
  p.reads = (count => () => count())(p.reads);
  const queue = [...answers]; p.c.request = (orig => async (path, options) => path === '/api/refine' && queue.length ? (p.extra = (p.extra ?? 0) + 1, queue.shift()) : orig(path, options))(p.c.request);
  await act(p); await running; await flush();
  assert.equal(p.c.state, end);
  assert.equal(p.extra ?? 0, readbacks, 'reads after the result');
  assert.equal(p.reads(), readsBefore, 'no other read');
  if (end === 'CONFIRMED') { assert.equal(p.c.snapshot.revision, 23); assert.equal(p.store.getItem('refine-pending-7'), null); }
  else assert.ok(p.c.pending, 'still checking the same command');
});

test('refine: without a push channel the result reads once, at once (no wait)', async () => {
  const p = refinePage({ channel: false, reads: [refineBefore(), refineBefore(), refineAfter()] });
  const { running } = await submitRefine(p);
  p.results.deliver(refineConfirmed); await running;
  assert.equal(p.c.state, 'CONFIRMED'); assert.equal(p.reads(), 3, 'resume + pre-POST check + one readback');
});

test('refine: the window is the same once; a repeat and an older one change nothing; idle, a newer one is shown', async () => {
  const p = refinePage();
  await p.c.resume(); const shown = p.states.length;
  send(p.target, { serviceKind: 'REFINE', window: refineAfter() });
  assert.equal(p.c.snapshot.revision, 23); assert.equal(p.states.length, shown + 1, 'drawn once');
  send(p.target, { serviceKind: 'REFINE', window: refineAfter() });
  send(p.target, { serviceKind: 'REFINE', window: refineBefore() });
  assert.equal(p.c.snapshot.revision, 23); assert.equal(p.states.length, shown + 1, 'a repeat or an older window is not drawn');
  send(p.target, { serviceKind: 'REFINE', window: { ...refineAfter(), charId: 99, revision: 30 } });
  send(p.target, { serviceKind: 'REFINE', window: { ...refineAfter(), accountId: 99, revision: 30 } });
  assert.equal(p.c.snapshot.charId, CID); assert.equal(p.c.snapshot.revision, 23, "another character's or account's window is never shown");
  assert.equal(p.reads(), 1);
});

test('refine: a selection in progress is not replaced; closing the window mid-wait ends it without a read', async () => {
  const p = refinePage();
  await p.c.resume(); const s = p.c.snapshot; p.c.select(s.items[0], s.items[0].options[0], false, s.services[0]);
  send(p.target, { serviceKind: 'REFINE', window: refineAfter() });
  assert.equal(p.c.snapshot, s, 'the chosen window stays until the submit re-checks it');
  const q = refinePage(), { running, readsBefore } = await submitRefine(q);
  q.results.deliver(refineConfirmed); await flush();
  q.c.detach(); // the window closed / the character changed
  send(q.target, { serviceKind: 'REFINE', lost: true }); q.results.observe(CID, 'delta', { rev: 23 }); await running; await flush();
  assert.equal(q.reads(), readsBefore, 'no read after the window went away');
  assert.notEqual(q.c.state, 'CONFIRMED');
});

// Card synthesis: the BOSS fixture of test-card-synthesis-web.mjs in small.
const [n1] = pools.pools.NORMAL.cards, b1 = pools.pools.BOSS.cards[0];
const row = (inventoryIndex, gen, itemId, amount) => ({ inventoryIndex, inventoryGeneration: gen, itemId, amount, equipMask: 0, itemIdentity: { itemId, bound: 0, expireTime: 0, equip: 0 } });
const base = ({ gen = 7, rev = 40, inv } = {}) => ({ charId: 9, accountId: 3, maxAgeMs: 5000, catalog: pools,
  state: { charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: rev },
  live: { resident: true, accountId: 3, ageMs: 100, zeny: 1000, revision: rev, map: 'g8l_hub' },
  model: { character: { revision: rev, inventoryGeneration: gen }, inventory: inv ?? [row(0, gen, n1, 3), row(2, gen, b1, 3)] } });
const cardBefore = cardSynthesisSnapshot(base()), cardId = '11111111-2222-4333-8444-555555555555';
const lines = [{ inventoryIndex: 2, itemId: b1, quantity: 3 }];
const cardIntent = cardSynthesisPayload(cardBefore, 'BOSS', lines, cardBefore.services[0], cardId);
const cardReceipt = { commandId: cardId, npcName: cardIntent.npcName, targetMap: cardIntent.targetMap, operation: 'CARD_SYNTHESIS', pool: 'BOSS', batchCount: 1,
  inputCount: 3, inputs: cardIntent.inputs, selection: 'EQUAL_CHANCE', poolSize: 60, upgrade: { targetPool: 'MVP', chanceBasisPoints: 500 },
  results: [{ itemId: pools.pools.BOSS.cards[5], pool: 'BOSS', upgraded: false }], zenyBefore: 1000, zenyAfter: 1000,
  inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41, status: 'CONFIRMED' };
const cardAfter = cardSynthesisSnapshot(base({ gen: 8, rev: 41, inv: [row(0, 8, n1, 3), row(9, 8, cardReceipt.results[0].itemId, 1)] }));
function cardPage(terminal) {
  const results = busContext.StateDelta.createCommandBus(), store = storage(), target = new EventTarget();
  let reads = 0;
  const c = new CardSynthesisController({ storage: store, results, newId: () => cardId, request: async (path, options) => {
    if (path === '/api/card_synthesis') { reads++; return cardBefore; }
    if (options?.method === 'POST') { setImmediate(() => results.deliver({ command: { commandId: cardId, charId: 9, action: 'service_card_synthesis', ...terminal } })); return {}; }
    return { command: { commandId: cardId, charId: 9, action: 'service_card_synthesis', status: 'ACCEPTED' } };
  } });
  c.listenWindows(target);
  return { c, results, target, reads: () => reads };
}

test('card synthesis: CONFIRMED and the pushed window -> finished with no readback', async () => {
  const p = cardPage({ status: 'CONFIRMED', resultingRevision: 41, receipt: cardReceipt });
  await p.c.read(); p.c.select('BOSS', lines, p.c.snapshot.services[0]);
  const running = p.c.submit(); await flush();
  const readsBefore = p.reads();
  send(p.target, { serviceKind: 'CARD_SYNTHESIS', window: cardAfter }); p.results.observe(9, 'delta', { rev: 41 });
  await running;
  assert.equal(p.c.state, 'CONFIRMED'); assert.equal(p.reads(), readsBefore, 'no read after the result');
  assert.equal(p.c.snapshot, cardAfter);
});

test('card synthesis: a partial deletion locks the materials; the pushed window after it settles the lock with no read', async () => {
  const p = cardPage({ status: 'REJECTED', reasonCode: 'CARD_SYNTHESIS_INPUT_DELETE_FAILED', resultingRevision: 41 });
  await p.c.read(); p.c.select('BOSS', lines, p.c.snapshot.services[0]);
  await p.c.submit(); const reads = p.reads();
  assert.equal(p.c.inventoryBlocked, true, 'old material counts are never offered');
  send(p.target, { serviceKind: 'CARD_SYNTHESIS', window: { ...cardAfter, revision: 40, inventoryGeneration: 8 } });
  assert.equal(p.c.inventoryBlocked, true, 'a window older than the rejection does not unlock');
  send(p.target, { serviceKind: 'CARD_SYNTHESIS', window: cardAfter });
  assert.equal(p.c.inventoryBlocked, false); assert.equal(p.c.snapshot, cardAfter); assert.equal(p.reads(), reads);
  send(p.target, { serviceKind: 'CARD_SYNTHESIS', window: { ...cardAfter, revision: 40, inventoryGeneration: 9 } });
  assert.equal(p.c.snapshot, cardAfter, 'an older revision is not shown, even with a larger generation');
});
