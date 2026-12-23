// G8L-211 狩獵沉浸：洞穴鏡頭（g211-hunt-cave-cam）的規則表（test-g211-odin-hunt-cave.mjs 與它的變異共用；傳入模組，所以變異體也跑同一份）。
// 出處：使用者 12/16 11:15（洞穴常看不到主角）、12/17 01:54（離場保留、遠景盡量）、12/17 01:59（離場＝上帝視角俯瞰環繞）；工作單 prompt.txt【要做】1～5、R2 1～6。
// 期望值取自工作單（可見 ≥95%、野外序列不變、俯瞰高於牆頂）與改前量測（洞穴判斷門檻 0.1：wall-all.mjs 掃 465 張圖，野外 156 張 0 張達標），不取自實作。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { world, hunt, assertRation, assertMotion, shotId, chaseStep } from './odin-hunt-rules.mjs';

const GOLDEN = JSON.parse(readFileSync(new URL('../fixtures/odin-hunt-field-golden.json', import.meta.url), 'utf8'));
// 仰角環繞（N8）開著時的基準。由本版導演用 fieldTrace(mod, name, true) 產生。
const GOLDEN_UP = JSON.parse(readFileSync(new URL('../fixtures/odin-hunt-field-golden-upshot.json', import.meta.url), 'utf8'));

const DEG = Math.PI / 180;
// ---- 野外序列：固定劇本（沒有亂數、假時鐘）跑導演，每幀的鏡頭種類＋鏡頭位置＋注視點＋子畫面＋分格記成一串，取 sha256。
// 基準 scripts/fixtures/odin-hunt-field-golden.json 由本版導演用同一個函式產生（12/22 電影滑軌改了每一幀的鏡頭位置與切法，兩份都重產；之前那份由 origin/main 4d0de86 產生）。
const r4 = v => (Number.isFinite(v) ? v.toFixed(4) : String(v));
export const FIELD_SCENES = Object.freeze({
  flat: { ms: 180000 },
  trees: { ms: 180000, o: { walkable: (x, y) => !(x % 9 === 0 && y % 7 === 0), tops: (x, y) => (x % 9 === 0 && y % 7 === 0 ? 6 : 0) } },
  hills: { ms: 180000, o: { ground: (x, y) => 6 * Math.sin(x / 23) + 5 * Math.cos(y / 17), smooth: true } },
  land: { ms: 150000, aspect: 2.16, panels: 5, o: { killMs: 5200 } },
});
export function fieldTrace(mod, name, upshot = true) { // upshot false：關掉仰角環繞（N8）
  const s = FIELD_SCENES[name], w = world(mod, { ...s.o, upshot });
  if (s.aspect) w.aspect = s.aspect;
  if (s.panels) w.panels = s.panels;
  w.director.set(true, w.tick); w.run(s.ms, hunt(w, s.o ?? {}));
  const hash = createHash('sha256'), shots = []; let prev = null;
  for (const f of w.frames) {
    const o = f.out, m = o?.main;
    hash.update(`${f.at}|${f.d.shot}|${m ? [...m.eye, ...m.aim, m.fov].map(r4).join(',') : '-'}|${o?.pip ? [...o.pip.eye, ...o.pip.aim].map(r4).join(',') : '-'}|${o?.comic?.id ?? '-'}\n`);
    if (f.d.shot !== prev) shots.push(`${f.at}:${f.d.shot}`);
    prev = f.d.shot;
  }
  return { sha: hash.digest('hex'), frames: w.frames.length, shots, lifted: w.frames.filter(f => f.out?.lift > 0).length };
}

