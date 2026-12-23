// G8L-211 狩獵沉浸正式版 第 1 包：導演規則的表驅動檢查（test-g211-odin-hunt-director.mjs 與它的變異共用；傳入模組，所以變異體也跑同一份）。
// 規則出處：DESIGN-B.md §3.3（導播七條）、§4.6（離場）、§5.4（子母畫面）、§7.1（配額）、§7.5（防暈）；B-MODE-SPEC.md 12/09（甲乙輪流）；
// FOCUS-RULES.md（對焦只准單向，逐鏡有依據）。期望值都取自這些文件的數字，不取自實作。
// r2：藝術審查 g211-hunt-b-review1/REVIEW.md 擋合併 2（對調不瞬移）、4（高位鏡與子畫面看得見主角）、5（巡迴弧）、第六節（轉向貼限也要冷卻）；
// 中控 12/09「沿著地面快速穿梭」（速度上限改看地面流速，式子在 odin-hunt-flight-rules.mjs 的 flowOf）。
import assert from 'node:assert/strict';
import { flowOf } from './odin-hunt-flight-rules.mjs';

export const SPEC = Object.freeze({ cutsPer10s: 3, turnDps: 24, speedPerHeight: 1.2, speedMax: 24, povMs: 2400, povGapMs: 50000, holdMs: 3000, x1Grow: 0.35, nearCapMs: 4000 });
const DEG = Math.PI / 180;
const turnTo = (a, b) => ((((b - a + 540) % 360) + 360) % 360) - 180;
const bearing = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2], flat = Math.hypot(dx, dy); return [Math.atan2(dx, dy) / DEG, Math.atan2(-dz, flat) / DEG]; };
// 這個畫面、這個位移方向的速度上限（地面流速版；獨立於產品的 flowCap 再算一次）。
export function speedCap(view, height, move) {
  const [yaw, pitch] = bearing(view), dip = Math.max(25, Math.min(90, pitch + view.fov / 2)), ray = [Math.sin(yaw * DEG) * Math.cos(dip * DEG), Math.cos(yaw * DEG) * Math.cos(dip * DEG), -Math.sin(dip * DEG)], len = Math.hypot(...move);
  return flowOf(height, dip, len > 1e-9 ? Math.acos(Math.max(-1, Math.min(1, Math.abs(move[0] * ray[0] + move[1] * ray[1] + move[2] * ray[2]) / len))) / DEG : 90);
}

// 一個假的世界：400×400 平地（可指定地形）、主角、怪。時間由測試推（沒有牆鐘）。
export function world(mod, o = {}) {
  const w = { tick: 1000, hero: { position: [...(o.hero ?? [200, 200]), 0] }, mobs: new Map(), hidden: new Map(), veils: [], hp: 1, pip: true, reduced: false, indoor: false, aspect: 0.46, frames: [], log: [] };
  w.ground = o.ground ?? (() => 0); w.walkable = o.walkable ?? (() => true);
  w.director = mod.createHuntDirector({ hero: () => w.hero, entity: id => w.mobs.get(id) ?? null, selfId: () => 1, mobs: () => [...w.mobs].map(([id, m]) => ({ id, position: m.position })),
    ground: (x, y) => w.ground(x, y), walkable: (x, y) => w.walkable(x, y), size: () => o.size ?? [400, 400], aspect: () => w.aspect, reduced: () => w.reduced, indoor: () => w.indoor, cave: () => Boolean(w.cave), upshot: o.upshot === undefined ? undefined : () => o.upshot,
    hpLow: () => w.hp < 0.3, pip: () => w.pip, pov: () => w.pov !== false, hide: (id, on, fade = 1) => { w.hidden.set(id, on); w.veils.push({ at: w.tick, id, on, fade, there: w.mobs.has(id) }); }, blocked: () => Boolean(w.blocked), panels: () => w.panels ?? 0, tops: (x, y) => (o.tops ?? (() => 0))(x, y), body: id => o.body?.(id === 'hero' ? 'hero' : w.mobs.get(id)?.job) ?? null }); // 第 2 包：分格格數上限、地物頂高；camera-polish 3：圖多大（o.body(職業或 'hero')，沒給＝還沒量到）
  w.mob = (id, x, y, job = 1002) => { w.mobs.set(id, { position: [x, y, w.ground(x, y)], job }); };
  w.event = e => w.director.event(e, w.tick);
  w.hit = (s, t, ty = 0) => w.event({ e: 'act', s, t, ty });
  w.kill = id => { w.event({ e: 'out', id, why: 1 }); w.mobs.delete(id); };
  // 推進 ms，每 16 ms 一幀；每幀記下導演寫出的畫面與診斷。each(tick)：每 16 ms 的回呼（戰鬥腳本）。every：每幾刻畫一幀（預設每刻；滑軌量尺比 15／30／60 fps 用）。
  w.run = (ms, each = null, every = 1) => {
    for (const end = w.tick + ms; w.tick < end;) {
      w.tick += 16; each?.(w.tick); if ((w.tick / 16 | 0) % every) continue;
      const out = w.director.frame(w.tick), d = w.director.diagnostics(w.tick);
      w.frames.push({ at: w.tick, out: out && { main: { eye: [...out.main.eye], aim: [...out.main.aim], fov: out.main.fov }, pip: out.pip, cut: out.cut, comic: out.comic, lift: out.lift, pipAlpha: out.pipAlpha, pipBig: out.pipBig }, d, optics: { ...w.director.optics() }, hero: [...w.hero.position], ground: out ? w.ground(out.main.eye[0], out.main.eye[1]) : 0 });
    }
  };
  return w;
}
// 近戰掛機腳本：每 killMs 殺一隻（預設 3.9 秒，A 的 R21 實掛節奏），每 swingMs 出手一次；旁邊一直有 2～3 隻沒在打的怪。
// smooth：主角用走的（每秒 6.7 格，原廠 150 ms 一格），到了才開打——量「鏡頭有沒有瞬移」要用這個（瞬到的主角會把跟著他的鏡頭一起帶著跳）。
// march：新的怪都出在主角東邊——他一路往東打過去（量「鏡頭跟不跟得上走遠的主角」）。
// gap：站多遠打（近戰 1.2 格；弓手、法師 6～8 格）。chase(職業)：隔著打時，被打到的怪每格走幾毫秒過來貼身（rAthena src/map/mob.cpp:1939-1988 被打就追；db 的 WalkSpeed 波利 400、骷髏 200；九成二的怪攻擊距離 ≤3 格）；沒給＝站著不動（弓箭骷髏那種遠程怪）。
export const chaseStep = (w, foe, ms) => { const m = w.mobs.get(foe), h = w.hero.position, d = m ? Math.hypot(h[0] - m.position[0], h[1] - m.position[1]) : 0, k = Math.min(16 / ms, d - 1.2) / (d || 1); if (k > 0) m.position = [m.position[0] + (h[0] - m.position[0]) * k, m.position[1] + (h[1] - m.position[1]) * k, w.ground(m.position[0], m.position[1])]; };
export function hunt(w, { killMs = 3900, swingMs = 650, walkMs = 600, smooth = false, march = false, gap = 1.2, chase = null } = {}) {
  let id = 100, foe = null, foeFrom = 0, nextSwing = 0, walkUntil = 0, n = 0, goal = null;
  const spawn = () => { const h = w.hero.position, a = march ? (n++ % 3 - 1) * 0.3 : (n++ * 2.4) % (2 * Math.PI); const mid = ++id; w.mob(mid, h[0] + Math.cos(a) * (5 + (n % 3) * 1.5), h[1] + Math.sin(a) * (5 + (n % 3) * 1.5)); return mid; };
  for (let i = 0; i < 3; i++) spawn();
  return tick => {
    if (w.hp <= 0) return;
    if (foe === null && tick >= walkUntil) { // 走向最近的一隻
      let best = null, far = Infinity; for (const [mid, m] of w.mobs) { const d = Math.hypot(m.position[0] - w.hero.position[0], m.position[1] - w.hero.position[1]); if (d < far) { far = d; best = mid; } }
      const m = w.mobs.get(best).position, h = w.hero.position, d = Math.hypot(m[0] - h[0], m[1] - h[1]) || 1, near = Math.max(0, d - gap) / d, to = [h[0] + (m[0] - h[0]) * near, h[1] + (m[1] - h[1]) * near];
      w.event({ e: 'mv', id: 1, fx: Math.round(h[0]), fy: Math.round(h[1]), tx: Math.round(to[0]), ty: Math.round(to[1]) });
      if (smooth) { goal = to; foe = best; foeFrom = nextSwing = Infinity; }
      else { w.hero.position = [to[0], to[1], w.ground(to[0], to[1])]; foe = best; foeFrom = tick + walkMs; nextSwing = foeFrom; } // 預設走路是瞬到
    }
    if (goal) { const h = w.hero.position, dx = goal[0] - h[0], dy = goal[1] - h[1], l = Math.hypot(dx, dy), step = 16 / 150; if (l > step) { w.hero.position = [h[0] + (dx / l) * step, h[1] + (dy / l) * step, w.ground(h[0], h[1])]; return; } w.hero.position = [goal[0], goal[1], w.ground(goal[0], goal[1])]; goal = null; foeFrom = nextSwing = tick + 150; }
    if (chase && foe !== null && tick > foeFrom) chaseStep(w, foe, chase(w.mobs.get(foe).job));
    if (foe !== null && tick >= nextSwing) { w.hit(1, foe); nextSwing = tick + swingMs; if (tick - foeFrom >= killMs) { w.kill(foe); foe = null; walkUntil = tick + 300; spawn(); } }
  };
}

