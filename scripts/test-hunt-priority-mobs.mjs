// G8L-287 包 B（Web）：優先攻擊清單。合約見工作資料夾 CONTRACT.md：huntSafety.priorityMobIds＝0..64 個不重複正整數 mob id，
// 陣列順序＝優先度（OpenKore priority.txt，越上面越優先）；與 avoidMobIds 互斥；目前正式 Native 不認得，故沒有能力旗標
// PA_HUNT_PRIORITY_V1_ENABLED=1 時不送也不顯示，清單空時任何情況都不送（送出內容與現在逐位元組相同）。
// 期望值出自工作單／PLAN §一 F4 與 Native hunt_safety.hpp:103-118 的 avoid 形狀，不是從被測程式輸出抄來。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { defaultCanonicalConfig, validateHuntSafety, HUNT_SAFETY_DEFAULTS } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { applyViewToConfig, viewFromConfig, defaultHuntView } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { avoidMobsEditPayload, huntListEditRules, huntSafetyPayload, resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const FLAG = 'PA_HUNT_PRIORITY_V1_ENABLED';
const range = (n, from = 1000) => Array.from({ length: n }, (_, i) => from + i);
const safety = (extra) => ({ ...HUNT_SAFETY_DEFAULTS, buffItems: [], deathGuard: { count: 3, windowMinutes: 10 }, ...extra });
const withLists = (extra) => { const c = defaultCanonicalConfig(0); c.combat.huntSafety = safety(extra); return c; };
const safe = { huntSafety: true };
// 只在 fn 期間設定環境旗標（測預設參數真的讀旗標），結束一定還原。
async function withFlag(value, fn) {
  const before = process.env[FLAG];
  if (value === undefined) delete process.env[FLAG]; else process.env[FLAG] = value;
  try { return await fn(); } finally { if (before === undefined) delete process.env[FLAG]; else process.env[FLAG] = before; }
}

test('schema：缺鍵＝空；0..64 筆合法；上限、重複、無效編號、與避開重疊都整包拒絕', () => {
  assert.equal(validateHuntSafety(safety({})), true, '舊設定沒有 priorityMobIds 照樣通過');
  for (const ids of [[], [1], [2147483647], range(64)]) assert.equal(validateHuntSafety(safety({ priorityMobIds: ids })), true, JSON.stringify(ids).slice(0, 30));
  const bad = [range(65), [5, 5], [0], [-1], [1.5], ['7'], [null], [true], [2147483648], [{}], [[1]], 'x', null, 7, {}, { 0: 1, length: 1 }];
  for (const ids of bad) assert.equal(validateHuntSafety(safety({ priorityMobIds: ids })), false, JSON.stringify(ids)?.slice(0, 30));
  assert.equal(validateHuntSafety(safety({ avoidMobIds: [1002], priorityMobIds: [1080, 1002] })), false, '同一隻不能同時在兩邊');
  assert.equal(validateHuntSafety(safety({ avoidMobIds: [1002], priorityMobIds: [1080] })), true, '不重疊可以並存');
  assert.equal(validateHuntSafety(safety({ avoidMobIds: [5, 5], priorityMobIds: [1] })), false, '避開清單壞了整包拒絕');
  const proto = JSON.parse('{"butterflyBelowPercent":20,"mobbedEscapeCount":3,"mvpAvoid":2,"deathGuard":null,"buffItems":[],"__proto__":{"priorityMobIds":[1]}}');
  assert.equal(validateHuntSafety(proto) && Object.hasOwn(proto, 'priorityMobIds'), false, '原型鍵不能冒充清單');
  // 伺服器寫入閘門：重疊／超量被擋成 combat.huntSafety（頁面顯示「設定未儲存」），不是默默丟掉。
  const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, true, false, true) };
  const base = defaultCanonicalConfig(0);
  assert.deepEqual(configWriteAdmission(base, withLists({ priorityMobIds: [1002, 1080] }), execution), { ok: true, unsupportedPaths: [] });
  for (const extra of [{ priorityMobIds: range(65) }, { priorityMobIds: [7, 7] }, { priorityMobIds: [0] }, { avoidMobIds: [9], priorityMobIds: [9] }])
    assert.deepEqual(configWriteAdmission(base, withLists(extra), execution).unsupportedPaths, ['combat.huntSafety'], JSON.stringify(extra).slice(0, 40));
});

