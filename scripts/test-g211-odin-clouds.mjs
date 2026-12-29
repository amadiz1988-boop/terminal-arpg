// 雲會飄（使用者 12/29）：飄到哪由伺服器時刻算；換天氣不跳；地上雲影和天上同一個方向。全部不開瀏覽器
import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { CLOUDS, cloudPace, cloudRide } from '../ops/ro-stack/dashboard/odin-clouds.mjs';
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
void test('雲影：表用「位置＋位移」讀，圖案要往風走，位移就得減', () => { const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8'); assert.ok(src.includes('cloudPos[0] - r.dir[0] * v') && src.includes('cloudPos[1] - r.dir[1] * v') && src.includes('r.pace * GFX.cloudScale * dt')); });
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
