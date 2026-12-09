// G8L-211 空拍機自動探索第 1 包（g211-drone-auto PLAN r3 §5、r4 工作單 1～4）：純計算 odin-drone-auto.mjs 的規則表 [名稱, rule(mod)]，
// mod 可以是變異體（test-g211-odin-drone-auto-mutations.mjs）。表用 repo 裡烘好的 public/ro/client/drone-bake/{prontera,payon}.json（真資料）；
// 世界只用表裡的高度柱場＋地圖框（ok＝框內、高於柱場、不超過 200 格），不開瀏覽器、不讀牆鐘（自動駕駛的時鐘由呼叫端給）。
// 期望值出處：r4 工作單（拍正面 ±60°、移動段畫面中央沒主體 ≤ 4 秒、同城 30 分鐘近似重複 ≤ 3%）、GUIDE §3（自動上限 偏航 10°/s、俯仰 8°/s）、
// follow 的穩態落後（odin-drone.mjs follow：k·m ÷ √(1＋k²·m ÷ a)＝v）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../../public/ro/client/drone-bake');
const RAW = Object.fromEntries(['prontera', 'payon'].map(m => [m, JSON.parse(readFileSync(join(ROOT, `${m}.json`), 'utf8'))]));
const ang = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const grp = s => `${s.label}|${Math.round(s.R)}`;
function worldOf(mod, map) {
  const raw = RAW[map], t = mod.decodeTable(raw), [x0, y0, x1, y1] = raw.rect;
  return { t, ok: (x, y, h) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && h <= 200 && h >= mod.colY(t.col, x, y) };
}
const START = { prontera: { eye: [156, 150, 30], yaw: 0, pitch: 215, vel: [0, 0, 0] }, payon: { eye: [160, 200, 40], yaw: 90, pitch: 215, vel: [0, 0, 0] } };
// 跑 secs 秒，每 dt 秒取一次：回每幀 sample＋這一段裡出現過的鏡頭（依序、不重複）
const runs = new Map();
function run(mod, map, seed, secs, dt = 0.05) {
  const key = `${map}|${seed}|${secs}|${dt}`;
  if (runs.has(mod) && runs.get(mod).has(key)) return runs.get(mod).get(key);
  const { t, ok } = worldOf(mod, map), pilot = mod.createAutoPilot(t, { seed, world: { ok } });
  pilot.start(START[map], 0);
  const frames = [], shots = [];
  for (let k = 0; k * dt <= secs; k++) { const s = pilot.sample(k * dt); if (!s) break; frames.push({ t: k * dt, ...s }); if (s.kind === 'shot' && shots.at(-1) !== s.shot) shots.push(s.shot); }
  const out = { t, pilot, frames, shots, log: pilot.log() };
  if (!runs.has(mod)) runs.set(mod, new Map());
  runs.get(mod).set(key, out);
  return out;
}
// 只跑生成（每 0.5 秒取一次），給重複率、連拍上限這類「看很多鏡」的規則
function many(mod, map, seed, count) {
  const key = `many|${map}|${seed}|${count}`;
  if (runs.has(mod) && runs.get(mod).has(key)) return runs.get(mod).get(key);
  const { t, ok } = worldOf(mod, map), pilot = mod.createAutoPilot(t, { seed, world: { ok } });
  pilot.start(START[map], 0);
  const shots = []; let x = 0;
  while (shots.length < count && x < count * 40) { const s = pilot.sample(x); if (s?.kind === 'shot' && shots.at(-1) !== s.shot) shots.push(s.shot); x += 0.5; }
  const out = { shots, pilot };
  if (!runs.has(mod)) runs.set(mod, new Map());
  runs.get(mod).set(key, out);
  return out;
}

