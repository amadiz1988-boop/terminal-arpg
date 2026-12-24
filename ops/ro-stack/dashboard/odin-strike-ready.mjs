// G8L-211 諸神黃昏斷界：神力累積與「抓節奏」（使用者 12/23）。神力滿了，一個圈跟著鼓往主角收，收到和金環重疊的那一刻按下去；負片就是那個圈，主角自己一直是彩色的。
// 這支只有時間軸、判定、版面（node 可測）與兩個 DOM 小件（等級字、示範劃法）；負片與環怎麼畫在 odin-strike.mjs pulse、rings（畫面整個畫完之後疊一層：任何時候停下來，下一格就是彩色）。
// 累積：神力過 20／40／60／80% 各小跳一次，一次比一次遠、鼓一次比一次重；平常什麼都不畫。
// 光敏：每次跳動、每一圈都只進出一次負片，兩次起點至少隔 gapMs；不閃白。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
// ★ 負片張開與收回（毫秒）。outMs 從主角張開到蓋滿、inMs 被吸回主角、glowMs 收到底主角身上輕輕一亮；gapMs 任兩次負片的起點至少隔多久；zoom 停的那一拍鏡頭推近幾成；touchMs 按中之後多快蓋滿、duck 那時音樂壓低幾成、backMs 收掉多快
export const HEART = Object.freeze({ outMs: 150, inMs: 220, glowMs: 260, gapMs: 3000, zoom: 0.012, touchMs: 130, duck: 0.7, backMs: 240 });
// ★ 累積的小跳。at 神力過了幾成；reach 負片擴多遠（畫面短邊的幾成）
export const STEP = Object.freeze({ at: Object.freeze([0.2, 0.4, 0.6, 0.8]), reach: Object.freeze([0.15, 0.30, 0.50, 0.75]), outMs: 170, holdMs: 70, inMs: 260 });
export const READY = Object.freeze({ z: 42 }); // 示範的光疊在哪一層（全螢幕的眼 39～41 之上、視窗之下）

