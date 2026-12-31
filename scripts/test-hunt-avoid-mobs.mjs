// G8L-211 避開怪物清單（Web P2）。Native 合約：huntSafety.avoidMobIds = 1..64 個不重複正整數 mob id（Native REPORT §五）。
// 期望值出自 Native REPORT／使用者裁定（上限 64、MVP 鎖定、植物可選、掛機中最小 payload），不是從被測程式輸出抄來。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { defaultCanonicalConfig, validateCanonicalConfig, validateHuntSafety, resolveHuntSafety, HUNT_SAFETY_DEFAULTS, clone } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { applyViewToConfig, viewFromConfig, defaultHuntView } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { avoidMobsEditPayload, huntListEditRules, huntSafetyPayload, resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';

const range = (n, from = 1000) => Array.from({ length: n }, (_, i) => from + i);
const withAvoid = (ids) => { const c = defaultCanonicalConfig(0); c.combat.huntSafety = { ...HUNT_SAFETY_DEFAULTS, buffItems: [], deathGuard: { count: 3, windowMinutes: 10 }, avoidMobIds: ids }; return c; };
const safe = { huntSafety: true };

test('schema: 缺鍵＝空清單；0..64 筆合法；壞格式整包拒絕', () => {
  const base = defaultCanonicalConfig(0);
  assert.equal(validateCanonicalConfig(base).length, 0, '舊設定不含 avoidMobIds 照樣通過');
  assert.equal(validateHuntSafety(HUNT_SAFETY_DEFAULTS), true);
  for (const ids of [[], [1], [2147483647], range(64)]) assert.equal(validateHuntSafety(withAvoid(ids).combat.huntSafety), true, JSON.stringify(ids).slice(0, 30));
  const bad = [range(65), [5, 5], [0], [-1], [1.5], ['7'], [null], [true], [undefined], [2147483648], [{}], [[1]], 'x', null, 7, true, {}, { 0: 1, length: 1 }];
  for (const ids of bad) assert.equal(validateHuntSafety({ ...HUNT_SAFETY_DEFAULTS, buffItems: [], deathGuard: null, avoidMobIds: ids }), false, JSON.stringify(ids)?.slice(0, 30));
  // 原型鍵：不能讓 __proto__ / constructor 之類的名字冒充清單。
  const proto = JSON.parse('{"butterflyBelowPercent":20,"mobbedEscapeCount":3,"mvpAvoid":2,"deathGuard":null,"buffItems":[],"__proto__":{"avoidMobIds":[1]}}');
  assert.equal(validateHuntSafety(proto) && Object.hasOwn(proto, 'avoidMobIds'), false);
  assert.equal(validateHuntSafety({ ...HUNT_SAFETY_DEFAULTS, buffItems: [], deathGuard: null, constructor: 1 }), false, '未知鍵仍拒收');
  // 伺服器寫入前的閘門（configWriteAdmission）：合法清單放行，壞清單與沒背書的環境一律拒絕。
  const base2 = defaultCanonicalConfig(0), execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, true) };
  assert.deepEqual(configWriteAdmission(base2, withAvoid([1002, 1080]), execution), { ok: true, unsupportedPaths: [] });
  assert.deepEqual(configWriteAdmission(base2, withAvoid(range(64)), execution), { ok: true, unsupportedPaths: [] });
  for (const ids of [range(65), [5, 5], [0], ['7']])
    assert.deepEqual(configWriteAdmission(base2, withAvoid(ids), execution).unsupportedPaths, ['combat.huntSafety'], JSON.stringify(ids).slice(0, 30));
  assert.deepEqual(configWriteAdmission(base2, withAvoid([1002]), { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, false) }).unsupportedPaths, ['combat.huntSafety']);
  assert.deepEqual(resolveHuntSafety(withAvoid([5, 5])), HUNT_SAFETY_DEFAULTS, '壞清單不會被當成有效設定使用');
});

