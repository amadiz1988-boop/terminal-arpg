// Source/component regression only: real projection, controller, surface and mount/activate; no Native or Browser claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parsePools, cardSynthesisSnapshot} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {cardSynthesisSurface} from '../ops/ro-stack/dashboard/card-synthesis-ui.mjs';
import {openSurface, closeSurface} from '../ops/ro-stack/dashboard/krm-frozen-shared.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const source = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8');
const catalog = parsePools(JSON.parse(source('card-synthesis-pools.json')));
const card = catalog.pools.NORMAL.cards[0], other = catalog.pools.NORMAL.cards[1];
const commandId = '11111111-2222-4333-8444-555555555555';
const item = (index, amount, itemId = card, generation = 100) => ({inventoryIndex: index, itemId, amount, equipMask: 0,
  inventoryGeneration: generation, itemIdentity: {itemId, bound: 0, expireTime: 0, equip: 0}});
function snapshot({charId = 9, accountId = 3, gen = 100, rev = 40, inventory = [item(0, 10)]} = {}) {
  return cardSynthesisSnapshot({charId, accountId, catalog, maxAgeMs: 5000,
    state: {charId, accountId, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: rev},
    live: {resident: true, accountId, ageMs: 100, zeny: 0, revision: rev, map: 'g8l_hub'},
    model: {character: {revision: rev, inventoryGeneration: gen}, inventory: inventory.map(i => ({...i, inventoryGeneration: gen}))}});
}
function harness(initial = snapshot()) {
  let answer = initial, reason = 'CARD_SYNTHESIS_INPUT_DELETE_FAILED';
  const requests = [], saved = new Map();
  const controller = new CardSynthesisController({results: null, storage: {getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v), removeItem: k => saved.delete(k)},
    request: async (path, options) => { requests.push({path, options}); return path === '/api/card_synthesis' ? answer :
      {command: {commandId, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: reason, resultingRevision: 41}}; }});
  controller.snapshot = initial;
  const reject = async () => {
    controller.pending = {commandId, charId: controller.snapshot.charId, accountId: controller.snapshot.accountId,
      inventoryGeneration: controller.snapshot.inventoryGeneration, inputs: [{inventoryIndex: 0, itemId: card, quantity: 5}]};
    await controller.checkResult();
  };
  return {controller, requests, saved, reject, setAnswer: s => {answer = s;}, setReason: s => {reason = s;}};
}
class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.className = ''; this.style = {setProperty() {}};
    this.classList = {contains: c => this.className.split(' ').includes(c),
      add: (...cs) => {this.className = [...new Set([...this.className.split(' '), ...cs])].join(' ');},
      remove: (...cs) => {this.className = this.className.split(' ').filter(c => !cs.includes(c)).join(' ');},
      toggle: (c, on = !this.classList.contains(c)) => {if (on) this.classList.add(c); else this.classList.remove(c);}};
  }
  get isConnected() {return this.tag === 'document' || Boolean(this.parent?.isConnected);}
  setAttribute(k,v) {this.attributes[k] = v;}
  removeAttribute(k) {delete this.attributes[k];}
  addEventListener(k,fn) {this.listeners[k] = fn;}
  removeEventListener(k) {delete this.listeners[k];}
  prepend(...nodes) {for (const n of nodes) n.parent = this; this.children.unshift(...nodes);}
  append(...nodes) {for (const n of nodes) {n.parent = this; this.children.push(n);}}
  replaceChildren(...nodes) {for (const n of this.children) n.parent = null; this.children = []; this.append(...nodes);}
  remove() {if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); this.parent = null;}
  querySelector(s) {return this.querySelectorAll(s)[0] ?? null;}
  querySelectorAll(s) {const out = []; for (const n of this.children) {if (s.split(',').some(x => x.startsWith('.') ? n.classList.contains(x.slice(1)) : n.tag === x)) out.push(n); out.push(...n.querySelectorAll(s));} return out;}
  get firstChild() {return this.children[0];}
  getContext() {return null;}
  getBoundingClientRect() {return {width: 84, height: 112};}
  animate() {return {finished: new Promise(() => {}), cancel() {}, pause() {}, play() {}};}
  play() {return Promise.resolve();}
  pause() {} load() {} focus() {} scrollIntoView() {}
}
async function dom(fn) {
  const keys = ['document','window','Audio','requestAnimationFrame','cancelAnimationFrame','MutationObserver'];
  const prior = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const document = new Element('document'); document.createElement = tag => new Element(tag); document.addEventListener = document.removeEventListener = () => {};
  globalThis.document = document;
  globalThis.window = {requestIdleCallback() {}, addEventListener() {}, removeEventListener() {}};
  globalThis.Audio = Element; globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
  globalThis.MutationObserver = class {observe() {} disconnect() {}};
  try {await fn(document);} finally {closeSurface(); for (const [k,d] of prior) {if (d) Object.defineProperty(globalThis,k,d); else delete globalThis[k];}}
}

