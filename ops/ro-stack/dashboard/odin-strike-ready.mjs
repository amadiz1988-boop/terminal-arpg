// G8L-211 諸神黃昏斷界：神力累積與「可以斬了」的提示（使用者 12/23 R43～R48）。跟著鼓聲，負片從主角身上擴開、再收回來；主角自己一直是彩色的。斬擊一開始也是負片，所以接得上。
// 這支只有時間軸（node 可測）與示範劃法；負片怎麼畫在 odin-strike.mjs pulse（畫面整個畫完之後疊一層，過了這一格就沒有了：任何時候停下來，下一格就是彩色）。
// 累積：神力過 20／40／60／80% 各小跳一次，一次比一次遠、鼓一次比一次重；平常什麼都不畫。滿了而且怪夠多：每 3.2 秒一次心跳，連跳 5 次休息 10 秒再來；休息時一樣可以出招。
// 光敏：每次跳動只進出一次負片，兩次起點至少隔 gapMs；不閃白。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
// ★ 心跳的數值（毫秒）。outMs 第一下鼓：擴開到蓋滿畫面；holdMs 停一拍；inMs 第二下鼓：收回主角；glowMs 收到底主角身上輕輕一亮。everyMs 多久一次、beats 連跳幾次、restMs 休息多久；gapMs 任兩次跳動的起點至少隔多久；
// zoom 停的那一拍鏡頭推近幾成、duck 音樂壓低幾成；hintFrom 第幾次心跳起示範劃法；touchMs 手指碰到多快蓋滿、backMs 收掉多快；calmMs 減少動態時慢慢變、stayMs 停多久（之後一樣休息）
export const HEART = Object.freeze({ outMs: 150, holdMs: 280, inMs: 220, glowMs: 260, everyMs: 3200, beats: 5, restMs: 10000, gapMs: 3000, zoom: 0.012, duck: 0.6, hintFrom: 3, touchMs: 130, backMs: 240, calmMs: 1600, stayMs: 16000 });
// ★ 累積的小跳。at 神力過了幾成；reach 負片擴多遠（畫面短邊的幾成）
export const STEP = Object.freeze({ at: Object.freeze([0.2, 0.4, 0.6, 0.8]), reach: Object.freeze([0.15, 0.30, 0.50, 0.75]), outMs: 170, holdMs: 70, inMs: 260 });
export const READY = Object.freeze({ z: 42 }); // 示範的光疊在哪一層（全螢幕的眼 39～41 之上、視窗之下）