test('model：view ↔ config 往返；去重、上限 64、非法 id 被丟掉；空清單不留鍵', () => {
  const base = defaultCanonicalConfig(0);
  assert.deepEqual(defaultHuntView().combat.avoid, []);
  assert.deepEqual(viewFromConfig(base).combat.avoid, [], '舊設定缺鍵＝空');
  const view = viewFromConfig(base);
  view.combat.avoid = [1002, 1080, 1063];
  const saved = applyViewToConfig(base, view, safe).config;
  assert.deepEqual(saved.combat.huntSafety.avoidMobIds, [1002, 1080, 1063]);
  assert.equal(validateCanonicalConfig(saved).length, 0);
  assert.deepEqual(viewFromConfig(saved).combat.avoid, [1002, 1080, 1063]);
  view.combat.avoid = [7, 7, 8, 0, -3, 2.5, 'x', null, 9];
  assert.deepEqual(applyViewToConfig(base, view, safe).config.combat.huntSafety.avoidMobIds, [7, 8, 9]);
  view.combat.avoid = range(70);
  assert.deepEqual(applyViewToConfig(base, view, safe).config.combat.huntSafety.avoidMobIds, range(64), '超過 64 只留前 64');
  view.combat.avoid = [];
  assert.equal(Object.hasOwn(applyViewToConfig(saved, view, safe).config.combat.huntSafety, 'avoidMobIds'), false, '清空＝移除鍵');
  view.combat.avoid = [5];
  assert.deepEqual(applyViewToConfig(base, view, { huntSafety: false }).config.combat.huntSafety, base.combat.huntSafety, '伺服器未背書時不寫入');
});

test('payload 情境一（待機中開始掛機）：start_farm.huntSafety 帶 avoidMobIds；空清單與旗標關都不帶', () => {
  const ids = [1002, 1080, 1063];
  const profile = resolveFarmExecutionProfile(withAvoid(ids), { survivalEnabled: true, skillEnabled: false }, { huntSafety: true });
  assert.equal(profile.ok, true, profile.reason);
  assert.deepEqual(profile.payload.huntSafety.avoidMobIds, ids);
  assert.notEqual(profile.payload.huntSafety.avoidMobIds, ids, '送出的是複本');
  assert.deepEqual(Object.keys(profile.payload.huntSafety).sort(), ['avoidMobIds', 'buffItems', 'butterflyBelowPercent', 'deathGuard', 'mobbedEscapeCount', 'mvpAvoid']);
  assert.equal(Object.hasOwn(huntSafetyPayload(withAvoid([])), 'avoidMobIds'), false);
  assert.equal(Object.hasOwn(huntSafetyPayload(defaultCanonicalConfig(0)), 'avoidMobIds'), false);
  const off = resolveFarmExecutionProfile(withAvoid(ids), { survivalEnabled: true, skillEnabled: false }, { huntSafety: false });
  assert.equal(off.payload.huntSafety, undefined, '旗標關：payload 與 main 相同');
});

test('payload 情境二（掛機中存檔）：最小 payload 恰為 {targetMap, huntSafety:{avoidMobIds}}', () => {
  assert.deepEqual(avoidMobsEditPayload('prt_fild08', [1002, 1080]), { targetMap: 'prt_fild08', huntSafety: { avoidMobIds: [1002, 1080] } });
  assert.deepEqual(avoidMobsEditPayload('prt_fild08', []), { targetMap: 'prt_fild08', huntSafety: { avoidMobIds: [] } }, '清空要明確送空陣列');
  const ids = [1]; const payload = avoidMobsEditPayload('a', ids); ids.push(2);
  assert.deepEqual(payload.huntSafety.avoidMobIds, [1], '複本，不受後續修改影響');
});

test('文案：FARM_ALL_MONSTERS_AVOIDED 有繁中句（玩家看不到英文代碼）', () => {
  assert.match(String(ReasonText.known('FARM_ALL_MONSTERS_AVOIDED', 'base')), /全部被設為避開/);
});

