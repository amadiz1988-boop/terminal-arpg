// G8L-211 phone-std 8b：看不到的東西不重畫。（8a 過場影片的規則在 test-g211-film-reel.mjs：兩個入口共用一捲之後搬過去的。）
// 規則一句話：排行榜頁沒顯示、小地圖不在畫面上（捲走、換頁籤、被全螢幕蓋住）就沒有每格重畫；回到畫面上立刻接上。
// 每個判斷點一個變異，必須紅。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

// 8b 與接線：從玩家頁原始碼取出那幾個函式，配假畫面跑
const page = playerPageSource();
const cut = (text, start, end) => { const from = text.indexOf(start), to = text.indexOf(end, from); assert.ok(from >= 0 && to > from, `${start} … ${end}`); return text.slice(from, to); };
function frames() { let id = 0; const list = new Map(); return { raf: fn => { list.set(++id, fn); return id; }, cancel: n => list.delete(n), size: () => list.size, step: now => { const run = [...list.values()]; list.clear(); for (const fn of run) fn(now); } }; }
function ranking(text = page) {
  const f = frames(), nodes = new Map(); let active = false, paints = 0;
  const $ = key => { if (!nodes.has(key)) nodes.set(key, { on: [], append() {}, classList: { contains: c => c === 'active' && active }, addEventListener(type, fn) { this.on.push(fn); } }); return nodes.get(key); };
  const c = vm.createContext({ $, document: { createElement: () => ({}), querySelectorAll: () => [{ dataset: { rank: '1' } }] }, rankingJobIds: [], jobNames: {}, loadRanking() {}, rankingState: { entries: [{ rank: 1 }] },
    paintRankingCharacter: () => { paints++; }, requestAnimationFrame: f.raf, cancelAnimationFrame: f.cancel });
  vm.runInContext(cut(text, 'function setupRankings()', '\n}\n') + '\n}\nsetupRankings();', c);
  return { f, show(on) { active = on; }, tab() { for (const fn of $('[data-tab="rankings"]').on) fn(); }, paints: () => paints };
}
function rankingRule(text) {
  const r = ranking(text);
  assert.equal(r.f.size(), 0, '沒開排行榜：沒有每格迴圈');
  r.show(true); r.tab(); r.tab(); assert.equal(r.f.size(), 1, '連點頁籤也只有一條迴圈');
  r.f.step(16); r.f.step(32); assert.deepEqual([r.paints(), r.f.size()], [2, 1], '顯示時每格畫一次');
  r.show(false); r.f.step(48); r.f.step(64); assert.deepEqual([r.paints(), r.f.size()], [2, 0], '換到別頁：停');
  r.show(true); r.tab(); r.f.step(80); assert.equal(r.paints(), 3, '回來：接上');
}
void test('8b 排行榜：只在自己那頁顯示時跑', () => rankingRule());
function wiring(text = page) {
  const log = [], c = vm.createContext({ minimapFrame: 1, requestAnimationFrame() {}, paintMinimap() {}, heimdallMedia: { turned: () => log.push('換直橫版') } });
  vm.runInContext(cut(text, 'function pageUncovered()', 'function loadOdinExplore()'), c);
  c.pageUncovered(); assert.deepEqual(log, ['換直橫版']); c.heimdallMedia = undefined; c.pageUncovered();
}
void test('接線：離開全螢幕，手機可能轉過方向，下一支過場影片換對的版本', () => wiring());
function minimap(text = page) {
  const f = frames(); let draws = 0, sized = 0, full = false, seen = null;
  const ctx = new Proxy({}, { get: (_, k) => (k === 'fillRect' ? () => { draws++; } : () => {}), set: () => true }), canvas = { width: 300, height: 300, dataset: {}, getContext: () => ctx, closest: () => 'wrap' };
  const c = vm.createContext({ minimapFrame: null, minimapOnScreen: true, minimapLive: { players: [] }, minimapLastPaint: 0, minimapTracks: new Map([['m', { until: 1e9 }]]), damageFlashUntil: 0, mapField: null, $: () => canvas,
    syncMinimapCanvas: () => { sized++; }, document: { documentElement: { classList: { contains: k => k === 'odin-fs' && full } } }, requestAnimationFrame: f.raf, cancelAnimationFrame: f.cancel,
    IntersectionObserver: class { constructor(fn) { seen = on => fn([{ isIntersecting: !on }, { isIntersecting: on }]); } observe(node) { assert.equal(node, 'wrap'); } }, window: {}, heimdallMedia: null });
  vm.runInContext(cut(text, 'function paintMinimap(now)', '\n}\n') + '\n}\n' + cut(text, 'function pageUncovered()', '\n}\n') + '\n}\n' + cut(text, 'new IntersectionObserver((entries) => {\n  minimapOnScreen', '// G8L-211 S11-A'), c);
  return { f, see: on => seen(on), full(on) { full = on; if (!on) c.pageUncovered(); }, push() { if (!c.minimapFrame) c.minimapFrame = f.raf(c.paintMinimap); }, draws: () => draws, sized: () => sized };
}
function minimapRule(text) {
  const r = minimap(text); let now = 0; const run = n => { for (let i = 0; i < n; i++) r.f.step(now += 40); };
  r.push(); run(5); assert.equal(r.draws(), 5, '看得到、有東西在動：每格畫');
  r.see(false); run(5); assert.deepEqual([r.draws(), r.f.size()], [5, 0], '捲出畫面：停'); r.push(); run(1); assert.deepEqual([r.draws(), r.sized() > 5], [5, true], '收到新位置：只維持版面大小、不畫');
  r.see(true); run(1); assert.equal(r.draws(), 6, '回到畫面：立刻補畫');
  r.full(true); run(3); r.push(); run(3); assert.equal(r.draws(), 6, '被全螢幕蓋住：不畫'); r.full(false); run(1); assert.equal(r.draws(), 7, '離開全螢幕：立刻補畫');
}
void test('8b 小地圖：只在看得到時畫', () => minimapRule());

