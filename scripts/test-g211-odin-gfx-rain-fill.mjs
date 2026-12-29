// G8L-211 雨鋪滿鏡頭看得到的範圍（使用者 12/25：「原來下雨的時候只有角色頭上那附近在下雨」；鏡頭往上飛後就沒有雨）。
// 規則一句話：鏡頭在哪裡、看哪裡、飛多高，畫面各區都有雨；雨滴固定在世界上（鏡頭走、轉頭時不跟著滑、看得見的不會換位置）；屋簷下照樣不淋雨；頂點永遠不比以前多。
// 真的 odin-gfx-rain.mjs（installRain().frame）在真的 WebGL2 裡跑，用 transform feedback 讀回每一滴落在畫面哪裡、換算回世界座標。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { rainOld } from '../ops/ro-stack/dashboard/odin-gfx-rain-old.mjs';
import { RAIN, RAIN_TIERS, buildSurface, installRain, lensOf, puddleAt, puddleDip, puddleGive, puddleMask, puddleShore, rainDrops, rainField, surfaceSteps } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { camera, rig, runShade } from './lib/odin-gfx-test-rig.mjs';

const SRC = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx-rain.mjs', import.meta.url), 'utf8');
const HERO = [100, 100]; // 平地、高度 0；鏡頭 [x, 離地, z]
const POSE = {
  '離角色 40 格、往旁邊看': { eye: [62, 14, 88], yaw: 40, pitch: -12, fov: 45 },
  '離角色 40 格、背對角色': { eye: [100, 12, 140], yaw: 0, pitch: -8, fov: 45 },
  '使用者那一幕（鏡頭遠、偏高）': { eye: [130, 34, 70], yaw: 15, pitch: -38, fov: 45 },
  '原廠角度': { eye: [100, 48, 60], pitch: -50, fov: 15 },
  '離地 30': { eye: [100, 30, 90], pitch: -65, fov: 45 },
  '離地 70': { eye: [100, 70, 92], pitch: -78, fov: 45 },
  '離地 190': { eye: [100, 190, 98], pitch: -89, fov: 45 },
  '抬頭看天': { eye: [100, 2, 90], pitch: 55, fov: 45 },
  '平視': { eye: [100, 2, 90], pitch: 0, fov: 45 },
  '狩獵近鏡頭': { eye: [100, 3, 93], pitch: -14, fov: 45 },
  '橫式': { eye: [130, 34, 70], yaw: 15, pitch: -38, fov: 45, aspect: 844 / 390 },
};
// 起飛 → 高空 → 降回：[秒, 鏡頭]（普隆德拉城鎮沉浸空拍機的走法，中間照時間內插）
const FLIGHT = [[0, [100, 48, 60], 15, 0, -50], [0.8, [100, 41, 66], 17.5, 0, -50], [2.3, [100, 17, 88], 45, 0, -53], [3.6, [100, 38, 88], 45, 0, -66], [4.6, [100, 65, 88], 45, 0, -75],
  [6.5, [100, 166, 88], 45, 0, -89], [9, [100, 190, 88], 45, 0, -89], [10.6, [100, 190, 88], 45, 21, -89], [13, [100, 176, 85], 37, 33, -85], [13.6, [100, 122, 74], 23, 19, -70], [15.2, [100, 48, 60], 15, 0, -50]];
const flyAt = t => {
  const i = Math.min(FLIGHT.length - 2, FLIGHT.findLastIndex(k => k[0] <= t)), [t0, e0, f0, y0, p0] = FLIGHT[i], [t1, e1, f1, y1, p1] = FLIGHT[i + 1], u = (t - t0) / (t1 - t0), s = u * u * (3 - 2 * u), m = (a, b) => a + (b - a) * s;
  return { eye: e0.map((v, k) => m(v, e1[k])), fov: m(f0, f1), yaw: m(y0, y1), pitch: m(p0, p1) };
};