test('能力旗標：只有 huntSafety 與 priority 都背書時才列出 combat.huntSafety.priorityMobIds；預設讀環境變數', async () => {
  const has = (caps) => caps['combat.huntSafety.priorityMobIds'] === 'SUPPORTED';
  assert.equal(has(m1ConfigExecutionCapabilities(true, true, true, false, true)), true);
  assert.equal(has(m1ConfigExecutionCapabilities(true, true, true, false, false)), false);
  assert.equal(has(m1ConfigExecutionCapabilities(true, true, false, false, true)), false, '沒有 huntSafety 就沒有優先清單');
  assert.deepEqual(m1ConfigExecutionCapabilities(false, true, true, false, true), {});
  await withFlag('1', () => assert.equal(has(m1ConfigExecutionCapabilities(true, true, true)), true));
  for (const value of [undefined, '0', 'true', ''])
    await withFlag(value, () => assert.equal(has(m1ConfigExecutionCapabilities(true, true, true)), false, String(value)));
});

test('model：往返；去重、上限 64、無效編號被丟；空清單不留鍵；未背書時保留原值', () => {
  const base = defaultCanonicalConfig(0);
  assert.deepEqual(defaultHuntView().combat.priority, []);
  assert.deepEqual(viewFromConfig(base).combat.priority, []);
  const view = viewFromConfig(base);
  view.combat.priority = [1080, 1002];
  const saved = applyViewToConfig(base, view, safe).config;
  assert.deepEqual(saved.combat.huntSafety.priorityMobIds, [1080, 1002], '順序＝優先度，原樣保留');
  assert.deepEqual(viewFromConfig(saved).combat.priority, [1080, 1002]);
  view.combat.priority = [7, 7, 8, 0, -3, 2.5, 'x', null, 2147483648, 9];
  assert.deepEqual(applyViewToConfig(base, view, safe).config.combat.huntSafety.priorityMobIds, [7, 8, 9]);
  view.combat.priority = range(70);
  assert.deepEqual(applyViewToConfig(base, view, safe).config.combat.huntSafety.priorityMobIds, range(64));
  view.combat.priority = [];
  assert.equal(Object.hasOwn(applyViewToConfig(saved, view, safe).config.combat.huntSafety, 'priorityMobIds'), false, '清空＝移除鍵');
  view.combat.priority = [5];
  assert.deepEqual(applyViewToConfig(saved, view, { huntSafety: false }).config.combat.huntSafety, saved.combat.huntSafety, '未背書不寫入');
  view.combat.avoid = [5];
  const overlap = applyViewToConfig(base, view, safe).config;
  assert.deepEqual([overlap.combat.huntSafety.avoidMobIds, overlap.combat.huntSafety.priorityMobIds], [[5], [5]], 'model 不默默丟掉');
  assert.equal(validateHuntSafety(overlap.combat.huntSafety), false, '重疊交給驗證擋下');
});

const profileOf = (config, huntSafety = true) => resolveFarmExecutionProfile(config, { skillEnabled: false, survivalEnabled: true }, { huntSafety });

test('start_farm payload：清單空時與現在逐位元組相同；旗標關不送；旗標開且非空才送（複本）', async () => {
  const today = JSON.stringify(profileOf(withLists({ avoidMobIds: [1002] })));
  await withFlag('1', () => {
    assert.equal(JSON.stringify(profileOf(withLists({ avoidMobIds: [1002], priorityMobIds: [] }))), today, '旗標開＋空清單＝現在的位元組');
    assert.equal(JSON.stringify(profileOf(withLists({ avoidMobIds: [1002] }))), today);
    const ids = [1080, 1063];
    const payload = huntSafetyPayload(withLists({ priorityMobIds: ids }));
    assert.deepEqual(payload.priorityMobIds, ids);
    assert.notEqual(payload.priorityMobIds, ids, '送出的是複本');
    assert.deepEqual(profileOf(withLists({ priorityMobIds: ids })).payload.huntSafety.priorityMobIds, ids);
    assert.equal(Object.hasOwn(profileOf(withLists({ priorityMobIds: ids }), false).payload, 'huntSafety'), false, 'huntSafety 未背書整段不送');
    assert.equal(Object.hasOwn(huntSafetyPayload(withLists({ priorityMobIds: [5, 5] })), 'priorityMobIds'), false, '壞清單不送');
  });
  for (const value of [undefined, '0', 'yes']) await withFlag(value, () => {
    assert.equal(JSON.stringify(profileOf(withLists({ avoidMobIds: [1002], priorityMobIds: [1080] }))), today, 'Native 未支援：非空也不送 ' + value);
  });
  assert.equal(Object.hasOwn(huntSafetyPayload(withLists({ priorityMobIds: [1] }), { priority: false }), 'priorityMobIds'), false);
  assert.deepEqual(huntSafetyPayload(withLists({ priorityMobIds: [1] }), { priority: true }).priorityMobIds, [1]);
});