// 變異：每個判斷點改壞一處，指定的規則必須紅
const swap = (from, to) => { assert.equal(page.split(from).length, 2, `變異錨點要剛好一處：${from}`); return page.replace(from, () => to); };
for (const [name, rule, from, to] of [
  ['8b 排行榜不停', rankingRule, "if (!$('#rankings').classList.contains('active')) return;\n    document", 'document'],
  ['8b 排行榜重複開迴圈', rankingRule, 'cancelAnimationFrame(frame); frame = requestAnimationFrame(animate); });', 'frame = requestAnimationFrame(animate); });'],
  ['8b 排行榜回來不接', rankingRule, "$('[data-tab=\"rankings\"]').addEventListener('click', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(animate); });", ''],
  ['8b 小地圖捲走照畫', minimapRule, "if (!minimapOnScreen || document.documentElement", 'if (document.documentElement'],
  ['8b 小地圖全螢幕照畫', minimapRule, " || document.documentElement.classList.contains('odin-fs')) return;\n  const ctx", ') return;\n  const ctx'],
  ['8b 小地圖回來不補', minimapRule, '  if (minimapOnScreen && !minimapFrame) minimapFrame = requestAnimationFrame(paintMinimap);\n', ''],
  ['8b 小地圖看舊的那筆', minimapRule, 'minimapOnScreen = entries.at(-1).isIntersecting;', 'minimapOnScreen = entries[0].isIntersecting;'],
  ['8b 離開全螢幕不補', minimapRule, '  minimapFrame ??= requestAnimationFrame(paintMinimap);\n', ''],
]) void test(`變異 ${name} 必須紅`, () => assert.throws(() => rule(swap(from, to)), assert.AssertionError, `${name} 沒被抓到`));
for (const [name, from, to] of [['離開全螢幕不換版本', '  heimdallMedia?.turned();\n', '']])
  void test(`變異 ${name} 必須紅`, () => assert.throws(() => wiring(swap(from, to)), assert.AssertionError));
