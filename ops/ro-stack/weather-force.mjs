// G8L-211 自然力：氣象事件進入警戒時告訴遊戲伺服器一次（怎麼推人的整張表，dashboard/odin-nature-force.mjs），之後怎麼推全由伺服器自己算到結束。
// 單一真相＝網頁的排程（dashboard/odin-weather-events.mjs，全由時刻算）；這裡只排一個鬧鐘到「下一件要開始的時間」，不輪詢、不逐格送。
// 同一件用同一個 id：重啟、斷線重連、開關重開都會把正在進行的再送一次，伺服器收到同 id 當成同一件，不會推兩次。
// send(message) 回 true＝已寫出去；回 false＝連線不在，等 resend()（遊戲伺服器說它支援自然力時由接線的地方叫）。
import { eventsAt } from './dashboard/odin-weather-events.mjs';
import { natureOf } from './dashboard/odin-nature-force.mjs';
import { viewRow } from './view-spots.mjs';

const HORIZON = 2 * 3600e3; // 排程一次往前看兩小時；兩小時內沒有就到時再看
// 野外的事件換成觀賞圖的代號；沒有觀賞圖的野外（狩獵圖）不送，伺服器也不收
export function forceOf(event) {
  const message = event.held ? null : natureOf(event), map = viewRow(event.map)?.targetMap ?? (/_(fild|dun)\d/.test(event.map) ? null : event.map);
  return message && map ? { ...message, map } : null;
}

export function createWeatherForce({ on, send, now = Date.now, events = eventsAt, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null; const sent = new Map(); // id → 送出去的那一份（結束的在下一次排鐘時清掉）
  function wake() {
    clearTimer(timer); timer = null;
    const ms = now(); for (const [id, m] of sent) if (ms >= m.until) sent.delete(id);
    const cancel = id => { if (send({ type: 'cancel', id })) sent.delete(id); };
    if (!on()) { for (const id of [...sent.keys()]) cancel(id); return; } // 開關關掉：正在推人的立刻收掉；連線不在就等連上再收
    const { current, upcoming } = events(ms, HORIZON), all = [...current, ...upcoming].map(e => [e.phases.warn, forceOf(e)]).filter(([, m]) => m), live = new Set(all.map(([, m]) => m.id));
    for (const id of [...sent.keys()]) if (!live.has(id)) cancel(id); // 點播取消了、或被硬排的蓋掉了：已經送出去的收回來
    for (const [at, m] of all) if (at <= ms && !sent.has(m.id) && send({ type: 'start', ...m })) sent.set(m.id, m);
    timer = setTimer(wake, Math.max(20, Math.min(ms + HORIZON, ...all.map(([at]) => at).filter(at => at > ms)) - ms)); timer?.unref?.();
  }
  return {
    refresh: wake, // config-reload 後叫一次
    resend() { if (on()) sent.clear(); wake(); }, // 和遊戲伺服器重新連上：它可能忘了，正在進行的再送一次
    stop() { clearTimer(timer); timer = null; },
    state: () => ({ on: Boolean(on()), sent: [...sent.keys()] }),
  };
}
