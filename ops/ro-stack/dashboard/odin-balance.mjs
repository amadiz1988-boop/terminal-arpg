// G8L-211 畫質平衡器（使用者 12/22：「在壓榨效能，然後到不卡，到不死機，到不發燙為原則下…去自動適應…平衡這個效能跟畫質」；計畫 g211-phone-std/BALANCER-PLAN.md，中控審過）。
// 一句話：整個舞台只有一個「現在第幾級」。變慢、或重頭戲（怪群、斷界、暴雨＋玻璃）要來時降，忙完自動回到玩家選的樣子；每個特效只問 amount(項目) 該畫幾成。
// 以前四套各自降、互不知情，三套只降不升：odin-gfx（>45 毫秒、兩個 5 秒窗）、odin-dof（>25）、odin-glass（自己的顯示卡時間）、odin-mob-swarm（<41 格降、≥50 升）。
// 原廠對照：Legacy 只有玩家手動的 /effect、/mineffect、fpslimit（Preferences/Map.js:52、Preferences/Graphics.js:33），沒有依快慢自動調整。做法參考 PoE 的 Dynamic Culling
//   與 RO Survivors 的節流（g211-phone-std/OSS-RESEARCH.md）；狀態機是我們自己的，因為瀏覽器只看得到「每幀隔多久」，看不到顯示卡時間與溫度。
// 長格一律算慢，不拿「一格超過 1 秒」當切到背景（g211-stress FINDINGS 第一節：舊的兩支這樣猜，掉到 1 格時反而完全不降、爬不回來）；真的切背景由舞台聽 visibilitychange 叫 hold()。
// 這個檔不碰畫面：輸入每幀毫秒、現在幾點、發生什麼事，輸出級數與每一項幾成，可以用假時鐘測。
export const BALANCE = Object.freeze({
  last: 4, // 最低一級
  fast: 1000 / 60, locked: 1000 / 30, lockTolerance: 2, lockShare: 0.9, // 目標間隔只有這兩種已知節奏：九成的幀落在 33.3±2＝鎖 30（手機省電模式、沉浸鎖 30）；不拿手機最近的表現當標準
  slowTimes: 1.5, slowMs: 40, heavyTimes: 3, windowMs: 1000, // 慢＝1 秒平均超過目標 1.5 倍，或不論目標一律 >40 毫秒；超過 3 倍一次降兩級
  longMs: 120, longEveryMs: 10000, longLast: 2, // 單格卡住：10 秒內只算一次、最多降一級，光靠它最低到第 2 級（偶發長格不會把畫質降到底）。連續兩格以上都卡＝真的慢，照「慢」處理
  calmMs: 5000, calmShare: 0.02, // 穩定＝5 秒內慢幀不到 2%
  tryMs: Object.freeze([60000, 120000, 240000]), failMs: 10000, proveMs: 30000, // 試升：離上次至少 1 分鐘；10 秒內又慢＝失敗，退回、下次等 2、4 分鐘；撐過 30 秒＝成功，回到 1 分鐘
  crowdIn: 12, crowdOut: 8, crowdOutMs: 5000, // 怪群：≥12 隻開始，少於 8 隻持續 5 秒才算結束（同斷界星霧的規則），在 12 上下跳不會閃
  heat: Object.freeze({ slotMs: 10000, before: 0.01, now: 0.03, restMs: 300000 }), // 發燙的徵兆：同一級、沒有重頭戲，慢幀比例 3 分鐘前不到 1%、最近 1 分鐘超過 3% → 降一級並守 5 分鐘
  downMs: 400, upMs: 800, shadowMs: 200, // 淡出、淡入；影子兩邊都 200
});
// 重頭戲開演時先讓到第幾級（只在手機；斷界不讓，它自己的畫面是定案的，只收被霧蓋住的影子）
export const SHOWS = Object.freeze({ crowd: 1, storm: 1, enter: 2, strike: 0 });
// 每一級每一項畫幾成；欄＝第 0～4 級。順序照兩件事定：省多少（g211-stress 單項成本表 12/22 23:53、主線 0cdf02add，30 隻怪＋雨＋玻璃＋斷界的霧下只關一樣：每格少處理幾個整張畫面／少換幾次畫布）、看不看得出來（同格對照）。
// 介面、傷害數字、自己、正在打的怪、王、危險提示不在表裡＝永遠不動。省不到的不收：樹葉擺動（只少兩個 sin，查表照做，夜裡窗戶也靠它）、雪花花瓣霧團（最多 640 片）。
export const KNOBS = Object.freeze({
  glow: [1, 0, 0, 0, 0], // 技能泛光：2.2／6，最大的一項；野外關掉差 8 階以上的像素只有 0.5～1.1%
  shadow: [1, 0, 0, 0, 0], // 人形影：0.3／1，5 隻和 30 隻一樣重（合成一張遮罩），所以不分「只留誰」，要收就整個收（使用者：大量怪群、斷界時自動消失）
  glassFine: [1, 1, 0, 0, 0], // 玻璃的模糊與散景（整片玻璃 1.3／6，換畫布有四次是它）
  rain: [1, 1, 0.5, 0.5, 0.5], // 雨滴數：0.5／0.5（大雨 2400 滴＝7.2 萬個頂點）；不收到 0，雨突然停太明顯
  dof: [1, 1, 0, 0, 0], // 沉浸的景深：1／1。前面有玻璃或技能光時本來就不畫（odin-dof.mjs layered），所以不單獨佔一級
  glass: [1, 1, 1, 0, 0], // 整片玻璃
  lamps: [1, 1, 1, 1, 0], // 點光源（夜燈、火把）：夜裡每個像素多算最多 8 盞，不多畫也不換畫布。夜晚城鎮、洞穴一眼看得出，放最後
});
// 別人的技能特效同時最多幾個（odin-mob-swarm.mjs；是上限不是比例，不淡）
export const EFFECTS = Object.freeze([140, 140, 70, 25, 25]);
const DURING_STRIKE = new Set(['glow', 'dof', 'lamps']); // 斷界演出中這幾項不往下動：突然變暗玩家看得出，也會改到斷界自己的樣子