// ---- 伺服器：掛機中存檔 → 排入最小 start_farm（真函式從 dashboard.mjs 切出來跑，Native 只換成記錄用替身）----
const dashboardSource = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
function avoidServer({ ownership, flag = true, queue = async (_a, _c, body) => ({ commandId: body.commandId, status: 'QUEUED' }) }) {
  const start = dashboardSource.indexOf('async function queueActiveFarmAvoidUpdate(');
  const end = dashboardSource.indexOf('\n}\n', start) + 3;
  assert.ok(start > 0 && end > start, '找不到 queueActiveFarmAvoidUpdate');
  const calls = [];
  const run = runInNewContext(dashboardSource.slice(start, end) + '\nqueueActiveFarmAvoidUpdate', {
    huntSafetyCommandEnabled: () => flag, isDeepStrictEqual, avoidMobsEditPayload, huntListEditRules, randomUUID: () => '22222222-2222-4222-8222-222222222222',
    getOwnershipStatus: async () => ownership,
    queueOwnershipCommand: async (...args) => { calls.push(args); return queue(...args); },
  });
  return { run, calls };
}
const farming = (avoid) => ({ agentMode: 'AUTO_FARM', targetMap: 'prt_fild08', revision: 41, targetRules: { huntSafety: { mvpAvoid: 2, ...(avoid ? { avoidMobIds: avoid } : {}) } } });
const account = { accountId: 3, characterId: 7 };

test('伺服器：掛機中清單有變 → 排入 start_farm，payload 恰為最小格式，且不當成開始掛機登記', async () => {
  const { run, calls } = avoidServer({ ownership: farming([1002]) });
  const result = await run(account, withAvoid([1002, 1080]));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { commandId: '22222222-2222-4222-8222-222222222222', charId: 7, status: 'QUEUED' });
  assert.equal(calls.length, 1);
  const [acct, charId, body, resolvedPayload, activation] = calls[0];
  assert.deepEqual([acct, charId], [account, 7]);
  assert.deepEqual(JSON.parse(JSON.stringify(body)), { action: 'start_farm', targetMap: 'prt_fild08', expectedRevision: 41, commandId: '22222222-2222-4222-8222-222222222222' });
  assert.equal(resolvedPayload, null);
  assert.deepEqual(JSON.parse(JSON.stringify(activation)), { avoidEdit: true, rules: { targetMap: 'prt_fild08', huntSafety: { avoidMobIds: [1002, 1080] } } });
});

test('伺服器：清空清單送明確的空陣列；與 Native 現行清單相同、待機中、旗標關、沒有目標地圖都不送', async () => {
  const clear = avoidServer({ ownership: farming([1002]) });
  await clear.run(account, defaultCanonicalConfig(0));
  assert.deepEqual(JSON.parse(JSON.stringify(clear.calls[0][4].rules)), { targetMap: 'prt_fild08', huntSafety: { avoidMobIds: [] } });
  const same = avoidServer({ ownership: farming([1002, 1080]) });
  assert.equal(await same.run(account, withAvoid([1002, 1080])), null); assert.equal(same.calls.length, 0);
  const none = avoidServer({ ownership: farming(null) });
  assert.equal(await none.run(account, defaultCanonicalConfig(0)), null); assert.equal(none.calls.length, 0, '兩邊都空＝不用送');
  const idle = avoidServer({ ownership: { ...farming([1]), agentMode: 'PERSISTENT_IDLE' } });
  assert.equal(await idle.run(account, withAvoid([5])), null); assert.equal(idle.calls.length, 0, '待機中：下次 start_farm 才帶');
  const off = avoidServer({ ownership: farming([1]), flag: false });
  assert.equal(await off.run(account, withAvoid([5])), null); assert.equal(off.calls.length, 0);
  const noMap = avoidServer({ ownership: { ...farming([1]), targetMap: null } });
  assert.equal(await noMap.run(account, withAvoid([5])), null); assert.equal(noMap.calls.length, 0);
});

test('伺服器：排入失敗不影響已儲存的設定，回報原因碼讓頁面顯示', async () => {
  const stale = avoidServer({ ownership: farming([1]), queue: async () => { throw Object.assign(new Error('stale_revision'), { publicCode: 'stale_revision' }); } });
  assert.deepEqual(JSON.parse(JSON.stringify(await stale.run(account, withAvoid([5])))), { commandId: null, error: 'stale_revision' });
  const unknown = avoidServer({ ownership: farming([1]), queue: async () => { throw new Error('x'); } });
  assert.equal((await unknown.run(account, withAvoid([5]))).error, 'x');
  const read = avoidServer({ ownership: null }); // 讀不到角色狀態＝例外也不能讓存檔失敗
  assert.deepEqual(JSON.parse(JSON.stringify(await read.run(account, withAvoid([5])))).commandId, null);
});