// ---- 抓節奏（樣片；使用者 12/23：「像 osu，一個圈圈收到重疊的時候去按，就是一個 perfect 打擊。我想要做成那樣子，就是負片」「一定要是前三級才能命中…太偏了就直接跳 MISS，能量不要消失，讓他繼續嘗試」）----
// 一輪 loop 拍：3 下輕鼓預告，下一拍就是「斬」（兩環重疊＋重鼓），剩下是空拍。永遠同一個速度、不休息，才學得會；MISS 也不會打斷節拍。
// 環等速縮：osu DrawableHitCircle.cs:94、197 從 4 倍縮到 1 倍、全程線性，所以預判得到；原廠的鎖定圈也是等速縮（LockOnTarget.js:67-75）。縮 1800／1500／1200 毫秒＝osu AR 0／2.5／5（OsuHitObject.cs:37-47）。
// 一輪 3.0～3.2 秒：兩次負片的起點至少隔 3 秒（光敏），MISS 之後最多等 3.2 秒就有下一圈。
export const PACE = Object.freeze({ slow: Object.freeze({ step: 600, loop: 5 }), mid: Object.freeze({ step: 500, loop: 6 }), fast: Object.freeze({ step: 400, loop: 8 }) });
// ★ perfect ±80（osu 最寬的 Great，OsuHitWindows.cs:12；Phigros 的 Perfect 也是 ±80）、great ±160、good ±500（使用者 12/23 放寬）。counts 幾下預告；from 從目標環的幾倍開始；ahead 鼓提早幾毫秒交給聲音時鐘；
// openMs 甲：負片張開到環要多久；shutMs 乙：重疊後環裡那一塊幾毫秒也變負片、holdMs 全負片停到第幾毫秒；missMs MISS 之後負片退多快；ghostMs「你按在這裡」留多久；burstMs 碎成符文多久；idle 空拍時目標環多淡；duck 縮的時候音樂壓低幾成
// ★ 延遲補償（毫秒）：lead 環提早多少畫（螢幕要晚一兩格才真的亮起來；鼓不動），lag 判定中心移多少：−40＝早 40 毫秒算正中（使用者 iPhone 實測 26 次平均早 52；人跟著鼓點按本來就會略早。中控 12/23 裁定，全體玩家一樣，之後看日記再調）。試玩頁用的是同一份
export const RHYTHM = Object.freeze({ lead: 25, lag: -40, counts: 3, from: 4, perfect: 80, great: 160, good: 500, ahead: 120, openMs: 150, shutMs: 90, holdMs: 280, missMs: 240, ghostMs: 520, burstMs: 700, idle: 0.45, duck: 0.35 });
// ★ 四級。hit 命中（全部演長版）；ink 水墨字、word 英文字；tint 顏色（字、「你按在這裡」的環）；buzz 手機震動（iPhone 的瀏覽器不支援）
export const GRADES = Object.freeze({
  perfect: Object.freeze({ hit: true, ink: '神準', word: 'PERFECT', tint: Object.freeze([1, 0.80, 0.28]), buzz: Object.freeze([18, 24, 46]) }),
  great: Object.freeze({ hit: true, ink: '漂亮', word: 'GREAT', tint: Object.freeze([0.62, 0.78, 1]), buzz: 24 }),
  good: Object.freeze({ hit: true, ink: '不錯', word: 'GOOD', tint: Object.freeze([0.55, 0.93, 0.62]), buzz: 14 }),
  miss: Object.freeze({ hit: false, ink: '再來', word: 'MISS', tint: Object.freeze([1, 0.66, 0.78]), buzz: 8 }),
});
// 每次神力集滿抽一組：樣式×速度×字（使用者 12/23：都隨機）。MISS 後重試沿用同一組；連續兩次不會抽到完全相同的一組。判定寬度三種速度都一樣
export const STYLES = Object.freeze(['disc', 'iris', 'ring'].flatMap(kind => Object.keys(PACE).flatMap(pace => ['word', 'ink'].map(set => Object.freeze({ kind, pace, set })))));
export function drawStyle(last = null, rnd = Math.random) { const list = STYLES.filter(s => s !== last); return list[Math.floor(rnd() * list.length)]; }
export const judge = (dt, good = RHYTHM.good) => { const d = Math.abs(dt); return d <= RHYTHM.perfect ? 'perfect' : d <= RHYTHM.great ? 'great' : d <= good ? 'good' : 'miss'; };
// 開始後第 ms 毫秒：第幾輪、這一輪過了幾毫秒 u、離這一輪的「斬」差多少 dt（負＝早）、環縮多久 lead
export function rhythmAt(ms, { step, loop }) { const all = loop * step, lead = RHYTHM.counts * step, turn = Math.floor(ms / all), u = ms - turn * all; return { turn, u, dt: u - lead, lead }; }
// 人在畫面上的比例（量遮罩得到的；h＝引擎給的人物高，含帽子的空間）：頭頂在腳上面 0.86 倍、臉到 0.58 倍、頭半寬 0.12 倍、身體半寬 0.19 倍
const BODY = Object.freeze({ top: 0.86, hat: 0.92, chin: 0.58, mid: 0.43, head: 0.12, half: 0.19 });
export const SAFE = Object.freeze({ top: 140, bottom: 44 }); // 上緣留給瀏海、按鈕、小地圖；下緣留給手機的橫條
// 目標環多大、放哪（css px；hero：腳的位置 x, y 與人物高 h）。大小只看畫面短邊，不跟主角變（忽大忽小就抓不準）；圓心是身體中間（腳在畫面外也一樣），整個環永遠在畫面裡、不壓到按鈕。
// over 0～1：近鏡頭主角大到把環擋住時，環改畫在身上（兩條細線，在臉的下面）
export function goalAt({ x, y, h }, W, H, safe = SAFE) { const r = Math.min(W, H) * 0.2, pad = r * 1.16 + 6; return { r, x: clamp(x, pad, W - pad), y: clamp(y - h * BODY.mid, safe.top + pad, H - safe.bottom - pad), over: clamp((h * BODY.half / r - 0.75) / 0.3) }; }

