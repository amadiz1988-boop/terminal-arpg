// G8L-201: item popup action label + optimistic use/equip/unequip with rollback.
// Offline only: runs the real app.js item handler in a vm with a simulated server.
// node scripts/test-item-action-optimistic.mjs [--samples N] [--baseline <git-ref>]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import vm from 'node:vm';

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

// Simulated server: POST RTT, native apply delay after the POST returns, event poll RTT.
function createHarness(app, { seed = 7 } = {}) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const between = (min, max) => min + random() * (max - min);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const handler = blockAfter(app, "document.addEventListener('dblclick', async (event) =>");
  const context = vm.createContext({ setTimeout, clearTimeout, performance, console, globalThis: null });
  context.globalThis = context;
  vm.runInContext(optimisticSource, context);
  vm.runInContext(`
    var inventoryLoading = false;
    var inventoryItems = [], pendingItemCommands = new Set(), optimisticItemActions = new Map();
    var lastState = { character: {}, equipment: [] }, inventoryItemClickTimer = null, selectedCardBinId = null,
      selectedCardItemKey = null, selectedCardInventoryIndex = null;
    var nonConsumableTravelItemIds = new Set([601, 602]);
    var $ = () => ({ textContent: '' });
    var listeners = {};
    var document = { addEventListener: (type, fn) => { listeners[type] = fn; } };
    var closeCardArtPreview = () => {}, playCombatSound = () => {}, equipSoundKey = () => '';
    var openCardMergeDialog = () => {}, setEquipment = () => {}, characterCommandMeta = () => ({});
    var selectedCardIdentity = () => ({ itemKey: '', binId: null, inventoryIndex: null });
    var authoritativePositionOf = () => null, authoritativePositionChanged = () => false;
    var eventApiUrl = () => '/api/events', refresh = async () => {}, itemEquipmentEntry = (item) => item;
    var beginExperienceTrace = () => ({ visibleAt: null }), markExperienceRequest = () => {};
    var markExperienceAuthoritative = () => {}, settleExperienceTrace = async () => {};
    var renderInventory = () => onRender(inventoryItems);
    var onRender = () => {}, api = async () => ({});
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

  async function run({ action, item, fail = false, server = {} }) {
    const before = { itemKey: 'k1', category: action === 'use' ? 'consumable' : 'equipment', ...item };
    context.inventoryItems = [before, { itemKey: 'other', category: 'consumable', amount: 3 }];
    let serverItem = { ...before };
    let visibleAt = null;
    const t0 = performance.now();
    const changed = (items) => {
      const now = items.find((entry) => entry.itemKey === 'k1');
      return !now || Number(now.amount) !== Number(before.amount) || Boolean(now.equipped) !== Boolean(before.equipped);
    };
    context.onRender = (items) => { if (visibleAt === null && changed(items)) visibleAt = performance.now() - t0; };
    context.api = async (url, options = {}) => {
      if (url === '/api/item-action') {
        await sleep(between(...(server.postMs ?? [40, 160])));
        if (fail) throw Object.assign(Error('伺服器拒絕操作'), { status: 500 });
        setTimeout(() => {
          serverItem = action === 'use'
            ? { ...serverItem, amount: serverItem.amount - 1 }
            : { ...serverItem, equipped: action === 'equip' };
        }, between(...(server.applyMs ?? [20, 120])));
        return {};
      }
      await sleep(between(...(server.pollMs ?? [30, 90])));
      return { live: { inventory: serverItem.amount > 0 ? [serverItem] : [], domainRevisions: {} } };
    };
    let pendingAtRefresh = null, lateApplied = false;
    context.refresh = async () => {};
    context.settleExperienceTrace = async () => {};
    if (server.lateRefresh) {
      context.refresh = () => {
        pendingAtRefresh = context.optimisticItemActions.size;
        return new Promise((resolve) => setTimeout(() => {
          context.setInventory([{ ...serverItem }]);
          lateApplied = true;
          resolve();
        }, 5));
      };
      context.settleExperienceTrace = () => sleep(20);
    }
    const node = { dataset: { action, itemKey: 'k1', name: '紅色藥水' }, classList: { add() {}, remove() {} }, textContent: '' };
    await context.listeners.dblclick({ target: { closest: () => node } });
    return { visibleAt, totalMs: performance.now() - t0, final: context.inventoryItems.map((entry) => ({ ...entry })),
      notice: context.lastNotice, pending: context.optimisticItemActions.size, pendingAtRefresh, lateApplied };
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
  console.log(JSON.stringify({ label, model: 'post 40-160ms, apply 20-120ms, poll 30-90ms', ...rows }));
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
  const app = read('ops/ro-stack/dashboard/app.js');
  const open = blockAfter(app, 'function openCardArtPreview(');
  assert.match(open, /actionButton\.textContent = actionLabel;/);
  for (const label of ['插入卡片', '穿上裝備', '卸下裝備', '使用道具']) assert.ok(open.includes(`'${label}'`));
  const css = read('ops/ro-stack/dashboard/styles.css');
  const rule = blockAfter(css, '.card-art-preview.mobile #cardArtPreviewAction {');
  assert.match(rule, /color: #[0-9a-f]{6} !important/);
  assert.match(rule, /font-size: \d+px !important/);
  // Label only: the shared skin image, size, padding and border stay untouched.
  for (const prop of ['width', 'min-width', 'height', 'padding', 'border', 'background', 'font:'])
    assert.ok(!new RegExp(`^\s*${prop}`, 'm').test(rule.replace(/\/\*[\s\S]*?\*\//g, '')), `skin ${prop} overridden`);
  const html = read('ops/ro-stack/dashboard/index.html');
  assert.ok(html.indexOf((await import('./lib/dashboard-asset-version-test.mjs')).dashboardAssetUrl('item-optimistic.js')+'"') > 0);
  assert.ok(html.indexOf('/item-optimistic.js') < html.indexOf('/app.js?v='), 'helper loads before app.js');
}

// 3. Real handler: optimistic feedback before the server, rollback on failure.
const current = read('ops/ro-stack/dashboard/app.js');
{
  const harness = createHarness(current, { seed: 11 });
  for (const spec of Object.values(cases)) {
    const ok = await harness.run(spec);
    assert.ok(ok.visibleAt !== null && ok.visibleAt < 30, `${spec.action} optimistic visible ${ok.visibleAt}`);
    assert.equal(ok.pending, 0);
    assert.match(ok.notice, /伺服器已確認/);
    const failed = await harness.run({ ...spec, fail: true });
    assert.ok(failed.visibleAt !== null, `${spec.action} shows optimistic state before failure`);
    const restored = failed.final.find((entry) => entry.itemKey === 'k1');
    assert.equal(restored.amount, spec.item.amount, `${spec.action} rollback amount`);
    assert.equal(Boolean(restored.equipped), Boolean(spec.item.equipped), `${spec.action} rollback equipped`);
    assert.equal(failed.notice, '伺服器拒絕操作');
    assert.equal(failed.pending, 0);
  }
  // Server never confirms within the window: rollback to the snapshot.
  const stuck = await harness.run({ ...cases.equip, server: { applyMs: [9000, 9000], pollMs: [1000, 1000] } });
  assert.equal(stuck.final.find((entry) => entry.itemKey === 'k1').equipped, false);
  assert.match(stuck.notice, /伺服器尚未確認/);
  // Unconfirmed: the projection is gone before confirmItemAction's refresh(), so a late
  // setInventory (landing after rollback, during settle) shows server state, not the projection.
  const late = await harness.run({ ...cases.equip, server: { applyMs: [9000, 9000], pollMs: [1000, 1000], lateRefresh: true } });
  assert.equal(late.pendingAtRefresh, 0, 'optimistic entry deleted before refresh()');
  assert.equal(late.lateApplied, true, 'late setInventory ran after rollback');
  assert.equal(late.final.find((entry) => entry.itemKey === 'k1').equipped, false);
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
