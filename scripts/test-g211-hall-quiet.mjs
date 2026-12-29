// G8L-211 大廳背後（g211-fps-main 刀 6）：沒變的不重寫、不重畫，全螢幕蓋住的不畫；一變就畫，離開全螢幕補上。
// 規則：三個計時器（小地圖即時性 250 毫秒、重置鈕與掛機時間 1 秒）值一樣就不寫；狀態推送時背包、裝備格、能力值只在看得到的東西變了才重建；戰鬥紀錄新的一筆直接接在最後、
// 全螢幕時不問捲軸。真的程式片段在 VM 裡跑，元件是會數「寫了幾次」的替身。每個判斷有一個故意改壞，必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), LOG = readFileSync(new URL('native-log-presentation.js', DASH), 'utf8'), PAGE = playerPageSource();
function extract(name, source) {
  const start = source.indexOf(`function ${name}(`); assert.ok(start >= 0, name); let depth = 0;
  for (let i = source.indexOf('{', source.indexOf(')', start)); i < source.length; i++) { if (source[i] === '{') depth++; if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1); }
  throw Error(`沒有結尾：${name}`);
}
// 一個元件：每次寫屬性、換子元件、讀寫捲軸都記一筆
function element(log, name) {
  const at = { textContent: '', title: '', disabled: false, scrollTop: 0, scrollHeight: 100, clientHeight: 100 }, note = k => log.push(`${name} ${k}`);
  const e = { dataset: new Proxy({}, { set: (o, k, v) => { note(`data-${String(k)}`); o[k] = v; return true; }, deleteProperty: (o, k) => { delete o[k]; return true; } }), classList: { contains: () => false, add() {}, remove() {}, toggle() {} },
    replaceChildren() { note('重建'); }, append() {}, setAttribute() {}, removeAttribute() {}, prepend() {}, remove() {}, style: {}, querySelector: () => element([], 'x') };
  for (const k of Object.keys(at)) Object.defineProperty(e, k, { get() { if (/^(scroll|client)/.test(k)) note(`讀 ${k}`); return at[k]; }, set(v) { note(k); at[k] = v; } });
  return e;
}
function page(names, source = PAGE, more = {}) {
  const log = [], nodes = new Map(), html = new Set(), $ = s => nodes.get(s) ?? nodes.set(s, element(log, s)).get(s), time = { now: 1e6 };
  const c = vm.createContext({ console, $, document: { documentElement: { classList: { contains: k => html.has(k) } }, createElement: () => element([], 'x'), querySelectorAll: s => (log.push(`查 ${s}`), []), querySelector: () => null }, window: {}, Date: class extends Date { static now() { return time.now; } },
    performance: { now: () => time.now }, requestAnimationFrame() {}, ...more });
  vm.runInContext(names.map(n => extract(n, source)).join('\n'), c);
  return { c, log, time, html, $, did(run) { log.length = 0; run(); return [...log]; } };
}