// 一次跳動開始後第 ms 毫秒：r 擴到幾成（0～1）、glow 主角亮幾成、still 停的那一拍走到哪（0→1→0）；phase：out、hold、in、glow；整個結束＝null
export function beatAt(ms, { outMs, holdMs, inMs } = HEART) {
  const a = ms - outMs, b = a - holdMs, c = b - inMs; if (ms < 0 || c >= HEART.glowMs) return null;
  if (a < 0) return { r: 1 - (1 - ms / outMs) ** 3, glow: 0, still: 0, phase: 'out' }; // 衝擊波：先快後慢
  if (b < 0) return { r: 1, glow: 0, still: Math.sin(Math.PI * a / holdMs), phase: 'hold' };
  if (c < 0) return { r: 1 - (b / inMs) ** 2.2, glow: 0, still: 0, phase: 'in' }; // 被吸回心臟：先慢後快
  return { r: 0, glow: (1 - c / HEART.glowMs) ** 2 * Math.min(1, c / 30), still: 0, phase: 'glow' };
}
// 負片現在多大：set 可不可以斬、step 神力過了第幾關、touch 手指碰了（擴滿停住）、drop 收回主角、reset 立刻沒有。at(毫秒, () => { short 短邊, full 蓋滿要多遠 }；要畫才會問) → { r 半徑 px, k 濃度 0～1, glow, zoom, duck, full }；null＝不用畫。
// beat(name, i, 還要等幾毫秒)：該打鼓了（和負片同一格）：step 小跳、lub 第一下、dub 第二下、count 抓節奏的預告；hint()：該示範劃法了；aside()：現在不要小跳，先記著，可以了再跳最新的那一關
// rhythm：抓節奏 { kind, step 一拍幾毫秒, loop 一輪幾拍, good 不錯的範圍 }；kind＝'disc' 甲（負片是環裡面那一塊，往主角縮）、'iris' 乙（負片在環外面，從四周合攏）、'ring' 丙（只有環，重疊那一下負片才從主角張開）。沒給＝現在的心跳
export function createHeart({ beat = () => {}, hint = () => {}, aside = () => false, rhythm = null } = {}) {
  let lap = null, goal = 0, hit = null, miss = null, drum = -1, seen = null, wasMs = null, jam = null; // 抓節奏：第幾輪、這一輪的目標環多大、命中在哪、這一輪 MISS 在哪、打到第幾拍、上一格畫的環、上一格的時刻、哪一輪畫面卡過
  let mode = 'off', t0 = 0, last = -Infinity, index = 0, from = { r: 0, k: 1 }, calm = false, eco = false, queued = null, shown = null, spent = false; const said = new Set(); // last 上一次跳動的起點；queued 太密、或主畫面不是主角時的小跳：先記著；spent 省電版已經跳過那一次
  const say = (key, call) => { if (!said.has(key)) { said.add(key); call(); } }; // 每一下只叫一次
  const enter = (next, t) => { from = shown ? { r: shown.r, k: shown.k, flip: shown.flip, core: shown.core } : { r: 0, k: calm ? 0 : 1 }; mode = next; t0 = t; drum = -1; lap = wasMs = jam = null; said.clear(); };
  const drums = (p, tag, first, second, i) => { say(`${tag}a`, () => beat(first, i)); if (p.phase === 'in' || p.phase === 'glow') say(`${tag}b`, () => beat(second, i)); }; // 畫面卡一格跳過了某一段：該打的照樣打
  // 抓節奏的這一刻。flip 負片在環外面、core 環裡那一塊變負片幾成、wave 邊緣多霧（越靠近目標越乾淨，才看得準）。
  // ring：goal 目標環半徑、band 帶子半寬＝Perfect 的範圍、edge 縮圈半徑、*A 亮度、hot 重疊那一下多亮、lamp 亮幾段（−1＝不是這種）、ghost 你按在哪、tint 哪一級的顏色、burst 碎了幾成（−1＝沒有）、side 符文在縮圈的外側還是內側、dark 目標環襯暗底（背後是彩色的世界時）
  const blank = () => ({ goal, goalA: 0, band: 0, edge: 0, edgeA: 0, hot: 0, lamp: -1, ghost: 0, ghostA: 0, tint: null, burst: -1, side: rhythm.kind === 'iris' ? 1 : -1, dark: rhythm.kind === 'disc' && !eco && !calm ? 0 : 1 });
  function chase(ms, g) {
    const R = RHYTHM, { step, loop, kind } = rhythm, n = Math.floor((ms + R.ahead) / step), b = n % loop, { turn, u, dt, lead } = rhythmAt(ms + R.lead, rhythm); // 畫的是「看到的那一刻」
    if (wasMs !== null && ms - wasMs > step) jam = turn; wasMs = ms; // 畫面卡住超過一拍：這一圈看不到怎麼縮的，作廢，按偏了也不算 MISS
    if (n > drum) { drum = n; if (b <= R.counts) beat(b < R.counts ? 'count' : 'lub', b < R.counts ? b : 1, Math.max(0, n * step - ms)); } // 提早排進聲音時鐘：不受一格畫面多長影響
    if (turn !== lap) { lap = turn; goal = g.goal; miss = null; if (turn >= 0) last = Math.max(last, t0 + turn * loop * step); } // 環多大一輪只定一次：途中鏡頭推拉，目標不跟著變
    const near = Math.max(0, 1 - (R.from - 1) * dt / lead), edge = goal * near, tail = dt - R.great, q = blank(), c = { r: 0, k: 0, glow: 0, zoom: 1, duck: R.duck * clamp(u / 300) * (1 - clamp(tail / 300)), full: false, flip: 0, core: 0, wave: 0.35 * clamp((near - 1.5) / 2.5), ring: q };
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
    if (mode === 'beat' && rhythm) return chase(ms, size());
    if (mode === 'beat') {
      const loop = HEART.beats * HEART.everyMs + HEART.restMs, u = ms % loop, i = Math.floor(u / HEART.everyMs), turn = Math.floor(ms / loop); if (ms < 0 || i >= HEART.beats) return null; if (eco && (turn || i)) { spent = true; return null; } // 省電：只跳第一次
      last = t0 + turn * loop + i * HEART.everyMs; const p = beatAt(u - i * HEART.everyMs); if (!p) { if (i >= HEART.hintFrom) say(`${turn}-${i}h`, hint); return null; }
      if (!i && p.phase === 'out') for (const key of said) if (!key.startsWith(`${turn}-`)) said.delete(key);
      drums(p, `${turn}-${i}`, 'lub', 'dub', turn ? i + 1 : i); return { r: p.r * size().full, k: 1, glow: p.glow, zoom: 1 + HEART.zoom * p.still, duck: HEART.duck * p.still, full: p.r >= 1 };
    }
    if (mode === 'calm') { const loop = HEART.stayMs + HEART.restMs, u = ms % loop, k = Math.min(1, u / HEART.calmMs, (HEART.stayMs - u) / HEART.calmMs); return k > 0 ? { r: size().full, k, glow: 0, zoom: 1, duck: 0, full: true } : null; } // 減少動態：不收放，慢慢變、停住、慢慢回來
    const { full } = size(); if (mode === 'touch') { const x = clamp(ms / HEART.touchMs), e = 1 - (1 - x) ** 3, shut = from.flip && !calm && x < 1; return { r: calm ? full : shut ? from.r * (1 - e) : mix(from.r, full, e), k: mix(from.k, 1, e), glow: 0, zoom: 1, duck: 0.7 * e, full: calm || x >= 1, flip: shut ? 1 : 0, core: shut ? from.core : 0, ring: rhythm ? after(t) : null }; } // 負片在環外面的（乙）：往裡合攏，不是再張開一次
    const x = ms / HEART.backMs; if (x >= 1) { mode = 'off'; return null; } // drop
    return calm ? { r: full, k: from.k * (1 - x), glow: 0, zoom: 1, duck: 0, full: true } : { r: Math.min(from.r, full) * (1 - x ** 2.2), k: from.k, glow: 0, zoom: 1, duck: 0, full: false };
  }
  return {
    mode: () => mode,
    // 可不可以斬；quiet 減少動態；thrifty 省電
    set(on, t, quiet = false, thrifty = false) {
      const changed = quiet !== calm; calm = quiet; eco = thrifty; if (mode === 'touch') return; if (!on) { queued = queued?.keep ? queued : null; spent = false; if (mode === 'beat' || mode === 'calm') { if (shown) enter('drop', t); else mode = 'off'; } return; }
      const next = quiet && !rhythm ? 'calm' : 'beat'; queued = null; if (spent || mode === next) return; if (changed && shown) { enter('drop', t); return; } if (mode === 'step' || mode === 'drop') return; // 小跳、收回演完再開始
      const early = rhythm ? RHYTHM.lead : 0; enter(next, next === 'calm' ? t : Math.max(t, last + HEART.gapMs) + early); // 環提早 lead 畫：第一圈也從頭開始，兩次負片的起點才真的隔 3 秒
    },
    // 神力過了第 i 關：小跳一次；離上一次太近就等一下、只跳最新的那一關
    step(i, t) { if (calm || eco || (mode !== 'off' && mode !== 'step')) return; queued = { i, keep: true }; this.tick(t); },
    tick(t) { if (queued && mode === 'off' && t >= last + HEART.gapMs && !aside()) { index = queued.i; queued = null; last = t; enter('step', t); } },
    skip() { queued = null; }, // 神力變少了：記著的那一關不算了
    // 手指按下的那一刻就判定（只有抓節奏）→ { grade 哪一級, dt 差幾毫秒（負＝早；−∞＝還沒開始數） }；沒開抓節奏、或這一圈已經 MISS 過＝null。
    // 命中：世界馬上停在負片，等玩家畫。MISS：負片退回去，鼓和環照走
    press(t) {
      if (!rhythm || mode === 'touch') return null; const at = mode === 'beat' ? rhythmAt(t - t0 - RHYTHM.lag, rhythm) : null, dt = at?.dt ?? -Infinity, grade = judge(dt, rhythm.good), r = seen?.edgeA > 0 ? seen.edge : 0;
      if (!GRADES[grade].hit) { if (miss || (at && (jam === at.turn || t - t0 - wasMs > rhythm.step))) return null; if (at) miss = { t, r, at: shown?.r ?? 0, k: shown?.k ?? 0, flip: shown?.flip ?? 0 }; return { grade, dt }; }
      if (miss) return null; hit = { grade, dt, t, goal, r }; if (dt < -RHYTHM.ahead && dt >= -RHYTHM.great) beat('lub', 1, -dt); this.touch(t); return { grade, dt }; // 早一點點按：那一下重鼓還沒排，照樣在拍子上響
    },
    forgive() { miss = null; }, // 第二根手指跟著落下：那是兩指轉鏡頭，不是按偏
    phase: t => (rhythm && mode === 'beat' ? rhythmAt(t - t0, rhythm) : null), // 現在走到這一輪的哪裡（拍樣片、診斷用）
    ring: t => (rhythm ? after(t) : null), // 斬擊已經開始了，符文還沒散完：接著畫
    touch(t) { queued = null; if (mode !== 'touch') { last = t; enter('touch', t); } },
    fill(full) { shown = { r: full, k: 1 }; }, // 現在整個畫面是負片（伺服器拒絕、斬擊收回時接著收）
    drop(t) { if (mode === 'off' || mode === 'drop') { if (!shown) return; } enter('drop', t); },
    reset() { mode = 'off'; shown = null; queued = null; said.clear(); spent = false; },
    at(t, size) { this.tick(t); const c = look(t, size); shown = c && c.k > 0 && c.r > 0.5 ? c : null; seen = c?.ring ?? null; if (c) c.seed = last; return c; }, // seed：每次跳動邊緣長得不一樣
    busy: () => mode !== 'off' || queued !== null, shown: () => shown,
  };
}