test('掛機中即時套用的 payload：空清單時恰為現在的 {avoidMobIds}；有變才送；清空送 []；旗標關照舊', async () => {
  const map = 'prt_fild08';
  const rules = (saved, running, priority) => huntListEditRules(map, saved, running, { priority });
  const today = JSON.stringify(avoidMobsEditPayload(map, [1002]));
  assert.equal(JSON.stringify(rules({ avoidMobIds: [1002] }, {}, true)), today, '兩邊都沒有優先清單＝逐位元組相同');
  assert.equal(JSON.stringify(rules({ avoidMobIds: [1002], priorityMobIds: [] }, { priorityMobIds: [] }, true)), today);
  assert.deepEqual(rules({ priorityMobIds: [1080] }, {}, true), { targetMap: map, huntSafety: { avoidMobIds: [], priorityMobIds: [1080] } }, '只改優先清單也送，兩鍵都帶');
  assert.deepEqual(rules({ avoidMobIds: [1], priorityMobIds: [2] }, { avoidMobIds: [1], priorityMobIds: [2] }, true), null, '與 Native 現行相同不送');
  assert.deepEqual(rules({ avoidMobIds: [1] }, { avoidMobIds: [1], priorityMobIds: [2] }, true), { targetMap: map, huntSafety: { avoidMobIds: [1], priorityMobIds: [] } }, '清空送明確的空陣列');
  assert.deepEqual(rules({ avoidMobIds: [1], priorityMobIds: [3, 2] }, { avoidMobIds: [1], priorityMobIds: [2, 3] }, true).huntSafety.priorityMobIds, [3, 2], '順序變了也算變');
  assert.deepEqual(rules({ avoidMobIds: [7], priorityMobIds: [2] }, { avoidMobIds: [1], priorityMobIds: [2] }, true), { targetMap: map, huntSafety: { avoidMobIds: [7], priorityMobIds: [2] } });
  assert.equal(rules({ avoidMobIds: [1], priorityMobIds: [2] }, { avoidMobIds: [1] }, false), null, '旗標關：只改優先清單不送');
  assert.equal(JSON.stringify(rules({ avoidMobIds: [1002], priorityMobIds: [2] }, {}, false)), today, '旗標關：照現在只送避開');
  assert.equal(rules(undefined, undefined, true), null, '缺 huntSafety 兩邊都空');
  await withFlag('1', () => assert.deepEqual(huntListEditRules(map, { priorityMobIds: [9] }, {}).huntSafety.priorityMobIds, [9], '預設讀旗標'));
  await withFlag(undefined, () => assert.equal(huntListEditRules(map, { priorityMobIds: [9] }, {}), null));
  const ids = [4]; const copy = avoidMobsEditPayload(map, [], ids); ids.push(5);
  assert.deepEqual(copy.huntSafety.priorityMobIds, [4], '複本');
});

// ---- 伺服器：存檔後立即生效（真函式從 dashboard.mjs 切出來跑，Native 只換成記錄用替身）----
const dashboardSource = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
function server(ownership) {
  const start = dashboardSource.indexOf('async function queueActiveFarmAvoidUpdate(');
  const end = dashboardSource.indexOf('\n}\n', start) + 3;
  const calls = [];
  const run = runInNewContext(dashboardSource.slice(start, end) + '\nqueueActiveFarmAvoidUpdate', {
    huntSafetyCommandEnabled: () => true, isDeepStrictEqual, huntListEditRules, randomUUID: () => '33333333-3333-4333-8333-333333333333',
    getOwnershipStatus: async () => ownership,
    queueOwnershipCommand: async (...args) => { calls.push(args); return { commandId: args[2].commandId, status: 'QUEUED' }; },
  });
  return { run, calls };
}
const farming = (huntSafety) => ({ agentMode: 'AUTO_FARM', targetMap: 'prt_fild08', revision: 9, targetRules: { huntSafety } });

