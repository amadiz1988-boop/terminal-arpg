// G8L-211 PK-N5 1b (Web half): service windows read the snapshot Native pushes when the window opens (t:"svcsnap"), not the
// persistent_agent_live_* export. Expected values have their own sources: the wire (part size 5,880 raw bytes = 7,840 base64, at most
// 32 parts, all or nothing, a lost line without d, CAPS ... SVC) is Native's (persistent_agent_notify.hpp Notifier::service_snapshot /
// svcsnap_build, notify_tcp.hpp CAPS reply, Native PR #388); the window content must equal the export read's at the same moment
// (control R3 item 3), so the old side runs the real dashboard.mjs readers on the export rows of that moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createServiceSnapshots, mirrorConfirms, serviceReaders, snapshotMerchantRow, snapshotRefineRow, SERVICE_SNAPSHOT_LIMIT, kafraSnapshotRows, gachaSnapshotRow } from '../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import { kafraSnapshot, kafraServiceProjection, kafraItemStorable } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { readGachaNativeModel, GACHA_MACHINES, gachaWeekStart } from '../ops/ro-stack/gacha-read-model.mjs';
import { GACHA_POLICY } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { merchantSnapshot } from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import { createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { readRefineSnapshot } from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import { readCardSynthesisSnapshot, loadCardSynthesisCatalog } from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import { readAuctionCharacter } from '../ops/ro-stack/auction-service.mjs';
import { createWorldTreeServer } from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import { input as refineInput } from './fixtures/refine.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { createAdminLive } from '../ops/ro-stack/persistent-agent/admin-live.mjs';

const CID = 7, AID = 8, TOKEN = 'tok-7', EPOCH = 'e1';
const CHUNK = 5880, SVCSNAP_PARTS_MAX = 32; // Native svcsnap_chunk_bytes, svcsnap_parts_max

// Native svcsnap_build: the lines of one snapshot.
function svcLines(body, { kind = body.serviceKind, sid = 1, cid = CID, epoch = EPOCH, rev = 20, gen = 10 } = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  const head = { v: 1, t: 'svcsnap', cid, epoch, serviceKind: kind, sid, rev, gen, ts: 1 };
  const parts = Math.ceil(raw.length / CHUNK);
  return Array.from({ length: parts }, (_, i) => JSON.stringify({ ...head, part: i + 1, parts, d: raw.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64') }));
}
const lostLine = (bytes, kind = 'MERCHANT', sid = 9) => JSON.stringify({ v: 1, t: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: kind, sid, rev: 20, gen: 10, ts: 1, part: 0, parts: 0, lost: bytes });

// A relay on a fake socket (test-g211-move-direct way); timers are kept so a test can fire one.
function hub({ askCaps = false } = {}) {
  const writes = [], sockets = [], timers = new Map();
  let nextTimer = 1;
  const open = () => {
    const socket = Object.assign(new EventEmitter(), { write(line) { writes.push(line.replace(/\n$/, '')); return true; }, destroy() { this.emit('close'); } });
    sockets.push(socket);
    return socket;
  };
  const setTimer = (fn) => { const id = nextTimer++; timers.set(id, fn); return id; };
  const clearTimer = (id) => timers.delete(id);
  const transport = new TcpHubTransport({ port: 39112, connect: open, clock: () => 1000, setTicker: () => 1, clearTicker() {}, setTimer: () => 1, clearTimer() {}, random: () => 0, askCaps });
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer, clearTimer });
  const events = [];
  relay.onEvent(event => events.push(event));
  transport.start();
  relay.subscribe(CID, TOKEN);
  const socket = () => sockets.at(-1);
  socket().emit('connect');
  const say = line => socket().emit('data', line + '\n');
  const full = (epoch = EPOCH, seq = 1) => say(JSON.stringify({ v: 1, t: 'full', cid: CID, epoch, seq, f: {} }));
  return { transport, relay, writes, events, say, full, timers, svc: () => events.filter(e => e.type === 'svcsnap') };
}

const bigBody = (kind = 'MERCHANT', bytes = 7000) => ({ schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision: 20, inventoryGeneration: 10, pad: 'x'.repeat(bytes) });

test('relay: CAPS goes out on every connection; SVC is read from the answer, MOVE only with the Web switch', () => {
  const h = hub();
  assert.ok(h.writes.includes('CAPS'), 'CAPS without the move switch');
  assert.equal(h.relay.serviceSnapshots, false, 'no answer yet');
  h.say('CAPS MOVE SVC');
  assert.equal(h.relay.serviceSnapshots, true);
  assert.equal(h.relay.moveDirect, false, 'MOVE needs PERSISTENT_AGENT_MOVE_DIRECT=1 (askCaps)');
  h.say('CAPS');
  assert.equal(h.relay.serviceSnapshots, false, 'a bare CAPS withdraws SVC');
  for (const line of ['CAPS SVCX', 'CAPSSVC', 'caps SVC']) { h.say(line); assert.equal(h.relay.serviceSnapshots, false, line); }
  const g = hub({ askCaps: true });
  g.say('CAPS MOVE SVC');
  assert.equal(g.relay.moveDirect, true);
  assert.equal(g.relay.serviceSnapshots, true);
  g.transport.socket.emit('close');
  assert.equal(g.relay.serviceSnapshots, false, 'a lost connection withdraws SVC until the next answer');
});

test('relay: the parts of one snapshot come back as its body, once, to this character only', () => {
  const h = hub(); h.full();
  const body = bigBody();
  const lines = svcLines(body);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.ok(Buffer.byteLength(line) <= 8192);
  h.say(lines[0]);
  assert.equal(h.svc().length, 0, 'nothing before the last part');
  assert.equal(h.timers.size, 1, 'one assembly deadline');
  h.say(lines[1]);
  const [event] = h.svc();
  assert.deepEqual(event, { type: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: 'MERCHANT', sid: 1, rev: 20, gen: 10, ts: 1, body });
  assert.equal(h.timers.size, 0, 'deadline cleared');
  assert.equal(h.relay.metrics.svcsnaps, 1);
  const one = svcLines(bigBody('REFINE', 10), { sid: 2 });
  assert.equal(one.length, 1);
  h.say(one[0]);
  assert.equal(h.svc().at(-1).body.serviceKind, 'REFINE');
  assert.equal(h.timers.size, 0, 'a one-part snapshot needs no deadline');
});

test('relay: lost, out of order, another sid, a timeout or a foreign body is reported lost, never half', () => {
  const h = hub(); h.full();
  h.say(lostLine(300000));
  assert.deepEqual(h.svc().at(-1), { type: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: 'MERCHANT', sid: 9, rev: 20, gen: 10, ts: 1, lost: 300000 });
  const lines = svcLines(bigBody(), { sid: 3 });
  h.say(lines[1]);
  assert.equal(h.svc().at(-1).lost, 0, 'a part 2 without part 1');
  h.say(lines[0]); h.say(svcLines(bigBody(), { sid: 4 })[0]);
  assert.equal(h.svc().at(-1).lost, 0, 'a new sid ends the old one');
  assert.equal(h.svc().at(-1).sid, 3);
  h.say(svcLines(bigBody(), { sid: 4 })[1]);
  assert.ok(h.svc().at(-1).body, 'the new sid still assembles');
  h.say(lines[0]);
  const [fire] = [...h.timers.values()];
  fire();
  assert.equal(h.svc().at(-1).lost, 0, 'timeout');
  assert.equal(h.svc().at(-1).sid, 3);
  const n = h.svc().length;
  h.say(lines[1]);
  assert.equal(h.svc().at(-1).lost, 0, 'its late tail is lost too, not a body');
  assert.equal(h.svc().length, n + 1);
  const other = svcLines({ ...bigBody('MERCHANT', 10), charId: 99 }, { sid: 5 });
  h.say(other[0]);
  assert.equal(h.svc().at(-1).lost, 0, 'a body of another character');
  const kind = svcLines({ ...bigBody('MERCHANT', 10), serviceKind: 'REFINE' }, { sid: 6, kind: 'MERCHANT' });
  h.say(kind[0]);
  assert.equal(h.svc().at(-1).lost, 0, 'a body of another kind');
  const head = JSON.parse(svcLines(bigBody('MERCHANT', 10), { sid: 7 })[0]);
  h.say(JSON.stringify({ ...head, d: Buffer.from('not json').toString('base64') }));
  assert.equal(h.svc().at(-1).lost, 0, 'not JSON');
  const parts = JSON.parse(lines[0]);
  h.say(JSON.stringify({ ...parts, sid: 8 }));
  h.say(JSON.stringify({ ...JSON.parse(lines[1]), sid: 8, parts: 3 }));
  assert.equal(h.svc().at(-1).lost, 0, 'parts changed inside one sid');
  assert.equal(h.relay.metrics.svcsnapLost, h.svc().filter(e => e.lost !== undefined).length);
});

test('relay: malformed lines and lines outside the owner\'s stream are dropped and counted, nothing assembled', () => {
  const h = hub();
  const line = svcLines(bigBody('MERCHANT', 10))[0], base = JSON.parse(line);
  h.say(line);
  assert.equal(h.svc().length, 0, 'before the first full');
  h.full();
  const dropped = h.relay.metrics.dropped;
  const bad = [
    { ...base, epoch: 'e0' }, { ...base, serviceKind: 'merchant' }, { ...base, serviceKind: 'A'.repeat(33) }, { ...base, sid: 0 },
    { ...base, parts: SVCSNAP_PARTS_MAX + 1, part: 1 }, { ...base, part: 2 }, { ...base, part: 0 }, { ...base, d: '' },
    { ...base, d: 'A'.repeat(7844) }, { ...base, d: 'abc' }, { ...base, d: 'ab$=' }, { ...base, extra: 1 }, { ...base, lost: 5 },
    { ...base, rev: -1 }, { ...base, gen: 1.5 }, { ...base, ts: '1' }, { ...base, parts: 0, part: 0, lost: 0, d: undefined },
    { ...base, parts: 0, part: 0, lost: 5 }, { ...base, parts: 0, part: 1, lost: 5, d: undefined }, { ...base, v: 2 },
  ];
  for (const event of bad) h.say(JSON.stringify(event));
  assert.equal(h.svc().length, 0);
  assert.equal(h.relay.metrics.dropped - dropped, bad.length, 'each one counted (v:2 by the state path)');
  h.say(JSON.stringify({ ...base, cid: 99 }));
  assert.equal(h.svc().length, 0, 'not subscribed');
  assert.equal(JSON.parse(svcLines(bigBody('MERCHANT', CHUNK * SVCSNAP_PARTS_MAX))[31]).d.length, 7840, 'a full part is 7,840 base64 characters');
});

test('relay: a partial snapshot dies with its channel (gone, resync, hub down, leave) and its deadline with it', () => {
  for (const end of ['gone', 'resync', 'down', 'leave', 'taken']) {
    const h = hub(); h.full();
    h.say(svcLines(bigBody())[0]);
    assert.equal(h.timers.size, 1);
    if (end === 'gone') h.say(JSON.stringify({ v: 1, t: 'gone', cid: CID, epoch: EPOCH, seq: 2 }));
    if (end === 'resync') h.say(JSON.stringify({ v: 1, t: 'delta', cid: CID, epoch: EPOCH, seq: 5, f: {} }));
    if (end === 'down') h.transport.socket.emit('close');
    if (end === 'leave') h.relay.unsubscribe(CID);
    if (end === 'taken') h.say(`TAKEN ${CID} ${TOKEN}`);
    assert.equal(h.timers.size, 0, end);
  }
});

test('broker: a svcsnap event is never written to a viewer', () => {
  const broker = new StateSseBroker({ relay: null, checkChanges: async () => new Map() });
  const writes = [];
  broker.write = (_viewer, text) => writes.push(text);
  broker.byCharacter.set(CID, new Set([{ delta: true, closed: false }]));
  broker.holds = () => false;
  broker.publish({ type: 'svcsnap', cid: CID, body: bigBody() });
  broker.publish({ type: 'service', cid: CID, serviceKind: 'GACHA' });
  assert.equal(writes.length, 1, 'the service hint still goes (control)');
  assert.ok(!writes.join('').includes('svcsnap'));
});

// ---- the store ----
function store({ svc = true, position = { epoch: EPOCH, seq: 1 }, f = mirrorF(), clock = () => 5000 } = {}) {
  let listener = null;
  const relay = { serviceSnapshots: svc, position: () => position, onEvent: l => { listener = l; } };
  const live = { mirror: () => (f ? { f } : null) };
  const s = createServiceSnapshots({ relay, live, clock });
  return { s, relay, emit: e => listener(e) };
}
function mirrorF() { return { rev: 20, inv: { gen: 10 }, zeny: 1000, map: 'prontera', weight: [120, 2400], job: '4' }; }
const snapEvent = (body, kind = body.serviceKind) => ({ type: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: kind, sid: 1, rev: 20, gen: 10, ts: 1, body });

test('store: a snapshot serves its window only while the push mirror agrees with it; otherwise the window reads as before', () => {
  const body = moment('MERCHANT').body;
  const hit = (o = {}, at = 5000) => { const t = store(o); t.emit(snapEvent(body)); return t.s.current(CID, 'MERCHANT') !== null; };
  assert.equal(hit(), true);
  const { s, emit } = store();
  emit(snapEvent(body));
  assert.deepEqual(s.current(CID, 'MERCHANT'), { body, ageMs: 0 });
  assert.equal(s.current(CID, 'REFINE'), null, 'another kind');
  assert.equal(s.current(99, 'MERCHANT'), null, 'another character');
  const cases = [
    ['hub without SVC', { svc: false }], ['hub flag not exactly true', { svc: 1 }], ['no relay position', { position: null }],
    ['another epoch', { position: { epoch: 'e2', seq: 1 } }], ['no mirror', { f: null }],
    ['revision moved', { f: { ...mirrorF(), rev: 21 } }], ['inventory moved', { f: { ...mirrorF(), inv: { gen: 11 } } }],
    ['no inventory gen', { f: { ...mirrorF(), inv: undefined } }], ['zeny moved', { f: { ...mirrorF(), zeny: 999 } }],
    ['map moved', { f: { ...mirrorF(), map: 'prt_in' } }], ['weight moved', { f: { ...mirrorF(), weight: [121, 2400] } }],
    ['no weight pair', { f: { ...mirrorF(), weight: 120 } }], ['job changed', { f: { ...mirrorF(), job: '7' } }],
  ];
  for (const [name, o] of cases) assert.equal(hit(o), false, name);
  let now = 5000;
  const aged = store({ clock: () => now });
  aged.emit(snapEvent(body));
  for (const age of [14999, 15000, 3_600_000]) { now = 5000 + age; assert.deepEqual(aged.s.current(CID, 'MERCHANT'), { body, ageMs: 0 }, `${age} ms: the mirror still agrees`); }
  now = 4999; assert.equal(aged.s.current(CID, 'MERCHANT'), null, 'clock went back');
  const gacha = store();
  gacha.emit(snapEvent({ ...body, serviceKind: 'GACHA', character: undefined }, 'GACHA'));
  assert.ok(gacha.s.current(CID, 'GACHA'), 'no character part: the job is not compared');
});

test('store: lost replaces, a new one replaces, leaving clears, and it is bounded', () => {
  const body = moment('MERCHANT').body;
  const { s, emit } = store();
  emit(snapEvent(body));
  emit({ ...snapEvent(body), body: undefined, lost: 300000 });
  assert.equal(s.current(CID, 'MERCHANT'), null, 'lost: read as before');
  assert.deepEqual(s.metrics, { stored: 1, lost: 1, served: 0, missed: 1 });
  emit(snapEvent(body));
  assert.ok(s.current(CID, 'MERCHANT'));
  for (const type of ['released', 'gone', 'resync']) {
    emit(snapEvent(body));
    emit({ type, cid: CID });
    assert.equal(s.current(CID, 'MERCHANT'), null, type);
    assert.equal(s.size(), 0, type);
  }
  emit({ type: 'full', cid: CID });
  emit(snapEvent(body));
  assert.ok(s.current(CID, 'MERCHANT'), 'a full keeps it');
  const small = store();
  const bounded = createServiceSnapshots({ relay: { onEvent: l => { small.l = l; } }, live: null, limit: 2 });
  for (const cid of [1, 2, 1, 3]) small.l({ ...snapEvent(body), cid });
  assert.equal(bounded.size(), 2, 'at most limit characters');
  assert.equal(SERVICE_SNAPSHOT_LIMIT, 4096);
});

test('store: the readers of one window come from one source, never mixed', async () => {
  const fallback = { readState: async () => 'state', readLive: async () => 'export-live', readModel: async () => 'export-model' };
  const none = serviceReaders(null, CID, 'MERCHANT', fallback);
  assert.equal(none.snapshot, null);
  assert.equal(await none.readLive(CID), 'export-live');
  const { s, emit } = store();
  emit(snapEvent(moment('MERCHANT').body));
  let states = 0;
  const r = serviceReaders(s, CID, 'MERCHANT', { ...fallback, readState: async () => { states += 1; return { revision: 20, targetRules: 'R' }; } });
  assert.ok(r.snapshot);
  assert.equal((await r.readLive(CID)).targetRules, 'R', 'target rules at the same revision');
  await r.readState(CID);
  assert.equal(states, 1, 'one state read for the window');
  assert.equal((await r.readModel(CID)).character.revision, 20);
});

// ---- same moment, both sources: the export rows Native wrote and the snapshot it pushed ----
const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const fn = name => { const start = dashboard.indexOf(name); assert.ok(start >= 0, name); return dashboard.slice(start, dashboard.indexOf('\n}\n', start) + 2); };
const hex = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('hex');

// Native's types (persistent_agent_state.hpp:131/197/211: bool resident / identified / upgradable); `numeric` sends them as 1/0
// (what a uint8 would give) to pin that the snapshot reads them as the export parser did ('1' -> true). AGE: how long ago the live row
// was written and the snapshot came; the mirror holds the same values on both sides, so both count as now (PK-N5 2a R6).
const AGE = 1200;
function moment(kind, { map = 'prontera', zeny = 1000, inventory, extra = {}, numeric = false } = {}) {
  const bit = v => (numeric ? Number(v) : v);
  const status = { resident: bit(true), hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny, map, x: 150, y: 180, runtimePhase: 'IDLE', supplyItemId: 501,
    supplyItemAmount: 2, inventorySlots: 0, inventoryMaxSlots: 100, weight: 120, maxWeight: 2400, supplyRequired: false, supplyReason: '',
    controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE' };
  const character = { baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1000, jobExp: 200, baseExpNext: 5000, jobExpNext: 900,
    baseLevelMaxed: false, jobLevelMaxed: false, str: 10, agi: 11, vit: 12, int: 13, dex: 14, luk: 15, statusPoint: 3, skillPoint: 1 };
  inventory ??= [
    { inventoryIndex: 7, itemId: 1201, amount: 1, equipMask: 2, identified: true, refine: 4, cardIds: [4001, 0, 0, 0],
      itemIdentity: { itemId: 1201, uniqueId: '900000000000000002', bound: 0, expireTime: 0, equip: 2, equipSwitch: 0 } },
    { inventoryIndex: 4, itemId: 501, amount: 2, equipMask: 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0],
      itemIdentity: { itemId: 501, uniqueId: '900000000000000001', bound: 0, expireTime: 0, equip: 0, equipSwitch: 0 } },
  ];
  status.inventorySlots = inventory.length;
  const body = { schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision: 20, inventoryGeneration: 10, status, character,
    inventory, skills: [{ skillId: 1, level: 9, upgradable: bit(false), handle: 'NV_BASIC' }, { skillId: 142, level: 1, upgradable: bit(true), handle: '' }],
    quests: [{ questId: 7, state: 1, mobId: 1002, goal: 5, count: 2 }], ...extra };
  const b = v => (v ? '1' : '0');
  const sorted = [...inventory].sort((x, y) => x.inventoryIndex - y.inventoryIndex);
  const rows = {
    live: [CID, AID, 20, b(status.resident), status.hp, status.maxHp, status.sp, status.maxSp, zeny, map, status.x, status.y, status.runtimePhase,
      status.supplyItemId, status.supplyItemAmount, status.controlOwner, status.ownershipState, status.runtimeState, status.agentMode,
      '2026-12-17 10:00:00.000', AGE, status.weight, status.maxWeight, 'NULL'].join('\t'),
    character: [20, 10, 50, 20, 4, 1000, 200, 10, 11, 12, 13, 14, 15, 3, 1, 5000, 900, 0, 0].join('\t'),
    inventory: identity => sorted.map(r => [r.inventoryIndex, 10, r.itemId, r.amount, r.equipMask, b(r.identified), r.refine, ...r.cardIds,
      ...(identity ? [hex(r.itemIdentity)] : [])].join('\t')).join('\n'),
    skill: '1\t9\t0\tNV_BASIC\n142\t1\t1\t',
    quest: '7\t1\t1002\t5\t2',
  };
  return { body, rows };
}
// The export side: the real dashboard.mjs readers on the export rows of that moment.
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
  const { zeny, map, weight } = m.body.status;
  const context = { Number, JSON, Promise, Buffer, sql, mirrorConfirms, stateSseBroker: { live: { mirror: () => ({ f: { rev: 20, zeny, map, weight: [weight, 2400] } }) } }, decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'),
    persistentAgentReadModelSchemaUnavailable: () => false, persistentAgentLiveStatusSchemaUnavailable: () => false };
  for (const name of ['parsePersistentAgentLiveStatusRow', 'parseLiveCharacterRow', 'parseLiveInventoryRows', 'parseLiveSkillRows', 'parseLiveEntityRows', 'parseLiveQuestRows'])
    context[name] = runInNewContext(`(${fn(`function ${name}(`)})`, context);
  const readLive = runInNewContext(`(${fn('async function readPersistentAgentLiveStatusRow(')})`, context);
  const readModel = runInNewContext(`(${fn('async function readServerAgentReadModel(')})`, context);
  return { readState: async () => state, readLive, readModel, sql, queries };
}
function snapshotReaders(m, state) {
  let now = 5000;
  const { s, emit } = store({ clock: () => now, f: { rev: 20, inv: { gen: 10 }, zeny: m.body.status.zeny, map: m.body.status.map, weight: [120, 2400], job: '4' } });
  emit(snapEvent(m.body));
  now += AGE;
  return { ...serviceReaders(s, CID, m.body.serviceKind, { readState: async () => state, readLive: () => assert.fail('export live read'),
    readModel: () => assert.fail('export model read') }), store: s };
}
const owner = (revision = 20) => ({ charId: CID, accountId: AID, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  revision, agentMode: 'PERSISTENT_IDLE', targetRules: null });
const noSql = async q => assert.fail(`no SQL on the snapshot path: ${q}`);
// Field for field: the export side runs in a vm context (other Object realm), so both are compared as plain JSON values.
const same = (actual, expected) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));

