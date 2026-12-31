// G8L-211 PR-W1: the player supply switch (supply.enabled) is gone. Supply is a fixed part of the farm loop;
// "do not buy" is expressed as 0% potions. These tests run the real production modules/sources:
// schema, capability gate, native projection, read-time guard, Hunt Settings UI (fake DOM only), app.js title
// projection and the dashboard.mjs seams (savePlayerConfig, normalizeSupplyCycle) cut out and run in a vm.
import { farmSkillPlan } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { CONFIG_FORM_SCHEMA, defaultCanonicalConfig, defaultConfigRow, validateCanonicalConfig, clone, migrateLegacyConfig,
  applySupplyCycleSettings, canonicalToOpenKorePreview } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { M1_EXECUTOR_PATHS, configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { applyViewToConfig, defaultHuntView, viewFromConfig } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { canonicalConfigPath, loadCanonicalConfig, saveCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';
import { ConfigApiError } from '../ops/ro-stack/dashboard/supply-weight-api.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
// Loaded per test so a missing module fails only the cases that need it.
const migration = () => import('../ops/ro-stack/dashboard/supply-switch-migration.mjs');

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const dashboardSource = read('../ops/ro-stack/dashboard.mjs') + '\n' + read('../ops/ro-stack/player-settings.mjs');
const appSource = playerPageSource().replaceAll('\r\n', '\n');
const indexHtml = read('../ops/ro-stack/dashboard/index.html');
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

// A config the way an old player saved it: switch off, three purchases (heal, orange, buff), weights, withdraw rows.
function oldOffConfig(overrides = {}) {
  const config = defaultCanonicalConfig(5);
  config.supply.enabled = false;
  const buy = config.supply.services.buy;
  buy.rules = [
    { ...buy.rules[0], item: '501', minAmount: 10, maxAmount: 100 },
    { ...buy.rules[0], item: '502', minAmount: 5, maxAmount: 40 },
    { ...buy.rules[0], item: '645', minAmount: 0, maxAmount: 20 },
  ];
  config.supply.services.withdraw.enabled = true;
  config.supply.services.withdraw.rules = [{ ...defaultConfigRow('withdraw'), item: '501', minAmount: 0, maxAmount: 30 }];
  config.supply.potionWeights = { version: 1, rules: [
    { itemId: 501, weightPercent: 30 }, { itemId: 502, weightPercent: 12.5 }, { itemId: 645, weightPercent: 5 }] };
  config.combat.huntSafety = { ...config.combat.huntSafety, buffItems: [645] };
  config.supply.weightTriggerPercent = 70;
  config.supply.inventorySlotTrigger = 90;
  return Object.assign(config, overrides);
}

test('convertSupplySwitch：關閉 → 所有消耗品 0%（買／提領／重量全歸 0），其他設定不動、留痕、遞增版本', async () => {
  const { convertSupplySwitch } = await migration();
  const before = oldOffConfig();
  const frozen = clone(before);
  const result = convertSupplySwitch(before, { at: '2026-10-20T00:00:00.000Z' });
  assert.deepEqual(before, frozen, '輸入不被改動');
  const after = result.config;
  assert.equal(result.changed, true);
  assert.equal(Object.hasOwn(after.supply, 'enabled'), false);
  assert.equal(after.revision, 6);
  assert.deepEqual(after.supply.services.buy.rules.map((row) => [row.item, row.disabled, row.minAmount, row.maxAmount]),
    [['501', true, 10, 100], ['502', true, 5, 40], ['645', true, 0, 20]], '不刪列、數量留著，所有消耗品都停用（含增益藥水）');
  assert.deepEqual(after.supply.services.withdraw.rules.map((row) => [row.item, row.disabled]), [['501', true]]);
  assert.deepEqual(after.supply.potionWeights, { version: 1, rules: [
    { itemId: 501, weightPercent: 0 }, { itemId: 502, weightPercent: 0 }, { itemId: 645, weightPercent: 0 }] });
  assert.deepEqual(after.migration.supplySwitchRemoval, { at: '2026-10-20T00:00:00.000Z', from: false });
  // 不碰：門檻、存倉、道具規則、戰鬥（含增益藥水設定）、買／提領服務開關
  for (const path of ['weightTriggerPercent', 'inventorySlotTrigger', 'itemRules', 'tools', 'loot'])
    assert.deepEqual(after.supply[path], before.supply[path], path);
  assert.deepEqual(after.supply.services.storage, before.supply.services.storage);
  assert.equal(after.supply.services.buy.enabled, before.supply.services.buy.enabled);
  assert.equal(after.supply.services.withdraw.enabled, true);
  assert.deepEqual(after.combat, before.combat);
  assert.deepEqual(validateCanonicalConfig(after), []);
  // 投影到 Native（fix5／N1 D2）：停用的列照送成 0 列 {itemId,min:0,max:0}（不帶 disabled 鍵，帶了 Native 整包拒絕），Native 據此保護不存倉、不買；列表與轉換前的消耗品一一對得上
  const policy = nativeSupplyPolicy(after, { weightSupported: true });
  assert.deepEqual(policy.buyRules, [
    { itemId: 501, minAmount: 0, maxAmount: 0 }, { itemId: 502, minAmount: 0, maxAmount: 0 },
    { itemId: 645, minAmount: 0, maxAmount: 0 }]);
  assert.deepEqual(policy.withdrawRules, [{ itemId: 501, minAmount: 0, maxAmount: 0 }]);
  for (const row of [...policy.buyRules, ...policy.withdrawRules])
    assert.equal(Object.hasOwn(row, 'disabled'), false, '送往 Native 的列不得有 disabled 鍵：' + JSON.stringify(row));
  assert.deepEqual(policy.buyRules.map((row) => row.itemId), before.supply.services.buy.rules.map((row) => Number(row.item)),
    '轉換前後送給 Native 的消耗品清單相同（數量一律 0）');
  // 補給頁看到的是 0%
  const view = viewFromConfig(after);
  assert.deepEqual(Object.values(view.supply.buy), [0, 0, 0, 0, 0, 0, 0]);
});

test('convertSupplySwitch：沒有 potionWeights 的舊設定也能轉；只有部分增益藥水列也全歸 0', async () => {
  const { convertSupplySwitch } = await migration();
  const config = defaultCanonicalConfig(0);
  config.supply.enabled = false;
  const { config: after } = convertSupplySwitch(config);
  assert.equal(after.supply.potionWeights, undefined, '沒有的區塊不憑空新增');
  assert.deepEqual(after.supply.services.buy.rules.map((row) => row.disabled), [true]);
  assert.equal(Object.hasOwn(after.migration?.supplySwitchRemoval ?? {}, 'at'), false, '沒給時間就不寫 at');
});

test('convertSupplySwitch：開啟或沒有欄位 → 只刪鍵，不動購買設定；冪等', async () => {
  const { convertSupplySwitch } = await migration();
  const on = oldOffConfig(); on.supply.enabled = true;
  const converted = convertSupplySwitch(on);
  assert.equal(converted.changed, true);
  assert.equal(converted.config.revision, 6);
  assert.deepEqual(converted.config.supply.services.buy.rules, on.supply.services.buy.rules);
  assert.deepEqual(converted.config.supply.potionWeights, on.supply.potionWeights);
  assert.equal(converted.config.migration?.supplySwitchRemoval, undefined, '開啟的人沒有轉換紀錄');
  const none = defaultCanonicalConfig(3);
  const same = convertSupplySwitch(none);
  assert.equal(same.changed, false);
  assert.deepEqual(same.config, none);
  for (const start of [oldOffConfig(), on]) {
    const once = convertSupplySwitch(start).config;
    const twice = convertSupplySwitch(once);
    assert.equal(twice.changed, false, '第二次跑 0 變更');
    assert.deepEqual(twice.config, once);
  }
});

test('nativeSupplyPolicy：設定檔沒有 enabled 也能投影；W2 不送 enabled，不轉送設定檔裡殘留的值', () => {
  const config = defaultCanonicalConfig(0);
  assert.equal(Object.hasOwn(config.supply, 'enabled'), false);
  assert.equal(Object.hasOwn(nativeSupplyPolicy(config), 'enabled'), false);
  const stale = clone(config); stale.supply.enabled = false;
  assert.equal(Object.hasOwn(nativeSupplyPolicy(stale), 'enabled'), false);
  const broken = clone(config); delete broken.supply.services.storage.enabled;
  assert.throws(() => nativeSupplyPolicy(broken), /SUPPLY_POLICY_UNAVAILABLE/, '其他欄位的驗證不放寬');
});

test('schema／能力清單／寫入准入：supply.enabled 已不是設定欄位', () => {
  const fields = Object.values(CONFIG_FORM_SCHEMA).flatMap((section) => section.fields.map((field) => field.path));
  assert.equal(fields.includes('supply.enabled'), false);
  assert.equal(Object.hasOwn(defaultCanonicalConfig(0).supply, 'enabled'), false);
  assert.equal(M1_EXECUTOR_PATHS.includes('supply.enabled'), false);
  const capabilities = m1ConfigExecutionCapabilities(true, true, true, true);
  assert.equal(Object.hasOwn(capabilities, 'supply.enabled'), false);
  assert.equal(capabilities['supply.weightTriggerPercent'], 'SUPPORTED');
  const execution = { editable: true, capabilities };
  const before = defaultCanonicalConfig(0);
  for (const value of [true, false]) {
    const after = clone(before); after.supply.enabled = value; // 舊分頁送來的整份設定
    assert.deepEqual(configWriteAdmission(before, after, execution), { ok: false, unsupportedPaths: ['supply.enabled'] });
  }
  assert.deepEqual(configWriteAdmission(before, clone(before), execution), { ok: true, unsupportedPaths: [] });
});

test('savePlayerConfig：舊分頁 PUT /api/config 帶 supply.enabled → 422 直接帶中文 error、不外露欄位路徑（真的 admission，不是替身）', async () => {
  const start = dashboardSource.indexOf('async function savePlayerConfig(');
  const end = dashboardSource.indexOf('\n}\n', start) + 3;
  assert.ok(start > 0 && end > start);
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const current = { config: defaultCanonicalConfig(2), migration: null };
  const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, true, true) };
  const saved = [];
  const notices = dashboardSource.slice(dashboardSource.indexOf('function farmSkillNotices('), dashboardSource.indexOf('async function readPlayerConfig('));
  const run = runInNewContext(notices + dashboardSource.slice(start, end) + '\nsavePlayerConfig', {
    HttpError, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    farmSkillPlan, validateCanonicalConfig, configWriteAdmission, nativeSupplyPolicy, canonicalToOpenKorePreview,
    supplyWeightCommandEnabled: () => false, carriedBasisPoints: () => 0, validatePotionWeights: () => [],
    nativeSupplyPolicyCommandEnabled: true, instancesRoot: '/none',
    loadCanonicalConfig: async () => current, nativeSupplyConfigExecution: async () => execution,
    configureSavedNativeSupplyPolicy: async (_account, value) => value,
    queueActiveFarmAvoidUpdate: async () => null, // avoid-list apply is a separate step after the save (G8L-211); this test is about admission
    saveCanonicalConfig: async ({ config }) => { saved.push(config); return { config, migration: null, source: 'canonical' }; },
  });
  const account = { accountId: 1, characterId: 2 };
  const stale = clone(current.config); stale.supply.enabled = true;
  await assert.rejects(run(account, { config: stale, expectedRevision: 2 }), (error) => {
    assert.equal(error.status, 422);
    assert.equal(error.message, '頁面版本過舊，請重新整理');
    assert.deepEqual(JSON.parse(JSON.stringify(error.details)), [{ code: 'CONFIG_PAGE_STALE' }], '沒有 path：舊模組的 fallback 會把 path 接在句尾');
    return true;
  });
  // 其他不支援的欄位維持原本的代碼（由頁面翻成白話）
  const other = clone(current.config); other.supply.weightTriggerPercent = 66;
  const noWeight = { editable: true, capabilities: { ...execution.capabilities, 'supply.weightTriggerPercent': 'UNSUPPORTED' } };
  execution.capabilities = noWeight.capabilities;
  await assert.rejects(run(account, { config: other, expectedRevision: 2 }), (error) => {
    assert.equal(error.message, 'CONFIG_EXECUTOR_UNAVAILABLE');
    assert.deepEqual(JSON.parse(JSON.stringify(error.details)).map((row) => row.path), ['supply.weightTriggerPercent']);
    return true;
  });
  execution.capabilities = m1ConfigExecutionCapabilities(true, true, true, true);
  assert.deepEqual(saved, [], '被拒絕就不寫檔');
  const fresh = clone(current.config); fresh.supply.weightTriggerPercent = 75;
  const result = await run(account, { config: fresh, expectedRevision: 2 });
  assert.equal(result.config.supply.weightTriggerPercent, 75);
  assert.equal(saved.length, 1);
});