// ---- 假的洞穴：200×200，地圖 40～160 格內是寬 12 格、每 30 格一條的十字通道（高 0），其餘是 8 格高的岩壁（不可走）；地圖外圈也是岩壁。
// room：中間另挖一間 60×60 的大廳（遠景排得進去的那種洞穴）。
export function caveWorld(room = false, WID = 12, wall = 8, scale = 1) {
  const open = (x, y) => (x /= scale, y /= scale, x >= 40 && y >= 40 && x <= 160 && y <= 160 && ((x - 40) % 30 < WID || (y - 40) % 30 < WID || (room && Math.abs(x - 100) <= 30 && Math.abs(y - 100) <= 30)));
  return { walkable: (x, y) => open(Math.round(x), Math.round(y)), ground: (x, y) => (open(Math.round(x), Math.round(y)) ? 0 : wall), size: [200 * scale, 200 * scale], hero: room ? [100 * scale, 100 * scale] : [106 * scale, 106 * scale], wall };
}
// 洞穴裡的掛機腳本：同 hunt()（odin-hunt-rules.mjs）smooth 的節奏（用走的，每秒 6.7 格，原廠 150 ms 一格），怪只出在主角 5～8 格內的可走格（固定角度序列，沒有亂數）。
export function caveHunt(w, { killMs = 3900, swingMs = 650, gap = 1.2, chase = null } = {}) { // gap：站多遠打（弓手、法師 6～8 格）；中間有牆就走近到打得到為止
  let id = 100, foe = null, foeFrom = 0, nextSwing = 0, walkUntil = 0, n = 0, goal = null;
  const spawn = () => { const h = w.hero.position; for (let k = 0; k < 24; k++) { const a = ((n++ * 2.4) % (2 * Math.PI)), r = 5 + (n % 3) * 1.5, x = h[0] + Math.cos(a) * r, y = h[1] + Math.sin(a) * r;
    if (w.walkable(x, y) && w.walkable(x + 1, y) && w.walkable(x - 1, y)) { w.mob(++id, x, y); return; } } };
  for (let i = 0; i < 3; i++) spawn();
  return tick => {
    if (foe === null && tick >= walkUntil) {
      let best = null, far = Infinity; for (const [mid, m] of w.mobs) { const d = Math.hypot(m.position[0] - w.hero.position[0], m.position[1] - w.hero.position[1]); if (d < far) { far = d; best = mid; } }
      if (best === null) { spawn(); return; }
      const m = w.mobs.get(best).position, h = w.hero.position, d = Math.hypot(m[0] - h[0], m[1] - h[1]) || 1, stop = r => [m[0] - ((m[0] - h[0]) / d) * r, m[1] - ((m[1] - h[1]) / d) * r];
      let stand = Math.min(gap, d); for (let r = 1.2; gap > 1.2 && r <= stand; r += 0.5) { const [x, y] = stop(r); if (!w.walkable(Math.round(x), Math.round(y))) stand = Math.max(1.2, r - 1); } const to = stop(gap > 1.2 ? stand : 1.2);
      w.event({ e: 'mv', id: 1, fx: Math.round(h[0]), fy: Math.round(h[1]), tx: Math.round(to[0]), ty: Math.round(to[1]) });
      goal = to; foe = best; foeFrom = nextSwing = Infinity;
    }
    if (goal) { const h = w.hero.position, dx = goal[0] - h[0], dy = goal[1] - h[1], l = Math.hypot(dx, dy), step = 16 / 150; if (l > step) { w.hero.position = [h[0] + (dx / l) * step, h[1] + (dy / l) * step, 0]; return; } w.hero.position = [goal[0], goal[1], 0]; goal = null; foeFrom = nextSwing = tick + 150; }
    if (chase && foe !== null && tick > foeFrom) chaseStep(w, foe, chase(w.mobs.get(foe).job));
    if (foe !== null && tick >= nextSwing) { w.hit(1, foe); nextSwing = tick + swingMs; if (tick - foeFrom >= killMs) { w.kill(foe); foe = null; walkUntil = tick + 300; spawn(); } }
  };
}
export function caveRun(mod, ms, room = false, o = {}, wid = 12) {
  const c = caveWorld(room, wid), w = world(mod, { ...c, ...o }); w.cave = true; w.director.set(true, w.tick); w.run(ms, caveHunt(w, o)); return { w, c };
}
// 看得見（獨立於導演再算一次）：主角胸口（腳 +0.8）用針孔投影落在畫面內（|sx|、|sy| ≤ 1），而且鏡頭到胸口的直線每 0.25 格取樣都不低於該格地面（沒穿岩壁）。
const bear = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2]; return [Math.atan2(dx, dy), Math.atan2(-dz, Math.hypot(dx, dy))]; };
export function heroSeen(view, hero, ground, aspect) {
  const [yaw, pitch] = bear(view), f = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), -Math.sin(pitch)], r = [Math.cos(yaw), -Math.sin(yaw), 0], u = [Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch)];
  const p = [hero[0], hero[1], hero[2] + 0.8], d = p.map((x, i) => x - view.eye[i]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], k = Math.tan((view.fov / 2) * DEG);
  if (z <= 0.5) return false;
  const sx = (d[0] * r[0] + d[1] * r[1]) / (z * k * aspect), sy = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (z * k);
  if (Math.abs(sx) > 1 || Math.abs(sy) > 1) return false;
  const n = Math.ceil(Math.hypot(...d) / 0.25);
  for (let i = 1; i < n; i++) { const s = i / n, x = view.eye[0] + d[0] * s, y = view.eye[1] + d[1] * s, zz = view.eye[2] + d[2] * s; if (zz < ground(x, y)) return false; }
  return true;
}

