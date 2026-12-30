// G8L-211 河、湖、池塘、護城河（odin-fresh*.mjs；使用者 12/26：「原廠的水都很醜，這不能改嗎」「海跟河、湖、池塘還是不太一樣」）。
// 用一條自己做的彎河、一座湖驗：水往哪流、花紋接不接得起來、哪裡是岸、水底誰畫。畫面長相由樣片與離線試驗台看（FRESHWATER-REF.md）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { sortMap, textOf } from './gen-odin-fresh-maps.mjs';
import { ledger, packOf, sheet, until } from './lib/odin-water-gl.mjs';
import { BANK, BEYOND, FRESH_N, SUNNY, bankCode, bedCode, freshCode, glowCode, landCode, legsCode, roomCode, tellLegs } from '../ops/ro-stack/dashboard/odin-fresh-glsl.mjs';
import { FRESH_MAPS, FRESH_SHUT } from '../ops/ro-stack/dashboard/odin-fresh-maps.mjs';
import { CORNERS, FRESH_STRIDE, MINE, freshMesh, layersOf, solve } from '../ops/ro-stack/dashboard/odin-fresh-mesh.mjs';
import { SUNK_STRIDE, sunken } from '../ops/ro-stack/dashboard/odin-fresh-sunk.mjs';
import { CRATER, FRESH, FRESH_UNIT, GLOOM, KINDS, ROOMS, createFresh, freshAt, freshMaps } from '../ops/ro-stack/dashboard/odin-fresh.mjs';
import { climateOf } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { cutPosted } from '../ops/ro-stack/dashboard/odin-map-chunks.mjs';
import { AT, COUNT, mirrorCode } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import { SEAS, UNIT, installSea, seaChoice, seaMaps, waterChoice } from '../ops/ro-stack/dashboard/odin-sea.mjs';
import { SKY_SHADERS, createSky, farHaze, farRim, farView, setAir, setFarMap, setHorizon, setSkyAir } from '../ops/ro-stack/dashboard/odin-sky.mjs';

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