test('伺服器接線：savePlayerConfig 回傳 avoidApply；start_farm 走既有路徑，最小 payload 不經 buildCanonicalFarmRules、也不登記為開始掛機', () => {
  const save = dashboardSource.slice(dashboardSource.indexOf('async function savePlayerConfig('), dashboardSource.indexOf('\n}\n', dashboardSource.indexOf('async function savePlayerConfig(')));
  assert.match(save, /avoidApply: await queueActiveFarmAvoidUpdate\(account, result\.config\)/);
  assert.match(dashboardSource, /payloadObject = resolvedFarmActivation\?\.rules \?\? await buildCanonicalFarmRules\(/);
  assert.match(dashboardSource, /if \(action === 'start_farm' && !resolvedFarmActivation\?\.avoidEdit\) farmOperations\.recordActivation\(charId, commandId\)/);
});

// ---- 真瀏覽器：靜態 dashboard 檔案，不接後端／Native／帳號 ----
const MAP = 'test_map';
const MONSTERS = [
  { id: 1002, name: '波利', level: 1, count: 40, isMvp: false, isBoss: false, isResource: false },
  { id: 1080, name: '綠色植物', level: 1, count: 12, isMvp: false, isBoss: false, isResource: true },
  { id: 1038, name: '奧希里斯', level: 60, count: 1, isMvp: true, isBoss: true, isResource: false },
  { id: 1100, name: '小頭目', level: 30, count: 2, isMvp: false, isBoss: true, isResource: false },
  { id: 1002, name: '波利', level: 1, count: 3, isMvp: false, isBoss: false, isResource: false }, // 同一種怪出現第二次：只列一次
];
const EXECUTION = { editable: true, applied: true, capabilities: { 'supply.weightTriggerPercent': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' } };

async function withPage(viewport, fn) {
  const { startServer, openPage, PHONE } = await import('./lib/top-bar-browser-checks.mjs');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, viewport ?? PHONE);
    await page.route(`**/ro/data/map-info/${MAP}.json*`, (route) => route.fulfill({ json: { id: MAP, monsters: MONSTERS } }));
    await page.route('**/ro/data/map-info/broken_map.json*', (route) => route.fulfill({ status: 500, body: 'x' }));
    await fn(page);
    assert.deepEqual(page.errors, [], '頁面不得有 JS 錯誤');
    await page.close();
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
}
// 掛上設定頁。putConfig 記下送出的設定；apply 決定伺服器回的 avoidApply（掛機中存檔）並模擬該指令的結果推送。
const mount = (page, { stored, grindMap = MAP, apply = null, character = {} } = {}) => page.evaluate(async ({ stored, grindMap, apply, character, execution }) => {
  const { defaultCanonicalConfig } = await import('/config-schema.mjs');
  await import('/hunt-settings.js');
  const config = stored ?? defaultCanonicalConfig(0);
  window.__puts = []; window.__map = { grindMap, ...character };
  const adapter = { getConfig: async () => ({ config, execution }),
    putConfig: async (request) => {
      window.__puts.push(JSON.parse(JSON.stringify(request)));
      const body = { config: { ...request.config, revision: (request.expectedRevision ?? 0) + 1 }, execution };
      if (apply) {
        const commandId = '11111111-1111-4111-8111-111111111111';
        if (apply.error) body.avoidApply = { commandId: null, error: apply.error };
        else {
          body.avoidApply = { commandId, charId: 7, status: 'QUEUED' };
          // 真正的推送入口：StateDelta.commands.deliver，與 Native 結果推送同一條。
          setTimeout(() => StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'start_farm', status: apply.status, reasonCode: apply.reason ?? null } }), 20);
        }
      }
      return body;
    } };
  await GhostIslandHuntSettings.mount(document.querySelector('#configEditor'), { getContext: () => ({ characterId: 7, classId: 0, skills: [], inventory: [], ...window.__map }), adapter });
}, { stored, grindMap, apply, character, execution: EXECUTION });
const sheetText = (page) => page.evaluate(() => document.querySelector('.hs-sheet-host')?.innerText ?? '');
const openSheet = async (page) => { await page.locator('[data-sheet="avoid"]').evaluate((node) => node.click()); await page.waitForSelector('[data-pick="avoid"]'); };
const pick = (page, id) => page.locator(`[data-pick="avoid"][data-id="${id}"]`).evaluate((node) => node.click());
const save = (page) => page.locator('[data-save]').evaluate((node) => node.click());
const status = (page) => page.evaluate(() => document.querySelector('.hs-status')?.textContent ?? '');