test('hunt-settings-model：預設畫面、存檔都不再有 supply.enabled，舊檔的值不影響畫面', () => {
  assert.equal(Object.hasOwn(defaultHuntView().supply, 'enabled'), false);
  const config = defaultCanonicalConfig(0);
  const view = viewFromConfig(config);
  assert.equal(Object.hasOwn(view.supply, 'enabled'), false);
  const legacy = clone(config); legacy.supply.enabled = false;
  assert.deepEqual(viewFromConfig(legacy), view, '殘留的 enabled 不會影響補給頁');
  const next = applyViewToConfig(config, { ...view, supply: { ...view.supply, weight: 70 } }).config;
  assert.equal(Object.hasOwn(next.supply, 'enabled'), false, '存檔不會寫出 supply.enabled');
  assert.equal(next.supply.weightTriggerPercent, 70);
});

test('W2 刪讀取守門：舊檔讀值不轉換，revision 與檔案位元組不變（看的路徑不寫）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'supply-switch-'));
  try {
    const path = canonicalConfigPath(root, 11, 22);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, JSON.stringify(oldOffConfig(), null, 2) + '\n');
    const bytes = await readFile(path);
    const mtime = (await stat(path)).mtimeMs;
    const loaded = await loadCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: 22, persistMigration: true });
    assert.deepEqual(loaded.config, oldOffConfig(), '不再執行記憶體轉換');
    assert.equal(loaded.config.supply.enabled, false);
    assert.equal(loaded.config.revision, 5);
    assert.deepEqual(loaded.config.supply.services.buy.rules, oldOffConfig().supply.services.buy.rules);
    assert.equal(sha(await readFile(path)), sha(bytes), '檔案沒有被寫');
    assert.equal((await stat(path)).mtimeMs, mtime);
    // 儲存只前進一個版本；W2 由部署遷移清理舊資料，不靠讀取守門。
    const edited = clone(loaded.config); edited.supply.weightTriggerPercent = 65;
    const saved = await saveCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: 22, config: edited, expectedRevision: loaded.config.revision });
    assert.equal(saved.config.revision, 6);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).supply.enabled, false);
    // 儲存後舊版本號（5）仍會得到版本衝突，不會被默默吃掉
    await assert.rejects(saveCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: 22, config: edited, expectedRevision: 5 }),
      (error) => error.code === 'CONFIG_REVISION_CONFLICT');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('W2 刪讀取守門：enabled:true 與乾淨檔案都照保存值讀取', async () => {
  const root = await mkdtemp(join(tmpdir(), 'supply-switch-'));
  try {
    const on = oldOffConfig(); on.supply.enabled = true;
    const path = canonicalConfigPath(root, 11, 23);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, JSON.stringify(on));
    const loaded = await loadCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: 23, persistMigration: true });
    assert.deepEqual(loaded.config, on);
    assert.equal(loaded.config.supply.enabled, true);
    assert.deepEqual(loaded.config.supply.services.buy.rules, on.supply.services.buy.rules);
    const clean = defaultCanonicalConfig(4);
    const cleanPath = canonicalConfigPath(root, 11, 24);
    await mkdir(join(cleanPath, '..'), { recursive: true });
    await writeFile(cleanPath, JSON.stringify(clean));
    assert.deepEqual((await loadCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: 24 })).config, clean);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('舊 OpenKore 遷移：supply-cycle.json enabled:false → 所有採購列停用；enabled 不再寫進新設定', () => {
  const off = migrateLegacyConfig({ supplyCycle: { enabled: false, returnWeight: 60, redPotionMin: 7, redPotionMax: 30 } });
  assert.equal(Object.hasOwn(off.config.supply, 'enabled'), false);
  assert.deepEqual(off.config.supply.services.buy.rules.map((row) => [row.item, row.disabled, row.minAmount, row.maxAmount]), [['501', true, 7, 30]]);
  assert.equal(off.config.supply.weightTriggerPercent, 60);
  assert.ok(off.migration.mappings.some((row) => row.legacy === 'supply-cycle.json.enabled'));
  assert.equal(off.migration.unmapped.some((text) => text.includes('enabled')), false);
  const on = migrateLegacyConfig({ supplyCycle: { enabled: true, returnWeight: 60 } });
  assert.equal(Object.hasOwn(on.config.supply, 'enabled'), false);
  assert.deepEqual(on.config.supply.services.buy.rules.map((row) => row.disabled), [false]);
  assert.deepEqual(validateCanonicalConfig(off.config), []);
});

