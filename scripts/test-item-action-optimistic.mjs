// G8L-201: item popup action label + optimistic use/equip/unequip with rollback.
// Offline only: runs the real app.js item handler in a vm with a simulated server.
// B2: admission + push; the simulated server only pushes (no event poll, no timeout rollback, no readback).
// node scripts/test-item-action-optimistic.mjs [--samples N] [--baseline <git-ref>]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import vm from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const argv = process.argv.slice(2);
const option = (key, fallback) => (argv.includes(key) ? argv[argv.indexOf(key) + 1] : fallback);
const samples = Number(option('--samples', 12));
const baselineRef = option('--baseline', '');
const optimisticSource = read('ops/ro-stack/dashboard/item-optimistic.js');

function blockAfter(source, marker) {
  const start = source.indexOf(marker);
  if (start < 0) throw Error(`MISSING_SOURCE ${marker}`);
  const open = source.indexOf('{', start + marker.length - 1);
  for (let i = open, depth = 0; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw Error(`UNCLOSED_SOURCE ${marker}`);
}
const optionalFn = (source, name) =>
  source.includes(`function ${name}(`) ? blockAfter(source, `function ${name}(`) : '';

// B2 (D31): the item action is admitted over HTTP (202 + QUEUED row) and settled by Native's push: its own pushed command row, the
// bag only shows what is pushed (rAthena clif.cpp packet_db dispatch owns the result; roBrowser NetworkManager hookPacket reacts to
// the pushed packet). The retired event poll, timeout rollback and refresh readback are gone: the simulated server below only pushes.
// One context runs the real state-delta bus, CommandTracking, app command scope and the real dblclick handler.
function createHarness(app, { seed = 7 } = {}) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const between = (min, max) => min + random() * (max - min);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const handler = blockAfter(app, "document.addEventListener('dblclick', async (event) =>");
  const scopeStart = app.indexOf('const statCommandQueue = [];'), scopeEnd = app.indexOf('\nfunction trackStatIntent(', scopeStart);
  assert.ok(scopeStart > 0 && scopeEnd > scopeStart);
  // The page's own 7 s item deadline (settleItemCommand) is fired by the test; every other timer is real.
  const deadlines = new Set();
  const pageSetTimeout = (fn, ms) => { if (ms === 7000) { const timer = { fn }; deadlines.add(timer); return timer; } return setTimeout(fn, ms); };
  const pageClearTimeout = (timer) => { if (!deadlines.delete(timer)) clearTimeout(timer); };
  const fireDeadlines = () => { const due = [...deadlines]; deadlines.clear(); for (const timer of due) timer.fn(); return due.length; };
  const context = vm.createContext({ GhostIslandItemActions: Object.freeze([...ITEM_ACTIONS]), setTimeout: pageSetTimeout, clearTimeout: pageClearTimeout, performance, console, crypto,
    AbortController, structuredClone, globalThis: null });
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
  vm.runInContext(optimisticSource, context);
  vm.runInContext(`
    var inventoryLoading = false;
    var inventoryItems = [], pendingItemCommands = new Set(), optimisticItemActions = new Map();
    var lastState = { character: { charId: 7 }, derived: {}, inventory: [], equipment: [] }, inventoryItemClickTimer = null,
      selectedCardBinId = null, selectedCardItemKey = null, selectedCardInventoryIndex = null;
    var stateStreamSession = { isTaken: () => false, generation: () => 1 };
    var pushedStateWaiters = new Set();
    var nonConsumableTravelItemIds = new Set([601, 602]), localizedItemDisplayName = item => '測試品';
    var $ = () => ({ textContent: '' });
    var listeners = {};
    var document = { addEventListener: (type, fn) => { listeners[type] = fn; } };
    var roAssetResolver = { resolveItemAsset: ({ itemId }) => (itemId === 60101 ? { boxSet: 'tw' } : {}) }, localizedItemDisplayName = ({ itemId }) => '道具' + itemId;
    var closeCardArtPreview = () => {}, playCombatSound = () => {};
    var openCardMergeDialog = () => {}, setEquipment = () => {};
    var selectedCardIdentity = () => ({ itemKey: '', binId: null, inventoryIndex: null });
    var authoritativePositionOf = () => null, authoritativePositionChanged = () => false;
    var itemEquipmentEntry = (item) => item;
    var beginExperienceTrace = () => ({ visibleAt: null }), markExperienceRequest = () => {};
    var markExperienceAuthoritative = () => {}, settleExperienceTrace = async () => {};
    var renderInventory = () => onRender(inventoryItems);
    var onRender = () => {}, api = async () => ({});
    ${app.slice(scopeStart, scopeEnd)}
    var observerCount = () => itemCommandObservers.size;
    ${blockAfter(app, 'function characterCommandMeta(')}
    ${blockAfter(app, 'function inventoryMatchesIdentity(')}
    ${blockAfter(app, 'function hasInventoryIdentity(')}
    ${blockAfter(app, 'function inventoryIdentityKey(')}
    ${blockAfter(app, 'function nodeInventoryIdentity(')}
    ${blockAfter(app, 'function setItemActionNotice(').replace(/\$\('#\w+'\)\.textContent = message;/g, 'lastNotice = message;')}
    var lastNotice = '';
    ${optionalFn(app, 'equippedItemEntries')}
    ${blockAfter(app, 'function setInventory(')}
    ${blockAfter(app, 'async function confirmItemAction(')}
    ${handler});
  `, context);

  // outcome: 'confirm' (pushed slot, then its CONFIRMED row), 'confirmRow' (pushed CONFIRMED row, no slot yet), 'refused' (HTTP admission
  // refusal), 'error' (HTTP 500: not a refusal; a later pushed REJECTED row), 'deadline' (7 s passes, then the pushed slot and row).
  async function run({ action, item, outcome = 'confirm', server = {}, receipt = null }) {
    const before = { itemKey: 'k1', category: action === 'use' ? 'consumable' : 'equipment', ...item };
    const other = { itemKey: 'other', category: 'consumable', amount: 3 };
    context.lastState = { ...context.lastState, inventory: [before, other] };
    context.inventoryItems = [before, other];
    let visibleAt = null, midway = null;
    const calls = [];
    const t0 = performance.now();
    const changed = (items) => {
      const now = items.find((entry) => entry.itemKey === 'k1');
      return !now || Number(now.amount) !== Number(before.amount) || Boolean(now.equipped) !== Boolean(before.equipped);
    };
    const view = () => ({ notice: context.lastNotice, pending: context.optimisticItemActions.size,
      shown: context.inventoryItems.find((entry) => entry.itemKey === 'k1') ?? null });
    const pushSlot = () => {
      const after = action === 'use' ? { ...before, amount: before.amount - 1 } : { ...before, equipped: action === 'equip' };
      context.lastState = { ...context.lastState, inventory: [...(after.amount > 0 ? [after] : []), other] };
      context.setInventory(context.lastState.inventory);
      for (const waiter of [...context.pushedStateWaiters]) waiter();
    };
    const pushRow = (commandId, status, reasonCode = null) =>
      context.StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'item_action', status, reasonCode, ...(status === 'CONFIRMED' && receipt ? { receipt } : {}) } });
    context.onRender = (items) => { if (visibleAt === null && changed(items)) visibleAt = performance.now() - t0; };
    context.api = async (url, options = {}) => {
      calls.push(url);
      assert.equal(url, '/api/item-action', 'the item action reads nothing');
      const { commandId } = JSON.parse(options.body);
      await sleep(between(...(server.postMs ?? [40, 160])));
      const later = (fn) => setTimeout(fn, between(...(server.applyMs ?? [20, 120])));
      if (outcome === 'refused')
        throw Object.assign(Error('伺服器拒絕操作'), { status: 409, payload: { admission: 'refused', code: 'ITEM_ACTION_REFUSED' } });
      if (outcome === 'rejected') { later(() => pushRow(commandId, 'REJECTED', 'item_not_usable')); return { command: { commandId, charId: 7, action: 'item_action', status: 'QUEUED', reasonCode: null } }; }
      if (outcome === 'error') {
        later(() => { midway = view(); pushRow(commandId, 'REJECTED', 'item_not_usable'); });
        throw Object.assign(Error('伺服器暫時無法回應'), { status: 500 });
      }
      if (outcome === 'deadline') later(() => { assert.equal(fireDeadlines(), 1); setTimeout(() => { midway = view(); pushSlot(); pushRow(commandId, 'CONFIRMED'); }, 5); });
      // R3: the CONFIRMED row settles at once and takes the deadline with it; the slot's push is not waited for.
      else if (outcome === 'confirmRow') later(() => pushRow(commandId, 'CONFIRMED'));
      else later(() => { pushSlot(); pushRow(commandId, 'CONFIRMED'); });
      return { command: { commandId, charId: 7, action: 'item_action', status: 'QUEUED', reasonCode: null } };
    };
    const node = { dataset: { action, itemKey: 'k1', name: '紅色藥水' }, classList: { add() {}, remove() {} }, textContent: '' };
    await context.listeners.dblclick({ target: { closest: () => node } });
    return { visibleAt, totalMs: performance.now() - t0, final: context.inventoryItems.map((entry) => ({ ...entry })),
      ...view(), midway, calls, observers: context.observerCount(), deadlines: deadlines.size };
  }
  return { run };
}

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] * 10) / 10;
};
const cases = {
  use: { action: 'use', item: { itemId: 501, amount: 5 } },
  equip: { action: 'equip', item: { itemId: 1102, amount: 1, equipped: false, equipTarget: 2 } },
  unequip: { action: 'unequip', item: { itemId: 1102, amount: 1, equipped: true, equipMask: 2, equipTarget: 2 } },
};
async function measure(app, label) {
  const harness = createHarness(app);
  const rows = {};
  for (const [name, spec] of Object.entries(cases)) {
    const visible = [];
    for (let i = 0; i < samples; i += 1) visible.push((await harness.run(spec)).visibleAt);
    rows[name] = { samples, visibleP50Ms: percentile(visible, 50), visibleP95Ms: percentile(visible, 95) };
  }
  console.log(JSON.stringify({ label, model: 'post 40-160ms, push 20-120ms (no poll)', ...rows }));
  return rows;
}