test('UI：列出本圖怪物（含植物）、MVP 鎖定、可選可取消、計數 N/64、文案寫明還手', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page);
    const row = page.locator('[data-sheet="avoid"]').locator('xpath=ancestor::div[contains(@class,"hs-row")]');
    assert.match(await row.innerText(), /避開的怪物[\s\S]*已選 0 \/ 64 種[\s\S]*不主動攻擊，被怪物鎖定時仍會還手/);
    await openSheet(page);
    assert.deepEqual(await page.locator('[data-pick="avoid"]').evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.id))), [1002, 1080, 1100, 1038], '依等級排序、四種怪都列出（含植物與 MVP）');
    assert.match(await sheetText(page), /被怪物鎖定時仍會還手/);
    assert.match(await sheetText(page), /MVP 由「遇到 MVP 自動避開」開關控制/);
    assert.equal(await page.locator('[data-pick="avoid"][data-id="1038"]').isDisabled(), true, 'MVP 鎖定');
    assert.match(await page.locator('[data-pick="avoid"][data-id="1038"]').innerText(), /MVP・由「遇到 MVP 自動避開」控制/);
    assert.match(await page.locator('[data-pick="avoid"][data-id="1080"]').innerText(), /植物／資源怪/);
    assert.equal(await page.locator('[data-pick="avoid"][data-id="1080"]').isDisabled(), false, '植物可選');
    await pick(page, 1038);
    // 就算畫面被竄改、鎖定的按鈕被解開，MVP 也進不了清單。
    await page.locator('[data-pick="avoid"][data-id="1038"]').evaluate((node) => { node.disabled = false; node.click(); });
    assert.equal(await page.locator('[data-sheet="avoid"]').count(), 1);
    await pick(page, 1080); await pick(page, 1002);
    assert.match(await sheetText(page), /已選 2 \/ 64 種/);
    await pick(page, 1002); // 再點一次＝取消
    assert.match(await sheetText(page), /已選 1 \/ 64 種/);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    assert.deepEqual(await page.locator('[data-unavoid]').evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.unavoid))), [1080], 'MVP 沒進清單');
    await page.locator('[data-unavoid="1080"]').evaluate((node) => node.click());
    assert.equal(await page.locator('[data-unavoid]').count(), 0);
  });
});

test('UI：巫師加暴風雪與火箭術——大招排上面、5 隻與 50% 起，只用技能，可改可存', { timeout: 90000 }, async () => {
  await withPage({ width: 393, height: 805, mobile: true, insets: { top: 47, bottom: 34, left: 0, right: 0 } }, async (page) => {
    // The fixture server has no /ro/data: the page gets the committed table.
    await page.route('**/ro/data/skill-trees.json*', (route) => route.fulfill({ contentType: 'application/json', body: readFileSync(new URL('../public/ro/data/skill-trees.json', import.meta.url)) }));
    await page.locator('nav [data-tab="hunt"], [data-tab="hunt"]').first().evaluate((node) => node.click());
    await page.locator('[data-subtab="settings"]').evaluate((node) => node.click());
    await mount(page, { character: { classId: 9, skills: [{ id: 19, level: 10 }, { id: 89, level: 10 }, { id: 18, level: 10 }] } });
    const click = (selector) => page.locator(selector).evaluate((node) => node.click());
    assert.deepEqual(await page.locator('#configEditor [data-tab]').allTextContents(), ['一般','技能','存倉']);
    await click('[data-tab="huntSkills"]');
    await click('[data-sheet="attack"]');
    await page.waitForSelector('[data-pick="attack"][data-id="89"]');
    assert.equal(await page.locator('[data-pick="attack"][data-id="18"]').count(), 0, '火牆術不能選');
    await click('[data-pick="attack"][data-id="19"]');
    await click('#configEditor [data-tab="supply"]');
    await click('#configEditor [data-tab="combat"]');
    await click('#configEditor [data-tab="huntSkills"]');
    await click('[data-sheet="attack"]'); await click('[data-pick="attack"][data-id="89"]');
    const text = () => page.evaluate(() => { return document.querySelector('#configEditor').innerText; });
    assert.match(await text(), /暴風雪 Lv 10\s*SP 高於 50%、範圍內有 5 隻怪以上時施放[\s\S]*火箭術 Lv 10\s*SP 高於 10%時施放/);
    assert.doesNotMatch(await text(), /怪不夠多時沒有技能可放/);
    if (process.env.HUNT_SHOT) {
      await page.locator('[data-tab="huntSkills"]').evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: process.env.HUNT_SHOT });
    }
    await click('[data-remove="attackSkills"][data-index="1"]');
    assert.match(await text(), /怪不夠多時沒有技能可放/);
    await save(page);
    await page.waitForFunction(() => window.__puts.length === 1);
    const { combat } = await page.evaluate(() => window.__puts[0].config);
    assert.equal(combat.profile, 'SKILL_CAST');
    assert.deepEqual(combat.skills.attackSlots.map((row) => [row.skill, row.conditions.sp, row.conditions.monstersCount]), [['89', '>50%', '>= 5']]);
  });
});