test('same moment: the merchant window (real readMerchantSnapshot) is field for field the export read\'s', async () => {
  const catalog = { schemaVersion: 1, available: true, map: 'prontera', zeny: 1000,
    shops: [{ npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY', buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }],
      sell: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2, unitPrice: 25 }] }] };
  const m = moment('MERCHANT', { extra: { shop: catalog } });
  const state = owner();
  const old = exportReaders(m, state, q => q.includes('information_schema') ? '1\t1' : q.includes('persistent_agent_live_shop') ? `20\t10\t${hex(catalog)}` : '');
  const fresh = snapshotReaders(m, state);
  const read = (readers, sql) => runInNewContext(`(${fn('async function readMerchantSnapshot(')})`, {
    Number, JSON, Promise, sql, HttpError: Error, LIVE_STATUS_MAX_AGE_MS: 15000, createLiveStatusView, merchantSnapshot, snapshotMerchantRow,
    decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'), readAgentStateRow: old.readState,
    readPersistentAgentLiveStatusRow: old.readLive, readServerAgentReadModel: old.readModel, windowReaders: () => readers });
  const before = await read(old.readState && { snapshot: null }, old.sql)({ characterId: CID, accountId: AID });
  const after = await read(fresh, noSql)({ characterId: CID, accountId: AID });
  assert.equal(before.consistent, true, JSON.stringify(before));
  same(after, before);
  assert.ok(old.queries.some(q => q.includes('persistent_agent_live_shop')), 'the old side really read the export');
});