// 規則 7：任何 10 秒內配額內的切 ≤ 3（世界的切——瞬移、出事回主機、POV 硬上限——另計在 forced）。
export function rationedCuts(frames) {
  const at = []; let prev = null;
  for (const f of frames) { if (prev && f.d.cuts - f.d.forced > prev.d.cuts - prev.d.forced) at.push(f.at); prev = f; }
  return at;
}
export function assertRation(frames, label) {
  const at = rationedCuts(frames);
  for (let i = 0; i + SPEC.cutsPer10s < at.length; i++) assert.ok(at[i + SPEC.cutsPer10s] - at[i] >= 10000, `${label}: 10 秒內超過 3 切（${at.slice(i, i + 4).join(', ')}）`);
  return at;
}
// 防暈：兩幀之間沒有切時，畫面轉向與俯仰每秒 ≤ 24°；離場的主畫面速度 ≤ 地面流速版的上限（speedCap；往下看時＝離地高度 ×1.2，最高 24）；
// 速度或轉向貼限（≥ 八成）一次 ≤ 4 秒（轉向只算離場段：N2 巡迴弧是規格寫明每秒 22° 轉 4.4 秒的鏡頭）。回傳量到的最大值。
export function assertMotion(frames, label) {
  const worst = { turn: 0, pitch: 0, speedShare: 0, speed: 0 }; let prev = null, nearMs = 0, nearMax = 0, turnMs = 0, turnMax = 0;
  for (const f of frames) {
    if (f.out && prev?.out && !f.out.cut && f.d.shot === prev.d.shot) {
      const s = (f.at - prev.at) / 1000, [y0, p0] = bearing(prev.out.main), [y1, p1] = bearing(f.out.main);
      worst.turn = Math.max(worst.turn, Math.abs(turnTo(y0, y1)) / s); worst.pitch = Math.max(worst.pitch, Math.abs(p1 - p0) / s);
      if (f.d.departing && prev.d.departing) {
        const move = f.out.main.eye.map((x, k) => x - prev.out.main.eye[k]), speed = Math.hypot(...move) / s, cap = speedCap(prev.out.main, prev.out.main.eye[2] - prev.ground, move);
        worst.speed = Math.max(worst.speed, speed); worst.speedShare = Math.max(worst.speedShare, speed / cap);
        nearMs = speed >= cap * 0.8 ? nearMs + (f.at - prev.at) : 0; nearMax = Math.max(nearMax, nearMs);
        turnMs = Math.max(Math.abs(turnTo(y0, y1)), Math.abs(p1 - p0)) / s >= SPEC.turnDps * 0.8 ? turnMs + (f.at - prev.at) : 0; turnMax = Math.max(turnMax, turnMs);
      } else nearMs = turnMs = 0;
    } else turnMs = 0;
    prev = f;
  }
  assert.ok(worst.turn <= SPEC.turnDps + 0.5, `${label}: 轉向每秒 ${worst.turn.toFixed(1)}° > 24°`);
  assert.ok(worst.pitch <= SPEC.turnDps + 0.5, `${label}: 俯仰每秒 ${worst.pitch.toFixed(1)}° > 24°`);
  assert.ok(worst.speedShare <= 1.02, `${label}: 離場速度是上限的 ${(worst.speedShare * 100).toFixed(0)}%`);
  assert.ok(nearMax <= SPEC.nearCapMs, `${label}: 貼限連續 ${nearMax} ms > 4000`);
  assert.ok(turnMax <= SPEC.nearCapMs, `${label}: 離場段轉向貼限連續 ${turnMax} ms > 4000`);
  return { ...worst, nearMax, turnMax };
}

// ---- 規則表：[名稱, rule(mod)]。mod＝{ ...odin-hunt-director.mjs 的匯出 }（或它的變異體）。每條都從公開入口（createHuntDirector、匯出的純函式）驗。
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
// 滑軌（g211-hunt-rail 12/22）：換鏡大多是滑過去的，正滑向 X 的那幾秒診斷寫 G:X——算 X 那一鏡。
export const shotId = d => d.shot?.replace('G:', '') ?? null;
const shotsOf = frames => { const list = []; let prev = null; for (const f of frames) { const id = shotId(f.d); if (id !== prev) list.push({ at: f.at, shot: id }); prev = id; } return list; };
export function melee(mod, ms, o) { const w = world(mod, o); w.director.set(true, w.tick); w.run(ms, hunt(w, o)); return w; }
// 主角在畫面上的高度比例（針孔投影；主角約 1.6 格高）。
const heroSize = (view, hero) => { const d = Math.hypot(...view.eye.map((x, k) => x - (hero[k] + (k === 2 ? 0.8 : 0)))); return 1.6 / (2 * d * Math.tan((view.fov / 2) * DEG)); };

