// G8L-211 P-INVHYDRATE (I-29): entering the game shows every bag category and the world lamp.
// Entry order as the page runs it: GET entry -> restartStatePolling (openStateStream sets inventoryLoading) ->
// hydrateGameEntryBackground -> Native full + bag deltas through the real relay and broker -> five inventory tab clicks.
// Real dashboard.mjs entry branch / item facts / broker wiring, real app.js functions; no runtime, DB or port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { resolveItemAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const server = read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/character-query.mjs') + '\n' + read('ops/ro-stack/state-route.mjs');
const app = playerPageSource().replace(/\r\n/g, '\n');
const CID = 7, GEN = 41;
const fn = (text, name) => {
  const start = text.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  return text.slice(start, text.indexOf('\n}', start) + 2);
};
const slice = (text, from, to) => {
  const start = text.indexOf(from), end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return text.slice(start, end);
};
const constant = (name) => {
  const match = server.match(new RegExp(`^const ${name} = \\{[^]*?^\\};`, 'm'));
  assert.ok(match, name);
  return match[0];
};

// Server: the item-facts function dashboard.mjs hands to the stream broker (none = the broker forwards bare Native slots).
const brokerOptions = slice(server, 'const stateSseBroker = new StateSseBroker({', '\n});');
const factsName = brokerOptions.match(/^\s*itemFacts: (\w+),?$/m)?.[1] ?? null;
const serverContext = vm.createContext({ resolveItemAsset, twroItemNames: new Map() });
vm.runInContext([constant('equipmentCatalog'), constant('inventoryCatalog'),
  ...['localizedItemName', 'indexedCatalogEntry', 'catalogEntry', 'equipmentRestriction', 'serverAgentInventoryItems'].map(name => fn(server, name)),
  'const noviceOnlyEquipmentIds = new Set(); const noviceEquipmentJobIds = new Set();',
  // The facts function is loaded whenever it exists (serverAgentInventoryItems uses it), wired to the broker or not.
  ...[...new Set(['inventoryItemFacts', factsName])].filter(name => name && name !== 'catalogEntry' &&
    new RegExp(`^function ${name}\\(`, 'm').test(server)).map(name => fn(server, name))].join('\n'), serverContext);
const itemFacts = factsName ? vm.runInContext(factsName, serverContext) : undefined;

