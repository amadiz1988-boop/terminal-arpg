// G8L-211 畫質平衡器（使用者 12/22：「在壓榨效能，然後到不卡，到不死機，到不發燙為原則下…去自動適應…平衡這個效能跟畫質」；計畫 g211-phone-std/BALANCER-PLAN.md，中控審過）。
// 一句話：整個舞台只有一個「現在第幾級」。變慢、或重頭戲（怪群、斷界、暴雨＋玻璃）要來時降，忙完自動回到玩家選的樣子；每個特效只問 amount(項目) 該畫幾成。
// 以前四套各自降、互不知情，三套只降不升：odin-gfx（>45 毫秒、兩個 5 秒窗）、odin-dof（>25）、odin-glass（自己的顯示卡時間）、odin-mob-swarm（<41 格降、≥50 升）。
// 原廠對照：Legacy 只有玩家手動的 /effect、/mineffect、fpslimit（Preferences/Map.js:52、Preferences/Graphics.js:33），沒有依快慢自動調整。做法參考 PoE 的 Dynamic Culling
//   與 RO Survivors 的節流（g211-phone-std/OSS-RESEARCH.md）；狀態機是我們自己的，因為瀏覽器只看得到「每幀隔多久」，看不到顯示卡時間與溫度。
// 長格一律算慢，不拿「一格超過 1 秒」當切到背景（g211-stress FINDINGS 第一節：舊的兩支這樣猜，掉到 1 格時反而完全不降、爬不回來）；真的切背景由舞台聽 visibilitychange 叫 hold()。
// 這個檔不碰畫面：輸入每幀毫秒、現在幾點、發生什麼事，輸出級數與每一項幾成，可以用假時鐘測。
export const BALANCE = Object.freeze({
  last: 4, // 最低一級
  fast: 1000 / 60, locked: 1000 / 30, // 目標間隔只有這兩種已知節奏，不拿手機最近的表現當標準
  lockSpread: 8, lockShare: 0.8, lockTolerance: 2, // 鎖 30（手機低電量模式）＝最近 5 秒八成以上的格落在 33.3±8、那些格的平均離 33.3 不到 2：主執行緒忙，每格開工早晚幾毫秒是常態，平均會抵銷；16.7／50 交替不算
  quickMs: 22, quickRun: 5, quickForMs: 20000, // 連續 5 格 ≤22 毫秒＝這支手機沒鎖：之後 20 秒內掉到 30 格是撐不住，照 60 格算慢；收到最低還是 30 才認成鎖
  slowTimes: 1.65, slowMs: 40, windowMs: 1000, gapMs: 3000, // 慢＝1 秒平均超過目標 1.65 倍（60 格的是 27.5 毫秒＝36 格；不取 1.5 倍，因為 25.0 剛好是 120 赫茲手機跑 40 格、26.7 是 75 赫茲螢幕的節奏，會在線上跳）。一次只降一級、離上一次降至少 3 秒（使用者 12/23：「一點一點的降低效能」；那天 iPhone 上 2.8 秒掉了三級）；連續兩格都卡 500 毫秒以上＝整整一秒沒畫面，才不等、一次兩級。鎖 30 的另加底線：5 秒平均 >40 毫秒（一秒只有 30 格，零星掉 5 格就會過線，所以看 5 秒）
  longMs: 500, capMs: 120, longEveryMs: 10000, longLast: 1, // 單格卡住（500：g211-stress 包 B；再短的多半是第一次編譯、解圖，和畫質無關）：10 秒內只算一次、最多降一級，光靠它最低到第 1 級，一格就滿 1 秒的（整整一秒沒畫面）到第 2 級：怪群時手機已經在第 1 級，等第二格就超過 2 秒了。算平均時一格最多當 120。連續兩格以上都卡＝真的慢，照「慢」處理
  calmMs: 5000, calmShare: 0.15, // 穩定＝5 秒內慢幀不到 15%。真手機平常每秒就會掉幾格（和畫質無關），門檻太嚴會永遠回不來；回去之後 10 秒內沒有一樣穩就退回
  tryMs: Object.freeze([60000, 120000, 240000]), failMs: 10000, proveMs: 60000, // 試升：離上次試升、上次因為慢而降，都至少 1 分鐘；10 秒內又慢、或滿 10 秒時不穩＝失敗，退一級（還慢再退）、下次等 2、4 分鐘；撐過 1 分鐘＝成功，回到 1 分鐘；沒撐滿就又慢也算失敗（抬頭低頭來回的人，每撐 30 秒就算成功的話會一直升升降降）
  crowdIn: 12, crowdOut: 8, crowdOutMs: 5000, // 怪群：≥12 隻開始，少於 8 隻持續 5 秒才算結束（同斷界星霧的規則），在 12 上下跳不會閃
  heat: Object.freeze({ slotMs: 10000, before: 0.01, now: 0.03, restMs: 300000 }), // 發燙的徵兆：同一級、沒有重頭戲，慢幀比例 3 分鐘前不到 1%、最近 1 分鐘超過 3% → 降一級並守 5 分鐘
  downMs: 400, upMs: 800, shadowMs: 200, // 淡出、淡入；影子兩邊都 200
});
// 重頭戲開演時先讓到第幾級（只在手機）。斷界不讓：它自己的畫面是定案的，而且要 12 隻以上才能出招，手機那時已經因為怪群讓了一級
// load：開頁、換圖後那段（odin-balance-feed.mjs），什麼都不先讓；那段收掉的，載完穩定了一次還
export const SHOWS = Object.freeze({ crowd: 1, storm: 1, enter: 2, strike: 0, load: 0 });
// 每一級每一項畫幾成；欄＝第 0～4 級。順序照兩件事定：省多少（g211-stress 單項成本表 12/22 23:53、主線 0cdf02add，30 隻怪＋雨＋玻璃＋斷界的霧下只關一樣：每格少處理幾個整張畫面／少換幾次畫布）、看不看得出來（同格對照）。
// 介面、傷害數字、自己、正在打的怪、王、危險提示、玻璃上的水珠不在表裡＝永遠都在（水珠：使用者 12/23「抬高視角後整片不見」，以前第 3 級整片玻璃收到 0）。省不到的不收：樹葉擺動（只少兩個 sin，查表照做，夜裡窗戶也靠它）、雪花花瓣霧團（最多 640 片）。
export const KNOBS = Object.freeze({
  glow: [1, 0, 0, 0, 0], // 技能泛光：2.2／6，最大的一項；野外關掉差 8 階以上的像素只有 0.5～1.1%
  shadow: [1, 0, 0, 0, 0], // 人形影：0.3／1，5 隻和 30 隻一樣重（合成一張遮罩），所以不分「只留誰」，要收就整個收（使用者：大量怪群、斷界時自動消失）
  glassFine: [1, 1, 0, 0, 0], // 玻璃上的細水珠少一半多、大水滴不做色散（同「省電」那一級，每顆的樣子不變）
  rain: [1, 1, 0.5, 0.5, 0.5], // 雨滴數：0.5／0.5（大雨 2400 滴＝7.2 萬個頂點）；不收到 0，雨突然停太明顯
  stone: [1, 1, 0, 0, 0], // 城鎮地面的凹凸（odin-gfx-look.mjs）：每個地面點多讀一次小圖、多幾十個指令，城鎮新畫面裡最貴的一項；收掉只是地磚變平。第 4 級還是慢，那張圖整個退回舊畫面（odin-gfx.mjs retreat）
  card: [1, 1, 0, 0, 0], // 主角橫幅（odin-hero-field.mjs）：大橫幅、大圖和按鈕的光掃收掉，只留小條；怪群一來手機就在第 1 級，那時還不收
  seam: [1, 0, 0, 0, 0], // 地磚接縫上的窄條（odin-ground-seams.mjs）：每格多畫一筆，約 0.2 毫秒；一降級就先收（中控 12/25），慢慢淡掉，收掉只是看得到格線
  dof: [1, 1, 0, 0, 0], // 沉浸的景深：1／1。前面有玻璃或技能光時本來就不畫（odin-dof.mjs layered），所以不單獨佔一級
  ridge: [1, 1, 1, 0, 0], // 地平線上的遠山（odin-ridge.mjs）：只在平視時畫一條；第 3 級慢慢淡掉，剩乾淨的天空
  clouds: [1, 1, 1, 0, 0], // 天上的雲飄（odin-clouds.mjs）：平視時天空每個點多算一點、接力時多讀一次照片；收的時候慢慢淡回不動的照片、只讀一次
  glassAir: [1, 1, 1, 0, 0], // 玻璃上的薄霧、光暈、水珠的影子：雨天每格少兩趟小圖、換兩次畫布，合成那一趟少讀三張圖
  touch: [1, 0.5, 0, 0, 0], // 雨、沙、雪碰到人的反應（odin-gfx-touch.mjs；中控 12/24：第 1 級先減量、第 2 級起關）
  sealife: [1, 0.5, 0, 0, 0], // 海底洞窟（odin-undersea.mjs）：頭頂的生物先剩一隻、再收掉；水裡的微粒跟著少到一半
  seacast: [1, 1, 0, 0, 0], // 地面流動的光紋、生物落下來的影子
  undersea: [1, 1, 1, 0, 0], // 整套水：還是慢就慢慢淡回原廠的樣子；最後一級照規矩只收燈
  lamps: [1, 1, 1, 1, 0.25], // 點光源（夜燈、火把）：夜裡每個像素多算最多 12 盞，不多畫也不換畫布。夜晚城鎮、洞穴一眼看得出，放最後，而且留最近的 3 盞（整個關掉，主角身邊就黑了；使用者 12/23）
  sea: [1, 1, 0.4, 0.4, 0.4], // 海面（odin-sea.mjs）：第 2 級海況最高到「有浪」（風再大也不起大浪）。不換回原廠水：玩家看到的是「新海面八秒後不見了」（12/26）
  spray: [1, 1, 1, 0.4, 0.4], // 浪拍碼頭的白水：第 3 級起只剩大的浪濺得起來（白沫剩三成、水花矮一半）；水裡的倒影、光紋、第二層泡沫跟著淡掉。海面自己用一兩秒慢慢跟上，浪一直都在
  dots: [1, 1, 1, 1, 0], // 場景的畫素倍率（odin-balance-feed.mjs createDots，預設關，?dots=new 才開）：3 倍手機第 4 級改 2.5 倍，少三成的點。不淡，什麼時候換由那邊挑
});
const NAMES = Object.keys(KNOBS); // 逐項走都用這個，不用 for…in：別人在 Object.prototype 上留一個東西就會走到不存在的項目，每格丟錯、畫面停住
// 別人的技能特效同時最多幾個（odin-mob-swarm.mjs；是上限不是比例，不淡）
export const EFFECTS = Object.freeze([140, 140, 70, 25, 25]);
const DURING_STRIKE = new Set(['glow', 'dof', 'lamps']); // 斷界出招中（手指按下到演完）這幾項不往下動：突然變暗玩家看得出，也會改到斷界自己的樣子

