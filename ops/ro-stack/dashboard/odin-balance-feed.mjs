// G8L-211 畫質平衡器接到真的畫面上（odin-balance.mjs 是純邏輯）：每幀隔多久、什麼時候不算、怪數、暴雨、第一次沉浸；升降寫進診斷日記。
// 時間一律 performance.now()：這一格開始畫的時刻減上一格的，主執行緒與顯示卡塞住都看得到。
const SEEN_MS = 250; // 怪數與暴雨多久數一次
// strike()：斷界的霧出來了到整招演完；fog()：霧靠攏幾成（odin-strike-camera.mjs busy、odin-strike.mjs fog）
export function feedBalance(balance, { mobs, storm, strike = () => false, fog = () => 0, now = () => performance.now(), page = globalThis }) {
  let last = null, counted = -Infinity, entered = false, enterAt = null;
  const hold = ms => balance.hold(ms, now());
  // 只有 visibilitychange 算切背景；長格一律算慢（g211-stress FINDINGS 第一節）
  page.document?.addEventListener('visibilitychange', () => { if (page.document.visibilityState === 'visible') hold(2000); });
  for (const type of ['odin-gfx-hold', 'resize', 'orientationchange']) page.addEventListener?.(type, () => hold(1500)); // 開設定頁（app.js）、進出全螢幕與轉向
  return {
    hold,
    frame() {
      const t = now(); if (last !== null) balance.frame(t - last, t); last = t;
      if (enterAt !== null && t - enterAt > 1000) { enterAt = null; balance.show('enter', false, t); }
      const striking = strike(); balance.show('strike', striking, t); if (striking) balance.cover(fog());
      if (t - counted < SEEN_MS) return;
      counted = t; balance.mobs(mobs(), t); balance.show('storm', storm(), t);
    },
    // iPhone 第一次進沉浸從第 2 級開始（按下那一刻最容易撐爆），穩定 5 秒就還
    enter() { if (entered || !/iPhone|iPad|iPod/.test(page.navigator?.userAgent ?? '')) return; entered = true; enterAt = now(); balance.show('enter', true, enterAt); },
  };
}
// 日記（odin-hunt-diary.mjs，有舞台才記）：3 秒內連降併成一筆，免得洗掉當機前的紀錄
let told = null;
export function noteLevel(level, why, now, diary = globalThis[Symbol.for('odin.hunt.diary')]?.current) {
  if (told && level > told.level && now - told.at < 3000) { told = { ...told, level }; diary?.note('level', { lv: level, step: told.why }, true); return; }
  told = { level, why, at: now }; diary?.note('level', { lv: level, step: why });
}
