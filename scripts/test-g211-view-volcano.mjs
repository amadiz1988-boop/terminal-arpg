// 觀賞點平時的火山（odin-view-volcano.mjs）：位置、看不到就不畫、離開就還、畫完狀態照原樣、狩獵圖不畫。執行：node --test scripts/test-g211-view-volcano.mjs
import assert from 'node:assert/strict'; import test from 'node:test'; import { registerHooks } from 'node:module';
registerHooks({ resolve: (id, ctx, next) => (id.startsWith('./vendor/rbl/') ? { url: 'data:text/javascript,export default {}', shortCircuit: true } : next(id, ctx)) });
const { VOLCANO, VOLCANO_FILES, boxOn, hillMesh, installViewVolcano, lensOf, lightNow, steamNoise } = await import('../ops/ro-stack/dashboard/odin-view-volcano.mjs');
const { VIEW_CELLS } = await import('../ops/ro-stack/dashboard/odin-view-camera.mjs');

// 直式手機、站在 (x, y)、朝 yaw（0 北、90 西）、抬頭 up 度、鏡頭在人後 back 格：和 Legacy 一樣 y 往下為正
function lens(x, y, yaw, up, { ground = 40, back = 15, high = 4 } = {}) {
  const a = yaw * Math.PI / 180, u = up * Math.PI / 180, d = [-Math.sin(a) * Math.cos(u), -Math.sin(u), Math.cos(a) * Math.cos(u)], n = Math.hypot(d[0], d[2]), right = [d[2] / n, 0, -d[0] / n], down = [d[1] * right[2] - d[2] * right[1], d[2] * right[0] - d[0] * right[2], d[0] * right[1] - d[1] * right[0]], top = down.map(c => (down[1] > 0 ? -c : c));
  const eye = [x + 0.5 + Math.sin(a) * back, -(ground + high), y + 0.5 - Math.cos(a) * back], rows = [right, top, d.map(c => -c)], view = new Float32Array(16); rows.forEach((r, i) => { for (let k = 0; k < 3; k++) view[k * 4 + i] = r[k]; view[12 + i] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]); }); view[15] = 1;
  const f = 1 / 0.684, proj = new Float32Array([f * 844 / 390, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0]); return [view, proj];
}
const at = (M, p) => { const v = [0, 1, 2, 3].map(r => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r]); return [v[0] / v[3], v[1] / v[3], v[3]]; };
const HILL = [-2.6, 2.6, -0.6, 1.45, -2.6, 2.6];

test('兩個站位照進場的鏡頭：火口在畫面正中、山至少占半個畫面寬', () => {
  assert.deepEqual(VIEW_CELLS.yuno_fild03.map(c => [c.x, c.y]), [[74, 268], [100, 278]]);
  for (const c of VIEW_CELLS.yuno_fild03) {
    const { M } = lensOf(...lens(c.x, c.y, c.yaw, 180 - c.pitch)), top = at(M, [0, 1.3, 0]); assert.ok(Math.abs(top[0]) < 0.12, `左右 ${top[0]}`); assert.ok(top[1] > -0.4 && top[1] < 0.5, `上下 ${top[1]}`);
    const l = at(M, [-1.6, 0.4, 0]), r = at(M, [1.6, 0.4, 0]); assert.ok(l[0] < r[0], '左右沒有反'); assert.ok((r[0] - l[0]) / 2 >= 0.5, `山寬 ${(r[0] - l[0]) / 2}`);
  }
});
test('背對、俯視看不到火山＝null；鏡頭的右上前和投影對得上', () => {
  assert.equal(boxOn(lensOf(...lens(77, 245, 196, 0)).M, HILL), null, '背對'); assert.equal(boxOn(lensOf(...lens(77, 245, 16, -75, { back: 5, high: 30 })).M, HILL), null, '俯視');
  const L = lensOf(...lens(77, 245, 16, 16)), q = [0.3, -0.2], P = [0, 1, 2].map(i => L.E[i] + 4 * (L.Z[i] + L.X[i] * q[0] + L.Y[i] * q[1])), s = at(L.M, P); assert.ok(Math.abs(s[0] - q[0]) < 1e-3 && Math.abs(s[1] - q[1]) < 1e-3, `${s}`);
});
test('山的網格、光、雜訊', () => {
  const m = hillMesh(new Int16Array(44 * 112).fill(8192).buffer); assert.equal(m.tri.length, 43 * 112 * 6); assert.equal(m.xyz[1], 1); assert.ok(Math.max(...m.tri) < 44 * 112);
  const env = (elev, night) => ({ sun: { elev }, tod: { night } }), day = lightNow(env(60, 0)), dusk = lightNow(env(3, 0)), night = lightNow(env(-20, 1)); assert.deepEqual(day.ground, [1, 1, 1]); assert.ok(dusk.ground[0] > dusk.ground[2] * 1.5); assert.ok(night.ground[0] < 0.3 && night.steam[0] < 0.2); assert.deepEqual(lightNow(null).ground, [1, 1, 1]);
  const n = steamNoise(64); assert.ok(Math.min(...n) < 80 && Math.max(...n) > 175); assert.equal(VOLCANO_FILES.length, 2); for (const f of VOLCANO_FILES) assert.match(f, /^\/ro\/client\/gfx-bake\/volcano\/[a-z]+\.(bin|webp)\?v=[0-9a-f]{12}$/);
});

