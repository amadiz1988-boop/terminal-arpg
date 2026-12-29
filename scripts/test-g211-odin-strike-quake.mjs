// 大招的震動（odin-strike-quake.mjs）：指滅、斷界共用。出處＝使用者 12/29「大招爆炸效果的時候也要震一下」與中控工作單；前三項是指滅那邊寫的
import { totalShake } from '../ops/ro-stack/dashboard/odin-strike-total.mjs'; import { wordShake } from '../ops/ro-stack/dashboard/odin-strike-words.mjs';
import test from 'node:test'; import assert from 'node:assert/strict'; import { QUAKES, quakeAt } from '../ops/ro-stack/dashboard/odin-strike-quake.mjs';
const L = QUAKES.finger, all = (o, f) => { for (let k = 0; k < 22 * 120; k++) { const s = quakeAt(L, k / 120, o); if (s) f(s, k / 120); } };
test('任何一刻都露不出黑邊（直、橫）', () => { for (const aspect of [2340 / 1080, 1080 / 2340, 4 / 3]) all({ aspect }, (s, q) => { const m = (s.scale - 1) / 2 + 1e-9; assert.ok(Math.abs(s.x) <= m && Math.abs(s.y) <= m * aspect, `${aspect} ${q}`); }); });
test('只在該震的時間震；最猛的一下在白光退掉、雲炸開那一刻', () => { for (const q of [0, 11.3, 12, 15.82, 17.61, 20]) assert.equal(quakeAt(L, q), null, q); let top = [0, 0]; all({}, (s, q) => { const v = Math.hypot(s.x, s.y); if (v > top[0]) top = [v, q]; }); assert.ok(top[1] >= 484 / 30 - 1e-6 && top[1] < 484 / 30 + 0.05, String(top)); });
test('減少動態＝一半；兩次一樣', () => { const a = quakeAt(L, 16), b = quakeAt(L, 16, { calm: true }); assert.ok(Math.abs(a.x - 2 * b.x) < 1e-12 && Math.abs(a.scale - 1 - 2 * (b.scale - 1)) < 1e-12); assert.deepEqual(a, quakeAt(L, 16)); });
test('斷界：劈開後三格才震（前一格是黑白反轉，那時震看不出來）、第一下就是最大、明顯大過砸字與落數字、約 1 秒收乾淨；直的橫的都露不出邊；減少動態一半（使用者 12/29）', () => {
  const W = 393, S = Math.min(W, 805) / 430; let word = 0, digit = 0; for (let q = 0; q < 1350; q++) { const s = wordShake(q, 1350, S); word = Math.max(word, Math.hypot(s.x, s.y)); } for (let q = 0; q < 2000; q++) { const s = totalShake(8, q, S); digit = Math.max(digit, Math.hypot(s.x, s.y)); }
  for (const aspect of [805 / 393, 4 / 3, 1]) { const at = b => quakeAt(QUAKES.rift, (b + 50) / 1000, { aspect }), size = b => { const s = at(b); return s ? W * Math.hypot(s.x, s.y) : 0; }, top = size(0); let last = 0; assert.ok(top > 1.5 * word && top > 3 * digit, `${top} ${word} ${digit}`);
    for (let b = 0; b < 1300; b++) { const s = at(b); assert.ok(size(b) <= top + 1e-9, `${b}`); if (s) { const m = (s.scale - 1) / 2 + 1e-9; assert.ok(Math.abs(s.x) <= m && Math.abs(s.y) <= m * aspect, `${b}`); } if (size(b) > 1) last = b; } assert.ok(last >= 700 && last <= 1200, `${last}`); assert.equal(at(-1), null); assert.equal(at(1200), null); }
});
