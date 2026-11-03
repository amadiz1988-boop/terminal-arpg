// G8L-211 m1/m2: exercise the real controller and surface; no Native or gameplay fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {allocationPayload} from '../ops/ro-stack/command-admission.mjs';
import {SERVER_AGENT_OWNER} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {runInNewContext} from 'node:vm';
import * as kafra from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {kafraCommandPayload, validateKafraSelection, kafraSnapshot, normalizeKafraPayload, isKafraAction} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {snapshot, commandId} from './kafra-test-data.mjs';
import {createCommandResultPush, commandViewSql} from '../ops/ro-stack/command-result-push.mjs';
import {createCommandGate} from '../ops/ro-stack/command-gate.mjs';
import {activeRequestIntent, requestIntent, withRequestIntent} from '../ops/ro-stack/command-request-intent.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const context = {setTimeout, clearTimeout}; context.globalThis = context;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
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
  assert.equal(ui.notice.textContent, `交易遭拒絕：${serviceEntryMessage('STORAGE_SCRIPT_NOT_READY')}`);
  assert.equal(h.calls.length, 1); h.c.detach();
});
const mountedNodes = node => [node, ...node.children.flatMap(mountedNodes)];
const mountedText = node => mountedNodes(node).map(e => e.textContent).join('\n');
const transfers = ui => mountedNodes(ui.scene).filter(e => e.dataset.operation);
const manualCheck = ui => mountedNodes(ui.scene).find(e => e.tag === 'button' && e.textContent === '核對');
function assertNeedsCheck(ui) {
  assert.doesNotMatch(mountedText(ui.scene), /讀取中|道具 0 種|STALE_[A-Z_]+/);
  assert.match(mountedText(ui.scene), /尚未核對|請核對/);
  const button = manualCheck(ui);
  assert.ok(button, 'mounted manual check remains visible after settlement');
  assert.notEqual(button.hidden, true); assert.equal(button.disabled, false);
  return button;
}
for (const missing of [null, {charId: 7, accountId: 8, consistent: false, available: false}]) {
  for (const mode of ['inconsistent', 'read-error']) {
    test(`fix2 R1 mounted no-snapshot check settles honestly: ${missing ? 'inconsistent' : 'null'} / ${mode}`, async () => {
      const h = harness(); h.c.snapshot = missing; h.c.state = 'REJECTED'; h.c.detail = 'STORAGE_SCRIPT_NOT_READY';
      let finish;
      h.c.request = (path, options) => {
        h.calls.push([path, options?.method || 'GET']);
        return new Promise((resolve, reject) => { finish = mode === 'read-error' ? () => reject(Error('讀取失敗，請手動核對'))
          : () => resolve({charId: 7, accountId: 8, consistent: false, available: false, reason: 'KAFRA_READBACK_STALE'}); });
      };
      const ui = surface(h.c);
      try {
        assertNeedsCheck(ui).handlers.click();
        assert.equal(h.c.busy, true); assert.match(mountedText(ui.scene), /讀取中/);
        assert.deepEqual(h.calls, [['/api/kafra', 'GET']]);
        finish(); await flush();
        assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
        assertNeedsCheck(ui); assert.match(ui.notice.textContent, /核對/);
        assert.equal(transfers(ui).length, 0);
        assert.deepEqual(h.calls, [['/api/kafra', 'GET']], 'failed check does not retry or POST');
        h.c.request = async (path, options) => { h.calls.push([path, options?.method || 'GET']); return h.before; };
        manualCheck(ui).handlers.click(); await flush();
        assert.equal(h.c.busy, false); assert.equal(h.c.state, 'READY');
        assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => !e.disabled));
        assert.doesNotMatch(mountedText(ui.scene), /讀取中|尚未核對/);
        assert.deepEqual(h.calls, [['/api/kafra', 'GET'], ['/api/kafra', 'GET']]);
      } finally { h.c.detach(); }
    });
  }
}
for (const reason of ['STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION']) {
  for (const operation of ['DEPOSIT', 'WITHDRAW']) {
    test(`fix2 R2 mounted ${reason} / ${operation}: old rows are view-only until a newer manual snapshot`, async () => {
      const h = harness(), ui = surface(h.c), original = structuredClone(h.before);
      const row = (operation === 'DEPOSIT' ? h.before.inventory : h.before.storage)[1];
      const obsoleteIntent = kafraCommandPayload(h.before, row, operation, 1, commandId);
      const fresh = structuredClone(h.before);
      if (reason === 'STALE_INVENTORY_GENERATION') { fresh.inventoryGeneration++; fresh.inventory.forEach(r => { r.inventoryGeneration = fresh.inventoryGeneration; }); }
      else fresh.storageGeneration++;
      assert.throws(() => validateKafraSelection(fresh, obsoleteIntent), /KAFRA_SELECTION_STALE/);
      try {
        const submitted = h.c.submit(row, operation); await flush(); await h.push('REJECTED', reason); await submitted;
        assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null); assert.equal(h.store.size, 0);
        assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => e.disabled), 'obsolete rows cannot authorize another transfer');
        assert.deepEqual(h.c.snapshot.inventory, original.inventory); assert.deepEqual(h.c.snapshot.storage, original.storage);
        assert.match(mountedText(ui.scene), /數量 2 \/ 600/); assert.match(ui.notice.textContent, /核對/);
        assertNeedsCheck(ui);
        assert.equal(await h.c.submit(row, operation), false, 'controller also refuses stale selection without POST');
        assert.deepEqual(h.calls.map(([, method]) => method), ['POST'], 'rejection never reads or resends');
        for (const response of ['inconsistent', 'read-error', 'fresh']) {
          const count = h.calls.length;
          h.c.request = async (path, options) => {
            h.calls.push([path, options?.method || 'GET']);
            if (response === 'read-error') throw Error('讀取失敗，請手動核對');
            if (response === 'inconsistent') return {charId: 7, accountId: 8, consistent: false, available: false, reason: 'KAFRA_READBACK_STALE'};
            return response === 'fresh' ? fresh : structuredClone(h.before);
          };
          assertNeedsCheck(ui).handlers.click(); await flush();
          assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
          assert.deepEqual(h.calls.slice(count), [['/api/kafra', 'GET']], `${response}: one player-triggered GET only`);
          if (response !== 'fresh') {
            assert.ok(transfers(ui).every(e => e.disabled)); assertNeedsCheck(ui);
          } else {
            assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => !e.disabled));
            const nextRow = (operation === 'DEPOSIT' ? h.c.snapshot.inventory : h.c.snapshot.storage)[1];
            validateKafraSelection(fresh, kafraCommandPayload(h.c.snapshot, nextRow, operation, 1, commandId));
            assert.doesNotMatch(mountedText(ui.scene), /尚未核對|請核對/);
          }
        }
        assert.equal(h.calls.filter(([, method]) => method === 'POST').length, 1);
      } finally { h.c.detach(); }
    });
  }
  test(`fix2 R2 mounted HTTP admission ${reason} also makes old rows view-only`, async () => {
    const h = harness(), ui = surface(h.c);
    h.c.request = async (path, options) => { h.calls.push([path, options?.method || 'GET']);
      throw Object.assign(Error('伺服器操作失敗'), {status: 409, code: reason, data: {admission: 'refused', code: reason}}); };
    try {
      await h.c.submit(h.before.inventory[1], 'DEPOSIT');
      assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
      assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => e.disabled));
      assert.match(ui.notice.textContent, /核對/); assertNeedsCheck(ui);
      assert.deepEqual(h.calls.map(([, method]) => method), ['POST']);
    } finally { h.c.detach(); }
  });
}