function rig({ load } = {}) { // 假的顯示卡：記下開關、綁定、畫了幾筆
  const log = [], on = new Set(['DEPTH_TEST', 'CULL_FACE', 'BLEND']), state = { program: 'legacy', vao: null, mask: true, unit: 'TEXTURE0', tex: new Map(), blend: ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA'], live: 0 };
  const own = { getParameter: k => ({ CURRENT_PROGRAM: state.program, DEPTH_WRITEMASK: state.mask, ACTIVE_TEXTURE: state.unit, VIEWPORT: [0, 0, 390, 844], BLEND_SRC_RGB: state.blend[0], BLEND_DST_RGB: state.blend[1], BLEND_SRC_ALPHA: state.blend[2], BLEND_DST_ALPHA: state.blend[3], COLOR_WRITEMASK: [true, true, true, true], COLOR_CLEAR_VALUE: [0, 0, 0, 0], SCISSOR_BOX: [0, 0, 0, 0] })[k] ?? null,
    isEnabled: c => on.has(c), enable: c => on.add(c), disable: c => on.delete(c), useProgram: p => { state.program = p; }, bindVertexArray: v => { state.vao = v; }, depthMask: m => { state.mask = m; }, activeTexture: u => { state.unit = u; }, bindTexture: (t, x) => { state.tex.set(state.unit, x); }, blendFuncSeparate: (...b) => { state.blend = b; }, blendFunc: (a, b) => { state.blend = [a, b, a, b]; },
    getProgramParameter: () => true, getUniformLocation: (p, n) => n, isContextLost: () => false, drawElements: () => log.push(['hill', state.mask, on.has('BLEND')]), drawArrays: () => log.push(['steam', state.mask, on.has('BLEND')]) };
  for (const k of ['Program', 'Texture', 'Buffer', 'VertexArray']) { own[`create${k}`] = () => { state.live++; return { k }; }; own[`delete${k}`] = () => { state.live--; }; } own.createShader = () => ({}); own.deleteShader = () => {};
  const gl = new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? k : typeof k === 'string' ? () => {} : undefined) });
  const world = { here: true, steam: true, loads: 0, ground: 0 }, Ground = { render() { world.ground++; return 'drawn'; } }, Sky = { render() { log.push(['sky']); } }, pass = (v, r = Ground.render(null, ...v)) => { Sky.render(); return r; }, files = () => Promise.resolve([new Int16Array(44 * 112).buffer, { width: 4, height: 4 }]);
  const hill = installViewVolcano({ gl, Ground, Sky, on: () => world.here, steam: () => world.steam, haze: () => [0.6, 0.7, 0.8], now: () => world.now ?? 1e6, load: () => { world.loads++; return (load ?? files)(); } }); return { gl, log, on, state, world, Ground: { render: (g, ...v) => pass(v) }, hill, view: lens(77, 245, 16, 16), back: lens(77, 245, 196, 0) };
}
const tick = () => new Promise(ok => { setImmediate(ok); });
test('山、天空、煙照這個順序（煙先畫會被天空蓋掉）；山寫深度、煙不寫；畫完狀態照原樣', async () => {
  const r = rig(); assert.equal(r.Ground.render(null, ...r.view), 'drawn'); assert.deepEqual(r.log, [['sky']], '還沒載好不畫'); await tick(); r.gl.drawArrays(); r.log.length = 0; const was = JSON.stringify([[...r.on].sort(), r.state.program, r.state.vao, r.state.mask, r.state.unit, r.state.blend]);
  r.Ground.render(null, ...r.view); assert.deepEqual(r.log, [['hill', true, false], ['sky'], ['steam', false, true]]); r.gl.drawArrays(); assert.equal(JSON.stringify([[...r.on].sort(), r.state.program, r.state.vao, r.state.mask, r.state.unit, r.state.blend]), was); assert.equal(r.world.loads, 1);
  r.log.length = 0; r.world.steam = false; r.Ground.render(null, ...r.view); assert.deepEqual(r.log.map(l => l[0]), ['hill', 'sky'], '省電不畫煙，山還在'); r.log.length = 0; r.Ground.render(null, ...r.back); assert.deepEqual(r.log, [['sky']], '背對不畫');
});
test('不在觀賞點：不下載、不畫；離開就還給顯示卡；抓不到一分鐘後再試', async () => {
  const r = rig(); r.world.here = false; r.Ground.render(null, ...r.view); assert.equal(r.world.loads + r.log.length, 1, '只有天空'); assert.equal(r.world.ground, 1, '地面照畫');
  r.world.here = true; r.Ground.render(null, ...r.view); await tick(); r.Ground.render(null, ...r.view); assert.ok(r.state.live > 0); r.world.here = false; r.Ground.render(null, ...r.view); assert.equal(r.state.live, 0, '全還');
  const bad = rig({ load: () => Promise.reject(new Error('404')) }), warn = console.warn; console.warn = () => {}; try { bad.Ground.render(null, ...bad.view); await tick(); bad.Ground.render(null, ...bad.view); assert.equal(bad.world.loads, 1); bad.world.now = 1e6 + 61000; bad.Ground.render(null, ...bad.view); assert.equal(bad.world.loads, 2); await tick(); } finally { console.warn = warn; }
});
test('換了新的顯示卡環境：舊的不去刪，重新載一次', async () => { const r = rig(); r.Ground.render(null, ...r.view); await tick(); const live = r.state.live; r.hill.contextRestored(); assert.equal(r.state.live, live); r.Ground.render(null, ...r.view); assert.equal(r.world.loads, 2); await tick(); r.Ground.render(null, ...r.view); assert.equal(r.log.at(-1)[0], 'steam'); });
