// G8L-211 光裡的浮塵（工作單 g211-light-motes；使用者 12/23：「如果这个玻璃有这个光晕的时候，就会有，就一定会有」「要很亮的地方才看得到」）。
// 規則（期望值出處＝工作單「怎樣算完成」）：
// 1 玻璃上沒有光暈＝0 顆、畫面和沒有這個功能逐像素相同；有光暈＝一定有，光暈越強越明顯；平衡器第 0～4 級都有，越低級只會更少。
// 2 只在光暈附近、後面暗的地方看得見；細、少（碰到不到 1% 的畫面）；只會加亮。
// 3 不多一趟、不多一張圖：和合成同一次繪製。（12/24 FPS-L1 省力玻璃：全畫面合成換成精簡的那支之後，浮塵是緊接在後面的另一筆——同一張畫布、還是不多一趟；舊玻璃（退回開關）照舊同一筆。）
// 4 在空氣裡、不是黏在玻璃上：鏡頭一轉，灰塵跟著景物走；自己慢慢飄。
// node：假 GL 數頂點；瀏覽器：真 Chromium（SwiftShader WebGL2）＋出貨的 odin-glass.mjs，和「顆數改 0」的同一版同一刻相減。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { KNOBS } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { GAME_DAY, GAME_EPOCH, environment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8');
const T = h => { const [a, b] = h.split(':').map(Number); return GAME_EPOCH + (4100 + (a + b / 60) / 24) * GAME_DAY; };
const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length - 1, 1, `${file}: the text is there once: ${from}`); return s.replace(from, () => to); };
async function load(file, source = read(file)) {
  const dir = mkdtempSync(join(tmpdir(), 'glass-motes-')), f = join(dir, file), root = pathToFileURL(DASH).href;
  try { writeFileSync(f, source.replaceAll("from './", `from '${root}/`)); return await import(pathToFileURL(f).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}
// 平視鏡頭（沉浸、空拍）：面向方位角 deg（北 0、東 90），往下看 pitch 度，站在主角附近
const PROJ = [5.24, 0, 0, 0, 0, 2.414, 0, 0, 0, 0, -1.002, -1, 0, 0, -2, 0]; // 直式、45° 鏡片
function cam(deg, pitch = 0, E = [200, -8, 200]) {
  const a = deg * Math.PI / 180, p = pitch * Math.PI / 180, R = [Math.cos(a), 0, -Math.sin(a)], F = [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)], U = [Math.sin(a) * Math.sin(p), -Math.cos(p), Math.cos(a) * Math.sin(p)], dot = v => v.reduce((s, x, i) => s + x * E[i], 0);
  return [R[0], U[0], -F[0], 0, R[1], U[1], -F[1], 0, R[2], U[2], -F[2], 0, -dot(R), -dot(U), dot(F), 1];
}
const sunAz = h => environment('prontera', T(h)).sun.az;
const LEVELS = KNOBS.glassFine.map((fine, level) => ({ level, fine, air: KNOBS.glassAir[level] }));

// ---- node：這一幀合成那一次畫幾個頂點 ----
const program = () => ({ attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) });
function counted(mod, { at, weather, wet = 0, map = 'prontera', yaw = sunAz(at), fine = 1, air = 1, lean }) { // lean：false＝退回舊玻璃；沒給＝預設（省力玻璃）
  let t = 1000, id = 0, list = [], active = [], calls = [], textures = 0;
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844, canvas: { width: 390, height: 844 } }, { get: (o, k) => k in o ? o[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : k === 'drawArrays' ? (_m, _f, n) => calls.push(n) : k === 'isEnabled' ? () => false : ['getExtension', 'getParameter'].includes(k) ? () => null : k === 'createTexture' ? () => ({ id: ++textures }) : () => ({ id: ++id }) });
  const Post = { register(m) { list.push(m); m.init(); }, clean() { list = []; }, beforeRenderPass() {}, afterRenderPass() {}, render(g) { for (const m of active) m.render(g, 'scene', null); } };
  const g = mod.installGlass({ gl, PostProcess: Post, Damage: { render() {} }, createProgram: program, map: () => map, now: () => t, clock: () => T(at), camera: () => cam(yaw), projection: () => PROJ, fine: () => fine, air: () => air, ...(lean === undefined ? {} : { lean: () => lean }) });
  g.force({ ms: T(at), weather, wet }); for (let i = 0; i < 5; i++) { t += 40; calls = []; active = list.filter(m => m.isActive()); Post.render(gl); }
  const D = g.diagnostics(); return { motes: D.motes, passes: calls.length, extra: calls.filter(n => n === 6 + 3 * D.motes || n === 3 * D.motes).length === 1 && D.motes ? 3 * D.motes : calls.some(n => n % 6) ? NaN : 0, textures };
}
function nodeChecks(mod) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); };
  for (const [name, o] of Object.entries({ 陰天: { at: '12:00', weather: 'cloudy' }, 晴朗的夜: { at: '23:00', weather: 'clear' }, 洞穴: { at: '12:00', weather: 'clear', map: 'prt_sewb1' }, 白天下雪: { at: '12:00', weather: 'snow' }, 白天下雨玻璃濕: { at: '12:00', weather: 'cloudy', wet: 1 }, 晴天背對太陽: { at: '07:30', weather: 'clear', yaw: sunAz('07:30') + 180 } })) { const n = counted(mod, o); ok(n.motes === 0 && !(n.extra > 0), `${name}: no halo, ${JSON.stringify(n)}`); }
  for (const [name, o] of Object.entries({ 早晨迎光: { at: '07:30', weather: 'clear' }, 正午: { at: '12:00', weather: 'clear' }, 沙天背對太陽但玻璃還有淡淡的光暈: { at: '07:30', weather: 'sand', yaw: sunAz('07:30') + 180 } })) {
    const L = LEVELS.map(l => counted(mod, { ...o, ...l })); ok(L.every(n => n.motes >= 60 && n.motes <= 400 && n.extra === 3 * n.motes), `${name}: a halo but no dust ${JSON.stringify(L)}`); ok(L.every((n, i) => !i || n.motes <= L[i - 1].motes) && L[4].motes < L[0].motes, `${name}: lower levels draw less ${L.map(n => n.motes)}`); }
  const noon = counted(mod, { at: '12:00', weather: 'clear', lean: false }); ok(noon.passes === 1, `the old pane: the composite alone, the sun is too high for the light map (${noon.passes})`);
  const lean = counted(mod, { at: '12:00', weather: 'clear' }); ok(lean.passes === 3 && lean.extra === 3 * lean.motes, `the lean pane: the small maps, the composite, then the dust as one draw (${JSON.stringify(lean)})`); // 省力玻璃：小圖、精簡合成、浮塵一筆（正午平視，太陽離畫面太遠：光圖不畫，12/24）
  return bad;
}
void test('浮塵（node）：沒有光暈＝0 顆；有光暈＝第 0～4 級都有、越低級越少；和合成同一次繪製，不多一趟', async () => { assert.deepEqual(nodeChecks(await load('odin-glass.mjs')), []); });