test('伺服器：掛機中只改優先清單 → 立即排入 start_farm；旗標關不排；待機中不排', async () => {
  const account = { accountId: 3, characterId: 7 };
  await withFlag('1', async () => {
    const live = server(farming({ avoidMobIds: [1002] }));
    assert.equal((await live.run(account, withLists({ avoidMobIds: [1002], priorityMobIds: [1080] }))).status, 'QUEUED');
    assert.deepEqual(JSON.parse(JSON.stringify(live.calls[0][4])), { avoidEdit: true, rules: { targetMap: 'prt_fild08', huntSafety: { avoidMobIds: [1002], priorityMobIds: [1080] } } });
    const idle = server({ ...farming({}), agentMode: 'PERSISTENT_IDLE' });
    assert.equal(await idle.run(account, withLists({ priorityMobIds: [1080] })), null); assert.equal(idle.calls.length, 0);
  });
  const off = server(farming({ avoidMobIds: [1002] }));
  assert.equal(await off.run(account, withLists({ avoidMobIds: [1002], priorityMobIds: [1080] })), null, 'Native 未支援：不送會被拒的編輯');
  assert.equal(off.calls.length, 0);
});

// ---- 真瀏覽器：靜態 dashboard 檔案，不接後端／Native／帳號 ----
const MAP = 'test_map';
const MONSTERS = [
  { id: 1002, name: '波利', level: 1, count: 40, isMvp: false, isBoss: false, isResource: false },
  { id: 1080, name: '綠色植物', level: 1, count: 12, isMvp: false, isBoss: false, isResource: true },
  { id: 1038, name: '奧希里斯', level: 60, count: 1, isMvp: true, isBoss: true, isResource: false },
  { id: 1100, name: '小頭目', level: 30, count: 2, isMvp: false, isBoss: true, isResource: false },
];
const caps = (priority, huntSafety = true) => ({ 'supply.weightTriggerPercent': 'SUPPORTED', ...(huntSafety ? { 'combat.huntSafety': 'SUPPORTED' } : {}),
  ...(priority ? { 'combat.huntSafety.priorityMobIds': 'SUPPORTED' } : {}) });

async function withPage(viewport, fn) {
  const { startServer, openPage, PHONE } = await import('./lib/top-bar-browser-checks.mjs');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const srv = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, srv, viewport ?? PHONE);
    await page.route(`**/ro/data/map-info/${MAP}.json*`, (route) => route.fulfill({ json: { id: MAP, monsters: MONSTERS } }));
    await fn(page);
    assert.deepEqual(page.errors, [], '頁面不得有 JS 錯誤');
    await page.close();
  } finally { await browser.close(); await new Promise((resolve) => srv.close(resolve)); }
}
const mount = (page, { stored, priority = true, huntSafety = true, apply = null } = {}) => page.evaluate(async ({ stored, apply, execution }) => {
  const { defaultCanonicalConfig } = await import('/config-schema.mjs');
  await import('/hunt-settings.js');
  const config = stored ?? defaultCanonicalConfig(0);
  window.__puts = [];
  const adapter = { getConfig: async () => ({ config, execution }),
    putConfig: async (request) => {
      window.__puts.push(JSON.parse(JSON.stringify(request)));
      const body = { config: { ...request.config, revision: (request.expectedRevision ?? 0) + 1 }, execution };
      if (apply) {
        const commandId = '44444444-4444-4444-8444-444444444444';
        body.avoidApply = { commandId, charId: 7, status: 'QUEUED' };
        setTimeout(() => StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'start_farm', status: apply.status, reasonCode: apply.reason ?? null } }), 20);
      }
      return body;
    } };
  await GhostIslandHuntSettings.mount(document.querySelector('#configEditor'), { getContext: () => ({ characterId: 7, classId: 0, skills: [], inventory: [], grindMap: 'test_map' }), adapter });
}, { stored, apply, execution: { editable: true, applied: true, capabilities: caps(priority, huntSafety) } });
const click = (page, selector) => page.locator(selector).evaluate((node) => node.click());
const openSheet = async (page, kind) => { await click(page, `[data-sheet="${kind}"]`); await page.waitForSelector(`[data-pick="${kind}"]`); };
const sheetText = (page) => page.evaluate(() => document.querySelector('.hs-sheet-host')?.innerText ?? '');
const chips = (page, kind) => page.locator(`[data-un${kind}]`).evaluateAll((nodes, k) => nodes.map((n) => Number(n.dataset['un' + k])), kind);
const status = (page) => page.evaluate(() => document.querySelector('.hs-status')?.textContent ?? '');

