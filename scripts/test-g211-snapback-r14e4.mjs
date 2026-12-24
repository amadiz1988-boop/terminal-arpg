// Offline Web regression: actual stream listeners, delta client, bag renderer and item handler.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const app = process.env.G211_APP_REF
  ? execFileSync('git', ['show', `${process.env.G211_APP_REF}:ops/ro-stack/dashboard/app.js`], {encoding: 'utf8', windowsHide: true})
  : playerPageSource();
const delta = readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
const deltaView = readFileSync(new URL('../ops/ro-stack/dashboard/state-delta-view.js', import.meta.url), 'utf8');
const slice = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, from);
  return app.slice(start, end);
};
function element(tagName = 'DIV') {
  const classes = new Set();
  return {tagName, dataset: {}, attrs: {}, children: [], textContent: '', inert: false, style: {setProperty() {}},
    classList: {add: (...xs) => xs.forEach(x => classes.add(x)), remove: (...xs) => xs.forEach(x => classes.delete(x)),
      contains: x => classes.has(x), toggle: (x, on) => on ? classes.add(x) : classes.delete(x)},
    setAttribute(k, v) {this.attrs[k] = v;}, removeAttribute(k) {delete this.attrs[k];},
    replaceChildren(...xs) {this.children = xs;}, append(...xs) {this.children.push(...xs);},
    focus() {}, contains(x) {return x === this;}, addEventListener() {},
  };
}
function fixture() {
  const nodes = new Map(), $ = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const streams = [], timers = [], reads = [], handlers = {}, slot = element(), requests = [];
  const c = vm.createContext({console, Date, performance, URL, encodeURIComponent, $,
    document: {hidden: false, visibilityState: 'visible', body: {children: []},
      addEventListener: (type, fn) => (handlers[type] ??= []).push(fn), createElement: element,
      querySelectorAll: () => [slot]},
    window: {}, location: {assign() {}}, authenticated: true, webViewerId: 'bag-fixture',
    ObservationInterest: {NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE'}, currentWebInterest: () => 'INVENTORY_PAGE',
    policyForInterest: () => ({statePollMs: 5000}),
    setTimeout: (fn, ms) => {timers.push({fn, ms, live: true}); return timers.length;},
    clearTimeout: id => {if (timers[id - 1]) timers[id - 1].live = false;},
    setInterval: fn => {c.watchdog = fn; return 1;}, clearInterval() {},
    EventSource: class {constructor(url) {this.url = url; this.listeners = {}; this.readyState = 1; streams.push(this);}
      addEventListener(type, fn) {this.listeners[type] = fn;} close() {this.readyState = 2;}},
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamHeartbeatMs: 15000,
    streamWatchdog: null, connectionLock: null, afkLabelHold: null, inventoryLoading: true,
    inventoryItems: [], inventoryCategory: 'consumable', optimisticItemActions: new Map(),
    pendingItemCommands: new Set(), inventoryItemClickTimer: null,
    selectedCardBinId: null, selectedCardItemKey: null, selectedCardInventoryIndex: null,
    lastState: {character: {charId: 7}, inventory: [], equipment: [], derived: {}},
    closeCardArtPreview() {}, closeCardMergeDialog() {},
    attachCardArtPreviewData() {}, attachItemDetailData() {}, createItemIcon: () => element('IMG'),
    selectedCardIdentity: () => ({}), inventoryMatchesIdentity: () => false,
    equipmentTooltip: () => '', itemEquipmentEntry: x => x,
    bagRows: category => c.inventoryItems.filter(item => item.category === category), renderGearBag: () => c.renderInventoryList($('#equipmentInventoryList'), 'equipment'), gearMarks: () => [],
    bindItemName: (node, item, text) => { node.textContent = text(item.name); },
    setEquipment: (character, items) => {c.shownEquipment = items;},
    api: async (url, options) => {reads.push(url); if (options?.method === 'POST') requests.push(url); return {};},
    settlePushedStateWaiters() {},
    nodeInventoryIdentity: () => assert.fail('item handler crossed the loading gate'),
  });
  vm.runInContext(delta, c);
  vm.runInContext(deltaView, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'bag-token');
  // Load the actual renderer and loading transition when present, so the same tests run on the parent.
  vm.runInContext(slice('function renderInventoryList(', 'function taskInProgress('), c);
  c.applyPushed = body => {
    if (c.failApply) return false;
    c.lastState = {...c.lastState, ...body, character: {...c.lastState.character, ...body.character},
      derived: {...c.lastState.derived, ...body.derived}};
    c.setInventory(c.lastState.inventory);
    return true;
  };
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice('let pushApplyFailed = false;', 'function reopenStateStream('), c);
  vm.runInContext(slice('function reopenStateStream(', '// Opt-in per-hop trace'), c);
  vm.runInContext(slice('function openStateStream(', 'function setCharacterHeader'), c);
  // Exercise the real read admission, without the unrelated world render dependencies.
  vm.runInContext(slice('async function refreshOnce(', '// Applies one state body'), c);
  c.applyStateBody = body => c.applyPushed(body);
  vm.runInContext(app.slice(app.indexOf("document.addEventListener('dblclick', async (event) =>")), c);
  vm.runInContext('openStateStream()', c);
  const fire = (type, data) => streams.at(-1).listeners[type]?.({data: JSON.stringify(data), lastEventId: ''});
  const full = (seq, items = [], extra = {}) => fire('full', {cid: 7, epoch: 'e1', seq,
    f: {inv: {gen: seq, d: items}}, ...extra});
  const names = () => $('#inventoryList').children.map(x => [x.textContent, ...x.children.map(y => y.children?.[0]?.textContent ?? y.textContent)].join(' ')).join(' ');
  const reconnect = () => {streams.at(-1).onerror(); timers.filter(t => t.live && t.ms < 30000).at(-1).fn();};
  return {c, $, nodes, streams, timers, reads, requests, handlers, slot, fire, full, names, reconnect};
}
const oldItem = {i: 1, id: 501, n: 2, category: 'consumable', name: 'OLD_POTION', usable: true};
const newItem = {...oldItem, id: 502, name: 'NEW_POTION'};

