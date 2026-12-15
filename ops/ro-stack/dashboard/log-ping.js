// G8L-211 奧丁之眼全開時，LOG 頂列只顯示「跟伺服器的延遲 NN ms」（使用者 12/05：地圖座標＋上次同步很擋視線）。
// 12/15 統推掃尾 V5（中控裁定）：不再自己發請求。延遲＝既有 SSE 心跳（state-sse.mjs heartbeatFrame，約 10 秒一次，帶伺服器送出時間 timestamp）
// 到達時的「頁面時鐘 − 伺服器送出時間」；app.js 收到 heartbeat 事件就呼叫 roLogPing.heartbeat(timestamp)，本檔 0 請求、0 計時器。
// 原廠對照：roBrowserLegacy 每 10 秒送 CZ_REQUEST_TIME、收 ZC_NOTIFY_TIME 算 ping（NetworkManager.js:639-644、MapEngine.js:209-231、:459-466），
// 走的是同一條遊戲連線、沒有另一條請求；我們的遊戲連線就是這條 SSE，所以用它自己的心跳（單向，頁面與伺服器時鐘差會直接算進去：
// 負值＝時鐘不準，顯示「-- ms」，不猜）。全開才顯示（沒人看＝不寫畫面）；全開前最近一次心跳的值（30 秒內）進全開就有，不必等下一拍。
// 顯示：沒資料「-- ms」；<100 綠、100～250 黃、>250 紅（odin-eye.css .log-ping）。
(function attachLogPing(root) {
  'use strict';
  const FRESH_MS = 30000; // 心跳約 10 秒一次；超過 3 拍沒新值就當沒資料
  function delay(sentAt, receivedAt) {
    const ms = receivedAt - sentAt;
    return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  }
  function level(ms) {
    if (!Number.isFinite(ms)) return 'none';
    return ms < 100 ? 'good' : ms <= 250 ? 'warn' : 'bad';
  }
  function label(ms) { return Number.isFinite(ms) ? ms + ' ms' : '-- ms'; }

  let mounted = null; // 本頁唯一的 LOG 頂列
  let latest = null;  // { ms, at }：最近一次心跳量到的值（不管全開與否都記，進全開就有）
  const wall = () => root.Date.now();
  const clock = () => root.performance?.now?.() ?? wall();

  function heartbeat(timestamp, options = {}) {
    const ms = Number.isFinite(timestamp) ? delay(timestamp, options.wall ?? wall()) : null;
    latest = { ms, at: options.now ?? clock() };
    mounted?.paint();
    return ms;
  }

  function mount(options = {}) {
    const doc = options.document ?? root.document;
    const el = options.element ?? doc?.getElementById?.('logPing');
    const win = options.window ?? el?.closest?.('.combat-window');
    const Observer = options.MutationObserver ?? root.MutationObserver;
    if (!el || !win || !Observer) return null;
    const now = options.now ?? clock;
    const show = (ms) => { el.textContent = label(ms); el.dataset.level = level(ms); };
    const isFull = () => win.classList.contains('odin-eye-full');
    function paint() {
      if (!isFull()) return show(null);
      show(latest && now() - latest.at <= FRESH_MS ? latest.ms : null);
    }
    const observer = new Observer(paint);
    observer.observe(win, { attributes: true, attributeFilter: ['class'] });
    const handle = { paint, sync: paint, destroy() { observer.disconnect(); if (mounted === handle) mounted = null; } };
    mounted = handle;
    paint();
    return handle;
  }
  root.roLogPing = Object.freeze({ mount, heartbeat, delay, level, label, FRESH_MS });
  if (root.document?.getElementById?.('logPing')) mount();
})(typeof window !== 'undefined' ? window : globalThis);