test('F1 identity-poor compact projection cannot replace service authority or invent identities', () => {
  const h = harness(), c = h.controller, root = {setTimeout, clearTimeout};
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: root});
  // Global state never had the synthesis-only identity; this is the real compact converter.
  const previous = {character: {charId: 9}, inventoryGeneration: 100,
    inventory: [{inventoryIndex: 0, itemId: card, amount: 10, equipMask: 0, inventoryGeneration: 100}]};
  const pushed = root.StateDelta.project({inv: {gen: 101, d: [{i: 0, id: card, n: 5, eq: 0}, {i: 1, id: other, n: 5, eq: 0}]}}, 9, previous);
  assert.equal(pushed.inventory[0].itemIdentity, undefined);
  c.applyInventory(pushed);
  assert.equal(c.snapshot.holdings.find(i => i.inventoryIndex === 0)?.synthesisEligible, true, 'known unchanged slot identity must not disappear');
  assert.equal(c.snapshot.holdings.find(i => i.inventoryIndex === 0)?.amount, 10, 'insufficient projection cannot become a second identity authority');
  assert.equal(c.snapshot.holdings.some(i => i.inventoryIndex === 1), false, 'new unknown identity must not be manufactured');
  assert.equal(c.snapshot.inventoryGeneration, 100);
  assert.equal(c.inventoryBlocked, true, 'old materials cannot transact until full authority is checked');
  assert.equal(h.requests.length, 0, 'projection must not fetch');
});

test('F1 inherited slot identity is not authority for a later compact generation', () => {
  const h = harness(), root = {setTimeout, clearTimeout};
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: root});
  const previous = {character: {charId: 9}, inventoryGeneration: 100, inventory: [item(0, 10), item(1, 5, other)]};
  const pushed = root.StateDelta.project({inv: {gen: 101, d: [{i: 0, id: card, n: 5, eq: 0}]}}, 9, previous);
  assert.ok(pushed.inventory.every(i => i.itemIdentity === undefined), 'compact cannot re-certify either changed or untouched old identities');
  assert.equal(h.controller.applyInventory(pushed), false);
  assert.equal(h.controller.inventoryBlocked, true);
  assert.equal(h.controller.snapshot.inventoryGeneration, 100);
  assert.equal(h.requests.length, 0);
});

