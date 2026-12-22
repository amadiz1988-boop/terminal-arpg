// G8L-211 奧丁之擊＋金色波利：純邏輯（刀線、撕裂、碎片、時間軸、星雲取景、手勢分流、盧恩、色盤、機率）。期望的出處＝g211-odin-strike prompt.txt R1～R36 的條文，寫在每一項。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as K from '../ops/ro-stack/dashboard/odin-strike.mjs';
import * as GLSL from '../ops/ro-stack/dashboard/odin-strike-glsl.mjs';
import { TABLE, elbow, lineTable, pathFrame } from '../ops/ro-stack/dashboard/odin-strike-path.mjs';
import { CREEP, EDGE, FOG_FS, createCreep, createEdge, createReady, creepWidth, hintStroke } from '../ops/ro-stack/dashboard/odin-strike-ready.mjs';
import { DIGITS, DIGIT_SHEET, TOTAL, landAt, totalPose, totalShake, totalText } from '../ops/ro-stack/dashboard/odin-strike-total.mjs';
import { NEBULAE, nebulaBag } from '../ops/ro-stack/dashboard/odin-strike-nebulae.mjs';
import { INK, NAME, WORD, wordPose, wordShake } from '../ops/ro-stack/dashboard/odin-strike-words.mjs';
import { BIG_DRUM, BREATH_DRUM, HEART_DRUM, DIGIT_DRUM, CEILING, DRUM, HIT, LATE, STRIKE_FILES, STRIKE_SOUNDS, soften, loudest, onset, soundClip, soundCue, strikeSound } from '../ops/ro-stack/dashboard/odin-strike-sound.mjs';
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
  assert.deepEqual({ ...K.TEMPO.std }, { still: 400, word: 1350, hold: 670, cut: 1400, shatter: 2400, join: 700, roll: 1600, sum: 2000, heal: 1900 }); for (const [k, sec] of [['std', 12.4], ['slow', 15], ['short', 6]]) assert.ok(Math.abs(K.totalOf(K.TEMPO[k]) / 1000 - sec) <= 0.25, k); for (const [, T] of TEMPOS) { assert.equal(K.sealAt(K.wordless(T)), K.sealAt(T), '字圖沒載到：合上的時刻不變'); assert.equal(K.wordless(T).word, 0); assert.equal(K.sealAt(K.calmed(T)), K.sealAt(T), '減少動態也不變'); } assert.deepEqual([K.sealAt(K.TEMPO.std), K.sealAt(K.TEMPO.slow), K.sealAt(K.TEMPO.short)], [6920, 8350, 2150], '伺服器照這三個數字扣血（FRONTEND.md 第 5 點）'); assert.equal(K.wordless(K.TEMPO.short), K.TEMPO.short);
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
  const calm = new Set(); for (let ms = 0; ms < 2500; ms += 16) for (const q of quadsAt(p, ms, { calm: true }).list) calm.add(q.name); for (const n of ['lens1', 'lens2']) assert.ok(!calm.has(n), n); const boom = ms => quadsAt({ list: [] }, 0, { blast: { at: [200, 250], ms } }).list.filter(q => q.name === 'lens1').length; assert.deepEqual([boom(-10), boom(100), boom(600)], [0, 24, 0], '「萬」落定：阿修羅命中 24 道'); const dark = quadsAt(p, 600, { dim: 1 }).list; assert.ok(dark.every(q => q.a <= 0.06), '總傷害出場時小數字暗下');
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
test('怪要夠多：12 隻持續 0.5 秒才出現、8 隻以下持續 1.5 秒才收；11 隻不出現；來回跳動不會忽隱忽現（R32）', () => {
  const run = list => { const g = K.crowdGate(), out = []; let t = 0; for (const [count, ms] of list) for (let k = 0; k < ms; k += 50) { out.push(g.update(count, t)); t += 50; } return out; }; assert.deepEqual(K.STRIKE.crowd.show, 12); assert.deepEqual(K.STRIKE.crowd.hide, 8);
  assert.ok(run([[11, 5000]]).every(v => !v)); const on = run([[12, 1000]]); assert.equal(on.indexOf(true) * 50, 500); assert.ok(run([[12, 400], [11, 100], [12, 400], [11, 100]]).every(v => !v), '沒撐滿 0.5 秒不算'); const flips = a => a.filter((v, i) => i && v !== a[i - 1]).length;
  assert.equal(flips(run([[14, 600], ...Array.from({ length: 30 }, (_, i) => [i % 2 ? 12 : 7, 400])])), 1, '跳動不閃'); const off = run([[14, 600], [7, 2000]]); assert.equal(off.lastIndexOf(true) * 50, 600 + 1450); assert.ok(run([[14, 600], [8, 9000]]).at(-1), '剛好 8 隻還留著');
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
  assert.equal(NEBULAE.length, 13); assert.equal(NEBULAE.filter(n => !n.soft).length, 7); for (const n of NEBULAE) { if (!n.soft) assert.deepEqual([n.name, n.gain, n.tint], [n.from, 1, [0, 0, 0]]); assert.ok(n.zoom <= 0.68 && Math.max(...n.tone) === 1); } assert.ok(!/uTint \*|\(c - m\)/.test(GLSL.SPACE_FS.match(/vec3 key[^\n]*/)[0]), '宇宙也不動顏色');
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
test('霧一口比一口更靠中間：一口 3.2 秒（吐 58%）、每口最裡面 70／125／195／275／355、退回 26／52／92／148／215；連續不跳；久沒碰就慢慢退、休息 10 秒再從第 1 口（R33-2、R33-5）', () => {
  const B = CREEP.breathMs; assert.equal(B, 3200); [70, 125, 195, 275, 355].forEach((v, k) => { assert.ok(Math.abs(creepWidth(B * (k + 0.58)).w - v) < 0.01, `第 ${k + 1} 口最裡面`); assert.equal(creepWidth(B * k + 10).breath, k); }); [26, 52, 92, 148, 215].forEach((v, k) => assert.ok(Math.abs(creepWidth(B * (k + 1) - 0.5).w - v) < 0.2, `第 ${k + 1} 口退回`)); assert.ok(Math.abs(creepWidth(B * 7.58).w - 355) < 0.01, '之後停在第 5 口的幅度');
  for (let ms = 0, last = creepWidth(0).w; ms < 100000; ms += 16) { const w = creepWidth(ms).w; assert.ok(Math.abs(w - last) < 7, `${ms} 跳了 ${w - last}`); last = w; } const live = B * 10; assert.equal(creepWidth(live - 1).phase, 'in'); assert.equal(creepWidth(live + 100).phase, 'back'); assert.deepEqual([creepWidth(live + CREEP.backMs + 9900).w, creepWidth(live + CREEP.backMs + 5000).phase], [0, 'rest']); assert.equal(creepWidth(live + CREEP.backMs + 10010).breath, 0, '休息完從第 1 口');
});
test('手指一碰 0.8 秒退到邊緣、世界恢復顏色；怪不夠多／收起 1 秒內退掉；省電與減少動態只有邊緣淡霧（R33-4、R33-7）', () => {
  const c = createCreep(); assert.equal(c.at(0).on, 0); c.start(0); const deep = c.at(CREEP.breathMs * 4.58); assert.ok(deep.deep > 0.95 && deep.on === 1); c.touch(14656); assert.ok(Math.abs(c.at(14656).w - deep.w) < 1, '從原地退'); const gone = c.at(14656 + 800); assert.deepEqual([gone.w, gone.deep, gone.on], [CREEP.edge, 0, 1]); assert.equal(c.at(60000).w, CREEP.edge, '一直按著就停在邊緣'); c.stop(60000); assert.equal(c.at(61000).on, 0); c.start(62000); assert.equal(c.at(62100).breath, 0, '下次從第 1 口');
  const calm = createCreep(); calm.start(0, true); for (const t of [3000, 20000, 90000]) assert.deepEqual([calm.at(t).w, calm.at(t).deep], [CREEP.edge, 0]);
});
test('霧用這一刀的星雲；開場沒有往外擴的圈、不寫字；示範的光每次換位置換方向、不出畫面', () => {
  assert.match(FOG_FS, /c = a; if \(uLook\.x > 0\.5\)/, '原色的不碰顏色'); assert.equal('WAVE_FS' in GLSL, false, '白圈震波移除（R33-1）');
  const rnd = K.rng(8), got = Array.from({ length: 40 }, () => hintStroke(rnd, 430, 932)); for (const s of got) for (const k of [-0.5, 0.5]) { const x = s.x + Math.cos(s.angle) * s.length * k, y = s.y + Math.sin(s.angle) * s.length * k; assert.ok(x > 10 && x < 420 && y > 10 && y < 922, `${x},${y}`); } assert.ok(new Set(got.map(s => Math.round(s.angle * 100))).size > 35);
});
// ---- 累積霧（R41-B）
const edgeRun = () => { const e = createEdge(); let t = 1000; const run = (ms, step = 20) => { const out = []; for (let i = 0; i < ms; i += step) { t += step; out.push({ ...e.at(t), t }); } return out; }; return { e, run, set: (v, quiet) => e.set(v, t, quiet), now: () => t }; }, bumps = list => { let n = 0; for (let i = 1; i < list.length - 1; i++) if (list[i].w > list[i - 1].w + 1e-9 && list[i].w >= list[i + 1].w && list[i].w - list.at(-1).w > EDGE.surge * 0.5) n++; return n; };
test('累積霧：0＝沒有；25／50／75／99／100% 一次比一次寬、一次比一次濃；慢慢長、不跳格；長好就不再更新（R41-B-1、7）', () => {
  const { e, run, set } = edgeRun(); assert.deepEqual([e.at(5000).w, e.at(5000).on, e.at(5000).next], [0, 0, null]); let last = { w: 0, on: 0 };
  for (const v of [0.01, 0.25, 0.5, 0.75, 0.99]) { set(v); const list = run(6000), end = list.at(-1); assert.ok(end.w > last.w && end.on > last.on, String(v)); assert.equal(end.next, null, '長好了：不排下一次'); assert.ok(list.every((c, k) => !k || Math.abs(c.w - list[k - 1].w) < 1.2), '每 20 毫秒最多動一點點'); assert.ok(list.every(c => c.next === null || c.next >= EDGE.slowMs || c.next === EDGE.fastMs)); last = end; }
  assert.ok(last.w <= EDGE.w[1] && EDGE.slowMs >= 100, '平常每秒最多 10 次');
  const most = 0.12 + 1.85 * (0.5 + 1.75 * 0.5); assert.ok(FOG_FS.includes('0.12 + 1.85 * n') && FOG_FS.includes('n = 0.5 + 1.75 * (raw - 0.5)'), '最凸的一撮照這條算'); assert.ok((EDGE.w[1] + EDGE.surge) * most <= 720 * 0.08, `滿之前含湧動，最深 ${((EDGE.w[1] + EDGE.surge) * most / 7.2).toFixed(1)}%（上限 8%）`);
});
test('打倒群怪：輕輕往內湧一口、0.6 秒退回新的位置；同時倒 10 隻、0.3 秒內陸續倒 10 隻都只湧一口；一直打也不連抖；第一次長出來不湧（R41-B-2）', () => {
  let r = edgeRun(); r.set(0.4); assert.ok(r.run(5000).every((c, k, a) => !k || c.w >= a[k - 1].w - 1e-9), '第一次長出來：只慢慢長，不湧'); r.set(0.4125); let list = r.run(3000); assert.equal(bumps(list), 1); const peak = list.reduce((a, c) => (c.w > a.w ? c : a)); assert.ok(peak.t - list[0].t < 300, '往內快'); assert.ok(Math.abs(list.find(c => c.t - list[0].t >= EDGE.surgeMs).w - list.at(-1).w) < 0.5, '0.6 秒退回'); assert.ok(list.at(-1).w > EDGE.w[0] + 0.4 * (EDGE.w[1] - EDGE.w[0]), '退到新的位置'); assert.ok(list.some(c => c.next === EDGE.fastMs) && list.filter(c => c.next === EDGE.fastMs).every(c => c.t - list[0].t < EDGE.surgeMs), '只有湧動那 0.6 秒更新得快');
  r.set(0.5375); assert.equal(bumps(r.run(3000)), 1, '一次倒 10 隻'); { let n = []; for (let k = 1; k <= 10; k++) { r.set(0.5375 + k / 80); n.push(...r.run(30, 10)); } n.push(...r.run(3000, 10)); assert.equal(bumps(n), 1, '0.3 秒內陸續倒 10 隻'); }
  r = edgeRun(); r.set(0.1); r.run(5000); const busy = []; for (let k = 0; k < 25; k++) { r.set(0.1 + k / 80); busy.push(...r.run(200)); } const n = busy.filter((c, k) => k && k < busy.length - 1 && c.w > busy[k - 1].w && c.w >= busy[k + 1].w).length; assert.ok(n >= 3 && n <= 5, `每秒倒 5 隻、連續 5 秒只湧 ${n} 口`);
});
test('滿了但怪不夠：停在最深處安靜呼吸（只往回、不超過最深處、每秒 ≤10 次）；收起不到 1 秒就沒有、之後完全不動；省電與減少動態＝靜止、不湧動（R41-B-3、5、7）', () => {
  const r = edgeRun(); r.set(0.99); r.run(5000); r.set(1); r.run(3000); const list = r.run(20000), top = Math.max(...list.map(c => c.w)), low = Math.min(...list.map(c => c.w)); assert.ok(top <= EDGE.w[1] + 0.01 && low >= EDGE.w[1] - EDGE.breath - 0.01 && top - low > 2, `${low}～${top}`); assert.ok(list.every(c => c.next === EDGE.slowMs)); r.set(0); const gone = r.run(1000).at(-1); assert.ok(gone.on < 0.01); assert.ok(r.run(1000).every(c => c.next === null && c.w < 0.1));
  const calm = edgeRun(); calm.set(0.5, true); assert.equal(calm.e.at(calm.now()).w, EDGE.w[0] + 0.5 * (EDGE.w[1] - EDGE.w[0]), '直接到位'); calm.set(0.6, true); assert.ok(calm.run(2000).every((c, _, a) => c.next === null && c.w === a[0].w)); calm.set(1, true); assert.ok(calm.run(5000).every((c, _, a) => c.next === null && c.w === a[0].w), '滿了也不呼吸');
});
test('接續開場：從累積的霧接著往中間靠，寬度與濃度都不跳、不重新淡入；休息與怪不夠時退回累積的位置（R41-B-4）；開場本身的節奏和定案的一樣', () => {
  const r = edgeRun(); r.set(1); r.run(9000); const t0 = r.now(), base = r.e.at(t0), c = createCreep(), plain = createCreep(); c.start(t0, false, base, r.e.goal()); plain.start(t0); let last = base; for (let ms = 0; ms <= 60000; ms += 16) { const q = c.at(t0 + ms); assert.ok(Math.abs(q.w - last.w) < 4 && Math.abs(q.on - last.on) < 0.05, `${ms}：${last.w}→${q.w}、${last.on}→${q.on}`); last = q; assert.ok(q.on >= base.on - 0.01, '沒有淡掉'); }
  for (let ms = CREEP.breathMs * 0.58; ms < CREEP.breathMs * 10; ms += 40) assert.deepEqual([c.at(t0 + ms).w, c.at(t0 + ms).breath], [plain.at(t0 + ms).w, plain.at(t0 + ms).breath], '第一口湧到底之後完全一樣'); const rest = c.at(t0 + CREEP.breathMs * 10 + CREEP.backMs + 3000); assert.deepEqual([rest.phase, rest.w, rest.on], ['rest', EDGE.w[1], EDGE.on[1]]); c.stop(t0 + 20000, r.e.goal()); const out = c.at(t0 + 20000 + CREEP.goneMs); assert.deepEqual([out.w, out.on], [EDGE.w[1], EDGE.on[1]]);
});
const stand = (W = 430, H = 932) => { // 假的網頁與繪圖環境：時鐘自己走，記下畫了幾次、改了幾次畫布尺寸
  const timers = new Map(); let id = 0, clock = 0; const tick = ms => { const end = clock + ms; for (let i = 0; i < 4000; i++) { const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; timers.delete(next[0]); clock = next[1].at; next[1].fn(); } clock = end; };
  const el = tag => { const e = { tag, children: [], get parentNode() { return e.parent; }, parent: null, dataset: {}, style: {}, className: '', textContent: '', setAttribute() {}, append(...c) { for (const x of c) { x.remove?.(); x.parent = e; e.children.push(x); } }, prepend(...c) { for (const x of c) { x.remove?.(); x.parent = e; e.children.unshift(x); } }, remove() { if (e.parent) e.parent.children = e.parent.children.filter(c => c !== e); e.parent = null; }, animate() {}, querySelector: q => all(e).find(c => c !== e && `.${c.className}` === q) ?? null }; return e; }, all = e => [e, ...e.children.flatMap(all)];
  const uni = { draws: 0 }, gl = new Proxy({}, { get: (_, k) => (k === 'getProgramParameter' ? () => true : k === 'getUniformLocation' ? (p, n) => n : k === 'uniform1f' ? (n, v) => { uni[n] = v; } : k === 'uniform2f' ? (n, x, y) => { uni[n] = [x, y]; } : k === 'drawArrays' ? () => { uni.draws++; } : typeof k === 'string' && k === k.toUpperCase() ? 1 : () => ({})) });
  const body = el('body'), beats = [], sizes = [], sized = e => { for (const k of ['width', 'height']) { let v = 300; Object.defineProperty(e, k, { get: () => v, set(n) { v = n; sizes.push([k, n]); } }); } return e; }, doc = { body, createElement: tag => (tag === 'canvas' ? sized(el(tag)) : el(tag)), defaultView: { setTimeout: (fn, ms) => { timers.set(++id, { fn, at: clock + ms }); return id; }, clearTimeout: k => timers.delete(k) } };
  const r = createReady({ doc, box: () => ({ left: 0, top: 0, w: W, h: H }), rnd: K.rng(3), now: () => clock, beat: k => beats.push(k), context: () => gl }), run = (ms, each) => { const end = clock + ms; while (clock < end) { tick(50); each?.(); if (r.live()) r.draw(clock); } };
  return { r, run, tick, all, body, beats, sizes, uni, timers, clock: () => clock, image: () => ({ width: 256, height: 256, closed: 0, close() { this.closed++; } }) };
};
test('累積霧畫在自己的小畫布、用自己的節拍：備料好、霧圖到了才畫；長好就不畫；湧動才快；收起＝不畫也不排時間；像素有上限（R41-B-5～7）', () => {
  const { r, run, uni, sizes, timers, image, clock } = stand(); r.set({ level: 0.3, full: false, crowd: false }, clock()); run(500); assert.equal(uni.draws, 0, '還沒備好'); r.open(); r.compile(); r.link(); run(500); assert.equal(uni.draws, 0, '霧圖還沒到：不畫，免得換圖時跳色'); const img = image(); r.sky(img, { ...NEBULAE[8], crop: EDGE.crop, lod: EDGE.lod }); r.stars(); run(5000); assert.equal(img.closed, 1, '傳完就還'); const grown = uni.draws; assert.ok(grown > 10 && grown <= 50, `長出來 5 秒畫 ${grown} 次（每秒 ≤10）`); assert.deepEqual(uni.uFit, [EDGE.crop, EDGE.lod]);
  for (const [W, H] of [[393, 852], [1920, 1080]]) { const q = stand(W, H); q.r.set({ level: 0.3 }, 0); q.r.open(); const px = q.sizes[0][1] * q.sizes[1][1]; assert.ok((px * 4 * 3 + 256 * 256 * 4 * 4 / 3) / 1048576 < 1.6, `${W}×${H}：霧的畫布（算三張緩衝）＋小張霧圖不到 1.6 MB（預算 2）`); } assert.equal(sizes.length, 2); const still = uni.uT; run(20000); assert.deepEqual([uni.draws, timers.size, r.state().busy], [grown, 0, false], '沒有變化：不畫、不排時間'); r.set({ level: 0.3125 }, clock()); run(50); assert.ok(uni.uT - still < 0.2, `停了 20 秒再畫，霧的紋路接著走、不跳：${still}→${uni.uT}`); run(EDGE.surgeMs - 50); const surge = uni.draws - grown; assert.ok(surge >= 8 && surge <= 20, `湧動 0.6 秒畫 ${surge} 次`); run(5000);
  const n = uni.draws; for (let k = 0; k < 20; k++) r.set({ level: 0.3125, crowd: k % 2 === 0 }, clock()); run(3000); assert.equal(uni.draws, n, '狀態沒變就不重畫'); r.set({ hidden: true }, clock()); run(1000); assert.equal(r.state().fog, false); const h = uni.draws; run(10000); assert.deepEqual([uni.draws, timers.size], [h, 0], '收起：0 工作量'); r.set({ hidden: false }, clock()); run(4000); assert.equal(r.state().fog, true, '好了自己長回來'); assert.equal(sizes.length, 2, '累積、湧動、收起都不改畫布尺寸');
});
test('就緒開場：滿了但怪不夠＝只有邊緣的霧、沒有鼓、不能出招；怪夠多從那裡接著靠攏；每口一聲低鼓；第 4 口才示範；碰了收起示範；放開從第 1 口；收起與出招收乾淨；全程不寫字、不擋點擊（R32、R33、R41-B-3、4）', () => {
  const { r, run, tick, all, body, beats, sizes, uni, image, clock } = stand(), hints = () => all(body).filter(e => e.className === 'odin-strike-hint').length; let hinted = 0, had = 0; const watch = () => { const h = hints(); if (h && !had) hinted++; had = h; }; r.open(); r.compile(); r.link(); r.sky(image(), NEBULAE[8]);
  r.set({ level: 1, full: true, crowd: false }, clock()); run(12000, watch); assert.deepEqual([beats.length, r.live(), r.visible(), r.state().fog, r.state().mode], [0, false, false, true, 'off'], '怪不夠多：霧停在邊緣，沒有鼓、不靠攏、不能出招'); assert.ok(uni.uW <= EDGE.w[1] + 0.01); r.open(true); assert.equal(r.state().px, 323 * 699, '七成起換成開場的大小'); r.set({ full: false, crowd: true }, clock()); run(500); assert.equal(r.live(), false, '開場的東西還沒備好：不開始'); r.set({ full: true, crowd: false }, clock()); sizes.length = 0; const edge = uni.uW, drift = uni.uT;
  r.set({ crowd: true }, clock()); run(50); assert.ok(Math.abs(uni.uW - edge) < 1.5 && uni.uOn > 0.9 && Math.abs(uni.uT - drift) < 0.3, '從邊緣接著長：寬度、濃度、霧的紋路都不跳'); assert.equal(r.visible(), true); run(CREEP.breathMs * 3 - 50, watch); assert.deepEqual([beats.join(), hinted], ['0,1,2', 0], '前三口不示範'); run(CREEP.breathMs * 2, watch); assert.deepEqual([beats.join(), hinted], ['0,1,2,3,4', 2]); for (let i = 0; i < 400 && !hints(); i++) run(50, watch); assert.equal(hints(), 1); const heard = beats.length; beats.length = Math.min(heard, 5); r.touch(clock()); assert.equal(hints(), 0, '一碰就收起示範'); run(5000); assert.equal(beats.length, 5, '碰著就不響'); assert.ok(uni.uW <= CREEP.edge + 0.01);
  r.rest(clock()); run(CREEP.breathMs); assert.equal(beats.at(-1), 0, '放開＝從第 1 口'); r.set({ crowd: false }, clock()); let thin = 1; run(CREEP.goneMs + 100, () => { thin = Math.min(thin, r.state().on); }); assert.deepEqual([r.live(), r.state().fog], [false, true], '怪不夠了：退回邊緣'); assert.ok(thin > EDGE.on[1] - 0.02, `退的途中沒有淡掉：${thin}`); assert.ok(Math.abs(uni.uW - EDGE.w[1]) < EDGE.breath); r.set({ hidden: true }, clock()); run(1000); const n = uni.draws; run(3000); assert.equal(uni.draws, n, '收起'); assert.equal(r.state().fog, false, '看不見'); r.set({ hidden: false, crowd: true }, clock()); run(2000); assert.equal(beats.at(-1), 0); for (const e of all(body)) { assert.equal(e.textContent, ''); if (e !== body && e.style.cssText) assert.match(e.style.cssText, /pointer-events:none/); }
  r.set({ crowd: false }, clock()); run(1000); r.set({ crowd: true }, clock()); run(CREEP.breathMs * 10 + CREEP.backMs + 1500); assert.deepEqual([r.live(), r.visible(), r.state().fog], [true, false, true], '休息那 10 秒：霧停在邊緣，單指照舊轉鏡頭'); assert.ok(Math.abs(uni.uW - EDGE.w[1]) < 0.01);
  r.leave(); tick(400); assert.deepEqual([body.children.length, r.state().fog], [0, false], '出招後收乾淨'); assert.deepEqual(sizes, [], '霧出現、休息、收起、碰到、出招都不改畫布尺寸：WebGL 畫布改一次寬高，瀏覽器就停下來等顯示卡（R40-6）'); r.free(); assert.equal(r.state().px, 1, '用完放掉：不佔記憶體'); r.set({ level: 0.4, crowd: false }, clock()); r.open(); assert.ok(r.state().px <= EDGE.px * 1.01, '下一輪從小張開始');
  assert.ok(BREATH_DRUM.gain.every((g, i) => !i || g > BREATH_DRUM.gain[i - 1]) && BREATH_DRUM.gain.at(-1) < 0.6, '一次比一次重'); assert.deepEqual(HEART_DRUM.gain.map(Boolean), [false, false, false, true, true], '第 4、5 口像心跳');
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
  assert.deepEqual(Object.fromEntries(Object.entries(STRIKE_SOUNDS).map(([k, v]) => [k, [v.file, v.rate, v.from]])), { draw: ['attack_twohand_sword.wav', 0.9, 0], cut: ['attack_twohand_sword.wav', 0.62, 0.08], shatter: ['_frozen_explosion.wav', 0.7, 0], second: ['_frozen_explosion.wav', 0.62, 0], join: ['effect/wizard_icewall.wav', 1.6, 0], seal: ['ice_titan_die.wav', 1, 0.88], total: ['effect/mon_\xbe\xc6\xbc\xf6\xb6\xf3 \xc6\xd0\xc8\xb2\xb1\xc7.wav', 1, 0] });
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
test('鼓在手機喇叭上聽得到：每一種都疊了中頻的那層、沒有把它濾掉；全是 RO 原音；鼓的本體不變、還是悶的（R42-2、R22）', () => {
  for (const kit of [DRUM, DIGIT_DRUM, BIG_DRUM, BREATH_DRUM, HEART_DRUM]) { assert.equal(kit.layers[0].file, 'golem_attack2.wav', '同一顆鼓'); assert.ok(kit.layers.some(l => l.file === 'nightmare_step2.wav' && l.gain >= kit.layers[0].gain), '中頻那層不能比本體小聲'); assert.ok(kit.low >= 1500 && kit.low <= 2800, '300～1500 Hz 要留著、再高就不悶了'); for (const l of kit.layers) assert.ok(l.take * 1000 / l.rate <= 600, '短'); }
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
test('同一支原始檔只載一次；備完就放掉原始檔；用完放掉後再備會重新載（R43-A）', async () => {
  const e = ears(); await e.a.preload(); const files = [...Object.values(STRIKE_SOUNDS).map(v => v.file), HIT.crit, '_hit_sword.wav', ...[DRUM, DIGIT_DRUM, BIG_DRUM, BREATH_DRUM, HEART_DRUM].flatMap(k => k.layers.map(l => l.file))]; assert.deepEqual([...e.loaded].sort(), [...new Set(files)].sort()); const n = e.loaded.length;
  assert.equal(await e.a.play('cut', 1400), true); assert.equal(e.loaded.length, n, '出招時不用再載'); e.a.unload(); await e.a.preload(); assert.equal(e.loaded.length, 2 * n);
});
test('真機紀錄：每一聲叫了幾次、響了幾次、最晚幾毫秒、輸出多大聲、為什麼沒響；沒真的劈下去就不記；字元都在日記收得下的範圍（R42-3）', async () => {
  const { normalizeHuntDiag } = await import('../ops/ro-stack/dashboard/odin-hunt-diary.mjs'), e = ears({ wave: 0.31 }), { a } = e; await a.preload();
  await a.play('draw'); assert.equal(a.end(), '', '太短取消：不記'); await a.play('draw'); await a.play('still'); for (let i = 0; i < 6; i++) await a.drum(i); e.fire(); await a.play('cut', 1400); e.fire(); e.ctx.state = 'interrupted'; await a.play('shatter', 900); e.ctx.state = 'running'; e.vol = 0; await a.play('second', 900); e.vol = 0.8; await a.play('seal', 1600); for (let i = 0; i < 7; i++) await a.hit(false, 0); const text = a.end();
  assert.equal(text, 'draw:1/1~0.31 drum:6/6~0.31 cut:1/1~0.31 shatter:0/1-interruptedx1 second:0/1-mutex1 seal:1/1 hit:4/7-fullx3'); assert.equal(a.end(), '', '交出去就重新記'); const row = { kind: 'strike', t: 5, snd: text }; assert.deepEqual(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 9, unclean: false, rows: [row] }).rows, [row]);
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