// ---- 抓節奏（使用者 12/23：「像 osu，一個圈圈收到重疊的時候去按，就是一個 perfect 打擊。我想要做成那樣子，就是負片」「一定要是前三級才能命中…太偏了就直接跳 MISS，能量不要消失，讓他繼續嘗試」）----
// 一輪 loop 拍：3 下輕鼓預告，下一拍就是「斬」（兩環重疊＋重鼓），剩下是空拍。永遠同一個速度，才學得會；MISS 也不會打斷節拍。
// 環等速縮：osu DrawableHitCircle.cs:94、197 從 4 倍縮到 1 倍、全程線性，所以預判得到；原廠的鎖定圈也是等速縮（LockOnTarget.js:81-98）。縮 1800／1500／1200 毫秒＝osu AR 0／2.5／5（OsuHitObject.cs:37-47）。
// 一輪 3.0～3.2 秒：兩次負片的起點至少隔 3 秒（光敏），MISS 之後最多等 3.2 秒就有下一圈。
export const PACE = Object.freeze({ slow: Object.freeze({ step: 600, loop: 5 }), mid: Object.freeze({ step: 500, loop: 6 }), fast: Object.freeze({ step: 400, loop: 8 }) });
// ★ perfect ±80（osu 最寬的 Great，OsuHitWindows.cs:12；Phigros 的 Perfect 也是 ±80）、great ±160、good ±500（使用者 12/23 放寬）。counts 幾下預告；from 從目標環的幾倍開始；ahead 鼓提早幾毫秒交給聲音時鐘；
// openMs 甲：負片張開到環要多久；shutMs 乙：重疊後環裡那一塊幾毫秒也變負片、holdMs 全負片停到第幾毫秒；missMs MISS 之後負片退多快；ghostMs「你按在這裡」留多久；burstMs 碎成符文多久；idle 空拍時目標環多淡；duck 縮的時候音樂壓低幾成；
// patience 連續幾圈沒人碰就休息（只留金環，鼓和負片都停；碰一下畫面從頭開始，那一下不判定）；hintMs 按中之後手指停多久就示範怎麼劃、hintEvery 多久示範一次；圈還在縮的時候每圈示範兩次：hintMs 一次、圈合上那一刻一次（看得出那時候劃）
// ★ 延遲補償（毫秒）：lead 環提早多少畫（螢幕要晚一兩格才真的亮起來；鼓不動），lag 判定中心移多少：−40＝早 40 毫秒算正中（使用者 iPhone 實測 26 次平均早 52；人跟著鼓點按本來就會略早。中控 12/23 裁定，全體玩家一樣，之後看日記再調）。試玩頁（g211-strike-timing）用的是同一份
export const RHYTHM = Object.freeze({ lead: 25, lag: -40, counts: 3, from: 4, perfect: 80, great: 160, good: 500, ahead: 120, openMs: 150, shutMs: 90, holdMs: 280, missMs: 240, ghostMs: 520, burstMs: 700, idle: 0.45, duck: 0.35, patience: 10, hintMs: 250, hintEvery: 1400 });
// ★ 四級。hit 命中（全部演長版）；ink 水墨字、word 英文字；tint 顏色（字、「你按在這裡」的環）；buzz 手機震動（iPhone 的瀏覽器不支援）
export const GRADES = Object.freeze({
  perfect: Object.freeze({ hit: true, ink: '神準', word: 'PERFECT', tint: Object.freeze([1, 0.80, 0.28]), buzz: Object.freeze([18, 24, 46]) }),
  great: Object.freeze({ hit: true, ink: '漂亮', word: 'GREAT', tint: Object.freeze([0.62, 0.78, 1]), buzz: 24 }),
  good: Object.freeze({ hit: true, ink: '不錯', word: 'GOOD', tint: Object.freeze([0.55, 0.93, 0.62]), buzz: 14 }),
  miss: Object.freeze({ hit: false, ink: '再來', word: 'MISS', tint: Object.freeze([1, 0.66, 0.78]), buzz: 8 }),
});
// 每次神力集滿抽一組：玩法×樣式×速度×字（使用者 12/23：都隨機）。gesture 這張表只有收圈 'ring'；別的玩法與外觀（look）各抽各的，在 odin-strike.mjs lot 併進來。MISS 後重試沿用同一組；連續兩次不會抽到完全相同的一組。判定寬度三種速度都一樣
export const STYLES = Object.freeze(['disc', 'iris', 'ring'].flatMap(kind => Object.keys(PACE).flatMap(pace => ['word', 'ink'].map(set => Object.freeze({ gesture: 'ring', kind, pace, set })))));
export function drawStyle(last = null, rnd = Math.random) { const list = STYLES.filter(s => s !== last); return list[Math.floor(rnd() * list.length)]; }
// 離正中差幾毫秒（負＝早）→ 哪一級
export const judge = dt => { const d = Math.abs(dt), R = RHYTHM; return d <= R.perfect ? 'perfect' : d <= R.great ? 'great' : d <= R.good ? 'good' : 'miss'; };
// 開始後第 ms 毫秒：第幾輪、這一輪過了幾毫秒 u、離這一輪的「斬」差多少 dt（負＝早）、環縮多久 lead
export function rhythmAt(ms, { step, loop }) { const all = loop * step, lead = RHYTHM.counts * step, turn = Math.floor(ms / all), u = ms - turn * all; return { turn, u, dt: u - lead, lead }; }
// 人在畫面上的比例（量遮罩得到的；h＝引擎給的人物高，含帽子的空間）：頭頂在腳上面 0.86 倍、臉到 0.58 倍、頭半寬 0.12 倍、身體半寬 0.19 倍
const BODY = Object.freeze({ top: 0.86, hat: 0.92, chin: 0.58, mid: 0.43, head: 0.12, half: 0.19 });
export const SAFE = Object.freeze({ top: 140, bottom: 44 }); // 上緣留給瀏海、按鈕、小地圖；下緣留給手機的橫條
// 目標環多大、放哪（css px；hero：腳的位置 x, y 與人物高 h）。大小只看畫面短邊，不跟主角變（忽大忽小就抓不準）；圓心是身體中間（腳在畫面外也一樣），整個環永遠在畫面裡、不壓到按鈕。
// over 0～1：近鏡頭主角大到把環擋住時，環改畫在身上（兩條細線，在臉的下面）
export function goalAt({ x, y, h }, W, H, safe = SAFE) { const r = Math.min(W, H) * 0.2, pad = r * 1.16 + 6; return { r, x: clamp(x, pad, W - pad), y: clamp(y - h * BODY.mid, safe.top + pad, H - safe.bottom - pad), over: clamp((h * BODY.half / r - 0.75) / 0.3) }; }