test('F2 real registered mount/preview/activate isolates actor locks and retains same-actor lock', async () => dom(async document => {
  for (const changed of ['charId', 'accountId']) {
    const h = harness(), c = h.controller; let binding;
    class Controller {constructor(options) {c.update = options.update; return c;}}
    const text = source('card-synthesis-ui.mjs');
    const mount = text.slice(text.indexOf('export function mountCardSynthesis()'), text.indexOf("if (typeof document"))
      .replace('export function', 'function');
    runInNewContext(mount + '\nmountCardSynthesis();', {CardSynthesisController: Controller, registerServiceEntry: (kind,b) => {assert.equal(kind,'CARD_SYNTHESIS'); binding=b;},
      cardSynthesisSurface, openSurface, closeSurface});
    const host = new Element(); host.className = 'service-entry-host'; document.append(host);
    const open = async s => {const activate = binding.mount({host, snapshot: null, pending: true, isCurrent: () => true}); activate(s); await new Promise(r => setImmediate(r));};
    await open(snapshot()); await h.reject(); assert.equal(c.inventoryBlocked, true);
    assert.match(host.querySelector('.card-synthesis-notice').textContent, /點此核對材料/, 'rejected lock explains its manual closer');
    binding.close(); await open(snapshot()); assert.equal(c.inventoryBlocked, true, 'same actor reopening is not settlement');
    binding.close(); const next = snapshot({[changed]: changed === 'charId' ? 10 : 4, gen: 1}); h.setAnswer(next);
    await open(next);
    assert.equal(c.inventoryBlocked, false, 'new actor cannot inherit lock even after preview overwrites snapshot');
    const scene = host.querySelector('.card-synthesis-scene');
    assert.ok(scene.querySelector('.card-synthesis-pools').children.every(b => !b.disabled));
    scene.querySelector('.card-synthesis-autofill').listeners.click();
    assert.equal(scene.querySelector('.card-synthesis-submit').disabled, false);
    await h.reject(); assert.equal(c.inventoryBlocked, true, 'second actor has its own rejection fence');
    binding.close(); h.setAnswer(snapshot()); await open(snapshot());
    assert.equal(c.inventoryBlocked, true, 'A to B to A must retain A terminal fence despite B also rejecting');
    assert.ok(host.querySelector('.card-synthesis-scene').querySelector('.card-synthesis-pools').children.every(b => b.disabled));
    h.setAnswer(snapshot({rev: 41})); await c.checkInventory();
    assert.equal(c.inventoryBlocked, false, 'only A complete post-terminal authority settles A');
    binding.close(); h.setAnswer(next); await open(next);
    assert.equal(c.inventoryBlocked, true, 'settling A must not clear B fence');
    h.setAnswer({...next, revision: 41}); await c.checkInventory();
    assert.equal(c.inventoryBlocked, false);
    binding.close();
  }
}));

test('F2 unresolved actor fences are bounded and overflow fails closed without eviction', async () => {
  const h = harness(), c = h.controller;
  for (let charId = 1; charId <= 65; charId++) {
    c.snapshot = snapshot({charId}); await h.reject();
  }
  assert.equal(c.inventoryLocks.length, 64, 'bounded actor fences');
  assert.equal(c.inventoryBlocked, true, 'overflow cannot silently forget an unresolved actor');
  c.snapshot = snapshot({charId: 1});
  assert.equal(c.inventoryBlocked, true, 'oldest fence is never evicted');
});

test('F3 same-generation authoritative manual check settles known unchanged rejection only', async () => {
  const h = harness(), c = h.controller;
  await h.reject(); assert.equal(c.inventoryBlocked, true); assert.equal(c.pending, null);
  const stale = snapshot({gen: 99}); h.setAnswer(stale); await c.checkInventory();
  assert.equal(c.inventoryBlocked, true, 'stale authority never settles');
  const malformed = {...snapshot({rev: 41}), consistent: false}; h.setAnswer(malformed); await c.checkInventory();
  assert.equal(c.inventoryBlocked, true, 'inconsistent data never settles');
  h.setAnswer(snapshot()); await c.checkInventory();
  assert.equal(c.inventoryBlocked, true, 'consistent but pre-terminal revision cannot settle');
  h.setAnswer({...snapshot({rev: 41}), expiresInMs: 0}); await c.checkInventory();
  assert.equal(c.inventoryBlocked, true, 'expired authority cannot settle');
  h.setAnswer(snapshot({rev: 41})); await c.checkInventory();
  assert.equal(c.inventoryBlocked, false, 'same generation fresh full authority proves no changes');
  assert.equal(c.snapshot.holdings[0].amount, 10);
  assert.equal(h.requests.filter(r => r.options?.method === 'POST').length, 0);
  assert.equal(h.requests.filter(r => r.path === '/api/card_synthesis').length, 5, 'only user checks read');
  const partial = harness(); await partial.reject();
  partial.setAnswer(snapshot({gen: 101, rev: 41, inventory: [item(0, 5)]})); await partial.controller.checkInventory();
  assert.equal(partial.controller.inventoryBlocked, false); assert.equal(partial.controller.snapshot.holdings[0].amount, 5, 'no refund');
});