// 每一格：{ at（毫秒）, cam, plan 其他欄位 } → 雨絲 [畫面 x, 畫面 y, 不透明度, 世界 x, 離地, 世界 z, 占幾個像素]、水花 [世界 x, z, 不透明度]；roof(x, z)：那裡屋頂多高（0＝沒有）；bump：起伏圖整張都是多少（255＝有水就是水窪）；land：地形不是平的（LAND）
const LAND = { pond: 90, hill: 110, rise: 0.4, water: { level: 2, waveHeight: 0, vertCount: 6 } }; // x＜90 在水面下 1 格、90～110 平地、＞110 是 22 度的坡（走路高度往上為正，水面高度往下為正）
async function runRain(shots, { roof = 0, src = SRC, bump = 0, land = null } = {}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(async ({ src, shots, roof, hero, bump, land }) => {
      const { installRain } = await import(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const cv = document.createElement('canvas'); cv.width = 390; cv.height = 844; const gl = cv.getContext('webgl2');
      const WebGL = { createShaderProgram(g, vs, fs) {
        const p = gl.createProgram(); for (const [type, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); }
        gl.transformFeedbackVaryings(p, ['gl_Position', 'vA'], gl.INTERLEAVED_ATTRIBS); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;
      } };
      const noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, noise); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([0, bump])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      const draw = gl.drawArrays.bind(gl), buf = gl.createBuffer(); let got = null;
      gl.drawArrays = (mode, first, n) => {
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, n * 20, gl.STREAM_READ); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf); gl.enable(gl.RASTERIZER_DISCARD);
        gl.beginTransformFeedback(gl.TRIANGLES); draw(mode, first, n); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
        got = new Float32Array(n * 5); gl.bindBuffer(gl.COPY_READ_BUFFER, buf); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, got); gl.bindBuffer(gl.COPY_READ_BUFFER, null);
      };
      const W = 200, H = 200, quad = (x0, z0, x1, z1, up) => [[x0, z0], [x1, z0], [x1, z1], [x0, z0], [x1, z1], [x0, z1]].flatMap(([x, z]) => [x, -up, z, 0, 0, 0, 0, 0, 0]);
      let t = 0; const rain = installRain({ gl, glState: { blend: [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], program: null, depthMask: true }, WebGL, Altitude: { width: W, height: H, getCellHeight: i => (!land || (i >= land.pond && i < land.hill) ? 0 : i < land.pond ? -3 : (i - land.hill) * land.rise) }, noise, now: () => t, later: f => f(), budgetMs: 1e9, water: () => land?.water });
      rain.onMap(); rain.onModels({ buffer: roof ? new Float32Array(quad(hero[0] - 20, hero[1] - 20, hero[0] + 20, hero[1] + 20, roof)) : null });
      return shots.map(({ at, view, proj, plan }) => {
        t = at; got = null; const V = Object.values(view), P = Object.values(proj), n = rain.frame({ tier: 0, target: 1.6, center: hero, wind: [0, 0], burst: 0, tint: [1, 1, 1], puddle: 0, lat: 60, ...plan, view: new Float32Array(V), proj: new Float32Array(P) });
        const world = (x, y, w) => { const v = [x / P[0] - V[12], y / P[5] - V[13], -w - V[14]]; return [0, 1, 2].map(i => (V[i * 4] * v[0] + V[i * 4 + 1] * v[1] + V[i * 4 + 2] * v[2]) * (i === 1 ? -1 : 1)); }; // 裁切座標 → [x, 離地, z]
        const px = k => [got[k] / got[k + 3] * 195, got[k + 1] / got[k + 3] * 422], streaks = [], splashes = [];
        for (let i = 0; i < n; i++) { // 雨絲第 0、1 個頂點＝頭（兩個的中間就是雨滴的位置）、第 5 個＝尾
          const k = i * 30, alpha = got[k + 4], w = got[k + 3]; if (!(alpha > 0)) { streaks.push(null); continue; }
          const mid = [0, 1].map(j => (got[k + j] + got[k + 5 + j]) / 2), a = px(k), b = px(k + 5), c = px(k + 25);
          streaks.push([mid[0] / w, mid[1] / w, alpha, ...world(mid[0], mid[1], w), Math.hypot(a[0] - b[0], a[1] - b[1]) * Math.hypot(a[0] - c[0], a[1] - c[1])]);
        }
        const S = rain.diagnostics().spots;
        for (let i = 0; i < S; i++) { const k = n * 30 + i * 120, alpha = got[k + 4]; if (!(alpha > 0)) { splashes.push(null); continue; } const a = world(got[k], got[k + 1], got[k + 3]), c = world(got[k + 10], got[k + 11], got[k + 13]); splashes.push([(a[0] + c[0]) / 2, (a[2] + c[2]) / 2, alpha, a[1]]); } // 環的對角兩個頂點
        return { n, spots: S, verts: (got?.length ?? 0) / 5, streaks, splashes };
      });
    }, { src, shots: shots.map(({ at, cam, ...plan }) => ({ at, ...camera(cam), plan })), roof, hero: HERO, bump, land });
  } finally { await browser.close(); }
}
const seen = s => s && s[2] > 0.1 && Math.abs(s[0]) < 1 && Math.abs(s[1]) < 1;
const cells = shots => { const g = Array(24).fill(0); for (const r of shots) for (const s of r.streaks) if (seen(s)) g[Math.floor((s[0] + 1) * 2) + 4 * Math.floor((s[1] + 1) * 3)]++; return g; }; // 畫面切 4 欄 × 6 列（由下往上），每區幾條看得到的雨絲
const area = r => r.streaks.reduce((a, s) => a + (seen(s) ? s[6] : 0), 0) / 390 / 844;

