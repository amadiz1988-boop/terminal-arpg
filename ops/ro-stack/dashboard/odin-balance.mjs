// G8L-211 畫質平衡器（使用者 12/22：「在壓榨效能，然後到不卡，到不死機，到不發燙為原則下…去自動適應…平衡這個效能跟畫質」；計畫 g211-phone-std/BALANCER-PLAN.md，中控審過）。
// 一句話：整個舞台只有一個「現在第幾級」。變慢、或重頭戲（怪群、斷界、暴雨＋玻璃）要來時降，忙完自動回到玩家選的樣子；每個特效只問 amount(項目) 該畫幾成。
// 以前四套各自降、互不知情，三套只降不升：odin-gfx（>45 毫秒、兩個 5 秒窗）、odin-dof（>25）、odin-glass（自己的顯示卡時間）、odin-mob-swarm（<41 格降、≥50 升）。
// 原廠對照：Legacy 只有玩家手動的 /effect、/mineffect、fpslimit（Preferences/Map.js:52、Preferences/Graphics.js:33），沒有依快慢自動調整。做法參考 PoE 的 Dynamic Culling
//   與 RO Survivors 的節流（g211-phone-std/OSS-RESEARCH.md）；狀態機是我們自己的，因為瀏覽器只看得到「每幀隔多久」，看不到顯示卡時間與溫度。
// 長格一律算慢，不拿「一格超過 1 秒」當切到背景（g211-stress FINDINGS 第一節：舊的兩支這樣猜，掉到 1 格時反而完全不降、爬不回來）；真的切背景由舞台聽 visibilitychange 叫 hold()。
// 這個檔不碰畫面：輸入每幀毫秒、現在幾點、發生什麼事，輸出級數與每一項幾成，可以用假時鐘測。
export const BALANCE = Object.freeze({
  last: 5, // 最低一級
  fast: 1000 / 60, locked: 1000 / 30, // 目標間隔只有這兩種已知節奏，不拿手機最近的表現當標準
  lockSpread: 8, lockShare: 0.8, lockTolerance: 2, // 鎖 30（手機低電量模式）＝最近 5 秒八成以上的格落在 33.3±8、那些格的平均離 33.3 不到 2：主執行緒忙，每格開工早晚幾毫秒是常態，平均會抵銷；16.7／50 交替不算
  quickMs: 22, quickRun: 5, quickForMs: 20000, // 連續 5 格 ≤22 毫秒＝這支手機沒鎖：之後 20 秒內掉到 30 格是撐不住，照 60 格算慢；收到最低還是 30 才認成鎖
  slowTimes: 1.65, slowMs: 40, heavyTimes: 3, windowMs: 1000, // 慢＝1 秒平均超過目標 1.65 倍（60 格的是 27.5 毫秒＝36 格；不取 1.5 倍，因為 25.0 剛好是 120 赫茲手機跑 40 格、26.7 是 75 赫茲螢幕的節奏，會在線上跳）；超過 3 倍一次降兩級。鎖 30 的另加底線：5 秒平均 >40 毫秒（一秒只有 30 格，零星掉 5 格就會過線，所以看 5 秒）
  longMs: 500, capMs: 120, longEveryMs: 10000, longLast: 1, // 單格卡住（500：g211-stress 包 B；再短的多半是第一次編譯、解圖，和畫質無關）：10 秒內只算一次、最多降一級，光靠它最低到第 1 級，一格就滿 1 秒的（整整一秒沒畫面）到第 2 級：怪群時手機已經在第 1 級，等第二格就超過 2 秒了。算平均時一格最多當 120。連續兩格以上都卡＝真的慢，照「慢」處理
  calmMs: 5000, calmShare: 0.15, // 穩定＝5 秒內慢幀不到 15%。真手機平常每秒就會掉幾格（和畫質無關），門檻太嚴會永遠回不來；回去之後 10 秒內沒有一樣穩就退回
  failMs: 10000, proveMs: 60000, tryMs: Object.freeze([60000, 120000, 240000]), // 順了就一次回到變慢前那一級；10 秒內又慢、或滿 10 秒時不穩＝失敗，退回；失敗過才要等：1、2、4 分鐘試一級，試成功（撐過 10 秒）就接著試下一級。撐過 1 分鐘＝沒事了，重新算
  quickMax: 2, quickSpanMs: 180000, // 一次還到底，3 分鐘最多 2 次（每隔半分鐘卡一陣的，不要一直來回）
  tailMs: 400, burstMs: 3000, burstRun: 4, // 慢的那一秒，最後 0.4 秒也要還在慢（一陣卡頓已經過去就不必收）；已經收了一點、又來一陣新的慢：要連續 3 秒半才再往下收，不讓一陣一陣的卡頓一路疊到底
  gain: 0.08, // 收了沒變快：連收兩級以上（或到底）每格時間沒少到這個比例＝卡的不是畫質（處理器、載入），全部還回去，1、2、4 分鐘內不再因為慢往下收
  crowdIn: 12, crowdOut: 8, crowdOutMs: 5000, // 怪群：≥12 隻開始，少於 8 隻持續 5 秒才算結束（同斷界星霧的規則），在 12 上下跳不會閃
  heat: Object.freeze({ slotMs: 10000, before: 0.01, now: 0.03, restMs: 300000 }), // 發燙的徵兆：同一級、沒有重頭戲，慢幀比例 3 分鐘前不到 1%、最近 1 分鐘超過 3% → 降一級並守 5 分鐘
  downMs: 400, upMs: 800, shadowMs: 200, // 淡出、淡入；影子兩邊都 200
});
// 重頭戲開演時先讓到第幾級（只在手機）。斷界不讓：它自己的畫面是定案的，而且要 12 隻以上才能出招，手機那時已經因為怪群讓了
// load：開頁、換圖後那段（odin-balance-feed.mjs），什麼都不先讓；那段收掉的，載完穩定了一次還
export const SHOWS = Object.freeze({ crowd: 2, storm: 2, enter: 3, strike: 0, load: 0 });
// 每一級每一項畫幾成；欄＝第 0～5 級，一級只少一點（使用者 12/23：「一點一點的降低效能，而不是全部就是變成不見」）。順序照兩件事定：省多少（g211-phone-std REPORT 成本表：
// 世界樹夜雨抬頭、電腦顯示卡同一頁交錯量）、看不看得出來（同格對照）。泛光、人形影分不了段：少畫一點照樣要跑那幾趟，要收就整個收（淡掉）。
// 介面、傷害數字、自己、正在打的怪、王、危險提示、玻璃上的水珠不在表裡＝永遠都在（水珠：使用者 12/23「抬高視角後整片不見」，以前第 3 級整片玻璃收到 0）。省不到的不收：樹葉擺動（只少兩個 sin，查表照做，夜裡窗戶也靠它）、雪花花瓣霧團（最多 640 片）。
export const KNOBS = Object.freeze({
  glow: [1, 1, 0, 0, 0, 0], // 技能泛光：7%（怪群放技能時最大的一項）；野外關掉差 8 階以上的像素只有 0.5～1.1%
  shadow: [1, 1, 0, 0, 0, 0], // 人形影：5～8%，5 隻和 30 隻一樣重（合成一張遮罩），所以不分「只留誰」（使用者：大量怪群、斷界時自動消失）
  glassFine: [1, 0.6, 0.3, 0, 0, 0], // 玻璃上的細水珠：一級少一點，最少剩四成多、大水滴不做色散（同「省電」那一級，每顆的樣子不變）
  rain: [1, 0.85, 0.7, 0.6, 0.5, 0.5], // 雨滴數（大雨 2400 滴＝7.2 萬個頂點）；不收到 0，雨突然停太明顯
  dof: [1, 1, 0, 0, 0, 0], // 沉浸的景深：前面有玻璃或技能光時本來就不畫（odin-dof.mjs layered），洞穴裡才有
  glassAir: [1, 1, 1, 0.5, 0, 0], // 玻璃上的薄霧、光暈、水珠的影子：10%；半成時隔一格才重畫那兩張小圖，0 就不畫
  lamps: [1, 1, 1, 0.66, 0.41, 0.25], // 點光源（夜燈、火把）：5～12%，跟盞數成正比：12 → 8 → 5 → 3 盞，留主角最近的（整個關掉，主角身邊就黑了；使用者 12/23）
});
const NAMES = Object.keys(KNOBS); // 逐項走都用這個，不用 for…in：別人在 Object.prototype 上留一個東西就會走到不存在的項目，每格丟錯、畫面停住
// 別人的技能特效同時最多幾個（odin-mob-swarm.mjs；是上限不是比例，不淡）
export const EFFECTS = Object.freeze([140, 140, 100, 70, 40, 25]);
const DURING_STRIKE = new Set(['glow', 'dof', 'lamps']); // 斷界出招中（手指按下到演完）這幾項不往下動：突然變暗玩家看得出，也會改到斷界自己的樣子

