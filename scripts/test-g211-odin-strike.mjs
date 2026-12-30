// G8L-211 奧丁之擊＋金色波利：純邏輯（刀線、撕裂、碎片、時間軸、星雲取景、手勢分流、盧恩、色盤、機率）。期望的出處＝g211-odin-strike prompt.txt R1～R36 的條文，寫在每一項。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as K from '../ops/ro-stack/dashboard/odin-strike.mjs';
import * as GLSL from '../ops/ro-stack/dashboard/odin-strike-glsl.mjs';
import { TABLE, elbow, lineTable, pathFrame } from '../ops/ro-stack/dashboard/odin-strike-path.mjs';
import * as R from '../ops/ro-stack/dashboard/odin-strike-ready.mjs';
import { HEART, STEP, createHeart, createHint, hintStroke } from '../ops/ro-stack/dashboard/odin-strike-ready.mjs';
import { layout } from '../ops/ro-stack/dashboard/odin-strike-gesture.mjs';
import { BLOOM, DIGITS, DIGIT_SHEET, TOTAL, bloomAt, bloomPuffs, landAt, totalPose, totalShake, totalText } from '../ops/ro-stack/dashboard/odin-strike-total.mjs';
import { NEBULAE, nebulaBag } from '../ops/ro-stack/dashboard/odin-strike-nebulae.mjs';
import { INK, NAME, WORD, wordPose, wordShake } from '../ops/ro-stack/dashboard/odin-strike-words.mjs';
import { BIG_DRUM, DIGIT_DRUM, STEP_DRUM, STEP_BACK, LUB_DRUM, CEILING, COUNT_DRUM, DRUM, GRADE_KITS, HIT, LATE, STRIKE_FILES, STRIKE_SOUNDS, soften, loudest, onset, soundClip, soundCue, strikeSound } from '../ops/ro-stack/dashboard/odin-strike-sound.mjs';
import { ATLAS, NUM, badDamage, strikeReceipt, loadNumbers, numberQuads, planNumbers } from '../ops/ro-stack/dashboard/odin-strike-numbers.mjs';
import { DIGIT_MS, PER_PACKET, TW_RECTS } from '../ops/ro-stack/dashboard/odin-tw-damage.mjs';
import { TOKEN_ODDS, dressGold, drawTokens, goldPalette, reelAt, reelMs, tokenTier } from '../ops/ro-stack/dashboard/odin-gold-poring.mjs';

const stroke = (cx, cy, deg, len, { ms = 160, n = 12, bow = 0 } = {}) => { const a = deg * Math.PI / 180, d = [Math.cos(a), Math.sin(a)]; return Array.from({ length: n + 1 }, (_, i) => { const u = i / n, b = bow * 4 * u * (1 - u); return { x: cx + d[0] * len * (u - 0.5) - d[1] * b, y: cy + d[1] * len * (u - 0.5) + d[0] * b, t: ms * u }; }); };
const SCREENS = [[430, 932], [932, 430]], onEdge = ([x, y], W, H) => Math.min(Math.abs(x), Math.abs(x - W), Math.abs(y), Math.abs(y - H));