const CHECKS = {
  clocks(source) {
    const state = { live: true, age: 100, cool: 0 }, p = page(['renderMinimapFreshness', 'renderCharacterResetState', 'formatResetRemaining'], source, { minimapPresenceApi: () => ({ formatFreshnessMs: ms => `${ms} 毫秒` }), minimapPushAgeMs: () => state.age, minimapPushLive: () => state.live,
      resetRemainingSeconds: () => state.cool, characterResetPending: null, characterResetBusy: false, duration: () => state.time, sessionStartedAt: 0, sessionEndedAt: null, lastState: null, nativeLogSyncedAt: 0, lastEventAt: 0, currentRunning: true, renderNativeLogFreshness() {} });
    const tick = /^setInterval\((\(\) => \{(?:(?!^\}, 1000\);)[\s\S])*?duration\(sessionStartedAt[\s\S]*?^\}), 1000\);/m.exec(source)[1]; vm.runInContext(`globalThis.huntClock = ${tick};`, p.c); // 掛機時間那個一秒計時器
    state.time = '00:00:01'; const all = () => { p.c.renderMinimapFreshness(); p.c.renderCharacterResetState(); p.c.huntClock(); };
    assert.equal(p.did(all).length, 3 + 2 + 1, '第一次都寫（按鈕本來就能按，不用寫）'); assert.deepEqual(p.did(all), [], '值一樣：一個字都不寫');
    state.time = '00:00:02'; assert.deepEqual(p.did(all), ['#duration textContent'], '只有時間變了'); state.cool = 5; assert.deepEqual(p.did(all).sort(), ['#resetSkills disabled', '#resetStats disabled', '#skillResetState textContent', '#statResetState textContent']);
    state.live = false; assert.deepEqual(p.did(all), ['#mapFreshness textContent', '#mapFreshness data-state', '#mapFreshness title']); assert.equal(p.$('#mapFreshness').textContent, '資料延遲 100 毫秒');
    p.html.add('odin-fs'); state.age = 900; state.time = '00:00:03'; assert.deepEqual(p.did(() => { p.c.renderMinimapFreshness(); p.c.huntClock(); }), [], '全螢幕蓋著：不畫');
    p.html.delete('odin-fs'); p.did(all); assert.deepEqual([p.$('#mapFreshness').textContent, p.$('#duration').textContent], ['資料延遲 900 毫秒', '00:00:03'], '離開全螢幕補上');
  },
  bag(source) {
    const p = page(['setInventory', 'renderInventory'], source, { inventoryLoading: false, inventoryItems: [], inventoryCategory: 'use', optimisticItemActions: new Map(), renderInventoryList: node => node.replaceChildren(), renderGearBag() {}, renderBagCount() {} }), drawn = run => p.did(run).filter(x => x === '#inventoryList 重建').length;
    const a = [{ itemId: 1 }], b = [{ itemId: 2 }], push = list => () => p.c.setInventory(list, true);
    assert.equal(drawn(push(a)), 1); assert.equal(drawn(push(a)), 0, '同一份清單再推一次：不重建'); assert.equal(drawn(push(b)), 1, '換了清單就重建');
    assert.equal(drawn(() => p.c.setInventory(b)), 1, '不是推送來的（用道具、換分頁）照畫'); p.time.now += 4999; assert.equal(drawn(push(b)), 0); p.time.now += 2; assert.equal(drawn(push(b)), 1, '五秒保險重畫：晚到的名稱、圖示');
    p.c.optimisticItemActions.set(1, {}); assert.equal(drawn(push(b)), 1, '有動作還在等：照畫'); assert.equal(drawn(push(b)), 1); p.c.optimisticItemActions.clear(); assert.equal(drawn(push(b)), 1, '動作結束：把真的清單畫回來'); assert.equal(drawn(push(b)), 0);
  },
  slots(source) {
    const p = page(['setEquipment'], source, { lastState: null, jobNames: {}, inventoryItems: [], characterShowcase: { manifest: null }, noviceFallbackAllowed: () => false, paperdollAsset: '' }), drawn = run => p.did(run).filter(x => x === '查 .equip-slot').length;
    const worn = [], who = { name: '甲', classId: 1, look: { hair: 1, hairColor: 2, sex: 1, job: 1 } }, push = (c = who, items = worn) => () => p.c.setEquipment({ ...c, look: { ...c.look } }, items, null, true);
    assert.equal(drawn(push()), 1); assert.equal(drawn(push()), 0, '每次推送的角色都是新物件，內容一樣就不重畫'); assert.equal(drawn(push(who, [])), 1, '換了裝備'); p.did(push()); assert.equal(drawn(push({ ...who, look: { ...who.look, headTop: 5 } }, worn)), 1, '換了外觀');
    assert.equal(drawn(push({ ...who, classId: 2 })), 1, '轉職'); assert.equal(drawn(push({ ...who, name: '乙' })), 1); p.did(push()); p.c.inventoryItems = [{}]; assert.equal(drawn(push()), 1, '背包換了：格子上的編號要重對'); assert.equal(drawn(() => p.c.setEquipment(who, worn)), 1, '不是推送來的照畫');
    p.did(push()); p.time.now += 5001; assert.equal(drawn(push()), 1, '五秒保險重畫');
  },
  stats(source) {
    const p = page(['setCharacter'], source, { statDisplayDerived: (c, d) => d, setCharacterHeader() {}, reportInvalidCharacterStatPayload: () => true, finiteNumber: v => Number.isFinite(Number(v)) && v !== null && v !== '', statCost: v => v, renderSkillTree() {}, renderJobChange() {}, drawEquipmentStats() {}, currentCharacterName: '',
      characterBaseStatKeys: ['str', 'agi', 'vit', 'int', 'dex', 'luk'], statPlanFor: () => ({}), drawStatRows: list => list.replaceChildren() }); // 能力六列自己只改字不重建；這裡數的是「有沒有叫它重填」
    const d = { str: 1, agi: 2, vit: 3, int: 4, dex: 5, luk: 6, strBonus: 1, statusPoint: 3, attack: 10, attackBonus: 1, def: 1, defBonus: 1, hit: 5, hp: 50 }, drawn = more => p.did(() => p.c.setCharacter({ name: '甲' }, { ...d, ...more })).filter(x => /重建/.test(x));
    assert.deepEqual(drawn(), ['#stats 重建', '#derivedStats 重建']); assert.deepEqual(drawn({ hp: 49 }), [], '只有血量變：兩張表都不重建'); assert.deepEqual(drawn({ str: 2 }), ['#stats 重建']); assert.deepEqual(drawn({ str: 2, strBonus: 9 }), ['#stats 重建']);
    assert.deepEqual(drawn({ str: 2, strBonus: 9, statusPoint: 1 }), ['#stats 重建'], '點數不夠：按鈕要變灰'); assert.deepEqual(drawn({ str: 2, strBonus: 9, statusPoint: 1, attack: 11 }), ['#derivedStats 重建']);
  },
};
const LOG_CHECKS = {
  rows(source) {
    const log = [], rows = [], html = new Set(), list = element(log, '#log'); let scans = 0;
    Object.defineProperties(list, { children: { get() { scans++; return rows; } }, childElementCount: { get: () => rows.length }, firstElementChild: { get: () => ({ remove() { rows.shift(); } }) } });
    list.append = r => { rows.push(r); }; list.insertBefore = (r, before) => { rows.splice(rows.indexOf(before), 0, r); };
    const c = vm.createContext({ Intl, Date, document: { documentElement: { classList: { contains: k => html.has(k) } } } }), state = { nativeLogCharacterId: 7, nativeLogMap: 'm', nativeLogGroup: '戰鬥紀錄|m|3', nativeCombatEventId: '0', nativeLogOccurredAt: 0 }; vm.runInContext(source, c);
    const node = (line, at) => ({ line, at, dataset: {}, classList: { add() {} } }), view = c.GhostIslandNativeLog.createPresentation({ state, document: c.document, performance: { now: () => 1 }, eventLines: [], nativeCombatEventIds: new Set(), mapDisplayName: x => x, shouldRenderPlayerLog: () => true, $: () => list, eventNode: node,
      renderEventDelta: () => { rows.length = 0; }, playInterfaceEventSound() {}, requestAnimationFrame() {}, presentCombatEvent() {} });
    const id = '01234567-89ab-cdef-0123-456789abcdef', hit = n => ({ cursor: String(n), charId: 7, eventId: `${id}:${n}`, id: `combat:${id}:${n}`, at: 'x', occurredAt: new Date().toISOString(), line: `第 ${n} 筆`, map: 'm', executionEpoch: '3' }), order = () => rows.map(r => r.dataset.combatCursor).filter(Boolean).join();
    for (const n of [1, 2, 9007199254740993, 9007199254740995n]) view.renderNativeCombatDelta([hit(n)]);
    assert.equal(scans, 0, '新的一筆直接接在最後，不掃整份清單'); view.renderNativeCombatDelta([hit(3)]); assert.equal(scans, 1, '晚到的才掃'); assert.equal(order(), '1,2,3,9007199254740992,9007199254740995'); assert.ok(log.some(x => x === '#log scrollTop'), '看得到的時候跟著捲到底');
    view.renderNativeCombatDelta([hit(5)], true); assert.equal(order(), '5', '重來'); view.renderNativeCombatDelta([hit(4)]); assert.equal(order(), '4,5', '重來之後順序照舊');
    html.add('odin-fs'); log.length = 0; view.renderNativeCombatDelta([hit(6), hit(8)]); assert.equal(order(), '4,5,6,8', '全螢幕照樣收'); assert.deepEqual(log.filter(x => /scroll|client/.test(x)), [], '但不問、不動捲軸（一問就整頁排版）');
    html.delete('odin-fs'); view.followLogBottom(list, true); assert.ok(log.includes('#log scrollTop'), '離開時捲到底');
  },
  words(source) {
    const c = vm.createContext({ Intl, Date }), log = [], label = element(log, '#logLatency'), state = { nativeLogSyncedAt: 1, nativeLogOccurredAt: 0, eventPollFailures: 0 }; vm.runInContext(source, c); const view = c.GhostIslandNativeLog.createPresentation({ state, $: () => label });
    const did = () => { log.length = 0; view.renderNativeLogFreshness(); return [...log]; }; assert.equal(did().length, 2); assert.deepEqual(did(), []); state.nativeLogOccurredAt = Date.parse('2026-12-23T12:00:00Z'); assert.deepEqual(did(), ['#logLatency title']);
    assert.equal(label.title, `最新戰鬥紀錄：${new Date(state.nativeLogOccurredAt).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' })}（事件時間，非網路延遲）`); state.eventPollFailures = 1; assert.deepEqual(did(), ['#logLatency textContent']); assert.equal(label.textContent, '重新連線中');
    for (const at of ['2026-10-09T16:01:02.123Z', '2027-01-01T00:00:00Z', '2026-07-01T15:59:59.999Z']) assert.equal(view.formatLogTime(at), new Date(at).toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }), '時間格式和逐次做的一模一樣');
  },
};
for (const [name, check] of Object.entries(CHECKS)) test(`大廳：${name}`, () => check(PAGE));
for (const [name, check] of Object.entries(LOG_CHECKS)) test(`大廳：戰鬥紀錄 ${name}`, () => check(LOG));
// 頁面真的接上：推送走「沒變就不畫」那條，離開全螢幕補畫
test('大廳：推送與離開全螢幕都接上了', () => {
  const apply = extract('applyStateBody', PAGE), out = extract('pageUncovered', PAGE);
  assert.match(apply, /setInventory\(state\.inventory, true\);\s*setEquipment\(state\.character, optimisticItemActions\.size \? equippedItemEntries\(\) : state\.equipment, state\.derived, true\);/);
  for (const call of ["followLogBottom($('#log'), true)", 'refillBattle?.()']) assert.ok(out.includes(call), call);
  assert.match(PAGE, /if \(!document\.documentElement\.classList\.contains\('odin-fs'\)\) renderCharacterResetState\(\);/);
});
// 規則結尾是 :has(...) 加上光禿禿的標籤時，Chrome 在頁面任何地方加減元件都會把全頁那個標籤重算一次（量到每批戰鬥紀錄 230 個 <small>、4 毫秒）
test('樣式：沒有一條 :has(...) 以 small、span、div 收尾', () => {
  const html = readFileSync(new URL('index.html', DASH), 'utf8'), files = [...html.matchAll(/href="\/([\w-]+\.css)/g)].map(m => m[1]); assert.ok(files.includes('character-create-glass.css') && files.length > 8);
  for (const f of new Set(files)) for (const [rule] of readFileSync(new URL(f, DASH), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[^{};]*:has\([^{};]*(?=\{)/g))
    for (const one of rule.split(/,(?![^(]*\))/)) assert.doesNotMatch(one.trim(), /:has\(.*\)[^)]*[\s>+~](small|span|div)$/, `${f}：${one.trim()}`);
});

const mutant = (source, from, to) => { assert.equal(source.split(from).length, 2, `錨點要剛好一處：${from}`); return source.replace(from, () => to); };
const MUTANTS = [
  ['即時兩字照寫', 'clocks', 'if (element.textContent !== text) element.textContent = text;\n  if (element.dataset.state !== state)', 'element.textContent = text;\n  if (element.dataset.state !== state)'], ['狀態記號照寫', 'clocks', 'if (element.dataset.state !== state) element.dataset.state', 'element.dataset.state'],
  ['說明照寫', 'clocks', 'if (element.title !== title) element.title', 'element.title'], ['重置字照寫', 'clocks', 'if (state.textContent !== text) state.textContent', 'state.textContent'], ['重置鈕照寫', 'clocks', 'if (button.disabled !== off) button.disabled', 'button.disabled'],
  ['時間照寫', 'clocks', " && clock.textContent !== elapsed)", ')'], ['全螢幕照畫小地圖字', 'clocks', "|| document.documentElement?.classList.contains('odin-fs')) return;", ') return;'],
  ['全螢幕照畫時間', 'clocks', "if (document.documentElement?.classList.contains('odin-fs')) return; // g211", '// g211'],
  ['背包每次都重建', 'bag', 'drawn?.items === items &&', 'false &&'], ['背包換了沒重建', 'bag', 'drawn?.items === items &&', 'drawn &&'], ['等結果時沒重畫', 'bag', '!inventoryLoading && !optimisticItemActions.size, drawn', '!inventoryLoading, drawn'], ['沒有五秒保險', 'bag', 'drawn?.items === items && Date.now() - drawn.at < 5000', 'drawn?.items === items'],
  ['直接叫的也擋', 'bag', 'if (pushed && plain', 'if (plain'], ['裝備每次都重畫', 'slots', 'if (pushed && drawn && Date', 'if (false && drawn && Date'], ['外觀沒比', 'slots', 'JSON.stringify(c.look)]', "''], unused = JSON.stringify(c.look)"], ['背包沒比', 'slots', 'const shown = [items, inventoryItems,', 'const shown = [items,'],
  ['裝備沒比', 'slots', 'const shown = [items, inventoryItems,', 'const shown = [inventoryItems,'], ['裝備沒有五秒保險', 'slots', 'if (pushed && drawn && Date.now() - drawn.at < 5000 &&', 'if (pushed && drawn &&'],
  ['能力值每次都重建', 'stats', 'if (statList.rowsDrawn !== statRows) ', ''], ['點數沒比', 'stats', 'JSON.stringify([payloadValid, statState, bonuses,', 'JSON.stringify([payloadValid, { ...statState, statusPoint: 0 }, bonuses,'], ['加成沒比', 'stats', 'statState, bonuses, plan', 'statState, plan'], ['衍生值每次都重建', 'stats', 'if (derivedList.rowsDrawn !== derivedRows) ', ''],
];
for (const [name, check, from, to] of MUTANTS) test(`故意改壞必須紅：${name}`, () => { assert.throws(() => CHECKS[check](mutant(PAGE, from, to)), { code: 'ERR_ASSERTION' }); });
const LOG_MUTANTS = [
  ['每筆都掃', 'rows', 'newest ? undefined : Array.from', 'Array.from'], ['晚到的也接最後', 'rows', 'const before = newest ? undefined : Array.from', 'const before = true ? undefined : Array.from'], ['全螢幕照問捲軸', 'rows', 'if (covered()) return true;', ''], ['全螢幕照捲', 'rows', 'if (follow && !covered())', 'if (follow)'],
  ['已同步照寫', 'words', 'if (label.textContent !== text) label.textContent', 'label.textContent'], ['說明照寫', 'words', 'if (label.title !== title) label.title', 'label.title'],
];
for (const [name, check, from, to] of LOG_MUTANTS) test(`故意改壞必須紅：戰鬥紀錄 ${name}`, () => { assert.throws(() => LOG_CHECKS[check](mutant(LOG, from, to)), { code: 'ERR_ASSERTION' }); });
