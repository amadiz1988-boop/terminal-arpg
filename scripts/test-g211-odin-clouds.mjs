// 雲會飄（使用者 12/29）：飄到哪由伺服器時刻算；換天氣不跳；地上雲影和天上同一個方向。全部不開瀏覽器
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { CLOUDS, cloudClock, cloudPace, cloudRide, sunFlat } from '../ops/ro-stack/dashboard/odin-clouds.mjs';
import { CLOUD_GLSL, CLOUD_PHOTOS, SKY_PHOTOS, cloudsChoice, sendClouds } from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { WEATHER, boundary, segmentAt, weatherAt } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
const T = Date.UTC(2026, 11, 29, 3), MAP = 'prt_fild08', far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), top = (CLOUDS.span * cloudPace(WEATHER.storm)) / CLOUDS.low / CLOUDS.span;
function smoothRide(ride) { // 每 0.1 秒看一次，連看 8 小時（十幾次換天氣）：同一段不跳；接力完，新的那段接著當舊的
  let p = null, swaps = 0; for (let ms = T; ms < T + 8 * 3600e3; ms += 100) { const r = ride(MAP, ms); if (p) { const next = r.i !== p.i || r.at < p.at; swaps += next; assert.ok(far(r.a, next ? p.b : p.a) < top * 0.1 * 1.6 + 1e-6, `${ms} 跳了 ${far(r.a, next ? p.b : p.a)}`); assert.ok(next ? p.mix > 0.95 && r.mix < 0.05 : r.mix >= p.mix - 1e-9, `${ms} 接力 ${p.mix}→${r.mix}`); } p = r; } assert.ok(swaps > 50); }