test('刀線：任意角度跟手勢走、不吸附，起點那頭就是 u=0，不論長短都貫穿畫面（R2-1、R3 分鏡 2）', () => {
  for (const [W, H] of SCREENS) for (let deg = 0; deg < 360; deg += 7) for (const len of [75, 170, 400]) {
    const L = K.fitSlash(stroke(W / 2, H / 2, deg, len), W, H, K.rng(deg + len)), a = Math.atan2(L.t[1], L.t[0]) * 180 / Math.PI, off = Math.abs(((a - deg) % 360 + 540) % 360 - 180);
    assert.ok(off < 0.5, `${deg}° 變成 ${a.toFixed(1)}°`);
    for (const u of [0, 1]) assert.ok(onEdge(K.linePoint(L, u), W, H) < 0.08 * Math.min(W, H), `${deg}° 長 ${len} 的端點 u=${u} 沒到畫面邊`);
    assert.ok(L.arc !== 0 && Math.abs(L.arc) <= 0.06 * L.len + 1e-6, '刀弧要有、而且是微彎');
  }
});
test('刀線：弧線經過手指那一段；手指往哪邊彎刀就往哪邊彎；只削到角落也夠長（R2-1、R4-2）', () => {
  for (const bow of [30, -30]) { const pts = stroke(215, 466, 40, 260, { bow }), L = K.fitSlash(pts, 430, 932), mid = K.onLine(L, pts[6].x, pts[6].y); assert.ok(Math.abs(mid.d) < 32, `離手指 ${mid.d}`); assert.equal(Math.sign(L.arc), Math.sign(bow)); }
  const corner = K.fitSlash(stroke(20, 20, -45, 80), 430, 932); assert.ok(corner.len >= 0.6 * 430, `角落那刀只有 ${corner.len}`);
});
test('快慢只影響力道，不影響打到誰（R2-1「影響錯開幅度、碎片量，不影響傷害」）', () => {
  const fast = K.fitSlash(stroke(215, 466, 30, 300, { ms: 80 }), 430, 932, K.rng(1)), slow = K.fitSlash(stroke(215, 466, 30, 300, { ms: 320 }), 430, 932, K.rng(1)); assert.ok(fast.power > slow.power + 0.3);
  const mobs = Array.from({ length: 30 }, (_, i) => ({ id: i, x: (i * 71) % 430, y: (i * 137) % 932 })); assert.deepEqual(K.strikeTargets(mobs, fast).map(m => m.id), K.strikeTargets(mobs, slow).map(m => m.id));
});
test('打到誰：畫面上的怪全部（R26「畫面上的怪必死」），由起筆那頭排到另一頭（原分鏡 5、R2-1）', () => {
  const mobs = Array.from({ length: 24 }, (_, i) => ({ id: i, x: 215 + (i % 3) * 20 - 20, y: 40 + i * 36 })), down = K.strikeTargets(mobs, K.fitSlash(stroke(215, 466, 90, 300), 430, 932)), up = K.strikeTargets(mobs, K.fitSlash(stroke(215, 466, 270, 300), 430, 932));
  assert.equal(down.length, 24); assert.equal(down[0].id, 0); assert.equal(up[0].id, 23);
  const L = K.fitSlash(stroke(400, 466, 90, 300), 430, 932); assert.deepEqual(K.strikeTargets([{ id: 1, x: 20, y: 466 }, { id: 2, x: 500, y: 466 }, { id: 3, x: 200, y: -60 }], L).map(m => m.id), [1], '離刀遠也算，畫面外的不算');
});
const TEMPOS = Object.entries(K.TEMPO);
test('秒數表：標準照 R11＋R16＋R30（合上 1.6＋總傷害 2 秒）＋R22（砸字 1.35 秒、停 0.55 秒、反轉 0.12 秒）、更慢更長、短版約 6 秒', () => {
  assert.deepEqual({ ...K.TEMPO.std }, { still: 400, word: 1350, hold: 670, cut: 1400, shatter: 2400, join: 700, roll: 1600, sum: 2000, heal: 1900 }); for (const [k, sec] of [['std', 12.4], ['slow', 15], ['short', 6]]) assert.ok(Math.abs(K.totalOf(K.TEMPO[k]) / 1000 - sec) <= 0.25, k); for (const [, T] of TEMPOS) { assert.equal(K.sealAt(K.wordless(T)), K.sealAt(T), '字圖沒載到：合上的時刻不變'); assert.equal(K.wordless(T).word, 0); assert.equal(K.sealAt(K.calmed(T)), K.sealAt(T), '換不了定格的簡版也不變'); } assert.deepEqual([K.sealAt(K.TEMPO.std), K.sealAt(K.TEMPO.slow), K.sealAt(K.TEMPO.short)], [6920, 8350, 2150], '伺服器照這三個數字扣血（FRONTEND.md 第 5 點）'); assert.equal(K.wordless(K.TEMPO.short), K.TEMPO.short);
});
test('時間軸：靜→斷→碎→倒吸都定格，合上才放開世界；動作連續、沒有跳格', () => {
  for (const [name, T] of TEMPOS) {
    const at = ms => K.strikeFrame(ms, T), S = K.sealAt(T); assert.deepEqual([10, K.cutAt(T) + 10, K.cutAt(T) + T.cut + 10, S - 10, S + 10, S + T.roll + 10, S + T.roll + T.sum + 10, K.totalOf(T) + 1].map(ms => at(ms).beat), ['still', 'cut', 'shatter', 'join', 'roll', 'sum', 'heal', 'done']);
    for (let ms = 0; ms < S; ms += 5) assert.equal(at(ms).frozen, true); assert.equal(at(S).frozen, false); const end = at(S - 0.5); assert.ok(end.open < 0.05 && Math.abs(end.back) < 0.05 && end.spray < 0.05, `${name} 合上時碎片都要收回`);
    assert.ok(at(K.cutAt(T) - 1).negR > 1000 && at(K.cutAt(T) + T.cut).negR < 90, '負片從整片退到刀口兩側');
    for (let ms = 0, last = at(0); ms < K.totalOf(T); ms += 4) { const f = at(ms); if (f.beat === last.beat) for (const k of ['open', 'peel', 'back', 'spray', 'slide', 'zoom', 'roll', 'yaw', 'spread']) assert.ok(Math.abs(f[k] - last[k]) < 0.13, `${name} ${ms} ms ${k} 跳了 ${f[k] - last[k]}`); last = f; }
  }
});
test('放慢後不能像卡住（R11）：定格的每 100 ms 都有東西在動（砸字與停半拍除外）；倒吸先往外頓一下、再越來越快（R10-5）', () => {
  for (const [name, T] of TEMPOS) { for (let ms = 100; ms < K.sealAt(T) - 100; ms += 50) { if (T.word && ms > T.still && ms < K.cutAt(T)) continue; const a = K.strikeFrame(ms, T), b = K.strikeFrame(ms + 100, T), d = ['open', 'peel', 'back', 'spray', 'slide', 'zoom', 'z', 'roll', 'yaw', 'lineW'].reduce((s, k) => s + Math.abs(a[k] - b[k]), 0); assert.ok(d > 0.0015, `${name} ${ms} ms 停住了 ${d}`); }
    const j = q => K.strikeFrame(K.sealAt(T) - T.join * (1 - q), T).back; assert.ok(j(0.12) > 1.02); const v = [0.4, 0.6, 0.8, 0.95].map(q => j(q - 0.04) - j(q)); assert.ok(v.every((x, i) => !i || x > v[i - 1]), `倒吸要越來越快 ${v}`); }
});
test('斷：先爆後慢——前 150 ms 就張開一半，之後慢動作繼續滑開（R10-3）；負片退得比張開慢', () => {
  for (const [, T] of TEMPOS) { const o = ms => K.strikeFrame(K.cutAt(T) + ms, T).open; assert.ok(o(150) > 0.5 && o(150) < 0.75 && o(T.cut) > o(150) + 0.2); }
});
// ---- 傷害數字（R16、R17）
const names = ['boom', 'lens1', 'lens2', 'miss', 'tcrit', 'tmiss', 'tblock', ...Array.from({ length: 10 }, (_, i) => [`n${i}`, `c${i}`, `t${i}`]).flat()], RECTS = Object.fromEntries(names.map((n, i) => [n, [i * 10, 0, 10, 13]])), ofRect = Object.fromEntries(names.map((n, i) => [i * 10, n]));
const fakeHit = (n, { hits = 10, tw = () => false, crit = 5, seed = 1 } = {}) => { const r = K.rng(seed), mobs = Array.from({ length: n }, (_, i) => ({ id: i, dead: true, hits: Array.from({ length: hits }, (_, k) => ({ dmg: 1000 + Math.floor(r() * 9000), crit: k % crit === 1 })) })); return [{ mobs, total: mobs.reduce((s, m) => s + m.hits.reduce((a, h) => a + h.dmg, 0), 0) }, mobs.map((m, i) => ({ id: m.id, x: 215, y: 60 + i * 800 / n, u: (i + 0.5) / n, tw: tw(i) }))]; };
const quadsAt = (plan, ms, opt = {}) => { const out = new Float32Array(NUM.quads * NUM.floats), r = numberQuads(plan, ms, RECTS, { W: 430, H: 932, S: 1, ...opt }, out); return { ...r, list: Array.from({ length: r.n }, (_, i) => { const q = out.slice(i * NUM.floats, (i + 1) * NUM.floats); return { name: ofRect[q[5]], x: q[0], y: q[1], w: q[2], h: q[3], a: q[9], add: q[10] }; }) }; };
test('傷害資料：各段相加要等於總和，對不上就不演（R16-3）', () => {
  const [d] = fakeHit(3); assert.equal(badDamage(d), null); assert.match(badDamage({ ...d, total: d.total + 1 }), /總和/); assert.match(badDamage({ mobs: [d.mobs[0], d.mobs[0]], total: 0 }), /重複/); assert.match(badDamage(null), /mobs/); assert.match(badDamage({ mobs: [{ id: 1, hits: Array(10).fill({ dmg: 1.5 }) }], total: 15 }), /整數/); for (const n of [0, 9, 11]) assert.match(badDamage({ mobs: [{ id: 1, hits: Array(n).fill({ dmg: 1 }) }], total: n }), /段數/, '固定 10 段（R26）');
});
test('伺服器收據解碼：三位元組傷害、爆擊遮罩、免疫的王；長度不對就不演（g211-strike-server FRONTEND.md）', () => {
  const dmg = [[1, 2, 3, 4, 5, 6, 7, 8, 9, 70000], [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]], hits = Buffer.from(dmg.flat().flatMap(v => [v >> 16, v >> 8 & 255, v & 255])).toString('base64'), total = dmg.flat().reduce((a, b) => a + b, 0), d = strikeReceipt({ ms: 6920, total, ids: [11, 12], crit: [0b1000000001, 0], hits, miss: [99] });
  assert.equal(badDamage(d), null); assert.deepEqual(d.mobs[0].hits.map(h => h.dmg), dmg[0]); assert.deepEqual(d.mobs[0].hits.map(h => h.crit), [true, ...Array(8).fill(false), true]); assert.deepEqual(d.mobs[2], { id: 99, dead: false, hits: [{ dmg: 0, crit: false }] }); assert.equal(strikeReceipt({ ids: [1], hits: 'AAAA', crit: [0], total: 0 }), null); assert.equal(strikeReceipt(null), null);
});
test('天翼主角在刀下：只跳一個 1、不倒，算進總傷害；多過 1 或倒下的單段收據仍不收', () => {
  const d = strikeReceipt({ ms: 6920, total: 55, ids: [11], crit: [0], hits: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap(v => [0, 0, v])).toString('base64'), miss: [99], one: [77] });
  assert.equal(badDamage(d), null); assert.equal(d.total, 56); assert.deepEqual(d.mobs.at(-1), { id: 77, dead: false, hits: [{ dmg: 1, crit: false }] }); assert.equal(d.mobs.length, 3);
  const only = hit => ({ total: hit.dmg, mobs: [{ id: 1, dead: hit.dead, hits: [{ dmg: hit.dmg, crit: false }] }] });
  assert.equal(badDamage(only({ dmg: 1, dead: false })), null); assert.notEqual(badDamage(only({ dmg: 2, dead: false })), null); assert.notEqual(badDamage(only({ dmg: 1, dead: true })), null);
});
test('每隻的每一段都跳、一段不少；沿刀由起筆掃到收筆；先僵直 0.1 秒；全部在中文總傷害出場前跳完（R16-1、R30）', () => {
  for (const [, T] of TEMPOS) for (const n of [1, 12, 60]) { const [d, at] = fakeHit(n), p = planNumbers(d, at, K.rng(4), { roll: T.roll }); assert.equal(p.list.length, n * 10); assert.equal(p.list.reduce((s, q) => s + q.dmg, 0), d.total); assert.equal(p.list.filter(q => q.last && q.dead).length, n);
    assert.ok(p.list[0].at >= 100 && p.list.every((q, i) => !i || q.at >= p.list[i - 1].at)); assert.ok(p.list.at(-1).at <= T.roll, `${p.list.at(-1).at}`); if (n > 1) { const avg = id => { const a = p.list.filter(q => q.id === id); return a.reduce((s, q) => s + q.at, 0) / a.length; }; assert.ok(avg(n - 1) > avg(0) + 0.2 * T.roll * (n - 1) / n - 60); } const last = id => p.list.filter(q => q.id === id && q.last); assert.equal(last(0)[0].at, Math.max(...p.list.filter(q => q.id === 0).map(q => q.at)), 'last 真的是最後一段'); }
});
test('王怪免疫：只跳一個原廠 MISS、不死、沒有爆擊；其他怪照常（R27）', () => {
  const [d, at] = fakeHit(3, { tw: () => true }); d.mobs.push({ id: 'boss', dead: false, hits: [{ dmg: 0, crit: true }] }); at.push({ id: 'boss', x: 200, y: 400, u: 0.5, tw: false }); assert.equal(badDamage(d), null); assert.match(badDamage({ ...d, mobs: [{ id: 1, dead: true, hits: [{ dmg: 0 }] }], total: 0 }), /段數/, '免疫就不能死'); assert.match(badDamage({ mobs: [{ id: 1, dead: false, hits: [{ dmg: 7 }] }], total: 7 }), /段數/);
  const p = planNumbers(d, at, K.rng(1), { roll: 2100 }), boss = p.list.filter(q => q.id === 'boss'); assert.equal(boss.length, 1); assert.deepEqual([boss[0].miss, boss[0].crit, boss[0].dead], ['miss', false, false]); assert.ok(quadsAt(p, boss[0].at + 50).list.some(q => q.name === 'miss')); assert.equal(p.list.length, 31);
  assert.equal(totalText(0), '', '只有王＝沒有總傷害');
});
test('第 10 段落下那一刻，那隻才標記死亡（R26-2）；總傷害砸下前全部死完', () => {
  for (const [, T] of TEMPOS) { const [d, at] = fakeHit(30), p = planNumbers(d, at, K.rng(6), { roll: T.roll }); for (const m of d.mobs) { const mine = p.list.filter(q => q.id === m.id); assert.deepEqual(mine.map(q => q.last && q.dead), [...Array(9).fill(false), true]); assert.ok(mine[9].at <= T.roll); } }
});
test('線上有幾隻就跳幾隻的份：不在畫面上的不演、沒打到就什麼都沒有（R16-4）', () => {
  const [d, at] = fakeHit(4), p = planNumbers(d, at.slice(0, 2), K.rng(1), { roll: 2100 }); assert.equal(p.list.length, 20); const none = planNumbers({ mobs: [], total: 0 }, at, K.rng(1), { roll: 2100 }); assert.deepEqual(none, { list: [] }); assert.equal(quadsAt(none, 500).n, 0);
});
test('數字看被打的怪：天翼怪用天翼的字與 CRITICAL、RO 怪用 RO 的字與爆炸底，同時出現（R17）', () => {
  const [d, at] = fakeHit(8, { tw: i => i % 2 === 0 }), p = planNumbers(d, at, K.rng(2), { roll: 2100 }); let both = 0; const seen = { tcrit: 0, boom: 0 };
  for (let ms = 100; ms < 1600; ms += 16) { const { list } = quadsAt(p, ms), t = list.filter(q => /^t\d/.test(q.name)).length, r = list.filter(q => /^[nc]\d/.test(q.name)).length; if (t && r) both++; for (const k of Object.keys(seen)) seen[k] = Math.max(seen[k], list.filter(q => q.name === k).length); } assert.ok(both > 40, `${both}`); assert.ok(seen.tcrit >= 1 && seen.boom >= 1);
  const only = tw => { const [d2, at2] = fakeHit(5, { tw: () => tw }), q = planNumbers(d2, at2, K.rng(3), { roll: 2100 }), all = new Set(); for (let ms = 0; ms < 2400; ms += 16) for (const x of quadsAt(q, ms).list) all.add(x.name); return [q, all]; };
  const [, twOnly] = only(true), [, ro] = only(false); assert.ok(![...twOnly].some(x => /^[nc]\d|boom/.test(x)), '全是天翼怪'); assert.ok(![...ro].some(x => /^t(\d|crit)/.test(x)));
});
test('次元斬放寬：天翼怪 10 段全部跳出、每個爆擊都有爆炸；一般攻擊每包 6 段、只有第一個爆擊有爆炸的上限不變（R17）', () => {
  const [d, at] = fakeHit(1, { tw: () => true, crit: 3 }), p = planNumbers(d, at, K.rng(8), { roll: 2100 }), crits = p.list.filter(q => q.crit); assert.equal(p.list.length, 10); assert.equal(crits.length, 3); for (const c of crits) assert.ok(quadsAt(p, c.at + 20).list.some(q => q.name === 'tcrit' && Math.abs(q.x - c.x) < 0.01), '這個爆擊沒有爆炸');
  for (const q of p.list) assert.ok(quadsAt(p, q.at + 300).list.filter(x => /^t\d/.test(x.name)).length >= q.text.length); assert.equal(PER_PACKET, 6); assert.ok(DIGIT_MS > NUM.lifeMs);
});
test('沒打中：天翼怪 Miss／Block 用天翼的圖，RO 怪用 RO 的 Miss（R17）', () => {
  const p = planNumbers({ mobs: [{ id: 1, hits: [{ dmg: 0 }, { dmg: 0, block: true }] }, { id: 2, hits: [{ dmg: 0, crit: true }, { dmg: 5 }] }], total: 5 }, [{ id: 1, x: 100, y: 300, u: 0, tw: true }, { id: 2, x: 300, y: 300, u: 0, tw: false }], K.rng(1), { roll: 100 }), got = new Set(quadsAt(p, 170).list.map(q => q.name)); for (const n of ['tmiss', 'tblock', 'miss', 'n5']) assert.ok(got.has(n), n); assert.ok(!got.has('boom') && p.list.every(q => !q.crit), '沒打中不算爆擊（也不放爆擊聲）');
});
test('一次畫完：60 隻各 10 段也不超過一張圖集、350 個同時、不溢出；太多時留爆擊；減少動態沒有放射閃光與壓暗（R16-1）', () => {
  const [d, at] = fakeHit(60, { crit: 3 }), p = planNumbers(d, at, K.rng(5), { roll: 2100 }); let most = 0; for (let ms = 0; ms < 2500; ms += 16) { const r = quadsAt(p, ms); most = Math.max(most, r.live); assert.ok(r.n < NUM.quads, '頂點暫存要夠'); for (const q of r.list) assert.ok([q.x, q.y, q.w, q.h, q.a].every(Number.isFinite)); } assert.ok(most > 150 && most <= NUM.cap, `${most}`);
  const flood = { list: Array.from({ length: 500 }, (_, i) => ({ ...p.list[0], tw: false, miss: null, at: 0, crit: i < 60, text: '7' })) }, r = quadsAt(flood, 300); assert.equal(r.live, 350); assert.equal(r.list.filter(q => q.name === 'boom').length, 60, '爆擊都留著');
  const calm = new Set(); for (let ms = 0; ms < 2500; ms += 16) for (const q of quadsAt(p, ms, { calm: true }).list) calm.add(q.name); for (const n of ['lens1', 'lens2']) assert.ok(!calm.has(n), n); const dark = quadsAt(p, 600, { dim: 1 }).list; assert.ok(dark.every(q => q.a <= 0.06), '總傷害出場時小數字暗下');
});
test('圖集：39 張原版小圖放進一張 512×256，互不重疊；天翼圖沒載到，RO 照樣（R16-1、R17）', async () => {
  const size = { number: [10, 13], critical: [10, 13], lens: [32, 128], msg: [49, 16] }, image = async url => (url.includes('tw-damage') ? { width: 339, height: 81 } : url.includes('critical-bg') ? { width: 70, height: 60 } : (([width, height]) => ({ width, height }))(size[url.match(/damage\/([a-z]+)/)[1]])), drawn = [], canvas = (width, height) => ({ width, height, getContext: () => ({ drawImage: (...a) => drawn.push(a), fillRect() {} }) });
  const { rects } = await loadNumbers(image, canvas), all = Object.entries(rects); assert.equal(all.length, 24 + 13); for (const n of names) assert.ok(rects[n], n); for (const [i, [a, [x, y, w, h]]] of all.entries()) { assert.ok(x >= 0 && y >= 0 && x + w <= ATLAS.w && y + h <= ATLAS.h, a); for (const [b, r] of all.slice(i + 1)) assert.ok(x + w < r[0] || r[0] + r[2] < x || y + h < r[1] || r[1] + r[3] < y, `${a} 疊到 ${b}`); } assert.deepEqual(drawn.find(a => a[3] === TW_RECTS.critical[2])?.slice(1, 5), [...TW_RECTS.critical]);
  const ro = await loadNumbers(async url => { if (url.includes('tw-damage')) throw new Error('404'); return image(url); }, canvas); assert.ok(ro.rects.n0 && !ro.rects.t0);
});
// ---- 招式名稱（R18～R23）
const SCREEN = { W: 430, H: 932 }, box = (i, q, d = SCREEN) => { const p = wordPose(i, q, d); return p && [p.x / d.W, p.y / d.H, p.kx * 392 / Math.min(d.W, d.H)]; };
test('招式名稱：六字等距 0.17 秒連砸、中間不停；諸神黃昏由上到下排成一直排、置中、一樣大（R21-1、R22）', () => {
  assert.equal(NAME, '諸神黃昏斷界'); const gap = WORD.at.slice(1).map((v, i) => v - WORD.at[i]); assert.ok(gap.every(v => v >= 150 && v <= 170), `${gap}`); for (let i = 0; i < 6; i++) { assert.equal(wordPose(i, WORD.at[i] - 25, SCREEN), null, '還沒輪到'); assert.ok(wordPose(i, WORD.at[i] + 1, SCREEN)); }
  const at = [0, 1, 2, 3].map(i => box(i, WORD.at[4] - 1)); at.forEach((b, i) => { assert.ok(Math.abs(b[0] - 0.5) < 0.01, '置中'); if (i) assert.ok(b[1] > at[i - 1][1] + 0.2); }); const a = box(0, 1), b = box(0, 160); assert.ok(a[2] > 2 * b[2], '從大砸到小');
});
test('「斷」先從正中央撐大、把四字推開一半，「界」再衝出、把「斷」往上頂，四字縮小擠到四角（R21-2、R22）', () => {
  const mid = box(4, WORD.at[4]); assert.ok(Math.abs(mid[0] - 0.5) < 0.03 && Math.abs(mid[1] - 0.5) < 0.01); const half = box(0, WORD.at[5] - 1), before = box(0, WORD.at[4] - 1), end = [0, 1, 2, 3, 4, 5].map(i => box(i, 1300)); assert.ok(half[2] < before[2] * 0.95 && half[2] > end[0][2] * 1.1, '推開一半');
  assert.ok(end[4][1] < 0.36 && end[5][1] > 0.64 && Math.min(end[4][2], end[5][2]) > 1.9 * Math.max(...end.slice(0, 4).map(b => b[2]))); assert.deepEqual(end.slice(0, 4).map(b => [b[0] > 0.5, b[1] > 0.5]), [[false, false], [true, false], [false, true], [true, true]], '諸左上、神右上、黃左下、昏右下');
  const wide = { W: 932, H: 430 }, w = [0, 1, 2, 3, 4, 5].map(i => box(i, 1300, wide)); assert.deepEqual(w.slice(0, 4).map(b => [b[0] > 0.5, b[1] > 0.5]), [[false, false], [true, false], [false, true], [true, true]]); assert.ok(w[4][0] < 0.4 && w[5][0] > 0.6, '橫式：左右並列'); for (let i = 1; i < 4; i++) assert.ok(box(i, 659, wide)[0] > box(i - 1, 659, wide)[0]);
});
test('全部凍住約半秒 → 黑白反轉約 0.12 秒 → 劈開（R21-3）；短版不演名稱；每砸一下都震、凍住前收乾淨', () => {
  for (const T of [K.TEMPO.std, K.TEMPO.slow]) { const cut = K.cutAt(T), still = T.hold - WORD.invert, a = K.strikeFrame(T.still + T.word, T); assert.ok(still >= 500 && still <= 700); for (let ms = T.still + T.word; ms < cut; ms += 10) { const f = K.strikeFrame(ms, T); assert.deepEqual([f.word, f.zoom, f.lineW, f.beat], [T.word, a.zoom, a.lineW, 'hold']); assert.equal(f.invert, ms >= cut - 120); } assert.equal(K.strikeFrame(cut + 1, T).word, -1); assert.equal(K.strikeFrame(cut + 1, T).invert, false); assert.deepEqual(wordShake(T.word, T.word), { x: 0, y: 0, zoom: 0 });
    for (const at of WORD.at) { let max = 0; for (let v = 0; v < 90; v += 5) max = Math.max(max, Math.abs(wordShake(at + 40 + v, T.word).y)); assert.ok(max > 5 && max < 24, `${at} 震 ${max}`); } }
  for (let ms = 0; ms < K.totalOf(K.TEMPO.short); ms += 20) assert.equal(K.strikeFrame(ms, K.TEMPO.short).word, -1);
});
test('主角：砸字到劈開這段和畫面同一層、一起被劈開，碎開後又看得清楚；沒有名稱的短版一直在最前面（中控轉使用者定案 v10）', () => {
  const T = K.TEMPO.std, c = K.cutAt(T); for (let ms = 0; ms < K.sealAt(T); ms += 20) { const v = K.strikeFrame(ms, T).shown; if (ms >= c && ms < c + T.cut) assert.equal(v, 0); else if (ms < c || ms > c + T.cut + 350) assert.equal(v, 1); } for (let ms = 0; ms < K.sealAt(K.TEMPO.short); ms += 20) assert.equal(K.strikeFrame(ms, K.TEMPO.short).shown, 1);
});
test('字圖：一張小圖、只在蓄力時載（R23「字圖下載要小、不進開場必載」）', async () => {
  const { readFileSync } = await import('node:fs'), src = n => readFileSync(new URL(`../ops/ro-stack/dashboard/${n}`, import.meta.url), 'utf8'); assert.ok(INK.w * INK.h <= 1536 * 1024); assert.match(src('odin-strike.mjs'), /function ensure\(\) \{[^}]*inkSheet\('words'[^}]*inkSheet\('digits'/); assert.equal((src('odin-strike.mjs').match(/inkSheet\(/g) ?? []).length, 3, '只有蓄力（ensure）會載'); assert.ok(DIGIT_SHEET.w * DIGIT_SHEET.h <= 1024 * 1024);
});
// ---- 中文總傷害（R30）
test('總傷害改寫成中文大寫：捨去到仟、仟位 0 或一千萬以上只寫到萬、未滿一萬照寫、最多八字（R30-2、R35-B）', () => {
  for (const [n, want] of [[2255914, '貳佰貳拾伍萬伍仟'], [2250048, '貳佰貳拾伍萬'], [1052999, '壹佰零伍萬貳仟'], [103000, '拾萬參仟'], [2703354, '貳佰柒拾萬參仟'], [2005000, '貳佰萬伍仟'], [158000, '拾伍萬捌仟'], [64999, '陸萬肆仟'], [10999, '壹萬'], [1110000, '壹佰壹拾壹萬'], [1100000, '壹佰壹拾萬'], [8700, '捌仟'], [999, ''], [0, ''], [NaN, ''], [12345678, '壹仟貳佰參拾肆萬'], [10045000, '壹仟零肆萬']]) assert.equal(totalText(n), want, String(n));
  for (let n = 1000; n < 9e7; n = Math.floor(n * 1.05) + 1) { const s = totalText(n); assert.ok(s.length >= 2 && s.length <= 8 && /[萬仟]$/.test(s) && [...s].every(c => DIGITS.includes(c)), `${n} ${s}`); }
});
test('一個字一個字快速砸、最後一個最大最重、停一下再掃掉、在盧恩之前收完；站位不出畫面、不蓋到主角（R30-3）', () => {
  for (const [, T] of TEMPOS) for (const text of ['拾萬', '陸拾萬', '壹佰零萬', '壹佰零伍萬', '貳佰貳拾伍萬', '壹佰零伍萬貳仟', '貳佰參拾萬玖仟', '貳佰貳拾伍萬伍仟', '捌佰玖拾柒萬陸仟', '參佰零捌萬肆仟']) { const n = text.length, L = { W: 430, S: 1 }; for (let i = 1; i < n - 1; i++) assert.equal(landAt(i, n) - landAt(i - 1, n), TOTAL.stepMs); const last = landAt(n - 1, n), hold = T.sum - TOTAL.outMs - last; assert.ok(hold > 780 && hold < 1750, `${text} 停 ${hold}`); assert.equal(totalPose(text, n - 1, last - TOTAL.landMs - 1, L), null);
    const at = [...text].map((_, i) => totalPose(text, i, last + 500, L)), size = at.map(p => p.k); at.forEach(p => { assert.ok(p.x > 40 && p.x < 390 && p.y > 130 && p.y < 330, `${text} ${p.x},${p.y}`); assert.equal(p.soft, 0); }); assert.ok(size.slice(0, -1).every((k, i) => k * 392 / 512 < size[n - 1] * 1.05), `${text} 最後一個要最大`); if (n > 6) assert.deepEqual(at.map(p => p.y < 230), [true, true, true, true, ...Array(n - 4).fill(false)], '兩排、上排四個'); if (n > 6) for (const p of at) assert.ok(p.x - p.left * p.k >= 26 * 430 / 720 - 0.5 && p.x + p.right * p.k <= 694 * 430 / 720 + 0.5, `${text} 切到邊`); if (n > 6) at.forEach((p, i) => { if (i && i !== 4) assert.ok(p.x - p.left * p.k > at[i - 1].x + at[i - 1].right * at[i - 1].k + 2, `${text} 第 ${i + 1} 個字黏住`); }); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(Math.hypot(at[i].x - at[j].x, at[i].y - at[j].y) > 80, `${text} 疊在一起`); const early = totalPose(text, 0, 20, L); assert.ok(early.k > size[0] * 1.3 && early.soft > 1, '從大砸到定位'); }
  assert.ok(Math.abs(totalShake(6, landAt(5, 6) + 2).y) > 1.7 * Math.abs(totalShake(6, landAt(2, 6) + 2).y), '「萬」震最重'); assert.ok(Math.abs(totalShake(6, landAt(5, 6) + 500).y) < 0.05, '停的時候不晃'); assert.ok(BIG_DRUM.layers[0].take > DIGIT_DRUM.layers[0].take);
});
// ---- 怪夠多才就緒（R32）
test('怪要夠多：12 隻當場就能斬（R47-4，換圖後第一刀不能沒反應）、8 隻以下持續 1.5 秒才收；11 隻不行；來回跳動不會忽開忽關（R32）', () => {
  const run = list => { const g = K.crowdGate(), out = []; let t = 0; for (const [count, ms] of list) for (let k = 0; k < ms; k += 50) { out.push(g.update(count, t)); t += 50; } return out; }; assert.deepEqual(K.STRIKE.crowd.show, 12); assert.deepEqual(K.STRIKE.crowd.hide, 8);
  assert.ok(run([[11, 5000]]).every(v => !v)); assert.ok(run([[12, 1000]]).every(Boolean), '一夠就行'); assert.deepEqual(run([[11, 100], [12, 50]]), [false, false, true]); const flips = a => a.filter((v, i) => i && v !== a[i - 1]).length;
  assert.equal(flips(run([[14, 600], ...Array.from({ length: 30 }, (_, i) => [i % 2 ? 12 : 7, 400])])), 0, '跳動不閃'); const off = run([[14, 600], [7, 2000]]); assert.equal(off.lastIndexOf(true) * 50, 600 + 1450); assert.ok(run([[14, 600], [8, 9000]]).at(-1), '剛好 8 隻還留著');
});
test('碎：由起筆往收筆依序剝落，大塊先小塊後；2～3 塊衝過鏡頭（R10-4）', () => {
  let bigRush = 0; for (const deg of [20, 50, 135, 250, 300]) { const L = K.fitSlash(stroke(215, 466, deg, 300), 430, 932, K.rng(deg)), { big } = K.strikeMesh(L, K.rng(deg + 1), { hero: [215, 480] }), rows = new Map(); for (let i = 0; i < big.length; i += 19) rows.set(`${big[i + 2]},${big[i + 3]}`, { u: K.onLine(L, big[i + 2], big[i + 3]).u, at: big[i + 17], dur: big[i + 18], z: big[i + 9] });
    const all = [...rows.values()], rush = all.filter(r => r.dur < 0), rest = all.filter(r => r.dur > 0), early = rest.filter(r => r.u < 0.3), late = rest.filter(r => r.u > 0.7), avg = a => a.reduce((s, r) => s + r.at, 0) / a.length; bigRush += rush.length; assert.ok(rush.length <= 3 && rush.every(r => r.z > K.STRIKE.focal)); if (early.length && late.length) assert.ok(avg(late) > avg(early) + 0.12); }
  assert.ok(bigRush >= 10, `五刀只有 ${bigRush} 塊衝過鏡頭`);
});
test('光敏：閃白只有合上那一次（原技術要求「全畫面閃白最多 1 次」）', () => {
  for (const [, T] of TEMPOS) { let rises = 0, last = 0; for (let ms = 0; ms < K.totalOf(T); ms++) { const f = K.strikeFrame(ms, T).flash; if (f > 0.05 && last <= 0.05) rises++; last = f; } assert.equal(rises, 1); }
});
test('撕裂：順刀向的不對稱鋸齒——慢慢長出、突然收回，大小懸殊；兩刀不一樣、同種子一樣（R4-2、R5-1）', () => {
  const r = K.tearRow(K.rng(3)), d = Array.from(r).slice(1).map((v, i) => v - r[i]), up = d.filter(x => x > 0).length, down = d.filter(x => x < 0).length; assert.ok(up > 2.2 * down, `上升 ${up} 下降 ${down}`);
  const peaks = []; for (let i = 1; i < r.length - 1; i++) if (r[i] > r[i - 1] && r[i] > r[i + 1]) peaks.push(r[i]); peaks.sort((a, b) => a - b); assert.ok(peaks.length > 12 && peaks.at(-1) > 5 * peaks[Math.floor(peaks.length * 0.2)], '大小要懸殊'); assert.deepEqual(K.tearRow(K.rng(3)), r); assert.notDeepEqual(K.tearRow(K.rng(4)), r);
});
test('碎片：拼起來剛好是整個畫面；越靠近刀口越細；大塊、晶屑少的那一版（使用者 R25 選定），沒有第二套', () => {
  const shards = [];
  for (const [W, H] of SCREENS) for (const deg of [0, 45, 90, 200, 305]) {
    const L = K.fitSlash(stroke(W / 2, H / 2, deg, 300), W, H, K.rng(deg)), polys = K.shardPolys(L, K.rng(deg + 1), 1), total = polys.reduce((s, p) => s + K.areaOf(p), 0); assert.ok(Math.abs(total / ((W + 80) * (H + 80)) - 1) < 0.01, `面積 ${total}`);
    const near = [], far = []; for (const p of polys) { const c = [0, 1].map(k => p.reduce((s, q) => s + q[k], 0) / p.length), v = Math.abs(K.onLine(L, ...c).d); if (v < 60) near.push(K.areaOf(p)); else if (v > 150) far.push(K.areaOf(p)); } if (far.length > 1) { const avg = a => a.reduce((x, y) => x + y, 0) / a.length; assert.ok(avg(far) > 2.5 * avg(near), `${deg}°`); }
    { const m = K.strikeMesh(L, K.rng(deg + 2), { hero: [W / 2, H / 2] }); shards.push(m.shards); assert.equal(m.chips, 40); assert.equal(m.big.length % 19, 0); assert.ok(m.split > 0 && m.split * 19 <= m.big.length); assert.ok([...m.big, ...m.small].every(Number.isFinite)); }
  }
  const mean = shards.reduce((a, b) => a + b, 0) / shards.length; assert.ok(mean > 40 && mean < 70 && Math.max(...shards) < 90, `每刀塊數 ${shards}`); assert.equal('DENSITY' in K, false);
});
test('碎片與晶屑：主角周圍留乾淨（R5-2）', () => {
  const L = K.fitSlash(stroke(215, 466, 45, 300), 430, 932, K.rng(1)), hero = [215, 480], { small } = K.strikeMesh(L, K.rng(9), { chips: 120, hero }); for (let i = 0; i < small.length; i += 19) assert.ok(Math.hypot(small[i + 2] - hero[0], small[i + 3] - hero[1]) >= 39);
});
test('星雲取景：刀口後面有亮部、畫面至少四成深黑；同種子同取景（R5-1）', () => {
  const n = 72, m = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 36, y - 36) / 36; m[y * n + x] = r > 0.98 ? 0 : 0.12 + 0.66 * Math.max(0, Math.sin(x * 0.17 + 1) * Math.sin(y * 0.13)); }
  const seen = new Set(); let ok = 0; for (let s = 0; s < 40; s++) { const L = K.fitSlash(stroke(215, 466, s * 9, 300), 430, 932, K.rng(s)), f = K.frameNebula({ size: n, m }, L, K.rng(s)); if (f.ok) { ok++; assert.ok(f.dark >= 0.4 && f.lit >= 0.17); } seen.add(f.M.map(v => v.toFixed(5)).join()); assert.deepEqual(f, K.frameNebula({ size: n, m }, L, K.rng(s))); const R = Math.hypot(430, 932) / 2 * Math.hypot(f.M[0], f.M[1]) + Math.hypot(...f.o); assert.ok(R <= 0.4701, '取景不能超出圓形的圖'); }
  assert.ok(ok >= 36, `合格 ${ok}/40`); assert.equal(seen.size, 40);
  { const haze = m.map((v, i) => (Math.hypot(i % n - 36, Math.floor(i / n) - 36) > 35 ? 0 : 0.5)); for (let s = 0; s < 10; s++) assert.equal(K.frameNebula({ size: n, m: haze }, K.fitSlash(stroke(215, 466, s * 36, 300), 430, 932, K.rng(s)), K.rng(s), 8).ok, false, '一片灰亮、沒有深黑的不算合格'); }
});
test('13 張星雲洗牌輪流：全部出過才重複；同一張的原色與調色不連續、跨輪也不連續；原色那七張完全不調色（R35-A、R36）', () => {
  assert.equal(NEBULAE.length, 13); assert.equal(NEBULAE.filter(n => n.name === n.from).length, 7); for (const n of NEBULAE) assert.equal(Math.max(...n.tone), 1); assert.ok(!/uTint \*|\(c - m\)/.test(GLSL.SPACE_FS.match(/vec3 key[^\n]*/)[0]), '宇宙也不動顏色');
  for (let s = 0; s < 40; s++) { const next = nebulaBag(NEBULAE, K.rng(s)), got = Array.from({ length: 65 }, next); for (let r = 0; r < 5; r++) assert.equal(new Set(got.slice(r * 13, r * 13 + 13).map(n => n.name)).size, 13); got.forEach((n, i) => { if (i) assert.notEqual(n.from, got[i - 1].from, `${got[i - 1].name}→${n.name}`); }); } const one = nebulaBag([{ name: 'x' }], K.rng(1)); assert.equal(one().name + one().name, 'xx'); assert.equal(nebulaBag([], K.rng(1))(), null);
});
// ---- 玩家自己畫的刀線（R28-B、R29）
const draw = (f, n = 70, ms = 1200) => Array.from({ length: n + 1 }, (_, i) => { const [x, y] = f(i / n); return { x, y, t: ms * i / n }; }), PI = Math.PI;
const WILD = { 直: u => [70 + 290 * u, 690 - 360 * u], 彎: u => [60 + 300 * u, 760 - 300 * u - 140 * Math.sin(PI * u)], S: u => [215 + 120 * Math.sin(2 * PI * u), 220 + 480 * u], 由下往上: u => [120 + 190 * Math.sin(1.5 * u), 800 - 560 * u], U: u => [215 - 120 * Math.cos(PI * u), 400 + 200 * Math.sin(PI * u)], 髮夾: u => (u < 0.5 ? [80 + 500 * u, 300] : [330 - 500 * (u - 0.5), 340]), 幾乎一圈: u => [215 + 110 * Math.cos(5.76 * u), 460 + 110 * Math.sin(5.76 * u)], 兩圈: u => [215 + 100 * Math.cos(12.5 * u), 460 + 100 * Math.sin(12.5 * u) + 40 * u], 塗抹: u => [215 + 130 * Math.sin(30 * u), 400 + 120 * u], 貼邊: u => [6 + 4 * Math.sin(3 * u), 300 + 90 * u], 貼邊長彎: u => [14 + 26 * Math.sin(3.1 * u), 200 + 420 * u], 貼邊彎: u => [4 + 40 * Math.sin(3.1 * u), 300 + 110 * u], 很短: u => [200 + 60 * u, 500 - 45 * u], 很短的彎: u => [200 + 60 * u, 500 - 45 * Math.sin(3.1 * u)], 角落: u => [420 - 60 * u, 6 + 50 * u * u] };
const crossings = P => { let n = 0; for (let i = 0; i + 1 < P.n; i++) for (let j = i + 2; j + 1 < P.n; j++) { const o = (a, b, c) => Math.sign((P.x[b] - P.x[a]) * (P.y[c] - P.y[a]) - (P.y[b] - P.y[a]) * (P.x[c] - P.x[a])); if (o(i, i + 1, j) * o(i, i + 1, j + 1) < 0 && o(j, j + 1, i) * o(j, j + 1, i + 1) < 0) n++; } return n; };
test('刀線照手指走過的路：正常畫的彎、S、由下往上，離原路徑平均不到 9 px；直的還是原本那條直刀（R28-B-1、B-3）', () => {
  for (const k of ['彎', 'S', '由下往上']) { const pts = draw(WILD[k]), L = K.strikeLine(pts, 430, 932, K.rng(1)); assert.ok(L.path, `${k} 要是彎線`); const off = pts.map(p => Math.abs(K.onLine(L, p.x, p.y).d)), avg = off.reduce((a, b) => a + b, 0) / off.length; assert.ok(avg < 9, `${k} 平均離 ${avg.toFixed(1)}`); assert.ok(K.onLine(L, pts[0].x, pts[0].y).u < K.onLine(L, pts.at(-1).x, pts.at(-1).y).u, '起筆那頭是 0'); }
  for (let deg = 0; deg < 360; deg += 23) { const pts = stroke(215, 466, deg, 300), { drawn, ...L } = K.strikeLine(pts, 430, 932, K.rng(deg)); assert.deepEqual(L, K.fitSlash(pts, 430, 932, K.rng(deg)), '直刀和原本完全一樣'); assert.ok(drawn[0] < drawn[1]); }
});
test('極端畫法都有好看的結果：線不打結、把畫面分成兩半、兩端衝出畫面、轉彎不會太急（R28-B-2、B-4）', () => {
  for (const [W, H] of SCREENS) for (const [k, f] of Object.entries(WILD)) { const pts = draw(f).map(p => (W > H ? { x: p.y, y: p.x, t: p.t } : p)), L = K.strikeLine(pts, W, H, K.rng(3)), tag = `${k} ${W}x${H}`; for (const u of [-0.3, 1.3]) { const [x, y] = K.linePoint(L, u); assert.ok(x < 1 || y < 1 || x > W - 1 || y > H - 1, `${tag} 沒有衝出畫面 ${x},${y}`); } assert.ok(L.len >= 0.6 * Math.min(W, H), `${tag} 太短 ${L.len}`); const sides = new Set(); for (let i = 0; i < 400; i++) sides.add(Math.sign(K.onLine(L, (i % 20 + 0.5) * W / 20, (Math.floor(i / 20) + 0.5) * H / 20).d)); assert.ok(sides.has(1) && sides.has(-1), `${tag} 沒有切成兩半`); { const [x, y] = K.linePoint(L, 0.5); assert.ok(elbow(x, y, K.frameAt(L, 0.5).n, W, H) > 0.13 * Math.min(W, H), `${tag} 貼著邊，一側沒東西可裂`); }
    if (!L.path) continue; assert.equal(crossings(L.path), 0, `${tag} 打結了`); for (let u = 0; u < 1; u += 0.02) { const a = pathFrame(L.path, u).t, b = pathFrame(L.path, u + 0.02).t, turn = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1])), step = 0.02 * L.len; assert.ok(turn < step / 38 + 0.05, `${tag} u=${u.toFixed(2)} 轉太急 ${turn.toFixed(2)}`); } }
});
test('彎線的碎片：每塊都是凸的、拼起來剛好是整個畫面；往線的兩側飛；由起筆往收筆剝落（R28-B-2、B-3「碎片切割用同一份折線」）', () => {
  for (const [W, H] of SCREENS) for (const k of ['彎', 'S', 'U', '幾乎一圈', '貼邊彎']) { const pts = draw(WILD[k]).map(p => (W > H ? { x: p.y, y: p.x, t: p.t } : p)), L = K.strikeLine(pts, W, H, K.rng(5)), polys = K.shardPolys(L, K.rng(6), 1.9), sum = polys.reduce((s, p) => s + K.areaOf(p), 0); assert.ok(Math.abs(sum / ((W + 80) * (H + 80)) - 1) < 0.01, `${k} 面積 ${sum}`); assert.ok(polys.length > 14 && polys.length < 130, `${k} ${polys.length} 塊`); const cross = polys.map(p => { const d = p.map(q => K.onLine(L, ...q).d); return Math.min(Math.max(...d, 0), Math.max(...d.map(v => -v), 0)); }).sort((a, b) => b - a); assert.ok(cross[0] < 34, `${k} 碎片跨到刀線另一側 ${cross.slice(0, 5).map(v => Math.round(v))}`);
    for (const p of polys) { const s = new Set(p.map((a, i) => { const b = p[(i + 1) % p.length], c = p[(i + 2) % p.length], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); return Math.abs(z) < 1e-3 ? 0 : Math.sign(z); })); s.delete(0); assert.ok(s.size <= 1, `${k} 有凹的碎片`); } const m = K.strikeMesh(L, K.rng(7), { hero: [W / 2, H / 2] }); assert.ok([...m.big, ...m.small].every(Number.isFinite)); }
});
test('查表：直刀填進表裡和原本的公式一致（刀口附近差不到 0.1 px）；彎線刀口差不到 0.7 px（離 30 px 處 1.4 px）；分段算和一次算一樣（R28-B-3「直線要和現在的結果一致」）', () => {
  const look = (T, W, H, x, y) => { const { w, h, from, span } = TABLE, X = (x / W - from) / span * (w - 1), Y = (y / H - from) / span * (h - 1), i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j, at = (p, q, c) => T[((j + q) * w + i + p) * 4 + c]; return [0, 1].map(c => (at(0, 0, c) * (1 - a) + at(1, 0, c) * a) * (1 - b) + (at(0, 1, c) * (1 - a) + at(1, 1, c) * a) * b); };
  for (const [W, H] of SCREENS) for (const [name, pts, worst] of [...[0, 40, 90, 200, 300].map(d => [`直 ${d}`, stroke(W / 2, H / 2, d, 300), 0.1]), ['S', draw(WILD.S), 0.7], ['彎', draw(WILD.彎), 0.7]]) { const L = K.strikeLine(pts, W, H, K.rng(9)), line = (x, y) => K.onLine(L, x, y), T = lineTable(line, W, H), parts = []; for (let r = 0; r < TABLE.h; r += 16) parts.push(...lineTable(line, W, H, r, 16)); assert.deepEqual(Float32Array.from(parts), T); let bad = 0; for (let u = 0.02; u < 1; u += 0.02) for (const d of [-30, -6, 0, 6, 30]) { const [x, y] = K.linePoint(L, u, d), q = K.onLine(L, x, y), t = look(T, W, H, x, y); bad = Math.max(bad, Math.abs(t[1] - q.d) * (worst > 0.5 && Math.abs(d) > 6 ? 0.5 : 1)); assert.ok(Math.abs(t[0] - q.u) * L.len < 4, `${name} u 差 ${Math.abs(t[0] - q.u) * L.len}`); } assert.ok(bad < worst, `${name} ${W}x${H} 差 ${bad}`); }
});
// ---- 手勢（R28-B、R29）
const drag = (g, pts, ms = 16) => { let t = 0, s = g.down(pts[0][0], pts[0][1], 0); for (const [x, y] of pts.slice(1)) s = g.move(x, y, t += ms); return [s, t]; };
test('不放手就不施展：按住 60 秒、停著、改方向都還在劃；放手才出招；快速一劃也一樣（R29）', () => {
  const g = K.slashGate(); let [s] = drag(g, [[100, 500], [120, 480], [160, 430]]); assert.equal(s, 'slash'); for (let t = 1000; t <= 60000; t += 500) { s = g.move(160, 430, t); assert.equal(s, 'slash'); } s = g.move(90, 600, 60500); assert.equal(s, 'slash'); assert.equal(g.up(), 'strike'); assert.equal(g.points().length, 4, '停著不動不會一直長點');
  const quick = K.slashGate(); drag(quick, [[100, 500], [180, 420], [260, 340]], 16); assert.equal(quick.up(), 'strike'); const slow = K.slashGate(); drag(slow, Array.from({ length: 40 }, (_, i) => [100 + i * 3, 500]), 200); assert.equal(slow.up(), 'strike', '慢慢拖也算');
});
test('太短放手＝不施展；沒動就放手＝點一下，照舊給底下；一直塗也不會無限長點（R28-B-1、R29）', () => {
  const g = K.slashGate(); drag(g, [[100, 500], [120, 500], [160, 500]]); assert.equal(g.up(), 'fizzle', '總長 60'); drag(g, [[100, 500], [120, 500], [171, 500]]); assert.equal(g.up(), 'strike', '總長 71'); g.down(1, 1, 0); assert.equal(g.move(5, 3, 50), 'watch'); assert.equal(g.up(), 'pass');
  const r = K.slashGate(), path = Array.from({ length: 6000 }, (_, i) => [215 + 150 * Math.sin(i / 9), 400 + 100 * Math.cos(i / 7)]); drag(r, path); assert.ok(r.points().length <= 901); assert.deepEqual([r.points()[0].x, r.points().at(-1).x], [path[0][0], path.at(-1)[0]]);
});
// ---- 大招就緒的開場（R33、R34）
// ---- 累積與可以斬了（R43～R48）：負片從主角擴開再收回。跑假時鐘：每 16 毫秒一格，記下打了哪些鼓、負片多大
const SIZE = { short: 430, full: 900, goal: 86 };
function chest({ step = 16, from = 5000, aside, style = { kind: 'disc', pace: 'slow' } } = {}) {
  const drums = [], hints = [], c = { t: from, drums, hints, max: 0 }; c.h = createHeart({ beat: (name, i, ahead = 0) => drums.push({ t: c.t + ahead, name, i }), hint: () => hints.push(c.t), aside, style: () => style });
  c.run = (ms, each) => { const list = []; for (const end = c.t + ms; c.t < end; c.t += step) { const p = c.h.at(c.t, () => SIZE); list.push({ t: c.t, r: p?.k > 0 ? p.r : 0, k: p ? p.k : 0, flip: p?.flip ?? 0, zoom: p?.zoom ?? 1, glow: p?.glow ?? 0, full: p?.full ?? false }); each?.(p); } return list; }; return c;
}
const flips = list => { let n = 0, on = false; const at = []; for (const p of list) { const now = p.flip ? p.k > 0.02 && p.r < 860 : p.r * p.k > 20; if (now !== on) { on = now; if (on) { n++; at.push(p.t); } } } return { n, at }; }; // 進出負片幾次
test('累積：神力過 20／40／60／80% 各小跳一次，一次比一次遠（短邊的 15／30／50／75%）、鼓一次比一次重；擴開一聲、收回一聲，和負片同一格；平常什麼都不畫（R47-2）', () => {
  assert.deepEqual([STEP.at, STEP.reach], [[0.2, 0.4, 0.6, 0.8], [0.15, 0.30, 0.50, 0.75]]); const c = chest(); assert.ok(c.run(3000).every(p => p.r === 0), '沒過關＝不畫'); assert.equal(c.h.busy(), false, '平常 0 工作量'); let last = 0;
  STEP.reach.forEach((reach, i) => { const from = c.drums.length; c.h.step(i, c.t); const list = c.run(4000), top = Math.max(...list.map(p => p.r)); assert.ok(Math.abs(top - reach * 430) < 1 && top > last, `第 ${i + 1} 關 ${top}`); last = top; const [out, back] = c.drums.slice(from); assert.deepEqual([out.name, back.name, out.i, c.drums.length - from], ['step', 'step2', i, 2]);
    const grow = list.find(p => p.r > 0).t, peak = list.findIndex(p => p.r >= top - 0.01), shrink = list.slice(peak).find(p => p.r < top - 0.5).t; assert.ok(Math.abs(grow - out.t) <= 16 && shrink >= back.t && shrink - back.t <= 64, `鼓和負片同一格 ${grow - out.t} ${shrink - back.t}`); assert.equal(flips(list).n, 1); assert.equal(c.h.busy(), false); });
  for (const kit of [STEP_DRUM, STEP_BACK]) assert.ok(kit.gain.every((g, i) => !i || g > kit.gain[i - 1])); assert.ok(STEP_DRUM.gain.at(-1) < 0.5 * LUB_DRUM.gain[1], '累積的鼓比斬那一下輕');
});
test('一次倒一大群跨過好幾關：只跳最遠那一關；太密的等滿 3 秒再跳最新的（R47-2、R44 光敏）', () => {
  const c = chest(); c.h.step(0, c.t); c.run(300); c.h.step(1, c.t); c.run(400); c.h.step(2, c.t); const list = c.run(6000); assert.deepEqual(c.drums.map(d => [d.name, d.i]), [['step', 0], ['step2', 0], ['step', 2], ['step2', 2]]); assert.ok(c.drums[2].t - c.drums[0].t >= HEART.gapMs && c.drums[2].t - c.drums[0].t < HEART.gapMs + 40); assert.equal(flips(list).n, 1);
});
test('主畫面正在漫畫分格、離場空拍時過關：先記著，回到主角那一格補跳一次、只跳最新那一關，離上一次照樣隔 3 秒；神力變少就不算了；可以斬了就直接開始抓節奏（12/23 沉浸狩獵）', () => {
  let away = true; const c = chest({ aside: () => away }), steps = () => c.drums.filter(d => d.name === 'step'); c.h.step(0, c.t); c.run(9000); c.h.set(false, c.t); c.h.step(1, c.t); assert.ok(c.run(9000).every(p => p.r === 0)); assert.equal(c.drums.length, 0, '分格中：不跳、不響');
  away = false; const t = c.t; c.run(8000); assert.deepEqual(c.drums.map(d => [d.name, d.i]), [['step', 1], ['step2', 1]], '只補一次、最新那一關'); assert.ok(c.drums[0].t - t <= 16, '回來那一格就跳'); assert.equal(c.h.busy(), false);
  c.h.step(2, c.t); c.run(700); away = true; c.h.step(3, c.t); c.run(1000); away = false; c.run(5000); assert.deepEqual(steps().map(d => d.i), [1, 2, 3]); assert.ok(steps()[2].t - steps()[1].t >= HEART.gapMs, '光敏：一樣隔 3 秒');
  away = true; c.h.step(1, c.t); c.run(500); c.h.skip(); away = false; c.run(5000); assert.equal(steps().length, 3, '神力變少：記著的不算'); away = true; c.h.step(3, c.t); c.run(500); away = false; c.h.set(true, c.t); c.run(2500); assert.equal(steps().length, 3); assert.equal(c.drums.at(-1).name, 'lub', '可以斬了：直接開始數');
});
test('示範的光：每次換位置換方向、不出畫面；疊在上面但不擋點擊、不寫字；一秒後自己拿掉、再示範不會疊兩道', () => {
  const rnd = K.rng(8), got = Array.from({ length: 40 }, () => hintStroke(rnd, 430, 932)); for (const s of got) for (const k of [-0.5, 0.5]) { const x = s.x + Math.cos(s.angle) * s.length * k, y = s.y + Math.sin(s.angle) * s.length * k; assert.ok(x > 10 && x < 420 && y > 10 && y < 922, `${x},${y}`); } assert.ok(new Set(got.map(s => Math.round(s.angle * 100))).size > 35);
  const timers = new Map(); let id = 0; const el = tag => { const e = { tag, children: [], parent: null, style: {}, className: '', textContent: '', setAttribute() {}, append(...c) { for (const x of c) { x.parent = e; e.children.push(x); } }, remove() { if (e.parent) e.parent.children = e.parent.children.filter(c => c !== e); e.parent = null; }, animate() {} }; return e; }, all = e => [e, ...e.children.flatMap(all)], body = el('body'), doc = { body, createElement: el, defaultView: { setTimeout: fn => { timers.set(++id, fn); return id; }, clearTimeout: k => timers.delete(k) } };
  const hint = createHint({ doc, box: () => ({ left: 5, top: 7, w: 430, h: 932 }), rnd: K.rng(3) }); hint.show(); hint.show(); assert.equal(body.children.length, 1); for (const e of all(body).slice(1)) { assert.equal(e.textContent, ''); assert.match(e.style.cssText, /pointer-events:none/); } assert.equal(timers.size, 1); [...timers.values()][0](); assert.deepEqual([body.children.length, hint.shown()], [0, false]); hint.show(); hint.hide(); assert.deepEqual([body.children.length, timers.size], [0, 0]);
});
test('負片的著色器：同一種負片（色調、輪廓線同「靜」那一格）；主角不變色、貼著主角不畫輪廓線（沒有白邊）；圈外不畫；沒有彩虹與裂痕（R46、R47-1）', () => {
  const fs = GLSL.PULSE_FS; assert.match(fs, /dot\(c, LUM\) \* NEG_TONE/); assert.match(fs, /lineOf\(vP\) \* \(1\.0 - near\) \* vec3\(0\.165, 0\.188, 0\.235\)/); assert.ok(GLSL.STILL_FS.includes('g * NEG_TONE + lineOf(p) * vec3(0.165, 0.188, 0.235)'), '和斬擊開頭那一格同一組數字'); assert.match(fs, /m \* \(1\.0 - mine\)/, '主角保持原色'); assert.match(fs, /discard/); assert.equal('VEIL_FS' in GLSL, false, '霧的褪色拿掉（R47）');
});
test('盧恩：只在癒合出現、沿斷痕一個個亮、往上飄、越飄越小越淡；24 個字形同奧丁之眼（R4-5）', async () => {
  const L = K.fitSlash(stroke(215, 466, 200, 300), 430, 932, K.rng(2)), plan = K.runePlan(L, K.rng(3)), text = plan.filter(r => r.g < 24), main = text.slice(0, 12); for (const r of text) { const T = K.TEMPO.std, at = K.runesAt(T); assert.ok(r.at >= at); assert.equal(K.runeAt(r, L, at - 1), null); assert.equal(K.runeAt(r, L, K.totalOf(T) + 1), null); }
  main.forEach((r, i) => { if (i) assert.ok(r.at > main[i - 1].at && r.u > main[i - 1].u); const a = K.runeAt(r, L, r.at + r.cling - 5), b = K.runeAt(r, L, r.at + r.cling + r.life * 0.8), on = K.linePoint(L, r.u); assert.ok(Math.hypot(a.x - on[0], a.y - on[1]) < 1, '先刻在斷痕上'); assert.ok(b.y < a.y - 15 && b.size < a.size * 0.7 && b.alpha < a.alpha); assert.ok(a.size >= 38, '大而清楚'); });
  const { readFileSync } = await import('node:fs'), eye = readFileSync(new URL('../ops/ro-stack/dashboard/odin-eye.js', import.meta.url), 'utf8'); assert.equal(K.RUNE_GLYPHS, eye.match(/const RUNES = '([^']+)'/)[1]); assert.equal(K.RUNE_FONT, eye.match(/const RF = '([^']+)'/)[1]);
});
test('著色器：第一行是版本、負片色調照第五版（0.36, 0.40, 0.62）×0.8（R4-1「不准改得更亮或更藍」）', () => {
  for (const [name, s] of Object.entries(GLSL)) { assert.ok(s.startsWith('#version 300 es\n'), name); assert.equal((s.match(/void main\(\)/g) ?? []).length, 1, name); }
  assert.match(GLSL.STILL_FS, /NEG_TONE = vec3\(0\.288, 0\.32, 0\.496\)/); assert.deepEqual([0.36, 0.40, 0.62].map(v => +(v * 0.8).toFixed(3)), [0.288, 0.32, 0.496]);
});
test('金色色盤：透明不動、眼嘴保留、暗到亮都變金且明暗順序不變（R2-3）', () => {
  const p = new Uint8Array(1024), set = (i, c) => p.set([...c, 0], i * 4); set(0, [255, 0, 255]); set(1, [12, 8, 10]); set(2, [150, 60, 70]); set(3, [220, 110, 115]); set(4, [250, 150, 150]); set(5, [255, 220, 215]); const g = goldPalette(p, [0, 1, 2, 3, 4, 5]), rgb = i => [...g.slice(i * 4, i * 4 + 3)], lum = c => c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  assert.deepEqual(rgb(0), [255, 0, 255]); assert.deepEqual(rgb(1), [12, 8, 10]); for (let i = 2; i < 5; i++) { const [r, gg, b] = rgb(i); assert.ok(r > gg && gg > b, `色號 ${i}：${rgb(i)}`); assert.ok(lum(rgb(i + 1)) > lum(rgb(i))); } assert.ok(lum(rgb(5)) > 225, '最亮是奶白'); assert.deepEqual(p.slice(8, 11), new Uint8Array([150, 60, 70]), '不改原廠那份');
});
test('金色只換這一隻：原廠把精靈檔名寫回來也蓋不掉、動作檔不動、別隻不受影響（R2-3「所有動作自動套用」）', () => {
  const a = { files: { body: { spr: 'x/poring.spr', act: 'x/poring.act' } } }, b = { files: { body: { spr: 'x/poring.spr' } } }; assert.equal(dressGold({ files: { body: { spr: null } } }, 'gold'), false); assert.equal(dressGold(a, 'gold'), true); a.files.body.spr = 'x/poring.spr'; assert.deepEqual([a.files.body.spr, a.files.body.act, b.files.body.spr, dressGold(a, 'gold')], ['gold', 'x/poring.act', 'x/poring.spr', true]);
});
test('代幣機率 70／25／4.5／0.5%（R3 定案）；拉霸最後停在抽到的數字、越大轉越久、光效越高', () => {
  assert.equal(TOKEN_ODDS.reduce((s, r) => s + r.p, 0), 1); const rnd = K.rng(42), N = 200000, c = [0, 0, 0, 0]; for (let i = 0; i < N; i++) { const n = drawTokens(rnd); assert.ok(Number.isInteger(n) && n >= 1 && n <= 100); c[n <= 5 ? 0 : n <= 20 ? 1 : n < 100 ? 2 : 3]++; } [0.70, 0.25, 0.045, 0.005].forEach((p, i) => assert.ok(Math.abs(c[i] / N - p) < 0.004, `${i}: ${c[i] / N}`));
  for (const n of [1, 5, 6, 20, 21, 59, 60, 99, 100]) { assert.deepEqual(reelAt(n, reelMs(n)), { value: n, done: true, jump: 0 }); for (let t = 0; t < reelMs(n); t += 16) { const r = reelAt(n, t); assert.ok(!r.done && r.value >= 1 && r.value <= 100); } } assert.deepEqual([1, 6, 21, 60, 100].map(tokenTier), [0, 1, 2, 3, 4]); assert.ok(reelMs(100) > reelMs(50) && reelMs(50) > reelMs(3));
});
test('聲音：使用者選定的檔與參數（R8）；靜與癒合沒有聲音（R8、R15）；合上那一下 0.4 秒內收乾淨（R13）', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(STRIKE_SOUNDS).map(([k, v]) => [k, [v.file, v.rate, v.from]])), { draw: ['attack_twohand_sword.wav', 0.9, 0], cut: ['attack_twohand_sword.wav', 0.62, 0.08], shatter: ['_frozen_explosion.wav', 0.7, 0], second: ['_frozen_explosion.wav', 0.62, 0], join: ['effect/wizard_icewall.wav', 1.6, 0], seal: ['ice_titan_die.wav', 1, 0.88], total: ['effect/nc_magma_eruption.wav', 1, 0.06] });
  const sr = 1000, flat = new Float32Array(3000).fill(0.5), seal = soundClip(flat, sr, STRIKE_SOUNDS.seal), peak = Math.max(...seal); assert.ok(Math.abs(peak - 0.92) < 0.01); assert.ok(Math.max(...seal.slice(470)) < 0.025 * 0.92 * 1.05 + 0.002, `0.47 秒後還有 ${Math.max(...seal.slice(470))}`);
  const ramp = Float32Array.from({ length: 1000 }, (_, i) => i / 1000), back = soundClip(ramp, sr, { from: 0, take: 0.7, reverse: true, gain: 1 }); assert.equal(back.length, 700); assert.ok(back[10] > back[600], '倒放');
});
test('倒吸的尾巴剛好停在合上那一刻；其他馬上播（R9）', () => {
  for (const [dur, span] of [[0.7, 700], [0.7, 250], [0.7, 400]]) { const { wait, skip } = soundCue(dur, STRIKE_SOUNDS.join, span); assert.ok(Math.abs(wait + (dur - skip) / STRIKE_SOUNDS.join.rate - span / 1000) < 1e-9, `${span}`); assert.ok(wait >= 0 && skip >= 0); } assert.deepEqual(soundCue(2, STRIKE_SOUNDS.cut, 300), { wait: 0, skip: 0 });
  for (const late of [100, 262.5, 500]) { const { wait, skip } = soundCue(0.7, STRIKE_SOUNDS.join, 700, late); assert.ok(Math.abs(wait + (0.7 - skip) / STRIKE_SOUNDS.join.rate - (700 - late) / 1000) < 1e-9 && wait >= 0 && skip >= 0, `晚到 ${late} 毫秒：再掐頭，尾巴還是停在合上那一刻`); }
  const thud = new Float32Array(2000); for (let i = 1180; i < 1500; i++) thud[i] = Math.exp(-Math.abs(i - 1200) / 60); assert.ok(onset(thud, 1000) >= 1.15 && onset(thud, 1000) <= 1.185, `${onset(thud, 1000)}`);
  const x = new Float32Array(2000); x[1200] = 1; assert.ok(Math.abs(loudest(x, 1000) - 1.2) < 0.02);
});
// 假的音訊環境。links：誰接到誰；wave：量測點讀到的波形；later：計時器排隊（fire 才走）
function ears({ file = '_hit_sword.wav', vol = 0.8, wave = 0.4, get = async () => new ArrayBuffer(8) } = {}) {
  const e = { played: [], low: [], links: [], loaded: [], timers: [], vol, file, wave, t: 0, shaper: null, limit: null }, link = kind => ({ kind, connect(x) { e.links.push([kind, x?.kind ?? x]); return x; }, disconnect() {} });
  const voice = () => ({ ...link('voice'), gain: { value: 0, setTargetAtTime() { this.faded = true; } }, playbackRate: { value: 1 }, start(at, skip) { e.played.push(this); this.at = at; this.skip = skip; }, stop() { this.stopped = true; } });
  e.ctx = { state: 'running', currentTime: 0, destination: 'out', createBufferSource: voice, createGain: voice, createAnalyser: () => ({ ...link('tap'), fftSize: 2048, getFloatTimeDomainData(a) { a.fill(e.wave); } }), createDynamicsCompressor: () => (e.limit = { ...link('limit'), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }), createWaveShaper: () => (e.shaper = link('shaper')), createBiquadFilter: () => { const f = { ...link('low'), frequency: {} }; e.low.push(f); return f; },
    createBuffer: (c, n, sr) => ({ duration: n / sr, copyToChannel(d) { this.peak = Math.max(...d); } }), decodeAudioData: async () => ({ length: 2000, numberOfChannels: 1, sampleRate: 1000, getChannelData: () => new Float32Array(2000).fill(0.4) }) };
  e.a = strikeSound({ load: async f => { e.loaded.push(f); return f; }, get, context: () => e.ctx, volume: () => e.vol, hitFile: () => e.file, now: () => e.t, later: (fn, ms) => { e.timers.push([ms, fn]); } });
  e.fire = () => { const from = e.ctx.currentTime; for (const [ms, fn] of e.timers.splice(0).sort((p, q) => p[0] - q[0])) { e.ctx.currentTime = from + ms / 1000; fn(); } }; return e;
}
test('打擊聲：用角色目前武器的檔、換武器跟著換；同時最多 4 聲，滿了跳過一般的、爆擊照響、較慢較大聲；下一拍開始就淡掉上一拍（R13～R15）', async () => {
  const e = ears(), { a, played, loaded, low, links } = e;
  const got = []; for (let i = 0; i < 6; i++) got.push(await a.hit(false, i / 6)); assert.deepEqual(got, [true, true, true, true, false, false]); assert.equal(await a.hit(true, 1), true); const bang = played.at(-2), crit = played.at(-1), plain = played[0]; assert.ok(bang.playbackRate.value > 0.94, '爆擊再疊 ef_hit2（R16）'); assert.ok(crit.playbackRate.value < 0.92 && plain.playbackRate.value > 0.94); assert.ok(crit.buffer.peak > 1.8 * plain.buffer.peak); assert.deepEqual([...new Set(loaded)], ['_hit_sword.wav', 'effect/ef_hit2.wav']);
  assert.ok(links.some(([p, q]) => p === 'shaper' && q === 'out') && !links.some(([p, q]) => p === 'voice' && q === 'out'), '全部聲音都經過壓峰'); const { limit, shaper } = e; assert.ok(limit.threshold.value === -3 && limit.ratio.value >= 20); assert.ok(Math.max(...shaper.curve) <= CEILING + 1e-6 && 20 * Math.log10(CEILING) < -1); assert.equal(soften(0.55), 0.55, '平常的力道不變'); for (let x = 0; x < 4; x += 0.05) assert.ok(soften(x + 0.05) >= soften(x) && Math.abs(soften(-x) + soften(x)) < 1e-12);
  played.slice(0, 5).forEach(v => v.onended()); e.file = '_hit_mace.wav'; assert.equal(await a.hit(false, 0), true); assert.ok(loaded.includes('_hit_mace.wav')); assert.equal(HIT.voices, 4);
  { const n = played.length, k = DRUM.layers.length; assert.equal(await a.drum(0), true); assert.equal(await a.drum(5), true); const d = played.slice(n); assert.equal(d.length, 2 * k); assert.equal(d[0].buffer, d[k].buffer, '六下同一顆鼓（R22）'); assert.equal(d[0].playbackRate.value, d[k].playbackRate.value); assert.ok(low.length === 2 * k && low.every(f => f.type === 'lowpass' && f.frequency.value === DRUM.low)); assert.equal(DRUM.gain.length, 6); }
  assert.equal(await a.play('cut', 1400), true); const cut = played.at(-1); assert.equal(await a.play('heal', 2000), false); assert.equal(cut.stopped, true, '癒合一開始就收掉上一拍'); assert.equal(await a.play('still'), false); e.vol = 0; assert.equal(await a.play('seal', 900), false); assert.equal(await a.hit(true), false);
});
test('玩家按跳過：正在響的每一聲都在 0.4 秒內淡掉並停掉，還沒載到的那一拍不再補響；之後總傷害的鼓照響（使用者 12/29「聲音一起淡出」）', async () => {
  const wait = [], e = ears(), { a, played } = e; await a.play('cut', 1400); await a.drum(5); await a.hit(true, 0.5); const now = played.slice(); a.hush(400); for (const v of now.filter(x => x.at !== undefined)) { assert.equal(v.stopped, true); }
  assert.ok(now.length >= 5); const n = played.length; assert.equal(await a.drum(0, 'digit'), true); assert.ok(played.length > n && played.slice(n).every(v => !v.stopped), '總傷害的鼓不受影響'); a.hush(400); a.hush(400);
  const slow = ears({ get: () => new Promise(ok => { wait.push(() => ok(new ArrayBuffer(8))); }) }), late = slow.a.play('shatter', 2400); await new Promise(ok => { setImmediate(ok); }); slow.a.hush(400); for (const go of wait.splice(0)) go(); assert.equal(await late, false); assert.equal(slow.played.length, 0);
});
test('鼓在手機喇叭上聽得到：每一種都疊了中頻的那層、沒有把它濾掉；全是 RO 原音；鼓的本體不變、還是悶的（R42-2、R22）', () => {
  for (const kit of [DRUM, DIGIT_DRUM, BIG_DRUM, STEP_DRUM, STEP_BACK, LUB_DRUM, COUNT_DRUM]) { assert.equal(kit.layers[0].file, 'golem_attack2.wav', '同一顆鼓'); assert.ok(kit.layers.some(l => l.file === 'nightmare_step2.wav' && l.gain >= kit.layers[0].gain), '中頻那層不能比本體小聲'); assert.ok(kit.low >= 1500 && kit.low <= 2800, '300～1500 Hz 要留著、再高就不悶了'); for (const l of kit.layers) assert.ok(l.take * 1000 / l.rate <= 600, '短'); }
  assert.deepEqual([DRUM, DIGIT_DRUM].map(k => k.layers.some(l => l.file === '_attack_mace.wav')), [true, true]);
});
test('音檔晚到：那一拍還沒過就照樣響，過了就不補；鼓與打擊聲也有容許；一支載不到，其他照響；斷線一下會再要（R42-3、R43-A）', async () => {
  const wait = []; const e = ears({ get: () => new Promise(ok => { wait.push(() => ok(new ArrayBuffer(8))); }) }), { a, played } = e, flush = async () => { for (const go of wait.splice(0)) go(); await new Promise(ok => { setImmediate(ok); }); };
  const cut = a.play('cut', 1400); await new Promise(ok => { setImmediate(ok); }); e.t = 900; await flush(); assert.equal(await cut, true, '斬那一拍 1.4 秒，晚 0.9 秒到：照樣響（以前超過 0.12 秒就整聲丟掉）'); assert.equal(played.length, 1);
  const seal = a.play('seal', 1600), heal = a.play('heal', 1900); e.t = 2000; await new Promise(ok => { setImmediate(ok); }); await flush(); assert.deepEqual([await seal, await heal], [false, false], '已經換下一拍：不補，聲音不拖過界（R13）'); assert.equal(played.length, 1);
  for (const [call, limit] of [[x => x.drum(0), LATE.drum], [x => x.hit(true, 0), LATE.hit]]) for (const [over, ring] of [[-10, true], [10, false]]) { const hold = [], d = ears({ get: () => new Promise(ok => { hold.push(ok); }) }), p = call(d.a); await new Promise(ok => { setImmediate(ok); }); d.t = limit + over; for (const go of hold) go(new ArrayBuffer(8)); assert.equal(await p, ring, `晚 ${limit + over} 毫秒`); }
  const draw = a.play('draw'); a.end(); await flush(); assert.equal(await draw, false, '這一刀已經收掉：不補');
  let tries = 0; const lost = ears({ get: async () => { if (tries++ < 1) throw new TypeError('Load failed'); return new ArrayBuffer(8); } }); const again = lost.a.play('cut', 1400); await new Promise(ok => { setImmediate(ok); }); lost.fire(); assert.equal(await again, true, '手機換網路斷一下：再要一次'); assert.equal(tries, 2);
  const gone = ears({ get: async url => { if (url === '_attack_mace.wav') throw new Error('HTTP 404'); return new ArrayBuffer(8); } }), all = gone.a.preload(); for (let i = 0; i < 6; i++) { await new Promise(ok => { setImmediate(ok); }); gone.fire(); } await all; assert.equal(await gone.a.drum(0), true, '少一層照樣有鼓'); assert.equal(gone.played.length, DRUM.layers.length - 1);
});
test('同一支原始檔只載一次；備完就放掉原始檔；用完放掉後再備會重新載；剛有神力時只先備小跳那顆鼓（R43-A、R47-2）', async () => {
  const light = ears(); await light.a.preload('step'); assert.deepEqual([...light.loaded].sort(), ['golem_attack2.wav', 'nightmare_step2.wav']); assert.equal(await light.a.play('step', 2), true); assert.equal(await light.a.play('step2', 2), true); assert.equal(light.loaded.length, 2);
  const e = ears(); await e.a.preload(); const files = [...Object.values(STRIKE_SOUNDS).map(v => v.file), HIT.crit, '_hit_sword.wav', ...[DRUM, DIGIT_DRUM, BIG_DRUM, STEP_DRUM, STEP_BACK, LUB_DRUM, COUNT_DRUM, ...Object.values(GRADE_KITS)].flatMap(k => k.layers.map(l => l.file))]; assert.deepEqual([...e.loaded].sort(), [...new Set(files)].sort()); const n = e.loaded.length;
  assert.equal(await e.a.play('cut', 1400), true); assert.equal(e.loaded.length, n, '出招時不用再載'); e.a.unload(); await e.a.preload(); assert.equal(e.loaded.length, 2 * n);
});
test('真機紀錄：每一聲叫了幾次、響了幾次、最晚幾毫秒、輸出多大聲、為什麼沒響；沒真的劈下去就不記；字元都在日記收得下的範圍（R42-3）', async () => {
  const { normalizeHuntDiag } = await import('../ops/ro-stack/dashboard/odin-hunt-diary.mjs'), e = ears({ wave: 0.31 }), { a } = e; await a.preload();
  await a.play('draw'); assert.equal(a.end(), '', '太短取消：不記'); await a.play('draw'); await a.play('still'); for (let i = 0; i < 6; i++) await a.drum(i); e.fire(); await a.play('cut', 1400); e.fire(); e.ctx.state = 'interrupted'; await a.play('shatter', 900); e.ctx.state = 'running'; e.vol = 0; await a.play('second', 900); e.vol = 0.8; await a.play('seal', 1600); for (let i = 0; i < 7; i++) await a.hit(false, 0); const text = a.end();
  assert.equal(text, 'draw:1/1~0.31 drum:6/6~0.31 cut:1/1~0.31 shatter:0/1-interruptedx1 second:0/1-mutex1 seal:1/1 hit:4/7-fullx3'); assert.equal(a.end(), '', '交出去就重新記'); const row = { kind: 'strike', t: 5, snd: text }; assert.deepEqual(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 9, unclean: false, rows: [row] }).rows, [row]);
  e.ctx.state = 'interrupted'.repeat(4); for (const name of Object.keys(STRIKE_SOUNDS)) await a.play(name, 900); for (const name of ['drum', 'digit', 'step', 'step2', 'count', 'lub', 'perfect', 'great', 'good', 'miss']) await a.drum(0, name); const long = a.end(); assert.equal(long.length, 400, '太長就截斷：超過日記的上限，整筆會被丟掉'); assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 9, unclean: false, rows: [{ ...row, snd: long }] }).rows.length, 1);
});
test('匯流排沒有聲音出去（量到一片死寂）：之後直接接喇叭；正常的裝置一直走壓峰；讀太晚不算數（R42-3 不能確定的要做到還是會響）', async () => {
  const dead = ears({ wave: 0 }); await dead.a.preload(); await dead.a.drum(0); dead.fire(); const n = dead.links.length; await dead.a.play('cut', 1400); assert.ok(dead.links.slice(n).some(([p, q]) => p === 'voice' && q === 'out'), '改接喇叭'); assert.match(dead.a.end(), /drum:1\/1~0\.00/);
  const late = ears({ wave: 0 }); await late.a.preload(); await late.a.drum(0); late.ctx.currentTime = 3; late.timers.splice(0).forEach(([, fn]) => { fn(); }); await late.a.play('cut', 1400); assert.ok(!late.links.some(([p, q]) => p === 'voice' && q === 'out'), '畫面卡住、聲音早就播完才讀到的零：不能當成壞掉');
  const slow = ears({ wave: 0 }); await slow.a.preload(); await slow.a.play('join', 700); slow.fire(); await slow.a.drum(0); assert.ok(!slow.links.some(([p, q]) => p === 'voice' && q === 'out'), '倒放的那支開頭本來就沒聲音');
});
test('斷界會用到的每一支音檔都在素材樹裡：自己指名的、每種武器、每個職業的打擊聲（R42-1；正式機曾經少了 _attack_mace.wav，每一聲鼓都少一層）', async () => {
  const { readFileSync } = await import('node:fs'), have = new Set(JSON.parse(readFileSync(new URL('../docs/project-control/odin-rbl-v1-private-assets.json', import.meta.url), 'utf8')).files.map(row => row.key)), { rblKey } = await import('../ops/ro-stack/dashboard/rbl-client-static.mjs');
  const { default: weapon } = await import('../ops/ro-stack/dashboard/vendor/rbl/DB/Items/WeaponHitSoundTable.js'), { default: job } = await import('../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/JobHitSoundTable.js'), want = new Set([...STRIKE_FILES, ...Object.values(weapon).flat(), ...Object.values(job).flat()].filter(Boolean));
  assert.ok(want.size >= 25 && STRIKE_FILES.includes('_attack_mace.wav')); assert.deepEqual([...want].filter(file => !have.has(rblKey(`data/wav/${file}`))), []);
});

