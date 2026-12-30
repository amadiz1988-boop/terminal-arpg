// 加排的天氣（scripts/weather-order.mjs 下單；本機指令，沒有對外入口）：清單放在 runtime/dashboard/weather-orders.json，開機讀一次、config-reload 再讀，不輪詢。
// { "testers": [帳號編號], "orders": [{ id, kind, place, spot, at, peak, minutes, strength, test }] }；test＝只有 testers 看得到，也不送給遊戲伺服器推人。
import { readFile } from 'node:fs/promises';
import { orderEvent, setOrders } from './dashboard/odin-weather-events.mjs';

export function createWeatherOrders({ path, now = Date.now, warn = console.warn }) {
  let orders = [], testers = new Set();
  const live = () => orders.filter(o => orderEvent(o).phases.clear > now()); // 演完的不再送給頁面
  return {
    async reload() { // 回 { ok, changed, ids }。檔案壞了＝照用手上這一份，不把正在演的收掉
      const was = JSON.stringify([orders, [...testers]]); let file = {};
      try { file = JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') { warn('weather orders: 設定讀不到，照用原來的', error.code ?? error.name); return { ok: false, changed: false, ids: live().map(o => o.id) }; } }
      orders = (Array.isArray(file.orders) ? file.orders : []).filter(orderEvent); testers = new Set((Array.isArray(file.testers) ? file.testers : []).filter(Number.isSafeInteger));
      setOrders(orders.filter(o => o.test !== true)); // 伺服器自己的排程（飛過去的落點、推人）
      return { ok: true, changed: JSON.stringify([orders, [...testers]]) !== was, ids: live().map(o => o.id) };
    },
    capability(account) { const mine = live().filter(o => o.test !== true || testers.has(Number(account?.accountId))); return mine.length ? { orders: mine.map(({ test, ...o }) => o) } : {}; },
    view(id, map) { const o = live().find(x => x.id === id), e = o && orderEvent(o); return e && e.map === map && e.phases.announce <= now() ? e.view : null; }, // 測試場次的落點：排程裡沒有它
  };
}
