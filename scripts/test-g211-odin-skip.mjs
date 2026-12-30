// G8L-211 大招的「跳過」共用元件（odin-skip.mjs）：斷界與之後的指滅都用這一份。期望的出處＝使用者 12/29 原話與中控工作單、指滅 DESIGN.md「跳過」那一節，寫在每一項。畫面上的部分在 test-g211-odin-strike-browser.mjs。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shownStore } from '../ops/ro-stack/dashboard/odin-strike-gesture.mjs';
import { SKIP, createEnding, createSkip, seenStore, settled } from '../ops/ro-stack/dashboard/odin-skip.mjs';

// 假的頁面：只有按鈕要的那幾樣
function page() {
  const on = [], node = () => ({ style: { cssText: '' }, kids: [], append(...k) { this.kids.push(...k); }, remove() { const i = on.indexOf(this); if (i >= 0) on.splice(i, 1); } });
  return { on, doc: { createElement: node, body: { append(...k) { on.push(...k); } } } };
}
const memory = (first = {}) => { const m = new Map(Object.entries(first)); return { getItem: k => m.get(k) ?? null, setItem(k, v) { m.set(k, v); }, m }; };

test('看過一次完整版才有「跳過」；每個大招各記一次；存這台裝置，讀不到、內容壞了就當沒看過', () => {
  const disk = memory(), { on, doc } = page(), rift = createSkip({ id: 'rift', doc, press() {}, store: seenStore(disk) }), finger = createSkip({ id: 'finger', doc, press() {}, store: seenStore(disk) });
  rift.step(9000); assert.equal(on.length, 0, '沒看過'); rift.watched(); rift.step(9000); assert.equal(on.length, 1); finger.step(9000); assert.equal(on.length, 1, '另一個大招還沒看過');
  const again = createSkip({ id: 'rift', doc, press() {}, store: seenStore(disk) }); rift.hide(); again.step(9000); assert.equal(on.length, 1, '重新整理也記得'); again.hide();
  for (const bad of [memory({ roUltimateSeen: '{壞' }), { getItem() { throw new Error('不給讀'); }, setItem() { throw new Error('不給存'); } }, undefined]) { const s = createSkip({ id: 'rift', doc, press() {}, store: seenStore(bad) }); s.step(9000); assert.equal(on.length, 0); s.watched(); s.step(9000); assert.equal(on.length, 1, '存不了：這次開著的期間記得'); s.hide(); }
  assert.deepEqual([...disk.m.keys()], ['roUltimateSeen'], '不碰手勢示範的那一份'); assert.equal(shownStore(disk).has('rift'), false);
});
test('開演約 1 秒後才出現、只建一次；按鈕至少 44×44、閃開安全區；字是「跳過」；按下去收掉，現在還不能跳就留著', () => {
  const { on, doc } = page(); let ok = false, calls = 0; const s = createSkip({ id: 'x', doc, press() { calls++; return ok; }, edge: () => ({ right: 30, bottom: 90 }), store: { has: () => true, add() {} } });
  for (let ms = 0; ms < SKIP.afterMs; ms += 16) s.step(ms); assert.equal(on.length, 0); assert.ok(SKIP.afterMs >= 900 && SKIP.afterMs <= 1200); s.step(SKIP.afterMs); s.step(SKIP.afterMs + 16); assert.equal(on.length, 1);
  const css = on[0].style.cssText; assert.equal(on[0].kids[0].textContent, '跳過'); for (const side of ['width', 'height']) assert.ok(Number(new RegExp(`min-${side}:(\\d+)px`).exec(css)[1]) >= 44, side); assert.match(css, /right:max\(30px,[^;]*safe-area-inset-right/); assert.match(css, /bottom:max\(90px,[^;]*safe-area-inset-bottom/);
  on[0].onclick(); assert.deepEqual([calls, on.length], [1, 1]); ok = true; on[0].onclick(); assert.deepEqual([calls, on.length, s.shown()], [2, 0, false]);
});
test('收尾：按下那一刻就挑目標，而且只挑一次；畫面、聲音、音樂吃同一個 0～1，0.4 秒內一路往下到 0，不會往回（回正不會多閃一次）', () => {
  let t = 5000; const order = [], seen = [], e = createEnding({ now: () => t, aim: () => { order.push('aim'); }, fade(k) { order.push('fade'); seen.push(k); }, over: () => { order.push('over'); } }); assert.deepEqual(order, ['aim']);
  assert.equal(e.step(), false); assert.equal(seen[0], 1); while (!e.step()) t += 16; assert.ok(t - 5000 <= SKIP.outMs + 16 && SKIP.outMs <= 450, `${t - 5000}`); assert.equal(seen.at(-1), 0); for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1]);
  const n = order.length; t += 5000; assert.equal(e.step(), true); assert.equal(order.length, n, '收完就不再動'); assert.equal(order.filter(x => x === 'over').length, 1); assert.equal(order.filter(x => x === 'aim').length, 1);
});
test('還有東西自己在收（擋風玻璃補完約 0.47 秒、伺服器的結果還沒到）就等它，畫面照樣 0.4 秒淡完；畫面卡住一大格也收得完', () => {
  let t = 0, done = false; const last = [], e = createEnding({ now: () => t, fade(k) { last.push(k); }, rest: () => t >= 470, over() { done = t; } }); for (; t < 470; t += 10) assert.equal(e.step(), false, `${t}`); assert.equal(last.at(-1), 0); e.step(); assert.equal(done, 470);
  t = 0; done = false; const jam = createEnding({ now: () => t, fade(k) { last.push(k); }, over() { done = true; } }); t = 9000; assert.equal(jam.step(), true); assert.deepEqual([last.at(-1), done], [0, true]);
});
test('跳總傷害要兩件都到：擋風玻璃補好了，而且傷害已經落下（伺服器說提前落下、時刻到了、死亡通知到齊）。少一個都等', () => {
  const at = o => settled({ healed: true, refused: false, due: false, data: true, landed: true, ...o });
  assert.equal(at({}), true); assert.equal(at({ healed: false }), false, '傷害落下了，玻璃還在補＝等'); assert.equal(at({ landed: false }), false, '玻璃補好了，傷害還沒落＝等'); assert.equal(at({ data: false }), false, '沒有數字可以跳＝等');
  assert.deepEqual([at({ refused: true, data: false, landed: false }), at({ due: true, data: false, landed: false })], [true, true], '被拒絕、等到該放棄的時刻：不再等'); assert.deepEqual([at({ refused: true, healed: false }), at({ due: true, healed: false })], [false, false], '這兩種也要等玻璃補好');
});