test('same moment: refine, card synthesis and auction windows equal the export read; the snapshot path runs no export SQL', async () => {
  const fixture = refineInput();
  const refineInv = fixture.model.inventory.map(r => ({ inventoryIndex: r.inventoryIndex, itemId: r.itemId, amount: r.amount, equipMask: 0,
    identified: true, refine: r.refine, cardIds: [0, 0, 0, 0], itemIdentity: { itemId: r.itemId, uniqueId: `1${r.inventoryIndex}`, bound: 0, expireTime: 0, equip: 0 } }));
  const catalog = fixture.row.catalog;
  const rm = moment('REFINE', { map: 'prt_in', inventory: refineInv, extra: { refine: catalog } });
  const rOld = exportReaders(rm, owner(), q => q.includes('information_schema') ? '1\t1' : q.includes('persistent_agent_live_refine') ? `20\t10\t${hex(catalog)}\t0` : ''); // rewritten by the 10 s lane this moment
  const rNew = snapshotReaders(rm, owner());
  const account = { characterId: CID, accountId: AID };
  const rBefore = await readRefineSnapshot(account, { ...rOld, maxAgeMs: 15000 });
  const rAfter = await readRefineSnapshot(account, { ...rNew, sql: noSql, maxAgeMs: 15000 });
  assert.equal(rBefore.consistent, true, JSON.stringify(rBefore));
  same(rAfter, rBefore);

  const pools = loadCardSynthesisCatalog(), pool = pools.pools.NORMAL;
  const cards = [{ inventoryIndex: 0, itemId: pool.cards[0], amount: pool.inputCount, equipMask: 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0],
    itemIdentity: { itemId: pool.cards[0], uniqueId: '5', bound: 0, expireTime: 0, equip: 0 } }];
  const cm = moment('CARD_SYNTHESIS', { map: 'g8l_hub', zeny: 0, inventory: cards });
  const cOld = exportReaders(cm, owner()), cNew = snapshotReaders(cm, owner());
  const card = readers => readCardSynthesisSnapshot(account, { readState: readers.readState, readLive: readers.readLive,
    readModel: id => readers.readModel(id, true), maxAgeMs: 15000 });
  const cBefore = await card(cOld), cAfter = await card(cNew);
  assert.equal(cBefore.consistent, true, JSON.stringify(cBefore));
  same(cAfter, cBefore);

  const am = moment('AUCTION');
  const saved = { name: 'Tester', revision: '20', owner: 'SERVER_AGENT', guildLeader: 1 };
  const s = am.body.status;
  const liveJson = { charId: CID, accountId: AID, name: saved.name, revision: '20', liveRevision: '20', characterRevision: '20', inventoryGeneration: '10',
    zeny: s.zeny, map: s.map, resident: 1, owner: 'SERVER_AGENT', slots: s.inventorySlots, maxSlots: s.inventoryMaxSlots, weight: s.weight,
    maxWeight: s.maxWeight, guildLeader: 1, ageMs: AGE };
  const invJson = [...am.body.inventory].sort((a, b) => a.inventoryIndex - b.inventoryIndex).map(r => hex({ inventoryIndex: r.inventoryIndex,
    inventoryGeneration: '10', itemId: r.itemId, amount: r.amount, identityJson: JSON.stringify(r.itemIdentity) })).join('\n');
  const aBefore = await readAuctionCharacter(async q => q.includes('persistent_agent_live_inventory') ? invJson : hex(liveJson), account, 15000, null,
    row => mirrorConfirms({ mirror: () => ({ f: { rev: 20, zeny: s.zeny, map: s.map, weight: [s.weight, s.maxWeight] } }) }, CID, row));
  const aStore = snapshotReaders(am, owner()).store;
  const aQueries = [];
  const aAfter = await readAuctionCharacter(async q => { aQueries.push(q); return hex(saved); }, account, 15000, aStore.current(CID, 'AUCTION'));
  assert.equal(aBefore.consistent, true, JSON.stringify(aBefore));
  same(aAfter, aBefore);
  assert.equal(aQueries.length, 1);
  assert.ok(!/persistent_agent_live_/.test(aQueries[0]), 'the saved half only');
  const foreign = await readAuctionCharacter(async () => hex(saved), account, 15000, { body: { ...am.body, charId: 99 }, ageMs: AGE });
  assert.equal(foreign.consistent, false, 'a snapshot of another character is not this one');
});