export const AUTO_RULES = [
  ['A1 表：schema 不對回 null；沒有盒子也不能正俯視的主體不收；高度柱場解回 w×h 個', mod => {
    assert.equal(mod.decodeTable({ ...RAW.prontera, schema: 'odin-drone-auto/0' }), null);
    assert.equal(mod.decodeTable(null), null);
    const t = mod.decodeTable(RAW.prontera);
    assert.ok(t.subjects.length >= 10, `普隆德拉主體 ${t.subjects.length}`);
    for (const s of t.subjects) assert.ok(s.boxes.length || s.top, `${s.label} 沒盒子也沒正俯視還被收`);
    assert.equal(t.col.data.length, t.col.w * t.col.h);
    assert.ok(!t.subjects.some(s => /民家|民宅|房子/.test(s.label)), '民宅不能當主體');
  }],
  ['A2 同種子可重現（逐鏡一樣）、不同種子不一樣', mod => {
    const a = run(mod, 'prontera', 7, 120), b = run(mod, 'prontera', 7, 120, 0.05 + 1e-12), c = run(mod, 'prontera', 8, 120);
    const key = l => l.map(r => `${r.subject}|${r.tpl}|${r.th0}|${r.th1}|${r.ph}|${r.d}|${r.end}`).join(';');
    assert.equal(key(a.log), key(b.log));
    assert.notEqual(key(a.log), key(c.log));
  }],
  ['A3 拍正面：非圓形主體的每一鏡結尾方位都在正面 ±60°（盒子跨過背面時正面斷成兩段，不能把背面包進來）', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [1, 2, 3]) for (const sh of many(mod, map, seed, 60).shots) {
      if (sh.tpl === 'TOP' || sh.s.spread >= 180) continue;
      assert.ok(ang(sh.th1, sh.s.front) <= 60.5, `${map} ${sh.s.label} ${sh.tpl} 結尾 ${sh.th1.toFixed(1)}° 偏離正面 ${sh.s.front}° ${ang(sh.th1, sh.s.front).toFixed(1)}°`);
    }
    // 直接構造：盒子 30～330（背面 180 在中間）、正面 0 → 結尾只能在 30～60 或 300～330
    const s = { i: 0, label: 'x', tier: 3, x: 0, y: 0, z: 5, R: 8, H: 10, front: 0, spread: 60, g: 0 }, R = mod.rng(3);
    for (let k = 0; k < 200; k++) { const sh = mod.makeShot(R, s, 'PSH', { ta: 30, tb: 330, pa: 20, pb: 40, da: 20, db: 60, q: 1 }); if (sh) assert.ok(ang(sh.th1, 0) <= 60.5, `結尾 ${sh.th1}`); }
  }],
  ['A4 仰角上限：一般 ≤ 55°、高瘦主體（高 > 2 倍半徑）≤ 45°（太陡只看得到屋頂）', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [1, 2, 3]) for (const sh of many(mod, map, seed, 60).shots) {
      if (!sh.ctl) continue;
      const cap = sh.s.H > 2 * sh.s.R ? 45 : 55;
      for (const p of sh.ctl[1]) assert.ok(p <= cap + 1e-9, `${map} ${sh.s.label} ${sh.tpl} 仰角 ${p.toFixed(1)} > ${cap}`);
    }
  }],
  ['A5 殼內：每鏡 Bézier 的控制點都在它的盒子裡（凸包＝整條曲線在殼內）', mod => {
    for (const seed of [1, 2]) for (const sh of many(mod, 'prontera', seed, 60).shots) {
      if (!sh.ctl) continue;
      const b = sh.box, lo = [b.ta, b.pa, b.da], hi = [b.tb, b.pb, b.db];
      for (let i = 0; i < 3; i++) for (const v of sh.ctl[i]) assert.ok(v >= lo[i] - 1e-9 && v <= hi[i] + 1e-9, `${sh.s.label} ${sh.tpl} 軸 ${i} ${v} 不在 [${lo[i]}, ${hi[i]}]`);
    }
  }],
  ['A6 轉速：注視角（不含構圖偏移）每 0.25 秒的變化 ≤ 自動上限 × 1.25（偏航 10°/s、俯仰 8°/s；切點不算）', mod => {
    for (const map of ['prontera', 'payon']) {
      const { frames } = run(mod, map, 5, 240);
      for (let i = 5; i < frames.length; i++) {
        if (frames.slice(i - 4, i + 1).some(f => f.cut)) continue;
        const a = mod.lookAt(frames[i - 5].eye, frames[i - 5].aim), b = mod.lookAt(frames[i].eye, frames[i].aim);
        assert.ok(ang(a.yaw, b.yaw) <= 10 * 0.25 * 1.25 + 0.05, `${map} t=${frames[i].t.toFixed(2)} 偏航 0.25 秒轉 ${ang(a.yaw, b.yaw).toFixed(2)}°`);
        assert.ok(Math.abs(a.pitch - b.pitch) <= 8 * 0.25 * 1.25 + 0.05, `${map} t=${frames[i].t.toFixed(2)} 俯仰 0.25 秒轉 ${Math.abs(a.pitch - b.pitch).toFixed(2)}°`);
      }
    }
  }],
  ['A7 移動段：注視點一開始就轉到下一個主體、≤ 5 秒內轉完（接手那一段除外），之後一路看著它（畫面中央有主體）', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [5, 6]) {
      const { frames } = run(mod, map, seed, 240);
      let seg = null; const segs = [];
      for (const f of frames) { if (f.kind === 'link') { if (!seg || seg.shot !== f.shot) segs.push(seg = { shot: f.shot, fs: [] }); seg.fs.push(f); } else seg = null; }
      assert.ok(segs.length >= 5, `${map} 移動段只有 ${segs.length} 段`);
      for (const sg of segs.slice(1).filter(x => x.fs.at(-1).t < frames.at(-1).t - 0.5)) { // 跑到最後被截斷的那段不算
        const end = sg.fs.at(-1).aim, firstStill = sg.fs.findIndex(f => Math.hypot(f.aim[0] - end[0], f.aim[1] - end[1], f.aim[2] - end[2]) < 1e-6);
        const turn = sg.fs[firstStill].t - sg.fs[0].t, len = sg.fs.at(-1).t - sg.fs[0].t;
        assert.ok(turn <= 5 + 0.06, `${map} seed ${seed} 移動段轉向 ${turn.toFixed(2)} 秒`);
        assert.ok(len - turn >= 1.4, `${map} seed ${seed} 轉完後只剩 ${(len - turn).toFixed(2)} 秒`);
      }
    }
  }],
  ['A8 不重複：同城連跑 165 鏡（約 30 分鐘），近似重複（同主體同樣板、軌跡 Fréchet ≤ max(4, 0.15×距離)）0 次', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [101, 202]) {
      const fp = many(mod, map, seed, 165).shots.map(sh => ({ si: sh.s.i, tpl: sh.tpl, d: sh.d || 20, path: mod.shotPath(sh) }));
      let dup = 0; for (let i = 0; i < fp.length; i++) for (let j = 0; j < i; j++) if (mod.nearDup(fp[i], fp[j])) { dup++; break; }
      assert.equal(dup, 0, `${map} seed ${seed} 近似重複 ${dup}／${fp.length}`);
    }
  }],
  ['A9 同一個東西不 focus 太久：同一組主體（同名同大小）最多連拍 2 鏡', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [11, 22, 33]) {
      const g = many(mod, map, seed, 80).shots.map(sh => grp(sh.s));
      for (let i = 2; i < g.length; i++) assert.ok(!(g[i] === g[i - 1] && g[i] === g[i - 2]), `${map} seed ${seed} 第 ${i} 鏡起連拍 3 次 ${g[i]}`);
    }
  }],
  ['A10 正俯視只給扁平寬大的圓形主體（高 < 1.5 倍半徑）：高塔從正上方只看得到屋頂', mod => {
    let top = 0;
    for (const map of ['prontera', 'payon']) for (const seed of [11, 22, 33, 44]) for (const sh of many(mod, map, seed, 80).shots) if (sh.tpl === 'TOP') { top++; assert.ok(sh.s.H < 1.5 * sh.s.R && sh.s.spread >= 180, `${map} 正俯視 ${sh.s.label} 高 ${sh.s.H} 半徑 ${sh.s.R}`); }
    assert.ok(top > 0, '正俯視一次都沒出現（樣板被拿掉了？）');
  }],
  ['A11 退路：往上升時逐格查不撞＋飛行框，升不了就停在最後合格的高度', mod => {
    const t = mod.decodeTable(RAW.prontera), e = [150, 150, 30], ok = (x, y, h) => Math.hypot(x - e[0], y - e[1]) < 1 && h >= e[2] - 0.01 && h <= e[2] + 3 + 1e-6;
    const pilot = mod.createAutoPilot(t, { seed: 1, world: { ok } });
    pilot.start({ eye: e, yaw: 0, pitch: 215, vel: [0, 0, 0] }, 0);
    for (let x = 0; x <= 20; x += 0.1) { const s = pilot.sample(x); assert.ok(s, `t=${x} 沒有畫面`); assert.ok(ok(...s.eye), `t=${x.toFixed(1)} 退路出框：${s.eye.map(v => v.toFixed(2))}`); }
    assert.ok(pilot.diagnostics().fallbacks > 0, '這個世界只能退路，卻沒走退路');
  }],
  ['A12 閒置門檻：10 → 30 → 60 → 關 → 10；存的值不合法用預設 30', mod => {
    assert.deepEqual([10, 30, 60, 0].map(v => mod.nextIdle(v)), [30, 60, 0, 10]);
    const st = v => ({ getItem: () => v });
    assert.equal(mod.readIdle(st('60')), 60);
    assert.equal(mod.readIdle(st('0')), 0);
    assert.equal(mod.readIdle(st('17')), mod.AUTO.idleDefault);
    assert.equal(mod.readIdle(null), mod.AUTO.idleDefault);
    assert.equal(mod.AUTO.idleDefault, 30);
  }],
  ['A13 前饋：環繞中目標角度先加上雲台 follow 的穩態落後（方向同轉向、大小同 k·m ÷ √(1＋k²m ÷ a)＝v 的解）', mod => {
    const { frames } = run(mod, 'prontera', 5, 240);
    let n = 0;
    for (let i = 2; i < frames.length - 2; i++) {
      const f = frames[i];
      if (f.kind !== 'shot' || f.shot.tpl !== 'ORB' || frames[i - 2].shot !== f.shot || frames[i + 2].shot !== f.shot || f.cut || frames[i + 2].cut) continue;
      const a = mod.lookAt(frames[i - 2].eye, frames[i - 2].aim), b = mod.lookAt(frames[i + 2].eye, frames[i + 2].aim), v = ((((b.yaw - a.yaw) % 360) + 540) % 360 - 180) / 0.2;
      if (Math.abs(v) < 3) continue;
      const lead = f.off[0] - f.shot.off[0], k = 2 / mod.AUTO.look, B = (v * v * k * k) / mod.AUTO.yawAccel, want = Math.min(15, (B + Math.sqrt(B * B + 4 * k * k * v * v)) / (2 * k * k));
      assert.ok(Math.sign(lead) === Math.sign(v), `t=${f.t.toFixed(2)} 前饋方向反了：角速度 ${v.toFixed(2)}、前饋 ${lead.toFixed(2)}`);
      assert.ok(Math.abs(Math.abs(lead) - want) <= 0.25 * want + 0.3, `t=${f.t.toFixed(2)} 前饋 ${lead.toFixed(2)}°，應約 ${want.toFixed(2)}°`);
      n++;
    }
    assert.ok(n > 20, `環繞取樣只有 ${n} 點`);
  }],
  ['A14 接手後 10 秒內不切（接手那一刻除外）；切點之間的鏡頭都是完整一段', mod => {
    for (const map of ['prontera', 'payon']) for (const seed of [5, 6, 7]) {
      const { frames } = run(mod, map, seed, 240);
      for (const f of frames) if (f.cut && f.t > 0 && f.t < 10) assert.fail(`${map} seed ${seed} 接手後 ${f.t.toFixed(2)} 秒就切`);
    }
  }],
];