void test('odin-gfx-rain 鋪滿: 鏡頭離角色 40 格、飛到 190 格高、抬頭、平視、近鏡頭、橫式——畫面各區都有雨滴；以主角為中心的舊鋪法過不了', { timeout: 180000 }, async () => {
  const names = Object.keys(POSE), times = [0, 1, 2, 3, 4, 5], shots = names.flatMap(n => times.map(k => ({ at: 5000 + k * 370, cam: POSE[n] }))), out = await runRain(shots), of = (all, i) => all.slice(i * times.length, (i + 1) * times.length);
  names.forEach((n, i) => {
    const g = cells(of(out, i)), low = POSE[n].eye[1] < 5 && POSE[n].pitch < 30; // 鏡頭貼近地面：畫面最下面兩列是腳邊幾格的地，雨滴在那之前就落地了——看得到的是水花
    assert.ok(g.slice(low ? 8 : 0).every(v => v >= times.length), `${n}: rain everywhere on screen (24 regions, ${times.length} moments): ${g}`);
    if (low) assert.ok(of(out, i).every(r => r.splashes.filter(x => x && x[2] > 0.05).length >= 20), `${n}: splashes on the ground`);
  });
  const old = "at = eye.map((e, i) => e + d[i] * D)"; assert.equal(SRC.split(old).length, 2);
  const bad = await runRain(shots, { src: SRC.replace(old, 'at = [100, 8, 100]') });
  for (const n of ['離角色 40 格、背對角色', '離角色 40 格、往旁邊看', '離地 190']) assert.ok(cells(of(bad, names.indexOf(n))).filter(v => v === 0).length >= 4, `rain around the hero only: whole regions without rain (${n})`);
});

void test('odin-gfx-rain 鋪滿: 雨固定在世界上——時間停住時鏡頭走、轉頭、起飛，雨滴一動也不動；看得見的不會忽然換位置；水花也不會整批跳', { timeout: 180000 }, async () => {
  const walk = k => ({ eye: [130 + 0.25 * k, 34 - 0.1 * k, 70 + 0.2 * k], yaw: 15, pitch: -38, fov: 45 }), turn = k => ({ eye: [100, 3, 93], yaw: 1.5 * k, pitch: -14 + 0.5 * k, fov: 45 }), lift = k => flyAt(0.8 + k / 60), high = k => flyAt(9.2 + k / 30);
  const paths = { walk, turn, lift, high }, N = 16, out = await runRain(Object.values(paths).flatMap(f => Array.from({ length: N }, (_, k) => ({ at: 7000, cam: f(k) }))));
  Object.keys(paths).forEach((name, i) => {
    let same = 0, jump = 0, slide = 0, moved = 0, still = 0;
    for (let k = 1; k < N; k++) {
      const a = out[i * N + k - 1], b = out[i * N + k];
      a.streaks.forEach((p, j) => { const q = b.streaks[j]; if (!p || !q) return; const d = Math.hypot(p[3] - q[3], p[4] - q[4], p[5] - q[5]); if (d < 0.15) same++; else if (d < 4) slide++; else jump = Math.max(jump, seen(p) ? p[2] : 0, seen(q) ? q[2] : 0); });
      a.splashes.forEach((p, j) => { const q = b.splashes[j]; if (p && q && (p[2] > 0.1 || q[2] > 0.1)) Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.1 ? still++ : moved++; });
    }
    if (process.env.PEEK) console.log(name, { same, jump, slide, still, moved });
    assert.ok(same > 5000 && slide === 0, `${name}: drops stay where they are in the world (${same} still, ${slide} slid)`);
    assert.ok(jump < 0.2, `${name}: a drop only changes sides where it is faded out (${jump})`); // jump：換邊的那幾滴，換邊前後最不透明的一滴
    assert.ok(moved <= (still + moved) * 0.12, `${name}: splashes stay too (${moved} of ${still + moved} replaced)`);
  });
});