// ---- 總傷害背後的星雲（使用者 12/23：不要那一圈線條爆炸，改成當下同色系同款的星雲）----
test('總傷害背後的星雲：最後一個字落下的同一格從那個字背後炸開，約 120 毫秒撐到最大，之後只慢慢動；前面的字在砸時只有星塵聚攏；不蓋超過 45% 的畫面', () => {
  const text = '壹佰玖拾壹萬參仟', land = landAt(7, 8), puffs = bloomPuffs(K.rng(4)); assert.equal(puffs.length, BLOOM.puffs);
  for (const [W, H] of SCREENS) { const L = { W, H, S: Math.min(W, H) / 430 }, b = ms => bloomAt(text, land + ms, L, puffs), tag = `${W}x${H}`, p = totalPose(text, 7, 1e4, L);
    assert.deepEqual([b(-1).k, b(-400).k], [0, 0], `${tag} 字還沒落下：沒有星雲`); assert.ok(b(-300).dust > 0.9 && b(-300).dustIn < b(-50).dustIn, `${tag} 星塵一路聚攏`); assert.equal(b(60).dust, 0); assert.ok(b(16).k > 0.7, `${tag} 同一格就看得到`); assert.ok(Math.hypot(b(0).at[0] - p.x, b(0).at[1] - p.y) < 1 && b(0).at[2] < 50 * L.S, `${tag} 從那個字背後開始`); assert.ok(b(120).open > 0.93 && b(48).open < 0.75, `${tag} 約 120 毫秒撐到最大`);
    let was = b(0); for (let ms = 16; ms < 1300; ms += 16) { const c = b(ms), step = Math.max(...c.at.map((v, i) => Math.abs(v - was.at[i]))) / L.S; assert.ok(c.at[2] >= was.at[2] && c.at[3] >= was.at[3], `${tag} 只長不縮`); if (ms > 250) assert.ok(step < 2.5 && c.puffs.every((v, i) => Math.abs(v - was.puffs[i]) < 0.02), `${tag} ${ms} 撐開後只慢慢動`); was = c; }
    const [, , rx, ry] = b(1300).at, part = Math.min(2 * rx, W) * 2 * ry * 0.785 / (W * H); assert.ok(part * 1.2 < 0.45 && part > 0.2 && rx > 215 * L.S, `${tag} 佔畫面 ${part.toFixed(2)}、蓋得到整排字`); }
});
test('總傷害背後的星雲：減少動態、省電不炸也不翻，淡淡一層直接淡入；同一刀每次畫都一樣，不同刀不一樣', () => {
  const L = { W: 430, H: 932, S: 1 }, puffs = bloomPuffs(K.rng(4)), b = ms => bloomAt('貳拾捌萬', ms, L, puffs, true); assert.equal(b(0).k, 0); assert.ok(b(250).k > 0.3 && b(250).k <= 0.5, '淡'); for (const ms of [100, 400, 1500]) { const c = b(ms); assert.deepEqual([c.open, c.age, c.dust, c.at, c.puffs], [1, 0, 0, b(0).at, b(0).puffs], `${ms}：不動`); }
  assert.deepEqual(bloomPuffs(K.rng(9)), bloomPuffs(K.rng(9))); assert.notDeepEqual(bloomPuffs(K.rng(9)), bloomPuffs(K.rng(10)));
});
test('這張星雲拿哪一塊襯在字後面：最亮的一塊，但不要接近白的、也不要圖的四角', () => {
  const n = 72, make = spots => ({ size: n, m: Float32Array.from({ length: n * n }, (_, i) => { const x = i % n / n - 0.5, y = Math.floor(i / n) / n - 0.5; let v = 0.08; for (const [sx, sy, r, l] of spots) if (Math.hypot(x - sx, y - sy) < r) v = l; return v; }) }), near = ([x, y], [sx, sy]) => Math.hypot(x - sx, y - sy) < 0.12;
  assert.ok(near(K.nebulaCore(make([[-0.18, 0.15, 0.14, 0.45]])), [-0.18, 0.15])); assert.ok(near(K.nebulaCore(make([[0.2, -0.1, 0.14, 0.95], [-0.2, 0.12, 0.14, 0.4]])), [-0.2, 0.12]), '接近白的不要'); assert.ok(Math.max(...K.nebulaCore(make([[0.48, 0.48, 0.1, 0.5]])).map(Math.abs)) <= 0.31, '四角不要');
});