// 1. Projection unit contract.
{
  const sandbox = { globalThis: null };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(optimisticSource, sandbox);
  const { project } = sandbox.GhostIslandItemOptimistic;
  const matches = (entry) => entry.itemKey === 'a';
  const items = [{ itemKey: 'a', amount: 3, equipTarget: 4 }, { itemKey: 'b', amount: 1 }];
  assert.equal(project(items, []), items);
  assert.equal(project(items, [{ action: 'use', matches, beforeAmount: 3 }])[0].amount, 2);
  // Idempotent: a server inventory that already consumed the item is not decremented again.
  assert.equal(project([{ itemKey: 'a', amount: 2 }], [{ action: 'use', matches, beforeAmount: 3 }])[0].amount, 2);
  assert.equal(project([{ itemKey: 'a', amount: 1 }], [{ action: 'use', matches, beforeAmount: 1 }]).length, 0);
  assert.equal(project(items, [{ action: 'use', matches, beforeAmount: 3, keepAmount: true }])[0].amount, 3);
  const equipped = project(items, [{ action: 'equip', matches }])[0];
  assert.deepEqual([equipped.equipped, equipped.equipMask], [true, 4]);
  assert.equal(project([{ itemKey: 'a', equipped: true, equipMask: 4 }], [{ action: 'unequip', matches }])[0].equipped, false);
  assert.equal(project(items, [{ action: 'card', matches }])[0], items[0]);
}

