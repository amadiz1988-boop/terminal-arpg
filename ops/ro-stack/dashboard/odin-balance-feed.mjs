// G8L-211 畫質平衡器接到真的畫面上（odin-balance.mjs 是純邏輯）：每幀隔多久、什麼時候不算、怪數、暴雨、第一次沉浸；升降寫進診斷日記。
// 時間一律 performance.now()：這一格開始畫的時刻減上一格的，主執行緒與顯示卡塞住都看得到。
const SEEN_MS = 250; // 怪數與暴雨多久數一次
const LOAD_MS = 30000, EASY_MS = 20000; // 還在載東西最多幾秒不算；開頁、換圖後多久內收掉的，載完穩定了一次還
// strike()：斷界出招中＝手指按下到整招演完（odin-strike.mjs busy）。「神力滿了、等玩家出招」不算：掛機會等上幾個小時，那段照樣要能降
// loading()：貼圖、角色圖、烘焙圖還在載（odin-rbl-stage.mjs）
export function feedBalance(balance, { mobs, storm, strike = () => false, loading = () => false, now = () => performance.now(), page = globalThis }) {
  let last = null, counted = -Infinity, entered = false, enterAt = null, began = null; // began：開頁、換圖的那一刻
  const hold = ms => balance.hold(ms, now());
  // 只有 visibilitychange 算切背景；長格一律算慢（g211-stress FINDINGS 第一節）
  page.document?.addEventListener('visibilitychange', () => { if (page.document.visibilityState === 'visible') hold(2000); });
  // 第一張圖還在載、場景還沒開始畫：先看手機跑不跑得到 60，才分得出「低電量模式鎖 30」和「畫面太重只剩 30」。看到就停，最多 10 秒
  let before = null, tries = 600;
  const look = () => { const t = now(), fast = before !== null && balance.seen(t - before, t); before = t; if (!fast && last === null && --tries > 0) page.requestAnimationFrame(look); };
  page.requestAnimationFrame?.(look);
  for (const type of ['odin-gfx-hold', 'resize', 'orientationchange']) page.addEventListener?.(type, () => hold(1500)); // 開設定頁（app.js）、進出全螢幕與轉向
  return {
    hold,
    // 開頁、換圖、環境重建：東西還在載的時候主執行緒忙，和畫質無關，不算（使用者 12/23：iPhone 開頁不到一分鐘就收到最低，之後要好幾分鐘才回來）
    load() { began = now(); hold(3000); balance.show('load', true, began); },
    frame() {
      const t = now(); if (began !== null) { if (t - began < LOAD_MS && loading()) balance.hold(3000, t); else if (t - began > EASY_MS) { began = null; balance.show('load', false, t); } }
      if (last !== null) balance.frame(t - last, t); last = t;
      if (enterAt !== null && t - enterAt > 1000) { enterAt = null; balance.show('enter', false, t); }
      balance.show('strike', strike(), t);
      if (t - counted < SEEN_MS) return;
      counted = t; balance.mobs(mobs(), t); balance.show('storm', storm(), t);
    },
    // iPhone 第一次進沉浸從第 2 級開始（按下那一刻最容易撐爆），穩定 5 秒就還
    enter() { if (entered || !/iPhone|iPad|iPod/.test(page.navigator?.userAgent ?? '')) return; entered = true; enterAt = now(); balance.show('enter', true, enterAt); },
  };
}
// 第 4 級把場景從 3 倍降到 2.5 倍（中控 12/29 看過原尺寸對照）。換倍率＝畫布清空、離屏畫布重配，所以：
//   - 先等本來就遮住的時候（換圖、載入頁、切回前景的第一格）；等滿 DOTS.waitMs 還沒有，就在下一個真的會畫的格、開畫之前換，同一格接著畫完，螢幕上不會有空的一格。
//   - later：原廠 Events.setTimeout(…, 0)。它只在沒被限速跳過的格、畫之前執行；自己掛 requestAnimationFrame 會遇到「清了卻沒畫」。
//   - 斷界演出中不換：畫布一變大小，它就收掉那一招（odin-strike.mjs live）。
export const DOTS = Object.freeze({ low: 2.5, waitMs: 10000, lostMs: 1000 }); // lostMs：換圖會清掉原廠的排程，過這麼久沒執行就重排
export function dotsChoice(search = globalThis.location?.search ?? '', store = null) { // 寫法同 odin-glass.mjs leanChoice：?dots=new 打開、?dots=old 關，記在這支裝置
  let q = null; try { q = new URLSearchParams(search).get('dots'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-dots', q); else q = store.getItem('g8l-dots'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}
export function createDots({ on, want, covered, busy, later, apply, now = () => performance.now(), page = globalThis }) {
  let low = false, since = null, asked = -Infinity, hidden = false; // hidden：這一格本來就看不到（換圖、切回前景的第一格）
  if (on) page.document?.addEventListener('visibilitychange', () => { if (page.document.visibilityState === 'visible') hidden = true; });
  return {
    cap: dpr => (low ? Math.min(dpr, DOTS.low) : dpr),
    enter() { hidden = true; },
    frame() {
      if (!on) return; const t = now(), masked = hidden || covered(); hidden = false;
      if (want() === low) { since = null; return; }
      since ??= t; if (t - asked < DOTS.lostMs || !(masked || t - since >= DOTS.waitMs)) return;
      asked = t; later(() => { asked = -Infinity; if (busy() || want() === low) return; low = !low; since = null; apply(); });
    },
  };
}
// 日記（odin-hunt-diary.mjs，有舞台才記）：每一步各寫一筆。以前 3 秒內連降併成一筆，使用者 12/23 那份 0→2→3→4 就只剩一行「0→4」，看起來像一次掉四級
let told = 0;
export function noteLevel(level, why, now, ms = null, main = null, diary = globalThis[Symbol.for('odin.hunt.diary')]?.current) { // main：那時主程式一格花幾毫秒
  diary?.level({ was: told, lv: level, step: why, avgMs: ms, main }); told = level;
}
