// 濃霧互動測試頁：港口的方塊示意（位置照海霧測試頁簡化），放 1～24 個假人。誰走、誰站、誰用表情全是從時間算的假資料，不連遊戲。
// 網址參數（lab.mjs 以外）：act=walk|stand|light 主角在走、站定、站到燈塔前；n=1～24 假人數；touch=0 不給名單（＝原本的海霧，對照用）
import { FOG_TOUCH, installFogTouch } from '../../ops/ro-stack/dashboard/odin-gfx-seafog-touch.mjs';
import { seafogPhase } from '../../ops/ro-stack/dashboard/odin-gfx-seafog.mjs';
import { LENGTH, START, builder, gl, glState, start, useScene } from './lab.mjs';
const Q = new URLSearchParams(location.search), LAMP = [222, 24.5, 121.5], WALL = [0.74, 0.66, 0.54], ROOF = [[0.6, 0.32, 0.24], [0.3, 0.42, 0.52], [0.5, 0.36, 0.26]], WOOD = [0.44, 0.32, 0.22], STONE = [0.6, 0.57, 0.52], POSTS = [], SHIRT = [[0.62, 0.26, 0.22], [0.24, 0.34, 0.6], [0.3, 0.5, 0.3], [0.62, 0.5, 0.24], [0.45, 0.3, 0.52]];
const pick = { act: Q.get('act') ?? 'walk', n: Number(Q.get('n') ?? 12), touch: Q.get('touch') !== '0' };
let port = null;
function scene(B) {
  B.flat(-240, -160, 188, 420, 0, [0.5, 0.49, 0.4]); B.flat(188, -160, 700, 420, -3, [0.1, 0.24, 0.3], 2, 80); B.box(186, -160, 3, 580, 3.1, STONE, -3);
  for (const [z, d] of [[156, 14], [206, 14], [92, 16]]) B.box(188, z, 40, d, 0.7, WOOD, -0.7);
  for (const [x, z] of [[232, 164], [232, 214], [250, 101]]) { B.box(x - 5, z - 13, 10, 26, 4, [0.4, 0.25, 0.16], -2.6); for (const [s, h] of [[-8, 17], [0, 21], [8, 15]]) { B.box(x - 0.25, z + s - 0.25, 0.5, 0.5, h, [0.36, 0.26, 0.18], 1); B.box(x - 4.4, z + s - 0.1, 8.8, 0.2, h * 0.34, [0.88, 0.85, 0.76], 4.5); } }
  B.cone(222, 121.5, 11, 9, -3, 3.8, STONE); B.box(188, 119, 26, 5, 0.6, STONE, -0.6); B.cone(222, 121.5, 4, 2.6, 0.8, 9, [0.86, 0.84, 0.78]); B.cone(222, 121.5, 2.6, 2.1, 9.8, 6, [0.72, 0.28, 0.22]); B.cone(222, 121.5, 2.1, 1.8, 15.8, 6.6, [0.86, 0.84, 0.78]); B.box(220.8, 120.3, 2.4, 2.4, 2.6, [0.95, 0.85, 0.6], 23.1, 1); B.cone(222, 121.5, 2.4, 0.2, 25.7, 2.6, [0.55, 0.24, 0.2]); // 燈塔
  let k = 0; for (const [x, z, w, d, h] of [[124, 146, 12, 16, 7], [124, 170, 12, 14, 8], [126, 194, 12, 20, 7], [150, 150, 11, 14, 7], [150, 176, 10, 12, 6], [152, 200, 12, 16, 8], [100, 130, 14, 14, 9], [98, 160, 13, 18, 8], [160, 104, 20, 14, 9], [128, 112, 14, 16, 8], [168, 222, 9, 10, 6], [166, 134, 10, 8, 6]]) { B.box(x, z, w, d, h, WALL.map(c => c * (0.92 + 0.05 * (k % 4))), 0, 1); B.roof(x - 0.7, z - 0.7, w + 1.4, d + 1.4, h, 4, ROOF[k++ % 3]); }
  for (const [x, z] of [[183, 150], [183, 176], [183, 200], [183, 226], [147, 188], [204, 157], [204, 207]]) { B.box(x - 0.15, z - 0.15, 0.3, 0.3, 4, [0.22, 0.2, 0.2]); B.box(x - 0.4, z - 0.4, 0.8, 0.8, 0.8, [0.98, 0.8, 0.5], 4); POSTS.push({ pos: [x, 4.4, z], size: 5.5, colour: [1, 0.66, 0.3] }); }
  for (const [x, z] of [[165, 166], [166.4, 167], [186, 158], [165, 196]]) B.box(x, z, 1.3, 1.3, 1.3, WOOD);
  port = B.data(); useScene(port);
}
// 來回走：從 a 走到 b 再走回來，每秒 pace 格（遊戲走一格 0.15 秒）
const stroll = (a, b, sec, pace) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), s = (((sec * pace) % (2 * L)) + 2 * L) % (2 * L), k = (s < L ? s : 2 * L - s) / L; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
export function crowd(ms, act, n) {
  const s = (ms / 1000) % 3600, hero = act === 'light' ? [203, 121.5] : act === 'stand' ? [175, 178] : stroll([175, 150], [175, 214], s, 6.6), out = [{ id: 0, x: hero[0], z: hero[1] }];
  for (let i = 1; i < n; i++) {
    const a = i * 2.399963, r = 5 + 4.3 * Math.sqrt(i) * 1.5, x = Math.min(185, Math.max(165, 175 + Math.cos(a) * r)), z = 180 + Math.sin(a) * r * 1.5, walks = i % 3 === 0, at = walks ? stroll([x, z - 14], [x, z + 14], s + i * 3.1, 5 + (i % 4) * 0.6) : [x, z];
    out.push({ id: i, x: at[0], z: at[1], emote: i % 5 === 2 ? Math.max(0, Math.sin(((s + i * 2.3) % 9) / 3 * Math.PI)) * (((s + i * 2.3) % 9) < 3 ? 1 : 0) : 0 });
  }
  return out;
}
let now_ = 0, held = null;
const views = {
  pier: { name: '遠：屋頂看碼頭', eye: [158, 26, 236], look: [190, 2, 158], fov: 52 }, far: { name: '遠：俯視拉遠', get top() { return held ?? [175, 180]; }, far: 162, turn: -60 },
  near: { name: '近：俯視', get top() { return held ?? [175, 180]; }, far: 78, turn: -60 }, giant: { name: '燈塔影子', top: [194, 121.5], far: 118, turn: 72, high: 3 },
};
start({
  name: '濃霧互動', views, phase: seafogPhase, make: () => installFogTouch({ gl, glState }), scene,
  air(o, now) { // 場景裡的假人跟著時間走（遊戲裡是真的角色）
    const people = crowd(now, o.act ?? pick.act, o.n ?? pick.n), B = builder(); people.forEach((p, i) => B.person(p.x, p.z, i ? SHIRT[i % 5] : [0.95, 0.9, 0.85])); const own = B.data(), all = new Float32Array(port.length + own.length); all.set(port); all.set(own, port.length); useScene(all);
    held = [people[0].x, people[0].z]; now_ = now;
  },
  frame(fx, c, o) {
    const act = o.act ?? pick.act, n = o.n ?? pick.n, on = o.touch ?? pick.touch;
    if (o.warm) { fx.field.clear(); for (let t = now_ - o.warm * 1000; t < now_; t += FOG_TOUCH.every) fx.field.step(crowd(t, act, n), t); } // 截圖、測試：先把前幾秒走過
    const people = crowd(c.now, act, n); return fx.frame({ ...c, event: { pos: [184, 163], ground: 0, strength: c.strength, start: c.start, end: c.end, wind: [-1, 0.12] }, center: [people[0].x, people[0].z], people: on ? people : undefined, beacon: { pos: LAMP }, lamps: POSTS, calm: o.calm });
  },
});
const { shot, probe } = window.lab, aim = o => { const p = crowd(START + Math.min(0.99999, Math.max(0, o.u ?? 0)) * LENGTH + (o.ms ?? 0), o.act ?? pick.act, 1)[0]; held = [p.x, p.z]; }; // 截圖：鏡頭先對準這一刻的主角
Object.assign(window.lab, { shot: (o, plain) => { aim(o); return shot(o, plain); }, probe: o => { aim(o); return probe(o); } });
const ui = document.getElementById('ui'), rows = [['主角', 'act', [['walk', '走動'], ['stand', '站著'], ['light', '燈塔前']]], ['假人', 'n', [1, 6, 12, 24].map(n => [n, String(n)])], ['互動', 'touch', [[true, '開'], [false, '關']]]], all = [];
for (const [label, key, list] of rows) { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${String(label)}</span>`; for (const [v, t] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { pick[key] = v; mark(); }; all.push([b, key, v]); r.append(b); } ui.append(r); }
function mark() { for (const [b, k, v] of all) b.setAttribute('aria-pressed', String(pick[k] === v)); }
mark();
