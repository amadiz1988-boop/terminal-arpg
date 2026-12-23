// G8L-211 狩獵沉浸：電影滑軌（g211-hunt-rail）的軌跡量尺與規則表（test-g211-odin-hunt-rail.mjs 跑真程式與變異體，傳入模組）。
// 出處：使用者 2026-12-22「運鏡再絲滑一些…沒有電影鏡頭滑軌感…很生硬」「小視窗都只出現一下下、卡頓…出現久一點直到鏡頭回到角色近處」；
// 參考影片 ref/m.npy（98 秒 0 次硬切、加減速 2～5 秒、幾乎不靜止）；工作單【要做】1～6。量尺只看導演寫出的畫面（eye、aim、fov），不看內部狀態。
import assert from 'node:assert/strict';
import { world, hunt, shotId } from './odin-hunt-rules.mjs';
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
  let need = 0, have = 0, open = 0, from = null, was = null; const spans = [];
  for (const f of w.frames) {
    const s = was === null ? 0 : (f.at - was) / 1000; was = f.at;
    const on = Boolean(f.out?.pip); if (on && from === null) { from = f.at; open++; } if (!on && from !== null) { spans.push(f.at - from); from = null; }
    if (!f.out || !f.d.departing) continue;
    const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect), seen = Math.abs(at.sx) < 0.85 && Math.abs(at.sy) < 0.8;
    if (at.size < 0.05 || !seen) { need += s; if (on) have += s; }
  }
  return { need, share: need ? have / need : 1, open, shortest: spans.length ? Math.min(...spans) / 1000 : 0 };
}

// 改前（05110c6fe）同一支量尺、同樣 8 分鐘：每分鐘硬切、各鏡位佔畫面時間（四個場景合計）。數字由 play()＋motion() 在改前的導演量出來，寫在這裡當基準。
const BEFORE = Object.freeze({ cutsPerMin: { 野外單怪: 13.5, 連戰: 15.8, 主角移動中: 15.6, 洞穴: 14.6 }, share: { B1: 0.097, B2: 0.083, B3: 0.076, B4: 0.086, B5: 0.047, B6: 0.03, B7: 0.236, B8: 0.102, X: 0.242 } });
const KEY = { N1: 'B1', N2a: 'B2', N2b: 'B2', N3: 'B3', N4: 'B4', N5a: 'B5', N5b: 'B5', N6: 'B6', N6c: 'B6', N7: 'B7', N8: 'B8' };
let cached = { mod: null, runs: null }; // 同一個模組的四段 8 分鐘只跑一次、幾條規則共用；只留最近一個（data: URL 載入的變異體不會被回收，全留著會吃光記憶體）
const long = mod => { if (cached.mod !== mod) cached = { mod, runs: Object.fromEntries(Object.keys(SCENES).map(name => [name, play(mod, name, { ms: 480000 })])) }; return cached.runs; };
const onScreen = (mod, w, f, x = 1) => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect); return Math.abs(at.sx) <= x && Math.abs(at.sy) <= 1; };
// 假的目標：主角走 2 秒、停 1 秒、注視點跳 40°、再走——餵給滑軌，回傳每 ms 的畫面（step：一幀幾毫秒）
const goalAt = t => { const s = t / 1000, x = 6.7 * (Math.min(2, Math.max(0, s - 0.5)) + Math.max(0, s - 6)), jump = s >= 3.5 ? 7 : 0; return { eye: [x, -10, 3], aim: [x + jump, 0, 1], fov: s >= 3.5 ? 40 : 30 }; };
const ride = (rail, step, ms, goal = goalAt, o) => { const out = []; for (let t = 0; t <= ms; t += step) out.push([t, rail.step(goal(t), t ? step : 0, o)]); return out; };

