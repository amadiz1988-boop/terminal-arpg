// TRANSITIONAL G8L-211 step6-remove (whole file, with the cold reload it tests): the low-frequency cold-field reload.
// Native does not push level/exp/job/farm stats/panels yet, so one /api/state read per VIEWED character, >= 30 s apart,
// refreshes only a whitelist of those fields. It never touches position, phase/mode/owner, HP/SP, zeny, weight or item counts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const sse = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const { StateSseBroker } = sse;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const colds = (response) => response.writes.filter((chunk) => eventOf(chunk) === 'cold').map(dataOf);
const fulls = (response) => response.writes.filter((chunk) => eventOf(chunk) === 'full').map(dataOf);
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });

const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR_FIELDS = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

// The /api/state body as the reload sees it: cold fields plus hot fields that differ from everything pushed.
const bodyFor = (cid, read) => ({
  character: { charId: cid, name: `char${cid}`, baseLevel: 50 + read, jobLevel: 10 + read, baseExp: 1000 * read, jobExp: 5 * read, skillPoint: read, jobId: 7,
    x: 4242, y: 4243, map: 'moc_fild99', hp: 1, maxHp: 1, sp: 1, maxSp: 1, zeny: 999_999_111, weight: 555, maxWeight: 556, str: 99 },
  derived: { supplyCycle: { stage: 'storageAuto' }, playerX: 4242, playerY: 4243, map: 'moc_fild99', runtimePhase: 'DEAD', mode: 'IDLE', owner: 'WEB', hp: 1, sp: 1, zeny: 999_999_111, weight: 555, updatedAt: 1, freshness: { authoritativeAt: 1 },
    questMissions: [{ id: read }], skills: [{ id: 1, level: read }], inventory: [{ inventoryIndex: 1, itemId: 501, amount: 7777 }],
    domainRevisions: { quest: read, inventory: 99, live: read } },
  questRuntime: { adapterStatus: { active: true } }, running: false, kills: read, deaths: 0, items: [], baseExpGained: read, supplyCycle: { redPotionMin: read }, grindTarget: { map: 'g' }, world: { ok: true }, combatStream: { on: true },
  inventory: [{ inventoryIndex: 1, itemId: 501, amount: 7777, refine: read, cards: [4001], inventoryGeneration: 9 }, { inventoryIndex: 2, itemId: 502, amount: 1 }],
  equipment: [{ id: 1 }],
});