void test('odin-gfx-rain 鋪滿: 起飛 → 高空俯瞰 → 降回角色，雨一直在、密度平滑變化；每一刻的頂點都不比以前多', { timeout: 180000 }, async () => {
  const at = Array.from({ length: 152 }, (_, i) => i / 10), out = await runRain(at.map(t => ({ at: 5000 + t * 1000, cam: flyAt(t) }))), smooth = (f, k = 5) => out.map((_, i) => { const w = out.slice(Math.max(0, i - k), i + k + 1).map(f); return w.reduce((a, b) => a + b, 0) / w.length; });
  const count = smooth(r => r.streaks.filter(seen).length), ink = smooth(area);
  if (process.env.PEEK) for (let i = 0; i < at.length; i += 6) console.log(at[i].toFixed(1), flyAt(at[i]).eye.map(Math.round).join('/'), 'spots', out[i].spots, count[i].toFixed(0), (ink[i] * 100).toFixed(1));
  assert.ok(Math.min(...count) > 250, `always raining: fewest visible streaks ${Math.min(...count)}`);
  for (let i = 1; i < at.length; i++) assert.ok(Math.abs(count[i] / count[i - 1] - 1) < 0.08 && Math.abs(ink[i] - ink[i - 1]) < 0.012, `no sudden change at ${at[i]} s: ${count[i - 1]} → ${count[i]}, ${ink[i - 1]} → ${ink[i]}`);
  assert.ok(out.every(r => r.verts <= rainDrops(0, 1.6) * 30), 'never more vertices than the old rain (30 per drop)');
});

void test('odin-gfx-rain 鋪滿: 屋簷下照樣不淋雨——站在屋頂下往外看，屋頂下一滴都沒有，外面有', { timeout: 120000 }, async () => {
  const out = await runRain([0, 1, 2, 3].map(k => ({ at: 5000 + k * 410, cam: { eye: [100, 2, 112], pitch: 4, fov: 45 } })), { roof: 6 }), drops = out.flatMap(r => r.streaks).filter(s => s && s[2] > 0.02), under = s => Math.abs(s[3] - HERO[0]) < 19.9 && Math.abs(s[5] - HERO[1]) < 19.9;
  assert.equal(drops.filter(s => under(s) && s[4] < 5.95).length, 0, 'nothing falls below the roof'); assert.ok(drops.filter(s => !under(s) && seen(s)).length > 200, 'it rains outside');
  assert.ok(out.flatMap(r => r.splashes).filter(s => s && under([0, 0, 0, s[0], 0, s[1]])).every(s => s[3] > 5.9), 'splashes land on the roof, not under it');
});

// ---- 不開瀏覽器：鏡頭怎麼讀、一共畫幾個頂點 ----
void test('odin-gfx-rain lensOf: 從鏡頭矩陣讀出眼睛、畫面中央的方向、往上半個畫面（畫面中央偏一邊的分鏡也對）；沒有鏡頭（全 0、壞值）回 null', () => {
  const { view: V, proj: P } = camera({ eye: [62, 14, 88], yaw: 40, pitch: -12, fov: 45 }); P[8] = 0.3; P[9] = -0.2; // 分鏡小格：光軸不在畫面中央
  const L = lensOf(V, P), clip = p => { const w = [p[0], -p[1], p[2], 1], e = [0, 1, 2, 3].map(i => V[i] * w[0] + V[i + 4] * w[1] + V[i + 8] * w[2] + V[i + 12] * w[3]); return [(P[0] * e[0] + P[8] * e[2]) / -e[2], (P[5] * e[1] + P[9] * e[2]) / -e[2], -e[2]]; };
  L.eye.forEach((v, i) => assert.ok(Math.abs(v - [62, 14, 88][i]) < 1e-4, `eye ${L.eye}`)); assert.ok(Math.abs(L.aspect - 390 / 844) < 1e-6);
  for (const [y, z] of [[0, 10], [1, 10], [-1, 40], [0.5, 3]]) { const [sx, sy, w] = clip(L.eye.map((e, i) => e + (L.d[i] + L.u[i] * y) * z)); assert.ok(Math.abs(sx) < 1e-4 && Math.abs(sy - y) < 1e-4 && Math.abs(w - z) < 1e-3, `half screens up ${y} at depth ${z}: ${[sx, sy, w]}`); }
  for (const bad of [new Float32Array(16), Array(16).fill(Number.NaN), P.map((v, i) => (i === 5 ? -v : v))]) assert.equal(lensOf(V, bad), null);
});