test('same moment: the live row and the read model themselves equal the export parsers\' (every field, identity on demand)', async () => {
  const state = { ...owner(), targetRules: '{"supply":1}' };
  for (const numeric of [false, true]) {
    const m = moment('JOB_CHANGE', { numeric });
    const old = exportReaders(m, state), fresh = snapshotReaders(m, state);
    const oldLive = await old.readLive(CID), newLive = await fresh.readLive(CID);
    same({ ...newLive, updatedAt: null }, { ...oldLive, updatedAt: null, targetRules: state.targetRules });
    assert.equal(oldLive.ageMs, 0); assert.equal(newLive.ageMs, 0);
    for (const identity of [false, true]) same(await fresh.readModel(CID, identity), await old.readModel(CID, identity));
  }
  const m = moment('JOB_CHANGE');
  const moved = snapshotReaders(m, { ...state, revision: 19 });
  assert.equal((await moved.readLive(CID)).targetRules, null, 'rules only at the same revision (the export subquery)');
  assert.deepEqual(snapshotRefineRow({ ...m.body, refine: { a: 1 } }, 5), { revision: '20', inventoryGeneration: '10', catalog: { a: 1 }, ageMs: 5 },
    'the export row as refine-read-model split it: strings');
  assert.equal(snapshotRefineRow(m.body, 5), null);
  assert.equal(snapshotMerchantRow(m.body), null);
});

