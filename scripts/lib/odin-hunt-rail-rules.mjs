// G8L-211 狩獵沉浸：電影滑軌（g211-hunt-rail）的軌跡量尺與規則表（test-g211-odin-hunt-rail.mjs 跑真程式與變異體，傳入模組）。
// 出處：使用者 2026-12-22「運鏡再絲滑一些…沒有電影鏡頭滑軌感…很生硬」「小視窗都只出現一下下、卡頓…出現久一點直到鏡頭回到角色近處」；
// 參考影片 ref/m.npy（98 秒 0 次硬切、加減速 2～5 秒、幾乎不靜止）；工作單【要做】1～6。量尺只看導演寫出的畫面（eye、aim、fov），不看內部狀態。
import assert from 'node:assert/strict';
import { world, hunt } from './odin-hunt-rules.mjs';
import { caveWorld, caveHunt } from './odin-hunt-cave-rules.mjs';

const DEG = Math.PI / 180;
const turnTo = (a, b) => ((((b - a + 540) % 360) + 360) % 360) - 180;
const bear = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2]; return [Math.atan2(dx, dy) / DEG, Math.atan2(-dz, Math.hypot(dx, dy)) / DEG]; };

// 固定劇本（沒有亂數）：主角用走的（每秒 6.7 格，原廠 150 ms 一格）。every：每幾個 16 ms 世界刻度畫一幀（1＝62.5、2＝31、4＝15.6 fps）——世界本身不變。
export const SCENES = Object.freeze({
  野外單怪: { ms: 240000, o: { killMs: 9000 } },
  連戰: { ms: 240000, o: { killMs: 3900 } },
  主角移動中: { ms: 240000, o: { killMs: 1300, march: true, size: [2400, 400] } },
  洞穴: { ms: 240000, cave: true },
});
export function play(mod, name, { every = 1, ms, ...extra } = {}) {
  const s = SCENES[name], c = s.cave ? caveWorld(true, 9) : null, o = { smooth: true, ...s.o, ...extra }, w = world(mod, { ...c, ...o });
  w.cave = Boolean(c); w.reduced = Boolean(o.reduced); w.director.set(true, w.tick);
  w.run(ms ?? s.ms, c ? caveHunt(w, o) : hunt(w, o), every);
  return w;
}
const q = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
// 逐幀差分：速度、加速度、加加速度（鏡頭位置：格；朝向：度；鏡片：度）。硬切＝畫面真的跳（標了切、而且位置跳 >1 格或朝向跳 >3°；或沒標卻跳 >2.5 格）。
export function motion(frames) {
  const cuts = [], eyeA = [], eyeJ = [], turnV = [], turnA = [], turnJ = [], fovV = []; let prev = null, v0 = null, a0 = null, still = 0, stillMax = 0;
  for (const f of frames) {
    if (!f.out) { prev = v0 = a0 = null; continue; }
    const m = f.out.main, [yaw, pitch] = bear(m);
    if (prev) {
      const s = (f.at - prev.at) / 1000, step = m.eye.map((x, k) => x - prev.m.eye[k]), jump = Math.hypot(...step), dy = turnTo(prev.yaw, yaw) * Math.cos(pitch * DEG), dp = pitch - prev.pitch, turn = Math.hypot(dy, dp);
      if (f.out.cut ? jump > 1 || turn > 3 : jump > 2.5) { cuts.push(f.at); v0 = a0 = null; stillMax = Math.max(stillMax, still); still = 0; }
      else {
        const v = { e: step.map(x => x / s), t: [dy / s, dp / s] }; turnV.push(Math.hypot(...v.t)); fovV.push(Math.abs(m.fov - prev.m.fov) / s);
        still = Math.hypot(...v.e) < 0.02 && turnV.at(-1) < 0.05 && fovV.at(-1) < 0.02 ? still + s * 1000 : 0; stillMax = Math.max(stillMax, still);
        if (v0) { const a = { e: v.e.map((x, k) => (x - v0.e[k]) / s), t: v.t.map((x, k) => (x - v0.t[k]) / s) }; eyeA.push(Math.hypot(...a.e)); turnA.push(Math.hypot(...a.t));
          if (a0) { eyeJ.push(Math.hypot(...a.e.map((x, k) => (x - a0.e[k]) / s))); turnJ.push(Math.hypot(...a.t.map((x, k) => (x - a0.t[k]) / s))); }
          a0 = a; }
        v0 = v;
      }
    }
    prev = { at: f.at, m, yaw, pitch };
  }
  const min = (frames.at(-1).at - frames[0].at) / 60000;
  return { cuts: cuts.length, cutsPerMin: cuts.length / min, turnV: Math.max(...turnV), turnA: Math.max(...turnA), turnA99: q(turnA, 0.99), turnJ: Math.max(...turnJ), turnJ99: q(turnJ, 0.99), eyeA: Math.max(...eyeA), eyeA99: q(eyeA, 0.99), eyeJ: Math.max(...eyeJ), eyeJ99: q(eyeJ, 0.99), fovV: Math.max(...fovV), stillMax };
}
// 小視窗：離場中主角在主畫面裡小（<5%）或出框的時間，有多少時間小視窗開著；開關幾次、最短開多久。
export function pips(mod, w) {
  let need = 0, have = 0, open = 0, from = null; const spans = [];
  for (const f of w.frames) {
    const on = Boolean(f.out?.pip); if (on && from === null) { from = f.at; open++; } if (!on && from !== null) { spans.push(f.at - from); from = null; }
    if (!f.out || !f.d.departing || f.d.swapped) continue;
    const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect), seen = Math.abs(at.sx) < 0.85 && Math.abs(at.sy) < 0.8;
    if (at.size < 0.05 || !seen) { need++; if (on) have++; }
  }
  return { need: need * 0.016, share: need ? have / need : 1, open, shortest: spans.length ? Math.min(...spans) / 1000 : 0 };
}