void test('odin-gfx-rain 鋪滿: 一格在畫面上永遠一樣大——換鏡片（15°／45°）、飛高都不變；地面擋在前面才往鏡頭靠', () => {
  const size = c => { const { view, proj } = camera(c), L = lensOf(view, proj), f = rainField(L, () => 0); return f.boxes.map(b => L.F / Math.hypot(...b.at.map((v, i) => v - L.eye[i]))); }, want = RAIN.layers.map(l => l.scale);
  for (const n of ['離地 70', '離地 190', '抬頭看天', '使用者那一幕（鏡頭遠、偏高）']) size(POSE[n]).forEach((v, i) => assert.ok(Math.abs(v / want[i] - 1) < 1e-3, `${n} layer ${i}: ${v}`));
  size(POSE['原廠角度']).forEach((v, i) => assert.ok(v >= want[i] - 1e-6 && v < 0.2, `layer ${i} in front of the ground: ${v}`));
  size(POSE['狩獵近鏡頭']).forEach((v, i) => assert.ok(v > want[i], `close to the ground: nearer, layer ${i} ${v}`));
  const share = c => { const { view, proj } = camera(c); return rainField(lensOf(view, proj), () => 0).share; }, up = POSE['離地 190'], flat = POSE['平視'], land = { aspect: 844 / 390 };
  assert.ok(Math.abs(share(up) / share(flat) - 1.25) < 0.01, '直式正往下看：雨絲看起來變短，滴數多兩成五'); assert.equal(share({ ...up, ...land }), share({ ...flat, ...land }), '橫式本來就多，不再加');
});

void test('odin-gfx-rain 鋪滿: 每一級、每種雨量、每個鏡位，頂點都不超過以前（每滴 30）；遠層水花（L2、L3 沒有）少一截；地面太遠不撒水花', () => {
  assert.ok(RAIN.verts.streak + RAIN.splash.most * RAIN.verts.splash <= 30, 'worst case per drop'); const s = [];
  for (const [name, cam] of Object.entries(POSE)) for (let tier = 0; tier < RAIN_TIERS.length; tier++) for (const target of [0.35, 1, 1.6]) {
    let verts = 0; const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k === 'drawArrays' ? (m, f, n) => { verts = n; } : k === 'isEnabled' ? () => false : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => ({})) });
    const r = installRain({ gl, glState: { blend: [], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude: { width: 4, height: 4, getCellHeight: () => 0 }, noise: {}, now: () => 0, later: f => f(), budgetMs: 1e9 });
    const n = r.frame({ tier, target, center: HERO, wind: [0, 0], burst: 0, ...camera(cam) }), d = r.diagnostics(), most = rainDrops(tier, target);
    assert.equal(verts, n * 6 + d.spots * 24); assert.ok(n <= most && n >= most * 0.3 && verts <= most * 30, `${name} L${tier} rain ${target}: ${n} of ${most} drops, ${verts} vertices`);
    if (/190|抬頭/.test(name)) assert.equal(d.spots, 0, `${name}: no splashes where nobody can see them`);
    if (name === '平視' && target === 1.6) s[tier] = d.spots / most;
  }
  assert.ok(Math.abs(s[1] / s[0] - 1) < 0.02 && s[2] < s[1] * 0.75 && Math.abs(s[3] / s[2] - 1) < 0.03, `far splashes only at L0, L1: ${s}`);
});