// ---- 等級字：按下那一刻跳在主角頭上；Perfect 另外噴代幣飛進上方的代幣列（飛法照 g211-gold-poring odin-gold-show.mjs：先蹦出來停一下，再加速飛過去）----
// ★ 四級一眼分得出來：wide 多寬（畫面短邊的幾成）、ms 停多久、glow 光暈、way 怎麼跳（Perfect 砸下來、Great 彈出來、Good 浮上來、MISS 像果凍晃兩下）
const S = (x, y = x, up = 0) => `translate(-50%,${up}px) scale(${x},${y})`;
export const POP = Object.freeze({
  perfect: { wide: 0.66, ms: 1250, glow: 'rgb(255 190 60 / 95%)', way: [{ transform: S(1.45), opacity: 0.2 }, { transform: S(0.92), opacity: 1, offset: 0.06 }, { transform: S(1.08), offset: 0.12 }, { transform: S(1), offset: 0.19 }, { transform: S(1, 1, -4), opacity: 1, offset: 0.78 }, { transform: S(1.06, 1.06, -24), opacity: 0 }] },
  great: { wide: 0.52, ms: 1000, glow: 'rgb(110 160 255 / 85%)', way: [{ transform: S(0.5), opacity: 0.3 }, { transform: S(1.14), opacity: 1, offset: 0.08 }, { transform: S(1), offset: 0.17 }, { transform: S(1, 1, -4), opacity: 1, offset: 0.74 }, { transform: S(1, 1, -20), opacity: 0 }] },
  good: { wide: 0.42, ms: 900, glow: 'rgb(90 220 130 / 65%)', way: [{ transform: S(0.92, 0.92, 16), opacity: 0.2 }, { transform: S(1), opacity: 1, offset: 0.11 }, { transform: S(1, 1, -3), opacity: 1, offset: 0.7 }, { transform: S(1, 1, -14), opacity: 0 }] },
  miss: { wide: 0.34, ms: 900, glow: 'rgb(255 140 180 / 55%)', way: [{ transform: S(0.6), opacity: 0.3 }, { transform: S(1.28, 0.70, 5), opacity: 1, offset: 0.08 }, { transform: S(0.84, 1.20, -9), offset: 0.21 }, { transform: S(1.10, 0.92, 2), offset: 0.34 }, { transform: S(0.97, 1.03, -2), offset: 0.47 }, { transform: S(1), opacity: 1, offset: 0.72 }, { transform: S(0.96, 0.96, 10), opacity: 0 }] },
});
// 字放哪（hero { x, y 腳, h 人物高 }、w/tall 字的寬高、top 上面留給按鈕與代幣列的高度）→ { x 中心, y 上緣, k 縮多少 }：永遠完整在畫面裡、不蓋臉
export function popAt({ x, y, h }, w, tall, W, H, top = 100) {
  const hat = y - h * BODY.hat, mid = clamp(x, w / 2 + 6, W - w / 2 - 6); if (!h || hat - tall - 6 >= top) return { x: mid, y: h ? hat - tall - 6 : H * 0.3, k: 1 }; // 頭頂上方
  const face = h * BODY.head + 10, right = W - x - face - 6, left = x - face - 6, room = Math.max(left, right), k = Math.min(1, room / w); // 鏡頭近、頭頂沒有位置：臉的旁邊，哪邊空放哪邊，放不下就縮小
  if (k >= 0.5) return { x: x + (right >= left ? 1 : -1) * (face + w * k / 2), y: clamp(y - h * (BODY.top + BODY.chin) / 2 - tall * k / 2, top, H - SAFE.bottom - tall * k), k };
  return { x: mid, y: clamp(y - h * BODY.chin + 8, top, H - SAFE.bottom - tall), k: 1 }; // 兩邊都太窄：下巴底下
}
// art(哪一級) → { url, ratio 高／寬 }；wallet() 現在幾枚代幣；coin 代幣圖；land(第幾枚)：落進代幣列那一刻（叮一聲）
export function createPop({ doc, box, mount, art, wallet = () => 0, coin = '', land = () => {}, rnd = Math.random }) {
  const view = doc.defaultView, timers = new Set(); let root = null, word = null, bar = null, shut = null;
  const make = (css, parent, tag = 'div') => { const e = doc.createElement(tag); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; }, later = (fn, ms) => { const id = view.setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
  const stage = () => { if (root) return root; const b = box(); root = doc.createElement('div'); root.className = 'odin-strike-pop'; root.setAttribute('aria-live', 'polite'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z + 1}`; (mount?.() ?? doc.body).append(root); return root; };
  const hide = () => { for (const id of timers) view.clearTimeout(id); timers.clear(); root?.remove(); root = word = bar = null; };
  const rest = () => { if (!word && !bar && !timers.size) hide(); };
  function pay(n, from) { // n 枚從頭上噴出來，一枚一枚飛進代幣列；代幣列只在這時滑出來，收完 1.5 秒後退回去
    const b = box(), have = wallet(); let got = 0; view.clearTimeout(shut); timers.delete(shut);
    if (!bar) { bar = make('left:50%;top:60px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:5px 14px 5px 8px;border-radius:18px;background:rgb(12 10 24 / 78%);border:1px solid rgb(255 214 110 / 60%);color:#ffeeb0;font:800 18px/1.2 "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', stage()); const i = make('position:static;width:24px;height:24px', bar, 'img'); i.src = coin; i.alt = '代幣'; make('position:static;min-width:2ch', bar, 'b'); bar.animate?.([{ transform: 'translate(-50%,-60px)' }, { transform: 'translate(-50%,0)' }], { duration: 180, easing: 'ease-out', fill: 'both' }); }
    const num = bar.querySelector('b'); num.textContent = have; const plus = make(`left:${from.x}px;top:${from.y}px;transform:translate(-50%,-100%);font:italic 900 34px "Arial Black",Impact,sans-serif;color:#ffd84a;-webkit-text-stroke:1.5px #5a2a00;text-shadow:0 0 12px rgb(255 180 40 / 90%),0 2px 0 #5a2a00`, stage()); plus.textContent = `+${n}`; plus.animate?.([{ transform: 'translate(-50%,-40%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-110%) scale(1.25)', opacity: 1, offset: 0.16 }, { transform: 'translate(-50%,-110%) scale(1)', offset: 0.3 }, { transform: 'translate(-50%,-125%)', opacity: 1, offset: 0.8 }, { transform: 'translate(-50%,-170%)', opacity: 0 }], { duration: 1100, fill: 'both' }); later(() => plus.remove(), 1100);
    const to = { x: b.w / 2 - 22, y: 78 };
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (n > 1 ? (i / (n - 1) - 0.5) * 2.1 : 0) + (rnd() - 0.5) * 0.3, mid = { x: from.x + Math.cos(a) * (110 + rnd() * 50), y: from.y + Math.sin(a) * (90 + rnd() * 50) }, ms = 640 + rnd() * 90, wait = 140 + i * 52, e = make(`left:0;top:0;width:28px;height:28px;margin:-14px 0 0 -14px;opacity:0;filter:drop-shadow(0 0 6px rgb(255 200 80 / 90%))`, stage(), 'img'); e.src = coin; e.alt = '';
      const way = Array.from({ length: 17 }, (_, k) => { const u = k / 16, t = u < 0.3 ? 0.42 * (1 - (1 - u / 0.3) ** 3) : 0.42 + 0.58 * ((u - 0.3) / 0.7) ** 1.9, p = ['x', 'y'].map(q => (1 - t) ** 2 * from[q] + 2 * t * (1 - t) * mid[q] + t * t * to[q]); return { transform: `translate(${p[0]}px,${p[1]}px) scale(${1.15 - 0.35 * u})`, opacity: 1 }; });
      e.animate?.(way, { duration: ms, delay: wait }); later(() => { e.remove(); got++; num.textContent = have + got; land(i); bar?.animate?.([{ transform: 'translate(-50%,0) scale(1.14)' }, { transform: 'translate(-50%,0) scale(1)' }], { duration: 160 }); }, wait + ms); }
    shut = later(() => { const e = bar; bar = null; e?.animate?.([{ transform: 'translate(-50%,0)' }, { transform: 'translate(-50%,-60px)' }], { duration: 220, easing: 'ease-in', fill: 'both' }); later(() => { e?.remove(); rest(); }, 240); }, 140 + n * 52 + 730 + 1500);
  }
  return { hide, shown: () => root !== null, pay,
    show(grade, hero, tokens = 0) { // 新的一個字直接換掉舊的（連按時不會疊成一團）
      const pic = art?.(grade); word?.remove(); word = null; if (!pic) return; const b = box(), P = POP[grade], w = P.wide * Math.min(b.w, b.h), at = popAt(hero, w, w * pic.ratio, b.w, b.h), e = word = make(`left:${at.x}px;top:${at.y}px;width:${w * at.k}px;height:${w * at.k * pic.ratio}px;filter:drop-shadow(0 0 ${grade === 'perfect' ? 14 : 8}px ${P.glow});will-change:transform,opacity`, stage(), 'img'); e.src = pic.url; e.alt = GRADES[grade].word;
      e.animate?.(P.way, { duration: P.ms, easing: 'ease-out', fill: 'both' }); later(() => { e.remove(); if (word === e) word = null; rest(); }, P.ms); if (tokens > 0) pay(tokens, { x: Math.min(b.w - 44, at.x + w * at.k * 0.36), y: at.y + 6 }); // 從字的右上角噴：不和上面中間的代幣列疊在一起
    } };
}

