// G8L-211 河、湖、池塘、護城河（odin-fresh*.mjs；使用者 12/26：「原廠的水都很醜，這不能改嗎」「海跟河、湖、池塘還是不太一樣」）。
// 用一條自己做的彎河、一座湖驗：水往哪流、花紋接不接得起來、哪裡是岸、水底誰畫。畫面長相由樣片與離線試驗台看（FRESHWATER-REF.md）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { BANK, FRESH_N, bankCode, bedCode, freshCode, glowCode, landCode } from '../ops/ro-stack/dashboard/odin-fresh-glsl.mjs';
import { CORNERS, FRESH_STRIDE, MINE, freshMesh, layersOf, solve } from '../ops/ro-stack/dashboard/odin-fresh-mesh.mjs';
import { FRESH, KINDS, ROOMS, createFresh, freshAt, freshMaps } from '../ops/ro-stack/dashboard/odin-fresh.mjs';
import { cutPosted } from '../ops/ro-stack/dashboard/odin-map-chunks.mjs';
import { AT, COUNT } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import { SEAS, seaChoice, seaMaps, waterChoice } from '../ops/ro-stack/dashboard/odin-sea.mjs';

const near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why ?? ''} ${a} vs ${b}`), store = (v = null) => ({ v, getItem() { return this.v; }, setItem(_, x) { this.v = x; } });
const CORNER = [[0, 0], [1, 0], [1, 1], [1, 1], [0, 1], [0, 0]];
// N×N 片（一片 2 格），往下為正：陸地在 -2、水面 0、水底照 floor(x, z)（角的位置，單位片；回傳 null＝這一片沒有水）
function mapOf(N, floor) {
  const mesh = [], water = [], index = [];
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const wet = floor(x + 0.5, z + 0.5) !== null; for (const [a, b] of CORNER) { const y = floor(x + a, z + b) ?? -2; mesh.push(2 * (x + a), y, 2 * (z + b), 0, -1, 0, a * 0.25, b * 0.25, 0, 0, 0, 0); if (wet) water.push(2 * (x + a), 0, 2 * (z + b), 0, 0); }
    for (let i = 0; i < 6; i++) index.push(index.length);
  }
  return () => ({ width: N, height: N, mesh: new Float32Array(mesh), index: new Uint32Array(index), waterMesh: new Float32Array(water), waterVertCount: water.length / 5, textures: Array(16).fill(''), lightmap: null });
}
// 四分之一圓的彎河：從下邊流進來、轉個彎從左邊出去（中線半徑 20 片、寬 6 片），或直接是一座湖
const BEND = mapOf(40, (x, z) => { const r = Math.hypot(x, z); return Math.abs(r - 24) < 4 ? 1.5 : null; }), LAKE = mapOf(40, (x, z) => (Math.hypot(x - 20, z - 20) < 12 ? 3 : null));
function read(d) { // 每個點拆開
  const n = d.fresh.length * 2 / FRESH_STRIDE, B = new Int8Array(d.fresh.buffer), Y = new Float32Array(d.fresh.buffer), out = [];
  for (let v = 0; v < n; v++) { const w = v * FRESH_STRIDE / 2, b = v * FRESH_STRIDE + 12, k = Math.floor(d.fresh[w] / MINE), c = Math.floor((d.fresh[w] - k * MINE) / CORNERS); out.push({ x: d.fresh[w] - k * MINE - c * CORNERS, z: d.fresh[w + 1], c, who: k, deep: Y[w / 2 + 1], s: d.fresh[w + 4] / 16, n: d.fresh[w + 5] / 16, dx: B[b] / 127, dz: B[b + 1] / 127, fast: B[b + 2] / 64, shore: B[b + 3] / 4 }); } return out;
}

test('開關：預設開；?water=old 退回原廠水並記住、?water=new 再打開；和海的開關互不影響（海面照舊預設關）', () => {
  const s = store(); assert.equal(waterChoice('', s), 'new'); assert.equal(waterChoice('?sea=old', s), 'new'); assert.equal(waterChoice('?water=old', s), 'old'); assert.equal(waterChoice('', s), 'old', '記住'); assert.equal(waterChoice('?water=typo', s), 'old'); assert.equal(waterChoice('?water=new', s), 'new'); assert.equal(waterChoice('', s), 'new'); assert.equal(waterChoice('?water=old', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), 'old', '不給存：照網址'); assert.equal(seaChoice('', store()), 'old');
  assert.deepEqual(Object.keys(seaMaps(true, false)), Object.keys(SEAS)); assert.deepEqual(Object.keys(seaMaps(false, true)), Object.keys(FRESH)); assert.ok(Object.keys(FRESH).every(name => !Object.hasOwn(SEAS, name)), '一張圖不會同時是海又是河');
});
test('四類各有自己的一套；名單外的圖不碰；沒有一類有海浪或白沫', () => {
  for (const [name, kind] of Object.entries(FRESH)) { const at = freshAt(name); assert.equal(at.kind, kind); assert.ok(at.look === KINDS[kind] || at.look === ROOMS[kind], name); assert.equal(at.surf, 0); assert.deepEqual(Object.keys(freshMaps()[name].fresh), ['flow', 'wind', 'shelf', 'clear']); }
  assert.equal(freshAt('alberta'), null); assert.equal(freshAt('mag_dun01'), null); assert.deepEqual(Object.values(KINDS).map(k => k.flow), [true, false, false, false], '只有河會流'); assert.ok(KINDS.river.rough[1] > KINDS.lake.rough[1] && KINDS.lake.rough[1] > KINDS.canal.rough[1] && KINDS.canal.rough[1] > KINDS.pond.rough[1], '河最碎、池塘最像鏡子'); for (const k of Object.values(KINDS)) assert.ok(k.rough[1] + k.gale < 0.12, '再大的風也不會變成海浪');
});

test('彎河：花紋的座標順著彎走，一路往下游、不倒退、不斷開；流得不會忽大忽小；彎道裡面每一點都知道往哪流', () => {
  const P = read(freshMesh(BEND(), { flow: true, clear: 100 })), at = new Map(), turn = p => (Math.atan2(p.z, p.x)); assert.ok(P.length > 1000);
  for (const p of P) { const k = `${p.x},${p.z}`, q = at.get(k); if (q) { near(q.s, p.s, 0.13, '同一個角：s 接得起來'); near(q.n, p.n, 0.13, 'n 接得起來'); } else at.set(k, p); }
  const mid = [...at.values()].filter(p => Math.abs(Math.hypot(p.x, p.z) - 48) < 1.2 && turn(p) > 0.25 && turn(p) < 1.3).sort((a, b) => a.s - b.s), way = Math.sign(turn(mid.at(-1)) - turn(mid[0])); for (let i = 4; i < mid.length; i++) assert.ok((turn(mid[i]) - turn(mid[i - 4])) * way > 0, '往下游只有一個方向');
  const stretch = (mid.at(-1).s - mid[0].s) / (48 * Math.abs(turn(mid.at(-1)) - turn(mid[0]))); assert.ok(stretch > 0.75 && stretch < 1.35, `走一格大約推一格：${stretch}`);
  for (const p of at.values()) { near(Math.hypot(p.dx, p.dz), 1, 0.02); const a = turn(p); if (a > 0.25 && a < 1.3) assert.ok((-Math.sin(a) * p.dx + Math.cos(a) * p.dz) * way > 0.8, '順著河道，不會撞岸'); assert.ok(p.fast > 0.3 && p.fast < 1.99); }
  const inner = mid[mid.length >> 1], outer = [...at.values()].filter(p => Math.abs(turn(p) - turn(inner)) < 0.05 && Math.hypot(p.x, p.z) > 53)[0]; assert.ok(Math.abs(outer.n - inner.n) > 3, 'n＝離左右岸多遠');
});
test('河道座標整塊水一起解：有破洞、有的地方連得很弱，照樣每一片都對；河再長也只要幾十趟', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [W, H] of [[30, 30], [6, 400]]) {
    const has = Array.from({ length: W * H }, (_, c) => c === 0 || rnd() > 0.1), list = [0], at = new Map([[0, 0]]), side = c => [c % W < W - 1 ? c + 1 : -1, c % W ? c - 1 : -1, c + W < W * H ? c + W : -1, c - W].map(j => (j >= 0 && has[j] ? j : -1)); for (let a = 0; a < list.length; a++) for (const j of side(list[a])) if (j >= 0 && !at.has(j)) { at.set(j, list.length); list.push(j); }
    const n = list.length, link = Int32Array.from(list.flatMap(side), j => (j < 0 ? -1 : at.get(j))), pull = new Float64Array(n * 4), t = new Float64Array(n * 4), u = new Float64Array(n), fixed = new Uint8Array(n); fixed[0] = 1; assert.ok(n > W * H * 0.8);
    for (let c = 0; c < n; c++) for (const k of [0, 2]) { const j = link[c * 4 + k]; if (j < 0) continue; pull[c * 4 + k] = pull[j * 4 + k + 1] = rnd() < 0.2 ? 0.02 : 1; t[c * 4 + k] = rnd() * 2 - 1; t[j * 4 + k + 1] = -t[c * 4 + k]; }
    const times = solve(layersOf(list, W, link, pull, fixed), u, link, pull, t, 1e-4); assert.ok(times < 45, `${W}×${H}：${times} 趟`); assert.equal(u[0], 0, '定死的那一片不動');
    for (let c = 1; c < n; c++) { let sum = 0, own = 0; for (let q = c * 4; q < c * 4 + 4; q++) if (link[q] >= 0) { sum += pull[q] * (u[link[q]] - t[q] - u[c]); own += pull[q]; } near(sum / own, 0, 1e-3, `${W}×${H} 第 ${c} 片`); }
  }
});
test('湖沒有水流：花紋順著風；水深、離岸多遠都對；頂點和原廠水面一個對一個', () => {
  const d = LAKE(), wind = [0.8, 0.6], cut = freshMesh(d, { wind, clear: 100 }), P = read(cut); assert.equal(P.length, d.waterVertCount); assert.equal(FRESH_STRIDE * P.length, cut.fresh.byteLength); assert.deepEqual(cut.drift, wind); near(cut.level, 0, 0); assert.equal(cut.deepest, 3);
  P.forEach((p, i) => { assert.equal(p.x, d.waterMesh[i * 5]); assert.equal(p.z, d.waterMesh[i * 5 + 2]); near(p.s, p.x * 0.8 + p.z * 0.6, 0.04); near(p.n, p.z * 0.8 - p.x * 0.6, 0.04); assert.equal(p.fast, 0); assert.ok(p.deep === 3 || p.deep === -2); });
  const mid = P.find(p => p.x === 40 && p.z === 40), rim = P.filter(p => p.deep < 0); near(mid.shore, 22, 3); assert.ok(rim.length && rim.every(p => p.shore === 0), '岸上的角：離岸 0 格');
});
test('水底誰畫：整片都在水下的換我們畫（原廠不送），岸邊跨著水線的照原廠；接著原廠地面的角不晃動；深到看不見底的都不畫；每一片地面都還在', () => {
  const d = LAKE(), P = read(freshMesh(d, { clear: 100 })), who = [0, 1, 2, 3].map(k => P.filter(p => p.who === k).length); assert.ok(who[0] > 0 && who[1] > 0 && who[2] > who[1] && who[3] === 0, who.join());
  for (let i = 0; i < P.length; i += 6) { const q = P.slice(i, i + 6), under = q.every(p => p.deep > 0.05); assert.ok(q.every(p => (p.who > 0) === under), '一片只有一個人畫'); }
  const dark = read(freshMesh(LAKE(), { shelf: [1, 9], clear: 4 })); assert.ok(dark.some(p => p.who === 3), '湖中間看不見底'); assert.ok(dark.filter(p => p.shore < 1).every(p => p.who !== 3), '岸邊看得到');
  const { surf, boat, depthK } = freshMaps().g8l_hub, msg = { type: 'MAP_GROUND', data: LAKE() }; cutPosted(msg, { depthK, surf, boat, fresh: { flow: false, wind: [1, 0], shelf: [0, 0], clear: 100 } }); const c = msg.data.chunks, w = msg.data.waterChunks, runs = c.box.length / 6; let sent = 0, kept = 0;
  for (let r = 0; r < runs; r++) { kept += c.sea[r * 3 + 2] - c.runs[r * 2]; sent += c.runs[r * 2 + 2] - c.sea[r * 3 + 2]; } assert.equal(kept + sent, d.index.length, '沒有少一片'); assert.equal(sent, P.filter(p => p.who > 0).length, '換我們畫的，原廠那邊剛好少送這幾片'); assert.ok(w.fresh && w.hide === undefined, '用完就丟');
});

// ---- 岸邊倒影表：什麼時候重畫、沒重畫時挪到哪裡查 ----
function pond(kind = 'canal') {
  const sent = {}, drawn = [], gl = new Proxy({}, { get: (_, k) => (k === 'uniform4fv' ? (at, v) => { sent[at] = Float32Array.from(v); } : () => null) }), U = new Float32Array(COUNT * 4);
  const pool = createFresh({ gl, glState: { on: {} }, land() {}, aside: (fb, _size, _keep, draw) => { drawn.push(fb); draw(); } }), m = { at: { look: KINDS[kind], level: 0 }, now: 1e5, steep: 0.2, half: 0.5, yaw: 0, tone: [0.5, 0.5, 0.5], wind: 0, rain: 0, seas: { bank: { p: {}, u: { uB: 'uB' } }, land: { p: {}, u: {} } } };
  m.still = pool.keep(m, { fresh: new Int16Array(FRESH_STRIDE / 2), size: [200, 200], drift: [1, 0], turn: 0, level: 0 }); Object.assign(m.still, { fog: {}, light: {}, bankFb: 'bank', landFb: 'land', tone: [...m.tone], shot: m.now });
  const go = (x, z, yaw = 0) => { const n = drawn.length; U[AT.uEye] = x; U[AT.uEye + 1] = 3; U[AT.uEye + 2] = z; m.yaw = yaw; pool.mirror(m, U); return drawn.length - n; };
  return { m, U, go, look(x, z) { U[AT.uEye] = x; U[AT.uEye + 2] = z; pool.frame(m, U, 1, {}); pool.paint(m, { p: {}, u: { U: 'U', uF: 'uF' } }, U, true, () => {}, () => {}); return sent.uF; } };
}
test('走路時倒影表約三格重畫一次，站著不動、稍微轉頭都沿用；轉出範圍、天色變了才重畫；從上面看不畫', () => {
  const p = pond(); assert.equal(p.go(50, 50), 1); let n = 0; for (let i = 0; i < 20; i++) n += p.go(50, 50); assert.equal(n, 0, '不動'); for (let i = 1; i <= 30; i++) n += p.go(50 + 0.11 * i, 50); assert.equal(n, 10, '每格走 0.11 格');
  const q = pond(); q.go(50, 50); assert.equal(q.go(50, 50, 0.1), 0, '表畫得比畫面寬一點'); assert.equal(q.go(50, 50, 0.2), 1); assert.equal(q.go(50, 50, 0.2 + Math.PI), 1, '回頭'); q.m.tone = [0.51, 0.5, 0.5]; assert.equal(q.go(50, 50, 0.2 + Math.PI), 1, '天色'); q.m.steep = BANK.steep + 0.01; assert.equal(q.go(60, 60), 0, '從上面看');
});
test('沿用上一張表時，岸上（遠近照 far）映出來的位置不會跟著人跑', () => {
  for (const kind of Object.keys(KINDS)) for (const yaw of [0, 1.1, -2.3]) {
    const p = pond(kind), { far } = KINDS[kind], h = [Math.sin(yaw), Math.cos(yaw)], wide = Math.tan(p.m.half * 1.25); p.go(50, 50, yaw);
    for (const [dx, dz] of [[0, 0], [0.2, 0.1], [-0.15, 0.22], [0.05, -0.28]]) for (const side of [-0.4, 0, 0.35]) {
      const F = p.look(50 + dx, 50 + dz), at = [50 + far * (h[0] - h[1] * side), 50 + far * (h[1] + h[0] * side)], d = [at[0] - 50 - dx, at[1] - 50 - dz], u = F[29] + F[22] * (d[1] * F[20] - d[0] * F[21]) / (d[0] * F[20] + d[1] * F[21]); near(u, 0.5 + 0.5 * side / wide, 1e-5, `${kind} ${yaw} ${dx},${dz}`);
    }
  }
});

// ---- 著色器 ----
test('著色器：組出來的字串沒有漏字；一支最多 16 張圖、同一支裡沒有兩張搶同一格；參數陣列夠長；從上面看時倒影剛好淡到零', () => {
  const all = [...Object.values(KINDS).flatMap(look => [0, 1].map(rain => freshCode(look, rain))), landCode(), bankCode(), bedCode(), glowCode()];
  for (const [v, f] of all) { for (const s of [v, f]) { assert.match(s, /^#version 300 es\n/); assert.doesNotMatch(s, /undefined|NaN|\[object|\/\//); const n = [...s.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',')).filter(name => s.split(new RegExp(`\\b${name.trim()}\\b`)).length > 2).length; assert.ok(n <= 16, `${n} 張`); } for (const i of `${v}${f}`.matchAll(/\buF\[(\d+)\]\./g)) assert.ok(Number(i[1]) < FRESH_N); }
  const [, dry] = freshCode(KINDS.lake, 0), fade = Number(/uF\[5\]\.w \* min\(([\d.]+) \* DROP - DROP \* V\.y/.exec(dry)[1]); near(fade, BANK.steep, 1e-9, '倒影在換成「不查表」的那個角度剛好是零，不會有一條界線'); assert.match(freshCode(KINDS.lake, 1)[1], /#define RAIN 1/);
});