test('開關：預設開；?water=old 退回原廠水並記住、?water=new 再打開；和海的開關互不影響（海面預設也開）', () => {
  const s = store(); assert.equal(waterChoice('', s), 'new'); assert.equal(waterChoice('?sea=old', s), 'new'); assert.equal(waterChoice('?water=old', s), 'old'); assert.equal(waterChoice('', s), 'old', '記住'); assert.equal(waterChoice('?water=typo', s), 'old'); assert.equal(waterChoice('?water=new', s), 'new'); assert.equal(waterChoice('', s), 'new'); assert.equal(waterChoice('?water=old', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), 'old', '不給存：照網址'); assert.equal(seaChoice('', store()), 'mild'); assert.equal(seaChoice('?water=old', store()), 'mild');
  assert.deepEqual(Object.keys(seaMaps(true, false)), Object.keys(SEAS)); assert.deepEqual(Object.keys(seaMaps(false, true)), Object.keys(FRESH)); assert.ok(Object.keys(FRESH).every(name => !Object.hasOwn(SEAS, name)), '一張圖不會同時是海又是河');
});
test('四類各有自己的一套；名單外的圖不碰；沒有一類有海浪或白沫', () => {
  const shut = new Set(FRESH_SHUT.split(' ')), murky = ['niflheim', 'einbroch', 'einbech'], blue = ({ body: [r, g, b] }) => b > 2 * g && b > 3 * r; for (const m of murky) { const { look } = freshAt(m); assert.ok(blue(look) && look.clear < 1 && look.net === 0 && look.day[0] === 0, `${m}：原廠是看不透的深靛色，不能變清水`); }
  for (const [name, kind] of Object.entries(FRESH)) { const at = freshAt(name); assert.equal(at.kind, kind); assert.equal(at.look, name === 'dew_dun01' ? CRATER : (climateOf(name) === 'indoor' || shut.has(name) ? ROOMS : murky.includes(name) ? GLOOM : KINDS)[kind], name); assert.equal(at.surf, 0); assert.deepEqual(Object.keys(freshMaps()[name].fresh), ['flow', 'wind', 'shelf', 'clear']); }
  { const [r, g, b] = CRATER.body; assert.ok(g > 4 * r && b > 4 * r && g > 3 * ROOMS.lake.body[1], '火口湖：亮的青綠，不是洞窟湖的深藍'); assert.deepEqual(freshCode(CRATER, 0), freshCode(ROOMS.lake, 0), '只換水色，不多編一支程式'); }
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
  const pool = createFresh({ gl, glState: { on: {} }, land() {}, loading: () => m.loading === true, aside: (fb, _size, _keep, draw) => { drawn.push(fb); draw(); } }), m = { at: { look: KINDS[kind], level: 0 }, now: 1e5, steep: 0.2, half: 0.5, yaw: 0, tone: [0.5, 0.5, 0.5], wind: 0, rain: 0, seas: { bank: { p: {}, u: { uB: 'uB' } }, land: { p: {}, u: {} } } };
  m.still = pool.keep(m, { fresh: new Int16Array(FRESH_STRIDE / 2), size: [200, 200], drift: [1, 0], turn: 0, level: 0 }); Object.assign(m.still, { fog: {}, light: {}, bankFb: 'bank', landFb: 'land', tone: [...m.tone], shot: m.now });
  const go = (x, z, yaw = 0) => { const n = drawn.length; U[AT.uEye] = x; U[AT.uEye + 1] = 3; U[AT.uEye + 2] = z; m.yaw = yaw; pool.mirror(m, U); return drawn.length - n; };
  return { m, U, go, drawn, look(x, z) { U[AT.uEye] = x; U[AT.uEye + 2] = z; pool.frame(m, U, 1, {}); pool.paint(m, { p: {}, u: { U: 'U', uF: 'uF' } }, U, true, () => {}, () => {}); return sent.uF; } };
}
test('走路時倒影表約三格重畫一次，站著不動、稍微轉頭都沿用；轉出範圍、天色變了才重畫；從上面看不畫', () => {
  const p = pond(); assert.equal(p.go(50, 50), 1); let n = 0; for (let i = 0; i < 20; i++) n += p.go(50, 50); assert.equal(n, 0, '不動'); for (let i = 1; i <= 30; i++) n += p.go(50 + 0.11 * i, 50); assert.equal(n, 10, '每格走 0.11 格');
  const q = pond(); q.go(50, 50); assert.equal(q.go(50, 50, 0.1), 0, '表畫得比畫面寬一點'); assert.equal(q.go(50, 50, 0.2), 1); assert.equal(q.go(50, 50, 0.2 + Math.PI), 1, '回頭'); q.m.tone = [0.51, 0.5, 0.5]; assert.equal(q.go(50, 50, 0.2 + Math.PI), 1, '天色'); q.m.steep = BANK.steep + 0.01; assert.equal(q.go(60, 60), 0, '從上面看');
});
test('岸上的倒影：進圖時光影、貼圖還沒到齊就拍的，到齊後過幾格重拍一次（站著不動也換上新的），之後不再拍；中途變天、地濕了要重拍，二十秒最多一次（12/26 漏看：橋的倒影一直是灰的、雨天岸上的倒影還是大太陽底下的顏色）', () => {
  const p = pond(), at = () => p.drawn.splice(0), go = n => { for (let i = 0; i < n; i++) p.go(50, 50); return at(); }, both = ['land', 'bank']; p.m.still.tone = null; p.m.loading = true;
  assert.deepEqual(go(1).slice(-2), both, '先有再說'); assert.deepEqual(go(30), [], '還在載：不重拍'); p.m.loading = false; assert.deepEqual(go(2), []); assert.deepEqual(go(1).slice(-2), both, '到齊了：光影套上去要一兩格'); assert.deepEqual(go(50), []);
  p.m.air = { sunDim: 0.55, wet: 0 }; assert.deepEqual(go(1), [], '剛拍過'); p.m.now += 20001; assert.deepEqual(go(1).slice(-2), both, '太陽被雲遮了'); assert.deepEqual(go(1), []); p.m.now += 20001; assert.deepEqual(go(1), [], '沒變就不拍'); p.m.air = { sunDim: 0.55, wet: 0.13 }; assert.deepEqual(go(1).slice(-2), both, '地濕了');
});
test('沿用上一張表時，岸上（遠近照 far）映出來的位置不會跟著人跑', () => {
  for (const kind of Object.keys(KINDS)) for (const yaw of [0, 1.1, -2.3]) {
    const p = pond(kind), { far } = KINDS[kind], h = [Math.sin(yaw), Math.cos(yaw)], wide = Math.tan(p.m.half * 1.25); p.go(50, 50, yaw);
    for (const [dx, dz] of [[0, 0], [0.2, 0.1], [-0.15, 0.22], [0.05, -0.28]]) for (const side of [-0.4, 0, 0.35]) {
      const F = p.look(50 + dx, 50 + dz), at = [50 + far * (h[0] - h[1] * side), 50 + far * (h[1] + h[0] * side)], d = [at[0] - 50 - dx, at[1] - 50 - dz], u = F[29] + F[22] * (d[1] * F[20] - d[0] * F[21]) / (d[0] * F[20] + d[1] * F[21]); near(u, 0.5 + 0.5 * side / wide, 1e-5, `${kind} ${yaw} ${dx},${dz}`);
    }
  }
});

test('水鋪到地圖邊：沉浸、城鎮空拍機時跟天空說「圖外接著畫這種水」，靠圖邊的那幾邊淡成它；俯視、退回原廠水、室內、水沒鋪到邊、沒有新的天邊（?sky=old）都不接，也不多送參數', () => {
  const calls = [], gl = new Proxy({}, { get: (_, k) => (/^uniform/.test(String(k)) ? (at, ...v) => { if (typeof at === 'string') calls.push([at, ...v]); } : () => null) }), pool = createFresh({ gl, glState: { on: {} }, aside() {} }), names = Object.fromEntries(['uRim', 'uFarFog', 'uFarMap', 'uFarAir', 'uFarDrift'].map(n => [n, n])), U = new Float32Array(COUNT * 4), fog = { use: true, exist: true, near: 60, far: 200, color: [0.1, 0.2, 0.3] }, e = { p: {}, u: names };
  const map = (o = {}) => ({ mapped: true, width: 400, height: 300, level: 0, box: [4, 70, 396, 290], sheet: () => null, ...o }), m = (look = KINDS.river) => { const o = { at: { look, level: 0 }, mix: 1, wind: 0, rain: 0, seas: {} }; o.still = pool.keep(o, { fresh: new Int16Array(FRESH_STRIDE / 2), size: [400, 300], drift: [1, 0], turn: 0, level: 0 }); return o; };
  const air = [0.5, 0.6, 0.7], go = (one, far, on = true, use = e) => { setFarMap(far); setAir(on); setSkyAir({ rgb: air, top: 0.12 }); calls.length = 0; pool.lit(one, null, fog, null); const rim = farRim(); pool.paint(one, use, U, true, () => {}, () => {}); return { rim, sent: calls.map(c => c[0]), last: calls.filter(c => c[0] === 'uRim').at(-1)?.slice(1) ?? null, haze: calls.find(c => c[0] === 'uFarFog')?.slice(1, 4) }; };
  try {
    const on = go(m(), map()); assert.deepEqual([on.rim, on.last], [[4, -1e6, 396, 290], [4, -1e6, 396, 290]], '南邊離圖邊 70 格：不是圖邊'); assert.deepEqual(on.sent.toSorted(), ['uFarAir', 'uFarDrift', 'uFarFog', 'uFarMap', 'uRim']); assert.equal(farView().land.gust, 22, '圖外的波紋讀風斑那張圖長住的那一格'); assert.deepEqual(on.haze, farHaze(air), '遠處淡成天邊的顏色，和地圖邊的地一樣'); assert.notDeepEqual(on.haze, fog.color);
    setHorizon(true, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 20, 0, 1]); const drone = go(m(), map(), false); assert.deepEqual([drone.rim, drone.last, drone.sent.length], [on.rim, on.last, 5], '城鎮空拍機也看得到天邊：一樣接');
    const misty = far => { const one = m(); setFarMap(far); pool.lit(one, null, fog, null); pool.frame(one, U, 1, fog); calls.length = 0; pool.paint(one, { p: {}, u: { U: 'U', uF: 'uF' } }, U, true, () => {}, () => {}); return calls.findLast(c => c[0] === 'uF')[1][43]; }; assert.deepEqual([misty(map()), misty(map({ box: [80, 70, 300, 200] }))], [0, 1], '圖邊接上圖外的水就不再淡成霧（中間會空一條）；水在圖中間的照舊跟旁邊的地一起淡'); setHorizon(false);
    const top = go(m(), map(), false); assert.deepEqual([top.rim, top.sent, top.last], [null, ['uRim'], [0, 0, 0, 0]], '離開沉浸：關掉一次'); assert.deepEqual(go(m(), map(), false).sent, [], '之後一個都不送');
    const pier = Object.assign(m(), { vaos: [], buffers: [] }); pier.seas.legs = { p: {}, u: names }; pier.still.sunk = { data: new Float32Array(SUNK_STRIDE / 4), chunks: null }; assert.deepEqual(go(pier, map(), true, pier.seas.legs).last, [4, -1e6, 396, 290], '泡在水裡的柱子也一起淡掉，不會浮在接上去的水面上');
    for (const [why, one, far] of [['原廠水接手中', { ...m(), mix: 0.6 }, map()], ['室內', m(ROOMS.lake), map()], ['水在圖中間', m(), map({ box: [80, 70, 300, 200] })], ['?sky=old', m(), { width: 1e6, height: 1e6, sheet: () => null }]]) { const r = go(one, far); assert.deepEqual([r.rim, r.sent], [null, []], why); }
  } finally { setAir(false); setHorizon(false); setSkyAir(null); setFarMap({ width: 1e6, height: 1e6, sheet: () => null }); }
});

