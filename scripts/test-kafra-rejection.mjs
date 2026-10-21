// G8L-211 m1/m2: exercise the real controller and surface; no Native or gameplay fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as kafra from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {kafraCommandPayload} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {snapshot, commandId} from './kafra-test-data.mjs';

const context = {setTimeout, clearTimeout}; context.globalThis = context;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
function harness() {
  const before = snapshot(), store = new Map(), calls = [];
  const bus = context.StateDelta.createCommandBus();
  const c = new kafra.KafraController({results: bus, newId: () => commandId,
    storage: {getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)},
    request: async (path, options) => {
      calls.push([path, options?.method || 'GET']);
      if (options?.method === 'POST') return {};
      if (path === '/api/kafra') return {charId: 7, accountId: 8, available: false, consistent: false, reason: 'KAFRA_READBACK_STALE'};
      throw new Error(`unexpected read: ${path}`);
    }});
  c.snapshot = before;
  const push = async (status = 'REJECTED', reasonCode = 'STORAGE_SCRIPT_NOT_READY') => {
    bus.deliver({command: {commandId, charId: 7, action: c.pending.action, status, reasonCode}}); await flush();
  };
  return {c, before, store, calls, push};
}

for (const operation of ['DEPOSIT', 'WITHDRAW']) {
  test(`m2 ${operation}: rejected push keeps authoritative rows, ends busy, clears pending, reads/resends nothing`, async () => {
    const h = harness(), original = structuredClone(h.before);
    const submitted = h.c.submit((operation === 'DEPOSIT' ? h.before.inventory : h.before.storage)[1], operation, 1);
    await flush(); await h.push(); await submitted;
    assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false);
    assert.equal(h.c.pending, null); assert.equal(h.store.size, 0);
    assert.deepEqual(h.c.snapshot, original);
    assert.equal(h.c.snapshot, h.before, 'do not replace authority with unavailable readback');
    assert.deepEqual(h.calls.map(([, method]) => method), ['POST']);
    h.c.detach();
  });
}
test('m2 late REJECTED after UNCERTAIN is terminal without another projection read', async () => {
  const h = harness();
  const submitted = h.c.submit(h.before.inventory[1], 'DEPOSIT'); await flush();
  await h.push('ACCEPTED', 'STORAGE_RESULT_UNKNOWN'); await submitted;
  assert.equal(h.c.state, 'UNCERTAIN');
  assert.equal(h.calls.length, 2, 'existing UNCERTAIN read remains unchanged');
  const unavailable = h.c.snapshot;
  assert.equal(unavailable.consistent, false);
  const ui = surface(h.c);
  await h.push();
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
  assert.equal(h.c.snapshot, unavailable); assert.equal(h.calls.length, 2);
  const visibleText = node => [node.textContent, ...node.children.map(visibleText)].join('\n');
  assert.doesNotMatch(visibleText(ui.scene), /讀取中|道具 0 種/);
  assert.ok(ui.elements.some(e => e.tag === 'button' && e.textContent === '核對' && !e.disabled)); h.c.detach();
});
test('m2 resumed intent without any snapshot still closes on rejection without GET', async () => {
  const h = harness();
  h.c.pending = kafraCommandPayload(h.before, h.before.inventory[1], 'DEPOSIT', 1, commandId);
  h.store.set('kafra-pending-7', JSON.stringify(h.c.pending)); h.c.snapshot = null;
  await h.c.decide({commandId, action: h.c.pending.action, status: 'REJECTED', reasonCode: 'STORAGE_SCRIPT_NOT_READY'}, h.c.pending);
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.snapshot, null);
  assert.equal(h.c.pending, null); assert.equal(h.store.size, 0); assert.deepEqual(h.calls, []); h.c.detach();
});
test('m1 HTTP admission refusal uses the shared Chinese reason and retains rows', async () => {
  const h = harness(); let posts = 0;
  h.c.request = async () => { posts++; throw Object.assign(new Error('伺服器操作失敗'),
    {status: 409, code: 'STORAGE_SCRIPT_NOT_READY', data: {admission: 'refused'}}); };
  await h.c.submit(h.before.inventory[1], 'DEPOSIT');
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
  assert.equal(h.c.snapshot, h.before); assert.equal(posts, 1);
  assert.equal(h.c.detail, serviceEntryMessage('STORAGE_SCRIPT_NOT_READY')); h.c.detach();
});