test('UI：Native 未支援時不顯示優先攻擊；支援時在避開清單旁、文案繁中寫明打我的怪先處理', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { priority: false, stored: withLists({ priorityMobIds: [1002] }) });
    assert.equal(await page.locator('[data-sheet="priority"]').count(), 0, '沒有能力旗標不顯示面板');
    assert.equal(await page.locator('[data-sheet="avoid"]').count(), 1);
    await openSheet(page, 'avoid'); await click(page, '[data-pick="avoid"][data-id="1080"]'); await click(page, '[data-close-sheet]');
    await click(page, '[data-save]');
    await page.waitForFunction(() => /已儲存/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    assert.deepEqual((await page.evaluate(() => window.__puts))[0].config.combat.huntSafety.priorityMobIds, [1002], '隱藏時保留已存的清單');
  });
  await withPage(null, async (page) => {
    await mount(page, { huntSafety: false });
    assert.equal(await page.locator('[data-sheet="priority"]').count(), 0, '只背書優先清單、沒背書 huntSafety 也不顯示');
  });
  await withPage(null, async (page) => {
    await mount(page);
    const row = page.locator('[data-sheet="priority"]').locator('xpath=ancestor::div[contains(@class,"hs-row")]');
    const text = await row.innerText();
    assert.match(text, /優先攻擊的怪物[\s\S]*已選 0 \/ 64 種[\s\S]*正在攻擊你的怪物仍會先處理/);
    const order = await page.locator('[data-sheet]').evaluateAll((nodes) => nodes.map((n) => n.dataset.sheet));
    assert.equal(order.indexOf('priority'), order.indexOf('avoid') + 1, '緊接在避開清單旁');
    await openSheet(page, 'priority');
    const sheet = await sheetText(page);
    assert.match(sheet, /選擇優先攻擊的怪物/); assert.match(sheet, /正在攻擊你的怪物仍會先處理/);
    const names = await page.locator('[data-pick="priority"] .hs-txt b').allInnerTexts();
    assert.deepEqual(names, ['波利', '綠色植物', '小頭目', '奧希里斯'], '怪物名用繁中');
    assert.doesNotMatch(sheet.replace(/MVP|Boss|Lv/g, ''), /[A-Za-z]/, '文案不出英文（MVP／Boss／Lv 為避開清單既有共用標籤）');
    assert.equal(await page.locator('[data-pick="priority"][data-id="1038"]').isDisabled(), true, 'MVP 與避開清單同樣鎖定');
  });
});

test('UI：加入與移除、順序＝加入順序、上限 64、和避開清單互斥（移過去並說明）', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { stored: withLists({ avoidMobIds: [1002, 1038] }) });
    await openSheet(page, 'priority');
    assert.match(await page.locator('[data-pick="priority"][data-id="1002"]').innerText(), /目前在避開清單，選了會移到優先攻擊/);
    assert.doesNotMatch(await page.locator('[data-pick="priority"][data-id="1038"]').innerText(), /選了會移到/, 'MVP 鎖定，不提示移動');
    assert.doesNotMatch(await page.locator('[data-pick="priority"][data-id="1100"]').innerText(), /選了會移到/, '不在避開清單的怪不提示');
    await page.locator('[data-pick="priority"][data-id="1038"]').evaluate((node) => { node.disabled = false; node.click(); });
    assert.match(await sheetText(page), /已選 0 \/ 64 種/, '竄改按鈕也加不進 MVP');
    await click(page, '[data-pick="priority"][data-id="1100"]');
    await click(page, '[data-pick="priority"][data-id="1002"]');
    assert.match(await sheetText(page), /「波利」已從避開的怪物移到優先攻擊（同一隻怪只能在其中一邊）/);
    assert.match(await sheetText(page), /已選 2 \/ 64 種/);
    await click(page, '[data-close-sheet]'); await openSheet(page, 'priority');
    assert.doesNotMatch(await sheetText(page), /已從/, '重開選單不留上次的移動說明');
    await click(page, '[data-pick="priority"][data-id="1100"]'); // 再點＝取消
    await click(page, '[data-pick="priority"][data-id="1100"]'); // 重新加入排到最後
    await click(page, '[data-close-sheet]');
    assert.deepEqual(await chips(page, 'priority'), [1002, 1100]);
    assert.deepEqual(await chips(page, 'avoid'), [1038], '波利從避開移走');
    // 反方向：避開清單選優先清單裡的怪也會移過去並說明。
    await openSheet(page, 'avoid');
    assert.match(await page.locator('[data-pick="avoid"][data-id="1100"]').innerText(), /目前在優先攻擊，選了會移到避開/);
    await click(page, '[data-pick="avoid"][data-id="1100"]');
    assert.match(await sheetText(page), /「小頭目」已從優先攻擊移到避開的怪物/);
    await click(page, '[data-close-sheet]');
    assert.deepEqual([await chips(page, 'priority'), await chips(page, 'avoid')], [[1002], [1038, 1100]]);
    await click(page, '[data-unpriority="1002"]');
    assert.deepEqual(await chips(page, 'priority'), []);
  });
  await withPage(null, async (page) => {
    await mount(page, { stored: withLists({ priorityMobIds: range(64, 5000) }) });
    await openSheet(page, 'priority');
    assert.match(await sheetText(page), /已選 64 \/ 64 種/);
    assert.equal(await page.locator('[data-pick="priority"][data-id="1002"]').isDisabled(), true);
    await page.locator('[data-pick="priority"][data-id="1002"]').evaluate((node) => { node.disabled = false; node.click(); });
    assert.match(await sheetText(page), /已選 64 \/ 64 種/, '竄改按鈕也加不進第 65 隻');
  });
});

