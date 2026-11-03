// G8L-211 r8 (cold reload tests removed in r14d with the cold reload itself): a cid-less PA_RESULT_V1 wake does not wake every viewer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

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
  assert.equal(r.loads.get(8), (base.get(8) ?? 0) + 1);
  assert.equal(r.loads.get(7), base.get(7));
  assert.equal(r.loads.get(9), base.get(9));
  r.close();
});

// ---- client ----
const context = { setTimeout, clearTimeout };
context.globalThis = context;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const { createDeltaClient } = context.StateDelta;

function client(getState = () => null) {
  const applied = [];
  const c = createDeltaClient({ getState, apply: (partial, meta) => applied.push({ partial: JSON.parse(JSON.stringify(partial)), meta }), fullState: () => {}, reconnect: () => {}, flashSupply: () => {} });
  c.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM', hp: [10, 10], zeny: 100, x: 5, y: 6, map: 'prt' }, state: { character: { charId: 7 } } });
  applied.length = 0;
  return { c, applied };
}