// ---- PK-N5 1c: kafra and gacha windows from the snapshot (Native 1c: storage rows; gacha body = the window + read model) ----
const fullId = (itemId, uniqueId, equip = 0) => ({ internalId: 1, itemId, equip, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0,
  bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId, cards: [0, 0, 0, 0], options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) });
const invRow = (inventoryIndex, itemId, amount, uniqueId) => ({ inventoryIndex, itemId, amount, equipMask: 0, identified: true, refine: 0,
  cardIds: [0, 0, 0, 0], itemIdentity: fullId(itemId, uniqueId) });
const kafraCut = (readers, sql, old) => runInNewContext(`(${fn('async function readKafraSnapshot(')})`, {
  Number, JSON, Promise, String, sql, HttpError: Error, SyntaxError, LIVE_STATUS_MAX_AGE_MS: 15000, SUPPLY_TOWN_STORAGE: {}, createLiveStatusView,
  kafraSnapshot, kafraServiceProjection, kafraItemStorable, kafraSnapshotRows, catalogEntry: id => ({ name: `item-${id}` }), resolveItemAsset: () => null,
  decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'), persistentAgentReadModelSchemaUnavailable: () => false,
  readAgentStateRow: old.readState, readPersistentAgentLiveStatusRow: old.readLive, readServerAgentReadModel: old.readModel, windowReaders: () => readers });
function kafraMoment() {
  const updatedAt = Date.now() - 1000;
  const main = { schemaVersion: 1, accountId: AID, storId: 0, capacity: 600, usedSlots: 1,
    entries: [{ storageIndex: 0, itemId: 512, amount: 3, itemIdentity: fullId(512, '13') }],
    service: { map: 'g8l_hub', npc: '#G8L_HubStorage', storageMenuIndex: 1 } };
  const ext = { schemaVersion: 1, accountId: AID, storId: 2, capacity: 300, usedSlots: 1, entries: [{ storageIndex: 4, itemId: 607, amount: 1, itemIdentity: fullId(607, '14') }] };
  const m = moment('KAFRA', { map: 'g8l_hub', inventory: [invRow(2, 909, 5, '11'), invRow(5, 1201, 1, '12')], extra: { storages: [
    { storId: 0, revision: 20, storageGeneration: 41, available: true, activeCommandId: '', updatedAt, snapshot: main },
    { storId: 2, revision: 18, storageGeneration: 7, available: true, activeCommandId: '', updatedAt, snapshot: ext },
    { storId: 3, revision: 18, storageGeneration: 4, available: true, activeCommandId: 'c-3', updatedAt, snapshot: null }] } });
  const rows = { main: `20\t41\t1\t\t${updatedAt}\t${hex(main)}`, ext: `2\t7\t\t${hex(ext)}\n3\t4\tc-3\tzz` };
  return { m, rows, main, ext };
}
const kafraSql = rows => q => q.includes('information_schema') ? '1\t1' : q.includes('stor_id=0') ? rows.main : q.includes('stor_id BETWEEN 1 AND 8') ? rows.ext : '';