test('OpenKore 預覽：沒有總開關，存倉／販售／採購只看各自的 enabled', () => {
  const config = defaultCanonicalConfig(0);
  const text = canonicalToOpenKorePreview(config).configText;
  assert.match(text, /^storageAuto 1$/m);
  assert.doesNotMatch(text, /^storageAuto 0$/m);
  const lines = text.split('\n');
  const buy = lines.indexOf(lines.find((line) => line.startsWith('buyAuto 501')));
  assert.equal(lines[buy + lines.slice(buy).findIndex((line) => line.includes('disabled')) ], '\tdisabled 0');
  const next = clone(config); next.supply.services.buy.enabled = false;
  const disabled = canonicalToOpenKorePreview(next).configText.split('\n');
  const row = disabled.indexOf(disabled.find((line) => line.startsWith('buyAuto 501')));
  assert.equal(disabled[row + disabled.slice(row).findIndex((line) => line.includes('disabled'))], '\tdisabled 1');
});

test('舊補給循環表單設定 applySupplyCycleSettings 不再寫 supply.enabled', () => {
  const config = defaultCanonicalConfig(0);
  const next = applySupplyCycleSettings(config, { enabled: false, returnWeight: 70, store: true, sell: false, buy: true,
    redPotionMin: 5, redPotionMax: 20, rules: [] });
  assert.equal(Object.hasOwn(next.supply, 'enabled'), false);
  assert.equal(next.supply.weightTriggerPercent, 70);
});