// Execute the full production surface function (including paint and click handlers), not a parallel view model.
const surfaceSource = readFileSync(new URL('../ops/ro-stack/dashboard/kafra-surface.mjs', import.meta.url), 'utf8');
class Element {
  constructor(tag, className = '', text = '') { Object.assign(this, {tag, className, textContent: text, children: [], dataset: {}, handlers: {}, style: {}, classList: {add() {}}}); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute() {}
  addEventListener(name, fn) { this.handlers[name] = fn; }
}
function surface(c) {
  const elements = [], create = (...args) => { const e = new Element(...args); elements.push(e); return e; };
  const start = surfaceSource.indexOf('export function kafraSurface'), end = surfaceSource.indexOf('export function mountKafra');
  const categories = surfaceSource.slice(surfaceSource.indexOf('const categories='), surfaceSource.indexOf('const readPreference='));
  const mount = runInNewContext(categories + surfaceSource.slice(start, end).replace('export ', '') + '\nkafraSurface', {
    ...kafra, create, roWindow: () => create('section'), resizeKafraBag: () => () => {},
    resolveKafraTheme: () => null, readPreference: () => null, savePreference() {},
    KAFRA_ROTATION_STORAGE_KEY: 'fixture', isKafraFilmTheme: () => false, takeKafraImage: () => null,
    window: {roAssetResolver: {resolveItemAsset: () => ({type: 'Healing'})}}, requestAnimationFrame() {},
    displayItem: row => row, itemIcon: () => create('img'),
  });
  const scene = mount(c, {}); c.update = (...args) => scene.render(...args);
  return {scene, elements, notice: elements.find(e => e.id === 'kafraStatus')};
}

test('m1 real surface uses Chinese for shared/unknown/prototype reasons in every message exit', () => {
  const h = harness(); h.c.state = 'REJECTED'; const ui = surface(h.c);
  for (const reason of ['STORAGE_SCRIPT_NOT_READY', 'UNLISTED_NATIVE_REASON', 'constructor', '__proto__']) {
    ui.scene.render('REJECTED', h.before, reason);
    assert.equal(ui.notice.textContent, `交易遭拒絕：${serviceEntryMessage(reason)}`);
    assert.doesNotMatch(ui.notice.textContent, /[A-Za-z_]/);
    ui.scene.render('READY', {...h.before, reason}, null);
    assert.equal(ui.notice.textContent, serviceEntryMessage(reason));
  }
  ui.scene.render('UNCERTAIN', h.before, '等待核對'); assert.match(ui.notice.textContent, /等待核對/);
  h.c.detach();
});
test('m2 real surface preserves both lists and counts immediately after rejected push', async () => {
  const h = harness(), ui = surface(h.c);
  const submitted = h.c.submit(h.before.inventory[1], 'DEPOSIT'); await flush(); await h.push(); await submitted;
  assert.equal(ui.scene.dataset.state, 'REJECTED');
  assert.equal(ui.elements.find(e => e.className === 'town-service-storage-list').children.length, 2);
  assert.equal(ui.elements.find(e => e.className === 'town-service-bag-grid').children.length, 2);
  assert.equal(ui.elements.filter(e => e.textContent === '數量 2 / 600').length, 1);
  assert.match(ui.notice.textContent, /倉庫服務流程尚未就緒/);
  assert.equal(h.calls.length, 1); h.c.detach();
});
test('m2 no snapshot: no endless loading or fake empty inventory; 核對 is one manual GET, never POST', async () => {
  for (const missing of [null, {consistent: false, available: false, reason: 'KAFRA_READBACK_STALE'}]) {
    const h = harness(); h.c.snapshot = missing; h.c.state = 'REJECTED'; h.c.detail = 'STORAGE_SCRIPT_NOT_READY';
    const ui = surface(h.c), texts = () => ui.elements.map(e => e.textContent).join('\n');
    assert.doesNotMatch(texts(), /讀取中|道具 0 種|STORAGE_SCRIPT_NOT_READY/);
    const check = ui.elements.find(e => e.tag === 'button' && e.textContent === '核對');
    assert.ok(check, 'manual snapshot check must be visible'); assert.notEqual(check.hidden, true); assert.equal(check.disabled, false);
    assert.deepEqual(h.calls, [], 'render performs no reads');
    await check.handlers.click(); await flush();
    assert.deepEqual(h.calls, [['/api/kafra', 'GET']]); h.c.detach();
  }
});
