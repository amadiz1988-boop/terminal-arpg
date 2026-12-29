// 火山灰測試頁：石造小城的方塊示意，不是遊戲的真模型。灰柱方位由真的世界地圖座標算（plumeOf）：朱諾看諾可羅德、野外近看、菲音斯看托爾、艾音布羅克只降灰。
import { ashAir, ashPhase, installAsh, plumeOf } from '../../ops/ro-stack/dashboard/odin-gfx-ash.mjs';
import { gl, glState, start, useScene } from './lab.mjs';
// 抄自 public/ro/client/world-map/positions.json（測試會核對）
export const RECTS = { yuno: { x1: 644, y1: 80, x2: 706, y2: 136 }, yuno_fild03: { x1: 707, y1: 117, x2: 752, y2: 173 }, veins: { x1: 161, y1: 528, x2: 218, y2: 585 }, einbroch: { x1: 518, y1: 235, x2: 575, y2: 291 } };
const PLUMES = Object.fromEntries(Object.entries(RECTS).map(([k, r]) => [k, plumeOf(r)])), WALL = [0.78, 0.73, 0.63], ROOF = [[0.34, 0.45, 0.6], [0.62, 0.36, 0.26], [0.42, 0.5, 0.42]], STONE = [0.62, 0.59, 0.53];
function scene(B) {
  B.flat(-420, -420, 420, 420, 0, [0.45, 0.5, 0.34]); B.flat(-34, -34, 34, 34, 0.05, STONE, 0, 17); B.cone(0, 0, 7, 7, 0, 1, STONE); B.cone(0, 0, 1.4, 1, 1, 6, [0.8, 0.77, 0.7]); B.cone(0, 0, 3, 3.4, 6.6, 0.7, STONE);
  let k = 0; for (const [x, z, w, d, h] of [[-46, 18, 13, 17, 8], [-48, -12, 14, 14, 7], [-44, -40, 13, 16, 9], [34, 20, 14, 14, 8], [36, -8, 12, 16, 7], [33, -44, 16, 14, 9], [-18, 38, 14, 13, 7], [6, 40, 15, 12, 8], [-20, -56, 14, 14, 8], [8, -58, 13, 14, 7], [58, 6, 13, 16, 8], [60, -28, 14, 15, 7], [-70, 4, 13, 15, 8], [-72, -28, 14, 15, 7], [26, -74, 14, 14, 8], [-44, -70, 15, 14, 8], [52, -62, 14, 15, 9], [70, 34, 14, 14, 8]]) { B.box(x, z, w, d, h, WALL.map(c => c * (0.92 + 0.05 * (k % 4))), 0, 1); B.roof(x - 0.7, z - 0.7, w + 1.4, d + 1.4, h, 4.5, ROOF[k++ % 3]); }
  for (const [x, z, h] of [[-30, -30, 19], [30, -30, 16]]) { B.cone(x, z, 3.6, 3, 0, h, WALL, 14); B.cone(x, z, 4.4, 0.1, h, 7, ROOF[0], 14); }
  for (const [x, z] of [[-14, 14], [14, 14], [-14, -14], [14, -14], [-24, 0], [24, 0]]) { B.box(x - 0.15, z - 0.15, 0.3, 0.3, 4, [0.22, 0.2, 0.2]); B.box(x - 0.4, z - 0.4, 0.8, 0.8, 0.8, [0.98, 0.8, 0.5], 4); }
  for (let i = 0; i < 90; i++) { const a = i * 2.39996, r = 105 + (i * 37 % 200), x = Math.cos(a) * r, z = Math.sin(a) * r, h = 5 + i % 4; B.cone(x, z, 0.5, 0.4, 0, 2.4, [0.34, 0.25, 0.17], 6); B.cone(x, z, 2.6, 0.1, 1.8, h, [0.25, 0.36, 0.22], 8); }
  for (const [x, z] of [[4, 11], [6.5, 13], [-7, 10], [12, -4], [-16, 6], [-2, -12], [20, 10]]) B.person(x, z, x % 2 ? [0.6, 0.28, 0.24] : [0.25, 0.32, 0.55]);
  for (const [x, z] of [[-10, 17], [-8.4, 18], [17, -9], [18.4, -8]]) B.box(x, z, 1.4, 1.4, 1.4, [0.46, 0.34, 0.24]);
  useScene(B.data());
}
const look = (eye, id, high, fov) => { const [x, z] = PLUMES[id].dir; return { map: id, eye, look: [eye[0] + x * 100, eye[1] + high, eye[2] + z * 100], fov }; };
const views = {
  far: { name: '朱諾平視', ...look([-22, 3, 26], 'yuno', 20, 60) }, near: { name: '火山腳下', eye: [30, 9, -20], look: [-72, 58, -62], fov: 78, map: 'yuno_fild03' }, veins: { name: '菲音斯遠眺', ...look([26, 14, -30], 'veins', 12, 50) },
  sun: { name: '看太陽', map: 'yuno', eye: [-22, 3, 26], look: [70, 27, 40], fov: 62 }, only: { name: '艾音布羅克', map: 'einbroch', eye: [-22, 3, 26], look: [30, 9, -30], fov: 60 }, top: { name: '俯視', map: 'yuno', top: [0, 2], far: 162, turn: 25, center: [4, 11] }, close: { name: '俯視拉近', map: 'yuno', top: [3, 10], far: 62, turn: 25, center: [4, 11] },
};
const event = o => ({ pos: [0, 0], ground: 0, strength: o.strength ?? 1, start: o.start, end: o.end, wind: [-1, 0.05] });
start({
  name: '火山灰', views, phase: ashPhase, make: () => installAsh({ gl, glState }), scene,
  air: (o, now, c, t) => { const a = ashAir(event({ strength: o.strength, ...t }), now, null, { day: 0, dawn: 0.3, night: 1 }[o.time ?? 'day']); if (!a) return null; return { exposure: a.exposure, sun: a.light.sun, disc: a.sun.color.map(x => x * a.sun.dim * 1.5), sky: a.light.sky, fog: a.fog.rgb, amount: a.amount, near: a.fog.near, far: a.fog.far, coat: [...a.coat.rgb, a.coat.amount] }; },
  frame: (fx, c, o) => fx.frame({ ...c, event: event(c), plume: PLUMES[views[o.view].map], middle: [0, 0], center: views[o.view].center ?? null }),
});