export const CAVE_RULES = [
  ['洞穴判斷用實際幾何：十字通道的洞穴＝是；平地、樹林、起伏的野外＝不是；沒有可走格＝不是', mod => {
    const c = caveWorld(), test = (W, H, h, w) => mod.enclosed(W, H, h, w);
    assert.equal(test(200, 200, c.ground, c.walkable), true, '洞穴沒認出來');
    assert.equal(test(200, 200, caveWorld(true).ground, caveWorld(true).walkable), true, '有大廳的洞穴沒認出來');
    assert.equal(test(400, 400, () => 0, () => true), false, '平地被當洞穴');
    assert.equal(test(400, 400, (x, y) => (x % 9 === 0 && y % 7 === 0 ? 6 : 0), (x, y) => !(x % 9 === 0 && y % 7 === 0)), false, '樹林被當洞穴');
    assert.equal(test(400, 400, (x, y) => 6 * Math.sin(x / 23) + 5 * Math.cos(y / 17), () => true), false, '起伏地形被當洞穴');
    // 邊界：牆高剛好 3 格算牆、2.9 不算；比例剛好在門檻兩側（通道寬度不同）
    const strip = (wid, hgt) => [(x, y) => ((x % 20) < wid ? 0 : hgt), (x, y) => (x % 20) < wid];
    assert.equal(test(200, 200, ...strip(10, 3)), true, '3 格高的牆沒算'); assert.equal(test(200, 200, ...strip(10, 2.9)), false, '2.9 格高被算成牆');
    assert.equal(test(200, 200, () => 0, () => false), false, '沒有可走格');
  }],
  ['野外的鏡頭序列：關掉仰角環繞（N8）與開著，都＝本版基準（固定劇本、四種野外：平地、樹林、起伏地形＋走路、橫式＋分格）', mod => {
    for (const [file, on] of [[GOLDEN, false], [GOLDEN_UP, true]]) for (const name of Object.keys(FIELD_SCENES)) { const t = fieldTrace(mod, name, on), want = file.scenes[name];
      assert.deepEqual(t.shots, want.shots, `${name}：鏡頭種類序列變了`); assert.equal(t.sha, want.sha, `${name}：鏡頭位置或注視點變了`); assert.equal(t.lifted, 0, `${name}：野外的霧被推了`); }
  }],
  ['洞穴：離場以外的時間主角可見 ≥ 95%（獨立的投影＋視線不穿岩壁）', mod => {
    for (const [wid, room] of [[6, false], [7, false], [9, false], [7, true]]) {
      const { w, c } = caveRun(mod, 240000, room, {}, wid), label = `${wid} 格寬的通道${room ? '＋大廳' : ''}`; let all = 0, ok = 0;
      for (const f of w.frames) { if (!f.out || f.d.departing) continue; all++; if (heroSeen(f.out.main, f.hero, c.ground, w.aspect)) ok++; }
      assert.ok(all > 5000, `前提：有足夠的非離場畫面（${all}）`);
      assert.ok(ok / all >= 0.95, `${label}：主角可見只有 ${(100 * ok / all).toFixed(1)}%`);
      assertRation(w.frames, label); assertMotion(w.frames, label); // 防暈與配額照舊（洞穴被擋的換機記為世界的切）
    }
  }],
  ['洞穴的離場保留、而且是上帝視角：環繞段高過牆頂 10 格以上、俯角 ≥ 45°、看著可走範圍；起點與旋向每段不同；霧跟著往後推', mod => {
    // upshot 關：驗的是離場自己的起點錯開（planOverlook 以上一台鏡頭的位置為基準，仰角環繞換了鏡頭位置會偶爾把錯開量抵消，見 REPORT 風險）
    const { w, c } = caveRun(mod, 300000, false, { upshot: false }); const starts = []; let was = false, ring = 0, lifted = 0;
    for (const f of w.frames) {
      const dep = f.d.departing && f.d.seg === 'X6';
      if (dep) { ring++; const v = f.out.main, [, pitch] = bear(v), aimOk = c.walkable(v.aim[0], v.aim[1]) || (v.aim[0] > 40 && v.aim[0] < 160 && v.aim[1] > 40 && v.aim[1] < 160);
        if (f.out.main.eye[2] - f.hero[2] > 20) { assert.ok(v.eye[2] >= c.wall + 10 - 1e-6, `環繞低於牆頂：${v.eye[2].toFixed(1)}`); assert.ok(pitch / DEG >= 45, `俯角只有 ${(pitch / DEG).toFixed(1)}°`); assert.ok(aimOk, '注視點在可走範圍外'); }
        if (f.out.lift > 0) lifted++;
        if (!was) starts.push(Math.atan2(v.eye[0] - 100, v.eye[1] - 100) / DEG); }
      was = dep;
    }
    assert.ok(w.frames.at(-1).d.departures >= 2 && starts.length >= 2 && ring > 1000, `洞穴沒有離場（${w.frames.at(-1).d.departures} 段、環繞 ${ring} 幀）`);
    assert.equal(lifted, ring, '環繞時霧沒有往後推（lift）');
    for (let i = 1; i < starts.length; i++) assert.ok(Math.abs(((starts[i] - starts[i - 1] + 540) % 360) - 180) >= 20, `第 ${i} 段環繞起點和上一段一樣（${starts.map(s => s.toFixed(0)).join(', ')}）`);
    assert.ok(w.frames.every(f => !f.out || f.d.departing || !(f.out.lift > 0)), '離場以外霧也被推');
  }],
  ['洞穴的俯瞰：畫面大部分是地圖（離可走格 3 格內），少露黑坑與地圖外；排不出（只有一條 1 格寬的走道）＝null', (mod, fl) => {
    const tops = {};
    for (const [wid, room, wall, scale] of [[7, false, 8, 1], [12, false, 8, 1], [7, true, 8, 1], [12, false, 40, 1], [12, false, 8, 2]]) {
      const c = caveWorld(room, wid, wall, scale), plan = fl.planOverlook({ world: { size: c.size, ground: c.ground, walkable: c.walkable }, hero: [...c.hero, 0], from: { eye: [c.hero[0] - 4, c.hero[1] - 4, 3], aim: [...c.hero, 1], fov: 40 }, n: 0, aspect: 0.46 });
      assert.ok(plan, `${wid} 格通道的洞穴排不出俯瞰`);
      const ring = plan.track.keys.filter(k => k.dt === 2.4 || k.seg === 'X6'); assert.ok(ring.length >= 5, '環繞太短');
      let hit = 0, all = 0; // 獨立再算一次：畫面 7×11 個點落到地面，離可走格 3 格內＝地圖
      const onMap = (x, y) => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (c.walkable(x + dx, y + dy)) return true; return false; };
      for (const k of ring) { const [yaw, pitch] = bear({ eye: k.e, aim: k.a }), t = Math.tan((k.fov / 2) * DEG), f = [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), -Math.sin(pitch)], r = [Math.cos(yaw), -Math.sin(yaw), 0], u = [Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch)];
        for (let i = 0; i < 7; i++) for (let j = 0; j < 11; j++) { const sx = -1 + i / 3, sy = -1 + j / 5, d = [0, 1, 2].map(q => f[q] + r[q] * sx * t * 0.46 + u[q] * sy * t); all++; if (d[2] < 0) { const s = -k.e[2] / d[2]; if (onMap(Math.round(k.e[0] + d[0] * s), Math.round(k.e[1] + d[1] * s))) hit++; } } }
      assert.ok(hit / all >= 0.55, `${wid} 格通道：俯瞰畫面只有 ${(100 * hit / all).toFixed(0)}% 是地圖`);
      assert.ok(ring[0].e[2] >= c.wall + 10, `牆高 ${wall}：環繞低於牆頂 10 格`);
      tops[`${wid}/${wall}/${scale}`] = ring[0].e[2];
    }
    assert.ok(tops['12/8/2'] > tops['12/8/1'] * 1.3, `高度沒有依地圖大小（${JSON.stringify(tops)}）`);
    // 中間是黑坑的環狀洞穴（像 pay_dun00）、牆高 40：還是要畫面大部分是地圖，而且高過牆頂 10 格
    const ringOpen = (x, y) => { const r = Math.hypot(Math.round(x) - 100, Math.round(y) - 100); return r >= 40 && r <= 52; }, ringW = { size: [200, 200], ground: (x, y) => (ringOpen(x, y) ? 0 : 40), walkable: ringOpen };
    const rp = fl.planOverlook({ world: ringW, hero: [146, 100, 0], from: { eye: [142, 96, 3], aim: [146, 100, 1], fov: 40 }, n: 0, aspect: 0.46 });
    assert.ok(rp && rp.share >= 0.5, `環狀洞穴：俯瞰 ${rp?.share}`); assert.ok(rp.track.keys.find(k => k.seg === 'X6').e[2] >= 50, '環狀洞穴：環繞低於牆頂 10 格');
    // 起點、旋向每段不同（同樣的起飛畫面，第 0～3 段）
    const c0 = caveWorld(false, 12), plan = n => fl.planOverlook({ world: { size: c0.size, ground: c0.ground, walkable: c0.walkable }, hero: [106, 106, 0], from: { eye: [102, 102, 3], aim: [106, 106, 1], fov: 40 }, n, aspect: 0.46 });
    const yawOf = p => { const k = p.track.keys.filter(q => q.dt === 2.4 || q.seg === 'X6'); const a = i => Math.atan2(k[i].e[0] - p.point[0], k[i].e[1] - p.point[1]) / DEG; return [a(0), ((a(1) - a(0) + 540) % 360) - 180]; };
    const ys = [0, 1, 2, 3].map(n => yawOf(plan(n)));
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.ok(Math.abs(((ys[i][0] - ys[j][0] + 540) % 360) - 180) >= 20, `第 ${i}、${j} 段環繞起點一樣（${ys.map(y => y[0].toFixed(0))}）`);
    assert.ok(ys[0][1] * ys[1][1] < 0 && ys[1][1] * ys[2][1] < 0, '旋向沒有每段反過來');
    // 環繞中心在可走範圍重心附近（主角在角落時也一樣）
    const corner = fl.planOverlook({ world: { size: c0.size, ground: c0.ground, walkable: c0.walkable }, hero: [46, 46, 0], from: { eye: [42, 42, 3], aim: [46, 46, 1], fov: 40 }, n: 0, aspect: 0.46 });
    assert.ok(Math.hypot(corner.point[0] - 100, corner.point[1] - 100) <= 30, `主角在角落：環繞中心跑到 ${corner.point}`);
    assert.equal(fl.planOverlook({ world: { size: [200, 200], ground: () => 8, walkable: () => false }, hero: [100, 100, 0], from: { eye: [97, 97, 3], aim: [100, 100, 1], fov: 40 }, n: 0, aspect: 0.46 }), null, '沒有可走格還排俯瞰');
    // 8×8 的小房間：畫面大半是黑的，不排
    const room8 = (x, y) => Math.abs(Math.round(x) - 100) < 4 && Math.abs(Math.round(y) - 100) < 4;
    assert.equal(fl.planOverlook({ world: { size: [200, 200], ground: (x, y) => (room8(x, y) ? 0 : 8), walkable: room8 }, hero: [100, 100, 0], from: { eye: [97, 97, 3], aim: [100, 100, 1], fov: 40 }, n: 0, aspect: 0.46 }), null, '8×8 小房間還排俯瞰');
    const line = (x, y) => Math.round(y) === 100 && Math.round(x) >= 20 && Math.round(x) <= 180;
    assert.equal(fl.planOverlook({ world: { size: [200, 200], ground: () => 0, walkable: line }, hero: [100, 100, 0], from: { eye: [96, 96, 3], aim: [100, 100, 1], fov: 40 }, n: 0, aspect: 0.46 }), null, '只有一條 1 格寬的走道還排俯瞰');
  }],
  ['俯瞰的可走範圍統計照排序定義（R4-6 改計數直方圖後逐值相同）：寬度取排序後第 floor((n-1)p) 個的 5%～95%，中心取離重心最近、平手取列優先第一格', (_mod, fl) => {
    // 參考值用改前的寫法（每格 [x, y]、排序、reduce）在這裡獨立算；64×64 的重心剛好落在四格正中（平手），長方形＋左側 4×63 讓 5% 分位剛好落在兩值交界。
    const k = Math.tan(25 * DEG), sin = Math.sin(65 * DEG);
    for (const [name, walk, hero] of [['64×64 平手', (x, y) => x >= 68 && x < 132 && y >= 68 && y < 132, [72, 72, 0]], ['分位交界', (x, y) => (x >= 50 && x < 110 && y >= 50 && y < 130) || (x >= 46 && x < 50 && y >= 50 && y < 113), [80, 90, 0]]]) {
      const cells = []; for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (walk(x, y)) cells.push([x, y]);
      const q = (l, p) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) * p)], xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
      const span = Math.min(q(xs, 0.95) - q(xs, 0.05), q(ys, 0.95) - q(ys, 0.05));
      const mid = cells.reduce((m, c) => [m[0] + c[0] / cells.length, m[1] + c[1] / cells.length], [0, 0]), core = cells.reduce((b, c) => (Math.hypot(c[0] - mid[0], c[1] - mid[1]) < Math.hypot(b[0] - mid[0], b[1] - mid[1]) ? c : b));
      const plan = fl.planOverlook({ world: { size: [200, 200], ground: () => 0, walkable: walk }, hero, from: { eye: [hero[0] - 4, hero[1] - 4, 3], aim: [hero[0], hero[1], 1], fov: 40 }, n: 0, aspect: 0.46 });
      assert.deepEqual(plan?.point, core, `${name}：環繞中心 ${plan?.point}，應為 ${core}`);
      assert.ok(Math.abs(plan.height - Math.max(30, span / (4 * k * 0.46)) * sin) < 1e-9, `${name}：高度 ${plan.height}，寬度 ${span} 應得 ${Math.max(30, span / (4 * k * 0.46)) * sin}`);
    }
  }],
  ['排不出俯瞰的洞穴：離場跳過並記次數（departSkip），不飛', mod => {
    const line = (x, y) => Math.abs(Math.round(y) - 100) <= 0 && Math.round(x) >= 20 && Math.round(x) <= 180, ground = (x, y) => (line(x, y) ? 0 : 8);
    const w = world(mod, { walkable: line, ground, size: [200, 200], hero: [100, 100] }); w.cave = true; w.director.set(true, w.tick); w.run(120000, caveHunt(w));
    const d = w.frames.at(-1).d; assert.ok(d.departSkip >= 1 && d.departures === 0, `排不出俯瞰：跳過 ${d.departSkip}、飛了 ${d.departures}`);
  }],
  ['洞穴的近身跟拍也要看得見主角：主角背後有牆時，播出的跟拍畫面主角都看得見；正後方被擋就從側面跟，被擋的鏡頭（含 B 機）都切回跟拍', mod => {
    // A：主角背後半圈牆（半徑 2～3）擋住所有跟拍角度——看不見的跟拍不准上（被擋時回近身也一樣，改照排）
    // B：短牆（x＝104、y 99～101）只擋正後方——側面（±69°）看得見，所以每次被擋都切回跟拍（被擋的是 B 機、B 機記 sour 時也是）
    for (const [name, wall, every] of [['背後半圈牆', (x, y) => { const r = Math.hypot(Math.round(x) - 106, Math.round(y) - 100); return r >= 2 && r <= 3 && Math.round(x) <= 106; }, false], ['短牆', (x, y) => Math.round(x) === 104 && Math.abs(Math.round(y) - 100) <= 1, true]]) {
      const ground = (x, y) => (wall(x, y) ? 8 : 0), w = world(mod, { walkable: (x, y) => !wall(x, y), ground, size: [200, 200], hero: [106, 100] }); w.cave = true; w.mob(50, 110, 100); w.mob(51, 112, 104);
      const after = []; let was = null, next = 0, blockAt = 3000; w.director.set(true, w.tick); // 每 3 秒擋一次別的鏡頭，擋到換鏡為止
      w.run(240000, tick => { if (tick >= next) { w.hit(1, 50); next = tick + 650; }
        const d = w.frames.at(-1)?.d, s = d && shotId(d); if (w.blocked && s !== was && !d.departing) { after.push(`${was}→${s}`); w.blocked = false; blockAt = tick + 3000; }
        if (!w.blocked && tick >= blockAt && s && s !== 'N1' && !d.departing) { w.blocked = true; was = s; } });
      let n1 = 0, bad = 0; for (const f of w.frames) if (f.out && f.d.shot === 'N1' && !f.d.departing) { n1++; if (!heroSeen(f.out.main, f.hero, ground, w.aspect)) bad++; }
      assert.ok(after.length >= 3, `${name}：前提，擋了 ${after.length} 次`);
      assert.ok(bad <= n1 * 0.05, `${name}：跟拍 ${n1} 幀裡主角被牆擋 ${bad} 幀`);
      if (every) assert.ok(n1 > 0 && after.length >= 5 && after.slice(0, 5).every(x => x.endsWith('→N1')) && after.some(x => x.startsWith('N3')), `${name}：被擋之後 ${after.join('、')}`); // 看前五次：主角一直站著不動，之後兩側都記成擋過的方向（camera-polish），才輪到高位鏡
    }
  }],
  ['洞穴的遠景盡量保留：大廳裡排得進遠景（N5）；鏡頭中途被擋 → 切回近身跟拍（N1）', mod => {
    const { w } = caveRun(mod, 240000, true), shots = w.frames.at(-1).d.shots;
    assert.ok((shots.N5a ?? 0) + (shots.N5b ?? 0) >= 1, `大廳裡一次遠景都沒有：${JSON.stringify(shots)}`);
    const c = caveWorld(true), v = world(mod, c); v.cave = true; v.director.set(true, v.tick); const script = caveHunt(v); let n = 0, back = 0;
    for (let i = 0; i < 60 && n < 6; i++) { v.run(2000, script); const s = shotId(v.frames.at(-1).d); if (!s || s === 'N1' || v.frames.at(-1).d.departing || s === 'N6' || s === 'K') continue;
      n++; v.blocked = true; for (let k = 0; k < 600 && shotId(v.frames.at(-1).d) === s; k++) v.run(16, script); v.blocked = false; if (v.frames.at(-1).d.departing) { n--; continue; } if (shotId(v.frames.at(-1).d) === 'N1') back++; } // 擋到換鏡為止（最長 9.6 秒），看換到哪一鏡
    assert.ok(n >= 3 && back === n, `被擋 ${n} 次，只有 ${back} 次切回近身跟拍`);
    // 被擋的是 B 機（反打 N3）：B 機記成 sour，近身跟拍是另一個機位，照樣切回來
    const u = world(mod, c); u.cave = true; u.director.set(true, u.tick); const s2 = caveHunt(u); let b = 0, bBack = 0;
    for (let i = 0; i < 400 && b < 2; i++) { u.run(500, s2); if (shotId(u.frames.at(-1).d) !== 'N3' || u.frames.at(-1).d.departing) continue;
      b++; u.blocked = true; for (let k = 0; k < 600 && shotId(u.frames.at(-1).d) === 'N3'; k++) u.run(16, s2); u.blocked = false; if (shotId(u.frames.at(-1).d) === 'N1') bBack++; }
    assert.ok(b >= 1 && bBack === b, `反打被擋 ${b} 次，只有 ${bBack} 次切回近身跟拍`);
  }],
  ['洞穴的近身跟拍（12/22 滑軌後補的分辨力）：主角是主體，全清楚、不是越肩的遠焦；擋住的就是跟拍時換別的鏡；一直被擋時不等每 10 秒 3 切的配額', mod => {
    const { w } = caveRun(mod, 300000, false, {}, 7); let n = 0; for (const f of w.frames) if (f.out && f.d.shot === 'N1') { n++; assert.equal(f.optics.dof.mode, 0, `${f.at}：洞穴的跟拍開了景深`); } assert.ok(n > 300, `前提：有跟拍（${n}）`);
    const v = world(mod, caveWorld(true)); v.cave = true; v.director.set(true, v.tick); const script = caveHunt(v); let seen = 0, left = 0;
    for (let i = 0; i < 300 && seen < 4; i++) { v.run(500, script); if (shotId(v.frames.at(-1).d) !== 'N1' || v.frames.at(-1).d.departing) continue; seen++; v.blocked = true; for (let k = 0; k < 190 && shotId(v.frames.at(-1).d) === 'N1'; k++) v.run(16, script); v.blocked = false; if (shotId(v.frames.at(-1).d) !== 'N1') left++; }
    assert.ok(seen >= 3 && left === seen, `跟拍被擋 ${seen} 次，只有 ${left} 次在 3 秒內換到別的鏡`);
    const u = world(mod, caveWorld(true)); u.cave = u.reduced = true; u.director.set(true, u.tick); const s3 = caveHunt(u); u.run(4000, s3); const c0 = u.frames.at(-1).d.cuts; u.blocked = true; u.run(10000, s3); // 減少動態＝不滑，換鏡只能用切
    assert.ok(u.frames.at(-1).d.cuts - c0 >= 6, `一直被擋 10 秒只換了 ${u.frames.at(-1).d.cuts - c0} 次（在等配額）`);
  }],
];