test('UI：上限 64——滿了未選的怪不能再選，已選的仍可取消；其他地圖已選的怪能看到並移除', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    const stored = withAvoid([...range(63, 5000), 1002]); // 63 隻他圖的怪＋本圖的波利＝64
    await mount(page, { stored });
    assert.equal(await page.locator('[data-unavoid]').count(), 64, '全部已選的怪（含其他地圖）都顯示成可移除的標籤');
    await openSheet(page);
    assert.match(await sheetText(page), /已選 64 \/ 64 種/);
    assert.equal(await page.locator('[data-pick="avoid"][data-id="1080"]').isDisabled(), true, '滿了不能再加');
    assert.match(await page.locator('[data-pick="avoid"][data-id="1080"]').innerText(), /已達上限/);
    assert.equal(await page.locator('[data-pick="avoid"][data-id="1002"]').isDisabled(), false, '已選的仍可取消');
    await pick(page, 1080); // 被擋，不會變 65
    await page.locator('[data-pick="avoid"][data-id="1080"]').evaluate((node) => { node.disabled = false; node.click(); }); // 按鈕被竄改解鎖也一樣
    assert.match(await sheetText(page), /已選 64 \/ 64 種/);
    await pick(page, 1002);
    assert.match(await sheetText(page), /已選 63 \/ 64 種/);
    await pick(page, 1080);
    assert.match(await sheetText(page), /已選 64 \/ 64 種/);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await page.locator('[data-unavoid="5000"]').evaluate((node) => node.click()); // 移除其他地圖的怪
    assert.equal(await page.locator('[data-unavoid]').count(), 63);
  });
});

test('UI：沒有掛機地圖／讀取失敗時有說明，仍能移除已選的怪', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { stored: withAvoid([1002]), grindMap: '' });
    const asked = []; page.on('request', (request) => asked.push(request.url()));
    await page.locator('[data-sheet="avoid"]').evaluate((node) => node.click());
    assert.match(await sheetText(page), /尚未選定掛機地圖/);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await page.evaluate(() => { window.__map.grindMap = '../secret'; }); // 不合格的地圖代號不能拿去組網址
    await page.locator('[data-sheet="avoid"]').evaluate((node) => node.click());
    assert.match(await sheetText(page), /尚未選定掛機地圖/);
    assert.deepEqual(asked.filter((url) => /map-info|secret/.test(url)), [], '沒有讀怪物資料的請求');
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await page.evaluate(() => { window.__map.grindMap = 'broken_map'; });
    await page.locator('[data-sheet="avoid"]').evaluate((node) => node.click());
    await page.waitForFunction(() => /讀取失敗/.test(document.querySelector('.hs-sheet-host')?.innerText ?? ''));
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    assert.equal(await page.locator('[data-unavoid="1002"]').count(), 1);
  });
});

test('UI 存檔（待機中）：設定帶 avoidMobIds，提示下次開始掛機生效', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page);
    await openSheet(page); await pick(page, 1002); await pick(page, 1080);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await save(page);
    await page.waitForFunction(() => /已儲存/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    const puts = await page.evaluate(() => window.__puts);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0].config.combat.huntSafety.avoidMobIds, [1002, 1080]);
    assert.match(await status(page), /下次開始掛機時生效/);
  });
});