test('r14e4: initial connect shows loading, busy and disabled bag until Native full with inventory', () => {
  const h = fixture();
  assert.match(h.names(), /背包載入中/);
  assert.equal(h.$('#inventoryList').attrs['aria-busy'], 'true');
  assert.equal(h.$('#inventoryList').inert, true);
  assert.equal(h.$('#cardArtPreviewAction').disabled, true);
  h.full(1, [newItem]);
  assert.match(h.names(), /NEW_POTION/);
  assert.equal(h.$('#inventoryList').attrs['aria-busy'], 'false');
  assert.equal(h.$('#inventoryList').inert, false);
  assert.equal(h.$('#cardArtPreviewAction').disabled, false);
});

test('r14e4: disconnect/reconnect hides old bag and blocks late renders, patches and non-bag full', () => {
  const h = fixture(); h.full(1, [oldItem]); assert.match(h.names(), /OLD_POTION/);
  h.reconnect();
  assert.match(h.names(), /背包載入中/);
  assert.doesNotMatch(h.names(), /OLD_POTION/);
  assert.match(h.streams.at(-1).url, /[?&]full=1/);
  h.c.setInventory([oldItem]); // a read or optimistic rollback already in flight
  h.c.renderInventory();
  h.fire('patch', {cid: 7, s: {inventory: [oldItem]}});
  h.fire('heartbeat', {epoch: 'e1', seq: 1});
  h.fire('full', {cid: 7, epoch: 'e1', seq: 2, f: {hp: [2, 3]}});
  assert.match(h.names(), /背包載入中/);
  assert.doesNotMatch(h.names(), /OLD_POTION/);
  assert.equal(h.$('#cardArtPreviewAction').disabled, true);
  h.full(3, [newItem]);
  assert.match(h.names(), /NEW_POTION/); assert.doesNotMatch(h.names(), /OLD_POTION/);
  assert.equal(h.$('#equipmentInventoryList').inert, false);
});

test('r14e4: item handler rejects use/equip/unequip/card/drop during initial and reconnect wait', async () => {
  const h = fixture();
  const probe = async () => {
    for (const action of ['use', 'equip', 'unequip', 'card', 'drop']) {
      const item = {...element(), dataset: {action}, closest() {return this;}};
      for (const fn of h.handlers.dblclick) await fn({target: item});
    }
    assert.deepEqual(h.requests, []);
    assert.equal(h.$('#cardArtPreviewAction').disabled, true);
    assert.equal(h.slot.inert, true);
    assert.equal(h.slot.attrs['aria-disabled'], 'true');
  };
  await probe(); h.full(1, [oldItem]); h.reconnect(); await probe();
});

