// 落灰互動測試頁：石造小城的方塊示意，放 1～24 個假人。誰走、誰站、誰搖頭全是從時間算的假資料，不連遊戲。
// 網址參數（lab.mjs 以外）：act=walk|stand|leave 主角在走、站著、站完走開；n=1～24 假人數；touch=0 不給互動（＝原本的火山灰，對照用）
import { ASH_TOUCH, ashScene, installAshTouch } from '../../ops/ro-stack/dashboard/odin-gfx-ash-touch.mjs';
import { ashAir, ashLook, ashPhase, installAsh } from '../../ops/ro-stack/dashboard/odin-gfx-ash.mjs';
import { progressOf } from '../../ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs';
import { LENGTH, START, TIMES, builder, gl, glState, start, useScene } from './lab.mjs';
const Q = new URLSearchParams(location.search), WALL = [0.7, 0.66, 0.6], ROOF = [[0.4, 0.42, 0.46], [0.5, 0.36, 0.3], [0.44, 0.46, 0.42]], STONE = [0.58, 0.55, 0.5], LAMPS = [], SHIRT = [[0.62, 0.26, 0.22], [0.24, 0.34, 0.6], [0.3, 0.5, 0.3], [0.62, 0.5, 0.24], [0.45, 0.3, 0.52]], GREY = [0.56, 0.55, 0.54];
const pick = { act: Q.get('act') ?? 'walk', n: Number(Q.get('n') ?? 12), touch: Q.get('touch') !== '0' }, DAY = { ...TIMES.day };
// 假人另外畫：遊戲裡角色在地面痕跡之後才畫，測試頁照同一個順序
const shader = (vs, fs) => { const p = gl.createProgram(); for (const [t, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, `#version 300 es\nprecision highp float; ${text}`); gl.compileShader(x); gl.attachShader(p, x); } gl.linkProgram(p); return p; };
const dolls = { p: shader('layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec3 c; uniform mat4 uMV, uP; out vec3 N, C; void main() { N = n; C = c; gl_Position = uP * (uMV * vec4(a.x, -a.y, a.z, 1.0)); }', 'in vec3 N, C; out vec4 o; uniform vec3 uL, uSun, uSky; void main() { o = vec4(C * (uSky + uSun * max(dot(N, uL), 0.0)), 1.0); }'), vao: gl.createVertexArray(), buf: gl.createBuffer(), n: 0 };
gl.bindVertexArray(dolls.vao); gl.bindBuffer(gl.ARRAY_BUFFER, dolls.buf); for (const i of [0, 1, 2]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 40, i * 12); } gl.bindVertexArray(null);
function drawDolls({ view, proj, light }) { const was = [glState.program, glState.vao], U = k => gl.getUniformLocation(dolls.p, k); gl.useProgram(dolls.p); gl.bindVertexArray(dolls.vao); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform3f(U('uL'), ...light.dir); gl.uniform3f(U('uSun'), ...light.sun); gl.uniform3f(U('uSky'), ...light.sky); const cull = gl.isEnabled(gl.CULL_FACE), deep = gl.isEnabled(gl.DEPTH_TEST), mix = gl.isEnabled(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, dolls.n); for (const [k, on] of [[gl.CULL_FACE, cull], [gl.DEPTH_TEST, deep], [gl.BLEND, mix]]) if (on) gl.enable(k); else gl.disable(k); gl.useProgram(was[0]); gl.bindVertexArray(was[1]); }
let town = null, touch = null, held = [0, 0];
function scene(B) {
  B.flat(-420, -420, 420, 420, 0, [0.45, 0.48, 0.38]); B.flat(-34, -90, 34, 90, 0.02, STONE, 0, 17);
  let k = 0; for (const [x, z, w, d, h] of [[-32, 22, 14, 18, 9], [-32, -2, 14, 18, 8], [-32, -28, 14, 20, 10], [18, 26, 14, 16, 8], [18, 2, 14, 18, 9], [18, -26, 14, 20, 8], [-32, 48, 14, 18, 8], [18, 50, 14, 18, 10], [-32, -56, 14, 20, 8], [18, -54, 14, 18, 9]]) { B.box(x, z, w, d, h, WALL.map(c => c * (0.92 + 0.05 * (k % 4))), 0, 1); B.roof(x - 0.7, z - 0.7, w + 1.4, d + 1.4, h, 4.2, ROOF[k++ % 3]); }
  for (const [x, z] of [[-14, 12], [14, 20], [-14, -12], [14, -6], [-14, 40], [14, 46]]) { B.box(x - 0.15, z - 0.15, 0.3, 0.3, 4, [0.22, 0.2, 0.2]); B.box(x - 0.4, z - 0.4, 0.8, 0.8, 0.8, [0.98, 0.8, 0.5], 4); LAMPS.push({ pos: [x, 4.4, z], size: 6 }); }
  for (const [x, z] of [[-10, 24], [-8.4, 25], [11, -10]]) B.box(x, z, 1.4, 1.4, 1.4, [0.46, 0.34, 0.24]);
  town = B.data(); useScene(town);
}
const stroll = (a, b, sec, pace) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), s = (((sec * pace) % (2 * L)) + 2 * L) % (2 * L), k = (s < L ? s : 2 * L - s) / L; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
const GO = 60; // leave、站著的人：每 GO 秒一輪，最後幾秒走開
export function crowd(ms, act, n) {
  const s = (ms / 1000) % 3600, turn = s % GO, walk = Math.max(0, turn - (GO - 6)), hero = act === 'walk' ? stroll([1, -18], [-3, 34], s, 6.6) : act === 'leave' ? [0 + Math.min(2.8, walk * 5), 8 + Math.min(1.2, walk)] : [0, 8], out = [{ id: 0, x: hero[0], z: hero[1], shake: act === 'stand' && turn > GO - 1 }];
  for (let i = 1; i < n; i++) {
    const a = i * 2.399963, r = 3.4 + 2.5 * Math.sqrt(i), walks = i % 3 === 0, x = Math.min(12, Math.max(-12, Math.cos(a) * r)), z = 9 + Math.sin(a) * r * 1.7, own = (s + i * 13) % GO, off = Math.max(0, own - (GO - 8)), at = walks ? stroll([-4 + (i % 4), -20 - i], [3 - (i % 5) * 0.5, 40 + i], s + i * 4.3, 5.4 + (i % 4) * 0.5) : [x + Math.min(4, off * 4) * (i % 2 ? 1 : -1), z + Math.min(3, off * 3)];
    out.push({ id: i, x: at[0], z: at[1], shake: i % 4 === 1 && own > GO - 9 && own < GO - 8 });
  }
  return out;
}
const views = {
  street: { name: '遠：街上平視', eye: [5, 3.6, -34], look: [-2, 6, 40], fov: 58 }, near: { name: '近：俯視', get top() { return held; }, far: 62, turn: 25 }, plaza: { name: '俯視拉遠', top: [0, 8], far: 150, turn: 25 }, roof: { name: '高處平視', eye: [4, 24, -62], look: [-2, 3, 30], fov: 52 },
};
const event = (s, a, b) => ({ pos: [0, 0], ground: 0, strength: s, start: a, end: b, wind: [-0.8, 0.6] }), nightOf = o => ({ day: 0, dawn: 0.3, night: 1 })[o.time ?? 'day'];
start({
  name: '落灰互動', views, phase: ashPhase, scene,
  make: () => { const ash = installAsh({ gl, glState }), mine = installAshTouch({ gl, glState }); touch ??= mine; return { prepare: () => ash.prepare() && mine.prepare(), lost() { ash.lost(); mine.lost(); }, diagnostics: () => { const a = ash.diagnostics(), b = mine.diagnostics(); return { ...b, draws: a.draws + b.draws, vertices: a.vertices + b.decals * 4 + b.bits * 4 + b.prints * 6, error: a.error ?? b.error }; }, ash, mine, frame: f => { const { on, ...c } = f; const under = on ? mine.ground(c) : 0; drawDolls(c); return under + ash.frame({ ...c, plume: null }) + (on ? mine.frame(c) : 0); } }; },
  air(o, now) { // 場景裡的假人跟著時間走，身上的灰照模組算的調色（遊戲裡是真的角色）
    const act = o.act ?? pick.act, n = o.n ?? pick.n, on = o.touch ?? pick.touch, ev = event(o.strength ?? 1, START, START + LENGTH), people = crowd(now, act, n), B = builder(); held = [people[0].x, people[0].z];
    if (o.warm && touch.prepare()) { touch.field.clear(); for (let t = now - o.warm * 1000; t < now; t += ASH_TOUCH.every) { const L = ashLook(ev.strength, progressOf(ev, t) ?? 0); touch.field.step(crowd(t, act, n), t, L?.fall ?? 0, L?.coat ?? 0); } }
    people.forEach((p, i) => { const k = on ? touch.dust(p.id) * 0.85 : 0; B.person(p.x, p.z, (i ? SHIRT[i % 5] : [0.95, 0.9, 0.85]).map((c, j) => c + (GREY[j] - c) * k)); }); const own = B.data(); gl.bindBuffer(gl.ARRAY_BUFFER, dolls.buf); gl.bufferData(gl.ARRAY_BUFFER, own, gl.DYNAMIC_DRAW); dolls.n = own.length / 10;
    const night = nightOf(o), a = on ? ashScene(ev, now, null, night) : ashAir(ev, now, null, night); TIMES.day.night = a?.lamps ?? DAY.night; if (!a) return null;
    return { exposure: a.exposure, sun: a.light.sun, disc: a.sun.color.map(x => x * a.sun.dim * 1.5), sky: a.light.sky, fog: a.fog.rgb, amount: a.amount, near: a.fog.near, far: a.fog.far, coat: [...a.coat.rgb, a.coat.amount] };
  },
  frame(fx, c, o) { const act = o.act ?? pick.act, n = o.n ?? pick.n; return fx.frame({ ...c, on: o.touch ?? pick.touch, event: event(c.strength, c.start, c.end), middle: [0, 0], center: held, people: crowd(c.now, act, n), lamps: LAMPS, calm: o.calm }); },
});
const { shot, probe } = window.lab, aim = o => { const p = crowd(START + Math.min(0.99999, Math.max(0, o.u ?? 0)) * LENGTH + (o.ms ?? 0), o.act ?? pick.act, 1)[0]; held = [p.x, p.z]; }; // 截圖：鏡頭先對準這一刻的主角
Object.assign(window.lab, { shot: (o, plain) => { aim(o); return shot(o, plain); }, probe: o => { aim(o); return probe(o); } });
const ui = document.getElementById('ui'), rows = [['主角', 'act', [['walk', '走動'], ['stand', '站著'], ['leave', '站完走開']]], ['假人', 'n', [1, 6, 12, 24].map(n => [n, String(n)])], ['互動', 'touch', [[true, '開'], [false, '關']]]], all = [];
for (const [label, key, list] of rows) { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${String(label)}</span>`; for (const [v, t] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { pick[key] = v; mark(); }; all.push([b, key, v]); r.append(b); } ui.append(r); }
function mark() { for (const [b, k, v] of all) b.setAttribute('aria-pressed', String(pick[k] === v)); }
mark();
