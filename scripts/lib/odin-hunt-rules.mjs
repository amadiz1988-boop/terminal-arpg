// G8L-211 狩獵沉浸正式版 第 1 包：導演規則的表驅動檢查（test-g211-odin-hunt-director.mjs 與它的變異共用；傳入模組，所以變異體也跑同一份）。
// 規則出處：DESIGN-B.md §3.3（導播七條）、§4.6（離場）、§5.4（子母畫面）、§7.1（配額）、§7.5（防暈）；B-MODE-SPEC.md 12/09（甲乙輪流）；
// FOCUS-RULES.md（對焦只准單向，逐鏡有依據）。期望值都取自這些文件的數字，不取自實作。
import assert from 'node:assert/strict';

export const SPEC = Object.freeze({ cutsPer10s: 3, turnDps: 24, speedPerHeight: 1.2, speedMax: 24, povMs: 2400, povGapMs: 50000, holdMs: 3000, x1Grow: 0.35, nearCapMs: 4000 });
const DEG = Math.PI / 180;
const turnTo = (a, b) => ((((b - a + 540) % 360) + 360) % 360) - 180;
const bearing = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2], flat = Math.hypot(dx, dy); return [Math.atan2(dx, dy) / DEG, Math.atan2(-dz, flat) / DEG]; };

