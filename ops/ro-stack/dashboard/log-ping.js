// G8L-211 奧丁之眼全開時，LOG 頂列只顯示「跟伺服器的延遲 NN ms」（使用者 12/05：地圖座標＋上次同步很擋視線）。
// 借鏡：roBrowserLegacy 進地圖後每 10 秒送一次 CZ_REQUEST_TIME、收到 ZC_NOTIFY_TIME 用「收到時間 − 送出時間」當 ping
// （src/Network/NetworkManager.js:639-644 setInterval 10000；src/Engine/MapEngine.js:209-231 送出、:459-466 onPong 算差；
// 上一個沒回就不算新值，:225-226）。我們沒有遊戲封包連線，同一個往返改用既有 0 DB 的 GET /api/probe（dashboard.mjs，F161）。
// 差在：只在全開（.combat-window.odin-eye-full）且頁面看得見時跑（沒人看＝0 負擔）；同時只有一個在途請求。
// 12/06：數字改成真正的網路往返＝瀏覽器 Resource Timing 的 requestStart→responseStart（送出請求到收到第一個位元組；PerformanceObserver
// 收 /api/probe 那一筆，資源緩衝滿了也收得到）。舊算法（fetch 前後的 performance.now）會把手機主執行緒忙的時間也算進去（iPhone 實測 300～400 ms）；
// 只在瀏覽器不支援 Resource Timing 時退回舊算法。含主執行緒的總時間另記在 data-wall（診斷用，不顯示）。
// 顯示：沒資料「-- ms」；<100 綠、100～250 黃、>250 紅（odin-eye.css .log-ping）。
(function attachLogPing(root) {
  'use strict';
  const INTERVAL_MS = 10000; // Legacy NetworkManager.js:644
  function rtt(sentAt, receivedAt) {
    const ms = receivedAt - sentAt;
    return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  }
  function level(ms) {
    if (!Number.isFinite(ms)) return 'none';
    return ms < 100 ? 'good' : ms <= 250 ? 'warn' : 'bad';
  }
  function label(ms) { return Number.isFinite(ms) ? ms + ' ms' : '-- ms'; }
  // 一筆 PerformanceResourceTiming 的網路往返；requestStart 被隱藏（0）時用整筆 duration（仍不含頁面主執行緒）。
  function net(entry) {
    if (!entry) return null;
    return entry.requestStart > 0 && entry.responseStart >= entry.requestStart ? rtt(entry.requestStart, entry.responseStart) : rtt(0, entry.duration);
  }

  function mount(options = {}) {
    const doc = options.document ?? root.document;
    const el = options.element ?? doc?.getElementById?.('logPing');
    const win = options.window ?? el?.closest?.('.combat-window');
    const Observer = options.MutationObserver ?? root.MutationObserver;
    if (!el || !win || !Observer) return null;
    const fetcher = options.fetch ?? root.fetch?.bind(root);
    const now = options.now ?? (() => root.performance?.now?.() ?? Date.now());
    const every = options.setInterval ?? root.setInterval?.bind(root);
    const stopEvery = options.clearInterval ?? root.clearInterval?.bind(root);
    const Timing = options.PerformanceObserver ?? root.PerformanceObserver;
    const timed = typeof Timing === 'function' && (Timing.supportedEntryTypes ?? []).includes('resource');
    const later = options.setTimeout ?? root.setTimeout?.bind(root);
    // 這次請求的那一筆時間（fetch 解決前後都可能先到）；不支援或 3 秒沒來就是 null（退回舊算法，不卡住下一次量測）。
    function timing() {
      if (!timed) return { entry: Promise.resolve(null), stop() {} };
      const probeUrl = String(new URL('/api/probe', doc?.baseURI ?? root.location?.href));
      let observer = null;
      const entry = new Promise(resolve => {
        observer = new Timing(list => { const hit = list.getEntriesByName(probeUrl).at(-1); if (hit) { observer.disconnect(); resolve(hit); } });
        observer.observe({ type: 'resource' });
        later?.(() => resolve(null), 3000);
      });
      return { entry, stop: () => observer.disconnect() };
    }
    let timer = null, inFlight = false, generation = 0;
    function show(ms) { el.textContent = label(ms); el.dataset.level = level(ms); }
    async function ping() {
      if (inFlight || doc?.hidden) return; // 上一個沒回不再送（Legacy MapEngine.js:225）；背景頁不送
      inFlight = true;
      const mine = generation, sentAt = now(), watch = timing();
      try {
        const response = await fetcher('/api/probe', { method: 'GET', cache: 'no-store', credentials: 'same-origin' });
        const wall = response?.ok ? rtt(sentAt, now()) : null;
        let ms = wall;
        if (wall !== null && timed) { await response.arrayBuffer?.(); ms = net(await watch.entry) ?? wall; } // 整筆收完才有 timing
        if (mine === generation) { show(ms); if (wall !== null) el.dataset.wall = String(wall); }
      } catch { if (mine === generation) show(null); } finally { watch.stop(); inFlight = false; }
    }
    function sync() {
      const full = win.classList.contains('odin-eye-full');
      if (full && timer === null) { show(null); timer = every(ping, INTERVAL_MS); void ping(); }
      else if (!full && timer !== null) { stopEvery(timer); timer = null; generation += 1; show(null); }
    }
    show(null);
    const observer = new Observer(sync);
    observer.observe(win, { attributes: true, attributeFilter: ['class'] });
    sync();
    return { sync, destroy() { observer.disconnect(); if (timer !== null) stopEvery(timer); timer = null; generation += 1; } };
  }
  root.roLogPing = Object.freeze({ mount, rtt, net, level, label, INTERVAL_MS });
  if (root.document?.getElementById?.('logPing')) mount();
})(typeof window !== 'undefined' ? window : globalThis);