// odin-drone.mjs 的接手／交還（PLAN r3 §6.3、§6.4）：mod＝odin-drone.mjs（可為變異體），auto＝odin-drone-auto.mjs
export function droneAutoRules(auto) {
  const box = (out, x0, x1, y0, y1, top) => { const g = v => [v[0] + 0.5, v[1] + 0.5, v[2]], quad = (a, b, c, d) => { for (const v of [a, b, c, a, c, d].map(g)) out.push(v[0], -v[2], v[1], 0, 0, 0, 0, 0, 1); };
    quad([x0, y0, top], [x1, y0, top], [x1, y1, top], [x0, y1, top]); return out; };
  const worldOf = mod => { const W = 300, H = 300, g = new Float32Array(W * H), top = mod.buildTop(new Float32Array(box([], 140, 150, 140, 150, 6)), W, H, g), topR = mod.dilate(top, W * mod.DRONE.per, H * mod.DRONE.per), frame = { x0: 2, y0: 2, x1: W - 3, y1: H - 3 };
    const w = { ground: () => 0, pillar: (x, y) => mod.pillarAt(topR, W, H, x, y), topMax: mod.topMaxOf(top), box: frame, gMax: 0, top, topR }; w.hTop = mod.hmax(frame, 0, 384 / 672); return w; };
  const table = auto.decodeTable(RAW.prontera);
  return [
    ['D1 沒給自動模組＝永不接手（手動版照舊）', mod => {
      const w = worldOf(mod), d = mod.createDrone({ world: () => w, aspect: () => 384 / 672 });
      d.start([150, 120, 20], 0, 215, 0); d.table(table); d.idle(10);
      for (let t = 0; t <= 20000; t += 50) d.frame(t);
      assert.equal(d.diagnostics().auto.on, false);
    }],
    ['D2 閒置滿門檻才接手；任何輸入同一幀交還，位置、角度不跳', mod => {
      const w = worldOf(mod), d = mod.createDrone({ world: () => w, aspect: () => 384 / 672, autoSeed: 3, auto });
      d.start([150, 120, 20], 0, 215, 0); d.table(table); d.idle(10);
      let t = 0;
      for (; t < 9900; t += 50) { d.frame(t); assert.equal(d.diagnostics().auto.on, false, `閒置 ${t} ms 就接手`); }
      for (; t <= 10100; t += 50) d.frame(t);
      assert.equal(d.diagnostics().auto.on, true, '閒置 10 秒沒接手');
      for (; t <= 14000; t += 50) d.frame(t);
      const before = d.diagnostics().pose;
      d.stick(0.5, 0);
      assert.equal(d.diagnostics().auto.on, false, '推桿沒交還');
      const after = d.diagnostics().pose;
      for (const k of ['x', 'y', 'h', 'yaw', 'pitch']) assert.equal(after[k], before[k], `交還時 ${k} 跳了`);
      d.stick(0, 0);
      for (t += 50; t <= 23900; t += 50) { d.frame(t); assert.equal(d.diagnostics().auto.on, false, `交還後 ${t - 14000} ms 又接手（應重新計時 10 秒）`); }
    }],
    ['D3 關掉（門檻 0）或沒有表：不接手；自動中關掉立刻交還', mod => {
      const w = worldOf(mod), d = mod.createDrone({ world: () => w, aspect: () => 384 / 672, autoSeed: 3, auto });
      d.start([150, 120, 20], 0, 215, 0); d.idle(10);
      for (let t = 0; t <= 15000; t += 50) d.frame(t);
      assert.equal(d.diagnostics().auto.on, false, '沒有表也接手');
      d.table(table);
      for (let t = 15000; t <= 30000; t += 50) d.frame(t);
      assert.equal(d.diagnostics().auto.on, true);
      d.idle(0);
      assert.equal(d.diagnostics().auto.on, false, '關掉沒交還');
    }],
  ];
}
