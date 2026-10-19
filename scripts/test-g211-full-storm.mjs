// G8L-211 P-INVHYDRATE (#256 BLOCKER): a full larger than the socket's writableHighWaterMark (16 KB) must not be re-sent forever.
// Real http socket + real StateSseBroker (the client reads every frame like an EventSource); the relay is a stub holding one mirror.
// Generic guard: a drain re-sends a full only when something was dropped, with a bounded, backed-off, traced retry.
// #256: a full carries bag index information only; item facts (dashboard inventoryItemFacts) are pushed as bounded `itemfacts` events.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { resolveItemAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const HWM = 16 * 1024, CID = 7;
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const server = read('ops/ro-stack/dashboard.mjs');
const fn = (name) => {
  const start = server.search(new RegExp(`^function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return server.slice(start, server.indexOf('\n}', start) + 2);
};
const constant = (name) => server.match(new RegExp(`^const ${name} = \\{[^]*?^\\};`, 'm'))[0];
const context = vm.createContext({ resolveItemAsset, twroItemNames: new Map() });
vm.runInContext([constant('equipmentCatalog'), constant('inventoryCatalog'),
  ...['localizedItemName', 'indexedCatalogEntry', 'catalogEntry', 'inventoryItemFacts'].map(fn)].join('\n'), context);
const itemFacts = vm.runInContext('inventoryItemFacts', context);
const equipmentIds = JSON.parse(read('docs/ro-asset-index/equipment.json')).entries.map(e => Number(e.itemId)).filter(Number.isFinite);

// Bag of n Native slots. heavy = refine, four cards and five random options on every slot (an end-game gear bag; no item facts).
const bag = (n, { heavy = false, ids = i => 1000 + i } = {}) => Array.from({ length: n }, (_, i) => ({ i, id: ids(i), n: 1, eq: 0,
  ...(heavy ? { rf: 7, c: [4001, 4002, 4003, 4004], o: [[1, 5, 0], [2, 9, 0], [3, 4, 0], [4, 8, 0], [5, 2, 0]] } : {}) }));
const gear = i => equipmentIds[(i * 7) % equipmentIds.length]; // distinct equipment ids: the longest item facts

function rig({ slots, facts = false, brokerOptions = {} }) {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d: slots } } };
  const relay = { mirror: () => mirror, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot() {},
    setCommandSource() {}, onEvent() {}, replay: () => null };
  const logs = [];
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line),
    ...(facts ? { itemFacts, itemFactsVersion: () => 'v' } : {}), ...brokerOptions });
  broker.applySettings({ delta: true });
  const received = []; // { event, bytes, data } per SSE frame the client read, in order
  let tail = '', onResponse = null, ended = false;
  const web = http.createServer((request, response) => {
    onResponse?.(response);
    assert.equal(broker.subscribe({ response, request, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true);
  });
  return {
    broker, logs, received, mirror, web,
    wire: (listen) => { onResponse = listen; },
    get ended() { return ended; },
    async open() {
      await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
      return new Promise(resolve => http.get({ host: '127.0.0.1', port: web.address().port, path: '/api/state/stream' }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          tail += chunk;
          let at;
          while ((at = tail.indexOf('\n\n')) >= 0) {
            const text = tail.slice(0, at + 2); tail = tail.slice(at + 2);
            const event = text.match(/^event: (.+)$/m)?.[1];
            if (event) received.push({ event, bytes: Buffer.byteLength(text), data: JSON.parse(text.match(/^data: (.+)$/m)[1]) });
          }
        });
        res.on('end', () => { ended = true; });
        resolve(res);
      }));
    },
    async close(res) { for (const v of [...broker.viewers]) broker.close(v); res.destroy(); await new Promise(resolve => web.close(resolve)); },
  };
}
const until = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) assert.fail('timed out'); await new Promise(resolve => setTimeout(resolve, 5)); }
};
const quiet = (ms = 400) => new Promise(resolve => setTimeout(resolve, ms)); // observation window for "no further frames"
const fulls = r => r.received.filter(e => e.event === 'full');

for (const [label, slots] of [['150 slots', 150], ['200 slots', 200]]) {
  test(`generic: a bag full over the 16 KB high-water mark (${label}, cards and options) reaches the client once, not in a loop`, async () => {
    const r = rig({ slots: bag(slots, { heavy: true }) });
    assert.ok(Buffer.byteLength(JSON.stringify(r.mirror.f)) > HWM, 'fixture: the Native full alone is over the high-water mark');
    const res = await r.open();
    await until(() => fulls(r).length >= 1);
    await quiet();
    assert.equal(fulls(r).length, 1, 'one full, no re-send on drain');
    assert.equal(fulls(r)[0].data.f.inv.d.length, slots, 'the full holds the whole bag');
    assert.equal(r.broker.metrics.fulls, 1);
    await r.close(res);
  });
}

test('generic: events dropped around every drain re-send the full a bounded number of times, back off, trace and then release the viewer', async () => {
  const r = rig({ slots: bag(200, { heavy: true }), brokerOptions: { fullBackoffMs: 5 } });
  let seq = 100;
  // Before the broker's own drain handler: a Native delta arrives while the viewer is still congested, so it is dropped.
  r.wire(response => response.on('drain', () => r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, f: { hp: [1, 1] } })));
  const res = await r.open();
  await until(() => r.ended, 6000);
  assert.ok(fulls(r).length >= 2 && fulls(r).length <= 8, `bounded full re-sends (got ${fulls(r).length})`);
  assert.equal(r.broker.metrics.fullStormClosed, 1, 'degraded: the viewer was released');
  assert.ok(r.broker.metrics.fullBackoffs >= 1, 'the retries were backed off');
  assert.ok(r.logs.some(line => line.includes('STATE_SSE_FULL_STORM') && line.includes(`cid=${CID}`)), 'traced');
  assert.equal(r.broker.viewers.size, 0);
  await r.close(res);
});

test('generic: a drain after dropped frames still sends the one full that closes the gap', async () => {
  const r = rig({ slots: bag(200, { heavy: true }) });
  let seq = 100, injected = false;
  r.wire(response => response.on('drain', () => { if (injected) return; injected = true; r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, f: { hp: [2, 2] } }); }));
  const res = await r.open();
  await until(() => fulls(r).length >= 2);
  await quiet();
  assert.equal(fulls(r).length, 2, 'connect full + exactly one drain full for the one dropped delta');
  assert.equal(fulls(r)[1].data.reason, 'drain');
  await r.close(res);
});

for (const slots of [110, 200]) {
  test(`#256: a ${slots}-slot bag full is index information within 16 KB; item facts follow as bounded itemfacts events; one full`, async () => {
    const d = bag(slots, { ids: gear });
    const r = rig({ slots: d, facts: true });
    const withFacts = d.map(slot => ({ ...itemFacts(slot.id), ...slot }));
    assert.ok(Buffer.byteLength(JSON.stringify(withFacts)) > HWM, 'fixture: bag slots with facts inline would be over the high-water mark');
    const res = await r.open();
    await until(() => fulls(r).length >= 1);
    await quiet();
    assert.equal(fulls(r).length, 1, 'one full');
    assert.ok(fulls(r)[0].bytes <= HWM, `full ${fulls(r)[0].bytes} B within 16 KB`);
    assert.ok(r.received.every(e => e.bytes <= HWM), 'no frame over 16 KB');
    assert.equal(fulls(r)[0].data.f.inv.d.length, slots);
    assert.ok(fulls(r)[0].data.f.inv.d.every(slot => slot.category === undefined), 'the full carries index information only');
    const facts = new Map(r.received.filter(e => e.event === 'itemfacts').flatMap(e => e.data.items.map(item => [item.id, item])));
    assert.equal(facts.size, new Set(d.map(slot => slot.id)).size, 'facts for every distinct item id of the bag');
    for (const slot of d) {
      const expected = JSON.parse(JSON.stringify(itemFacts(slot.id)));
      assert.deepEqual({ ...facts.get(slot.id), id: undefined }, { ...expected, id: undefined }, `facts of ${slot.id}`);
    }
    // facts precede the full that refers to them (one ordered stream)
    assert.ok(r.received.findIndex(e => e.event === 'itemfacts') < r.received.findIndex(e => e.event === 'full'));
    await r.close(res);
  });
}