// ---- 水窪從上面看（同一次改的；斜看與水位在 test-g211-odin-gfx-rain.mjs「水窪」） ----
void test('odin-gfx-glsl 水窪從上面看: 像薄薄一層水——比旁邊的濕地暗一點、偏冷，中間映天多、靠邊看得到石頭；從水邊外面掃到最深，沒有一處比旁邊亮（沒有白描邊、不像發亮的煙），也不會黑成一灘', { timeout: 120000 }, async () => {
  const light = { // 普隆德拉 12/24 20:27 暴雨、12/22 19:09 下雨時真的送進著色器的數字
    night: { sun: [0.145, 0.139, 0.139], sky: [0.497, 0.56, 0.705], tint: [0.591, 0.653, 0.805] }, day: { sun: [0.327, 0.282, 0.222], sky: [0.553, 0.585, 0.656] },
  };
  const bumps = Array.from({ length: 27 }, (_, i) => 125 + i * 5), at = b => bumps.indexOf(b), base = { mode: 5, a: 0.8, bake: [255, 255, 128], c: [0.5, 0.45, 0.4], wet: 1 }, Y = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; // 起伏 125（乾）→ 145 起泡濕 → 163 起淹水 → 255 最深（這張雜訊圖只有一點，最深處雲也最亮）
  const out = await runShade(Object.values(light).flatMap(l => [{ ...base, ...l, noise: [0, 255, 0] }, ...bumps.map(b => ({ ...base, ...l, noise: [0, b, 0], pud: [1, 0, 0, 0] }))]));
  Object.keys(light).forEach((when, i) => {
    const [wet, ...px] = out.slice(i * (bumps.length + 1), (i + 1) * (bumps.length + 1)), k = px.map(c => Y(c) / Y(wet)), cool = c => c[2] / c[0], say = `${when} ${k.map(x => x.toFixed(2)).join(' ')}`; if (process.env.PEEK) console.log(say);
    assert.deepEqual(px[at(140)], wet, 'outside the soaked rim: the ground as it was');
    assert.ok(k.every(x => x <= 1.005), `never brighter than the ground around it: ${say}`); // 12/29 遷移：以前水面 1.05～1.45 倍、水邊再亮一線
    assert.ok(k.every(x => x > 0.8), `not a black stain either: ${say}`); // 12/25 中控：不能只是一灘黑影
    assert.ok(cool(px[at(255)]) > cool(wet) + 0.1 && cool(px[at(200)]) > cool(wet) + 0.1, `cooler: the sky is in it ${say}`);
    assert.ok(k[at(255)] > k[at(185)] + 0.05 && Math.abs(k[at(180)] - 0.87) < 0.03, `more sky in the middle, the stones near the edge ${say}`); // 12/29 遷移：泡濕圈 0.83→0.87
    for (let n = 1; n < k.length; n++) assert.ok(Math.abs(k[n] - k[n - 1]) < 0.06, `soft edge, no line: ${say}`); // 起伏差 5＝地上約 0.2～0.4 格
  });
});

// ---- 只積在平地（中控 12/29：崖面、斜坡、河床、岸邊浸水處都有一片白） ----
void test('odin-gfx-rain 水窪只積在平地: 扣多少的規則——平地 0、4 度少一點、10 度以上與水面下再滿也淹不到；沒有水的圖不看高度；夜裡映光照原本', () => {
  const rise = deg => 2 * Math.tan(deg * Math.PI / 180), dip = deg => puddleDip(0, rise(deg), 0, 0, 0, 1e9), drowned = d => puddleMask(1 + 0.07 - d, 1) === 0; // 0.07：石縫最多再低這麼多（g211Low）
  assert.equal(dip(0), 0); assert.ok(dip(4) > 0.05 && dip(4) < 0.1 && dip(8) > 0.25 && !drowned(dip(8)) && drowned(dip(10)) && drowned(dip(60)), `${[4, 8, 10, 60].map(dip)}`);
  for (const [a, b, c, d] of [[rise(8), 0, 0, 0], [0, 0, rise(8), 0], [0, 0, 0, rise(8)]]) assert.ok(Math.abs(puddleDip(a, b, c, d, 0, 1e9) - dip(8)) < 1e-9, 'any direction');
  const shore = puddleShore({ level: 5.6, waveHeight: -0.4, vertCount: 6 }); assert.ok(Math.abs(shore - 4.2) < 1e-9, '水面 5.6、浪 0.4、再高一格'); assert.ok(puddleDip(0, 0, 0, 0, -4.2, shore) < 1e-9); assert.ok(drowned(puddleDip(-4.7, -4.7, -4.7, -4.7, -4.7, shore)), 'half a cell above the waves: already none');
  for (const none of [null, undefined, { level: 5.6, waveHeight: 0, vertCount: 0 }, { waveHeight: 0, vertCount: 6 }]) assert.equal(puddleShore(none), 1e9);
  assert.deepEqual(puddleGive(1, null, [0, 0, 0]), [1, 1e9, 0.1, 0.95]); const night = puddleGive(0.5, null, [-0.67, -0.6, -0.4]); assert.ok(night[0] === 0.5 && Math.abs(night[2] - 0.45) < 1e-9 && Math.abs(night[3] - 0.7) < 1e-9, `night: ${night}`);
  const flat = () => 0, hill = i => i * 0.3; assert.equal(puddleAt(3.5, 3.5, 1, 1, flat, 1e9), 1); assert.equal(puddleAt(3.5, 3.5, 1, 1, hill, 1e9), 0); assert.equal(puddleAt(3.5, 3.5, 1, 1, () => -5, 4.2), 0); assert.equal(puddleAt(3.5, 3.5, 0, 1, flat, 1e9), 0); // 腳步
  // 整套裝起來：這張圖的水面高度真的送到地面著色器，換到沒有水的圖就收回；多斜由頂點法線來
  const MapRenderer = { currentMap: 'prt_fild08.gat', water: { level: 9.4, waveHeight: 0, vertCount: 6 } }, g = rig({ io: { MapRenderer } }), sent = () => { g.Ground.init(g.gl, {}); g.gfx.forceWeather('rain'); g.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); g.frame(); return g.u4f.filter(([n]) => n === 'uG211Pud').at(-1)[1]; };
  const field = sent(); assert.ok(field[0] === 1 && Math.abs(field[1] - 8.4) < 1e-9 && field[2] === 0.1 && field[3] === 0.95, `${field}`); MapRenderer.water = null; assert.equal(sent()[1], 1e9); assert.ok(g.programs.ground.vs.includes('vG211Need = g211Need(aPosition, aVertexNormal);'));
});

