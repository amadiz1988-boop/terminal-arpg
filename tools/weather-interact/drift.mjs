// 櫻吹雪、落葉互動測試頁（?kind=leaves 換成落葉）。假人自己走：有人停著、有人繞圈、有人一排衝過葉堆；風、積花、踢葉都是真的模組。
import { installDrift } from '../../ops/ro-stack/dashboard/odin-gfx-drift.mjs';
import { bigAt, createDrift, gustsOf, pilesOf, shakeOf, windAt } from '../../ops/ro-stack/dashboard/odin-weather-drift.mjs';
import { createFoliage } from '../../ops/ro-stack/dashboard/odin-gfx-foliage.mjs';
import { WebGL, gl, glState, start } from './lab.mjs';
// 真照片圖集是私有的：測試頁用同樣排法的色塊代替（看位置與數量，不看長相）
function sheet() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d'), cells = [...Array.from({ length: 24 }, (_, i) => [i % 8 * 128, Math.floor(i / 8) * 128, 128, 0.05 + i % 5 * 0.022]), ...Array.from({ length: 10 }, (_, i) => [i % 5 * 64, 384 + Math.floor(i / 5) * 64, 64, 0.015]), [320, 384, 128, 0.029], [448, 384, 128, 0.029], ...Array.from({ length: 14 }, (_, i) => [576 + i % 7 * 64, 384 + Math.floor(i / 7) * 64, 64, 0.015])];
  cells.forEach(([u, v, w], i) => { x.fillStyle = i < 24 ? ['#c8642d', '#d99a2b', '#8a4a22'][i % 3] : '#f3d9e2'; x.beginPath(); x.ellipse(u + w / 2, v + w / 2, w * 0.3, w * 0.42, 0.5, 0, 7); x.fill(); }); return { bytes: new Uint8Array(x.getImageData(0, 0, 1024, 512).data.buffer), data: { cells }, sheets: { 'leaf-petal': { w: 1024, h: 512, n: 1, levels: 1, block: 0, ch: 4, at: 0 } } };
}
const MIN = 60e3, T0 = 1.8e12, leaves = new URLSearchParams(location.search).get('kind') === 'leaves', HOUSES = [[84, 109, 13, 10, 7], [100, 111, 14, 11, 8], [78, 92, 9, 13, 7], [116, 94, 11, 15, 8], [117, 76, 12, 14, 7], [80, 72, 10, 14, 8], [94, 66, 15, 10, 7]];
const inside = (x, y) => HOUSES.some(([a, b, w, d]) => x >= a - 0.5 && x <= a + w + 0.5 && y >= b - 0.5 && y <= b + d + 0.5), TREES = [[93, 104], [107, 105], [90, 88], [113, 90], [98, 82]];
const event = { id: leaves ? 'w-lab-1' : 'w-lab-2', kind: leaves ? 'leaves' : 'petals', view: { x: 101, y: 97 }, phases: { announce: T0 - 40 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + 15 * MIN, clear: T0 + 23 * MIN } };
const foliage = createFoliage({ gl, glState, load: async () => sheet() }); while (!foliage.want()) await new Promise(r => setTimeout(r)); // 圖集先到，第一格就畫得出來
const gusts = gustsOf(event), piles = leaves ? pilesOf(event, { open: (x, y) => !inside(x, y) && !TREES.some(([a, b]) => Math.hypot(a - x, b - y) < 1.5) }) : [], heap = piles.find(p => Math.hypot(p.x - 101, p.y - 97) < 9) ?? { x: 101, y: 97 }, C = [heap.x + 0.5, heap.y + 0.5], tool = installDrift({ gl, glState, WebGL, foliage });
let memory = createDrift({ kind: event.kind, piles }), run = null;
const PINK = [0.93, 0.66, 0.75], RED = [0.72, 0.34, 0.16], tree = leaves ? RED : PINK;
start({
  name: leaves ? '落葉' : '櫻吹雪', from: gusts[0] - 60e3,
  views: { near: { name: '俯視', top: C, far: 62, turn: 0 }, wide: { name: '俯視拉遠', top: [101, 97], far: 130, turn: 0 }, street: { name: '街上平視', eye: [C[0] - 3, 2.7, C[1] - 13], look: [C[0], 3.2, C[1] + 1], fov: 58 } },
  light: () => (leaves ? { top: [0.5, 0.62, 0.76], low: [0.83, 0.8, 0.74], cloud: 0.35, dir: [0.5, 0.7, -0.4], sun: [0.5, 0.42, 0.3], sky: [0.56, 0.55, 0.56] } : { top: [0.45, 0.66, 0.88], low: [0.86, 0.88, 0.92], cloud: 0.3, dir: [0.4, 0.8, -0.4], sun: [0.42, 0.4, 0.36], sky: [0.6, 0.61, 0.66] }),
  scene(B) { B.flat(-60, -60, 260, 260, 0, leaves ? [0.6, 0.55, 0.49] : [0.62, 0.6, 0.56]); HOUSES.forEach(([x, z, w, d, h], i) => B.house(x, z, w, d, h, [[0.8, 0.75, 0.66], [0.74, 0.66, 0.56], [0.84, 0.8, 0.73]][i % 3], [[0.42, 0.26, 0.24], [0.28, 0.34, 0.42]][i % 2])); for (const [x, z] of TREES) B.tree(x, z, 7.5, tree); },
  // 0 號主角在中間；1、2 停著；3 繞圈；其餘散開慢慢走
  spots: n => { memory = createDrift({ kind: event.kind, piles }); run = null; return Array.from({ length: n }, (_, i) => { const a = i * 2.399, r = i === 0 ? (leaves ? 1.9 : 0) : 1.6 + 1.25 * Math.sqrt(i * 2); return [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]; }); },
  step(state, dt) {
    const t = state.ms / 1000 % 3600;
    state.people.forEach((p, i) => {
      if (run && i < run.n) { p.sit = 0; p.x += run.dx * 5 * dt; return; }
      if (i === 3) { p.x = C[0] + 0.5 + Math.cos(t * 1.9) * 1.7; p.z = C[1] - 3 + Math.sin(t * 1.9) * 1.7; } else if (i > 5) { p.x += Math.cos(t * 0.35 + i * 2) * 1.3 * dt; p.z += Math.sin(t * 0.35 + i * 2) * 1.3 * dt; } else p.sit = i === 1 ? 1 : 0;
    });
    memory.step(dt, state.people); for (const p of state.people) p.tilt = shakeOf(memory.of(p.id));
    if (run && (run.left -= dt) <= 0) run = null;
  },
  frame: ({ state, view, proj }) => tool.frame({ ms: state.ms, event, gusts, state: memory, people: state.people, view, proj, center: state.view === 'wide' ? [101, 97] : C, tint: leaves ? [1, 0.98, 0.95] : [1, 1, 1], level: state.level, calm: state.calm }),
  info: state => { const w = windAt(event, state.ms), b = bigAt(gusts, state.ms); return `${b.env ? '最強' : w.now > 0.3 ? '陣風' : '平靜'}・主角身上 ${memory.of(1)?.load ?? 0} 片・畫 ${tool.diagnostics().flakes} 片`; },
  jumps: [['最強', s => { s.ms = (gusts.find(g => g > s.ms) ?? gusts[0]) - 800; }], ['停 30 秒', (s, go) => { go(s.ms + 30e3); }], ...(leaves ? [['衝過葉堆', s => dash(s)]] : [])],
});
// 一排人從左邊衝過葉堆
function dash(s) { const n = Math.min(5, s.people.length); run = { n, dx: 1, left: 1.7 }; s.people.slice(0, n).forEach((p, i) => { p.x = C[0] - 3.6 - i * 0.35; p.z = C[1] + (i - (n - 1) / 2) * 0.6; }); }
Object.assign(window.lab, { dash: () => dash(window.lab.state), memory: () => memory, marks: { gust: gusts[0], heap: C } });
