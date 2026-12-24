// G8L-211 諸神黃昏斷界：收圈以外的四種節奏手勢（使用者 12/23：「都可以用，就隨機出現」）：連點 tap、滑條 slide（折返 back）、轉盤 spin、蓄力放手 hold。
// 這支只有邏輯（node 可測）：時間軸、判定、位置、刀路、抽籤、示範、手指。怎麼畫由 scene() 交出去的純資料決定（odin-strike-notes-paint.mjs；外觀可以整個換掉）。收圈在 odin-strike-ready.mjs；結果都從 odin-strike.mjs land({ grade, dt, cuts }) 進。
// 原廠對照：RO 客戶端與 roBrowser 沒有節奏手勢可沿用，斷界是本專案自製。概念與數值借 osu（滑條跟球範圍 2.4 倍 DrawableSliderBall.cs FOLLOW_AREA；轉盤最寬的過關線每分鐘 90 圈 Spinner.cs CLEAR_RPM_RANGE），素材全用現成的。
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ★ 判定（毫秒）：和收圈同一套（odin-strike-ready.mjs RHYTHM）。lag 早 40 毫秒算正中；ahead 鼓提早排；step 畫面卡住超過一拍＝這一輪重來，不算 MISS；gapMs 轉盤、蓄力兩次開始至少隔多久（畫面層會跟著進度長出負片：光敏）
export const TIMING = Object.freeze({ perfect: 80, great: 160, good: 500, lag: -40, ahead: 120, step: 500, gapMs: 3000 });
export const TAPS = Object.freeze({ perfect: 130, great: 220, good: 500 }); // 連點：三下平均差幾毫秒（使用者實測 8 次只有 1 次 Perfect，放寬到約七成；中控 12/23）；單下差超過 500 才 MISS
export const FOLLOW = Object.freeze({ perfect: 0.95, great: 0.8, good: 0.5, reach: 2.4, slack: 90 }); // 滑條：跟到幾成；reach 手指離球幾倍半徑內都算；slack 手指本來就慢半拍，離 90 毫秒前的球夠近也算
export const TURNS = Object.freeze({ perfect: 2.2, great: 1.6, good: 1, full: 2.4 }); // 轉盤：按住不動，盤子自己越轉越快（使用者 12/24：不要畫圈，長按累積）。按滿＝full 圈自己出招；提早放手＝轉到幾圈算幾圈
const turnsAt = u => TURNS.full * clamp(u / PLAN.spin.ms) ** 1.5;
export const IDLE = Object.freeze({ laps: 5, restMs: 10000 }); // 沒人理：連續幾輪就休息多久（同收圈；轉盤、蓄力沒有輪次，3 秒沒按算一輪），不會一直蓋在畫面上；休息時一碰就重新開始
// ★ 一拍 500 毫秒。at 三下各在什麼時候；head 球出發、run 跑多久；ms 從按下到「斬」；loop 一輪；beats [時刻, 哪一聲, 第幾下]。free＝手指按下才開始算，不用等拍子
export const PLAN = Object.freeze({
  tap: Object.freeze({ at: [1000, 1500, 2000], loop: 3000, beats: [[500, 'count', 0], [1000, 'count', 1], [1500, 'count', 2], [2000, 'lub', 1]] }),
  slide: Object.freeze({ head: 1000, run: 1500, loop: 3500, beats: [[500, 'count', 0], [1000, 'count', 1], [1500, 'count', 1], [2000, 'count', 2], [2500, 'lub', 1]] }),
  back: Object.freeze({ head: 1000, run: 2000, loop: 4000, beats: [[500, 'count', 0], [1000, 'count', 1], [1500, 'count', 1], [2000, 'count', 2], [2500, 'count', 2], [3000, 'lub', 1]] }),
  spin: Object.freeze({ free: true, ms: 1500, beats: [[0, 'count', 0], [500, 'count', 1], [1000, 'count', 2], [1500, 'lub', 1]] }),
  hold: Object.freeze({ free: true, ms: 1500, beats: [[0, 'count', 0], [500, 'count', 1], [1000, 'count', 2], [1500, 'lub', 1]] }),
});
export const judge = (dt, T = TIMING) => { const d = Math.abs(dt); return d <= T.perfect ? 'perfect' : d <= T.great ? 'great' : d <= T.good ? 'good' : 'miss'; };
const enough = (v, T) => (v >= T.perfect ? 'perfect' : v >= T.great ? 'great' : v >= T.good ? 'good' : 'miss');