for (const reason of ['STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION']) {
  test(`fix2 R2 resumed old intent ${reason} does not mark the newer snapshot generation obsolete`, async () => {
    const h = harness();
    const intent = kafraCommandPayload(h.before, h.before.inventory[1], 'DEPOSIT', 1, commandId);
    h.store.set('kafra-pending-7', JSON.stringify(intent));
    const fresh = structuredClone(h.before);
    if (reason === 'STALE_INVENTORY_GENERATION') { fresh.inventoryGeneration++; fresh.inventory.forEach(r => { r.inventoryGeneration = fresh.inventoryGeneration; }); }
    else fresh.storageGeneration++;
    h.c.request = async (path, options) => {
      h.calls.push([path, options?.method || 'GET']);
      if (path === '/api/kafra') return fresh;
      return {command: {commandId, charId: 7, action: intent.action, status: 'REJECTED', reasonCode: reason}};
    };
    const ui = surface(h.c);
    try {
      await h.c.open();
      assert.equal(h.c.pending, null); assert.equal(h.c.busy, false);
      assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => e.disabled));
      assertNeedsCheck(ui).handlers.click(); await flush();
      assert.equal(h.c.staleSnapshot, null, 'manual snapshot newer than the rejected intent restores authority');
      assert.equal(h.c.state, 'READY'); assert.equal(h.c.snapshot, fresh);
      assert.equal(transfers(ui).length, 4); assert.ok(transfers(ui).every(e => !e.disabled));
      assert.deepEqual(h.calls.map(([, method]) => method), ['GET', 'GET', 'GET']);
      assert.equal(h.calls.filter(([path]) => path === '/api/kafra').length, 2);
    } finally { h.c.detach(); }
  });
}