test('r14e4: wait issues zero state/bag reads or polls, even after a full missing inventory unlocks the screen', async () => {
  const h = fixture();
  for (const waiting of [false, true]) {
    if (waiting) {h.full(1, [oldItem]); h.reconnect();}
    for (let i = 0; i < 5; i++) {
      await h.c.refreshOnce(true); await h.c.refreshOnce(false);
      h.fire('heartbeat', {epoch: 'e1', seq: 1});
    }
    h.fire('full', {cid: 7, epoch: 'e1', seq: 2, f: {hp: [2, 3]}});
    await h.c.refreshOnce(true); await h.c.refreshOnce(false);
    assert.deepEqual(h.reads, []);
  }
});

test('r14e4: failed, malformed and duplicate full do not enable; empty inventory full enables', () => {
  const h = fixture(); h.full(1, [oldItem]); h.reconnect();
  h.full(0, [oldItem]);
  h.fire('full', {cid: 7, epoch: 'e1', seq: 'bad', f: {inv: {d: [oldItem]}}});
  assert.equal(h.$('#cardArtPreviewAction').disabled, true);
  h.c.failApply = true; h.full(2, [newItem]);
  assert.equal(h.$('#cardArtPreviewAction').disabled, true);
  h.c.failApply = false;
  h.timers.filter(t => t.live && t.ms < 30000).at(-1).fn();
  h.full(3, []);
  assert.equal(h.$('#cardArtPreviewAction').disabled, false);
  assert.match(h.names(), /此分類目前沒有道具/);
  assert.doesNotMatch(h.names(), /OLD_POTION|NEW_POTION|背包載入中/);
});

test('r14e4: direct API callers cannot read the bag or mutate items while waiting; identity-only entry remains available', async () => {
  const fetches = [], c = vm.createContext({inventoryLoading: true, connectionLock: null, lastState: null, gameEntryBootstrap: null, // api() reads the owner of the request (lastState, else the entered character, R2)
    stateStreamSession: {generation: () => 0, isTaken: () => false}, URL, Headers, crypto: globalThis.crypto, performance, clearTimeout,
    location: {href: 'http://fixture.invalid/'},
    fetch: async (url) => {fetches.push(url); return {ok: true, status: 200,
      headers: {get: () => 'application/json'}, text: async () => '{"ok":true}'};},
  });
  runClassicAppInContext(slice('const api = async', 'const characterBaseStatKeys'), c, app);
  for (const url of ['/api/state?view=full', '/api/state?view=lean', '/api/state', '/api/item-action']) {
    await assert.rejects(vm.runInContext(`api(${JSON.stringify(url)})`, c), /背包載入中/);
  }
  assert.deepEqual(fetches, []);
  assert.equal((await vm.runInContext("api('/api/state?view=entry')", c)).ok, true);
  c.inventoryLoading = false;
  assert.equal((await vm.runInContext("api('/api/item-action', {method: 'POST'})", c)).ok, true);
  assert.equal((await vm.runInContext("api('/api/state?view=full')", c)).ok, true);
});

test('r14e4: popup action handler is inert during wait and enabled after inventory full', () => {
  const h = fixture();
  let handler, identityLookups = 0;
  h.$('#cardArtPreviewAction').addEventListener = (type, fn) => {handler = fn;};
  h.c.MouseEvent = class {};
  h.c.cardArtPreviewAnchor = {closest: () => {identityLookups++; return null;}, dispatchEvent() {}};
  vm.runInContext(slice("$('#cardArtPreviewAction')?.addEventListener('click', () => {", "document.addEventListener('dblclick', (event) => {"), h.c);
  handler(); assert.equal(identityLookups, 0);
  h.full(1, [newItem]); handler(); assert.equal(identityLookups, 1);
  h.reconnect(); handler(); assert.equal(identityLookups, 1);
});

test('r14e4: a bag row render failure keeps loading and disabled until a later full renders successfully', () => {
  const h = fixture(), create = h.c.document.createElement;
  h.c.document.createElement = tag => {if (tag === 'b') throw Error('bag row render failed'); return create(tag);};
  h.full(1, [newItem]);
  assert.equal(h.$('#cardArtPreviewAction').disabled, true);
  assert.equal(h.$('#inventoryList').inert, true);
  assert.match(h.names(), /背包載入中/);
  h.c.document.createElement = create;
  // G8L-211 hotfix: the failed render is no stream drop; the next full arrives on the same stream.
  assert.equal(h.streams.length, 1, 'no reconnect');
  assert.equal(h.streams.at(-1).closed ?? false, false);
  h.full(2, [newItem]);
  assert.match(h.names(), /NEW_POTION/);
  assert.equal(h.$('#cardArtPreviewAction').disabled, false);
});