// ---- 身上的星雲（R49、R51）----
const A = await import('../ops/ro-stack/dashboard/odin-strike-aura.mjs');
test('身上的星雲跟著神力長大：20% 以前沒有、20% 淡淡一小塊、40% 大一點清楚、60% 繞身出現而且淡又矮、80% 以上完整；過關那一下長得最多（跟鼓對上）；只長不縮（R51）', () => {
  const at = v => A.auraAt(v), { foot, solid, swirl, tall } = A.AURA; assert.deepEqual([at(0).solid, at(0.19).solid, at(0.19).swirl], [0, 0, 0]); assert.deepEqual([0.2, 0.4, 0.6, 0.8].map(v => at(v).foot), [...foot]); assert.deepEqual([0.2, 0.4].map(v => at(v).swirl), [0, 0]); assert.equal(at(0.59).swirl, 0, '60% 才開始繞身');
  assert.ok(at(0.6).swirl > 0.3 && at(0.6).swirl < 0.7 && at(0.6).tall < 0.7, '淡而矮'); for (const v of [0.8, 0.9, 1]) assert.deepEqual([at(v).foot, at(v).solid, at(v).swirl, at(v).tall], [foot[3], 1, 1, 1]); assert.ok(solid[0] < 0.6 && swirl[2] < 0.6 && tall[3] === 1);
  let last = at(0.2); for (let v = 0.2; v <= 1; v += 0.0125) { const c = at(v); for (const k of ['foot', 'solid', 'swirl', 'tall']) assert.ok(c[k] >= last[k] - 1e-9, `${v} ${k}`); last = c; } for (const k of [0.4, 0.6, 0.8]) assert.ok(at(k).foot - at(k - 0.0125).foot > at(k - 0.0125).foot - at(k - 0.2).foot, `過 ${k} 那一下要看得出來`);
});
// 鏡頭：主角佔畫面高度幾成（2.9 格高、離鏡頭 50 格）
const lens = share => { const mv = new Float32Array(16), pr = new Float32Array(16); mv[14] = -50; mv[15] = 1; pr[11] = -1; pr[5] = share * 100 / A.AURA.hero; return [mv, pr]; };
// 假的 WebGL：只記呼叫；數得出每格畫幾次、有沒有漏還
const fakeAura = ({ fail = false, ...over } = {}) => {
  const log = [], live = new Set(), e = { log, live, t: 0, v: 0, art: { name: 'a', aura: '/a.webp', tone: [1, 0.5, 0.2] }, urls: [], look: 'full', lit: 0, heights: 0, dead: false, main: true, rough: false, tall: 2532 };
  const gl = new Proxy({}, { get: (_, k) => (k === 'drawingBufferHeight' ? e.tall : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? k : (...a) => { log.push([k, ...a]); if (/^create/.test(k)) { const o = { k }; live.add(o); return o; } if (/^delete/.test(k)) live.delete(a[0]); return k === 'getUniformLocation' ? a[1] : undefined; }) });
  e.aura = A.createAura({ gl, now: () => e.t, level: () => e.v, art: () => e.art, program: () => (over.cold ? null : { p: 'P' }), look: () => e.look, lit: () => e.lit, main: () => e.main, rough: () => e.rough, turn: async () => {}, ground: (x, y) => { e.heights++; return over.hill ? x + y : 0; },
    bitmap: async url => { e.urls.push(url); if (fail) throw new Error('404'); return { close() {} }; }, texture: () => { const o = {}; live.add(o); return o; } });
  e.share = 0.22; e.frame = (dt = 16, pos = [10, 20, 3], alpha = 1) => { e.t += dt; log.length = 0; e.aura.brew(); e.aura.step(!e.dead); e.aura.under(...lens(e.share), pos, alpha); e.aura.over(...lens(e.share), pos, alpha); return e.draws().length; };
  e.draws = () => { const out = [], u = {}; for (const [k, name, ...v] of log) { if (k === 'uniform1f') u[name] = v[0]; if (k === 'uniform4f') u[name] = v; if (/^drawArrays/.test(k)) out.push({ kind: u.uKind, alpha: u.uA, side: u.uKind ? u.uSize?.[1] : 0 }); } e.brews = out.filter(d => d.kind === 3).length; return out.filter(d => d.kind !== 3); }; // 場景裡每一次繪製：0 腳下、1 雲團、2 星點；濃度；前面 1、背後 −1。brews：這一格先畫小圖幾次（kind 3）
  e.run = async (n, ...a) => { let d = 0; for (let i = 0; i < n; i++) { d = e.frame(...a); if (i % 8 === 0) await new Promise(r => { setImmediate(r); }); } return d; }; return e;
};
test('身上的星雲每格最多五次小繪製（腳下、背後的雲與星、前面的雲與星）；神力 0＝一次 WebGL 呼叫都沒有；省電與降級只留腳下也不轉；畫完混色與深度都還原（R49-6、R51）', async () => {
  const quiet = console.warn; console.warn = () => {}; try {
    const e = fakeAura(); assert.equal(await e.run(20), 0); assert.equal(e.log.length, 0, '沒有神力：什麼都不叫'); assert.deepEqual(e.urls, []); e.v = 0.05; await e.run(20); assert.deepEqual(e.urls, [], '快到 20% 才載'); e.v = 0.3; assert.equal(await e.run(120), 1); assert.deepEqual(e.urls, ['/a.webp'], '只載一次');
    e.v = 1; assert.equal(await e.run(120), 5); assert.deepEqual(e.draws().map(d => [d.kind, d.side]), [[0, 0], [1, -1], [2, -1], [1, 1], [2, 1]], '背後的先畫、前面的後畫'); const last = n => e.log.filter(([k]) => k === n).at(-1).slice(1); assert.deepEqual(last('blendFuncSeparate'), ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'ONE', 'ONE_MINUS_SRC_ALPHA']); assert.deepEqual(last('depthMask'), [true]); assert.deepEqual(last('bindVertexArray'), [null]);
    const turn = async n => { const a = e.aura.state().orbit; await e.run(n); return (e.aura.state().orbit - a + 1) % 1; }, fast = await turn(60); assert.ok(Math.abs(fast - 960 / A.AURA.orbitMs) < 1e-6 && A.AURA.orbitMs >= 7000 && A.AURA.orbitMs <= 10000, '7～10 秒一圈'); assert.ok(e.aura.state().bytes < 3e6, '貼圖不到 3 MB'); assert.equal(e.urls.length, 1);
    e.look = 'feet'; assert.equal(await e.run(200), 1, '省電、降級：只剩腳下'); const spin = e.aura.state().spin; assert.equal(await turn(60), 0); assert.equal(e.aura.state().spin, spin, '也不轉');
    e.look = 'full'; await e.run(200); assert.equal(e.frame(16, [10, 20, 3], 0), 0, '主角躲藏（全透明）：一起不見'); e.lit = 1; await e.run(1); assert.ok(e.aura.state().glow > 0.9, '心跳：亮一下'); e.lit = 0; await e.run(120); assert.ok(e.aura.state().glow < 0.05); e.dead = true; assert.equal(await e.run(200), 0, '倒地：淡掉');
    const n = e.heights; e.dead = false; await e.run(200); const m = e.heights; await e.run(60); assert.equal(e.heights, m, '站著不動：不用重量地面'); e.frame(16, [11, 20, 3]); assert.equal(e.heights, m + 49); assert.ok(m >= n);
  } finally { console.warn = quiet; }
});
test('沉浸近鏡頭：主角佔三成以內完全不變；變大時團數減少、繞身一直在；七成五以上才慢慢收，九成以上只留腳下；鏡頭硬切的那一格就對（正式機 12/23：拍主角時星雲不見了）', async () => {
  const { farOf: far, fewOf: few, lessOf: less } = A, at = share => A.shareAt(...lens(share), [10, 20, 3]); for (const v of [0.05, 0.22, 0.6, 2]) assert.ok(Math.abs(at(v) - v) < 1e-6);
  for (const v of [0.05, 0.22, 0.3]) assert.deepEqual([far(v), few(v), less(v)], [1, 0, 0], `${v}：正常距離不變`); for (const v of [0.42, 0.6, 0.75]) assert.deepEqual([far(v), few(v)], [1, 1], `${v}：還在，團數減完了`); for (const v of [0.9, 1.5, 9]) assert.equal(far(v), 0, `${v}：只留腳下`);
  let was = [1, 0, 0]; for (let v = 0.25; v < 1; v += 0.005) { const now = [far(v), few(v), less(v)]; assert.ok(now[0] <= was[0] && now[1] >= was[1] && now[2] >= was[2] && now.every((x, i) => Math.abs(x - was[i]) < 0.08), `${v.toFixed(3)}：一點一點變，不跳`); was = now; }
  // 著色器裡「第幾團留下來」那一條，照抄出來算：36 → 13 → 8 團，少掉的是慢慢變淡，留下的繞一圈都有
  const [, by, of] = /rank = mod\(n \* ([0-9]+)[.], ([0-9]+)[.]\)/.exec(A.AURA_GLSL.AURA_VS), rule = /keep = ([^;]+);/.exec(A.AURA_GLSL.AURA_VS)[1], keep = (x, y) => Array.from({ length: Number(of) }, (_, n) => runInNewContext(rule, { rank: n * by % of, uFew: { x, y } })), left = list => list.flatMap((k, n) => (k >= 0.004 ? [n] : []));
  assert.deepEqual([keep(0, 0), keep(1, 0), keep(1, 1)].map(k => left(k).length), [36, 13, 8]); assert.ok(keep(0, 0).every(k => k === 1), '正常距離：每一團照舊'); assert.ok(keep(0.5, 0).every(k => k === 1 || k === 0.5), '一半的時候：要走的那些剩一半濃'); for (const list of [left(keep(1, 0)), left(keep(1, 1))]) assert.ok(list.every((n, i) => (list[i + 1] ?? list[0] + 36) - n <= 5), `留下的沒有擠在一邊 ${list}`);
  const e = fakeAura(), sent = () => e.log.findLast(([k, name]) => k === 'uniform2f' && name === 'uFew').slice(2); e.v = 1; await e.run(200); assert.equal(e.frame(), 5); const full = e.draws(); assert.ok(full.every(d => d.alpha > 0.99)); assert.deepEqual(sent(), [0, 0]);
  e.share = 0.6; assert.equal(e.frame(0), 5, '近鏡頭繞身還在'); assert.deepEqual(e.draws(), full, '不是整個變淡，是團數變少'); assert.ok(sent()[0] === 1 && sent()[1] > 0.9); e.share = 0.825; assert.equal(e.frame(0), 5); const half = e.draws(); assert.ok(half.slice(1).every(d => Math.abs(d.alpha - full[1].alpha * far(0.825)) < 1e-6 && d.alpha > 0.4 && d.alpha < 0.6), '同一格就照新的鏡頭淡，前後同一個值'); assert.equal(half[0].alpha, full[0].alpha, '腳下不動');
  e.share = 0.95; assert.equal(e.frame(0), 1, '貼到臉上：只剩腳下'); e.share = 0.22; assert.equal(e.frame(0), 5, '切回來也是當格');
});
test('雲團先畫進小圖（FPS-6）：一秒約 20 次，不是每格；沒有雲就不畫、不換畫布、不佔貼圖；撐不住時小圖減半、一秒約 10 次，繞身還在；鏡頭正在拉近時每格跟著變；子畫面共用主畫面的那張', async () => {
  const e = fakeAura(), count = name => e.log.filter(([k]) => k === name).length, size = () => e.log.findLast(([k]) => k === 'viewport')?.[3], run = async n => { let brews = 0; for (let i = 0; i < n; i++) { e.frame(); brews += e.brews; if (e.brews) assert.deepEqual([count('bindFramebuffer'), e.log.filter(([k, v]) => k === 'disable' && v === 'BLEND').length, e.log.filter(([k, v]) => k === 'enable' && v === 'BLEND').length, e.log.findLast(([k]) => k === 'bindFramebuffer')[2]], [2, 1, 1, null], '換過去、換回來，混色還原'); else assert.equal(count('bindFramebuffer') + count('viewport'), 0); if (i % 8 === 0) await new Promise(r => { setImmediate(r); }); } return brews; };
  e.v = 0.59; assert.equal(await run(200), 0, '不到六成：沒有雲、不畫小圖'); assert.equal(e.live.size, 3); e.v = 1; await run(120); assert.equal(e.live.size, 5, '多一張小圖和它的畫布'); const often = await run(125); assert.ok(often >= 38 && often <= 43, `兩秒 ${often} 次`); const whole = e.aura.state().bytes; for (let i = 0; i < 3 && !e.brews; i++) e.frame(); const wide = size();
  e.rough = true; const less = await run(125); assert.ok(less >= 17 && less <= 21, `撐不住：兩秒 ${less} 次`); assert.equal(e.frame(), 5, '繞身還在，不是整個關掉'); assert.ok(e.aura.state().bytes < whole * 0.4); for (let i = 0; i < 9 && !e.brews; i++) e.frame(); assert.equal(size() * 2, wide, '長寬各一半'); assert.equal(e.live.size, 5, '換大小：舊的還掉'); e.rough = false; await run(3);
  let moving = 0; for (let v = 0.31; v < 0.41; v += 0.01) { e.share = v; e.frame(); moving += e.brews; } assert.ok(moving >= 9, `拉近的 10 格畫了 ${moving} 次`); e.share = 0.6; e.frame(); e.frame(); const steady = await run(12); assert.ok(steady <= 5, '停住之後又是隔兩格一次');
  e.share = 0.1; e.main = false; const seen = new Set(); for (let i = 0; i < 12; i++) { e.frame(); if (e.brews) seen.add(e.log.find(([k, name]) => k === 'uniform2f' && name === 'uFew')[2]); } e.main = true; assert.deepEqual([...seen], [1], '子畫面的鏡頭遠近不一樣：小圖還是照主畫面的畫'); e.share = 0.95; assert.equal(e.frame(), 1); e.frame(); assert.equal(await run(20), 0, '貼到臉上：只剩腳下，小圖也不畫');
  const cell = () => { for (let i = 0; i < 4 || !e.brews; i++) e.frame(); return size() / 6; }; for (const [share, tall, want] of [[0.1, 2532, 128], [0.5, 2532, 128], [0.1, 900, 64], [0.07, 900, 64], [0.055, 900, 32], [0.07, 900, 32], [0.075, 900, 64], [0.1, 568, 32]]) { e.share = share; e.tall = tall; e.frame(); assert.equal(cell(), want, `主角佔 ${share}、畫布高 ${tall}：一格多細`); } e.tall = 2532;
  e.share = 0.22; e.look = 'feet'; await run(200); assert.equal(e.live.size, 3, '省電只留腳下：小圖還掉'); e.look = 'full'; await run(200); assert.equal(e.live.size, 5); e.aura.free(); assert.equal(e.live.size, 0); const d = fakeAura(); d.v = 1; d.main = false; await d.run(200); for (let i = 0; i < 4 || !d.brews; i++) d.frame(); assert.equal(d.log.findLast(([k]) => k === 'viewport')[3], 192, '還不知道主角多大：先用最小的，不能是 0'); const c = fakeAura(); c.v = 1; await c.run(200); c.aura.lost(); assert.equal(c.frame(), 0); await c.run(100); assert.equal(c.frame(), 5, '顯示卡環境重來：重新建一份');
});
test('同一個鏡頭的參數一格只送一次（腳下那一趟送，前面那一趟接著用）；中間沒有腳下那一趟就自己送', async () => {
  const e = fakeAura(); e.v = 1; await e.run(200); e.frame(); assert.equal(e.log.filter(([k]) => k === 'uniformMatrix4fv').length, 2); e.log.length = 0; e.aura.over(...lens(0.22), [10, 20, 3], 1); assert.equal(e.log.filter(([k]) => k === 'uniformMatrix4fv').length, 2); assert.equal(e.draws().length, 2);
});
test('亂數小圖和以前著色器裡每點現算的同一組數字（紋路才會一模一樣）：座標往左下 64 格是負的那一邊；數字用大整數另外算一遍', async () => {
  const e = fakeAura(); e.v = 1; await e.run(1); let data = null; for (let i = 0; i < 60 && !data; i++) { await e.run(1); data = e.log.find(([k, , , f]) => k === 'texImage2D' && f === 'R8')?.at(-1) ?? null; } assert.equal(data.length, 128 * 128); const M = 2n ** 32n, want = (x, y) => { let n = ((BigInt(x) + M) % M * 1664525n + (BigInt(y) + M) % M * 22695477n) % M; n = (n ^ (n >> 15n)) * 2246822519n % M; n ^= n >> 13n; return Math.round(Number(n & 0xffffffn) / 16777215 * 255); };
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [5, 9], [63, 63], [-1, 0], [0, -1], [-64, -64], [-17, 40]]) assert.equal(data[((y + 128) % 128) * 128 + (x + 128) % 128], want(x, y), `(${x},${y})`); const mean = data.reduce((a, b) => a + b, 0) / data.length; assert.ok(mean > 122 && mean < 133, `平均 ${mean}`);
});
test('腳下有星雲的時候才叫接線端別畫主角的圓影：還沒長出來、淡掉之後、圖載不到都照舊', async () => {
  const e = fakeAura(), got = () => e.aura.treads(); assert.equal(got(), false); e.v = 0.2; await e.run(2); assert.equal(got(), false, '剛開始長：還很淡'); await e.run(200); assert.equal(got(), true); e.look = 'feet'; await e.run(100); assert.equal(got(), true, '省電只留腳下：也一樣'); e.v = 0; await e.run(200); assert.equal(got(), false);
  const quiet = console.warn; console.warn = () => {}; try { const f = fakeAura({ fail: true }); f.v = 1; await f.run(200); assert.equal(f.aura.treads(), false); } finally { console.warn = quiet; }
});
test('身上的就是這一輪要劈開的那張：劈完淡掉才換下一張；沒畫的時候時間不走；全部還得回去；載不到就沒有、不會一直要（R49-3）', async () => {
  const quiet = console.warn; console.warn = () => {}; try {
    const e = fakeAura(); e.v = 1; await e.run(200); assert.equal(e.aura.state().name, 'a'); const held = e.aura.state(); e.t += 8000; e.v = 0; e.frame(16); assert.ok(e.aura.state().solid > held.solid * 0.7, '定格 8 秒回來：從原來的樣子接著淡，不是突然不見'); e.art = { name: 'b', aura: '/b.webp' }; await e.run(200); assert.equal(e.aura.state().seen, false); assert.ok(!e.urls.includes('/b.webp'), '還沒累積：不載');
    e.v = 0.2; await e.run(200); assert.equal(e.aura.state().name, 'b'); e.art = { name: 'c', aura: '/c.webp' }; await e.run(200); assert.equal(e.aura.state().name, 'c'); assert.equal([...e.live].length, 3, '一張星雲、一張亂數、一個頂點物件'); e.aura.free(); assert.equal(e.live.size, 0, '全部還掉'); assert.equal(e.frame(16), 0);
    const f = fakeAura({ fail: true }); f.v = 1; await f.run(300); assert.deepEqual([f.urls.length, f.aura.state().seen], [1, false], '載不到：不畫、也不會每格去要'); f.t += A.AURA.retryMs; await f.run(10); assert.equal(f.urls.length, 2, '隔半分鐘再試一次'); const g = fakeAura({ cold: true }); g.v = 1; assert.equal(await g.run(100), 0, '著色器還沒編好：先不畫'); const h = fakeAura(); h.v = 1; h.frame(); h.aura.free(); await h.run(0); for (let i = 0; i < 6; i++) await new Promise(r => { setImmediate(r); }); assert.equal(h.live.size, 0, '還沒載完就收掉：晚到的圖不留');
  } finally { console.warn = quiet; }
});