// phone：要不要在重頭戲前先讓位（電腦只看實際快慢）。onLevel(級, 原因, 時間, 那一秒平均幾毫秒；單格卡住的是那一格幾毫秒)：每次升降叫一次。
export function createBalance({ phone = false, onLevel = () => {} } = {}) {
  const B = BALANCE, shows = new Set(), eased = Object.fromEntries(NAMES.map(k => [k, 1]));
  let level = 0, base = null; // base：重頭戲開始前那一級，全部結束並穩定後一次還
  let from = null, skip = 0, sum = 0, quick = 0, quickAt = -Infinity, times = [], calmFrom = null, slow = [], frames = [], longAt = -Infinity, holdUntil = -Infinity; // from：這一秒的起點；times：這一秒每格幾毫秒
  // wait：試升失敗過幾次（-1 沒有）；ref：這一陣慢開始時 { 哪級, 平均幾毫秒 }；quicks：最近幾次一次還到底；deaf：收了沒用，到這時候之前不因為慢往下收
  let latest = null, longRun = 0, lone = false, trial = null, wait = -1, triedAt = -Infinity, coolUntil = -Infinity, ref = null, quicks = [], deaf = -Infinity, numb = 0, doubt = -Infinity, doubts = 0, droppedAt = -Infinity, heat = [], fewSince = null, kept = null, last = null; // kept：斷界出招時那一級
  const forget = now => { from = null; sum = 0; times = []; calmFrom = null; slow = []; frames = []; skip = now; };
  const floor = () => (phone ? Math.max(0, ...[...shows].map(kind => SHOWS[kind])) : 0);
  function set(next, why, now) {
    next = Math.min(B.last, Math.max(0, next)); if (next === level) return; const ms = why === 'long' ? latest : times.length ? sum / times.length : null;
    forget(now + (next > level ? B.downMs : B.upMs)); level = next; heat = []; // 淡完才開始量，不把淡的那段算進去
    onLevel(level, why, now, ms);
  }
  const longer = () => { wait = Math.min(wait + 1, B.tryMs.length - 1); };
  // 收了沒用：每格時間沒少多少。連收兩級就看得出來；剛好停在 30 格的要看到底（畫面更新是一格一格的，差一點點才跳得到 60）。怪群、暴雨時不判：那時本來就忽輕忽重
  const useless = pace => ref !== null && !shows.size && pace > ref.ms * (1 - B.gain) && (level === B.last || (level - ref.level >= 2 && Math.abs(pace - B.locked) > B.lockTolerance));
  function drop(n, why, now, pace) {
    const up = trial; trial = null; droppedAt = now;
    if (why === 'heat') { base = null; set(level + n, why, now); return; }
    if (why === 'slow' && up && !up.held) { longer(); triedAt = now; droppedAt = -Infinity; if (!shows.size) base = null; set(up.from, 'retry', now); return; } // 升上去馬上又慢：一次退回原來那級，下次等久一點
    if (why === 'slow') {
      if (useless(pace)) { deaf = now + B.tryMs[Math.min(numb++, B.tryMs.length - 1)]; const to = ref.level; ref = null; base = null; set(to, 'cpu', now); return; }
      ref ??= { level, ms: pace };
    }
    quicks = quicks.filter(t => now - t < B.quickSpanMs);
    if (!shows.size && base === null) { if (now - triedAt >= B.proveMs || quicks.length < B.quickMax) base = level; else longer(); } // 新的一陣慢：順了一次還到這一級；三分鐘內還過兩次了＝不是一陣而已，照失敗算
    set(level + n, why, now);
  }
  function target(now) {
    if (now - quickAt < B.quickForMs) return B.fast;
    const near = frames.filter(([, ms]) => Math.abs(ms - B.locked) <= B.lockSpread), mean = near.reduce((a, [, ms]) => a + ms, 0) / near.length;
    return near.length >= frames.length * B.lockShare && Math.abs(mean - B.locked) <= B.lockTolerance ? B.locked : B.fast;
  }
  const tail = now => { let n = 0, all = 0; for (let i = frames.length - 1; i >= 0 && (n === 0 || frames[i][0] > now - B.tailMs); i--) { n++; all += Math.min(frames[i][1], B.capMs); } return all / n; };
  const seen = (ms, now) => { quick = ms <= B.quickMs ? quick + 1 : 0; if (quick >= B.quickRun) quickAt = now; return quickAt === now; }; // 還沒開始畫時也能叫（odin-balance-feed.mjs）
  // 每幀一次：ms＝離上一格多久。切回前景、載圖、開關眼睛那些由 hold() 說不算。
  function frame(ms, now) {
    latest = ms; ease(now); seen(ms, now); longRun = ms >= B.longMs ? longRun + 1 : 0;
    if (!(ms > 0) || now - ms < holdUntil) { longRun = 0; forget(now); return level; } // 那段時間裡就開始的那一格也不算（切背景回來的第一格）
    if (now < skip) return level;
    if (lone && ms < B.longMs) { from = null; sum = 0; times = []; } lone = false; // 上一格是單獨卡住的：不進平均（停 1.2 秒後那一秒只剩三格，平均會被它一格拉過線）
    if (from === null) { from = now - ms; calmFrom ??= from; }
    times.push(ms); sum += Math.min(ms, B.capMs); frames.push([now, ms]); // 長格只算 120：一格 500 毫秒不會讓整秒都變慢
    if (times.length > 1 && now - from > B.windowMs) { while (times.length > 1 && now - from - times[0] >= B.windowMs) { from += times[0]; sum -= Math.min(times.shift(), B.capMs); } }
    while (frames[0][0] <= now - B.calmMs) frames.shift(); while (slow[0] <= now - B.calmMs) slow.shift();
    const beat = target(now), late = ms > beat * B.slowTimes; if (late) slow.push(now);
    track(late, now);
    if (ms >= B.longMs && now - longAt >= B.longEveryMs) { longAt = now; if (level < Math.max(B.longLast, floor()) + (ms >= B.windowMs ? 1 : 0)) drop(1, 'long', now); else lone = true; return level; }
    const full = now - from >= B.windowMs * 0.98 && (times.length > 2 || longRun > 1), mean = sum / times.length;
    const weary = beat === B.locked && now - frames[0][0] >= B.calmMs * 0.9 && frames.reduce((a, [, x]) => a + Math.min(x, B.capMs), 0) > frames.length * B.slowMs;
    if ((full && mean > beat * B.slowTimes && tail(now) > beat * B.slowTimes) || weary) {
      doubts = now - doubt > B.windowMs * 1.6 ? 1 : doubts + 1; doubt = now;
      const fresh = level > floor() && now - droppedAt > B.burstMs && !(trial && !trial.held) && doubts < B.burstRun; // 已經收了一點、又來一陣新的：再看
      if (!fresh && now >= deaf) drop(mean > beat * B.heavyTimes ? 2 : 1, 'slow', now, (now - from) / times.length); // 比有沒有變快用真的平均：一格 300 毫秒的，截成 120 就看不出差別
      if (now >= skip) forget(now); return level;
    }
    if (trial && !trial.held && now - trial.at >= B.failMs) { if (slow.length > frames.length * B.calmShare) { drop(1, 'slow', now); return level; } trial.held = true; }
    if (now - calmFrom >= B.calmMs && slow.length <= frames.length * B.calmShare) calm(now);
    return level;
  }
  function rise(to, why, now) { triedAt = now; trial = { from: level, at: now, held: false }; set(to, why, now); }
  function calm(now) {
    ref = null; if (now >= deaf) numb = 0; if (trial?.held && now - trial.at >= B.proveMs) { trial = null; wait = -1; }
    if (!shows.size && base !== null) { const to = base; base = null; if (to < level) { quicks.push(now); rise(to, 'back', now); return; } } // 重頭戲的帳、這一陣慢收掉的，一次還；馬上又慢就照試升失敗處理
    if (level <= floor() || now < coolUntil || (trial && !trial.held) || (!trial && wait >= 0 && now - triedAt < B.tryMs[wait])) return; // 打很久的怪群也能試，只是不高過開演時讓的那一級
    rise(level - 1, 'try', now);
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
  const aim = k => { const at = kept !== null && DURING_STRIKE.has(k) ? Math.min(level, kept) : level; return KNOBS[k][at]; };
  function ease(now) {
    const dt = last === null ? 0 : Math.max(0, now - last); last = now;
    for (const k of NAMES) { const to = aim(k), v = eased[k]; if (v === to) continue; const ms = k === 'shadow' ? B.shadowMs : to < v ? B.downMs : B.upMs, step = dt / ms; eased[k] = to < v ? Math.max(to, v - step) : Math.min(to, v + step); }
  }
  return {
    frame, seen, show, mobs, amount: k => eased[k], effects: () => EFFECTS[level],
    hold(ms, now) { holdUntil = Math.max(holdUntil, now + ms); forget(now); heat = []; },
    get idle() { return Object.values(eased).every(v => v === 1); }, // 完全沒在收（淡也淡完了）
    get level() { return level; }, get shows() { return [...shows]; },
    diagnostics: () => ({ level, base, shows: [...shows], trial: trial && { ...trial }, wait: wait < 0 ? 0 : B.tryMs[wait], amounts: { ...eased } }),
  };
}