void test('odin-gfx-glsl 水窪只積在平地: 斜坡、牆、河床、岸邊浸水的一截，和沒有水窪時逐點相同（俯視、平視都是）；平地照積；水位 0（晴天、雨停乾了）怎樣都不變', { timeout: 120000 }, async () => {
  const base = { mode: 5, a: 0.8, bake: [255, 255, 128], c: [0.5, 0.45, 0.4], wet: 1, noise: [0, 255, 0] }, views = { above: [0.5, -50, 0.5], slanted: [60, -3, 0.5] }, water = level => ({ level, waveHeight: 0, vertCount: 6 }), tilt = deg => 1 - Math.cos(deg * Math.PI / 180);
  const none = { '10 度': { tilt: tilt(10) }, '22 度': { tilt: tilt(22) }, 牆: { tilt: 1 }, 河床: { water: water(-2) }, 水邊半格: { water: water(0.5) } }, wet = { 平地: {}, '4 度': { tilt: tilt(4) }, 比水面高一格: { water: water(1) } }, all = { ...none, ...wet };
  for (const [name, eye] of Object.entries(views)) {
    const list = Object.values(all), out = await runShade([{ ...base, eye }, ...list.map(c => ({ ...base, ...c, eye, pud: [1, 0, 0, 0] })), ...list.map(c => ({ ...base, ...c, eye, pud: [0, 0, 0, 0] }))]), [bare, ...px] = out;
    Object.keys(all).forEach((k, i) => { if (k in none) assert.deepEqual(px[i], bare, `${name}, ${k}: no puddle`); else assert.notDeepEqual(px[i], bare, `${name}, ${k}: water`); assert.deepEqual(px[list.length + i], bare, `${name}, ${k}: level 0 changes nothing`); });
  }
  const dip = puddleDip(0, 2 * Math.tan(0.1), 0, 0, 0, 1e9), [a, b] = await runShade([{ ...base, tilt: 1 - Math.cos(0.1), pud: [1, 0, 0, 0] }, { ...base, water: water(1 - dip), pud: [1, 0, 0, 0] }]); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= 1 / 255, `the shader and the JS take off the same: ${a} / ${b}`));
});