// ---- 抓節奏（g211-strike-timing prompt.txt 12/23：四級、MISS、R6 隨機、R7 延遲、沉浸八條）----
const KINDS = ['disc', 'iris', 'ring'], AIM = { short: 390, full: 700, goal: 78 };
function beatbox({ kind = 'disc', pace = 'mid', step = 16, eco = false } = {}) { // 跑假時鐘；drums 記的是「聽到的時刻」＝叫的時候＋還要等幾毫秒
  const drums = [], b = { t: -R.RHYTHM.lead, drums }; b.h = R.createHeart({ beat: (name, i, ahead = 0) => drums.push({ t: b.t + ahead, name, i }), style: () => ({ kind, pace }) }); b.h.set(true, -R.RHYTHM.lead, eco); b.look = () => b.h.at(b.t, () => AIM);
  b.to = t => { const list = []; while (b.t + step <= t) { const c = b.look(); list.push({ t: b.t, c }); b.t += step; } b.t = t; return list; }; b.lead = R.RHYTHM.counts * R.PACE[pace].step; b.all = R.PACE[pace].step * R.PACE[pace].loop; return b;
}
const negative = c => (c && c.k > 0.01 && (c.flip ? c.r < AIM.full - 1 : c.r > 1) ? 1 : 0);
test('抓節奏・四級：±80 Perfect、±160 Great、±500 Good、再偏＝MISS；前三級命中、MISS 不命中', () => {
  for (const [dt, want] of [[0, 'perfect'], [80, 'perfect'], [-80, 'perfect'], [81, 'great'], [-160, 'great'], [161, 'good'], [-500, 'good'], [501, 'miss'], [-501, 'miss'], [-Infinity, 'miss']]) assert.equal(R.judge(dt), want, `${dt}`);
  assert.deepEqual(Object.values(R.GRADES).map(g => g.hit), [true, true, true, false]);
});
test('抓節奏・節拍：三下預告＋一下重鼓，等間隔、永遠不變、不休息；畫面 60／30／20 格都打在同一刻（提早排進聲音時鐘）；負片一圈只進出一次、兩次起點至少隔 3 秒、下一圈最多等 3.2 秒', () => {
  for (const kind of KINDS) for (const pace of Object.keys(R.PACE)) for (const step of [16, 33, 50]) {
    const b = beatbox({ kind, pace, step }), list = b.to(b.all * 6), { step: beat, loop } = R.PACE[pace], want = Array.from({ length: 6 }, (_, k) => [0, 1, 2, 3].map(i => [k * b.all + i * beat, i < 3 ? 'count' : 'lub'])).flat();
    assert.ok(b.all >= HEART.gapMs && b.all <= 3200 && loop > 3, `${pace} 一圈 ${b.all}`); assert.ok(b.drums.length >= want.length); want.forEach(([t, name], i) => { assert.equal(b.drums[i].name, name); assert.ok(Math.abs(b.drums[i].t - t) < 1 + (i ? 0 : step), `${kind} ${pace} ${step} 第 ${i} 下差 ${b.drums[i].t - t}`); });
    const starts = list.filter((p, i) => p.t < b.all * 6 - R.RHYTHM.lead - step && negative(p.c) && !negative(list[i - 1]?.c)).map(p => p.t); assert.equal(starts.length, 6, `${kind} ${pace}：${starts}`); starts.forEach((t, i) => { if (i) assert.ok(t - starts[i - 1] >= HEART.gapMs - step, `${t - starts[i - 1]}`); });
  } });