// phone：要不要在重頭戲前先讓位（電腦只看實際快慢）。onLevel(級, 原因, 時間)：每次升降叫一次。
export function createBalance({ phone = false, onLevel = () => {} } = {}) {
  const B = BALANCE, shows = new Set(), eased = Object.fromEntries(Object.keys(KNOBS).map(k => [k, 1]));
  let level = 0, base = null; // base：重頭戲開始前那一級，全部結束並穩定後一次還
  let from = null, skip = 0, sum = 0, times = [], calmFrom = null, slow = [], frames = [], longAt = -Infinity, holdUntil = -Infinity; // from：這一秒的起點；times：這一秒每格幾毫秒
  let longRun = 0, trial = null, wait = 0, triedAt = -Infinity, coolUntil = -Infinity, heat = [], fewSince = null, veil = 0, kept = null, last = null; // veil：斷界的霧蓋住地面幾成（收場後留著，等穩定才放）；kept：斷界開演時那一級
  const forget = now => { from = null; sum = 0; times = []; calmFrom = null; slow = []; frames = []; skip = now; };
  const floor = () => (phone ? Math.max(0, ...[...shows].map(kind => SHOWS[kind])) : 0);
  function set(next, why, now) {
    next = Math.min(B.last, Math.max(0, next)); if (next === level) return;
    forget(now + (next > level ? B.downMs : B.upMs)); level = next; heat = []; // 淡完才開始量，不把淡的那段算進去
    onLevel(level, why, now);
  }
  function drop(n, why, now) {
    const back = why === 'slow' && trial && now - trial.at <= B.failMs ? trial.from : 0; trial = null;
    if (back > level) { wait = Math.min(wait + 1, B.tryMs.length - 1); triedAt = now; set(back, 'retry', now); } // 試升失敗：一次退回原來那級，下次等久一點
    else set(level + n, why, now);
  }
  const target = () => (times.filter(ms => Math.abs(ms - B.locked) <= B.lockTolerance).length >= times.length * B.lockShare ? B.locked : B.fast);
  const limit = () => Math.min(target() * B.slowTimes, B.slowMs);
  // 每幀一次：ms＝離上一格多久。切回前景、載圖、開關眼睛那些由 hold() 說不算。
  function frame(ms, now) {
    ease(now); longRun = ms >= B.longMs ? longRun + 1 : 0;
    if (!(ms > 0) || now - ms < holdUntil) { longRun = 0; forget(now); return level; } // 那段時間裡就開始的那一格也不算（切背景回來的第一格）
    if (now < skip) return level;
    if (from === null) { from = now - ms; calmFrom ??= from; }
    const m = Math.min(ms, B.longMs); times.push(ms); sum += m; frames.push(now); // 長格只算 120：一格 500 毫秒不會讓整秒都變慢
    if (times.length > 1 && now - from > B.windowMs) { while (times.length > 1 && now - from - times[0] >= B.windowMs) { from += times[0]; sum -= Math.min(times.shift(), B.longMs); } }
    const top = limit(); if (ms > top) slow.push(now);
    while (frames[0] <= now - B.calmMs) frames.shift(); while (slow[0] <= now - B.calmMs) slow.shift();
    track(ms > top, now);
    if (ms >= B.longMs && now - longAt >= B.longEveryMs) { longAt = now; if (level < B.longLast) { drop(1, 'long', now); return level; } }
    const full = now - from >= B.windowMs * 0.98 && (times.length > 2 || longRun > 1), mean = sum / times.length;
    if (full && mean > top) { drop(mean > target() * B.heavyTimes ? 2 : 1, 'slow', now); if (now >= skip) forget(now); return level; }
    if (now - calmFrom >= B.calmMs && slow.length <= frames.length * B.calmShare) calm(now);
    return level;
  }
  function calm(now) {
    if (trial && now - trial.at >= B.proveMs) { trial = null; wait = 0; }
    if (!shows.size) {
      veil = 0;
      if (base !== null) { const to = base; base = null; if (to < level) { trial = { from: level, at: now }; triedAt = now; set(to, 'back', now); return; } } // 重頭戲的帳一次還；馬上又慢就照試升失敗處理
    }
    if (level <= floor() || trial || now < coolUntil || now - triedAt < B.tryMs[wait]) return; // 打很久的怪群也能試，只是不高過開演時讓的那一級
    triedAt = now; trial = { from: level, at: now }; set(level - 1, 'try', now);
  }
  // 發燙：10 秒一格，留 4 分鐘
  function track(isSlow, now) {
    if (shows.size) { heat = []; return; }
    const H = B.heat, slot = Math.floor(now / H.slotMs); let s = heat.at(-1);
    if (s?.slot !== slot) { heat.push(s = { slot, n: 0, slow: 0 }); if (heat.length > 25) heat.shift(); }
    s.n++; if (isSlow) s.slow++;
    if (heat.length < 24) return;
    const share = list => list.reduce((a, x) => a + x.slow, 0) / Math.max(1, list.reduce((a, x) => a + x.n, 0));
    if (share(heat.slice(0, 6)) < H.before && share(heat.slice(-7, -1)) > H.now) { coolUntil = now + H.restMs; drop(1, 'heat', now); }
  }
  // 重頭戲開演／結束。第一場開演時記下現在這級；全部結束並穩定後一次還。
  function show(kind, on, now) {
    if (shows.has(kind) === Boolean(on)) return;
    if (on) {
      if (!shows.size && base === null) base = level;
      shows.add(kind); if (kind === 'strike') kept = level;
      if (level < floor()) set(floor(), kind, now);
    } else {
      shows.delete(kind); if (kind === 'strike') kept = null;
      if (!shows.size) forget(now); // 穩定 5 秒從結束算起
    }
  }
  function mobs(n, now) {
    if (n >= B.crowdIn) { fewSince = null; show('crowd', true, now); return; }
    if (!shows.has('crowd')) return;
    if (n >= B.crowdOut) { fewSince = null; return; }
    fewSince ??= now; if (now - fewSince >= B.crowdOutMs) { fewSince = null; show('crowd', false, now); }
  }
  const aim = k => { const at = kept !== null && DURING_STRIKE.has(k) ? Math.min(level, kept) : level; const v = KNOBS[k][at]; return k === 'shadow' ? v * (1 - veil) : v; };
  function ease(now) {
    const dt = last === null ? 0 : Math.max(0, now - last); last = now;
    for (const k in eased) { const to = aim(k), v = eased[k]; if (v === to) continue; const ms = k === 'shadow' ? B.shadowMs : to < v ? B.downMs : B.upMs, step = dt / ms; eased[k] = to < v ? Math.max(to, v - step) : Math.min(to, v + step); }
  }
  return {
    frame, show, mobs, amount: k => eased[k], effects: () => EFFECTS[level],
    // 斷界：霧蓋住地面幾成（0～1）。影子跟著收；霧退了也先不回來，等收場後穩定 5 秒才淡回來
    cover(v) { if (shows.has('strike')) veil = Math.min(1, Math.max(veil, v)); },
    hold(ms, now) { holdUntil = Math.max(holdUntil, now + ms); forget(now); heat = []; },
    get level() { return level; }, get shows() { return [...shows]; },
    diagnostics: () => ({ level, base, shows: [...shows], trial: trial && { ...trial }, wait: B.tryMs[wait], amounts: { ...eased } }),
  };
}