void test('不跳：8 小時裡每一刻都接得上（含換天氣、換風向）；同一刻算幾次都一樣', () => { smoothRide(cloudRide); assert.deepEqual(cloudRide(MAP, T), cloudRide(MAP, T)); });
void test('變異：換天氣那一刻另起爐灶（沒把一段天氣湊成整數輪）會被抓到', () => assert.throws(() => smoothRide((m, ms) => { const r = cloudRide(m, ms), k = segmentAt(ms); return { ...r, a: [r.a[0] + k % 2, r.a[1]], b: [r.b[0] + k % 2, r.b[1]] }; }), assert.AssertionError));
void test('風向＝天氣的風向；暴風雨最快、多雲比晴天快、晴天很慢', () => {
  for (let ms = T; ms < T + 4 * 3600e3; ms += 61e3) assert.ok(far(cloudRide(MAP, ms).dir, weatherAt(MAP, ms).windDir) < 1e-9);
  const pace = k => far(cloudRide(MAP, T + 1000, k).a, cloudRide(MAP, T, k).a), [clear, cloudy, storm] = ['clear', 'cloudy', 'storm'].map(pace); assert.ok(clear > 0.005 && clear < 0.015 && cloudy > clear * 1.2 && storm > cloudy * 2, `${clear} ${cloudy} ${storm}`);
});
void test('往風的方向飄：每一段的位移順著風向增加', () => { const a = cloudRide(MAP, T, 'clear'), b = cloudRide(MAP, T + 1000, 'clear'); assert.equal(a.i, b.i); assert.ok((b.a[0] - a.a[0]) * a.dir[0] + (b.a[1] - a.a[1]) * a.dir[1] > 0); });
void test('雲影：表用「位置＋位移」讀，圖案要往風走，位移就得減', () => { const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8'); assert.ok(src.includes('cloudPos[0] - r.dir[0] * v') && src.includes('cloudPos[1] - r.dir[1] * v') && src.includes('r.pace * GFX.cloudScale * Math.min(0.25, Math.max(0, cloudMs - (cloudWas ?? cloudMs))')); });
void test('送值：平衡器給 0、沒有天氣＝不動只讀一次；夜景、星雲、洞穴的照片不飄；太陽方位對得上', () => {
  const sent = {}, gl = new Proxy({}, { get: (_, k) => (at, ...v) => { sent[at] = v; } }), at = new Proxy({}, { get: (_, k) => k }), sun = [0.6, -0.5, 0.62], r = cloudRide(MAP, T, 'clear');
  for (const [ride, amount] of [[r, 0], [null, 1]]) { sendClouds(gl, at, ride, T, ['clear', 'cloudy'], sun, amount); assert.deepEqual([sent.uRideW[2], sent.uRiseA[3], sent.uRiseB[3]], [0, 0, 0]); }
  sendClouds(gl, at, r, T, ['clear', undefined], sun, 0.5); assert.deepEqual([sent.uRideW[2], sent.uRiseA[3], sent.uRiseB[3]], [0.5, 1, 0]); assert.ok(Math.abs(Math.hypot(...sent.uRiseA.slice(0, 3)) - 1) < 1e-6 && Math.abs(sent.uRiseA[0] / sent.uRiseA[2] - sun[0] / sun[2]) < 1e-6);
  assert.deepEqual(Object.keys(CLOUD_PHOTOS).sort(), ['clear', 'cloudy', 'dusk', 'overcast']); for (const [k, p] of Object.entries(CLOUD_PHOTOS)) { assert.ok(SKY_PHOTOS[k], k); assert.equal(p.back.length, 21); }
});
void test('平常一個點只讀一次照片：第二段、換方位、太陽原樣都包在條件裡；?clouds=old 退回並記住', () => {
  const g = CLOUD_GLSL.join('\n'); for (const x of ['if (uRideW.x > 0.0) one.rgb = relay(', 'if (k < 1.0) c +=', 'if (k > 0.0) { vec3 a = ', '#ifndef LEAN', 'near > 0.0 ? mix(one.rgb, ringAt(', 'vCloud.z > 0.0 ? mix(one.rgb, ringAt(']) assert.ok(g.includes(x), x); assert.equal(g.split('ringAt(s,').length - 1, 4);
  const box = new Map(), store = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.deepEqual([cloudsChoice('', store), cloudsChoice('?clouds=old', store), cloudsChoice('', store), cloudsChoice('?clouds=new', store), cloudsChoice('', store)], ['new', 'old', 'old', 'new', 'new']);
});
// ── 絲滑（使用者 12/29：「不絲滑、一格一格」「畫面震動」）：照天空真的送給顯示卡的數字，算同一條視線每一格讀照片的哪裡，扣掉照片自己的轉動＝雲在天上走多少
const DIRS = [[20, 15], [130, 25], [250, 40], [320, 70]].map(([az, el]) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]; });
function look(ms, forced, sun) { // 一格：每條視線讀到的照片位置（轉回世界方位），舊的那一段；第幾段
  const sent = {}, gl = new Proxy({}, { get: (_, k) => (at, ...v) => { sent[at] = v; } }), r = cloudRide(MAP, ms, forced); sendClouds(gl, new Proxy({}, { get: (_, k) => k }), r, ms, ['clear', undefined], sun, 1);
  const [mx, my] = sent.uRide, [cos, sin] = sent.uTurn, w = sent.uChurn, off = -Math.atan2(sun[0], sun[2]);
  return { i: r.i, at: DIRS.map(d => { const qx = d[0] / Math.max(d[1], 0.05), qy = d[2] / Math.max(d[1], 0.05), k = r.churn * Math.min(2 * d[1], 1), x = d[0] - (mx + k * (Math.sin(qy * 2.3 + w[0]) + 0.5 * Math.sin(qx * 4.7 + w[1]))) * d[1], z = d[2] - (my + k * (Math.sin(qx * 2.1 + w[2]) + 0.5 * Math.sin(qy * 5.1 + w[3]))) * d[1];
    const X = x * cos + z * sin, Z = z * cos - x * sin, a = Math.atan2(X, Z) + off, h = d[1] / Math.hypot(x, z); return [Math.sin(a) / h, Math.cos(a) / h]; }) }; // 照片裡的位置（攤平）
}
function silky(ms, forced, sunAt = sunFlat, limit = 0.15) { // ms：每一格的雲時刻。相鄰兩格方向一致、和前後 5 格的中位數相差 ≤15%
  const g = ms.map(m => look(m, forced, sunAt(m))); let n = 0;
  for (const k of DIRS.keys()) { const v = g.slice(1).map((b, i) => (b.i === g[i].i ? [b.at[k][0] - g[i].at[k][0], b.at[k][1] - g[i].at[k][1]] : null)), size = v.map(p => p && Math.hypot(...p));
    for (let i = 1; i < v.length; i++) { if (!v[i] || !v[i - 1]) continue; assert.ok(v[i][0] * v[i - 1][0] + v[i][1] * v[i - 1][1] > 0, `第 ${i} 格倒退`); const near = size.slice(Math.max(0, i - 5), i + 6).filter(Boolean).sort((a, b) => a - b), mid = near[near.length >> 1]; assert.ok(Math.abs(size[i] / mid - 1) <= limit, `第 ${i} 格 ${size[i]}，前後中位數 ${mid}`); n++; } }
  return n; }
const NOON = T - T % 7200e3 + 3600e3, steady = (fps, secs, from = NOON) => Array.from({ length: fps * secs }, (_, i) => from + i * 1000 / fps); // NOON 附近太陽方位轉最快
void test('絲滑：正午、黃昏，60 格與 30 格，四種天氣各 90 秒，沒有一格倒退或忽大忽小（含接力）', () => { for (const fps of [60, 30]) for (const k of ['clear', 'cloudy', 'storm']) for (const from of [NOON, NOON + 1500e3]) assert.ok(silky(steady(fps, 90, from), k) > fps * 300); assert.ok(silky(steady(30, 600), null) > 60000); });
void test('變異：照片角度一秒才更新一次（退回的那一版）會被抓到', () => assert.throws(() => silky(steady(30, 5), 'clear', ms => sunFlat(ms - ms % 1000)), /倒退|中位數/));
void test('雲的時鐘：對時跳、頁面忙、睡著回來、平衡器降級都不跳也不倒退；最後追上伺服器時刻', () => {
  const run = (fps, server, secs = 60, nap = () => 0) => { const c = cloudClock(), out = []; let slept = 0; for (let i = 0; i < fps * secs; i++) { const t = i * 1000 / fps; slept += nap(i); out.push(c(t, server(t, slept), NOON + t + slept)); } return out; };
  for (const fps of [60, 30]) { const e = run(fps, t => NOON + t + (t > 5000 ? 400 : 0) + (t > 9000 ? 300 : 0) + (t * 7 % 9)); silky(e, 'cloudy'); assert.ok(Math.abs(e.at(-1) - (NOON + 59967 + 700)) < 60, `還差 ${e.at(-1) - NOON - 60667}`); }
  const back = run(60, (t, s) => NOON + t + (t > 11000 ? s : 0), 40, i => (i === 600 ? 300e3 : 0)); silky(back.slice(600), 'clear'); assert.ok(back[600] - back[599] > 299e3 && back.every((v, i) => !i || v > back[i - 1])); // 睡 5 分鐘：回來第一格就在對的地方，之後（伺服器時刻慢一秒才到）不跳
  const first = run(60, t => (t < 1000 ? NOON - 90e3 : NOON) + t, 3); assert.ok(Math.abs(first.at(-1) - NOON - 3000) < 60); // 手機時鐘不準，第一次收到伺服器時刻直接改
  const moved = cloudClock(); let end = 0; for (let t = 0; t < 70e3; t += 50) end = moved(t, NOON + t, NOON + t + (t > 2000 ? 3600e3 : 0)); assert.ok(Math.abs(end - NOON - 69950) < 100, `改了手機時間：差 ${end - NOON - 69950}`); // 不是睡著，是有人改手機時間：一分鐘內回到伺服器時刻
  const dt = run(60, t => NOON + t + (t > 5000 ? 400 : 0)).map((v, i, a) => (i ? v - a[i - 1] : 1000 / 60)); assert.ok(dt.every(v => v > 15.8 && v < 17.6)); // 雲影每格走的就是這個
});
void test('平衡器收的時候位移不縮（縮了雲會倒退），改成慢慢淡回照片', () => { const g = CLOUD_GLSL.join('\n'); assert.ok(!/uRideW\.z \* smoothstep|d\.y \* uRideW\.z/.test(g)); assert.ok(readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8').includes('1000 / PHOTO.fade; openAt = tick;')); });