// 示範的一刀：每次換位置、換方向，不出畫面 → { x, y, angle, length }
export function hintStroke(rnd, W, H) { const m = Math.min(W, H), length = m * (0.52 + 0.2 * rnd()), angle = rnd() * Math.PI * 2, hx = Math.abs(Math.cos(angle)) * length / 2 + 40, hy = Math.abs(Math.sin(angle)) * length / 2 + 60; return { x: mix(Math.min(hx, W / 2), Math.max(W - hx, W / 2), rnd()), y: mix(Math.min(hy, H / 2), Math.max(H - hy, H / 2), rnd()), angle, length }; }
// 一道光示範劃法：尖尾、頭亮，從一頭滑到另一頭；疊在最上面、不擋點擊（pointer-events: none），滑完就拿掉
export function createHint({ doc, box, mount, rnd = Math.random }) {
  const view = doc.defaultView; let root = null, timer = null;
  const make = (css, parent) => { const e = doc.createElement('div'); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; };
  const hide = () => { view.clearTimeout(timer); timer = null; root?.remove(); root = null; };
  return { hide, shown: () => root !== null, show() {
    hide(); const b = box(), s = hintStroke(rnd, b.w, b.h); root = doc.createElement('div'); root.className = 'odin-strike-ready'; root.setAttribute('aria-hidden', 'true'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z}`; (mount?.() ?? doc.body).append(root);
    const e = make(`left:${s.x}px;top:${s.y}px;width:0;height:0;transform:rotate(${s.angle}rad)`, root); e.className = 'odin-strike-hint';
    const comet = make(`left:${-s.length / 2}px;top:-4.5px;width:${s.length * 0.62}px;height:9px;clip-path:polygon(0 50%,78% 0,100% 50%,78% 100%);background:linear-gradient(90deg,transparent,rgb(236 230 255 / 90%) 80%,#fff)`, e), tip = make(`left:${-s.length / 2 - 17}px;top:-17px;width:30px;height:30px;border-radius:50%;border:2px solid rgb(255 255 255 / 75%);background:rgb(255 255 255 / 22%);box-shadow:0 0 18px 3px rgb(170 150 255 / 55%)`, e), way = { duration: 950, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' };
    tip.animate?.([{ transform: 'translateX(0)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${s.length}px)`, opacity: 0 }], way); comet.animate?.([{ transform: `translateX(${-s.length * 0.1}px) scaleX(.05)`, transformOrigin: '0 50%', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translateX(${s.length * 0.38}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 1, offset: 0.9 }, { transform: `translateX(${s.length * 0.44}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 0 }], way);
    timer = view.setTimeout(hide, 1000);
  } };
}