test('fix2 R2 stale rows cannot leak into another character after an unavailable manual snapshot', async () => {
  const h = harness(), ui = surface(h.c);
  try {
    const submitted = h.c.submit(h.before.inventory[1], 'DEPOSIT'); await flush(); await h.push('REJECTED', 'STALE_STORAGE_GENERATION'); await submitted;
    const other = {accountId: 9, charId: 99, consistent: false, available: false, reason: 'KAFRA_READBACK_STALE'};
    h.c.request = async (path, options) => { h.calls.push([path, options?.method || 'GET']); return other; };
    assertNeedsCheck(ui).handlers.click(); await flush();
    assert.equal(h.c.snapshot, other); assert.equal(h.c.staleSnapshot, null);
    assert.equal(transfers(ui).length, 0); assertNeedsCheck(ui);
    assert.deepEqual(h.calls.map(([, method]) => method), ['POST', 'GET']);
  } finally { h.c.detach(); }
});

function versionedSnapshot(inventoryGeneration, storageGeneration, {available = true, amount = 8, capacity = 700} = {}) {
  const view = snapshot();
  Object.assign(view, {inventoryGeneration, storageGeneration, available, capacity});
  view.inventory.forEach(row => { row.inventoryGeneration = inventoryGeneration; row.amount = amount; });
  view.storage.forEach(row => { row.amount = amount + 1; });
  return view;
}
function assertMountedSnapshot(ui, view, disabled = true) {
  const rows = transfers(ui);
  assert.equal(rows.length, view.inventory.length + view.storage.length);
  assert.ok(rows.every(row => row.disabled === disabled));
  for (const row of rows) {
    const inventory = row.dataset.operation === 'DEPOSIT';
    const expected = (inventory ? view.inventory : view.storage).find(item =>
      String(item[inventory ? 'inventoryIndex' : 'storageIndex']) === row.dataset.index);
    assert.equal(row.children.find(child => child.tag === 'b').textContent, String(expected.amount));
  }
  assert.match(mountedText(ui.scene), new RegExp(`數量 ${view.usedSlots} / ${view.capacity}`));
}
for (const operation of ['DEPOSIT', 'WITHDRAW']) {
  for (const changed of ['inventory', 'storage', 'revision', 'identity']) {
    test(`fix3 R1 real validateKafraSelection HTTP refusal / ${operation} / ${changed} keeps mounted rows read-only`, async () => {
      const h = harness(), ui = surface(h.c), server = structuredClone(h.before);
      if (changed === 'inventory') { server.inventoryGeneration++; server.inventory.forEach(row => { row.inventoryGeneration++; }); }
      if (changed === 'storage') server.storageGeneration++;
      if (changed === 'revision') server.revision++;
      if (changed === 'identity') { server.inventory[1].itemIdentity.refine++; server.storage[1].itemIdentity.refine++; }
      let validations = 0;
      h.c.request = async (path, options) => {
        h.calls.push([path, options?.method || 'GET']);
        if (options?.method !== 'POST') return server;
        try { validations++; validateKafraSelection(server, JSON.parse(options.body)); }
        catch { throw Object.assign(Error('KAFRA_SELECTION_STALE'), {
          status: 409, code: 'KAFRA_SELECTION_STALE', data: {admission: 'refused', code: 'KAFRA_SELECTION_STALE'}}); }
        throw Error('fixture must reject through the production validator');
      };
      try {
        const row = (operation === 'DEPOSIT' ? h.before.inventory : h.before.storage)[1];
        await h.c.submit(row, operation);
        assert.equal(validations, 1); assert.equal(h.c.state, 'REJECTED');
        assert.equal(h.c.pending, null); assert.equal(h.c.busy, false); assert.equal(h.store.size, 0);
        assertMountedSnapshot(ui, h.before); assertNeedsCheck(ui);
        assert.doesNotMatch(mountedText(ui.scene), /KAFRA_SELECTION_STALE/);
        assert.equal(await h.c.submit(row, operation), false);
        assert.deepEqual(h.calls, [['/api/ro/agents/7/ownership/commands', 'POST']], 'refusal never GETs or resends');
        // A successful authoritative check replaces the selection, even without a version advance (fix4 ruling).
        manualCheck(ui).handlers.click(); await flush();
        assertMountedSnapshot(ui, server, false);
        assert.equal(h.c.staleSnapshot, null);
        const nextRow = (operation === 'DEPOSIT' ? h.c.snapshot.inventory : h.c.snapshot.storage)[1];
        validateKafraSelection(server, kafraCommandPayload(h.c.snapshot, nextRow, operation, 1, commandId));
        assert.deepEqual(h.calls.map(([, method]) => method), ['POST', 'GET']);
      } finally { h.c.detach(); }
    });
  }
}
for (const reason of ['STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION', 'KAFRA_SELECTION_STALE']) {
  test(`fix3 R2 ${reason}: latest mounted rows and both watermarks survive unsuccessful later checks`, async () => {
    const h = harness(), ui = surface(h.c);
    const latest = versionedSnapshot(12, 32, {available: false});
    async function check(view) {
      const count = h.calls.length;
      h.c.request = async (path, options) => {
        h.calls.push([path, options?.method || 'GET']);
        if (view instanceof Error) throw view;
        return structuredClone(view);
      };
      assertNeedsCheck(ui).handlers.click(); await flush();
      assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
      assert.deepEqual(h.calls.slice(count), [['/api/kafra', 'GET']], 'one read per manual action');
    }
    try {
      const submitted = h.c.submit(h.before.inventory[1], 'DEPOSIT'); await flush(); await h.push('REJECTED', reason); await submitted;
      await check(latest); assertMountedSnapshot(ui, latest); assertNeedsCheck(ui);
      for (const response of [
        {accountId: 8, charId: 7, consistent: false, available: false}, Error('讀取失敗，請手動核對'),
        versionedSnapshot(11, 33), versionedSnapshot(13, 31),
        versionedSnapshot(11, 33, {available: false}), versionedSnapshot(13, 31, {available: false}),
      ]) {
        await check(response);
        assertMountedSnapshot(ui, latest); assertNeedsCheck(ui);
        assert.equal(h.c.snapshot.inventoryGeneration, 12); assert.equal(h.c.snapshot.storageGeneration, 32);
        assert.equal(await h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT'), false);
      }
      // The latest versions may restore authority without advancing again: only the original intent was rejected.
      await check({...latest, available: true});
      assertMountedSnapshot(ui, latest, false); assert.equal(h.c.staleSnapshot, null);
      validateKafraSelection({...latest, available: true}, kafraCommandPayload(h.c.snapshot, h.c.snapshot.inventory[1], 'DEPOSIT', 1, commandId));
      assert.equal(h.calls.filter(([, method]) => method === 'POST').length, 1);
    } finally { h.c.detach(); }
  });
}

for (const reason of ['STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION', 'KAFRA_SELECTION_STALE']) {
  test(`fix3 latest displayed revision must not regress / ${reason}`, async () => {
    const h = harness(), ui = surface(h.c);
    const latest = versionedSnapshot(12, 32, {available: false}); latest.revision = 22;
    const manual = async view => {
      h.c.request = async (path, options) => { h.calls.push([path, options?.method || 'GET']); return structuredClone(view); };
      assertNeedsCheck(ui).handlers.click(); await flush();
    };
    try {
      const submitted = h.c.submit(h.before.inventory[1], 'DEPOSIT'); await flush(); await h.push('REJECTED', reason); await submitted;
      await manual(latest); assertMountedSnapshot(ui, latest);
      for (const available of [false, true]) {
        await manual({...versionedSnapshot(12, 32, {available, capacity: 650, amount: 5}), revision: 21});
        assertMountedSnapshot(ui, latest); assertNeedsCheck(ui);
        assert.equal(h.c.snapshot.revision, 22, 'a newer original intent threshold is not the latest display watermark');
      }
      await manual({...latest, available: true});
      assertMountedSnapshot(ui, latest, false); assert.equal(h.c.staleSnapshot, null);
      assert.deepEqual(h.calls.map(([, method]) => method), ['POST', 'GET', 'GET', 'GET', 'GET']);
    } finally { h.c.detach(); }
  });
}

for (const reason of ['KAFRA_SELECTION_STALE', 'STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION']) {
  for (const operation of ['DEPOSIT', 'WITHDRAW']) {
    test(`fix4 ${reason} / ${operation}: same-generation authoritative manual check restores transfers`, async () => {
      const h = harness(), ui = surface(h.c);
      try {
        const row = (operation === 'DEPOSIT' ? h.before.inventory : h.before.storage)[1];
        const submitted = h.c.submit(row, operation); await flush(); await h.push('REJECTED', reason); await submitted;
        assertMountedSnapshot(ui, h.before); assertNeedsCheck(ui);
        assert.deepEqual(h.calls.map(([, method]) => method), ['POST']);
        const recovered = structuredClone(h.before);
        h.c.request = async (path, options) => { h.calls.push([path, options?.method || 'GET']); return recovered; };
        manualCheck(ui).handlers.click(); await flush();
        assert.equal(h.c.state, 'READY'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null);
        assert.equal(h.store.size, 0); assert.equal(h.c.staleSnapshot, null);
        assert.equal(h.c.snapshot, recovered); assertMountedSnapshot(ui, recovered, false);
        assert.doesNotMatch(mountedText(ui.scene), /尚未核對|請核對/);
        const nextRow = (operation === 'DEPOSIT' ? recovered.inventory : recovered.storage)[1];
        validateKafraSelection(recovered, kafraCommandPayload(h.c.snapshot, nextRow, operation, 1, commandId));
        assert.deepEqual(h.calls.map(([, method]) => method), ['POST', 'GET']);
      } finally { h.c.detach(); }
    });
  }
}

// Review3 reproduction: run the full production admission function, not a synthetic rejection branch.
const dashboardSource = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const admissionStart = dashboardSource.indexOf('async function queueOwnershipCommand(');
const admissionEnd = dashboardSource.indexOf('await sql(`CREATE TABLE IF NOT EXISTS web_sessions (', admissionStart);
assert.ok(admissionStart > 0 && admissionEnd > admissionStart);
const admissionSource = dashboardSource.slice(admissionStart, admissionEnd);
class FixtureHttpError extends Error {
  constructor(status, code, _retry, _extra, admission) { super(code); Object.assign(this, {status, code, data: {admission, code}}); }
}
function projectionInput(s) {
  const now = Date.now();
  return {accountId: s.accountId, charId: s.charId, now, service: s.service,
    state: {accountId: s.accountId, charId: s.charId, revision: s.revision, agentEnabled: true,
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE'},
    live: {accountId: s.accountId, fresh: true, revision: s.revision, map: s.map},
    model: {character: {revision: s.revision, inventoryGeneration: s.inventoryGeneration}, inventory: s.inventory},
    storageRow: {revision: s.revision, generation: s.storageGeneration, updatedAt: now, available: true, activeCommandId: '',
      snapshot: {schemaVersion: 1, accountId: s.accountId, storId: 0, capacity: s.capacity, usedSlots: s.usedSlots, entries: s.storage}}};
}
for (const mode of ['live-not-fresh', 'read-error']) {
  for (const operation of ['DEPOSIT', 'WITHDRAW']) {
    test(`fix4 full admission transient recovery / ${mode} / ${operation}`, async () => {
      const h = harness(), ui = surface(h.c), input = projectionInput(h.before);
      const recovered = kafraSnapshot(input), unavailable = kafraSnapshot({...input, live: {...input.live, fresh: false}});
      assert.equal(recovered.available, true); assert.equal(recovered.consistent, true); assert.equal(unavailable.consistent, false);
      let reads = 0, duplicates = 0;
      const sql = async text => {
        assert.equal(text, commandViewSql({ids: [commandId], admission: true}));
        duplicates++; return '';
      };
      const commandResultPush = createCommandResultPush({sql, broker: {expectWake() {}}});
      const gate = createCommandGate({mode: 'enforce'});
      const admission = runInNewContext(admissionSource + ';queueOwnershipCommand', {
        farmOperations: {assertCurrent() {}}, ownershipActions: new Set(['service_storage_deposit', 'service_storage_withdraw']),
        rolloutGatedActions: new Set(), STATE_REVISION: Symbol('fixture'), commandIdPattern: /^[0-9a-f-]{36}$/,
        isGachaAction: () => false, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'voice_message',
        isKafraAction, normalizeKafraPayload, validateKafraSelection, HttpError: FixtureHttpError,
        activeRequestIntent, commandResultPush, allocationPayload, SERVER_AGENT_OWNER, escapeSql: value => value, sql,
        readKafraSnapshot: async () => { reads++; if (mode === 'read-error') throw Error('temporary projection read failure'); return unavailable; },
      });
      h.c.request = async (path, options) => {
        h.calls.push([path, options?.method || 'GET']);
        if (options?.method !== 'POST') return structuredClone(recovered);
        try {
          const body = JSON.parse(options.body);
          const actor = {accountId: 8, characterId: 7};
          await withRequestIntent(requestIntent(actor, body, 'ownership'), () =>
            gate.dispatch({method: 'POST', path, body}, () => admission(actor, 7, body)));
        }
        catch (error) { assert.equal(error.status, 409); assert.equal(error.code, 'KAFRA_SELECTION_STALE'); throw error; }
        assert.fail('the production admission must refuse before enqueue');
      };
      try {
        const row = (operation === 'DEPOSIT' ? h.before.inventory : h.before.storage)[1];
        await h.c.submit(row, operation);
        assert.equal(reads, 1); assert.equal(duplicates, 1);
        assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.busy, false); assert.equal(h.c.pending, null); assert.equal(h.store.size, 0);
        assertMountedSnapshot(ui, h.before); assertNeedsCheck(ui);
        assert.deepEqual(h.calls.map(([, method]) => method), ['POST']);
        for (let check = 0; check < 2; check++) {
          mountedNodes(ui.scene).find(e => e.tag === 'button' && ['核對', '更新'].includes(e.textContent)).handlers.click(); await flush();
          assert.equal(h.c.busy, false); assert.equal(h.c.state, 'READY');
          assertMountedSnapshot(ui, recovered, false); assert.equal(h.c.staleSnapshot, null);
          const nextRow = (operation === 'DEPOSIT' ? h.c.snapshot.inventory : h.c.snapshot.storage)[1];
          validateKafraSelection(recovered, kafraCommandPayload(h.c.snapshot, nextRow, operation, 1, commandId));
          assert.deepEqual(h.calls.map(([, method]) => method), ['POST', ...Array(check + 1).fill('GET')]);
        }
      } finally { h.c.detach(); }
    });
  }
}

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
