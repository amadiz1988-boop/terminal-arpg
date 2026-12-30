// 雷暴互動測試頁：時間表與畫面是真的模組。推人由遊戲伺服器決定、落點照亮四周靠遊戲的燈，這一頁沒有。
import { installBolt } from '../../ops/ro-stack/dashboard/odin-gfx-bolt.mjs';
import { installStorm } from '../../ops/ro-stack/dashboard/odin-gfx-storm.mjs';
import { momentOf, strikesOf } from '../../ops/ro-stack/dashboard/odin-weather-storm.mjs';
import { WebGL, gl, glState, start } from './lab.mjs';
const MIN = 60e3, T0 = 1.8e12, HOUSES = [[74, 116, 14, 11, 8], [92, 119, 12, 10, 7], [108, 117, 15, 12, 9], [68, 94, 11, 15, 8], [66, 74, 12, 15, 7], [120, 96, 12, 14, 8], [121, 76, 12, 15, 7], [76, 60, 16, 11, 8], [100, 58, 14, 12, 7]];
const event = { id: 'w-lab-0', kind: 'thunder', x: 100, y: 140, view: { x: 100, y: 95 }, phases: { announce: T0 - 40 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + 15 * MIN, clear: T0 + 23 * MIN } };
const strikes = strikesOf(event), near = strikes.filter(s => s.kind === 'near'), hit = near[0], far = strikes.find(s => s.kind === 'far' && s.at > T0 - 6 * MIN);
const tool = installStorm({ gl, glState, WebGL }), bolt = installBolt({ gl, glState, WebGL });
start({
  name: '雷暴', from: hit.at - 6000,
  views: { near: { name: '俯視', top: [hit.x + 0.5, hit.y + 1.5], far: 62, turn: 0 }, wide: { name: '俯視拉遠', top: [100, 95], far: 130, turn: 0 }, street: { name: '街上平視', eye: [98, 2.6, 80], look: [far.x * 0.5 + 50, 17, far.y * 0.5 + 45], fov: 58 }, stand: { name: '站在旁邊看', eye: [hit.x - 13, 3.2, hit.y - 7], look: [hit.x + 1, 7.5, hit.y + 1], fov: 58 } },
  light: () => ({ top: [0.13, 0.16, 0.22], low: [0.3, 0.34, 0.4], cloud: 1, dir: [0.4, 0.8, -0.3], sun: [0.1, 0.11, 0.13], sky: [0.42, 0.46, 0.55], wet: 1 }),
  scene(B) { B.flat(-60, -60, 260, 260, 0, [0.5, 0.48, 0.45]); HOUSES.forEach(([x, z, w, d, h], i) => B.house(x, z, w, d, h, [[0.76, 0.7, 0.6], [0.7, 0.62, 0.52], [0.8, 0.76, 0.68]][i % 3], [[0.46, 0.24, 0.2], [0.3, 0.36, 0.46]][i % 2])); for (const [x, z] of [[88, 108], [113, 110], [83, 82], [116, 90], [90, 70]]) B.tree(x, z, 7, [0.2, 0.32, 0.18]); },
  // 一個人站在落點上、旁邊幾個、其他人散在附近
  spots: n => Array.from({ length: n }, (_, i) => { const a = i * 2.399, r = i === 0 ? 0.3 : 1.2 + 1.35 * Math.sqrt(i * 2.2); return [hit.x + 0.5 + Math.cos(a) * r, hit.y + 0.5 + Math.sin(a) * r]; }),
  step() {},
  frame: ({ state, view, proj }) => tool.frame({ ms: state.ms, strikes, people: state.people, view, proj, level: state.level, calm: state.calm }) + bolt.frame({ strike: momentOf(strikes, state.ms).flash, now: state.ms, calm: state.calm, view, proj, groundAt: () => 0, center: [100, 95] }),
  info: state => { const m = momentOf(strikes, state.ms); return m.flash ? `閃光（${{ near: '打在附近', far: '遠處', cloud: '雲裡' }[m.flash.kind]}）` : m.omen ? `火花：${((m.omen.at - state.ms) / 1000).toFixed(1)} 秒後打下來` : `下一次 ${((strikes[m.index]?.at - state.ms) / 1000).toFixed(1)} 秒後`; },
  jumps: [['打在附近', s => { const next = near.find(x => x.at > s.ms + 4000) ?? near[0]; s.ms = next.at - 4000; }], ['遠處', s => { s.ms = far.at - 600; }], ['站好', () => window.lab.seat()]],
});
window.lab.marks = { hit: hit.at, far: far.at, cloud: strikes.find(s => s.kind === 'cloud').at };