// The I-07 entry branch of /api/state (the one read on the entry critical path) with the cached world projection.
const entryBranch = slice(server, "      if (viewMode === 'entry') {", '\n      if (!pushReadModel.snapshot(account))');
const WORLD = { online: true, onlinePlayers: 3 };
async function entryBody() {
  const result = await vm.runInNewContext(`(async () => {${entryBranch}})()`, {
    viewMode: 'entry', account: { characterId: CID, username: 'fixture', accountId: 1 }, response: {},
    observation: { world: WORLD }, ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' }, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    optionalNumber: value => value, projectGameEntryLeanSnapshot: value => value, json: (_r, status, body) => ({ status, body }),
    pushedControllerStatus: async () => ({ controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', liveStatus: null }),
    combatSseStateForAccount: async () => ({ enabled: false }),
  });
  assert.equal(result.status, 200);
  return JSON.parse(JSON.stringify(result.body));
}

// Bag of the fixture character: Native item_json slots (i/id/n; eq only when worn) and their catalog class.
const BAG = [
  { slot: { i: 0, id: 1201, n: 1, eq: 2 }, category: 'equipment' },
  { slot: { i: 1, id: 2301, n: 1 }, category: 'equipment' },
  { slot: { i: 2, id: 501, n: 12 }, category: 'consumable' },
  { slot: { i: 3, id: 23484, n: 3 }, category: 'consumable' },
  { slot: { i: 4, id: 4006, n: 1 }, category: 'card' },
  { slot: { i: 5, id: 909, n: 40 }, category: 'etc' },
];
const LATE = { slot: { i: 6, id: 4001, n: 1 }, category: 'card' }; // first seen on the push, after the hydrate read
const CATEGORIES = ['consumable', 'equipment', 'etc', 'card'];
const expected = rows => Object.fromEntries(CATEGORIES.map(c => [c, rows.filter(row => row.category === c).length]));

// Browser: the real app.js entry/stream/refresh/inventory functions; anything else is a no-op the test never reads.
function page(broker) {
  const nodes = new Map(), requests = [], misses = new Set(), sources = [];
  let activeTab = 'hunt', leanRelease = null;
  const node = key => {
    if (!nodes.has(key)) {
      const classes = new Set(key === '#worldMapOverlay' ? ['hidden'] : []);
      nodes.set(key, { key, textContent: key === '#worldLamp' ? '連線確認中' : '', className: '', dataset: {}, style: { setProperty() {} },
        classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c),
          toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c) },
        setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {}, focus() {} });
    }
    return nodes.get(key);
  };
  class Source extends EventEmitter {
    constructor(url) {
      super(); this.url = url; this.readyState = 1; sources.push(this);
      const query = new URL(url, 'http://fixture').searchParams;
      this.response = Object.assign(new EventEmitter(), { writeHead() {}, end() {},
        // One write may hold several SSE frames (itemfacts events ahead of the frame that uses them), like the wire.
        write: chunk => {
          for (const frame of String(chunk).split(String.fromCharCode(10, 10))) {
            const type = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1];
            if (type && data && this.readyState === 1) this.listeners(type).forEach(listener => listener({ data }));
          }
          return true;
        } });
      queueMicrotask(() => assert.equal(broker.subscribe({ response: this.response, accountId: 1, characterId: CID, optIn: true,
        token: query.get('token'), resume: query.has('resume'), forceFull: query.has('full') }), true));
    }
    addEventListener(type, listener) { this.on(type, listener); }
    close() { this.readyState = 2; this.response.emit('close'); }
  }
  // The network under the real api(): only requests that pass its guards reach here.
  const reply = body => ({ status: 200, ok: true, headers: { get: key => (key === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(body) });
  const fetch = async url => {
    requests.push(url);
    if (url.startsWith('/api/state?view=entry')) return reply(await entryBody());
    if (url.startsWith('/api/state?view=lean')) return new Promise(resolve => { leanRelease = body => resolve(reply(body)); });
    if (url.startsWith('/api/state')) return reply({ partial: true, character: { charId: CID } });
    return reply({});
  };
  const known = {
    console, URL, URLSearchParams, setTimeout, clearTimeout, queueMicrotask, setInterval: () => 0, clearInterval() {},
    crypto: { randomUUID: (() => { let n = 0; return () => `page-token-${++n}`; })() },
    Event: class {}, CustomEvent: class {}, EventSource: Source, fetch, Headers, AbortController, performance, STATE_LATENCY_TRACE: false,
    GhostIslandItemOptimistic: undefined, stateWriter: undefined, CommandTracking: undefined, roOpeningPreload: undefined, ChatRoom: undefined,
    location: { assign() {}, href: 'http://fixture/' },
    window: { addEventListener() {}, dispatchEvent() {}, ServiceEntryContext: undefined },
    document: { hidden: false, visibilityState: 'visible', addEventListener() {}, activeElement: null, body: { children: [] },
      createElement: () => node(`new-${nodes.size}`), querySelectorAll: () => [],
      querySelector: selector => selector === '[data-tab].active' ? { dataset: { tab: activeTab } } : null },
    $: node, beginLatencyInteraction: () => null, completeLatencyInteraction: async () => {},
    policyForInterest: () => ({ statePollMs: 5000 }),
  };
  const global = new Proxy(known, {
    has: () => true,
    get(target, key) {
      if (key in target || typeof key === 'symbol') return target[key];
      if (key === 'globalThis') return global;
      if (key in globalThis) return globalThis[key]; // language built-ins (Set, Map, JSON, Promise, ...)
      misses.add(key);
      return () => undefined;
    },
  });
  const context = vm.createContext(global);
  for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) // index.html order (W2-B splits)
    vm.runInContext(read('ops/ro-stack/dashboard/' + file), context);
  known.StateDelta.StateEventSource = Source;
  runClassicAppInContext(`
    ${slice(app, 'let classicAuthEpoch', '\nconst api = async')}
    let lastState = null, inventoryLoading = true, inventoryItems = [], optimisticItemActions = new Map(), inventoryItemClickTimer = null;
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, streamWatchdog = null, connectionLock = null;
    let stateRefreshInFlight = null, stateRefreshInFlightFull = false, stateRefreshInFlightEntry = false, sessionStartedAt, sessionEndedAt, currentRunning = false;
    let lastQuestFullRevision = null, statCommandQueue = [];
    const authenticated = true, webViewerId = 'viewer', stateStreamHeartbeatMs = 15_000;
    const ObservationInterest = { NO_WEB: 'NO_WEB', HIDDEN: 'HIDDEN', COMBAT_PAGE: 'COMBAT_PAGE', QUEST_PAGE: 'QUEST_PAGE',
      INVENTORY_PAGE: 'INVENTORY_PAGE', OTHER_GAME_PAGE: 'OTHER_GAME_PAGE', IDLE_PAGE: 'IDLE_PAGE' };
    const stateStreamSession = StateDelta.createStreamSession(() => crypto.randomUUID());
    const LOGIN_DOWN_MESSAGE = 'down', webLatencyTrace = {};
    ${slice(app, 'const api = async (url, options = {}) => {', String.fromCharCode(10) + '};')}
    };
    ${fn(app, 'currentWebInterest')}
    ${slice(app, 'const characterBaseStatKeys = ', 'function characterCommandMeta(')}
    ${slice(app, 'function stateStreamHealthy()', 'function setCharacterHeader(')}
    ${slice(app, 'const inventoryBaseSlots = ', 'function renderGearBag(')}
    function renderInventory() { renderBagCount(); } // of the drawn bag only the count is read here
    ${['refreshOnce', 'applyStateBody', 'applyPushed', 'refresh', 'applyGameEntryLeanState', 'normalizeGameEntryState',
      'hydrateGameEntryBackground', 'setInventoryLoading', 'setInventory', 'setServices'].map(name => fn(app, name)).join('\n')}
    this.inspect = () => ({ lastState, inventoryLoading, inventoryItems });
    this.enter = async () => {
      applyGameEntryLeanState(normalizeGameEntryState(await api('/api/state?view=entry&interest=COMBAT_PAGE')));
      restartStatePolling();
      return hydrateGameEntryBackground();
    };
  `, context, app);
  // The real inventory tab click handler (the anonymous listener of every [data-tab] button).
  const clickBody = slice(app, "  button.addEventListener('click', async () => {", "\n  }),\n);");
  const click = vm.runInContext(`(button) => { const target = { addEventListener: (_type, listener) => listener() };
    return (${clickBody.replace("button.addEventListener('click', ", 'target.addEventListener(\'click\', ')}
    })); }`, context);
  return { context, nodes: node, requests, misses, sources,
    lean: body => { assert.ok(leanRelease, 'the entry hydrate read /api/state?view=lean'); leanRelease(body); },
    async tab(tab) {
      activeTab = tab;
      await click({ dataset: { tab }, classList: { add() {} } });
    },
    counts() {
      // renderInventoryList shows inventoryItems filtered by item.category; #inventoryTotal shows their count.
      const { inventoryItems } = context.inspect();
      return { ...Object.fromEntries(CATEGORIES.map(c => [c, inventoryItems.filter(item => item.category === c).length])),
        total: node('#inventoryTotal').textContent };
    } };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
function rig(initial = [], { answerSub = true } = {}) {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  transport.up();
  let reads = 0;
  const broker = new StateSseBroker({ relay, itemFacts, heartbeatMs: 600_000, changeCheckMs: 600_000,
    loadState: async () => { reads++; throw Error('no state body reads'); } });
  broker.applySettings({ delta: true });
  // Native answers a SUB with a full (bag header d:[]) and the bag detail as deltas r=SUB (g211-notify-fixtures FakeHub);
  // a later bag change is a delta to the owner.
  let seq = 0;
  const bag = new Map(initial.map(row => [row.slot.i, row]));
  const pushBag = (rows, isFull = false) => {
    for (const row of rows) bag.set(row.slot.i, row);
    if (isFull) transport.emit({ v: 1, t: 'full', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, r: 'SUB',
      f: { phase: 'AUTO_FARM', hp: [10, 10], job: 0, map: 'prt_fild07', x: 17, y: 64, inv: { gen: GEN, n: bag.size, d: [] } } });
    transport.emit({ v: 1, t: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, u: 'imm', r: 'SUB',
      f: { inv: { gen: GEN, d: rows.map(row => row.slot) } } });
  };
  const subscribe = transport.subscribe.bind(transport);
  const answer = () => pushBag([...bag.values()], true);
  transport.subscribe = (id, token) => { subscribe(id, token); if (answerSub && id === CID) queueMicrotask(answer); };
  return { relay, broker, pushBag, answer, reads: () => reads };
}

const leanBody = (bag = BAG) => ({ character: { charId: CID }, derived: {}, world: WORLD, onboarding: { step: 'fixture-onboarding' },
  inventory: serverContext.serverAgentInventoryItems({ inventory: bag.map(row => ({ inventoryIndex: row.slot.i,
    itemId: row.slot.id, amount: row.slot.n, equipMask: row.slot.eq ?? 0, identified: true, refine: 0, cardIds: [],
    inventoryGeneration: GEN })) }, 0) });
const stateReads = (browser, view = '') => browser.requests.filter(url => url.startsWith(`/api/state${view}`)).length;
// Entry as the page runs it; Native answers the stream's SUB with a full and the bag detail before the hydrate read answers.
async function enterGame({ bag = BAG, ...options } = {}) {
  const { broker, pushBag, answer, reads } = rig(bag, options);
  const browser = page(broker);
  const entering = browser.context.enter();
  await flush(); await flush(); await flush();
  assert.equal(browser.sources.length, 1, 'entry opened one state stream');
  const finish = async () => {
    if (stateReads(browser, '?view=lean')) browser.lean(leanBody(bag));
    await entering;
  };
  return { broker, pushBag, answer, reads, browser, finish, close: () => { for (const v of [...broker.viewers]) broker.close(v); } };
}

test('entry: the pushed full and bag deltas alone draw all four categories', async () => {
  const { browser, finish, close } = await enterGame();
  assert.equal(browser.context.inspect().inventoryLoading, false);
  assert.deepEqual(browser.counts(), { ...expected(BAG), total: `背包 ${BAG.length}／100` });
  await finish();
  close();
});

test('entry: inventoryLoading does not hold back the one entry hydrate; the world lamp has its entry source', async () => {
  const { browser, finish, close } = await enterGame();
  // World health is Dashboard state Native never pushes: it comes from the entry read (I-07), the lamp leaves 連線確認中.
  assert.equal(browser.nodes('#worldLamp').textContent, '世界伺服器正常');
  // The deferred domains (quest, inventory, equipment, worldMap, history, social, journal) get their one read.
  assert.equal(stateReads(browser, '?view=lean'), 1, 'one entry hydrate read');
  await finish();
  assert.equal(browser.context.inspect().lastState.onboarding?.step, 'fixture-onboarding', 'the hydrate body reached the screen');
  assert.deepEqual(browser.counts(), { ...expected(BAG), total: `背包 ${BAG.length}／100` });
  assert.equal(stateReads(browser), 2, 'entry + one hydrate read');
  close();
});

test('an item first seen on the push and five inventory tab clicks keep the categories with no /api/state read', async () => {
  const { browser, pushBag, reads, finish, close } = await enterGame();
  await finish();
  pushBag([LATE]); // never in an /api/state body
  await flush();
  const all = [...BAG, LATE];
  assert.deepEqual(browser.counts(), { ...expected(all), total: `背包 ${all.length}／100` });
  const before = stateReads(browser);
  for (let i = 1; i <= 5; i++) {
    await browser.tab('hunt');
    await browser.tab('inventory');
    await flush(); await flush();
    assert.equal(browser.context.inspect().inventoryLoading, false, `tab click ${i} loaded`);
    assert.deepEqual(browser.counts(), { ...expected(all), total: `背包 ${all.length}／100` }, `tab click ${i}`);
  }
  assert.equal(stateReads(browser), before, 'tab clicks read no /api/state');
  assert.equal(browser.sources.length, 1, 'a tab switch does not reopen the stream (connection rule 1)');
  assert.equal(reads(), 0, 'the broker served the bag from the relay mirror');
  close();
});

test('the hydrate answering before the full shows no bag from the DB body; only the Native full shows it', async () => {
  const { browser, answer, finish, close } = await enterGame({ answerSub: false });
  await finish(); // the entry hydrate body (with its inventory rows) is applied while the full is still awaited
  assert.equal(browser.context.inspect().lastState.onboarding?.step, 'fixture-onboarding');
  assert.equal(browser.context.inspect().inventoryLoading, true);
  assert.deepEqual(browser.counts(), { consumable: 0, equipment: 0, etc: 0, card: 0, total: '背包讀取中' });
  answer();
  await flush();
  assert.equal(browser.context.inspect().inventoryLoading, false);
  assert.deepEqual(browser.counts(), { ...expected(BAG), total: `背包 ${BAG.length}／100` });
  close();
});

test('an entry hydrate asked while a non-entry whole read is in flight still sends its one lean read (re-entry from another tab)', async () => {
  const browser = page(rig(BAG).broker); // no entry run yet: inventoryLoading is true, nothing in flight
  // restartStatePolling's full refresh is held back by inventoryLoading and settles one microtask later; the entry hydrate comes in between.
  const held = browser.context.refresh({ full: true });
  const entry = browser.context.refresh({ full: false, entry: true });
  await flush();
  assert.equal(stateReads(browser, '?view=lean'), 1, 'the entry hydrate was not swallowed by the in-flight refresh');
  browser.lean(leanBody());
  await Promise.all([held, entry]);
  assert.equal(stateReads(browser), 1, 'only the one entry hydrate read');
});

test('the broker looks an item up once per asset index version, not once per viewer and frame (bounded cache)', () => {
  let version = 'v1', calls = 0;
  const counted = id => { calls++; return { category: 'etc', name: `n${id}` }; };
  const broker = new StateSseBroker({ relay: null, itemFacts: counted, itemFactsVersion: () => version, heartbeatMs: 600_000, changeCheckMs: 600_000 });
  const frame = { inv: { gen: 1, d: [{ i: 0, id: 501, n: 1 }, { i: 1, id: 501, n: 2 }, { i: 2, id: 909, n: 1 }] } };
  const send = (viewer, f) => { const text = broker.facts.frames(viewer, f); broker.facts.commit(viewer); return text; };
  for (let viewer = 0; viewer < 50; viewer++) send({}, frame); // 50 viewers, one full each
  assert.equal(calls, 2, 'two distinct item ids looked up once in total');
  assert.match(send({}, frame), /"name":"n501"/, 'the cached facts still reach the connection');
  version = 'v2'; // reloadRoAssetIndexes changed the index files
  send({}, frame);
  assert.equal(calls, 4, 'a new asset index version looks the ids up again');
  const viewer = {};
  for (let id = 1; id <= 5000; id++) send(viewer, { inv: { d: [{ i: 0, id }] } });
  assert.ok(viewer.factsSent.size <= 4096, 'the ids remembered per connection are capped too');
  assert.ok(broker.facts.size() <= 4096, 'the cache never grows past its cap');
});

test('pushed slot facts are the /api/state item rule (serverAgentInventoryItems) for every bag row', () => {
  assert.ok(itemFacts, 'dashboard.mjs passes itemFacts to the stream broker');
  const rows = serverContext.serverAgentInventoryItems({ inventory: [...BAG, LATE].map(row => ({ inventoryIndex: row.slot.i,
    itemId: row.slot.id, amount: row.slot.n, equipMask: row.slot.eq ?? 0, identified: true, refine: 0, cardIds: [],
    inventoryGeneration: GEN })) }, 0);
  for (const row of rows) {
    const facts = JSON.parse(JSON.stringify(itemFacts(row.itemId)));
    for (const key of ['category', 'name', 'aegisName', 'slotCount', 'equipLocations'])
      assert.deepEqual(facts[key], JSON.parse(JSON.stringify(row[key])), `${row.itemId} ${key}`);
    assert.equal(Number(facts.equipTarget ?? row.equipMask), row.equipTarget, `${row.itemId} equipTarget`);
  }
  for (const row of [...BAG, LATE]) assert.equal(itemFacts(row.slot.id).category, row.category, `${row.slot.id} class`);
});

// #256: a full over the socket's 16 KB high-water mark was re-sent forever. The 200-slot bag (the Native maximum) of gear and
// consumables reaches the screen complete: index-only full and deltas, item facts as itemfacts events, nothing over 16 KB.
test('a 200-slot bag draws every category on the screen at entry and after five inventory tab clicks', async () => {
  const equipment = JSON.parse(read('docs/ro-asset-index/equipment.json')).entries.map(e => Number(e.itemId)).filter(Number.isFinite);
  const others = [501, 909, 4006, 4001, 23484, 1201, 2301];
  const big = Array.from({ length: 200 }, (_, i) => ({ slot: { i, id: i % 4 === 3 ? others[i % others.length] : equipment[(i * 7) % equipment.length], n: 1 + (i % 5) } }));
  const expectedRows = serverContext.serverAgentInventoryItems({ inventory: big.map(row => ({ inventoryIndex: row.slot.i, itemId: row.slot.id,
    amount: row.slot.n, equipMask: 0, identified: true, refine: 0, cardIds: [], inventoryGeneration: GEN })) }, 0);
  const want = { ...expected(expectedRows), total: '背包 100／100' }; // every row is drawn; the count stops at the bag's size
  const { browser, finish, close } = await enterGame({ bag: big });
  await finish();
  assert.deepEqual(browser.counts(), want);
  for (let i = 1; i <= 5; i++) {
    await browser.tab('hunt');
    await browser.tab('inventory');
    await flush(); await flush();
    assert.deepEqual(browser.counts(), want, `tab click ${i}`);
  }
  assert.equal(stateReads(browser, '?view=lean'), 1, 'the one entry hydrate only');
  close();
});