test('抓節奏・縮圈等速，看到重疊＝第四下鼓（提早 lead 毫秒畫，補螢幕的延遲）；帶子的寬＝Perfect 的範圍；環多大一圈只定一次（鏡頭推拉不影響）', () => {
  for (const kind of KINDS) for (const pace of Object.keys(R.PACE)) { const b = beatbox({ kind, pace }), late = R.RHYTHM.lead, list = b.to(b.lead - late).filter(p => p.t > 0), v = (R.RHYTHM.from - 1) * AIM.goal / b.lead; list.forEach(p => assert.ok(Math.abs(p.c.ring.edge - (AIM.goal + v * (b.lead - late - p.t))) < 1e-6)); assert.ok(Math.abs(b.look().ring.edge - AIM.goal) < 1e-6); assert.ok(Math.abs(b.look().ring.band - v * R.RHYTHM.perfect) < 1e-9); }
});
test('抓節奏・延遲補償：早 40 毫秒＝正中（使用者 iPhone 實測 26 次平均早 52，中控 12/23 裁定 40）；三種速度的判定寬度一樣', () => {
  assert.deepEqual([R.RHYTHM.lag, R.RHYTHM.lead], [-40, 25]); for (const pace of Object.keys(R.PACE)) for (const [off, want] of [[0, 'perfect'], [80, 'perfect'], [-80, 'perfect'], [-81, 'great'], [160, 'great'], [500, 'good'], [-500, 'good'], [-501, 'miss']]) { const b = beatbox({ pace }), at = b.all + b.lead - 40 + off; b.to(at); const p = b.h.press(at); assert.deepEqual([p.grade, Math.round(p.dt)], [want, off], `${pace} ${off}`); }
});
test('抓節奏・每次集滿抽一組（三種樣式×三種速度×兩套字）：每一組都抽得到、機會一樣；連續兩次不會完全相同', () => {
  assert.equal(R.STYLES.length, 18); assert.equal(new Set(R.STYLES.map(s => `${s.kind} ${s.pace} ${s.set}`)).size, 18); const rnd = K.rng(7), count = new Map(); let last = null; for (let i = 0; i < 18000; i++) { const s = R.drawStyle(last, rnd); assert.notEqual(s, last); count.set(s, (count.get(s) ?? 0) + 1); last = s; } assert.equal(count.size, 18); for (const n of count.values()) assert.ok(n > 850 && n < 1150, `${n}`);
});
test('抓節奏・MISS：負片收回、鼓和環照走、同一圈不再判、下一圈照常；神力與指令都不動（press 只回 false）', () => {
  for (const kind of KINDS) for (const at of [300, 900, 2600]) { const b = beatbox({ kind }); b.to(at); assert.equal(b.h.press(b.t).grade, 'miss', `${at}`); assert.equal(b.h.mode(), 'beat'); assert.equal(b.h.press(b.t + 60), null, '同一圈再按不算'); const turn = Math.floor(at / b.all), rest = b.to((turn + 1) * b.all - 20);
    assert.ok(rest.filter(p => p.t > at + R.RHYTHM.missMs + 20).every(p => p.c.k === 0 || at > b.lead), `${kind} ${at}：這一圈負片不再出現（也不再畫）`); if (at < b.lead) assert.ok(rest.some(p => p.c.ring.edgeA > 0 && p.c.ring.edge < AIM.goal * 1.1), '環照樣縮完'); b.to((turn + 1) * b.all + b.lead); assert.equal(b.drums.filter(d => d.name === 'lub').length, turn + 2, '重鼓一下都沒少'); assert.equal(b.h.press(b.t).grade, 'perfect', '下一圈可以命中'); }
});
test('抓節奏・命中：世界 130 毫秒內整個停在負片（乙是往裡合攏，不再張開一次）；Perfect 碎成符文，其他留一下「你按在這裡」', () => {
  for (const kind of KINDS) for (const [dt, grade] of [[0, 'perfect'], [120, 'great'], [-300, 'good']]) { const b = beatbox({ kind }); b.to(b.lead + dt); b.look(); assert.equal(b.h.press(b.t).grade, grade); assert.equal(b.h.mode(), 'touch'); const list = b.to(b.t + 200); if (kind === 'iris' && dt < 0) assert.ok(list.every((p, i) => !i || p.c.full || p.c.r <= list[i - 1].c.r + 1e-9), '乙：只往裡'); assert.ok(b.look().full && b.look().k === 1); const q = b.h.ring(b.t); assert.equal(q.burst >= 0, grade === 'perfect'); if (grade !== 'perfect') assert.ok(q.ghostA > 0 && q.ghost > 0); b.to(b.t + 900); assert.equal(b.h.ring(b.t), null); assert.ok(b.look().full, '等玩家畫，不會自己放掉'); }
});
test('抓節奏・卡頓：畫面停住超過一拍，那一圈按偏不算 MISS、按準照算；只是掉到 20 格不算卡；第二根手指落下＝剛才那一下不算', () => {
  const b = beatbox(); b.to(200); b.t += 700; assert.equal(b.h.press(b.t), null, '卡住的那一下'); b.look(); assert.equal(b.h.press(b.t + 40), null, '同一圈都不算 MISS'); b.to(b.lead); assert.equal(b.h.press(b.t).grade, 'perfect');
  const slow = beatbox({ step: 50 }); slow.to(600); assert.equal(slow.h.press(slow.t).grade, 'miss'); slow.h.forgive(); slow.to(slow.lead - 70); assert.equal(slow.h.press(slow.lead - 70).grade, 'perfect', '兩指轉完鏡頭，同一圈還能按');
});
test('抓節奏・省電只有環與鼓：按下去才有負片，判定同一套', () => {
  const eco = beatbox({ eco: true }), a = eco.to(eco.all * 2); assert.ok(a.every(p => !negative(p.c)) && a.some(p => p.c.ring.edgeA > 0.9));
  assert.ok(eco.drums.length >= 4); for (const b of [eco]) { b.to(b.all * 3 + b.lead + 30); b.look(); assert.equal(b.h.press(b.t).grade, 'perfect'); b.to(b.t + 1700); assert.equal(b.look().full, true); }
});
test('抓節奏・環的位置：大小固定（短邊兩成）、整個在畫面裡、不壓到上面的按鈕；主角很近才畫到身上，而且在臉下面', () => {
  for (const [W, H] of [[390, 844], [393, 660], [430, 932]]) for (let i = 0; i < 400; i++) { const r = K.rng(i), hero = { x: r.in(-200, W + 200), y: r.in(60, H + 900), h: r.in(40, 1500) }, g = R.goalAt(hero, W, H); assert.ok(Math.abs(g.r - 0.2 * Math.min(W, H)) < 1e-9); assert.ok(g.x - g.r > 0 && g.x + g.r < W && g.y - g.r >= R.SAFE.top && g.y + g.r <= H - R.SAFE.bottom, JSON.stringify([hero, g])); }
  assert.deepEqual([R.goalAt({ x: 195, y: 500, h: 200 }, 390, 844).over, R.goalAt({ x: 195, y: 900, h: 620 }, 390, 844).over], [0, 1]);
});
test('抓節奏・等級字：永遠完整在畫面裡、不蓋臉；頭頂有空就在頭上，鏡頭近就到臉的旁邊或下巴底下；有大環時放在環的上緣之上', () => {
  for (const [W, H] of [[390, 844], [393, 660], [430, 932]]) { const g = R.POP.perfect, hero = { x: W / 2, y: H * 0.55, h: 90 }, c = R.goalAt(hero, W, H), lid = c.y - c.r - 24, w = g.wide * W, p = R.popAt(hero, w, w * 0.36, W, H, undefined, lid); assert.ok(p.k === 1 && p.y + w * 0.36 <= lid, `${W}×${H} 平常的鏡頭：字在環上面 ${JSON.stringify([p, lid])}`); }
  for (const [W, H] of [[390, 844], [393, 660], [430, 932]]) for (const g of Object.values(R.POP)) for (const ratio of [0.26, 0.5, 0.71]) for (const hoop of [false, true]) for (let i = 0; i < 300; i++) {
    const r = K.rng(i * 7 + 1), hero = { x: r.in(20, W - 20), y: r.in(H * 0.45, H + 500), h: r.in(60, 900) }, w = g.wide * W, c = R.goalAt(hero, W, H), p = R.popAt(hero, w, w * ratio, W, H, undefined, hoop ? c.y - c.r - 24 : Infinity), hw = w * p.k / 2, tall = w * ratio * p.k; if (hero.y - hero.h * 0.58 > H - 60) continue; // 臉都在畫面下面了：斷界不會開
    assert.ok(p.k >= 0.5, `縮太小 ${p.k}`); assert.ok(p.x - hw >= 0 && p.x + hw <= W && p.y >= 0 && p.y + tall <= H, JSON.stringify([W, H, hero, p])); const face = { x0: hero.x - hero.h * 0.12, x1: hero.x + hero.h * 0.12, y0: hero.y - hero.h * 0.86, y1: hero.y - hero.h * 0.6 }, hit = Math.min(p.x + hw, face.x1) - Math.max(p.x - hw, face.x0) > 1 && Math.min(p.y + tall, face.y1) - Math.max(p.y, face.y0) > 1; if (face.y1 < H - R.SAFE.bottom - tall && face.y0 > 0) assert.ok(!hit, `蓋到臉 ${JSON.stringify([hero, p, face])}`); }
});
test('抓節奏・手勢：MISS 之後那根手指怎麼拖都不出招也不轉鏡頭，放開才能再按；兩指照舊轉鏡頭而且剛才不算按偏；命中沒劃就放開＝收回；用手指碰到的時刻判定', () => {
  const handlers = {}, seen = [], view = { addEventListener: (type, fn) => { handlers[type] = fn; }, removeEventListener() {}, PointerEvent: class { constructor(type) { this.type = type; } } }; let ok = false, clock = 1000;
  const s = K.bindSlash({ view, armed: () => true, takes: () => true, now: () => clock, press: t => { seen.push(['press', t]); return ok; }, lift: mine => seen.push(['lift', mine]), pardon: () => seen.push(['pardon']), start: () => seen.push(['start']), draw: () => {}, end: (kind, pts, mine) => seen.push([kind, mine]), look: x => seen.push(['look', x]) });
  const fire = (type, id, x = 0, y = 0, stamp = clock) => { let stopped = false; handlers[type]({ pointerId: id, clientX: x, clientY: y, button: 0, timeStamp: stamp, isTrusted: true, target: { dispatchEvent() {} }, stopPropagation() { stopped = true; } }); return stopped; };
  assert.equal(fire('pointerdown', 1, 0, 0, 970), true, 'MISS：不給底下（不會變成轉鏡頭）'); assert.deepEqual(seen, [['press', 970]]); assert.equal(fire('pointermove', 1, 200, 200), true); assert.equal(fire('pointerup', 1, 200, 200), true); assert.equal(seen.length, 1, '拖再遠也不出招'); seen.length = 0;
  fire('pointerdown', 1); fire('pointerdown', 2, 100, 0); assert.deepEqual(seen.map(q => q[0]), ['press', 'pardon', 'look']); fire('pointerup', 1); fire('pointerup', 2); seen.length = 0;
  ok = true; fire('pointerdown', 3); fire('pointerup', 3); assert.deepEqual(seen.map(q => q[0]), ['press', 'lift']); seen.length = 0; fire('pointerdown', 4, 0, 0, 1e9); assert.deepEqual(seen, [['press', 1000]], '時間戳看不懂就用現在'); fire('pointermove', 4, 120, 0); fire('pointerup', 4, 120, 0); assert.deepEqual(seen.map(q => q[0]), ['press', 'start', 'strike']); seen.length = 0;
  fire('pointerdown', 5); fire('pointercancel', 5); fire('pointerdown', 5); fire('pointerdown', 6, 90, 0); fire('pointerup', 5); fire('pointerup', 6); fire('pointerdown', 5); fire('pointermove', 5, 30, 0); fire('pointercancel', 5, 30, 0); fire('pointerdown', 5); fire('pointermove', 5, 30, 0); fire('pointerup', 5, 30, 0); assert.deepEqual(seen.filter(q => q[0] === 'lift' || q[0] === 'fizzle'), [['lift', false], ['lift', false], ['fizzle', false], ['fizzle', true]], '自己放開才算（要跟他說怎麼做）；來電、第二根手指不算'); s.destroy();
});
test('抓節奏・別的玩法接手（gesture）：active 的時候整根手指交給它、底下收不到，收圈那一套完全不動；第二根手指落下＝cancel（不是 MISS），照舊轉鏡頭、從手指現在的位置算；沒在玩就照舊是收圈', () => {
  const handlers = {}, seen = [], view = { addEventListener: (type, fn) => { handlers[type] = fn; }, removeEventListener() {}, PointerEvent: class {} }; let on = true; const note = name => (...a) => { seen.push([name, ...a]); return true; }, take = () => seen.splice(0);
  const s = K.bindSlash({ view, armed: () => true, takes: () => true, now: () => 1000, press: note('press'), lift: note('lift'), pardon: note('pardon'), start: note('start'), draw: note('draw'), end: note('end'), look: note('look'), gesture: { active: () => on, down: note('down'), move: note('move'), up: note('up'), cancel: note('cancel') } });
  const fire = (type, id, x = 0, y = 0, more = {}) => { let stopped = false; handlers[type]({ pointerId: id, clientX: x, clientY: y, button: 0, timeStamp: 990, isTrusted: true, target: { dispatchEvent() {} }, stopPropagation() { stopped = true; }, ...more }); return stopped; };
  assert.deepEqual([fire('pointerdown', 1, 50, 60), fire('pointermove', 1, 90, 80), fire('pointermove', 1, 200, 300, { getCoalescedEvents: () => [{ clientX: 150, clientY: 200, timeStamp: 995 }, { clientX: 200, clientY: 300, timeStamp: 998 }] }), fire('pointerup', 1, 200, 300)], [true, true, true, true]); assert.deepEqual(take(), [['down', 50, 60, 990], ['move', 90, 80, 990], ['move', 150, 200, 995], ['move', 200, 300, 998], ['up', 990]]);
  fire('pointerdown', 2, 10, 10); fire('pointermove', 2, 110, 10); fire('pointerdown', 3, 210, 10); assert.deepEqual(take().slice(-2), [['cancel'], ['look', 160, 10]], '兩指中點從手指現在的位置算'); fire('pointermove', 3, 230, 10); assert.deepEqual(take(), [['look', 170, 10]]); fire('pointerup', 2); fire('pointerup', 3); take();
  fire('pointerdown', 4); fire('pointercancel', 4); assert.deepEqual(take().map(q => q[0]), ['down', 'cancel'], '來電、系統手勢'); on = false; fire('pointerdown', 5); fire('pointermove', 5, 200, 0); fire('pointerup', 5, 200, 0); assert.deepEqual(take().map(q => q[0]), ['press', 'start', 'end']); s.destroy();
});
test('抓節奏・環併在負片同一趟畫；三下預告一下比一下重、都比斬那一下輕；按中那一聲越準越亮、MISS 最輕；用到的音檔都在素材庫', () => {
  assert.ok(GLSL.PULSE_FS.includes('vec4 ringsAt(vec2 p)') && GLSL.RING_FS.includes('vec4 ringsAt(vec2 p)') && /uRing > 0\.5/.test(GLSL.PULSE_FS)); assert.ok(COUNT_DRUM.gain.every((g, k) => !k || g > COUNT_DRUM.gain[k - 1]) && COUNT_DRUM.gain.at(-1) < LUB_DRUM.gain[1]);
  const loud = k => k.layers.reduce((a, l) => a + l.gain, 0), kits = ['perfect', 'great', 'good', 'miss'].map(g => GRADE_KITS[g]); kits.forEach((k, n) => { if (n) assert.ok(loud(k) < loud(kits[n - 1]) && k.low <= kits[n - 1].low + 1000); }); for (const k of kits) for (const l of k.layers) assert.ok(STRIKE_FILES.includes(l.file));
});
test('三種樣式的負片怎麼走：甲 150 毫秒張開、跟著圈往主角縮；乙從四周合攏、重疊後 90 毫秒全變負片、停到 280；丙重疊那一刻才從主角張開 150、停到 280；最後都是 220 毫秒被吸回主角（先慢後快）、收到底主角亮一下；只有整個蓋滿時才輕輕推近（R44～R47 的手感保留）', () => {
  assert.deepEqual([HEART.outMs, HEART.inMs, HEART.gapMs, R.RHYTHM.holdMs, R.RHYTHM.openMs, R.RHYTHM.shutMs], [150, 220, 3000, 280, 150, 90]);
  for (const kind of KINDS) { const b = beatbox({ kind, step: 4 }), list = b.to(b.all - 60), at = dt => list.reduce((a, p) => (Math.abs(p.t + R.RHYTHM.lead - b.lead - dt) < Math.abs(a.t + R.RHYTHM.lead - b.lead - dt) ? p : a)).c;
    if (kind === 'disc') { assert.ok(at(-b.lead + 60).r > 0.7 * at(-b.lead + 200).r && at(-b.lead + 60).r < at(-b.lead + 160).r, '張開：先快後慢'); for (const dt of [-1200, -600, -100, 100]) assert.ok(Math.abs(at(dt).r - at(dt).ring.edge) < 1e-6 && !at(dt).flip, '負片的邊就是圈'); assert.ok(at(390).k === 0 && at(420).glow > 0.3); }
    if (kind === 'iris') { for (const dt of [-1200, -600, -100]) assert.ok(at(dt).flip === 1 && Math.abs(at(dt).r - at(dt).ring.edge) < 1e-6, '圈外面是負片'); assert.ok(at(95).full && at(270).full); assert.ok(at(330).r > 0.85 * AIM.full && at(480).r < 0.35 * AIM.full, '收回：先慢後快'); assert.ok(at(540).glow > 0.3); }
    if (kind === 'ring') { assert.ok(list.filter(p => p.t < b.lead - 60).every(p => !negative(p.c)), '縮的時候沒有負片'); assert.ok(at(60).r > 0.7 * AIM.full && at(160).full && at(270).full); assert.ok(at(330).r > 0.85 * AIM.full && at(480).r < 0.35 * AIM.full); assert.ok(at(540).glow > 0.3); }
    const zoomed = list.filter(p => p.c.zoom !== 1); assert.ok(zoomed.every(p => p.c.full && p.c.zoom <= 1.0121)); assert.ok(list.every(p => p.c.duck <= 0.351), '音樂只壓低一點'); }
});
test('光敏：每一圈只進出一次負片；任兩次起點至少隔 3 秒——小跳接節拍、放開之後、休息被叫醒都一樣（R44、R45）', () => {
  for (const kind of KINDS) for (const pace of Object.keys(R.PACE)) { const c = chest({ style: { kind, pace } }), all = [], go = (ms, on) => all.push(...c.run(ms, () => c.h.set(on, c.t))); c.h.step(3, c.t); go(500, false); go(9000, true); go(200, false); go(7000, true); const own = c.t; c.h.touch(c.t); go(700, true); c.h.drop(c.t); go(40000, true); c.h.press(c.t); go(9000, true); // own：玩家自己按下的那一次，按了就要馬上停在負片
    const { at } = flips(all), starts = c.drums.filter(d => d.name === 'step' || (d.name === 'count' && d.i === 0)).map(d => d.t); assert.ok(at.length >= 10, `${at.length}`); at.forEach((t, i) => { if (i && Math.abs(t - own) > 20) assert.ok(t - at[i - 1] >= HEART.gapMs - 20, `${kind} ${pace} 負片隔 ${t - at[i - 1]}`); }); starts.forEach((t, i) => { if (i) assert.ok(t - starts[i - 1] >= HEART.gapMs - 20, `${kind} ${pace} 隔 ${t - starts[i - 1]}`); }); for (let t = all[0].t; t < all.at(-1).t; t += 50) assert.ok(at.filter(x => x >= t && x < t + 1000).length <= 1, '任一秒內最多進出一次'); }
});
test('手指按中：從當下的大小接著擴滿、停多久都一樣；放開就收回主角，隔 3 秒從頭開始數；怪走了也是收回，不是一格切掉（R47-6）', () => {
  const c = chest({ style: { kind: 'disc', pace: 'slow' } }); c.h.set(true, c.t); c.run(1000); const was = c.run(16)[0].r; assert.ok(was > 60 && was < 900); c.h.touch(c.t); let list = c.run(160); assert.ok(list.every((p, i) => p.r >= (i ? list[i - 1].r : was) - 1), '不縮回去再擴'); assert.ok(list.at(-1).full); const n = c.drums.length; list = c.run(60000); assert.ok(list.every(p => p.full && p.k === 1 && p.zoom === 1), '停住'); assert.equal(c.drums.length, n, '停著就不再打鼓'); c.h.set(true, c.t); assert.equal(c.h.mode(), 'touch');
  c.h.drop(c.t); list = c.run(400); assert.ok(list.every((p, i) => !i || p.r <= list[i - 1].r) && list[2].r > 700 && list.at(-1).r === 0); c.h.set(true, c.t); c.run(2000); assert.deepEqual(c.drums.slice(n).map(d => d.name), ['count', 'count', 'count', 'lub'], '之後照樣從頭數'); c.run(1700);
  c.h.set(false, c.t); list = c.run(400); assert.ok(list[0].r > 60 && list.at(-1).r === 0, '怪走了：收回主角'); assert.equal(c.h.busy(), false);
});
test('立刻收掉（換圖、關眼、切到背景、出錯、放手出招）：不管走到哪裡，下一格就沒有負片；之後照樣能再開始（R48「不能留在負片裡退不出來」）', () => {
  const on = kind => c => { c.kind = kind; c.h.set(true, c.t); }; for (const [name, kind, go] of [['小跳', 'disc', c => { c.h.step(2, c.t); c.run(150); }], ['甲縮到一半', 'disc', c => { on()(c); c.run(700); }], ['乙合攏中', 'iris', c => { on()(c); c.run(900); }], ['乙全負片', 'iris', c => { on()(c); c.run(1980); }], ['丙收回中', 'ring', c => { on()(c); c.run(2160); }], ['手指按著', 'disc', c => { c.h.touch(c.t); c.run(5000); }], ['收回主角', 'disc', c => { c.h.touch(c.t); c.run(500); c.h.drop(c.t); c.run(60); }]]) { const c = chest({ style: { kind, pace: 'slow' } }); go(c); assert.ok(c.h.shown(), name); c.h.reset(); assert.deepEqual([c.h.busy(), c.h.shown(), c.h.steady(c.t)], [false, null, false], name); assert.ok(c.run(2000).every(p => p.r === 0), name); c.h.set(true, c.t); c.run(6000); assert.ok(c.drums.some(d => d.name === 'lub' && d.t > c.t - 6100), name); }
});
test('省電：累積時不跳（R47-9）', () => { const c = chest(); c.h.set(false, c.t, true); c.h.step(1, c.t); assert.ok(c.run(3000).every(p => p.r === 0)); });
test('畫面卡住幾格：該打的鼓一下都不少、也不重複', () => {
  for (const step of [16, 50, 190, 400]) { const c = chest({ step, style: { kind: 'disc', pace: 'slow' } }); c.h.set(true, c.t); c.run(5 * 3000 - 400); assert.deepEqual(c.drums.map(d => d.name).join(), Array(5).fill('count,count,count,lub').join(), `每格 ${step} 毫秒`); }
});
test('沒人理就休息：10 圈都沒碰＝只留金環，鼓和負片都停；怪走了又來也不會自己再吵；碰一下從頭開始，那一下不判定、不跳 MISS；一直有在按就不休息', () => {
  for (const kind of KINDS) { const b = beatbox({ kind }); assert.equal(R.RHYTHM.patience, 10); b.to(b.all * 10 - 40); assert.equal(b.drums.length, 40, `10 圈各四下 ${b.drums.length}`); assert.equal(b.h.resting(), false); const rest = b.to(b.all * 14); assert.equal(b.drums.length, 40, '一下都不多'); assert.ok(b.h.resting() && rest.slice(4).every(p => p.c.k === 0 && p.c.ring.edgeA === 0 && p.c.ring.goalA === R.RHYTHM.idle && p.c.duck === 0), '只有金環'); assert.equal(b.h.steady(b.t), false);
    b.h.set(false, b.t); b.to(b.t + 4000); b.h.set(true, b.t); b.to(b.t + 4000); assert.equal(b.drums.length, 40, '還是安靜'); const at = b.t; assert.equal(b.h.press(b.t), null, '叫醒的那一下不判定'); assert.equal(b.h.mode(), 'beat'); assert.equal(b.h.resting(), false); b.to(at + R.RHYTHM.lead + b.lead); assert.deepEqual(b.drums.slice(40).map(d => d.name), ['count', 'count', 'count', 'lub']); assert.ok(b.drums[40].t - at < 60, '馬上從頭數'); assert.equal(b.h.press(b.t).grade, 'perfect'); }
  const busy = beatbox(); for (let k = 1; k <= 5; k++) { busy.to(busy.all * 8 * k + 300); assert.equal(busy.h.press(busy.t).grade, 'miss'); } busy.to(busy.all * 45); assert.equal(busy.h.resting(), false); const fresh = beatbox(); fresh.to(fresh.all * 12); assert.ok(fresh.h.resting()); fresh.h.reset(); fresh.h.set(true, fresh.t); fresh.to(fresh.t + 3000); assert.equal(fresh.h.resting(), false, '新的一次集滿：重新來');
});
test('引導字・擺在哪：收圈的字在環上面、不出畫面、不蓋臉也不蓋等級字，按中跳字時不用搬；連點的字不蓋臉、不壓自己那個圈；示範的那一刀從主角往怪最多的那一邊劃、不出畫面（使用者 12/25）', () => {
  assert.equal(R.TIPS.hold, '按住', '他說這個最清楚：不動'); const { hold, ring, ms, graceMs, ...rest } = R.TIPS; for (const t of [ring]) assert.ok(t.length <= 13 && t.endsWith(rest.slash), `${t}：320 寬放得下、按中之後是同一句`); for (const t of Object.values(rest).flat()) assert.ok(t.length <= 8 && !/[A-Za-z]/.test(t), t); for (const t of [ring, rest.slash, rest.short, rest.late]) assert.ok(!t.includes('按住'), '收圈是用劃的'); assert.deepEqual([ms, graceMs], [2000, 2000]);
  const hit = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2], face = h => [h.x - h.h * 0.12, h.x + h.h * 0.12, h.y - h.h * 0.92, h.y - h.h * 0.58];
  for (const [W, H] of [[393, 852], [320, 568], [852, 393]]) for (let i = 0; i < 1500; i++) {
    const r = K.rng(i * 7 + 1), hero = { x: W / 2, y: H / 2 + r.in(10, 60), h: r.in(50, 200) }, c = R.goalAt(hero, W, H);
    const pop = R.popAt(hero, 0.6 * W, 0.6 * W * 0.3, W, H, undefined, c.y - c.r - 24), w = 0.6 * W * pop.k, tall = w * 0.3, box = { x: pop.x, y: pop.y + tall / 2, w, h: tall }, top = R.tipTop(c, hero, box), words = [c.x - 90, c.x + 90, top, top + 26]; if (c.y - c.r > 110) assert.ok(top >= 0 && !hit(words, face(hero)) && !hit(words, [box.x - w / 2, box.x + w / 2, pop.y, pop.y + tall]), `按中 ${W}×${H} ${JSON.stringify([hero, box, top])}`);
    const mobs = Array.from({ length: 14 }, (_, id) => ({ id, x: r.in(0, W), y: r.in(0, H), h: 40 })), lay = layout('tap', { size: { w: W, h: H }, goal: c, mobs, rnd: () => r.in(0, 0.999) }); if (lay) for (let n = 0; n < 3; n++) { const half = R.TIPS.tap[n].length * 11.2 + 6, x = Math.max(half, Math.min(lay.spots[n][0], W - half)), y = Math.min(lay.spots[n][1] + R.tapGap(lay, n, hero, W, H), H - 34); assert.ok(!hit([x - half, x + half, y, y + 26], face(hero)), `連點蓋臉 ${W}×${H} 第 ${i} 組`); assert.ok(Math.abs(y + 13 - lay.spots[n][1]) > lay.r, '壓到自己的圈'); }
    const from = [c.x, c.y], s = R.aimStroke(from, mobs, W, H), at = m => [s.x + m * Math.cos(s.angle) * s.length / 2, s.y + m * Math.sin(s.angle) * s.length / 2]; assert.ok(Math.hypot(at(-1)[0] - from[0], at(-1)[1] - from[1]) < 1e-6, '從主角出發'); const e = at(1); assert.ok(e[0] >= 0 && e[0] <= W && e[1] >= 0 && e[1] <= H);
  }
  const s = R.aimStroke([196, 400], [{ x: 100, y: 400 }, { x: 300, y: 296 }, { x: 330, y: 270 }, { x: 260, y: 340 }], 393, 852); assert.ok(Math.abs(s.angle - Math.atan2(-1, 1)) < 0.1, '右上三隻、左邊一隻＝往右上');
});
test('按中之後手指停著不動：0.3 秒就示範怎麼劃，之後每 1.4 秒一次；圈還在縮的時候每圈示範兩次，第二次就在圈合上那一刻；MISS 那一圈不示範（使用者 12/25）', () => {
  const hints = [], h = createHeart({ hint: () => hints.push(t), style: () => ({ kind: 'disc', pace: 'mid' }) }); let t = 0; h.set(true, 0); for (; t < 1480; t += 10) h.at(t, () => AIM); assert.deepEqual(hints.splice(0), [250]); assert.equal(h.press(1480).grade, 'perfect'); for (; t < 1480 + 6200; t += 10) h.at(t, () => AIM); assert.deepEqual(hints.map(x => Math.round((x - 1480) / 100) / 10), [0.3, 1.7, 3.1, 4.5, 5.9]);
});
test('縮圈途中鏡頭不亂：從圈出現到判定窗結束、按中到放手，steady 是真的（導演不換鏡），空拍、休息是假的；每一圈至少留 0.9 秒給導演換鏡', () => {
  for (const kind of KINDS) for (const pace of Object.keys(R.PACE)) { const b = beatbox({ kind, pace, step: 10 }); b.to(100); let free = 0; for (const end = b.t + b.all; b.t < end; b.t += 10) { b.look(); const { u, lead } = R.rhythmAt(b.t + R.RHYTHM.lead, R.PACE[pace]); assert.equal(b.h.steady(b.t), u < lead + R.RHYTHM.good, `${pace} ${u}`); if (!b.h.steady(b.t)) free += 10; } assert.ok(free >= 690, `${pace} 留 ${free}`); b.to(b.all * 2 + b.lead); b.look(); assert.equal(b.h.steady(b.t), true); assert.equal(b.h.steady(b.t + 600), false, '畫面停了也會自己過期：導演不會卡在同一鏡'); assert.ok(b.h.press(b.t)); b.look(); b.t += 5000; b.look(); assert.equal(b.h.steady(b.t), true, '按中了、手指還沒放'); b.h.drop(b.t); assert.equal(b.h.steady(b.t), false); }
});
test('按下的那一刻不管早晚，斬那一下重鼓都剛好響一次、響在拍子上（還沒排進聲音時鐘的由按下那一刻補）；第一圈的重鼓比後面重一點', () => {
  for (const pace of Object.keys(R.PACE)) for (const step of [16, 50]) for (let off = -160; off <= 160; off += 4) { const b = beatbox({ pace, step }), at = b.all + b.lead - 40 + off; b.to(at); assert.notEqual(b.h.press(at).grade, 'good'); b.to(at + 400); const lub = b.drums.filter(d => d.name === 'lub'); assert.deepEqual(lub.map(d => d.i), [0, 1], `${pace} ${step} ${off}`); assert.ok(Math.abs(lub[1].t - b.all - b.lead) < 1, `${off} 響在 ${lub[1].t - b.all - b.lead}`); }
});
test('還沒開始數（剛收回負片、要等滿 3 秒）就按＝MISS，不會剛好落在上一圈的位置被當成命中；開始數之後照常', () => {
  for (const pace of Object.keys(R.PACE)) { const b = beatbox({ pace }); b.to(b.lead); assert.equal(b.h.press(b.t).grade, 'perfect'); const at = b.t; b.to(at + 100); b.h.drop(b.t); b.to(at + 500); b.h.set(true, b.t); for (; b.t < at + HEART.gapMs - 60; b.t += 20) { const c = b.look(); assert.ok(c.k === 0 && c.ring.edgeA === 0 && c.ring.goalA === R.RHYTHM.idle, '只有淡淡的金環'); assert.deepEqual(b.h.press(b.t), { grade: 'miss', dt: -Infinity }, `${pace} ${b.t - at}`); } b.to(at + HEART.gapMs + R.RHYTHM.lead + b.lead); assert.equal(b.h.press(b.t).grade, 'perfect'); }
});
test('奧丁之眼的畫面不看系統有沒有關動畫：開眼、斷界、收尾、狩獵沉浸一律整套演（使用者 12/25）；真的頁面上演一遍在 test-g211-odin-strike-page.mjs，這裡擋誰又把它讀回來', async () => {
  const { readdirSync, readFileSync } = await import('node:fs'), dir = new URL('../ops/ro-stack/dashboard/', import.meta.url), files = readdirSync(dir).filter(f => /^odin-.*\.m?js$/.test(f)); assert.ok(files.length > 40 && files.includes('odin-eye.js'));
  assert.deepEqual(files.filter(f => readFileSync(new URL(f, dir), 'utf8').includes('prefers-reduced-motion')), ['odin-ship-desk.mjs', 'odin-strike-stage.mjs'], '只准兩個檔讀，都只是減半、整套照演：斷界劈開那一下的重震（中控 12/29）；船和飛空艇的搖晃，整段航程鏡頭一直晃，怕玩家暈（中控 12/30）');
});
test('從沒跑過收圈就被伺服器拒絕（連點、劃線那幾種玩法）：收回負片的每一格都是正常的數字，不會算成 NaN 變成整片白', () => {
  const heart = createHeart(); heart.fill(900); heart.drop(5000); const size = () => ({ short: 393, full: 900, goal: 80 }); let n = 0;
  for (let t = 5000; heart.mode() !== 'off' && t < 6000; t += 16) { const c = heart.at(t, size); if (!c) break; n++; for (const k of ['r', 'k', 'glow', 'zoom', 'seed']) assert.ok(Number.isFinite(c[k]), `${k} ${c[k]}`); } assert.ok(n > 5);
});