// ---- 瀏覽器：真 WebGL；同一刻「有」減「顆數改 0」 ----
const ORIGIN = 'http://motes.test', CW = 300, CH = 650, ZERO = ['  motes: 260,', '  motes: 0,'];
async function measure(served = {}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 700 } }), errors = [];
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (/INVALID_|error/i.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname.slice(1), file = path.replace(/^none\//, '');
      if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,"><canvas></canvas><canvas></canvas>' });
      let body = served[file] ?? read(file); if (path === 'none/odin-glass.mjs') body = body.replace(/ {2}motes: \d+,/, ZERO[1]);
      return route.fulfill({ contentType: 'text/javascript', body });
    });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ CW, CH, PROJ, SHOTS }) => {
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js'), S = { t: 0, view: null, fine: 1, air: 1 };
      async function make(root, canvas) {
        const { installGlass } = await import(`${root}/odin-glass.mjs`); canvas.width = CW; canvas.height = CH; const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
        let tex = null; const mods = [], Post = { register(m) { mods.push(m); }, clean() {}, beforeRenderPass(g) { g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, CW, CH); }, afterRenderPass() {}, render(g) { for (const m of mods) if (m.isActive()) m.render(g, tex, null); } };
        const glass = installGlass({ gl, PostProcess: Post, Damage: { render() {} }, createProgram: createShaderProgram, map: () => 'prontera', now: () => S.t, clock: () => S.ms, camera: () => S.view, projection: () => PROJ, fine: () => S.fine, air: () => S.air, hero: () => [0.5, -9] });
        // 景：一片灰（0～255）；lamp＝那裡一塊亮黃（燈火的光暈從畫面上真的亮著的燈來；濕玻璃的太陽光暈要太陽那一點沒被擋住才有）
        const scene = (grey, lamp) => { const a = new Uint8Array(CW * CH * 4); for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) a.set(lamp && Math.abs(x - lamp[0]) < 14 && Math.abs(y - lamp[1]) < 14 ? [255, 235, 150, 255] : [grey, grey, grey, 255], (y * CW + x) * 4);
          gl.activeTexture(gl.TEXTURE0); if (tex) gl.deleteTexture(tex); tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, a); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); };
        const px = () => { const a = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
        return { glass, scene, frame: () => Post.render(gl), px, error: () => gl.getError() };
      }
      const [c1, c2] = document.querySelectorAll('canvas'), A = await make('', c1), B = await make('/none', c2), res = {}, flare = {};
      const diff = () => { const a = A.px(), b = B.px(), hit = []; let sum = 0, darker = 0; for (let i = 0; i < a.length; i += 4) { let d = 0; for (let k = 0; k < 3; k++) { const e = a[i + k] - b[i + k]; if (e < -1) darker++; d = Math.max(d, Math.abs(e)); } if (d) { sum += d; hit.push([i / 4 % CW, Math.floor(i / 4 / CW), d]); } } return { sum, darker, hit }; };
      for (const [name, o] of Object.entries(SHOTS)) {
        S.t += 100000; Object.assign(S, { ms: o.ms, view: o.views[0], fine: o.fine ?? 1, air: o.air ?? 1 });
        for (const G of [A, B]) { G.glass.force({ ms: o.ms, weather: o.weather, wet: o.wet ?? 0 }); G.scene(o.grey ?? 25, o.lamp); }
        const step = ms => { S.t += ms; A.frame(); B.frame(); }; for (let i = 0; i < 5; i++) step(250); // 剛回到風景要 0.8 秒淡入
        res[name] = [diff()]; flare[name] = A.glass.params().flare; for (const v of o.views.slice(1)) { S.view = v; step(1); res[name].push(diff()); } if (o.later) { step(o.later); res[name].push(diff()); }
      }
      return { res, flare, gl: [A.error(), B.error()] };
    }, { CW, CH, PROJ, SHOTS });
    return { ...out, errors };
  } finally { await browser.close(); }
}
const AM = sunAz('07:30'), SHOTS = {
  ...Object.fromEntries(['05:49', '05:54', '06:00', '07:30'].map(h => [`日出 ${h}`, { ms: T(h), weather: 'clear', views: [cam(AM)] }])), // 太陽剛露臉 → 升起：光暈越來越強
  亮的背景: { ms: T('07:30'), weather: 'clear', views: [cam(AM)], grey: 215 },
  最低一級: { ms: T('07:30'), weather: 'clear', views: [cam(AM)], fine: 0, air: 0 },
  轉鏡頭: { ms: T('07:30'), weather: 'clear', views: [cam(AM), cam(AM + 2)], later: 900 },
  陰天: { ms: T('12:00'), weather: 'cloudy', views: [cam(AM)] }, 晴朗的夜: { ms: T('23:00'), weather: 'clear', views: [cam(0)] },
  夜霧沒有燈: { ms: T('23:00'), weather: 'fog', wet: 1, views: [cam(0)] }, 夜霧有燈: { ms: T('23:00'), weather: 'fog', wet: 1, lamp: [60, 80], views: [cam(0)] },
  雨後太陽: { ms: T('17:20'), weather: 'clear', wet: 1, lamp: [150, Math.round((0.5 + PROJ[5] / 2 * Math.tan(environment('prontera', T('17:20')).sun.elev * Math.PI / 180)) * CH)], views: [cam(sunAz('17:20'))] },
  雨後太陽被房子擋住: { ms: T('17:20'), weather: 'clear', wet: 1, views: [cam(sunAz('17:20'))] },
};
function numbers({ res, flare }) {
  const n = { halo: ['05:49', '05:54', '06:00'].map(h => flare[`日出 ${h}`]) }; for (const [k, v] of Object.entries(res)) n[k] = { sum: v[0].sum, pixels: v[0].hit.length / (CW * CH), darker: v[0].darker, top: Math.max(0, ...v[0].hit.map(h => h[2])) };
  const near = (list, fx, fy, r, far) => { let a = 0, b = 0, na = 0, nb = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const l = Math.hypot(x - fx, y - fy); if (l < r) na++; else if (l > far) nb++; } for (const [x, y, d] of list) { const l = Math.hypot(x - fx, y - fy); if (l < r) a += d; else if (l > far) b += d; } return [a / na, b / nb]; };
  n.lampNear = near(res.夜霧有燈[0].hit, 60, 80, 180, 400);
  // 轉 2°：景物往旁邊移 tan(2°)×f 個像素；灰塵的圖在那個位移上最像，在原地不像
  const [a, b, c] = res.轉鏡頭, grid = l => { const g = new Float32Array(CW * CH); for (const [x, y, d] of l.hit) g[y * CW + x] = d; return g; }, A = grid(a), B = grid(b), C = grid(c), like = (P, Q, s) => { let pq = 0, p = 0, q = 0; for (let y = 0; y < CH; y++) for (let x = 40; x < CW - 40; x++) { const u = P[y * CW + x], v = Q[y * CW + x + s]; pq += u * v; p += u * u; q += v * v; } return pq / Math.sqrt(p * q || 1); };
  const want = Math.round(Math.tan(2 * Math.PI / 180) * PROJ[0] / 2 * CW); n.turn = { want, moved: Math.max(...[-1, 0, 1].flatMap(e => [like(A, B, want + e), like(A, B, -want + e)])), stuck: like(A, B, 0), drift: like(B, C, 0) };
  return n;
}
function check(r) {
  const n = numbers(r), bad = r.errors.map(e => `page: ${e}`), ok = (v, m) => { if (!v) bad.push(`${m} ${JSON.stringify(n, (_, v) => (typeof v === 'number' ? +v.toPrecision(3) : v))}`); };
  ok(r.gl.every(e => e === 0), `gl error ${r.gl}`);
  for (const k of ['陰天', '晴朗的夜', '夜霧沒有燈']) ok(n[k].sum === 0, `${k}: no halo, the picture must be the same to the pixel;`);
  const day = ['05:49', '05:54', '06:00'].map(h => n[`日出 ${h}`].sum); ok(n.halo[0] > 0.02 && n.halo[2] < 0.9 && [1, 2].every(i => n.halo[i] > n.halo[i - 1] * 1.3 && day[i] > day[i - 1] * 1.3) && day[0] > 0, `the stronger the halo (${n.halo}) the brighter the dust (${day});`);
  ok(n['日出 07:30'].top > 40, 'the dust can be seen;'); ok(n.夜霧有燈.top > 15 && n.lampNear[0] > n.lampNear[1] * 5, 'night: around the lamp, gone away from it;'); ok(n.雨後太陽.sum > 1000 && n.雨後太陽被房子擋住.sum < 50, 'the halo on a wet windscreen: there when the sun is, gone when a house covers it;');
  ok(Object.values(n).every(s => !(s.pixels > 0.01) && !s.darker), 'fine and few: under 1% of the picture, only ever adds light;'); ok(n.亮的背景.sum < n['日出 07:30'].sum * 0.05, 'nothing in front of a bright background;');
  ok(n.最低一級.sum > 0 && n.最低一級.sum < n['日出 07:30'].sum, 'the last level: fewer, not none;');
  ok(n.turn.moved > 0.45 && n.turn.stuck < 0.2, 'in the air, not on the glass: turning the camera carries it along with the view;'); ok(n.turn.drift < 0.5, 'it drifts;');
  return bad;
}
void test('浮塵（瀏覽器）：沒有光暈逐像素相同；光暈越強越明顯；只在光暈旁、暗的背景前；細而少；轉鏡頭跟著景物走；濕玻璃與夜裡的燈同一條規則', { timeout: 300000 }, async t => {
  const r = await measure(); t.diagnostic(JSON.stringify(numbers(r), (_, v) => (typeof v === 'number' ? +v.toPrecision(3) : v))); assert.deepEqual(check(r), []);
});