// ---- Hunt Settings UI: the real module in a fake DOM ----
async function mountHuntSettings(config, capabilities, execution = {}) {
  const sheetHost = { className: '', innerHTML: '', addEventListener() {}, remove() {}, querySelectorAll: () => [] };
  const windowEvents = new EventTarget();
  globalThis.window = globalThis;
  globalThis.addEventListener = windowEvents.addEventListener.bind(windowEvents);
  globalThis.removeEventListener = windowEvents.removeEventListener.bind(windowEvents);
  globalThis.document = { createElement: () => sheetHost, body: { append() {} } };
  globalThis.fetch = async () => ({ ok: false });
  globalThis.dispatchEvent = windowEvents.dispatchEvent.bind(windowEvents);
  const handlers = {};
  const root = { innerHTML: '', dataset: {}, addEventListener: (type, handler) => { handlers[type] = handler; },
    querySelectorAll: () => [], querySelector: () => null };
  await import(`../ops/ro-stack/dashboard/hunt-settings.js?case=${Math.random()}`);
  await globalThis.GhostIslandHuntSettings.mount(root, {
    getContext: () => ({ classId: 0, inventory: [], skills: [] }),
    adapter: { getConfig: async () => ({ config, execution: { editable: true, capabilities, ...execution } }) },
  });
  // The player opens the supply tab (a real click on the tab button, routed through the module's own handler).
  handlers.click({ target: { matches: () => false, closest: () => ({ dataset: { tab: 'supply' }, disabled: false }) } });
  globalThis.dispatchEvent(new Event('pagehide'));
  return root.innerHTML;
}