test('1c same moment: the kafra window (real readKafraSnapshot) from the snapshot is field for field the export read\'s; no SQL', async () => {
  const { m, rows } = kafraMoment();
  const state = owner();
  const old = exportReaders(m, state, kafraSql(rows));
  const before = await kafraCut({ snapshot: null }, old.sql, old)({ characterId: CID, accountId: AID });
  assert.equal(before.consistent, true, JSON.stringify(before));
  assert.equal(before.available, true);
  same(before.extensions.map(e => e.storId), [2]); // the damaged extension is dropped alone
  const after = await kafraCut(snapshotReaders(m, state), noSql, old)({ characterId: CID, accountId: AID });
  same(after, before);
  // a claimed main storage: shown, not usable, on both paths alike
  const busy = kafraMoment();
  busy.m.body.storages[0].activeCommandId = 'c-0';
  busy.rows.main = busy.rows.main.replace('\t1\t\t', '\t1\tc-0\t');
  const oldBusy = exportReaders(busy.m, state, kafraSql(busy.rows));
  const busyBefore = await kafraCut({ snapshot: null }, oldBusy.sql, oldBusy)({ characterId: CID, accountId: AID });
  assert.equal(busyBefore.available, false);
  same(await kafraCut(snapshotReaders(busy.m, state), noSql, oldBusy)({ characterId: CID, accountId: AID }), busyBefore);
});

test('1c kafra: a snapshot without usable rows (1b Native, no main row, damaged main) reads as before, once; both Natives open the storage', async () => {
  const state = owner();
  const { m, rows, main } = kafraMoment();
  const shapes = [
    m.body.storages.map(({ storId, snapshot }) => ({ ...snapshot, storId, available: true })), // 1b Native: projections, no generation
    m.body.storages.filter(r => r.storId !== 0),
    [{ ...m.body.storages[0], snapshot: null }],
    undefined];
  for (const storages of shapes) {
    const body = { ...m.body, storages };
    assert.equal(kafraSnapshotRows(body), null);
    const old = exportReaders({ ...m, body }, state, kafraSql(rows));
    const out = await kafraCut(snapshotReaders({ ...m, body }, state), old.sql, old)({ characterId: CID, accountId: AID });
    assert.equal(out.consistent, true, JSON.stringify(out));
    assert.ok(old.queries.some(q => q.includes('persistent_agent_live_storage')), 'read as before');
  }
  assert.equal(kafraSnapshotRows({ storages: [{ storId: 0, revision: 20, storageGeneration: '41', available: true, activeCommandId: '', updatedAt: 1, snapshot: main }] }), null);
  assert.equal(kafraSnapshotRows({ storages: [{ storId: 0, revision: 20, storageGeneration: 41, available: true, activeCommandId: null, updatedAt: 1, snapshot: main }] }), null);
  assert.equal(kafraSnapshotRows({ storages: [{ storId: 0, revision: 20, storageGeneration: 41, available: true, activeCommandId: '', snapshot: main }] }), null);
  assert.equal(kafraSnapshotRows({ storages: [{ storId: 0, revision: -1, storageGeneration: 41, available: true, activeCommandId: '', updatedAt: 1, snapshot: main }] }), null);
  const ok = kafraSnapshotRows({ storages: [{ storId: 0, revision: 0, storageGeneration: 0, available: 1, activeCommandId: '', updatedAt: 0, snapshot: main },
    { storId: 9, available: true, storageGeneration: 1, activeCommandId: '', snapshot: main }, { storId: 1, available: false, storageGeneration: 1, activeCommandId: '', snapshot: main }] });
  assert.equal(ok.storageRow.available, false, 'available only as true, as the SQL read took \'1\'');
  assert.deepEqual(ok.extensionRows, [], 'only 1..8 and available');
});

const GACHA_NOW = 1792022400;
function gachaMoment(extraGacha = {}) {
  const machines = Object.fromEntries(GACHA_MACHINES.map(key => [key, {
    prices: { weeklyCount: 65, nextDraw: key === 'refine' ? 5 : null, tenDraw: key === 'refine' ? 75 : null, tenDrawPrices: key === 'refine' ? [5, 5, 5, 5, 5, 10, 10, 10, 10, 10] : [] },
    admission: { canDraw: key === 'refine', canDrawTen: key === 'refine', reasonCode: key === 'refine' ? null : 'GACHA_COSTUME_LOCKED', tenReasonCode: key === 'refine' ? null : 'GACHA_COSTUME_LOCKED' } }]));
  const gacha = { schema: 'g8l125-gacha-read-model/1', accountId: AID, charId: CID, revision: 20, inventoryGeneration: 10, observedAtUnix: GACHA_NOW - 1,
    maxAgeMs: 15000, weekStartUtc: gachaWeekStart(GACHA_NOW), weekEndUtc: gachaWeekStart(GACHA_NOW) + 604800, poolVersion: GACHA_POLICY.poolVersion,
    wallet: { itemId: 60000, balance: 1000, source: 'inventory' }, machines, admission: { service_gacha_draw: true, service_gacha_redeem: true }, ...extraGacha };
  return { m: moment('GACHA', { map: 'g8l_hub', inventory: [invRow(0, 60000, 1000, '0'), invRow(1, 6635, 2, '21')], extra: { gacha } }), gacha };
}
const gachaReadersCut = (readers, jobChangeReaders) => runInNewContext(`(${fn('function gachaNativeReaders(')})({ characterId: ${CID} })`, {
  windowReaders: () => readers, gachaSnapshotRow, jobChangeReaders, createLiveStatusView, LIVE_STATUS_MAX_AGE_MS: 15000,
  Date: { now: () => GACHA_NOW * 1000 + 500 } });
const liveView = readLive => async id => { const row = await readLive(id); return { ...createLiveStatusView(row, { maxAgeMs: 15000 }), accountId: row?.accountId, charId: row?.charId }; };