export const RULES = [
  ['規則 7：近戰 3.9 秒一隻，300 秒內任何 10 秒配額內的切 ≤ 3，而且真的有在切', mod => {
    const w = melee(mod, 300000), n = shotsOf(w.frames).length; assertRation(w.frames, '近戰');
    assert.ok(n >= 40, `300 秒只換了 ${n} 鏡：導演沒有在排鏡`); // 12/22 少切多滑：換鏡照舊，大多改成滑過去
  }],
  ['規則 7：短殺（1.2 秒一隻）也守配額；主角一直被地物擋住（每台都看不到他）也一樣', mod => { const w = melee(mod, 120000, { killMs: 1200, swingMs: 400, walkMs: 200 }); assertRation(w.frames, '短殺'); assert.ok(shotsOf(w.frames).length >= 15);
    const b = world(mod, { smooth: true }), step = hunt(b, { smooth: true }); b.pip = false; b.director.set(true, b.tick); b.run(90000, t => { b.blocked = t > 15000; step(t); }); assertRation(b.frames, '一直被擋'); assert.ok(rationedCuts(b.frames).length >= 15, '前提：一直被擋時一直在換鏡'); }], // camera-polish 之後平常每分鐘不到 3 刀，只有這時候才碰得到配額（不看配額的話 10 秒 8 刀）
  ['規則 7：各種擊殺節奏（1.5～7 秒一隻，離場中的換機、子畫面開關疊在一起）都守配額；小視窗放大每段最多 1 次', mod => {
    for (const killMs of [1500, 2000, 3200, 4600, 5200, 7000]) {
      const w = melee(mod, 240000, { killMs }); assertRation(w.frames, `${killMs} ms 一隻`);
      let n = 0, was = 0, dep = false; for (const f of w.frames) { const big = f.out?.pipBig ?? 0; if (f.d.departing && !dep) n = 0; if (big > 0 && !was) n++; assert.ok(n <= 1, `${killMs} ms 一隻：一段離場小視窗放大了 ${n} 次`); was = big; dep = f.d.departing; }
    }
  }],
  ['規則 7：世界的切（瞬移）不佔配額——連續瞬移之後照常排鏡', mod => {
    const w = world(mod); w.director.set(true, w.tick); w.mob(50, 201, 200); const swing = tick => { if (tick % 640 === 8) w.hit(1, 50); };
    w.run(3000, swing); for (let i = 0; i < 5; i++) { w.director.map(w.tick, true); w.run(608, swing); }
    const d0 = w.frames.at(-1).d; w.run(9000, swing); // 一鏡最長 8 秒（12/22：滑不過去就先留著慢慢推）
    const d1 = w.frames.at(-1).d;
    assert.equal(d0.cutsIn10, 0, '瞬移記進了每 10 秒的配額'); assert.ok(d0.forced >= 5 && d1.glides + d1.cuts - d1.forced > d0.glides + d0.cuts - d0.forced, '五次瞬移之後 9 秒內沒有再換鏡（滑或切）：瞬移吃掉了配額');
  }],
  ['防暈：每一幀的轉向、俯仰每秒 ≤ 24°；離場速度 ≤ 地面流速版的上限（往下看時＝離地高度×1.2，最高 24）；貼限一次 ≤ 4 秒；而且鏡頭真的有在動', mod => {
    const w = melee(mod, 300000), worst = assertMotion(w.frames, '近戰');
    assert.ok(worst.turn > 12 && worst.speed > 12, `鏡頭幾乎沒動（轉向 ${worst.turn.toFixed(1)}°/s、速度 ${worst.speed.toFixed(1)}）：量不到上限`);
    assert.ok(worst.speed <= SPEC.speedMax + 0.3, `離場最快每秒 ${worst.speed.toFixed(1)} 格 > 24`);
  }],
  ['防暈：有地形起伏時速度上限照「離地」高度算', mod => {
    const w = melee(mod, 120000, { ground: (x, y) => 6 * Math.sin(x / 23) + 5 * Math.cos(y / 17) });
    assertMotion(w.frames, '起伏地形');
    for (const f of w.frames) if (f.out) assert.ok(f.out.main.eye[2] >= f.ground + 0.24, `鏡頭鑽地：${f.d.shot} 離地 ${(f.out.main.eye[2] - f.ground).toFixed(2)}`);
  }],
  ['防暈：小地圖（環繞半徑 34 格，照巡航速度繞每秒要轉 31°）——轉向壓在每秒 24° 以內，貼著轉最長 4 秒就放慢一段', mod => {
    // 第 2 包：分格與弧變多、離場的時間點移動，420 秒內的 4 段都沒有貼著轉超過 4 秒的機會（不冷卻的變異只到 3984 ms）；拉長到 600 秒（6 段），不降門檻
    // 12/22 滑軌後 170 格的軌跡不再貼著轉那麼久，加 190 格（不冷卻時會貼 6 秒）
    // camera-polish 4：一段離場變長（乙改成一條飛到底）、兩段隔得比較開，420 秒只有兩段；拉長到 600 秒
    for (const size of [170, 190]) { const w = melee(mod, 600000, { size: [size, size], hero: [size / 2, size / 2] }), worst = assertMotion(w.frames, `小地圖 ${size}`);
    assert.ok(w.frames.at(-1).d.departures >= 3 && worst.turnMax >= 2500, `前提：有離場、而且真的貼著轉向上限飛過（最長 ${worst.turnMax} ms）`); }
  }],
  ['防暈：地形比排航線時高（環繞時離地只剩 10 格，速度一路被上限壓著）——貼著速度上限最長 4 秒就放慢一段', mod => {
    let up = false; const w = world(mod, { ground: (x, y) => (up && Math.hypot(x - 200, y - 200) > 40 ? 70 : 0) }); w.director.set(true, w.tick); const script = hunt(w);
    w.run(90000, tick => { script(tick); const d = w.frames.at(-1)?.d; if (d?.seg === 'X6') up = true; else if (d && !d.departing) up = false; }); // 進了環繞才把外圈的地抬高：排好的時間來不及改
    const worst = assertMotion(w.frames, '抬高的地形'); assert.ok(worst.nearMax >= 3000, `前提：真的貼著速度上限飛過（最長 ${worst.nearMax} ms）`);
  }],
  ['高空不露地圖外（審查擋合併 1；12/22 起遠處淡進天空）：主角靠北邊或靠南邊——離場中比主角高 12 格以上的每一幀，畫面四角不是落在地圖內縮 20 格以內，就是那個方向走「離地高度＋115 格」還在地圖裡（邊緣在霧後面）；轉向限速追不上的不超過 1%', mod => {
   for (const o of [{ smooth: true, hero: [214, 300] }, { smooth: true, killMs: 2600, hero: [300, 90] }]) { // 後者：飛行中不守視錐的話 17% 的幀露出地圖外
    const w = melee(mod, 360000, o); let high = 0, out = 0; // 第 2 包：巡迴弧變多、離場的時間點跟著移，300 秒內高空幀 1965＜2000；拉長模擬，不降門檻
    for (const f of w.frames) {
      if (!f.out || !f.d.departing || f.out.main.eye[2] - f.hero[2] < 12) continue; high++;
      const v = f.out.main, [yaw, pitch] = bearing(v), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG), k = Math.tan((v.fov / 2) * DEG);
      const fw = [sy * cp, cy * cp, -sp], r = [cy, -sy, 0], u = [sy * sp, cy * sp, cp];
      if ([[-1, 1], [0, 1], [1, 1], [-1, -1], [1, -1]].some(([x, y]) => { const d = [0, 1, 2].map(i => fw[i] + r[i] * x * k * w.aspect + u[i] * y * k), l = Math.hypot(d[0], d[1]), far = 115 + v.eye[2] - f.hero[2], qx = v.eye[0] + d[0] / l * far, qy = v.eye[1] + d[1] / l * far; if (qx >= 0 && qy >= 0 && qx <= 400 && qy <= 400) return false; if (d[2] >= 0) return true; const t = (f.hero[2] - v.eye[2]) / d[2], px = v.eye[0] + d[0] * t, py = v.eye[1] + d[1] * t; return px < 20 || py < 20 || px > 380 || py > 380; })) out++;
    }
    assert.ok(w.frames.at(-1).d.departures >= 3 && high > 2000, `前提：有離場（${w.frames.at(-1).d.departures} 段、高空 ${high} 幀）`);
    assert.ok(out / high <= 0.01, `主角在 ${o.hero}：高空有 ${(out / high * 100).toFixed(1)}% 的幀畫面落到地圖外`);
   }
  }],
  ['離場空拍看得到天空的時間 ≥ 85%（camera-polish 2，使用者 12/22 參考片；改前三成多）：主角在地圖中央、靠東邊、靠角落，連戰與單怪都算——地平線在畫面上緣以下 2% 就算看得到', mod => {
    for (const o of [{ smooth: true }, { smooth: true, hero: [300, 200], killMs: 5200 }, { smooth: true, hero: [110, 100], killMs: 9000 }]) { const w = melee(mod, 420000, o); let all = 0, sky = 0;
      for (const f of w.frames) { if (!f.out || !f.d.departing) continue; const v = f.out.main, [, dip] = bearing(v); all++; if (Math.tan(dip * DEG) / Math.tan((v.fov / 2) * DEG) <= 0.96) sky++; }
      assert.ok(w.frames.at(-1).d.departures >= 3 && all > 4000, `前提：有離場（${all} 幀）`); assert.ok(sky / all >= 0.85, `主角在 ${o.hero ?? '中央'}：離場時看得到天空只有 ${(100 * sky / all).toFixed(0)}%`); }
  }],
  ['回程是快速穿梭（使用者 12/09）：貼地回程（X8）速度的中位數每秒 ≥ 10 格（審查量到原本只有 3～8 格；原式在這個高度最多 7.8），最快不超過 24；回程與落點主角一直在安全框內', mod => {
    const w = melee(mod, 420000, { smooth: true }), runs = []; let cur = null, prev = null;
    for (const f of w.frames) { if (f.d.departing && f.d.seg === 'X8' && prev?.d.seg === 'X8' && !f.out.cut) { if (!cur) runs.push(cur = []); cur.push(Math.hypot(...f.out.main.eye.map((x, k) => x - prev.out.main.eye[k])) / ((f.at - prev.at) / 1000)); } else if (!f.d.departing) cur = null; prev = f; }
    assert.ok(runs.length >= 3, `420 秒只有 ${runs.length} 段回程`);
    for (const list of runs) { const s = [...list].sort((a, b) => a - b), mid = s[s.length >> 1]; assert.ok(mid >= 10, `回程速度中位數每秒 ${mid.toFixed(1)} 格：不是穿梭`); assert.ok(s.at(-1) <= SPEC.speedMax + 0.3, `回程最快每秒 ${s.at(-1).toFixed(1)} 格 > 24`); assert.ok(list.length * 0.016 >= 1.5, '回程至少 1.5 秒'); }
    const back = w.frames.filter(f => f.out && f.d.departing && (f.d.seg === 'X8' || f.d.seg === 'LAND')), safe = back.filter(f => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect); return Math.abs(at.sx) <= 0.8 && at.sy <= 0.5 && at.sy >= -0.62; });
    assert.ok(back.length > 500 && safe.length / back.length >= 0.95, `回程與落點主角在安全框內只有 ${(safe.length / back.length * 100).toFixed(0)}%（審查擋合併 3：≥ 95%）`);
    const wood = melee(mod, 200000, { smooth: true, tops: (x, y) => (Math.hypot(x - 200, y - 200) > 14 ? 12 : 0) }), low = []; let q = null; // 主角站在林中空地、四周都是離地 12 格的樹冠（樹幹之間走得過）：從樹冠底下穿，不撞樹冠、也不貼著它爬
    for (const f of wood.frames) { if (f.d.seg === 'X8' && q?.d.seg === 'X8' && !f.out.cut && Math.hypot(f.out.main.eye[0] - f.hero[0], f.out.main.eye[1] - f.hero[1]) > 22) low.push([f.out.main.eye[2], Math.hypot(...f.out.main.eye.map((x, k) => x - q.out.main.eye[k])) / ((f.at - q.at) / 1000)]); q = f; }
    const mids = k => low.map(r => r[k]).sort((a, b) => a - b)[low.length >> 1]; assert.ok(low.length > 150, `前提：林子裡有回程（${low.length} 幀）`); assert.ok(mids(0) <= 3.4 && mids(1) >= 6, `林間回程：離地中位數 ${mids(0).toFixed(1)} 格、每秒 ${mids(1).toFixed(1)} 格`);
    const far = melee(mod, 200000, { smooth: true, march: true, size: [2400, 400], killMs: 1300 }), home = far.frames.filter(f => f.out && f.d.departing && (f.d.seg === 'X8' || f.d.seg === 'LAND')); // 主角一路往東打：一段離場他走出 25 格以上（第 2 包：原本 3.9 秒一隻時一段離場只走 11～13 格、量不出注視點有沒有跟；改 1.3 秒一隻，走 30 格）
    const kept = home.filter(f => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], far.aspect); return Math.abs(at.sx) <= 0.8 && at.sy <= 0.5 && at.sy >= -0.62; });
    assert.ok(far.frames.at(-1).hero[0] > 280 && home.length > 300, `前提：主角走遠了（x＝${far.frames.at(-1).hero[0].toFixed(0)}）、有回程（${home.length} 幀）`);
    assert.ok(kept.length / home.length >= 0.95, `主角走遠時，回程看著的是他原本站的地方：在安全框內只有 ${(kept.length / home.length * 100).toFixed(0)}%`);
  }],
  ['沒切鏡就不准瞬移（審查擋合併 2）：主角用走的，任何兩幀之間沒有切，主畫面的鏡頭位置移動 ≤ 2.5 格；小視窗放大時主角一直在那一格的安全框內', mod => {
    for (const killMs of [2600, 3900]) {
      const w = melee(mod, 240000, { killMs, smooth: true }); let prev = null, big = 0, inFrame = 0;
      for (const f of w.frames) {
        if (f.out && prev?.out && !f.out.cut) { const jump = Math.hypot(...f.out.main.eye.map((x, k) => x - prev.out.main.eye[k])); assert.ok(jump <= 2.5, `${f.d.shot} 在 ${f.at} 沒切鏡跳了 ${jump.toFixed(1)} 格`); }
        if (f.out?.pipBig > 0.5) { big++; const at = mod.project(f.out.pip, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect * 0.4 / 0.28); if (Math.abs(at.sx) <= 0.8 && at.sy <= 0.5 && at.sy >= -0.62) inFrame++; }
        prev = f;
      }
      assert.ok(big >= 70, `${killMs} ms 一隻：240 秒內放大只有 ${big} 幀`); assert.ok(inFrame / big >= 0.98, `放大時主角在那一格安全框內的幀只有 ${(inFrame / big * 100).toFixed(0)}%`);
    }
    const hop = melee(mod, 240000); let prev = null, pips = 0; // 主角瞬到下一隻旁邊（一次 4～8 格）：子畫面那台用限速的錨點跟，不跟著跳
    for (const f of hop.frames) {
      if (f.out?.pip && prev?.out?.pip) { pips++; const jump = Math.hypot(...f.out.pip.eye.map((x, k) => x - prev.out.pip.eye[k])); assert.ok(jump <= 2.5, `主角瞬到時，子畫面那台在 ${f.at} 跟著跳了 ${jump.toFixed(1)} 格`); }
      prev = f;
    }
    assert.ok(pips > 600, `子畫面只開了 ${pips} 幀`);
  }],
  ['子畫面那台機是架好的、看得見主角（審查擋合併 4）：旁邊有一排樹時不架在樹後面；被擋就換方位，一個機位至少播 2 秒；被擋著時不放大', mod => {
    // 主角站著不動、怪在他東邊 1 格（面向東）。樹牆先在南北兩側 6～7 格（預設的機位在他側面＝南邊，在牆後）；子畫面開了 3 秒後牆改到東西兩側。
    let turned = false; const row = v => v === 193 || v === 194 || v === 206 || v === 207, wall = (x, y) => !(turned ? row(x) && y > 150 && y < 250 : row(y) && x > 150 && x < 250);
    const seeThrough = (eye, p) => { const n = Math.ceil(Math.hypot(eye[0] - p[0], eye[1] - p[1]) * 2); for (let i = 1; i < n; i++) { const s = i / n; if (!wall(Math.round(eye[0] + (p[0] - eye[0]) * s), Math.round(eye[1] + (p[1] - eye[1]) * s))) return false; } return true; };
    const w = world(mod, { walkable: wall }); w.director.set(true, w.tick); w.mob(50, 201, 200); let n = 0;
    const fight = tick => { if (tick % 640 === 8) { w.hit(1, 50); if (++n % 6 === 0) { w.kill(50); w.mob(50, 201, 200); } } }, pipFrames = from => w.frames.filter(f => f.at > from && f.out?.pip);
    w.run(13000, fight); for (let i = 0; i < 3000 && !w.frames.at(-1).d.pip; i++) w.run(16, fight);
    const opened = w.tick; assert.ok(w.frames.at(-1).d.pip, '前提：離場中子畫面開了'); w.run(3000, fight);
    const first = pipFrames(opened - 16); assert.ok(first.length > 100 && first.every(f => seeThrough(f.out.pip.eye, f.hero)), '架機：不架在樹牆後面（八個方位挑看得見主角的）');
    turned = true; const at = w.tick; w.run(4000, fight);
    const late = pipFrames(at + 1500); assert.ok(late.length > 60, `前提：牆轉向之後子畫面還開著（${late.length} 幀）`); assert.ok(late.every(f => seeThrough(f.out.pip.eye, f.hero)), '被擋 0.5 秒就換方位：1.5 秒後又看得見主角');
    const dark = world(mod, { walkable: (x, y) => Math.hypot(x - 200, y - 200) < 3 }); dark.director.set(true, dark.tick); dark.mob(50, 201, 200); n = 0; // 四周都是樹：子畫面怎麼架都被擋
    dark.run(120000, tick => { if (tick % 640 === 8) { dark.hit(1, 50); if (++n % 6 === 0) { dark.kill(50); dark.mob(50, 201, 200); } } });
    const d = dark.frames.at(-1).d; assert.ok(d.departures >= 1 && d.pipOn >= 1, '前提：有離場、子畫面開過'); assert.equal(d.bigs, 0, '子畫面被擋著：擊殺不放大（放大的會是一格樹）');
    const spin = world(mod, { walkable: (x, y) => Math.hypot(x - 200, y - 200) < 3 || Math.cos(Math.atan2(x - 200, y - 200) - Math.floor(spin.tick / 1500) * 1.9) > Math.cos(0.9) }); spin.director.set(true, spin.tick); spin.mob(50, 201, 200); n = 0; // 缺口每 1.5 秒轉到別的方向：一直要換方位
    spin.run(120000, tick => { if (tick % 640 === 8) { spin.hit(1, 50); if (++n % 6 === 0) { spin.kill(50); spin.mob(50, 201, 200); } } });
    const swaps = list => { let prev = null, lastMove = null, moves = 0; for (const f of list) { if (f.out?.pip && prev?.out?.pip && Math.hypot(...f.out.pip.eye.map((x, k) => x - prev.out.pip.eye[k])) > 2.5) { if (lastMove !== null && f.at - lastMove < 30000) { moves++; assert.ok(f.at - lastMove >= 1980, `子畫面 ${f.at - lastMove} ms 就又換機位（一個機位至少播 2 秒）`); } lastMove = f.at; } prev = f; } return moves; };
    const turns = swaps(spin.frames), idle = swaps(dark.frames); assert.ok(turns >= 2, `前提：缺口一直轉時有在換方位（${turns} 次）`); assert.equal(idle, 0, `八個方位都被擋：留在原位，不在兩個都看不到的方位之間換（換了 ${idle} 次）`);
  }],
  ['高位鏡不排在樹下（審查擋合併 4）：到處是樹時，高遠鏡、吊臂弧、POV 收尾的拉遠一開鏡主角 3 格內都沒有樹；POV 照常出現', mod => {
    const trees = (x, y) => !(((x % 15) + 15) % 15 === 4 && ((y % 15) + 15) % 15 === 4), under = h => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (dx * dx + dy * dy <= 9 && !trees(Math.round(h[0]) + dx, Math.round(h[1]) + dy)) return true; return false; };
    const w = world(mod, { walkable: trees, smooth: true }); w.pip = false; w.director.set(true, w.tick); w.run(600000, hunt(w, { killMs: 9000, smooth: true })); // camera-polish：用走的——瞬移的主角每換一隻就看不到人、切一刀，怪物視角要的「離上一刀 12 秒」永遠不滿
    let prev = null, high = 0, beneath = 0; const opens = f => ['N5a', 'N2b', 'G:N6c'].includes(f.d.shot) || (f.d.shot === 'N6c' && f.out.cut); // 怪物視角的收尾是滑出去的：起滑那一刻驗
    for (const f of w.frames) { if (f.out && opens(f) && (f.d.shot !== prev?.d.shot || f.out.cut)) { high++; assert.ok(!under(f.hero), `${f.d.shot} 在 ${f.at} 開鏡時主角在樹下 (${f.hero.slice(0, 2)})`); } if (f.out && under(f.hero)) beneath++; prev = f; }
    assert.ok(high >= 3 && beneath > 2000, `前提：高位鏡出現 ${high} 次、主角在樹下 ${beneath} 幀`); assert.ok(w.frames.at(-1).d.shots.N6 >= 2, 'POV 照常出現');
    const dense = (x, y) => !(((x % 7) + 7) % 7 === 3 && ((y % 7) + 7) % 7 === 3), near3 = h => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) if (dx * dx + dy * dy <= 9 && !dense(Math.round(h[0]) + dx, Math.round(h[1]) + dy)) return true; return false; };
    let into = 0, cutOut = 0; // 密林：主角幾乎都在樹下，POV 的收尾不准是拉遠（整格樹冠）；退不出來就不進（camera-polish）
    for (const killMs of [7000, 9000, 14000]) { const d = world(mod, { walkable: dense, smooth: true }); d.pip = false; d.director.set(true, d.tick); d.run(900000, hunt(d, { killMs, smooth: true })); prev = null;
    for (let i = 1; i < d.frames.length; i++) { const f = d.frames[i], p = d.frames[i - 1]; if (f.d.shot === 'N6' && p.d.shot !== 'N6') into++; if (p.d.shot === 'N6' && f.d.shot !== 'N6' && f.out?.cut) cutOut++; }
    for (const f of d.frames) { if (f.out && /N6c$/.test(f.d.shot ?? '') && !/N6c$/.test(prev?.d.shot ?? '')) assert.ok(!near3(f.hero), `密林裡 POV 之後在 ${f.at} 接了拉遠（主角在樹下）`); prev = f; } }
    // 樹冠伸出來（底下的格子可走、頂高 8 格；第 2 包遺留 1）：高位鏡開鏡那一刻，鏡頭到主角的視線不穿過樹冠（他身邊 3 格不算）。不看頂高的話三種樹距合計 6 次
    let crossed = 0; for (const [n, r] of [[9, 1.6], [12, 2.6], [8, 1.6]]) { const tops = (x, y) => (Math.hypot((((x % n) + n) % n) - n / 2, (((y % n) + n) % n) - n / 2) <= r ? 8 : 0), c = world(mod, { smooth: true, tops }); c.pip = false; c.director.set(true, c.tick); c.run(600000, hunt(c, { smooth: true })); prev = null;
      for (const f of c.frames) { if (f.out && ['N5a', 'N2b', 'N4-high'].includes(f.d.shot) && (prev?.d.shot !== f.d.shot || f.out.cut)) { const a = f.out.main.eye, b = [f.hero[0], f.hero[1], f.hero[2] + 0.8], far = Math.hypot(a[0] - b[0], a[1] - b[1]); for (let i = 0; i < far * 2; i++) { const s = i / (far * 2); if (far * (1 - s) > 3 && tops(Math.round(a[0] + (b[0] - a[0]) * s), Math.round(a[1] + (b[1] - a[1]) * s)) > a[2] + (b[2] - a[2]) * s) { crossed++; break; } } } prev = f; } }
    assert.equal(crossed, 0, `高位鏡開鏡時視線穿過樹冠 ${crossed} 次`);
    assert.ok(into >= 5 && cutOut <= into * 0.7, `密林裡進了 ${into} 次怪物視角，其中 ${cutOut} 次退不出來、用切的`); // 實量 5／10；不先試退路 32／34
  }],
  ['B2 巡迴弧（審查擋合併 5）：貼地的與高的都出現、輪流；圓心是主角（主角走向下一隻時仍在框內）；一段弧至少 4 秒、同方向接著轉', mod => {
    const w = melee(mod, 1200000, { smooth: true }), takes = []; let prev = null; // camera-polish：600 秒只有七段弧，低高比例差一段就變；看 20 分鐘
    for (const f of w.frames) { if (f.out && (f.d.shot === 'N2a' || f.d.shot === 'N2b')) { if (prev?.d.shot !== f.d.shot || f.out.cut) takes.push({ id: f.d.shot, frames: [] }); takes.at(-1).frames.push(f); } prev = f; }
    const ids = takes.map(t => t.id), low = ids.filter(id => id === 'N2a').length, repeats = ids.filter((id, i) => i && id === ids[i - 1]).length;
    assert.ok(takes.length >= 12 && low >= takes.length * 0.3 && low <= takes.length * 0.7, `20 分鐘的弧（12/22 少切多滑：一鏡變長，每 10 分鐘 8 段改 6 段），貼地的與高的各佔三成以上：${ids}`);
    assert.ok(repeats <= takes.length * 0.25, `貼地的與高的輪流（同一種連著的不超過四分之一；輪到的那種被同一條線連播 2 鏡的規則擋掉時才會連著）：${ids}`);
    const still = world(mod); still.reduced = true; still.director.set(true, still.tick); still.run(600000, hunt(still, { smooth: true })); const kinds = shotsOf(still.frames).map(s => s.shot).filter(id => id === 'N2a' || id === 'N2b'); // 減少動態只能用切：切進去的弧也要輪流
    assert.ok(kinds.length >= 6 && kinds.filter((id, i) => i && id === kinds[i - 1]).length <= kinds.length * 0.25, `減少動態：低的與高的弧沒有輪流：${kinds}`);
    let inside = 0, total = 0; // 全部弧合計 ≥ 99%；單段 ≥ 93%（弧繞到一半主角起步又急停時，滑軌晚 0.2 秒追上——改前長跑 30 分鐘也有低於 97% 的段）
    for (const t of takes) {
      const ms = t.frames.at(-1).at - t.frames[0].at, next = w.frames[w.frames.indexOf(t.frames.at(-1)) + 1]; if (!next || next.d.departing) continue; // 從弧上起飛離場不是切（鏡頭接著動）
      const slid = w.frames[w.frames.indexOf(t.frames[0]) - 1]?.d.shot === `G:${t.id}`; assert.ok(ms >= (slid ? 3000 : 3900), `${t.id} 只有 ${ms} ms`); // 滑進弧的：最後不到一秒診斷還標成「滑」，弧已經在轉（轉了幾度在下面驗）
      const safe = t.frames.filter(f => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect); return Math.abs(at.sx) <= 0.8 && at.sy <= 0.5 && at.sy >= -0.62; }).length;
      assert.ok(safe / t.frames.length >= 0.93, `${t.id}：主角在安全框內只有 ${(safe / t.frames.length * 100).toFixed(0)}%`); inside += safe; total += t.frames.length;
      const ang = f => Math.atan2(f.out.main.eye[0] - f.hero[0], f.out.main.eye[1] - f.hero[1]) / DEG, swept = turnTo(ang(t.frames[0]), ang(t.frames.at(-1)));
      assert.ok(swept >= 60 && swept <= 110, `${t.id} 繞了 ${swept.toFixed(0)}°（每秒 22°、4.4 秒）`);
      const height = t.frames[0].out.main.eye[2] - t.frames[0].hero[2]; assert.ok(t.id === 'N2a' ? height <= 0.7 : height >= 12, `${t.id} 的高度 ${height}`);
    }
    assert.ok(inside / total >= 0.99, `全部弧合計：主角在安全框內只有 ${(inside / total * 100).toFixed(1)}%`);
  }],
  ['X1 起飛：到主角的距離（含高度）每秒最多 +35%——從貼身的鏡頭（越肩、反打、旁觀）起飛也一樣，而且真的有在拉遠', mod => {
    for (const want of ['N1', 'N3', 'N7', 'N4']) {
      const w = world(mod); w.director.set(true, w.tick); w.mob(50, 201, 200); const swing = tick => { if (tick % 640 === 8) w.hit(1, 50); };
      w.run(13500, swing); for (let i = 0; i < 9000 && w.frames.at(-1).d.shot !== want; i++) w.run(16, swing);
      assert.equal(w.frames.at(-1).d.shot, want, '前提：起飛前是這個鏡頭');
      w.kill(50); w.run(5000, () => {}); // 主角站著不動：量到的距離變化全是鏡頭的
      const fly = w.frames.filter(f => f.d.departing && f.d.seg === 'X1'), d = f => Math.hypot(f.out.main.eye[0] - 200, f.out.main.eye[1] - 200, f.out.main.eye[2] - 0.8); let worst = 0;
      assert.ok(fly.length > 100, `${want}: 沒有起飛`);
      for (let i = 1; i < fly.length; i++) worst = Math.max(worst, (d(fly[i]) / d(fly[i - 1]) - 1) / ((fly[i].at - fly[i - 1].at) / 1000));
      assert.ok(worst <= SPEC.x1Grow + 0.005, `${want}: 起飛拉遠每秒 ${(worst * 100).toFixed(0)}% > 35%`);
      assert.ok(worst >= 0.15 && d(fly.at(-1)) >= d(fly[0]) * 1.3, `${want}: 起飛幾乎沒拉遠（每秒 ${(worst * 100).toFixed(0)}%、${d(fly[0]).toFixed(1)} → ${d(fly.at(-1)).toFixed(1)} 格）`);
    }
  }],
  ['離場：甲、乙輪流，兩種都是一條飛到底——從起飛到接回戰鬥，主畫面一刀都沒有（camera-polish 4，使用者 12/22 選定；以前乙換三台機＝三刀，擊殺對調再兩刀）', mod => {
    const w = melee(mod, 420000, { smooth: true }), d = w.frames.at(-1).d; let flights = 0, prev = null;
    assert.deepEqual(d.variants.slice(0, 2), ['a', 'b'], `甲乙沒有輪流：${d.variants}`);
    for (const f of w.frames) { if (f.d.departing && !prev?.d.departing) flights++; if (f.d.departing || prev?.d.departing) assert.ok(!f.out.cut && f.d.cuts === prev.d.cuts, `第 ${flights} 段離場（${prev.d.variant ?? f.d.variant}）在 ${f.at} 切了一刀`); prev = f; }
    assert.ok(flights >= 2, `前提：420 秒有 ${flights} 段離場`);
    // 樹多的地方（三種樹林）：最後一段被近物的速度上限拖慢時，等它飛到落點才接回戰鬥（最多等 4 秒），不在半路就算降落（以前還差 6～8 格）
    let waited = 0; for (const [n, killMs] of [[4, 4500], [7, 4500], [8, 3500]]) { const tree = (x, y) => ((Math.round(x) % n) + n) % n < 2 && ((Math.round(y) % n) + n) % n < 2, v = world(mod, { smooth: true, walkable: (x, y) => !tree(x, y), tops: (x, y) => (tree(x, y) ? 14 : 0) }); v.director.set(true, v.tick); v.run(420000, hunt(v, { killMs, smooth: true }));
      const { lands } = v.frames.at(-1).d; assert.ok(lands.length >= 1, `前提：樹距 ${n} 有降落`); for (const [gap, more] of lands) { waited += more > 0 ? 1 : 0; assert.ok(gap <= 4.05 || more >= 3.9, `樹距 ${n}：離航線終點還差 ${gap} 格就當作降落了（只等了 ${more} 秒）`); } }
    assert.ok(waited >= 1, '前提：至少有一次等它飛到');
  }],
  ['離場的觸發：開沉浸後先看戰鬥；兩段至少隔 35 秒；120 秒視窗內離場佔比不超過目標太多', mod => {
    const w = melee(mod, 420000), starts = []; let prev = false;
    for (const f of w.frames) { if (f.d.departing && !prev) starts.push(f.at); prev = f.d.departing; }
    assert.ok(starts.length >= 3 && starts[0] - 1000 >= 12000, `第一段離場太早或沒有：${starts.map(t => t - 1000)}`);
    const ends = []; prev = false; for (const f of w.frames) { if (!f.d.departing && prev) ends.push(f.at); prev = f.d.departing; }
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - ends[i - 1] >= 35000, `兩段離場只隔 ${(starts[i] - ends[i - 1]) / 1000} 秒`);
    for (const f of w.frames) if (f.at > 121000) assert.ok(f.d.shares.X <= 0.4, `離場佔比 ${f.d.shares.X} 遠超過上限 35%`);
    const all = w.frames.filter(f => f.d.departing).length / w.frames.length; assert.ok(all >= 0.15 && all <= 0.35, `七分鐘裡離場佔 ${(100 * all).toFixed(0)}%`); // 看整段：一條飛行比三機接力長，兩段隔得比較開，最後 120 秒那個視窗可能剛好只含半段
  }],
  ['子母畫面：主角小於畫面 5% 才開、開著時主畫面沒有清楚的主角；子畫面的鏡頭一直對著主角；全程全清楚', mod => {
    const w = melee(mod, 60000); let open = 0;
    for (const f of w.frames) {
      if (!f.d.departing) { assert.equal(f.out.pip, null, `${f.d.shot}: 沒離場卻有子畫面`); continue; }
      assert.equal(f.optics.dof.mode, 0, '離場段全清楚（FOCUS #1～#3）');
      if (f.out.pip) { open++; assert.equal(f.out.pip.fov, 40); assert.ok(heroSize(f.out.pip, f.hero) > 0.12, `子畫面裡主角要夠大（${heroSize(f.out.pip, f.hero).toFixed(3)}）`); }
    }
    assert.ok(open > 600, `子畫面只開了 ${open} 幀`);
    const first = w.frames.find(f => f.out?.pip), before = w.frames[w.frames.indexOf(first) - 1];
    const inside = f => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect); return Math.abs(at.sx) < 0.85 && Math.abs(at.sy) < 0.8; };
    assert.ok(heroSize(first.out.main, first.hero) < 0.055 || !inside(first), `開的時機不對：開的那幀主角佔 ${heroSize(first.out.main, first.hero).toFixed(3)} 而且在框內`);
    assert.ok(heroSize(before.out.main, before.hero) > 0.03, '開之前主角還看得出來');
    for (const f of w.frames) if (f.d.departing && !f.out.pip && f.at - first.at > 0 && f.at - first.at < 20000) assert.ok(heroSize(f.out.main, f.hero) >= 0.06, `主角只有 ${heroSize(f.out.main, f.hero).toFixed(3)} 卻沒有子畫面`);
  }],
  ['子母畫面（使用者 12/22「出現久一點，直到鏡頭回到角色近處」）：主角停手也不收，一直留到鏡頭回來；收之前主角在主畫面裡夠大、看得見；開關不佔切的配額、淡入淡出 0.4 秒', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w, { killMs: 60000 });
    w.mob(77, 201, 200); w.run(13000, tick => { if (tick % 640 === 8) w.hit(1, 77); }); w.kill(77); w.run(1000, () => {});
    for (let i = 0; i < 1250 && !w.frames.at(-1).d.pip; i++) w.run(16, script);
    assert.ok(w.frames.at(-1).d.pip, '前提：離場中子畫面開了');
    w.run(3000, () => {}); assert.equal(w.frames.at(-1).d.pip, true, '停手 3 秒：還開著');
    w.run(6000, () => {}); assert.equal(w.frames.at(-1).d.pip, true, '停手 9 秒、鏡頭還在遠處：不准收');
    for (let i = 0; i < 4000 && w.frames.at(-1).d.departing; i++) w.run(16, () => {});
    const off = w.frames.findIndex((f, i) => i && w.frames[i - 1].d.pip && !f.d.pip), f = w.frames[off], at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect);
    assert.ok(off > 0 && f.d.departing && at.size >= 0.06 && Math.abs(at.sx) <= 0.9, `收的那一刻主角佔 ${at.size.toFixed(3)}：不是回到近處才收`);
    assert.equal(f.d.cuts, w.frames[off - 1].d.cuts, '收小視窗不是主畫面的切');
    const alphas = w.frames.filter(x => x.out?.pip).map(x => x.out.pipAlpha), ramp = alphas.filter(a => a > 0 && a < 1).length * 16;
    assert.ok(alphas[0] < 0.1 && alphas.at(-1) < 0.1 && ramp >= 600 && ramp <= 900, `淡入＋淡出共 ${ramp} ms`);
  }],
  ['子母畫面：離場中擊殺 → 小視窗放大再縮回，約 2 秒；主畫面照飛、一刀都沒有（使用者 12/22 選定：以前主畫面與小視窗對調＝兩刀，生硬）', mod => {
    const w = melee(mod, 60000), spans = []; let run = null; // 60 秒內第一段離場是甲（一鏡到底）：這段期間主畫面不准有任何切
    for (const f of w.frames) { if (f.out?.pipBig > 0) { if (!run) spans.push(run = []); run.push(f); } else run = null; }
    assert.equal(spans.length, 1, `放大 ${spans.length} 次（一段離場一次）`);
    const list = spans[0], big = list.map(f => f.out.pipBig), peak = big.indexOf(Math.max(...big)), full = big.filter(b => b === 1).length * 16;
    near(list.length * 16, 2100, 40, '放大到縮回'); assert.ok(full >= 900 && full <= 1200, `放到最大的時間 ${full} ms`); near(list.findIndex(f => f.out.pipBig === 1) * 16, 450, 40, '放大用 0.45 秒');
    assert.ok(big.every((b, i) => !i || (i <= peak ? b >= big[i - 1] : b <= big[i - 1])) && Math.max(...big.map((b, i) => (i ? Math.abs(b - big[i - 1]) : 0))) <= 0.06, '放大縮小是連續的，不跳');
    assert.equal(list.at(-1).d.cuts, w.frames[w.frames.indexOf(list[0]) - 1].d.cuts, '主畫面一刀都沒有'); assert.ok(list.every(f => f.d.departing && f.out.pip && heroSize(f.out.pip, f.hero) > 0.12), '空拍照飛、小視窗裡是主角');
    for (const [asp, corner] of [[0.46, r => [r[0] + r[2], r[1]]], [2.16, r => [r[0] + r[2], r[1] + r[3]]]]) { const a = mod.pipRect(asp), b = mod.pipRect(asp, 1), h = mod.pipRect(asp, 0.5);
      assert.ok(b[2] * b[3] >= 0.29 && b[2] * b[3] <= 0.34, `放大到畫面的 ${(100 * b[2] * b[3]).toFixed(0)}%（約三分之一）`); near(b[2] / b[3], a[2] / a[3], 1e-9, '寬高比不變'); corner(b).forEach((v, i) => near(v, corner(a)[i], 1e-9, '靠外側的角不動')); assert.ok(h[2] > a[2] && h[2] < b[2] && b.every(v => v >= 0) && b[0] + b[2] <= 1 && b[1] + b[3] <= 1); }
  }],
  ['出事回主機：低血同一幀硬切回 A 的高位版、收掉子畫面、離場結束，而且不佔配額；解除後 3 秒才恢復排鏡', mod => {
    const w = world(mod, { smooth: true }); w.director.set(true, w.tick); const script = hunt(w, { smooth: true }); // 用走的：出事期間看不到主角會換一個高位鏡（camera-polish），瞬移的主角每換一隻就看不到
    w.run(13000, script); for (let i = 0; i < 3000 && !(w.frames.at(-1).d.departing && w.frames.at(-1).d.pip); i++) w.run(16, script);
    assert.ok(w.frames.at(-1).d.departing && w.frames.at(-1).d.pip, '前提：離場中、子畫面開著');
    const before = w.frames.at(-1).d; w.hp = 0.2; w.run(16, script);
    const f = w.frames.at(-1);
    assert.deepEqual([f.d.departing, f.d.shot, f.out.pip, f.out.cut, f.d.forced - before.forced], [false, 'N4-high', null, true, 1]);
    w.run(8000, script); assert.equal(w.frames.at(-1).d.shot, 'N4-high', '出事期間不換鏡');
    w.hp = 1; w.run(2900, script); assert.equal(w.frames.at(-1).d.shot, 'N4-high', '解除後 3 秒內不換');
    w.run(6000, script); assert.notEqual(w.frames.at(-1).d.shot, 'N4-high');
  }],
  ['被圍（3 隻在打主角）也回主機', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w); w.run(5000, script);
    for (const id of [901, 902, 903]) { w.mob(id, 201, 201); w.hit(id, 1); }
    w.run(32, script); assert.equal(w.frames.at(-1).d.shot, 'N4-high');
  }],
  ['POV（獵物的眼睛）：每次 ≤ 2.4 秒、兩次至少隔 50 秒、離上一刀至少 12 秒（camera-polish：只能切進去）、鏡頭就是那隻怪（牠自己隱藏）、主角在鏡頭前（不准空景）、結束從牠的眼睛一路退開', mod => {
    const w = world(mod, { smooth: true, upshot: false }), runs = []; let from = null; w.pip = false; w.director.set(true, w.tick); w.run(900000, hunt(w, { killMs: 9000, smooth: true })); // 用走的（見高位鏡那條）；仰角環繞與離場都關：驗 POV 自己的間隔（開著的話時段被分走，自然就隔超過 50 秒，「不隔 50 秒」變異會存活；關著時沒有這條最短 25 秒）
    for (const f of w.frames) { if (f.d.shot === 'N6' && from === null) from = f; if (f.d.shot !== 'N6' && from !== null) { runs.push({ from: from.at, ms: f.at - from.at, next: f.d.shot, first: from }); from = null; } }
    assert.ok(runs.length >= 4, `15 分鐘內 POV 只出現 ${runs.length} 次`);
    for (const r of runs) {
      assert.ok(r.ms <= SPEC.povMs + 20, `POV ${r.ms} ms > 2400`); const was = w.frames.findLast(f => f.at < r.from && f.out?.cut)?.at ?? -1e9; assert.ok(r.from - was >= 12000, `離上一刀 ${((r.from - was) / 1000).toFixed(1)} 秒就切進怪物視角`);
      const v = r.first.out.main, h = r.first.hero;
      assert.ok(Math.hypot(v.eye[0] - h[0], v.eye[1] - h[1]) <= 6.5, '主角在 6 格內');
      assert.equal(r.first.optics.fov, 50); assert.equal(r.first.optics.dof.mode, 0, 'POV 全清楚（FOCUS #8）');
    }
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i].from - runs[i - 1].from >= SPEC.povGapMs, `兩次 POV 只隔 ${(runs[i].from - runs[i - 1].from) / 1000} 秒`);
    assert.ok(runs.filter(r => r.next === 'G:N6c').length >= runs.length / 2, `怪物視角之後滑出去的只有 ${runs.map(r => r.next)}`);
    { const a = world(mod, { smooth: true, upshot: false }); a.director.set(true, a.tick); a.run(600000, hunt(a, { killMs: 9000, smooth: true, gap: 8 })); assert.equal(a.frames.at(-1).d.shots.N6 ?? 0, 0, '站八格外打的（弓手）：從那麼遠的怪眼睛看，主角小到像空景，不進'); }
    // 2.4 秒是硬上限：滑不出去（騎乘打大隻的怪）、主角又一直出手（照理剛出手不切）也準時離開
    const v = world(mod, { smooth: true, upshot: false, body: j => (j === 'hero' ? [1.25, 3.4] : [1.16, 3.27]) }), step = hunt(v, { killMs: 9000, smooth: true }); let hit = 0, long = 0, most = 0; v.pip = false; v.director.set(true, v.tick);
    v.run(300000, t => { step(t); const d = v.director.diagnostics(t); if (d.shot !== 'N6') { long = 0; return; } if (t >= hit) { hit = t + 100; v.hit(1, d.foe); } most = Math.max(most, long += 16); });
    assert.ok(most > 2000, `前提：怪物視角最長 ${most} 毫秒`); assert.ok(most <= SPEC.povMs + 20, `主角一直出手時，怪物視角待了 ${most} 毫秒`);
    const end = w.frames.at(-1).d; assert.ok([...w.hidden].every(([id, v]) => v === false || (end.shot === 'N6' && id === end.foe)) && w.hidden.size > 0, 'POV 結束把那隻怪放回來'); // 模擬剛好停在 POV 裡時，正被隱藏的那隻不算
    const far = world(mod); far.director.set(true, far.tick); let id = 60; far.mob(id, 207.5, 200); // 遠程：目標在 7.5 格外，9.6 秒一隻
    far.run(300000, tick => { if (tick % 640 === 8) far.hit(1, id); if (tick % 9600 === 8) { far.kill(id); far.mob(++id, 207.5, 200); } });
    assert.ok(far.frames.at(-1).d.kills >= 25, '前提：遠程也在殺');
    assert.equal(far.frames.at(-1).d.shots.N6 ?? 0, 0, '主角不在怪的眼前（7.5 格外）：不進牠的眼睛');
  }],
  ['對焦（FOCUS-RULES）：每一鏡明寫 dir；旁觀是近焦推焦一次、其餘全清楚（camera-polish 3：越肩與反打改成兩個人都整個入鏡＝表上 #6 雙人鏡，不再把主角的肩或怪的背影糊掉當框）', mod => {
    const w = melee(mod, 480000), seen = new Set(), EXPECT = { N7: ['near', 2] };
    let prev = null;
    for (const f of w.frames) {
      if (!f.out) continue;
      const d = f.optics.dof, id = f.d.departing ? 'X' : f.d.shot;
      if (id.startsWith('G:')) { assert.ok(!d.mode || (d.strength > 0 && d.strength <= 0.9), `${id}: 滑的時候景深只有淡出與帶進來`); prev = f; continue; }
      assert.ok(d.dir === 'far' || d.dir === 'near', `${id}: dir 沒寫（${d.dir}）`);
      if (EXPECT[id] && d.mode) { assert.deepEqual([d.dir, d.mode], EXPECT[id], id); assert.ok(d.strength >= 0.6 && d.strength <= 0.9 && d.range > 0, `${id}: 40° 鏡片的強度照 R14（0.6～0.9）`); seen.add(id); }
      else if (!EXPECT[id]) assert.equal(d.mode, 0, `${id}: 表上是全清楚`);
      if (id === 'N7' && prev?.d.shot === 'N7' && !f.out.cut) assert.ok(d.rack >= prev.optics.dof.rack, '推焦只往一個方向、推過去就留著（R5）');
      prev = f;
    }
    assert.deepEqual([...seen], ['N7']); assert.ok(w.frames.some(f => f.d.shot === 'N1') && w.frames.some(f => f.d.shot === 'N3'), '前提：越肩、反打都播過');
    assert.ok(w.frames.some(f => f.d.shot === 'N7' && f.optics.dof.rack === 1) && w.frames.some(f => f.d.shot === 'N7' && f.optics.dof.rack === 0), '旁觀鏡有推焦的起點與終點');
  }],
  ['六台都播過；獵人、獵物、土地三條線；N 系列每一種鏡型都出現', mod => {
    const w = melee(mod, 600000, { killMs: 9000, smooth: true }), d = w.frames.at(-1).d;
    for (const rig of 'ABCDEF') assert.ok(d.rigs[rig] > 0, `${rig} 機沒播過：${JSON.stringify(d.rigs)}`);
    for (const id of ['N1', 'N2a', 'N2b', 'N3', 'N4', 'N5b', 'N6', 'N6c', 'N7']) assert.ok(d.shots[id] > 0, `${id} 沒出現：${JSON.stringify(d.shots)}`);
    const near = w.frames.filter(f => /N7$/.test(f.d.shot ?? '')).length / w.frames.length; assert.ok(near >= 0.15, `旁觀只佔 ${(100 * near).toFixed(1)}%`); // 看整段（實量 22～24%）：最後 120 秒那個視窗本來就會跳到 12～35%
  }],
  ['最短鏡頭：兩次切之間至少 0.8 秒（子拍），九成以上的鏡頭 ≥ 2 秒', mod => {
    const w = melee(mod, 300000, { smooth: true }), list = shotsOf(w.frames).filter(s => s.shot && !s.shot.startsWith('X')), gaps = list.slice(1).map((s, i) => s.at - list[i].at);
    assert.ok(Math.min(...gaps) >= 780, `最短的鏡頭只有 ${Math.min(...gaps)} ms`);
    assert.ok(gaps.filter(ms => ms >= 2000).length / gaps.length >= 0.9, `≥ 2 秒的只佔 ${(gaps.filter(ms => ms >= 2000).length / gaps.length).toFixed(2)}`);
  }],
  ['出手瞬間不切：配額內的切不落在主角出手後的 150 ms 內（擊殺那一拍、POV 的 2.4 秒硬上限是規格列的切點，不算）', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w), swings = [], kills = [], event = w.director.event;
    w.director.event = (e, t) => { if (e.e === 'act' && e.s === 1) swings.push(t); if (e.e === 'out') kills.push(t); return event(e, t); };
    w.run(900000, script); // 12/22 少切多滑：切變少，拉長到 15 分鐘才有足夠的切可驗
    const at = rationedCuts(w.frames), bad = at.filter(t => { const s = swings.filter(x => x < t).at(-1) ?? -1e9, f = w.frames.find(x => x.at === t), prev = w.frames[w.frames.indexOf(f) - 1]; return t - s < 150 && prev.d.shot !== 'N6' && !kills.some(k => t >= k && t - k <= 216); });
    assert.ok(at.length > 30 && swings.length > 200);
    assert.deepEqual(bad, [], '切在出手後 150 ms 內');
  }],
  ['開關：關著不寫；手指碰畫面放手 3 秒；瞬移是世界的切（不佔配額）；連續瞬移不離場', mod => {
    const w = world(mod); assert.equal(w.director.frame(w.tick), null, '沒開：不寫');
    w.director.set(true, w.tick); const script = hunt(w); w.run(5000, script);
    w.director.hold(w.tick); w.run(2900, script);
    assert.ok(w.frames.slice(-180).every(f => f.out === null), '手指放開後 3 秒內導演不寫');
    w.run(200, script); assert.ok(w.frames.at(-1).out, '3 秒後接手');
    const d0 = w.frames.at(-1).d; w.director.map(w.tick, true); w.run(16, script);
    const d1 = w.frames.at(-1).d; assert.deepEqual([d1.cuts - d0.cuts, d1.forced - d0.forced, w.frames.at(-1).out.cut], [1, 1, true], '瞬移：一次世界的切');
    w.director.set(false, w.tick); assert.equal(w.director.frame(w.tick + 16), null);
    const w3 = world(mod); w3.director.set(true, w3.tick); const s3 = hunt(w3);
    let hops = 0; w3.run(120000, tick => { s3(tick); if (tick - 1000 >= hops * 3008) { hops++; w3.director.map(tick, true); } });
    assert.ok(hops >= 39);
    assert.equal(w3.frames.at(-1).d.departures, 0, '蒼蠅翅膀連跳時不開離場章（§4.6）');
  }],
  ['降級：子畫面畫不動、減少動態、室內 → 不離場；減少動態沒有 POV、弧不轉', mod => {
    for (const key of ['pip', 'reduced', 'indoor']) { const w = world(mod); w[key] = key !== 'pip'; w.director.set(true, w.tick); w.run(120000, hunt(w, { killMs: 9000 })); assert.equal(w.frames.at(-1).d.departures, 0, key);
      if (key === 'reduced') assert.equal(w.frames.at(-1).d.shots.N6 ?? 0, 0); }
    const s = world(mod); s.reduced = true; s.director.set(true, s.tick); s.run(4000); const arc = s.frames.filter(f => f.d.shot === 'N2b'); assert.ok(arc.length > 200, `前提：一打開、還沒有怪，先是巡迴弧（${arc.length} 幀）`); near(arc[0].out.main.eye[0], arc.at(-1).out.main.eye[0], 0.01, '減少動態：弧不轉');
  }],
  ['看得見才算入框：地物擋住鏡頭與主體（原廠遮擋查詢）→ 換到別台，被擋的那台 6 秒內不回去', mod => {
    const w = world(mod); let hid = false;
    w.director = mod.createHuntDirector({ hero: () => w.hero, entity: id => w.mobs.get(id) ?? null, selfId: () => 1, mobs: () => [...w.mobs].map(([id, m]) => ({ id, position: m.position })), blocked: () => hid });
    w.director.set(true, w.tick); const script = hunt(w, { killMs: 30000 }); w.run(4000, script);
    const rig = w.frames.at(-1).d.rig, from = w.tick; hid = true; w.run(1500, script); hid = false;
    const moved = w.frames.find(f => f.at > from && f.d.rig !== rig);
    assert.ok(moved && moved.at - from <= 1300, `被擋 ${moved ? moved.at - from : '∞'} ms 才換機`);
    w.run(5000, script);
    assert.ok(w.frames.filter(f => f.at > moved.at && f.at < from + 5900).every(f => f.d.rig !== rig), '被擋的那台 6 秒內不回去');
    // 第 2 包：弧變長、變多之後，這 6 秒內導演自然不太會排回那台；改看排鏡時真的有因為「剛被擋過」否決它（否則上一行只是碰巧過）
    assert.ok(Object.entries(w.frames.at(-1).d.rejected).some(([k, n]) => k.endsWith(':sour') && n > 0), '被擋的那台沒有被冷卻（排鏡沒有因剛被擋過而否決）');
    hid = true; w.run(4000, script); hid = false; // 一直被擋：也不准連切（子拍 0.8 秒）
    const marks = shotsOf(w.frames.filter(f => f.at > w.tick - 4000)).slice(1).map(x => x.at); // 第一筆是視窗的開頭，不是換鏡 for (let i = 1; i < marks.length; i++) assert.ok(marks[i] - marks[i - 1] >= 780, `被擋時 ${marks[i] - marks[i - 1]} ms 就再切`);
  }],
  ['機位驗證：樹林裡（周圍都是不可走格）低機位排不進去——沒有一台非 POV 的低機位站在不可走格上', mod => {
    const walkable = (x, y) => Math.hypot(x - 200, y - 200) < 2.5 || (x + y) % 7 === 0;
    const w = world(mod, { walkable }); w.pip = false; w.director.set(true, w.tick); w.run(60000, hunt(w, { killMs: 6000 })); // 不離場：只看 N 系列的機位
    let low = 0, checked = 0;
    for (const f of w.frames) { if (!f.out || f.d.departing || f.d.shot === 'N6') continue; checked++; const e = f.out.main.eye; if (e[2] < 6) { low++; assert.ok(walkable(Math.round(e[0]), Math.round(e[1])), `${f.d.shot} 的鏡頭站在不可走格 (${e[0].toFixed(1)}, ${e[1].toFixed(1)})`); } }
    assert.ok(checked > 2000 && low < checked, '有升高成高位鏡的時候');
    const rocks = (x, y) => !(((x % 5) + 5) % 5 === 2 && ((y % 5) + 5) % 5 === 2), r = world(mod, { walkable: rocks }); r.pip = false; r.director.set(true, r.tick); r.run(240000, hunt(r, { killMs: 6000 })); // 每 5 格一顆石頭：視線多半沒被擋，但機位不准貼著石頭
    let prev = null, starts = 0;
    for (const f of r.frames) { if (f.out && !f.d.departing && f.d.shot !== 'N6' && !f.d.shot.startsWith('G:') && (f.out.cut || f.d.shot !== prev?.d.shot) && f.out.main.eye[2] < 6) { starts++; const e = f.out.main.eye; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) assert.ok(rocks(Math.round(e[0]) + dx, Math.round(e[1]) + dy), `${f.d.shot} 開鏡的機位貼著不可走格 (${e[0].toFixed(1)}, ${e[1].toFixed(1)})`); } prev = f; }
    assert.ok(starts >= 15, `低機位只開了 ${starts} 鏡`);
  }],
  ['舞台的純計算：相機換算、子畫面版位、量幀器、投影', mod => {
    const c = mod.legacyCamera({ eye: [10, 0, 5], aim: [10, 10, 5] }); near(c.pitch, 180, 1e-9, '平視是 180'); near(c.yaw, 0, 1e-9, '朝 +y 是 0'); near(c.zoom, 20, 1e-9, 'zoom＝距離×2');
    const down = mod.legacyCamera({ eye: [0, 0, 10], aim: [0, 17.3205, 0] }, 4); near(down.pitch, 210, 1e-3, '俯 30° 是 210'); near(down.zoom, 44, 1e-3, '加上 altitudeFrom');
    near(mod.legacyCamera({ eye: [0, 0, 0], aim: [5, 5, 0] }).yaw, -45, 1e-9, '轉角同 Legacy（朝 +x 是負的）');
    assert.deepEqual(mod.pipRect(0.46), [0.57, 0.065, 0.4, 0.28]); assert.deepEqual(mod.pipRect(2.16), [0.745, 0.53, 0.24, 0.44]);
    // 量幀器（使用者 12/22：不准因為幀率低就關掉）：子畫面不看它、每幀更新；它只決定漫畫分格最多幾格（1＝5 格、2＝3 格，不再有「不出」那一級）、一幀畫幾個小格
    const p = mod.createPipPacer(); let t = 1000; const feed = (ms, n) => { for (let i = 0; i < n; i++) { t += ms; p.sample(ms, t); } };
    assert.deepEqual([p.level(), p.cells(1), p.cells(4)], [1, 1, 1], '順的時候一幀畫一格');
    feed(33, 200); assert.equal(p.level(), 2, '30 fps：最多 3 格'); assert.deepEqual([p.cells(1), p.cells(2)], [1, 1]);
    feed(50, 200); assert.equal(p.level(), 2, '20 fps 一直慢也不關'); assert.deepEqual([p.cells(1), p.cells(2)], [1, 2], '兩個小格、20 fps：一幀畫兩格，每格仍有每秒 20 次');
    for (const [ms, n] of [[16.7, 4], [33, 2], [40, 2], [60, 2]]) { const q = mod.createPipPacer(); let at = 1; for (let i = 0; i < 300; i++) { at += ms; q.sample(ms, at); } assert.ok((1000 / ms) * q.cells(n) / n >= 14, `${ms} ms、${n} 個小格：每格每秒 ${((1000 / ms) * q.cells(n) / n).toFixed(1)} 次`); }
    feed(16, 400); assert.equal(p.level(), 1, '順了就回來'); for (let i = 0; i < 10; i++) { feed(16, 20); feed(400, 1); } assert.equal(p.level(), 1, '偶發一幀 400 ms 不算（看中位數）');
    const m = mod.eyeProjection((fov, aspect, n, f, out) => { out[0] = 1 / aspect; out[5] = 1; out[8] = 0; out[9] = 0; return out; }, [], 30, { width: 400, height: 800, cx: 100, cy: 200, scaleH: 400 });
    assert.deepEqual([m[0], m[5], m[8], m[9]], [1, 0.5, 0.5, -0.5], '投影：中心移到 (cx, cy)、比 scaleH 高的面板照比例');
  }],
];