async function rig({ characters = [7], coldReloadMs, clockStart = 1_000_000 } = {}) {
  const state = { now: clockStart };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const loads = new Map(), reads = new Map();
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    ...(coldReloadMs === undefined ? {} : { coldReloadMs }),
    loadState: async (viewer) => {
      loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1);
      reads.set(viewer.characterId, (reads.get(viewer.characterId) ?? 0) + 1);
      return { status: 200, body: bodyFor(viewer.characterId, reads.get(viewer.characterId)) };
    },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map(), viewers = new Map();
  const connect = async (cid, accountId = cid) => {
    const response = fakeResponse();
    responses.set(cid, response);
    broker.subscribe({ response, accountId, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    transport.emit(full(1, MIRROR_FIELDS, 'e1', cid));
    viewers.set(cid, [...broker.byCharacter.get(cid)][0]);
    state.now += 1500; await broker.tick(); await sleep(30); // the body load that follows the connect full (min load interval 1 s) settles; it also counts as a cold refresh
  };
  for (const cid of characters) await connect(cid);
  const advance = async (ms) => { state.now += ms; await broker.tick(); await sleep(30); };
  return { broker, loads, responses, viewers, state, connect, advance, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('interval: no cold reload before 30 s, exactly one after; a smaller configured interval is clamped to 30 s', async () => {
  assert.equal(new StateSseBroker({ loadState: async () => null, coldReloadMs: 1000 }).coldReloadMs, 30_000);
  assert.equal(new StateSseBroker({ loadState: async () => null, coldReloadMs: 90_000 }).coldReloadMs, 90_000);
  const r = await rig({ coldReloadMs: 1000 });
  const base = r.loads.get(7), baseFulls = fulls(r.responses.get(7)).length;
  assert.equal(colds(r.responses.get(7)).length, 0);
  for (const step of [6000, 6000, 6000, 6000, 5900]) await r.advance(step); // 29.9 s since the connect load
  assert.equal(r.loads.get(7), base, 'no reload before 30 s');
  assert.equal(colds(r.responses.get(7)).length, 0);
  await r.advance(200);
  assert.equal(r.loads.get(7), base + 1, 'one reload after 30 s');
  assert.equal(colds(r.responses.get(7)).length, 1);
  await r.advance(6000);
  assert.equal(colds(r.responses.get(7)).length, 1, 'not again within the interval');
  assert.equal(fulls(r.responses.get(7)).length, baseFulls, 'the cold reload is not a full');
  r.close();
});

test('no viewers, zero load; an unviewed character is never reloaded', async () => {
  const r = await rig({ characters: [7, 8] });
  r.broker.close(r.viewers.get(8));
  const base7 = r.loads.get(7), base8 = r.loads.get(8);
  for (let i = 0; i < 8; i += 1) await r.advance(8000);
  assert.equal(r.loads.get(8), base8, 'character 8 has no viewer: no reload');
  assert.ok(r.loads.get(7) > base7, 'character 7 is viewed: reloaded');
  r.close();
  const before = [...r.loads];
  await r.broker.coldReloads(r.state.now + 600_000);
  await r.advance(600_000);
  assert.deepEqual([...r.loads], before, 'no viewers at all: nothing is loaded');
  assert.equal(r.broker.coldAt.size, 0);
});

test('a character with only legacy (non-pushed) viewers is not cold-reloaded either (it has the 5 s reload)', async () => {
  const r = await rig({ characters: [] });
  const response = fakeResponse();
  r.broker.subscribe({ response, accountId: 3, characterId: 9 });
  const base = r.loads.get(9);
  await r.broker.coldReloads(r.state.now + 600_000);
  await sleep(30);
  assert.equal(r.loads.get(9), base);
  assert.equal(colds(response).length, 0);
  r.close();
});

test('server side: the cold event carries only whitelisted fields, whatever the reload body says', async () => {
  const r = await rig();
  const baseFulls = fulls(r.responses.get(7)).length;
  for (let i = 0; i < 6; i += 1) await r.advance(6000);
  const events = colds(r.responses.get(7));
  assert.equal(events.length, 1, 'one cold event');
  const { c } = events[0];
  assert.deepEqual(Object.keys(c.character).sort(), ['baseExp', 'baseLevel', 'jobExp', 'jobId', 'jobLevel', 'name', 'skillPoint']);
  for (const key of Object.keys(c.derived)) assert.ok(['questMissions', 'skills'].includes(key), `derived.${key}`);
  const text = JSON.stringify(c);
  for (const forbidden of ['4242', '4243', 'moc_fild99', 'DEAD', 'IDLE', '"WEB"', '999999111', '555', '556', '7777', 'runtimePhase', 'playerX', 'zeny', 'weight', 'running', 'equipment', 'authoritativeAt', 'updatedAt', '"hp"', '"sp"'])
    assert.ok(!text.includes(forbidden), `cold frame must not contain ${forbidden}`);
  assert.deepEqual(c.domainRevisions, { quest: 3, live: 3 }, 'inventory revision is stripped');
  assert.deepEqual(c.items, [{ inventoryIndex: 1, itemId: 501, detail: { refine: 3, cards: [4001] } }, { inventoryIndex: 2, itemId: 502, detail: {} }]);
  assert.equal(c.kills, 3);
  assert.ok(!('supplyCycle' in c) && !('questRuntime' in c), 'supplyCycle and questRuntime are state, never cold');
  assert.equal(fulls(r.responses.get(7)).length, baseFulls, 'no full, so no hot field reset');
  r.close();
});

test('B1: kills, base/job exp and base/job level update from the 30 s cold reload while viewed, and not for an unviewed character', async () => {
  const r = await rig({ characters: [7, 8] });
  r.broker.close(r.viewers.get(8));
  for (let i = 0; i < 6; i += 1) await r.advance(6000);
  const [event] = colds(r.responses.get(7));
  assert.ok(event, 'a cold event within ~30 s');
  const { c } = event;
  assert.equal(c.kills, 3);
  assert.equal(c.character.baseExp, 3000);
  assert.equal(c.character.jobExp, 15);
  assert.equal(c.character.baseLevel, 53);
  assert.equal(c.character.jobLevel, 13);
  assert.equal(colds(r.responses.get(8)).length, 0, 'unviewed: nothing');
  r.close();
});

test('another character\'s cold reload never reloads or sends to B\'s viewers', async () => {
  const r = await rig({ characters: [7] });
  await r.advance(20_000);
  await r.connect(8); // B joins 20 s later
  const base8 = r.loads.get(8);
  await r.advance(11_000); // A is at 31 s, B at 11 s
  assert.equal(colds(r.responses.get(7)).length, 1, 'A got its reload');
  assert.equal(colds(r.responses.get(8)).length, 0, 'B received nothing from A\'s reload');
  assert.equal(r.loads.get(8), base8, 'B was not reloaded');
  assert.ok(!JSON.stringify(colds(r.responses.get(7))).includes('char8'));
  await r.advance(20_000); // B at 31 s
  assert.equal(colds(r.responses.get(8)).length, 1);
  assert.ok(JSON.stringify(colds(r.responses.get(8))).includes('char8') && !JSON.stringify(colds(r.responses.get(8))).includes('char7'));
  r.close();
});

test('a cid-less PA_RESULT_V1 wake (bare wake()) does not wake every viewer', async () => {
  const r = await rig({ characters: [7, 8, 9] });
  const base = new Map(r.loads);
  r.state.now += 1100;
  r.broker.wake();
  await sleep(100);
  for (const cid of [7, 8, 9]) assert.equal(r.loads.get(cid), base.get(cid), `character ${cid} not reloaded`);
  r.broker.expectWake(8);
  r.broker.wake();
  await sleep(100);
  assert.equal(r.loads.get(8), base.get(8) + 1);
  assert.equal(r.loads.get(7), base.get(7));
  assert.equal(r.loads.get(9), base.get(9));
  r.close();
});

// ---- client ----
const context = { setTimeout, clearTimeout };
context.globalThis = context;
vm.runInNewContext(readFileSync(new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const { createDeltaClient } = context.StateDelta;

function client(getState = () => null) {
  const applied = [];
  const c = createDeltaClient({ getState, apply: (partial, meta) => applied.push({ partial: JSON.parse(JSON.stringify(partial)), meta }), fullState: () => {}, reconnect: () => {}, flashSupply: () => {} });
  c.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM', hp: [10, 10], zeny: 100, x: 5, y: 6, map: 'prt' }, state: { character: { charId: 7 } } });
  applied.length = 0;
  return { c, applied };
}

test('client: protected fields in a cold event are ignored even if a server sends them', () => {
  const inventory = [{ inventoryIndex: 1, itemId: 501, amount: 12, inventoryGeneration: 3 }, { inventoryIndex: 2, itemId: 502, amount: 1 }];
  const { c, applied } = client(() => ({ inventory }));
  const version = c.version();
  const hostile = {
    character: { name: 'N', baseLevel: 60, x: 1, y: 2, map: 'evil', hp: 1, maxHp: 1, sp: 1, zeny: 1, weight: 1, maxWeight: 1, str: 1, statusPoint: 1, mode: 'X', owner: 'X', phase: 'DEAD' },
    derived: { questMissions: [1], playerX: 1, playerY: 2, map: 'evil', runtimePhase: 'DEAD', supplyPhase: 'SUPPLY', zeny: 1, hp: 1, sp: 1, weight: 1, inventory: [{ inventoryIndex: 9, itemId: 9, amount: 1 }], inventoryGeneration: 8, updatedAt: 5, freshness: { authoritativeAt: 5 }, domainRevisions: { inventory: 50, quest: 3 } },
    running: false, equipment: [{ id: 5 }], inventory: [{ inventoryIndex: 1, itemId: 501, amount: 1 }], phase: 'DEAD', mode: 'X', owner: 'X', kills: 4, domainRevisions: { inventory: 50, quest: 3 },
    items: [{ inventoryIndex: 1, itemId: 501, detail: { refine: 4, amount: 9999, n: 9999, quantity: 9999, count: 9999, inventoryGeneration: 99, i: 5, id: 5 } }, { inventoryIndex: 2, itemId: 999, detail: { refine: 9 } }, { inventoryIndex: 77, itemId: 501, detail: { refine: 9 } }],
  };
  assert.equal(c.handle('cold', { v: 1, t: 'cold', cid: 7, c: hostile }), 'cold');
  const { partial } = applied[0];
  assert.deepEqual(Object.keys(partial.character).sort(), ['baseLevel', 'name']);
  assert.deepEqual(Object.keys(partial.derived).sort(), ['domainRevisions', 'inventory', 'questMissions']);
  for (const key of ['running', 'equipment', 'phase', 'mode', 'owner', 'x', 'y']) assert.ok(!(key in partial), key);
  assert.deepEqual(partial.domainRevisions, { quest: 3 }, 'inventory revision dropped');
  assert.equal(partial.kills, 4);
  assert.equal(partial.inventory.length, 2, 'no slot added or removed');
  assert.deepEqual(partial.inventory[0], { inventoryIndex: 1, itemId: 501, amount: 12, inventoryGeneration: 3, refine: 4 }, 'count and slot identity stay');
  assert.deepEqual(partial.inventory[1], inventory[1], 'a cold item for another itemId changes nothing');
  assert.equal(c.version(), version, 'the hot baseline is untouched');
});

test('client: a cold event is ignored before a full, for another character, or after gone', () => {
  const applied = [];
  const c = createDeltaClient({ getState: () => null, apply: (p) => applied.push(p), fullState() {}, reconnect() {}, flashSupply() {} });
  assert.equal(c.handle('cold', { v: 1, t: 'cold', cid: 7, c: { character: { name: 'x' } } }), 'ignored', 'no full yet');
  c.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'IDLE' }, state: { character: { charId: 7 } } });
  applied.length = 0;
  assert.equal(c.handle('cold', { v: 1, t: 'cold', cid: 8, c: { character: { name: 'x' } } }), 'ignored', 'other character');
  assert.equal(c.handle('cold', { v: 1, t: 'cold', cid: 7 }), 'ignored', 'no payload');
  assert.deepEqual(applied, []);
  c.handle('gone', { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2 });
  applied.length = 0;
  assert.equal(c.handle('cold', { v: 1, t: 'cold', cid: 7, c: { character: { name: 'x' } } }), 'wait');
  assert.deepEqual(applied, []);
});

test('client and server whitelists are the same lists', () => {
  if (!sse.COLD_CHARACTER_KEYS) return assert.fail('state-sse.mjs has no cold whitelist');
  const keys = JSON.parse(JSON.stringify(context.StateDelta.COLD_KEYS));
  assert.deepEqual(keys.top, [...sse.COLD_TOP_KEYS]);
  assert.deepEqual(keys.character, [...sse.COLD_CHARACTER_KEYS]);
  assert.deepEqual(keys.derived, [...sse.COLD_DERIVED_KEYS]);
  assert.deepEqual(keys.itemProtected, [...sse.COLD_ITEM_PROTECTED_KEYS]);
  for (const protectedKey of ['x', 'y', 'map', 'playerX', 'playerY', 'phase', 'mode', 'owner', 'runtimePhase', 'hp', 'sp', 'maxHp', 'maxSp', 'zeny', 'weight', 'maxWeight', 'inventory', 'equipment', 'running', 'updatedAt', 'freshness'])
    for (const list of [keys.top, keys.character, keys.derived]) assert.ok(!list.includes(protectedKey), `${protectedKey} must not be cold`);
});
