// 雷暴互動測試頁。推人、跌倒用假資料演（正式由遊戲伺服器決定）；時間表與畫面是真的模組。
import { installStorm } from '../../ops/ro-stack/dashboard/odin-gfx-storm.mjs';
import { STORM, flashOf, flinchOf, hitOf, momentOf, roundsOf, shakeAt, strikesOf, tribAt } from '../../ops/ro-stack/dashboard/odin-weather-storm.mjs';
import { WebGL, gl, glState, start } from './lab.mjs';
const MIN = 60e3, T0 = 1.8e12, HOUSES = [[74, 116, 14, 11, 8], [92, 119, 12, 10, 7], [108, 117, 15, 12, 9], [68, 94, 11, 15, 8], [66, 74, 12, 15, 7], [120, 96, 12, 14, 8], [121, 76, 12, 15, 7], [76, 60, 16, 11, 8], [100, 58, 14, 12, 7]];
const inside = (x, y) => HOUSES.some(([a, b, w, d]) => x >= a - 1 && x <= a + w + 1 && y >= b - 1 && y <= b + d + 1);
const event = { id: 'w-lab-0', kind: 'thunder', view: { x: 100, y: 95 }, phases: { announce: T0 - 40 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + 15 * MIN, clear: T0 + 23 * MIN } };
const open = (x, y) => !inside(x, y), strikes = strikesOf(event, { open }), rounds = roundsOf(event, { open }), near = strikes.filter(s => s.kind === 'near'), trial = rounds[0], hit = trial.hits.at(-1), far = strikes.find(s => s.kind === 'far' && s.at > T0 - 6 * MIN && s.y > 100), rested = new Map();
const tool = installStorm({ gl, glState, WebGL });
start({
  name: '雷暴', from: trial.from,
  views: { near: { name: '俯視', top: [hit.x + 0.5, hit.y + 0.5], far: 62, turn: 0 }, wide: { name: '俯視拉遠', top: [100, 95], far: 130, turn: 0 }, street: { name: '街上平視', eye: [98, 2.6, 80], look: [far.x * 0.5 + 50, 17, far.y * 0.5 + 45], fov: 58 }, stand: { name: '站在旁邊看', eye: [hit.x - 13, 3.2, hit.y - 7], look: [hit.x + 1, 7.5, hit.y + 1], fov: 58 }, sky: { name: '抬頭看雷雲', eye: [hit.x - 9, 1.6, hit.y - 15], look: [hit.x + 1, 9.5, hit.y + 1], fov: 74 } },
  view(state, v) { const s = strikes[momentOf(strikes, state.ms).index - 1], k = s ? shakeAt(s, hit.x, hit.y, state.ms, state.calm) : 0, t = state.ms / 1000 % 100; if (!k) return v; const dx = Math.sin(t * 71) * k, dy = Math.cos(t * 83) * k; return v.top ? { ...v, top: [v.top[0] + dx, v.top[1] + dy] } : { ...v, look: [v.look[0] + dx, v.look[1] + dy, v.look[2]] }; },
  light: () => ({ top: [0.13, 0.16, 0.22], low: [0.3, 0.34, 0.4], cloud: 1, dir: [0.4, 0.8, -0.3], sun: [0.1, 0.11, 0.13], sky: [0.42, 0.46, 0.55], wet: 1 }),
  scene(B) { B.flat(-60, -60, 260, 260, 0, [0.5, 0.48, 0.45]); HOUSES.forEach(([x, z, w, d, h], i) => B.house(x, z, w, d, h, [[0.76, 0.7, 0.6], [0.7, 0.62, 0.52], [0.8, 0.76, 0.68]][i % 3], [[0.46, 0.24, 0.2], [0.3, 0.36, 0.46]][i % 2])); for (const [x, z] of [[88, 108], [113, 110], [83, 82], [116, 90], [90, 70]]) B.tree(x, z, 7, [0.2, 0.32, 0.18]); },
  // 一個人站在落點上、旁邊幾個、其他人散在附近
  spots: n => Array.from({ length: n }, (_, i) => { const a = i * 2.399, r = i === 0 ? 0.3 : 1.2 + 1.35 * Math.sqrt(i * 2.2); return [hit.x + 0.5 + Math.cos(a) * r, hit.y + 0.5 + Math.sin(a) * r]; }),
  step(state, dt) {
    const s = strikes[momentOf(strikes, state.ms).index - 1]; // 剛打完的那一次
    for (const p of state.people) {
      if (s?.kind === 'near' && state.ms - s.at < 200 && state.ms - (rested.get(p.id) ?? -Infinity) > STORM.rest) { const h = hitOf(s, Math.floor(p.x), Math.floor(p.z)); if (h) { rested.set(p.id, state.ms); p.go = [h.away[0] * h.push, h.away[1] * h.push]; p.up = state.ms + h.fall; if (s.last) p.blessed = state.ms; } }
      p.aura = p.blessed && state.ms >= p.blessed ? Math.max(0, 1 - (state.ms - p.blessed) / STORM.aura) ** 0.5 : 0;
      if (p.go) { const k = Math.min(1, dt * 9), [x, z] = p.go; p.x += x * k; p.z += z * k; p.go = Math.hypot(x, z) < 0.02 ? null : [x * (1 - k), z * (1 - k)]; }
      const down = p.up > state.ms ? 1 : 0; p.lie += (down - p.lie) * Math.min(1, dt * (down ? 14 : 5)); p.squash = s ? flinchOf(s, p.x - 0.5, p.z - 0.5, state.ms) : 0;
    }
  },
  frame: ({ state, view, proj, width, height }) => tool.frame({ ms: state.ms, strikes, rounds, people: state.people, view, proj, width, height, level: state.level, calm: state.calm }),
  info: state => { const m = momentOf(strikes, state.ms), g = tribAt(rounds, state.ms); if (g) return `雷劫：${g.open > 0.05 ? '雲破天開' : g.hush > 0.05 ? '天雷將至' : g.heat > 0 ? `第 ${trial && g.round.hits.filter(h => h.at <= state.ms).length} 道` : '聚雲'}`; return m.flash ? `閃光（${{ near: '打在附近', far: '遠處', cloud: '雲裡' }[m.flash.kind]}）${Math.round(flashOf(m.flash, state.ms) * 100)}%` : m.omen ? `火花：${((m.omen.at - state.ms) / 1000).toFixed(1)} 秒後打下來` : `下一次 ${((strikes[m.index]?.at - state.ms) / 1000).toFixed(1)} 秒後`; },
  jumps: [['渡劫', s => { s.ms = (rounds.find(x => x.from > s.ms - 1000) ?? rounds[0]).from; window.lab.seat(); }], ['天雷柱', s => { s.ms = rounds[0].last - 6000; window.lab.seat(); }], ['打在附近', s => { const next = near.find(x => x.at > s.ms + 4000) ?? near[0]; s.ms = next.at - 4000; }], ['遠處', s => { s.ms = far.at - 600; }], ['站好', () => { rested.clear(); window.lab.seat(); }]],
});
window.lab.marks = { from: trial.from, first: trial.hits[0].at, fourth: trial.hits[3].at, hit: hit.at, far: far.at, cloud: strikes.find(s => s.kind === 'cloud').at };