// ---- 抽籤：收圈、連點、蓄力轉盤、機會一樣、不連續兩次同一種（使用者 12/24 拿掉滑條：弱怪死得快，沿著軌跡走太花時間；程式留著，加回這張表就會再出）。can(哪一種)：現在排不排得出來（連點要畫面上有三隻怪）。減少動態只出收圈（接線端決定）----
export const GESTURES = Object.freeze(['ring', 'tap', 'spin', 'hold']);
export function drawGesture(last = null, rnd = Math.random, can = () => true) { const list = GESTURES.filter(g => g !== last && can(g)); return list[Math.floor(rnd() * list.length)] ?? 'ring'; }

// ---- 位置（畫面座標，左上角是 0,0）----
export const EDGE = Object.freeze({ side: 58, top: 128, bottom: 96 }); // 離邊緣多遠：左右躲開返回手勢、上面留給瀏海與按鈕、下面留給橫條與手指
// 圓順通過每一點（Catmull-Rom），再切成等距的 n 點
export function curve(pts, n = 49) {
  const P = i => pts[clamp(i, 0, pts.length - 1)], fine = [];
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 24; k++) { const v = k / 24, [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)]; fine.push([0, 1].map(j => 0.5 * (2 * b[j] + (c[j] - a[j]) * v + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * v * v + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * v ** 3))); }
  fine.push(pts.at(-1)); const len = [0]; for (let i = 1; i < fine.length; i++) len.push(len[i - 1] + dist(fine[i], fine[i - 1]));
  let j = 0; return Array.from({ length: n }, (_, i) => { const want = len.at(-1) * i / (n - 1); while (j < len.length - 2 && len[j + 1] < want) j++; const f = clamp((want - len[j]) / (len[j + 1] - len[j] || 1)); return [0, 1].map(q => fine[j][q] + (fine[j + 1][q] - fine[j][q]) * f); });
}
// 三隻怪：彼此至少隔 gap、照怪群的走向排（刀路不打結），從哪一頭開始隨機。湊不到＝null
export function pickMobs(mobs, box, gap, rnd = Math.random) {
  const list = mobs.filter(m => m.prey !== false && m.x >= box.l && m.x <= box.r && m.y >= box.t && m.y <= box.b).map(m => [rnd(), m]).sort((a, b) => a[0] - b[0]).map(q => q[1]), near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < gap;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { if (near(list[i], list[j])) continue; const third = list.find((m, k) => k > j && !near(m, list[i]) && !near(m, list[j])); if (!third) continue;
    const out = [list[i], list[j], third]; let far = [out[0], out[1]]; for (const [a, b] of [[out[0], out[2]], [out[1], out[2]]]) if (Math.hypot(a.x - b.x, a.y - b.y) > Math.hypot(far[0].x - far[1].x, far[0].y - far[1].y)) far = [a, b];
    const s = rnd() < 0.5 ? 1 : -1, dx = (far[1].x - far[0].x) * s, dy = (far[1].y - far[0].y) * s; return out.sort((a, b) => (a.x - b.x) * dx + (a.y - b.y) * dy); }
  return null;
}
const TRACKS = [[[0, 0.92], [0.30, 0.60], [0.66, 0.66], [1, 0.10]], [[1, 0.92], [0.70, 0.60], [0.34, 0.66], [0, 0.10]], [[0, 0.35], [0.22, 0.86], [0.78, 0.86], [1, 0.35]]], BACK = [[[0, 0.95], [0.36, 0.60], [0.68, 0.42], [1, 0.05]], [[1, 0.95], [0.64, 0.60], [0.32, 0.42], [0, 0.05]]]; // 滑條的形狀；折返是斜斜一條，左右翻過來就是交叉的第二刀
// 排一次：size { w, h } 畫面、goal { x, y, r } 收圈那個目標環（主角身體中間，永遠在畫面裡）、mobs 畫面上的怪 { id, x, y, prey }。排不出來＝null
export function layout(kind, { size: { w, h }, goal, mobs = [], rnd = Math.random }) {
  const short = Math.min(w, h), r = Math.max(30, short * 0.079), box = { l: EDGE.side, r: w - EDGE.side, t: Math.min(EDGE.top, h * 0.3), b: h - Math.min(EDGE.bottom, h * 0.2) };
  if (kind === 'tap') { const list = pickMobs(mobs, box, r * 2.7, rnd); return list && { kind, r, reach: r * 2, box, ids: list.map(m => m.id), spots: list.map(m => [m.x, m.y]) }; }
  if (kind === 'slide') {
    const back = rnd() < 0.5, shapes = back ? BACK : TRACKS, wide = back ? 0.75 : 1, across = Math.min(box.r - box.l, short), half = Math.min(125, (box.b - box.t) / 2), cx = clamp(goal.x, box.l + across / 2, box.r - across / 2), cy = clamp(goal.y + 24, box.t + half, box.b - half), ball = r * 0.78;
    const track = curve(shapes[Math.floor(rnd() * shapes.length)].map(([x, y]) => [cx + (x - 0.5) * wide * across, cy + (y * 2 - 1) * half * wide])); return { kind: back ? 'back' : 'slide', r: ball, reach: ball * FOLLOW.reach, box, track, cross: back ? track.map(([x, y]) => [2 * cx - x, y]) : null };
  }
  const c = [goal.x, goal.y]; return kind === 'spin' ? { kind, box, c, R: Math.min(short * 0.3, c[0] - box.l + 20, box.r - c[0] + 20, box.b - c[1] + 30, c[1] - box.t + 50) } : { kind, box, c, goal: goal.r };
}
// 鏡頭推拉、怪走動：圈跟著怪、轉盤與蓄力跟著主角（滑條是地上固定的一條）。怪不見了就留在最後的位置
export function follow(lay, { goal, mobs = [] }) {
  if (lay.ids) lay.ids.forEach((id, i) => { const m = mobs.find(q => q.id === id); if (m) lay.spots[i] = [clamp(m.x, lay.box.l, lay.box.r), clamp(m.y, lay.box.t, lay.box.b)]; }); else if (lay.c && goal) lay.c = [goal.x, goal.y]; return lay;
}
export const ballAt = (lay, u) => { const P = PLAN[lay.kind], p = clamp((u - P.head) / P.run), f = (lay.kind === 'back' ? 1 - Math.abs(1 - 2 * p) : p) * (lay.track.length - 1), i = Math.min(lay.track.length - 2, Math.floor(f)); return [0, 1].map(j => lay.track[i][j] + (lay.track[i + 1][j] - lay.track[i][j]) * (f - i)); };
// 刀路：一條不打結的線（本體只會把畫面切成兩半，odin-strike-path.mjs）。轉盤＝繞過主角腳下的大弧，順著玩家轉的方向；蓄力＝從手指穿過主角；折返的第二刀、轉盤其餘的一圈由本體用同一支刀光一起畫（odin-strike.mjs release 的 more）
export function cutOf(lay, { finger = null, sign = 1 } = {}) {
  if (lay.spots) return curve(lay.spots, 24); if (lay.track) return lay.track.filter((_, i) => i % 2 === 0);
  if (lay.kind === 'spin') return Array.from({ length: 24 }, (_, i) => { const a = Math.PI * (0.5 + sign * 0.36 * (i / 11.5 - 1)); return [lay.c[0] + Math.cos(a) * lay.R, lay.c[1] + Math.sin(a) * lay.R]; });
  let d = finger ? [lay.c[0] - finger[0], lay.c[1] - finger[1]] : [1, -1]; const l = Math.hypot(...d); d = l < 36 ? [Math.SQRT1_2, -Math.SQRT1_2] : d.map(v => v / l); return [-2, -1, 0, 1, 2].map(k => [lay.c[0] + d[0] * k * 60, lay.c[1] + d[1] * k * 60]);
}