void test('odin-gfx-rain 水窪只積在平地: 落地表記著每一格扣多少，屋頂旗標不受影響；雨打的雙環只在平地的水窪，坡上、水裡和沒有水窪時一模一樣', { timeout: 120000 }, async () => {
  const up = i => (i < LAND.pond ? -3 : i >= LAND.hill ? (i - LAND.hill) * LAND.rise : 0), W = 130, H = 40, shore = puddleShore(LAND.water), slab = (a, b, y) => [[a, 5], [b, 5], [b, 9], [a, 5], [b, 9], [a, 9]].flatMap(([x, z]) => [x, -y(x), z, 0, 0, 0, 0, 0, 0]), roof = [...slab(95, 99, () => 4), ...slab(118, 122, x => up(x) + 0.5)] /* 第二塊：坡上離地很低的東西，不是屋頂 */, it = surfaceSteps(W, H, up, new Float32Array(roof), 600, shore); let r, stops = 0; while (!(r = it.next()).done) stops++;
  const at = (x, z) => r.value[(z * W + x) * 2 + 1], plain = buildSurface(W, H, up, new Float32Array(roof)); assert.equal(stops, Math.floor(H / 16) + 1, 'no extra pauses');
  assert.equal(at(100, 20), 0); assert.equal(at(97, 7), 1, 'roof'); assert.ok(at(120, 7) < 0.5, 'a low thing on the slope is no roof'); for (const x of [50, 89, 90, 120, W - 1]) assert.ok(at(x, 20) > 0.43 && at(x, 20) < 0.5, `x ${x}: ${at(x, 20)} — no puddle, and never mistaken for a roof`); assert.ok(at(0, 0) > 0.43 && at(100, 0) === 0 && at(100, H - 1) === 0, 'map edges');
  r.value.forEach((v, k) => { if (k % 2 === 0) assert.equal(v, plain[k], 'heights as before'); else assert.equal(v > 0.5, plain[k] > 0.5, 'the same roofs as before'); });
  const shots = [0, 1, 2, 3].map(k => ({ at: 5000 + k * 410, cam: { eye: [100, 30, 90], pitch: -65, fov: 45, aspect: 844 / 390 }, puddle: 1 })), land = LAND, [dry, wet] = [await runRain(shots, { land }), await runRain(shots, { land, bump: 255 })];
  const rings = (o, on) => o.flatMap(s => s.splashes.map((p, i) => (p && p[2] > 0.02 && on(p[0]) ? `${i}:${p.map(v => v.toFixed(3))}` : null)).filter(Boolean)), flat = x => x > 92 && x < 108, off = x => x < 88 || x > 113;
  assert.ok(rings(dry, off).length > 60 && rings(dry, flat).length > 60, `${rings(dry, off).length} off, ${rings(dry, flat).length} on the flat`); assert.deepEqual(rings(wet, off), rings(dry, off), 'on the slope and in the water: rings as on dry ground'); const share = rings(wet, flat).length / rings(dry, flat).length; assert.ok(share < 0.75, `on the flat: fewer, bigger, doubled (${share})`);
});

// ---- 退回以前的雨（?rain=old） ----
void test('odin-gfx ?rain=old: 預設是鋪滿的雨；old 退回、new 開回來，記在這支手機；不給存（無痕）時只照網址', () => {
  const kept = new Map(), store = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  assert.equal(rainOld('', store), false); assert.equal(rainOld('?rain=1', store), false); assert.equal(kept.size, 0);
  assert.equal(rainOld('?a=1&rain=old', store), true); assert.equal(rainOld('', store), true, 'going back is remembered');
  assert.equal(rainOld('?rain=new', store), false); assert.equal(rainOld('', store), false, 'and so is the new rain');
  const sealed = { getItem() { throw new Error('private'); }, setItem() { throw new Error('private'); } };
  assert.equal(rainOld('?rain=old', sealed), true); assert.equal(rainOld('', sealed), false);
});

void test('odin-gfx ?rain=old: 整套裝起來真的換成以前那支雨；雨量（雨聲、煙、水花看這個）照走；水窪水位和新的一樣', () => {
  const keep = ['document', 'location'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const play = search => {
    Object.defineProperty(globalThis, 'location', { value: { search }, configurable: true });
    const EffectManager = { add() {}, render() {} }, r = rig({ io: { hero: () => ({ position: [50, 50, 0] }), EffectManager } }); r.Ground.init(r.gl, {});
    r.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); r.gfx.forceWeather('storm'); for (let i = 0; i < 2; i++) { r.frame(); EffectManager.render(r.gl, null, null, null, 1, false); }
    const sent = list => list.some(([n]) => n === 'uTier'); // 新的雨送 3 個數、以前的送 4 個
    return { now: sent(r.u3f), old: sent(r.u4f), amount: r.gfx.diagnostics().rain.amount, pool: r.u4f.filter(([n]) => n === 'uG211Pud').at(-1)[1] };
  };
  try {
    Object.defineProperty(globalThis, 'document', { value: { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) }, configurable: true });
    const now = play(''), old = play('?rain=old');
    assert.deepEqual([now.now, now.old, old.now, old.old], [true, false, false, true]); assert.ok(now.amount > 0 && now.pool[0] > 0.5); assert.deepEqual(old.pool, now.pool);
  } finally { for (const [k, d] of keep) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
});