test('F3 submit cannot reuse a valid old snapshot after invalid fresh authority', async () => {
  for (const answer of [
    {...snapshot(), consistent: false}, {...snapshot(), expiresInMs: 0}, snapshot({gen: 99}),
    {...snapshot({accountId: 4}), consistent: false}, {...snapshot({charId: 10}), consistent: false}
  ]) {
    const h = harness(), c = h.controller;
    assert.equal(c.select('NORMAL', [{inventoryIndex: 0, itemId: card, quantity: 5}], c.snapshot.services[0]), true);
    h.setAnswer(answer); await c.submit();
    assert.equal(h.requests.filter(r => r.options?.method === 'POST').length, 0, 'invalid fresh authority cannot authorize a POST');
    assert.equal(c.state, 'REJECTED');
    assert.equal(c.detail, 'CARD_SYNTHESIS_SELECTION_STALE');
    assert.equal(c.pending, null);
  }
});

test('R1 preflight compact push keeps unresolved materials fenced before pending or POST', async () => dom(async () => {
  const h = harness(), c = h.controller, scene = cardSynthesisSurface(c), root = {setTimeout, clearTimeout};
  c.update = (state, s, detail) => scene.render(state, s, detail);
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: root});
  try {
    let resolveRead;
    h.setAnswer(new Promise(resolve => {resolveRead = resolve;}));
    assert.equal(c.select('NORMAL', [{inventoryIndex: 0, itemId: card, quantity: 5}], c.snapshot.services[0]), true);
    const submitting = c.submit();
    assert.equal(c.state, 'VALIDATING'); assert.equal(h.requests.length, 1, 'preflight GET is in flight');
    const pushed = root.StateDelta.project({inv: {gen: 101, d: [{i: 0, id: card, n: 5, eq: 0}]}}, 9,
      {character: {charId: 9}, inventoryGeneration: 100, inventory: [item(0, 10)]});
    assert.equal(c.applyInventory(pushed), false);
    assert.equal(c.selection, null); assert.equal(c.inventoryBlocked, true);
    resolveRead(snapshot());
    await submitting;
    assert.equal(h.requests.filter(r => r.options?.method === 'POST').length, 0, 'unsettled compact fence must prevent POST');
    assert.equal(c.pending, null, 'invalidated intent must never become pending');
    assert.equal(h.saved.size, 0, 'no pending intent may be persisted');
    assert.equal(c.inventoryBlocked, true); assert.equal(c.busy, false);
    assert.match(scene.querySelector('.card-synthesis-notice').textContent, /點此核對材料/);
    assert.equal(await c.submit(), false);
    assert.equal(h.requests.length, 1, 'no automatic re-read or resend while fenced');
    h.setAnswer(snapshot({gen: 101, rev: 41})); await c.checkInventory();
    assert.equal(c.inventoryBlocked, false, 'only complete cross-fence authority settles');
    assert.equal(await c.submit(), false, 'manual settlement cannot revive the cleared selection');
    assert.equal(h.requests.length, 2, 'one explicit manual check, no automatic submission');
  } finally {scene.dispose();}
}));

test('R1 preflight rechecks selection validity even when fresh authority and payload are unchanged', async () => {
  const h = harness(), c = h.controller; let resolveRead;
  h.setAnswer(new Promise(resolve => {resolveRead = resolve;}));
  c.select('NORMAL', [{inventoryIndex: 0, itemId: card, quantity: 5}], c.snapshot.services[0]);
  const submitting = c.submit();
  c.selection = null;
  resolveRead(snapshot()); await submitting;
  assert.equal(h.requests.filter(r => r.options?.method === 'POST').length, 0, 'captured intent is not a live selection');
  assert.equal(c.pending, null); assert.equal(h.saved.size, 0);
  assert.equal(c.detail, 'CARD_SYNTHESIS_SELECTION_STALE');
});