const NODE_MUTANTS = { always: ['halo > 0.001 ?', 'halo >= 0 ?'], goneWhenBusy: ['motesLeast: 0.5', 'motesLeast: 0'], neverFewer: ['motesLeast: 0.5', 'motesLeast: 1'], sunForgotten: ['p.flare * (1 - p.wet), glow ?', '0, glow ?'] };
const BROWSER_MUTANTS = {
  sameBrightness: ['odin-glass-glsl.mjs', 'air += (add - bare) * mix(0.3, 1.0, edge) * uK;', 'air = vec3(0.3);'], // 不看光暈
  onBrightSky: ['odin-glass-glsl.mjs', '(1.0 - smoothstep(0.35, 0.75, dot(texture(uScene, vUv).rgb, vec3(0.3, 0.6, 0.1))))', '1.0'],
  gluedToTheGlass: ['odin-glass-glsl.mjs', '+ uAir.xy + z * uAir.zw', ''], likeSnow: ['odin-glass-glsl.mjs', 'mix(0.0012, 0.0027,', 'mix(0.0060, 0.0120,'],
  frozen: ['odin-glass-glsl.mjs', 'float t = uDust.x,', 'float t = 0.0 * uDust.x,'], lampForgotten: ['odin-glass-water-gl.mjs', 'min(0.25 * lamp.r, 1.0)', '0.0'], wetForgotten: ['odin-glass-glsl.mjs', 'if (vDust > 0.0) air += 0.5 *', 'if (vDust > 9.0) air += 0.5 *'],
  swarm: ['odin-glass.mjs', ZERO[0], '  motes: 6000,'],
};
void test('浮塵：每個變異都讓某一條變紅', { timeout: 900000 }, async t => {
  const survived = [], red = (name, bad) => { if (bad.length) t.diagnostic(`${name}: red ${bad[0].slice(0, 90)}`); else survived.push(name); };
  for (const [name, [from, to]] of Object.entries(NODE_MUTANTS)) red(name, nodeChecks(await load('odin-glass.mjs', swap('odin-glass.mjs', from, to))));
  for (const [name, [file, from, to]] of Object.entries(BROWSER_MUTANTS)) red(name, check(await measure({ [file]: swap(file, from, to) })));
  assert.deepEqual(survived, [], 'survived');
});