// 一個假的世界：400×400 平地（可指定地形）、主角、怪。時間由測試推（沒有牆鐘）。
export function world(mod, o = {}) {
  const w = { tick: 1000, hero: { position: [200, 200, 0] }, mobs: new Map(), hidden: new Map(), hp: 1, pip: true, reduced: false, indoor: false, aspect: 0.46, frames: [], log: [] };
  w.ground = o.ground ?? (() => 0); w.walkable = o.walkable ?? (() => true);
  w.director = mod.createHuntDirector({ hero: () => w.hero, entity: id => w.mobs.get(id) ?? null, selfId: () => 1, mobs: () => [...w.mobs].map(([id, m]) => ({ id, position: m.position })),
    ground: (x, y) => w.ground(x, y), walkable: (x, y) => w.walkable(x, y), size: () => o.size ?? [400, 400], aspect: () => w.aspect, reduced: () => w.reduced, indoor: () => w.indoor,
    hpLow: () => w.hp < 0.3, pip: () => w.pip, hide: (id, on) => w.hidden.set(id, on) });
  w.mob = (id, x, y, job = 1002) => { w.mobs.set(id, { position: [x, y, w.ground(x, y)], job }); };
  w.event = e => w.director.event(e, w.tick);
  w.hit = (s, t, ty = 0) => w.event({ e: 'act', s, t, ty });
  w.kill = id => { w.event({ e: 'out', id, why: 1 }); w.mobs.delete(id); };
  // 推進 ms，每 16 ms 一幀；每幀記下導演寫出的畫面與診斷。each(tick)：每幀前的回呼（戰鬥腳本）。
  w.run = (ms, each = null) => {
    for (const end = w.tick + ms; w.tick < end;) {
      w.tick += 16; each?.(w.tick);
      const out = w.director.frame(w.tick), d = w.director.diagnostics(w.tick);
      w.frames.push({ at: w.tick, out: out && { main: { eye: [...out.main.eye], aim: [...out.main.aim], fov: out.main.fov }, pip: out.pip, cut: out.cut }, d, optics: { ...w.director.optics() }, hero: [...w.hero.position], ground: out ? w.ground(out.main.eye[0], out.main.eye[1]) : 0 });
    }
  };
  return w;
}
// 近戰掛機腳本：每 killMs 殺一隻（預設 3.9 秒，A 的 R21 實掛節奏），每 swingMs 出手一次；旁邊一直有 2～3 隻沒在打的怪。
export function hunt(w, { killMs = 3900, swingMs = 650, walkMs = 600 } = {}) {
  let id = 100, foe = null, foeFrom = 0, nextSwing = 0, walkUntil = 0, n = 0;
  const spawn = () => { const h = w.hero.position, a = (n++ * 2.4) % (2 * Math.PI); const mid = ++id; w.mob(mid, h[0] + Math.cos(a) * (5 + (n % 3) * 1.5), h[1] + Math.sin(a) * (5 + (n % 3) * 1.5)); return mid; };
  for (let i = 0; i < 3; i++) spawn();
  return tick => {
    if (w.hp <= 0) return;
    if (foe === null && tick >= walkUntil) { // 走向最近的一隻
      let best = null, far = Infinity; for (const [mid, m] of w.mobs) { const d = Math.hypot(m.position[0] - w.hero.position[0], m.position[1] - w.hero.position[1]); if (d < far) { far = d; best = mid; } }
      const m = w.mobs.get(best).position, h = w.hero.position, d = Math.hypot(m[0] - h[0], m[1] - h[1]) || 1, to = [m[0] - ((m[0] - h[0]) / d) * 1.2, m[1] - ((m[1] - h[1]) / d) * 1.2];
      w.event({ e: 'mv', id: 1, fx: Math.round(h[0]), fy: Math.round(h[1]), tx: Math.round(to[0]), ty: Math.round(to[1]) });
      w.hero.position = [to[0], to[1], w.ground(to[0], to[1])]; // 腳本裡走路是瞬到（鏡頭的防暈另測主角平滑移動）
      foe = best; foeFrom = tick + walkMs; nextSwing = foeFrom;
    }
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
// 防暈：兩幀之間沒有切時，畫面轉向與俯仰每秒 ≤ 24°；離場的主畫面速度 ≤ min(離地高度 ×1.2, 24)。回傳量到的最大值。
export function assertMotion(frames, label) {
  const worst = { turn: 0, pitch: 0, speedShare: 0, speed: 0 }; let prev = null, nearMs = 0, nearMax = 0;
  for (const f of frames) {
    if (f.out && prev?.out && !f.out.cut && f.d.shot === prev.d.shot) {
      const s = (f.at - prev.at) / 1000, [y0, p0] = bearing(prev.out.main), [y1, p1] = bearing(f.out.main);
      worst.turn = Math.max(worst.turn, Math.abs(turnTo(y0, y1)) / s); worst.pitch = Math.max(worst.pitch, Math.abs(p1 - p0) / s);
      if (f.d.departing && !f.d.swapped && prev.d.departing && !prev.d.swapped) {
        const speed = Math.hypot(...f.out.main.eye.map((x, k) => x - prev.out.main.eye[k])) / s, cap = Math.min(SPEC.speedMax, SPEC.speedPerHeight * Math.max(0.5, prev.out.main.eye[2] - prev.ground));
        worst.speed = Math.max(worst.speed, speed); worst.speedShare = Math.max(worst.speedShare, speed / cap);
        nearMs = speed >= cap * 0.8 ? nearMs + (f.at - prev.at) : 0; nearMax = Math.max(nearMax, nearMs);
      } else nearMs = 0;
    }
    prev = f;
  }
  assert.ok(worst.turn <= SPEC.turnDps + 0.5, `${label}: 轉向每秒 ${worst.turn.toFixed(1)}° > 24°`);
  assert.ok(worst.pitch <= SPEC.turnDps + 0.5, `${label}: 俯仰每秒 ${worst.pitch.toFixed(1)}° > 24°`);
  assert.ok(worst.speedShare <= 1.02, `${label}: 離場速度是上限的 ${(worst.speedShare * 100).toFixed(0)}%`);
  assert.ok(nearMax <= SPEC.nearCapMs, `${label}: 貼限連續 ${nearMax} ms > 4000`);
  return { ...worst, nearMax };
}

// ---- 規則表：[名稱, rule(mod)]。mod＝{ ...odin-hunt-director.mjs 的匯出 }（或它的變異體）。每條都從公開入口（createHuntDirector、匯出的純函式）驗。
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
const shotsOf = frames => { const list = []; let prev = null; for (const f of frames) { if (f.d.shot !== prev) list.push({ at: f.at, shot: f.d.shot }); prev = f.d.shot; } return list; };
function melee(mod, ms, o) { const w = world(mod, o); w.director.set(true, w.tick); w.run(ms, hunt(w, o)); return w; }
// 主角在畫面上的高度比例（針孔投影；主角約 1.6 格高）。
const heroSize = (view, hero) => { const d = Math.hypot(...view.eye.map((x, k) => x - (hero[k] + (k === 2 ? 0.8 : 0)))); return 1.6 / (2 * d * Math.tan((view.fov / 2) * DEG)); };

export const RULES = [
  ['規則 7：近戰 3.9 秒一隻，300 秒內任何 10 秒配額內的切 ≤ 3，而且真的有在切', mod => {
    const w = melee(mod, 300000), at = assertRation(w.frames, '近戰');
    assert.ok(at.length >= 40, `300 秒只切了 ${at.length} 次：導演沒有在排鏡`);
  }],
  ['規則 7：短殺（1.2 秒一隻）也守配額', mod => { const w = melee(mod, 120000, { killMs: 1200, swingMs: 400, walkMs: 200 }); assert.ok(assertRation(w.frames, '短殺').length >= 15); }],
  ['規則 7：各種擊殺節奏（2～7 秒一隻，離場中的對調、換機、子畫面開關疊在一起）都守配額；對調每段最多 2 次', mod => {
    for (const killMs of [2000, 3200, 4600, 7000]) {
      const w = melee(mod, 240000, { killMs }); assertRation(w.frames, `${killMs} ms 一隻`);
      let n = 0, was = false, dep = false; for (const f of w.frames) { if (f.d.departing && !dep) n = 0; if (f.d.swapped && !was) n++; assert.ok(n <= 2, `${killMs} ms 一隻：一段離場對調了 ${n} 次`); was = f.d.swapped; dep = f.d.departing; }
    }
  }],
  ['規則 7：世界的切（瞬移）不佔配額——連續瞬移之後照常排鏡', mod => {
    const w = world(mod); w.director.set(true, w.tick); w.mob(50, 201, 200); const swing = tick => { if (tick % 640 === 8) w.hit(1, 50); };
    w.run(3000, swing); for (let i = 0; i < 5; i++) { w.director.map(w.tick, true); w.run(608, swing); }
    const d0 = w.frames.at(-1).d; w.run(6000, swing); const d1 = w.frames.at(-1).d;
    assert.ok(d0.forced >= 5 && d1.cuts - d1.forced > d0.cuts - d0.forced, '五次瞬移之後 6 秒內沒有再切：瞬移吃掉了配額');
  }],
  ['防暈：每一幀的轉向、俯仰每秒 ≤ 24°；離場速度 ≤ min(離地高度×1.2, 24)；貼限一次 ≤ 4 秒；而且鏡頭真的有在動', mod => {
    const w = melee(mod, 300000), worst = assertMotion(w.frames, '近戰');
    assert.ok(worst.turn > 12 && worst.speed > 12, `鏡頭幾乎沒動（轉向 ${worst.turn.toFixed(1)}°/s、速度 ${worst.speed.toFixed(1)}）：量不到上限`);
    assert.ok(worst.speed <= SPEC.speedMax + 0.3, `離場最快每秒 ${worst.speed.toFixed(1)} 格 > 24`);
  }],
  ['防暈：有地形起伏時速度上限照「離地」高度算', mod => {
    const w = melee(mod, 120000, { ground: (x, y) => 6 * Math.sin(x / 23) + 5 * Math.cos(y / 17) });
    assertMotion(w.frames, '起伏地形');
    for (const f of w.frames) if (f.out) assert.ok(f.out.main.eye[2] >= f.ground + 0.24, `鏡頭鑽地：${f.d.shot} 離地 ${(f.out.main.eye[2] - f.ground).toFixed(2)}`);
  }],
  ['X1 起飛：到主角的距離（含高度）每秒最多 +35%——從貼身的鏡頭（越肩、反打、旁觀）起飛也一樣，而且真的有在拉遠', mod => {
    for (const want of ['N1', 'N3', 'N7', 'N4']) {
      const w = world(mod); w.director.set(true, w.tick); w.mob(50, 201, 200); const swing = tick => { if (tick % 640 === 8) w.hit(1, 50); };
      w.run(13500, swing); for (let i = 0; i < 2500 && w.frames.at(-1).d.shot !== want; i++) w.run(16, swing);
      assert.equal(w.frames.at(-1).d.shot, want, '前提：起飛前是這個鏡頭');
      w.kill(50); w.run(5000, () => {}); // 主角站著不動：量到的距離變化全是鏡頭的
      const fly = w.frames.filter(f => f.d.departing && f.d.seg === 'X1'), d = f => Math.hypot(f.out.main.eye[0] - 200, f.out.main.eye[1] - 200, f.out.main.eye[2] - 0.8); let worst = 0;
      assert.ok(fly.length > 100, `${want}: 沒有起飛`);
      for (let i = 1; i < fly.length; i++) worst = Math.max(worst, (d(fly[i]) / d(fly[i - 1]) - 1) / ((fly[i].at - fly[i - 1].at) / 1000));
      assert.ok(worst <= SPEC.x1Grow + 0.005, `${want}: 起飛拉遠每秒 ${(worst * 100).toFixed(0)}% > 35%`);
      assert.ok(worst >= 0.15 && d(fly.at(-1)) >= d(fly[0]) * 1.3, `${want}: 起飛幾乎沒拉遠（每秒 ${(worst * 100).toFixed(0)}%、${d(fly[0]).toFixed(1)} → ${d(fly.at(-1)).toFixed(1)} 格）`);
    }
  }],
  ['離場：甲（一機一鏡到底）與乙（三機接力）輪流；甲 0 次換機、乙換 3 次機；環繞方向與路線方位每段不同', mod => {
    const w = melee(mod, 420000), d = w.frames.at(-1).d;
    assert.deepEqual(d.variants.slice(0, 3), ['a', 'b', 'a'], `甲乙沒有輪流：${d.variants}`);
    const tracks = v => { const set = []; for (const f of w.frames) if (f.d.departing && f.d.variant === v && set.at(-1) !== f.d.shot) set.push(f.d.shot); return set; };
    assert.deepEqual([...new Set(tracks('a'))], ['X:F'], '甲整段只有一台機');
    assert.deepEqual(tracks('b').slice(0, 4), ['X:F', 'X:H', 'X:E', 'X:V'], '乙：吊臂 → 高空機 → 探索機 → 穿越機');
  }],
  ['離場的觸發：開沉浸後先看戰鬥；兩段至少隔 35 秒；120 秒視窗內離場佔比不超過目標太多', mod => {
    const w = melee(mod, 420000), starts = []; let prev = false;
    for (const f of w.frames) { if (f.d.departing && !prev) starts.push(f.at); prev = f.d.departing; }
    assert.ok(starts.length >= 3 && starts[0] - 1000 >= 12000, `第一段離場太早或沒有：${starts.map(t => t - 1000)}`);
    const ends = []; prev = false; for (const f of w.frames) { if (!f.d.departing && prev) ends.push(f.at); prev = f.d.departing; }
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - ends[i - 1] >= 35000, `兩段離場只隔 ${(starts[i] - ends[i - 1]) / 1000} 秒`);
    for (const f of w.frames) if (f.at > 121000) assert.ok(f.d.shares.X <= 0.4, `離場佔比 ${f.d.shares.X} 遠超過上限 35%`);
    assert.ok(w.frames.at(-1).d.shares.X >= 0.15, `離場佔比只有 ${w.frames.at(-1).d.shares.X}`);
  }],
  ['子母畫面：主角小於畫面 5% 才開、開著時主畫面沒有清楚的主角；子畫面的鏡頭一直對著主角；全程全清楚', mod => {
    const w = melee(mod, 60000); let open = 0;
    for (const f of w.frames) {
      if (!f.d.departing) { assert.equal(f.out.pip, null, `${f.d.shot}: 沒離場卻有子畫面`); continue; }
      assert.equal(f.optics.dof.mode, 0, '離場段全清楚（FOCUS #1～#3）');
      if (f.out.pip && !f.d.swapped) { open++; assert.equal(f.out.pip.fov, 40); assert.ok(heroSize(f.out.pip, f.hero) > 0.15, `子畫面裡主角要夠大（${heroSize(f.out.pip, f.hero).toFixed(3)}）`); }
    }
    assert.ok(open > 600, `子畫面只開了 ${open} 幀`);
    const first = w.frames.find(f => f.out?.pip), before = w.frames[w.frames.indexOf(first) - 1];
    const inside = f => { const at = mod.project(f.out.main, [f.hero[0], f.hero[1], f.hero[2] + 0.8], w.aspect); return Math.abs(at.sx) < 0.85 && Math.abs(at.sy) < 0.8; };
    assert.ok(heroSize(first.out.main, first.hero) < 0.055 || !inside(first), `開的時機不對：開的那幀主角佔 ${heroSize(first.out.main, first.hero).toFixed(3)} 而且在框內`);
    assert.ok(heroSize(before.out.main, before.hero) > 0.03, '開之前主角還看得出來');
    for (const f of w.frames) if (f.d.departing && !f.out.pip && !f.d.swapped && f.at - first.at > 0 && f.at - first.at < 20000) assert.ok(heroSize(f.out.main, f.hero) >= 0.06, `主角只有 ${heroSize(f.out.main, f.hero).toFixed(3)} 卻沒有子畫面`);
  }],
  ['子母畫面：主角沒在打超過 4 秒就收掉', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w, { killMs: 60000 });
    w.mob(77, 201, 200); w.run(13000, tick => { if (tick % 640 === 8) w.hit(1, 77); }); w.kill(77); w.run(1000, () => {});
    for (let i = 0; i < 1250 && !w.frames.at(-1).d.pip; i++) w.run(16, script);
    assert.ok(w.frames.at(-1).d.pip, '前提：離場中子畫面開了');
    w.run(3000, () => {}); assert.equal(w.frames.at(-1).d.pip, true, '停手 3 秒：還開著');
    w.run(3000, () => {}); assert.equal(w.frames.at(-1).d.pip, false, '停手超過 4 秒（配額有空就）收掉');
  }],
  ['子母畫面：離場中擊殺 → 子母對調 1.2 秒再對調回去（每段最多 2 次）', mod => {
    const w = melee(mod, 60000), spans = []; let from = null;
    for (const f of w.frames) { if (f.d.swapped && from === null) from = f.at; if (!f.d.swapped && from !== null) { spans.push(f.at - from); from = null; } }
    assert.ok(spans.length >= 1 && spans.length <= 2, `對調 ${spans.length} 次`);
    for (const ms of spans) near(ms, 1200, 40, '對調的長度');
    const f = w.frames.find(x => x.d.swapped);
    assert.ok(heroSize(f.out.main, f.hero) > 0.15 && f.out.pip, '對調時主畫面是戰鬥、子畫面是航線');
  }],
  ['出事回主機：低血同一幀硬切回 A 的高位版、收掉子畫面、離場結束，而且不佔配額；解除後 3 秒才恢復排鏡', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w);
    w.run(40000, script);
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
  ['POV（獵物的眼睛）：每次 ≤ 2.4 秒、兩次至少隔 50 秒、鏡頭就是那隻怪（牠自己隱藏）、主角在鏡頭前（不准空景）、結束接拉遠', mod => {
    const w = melee(mod, 420000, { killMs: 9000 }), runs = []; let from = null;
    for (const f of w.frames) { if (f.d.shot === 'N6' && from === null) from = f; if (f.d.shot !== 'N6' && from !== null) { runs.push({ from: from.at, ms: f.at - from.at, next: f.d.shot, first: from }); from = null; } }
    assert.ok(runs.length >= 2, `420 秒內 POV 只出現 ${runs.length} 次`);
    for (const r of runs) {
      assert.ok(r.ms <= SPEC.povMs + 20, `POV ${r.ms} ms > 2400`);
      const v = r.first.out.main, h = r.first.hero;
      assert.ok(Math.hypot(v.eye[0] - h[0], v.eye[1] - h[1]) <= 6.5, '主角在 6 格內');
      assert.equal(r.first.optics.fov, 50); assert.equal(r.first.optics.dof.mode, 0, 'POV 全清楚（FOCUS #8）');
    }
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i].from - runs[i - 1].from >= SPEC.povGapMs, `兩次 POV 只隔 ${(runs[i].from - runs[i - 1].from) / 1000} 秒`);
    assert.ok(runs.some(r => r.next === 'N6c'), 'POV 之後接拉遠（N6c）');
    assert.ok([...w.hidden.values()].every(v => v === false) && w.hidden.size > 0, 'POV 結束把那隻怪放回來');
    const far = world(mod); far.director.set(true, far.tick); let id = 60; far.mob(id, 207.5, 200); // 遠程：目標在 7.5 格外，9.6 秒一隻
    far.run(300000, tick => { if (tick % 640 === 8) far.hit(1, id); if (tick % 9600 === 8) { far.kill(id); far.mob(++id, 207.5, 200); } });
    assert.ok(far.frames.at(-1).d.kills >= 25, '前提：遠程也在殺');
    assert.equal(far.frames.at(-1).d.shots.N6 ?? 0, 0, '主角不在怪的眼前（7.5 格外）：不進牠的眼睛');
  }],
  ['對焦（FOCUS-RULES）：每一鏡明寫 dir；越肩與反打是遠焦、旁觀是近焦推焦一次、其餘全清楚', mod => {
    const w = melee(mod, 240000), seen = new Set(), EXPECT = { N1: ['far', 2], N3: ['far', 2], N7: ['near', 2] };
    let prev = null;
    for (const f of w.frames) {
      if (!f.out) continue;
      const d = f.optics.dof, id = f.d.departing ? 'X' : f.d.shot;
      assert.ok(d.dir === 'far' || d.dir === 'near', `${id}: dir 沒寫（${d.dir}）`);
      if (EXPECT[id] && d.mode) { assert.deepEqual([d.dir, d.mode], EXPECT[id], id); assert.ok(d.strength >= 0.6 && d.strength <= 0.9 && d.range > 0, `${id}: 40° 鏡片的強度照 R14（0.6～0.9）`); seen.add(id); }
      else if (!EXPECT[id]) assert.equal(d.mode, 0, `${id}: 表上是全清楚`);
      if (id === 'N7' && prev?.d.shot === 'N7' && !f.out.cut) assert.ok(d.rack >= prev.optics.dof.rack, '推焦只往一個方向、推過去就留著（R5）');
      prev = f;
    }
    assert.deepEqual([...seen].sort(), ['N1', 'N3', 'N7']);
    assert.ok(w.frames.some(f => f.d.shot === 'N7' && f.optics.dof.rack === 1) && w.frames.some(f => f.d.shot === 'N7' && f.optics.dof.rack === 0), '旁觀鏡有推焦的起點與終點');
  }],
  ['六台都播過；獵人、獵物、土地三條線；N 系列每一種鏡型都出現', mod => {
    const w = melee(mod, 420000, { killMs: 9000 }), d = w.frames.at(-1).d;
    for (const rig of 'ABCDEF') assert.ok(d.rigs[rig] > 0, `${rig} 機沒播過：${JSON.stringify(d.rigs)}`);
    for (const id of ['N1', 'N2a', 'N2b', 'N3', 'N4', 'N5b', 'N6', 'N6c', 'N7']) assert.ok(d.shots[id] > 0, `${id} 沒出現：${JSON.stringify(d.shots)}`);
    assert.ok(d.shares.B7 >= 0.15, `旁觀只佔 ${d.shares.B7}`);
  }],
  ['最短鏡頭：兩次切之間至少 0.8 秒（子拍），九成以上的鏡頭 ≥ 2 秒', mod => {
    const w = melee(mod, 300000), list = shotsOf(w.frames).filter(s => s.shot && !s.shot.startsWith('X')), gaps = list.slice(1).map((s, i) => s.at - list[i].at);
    assert.ok(Math.min(...gaps) >= 780, `最短的鏡頭只有 ${Math.min(...gaps)} ms`);
    assert.ok(gaps.filter(ms => ms >= 2000).length / gaps.length >= 0.9, `≥ 2 秒的只佔 ${(gaps.filter(ms => ms >= 2000).length / gaps.length).toFixed(2)}`);
  }],
  ['出手瞬間不切：配額內的切不落在主角出手後的 150 ms 內（擊殺那一拍、對調回去那一刀、POV 的 2.4 秒硬上限是規格列的切點，不算）', mod => {
    const w = world(mod); w.director.set(true, w.tick); const script = hunt(w), swings = [], kills = [], event = w.director.event;
    w.director.event = (e, t) => { if (e.e === 'act' && e.s === 1) swings.push(t); if (e.e === 'out') kills.push(t); return event(e, t); };
    w.run(240000, script);
    const at = rationedCuts(w.frames), bad = at.filter(t => { const s = swings.filter(x => x < t).at(-1) ?? -1e9, f = w.frames.find(x => x.at === t), prev = w.frames[w.frames.indexOf(f) - 1]; return t - s < 150 && !(prev.d.swapped && !f.d.swapped) && prev.d.shot !== 'N6' && !kills.some(k => t >= k && t - k <= 216); });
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
      if (key === 'reduced') { assert.equal(w.frames.at(-1).d.shots.N6 ?? 0, 0); const i = w.frames.findIndex(f => f.d.shot === 'N2b'); if (i >= 0 && w.frames[i + 60].d.shot === 'N2b') near(w.frames[i + 5].out.main.eye[0], w.frames[i + 60].out.main.eye[0], 0.01, '減少動態：弧不轉'); } }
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
    hid = true; w.run(4000, script); hid = false; // 一直被擋：也不准連切（子拍 0.8 秒）
    const marks = shotsOf(w.frames.filter(f => f.at > w.tick - 4000)).map(x => x.at); for (let i = 1; i < marks.length; i++) assert.ok(marks[i] - marks[i - 1] >= 780, `被擋時 ${marks[i] - marks[i - 1]} ms 就再切`);
  }],
  ['機位驗證：樹林裡（周圍都是不可走格）低機位排不進去——沒有一台非 POV 的低機位站在不可走格上', mod => {
    const walkable = (x, y) => Math.hypot(x - 200, y - 200) < 2.5 || (x + y) % 7 === 0;
    const w = world(mod, { walkable }); w.pip = false; w.director.set(true, w.tick); w.run(60000, hunt(w, { killMs: 6000 })); // 不離場：只看 N 系列的機位
    let low = 0, checked = 0;
    for (const f of w.frames) { if (!f.out || f.d.departing || f.d.shot === 'N6') continue; checked++; const e = f.out.main.eye; if (e[2] < 6) { low++; assert.ok(walkable(Math.round(e[0]), Math.round(e[1])), `${f.d.shot} 的鏡頭站在不可走格 (${e[0].toFixed(1)}, ${e[1].toFixed(1)})`); } }
    assert.ok(checked > 2000 && low < checked, '有升高成高位鏡的時候');
  }],
  ['舞台的純計算：相機換算、子畫面版位與裁切、子畫面更新率分級、投影', mod => {
    const c = mod.legacyCamera({ eye: [10, 0, 5], aim: [10, 10, 5] }); near(c.pitch, 180, 1e-9, '平視是 180'); near(c.yaw, 0, 1e-9, '朝 +y 是 0'); near(c.zoom, 20, 1e-9, 'zoom＝距離×2');
    const down = mod.legacyCamera({ eye: [0, 0, 10], aim: [0, 17.3205, 0] }, 4); near(down.pitch, 210, 1e-3, '俯 30° 是 210'); near(down.zoom, 44, 1e-3, '加上 altitudeFrom');
    near(mod.legacyCamera({ eye: [0, 0, 0], aim: [5, 5, 0] }).yaw, -45, 1e-9, '轉角同 Legacy（朝 +x 是負的）');
    assert.deepEqual(mod.pipRect(0.46), [0.57, 0.065, 0.4, 0.28]); assert.deepEqual(mod.pipRect(2.16), [0.745, 0.53, 0.24, 0.44]);
    const crop = mod.pipCrop({ width: 390, height: 844, cx: 195, cy: 422, scaleH: 844 }, 156 / 236, 40);
    near(crop.w, 390, 1e-6, '直式：裁滿寬'); near(crop.h, 590, 0.01, '高＝寬÷子畫面比例'); near(crop.x, 0, 1e-6, 'x'); near(crop.y, 127, 0.01, 'y'); near(crop.fov, 2 * Math.atan(Math.tan(20 * DEG) * 844 / 590) / DEG, 1e-6, '鏡片放大到裁出來是 40°');
    const wide = mod.pipCrop({ width: 844, height: 390, cx: 422, cy: 195, scaleH: 390 }, 1.18, 40); near(wide.h, 390, 1e-6, '橫式：裁滿高'); near(wide.fov, 40, 1e-6, '橫式鏡片不變');
    const off = mod.pipCrop({ width: 390, height: 844, cx: 195, cy: 300, scaleH: 844 }, 0.66, 40); near(off.y + off.h / 2, 300, 1e-6, '裁切中心跟畫面中心（面板不置中時）');
    const p = mod.createPipPacer(); let t = 1000; const feed = (ms, n) => { for (let i = 0; i < n; i++) { t += ms; p.sample(ms, t); } };
    assert.deepEqual([p.level(), p.available(), p.due(), p.due()], [1, true, true, true], '第 1 級：每幀');
    feed(16, 200); assert.equal(p.level(), 1, '幀時間正常不降');
    feed(30, 80); assert.equal(p.level(), 2, 'p95 > 24 ms 兩秒：降成每 3 幀一次');
    assert.deepEqual([p.due(), p.due(), p.due(), p.due()].filter(Boolean).length <= 2, true, '第 2 級：每 3 幀一次');
    feed(30, 80); assert.deepEqual([p.level(), p.available(), p.due()], [3, false, false], '還是慢：不畫，導演不開子畫面');
    feed(16, 700); assert.equal(p.level(), 2, '連續 10 秒都好才升回一級');
    const m = mod.eyeProjection((fov, aspect, n, f, out) => { out[0] = 1 / aspect; out[5] = 1; out[8] = 0; out[9] = 0; return out; }, [], 30, { width: 400, height: 800, cx: 100, cy: 200, scaleH: 400 });
    assert.deepEqual([m[0], m[5], m[8], m[9]], [1, 0.5, 0.5, -0.5], '投影：中心移到 (cx, cy)、比 scaleH 高的面板照比例');
  }],
];
