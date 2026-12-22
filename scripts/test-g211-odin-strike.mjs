// G8L-211 奧丁之擊＋金色波利：純邏輯（刀線、撕裂、碎片、時間軸、星雲取景、手勢分流、盧恩、色盤、機率）。期望的出處＝g211-odin-strike prompt.txt R1～R5 的條文，寫在每一項。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as K from '../ops/ro-stack/dashboard/odin-strike.mjs';
import * as GLSL from '../ops/ro-stack/dashboard/odin-strike-glsl.mjs';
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
test('數字從起筆那頭滾到另一頭，間隔 15～25 ms（原分鏡 5、R2-1）', () => {
  const mobs = Array.from({ length: 24 }, (_, i) => ({ id: i, x: 215 + (i % 3) * 20 - 20, y: 40 + i * 36 })), down = K.strikeTargets(mobs, K.fitSlash(stroke(215, 466, 90, 300), 430, 932)), up = K.strikeTargets(mobs, K.fitSlash(stroke(215, 466, 270, 300), 430, 932));
  assert.equal(down.length, 24); assert.equal(down[0].id, 0); assert.equal(up[0].id, 23); assert.deepEqual(down.map(m => m.delay), [...down.map(m => m.delay)].sort((a, b) => a - b));
  for (const n of [2, 12, 24, 60]) { const list = K.strikeTargets(Array.from({ length: n }, (_, i) => ({ id: i, x: 215, y: 20 + i * 14 })), K.fitSlash(stroke(215, 466, 90, 300), 430, 932)); const ticks = [...new Set(list.map(m => m.delay))]; for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] - ticks[i - 1] >= 14 && ticks[i] - ticks[i - 1] <= 26, `${n} 隻：${ticks}`); }
  assert.equal(K.strikeTargets([{ id: 1, x: 20, y: 466 }], K.fitSlash(stroke(400, 466, 90, 300), 430, 932)).length, 0, '離刀很遠的不算');
});
const TEMPOS = Object.entries(K.TEMPO);
test('秒數表：標準照 R11、全長約 8／10／4 秒、放手到世界恢復 5～6 秒', () => {
  assert.deepEqual({ ...K.TEMPO.std }, { still: 800, cut: 1400, shatter: 2400, join: 700, roll: 900, heal: 2000 }); for (const [k, sec] of [['std', 8], ['slow', 10], ['short', 4]]) assert.ok(Math.abs(K.totalOf(K.TEMPO[k]) / 1000 - sec) <= 0.25, k); assert.ok(K.sealAt(K.TEMPO.std) >= 5000 && K.sealAt(K.TEMPO.std) <= 6000);
});
test('時間軸：靜→斷→碎→倒吸都定格，合上才放開世界；動作連續、沒有跳格', () => {
  for (const [name, T] of TEMPOS) {
    const at = ms => K.strikeFrame(ms, T), S = K.sealAt(T); assert.deepEqual([10, T.still + 10, T.still + T.cut + 10, S - 10, S + 10, S + T.roll + 10, K.totalOf(T) + 1].map(ms => at(ms).beat), ['still', 'cut', 'shatter', 'join', 'roll', 'heal', 'done']);
    for (let ms = 0; ms < S; ms += 5) assert.equal(at(ms).frozen, true); assert.equal(at(S).frozen, false); const end = at(S - 0.5); assert.ok(end.open < 0.05 && Math.abs(end.back) < 0.05 && end.spray < 0.05, `${name} 合上時碎片都要收回`);
    assert.ok(at(T.still - 1).negR > 1000 && at(T.still + T.cut).negR < 90, '負片從整片退到刀口兩側');
    for (let ms = 0, last = at(0); ms < K.totalOf(T); ms += 4) { const f = at(ms); if (f.beat === last.beat) for (const k of ['open', 'peel', 'back', 'spray', 'slide', 'zoom', 'roll', 'yaw', 'spread']) assert.ok(Math.abs(f[k] - last[k]) < 0.13, `${name} ${ms} ms ${k} 跳了 ${f[k] - last[k]}`); last = f; }
  }
});
test('放慢後不能像卡住（R11）：定格的每 100 ms 都有東西在動；倒吸先往外頓一下、再越來越快（R10-5）', () => {
  for (const [name, T] of TEMPOS) { for (let ms = 100; ms < K.sealAt(T) - 100; ms += 50) { const a = K.strikeFrame(ms, T), b = K.strikeFrame(ms + 100, T), d = ['open', 'peel', 'back', 'spray', 'slide', 'zoom', 'z', 'roll', 'yaw', 'lineW'].reduce((s, k) => s + Math.abs(a[k] - b[k]), 0); assert.ok(d > 0.0015, `${name} ${ms} ms 停住了 ${d}`); }
    const j = q => K.strikeFrame(K.sealAt(T) - T.join * (1 - q), T).back; assert.ok(j(0.12) > 1.02); const v = [0.4, 0.6, 0.8, 0.95].map(q => j(q - 0.04) - j(q)); assert.ok(v.every((x, i) => !i || x > v[i - 1]), `倒吸要越來越快 ${v}`); }
});
test('斷：先爆後慢——前 150 ms 就張開一半，之後慢動作繼續滑開（R10-3）；負片退得比張開慢', () => {
  for (const [, T] of TEMPOS) { const o = ms => K.strikeFrame(T.still + ms, T).open; assert.ok(o(150) > 0.5 && o(150) < 0.75 && o(T.cut) > o(150) + 0.2); }
});
test('數字在盧恩亮之前滾完（R4-5「兩者不疊」），怪再多也一樣；合上後先僵直 0.1 秒（R10-6）', () => {
  const L = K.fitSlash(stroke(215, 466, 90, 300), 430, 932); for (const [, T] of TEMPOS) for (const n of [3, 20, 60]) { const list = K.strikeTargets(Array.from({ length: n }, (_, i) => ({ id: i, x: 215, y: 20 + i * 14 })), L, T.roll); assert.ok(list[0].delay === 100 && list.at(-1).delay <= T.roll - 190, `${list.at(-1).delay}`); }
});
test('碎：由起筆往收筆依序剝落，大塊先小塊後；2～3 塊衝過鏡頭（R10-4）', () => {
  let bigRush = 0; for (const deg of [20, 50, 135, 250, 300]) { const L = K.fitSlash(stroke(215, 466, deg, 300), 430, 932, K.rng(deg)), { big } = K.strikeMesh(L, K.rng(deg + 1), { hero: [215, 480], area: K.DENSITY.B.area }), rows = new Map(); for (let i = 0; i < big.length; i += 19) rows.set(`${big[i + 2]},${big[i + 3]}`, { u: K.onLine(L, big[i + 2], big[i + 3]).u, at: big[i + 17], dur: big[i + 18], z: big[i + 9] });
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
test('碎片：拼起來剛好是整個畫面；越靠近刀口越細；B 的塊數約一半、晶屑約三分之一（R4-3、R5-2）', () => {
  let shards = [0, 0], chips = [0, 0];
  for (const [W, H] of SCREENS) for (const deg of [0, 45, 90, 200, 305]) {
    const L = K.fitSlash(stroke(W / 2, H / 2, deg, 300), W, H, K.rng(deg)), polys = K.shardPolys(L, K.rng(deg + 1), 1), total = polys.reduce((s, p) => s + K.areaOf(p), 0); assert.ok(Math.abs(total / ((W + 80) * (H + 80)) - 1) < 0.01, `面積 ${total}`);
    const near = [], far = []; for (const p of polys) { const c = [0, 1].map(k => p.reduce((s, q) => s + q[k], 0) / p.length), v = Math.abs(K.onLine(L, ...c).d); if (v < 60) near.push(K.areaOf(p)); else if (v > 150) far.push(K.areaOf(p)); } if (far.length > 1) { const avg = a => a.reduce((x, y) => x + y, 0) / a.length; assert.ok(avg(far) > 2.5 * avg(near), `${deg}°`); }
    ['A', 'B'].forEach((k, i) => { const D = K.DENSITY[k], m = K.strikeMesh(L, K.rng(deg + 2), { area: D.area, chips: D.chips, hero: [W / 2, H / 2] }); shards[i] += m.shards; chips[i] += m.chips; assert.equal(m.big.length % 19, 0); assert.ok(m.split > 0 && m.split * 19 <= m.big.length); assert.ok([...m.big, ...m.small].every(Number.isFinite)); });
  }
  assert.ok(shards[1] / shards[0] > 0.33 && shards[1] / shards[0] < 0.6, `塊數比 ${shards}`); assert.ok(Math.abs(chips[1] / chips[0] - 1 / 3) < 0.06, `晶屑比 ${chips}`);
});
test('碎片與晶屑：主角周圍留乾淨（R5-2）', () => {
  const L = K.fitSlash(stroke(215, 466, 45, 300), 430, 932, K.rng(1)), hero = [215, 480], { small } = K.strikeMesh(L, K.rng(9), { chips: 120, hero }); for (let i = 0; i < small.length; i += 19) assert.ok(Math.hypot(small[i + 2] - hero[0], small[i + 3] - hero[1]) >= 39);
});
test('星雲取景：刀口後面有亮部、畫面至少四成深黑；不重複最近 2 次；同種子同取景（R5-1）', () => {
  const n = 72, m = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 36, y - 36) / 36; m[y * n + x] = r > 0.98 ? 0 : 0.12 + 0.45 * Math.max(0, Math.sin(x * 0.17 + 1) * Math.sin(y * 0.13)); }
  const seen = new Set(); let ok = 0; for (let s = 0; s < 40; s++) { const L = K.fitSlash(stroke(215, 466, s * 9, 300), 430, 932, K.rng(s)), f = K.frameNebula({ size: n, m }, L, K.rng(s)); if (f.ok) { ok++; assert.ok(f.dark >= 0.4 && f.lit >= 0.17); } seen.add(f.M.map(v => v.toFixed(5)).join()); assert.deepEqual(f, K.frameNebula({ size: n, m }, L, K.rng(s))); const R = Math.hypot(430, 932) / 2 * Math.hypot(f.M[0], f.M[1]) + Math.hypot(...f.o); assert.ok(R <= 0.4701, '取景不能超出圓形的圖'); }
  assert.ok(ok >= 36, `合格 ${ok}/40`); assert.equal(seen.size, 40);
  const list = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => ({ name })), recent = [], rnd = K.rng(5); for (let i = 0; i < 300; i++) { const p = K.pickNebula(list, recent, rnd).name; assert.ok(!recent.slice(-2).includes(p)); recent.push(p); } assert.equal(new Set(recent).size, 6);
});
// 手指的速度曲線：最小急動（minimum-jerk，Flash & Hogan 1985）s(τ)=10τ³−15τ⁴+6τ⁵；螢幕 60 Hz、120 Hz 回報
const reach = (px, ms, hz = 60) => { const n = Math.max(2, Math.round(ms / 1000 * hz)); return Array.from({ length: n + 1 }, (_, i) => { const k = i / n; return [px * (10 * k ** 3 - 15 * k ** 4 + 6 * k ** 5), ms * k]; }); };
const play = pts => { const g = K.slashGate(); let s = g.down(100, 500, 0); for (const [d, t] of pts.slice(1)) s = g.move(100 + d * 0.8, 500 - d * 0.6, t); return [s, g.up(pts.at(-1)[1])]; };
test('手勢：快速劃過＝斬；慢拖（轉鏡頭、擦玻璃、寫字）、按住再拖、點一下都不是（原技術要求「三者不得互相誤觸」）', () => {
  for (const hz of [60, 120]) { for (const [px, ms] of [[150, 90], [200, 130], [260, 150], [320, 200], [400, 230]]) assert.equal(play(reach(px, ms, hz))[1], 'strike', `${px}px/${ms}ms@${hz}`); for (const [px, ms] of [[60, 200], [120, 420], [200, 600], [300, 800], [300, 1500], [500, 1300]]) assert.equal(play(reach(px, ms, hz))[1], 'pass', `慢拖 ${px}px/${ms}ms@${hz}`); }
  const held = K.slashGate(); held.down(0, 0, 0); held.move(1, 0, 60); assert.equal(held.move(2, 0, 200), 'pass'); assert.equal(held.move(200, 0, 260), 'pass'); const tap = K.slashGate(); tap.down(0, 0, 0); assert.equal(tap.up(80), 'pass');
  const g = K.slashGate(); g.down(0, 0, 0); assert.equal(g.move(50, 0, 20), 'slash'); assert.equal(g.up(30), 'fizzle', '太短＝不算、不耗神力'); const stop = K.slashGate(); stop.down(0, 0, 0); stop.move(60, 0, 20); let s; for (let t = 40; t < 400; t += 16) s = stop.move(62, 0, t); assert.equal(s, 'fizzle', '劃到一半停住');
});
test('盧恩：只在癒合出現、沿斷痕一個個亮、往上飄、越飄越小越淡；24 個字形同奧丁之眼（R4-5）', async () => {
  const L = K.fitSlash(stroke(215, 466, 200, 300), 430, 932, K.rng(2)), plan = K.runePlan(L, K.rng(3)), text = plan.filter(r => r.g < 24), main = text.slice(0, 12); for (const r of text) { const T = K.TEMPO.std, at = K.sealAt(T) + T.roll; assert.ok(r.at >= at); assert.equal(K.runeAt(r, L, at - 1), null); assert.equal(K.runeAt(r, L, K.totalOf(T) + 1), null); }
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