test('1c same moment: the gacha window (real gachaNativeReaders + readGachaNativeModel) from the snapshot equals the export read; no SQL', async () => {
  const { m, gacha } = gachaMoment();
  const state = owner();
  const old = exportReaders(m, state, q => q.includes('persistent_agent_live_gacha') ? [20, 10, AGE, GACHA_NOW, hex(gacha)].join('\t') : '');
  const jobChangeReaders = { sql: old.sql, readState: old.readState, readLive: liveView(old.readLive), readModel: old.readModel,
    decodeHex: v => Buffer.from(String(v), 'hex').toString('utf8') };
  const account = { characterId: CID, accountId: AID };
  const before = await readGachaNativeModel(account, gachaReadersCut({ snapshot: null }, jobChangeReaders));
  assert.equal(before.available, true, JSON.stringify(before));
  const queries = old.queries.length;
  const pushed = gachaReadersCut(snapshotReaders(m, state), { ...jobChangeReaders, sql: noSql });
  assert.ok(pushed.pushedRow, 'the snapshot path');
  same(await readGachaNativeModel(account, pushed), before);
  assert.equal(old.queries.length, queries, 'no export read on the snapshot path');
});

test('1c gacha: a 1b body (read model only), another revision / generation, or no read model reads as before', async () => {
  const { m, gacha } = gachaMoment();
  const state = owner();
  const { character, ...bare } = m.body;
  for (const body of [bare, { ...m.body, gacha: { ...gacha, revision: 19 } }, { ...m.body, gacha: { ...gacha, inventoryGeneration: 9 } }, { ...m.body, gacha: undefined }]) {
    assert.equal(gachaSnapshotRow(body, AGE, GACHA_NOW * 1000), null);
    const old = exportReaders({ ...m, body }, state);
    const jobChangeReaders = { sql: old.sql, readState: old.readState, readLive: old.readLive, readModel: old.readModel };
    const readers = body.character ? snapshotReaders({ ...m, body }, state) : { snapshot: body, ageMs: AGE };
    assert.equal(gachaReadersCut(readers, jobChangeReaders), jobChangeReaders, 'the export readers, unchanged');
  }
  assert.deepEqual(gachaSnapshotRow(m.body, AGE, GACHA_NOW * 1000 + 999), { revision: 20, generation: 10, ageMs: AGE, nowUnix: GACHA_NOW, snapshot: gacha, pushed: true });
});

test('relay: a part of another sid or out of order ends the snapshot it would have joined; a gap stops snapshots until the next full', () => {
  const h = hub(); h.full();
  const lostSids = () => h.svc().filter(e => e.lost !== undefined).map(e => e.sid);
  const big = bigBody('MERCHANT', CHUNK * 2 + 10), three = svcLines(big, { sid: 3 });
  assert.equal(three.length, 3);
  h.say(three[0]); h.say(three[2]);
  assert.deepEqual(lostSids(), [3, 3], 'part 3 after part 1: the partial and the stray part');
  h.say(three[0]); h.say(svcLines(big, { sid: 4 })[1]);
  assert.deepEqual(lostSids(), [3, 3, 3, 4], 'part 2 of another sid never completes sid 3');
  assert.equal(h.svc().filter(e => e.body).length, 0);
  h.say(JSON.stringify({ v: 1, t: 'delta', cid: CID, epoch: EPOCH, seq: 5, f: {} })); // a gap: a full is awaited
  const n = h.svc().length;
  h.say(svcLines(bigBody('REFINE', 10), { sid: 6 })[0]);
  assert.equal(h.svc().length, n, 'nothing is taken while a full is awaited');
  h.full(EPOCH, 6);
  h.say(svcLines(bigBody('REFINE', 10), { sid: 7 })[0]);
  assert.equal(h.svc().at(-1).body.serviceKind, 'REFINE');
});

test('world tree: one window, one source, chosen by the service kind', async () => {
  const service = { serviceId: 's1', kind: 'WT_TEST', handlerId: 'h1', action: 'wt_test', npcName: 'N', targetMap: 'g8l_hub', open: 'ENABLED', fee: { status: 'SET', zeny: 10 } };
  const asked = [];
  const server = createWorldTreeServer({ services: [service], handlers: { h1: { HANDLER: { id: 'h1', status: 'READY' } } },
    readState: () => assert.fail('default reader'), readLive: () => assert.fail('default reader'), readModel: () => assert.fail('default reader'),
    readers: (charId, kind) => { asked.push([charId, kind]); return { readState: async () => null, readLive: async () => null, readModel: async () => null }; },
    maxAgeMs: () => 15000, HttpError: Error });
  await server.snapshotFor({ characterId: CID, accountId: AID }, service);
  assert.deepEqual(asked, [[CID, 'WT_TEST']]);
});