// 2. Popup bottom button carries a visible text label for every action.
{
  const app = playerPageSource();
  const open = blockAfter(app, 'function openCardArtPreview(');
  assert.match(open, /actionButton\.textContent = actionLabel;/);
  for (const label of ['插入卡片', '穿上', '卸下', '使用道具']) assert.ok(open.includes(`'${label}'`));
  const css = read('ops/ro-stack/dashboard/styles.css');
  const rule = blockAfter(css, '.card-art-preview.mobile #cardArtPreviewAction {');
  assert.match(rule, /color: #[0-9a-f]{6} !important/);
  assert.match(rule, /font-size: \d+px !important/);
  // Label only: the shared skin image, size, padding and border stay untouched.
  for (const prop of ['width', 'min-width', 'height', 'padding', 'border', 'background', 'font:'])
    assert.ok(!new RegExp(`^\s*${prop}`, 'm').test(rule.replace(/\/\*[\s\S]*?\*\//g, '')), `skin ${prop} overridden`);
  const html = read('ops/ro-stack/dashboard/index.html');
  assert.ok(html.indexOf((await import('./lib/dashboard-asset-version-test.mjs')).dashboardAssetUrl('item-optimistic.js')+'"') > 0);
  assert.ok(html.indexOf('/item-optimistic.js') < html.indexOf('"/app.js?v='), 'helper loads before app.js');
}

// 3. Real handler: optimistic feedback before the server; only a refusal rolls back; a deadline is not a failure.
const current = playerPageSource();
{
  const harness = createHarness(current, { seed: 11 });
  const confirmedText = { use: '已使用 測試品', equip: '已穿上 測試品', unequip: '已卸下 測試品' };
  for (const spec of Object.values(cases)) {
    const ok = await harness.run(spec);
    assert.ok(ok.visibleAt !== null && ok.visibleAt < 30, `${spec.action} optimistic visible ${ok.visibleAt}`);
    assert.equal(ok.pending, 0);
    assert.equal(ok.notice, confirmedText[spec.action]);
    assert.deepEqual(ok.calls, ['/api/item-action']);
    assert.equal(ok.observers, 0);
    const confirmedRow = await harness.run({ ...spec, outcome: 'confirmRow' });
    assert.equal(confirmedRow.deadlines, 0, 'R3: the CONFIRMED row settles at once, before the limit, without the pushed slot');
    assert.equal(confirmedRow.notice, confirmedText[spec.action], `${spec.action} a pushed CONFIRMED row settles at once`);
    assert.equal(confirmedRow.pending, 0);

    const refused = await harness.run({ ...spec, outcome: 'refused' });
    assert.ok(refused.visibleAt !== null, `${spec.action} shows optimistic state before the refusal`);
    const restored = refused.final.find((entry) => entry.itemKey === 'k1');
    assert.equal(restored.amount, spec.item.amount, `${spec.action} rollback amount`);
    assert.equal(Boolean(restored.equipped), Boolean(spec.item.equipped), `${spec.action} rollback equipped`);
    assert.equal(refused.notice, '伺服器拒絕操作', 'the server sentence of an admission refusal');
    assert.equal(refused.pending, 0);

    // A 500 is not a refusal: the projection stays (結果未定) until Native's pushed REJECTED row withdraws it.
    const failed = await harness.run({ ...spec, outcome: 'error' });
    assert.equal(failed.midway.notice, '結果未定，繼續等候伺服器推送');
    assert.equal(failed.midway.pending, 1, `${spec.action} projection kept while the result is unknown`);
    assert.ok(spec.action === 'use' ? failed.midway.shown.amount === spec.item.amount - 1 : failed.midway.shown.equipped === (spec.action === 'equip'),
      `${spec.action} still projected`);
    const back = failed.final.find((entry) => entry.itemKey === 'k1');
    assert.equal(back.amount, spec.item.amount); assert.equal(Boolean(back.equipped), Boolean(spec.item.equipped));
    assert.equal(failed.notice, '角色目前無法使用這個道具');
    assert.equal(failed.pending, 0);
    assert.deepEqual(failed.calls, ['/api/item-action'], 'no resend and no readback');
  }
  // The 7 s deadline passes: 結果確認中, no rollback, no timer; the later pushed slot still confirms.
  const late = await harness.run({ ...cases.equip, outcome: 'deadline' });
  assert.equal(late.midway.notice, '結果確認中');
  assert.equal(late.midway.pending, 1, 'deadline is not a rollback');
  assert.equal(late.midway.shown.equipped, true, 'the projection is still shown after the deadline');
  assert.equal(late.notice, '已穿上 測試品');
  assert.equal(late.final.find((entry) => entry.itemKey === 'k1').equipped, true);
  assert.equal(late.pending, 0); assert.equal(late.deadlines, 0);
  assert.deepEqual(late.calls, ['/api/item-action']);
}

// 3b. A hero box (60101): the notice names the card that came out (Native's receipt); one that stays shut says why and is still there.
{
  const harness = createHarness(current, { seed: 5 }), box = { action: 'use', item: { itemId: 60101, amount: 2 } };
  const opened = await harness.run({ ...box, receipt: { got: [[61401, 1]] } });
  assert.equal(opened.notice, '獲得 道具61401 × 1'); assert.equal(opened.final.find((entry) => entry.itemKey === 'k1').amount, 1);
  assert.equal((await harness.run({ ...cases.use, receipt: null })).notice, '伺服器已確認使用道具');
  const shut = await harness.run({ ...box, outcome: 'rejected' });
  assert.equal(shut.notice, '現在打不開：背包要空出 11 格以上，負重低於九成'); assert.equal(shut.final.find((entry) => entry.itemKey === 'k1').amount, 2);
  assert.equal((await harness.run({ ...cases.use, outcome: 'rejected' })).notice, '角色目前無法使用這個道具');
}

// 4. Scripted p50/p95 click->visible measurement (current vs optional baseline).
const after = await measure(current, 'after');
for (const row of Object.values(after)) assert.ok(row.visibleP95Ms < 30, `after p95 ${row.visibleP95Ms}`);
if (baselineRef) {
  const baseline = execFileSync('git', ['show', `${baselineRef}:ops/ro-stack/dashboard/app.js`],
    { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  await measure(baseline, `before(${baselineRef})`);
}
console.log('item-action-optimistic tests passed');