test('UI 存檔（掛機中）：等結果推送——成功顯示立即生效', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { apply: { status: 'CONFIRMED' } });
    await openSheet(page); await pick(page, 1002);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await save(page);
    await page.waitForFunction(() => /立即生效/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    assert.deepEqual((await page.evaluate(() => window.__puts))[0].config.combat.huntSafety.avoidMobIds, [1002]);
  });
});

test('UI 存檔（掛機中）：Native 拒絕時顯示繁中原因（含全部避開、狀態過期）', { timeout: 90000 }, async () => {
  const cases = [['FARM_ALL_MONSTERS_AVOIDED', /全部被設為避開/], ['STALE_REVISION', /再儲存一次/], ['INVALID_TRANSITION', /下次開始掛機時生效/], ['HUNT_SAFETY_CONTRACT_INVALID', /狩獵安全設定無效/]];
  for (const [reason, pattern] of cases) {
    await withPage(null, async (page) => {
      await mount(page, { apply: { status: 'REJECTED', reason } });
      await openSheet(page); await pick(page, 1002);
      await page.locator('[data-close-sheet]').evaluate((node) => node.click());
      await save(page);
      await page.waitForFunction(() => /已儲存，但/.test(document.querySelector('.hs-status')?.textContent ?? ''));
      const text = await status(page);
      assert.match(text, pattern, reason);
      assert.doesNotMatch(text, /[A-Z]{4,}_[A-Z_]+/, '不出現英文代碼');
    });
  }
});

test('UI 存檔（掛機中）：期限到只停轉圈，同一個指令繼續聽，晚到的結果照樣顯示', { timeout: 90000 }, async () => {
  for (const [late, pattern] of [[{ status: 'CONFIRMED' }, /立即生效/], [{ status: 'REJECTED', reasonCode: 'FARM_ALL_MONSTERS_AVOIDED' }, /全部被設為避開/]]) await withPage(null, async (page) => {
    // The real bus; only its 30 s deadline comes after 30 ms.
    await page.evaluate(() => { StateDelta.commands = StateDelta.createCommandBus({ setTimer: (fn, ms) => setTimeout(fn, ms === 30000 ? 30 : ms), clearTimer: (id) => clearTimeout(id) }); });
    await mount(page, { apply: { status: 'QUEUED' } });
    await openSheet(page); await pick(page, 1002);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await save(page);
    await page.waitForFunction(() => /尚未收到確認/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    await page.evaluate((row) => StateDelta.commands.deliver({ command: { commandId: '11111111-1111-4111-8111-111111111111', charId: 7, action: 'start_farm', reasonCode: null, ...row } }), late);
    await page.waitForFunction((want) => new RegExp(want).test(document.querySelector('.hs-status')?.textContent ?? ''), pattern.source, { timeout: 5000 });
    assert.equal((await page.evaluate(() => window.__puts)).length, 1, '不重送');
  });
});

test('UI 存檔（掛機中）：伺服器沒能送出指令時，說明已儲存但尚未套用', { timeout: 90000 }, async () => {
  await withPage(null, async (page) => {
    await mount(page, { apply: { error: 'stale_revision' } });
    await openSheet(page); await pick(page, 1002);
    await page.locator('[data-close-sheet]').evaluate((node) => node.click());
    await save(page);
    await page.waitForFunction(() => /已儲存，但/.test(document.querySelector('.hs-status')?.textContent ?? ''));
    assert.match(await status(page), /避開清單尚未套用，請再儲存一次/);
  });
});

test('截圖：手機（393x805）避開怪物設定頁與選擇畫面', { timeout: 90000 }, async () => {
  const dir = process.env.AVOID_SHOT_DIR; if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await withPage({ width: 393, height: 805, mobile: true, insets: { top: 0, bottom: 34, left: 0, right: 0 } }, async (page) => {
    await mount(page, { stored: withAvoid([1002, 5001, 5002]) });
    await page.locator('nav [data-tab="hunt"], [data-tab="hunt"]').first().evaluate((node) => node.click());
    await page.locator('[data-subtab="settings"]').evaluate((node) => node.click());
    await page.locator('[data-sheet="avoid"]').scrollIntoViewIfNeeded({ timeout: 5000 });
    await page.screenshot({ path: `${dir}/avoid-settings.png` });
    await openSheet(page);
    await page.screenshot({ path: `${dir}/avoid-sheet.png` });
  });
});