// ---- D3: admin / rescue / fixture tools read the push (admin-live.mjs) ----
function adminRig({ limit = 8 } = {}) {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  transport.up();
  const live = createLiveProjection({ relay });
  const timers = new Map(); let id = 0, tokens = 0;
  const admin = createAdminLive({ relay, live, limit, fail: (status, code) => Object.assign(new Error(code), { status, code }),
    setTimer: (fn) => { timers.set(++id, fn); return id; }, clearTimer: (t) => timers.delete(t), newToken: () => `admin-${++tokens}` });
  const fullOf = (cid, f = { rev: 5, resident: true, map: 'prontera', owner: 'SERVER_AGENT', own: 'SERVER_AGENT' }) => transport.emit({ v: 1, t: 'full', cid, epoch: 'e1', seq: 1, f });
  return { transport, relay, live, admin, timers, fullOf, subs: () => transport.calls.filter(c => c[0] === 'SUB'), unsubs: () => transport.calls.filter(c => c[0] === 'UNSUB') };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('D3: a viewer\'s mirror is used as it is; otherwise one tool SUB, its first full, then UNSUB', async () => {
  const r = adminRig();
  r.relay.subscribe(CID, 'page'); r.fullOf(CID);
  assert.equal((await r.admin.row(CID)).map, 'prontera');
  assert.equal(r.subs().length, 1, 'no SUB beyond the page\'s own');
  const pending = r.admin.row(8);
  assert.deepEqual(r.subs().at(-1), ['SUB', 8, 'admin-1']);
  assert.equal(r.admin.active(), 1);
  r.fullOf(8, { rev: 9, resident: true, map: 'izlude' });
  const row = await pending;
  assert.deepEqual([row.map, row.revision, row.resident], ['izlude', 9, true]);
  assert.deepEqual(r.unsubs(), [['UNSUB', 8, 'admin-1']]);
  assert.equal(r.admin.active(), 0);
  assert.equal(r.timers.size, 0, 'deadline cleared');
  assert.equal(r.relay.watching(CID), true, 'the page keeps its channel');
});

test('D3: not resident = null; no answer = explicit 504; too many tools = explicit 503; no relay = 503', async () => {
  const r = adminRig({ limit: 1 });
  const gone = r.admin.row(8);
  r.transport.emit({ v: 1, t: 'gone', cid: 8, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT' });
  assert.equal(await gone, null);
  const slow = r.admin.row(9);
  await assert.rejects(r.admin.row(10), { status: 503, code: 'ADMIN_LIVE_BUSY' });
  assert.equal(r.timers.size, 1, 'one deadline, no poll');
  [...r.timers.values()][0]();
  await assert.rejects(slow, { status: 504, code: 'ADMIN_LIVE_TIMEOUT' });
  assert.deepEqual(r.unsubs().map(c => c[1]), [8, 9]);
  assert.equal(r.admin.active(), 0);
  await assert.rejects(createAdminLive({ relay: null, fail: (status, code) => Object.assign(new Error(code), { status, code }) }).row(1), { status: 503, code: 'ADMIN_LIVE_UNAVAILABLE' });
});

test('D3: a channel already waiting for its full is awaited, not re-subscribed; a player\'s channel opened meanwhile is never closed', async () => {
  const r = adminRig();
  r.relay.subscribe(CID, 'page');
  const waiting = r.admin.row(CID);
  assert.equal(r.subs().length, 1, 'no tool SUB on a watched character');
  r.fullOf(CID);
  assert.equal((await waiting).map, 'prontera');
  assert.equal(r.unsubs().length, 0);
  const tool = r.admin.row(8);
  r.transport.taken(8, 'admin-1');            // another connection took it
  r.relay.subscribe(8, 'player');             // and a player's page opens its own channel
  await tool;
  assert.equal(r.unsubs().length, 0, 'the player\'s channel stays');
  assert.equal(r.relay.watching(8), true);
  const shared = r.admin.row(11);
  r.relay.subscribe(11, 'player2');           // a player joins the tool's channel (same object, new token)
  r.fullOf(11);
  await shared;
  assert.equal(r.relay.watching(11), true, 'one reference left: the player\'s');
});

test('D3: only full / gone / released / reject end a tool wait; a Native answer inside SUB is not missed; no waiter is left', async () => {
  const r = adminRig();
  let settled = false;
  const pending = r.admin.row(8).then((row) => { settled = true; return row; });
  r.relay.emit({ type: 'command', cid: 8, commandId: 'c1', state: 'CONFIRMED' }); // a command frame passes before the full: not an answer
  await tick();
  assert.equal(settled, false, 'a non-full event does not end the wait');
  assert.equal(r.admin.waiting(), 1);
  r.fullOf(8, { rev: 9, resident: true, map: 'izlude' });
  assert.equal((await pending).map, 'izlude');
  assert.equal(r.admin.waiting(), 0, 'the waiter is gone with its answer');
  // A transport that answers inside subscribe (gone at once): the tool was already listening.
  const sub = r.relay.subscribe.bind(r.relay);
  r.relay.subscribe = (cid, token) => { const out = sub(cid, token); r.transport.emit({ v: 1, t: 'gone', cid, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT' }); return out; };
  assert.equal(await r.admin.row(12), null);
  assert.equal(r.timers.size, 0);
  assert.equal(r.admin.waiting(), 0);
});

// PK-N5 1c: two tools on one unwatched character share the first tool's SUB; whichever settles first and unsubscribes, the
// other one still gets the row that full carried (a late read of the mirror after the UNSUB said "not resident").
test('D3 1c: two tools on one character share one SUB and both get its full; the first to finish does not blank the other', async () => {
  const r = adminRig();
  const first = r.admin.row(8), second = r.admin.row(8);
  assert.equal(r.subs().length, 1, 'one tool SUB for both');
  r.fullOf(8, { rev: 9, resident: true, map: 'izlude' });
  const rows = await Promise.all([first, second]);
  assert.deepEqual(rows.map(row => [row?.map, row?.revision, row?.resident]), [['izlude', 9, true], ['izlude', 9, true]]);
  assert.deepEqual(r.unsubs(), [['UNSUB', 8, 'admin-1']]);
  assert.equal(r.admin.active(), 0);
  assert.equal(r.admin.waiting(), 0);
  assert.equal(r.timers.size, 0);
  // gone still reads as not resident for both
  const a = r.admin.row(8), b = r.admin.row(8);
  r.transport.emit({ v: 1, t: 'gone', cid: 8, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT' });
  assert.deepEqual(await Promise.all([a, b]), [null, null]);
});

test('D3: by default the deadline is the relay\'s own one-shot timer, cleared with the answer', async () => {
  const transport = new FakeTransport(), timers = new Map(); let id = 0;
  const relay = new PaNotifyRelay({ transport, setTimer: (fn, ms) => { timers.set(++id, ms); return id; }, clearTimer: (t) => timers.delete(t) });
  transport.up();
  const admin = createAdminLive({ relay, live: createLiveProjection({ relay }), fail: (status, code) => Object.assign(new Error(code), { status, code }) });
  const pending = admin.row(8);
  assert.deepEqual([...timers.values()], [3000]);
  transport.emit({ v: 1, t: 'full', cid: 8, epoch: 'e1', seq: 1, f: { rev: 2, resident: true, map: 'payon', owner: 'SERVER_AGENT', own: 'SERVER_AGENT' } });
  assert.equal((await pending).map, 'payon');
  assert.equal(timers.size, 0);
});

test('#13 ops read-model light: the push hub link (connected, last byte ≤15 s), not the live_status export time; 0 SQL', async () => {
  const { pushFreshness } = await import('../ops/ro-stack/ops-control-plane.mjs');
  assert.deepEqual(pushFreshness(null, 1000), { readModelAgeMs: null, liveState: 'OFFLINE' });
  assert.deepEqual(pushFreshness({ transport: { connected: false, lastRxAt: 900 } }, 1000), { readModelAgeMs: null, liveState: 'OFFLINE' });
  assert.deepEqual(pushFreshness({ transport: { connected: true, lastRxAt: 1000 } }, 16000), { readModelAgeMs: 15000, liveState: 'LIVE' });
  assert.deepEqual(pushFreshness({ transport: { connected: true, lastRxAt: 1000 } }, 16001), { readModelAgeMs: 15001, liveState: 'STALE' });
  assert.deepEqual(pushFreshness({ transport: { connected: true, lastRxAt: 2000 } }, 1000), { readModelAgeMs: 0, liveState: 'LIVE' });
  const source = readFileSync(new URL('../ops/ro-stack/ops-control-plane.mjs', import.meta.url), 'utf8');
  assert.equal(/persistent_agent_live_status/.test(source), false);
  assert.match(readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8'), /sql,\n  relay: \(\) => stateSseBroker\.relay,\n\}\);/);
});