// 一次跳動開始後第 ms 毫秒：r 擴到幾成（0～1）、glow 主角亮幾成、still 停的那一拍走到哪（0→1→0）；phase：out、hold、in、glow；整個結束＝null
export function beatAt(ms, { outMs, holdMs, inMs }) {
  const a = ms - outMs, b = a - holdMs, c = b - inMs; if (ms < 0 || c >= HEART.glowMs) return null;
  if (a < 0) return { r: 1 - (1 - ms / outMs) ** 3, glow: 0, still: 0, phase: 'out' }; // 衝擊波：先快後慢
  if (b < 0) return { r: 1, glow: 0, still: Math.sin(Math.PI * a / holdMs), phase: 'hold' };
  if (c < 0) return { r: 1 - (b / inMs) ** 2.2, glow: 0, still: 0, phase: 'in' }; // 被吸回心臟：先慢後快
  return { r: 0, glow: (1 - c / HEART.glowMs) ** 2 * Math.min(1, c / 30), still: 0, phase: 'glow' };
}
// 現在畫什麼：set 可不可以斬、step 神力過了第幾關、press 手指按下、touch 停在負片（擴滿）、drop 收回主角、reset 立刻沒有。at(毫秒, () => { short 短邊, full 蓋滿要多遠, goal 目標環半徑 }；要畫才會問) → { r 半徑 px, k 濃度 0～1, glow, zoom, duck, full, ring }；null＝不用畫。
// beat(name, i, 還要等幾毫秒)：該打鼓了：step 小跳、step2 收回、count 預告、lub 斬那一下；hint()：該示範劃法了；aside()：現在不要小跳，先記著，可以了再跳最新的那一關
// style()：這一次集滿抽到的 { kind, pace }。kind＝'disc' 甲（負片是環裡面那一塊，往主角縮）、'iris' 乙（負片在環外面，從四周合攏）、'ring' 丙（只有環，重疊那一下負片才從主角張開）
export function createHeart({ beat = () => {}, hint = () => {}, aside = () => false, style = () => STYLES[0] } = {}) {
  let mode = 'off', t0 = 0, last = -Infinity, index = 0, from = { r: 0, k: 1 }, calm = false, eco = false, queued = null, shown = null; const said = new Set(); // last 上一次負片的起點；queued 太密、或主畫面不是主角時的小跳：先記著
  let tune = null, lap = null, goal = 0, hit = null, miss = null, drum = -1, seen = null, wasMs = null, jam = null, touched = 0, asleep = false, until = 0; // 這一輪的速度與樣式、第幾圈、目標環多大、命中在哪、這一圈 MISS 在哪、打到第幾拍、上一格畫的環、上一格的時刻、哪一圈畫面卡過、哪一圈有人碰、休息中、這一圈的判定窗到幾點
  const say = (key, call) => { if (!said.has(key)) { said.add(key); call(); } }; // 每一下只叫一次
  const enter = (next, t) => { from = shown ? { r: shown.r, k: shown.k, flip: shown.flip, core: shown.core } : { r: 0, k: calm ? 0 : 1 }; mode = next; t0 = t; drum = -1; lap = wasMs = jam = null; touched = until = 0; said.clear(); };
  const begin = t => { const { kind, pace } = style(); tune = { kind, ...PACE[pace] }; enter('beat', Math.max(t, last + HEART.gapMs) + RHYTHM.lead); }; // 環提早 lead 畫：第一圈也從頭開始，兩次負片的起點才真的隔 3 秒
  const drums = (p, tag, first, second, i) => { say(`${tag}a`, () => beat(first, i)); if (p.phase === 'in' || p.phase === 'glow') say(`${tag}b`, () => beat(second, i)); }; // 畫面卡一格跳過了某一段：該打的照樣打
  // 抓節奏的這一刻。flip 負片在環外面、core 環裡那一塊變負片幾成、wave 邊緣多霧（越靠近目標越乾淨，才看得準）。
  // ring：goal 目標環半徑、band 帶子半寬＝Perfect 的範圍、edge 縮圈半徑、*A 亮度、hot 重疊那一下多亮、lamp 亮幾段（−1＝不是這種）、ghost 你按在哪、tint 哪一級的顏色、burst 碎了幾成（−1＝沒有）、side 符文在縮圈的外側還是內側、dark 目標環襯暗底（背後是彩色的世界時）
  const blank = () => ({ goal, goalA: 0, band: 0, edge: 0, edgeA: 0, hot: 0, lamp: -1, ghost: 0, ghostA: 0, tint: null, burst: -1, side: tune.kind === 'iris' ? 1 : -1, dark: tune.kind === 'disc' && !eco && !calm ? 0 : 1 });
  function chase(ms, g) {
    const R = RHYTHM, { step, loop, kind } = tune, n = Math.floor((ms + R.ahead) / step), b = n % loop, { turn, u, dt, lead } = rhythmAt(ms + R.lead, tune); // 畫的是「看到的那一刻」
    if (wasMs !== null && ms - wasMs > step) jam = turn; wasMs = ms; // 畫面卡住超過一拍：這一圈看不到怎麼縮的，作廢，按偏了也不算 MISS
    if (turn - touched >= R.patience) asleep = true; // 沒人理
    if (!asleep && n > drum) { drum = n; if (b <= R.counts && Math.floor(n / loop) - touched < R.patience) beat(b < R.counts ? 'count' : 'lub', b < R.counts ? b : n < loop ? 0 : 1, Math.max(0, n * step - ms)); } // 提早排進聲音時鐘：不受一格畫面多長影響
    if (asleep || turn < 0) { if (lap === null) goal = g.goal; lap = turn; return { r: 0, k: 0, glow: 0, zoom: 1, duck: 0, full: false, ring: { ...blank(), goalA: R.idle } }; } // 休息中、或還沒開始數（兩次負片要隔 3 秒）：只有金環
    if (turn !== lap) { lap = turn; goal = g.goal; miss = null; last = Math.max(last, t0 + turn * loop * step); } // 環多大一輪只定一次：途中鏡頭推拉，目標不跟著變
    if (!calm && !miss) { if (dt >= 0 && dt < R.great) say(`m${turn}`, hint); else if (u >= R.hintMs && dt < 0) say(`d${turn}`, hint); }
    until = t0 + ms + lead + R.good - u; const near = Math.max(0, 1 - (R.from - 1) * dt / lead), edge = goal * near, tail = dt - R.great, q = blank(), c = { r: 0, k: 0, glow: 0, zoom: 1, duck: R.duck * clamp(u / 300) * (1 - clamp(tail / 300)), full: false, flip: 0, core: 0, wave: 0.35 * clamp((near - 1.5) / 2.5), ring: q };
    q.band = goal * (R.from - 1) / lead * R.perfect; q.goalA = tail < 0 ? mix(R.idle, 1, clamp(u / 200)) : mix(1, R.idle, clamp(tail / 440)); q.hot = dt >= 0 && dt < 500 ? Math.exp(-dt / 90) : 0;
    if (miss) { q.ghost = miss.r; q.tint = GRADES.miss.tint; q.ghostA = 1 - clamp((t0 + ms - miss.t) / R.ghostMs); } // MISS：你按在這裡
    if (calm) { q.lamp = tail < 0 ? Math.min(R.counts + 1, Math.floor(u / step) + 1) : 0; return c; } // 減少動態：什麼都不動，四段燈一段一段亮，第四段＝斬
    if (tail < 0) { q.edge = edge; q.edgeA = clamp(u / 250) * (dt > 0 ? 1 - dt / R.great : 1) * (miss ? 0.4 : 1); } // MISS 之後環照樣走完，看得出本來該什麼時候按
    if (eco) return c; // 省電：只有環與鼓，按下去才有負片
    const put = (r, more) => Object.assign(c, { r, k: 1 }, more), back = (from, x) => (x < 1 ? put(from * (1 - x ** 2.2)) : null); // back：被吸回主角，先慢後快（同心跳）
    if (miss?.k) { const x = (t0 + ms - miss.t) / R.missMs; return x >= 1 ? c : miss.flip ? put(mix(miss.at, g.full, 1 - (1 - x) ** 3), { k: miss.k * (1 - x), flip: 1, wave: 1 }) : put(miss.at * (1 - x ** 2.2)); } // MISS：負片退回去（甲、丙收回主角，乙退到畫面外），這一輪不再出現
    if (miss) return c;
    let over = R.great; // 負片從第幾毫秒開始收
    if (kind === 'disc') { if (tail < 0) return put(edge * (1 - (1 - clamp(u / R.openMs)) ** 3)); if (back(goal * Math.max(0, 1 - (R.from - 1) * R.great / lead), tail / HEART.inMs)) return c; }
    if (kind === 'iris') { over = R.holdMs; if (dt < R.shutMs) return put(edge, { k: clamp(u / 200), flip: 1, core: clamp(dt / R.shutMs) }); if (dt < over) return put(g.full, { full: true, wave: 1, zoom: 1 + HEART.zoom * Math.sin(Math.PI * (dt - R.shutMs) / (over - R.shutMs)) }); c.wave = 1; if (back(g.full, (dt - over) / HEART.inMs)) return c; }
    if (kind === 'ring') { over = Infinity; const p = beatAt(dt, { outMs: HEART.outMs, holdMs: R.holdMs - HEART.outMs, inMs: HEART.inMs }); if (p) return put(p.r * g.full, { glow: p.glow, full: p.r >= 1, wave: 1 }); }
    const gone = dt - over - HEART.inMs; if (gone >= 0 && gone < HEART.glowMs) c.glow = (1 - gone / HEART.glowMs) ** 2 * Math.min(1, gone / 30); return c;
  }
  // 按下之後環怎麼收：Perfect 碎成符文；其他目標環淡掉、留一下「你按在這裡」
  function after(t) {
    const R = RHYTHM, ms = t - (hit?.t ?? -Infinity); if (!(ms < R.burstMs)) return null; const q = blank(), best = hit.grade === 'perfect'; q.goal = hit.goal; q.tint = GRADES[hit.grade].tint;
    if (best) { q.burst = Math.max(0, ms) / R.burstMs; q.hot = Math.exp(-ms / 120); } else { q.goalA = 1 - clamp(ms / R.ghostMs); q.ghost = hit.r; q.ghostA = q.goalA; } return q;
  }
  function look(t, size) {
    const ms = t - t0; if (mode === 'off') return null;
    if (mode === 'step') { const p = beatAt(ms, STEP); if (!p) { mode = 'off'; return null; } drums(p, 's', 'step', 'step2', index); return { r: p.r * STEP.reach[index] * size().short, k: 1, glow: p.glow * 0.6, zoom: 1, duck: 0, full: false }; }
    if (mode === 'beat') return chase(ms, size());
    const { full } = size(); if (mode === 'touch') { if (ms >= RHYTHM.hintMs) say(`h${Math.floor((ms - RHYTHM.hintMs) / RHYTHM.hintEvery)}`, hint); const x = clamp(ms / HEART.touchMs), e = 1 - (1 - x) ** 3, shut = from.flip && !calm && x < 1; return { r: calm ? full : shut ? from.r * (1 - e) : mix(from.r, full, e), k: mix(from.k, 1, e), glow: 0, zoom: 1, duck: HEART.duck * e, full: calm || x >= 1, flip: shut ? 1 : 0, core: shut ? from.core : 0, ring: after(t) }; } // 負片在環外面的（乙）：往裡合攏，不是再張開一次
    const x = ms / HEART.backMs; if (x >= 1) { mode = 'off'; return null; } // drop
    return calm ? { r: full, k: from.k * (1 - x), glow: 0, zoom: 1, duck: 0, full: true } : { r: Math.min(from.r, full) * (1 - x ** 2.2), k: from.k, glow: 0, zoom: 1, duck: 0, full: false };
  }
  return {
    mode: () => mode,
    // 可不可以斬；quiet 減少動態；thrifty 省電
    set(on, t, quiet = false, thrifty = false) {
      const changed = quiet !== calm; calm = quiet; eco = thrifty; if (mode === 'touch') return; if (!on) { if (mode === 'beat') { if (shown) enter('drop', t); else mode = 'off'; } return; }
      queued = null; if (changed && mode === 'beat' && shown) { enter('drop', t); return; } if (mode === 'off') begin(t); // 小跳、收回演完再開始
    },
    // 神力過了第 i 關：小跳一次；離上一次太近就等一下、只跳最新的那一關
    step(i, t) { if (calm || eco || (mode !== 'off' && mode !== 'step')) return; queued = { i }; this.tick(t); },
    tick(t) { if (queued && mode === 'off' && t >= last + HEART.gapMs && !aside()) { index = queued.i; queued = null; last = t; enter('step', t); } },
    skip() { queued = null; }, // 神力變少了：記著的那一關不算了
    // 手指按下的那一刻就判定 → { grade 哪一級, dt 差幾毫秒（負＝早；−∞＝還沒開始數） }；null＝這一下不算（休息中被叫醒、這一圈已經 MISS 過、畫面卡住的那一圈按偏了）。
    // 命中：世界馬上停在負片，等玩家畫。MISS：負片退回去，鼓和環照走
    press(t) {
      if (mode === 'touch') return null; if (asleep) { asleep = false; if (mode === 'beat') begin(t); return null; }
      const ms = t - t0 - RHYTHM.lag, at = mode === 'beat' && ms >= 0 ? rhythmAt(ms, tune) : null, dt = at?.dt ?? -Infinity, grade = judge(dt), r = seen?.edgeA > 0 ? seen.edge : 0; if (at) touched = Math.max(touched, at.turn); if (miss) return null;
      if (!GRADES[grade].hit) { if (at && (jam === at.turn || t - t0 - wasMs > tune.step)) return null; if (at) miss = { t, r, at: shown?.r ?? 0, k: shown?.k ?? 0, flip: shown?.flip ?? 0 }; return { grade, dt }; }
      hit = { grade, dt, t, goal, r }; if (dt >= -RHYTHM.great && drum < at.turn * tune.loop + RHYTHM.counts) beat('lub', at.turn ? 1 : 0, Math.max(0, -dt - RHYTHM.lag)); this.touch(t); return { grade, dt }; // 早一點點按：那一下重鼓還沒排，照樣在拍子上響
    },
    forgive() { miss = null; }, // 第二根手指跟著落下：那是兩指轉鏡頭，不是按偏
    phase: t => (mode === 'beat' && !asleep ? rhythmAt(t - t0, tune) : null), // 現在走到這一圈的哪裡（診斷用）
    steady: t => mode === 'touch' || (mode === 'beat' && t < until), // 圈正在縮、判定窗還沒過，或按中了還沒放手（鏡頭正在慢慢停，積著沒換的別在這時跳出來）：這段時間導演不要換鏡（odin-strike-camera.mjs steady）。記的是到幾點：畫面停了也會自己過期，導演不會卡住
    resting: () => asleep,
    ring: t => (tune ? after(t) : null), // 斬擊已經開始了，符文還沒散完：接著畫
    touch(t) { queued = null; if (mode !== 'touch') { last = t; enter('touch', t); } },
    fill(full) { shown = { r: full, k: 1 }; }, // 現在整個畫面是負片（伺服器拒絕、斬擊收回時接著收）
    drop(t) { if (mode === 'off' || mode === 'drop') { if (!shown) return; } enter('drop', t); },
    reset() { mode = 'off'; shown = null; queued = null; said.clear(); asleep = false; },
    at(t, size) { this.tick(t); const c = look(t, size); shown = c && c.k > 0 && c.r > 0.5 ? c : null; seen = c?.ring ?? null; if (c) c.seed = last; return c; }, // seed：每次跳動邊緣長得不一樣
    busy: () => mode !== 'off' || queued !== null, shown: () => shown,
  };
}

