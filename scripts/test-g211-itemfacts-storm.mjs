// G8L-211 P-INVHYDRATE (#256): item facts travel as bounded, per-connection-deduplicated `itemfacts` events, never inside a full/delta.
// Real http socket + real StateSseBroker. The per-viewer cap (W-P0a, replaces the drain/backoff guard of the drain-storm hotfix) is tested in test-g211-full-storm.mjs and test-g211-viewer-limit.mjs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { resolveItemAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const HWM = 16 * 1024, CID = 7;
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const server = read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/character-query.mjs');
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

test('equipped Jur and Sapha pieces retain their Native equipment classification without an icon', () => {
  for (const [id, slots, mask] of [[1264, 4, 34], [2477, 1, 64], [2577, 0, 4], [2886, 0, 136], [15038, 1, 16]]) {
    const facts = itemFacts(id);
    assert.equal(facts.category, 'equipment');
    assert.equal(facts.slotCount, slots);
    assert.equal(facts.equipTarget, mask);
  }
});

test('merchant bows, shoes and ammunition have equipment facts even before they are worn', () => {
  for (const [id, mask] of [[1701, 34], [1704, 34], [2401, 64], [2403, 64], [1751, 32768], [13201, 32768]]) {
    const facts = itemFacts(id);
    assert.equal(facts.category, 'equipment', String(id));
    assert.equal(facts.equipTarget, mask, String(id));
  }
  assert.equal(itemFacts(501).category, 'consumable');
  assert.notEqual(itemFacts(909).category, 'equipment');
});

// Bag of n Native slots. heavy = refine, four cards and five random options on every slot (an end-game gear bag; no item facts).
const bag = (n, { heavy = false, ids = i => 1000 + i } = {}) => Array.from({ length: n }, (_, i) => ({ i, id: ids(i), n: 1, eq: 0,
  ...(heavy ? { rf: 7, c: [4001, 4002, 4003, 4004], o: [[1, 5, 0], [2, 9, 0], [3, 4, 0], [4, 8, 0], [5, 2, 0]] } : {}) }));
const gear = i => equipmentIds[(i * 7) % equipmentIds.length]; // distinct equipment ids: the longest item facts

function rig({ slots, facts = false, brokerOptions = {} }) {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d: slots } } };
  const relay = { position: () => mirror && { epoch: mirror.epoch, seq: mirror.seq }, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot(cid) { if (mirror) this.publish?.({ type: 'full', cid, ...mirror }); return true; },
    setCommandSource() {}, onEvent(listener) { this.publish = listener; }, replay: () => null };
  const logs = [];
  const broker = new StateSseBroker({ relay, live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line),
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
      // Registered before listen, so an assertion that fails later still closes the server and the client socket.
      after(async () => { web.closeAllConnections?.(); await new Promise(resolve => web.close(resolve)); });
      await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
      return new Promise(resolve => http.get({ host: '127.0.0.1', port: web.address().port, path: '/api/state/stream' }, (res) => {
        after(() => res.destroy());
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

test('#256 + W-P0a: a write the socket accepted (false = wait for drain) counts as delivered; a frame cut by the per-viewer cap does not, the reconnect brings every fact again', () => {
  const d = bag(3, { ids: gear }), bagIds = d.map(slot => slot.id), mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d } } };
  const relay = { position: () => mirror && { epoch: mirror.epoch, seq: mirror.seq }, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot(cid) { if (mirror) this.publish?.({ type: 'full', cid, ...mirror }); return true; }, setCommandSource() {}, onEvent(listener) { this.publish = listener; }, replay: () => null };
  const writes = [];
  let accept = false, pending = 0, destroyed = 0;
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return accept; }, once() {}, end() {}, destroy() { destroyed += 1; }, writableEnded: false,
    get writableLength() { return pending; } };
  const broker = new StateSseBroker({ relay, live: { mirror: () => mirror, released: () => null }, itemFacts, itemFactsVersion: () => 'v', heartbeatMs: 600_000, changeCheckMs: 600_000, maximumViewerBufferBytes: 4096, log: () => {} });
  broker.applySettings({ delta: true });
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true); // connect full: write returns false
  const viewer = [...broker.viewers][0];
  // Assert the sent-set exists before spreading it: a write that never records delivery leaves it unset, and spreading
  // that throws a TypeError, which the mutation runner does not count as a kill.
  assert.ok(viewer.factsSent instanceof Set, 'the written connect frame records its item ids as delivered');
  assert.deepEqual([...viewer.factsSent].sort(), [...bagIds].sort(), 'the written connect frame counts as delivered, also when write returned false');
  const count = writes.length;
  broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 101, ts: 1, f: { inv: { gen: 2, d: [{ i: 5, id: 501, n: 1 }] } } });
  assert.equal(writes.length, count + 1, 'written in order, not dropped');
  assert.match(writes.at(-1), /event: itemfacts[^]*"id":501[^]*event: delta/, 'the new id brings its facts ahead of its delta');
  assert.equal(viewer.factsSent.has(501), true);
  pending = 4000; // the next frame would take the unsent bytes past the cap: that viewer alone is cut off
  broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 102, ts: 1, f: { inv: { gen: 3, d: [{ i: 6, id: 502, n: 1 }] } } });
  assert.equal(writes.length, count + 1, 'the over-limit frame is not written');
  assert.equal(viewer.closed, true);
  assert.equal(destroyed, 1, 'the socket is cut');
  assert.equal(viewer.factsSent.has(502), false, 'facts of the cut frame are not delivered facts');
  // the reconnect is a new connection record: it starts with an empty sent-set and every id of the bag comes again
  mirror.f.inv.d.push({ i: 5, id: 501, n: 1 }, { i: 6, id: 502, n: 1 });
  const again = [];
  const second = { writeHead() {}, write: (frame) => { again.push(frame); return true; }, once() {}, end() {}, destroy() {}, writableEnded: false, writableLength: 0 };
  assert.equal(broker.subscribe({ response: second, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true);
  const ids = again.join('').match(/event: itemfacts\ndata: (.*)/g).flatMap(line => JSON.parse(line.replace(/^event: itemfacts\ndata: /, '')).items.map(item => item.id)).sort();
  assert.deepEqual(ids, [...bagIds, 501, 502].sort());
});