test('補給頁：沒有「自動回世界樹補給」開關，摘要沒有「不自動補給」，可編輯判斷改看負重門檻能力', async () => {
  const capabilities = { 'supply.weightTriggerPercent': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' };
  const html = await mountHuntSettings(defaultCanonicalConfig(0), capabilities);
  assert.doesNotMatch(html, /supply\.enabled/);
  assert.doesNotMatch(html, /不自動補給/);
  assert.doesNotMatch(html, /自動回世界樹補給/);
  assert.match(html, /回世界樹補給/, '摘要仍說明補給條件');
  assert.doesNotMatch(html, /is-readonly/, '只宣告 supply.weightTriggerPercent 也可編輯');
  // 沒宣告負重門檻能力 → 唯讀（不再認 supply.enabled）
  const locked = await mountHuntSettings(defaultCanonicalConfig(0), { 'supply.enabled': 'SUPPORTED' });
  assert.match(locked, /is-readonly/);
});

// ---- Player screen: stage label and the dead legacy form ----
function stageHarness() {
  // The real label tables and the real function, cut from app.js (supplyStageLabels .. setSupplyCycle).
  const start = appSource.indexOf('const supplyStageLabels = ');
  const end = appSource.indexOf('\nfunction percentage(', start);
  assert.ok(start > 0 && end > start);
  const stage = { textContent: '' };
  const context = {
    $: (selector) => (selector === '#supplyStage' ? stage : null),
    document: {}, // the cut also holds the title-bar helpers; they are defined, never called here
  };
  const source = appSource.slice(start, end).replace('function setSupplyCycle(', 'function setSupplyCycleUnderTest(');
  runInNewContext(source + '\nglobalThis.run = setSupplyCycleUnderTest;', context);
  return { stage, run: (...args) => context.run(...args) };
}

test('「補給狀態」不再有「尚未啟用」：沒有開關，掛機循環一律顯示階段字或「掛機循環待命」', () => {
  const { stage, run } = stageHarness();
  // 舊帳號檔預設 enabled:false 的玩家今天會顯示「尚未啟用」；沒有開關後，同樣的畫面資料顯示階段字
  for (const live of [{}, undefined, null, { runtimePhase: 'AUTO_FARM' }]) {
    run(live);
    assert.equal(stage.textContent, '掛機循環待命');
  }
  run({ runtimePhase: 'SUPPLY' });
  assert.equal(stage.textContent, '補給中');
  run({ runtimePhase: 'AUTO_FARM', supplyCycle: { stage: 'buyAuto' } });
  assert.equal(stage.textContent, '購買補給品中');
  // app.js 真實的階段字表（m6：不是測試自訂的替身表）
  run({ runtimePhase: 'AUTO_FARM', supplyCycle: { stage: 'storageAuto' } });
  assert.equal(stage.textContent, '卡普拉存倉中');
  run({ runtimePhase: 'INVENTORY_MAINTENANCE' });
  assert.equal(stage.textContent, '背包整理中（存倉／販售）');
  run({ runtimePhase: 'INVENTORY_CAPACITY_BLOCKED' });
  assert.equal(stage.textContent, '背包受限，暫停攻擊');
  run({ runtimePhase: 'AUTO_FARM', supplyCycle: { stage: 'noSuchStage' } });
  assert.equal(stage.textContent, '掛機循環待命', '不認得的階段不外露代碼');
  assert.doesNotMatch(appSource, /尚未啟用/);
  assert.match(indexHtml, /<b id="supplyStage">掛機循環待命<\/b>/);
  assert.doesNotMatch(indexHtml, /尚未啟用/);
});

test('app.js：舊補給表單（死碼）整段刪除，不再有 /api/supply-cycle 呼叫與「回補給循環已關閉」', () => {
  for (const needle of ['/api/supply-cycle', '#supplyForm', '#supplyEnabled', '#saveSupply', '回補給循環已關閉', 'supplyRuleLabels', 'supplyRuleSignature', 'supplyCycleSettings'])
    assert.equal(appSource.includes(needle), false, needle);
  assert.equal(indexHtml.includes('supplyForm'), false);
});

test('dashboard.mjs：舊 /api/supply-cycle 的 SERVER_AGENT 分支（前端 0 呼叫）整段刪除；normalizeSupplyCycle 沒有 enabled', () => {
  const route = dashboardSource.indexOf("url.pathname === '/api/supply-cycle'");
  const routeEnd = dashboardSource.indexOf("url.pathname === '/api/grind-target'", route);
  const body = dashboardSource.slice(route, routeEnd);
  assert.ok(route > 0 && routeEnd > route);
  assert.doesNotMatch(body, /applySupplyCycleSettings|savePlayerConfig|SERVER_AGENT_OWNER/, 'SERVER_AGENT 分支已刪');
  assert.match(body, /LEGACY_OPENKORE_MIGRATION_REQUIRED/, '非隔離測試環境維持原本的 409');
  assert.match(body, /isolated-test/);
  assert.equal(dashboardSource.includes('applySupplyCycleSettings'), false);
  const start = dashboardSource.indexOf('const supplyCycleDefaults');
  const end = dashboardSource.indexOf('function replaceConfigLine', start);
  const context = {};
  runInNewContext(dashboardSource.slice(start, end) + '\nglobalThis.defaults = supplyCycleDefaults; globalThis.normalize = normalizeSupplyCycle;', context);
  assert.equal(Object.hasOwn(context.defaults, 'enabled'), false);
  for (const input of [{ enabled: false }, { enabled: true }, {}]) {
    assert.equal(Object.hasOwn(context.normalize(input), 'enabled'), false);
  }
  assert.doesNotThrow(() => context.normalize({ enabled: true, store: false, sell: false, buy: false }), '沒有總開關就沒有「至少啟用一項」的檢查');
});

const staleBody = { error: '頁面版本過舊，請重新整理', details: [{ code: 'CONFIG_PAGE_STALE' }] }; // 路由送出的樣子：{ error: error.message, details: error.details }

test('舊分頁被 422 擋下：新模組與「部署前就開著的舊模組（main 凍結複本）」都顯示白話「頁面版本過舊，請重新整理」，沒有英文碼', async () => {
  assert.ok(dashboardSource.includes('return json(response, 422, { error: error.message, details: error.details });'), '路由把 error.message 與 details 原樣送出');
  const { ConfigApiError: OldConfigApiError } = await import('./fixtures/main-supply-weight-api-a91d7cba6.mjs');
  for (const Api of [ConfigApiError, OldConfigApiError]) {
    const stale = new Api(422, staleBody);
    assert.equal(stale.message, '頁面版本過舊，請重新整理');
    assert.doesNotMatch(stale.message, /[A-Za-z_.]{4,}/, '畫面上沒有英文代碼或欄位路徑');
  }
  const other = new ConfigApiError(422, { error: 'CONFIG_EXECUTOR_UNAVAILABLE', details: [{ path: 'combat.profile', message: 'CONFIG_EXECUTOR_UNAVAILABLE' }] });
  assert.equal(other.message, '伺服器尚未支援百分比補給，設定未啟用', '其他路徑的 422 維持原句');
});

test('m2 /api/state 不再讀 supply-cycle.json、回應沒有頂層 supplyCycle（前端唯一讀者已刪）；farm-map 紅水檢查那條讀取不在此範圍', () => {
  const start = dashboardSource.indexOf("if (url.pathname === '/api/state') {");
  const end = dashboardSource.indexOf("if (url.pathname === '/api/rankings'", start);
  assert.ok(start > 0 && end > start);
  const route = dashboardSource.slice(start, end);
  assert.doesNotMatch(route, /readSupplyCycle/, '/api/state 每次請求不再讀 supply-cycle.json');
  assert.doesNotMatch(route, /supplyCycle/, '回應沒有頂層 supplyCycle（derived.supplyCycle 是 Native 推來的階段，不在這條路由組出）');
  assert.equal(/state\.supplyCycle|data\.supplyCycle/.test(appSource), false, '前端沒有人讀頂層 supplyCycle');
});

test('m6 退役跑不動的舊瀏覽器測試：檔案與 package.json 入口都已移除，scripts 底下沒有程式還在找已不存在的補給開關／表單元素', () => {
  const root = new URL('../', import.meta.url);
  for (const retired of ['scripts/test-supply-cycle-ui.mjs', 'scripts/test-hunt-settings-ui.mjs'])
    assert.equal(existsSync(new URL(retired, root)), false, `${retired} 已退役（需要憑證／8799 stub，本來就跑不起來）`);
  const pkg = readFileSync(new URL('package.json', root), 'utf8');
  assert.doesNotMatch(pkg, /test-supply-cycle-ui|test-hunt-settings-ui|test:supply-cycle-ui/);
  const stale = [];
  for (const name of readdirSync(new URL('scripts/', root))) {
    // the two excluded files assert that the elements are ABSENT; they are not looking for them
    if (!/\.mjs$/.test(name) || ['test-g211-supply-switch-removal.mjs', 'test-web-full-production-superset.mjs'].includes(name)) continue;
    const text = readFileSync(new URL(`scripts/${name}`, root), 'utf8');
    if (/#supplyForm|#supplyEnabled|data-k="supply\.enabled"/.test(text)) stale.push(name);
  }
  assert.deepEqual(stale, [], '這些測試還在找已刪除的元素');
});

test('m3/m4/M1 部署與回退手冊：N1 窗口從 W1 checkout 跑 DB 腳本、一句確定的檢查 SQL＋預期值、--restore-enabled 回退、正式 MariaDB 版本要先確認', () => {
  const runbookPath = 'docs/project-control/g211-supply-switch-w1-runbook.md';
  assert.ok(existsSync(new URL(`../${runbookPath}`, import.meta.url)), `${runbookPath} 存在`);
  const text = read(`../${runbookPath}`);
  assert.match(text, /W1 checkout|W1 分支（或 W1 合併後的 main）/, 'N1 窗口時正式 Web 還沒有這支腳本，必須從 W1 checkout 執行');
  assert.match(text, /npm ci|node_modules/, '腳本需要 mysql2：說明在哪裡取得依賴');
  // W1 熱修：MariaDB 12.3.3 的 JSON_VALUE 對布林 false 回 "0"（不是 "false"），舊檢查 SQL 對真正的布林 false 永遠 0 列＝假通過；
  // 改用 JSON_UNQUOTE(JSON_EXTRACT(...))：布林 false 與字串 "false" 都等於 'false'（上線實測，字面值，見手冊說明）。
  for (const path of ['$.supplyPolicy.enabled', '$._pendingFarmSwitch.supplyPolicy.enabled'])
    assert.ok(text.includes(`JSON_UNQUOTE(JSON_EXTRACT(target_rules,'${path}'))='false'`), `檢查 SQL 兩條路徑都用 JSON_UNQUOTE(JSON_EXTRACT())：${path}`);
  assert.doesNotMatch(text, /JSON_VALUE\(target_rules,[^)]*\)\s*=\s*'false'/, "JSON_VALUE(target_rules,…)='false' 抓不到布林 false，不得再當檢查 SQL");
  assert.match(text, /回傳字串 `"0"`/, '手冊說明為什麼不用 JSON_VALUE');
  assert.match(text, /預期[^\n]*0 列/, '寫明預期值');
  assert.match(text, /NOT_BOOLEAN/, '字串 "false" 的處理（腳本跳過並列出）');
  assert.match(text, /--target=config --instances-root=<dir> --restore-enabled/, 'W1 單獨回退的指令');
  assert.match(text, /SELECT VERSION\(\)/, '部署前要中控確認正式 MariaDB 版本');
});