// ---- 等級字：按下那一刻跳在主角頭上（DOM，疊在負片與玻璃上面，不擋點擊）----
// ★ 四級一眼分得出來：wide 多寬（畫面短邊的幾成）、ms 停多久、glow 光暈、way 怎麼跳（Perfect 砸下來、Great 彈出來、Good 浮上來、MISS 像果凍晃兩下）
const S = (x, y = x, up = 0) => `translate(-50%,${up}px) scale(${x},${y})`;
export const POP = Object.freeze({
  perfect: { wide: 0.66, ms: 1250, glow: 'rgb(255 190 60 / 95%)', way: [{ transform: S(1.45), opacity: 0.2 }, { transform: S(0.92), opacity: 1, offset: 0.06 }, { transform: S(1.08), offset: 0.12 }, { transform: S(1), offset: 0.19 }, { transform: S(1, 1, -4), opacity: 1, offset: 0.78 }, { transform: S(1.06, 1.06, -24), opacity: 0 }] },
  great: { wide: 0.52, ms: 1000, glow: 'rgb(110 160 255 / 85%)', way: [{ transform: S(0.5), opacity: 0.3 }, { transform: S(1.14), opacity: 1, offset: 0.08 }, { transform: S(1), offset: 0.17 }, { transform: S(1, 1, -4), opacity: 1, offset: 0.74 }, { transform: S(1, 1, -20), opacity: 0 }] },
  good: { wide: 0.42, ms: 900, glow: 'rgb(90 220 130 / 65%)', way: [{ transform: S(0.92, 0.92, 16), opacity: 0.2 }, { transform: S(1), opacity: 1, offset: 0.11 }, { transform: S(1, 1, -3), opacity: 1, offset: 0.7 }, { transform: S(1, 1, -14), opacity: 0 }] },
  miss: { wide: 0.34, ms: 900, glow: 'rgb(255 140 180 / 55%)', way: [{ transform: S(0.6), opacity: 0.3 }, { transform: S(1.28, 0.70, 5), opacity: 1, offset: 0.08 }, { transform: S(0.84, 1.20, -9), offset: 0.21 }, { transform: S(1.10, 0.92, 2), offset: 0.34 }, { transform: S(0.97, 1.03, -2), offset: 0.47 }, { transform: S(1), opacity: 1, offset: 0.72 }, { transform: S(0.96, 0.96, 10), opacity: 0 }] },
});
// 字放哪（hero { x, y 腳, h 人物高 }、w/tall 字的寬高、top 上面留給按鈕與代幣列的高度、lid 有大環時環的上緣：字在環上面）→ { x 中心, y 上緣, k 縮多少 }：永遠完整在畫面裡、不蓋臉
export function popAt({ x, y, h }, w, tall, W, H, top = 100, lid = Infinity) {
  const hat = Math.min(y - h * BODY.hat, lid), mid = clamp(x, w / 2 + 6, W - w / 2 - 6); if (!h || hat - tall - 6 >= top) return { x: mid, y: h ? hat - tall - 6 : H * 0.3, k: 1 }; // 頭頂上方
  const face = h * BODY.head + 10, right = W - x - face - 6, left = x - face - 6, room = Math.max(left, right), k = Math.min(1, room / w); // 鏡頭近、頭頂沒有位置：臉的旁邊，哪邊空放哪邊，放不下就縮小
  if (k >= 0.5) return { x: x + (right >= left ? 1 : -1) * (face + w * k / 2), y: clamp(y - h * (BODY.top + BODY.chin) / 2 - tall * k / 2, top, H - SAFE.bottom - tall * k), k };
  return { x: mid, y: clamp(y - h * BODY.chin + 8, top, H - SAFE.bottom - tall), k: 1 }; // 兩邊都太窄：下巴底下
}
// art：{ word 英文, ink 水墨 } 各四張 { url, ratio 高／寬 }（odin-strike-nebulae.mjs STRIKE_ART.grades）。ready(哪一套)：神力滿了先抓好、解好；到時候還沒好就用文字頂著
export function createPop({ doc, box, mount, art }) {
  const view = doc.defaultView; let root = null, timer = null, set = '', pics = {}, spot = null; const hide = () => { view.clearTimeout(timer); timer = null; root?.remove(); root = spot = null; }; // spot：現在這個字的框
  const plain = (grade, w) => { const e = doc.createElement('div'), c = GRADES[grade].tint.map(v => Math.round(v * 255)).join(' '); e.textContent = set.endsWith('ink') ? GRADES[grade].ink : GRADES[grade].word; e.style.cssText = `font:italic 900 ${w / 3.4}px/1.2 "Arial Black",Impact,"PingFang TC","Microsoft JhengHei",sans-serif;text-align:center;color:rgb(${c});text-shadow:0 0 6px #000,0 2px 0 #000;white-space:nowrap`; return e; };
  return { hide, shown: () => root !== null, box: () => spot, slot(hero, lid) { const b = box(), w = POP.perfect.wide * Math.min(b.w, b.h), tall = w * (pics.perfect?.ratio ?? 0.36), at = popAt(hero, w, tall, b.w, b.h, undefined, lid); return { x: at.x, y: at.y + tall * at.k / 2, w: w * at.k, h: tall * at.k }; }, /* 最大的字會放在哪：引導的短句先讓開，跳字時不用搬 */ free() { hide(); set = ''; pics = {}; }, // box { x, y 中心, w, h }；沒有字＝null。圈的光碰到這一塊就淡掉（odin-strike-notes-paint.mjs word）
    ready(next) { if (next === set) return; set = next; pics = Object.fromEntries(Object.entries(art?.[set] ?? {}).map(([grade, { url, ratio }]) => { const img = new view.Image(); img.alt = GRADES[grade].word; img.src = url; return [grade, { img, ratio }]; })); },
    show(grade, hero, lid) { // 新的一個字直接換掉舊的（連按時不會疊成一團）
      hide(); const b = box(), P = POP[grade], pic = pics[grade], real = Boolean(pic?.img.complete && pic.img.naturalWidth), w = P.wide * Math.min(b.w, b.h), tall = w * (real ? pic.ratio : 0.36), at = popAt(hero, w, tall, b.w, b.h, undefined, lid), e = real ? pic.img : plain(grade, w * at.k); root = doc.createElement('div'); root.className = 'odin-strike-pop'; root.setAttribute('aria-live', 'polite'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z + 1}`; (mount?.() ?? doc.body).append(root); spot = { x: at.x, y: at.y + tall * at.k / 2, w: w * at.k, h: tall * at.k };
      for (const [k, v] of Object.entries({ position: 'absolute', left: `${at.x}px`, top: `${at.y}px`, width: `${w * at.k}px`, height: `${tall * at.k}px`, filter: `drop-shadow(0 0 ${grade === 'perfect' ? 14 : 8}px ${P.glow})` })) e.style.setProperty(k, v); for (const a of e.getAnimations?.() ?? []) a.cancel(); root.append(e); e.animate?.(P.way, { duration: P.ms, easing: 'ease-out', fill: 'both' });
      timer = view.setTimeout(hide, P.ms);
    } };
}

// 引導的短句（使用者 12/25：「維持用劃的 但要有引導字眼 不然玩家永遠不知道要幹嘛」）：字和大小都照「按住」那一個。意思照判定寫：手指落下的那一刻算節奏，圈合上時直接劃＝一個動作完成；連點太早點＝MISS
export const TIPS = Object.freeze({ hold: '按住', ring: '圈合上時，往怪身上劃一刀！', calm: '燈全亮時，往怪身上劃一刀！', slash: '往怪身上劃一刀！', short: '劃長一點', late: '劃一刀才會出招', tap: Object.freeze(['圈合上時點這裡', '再點這裡', '最後點這裡']), none: '附近沒有能打的怪', ms: 2000, graceMs: 2000 }); // calm 減少動態沒有圈在縮；ms 沒出招的原因停多久；graceMs 按中之後放開（或劃太短），多久內再劃都算數
// 收圈的字放哪（上緣）：環的上面，手指擋不到；不蓋臉、不蓋等級字（pop＝它的框）。上面放不下就放下巴、等級字的下面
export function tipTop({ x, y, r }, hero, pop, tall = 26) {
  const top = Math.min(y - r - 24, hero?.h ? hero.y - hero.h * BODY.hat : Infinity) - tall - 6, clash = pop && Math.abs(pop.x - x) < pop.w / 2 + 96 && top < pop.y + pop.h / 2 && top + tall > pop.y - pop.h / 2, up = clash ? pop.y - pop.h / 2 - tall - 4 : top;
  return up >= 48 ? up : Math.max(pop ? pop.y + pop.h / 2 : 0, hero?.h ? hero.y - hero.h * BODY.chin : 0) + 8;
}
// 連點的字放圈底下還是圈上面（回傳離圈心多少）：絕對不蓋臉，其次不蓋還沒點的圈（點過的蓋到一點沒關係）。wide 字的一半寬
export function tapGap({ spots, r }, n, hero, W, H, wide = TIPS.tap[n].length * 11.2 + 6, tall = 26) {
  const [x0, y] = spots[n], x = clamp(x0, wide, W - wide), over = (top, a, b, c, d) => Math.max(0, Math.min(x + wide, b) - Math.max(x - wide, a)) * Math.max(0, Math.min(top + tall, d) - Math.max(top, c)), face = hero?.h ? [hero.x - hero.h * BODY.head, hero.x + hero.h * BODY.head, hero.y - hero.h * BODY.hat, hero.y - hero.h * BODY.chin] : null;
  const cost = gap => { const top = y + gap; return (top < 48 || top > H - 34 ? 1e6 : 0) + (face && over(top, ...face) ? 1e5 : 0) + spots.reduce((s, q, i) => s + (i === n ? 0 : (i < n ? 0.2 : 1) * over(top, q[0] - r, q[0] + r, q[1] - r, q[1] + r)), 0); }, below = r + 12, above = -r - 12 - tall; return cost(above) < cost(below) ? above : below;
}
// at(貼在哪, 哪一句, 往下讓開多少, 就是現在)，null＝收掉。換句才重寫、才量寬度；只換位置就只移動；都沒變就不碰畫面
const GLOW = ['0 0 6px #000,0 1px 3px #000,0 0 14px rgb(170 150 255 / 80%)', '0 0 6px #000,0 1px 3px #000,0 0 16px rgb(255 176 40 / 95%),0 0 5px rgb(255 190 60 / 90%)']; // 平常、就是現在
export function createPress({ doc, box, view = box, mount }) {
  let root = null, was = '', said = '', half = 0, b = null, bright = false; const hide = () => { root?.remove(); root = b = null; was = said = ''; bright = false; };
  return { hide, text: () => said, at(p, text = TIPS.hold, gap = null, lit = false) {
    if (!p) { if (root) hide(); return; } const v = view(), fresh = text !== said || v.w !== b?.w || v.h !== b?.h; if (fresh) b = box(); const k = Math.min(b.w, b.h) / 430;
    if (!root) { root = doc.createElement('div'); root.className = 'odin-strike-press'; root.setAttribute('role', 'status'); root.style.cssText = `position:fixed;left:0;top:0;will-change:transform;pointer-events:none;z-index:${READY.z};font:900 20px/1.3 "PingFang TC","Microsoft JhengHei",sans-serif;letter-spacing:.12em;color:#fff;text-shadow:${GLOW[0]};white-space:nowrap`; (mount?.() ?? doc.body).append(root); }
    if (lit !== bright) { bright = lit; root.style.color = lit ? '#ffe9a0' : '#fff'; root.style.textShadow = GLOW[Number(lit)]; }
    if (fresh) { said = root.textContent = text; half = root.offsetWidth / 2 + 6; } const x = Math.round(b.left + Math.max(half, Math.min(p[0], b.w - half))), y = Math.round(b.top + Math.min(p[1] + (gap ?? 60 * k), b.h - 34)), key = `${x},${y}`; if (key === was) return; was = key;
    root.style.transform = `translate(${x}px,${y}px) translateX(-50%)`;
  } };
}