// phone：要不要在重頭戲前先讓位（電腦只看實際快慢）。onLevel(級, 原因, 時間, 那一秒平均幾毫秒；單格卡住的是那一格幾毫秒)：每次升降叫一次。
export function createBalance({ phone = false, onLevel = () => {} } = {}) {
  const B = BALANCE, shows = new Set(), eased = Object.fromEntries(NAMES.map(k => [k, 1]));
  let level = 0, base = null; // base：重頭戲開始前那一級，全部結束並穩定後一次還
  let from = null, skip = 0, sum = 0, quick = 0, quickAt = -Infinity, times = [], calmFrom = null, slow = [], frames = [], longAt = -Infinity, holdUntil = -Infinity; // from：這一秒的起點；times：這一秒每格幾毫秒
  let latest = null, longRun = 0, lone = false, trial = null, wait = 0, triedAt = -Infinity, coolUntil = -Infinity, heat = [], fewSince = null, kept = null, last = null, downAt = -Infinity, pinned = null; // kept：斷界出招時那一級；downAt：上一次往下是什麼時候；pinned：手機一鍵實測鎖住的那幾項（odin-fxprobe.mjs）
  const forget = now => { from = null; sum = 0; times = []; calmFrom = null; slow = []; frames = []; skip = now; };
  const floor = () => (phone ? Math.max(0, ...[...shows].map(kind => SHOWS[kind])) : 0);
  function set(next, why, now) {
    next = Math.min(B.last, Math.max(0, next)); if (next === level) return; const ms = why === 'long' ? latest : times.length ? sum / times.length : null; if (next > level) downAt = now;
    forget(now + (next > level ? B.downMs : B.upMs)); level = next; heat = []; // 淡完才開始量，不把淡的那段算進去
    onLevel(level, why, now, ms);
  }
  function drop(why, now, n = 1) {
    const failed = why === 'slow' && trial && trial.from > level; trial = null;
    if (failed) wait = Math.min(wait + 1, B.tryMs.length - 1); // 試升失敗：下次等久一點
    if (why === 'slow') triedAt = now; // 因為慢才降的，也要等滿間隔才試升：以前只從上次試升算起，150040 降完 5 秒就升回去、又慢又降
    set(level + n, failed ? 'retry' : why, now);
  }
  function target(now) {
    if (now - quickAt < B.quickForMs) return B.fast;
    const near = frames.filter(([, ms]) => Math.abs(ms - B.locked) <= B.lockSpread), mean = near.reduce((a, [, ms]) => a + ms, 0) / near.length;
    return near.length >= frames.length * B.lockShare && Math.abs(mean - B.locked) <= B.lockTolerance ? B.locked : B.fast;
  }
  const seen = (ms, now) => { quick = ms <= B.quickMs ? quick + 1 : 0; if (quick >= B.quickRun) quickAt = now; return quickAt === now; }; // 還沒開始畫時也能叫（odin-balance-feed.mjs）
  // 每幀一次：ms＝離上一格多久。切回前景、載圖、開關眼睛那些由 hold() 說不算。
  function frame(ms, now) {
    if (pinned) return level; latest = ms; ease(now); seen(ms, now); longRun = ms >= B.longMs ? longRun + 1 : 0;
    if (!(ms > 0) || now - ms < holdUntil) { longRun = 0; forget(now); return level; } // 那段時間裡就開始的那一格也不算（切背景回來的第一格）
    if (now < skip) return level;
    if (lone && ms < B.longMs) { from = null; sum = 0; times = []; } lone = false; // 上一格是單獨卡住的：不進平均（停 1.2 秒後那一秒只剩三格，平均會被它一格拉過線）
    if (from === null) { from = now - ms; calmFrom ??= from; }
    times.push(ms); sum += Math.min(ms, B.capMs); frames.push([now, ms]); // 長格只算 120：一格 500 毫秒不會讓整秒都變慢
    if (times.length > 1 && now - from > B.windowMs) { while (times.length > 1 && now - from - times[0] >= B.windowMs) { from += times[0]; sum -= Math.min(times.shift(), B.capMs); } }
    while (frames[0][0] <= now - B.calmMs) frames.shift(); while (slow[0] <= now - B.calmMs) slow.shift();
    const beat = target(now), late = ms > beat * B.slowTimes; if (late) slow.push(now);
    track(late, now);
    if (ms >= B.longMs && now - longAt >= B.longEveryMs) { longAt = now; if (level < B.longLast + (ms >= B.windowMs ? 1 : 0)) drop('long', now); else lone = true; return level; }
    const full = now - from >= B.windowMs * 0.98 && (times.length > 2 || longRun > 1), mean = sum / times.length;
    const weary = beat === B.locked && now - frames[0][0] >= B.calmMs * 0.9 && frames.reduce((a, [, x]) => a + Math.min(x, B.capMs), 0) > frames.length * B.slowMs;
    if ((full && mean > beat * B.slowTimes) || weary) { if (now - downAt >= B.gapMs || longRun > 1) { drop('slow', now, longRun > 1 ? 2 : 1); if (now >= skip) forget(now); } return level; }
    if (trial && !trial.held && now - trial.at >= B.failMs) { if (slow.length > frames.length * B.calmShare) { drop('slow', now); return level; } trial.held = true; }
    if (now - calmFrom >= B.calmMs && slow.length <= frames.length * B.calmShare) calm(now);
    return level;
  }
  function calm(now) {
    if (trial && now - trial.at >= B.proveMs) { trial = null; wait = 0; }
    if (!shows.size) {
      if (base !== null) { const to = base; base = null; if (to < level) { trial = { from: level, at: now }; triedAt = now; set(to, 'back', now); return; } } // 重頭戲的帳一次還；馬上又慢就照試升失敗，一級一級退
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
    if (share(heat.slice(0, 6)) < H.before && share(heat.slice(-7, -1)) > H.now) { coolUntil = now + H.restMs; drop('heat', now); }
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
    frame, seen, show, mobs, amount: k => (pinned ? pinned[k] ?? 1 : eased[k]), effects: () => EFFECTS[pinned ? 0 : level], pin(v) { pinned = v; }, // pin({ 項目: 幾成 })：不判快慢，沒給的全開；null 放開
    hold(ms, now) { holdUntil = Math.max(holdUntil, now + ms); forget(now); heat = []; },
    get idle() { return Object.values(eased).every(v => v === 1); }, // 完全沒在收（淡也淡完了）
    get level() { return level; }, get pinned() { return pinned !== null; }, get shows() { return [...shows]; },
    diagnostics: () => ({ level, base, shows: [...shows], trial: trial && { ...trial }, wait: B.tryMs[wait], amounts: { ...eased } }),
  };
}