test('UI 存檔：待機中帶 priorityMobIds；掛機中等結果推送顯示「優先攻擊清單已立即生效」', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { apply: { status: 'CONFIRMED' } });
    await openSheet(page, 'priority'); await click(page, '[data-pick="priority"][data-id="1080"]'); await click(page, '[data-pick="priority"][data-id="1002"]');
    await click(page, '[data-close-sheet]'); await click(page, '[data-save]');
    await page.waitForFunction(() => /立即生效/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    assert.deepEqual((await page.evaluate(() => window.__puts))[0].config.combat.huntSafety.priorityMobIds, [1080, 1002]);
    assert.match(await status(page), /優先攻擊清單已立即生效/);
  });
  await withPage(null, async (page) => {
    await mount(page, { apply: { status: 'REJECTED', reason: 'STALE_REVISION' } });
    await openSheet(page, 'avoid'); await click(page, '[data-pick="avoid"][data-id="1080"]'); await click(page, '[data-close-sheet]');
    await openSheet(page, 'priority'); await click(page, '[data-pick="priority"][data-id="1002"]'); await click(page, '[data-close-sheet]');
    await click(page, '[data-save]');
    await page.waitForFunction(() => /已儲存，但/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    assert.match(await status(page), /避開與優先攻擊清單尚未套用，請再儲存一次/);
  });
});

test('截圖：390／430 寬，實際加入與移除', { timeout: 120000 }, async () => {
  const dir = process.env.PRIORITY_SHOT_DIR; if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const head = process.env.PRIORITY_SHOT_HEAD ?? '';
  for (const width of [390, 430]) {
    await withPage({ width, height: 805, mobile: true, insets: { top: 0, bottom: 34, left: 0, right: 0 } }, async (page) => {
      await mount(page, { stored: withLists({ avoidMobIds: [1002] }) });
      const stamp = () => page.evaluate((text) => { let n = document.querySelector('#shot-head'); if (!n) { n = document.createElement('div'); n.id = 'shot-head';
        n.style.cssText = 'position:fixed;right:4px;bottom:2px;font:10px monospace;color:#fff;background:#0008;padding:1px 3px;z-index:2147483647'; document.body.append(n); } n.textContent = text; }, head);
      await page.locator('[data-tab="hunt"]').first().evaluate((node) => node.click()).catch(() => {});
      await page.locator('[data-subtab="settings"]').evaluate((node) => node.click()).catch(() => {});
      await openSheet(page, 'priority');
      await click(page, '[data-pick="priority"][data-id="1100"]'); await click(page, '[data-pick="priority"][data-id="1002"]');
      await stamp(); await page.screenshot({ path: `${dir}/priority-${width}-1-sheet-added-moved.png` });
      await click(page, '[data-close-sheet]');
      await page.locator('[data-sheet="priority"]').scrollIntoViewIfNeeded({ timeout: 5000 });
      await stamp(); await page.screenshot({ path: `${dir}/priority-${width}-2-settings-two-chips.png` });
      await click(page, '[data-unpriority="1100"]');
      await page.locator('[data-sheet="priority"]').scrollIntoViewIfNeeded({ timeout: 5000 });
      await stamp(); await page.screenshot({ path: `${dir}/priority-${width}-3-removed.png` });
    });
  }
});