// 示範的一刀：每次換位置、換方向，不出畫面 → { x, y, angle, length }
export function hintStroke(rnd, W, H) { const m = Math.min(W, H), length = m * (0.52 + 0.2 * rnd()), angle = rnd() * Math.PI * 2, hx = Math.abs(Math.cos(angle)) * length / 2 + 40, hy = Math.abs(Math.sin(angle)) * length / 2 + 60; return { x: mix(Math.min(hx, W / 2), Math.max(W - hx, W / 2), rnd()), y: mix(Math.min(hy, H / 2), Math.max(H - hy, H / 2), rnd()), angle, length }; }
// 從主角往怪最多的那一邊劃過去的一刀：from 主角身上、mobs 打得到的怪。一隻都沒有＝往右上
export function aimStroke([x, y], mobs, W, H) {
  const want = Math.min(W, H) * 0.62, way = mobs.map(m => [m.x - x, m.y - y, Math.hypot(m.x - x, m.y - y)]).filter(v => v[2] > 24).map(([a, b, d]) => [a / d, b / d]), hits = ([a, b]) => mobs.filter(m => { const u = (m.x - x) * a + (m.y - y) * b; return u > 0 && u < want && Math.abs((m.x - x) * b - (m.y - y) * a) < 45; }).length;
  let best = [Math.SQRT1_2, -Math.SQRT1_2], most = 0; for (const v of way) { const n = hits(v); if (n > most) [best, most] = [v, n]; }
  const ex = clamp(x + best[0] * want, 24, W - 24), ey = clamp(y + best[1] * want, 60, H - 60); return { x: (x + ex) / 2, y: (y + ey) / 2, angle: Math.atan2(ey - y, ex - x), length: Math.hypot(ex - x, ey - y) };
}
// 一道光示範劃法：尖尾、頭亮，從一頭滑到另一頭；疊在最上面、不擋點擊（pointer-events: none），滑完就拿掉
export function createHint({ doc, box, mount, rnd = Math.random }) {
  const view = doc.defaultView; let root = null, timer = null;
  const make = (css, parent) => { const e = doc.createElement('div'); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; };
  const hide = () => { view.clearTimeout(timer); timer = null; root?.remove(); root = null; };
  return { hide, shown: () => root !== null, show(stroke = null) { // stroke：指定的一刀（aimStroke）；沒給就隨機
    hide(); const b = box(), s = stroke ?? hintStroke(rnd, b.w, b.h); root = doc.createElement('div'); root.className = 'odin-strike-ready'; root.setAttribute('aria-hidden', 'true'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z}`; (mount?.() ?? doc.body).append(root);
    const e = make(`left:${s.x}px;top:${s.y}px;width:0;height:0;transform:rotate(${s.angle}rad)`, root); e.className = 'odin-strike-hint';
    const comet = make(`left:${-s.length / 2}px;top:-4.5px;width:${s.length * 0.62}px;height:9px;clip-path:polygon(0 50%,78% 0,100% 50%,78% 100%);background:linear-gradient(90deg,transparent,rgb(236 230 255 / 90%) 80%,#fff)`, e), tip = make(`left:${-s.length / 2 - 17}px;top:-17px;width:30px;height:30px;border-radius:50%;border:2px solid rgb(255 255 255 / 75%);background:rgb(255 255 255 / 22%);box-shadow:0 0 18px 3px rgb(170 150 255 / 55%)`, e), way = { duration: 950, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' };
    tip.animate?.([{ transform: 'translateX(0)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${s.length}px)`, opacity: 0 }], way); comet.animate?.([{ transform: `translateX(${-s.length * 0.1}px) scaleX(.05)`, transformOrigin: '0 50%', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translateX(${s.length * 0.38}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 1, offset: 0.9 }, { transform: `translateX(${s.length * 0.44}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 0 }], way);
    timer = view.setTimeout(hide, 1000);
  } };
}