// ---- 規則表：[名稱, rule(導演模組, 航線模組)]
export const RAIL_RULES = [
  ['滑軌：起步、停下、換方向都緩——主角一走（每秒 6.7 格）、一停、注視點跳 35° 時，位置加速度 ≤ 60 格／秒²、轉向每秒 ≤ 24°、加加速度有限；停下 2 秒內到位、等速走時落後不到 1 格', (_mod, fl) => {
    const rail = fl.createRail(), list = ride(rail, 8, 9000), acc = []; let turn = 0;
    for (let i = 2; i < list.length; i++) { const v = k => list[k][1].eye[0], a = (v(i) - 2 * v(i - 1) + v(i - 2)) / 0.008 ** 2; acc.push(a); turn = Math.max(turn, Math.abs(turnTo(bear(list[i - 1][1])[0], bear(list[i][1])[0])) / 0.008); }
    const jerk = acc.slice(1).map((a, i) => Math.abs(a - acc[i]) / 0.008);
    assert.ok(Math.max(...acc.map(Math.abs)) <= 60 && Math.max(...acc) >= 15, `位置加速度最大 ${Math.max(...acc.map(Math.abs)).toFixed(0)}`); assert.ok(Math.max(...jerk) <= 1500, `加加速度最大 ${Math.max(...jerk).toFixed(0)}`);
    assert.ok(turn <= 24 + 1e-6 && turn >= 10, `轉向最快每秒 ${turn.toFixed(1)}°`);
    const at = ms => list.find(([t]) => t >= ms)[1]; assert.ok(Math.abs(at(4500).eye[0] - goalAt(4500).eye[0]) < 0.05, '停下 2 秒還沒到位'); assert.ok(Math.abs(at(2300).eye[0] - goalAt(2300).eye[0]) < 1, `等速走時落後 ${(goalAt(2300).eye[0] - at(2300).eye[0]).toFixed(2)} 格`);
  }],
  ['滑軌和影格率無關：同一個目標用 15、30、60 fps 餵，同一刻的位置差 ≤ 0.35 格、朝向差 ≤ 1.5°、鏡片差 ≤ 0.6°', (_mod, fl) => {
    const [a, b, c] = [16, 32, 64].map(step => new Map(ride(fl.createRail(), step, 9024)));
    for (const [t, v] of c) for (const w of [a.get(t), b.get(t)]) { assert.ok(Math.hypot(...v.eye.map((x, k) => x - w.eye[k])) <= 0.35, `${t} ms 位置差 ${Math.hypot(...v.eye.map((x, k) => x - w.eye[k])).toFixed(2)}`); assert.ok(Math.abs(turnTo(bear(v)[0], bear(w)[0])) <= 1.5, `${t} ms 朝向差 ${turnTo(bear(v)[0], bear(w)[0]).toFixed(2)}°`); assert.ok(Math.abs(v.fov - w.fov) <= 0.6, `${t} ms 鏡片差`); }
  }],
  ['滑軌的邊界：剛切過的第一幀就在新機位、第二幀接上目標的速度（不從零起步）；主角瞬移（hop）位置直接到位、朝向照樣慢慢轉；俯角推過 90° 畫面不翻；位置守速度上限（cap）；構圖守門（keep）把快出框的主角留在框邊', (_mod, fl) => {
    const rail = fl.createRail(), move = t => ({ eye: [t * 0.01, 0, 5], aim: [t * 0.01, 10, 5], fov: 40 }), r = ride(rail, 16, 480, move); // 每秒 10 格
    assert.deepEqual(r[0][1].eye, [0, 0, 5]); assert.ok(r[2][1].eye[0] - r[1][1].eye[0] >= 0.12, '切過去時鏡頭要已經在動');
    rail.reset(); assert.deepEqual(rail.step({ eye: [90, 0, 5], aim: [90, 10, 5], fov: 40 }, 16).eye, [90, 0, 5], '切：直接到位');
    const hop = fl.createRail(); ride(hop, 16, 320, () => move(0)); hop.hop(); const h = hop.step({ eye: [8, 0, 5], aim: [18, 0, 5], fov: 40 }, 16); assert.ok(Math.abs(h.eye[0] - 8) < 1e-9, '瞬移：位置到位'); assert.ok(Math.abs(bear(h)[0]) < 1, '瞬移：朝向不跟著跳');
    const down = t => { const p = Math.min(89.95, 0.0229 * t) * DEG; return { eye: [0, 0, 20], aim: [0, Math.cos(p) * 20, 20 - Math.sin(p) * 20], fov: 40 }; }; for (const [t, v] of ride(fl.createRail(), 16, 6000, down)) assert.ok(v.aim[1] > 0, `${t} ms：俯角推過 90°，畫面翻過去`);
    const slow = ride(fl.createRail(), 16, 1600, t => ({ eye: [t * 0.02, 0, 5], aim: [t * 0.02, 10, 5], fov: 40 }), { cap: () => 5 }); for (let i = 2; i < slow.length; i++) assert.ok(slow[i][1].eye[0] - slow[i - 1][1].eye[0] <= 0.0801, '超過速度上限');
    const kept = ride(fl.createRail(), 16, 8000, () => ({ eye: [0, 0, 1], aim: [20, 20, 1], fov: 40 }), { aspect: 0.46, keep: { at: [0, 10, 1], x: 0.8, up: 0.5, down: -0.6 } }).at(-1)[1]; assert.ok(Math.abs(turnTo(bear(kept)[0], 0)) <= 7.7, `主角被甩出框（差 ${turnTo(bear(kept)[0], 0).toFixed(1)}°）`);
  }],
  ['滑過去的路：頭尾各三成在加減速、中間等速；繞著主角走（到主角的距離不小於兩頭較近的那個）、兩頭剛好接上、lift 在中途升高', (_mod, fl) => {
    const e = fl.glideEase, v = s => (e(s + 1e-3) - e(s)) / 1e-3; assert.deepEqual([e(0), e(1), +e(0.5).toFixed(9)], [0, 1, 0.5]); assert.ok(v(0) < 0.02 && v(0.999) < 0.02 && v(0.15) < v(0.5) * 0.6, '頭尾沒有緩'); assert.ok(Math.abs(v(0.4) - v(0.6)) < 0.01 && v(0.5) <= 1.5, '中間不是等速');
    const h = [50, 50, 0], a = { eye: [60, 50, 2], aim: [50, 50, 1], fov: 30 }, b = { eye: [50, 44, 6], aim: [50, 50, 1], fov: 40 };
    const near = (x, y) => x.forEach((q, k) => assert.ok(Math.abs(q - y[k]) < 1e-9, `${x} 不是 ${y}`)); near(fl.glideView(a, b, 0, h, h).eye, a.eye); near(fl.glideView(a, b, 1, h, h).eye, b.eye); near(fl.glideView(a, b, 0, [53, 50, 0], h).eye, [63, 50, 2]);
    for (let s = 0; s <= 1; s += 0.05) { const g = fl.glideView(a, b, s, h, h); assert.ok(Math.hypot(g.eye[0] - 50, g.eye[1] - 50) >= 6 - 1e-9, '從主角身上穿過去'); } assert.ok(fl.glideView(a, b, 0.5, h, h, 5).eye[2] > 8.5, 'lift 沒升高');
  }],
  ['減少動態（使用者的系統設定）：不滑、不慢慢推——換鏡照舊用切，定住的鏡頭真的不動', mod => {
    const w = play(mod, '野外單怪', { ms: 120000, reduced: true }), d = w.frames.at(-1).d; assert.equal(d.glides, 0, '減少動態還在滑'); assert.ok(d.cuts >= 4, `前提：換鏡還是用切（${d.cuts}）`); // 幾刀由「減少動態的玩家」那條管（odin-hunt-read-rules）：他們也要離上一刀滿 24 秒
    const s = world(mod); s.reduced = true; s.mob(50, 202, 200); s.director.set(true, s.tick); s.run(30000, tick => { if (tick % 640 === 8) s.hit(1, 50); }); let p = null, held = 0; // 主角與怪都不動：兩次切之間鏡頭位置一點都不准動
    for (const f of s.frames) { if (p && !f.out.cut) { held++; assert.ok(Math.hypot(...f.out.main.eye.map((x, k) => x - p.out.main.eye[k])) < 1e-6, `${f.d.shot} 在 ${f.at}：減少動態還在推`); } p = f; } assert.ok(held > 1500, `前提：${held}`);
  }],
  ['小視窗不因幀率低就關（手機常態 20～30 fps）：舞台的量幀器餵 25 fps，離場 60 秒裡主角小或看不見的時間 ≥ 98% 都有小視窗、每秒更新 ≥ 15 次而且間隔平均、每次開至少 3 秒', mod => {
    const p = mod.createPipPacer(), draws = [], slow = world(mod); slow.director.set(true, slow.tick); const s2 = hunt(slow, { smooth: true }); let tick = slow.tick, on = false;
    for (let i = 0; i < 3750; i++) { slow.pip = p.available?.() ?? true; slow.run(48, s2, 3); const f = slow.frames.at(-1); tick += 40; if (f.out?.pip) { p.sample(40, tick); if (p.due?.() ?? true) { draws.push(on ? f.at - on : null); on = f.at; } } else { p.idle?.(tick); on = false; } }
    const r = pips(mod, slow); assert.ok(r.need > 15 && r.share >= 0.98, `主角小或看不見 ${r.need.toFixed(0)} 秒，只有 ${(100 * r.share).toFixed(0)}% 有小視窗`); assert.ok(r.shortest >= 3, `小視窗只閃了 ${r.shortest.toFixed(1)} 秒`);
    const gaps = draws.filter(Boolean); assert.ok(gaps.length > 200 && Math.max(...gaps) <= 66 && Math.max(...gaps) - Math.min(...gaps) <= 16, `更新間隔 ${Math.min(...gaps)}～${Math.max(...gaps)} ms`);
  }],
  ['分格的主格不受滑軌影響：主角與目標相隔 2、5、8 格，格形變時（裂開、展開、碎裂）兩個人都留在主格裡（胸口離格子左右邊至少 7.5%，實量最少 8%；camera-polish 起整張圖會往格子裡挪，照挪過的位置算）', mod => {
    for (const sep of [2, 5, 8]) { const w = world(mod); w.panels = 5; w.pip = false; let n = 0; w.mob(50, 200 + sep, 200); [[204, 206], [195, 204], [200, 193]].forEach(([x, y], i) => w.mob(60 + i, x, y)); w.director.set(true, w.tick);
      for (let id = 50, k = 0; k < 6; k++) { w.run(14000, t => { if (t % 640 === 8) w.hit(1, id); }); w.kill(id); id = 100 + k; w.mob(id, 200 + sep, 200); } // 六隻同樣耐打的：第一隻之後就知道打得夠久，排得到分格
      for (const f of w.frames) { const c = f.out?.comic; if (!c || c.beat === 'merge') continue; n++; const xs = c.panels[0].poly.map(p => p[0]), ys = c.panels[0].poly.map(p => p[1]), asp = ((Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys))) * w.aspect;
        for (const x of [200, 200 + sep]) { const at = mod.project(f.out.main, [x, 200, 0.8], asp), px = c.panels[0].place?.[0] ?? 0.5, edge = Math.min(at.sx / 2 + px, 1 - px - at.sx / 2); assert.ok(edge >= 0.075, `相隔 ${sep} 格、${c.id}：${x === 200 ? '主角' : '目標'}離主格的邊只有 ${(100 * edge).toFixed(0)}%`); } }
      assert.ok(n > 200, `前提：相隔 ${sep} 格有分格（${n}）`); }
  }],
  ['滑不過去時同一鏡會留到離上一刀滿 24 秒（camera-polish）：留著的時候一直在慢慢推近、退回來，沒有一刻死停超過 2 秒；推近不超過一成；只有一個機位看得到主角時不會白切回原地', mod => {
   for (const half of [5, 3]) { // 兩側是牆、站著打同一隻：寬的（5 格）有別的機位可換但幾乎滑不過去；窄的（3 格）只剩一個機位
    const wall = (x, y) => { const a = Math.abs(Math.round(y) - 200); return a < half || a > half + (half === 3 ? 2 : 1); }, w = world(mod, { walkable: wall }); w.pip = false; w.mob(7, 201.2, 200); w.director.set(true, w.tick); let next = 0; w.run(180000, t => { if (t >= next) { w.hit(1, 7); next = t + 650; } });
    let held = 0, most = 0, still = 0, stop = 0, far = null, prev = null; for (const f of w.frames) { if (!f.out) continue; const v = f.out.main, same = prev && f.d.shot === prev.d.shot && !f.out.cut && !f.d.shot.startsWith('G:'), d = Math.hypot(...v.eye.map((x, i) => x - v.aim[i]));
      held = same ? held + 16 : 0; if (!same) far = null; most = Math.max(most, held); const step = prev ? Math.hypot(...v.eye.map((x, i) => x - prev.out.main.eye[i])) : 1; still = same && step < 0.02 * 0.016 ? still + 16 : 0; stop = Math.max(stop, still); if (same && held > 1000) { far = Math.max(far ?? 0, d); assert.ok(d >= far * 0.86, `${f.d.shot} 推近了 ${(100 * (1 - d / far)).toFixed(0)}%`); } prev = f; }
    if (half === 5) assert.ok(most >= 20000 && most <= 25600, `同一鏡最久 ${(most / 1000).toFixed(1)} 秒`); else assert.ok(w.frames.at(-1).d.cuts <= 1, `只有一個機位還切了 ${w.frames.at(-1).d.cuts} 刀`); assert.ok(stop <= 2000, `死停 ${(stop / 1000).toFixed(1)} 秒`); }
  }],
  ['少切多滑：四個場景各 8 分鐘，硬切 ≤ 改前的三分之一、平均每分鐘 ≤2.5 刀（camera-polish 工作單）；鏡位佔比和改前差不到 5 個百分點、遠景不到 2.5（沒有變單調）', mod => {
    const sum = {}; let all = 0, cuts = 0;
    for (const [name, w] of Object.entries(long(mod))) { const m = motion(w.frames); cuts += m.cutsPerMin / 4; assert.ok(m.cutsPerMin <= BEFORE.cutsPerMin[name] / 3, `${name}：每分鐘硬切 ${m.cutsPerMin.toFixed(1)} 次，改前 ${BEFORE.cutsPerMin[name]}`);
      for (const f of w.frames) if (f.out) { all++; const s = shotId(f.d) ?? '', k = s.startsWith('X') ? 'X' : KEY[s]; if (k) sum[k] = (sum[k] ?? 0) + 1; } }
    assert.ok(cuts <= 2.5, `四個場景平均每分鐘 ${cuts.toFixed(2)} 刀（實量 2.0；滑不過去就馬上切 2.7）`);
    for (const [k, want] of Object.entries(BEFORE.share)) assert.ok(Math.abs((sum[k] ?? 0) / all - want) <= (k === 'B5' ? 0.025 : 0.05), // 遠景（B5）最好滑，不管的話會越播越多：收緊到 2.5（實量 +0.7；已經播夠還拿來當便橋 +4.0）
        `${k} 佔 ${(100 * (sum[k] ?? 0) / all).toFixed(1)}%，改前 ${(100 * want).toFixed(1)}%`);
  }],
  ['絲滑：四個場景兩次切之間，轉向的加速度 p99 ≤ 160°／秒²（改前 277～1494）、加加速度 p99 ≤ 3000（改前 6 萬以上）、位置加速度 p99 ≤ 60、鏡片每秒 ≤ 24°；而且不死停：完全靜止 ≤ 1.5 秒（改前 1.8～6.1）；主角在畫面裡 ≥ 94%', mod => {
    for (const [name, w] of Object.entries(long(mod))) { const m = motion(w.frames), near = w.frames.filter(f => f.out && !f.d.departing), ok = near.filter(f => onScreen(mod, w, f)).length / near.length;
      assert.ok(m.turnA99 <= 160 && m.turnJ99 <= 3000, `${name}：角加速 p99 ${m.turnA99.toFixed(0)}、加加速度 p99 ${m.turnJ99.toFixed(0)}`); assert.ok(m.eyeA99 <= 60, `${name}：位置加速度 p99 ${m.eyeA99.toFixed(0)}`); assert.ok(m.fovV <= 24, `${name}：鏡片每秒 ${m.fovV.toFixed(0)}°`);
      assert.ok(m.stillMax <= 1500, `${name}：完全靜止 ${(m.stillMax / 1000).toFixed(1)} 秒`); assert.ok(ok >= 0.94, `${name}：主角在畫面裡 ${(100 * ok).toFixed(1)}%`); }
  }],
  ['30 fps、15 fps 一樣絲滑：連戰 8 分鐘，硬切不超過改前三分之一、角加速 p99 ≤ 160、主角在畫面裡 ≥ 94%', mod => {
    for (const every of [2, 4]) { const w = play(mod, '連戰', { every, ms: 480000 }), m = motion(w.frames), near = w.frames.filter(f => f.out && !f.d.departing), ok = near.filter(f => onScreen(mod, w, f)).length / near.length;
      assert.ok(m.cutsPerMin <= BEFORE.cutsPerMin.連戰 / 3 + 0.3, `${62.5 / every} fps：每分鐘硬切 ${m.cutsPerMin.toFixed(1)}`); assert.ok(m.turnA99 <= 160, `${62.5 / every} fps：角加速 p99 ${m.turnA99.toFixed(0)}`); assert.ok(ok >= 0.94, `${62.5 / every} fps：主角在畫面裡 ${(100 * ok).toFixed(1)}%`); }
  }],
  ['主角這一步要走出畫面就馬上跟，不等這一鏡播滿：五種節奏各 8 分鐘，踏出那種一步之後半秒內就換鏡的 ≥ 20%（實量 26%，不看這件事 15%；camera-polish 之後滑不過去不再馬上用切的，比改前的 22% 少）', mod => {
    let soon = 0, all = 0; for (const killMs of [3300, 3900, 4500, 5200, 6500]) { const w = world(mod, { smooth: true }), asks = [], send = w.event; w.event = e => { const f = w.frames.at(-1); if (e.e === 'mv' && f?.out && !f.d.departing && Math.abs(mod.project(f.out.main, [e.tx, e.ty, 0.8], w.aspect).sx) > 1) asks.push([w.tick, f.d.cuts + f.d.glides]); send(e); };
      w.director.set(true, w.tick); w.run(480000, hunt(w, { smooth: true, killMs })); all += asks.length; soon += asks.filter(([at, n]) => w.frames.some(f => f.at >= at && f.at <= at + 500 && (f.d.departing || f.d.cuts + f.d.glides > n))).length; }
    assert.ok(all >= 100, `前提：要走出畫面的步 ${all} 次`); assert.ok(soon / all >= 0.2, `半秒內跟上的只有 ${((100 * soon) / all).toFixed(0)}%`);
  }],
  ['滑的路上不進樹、不穿地，主角看得見；景深：滑到一半一定全清楚（FOCUS-RULES R10 移動中不准近焦），到位才帶進來', mod => {
    const tree = (x, y) => ((x % 11) + 11) % 11 < 2 && ((y % 9) + 9) % 9 < 2; let low = 0, inside = 0, from = null, mid = 0, seen = 0, all = 0;
    for (const killMs of [5200, 3900, 7000]) { const w = play(mod, '連戰', { ms: 600000, killMs, walkable: (x, y) => !tree(x, y), tops: (x, y) => (tree(x, y) ? 7 : 0) }); // 三種節奏合計（camera-polish）：單一節奏只有四十幾段滑，貼樹的比例差到 3.4～5.4%
    for (const f of w.frames) { const g = f.out && f.d.shot?.startsWith('G:'); if (!g) { from = null; continue; } from ??= f; if (f.d.shot !== from.d.shot || f.out.cut) from = f; all++; if (onScreen(mod, w, f)) seen++; const e = f.out.main.eye; if (e[2] < 6) { low++; if (tree(Math.round(e[0]), Math.round(e[1]))) inside++; }
      if (f.at - from.at >= 500 && f.at - from.at <= 1800) { mid++; assert.equal(f.optics.dof.mode, 0, `${f.d.shot}：滑到一半開了景深`); } } from = null; }
    assert.ok(low > 1000 && mid > 500, `前提：低空滑 ${low} 幀`); assert.ok(inside / low <= 0.01, `滑進樹裡 ${(100 * inside / low).toFixed(1)}%`); assert.ok(seen / all >= 0.94, `滑的時候主角在畫面裡 ${(100 * seen / all).toFixed(1)}%`);
    // 貼著樹（一格內）：主角站著打才量得準——走路的時候鏡頭跟著他，常從樹旁邊經過
    let by = 0, slid = 0; for (const [x, y] of [[201, 202], [202, 205], [203, 208], [204, 204], [206, 203], [207, 206]]) { const w = world(mod, { hero: [x, y], walkable: (a, b) => !tree(a, b), tops: (a, b) => (tree(a, b) ? 7 : 0) }); let next = 0; w.pip = false; w.mob(101, x + 1.2, y); w.director.set(true, w.tick); w.run(120000, t => { if (t >= next) { w.hit(1, 101); next = t + 650; } });
      for (const f of w.frames) { const e = f.out?.main.eye; if (!e || !f.d.shot?.startsWith('G:') || e[2] > 7) continue; slid++; by += [-1, 0, 1].some(a => [-1, 0, 1].some(b => tree(Math.round(e[0]) + a, Math.round(e[1]) + b))); } }
    assert.ok(slid > 4000 && by / slid <= 0.025, `滑的時候貼著樹 ${((100 * by) / slid).toFixed(1)}%（${slid} 幀；實量 0.7%，不看樹 9%）`);
  }],
  ['離場的小視窗不蓋到主角的頭（中控 12/23 看樣片）：剛起飛與飛回到近處，他在主畫面裡夠大（身高兩成畫面高）又在框內就不開、開著就收——算起來被柱子隔著也一樣（主畫面的柱子會打洞）；起飛時他正往框外走，鏡頭一秒內跟上就不開', mod => {
    const at = f => { const p = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], 0.46); return { inside: Math.abs(p.sx) < 0.85 && Math.abs(p.sy) < 0.8, size: p.size }; }, big = f => at(f).inside && at(f).size >= 0.13;
    const fly = ring => { const w = world(mod, { smooth: true }), step = hunt(w, { smooth: true }); w.cave = true; w.ring = false; w.walkable = (x, y) => { const d = Math.hypot(x - w.hero.position[0], y - w.hero.position[1]); return !(w.ring && d > 0.7 && d < 2.3); }; w.director.set(true, w.tick); // ring：他身邊一圈柱子，視線算起來一律被擋
      while (!w.frames.at(-1)?.d.departing && w.tick < 300000) w.run(16, step); assert.ok(w.frames.at(-1).d.departing, '前提：起飛'); w.ring = ring; w.step = step; return w; };
    const w = fly(true); let from = w.frames.length; w.run(1600, w.step); for (const f of w.frames.slice(from)) if (big(f)) assert.ok(!f.d.pip, `起飛後 ${((f.at - w.frames[from].at) / 1000).toFixed(1)} 秒：他還在眼前就開了小視窗`); assert.ok(w.frames.slice(from).filter(big).length > 60, '前提：起飛時他還很大');
    w.ring = false; while (!/^(X3|LAND)$/.test(w.frames.at(-1).d.seg ?? '') && w.frames.at(-1).d.departing) w.run(16, w.step); w.ring = true; from = w.frames.length; while (w.frames.at(-1).d.departing) w.run(16, w.step); const back = w.frames.slice(from).filter(f => f.out && f.d.departing && big(f)); assert.ok(back.length > 60 && back.filter(f => f.d.pip).length <= 6, `飛回到眼前：${back.length} 幀裡小視窗還開著 ${back.filter(f => f.d.pip).length} 幀`);
    const s = fly(false), v = s.frames.at(-1).out.main, d = [v.aim[0] - v.eye[0], v.aim[1] - v.eye[1]], l = Math.hypot(...d), k = Math.sign(mod.project(v, [s.hero.position[0], s.hero.position[1], 0.8], 0.46).sx) || 1; s.hero.position = [s.hero.position[0] + (d[1] / l) * 2.4 * k, s.hero.position[1] - (d[0] / l) * 2.4 * k, 0]; from = s.frames.length; s.run(1200);
    assert.ok(!at(s.frames[from]).inside && at(s.frames.at(-1)).inside, '前提：起飛時走出框、一秒內鏡頭跟上'); assert.ok(s.frames.slice(from).every(f => !f.d.pip), '他才走出框一下子，小視窗就開了');
  }],
];
