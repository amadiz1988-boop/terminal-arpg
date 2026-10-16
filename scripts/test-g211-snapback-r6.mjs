// G8L-211 r6: a pushed stream never reloads /api/state, so logout / session expiry must still end it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const FIELDS = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

async function rig(validSessions) {
  let now = 1_000_000;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now });
  transport.up(true);
  const sessionChecks = [];
  const broker = new StateSseBroker({
    relay, clock: () => now, heartbeatMs: 60_000, changeCheckMs: 60_000, minimumLoadIntervalMs: 1000,
    loadState: async (viewer) => ({ status: 200, body: { character: { charId: viewer.characterId }, n: Math.random() } }),
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    checkSessions: async (hashes) => { sessionChecks.push(hashes); return new Set(hashes.filter((hash) => validSessions.has(hash))); },
    log() {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = fakeResponse();
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-7-aaaaaa', sessionHash: 'sess-A' });
  transport.emit(full(1, FIELDS, 'e1', 7));
  await sleep(30);
  const advance = async (seconds) => { for (let s = 0; s < seconds; s += 1) { now += 1000; await broker.tick(); await sleep(5); } };
  return { broker, response, advance, sessionChecks, close: () => [...broker.viewers].forEach((viewer) => broker.close(viewer)) };
}

test('logout closes that session\'s stream immediately, and no other', async () => {
  const r = await rig(new Set(['sess-A']));
  const other = fakeResponse();
  r.broker.subscribe({ response: other, accountId: 2, characterId: 8, optIn: true, token: 'tok-8-aaaaaa', sessionHash: 'sess-B' });
  r.broker.closeSession('sess-A');
  assert.equal(r.response.writableEnded, true);
  assert.notEqual(other.writableEnded, true);
  r.close();
});

test('session gone: stream closed within one safety-net interval, no full written', async () => {
  const valid = new Set(['sess-A']);
  const r = await rig(valid);
  const fullsBefore = r.response.writes.filter((chunk) => eventOf(chunk) === 'full').length;
  valid.delete('sess-A');
  await r.advance(6);
  assert.equal(r.response.writableEnded, true);
  assert.equal(r.response.writes.filter((chunk) => eventOf(chunk) === 'full').length, fullsBefore);
  r.close();
});

test('valid session keeps the stream open: light checks only, no periodic full', async () => {
  const r = await rig(new Set(['sess-A']));
  await r.advance(2);
  const fullsBefore = r.response.writes.filter((chunk) => eventOf(chunk) === 'full').length;
  await r.advance(20);
  assert.notEqual(r.response.writableEnded, true);
  assert.equal(r.response.writes.filter((chunk) => eventOf(chunk) === 'full').length, fullsBefore);
  assert.ok(r.sessionChecks.length >= 3 && r.sessionChecks.length <= 5, `session checks ${r.sessionChecks.length}`);
  r.close();
});