// ---- 著色器 ----
test('著色器：組出來的字串沒有漏字；一支最多 16 張圖、同一支裡沒有兩張搶同一格；參數陣列夠長；從上面看時倒影剛好淡到零', () => {
  const all = [...Object.values(KINDS).flatMap(look => [0, 1].map(rain => freshCode(look, rain))), ...Object.values(ROOMS).map(look => freshCode(look, 0)), landCode(), bankCode(), bankCode(true), roomCode(), bedCode(), glowCode(), legsCode()];
  for (const [v, f] of all) { for (const s of [v, f]) { assert.match(s, /^#version 300 es\n/); assert.doesNotMatch(s, /undefined|NaN|\[object|\/\//); const n = [...s.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',')).filter(name => s.split(new RegExp(`\\b${name.trim()}\\b`)).length > 2).length; assert.ok(n <= 16, `${n} 張`); } for (const i of `${v}${f}`.matchAll(/\buF\[(\d+)\]\./g)) assert.ok(Number(i[1]) < FRESH_N); }
  const [, dry] = freshCode(KINDS.lake, 0), fade = Number(/uF\[5\]\.w \* min\(([\d.]+) \* DROP - DROP \* V\.y/.exec(dry)[1]); near(fade, BANK.steep, 1e-9, '倒影在換成「不查表」的那個角度剛好是零，不會有一條界線'); assert.match(freshCode(KINDS.lake, 1)[1], /#define RAIN 1/); assert.ok(all.every(code => !/\bflat (in|out)\b/.test(code.join())), '沒有整片同值的變數：iPhone 的瀏覽器每畫一筆要先重排三角形的點');
});

// ---- 泡在水裡的橋墩、柱子、岸壁（odin-fresh-sunk.mjs）----
const POOL = { level: 0, W: 6, H: 6, has: Uint8Array.from({ length: 36 }, (_, i) => Number(i % 6 < 4)), deep: new Float32Array(144).fill(2), see: 6 }; // 左邊四排是水（往下為正，水面 0、河床 2），右邊兩排是陸地
const quad = (a, b, c, d, n, uv = [0, 0]) => [a, b, c, a, c, d].map(p => [...p, ...n, ...uv, 1]), modelOf = (...faces) => { const v = faces.flat(); return { buffer: new Float32Array(v.flat()), infos: [{ filename: 'pier.bmp', vertOffset: 0, vertCount: v.length }] }; };
const wall = (x, z0, z1, top, bottom) => quad([x, top, z0], [x, top, z1], [x, bottom, z1], [x, bottom, z0], [1, 0, 0]), spots = d => Array.from({ length: d.count }, (_, i) => { const f = i * SUNK_STRIDE / 4, b = new Int8Array(d.data.buffer), at = i * SUNK_STRIDE; return { x: d.data[f], y: d.data[f + 1], z: d.data[f + 2], bed: b[at + 23] / 16, tex: new Uint16Array(d.data.buffer)[at / 2 + 12] }; });
const areaOf = P => { let sum = 0; for (let i = 0; i < P.length; i += 3) { const [a, b, c] = P.slice(i, i + 3), u = [b.x - a.x, b.y - a.y, b.z - a.z], v = [c.x - a.x, c.y - a.y, c.z - a.z]; sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return sum; };
test('泡在水裡的柱子：只留水面到河床那一段（切齊水線）；陸地上的、朝下的、沒碰到水的都不要；岸壁一起；太多就先不要小片的', () => {
  const none = new Float32Array(0), pick = (mesh, ...faces) => sunken(POOL, mesh)(faces.length ? modelOf(...faces) : null), pier = pick(none, wall(3, 3, 5, -4, 9)), P = spots(pier); // 一面兩格寬的牆，從水上四格到河床下七格
  assert.ok(P.length && P.every(p => p.y >= 0 && p.y <= 2.1001 && p.tex === 1 && p.x === 3)); near(areaOf(P), 2 * 2.1, 1e-3); assert.ok(P.some(p => p.y === 0) && P.every(p => Math.abs(p.bed - (2 - p.y)) < 0.1), '離河床還有幾格');
  for (const [why, face] of [['在陸地上', wall(10.5, 3, 5, -4, 9)], ['都在水上', wall(3, 3, 5, -4, -1)], ['朝下的面從水上看不到', quad([1, 1, 1], [3, 1, 1], [3, 1, 3], [1, 1, 3], [0, 1, 0])]]) assert.equal(pick(none, face), null, why);
  const bank = new Float32Array([...wall(8, 2, 4, -1, 2).flatMap(v => [...v, 0, 0, 0]), ...quad([0, 2, 0], [2, 2, 0], [2, 2, 2], [0, 2, 2], [0, -1, 0]).flatMap(v => [...v, 0, 0, 0])]), side = spots(pick(bank)); assert.ok(side.length && side.every(p => p.tex === 0 && p.x === 8 && p.y >= 0), '岸壁是地面的貼圖；平的地面不算'); near(areaOf(side), 2 * 2, 1e-3);
  const chips = Array.from({ length: 4000 }, (_, i) => wall(1 + (i % 50) * 0.1, 1 + Math.floor(i / 50) * 0.05, 1.04 + Math.floor(i / 50) * 0.05, 0.2, 0.4)), many = pick(none, ...chips, wall(3, 3, 5, -4, 9)); assert.ok(many.count <= 20000 && many.count > 19000); assert.ok(areaOf(spots(many).filter(p => p.y === 0 || p.y > 1)) > 3, '大片的留著');
});
const PIER = () => { const v = [wall(38, 38, 42, -5, 4), wall(42, 38, 42, -5, 4), wall(70, 4, 6, -5, 1)].flat(); return { buffer: new Float32Array(v.flat()), vertices: new Float32Array(v.length * 9), index: Uint32Array.from(v, (_, i) => i), infos: [{ filename: 'pier.bmp', vertOffset: 0, vertCount: v.length }] }; }; // 湖中間一根柱子（水面 0、河床 3），岸上一片牆
test('背景執行緒：地面那一包先記著，模型那一包到了才切出水下的柱子；下一張圖沒有水就沒有；水底看得到＝切塊的外框要含到河床', () => {
  const cut = freshMaps().g8l_hub, land = { type: 'MAP_GROUND', data: LAKE() }, house = { type: 'MAP_MODELS', data: PIER() }; cutPosted(land, cut); const w = land.data.waterChunks; assert.ok(w.fresh && w.pool === undefined && w.hide === undefined, '只在背景用的不送出去'); assert.ok(Array.from(w.box).some((v, i) => i % 6 === 4 && v >= 3));
  cutPosted(house, cut); const { sunk } = house.data; assert.ok(sunk.count > 0 && spots(sunk).every(p => p.x < 60 && p.y >= 0 && p.y <= 3.11)); assert.equal(sunk.chunks.runs.at(-2), sunk.count); for (let i = 0; i < sunk.chunks.box.length; i += 6) assert.ok(sunk.chunks.box[i] <= 37.9 + 4 && sunk.chunks.box[i + 3] >= 38.1);
  const next = { type: 'MAP_MODELS', data: PIER() }; cutPosted(next, null); assert.equal(next.data.sunk, undefined, '上一張圖的水不會留到下一張'); cutPosted({ type: 'MAP_GROUND', data: LAKE() }, null); const sea = { type: 'MAP_MODELS', data: PIER() }; cutPosted(sea, null); assert.equal(sea.data.sunk, undefined, '沒開');
});

// ---- 哪張圖是哪一種水（scripts/gen-odin-fresh-maps.mjs）----
const shape = (wetAt, type = 0, N = 100) => { const up = new Uint8Array(N * N).fill(1), wet = Uint8Array.from({ length: N * N }, (_, i) => Number(wetAt(i % N, Math.floor(i / N)))); return { W: N, H: N, up, wet, type }; }, disc = (r, x0 = 50, y0 = 50) => (x, y) => Math.hypot(x - x0, y - y0) < r;
test('照地形分四類：彎彎穿過圖的＝河、封閉又寬＝湖、小的＝池塘、岸直直的＝人工水道；湖中間的小島不會把湖切成河；海、沼澤、岩漿不收', () => {
  const kind = (w, map = 'x_fild01', base = map) => sortMap(map, w, base).kind; assert.equal(kind(shape((x, y) => Math.abs(x - 50 - 18 * Math.sin(y / 9)) < 4)), 'river'); assert.equal(kind(shape(disc(20))), 'lake'); assert.equal(kind(shape(disc(5))), 'pond'); assert.equal(kind(shape((x, y) => disc(22)(x, y) && !disc(5)(x, y))), 'lake', '湖中島'); assert.equal(kind(shape((x, y) => x > 30 && x < 40 && y > 10 && y < 90)), 'canal'); assert.equal(kind(shape(() => false)), null, '沒有水');
  for (const [type, name] of [[4, 'lava'], [6, 'lava'], [5, 'swamp'], [8, 'swamp'], [9, 'swamp'], [7, 'magic']]) assert.equal(kind(shape(disc(20), type)), name); assert.equal(kind(shape((x, y) => x < 40), 'alberta'), 'sea'); assert.equal(kind(shape(() => true)), 'sea', '四面都是水的島'); assert.equal(kind(shape(() => true), 'x_dun01'), 'lake', '洞裡四面都是水：靜水'); assert.equal(kind(shape((x, y) => Math.abs(x - 50 - 18 * Math.sin(y / 9)) < 4), 'arena_x', 'prontera'), 'canal', '別名的地圖照來源那張');
  assert.match(textOf([{ map: 'b', kind: 'river' }, { map: 'a', kind: 'river' }, { map: 'c', kind: 'lava' }, { map: 'iz_dun00', kind: 'canal' }]), /river: 'a b',\n {2}lake: '',\n {2}canal: 'iz_dun00',/); assert.match(textOf([{ map: 'b', kind: 'pond', shut: true }, { map: 'a', kind: 'lava', shut: true }, { map: 'c', kind: 'pond' }]), /FRESH_SHUT = 'b';/);
});
test('清單：一張圖只在一類；不和海、海底洞窟撞；都是玩家去得到的；室內室外張數；水的顏色特別的圖不在裡面', () => {
  const all = Object.values(FRESH_MAPS).flatMap(v => v.split(' ')), cells = new Set(JSON.parse(readFileSync(new URL('../public/ro/data/odin-map-cells/index.json', import.meta.url), 'utf8')).selection.maps.map(m => (typeof m === 'string' ? m : m.map ?? m.name))); assert.equal(new Set(all).size, all.length); assert.equal(all.length, Object.keys(FRESH).length); assert.deepEqual(all.filter(m => !cells.has(m)), []);
  for (const m of [...Object.keys(SEAS), 'izlude', 'iz_dun03', 'iz_dun04', 'iz_dun05', 'hu_fild04', 'mag_dun01', 'mag_dun02', 'thor_v01', 'thor_v02']) assert.equal(freshAt(m), null, m); const indoor = all.filter(m => climateOf(m) === 'indoor'); assert.ok(indoor.length > 70 && all.length - indoor.length > 130, `${indoor.length}/${all.length}`); assert.deepEqual(all.filter(m => freshAt(m).look.room && !indoor.includes(m)).toSorted(), FRESH_SHUT.split(' '), '野外裡只有四面高牆、遊戲不畫天空的那幾張用室內版');
  for (const m of ['iz_dun00', 'iz_dun01', 'iz_dun02', 'dew_dun01']) assert.ok(freshAt(m)?.look.room, `${m}：使用者 12/30 不要兩種水，洞窟用室內水`);
});

// ---- 每格的參數 ----
test('晴天太陽照進水裡才變亮、變清；陰天、夜裡沒有這兩項；沒有水流的水，花紋方向整張圖同一組；日月光的亮度不會除以零', () => {
  for (const kind of ['pond', 'canal']) { const p = pond(kind), { day, clear } = KINDS[kind], set = (c, up) => { p.U.set([c, c, c], AT.uSunC); p.U[AT.uSunD + 1] = up; return p.look(50, 50); }; p.go(50, 50); const dull = set(0, 0.8), noon = set(1.8, 0.98); near(dull[19], 1 / (1.5 * clear), 1e-5); near(noon[19], 1 / (1.5 * clear * (1 + day[1])), 1e-5); near(set(1.8, -0.4)[19], 1 / (1.5 * clear), 1e-5, '太陽在地平線下'); near(dull[40], day[0], 1e-6); assert.ok(dull[54] <= 1e4 && noon[54] > 0); }
  // 兩層花紋讀到的四個數 → 坡度：和照定義乘矩陣一樣（甲層順著 [x, z] 拉長，乙層再轉 25 度、七成五斜；室內換成倒影表的橫向、朝前）
  for (const look of [KINDS.lake, ROOMS.canal]) for (const yaw of [0, 1.1]) { const p = pond(); p.m.at.look = look; p.m.still.light = null; p.m.still.cut.drift = [0.6, 0.8]; p.go(50, 50, yaw); const F = p.look(50, 50), w = [0.61, 0.32, 0.45, 0.83], [u, v, a, b] = w.map(x => x - 0.5), k = 1 / look.long, c = 0.9063, s = 0.4226, m = [u + 0.75 * (c * a - s * b), v + 0.75 * (s * a + c * b)], east = (k * 0.6 * m[0] - 0.8 * m[1]) / 0.076, north = (k * 0.8 * m[0] + 0.6 * m[1]) / 0.076, [hx, hz] = [Math.sin(yaw), Math.cos(yaw)], want = look.room ? [hz * east - hx * north, -hx * east - hz * north] : [east, north]; [0, 1].forEach(i => near(w.reduce((n, x, j) => n + x * F[44 + i * 4 + j], F[52 + i]), want[i], 1e-3, `${look.room} ${yaw} ${i}`)); }
});
test('圖外接著畫的水跟著太陽亮：護城河、池塘大太陽下多亮，夜裡、陰天和河、湖不變；圖裡靠邊那一帶（著色器）算出同一個顏色', () => {
  const kinds = JSON.stringify(KINDS), [, line] = /vec3 own = uF\[4\]\.rgb \* \((.*?\))\), far/.exec(freshCode(KINDS.canal, 0)[0]), inMap = (F, i) => F[16 + i] * new Function('w', 'vec3', `return ${line.replace('uF[13].w * vec3(', 'w * vec3(')};`)(F[55], (...v) => v[i]);
  for (const [kind, look] of Object.entries(KINDS)) for (const [why, c, up, noon] of [['大太陽', 1.8, 0.98, 1], ['斜斜的太陽', 0.875, 1, 0.5], ['陰天', 0, 0.8, 0], ['夜裡', 1.8, -0.4, 0]]) {
    const p = pond(kind); p.go(50, 50); p.U.set([c, c, c], AT.uSunC); p.U[AT.uSunD + 1] = up; const F = p.look(50, 50), more = { canal: 1.45, pond: 1.25 }[kind] ?? 0; near(F[55], BEYOND * more * noon, 1e-5, `${kind} ${why}`);
    look.body.forEach((v, i) => { near(p.m.still.beyond[i], v * BEYOND * (1 + more * noon * SUNNY[i]), 1e-6, `${kind} ${why} 圖外`); near(inMap(F, i), p.m.still.beyond[i], 1e-6, `${kind} ${why} 圖裡`); });
  }
  assert.equal(JSON.stringify(KINDS), kinds, '每格改的是自己那一份，不是共用的表'); const shut = pond(); shut.m.at.look = ROOMS.canal; shut.m.still.beyond = shut.m.still.light = null; shut.go(50, 50); assert.equal(shut.look(50, 50)[55], 0, '室內沒有圖外');
});

// ---- 進圖、每格、離圖（假 gl 記帳）----
const PACKS = { 'water-fresh': packOf(null, [sheet('waves', 2), sheet('gust'), sheet('drop')]), 'water-caustic': packOf(null, [sheet('caustic', 2)]) };
const ACROSS = Float32Array.from([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, -40, -3, 20, 1]), AWAY = Float32Array.from([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -40, -40, 5000, 1]), PR = Float32Array.from([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0]); // 站在岸上三格高、平視湖面；往天上看
const sky = (kind, rain = 0, wind = 0.25) => ({ climate: 'temperate', weather: { kind, prevKind: kind, blend: 1, segment: 7, wind, rain, fog: 0 }, tod: { night: 0, tint: [1, 1, 1] } }), SLOW = /^(getParameter|isEnabled|getError|readPixels|getUniformLocation|getProgramParameter|compile|link|create|buffer|texImage|texStorage)/;
function visit(map = 'g8l_hub', { packs = PACKS, fresh = true, later = true, amount = 1, torches, me, floor = 0 } = {}) { // later：原廠那 32 張水面小圖先不給，give() 才到（odin-map-textures.mjs packedWater）
  const L = ledger(), log = [], urls = [], asks = [], set = { mode: 'std', env: sky('clear'), view: ACROSS, level: 1 }, land = { type: 'MAP_GROUND', data: LAKE() }, house = { type: 'MAP_MODELS', data: PIER() }, cut = fresh ? freshMaps()[map] : null; cutPosted(land, cut); cutPosted(house, cut);
  const o = { Water: { full: !later, init() {}, render: () => log.push('vendor water'), g8lFull() { return this.full; }, g8lFill() { this.full = true; } }, EntityManager: { forEach() {}, render: (...a) => { if (!a[4]) log.push('people'); } }, EffectManager: { render() {} }, PostProcess: { prepare() {} }, Altitude: { getCellHeight: () => floor }, Ground: { g8lMesh: { vertices: {}, chunks: { dry() {}, sea: () => 0 } }, render() { return 'land'; } }, Models: { host: { init() {} }, render() {} } };
  const sea = installSea({ gl: L.gl, ...o, fresh, torches, me, amount: () => amount, mode: () => set.mode, spare: (name, done) => asks.push({ name, give: () => done('pictures') }), fetch: async url => { urls.push(url); const pack = packs[/gfx-bake\/([\w-]+?)(-pc)?\.bin/.exec(url)[1]]; return pack ? new Response(gzipSync(new Uint8Array(pack))) : { ok: false, status: 404 }; } }); sea.hook(); let t = 1e6;
  const enter = (name = map) => { if (sea.covers(name)) sea.enter(name); o.Water.init(L.gl, { images: later ? { later } : [], g8lChunks: land.data.waterChunks }); o.Models.host.init(L.gl, house.data); };
  const frame = (ms = 16) => { t += ms; log.length = L.calls.length = L.masks.length = 0; const fog = { use: Boolean(set.misty), exist: Boolean(set.misty), color: [0.6, 0.7, 0.8], near: 1, far: 2 }, light = { ambient: [0.5, 0.5, 0.5], diffuse: [0.5, 0.5, 0.5] }; o.PostProcess.prepare(); sea.step({ modelView: set.view, projection: PR, fog, env: set.env, state: { sky: set.mode !== 'off', wind: true }, level: set.level, t, programs: {} }); o.Ground.render(L.gl, set.view, PR, 'normal', fog, light); L.calls.push(['-- ground']); o.EffectManager.render(L.gl, 0, 0, 0, t, true); o.EntityManager.render(L.gl, 0, 0, 0, false); L.calls.push(['-- people']); o.Water.render(); o.EffectManager.render(L.gl, 0, 0, 0, t, false); return sea.diagnostics(); };
  const run = (n, ms) => { let d; for (let i = 0; i < n; i++) d = frame(ms); return d; }, ready = async () => { await until(() => { frame(); return !sea.busy(); }); return run(12); }, draws = () => L.calls.filter(c => /^draw/.test(c[0])); return { ...L, sea, log, urls, asks, set, enter, frame, run, ready, draws, code: c => c.at(-1).text };
}
test('進圖 → 每格三筆（水底、水面、水下的柱子）→ 下雨 → 看不到水＝一筆都不畫 → 離圖全放掉；原廠那 32 張小圖從頭到尾不要、不佔記憶體', async () => {
  const g = visit(); assert.equal(g.kinds(), ''); g.enter(); let d = await g.ready(); assert.equal(g.urls.length, 2, '兩個檔'); assert.ok(d.live && d.ready); assert.equal(d.spare, 'later'); d = g.run(3); const at = name => g.calls.findIndex(c => c[0] === name);
  assert.deepEqual(g.log, ['people'], '原廠水沒有畫'); assert.equal(g.draws().length, 3); assert.deepEqual(g.masks, [true, true, false], '水面寫深度（站在水裡的人照水面算），柱子不寫'); assert.ok(g.calls.indexOf(g.draws()[0]) < at('-- ground') && g.calls.indexOf(g.draws()[2]) < at('-- people'), '水底跟著地面、水面在人物之前'); assert.ok(g.code(g.draws()[1]).includes('#define RAIN 0')); assert.deepEqual(g.calls.filter(c => SLOW.test(c[0])), [], '每格不問顯示卡、不編、不上傳');
  g.set.env = sky('rain', 1, 0.6); g.run(200, 1000); assert.ok(g.draws().some(c => g.code(c).includes('#define RAIN 1'))); g.set.view = AWAY; g.run(2); assert.equal(g.draws().length, 0); assert.equal(g.calls.some(c => /^uniform/.test(c[0])), false); assert.deepEqual(g.log, ['people']);
  g.set.view = ACROSS; g.set.level = 3; d = g.run(20); assert.ok(d.live && !g.log.includes('vendor water'), '平衡器降級：淡水不比原廠貴，不退回'); assert.equal(g.asks.length, 0, '舊的水從頭到尾沒下載'); g.sea.leave(); assert.equal(g.kinds(), '');
});
test('自己畫的小圖：畫的時候畫面大小和那張圖一樣大（海邊的水底照片從 128 放大到 256，淡水那張沒跟著，只拍到四分之一：水底的光全部錯位，水裡一塊塊直角）', async () => {
  const g = visit(), { gl } = g, size = new Map(), seen = new Set(); let tex = null, fb = null; g.enter();
  for (const [name, see] of Object.entries({ bindTexture: (_, t) => { tex = t; }, texStorage2D: (_, n, k, w, h) => { size.set(tex, [w, h]); }, bindFramebuffer: (_, b) => { fb = b; }, framebufferTexture2D: (_, at, k, t) => { if (at === 'COLOR_ATTACHMENT0') size.set(fb, size.get(t)); }, viewport: (x, y, w, h) => { if (fb) { seen.add(fb); assert.deepEqual([x, y, w, h], [0, 0, ...size.get(fb)]); } } })) { const was = gl[name]; gl[name] = (...a) => { see(...a); return was.apply(gl, a); }; }
  await g.ready(); g.run(3, 1600); assert.ok(seen.size >= 5, `天空倒影、岸上、水底照片、色光、水底的光：${seen.size}`); g.sea.leave();
});
test('退路：檔抓不到、著色器編不過、背景執行緒沒給頂點 → 才要原廠的水，到了就照原廠；?water=old：什麼都不抓、不建；平衡器把海面關到 0，淡水照畫', async () => {
  for (const why of ['404', 'shader', 'mesh']) { const g = visit('g8l_hub', why === '404' ? { packs: {} } : {}); if (why === 'shader') { const ask = g.gl.getProgramParameter; g.gl.getProgramParameter = (p, k) => (k === 'ACTIVE_UNIFORMS' ? ask(p, k) : !p.text.includes('uBank')); } if (why === 'mesh') { g.sea.enter('g8l_hub'); g.sea.step({ modelView: ACROSS, projection: PR, fog: {}, env: g.set.env, state: { sky: true, wind: true }, level: 1, t: 1e6, programs: {} }); g.sea.leave(); }
    if (why !== 'mesh') { g.enter(); await until(() => { g.frame(300); return g.asks.length > 0; }); assert.equal(g.asks.length, 1, why); g.asks[0].give(); g.run(200, 50); assert.ok(g.log.includes('vendor water'), why); assert.equal(g.draws().length, 0, why); g.run(50); assert.equal(g.asks.length, 1, '只要一次'); g.sea.leave(); } assert.equal(g.kinds(), '', why); }
  const old = visit('g8l_hub', { fresh: false, later: false }); old.enter(); old.run(5); assert.deepEqual([old.urls.length, old.kinds(), old.draws().length], [0, '', 0]); assert.deepEqual(old.log, ['people', 'vendor water']); const low = visit('g8l_hub', { amount: 0 }); low.enter(); assert.ok((await low.ready()).live); low.sea.leave();
});
test('畫面增強關掉＝全部放掉、換回原廠；再打開、或瀏覽器收回顯示卡重來：水面與水下的柱子都回來', async () => {
  const g = visit(); g.enter(); await g.ready(); const all = g.kinds(); g.set.mode = 'off'; g.run(3); assert.equal(g.asks.length, 1); g.asks[0].give(); g.run(200, 50); assert.ok(g.log.includes('vendor water')); assert.equal(g.kinds(), ''); g.set.mode = 'std'; assert.ok((await g.ready()).live); g.run(200, 50); assert.equal(g.draws().length, 3); assert.equal(g.kinds(), all);
  g.sea.lost(); assert.ok((await g.ready()).live); g.run(20); assert.equal(g.draws().length, 3, '柱子也在'); g.sea.leave(); assert.equal(g.kinds(), '');
});
test('主角走過的水：河湖池和海面同一條路；站住不到兩秒整段跳過；離開再進來不會留著上一次的；踩不到水、室內不算', async () => {
  for (const [map, floor, wet] of [['g8l_hub', -0.5, true], ['g8l_hub', 0.5, false], ['prt_sewb1', -0.5, false]]) {
    let x = 30.5; const g = visit(map, { me: () => [x, 40.5], floor }), ring = () => [...g.calls.findLast(c => c[0] === 'uniform4fv' && c[1].n === 'U')[2].slice(AT.uGlow, AT.uGlow + 3)], walk = () => { for (let i = 0; i < 24; i++) { x += 0.2; g.frame(33); } }; g.enter(); await g.ready(); g.run(5, 33); assert.deepEqual(ring(), [0, 0, 0], '站著');
    walk(); const [a, b, r2] = ring(); assert.equal(r2 > 0, wet, `${map} ${floor}`); if (wet) assert.ok(Math.hypot(x - a, 40.5 - b) < Math.sqrt(r2) && Math.hypot(30.5 - a, 40.5 - b) < Math.sqrt(r2), '圍得住整條'); g.run(60, 33); assert.deepEqual(ring(), [0, 0, 0], '站住兩秒');
    walk(); g.sea.leave(); g.enter(); await g.ready(); g.run(2, 33); assert.deepEqual(ring(), [0, 0, 0], '離開再進來'); g.sea.leave();
  }
  for (const look of Object.values(KINDS)) assert.match(freshCode(look, 0)[1], /wake\(vP\.xy, V\.xz, n\)[\s\S]*lin = mix\(lin, [^;]+, foam\)[\s\S]*color = /, '先加這一段才出顏色');
});
test('室內：不映天空、不編下雨那支；倒影表只映 25 格內的火把，近的先', async () => {
  const at = (x, z, id = 47) => ({ id, pos: [x - 40, -4, z - 40] }), g = visit('prt_sewb1', { torches: () => [at(40, 45), at(40, 30), at(300, 30), at(41, 31, 26)] }); g.enter(); await g.ready(); g.set.env = { ...sky('rain', 1), climate: 'indoor', indoor: true }; g.frame(); const texts = [...g.live].filter(([, k]) => k === 'Program').map(([p]) => p.text); assert.ok(texts.length > 5 && !texts.some(s => s.includes('#define RAIN 1') || s.includes('uCloud')), '沒有下雨、沒有雲'); assert.ok(texts.some(s => s.includes('#define ROOM 1')));
  g.set.view = ACROSS.map((v, i) => v + (i === 14 ? 5 : 0)); g.run(2); const fire = g.calls.findLast(c => c[0] === 'uniform4fv' && c[1].n === 'uFire')[2]; near(fire[0], 40, 1e-4); near(fire[1], 30, 1e-4, '近的先'); near(fire[5], 45, 1e-4); assert.ok(fire[2] > 0 && fire[3] === 1 && fire[7] === 1 && fire.slice(8).every(v => v === 0), '太遠的、別的特效不算'); g.sea.leave(); assert.equal(g.kinds(), '');
});
test('水邊：岸上的頂點水深是負的，「看不到底幾成」仍在 0～1（12/26 漏擋：下雨時水邊整條變白、晴天那一條沒有水）；越深越看不到底', () => {
  for (const look of [KINDS.river, KINDS.canal, ROOMS.canal]) for (const rain of look.room ? [0] : [0, 1]) {
    const [, line] = /float cloud = (.*?), push = /.exec(freshCode(look, rain)[0]), clear = new Function('depth', 'k', 'up', `const { max, exp } = Math, cloud = ${line.replace('uF[4].w', 'k').replaceAll('V.y', 'up')}; return clear;`); let last = 0;
    for (const depth of [-40, -8, -0.5, 0, 0.2, 1, 4, 40]) for (const k of [0.3, 0.9]) { const v = clear(depth, k, 0.8); assert.ok(v >= 0 && v <= 1, `水深 ${depth}：${v}`); if (k === 0.9) { assert.ok(v >= last); last = v; } }
  }
});

test('倒影表：人站在岸上，低頭那幾列的起點落在腳下這一岸時，改從第一個有水的地方開始（12/26 漏看：遠處波紋一斜就映出腳下的草地，水面一條條黑線）；起點在水上、在對岸的不動', () => {
  for (const room of [false, true]) {
    const [, line] = /^ {2}(if \(onLand\(O\)\).*)$/m.exec(bankCode(room)[1]), start = new Function('onLand', 'O', `const { max } = Math; ${line.replace('float t', 'let t')} return O;`), shore = t => t < 25 || t > 62, wet = t => !shore(t); // 25 格以內是腳下這一岸，62 格以外是對岸
    for (const O of [0.6, 5, 17, 24.9]) { const at = start(shore, O); assert.ok(wet(at) && at < 25 * 1.25, `${O} → ${at}`); } for (const O of [25.1, 40, 61, 63, 90]) assert.equal(start(shore, O), O); assert.equal(start(() => true, 9), 9, '這個方向沒有水：照舊');
  }
});
test('貼圖格：同一支著色器裡，一般貼圖和疊圖不能指到同一格（畫不出來、沒有錯誤訊息）；水下柱子那一支自己換格', () => {
  const units = { ...UNIT, ...FRESH_UNIT }; for (const code of [...Object.values(KINDS).flatMap(look => [freshCode(look, 0), freshCode(look, 1)]), ...Object.values(ROOMS).map(look => freshCode(look, 0)), landCode(), bankCode(true), roomCode(), bedCode(), glowCode(), legsCode(), mirrorCode(SKY_SHADERS)]) for (const [, type, list] of code.join('\n').matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g)) for (const name of list.split(',').map(v => v.trim().replace(/\[.*/, ''))) if (Object.hasOwn(units, name)) assert.match(type, /^sampler/, `${name} 和貼圖撞名，型別是 ${type}：每次進圖顯示卡多一次錯誤`);
  const own = {}, u = name => name; tellLegs({ useProgram() {}, uniform1i: (at, v) => { own[at] = v; }, uniform1iv: (at, v) => { own[at] = v; } }, { p: {}, u: new Proxy({}, { get: (_, k) => u(k) }) });
  for (const [who, code, units] of [...Object.entries({ ...KINDS, 室內: ROOMS.canal }).flatMap(([k, look]) => (look.room ? [0] : [0, 1]).map(rain => [`${k} ${rain}`, freshCode(look, rain), {}])), ['水底', bedCode(), {}], ['光', glowCode(), {}], ['柱子', legsCode(), own]]) {
    const text = code.join('\n'), used = [...text.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?(sampler\w+)\s+([^;]+);/g)].flatMap(([, type, list]) => list.split(',').map(n => [n.trim().replace(/\[.*/, ''), type])).filter(([n]) => text.split(new RegExp(`\\b${n}\\b`)).length > (code.every(c => c.includes(n)) ? 3 : 2)), at = {};
    for (const [n, type] of used) for (const unit of [units[n] ?? FRESH_UNIT[n] ?? UNIT[n]].flat()) { assert.notEqual(unit, undefined, `${who} ${n} 沒有指定貼圖格`); assert.ok((at[unit] ??= type) === type, `${who} 第 ${unit} 格：${at[unit]} 和 ${type}`); }
  }
});
test('編好的程式留著接用：河到河一支都不編、換成湖只多水面那兩支、關掉再打開也不編；瀏覽器收回顯示卡重來才整組重編；編壞的不留，下一張圖再試一次', async () => {
  const g = visit('prt_fild08'), go = async name => { g.sea.leave(); g.enter(name); assert.ok((await g.ready()).live, name); return g.programs(); }, river = await go('prt_fild08'); assert.ok(river >= 8, `一組 ${river} 支`);
  assert.equal(await go('prt_fild05'), river, '河到河'); assert.equal(await go('pay_fild01'), river + 2, '河到湖'); assert.equal(await go('prt_fild08'), river + 2, '再回到河');
  g.set.mode = 'off'; g.run(200, 50); g.set.mode = 'std'; assert.ok((await g.ready()).live); assert.equal(g.programs(), river + 2, '關掉再打開'); g.live.clear(); g.sea.lost(); assert.ok((await g.ready()).live); assert.equal(g.programs(), river, '舊的都作廢了');
  const bad = visit('prt_fild08'), ask = bad.gl.getProgramParameter; let broken = true; bad.gl.getProgramParameter = (p, k) => (k === 'ACTIVE_UNIFORMS' ? ask(p, k) : !(broken && p.text.includes('uBank'))); bad.enter(); await until(() => { bad.frame(); return bad.sea.diagnostics().failed; }); bad.sea.leave(); broken = false; bad.enter(); assert.ok((await bad.ready()).live); assert.equal(bad.programs(), river, '上一次編壞的那支重編');
});
// 放最後：createSky 之後，整個模組都有天空可以映
test('和海面共用一套，海面自己的兩件事不套到淡水：海平線的霾（霧照遊戲自己的遠近）、一般俯視時換掉的天色（倒影照舊映天空自己）', async () => {
  createSky({ load: async () => null }); const g = visit(), of = n => g.calls.filter(c => c[1]?.n === n); g.enter(); await g.ready(); g.run(200, 50); const [, , U] = of('U').at(-1); near(U[AT.uTk + 3], 1, 1e-6, '霧從幾格開始'); near(1 / U[AT.uTl + 3], 1, 1e-6, '到幾格全是霧');
  g.set.misty = true; const rim = (on, air) => { setHorizon(on); setAir(air); try { g.frame(300); return of('uF').at(-1)[2][43]; } finally { setHorizon(false); setAir(false); } }; assert.deepEqual([rim(false, false), rim(true, false), rim(true, true)], [0, 1, 0], '地圖邊：只有空拍機看得到天邊時，水才跟旁邊的地一起淡（遠處照遊戲的霧，不先變灰）；俯視、沉浸照舊'); g.set.misty = false;
  let sky = 0; for (let i = 0; i < 9; i++) { g.frame(300); sky += of('uZenith').length; assert.equal(of('uAmb').length, 0); } assert.ok(sky > 0, '倒影有在更新'); g.sea.leave(); assert.equal(g.kinds(), '');
  const n = name => sheet(name), SALT = { sea: packOf(null, [sheet('waves', 2), sheet('height', 2), sheet('chop', 2), ...['foam', 'gust', 'splash', 'marble', 'drop', 'slap'].map(n)]), 'sea-alberta': packOf({ came: [-0.7, -0.7], top: 4.6, size: [280, 280], ships: [], walls: [] }, ['shore', 'mirror', 'tone', 'open'].map(n)) };
  const both = visit('prt_fild08', { packs: { ...PACKS, ...SALT } }), look = async () => { const out = [], next = () => { both.frame(300); out.push(...both.calls.filter(c => c[1]?.n === 'uAmb').map(c => c.slice(2, 6))); }; await until(() => { next(); return !both.sea.busy(); }); for (let i = 0; i < 9; i++) next(); both.sea.leave(); return out; };
  both.sea.enter('alberta'); assert.ok((await look()).at(-1).some(v => v > 0), '海：俯視的天色'); both.enter(); assert.deepEqual(await look(), [[0, 0, 0, 0]], '倒影那一支海和河共用：上一張圖是海，歸零一次');
});