test('#256: an item id is pushed once per connection; a delta for a known id carries no facts, a new id brings its own', async () => {
  const r = rig({ slots: bag(5, { ids: gear }), facts: true });
  const res = await r.open();
  await until(() => fulls(r).length >= 1);
  const known = r.received.filter(e => e.event === 'itemfacts').length;
  const delta = (seq, id) => ({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, f: { inv: { gen: 2, d: [{ i: 9, id, n: 2 }] } } });
  r.broker.publish(delta(101, gear(0))); // same id as slot 0
  r.broker.publish(delta(102, 501));     // an id this connection has not seen
  await until(() => r.received.filter(e => e.event === 'delta').length >= 2);
  const sent = r.received.filter(e => e.event === 'itemfacts').slice(known).flatMap(e => e.data.items.map(item => item.id));
  assert.deepEqual(sent, [501]);
  assert.ok(r.received.filter(e => e.event === 'delta').every(e => e.data.f.inv.d.every(slot => slot.category === undefined)));
  await r.close(res);
});

test('#256: item facts in a frame the congested connection dropped are not counted as delivered; the next frame brings them', () => {
  const d = bag(3, { ids: gear }), mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d } } };
  const relay = { mirror: () => mirror, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot() {}, setCommandSource() {}, onEvent() {}, replay: () => null };
  const writes = [];
  let accept = false, drain = null;
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return accept; }, once: (type, fn) => { if (type === 'drain') drain = fn; }, end() {}, writableEnded: false };
  const broker = new StateSseBroker({ relay, itemFacts, itemFactsVersion: () => 'v', heartbeatMs: 600_000, changeCheckMs: 600_000, log: () => {} });
  broker.applySettings({ delta: true });
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true); // connect full: write returns false
  const viewer = [...broker.viewers][0];
  assert.equal(viewer.congested, true);
  assert.deepEqual([...viewer.factsSent].sort(), d.map(slot => slot.id).sort(), 'the written connect frame counts as delivered');
  const count = writes.length;
  broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 101, ts: 1, f: { inv: { gen: 2, d: [{ i: 5, id: 501, n: 1 }] } } }); // dropped
  assert.equal(writes.length, count, 'dropped, not written');
  assert.equal(viewer.factsSent.has(501), false, 'dropped facts are not delivered facts');
  assert.equal(viewer.lost, true);
  mirror.f.inv.d.push({ i: 5, id: 501, n: 1 });
  accept = true; drain(); // the one full that closes the gap carries what the dropped frame carried
  const full = writes.slice(count).join('');
  assert.match(full, /event: itemfacts[^]*"id":501[^]*event: full/, 'facts of 501 ahead of the drain full');
});

test('generic: a drain with nothing dropped sends no full', () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const relay = { mirror: () => mirror, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot() {}, setCommandSource() {}, onEvent() {}, replay: () => null };
  const writes = [];
  let accept = false, drain = null;
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return accept; }, once: (type, fn) => { if (type === 'drain') drain = fn; }, end() {}, writableEnded: false };
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: () => {} });
  broker.applySettings({ delta: true });
  broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
  const viewer = [...broker.viewers][0];
  assert.equal(viewer.congested, true);
  const count = writes.length;
  accept = true; drain();
  assert.equal(writes.length, count, 'no full: nothing was dropped');
  assert.equal(viewer.congested, false);
  assert.equal(broker.metrics.fulls, 1);
});