// ---- 一種手勢從開始到出招 ----
// 規則：沒碰就不算；前三級＝結束（over）；MISS＝這一輪作廢、同一個位置再來。時間一律用手指事件的時間戳。
// down／move／up／tick 回傳 { grade, dt 差幾毫秒, dts 每一下, value 平均差｜幾成｜幾圈, line 刀路 }，還沒有結果＝null
export function createAct({ lay, start, beat = () => {} }) {
  const { kind } = lay, P = PLAN[kind], fresh = () => ({ dts: [], held: 0, lost: 0, first: null, sum: 0, turns: 0, on: false, deadAt: null, skip: false }); let t0 = P.free ? null : start, open = start, since = start, last = null, drum = 0, finger = null, over = false, s = fresh(), idle = 0;
  const again = t => { if (t === null) since = last ?? start; t0 = t; s = fresh(); drum = 0; }; // since：從什麼時候開始等玩家按
  const end = (grade, dt, t, more = {}) => { // MISS＝沒有刀路
     if (grade === 'miss') { s.deadAt = t; finger = null; s.on = false; if (P.free) open = Math.max(t + 700, t0 + TIMING.gapMs); } else over = true; return { grade, dt, dts: [dt], ...more, ...(grade === 'miss' && { line: null }) }; };
  const spun = t => end(enough(s.turns, TURNS), Math.min(0, t - t0 - P.ms), t, { value: s.turns, line: cutOf(lay) });
  function tick(t) {
    if (over || (last !== null && t <= last)) return null; const was = last ?? t; last = t;
    if (t0 !== null && s.deadAt === null && t - was > TIMING.step && t > t0) { finger = null; if (P.free) { again(null); open = t; } else again(t); return null; } // 畫面卡住：看不到怎麼跑的，不能怪玩家
    if (P.free && s.deadAt !== null) { if (t >= open) again(null); return null; }
    if (t0 === null) { idle = Math.floor((t - Math.max(open, since)) / TIMING.gapMs); return null; } if (!P.free) while (t - t0 >= P.loop) { idle = s.first === null && !s.dts.length && s.deadAt === null ? idle + 1 : 0; again(t0 + P.loop); }
    const u = t - t0; while (drum < P.beats.length && P.beats[drum][0] <= u + TIMING.ahead) { const [at, name, i] = P.beats[drum++]; if (at > u - 250) beat(name, i, Math.max(0, at - u)); }
    if (s.deadAt !== null || s.skip) return null;
    if (kind === 'tap') return s.dts.length && u > P.at[s.dts.length] + TIMING.lag + TIMING.good ? end('miss', TIMING.good + 1, t) : null; // 點了一半沒點完
    if (kind === 'hold') return u > P.ms + TIMING.lag + TIMING.good ? end('miss', u - P.ms - TIMING.lag, t) : null; // 一直不放
    if (kind === 'spin') { s.turns = turnsAt(u); s.sum = s.turns * TAU; return u >= P.ms ? spun(t) : null; }
    if (finger && s.first === null) s.first = Math.max(0, u - P.head - TIMING.lag); // 先按好等球不算早
    s.on = !!finger && Math.min(dist(finger, ballAt(lay, u)), dist(finger, ballAt(lay, u - FOLLOW.slack))) <= lay.reach;
    const span = Math.max(0, Math.min(u, P.head + P.run) - Math.max(was - t0, P.head)); if (s.on) s.held += span; else s.lost += span; const value = s.held / P.run;
    if (s.first === null) return null; if (s.lost > P.run * (1 - FOLLOW.good)) return end('miss', s.first, t, { value }); // 已經不可能跟到一半
    return u >= P.head + P.run ? end(enough(value, FOLLOW), s.first, t, { value, line: cutOf(lay) }) : null;
  }
  const move = (x, y) => { if (finger) finger = [x, y]; };
  return {
    lay, tick, move,
    down(x, y, t) {
      const done = tick(t); if (done) return done; if (over || t < open || s.deadAt !== null || s.skip) return null; idle = 0;
      if (kind !== 'tap') { finger = [x, y]; if (P.free) { again(t); move(x, y); } return null; }
      const n = s.dts.length; if (dist([x, y], lay.spots[n]) > lay.reach) return null; const dt = t - t0 - P.at[n] - TIMING.lag; if (judge(dt) === 'miss') return end('miss', dt, t); s.dts.push(dt); if (n < 2) return null;
      const off = s.dts.reduce((a, d) => a + Math.abs(d), 0) / 3; return end(judge(off, TAPS), s.dts.reduce((a, d) => a + d, 0) / 3, t, { dts: s.dts, value: off, line: cutOf(lay) });
    },
    up(t) { const done = tick(t); if (done) return done; if (over || !finger) return null; /* over：轉盤時間到就自己出招了，手指才離開，不能再算一次 */ const f = finger; finger = null; if (kind === 'spin') return spun(t); if (kind !== 'hold') return null; const dt = t - t0 - P.ms - TIMING.lag; return end(judge(dt), dt, t, { line: cutOf(lay, { finger: f }) }); },
    drop() { finger = null; if (over || s.deadAt !== null) return; if (P.free) again(null); else { s = fresh(); s.skip = true; } }, // 第二根手指落下、來電、切走：這一輪不算，不是 MISS
    idle: () => idle, over: () => over, state: t => ({ ...s, u: t0 === null ? null : t - t0, finger, over, open: t >= open }),
  };
}

