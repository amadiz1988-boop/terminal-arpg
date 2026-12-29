// G8L-211 塵捲風互動：腳邊的沙往它那邊跑、走進去四周都在轉、身上沾沙。路線與推人是 odin-gfx-funnel-path.mjs 那一份（伺服器也照它），這裡只管畫。
// 依據（g211-weather-evidence/EVIDENCE-2.md 第八節）：底部最濃、紙屑跟著飛；人停下來看，沒人逃。
import { smooth } from './odin-gfx-funnel.mjs';
import { JOB } from './odin-gfx-weather-act.mjs';
import { PEOPLE } from './odin-weather-act.mjs';

export const DEVIL = Object.freeze({ near: 7 }); // 幾格內腳邊的沙開始跑
// 沾沙多快（給 createCoat）：坐在裡面也會；經過只有幾秒，所以比沙塵暴快 8 倍。d：{ u 這一趟走到幾成, pos: [x, z], strength }
export const dustRate = (d, p) => (d ? 8 * d.strength * smooth(0, 0.1, d.u) * (1 - smooth(0.85, 0.98, d.u)) * (1 - smooth(0.8, 2.6, Math.hypot(p.x - d.pos[0], p.z - d.pos[1]))) : 0);
// 這一格要畫的東西（交給 installAct）。o：{ devil, hero, people（≤24，含自己；格子中心）, shed?（剛抖下來的）, now, calm? }
export function devilJobs({ devil: d, now, hero, people, shed = [], calm = false }) {
  const jobs = [], soft = calm ? 0.5 : 1;
  for (const s of shed) { const t = (now - s.at) / 1000; if (t >= 0 && t < 1) jobs.push({ kind: JOB.shed, x: s.x, z: s.z, ground: s.ground, t, size: 1, amount: 0.35 + 0.5 * s.amount, seed: s.id % 9973 }); }
  if (!d || !(d.strength > 0.02)) return jobs;
  const live = d.strength * smooth(0, 0.1, d.u) * (1 - smooth(0.85, 0.98, d.u)), mine = Math.hypot(hero.x - d.pos[0], hero.z - d.pos[1]);
  jobs.push({ kind: JOB.swirl, x: d.pos[0], z: d.pos[1], ground: d.ground, t: 0.5, size: 1.5, amount: 0.75 * live, seed: 11 }); // 紙屑、葉子跟著飛
  if (mine < 3) for (let i = 0; i < 2; i++) jobs.push({ kind: JOB.swirl, x: hero.x, z: hero.z, ground: hero.ground, t: 0.5, size: 1.9 + 0.9 * i, amount: 0.8 * live * soft * (1 - smooth(0.6, 2.6, mine)), seed: 40 + i }); // 走進去：四周全是轉的沙
  for (const p of people.slice(0, PEOPLE)) { // 腳邊的沙往它那邊跑：還沒靠近就看得出它在哪
    const v = [d.pos[0] - p.x, d.pos[1] - p.z], r = Math.hypot(...v); if (r > DEVIL.near || r < 0.6) continue;
    jobs.push({ kind: JOB.inflow, x: p.x, z: p.z, ground: p.ground, dir: v.map(x => x / r), t: 0.5, size: Math.min(2.2, r), amount: 0.7 * live * soft * (1 - smooth(2.5, DEVIL.near, r)), seed: p.id % 9973 });
  }
  return jobs;
}
