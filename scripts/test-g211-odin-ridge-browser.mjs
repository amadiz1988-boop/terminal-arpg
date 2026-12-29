// G8L-211 遠山的著色器（odin-ridge.mjs）在真的 WebGL2 裡畫：假的剪影只有正東一座山（方位 80～100 度、仰角正弦 0.1），看它出現在哪裡、什麼時候不出現。
// 期望值是照幾何算的：山在離圖中央 r 格的圈上；站在圖中央看它在正東，往南走 180 格它就偏到北邊一點。每條規則一個變異，必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { RIDGES } from '../ops/ro-stack/dashboard/odin-ridge-maps.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), SOURCE = readFileSync(new URL('odin-ridge.mjs', DASH), 'utf8'), ORIGIN = 'http://ridge.test', R = RIDGES.prt_fild01[1];
const VARIANTS = { now: SOURCE }, cut = (name, from, to) => { assert.equal(SOURCE.split(from).length, 2, from); VARIANTS[name] = SOURCE.replace(from, () => to); };
cut('mirror', 'atan(p.x, p.y)', 'atan(-p.x, p.y)'); cut('still', 'vec2 p = uEye.xy + n * t;', 'vec2 p = n * t;'); cut('sea', 'float dry = 1.0 -', 'float dry = 1.0 - 0.0 *'); cut('slab', ' / max(dry, 0.02)', ''); cut('float', ` * smoothstep(0.0, ${'${RIDGE.foot}'}, h)`, ''); cut('upside', '- k) /', '+ k) /'); cut('bright', 'uHaze.rgb * s.rgb * 1.9921875', 's.rgb');
let shots = null;
async function open() {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname, own = /^\/ridge-(\w+)\.mjs$/.exec(path); if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
      try { return route.fulfill({ contentType: 'text/javascript', body: own ? VARIANTS[own[1]] : readFileSync(new URL(`.${path}`, DASH)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    return await page.evaluate(async names => {
      const S = await import('/odin-sky.mjs'), W = 360, H = 200, DEG = Math.PI / 180, canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }), out = {};
      const strip = document.createElement('canvas'); strip.width = 3072; strip.height = 96; const c = strip.getContext('2d'); c.fillStyle = 'rgb(64,64,64)'; c.fillRect(80 / 360 * 3072, (0.15 - 0.1) / 0.16 * 96, 20 / 360 * 3072, 96);
      const wet = put => { const e = new Uint8Array(8192); for (let z = 0; z < 64; z++) if (put(z)) e[(z * 64 + 63) * 2] = 255; return e; }, dry = wet(() => false), sea = wet(z => z > 8 && z < 56), half = wet(z => z < 28);
      const f = 1 / Math.tan(25 * DEG), P = new Float32Array(16); P[0] = f / (W / H); P[5] = f; P[10] = -1; P[11] = -1; P[14] = -1;
      const view = (x, z, yaw) => { const a = yaw * DEG, m = new Float32Array(16), F = [Math.sin(a), 0, Math.cos(a)], U = [0, -1, 0], X = [F[1] * U[2] - F[2] * U[1], F[2] * U[0] - F[0] * U[2], F[0] * U[1] - F[1] * U[0]]; for (let i = 0; i < 3; i++) { m[i * 4] = X[i]; m[i * 4 + 1] = U[i]; m[i * 4 + 2] = -F[i]; } const e = [x, -10, z]; for (let k = 0; k < 3; k++) m[12 + k] = -(m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2]); m[15] = 1; return m; };
      for (const name of names) {
        const mod = await import(`/ridge-${name}.mjs`), ridge = mod.createRidge({ map: () => 'prt_fild01', load: () => createImageBitmap(strip, { premultiplyAlpha: 'none' }) }); let edge = dry; S.setFarMap({ mapped: true, width: 400, height: 400, sheet: () => null, get edge() { return edge; } });
        const shoot = (x, z, yaw, m = dry) => { edge = m; gl.viewport(0, 0, W, H); gl.clearColor(0.5, 0.6, 0.7, 1); gl.clear(gl.COLOR_BUFFER_BIT); ridge.draw(gl, view(x, z, yaw), P, 9000); const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); let sum = 0, n = 0, top = 0, low = H, hole = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const o = (j * W + i) * 4; if (px[o + 3] !== 255) hole++; if (Math.abs(px[o] - 128) > 6) { n++; sum += i; top = Math.max(top, j); low = Math.min(low, j); } } const a = (sum / (n || 1) + 0.5) / W * 2 - 1; const topAt = x => { for (let j = H - 1; j >= 0; j--) if (Math.abs(px[(j * W + x) * 4] - 128) > 6) return j; return 0; }, near = Math.floor(H / 2) + 2; return { n, ridge: Array.from({ length: W }, (_, x) => topAt(x)), foot: 128 - px[(near * W + W / 2) * 4], side: Math.atan(a / P[0]) / DEG, top: Math.atan(((top + 0.5) / H * 2 - 1) / P[5]) / DEG, low: Math.atan(((low + 0.5) / H * 2 - 1) / P[5]) / DEG, hole, red: px[((Math.floor(H / 2) + 6) * W + Math.floor(W / 2)) * 4], error: gl.getError() }; };
        ridge.draw(gl, view(200, 200, 90), P, 0); for (let i = 0; i < 50 && !ridge.diagnostics().shown; i++) await new Promise(r => { setTimeout(r, 20); }); ridge.draw(gl, view(200, 200, 90), P, 1);
        out[name] = { east: shoot(200, 200, 90), north: shoot(200, 200, 0), west: shoot(200, 200, 270), sea: shoot(200, 200, 90, sea), half: shoot(200, 200, 90, half), walk: shoot(200, 20, 90) };
      }
      return out;
    }, Object.keys(VARIANTS));
  } finally { await browser.close(); }
}
const rules = {
  方位: r => { assert.ok(r.east.n > 500, '正東看得到'); assert.ok(Math.abs(r.east.side) < 1); assert.equal(r.north.n, 0); assert.equal(r.west.n, 0); },
  高低: r => { assert.ok(Math.abs(r.east.top - 5.74) < 0.6, `山頂仰角 ${r.east.top}`); assert.ok(r.east.low > -1.2, '不掉到地平線下面'); },
  顏色: r => { assert.equal(r.east.red, 0, '霧色是黑的時候山也是黑的：跟著霧色走'); assert.equal(r.east.hole, 0, '畫布的透明度沒動'); assert.equal(r.east.error, 0); },
  海: r => { assert.equal(r.sea.n, 0, '那邊是海就不放山'); },
  水邊: r => { const top = r.half.ridge.filter(Boolean), full = Math.max(...r.east.ridge); assert.ok(top.length > 20 && Math.max(...top) > full - 25, '離水遠的那頭還在'); assert.ok(Math.min(...top) < full - 8, `往水邊降下去：${top}`); },
  山腳: r => assert.ok(r.east.foot < 75, `貼著地平線的山腳沒進霧裡：${r.east.foot}`),
  走動: r => { const want = Math.atan2(R, 180) / Math.PI * 180 - 90; assert.ok(r.walk.n > 500 && Math.abs(r.walk.side - want) < 1.5, `往南走 180 格：${r.walk.side}，該是 ${want}`); },
};
for (const [name, rule] of Object.entries(rules)) void test(`遠山著色器：${name}`, { timeout: 120000 }, async () => rule((await (shots ??= open())).now));
for (const [name, variant, rule] of [['左右相反', 'mirror', '方位'], ['不跟著玩家', 'still', '走動'], ['海上也放山', 'sea', '海'], ['水邊一塊板子', 'slab', '水邊'], ['山腳浮著', 'float', '山腳'], ['上下顛倒', 'upside', '高低'], ['不跟霧色', 'bright', '顏色']]) void test(`變異 ${name} 必須紅`, { timeout: 120000 }, async () => { const r = (await (shots ??= open()))[variant]; assert.throws(() => rules[rule](r), assert.AssertionError); });