// 轉盤、蓄力建議按哪（畫面上的指印、示範的手指）：按哪裡都算
export const pressAt = lay => (lay.kind === 'hold' ? [lay.c[0] - lay.goal * 1.15, lay.c[1] + lay.goal * 1.35] : [lay.c[0], lay.c[1] + lay.R]);
// 照著做一遍的手指（第一次遇到時的示範；測試也用它）。u：這一輪（轉盤、蓄力＝按下後）第幾毫秒；dt 每一下差幾毫秒（轉盤、蓄力＝放手早晚）、cover 跟到幾成 → { x, y, down }
export function bot(lay, u, { dt = 0, cover = 1 } = {}) {
  const P = PLAN[lay.kind], L = TIMING.lag + dt, away = ([x, y], k) => ({ x: x + 26 * k, y: y + 60 * k }), between = (a, b, k) => ({ x: a.x + (b[0] - a.x) * k, y: a.y + (b[1] - a.y) * k });
  if (lay.spots) { const at = P.at.map(a => a + L), n = at.findIndex(a => u < a + 110), i = n < 0 ? 2 : n, go = i ? at[i - 1] + 110 : at[0] - 410; return { ...between(i ? away(lay.spots[i - 1], 0) : away(lay.spots[0], 1), lay.spots[i], clamp((u - go) / Math.max(1, at[i] - 60 - go))), down: n >= 0 && u >= at[i] }; }
  if (lay.track) return { ...away(ballAt(lay, u), clamp((P.head - 100 - u) / 350)), down: u >= P.head + TIMING.lag && u < P.head + P.run * cover };
  const over = P.ms + L, down = u >= 0 && u < over; return { ...away(pressAt(lay), clamp(-u / 350)), down };
}