test('R2 ordinary material check clears the obsolete notice for IDLE and READY surfaces', async () => dom(async () => {
  for (const state of ['IDLE', 'READY']) {
    const h = harness(), c = h.controller;
    if (state === 'READY') c.select('NORMAL', [{inventoryIndex: 0, itemId: card, quantity: 5}], c.snapshot.services[0]);
    const scene = cardSynthesisSurface(c); c.update = (s, snapshot, d) => scene.render(s, snapshot, d);
    try {
      c.applyInventory({character: {charId: 9}, inventoryGeneration: 101,
        inventory: [{inventoryIndex: 0, itemId: card, amount: 5, equipMask: 0, inventoryGeneration: 101}]});
      const notice = scene.querySelector('.card-synthesis-notice');
      assert.equal(notice.textContent, '背包資料已變動，請點此核對材料。');
      h.setAnswer(snapshot({gen: 101, rev: 41})); await c.checkInventory();
      assert.equal(c.inventoryBlocked, false);
      assert.equal(notice.textContent, '', state + ' must close the obsolete check notice');
      assert.equal(notice.hidden, true);
      assert.equal(scene.querySelector('.card-synthesis-autofill').disabled, false);
      assert.equal(h.requests.length, 1, 'only the explicit check reads');
    } finally {scene.dispose();}
  }
}));

test('R2 material settlement preserves terminal rejection and closed-result messages', async () => dom(async () => {
  for (const state of ['REJECTED', 'CLOSED']) {
    const h = harness(), c = h.controller, scene = cardSynthesisSurface(c);
    c.update = (s, snapshot, d) => scene.render(s, snapshot, d);
    try {
      await h.reject();
      if (state === 'CLOSED') c.emit('CLOSED', '結果未定（已結案）');
      const notice = scene.querySelector('.card-synthesis-notice');
      const terminal = notice.textContent.replace(' 背包資料待確認，請點此核對材料。', '');
      assert.match(notice.textContent, /點此核對材料/);
      h.setAnswer(snapshot({rev: 41})); await c.checkInventory();
      assert.equal(c.inventoryBlocked, false);
      assert.equal(notice.textContent, terminal, 'remove only the fence hint, never the terminal outcome');
      assert.equal(notice.hidden, false);
    } finally {scene.dispose();}
  }
}));

test('F4 real rejected-result controller to surface uses shared safe Chinese messages', async () => dom(async () => {
  const h = harness(), c = h.controller, scene = cardSynthesisSurface(c);
  c.update = (s,snapshot,d) => scene.render(s,snapshot,d);
  try {
    for (const reason of ['CARD_SYNTHESIS_CATALOG_INVALID','CARD_SYNTHESIS_CATALOG_UNAVAILABLE','CARD_SYNTHESIS_DUPLICATE_SLOT',
      'CARD_SYNTHESIS_INPUT_EQUIPPED','CARD_SYNTHESIS_POOL_INVALID','CARD_SYNTHESIS_SCHEMA_UNAVAILABLE','CARD_SYNTHESIS_SERVICE_INVALID',
      'CARD_SYNTHESIS_SELECTION_STALE','CARD_SYNTHESIS_IDENTITY_UNAVAILABLE','CARD_SYNTHESIS_INPUT_INELIGIBLE',
      'INVENTORY_GENERATION_UNAVAILABLE','UNKNOWN_NATIVE_REASON','toString','__proto__']) {
      h.setReason(reason); await h.reject();
      const text = scene.querySelector('.card-synthesis-notice').textContent;
      const local = {CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇', CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可合成', CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料'};
      assert.ok(text.includes(Object.hasOwn(local, reason) ? local[reason] : serviceEntryMessage(reason)), `${reason} must use specific shared consumer text`);
      assert.doesNotMatch(text, /[A-Za-z_]/, 'no raw English reason reaches player');
    }
  } finally {scene.dispose();}
}));
