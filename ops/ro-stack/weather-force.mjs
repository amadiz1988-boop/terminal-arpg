// G8L-211 自然力：氣象事件開始時告訴遊戲伺服器一次（種類、地圖、位置、時間、強度），之後怎麼推人全由伺服器自己算到結束。
// 單一真相＝網頁的排程（dashboard/odin-weather-events.mjs，全由時刻算）；這裡只排一個鬧鐘到「下一件要開始的時間」，不輪詢、不逐格送。
// 同一件用同一個 id：重啟、斷線重連、開關重開都會把正在進行的再送一次，伺服器收到同 id 要當成同一件。
// send(message) 回 true＝已寫出去；回 false＝連線不在，等 resend()（連上時由接線的地方叫）。
import { eventsAt } from './dashboard/odin-weather-events.mjs';

// 會影響玩家的種類（g211-nature-force/DESIGN.md）。其餘只有畫面反應，不送。ashfall 等火山做好、typhoon 等大浪做好——排程沒排就自然不會送
export const FORCES = Object.freeze(['typhoon', 'tornado', 'waterspout', 'ashfall', 'sandstorm', 'blizzard', 'thunder']);
const HORIZON = 2 * 3600e3; // 排程一次往前看兩小時；兩小時內沒有就到時再看
export const forceOf = e => ({ id: e.id, kind: e.kind, map: e.map, x: e.x, y: e.y, viewX: e.view.x, viewY: e.view.y, ...(e.focus && { focusX: e.focus.x, focusY: e.focus.y }),
  start: e.phases.warn, peak: e.phases.peak, fade: e.phases.fade, end: e.phases.clear, strength: e.strength });

export function createWeatherForce({ on, send, now = Date.now, events = eventsAt, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null, sent = new Map(); // id → 送出去的那一份（結束的在下一次排鐘時清掉）
  const forced = list => list.filter(e => FORCES.includes(e.kind));
  function wake() {
    clearTimer(timer); timer = null;
    const ms = now(); for (const [id, m] of sent) if (ms >= m.end) sent.delete(id);
    if (!on()) { for (const m of sent.values()) send({ type: 'cancel', id: m.id }); sent.clear(); return; } // 開關關掉：正在推人的立刻收掉
    const { current, upcoming } = events(ms, HORIZON), all = forced([...current, ...upcoming]);
    for (const e of all) if (e.phases.warn <= ms && !sent.has(e.id)) { const m = forceOf(e); if (send({ type: 'start', ...m })) sent.set(e.id, m); }
    const next = Math.min(ms + HORIZON, ...all.map(e => e.phases.warn).filter(t => t > ms));
    timer = setTimer(wake, Math.max(20, next - ms)); timer?.unref?.();
  }
  return {
    refresh: wake, // 開機、config-reload 後叫一次
    resend() { sent.clear(); wake(); }, // 和遊戲伺服器重新連上：它可能忘了，正在進行的再送一次
    stop() { clearTimer(timer); timer = null; },
    state: () => ({ on: Boolean(on()), sent: [...sent.keys()] }),
  };
}