// ---- 接到斷界：手指（bindSlash 的 gesture）、每格 tick、示範、休息 ----
// env：size() 畫面現在的 { left, top, w, h }（手指落在哪）、view() 只要寬高（每格問；沒給就用 size）、goal() 收圈的目標環 { x, y, r }｜null、mobs()、beat(哪一聲, 第幾下, 還要等幾毫秒)、land({ grade, dt, cuts, lay }) 判定結果（lay 這一次排在哪）、redraw() 排不出來：換一種、shown 示範過的（Set 那樣的 has／add）
export function createGesture({ env, now = () => performance.now(), rnd = Math.random }) {
  let kind = 'ring', act = null, demo = null, on = false, restUntil = 0, hit = null; // demo { from 開始的時刻, p 手指 }；hit 剛剛那一下（畫面層收尾用）
  const view = tap => { const b = (env.view ?? env.size)(), goal = env.goal(); return goal && { size: { w: b.w, h: b.h }, goal, mobs: tap ? env.mobs?.() ?? [] : [] }; }; // tap：只有連點要知道怪在哪（把每隻怪都投影一遍）
  const spot = (x, y) => { const b = env.size(); return [x - b.left, y - b.top]; };
  function begin(t, lay = null) { const v = view(!lay && kind === 'tap'); lay ??= v && layout(kind, { ...v, rnd }); if (!lay) { act = null; if (v) env.redraw(); return; } act = createAct({ lay, start: t, beat: env.beat }); restUntil = 0; demo = env.shown.has(demoOf(lay.kind)) ? null : { from: t, p: null }; }
  const wake = t => begin(PLAN[act.lay.kind].free ? t : t + 350, act.lay); // 從頭來一輪：轉盤、蓄力這一下就算開始；連點、滑條這一下只是叫醒，不算按太早
  const told = t => { env.shown.add(demoOf(act.lay.kind)); wake(t); }; // 示範過一次就不再出現
  function done(r) {
    if (!r) return; const b = env.size(), t = now(); hit = { t, grade: r.grade, value: r.value ?? null, lay: act.lay, line: r.line ?? null };
    env.land({ grade: r.grade, dt: r.dt, cuts: r.line ? [r.line.map(([x, y], i) => ({ x: b.left + x, y: b.top + y, t: i * 12 }))] : null, lay: act.lay });
  }
  function ghost(t) { // 示範：機器手指照著做一遍，結果不算
    act.tick(t); const { free } = PLAN[act.lay.kind], { u } = act.state(t); let was = demo.p?.down; if (free && was && u === null) { demo.from = t; was = false; } // 畫面卡住、這一輪重來：示範也從頭
    const p = bot(act.lay, free ? t - demo.from - 600 : u); if (p.down && !was) { act.down(p.x, p.y, t); if (free) demo.from = t - 600; } else if (p.down) act.move(p.x, p.y); else if (was) act.up(t); demo.p = p; if (act.over() && t >= (demo.end ??= t + 400)) told(t);
  }
  return {
    // 可不可以斬、這一次抽到哪一種：狀態變了才有動作。同一種沒斬出去（MISS、怪不夠、伺服器拒絕）＝同一個位置再來
    set(open, next, t = now()) { if (next !== kind) { kind = next; act = demo = null; } on = open && kind !== 'ring'; if (!on) { act?.drop(); demo = null; return; } if (!act || act.over() && !demo) begin(t + 350, act?.lay); },
    tick(t = now()) {
      if (!on || !act) { if (on) begin(t + 350); return; } if (restUntil && t < restUntil) return; if (restUntil) begin(t, act.lay);
      const v = view(Boolean(act.lay.ids)); if (!v) return; follow(act.lay, v); if (demo) ghost(t); else done(act.tick(t)); if (act?.idle() >= IDLE.laps) restUntil = t + IDLE.restMs;
    },
    can: k => { if (k !== 'tap') return true; const v = view(true); return Boolean(v && layout(k, { ...v, rnd })); }, // 現在排不排得出來：連點要畫面上有三隻怪
    active: () => on, // 這根手指歸手勢管
    engaged(t = now()) { if (!on || !act || demo) return false; const s = act.state(t); return s.finger !== null || (s.dts.length > 0 && s.deadAt === null); }, // 玩家已經動手了：這時怪變少也不收走
    steady(t = now()) { if (!on || !act || restUntil > t) return false; const s = act.state(t); return s.u !== null && s.deadAt === null && (PLAN[act.lay.kind].free ? 'held' : true); }, // 正在玩：導演先別換鏡；轉盤、蓄力走到這裡手指一定按著（odin-strike-camera.mjs steady）
    down(x, y, t) { if (!on || !act) return; if (demo) told(t); else if (restUntil) wake(t); done(act.down(...spot(x, y), t)); }, // 玩家一碰，示範就讓開
    move(x, y) { if (on && !demo) act?.move(...spot(x, y)); }, up(t) { if (on && !demo && act) done(act.up(t)); }, cancel() { if (!demo) act?.drop(); },
    reset() { kind = 'ring'; act = demo = hit = null; on = false; restUntil = 0; },
    // 畫面層要的全部資料（純資料，沒有畫法）。null＝什麼都不用畫。u 這一輪第幾毫秒（轉盤、蓄力還沒按＝null）、plan 時間表、ball 球、progress 0～1、finger 手指、ghost 示範的手指、hit 剛剛的結果
    scene(t = now()) {
      const last = hit && t - hit.t < 1200 ? hit : null; if (!on || !act || restUntil > t) return last && { kind: last.lay.kind, lay: last.lay, hit: last, live: false }; const s = act.state(t), { lay } = act, P = PLAN[lay.kind];
      return { kind: lay.kind, lay, plan: P, live: !s.over, ...s, ball: lay.track && s.u !== null ? ballAt(lay, s.u) : null, progress: lay.track ? s.held / P.run : lay.kind === 'spin' ? clamp(s.turns / TURNS.perfect) : lay.kind === 'hold' ? clamp((s.u ?? 0) / P.ms) : s.dts.length / 3, ghost: demo?.p ?? null, hit: last };
    },
  };
}
// 示範過哪幾種：存在這支手機。存不了（無痕模式）＝這次開著的期間記得
export const demoOf = kind => (kind === 'spin' ? 'spin-hold' : kind); // 轉盤 12/24 改成按住：看過舊示範（畫圈）的手機再示範一次
export function shownStore(storage = globalThis.localStorage, key = 'roOdinStrikeShown') {
  let seen = []; try { const v = JSON.parse(storage?.getItem(key) ?? '[]'); if (Array.isArray(v)) seen = v; } catch { /* 內容壞了就當沒看過 */ }
  return { has: k => seen.includes(k), add(k) { if (seen.includes(k)) return; seen.push(k); try { storage?.setItem(key, JSON.stringify(seen)); } catch { /* 存不了：這次記得就好 */ } } };
}
