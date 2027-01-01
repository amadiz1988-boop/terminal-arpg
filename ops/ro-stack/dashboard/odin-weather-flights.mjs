// G8L-211 登船廣播：班次由伺服器時刻直接算（odin-ship-motion.mjs，一份時刻表），這裡只決定「這位玩家現在該看到、聽到哪一則」。不連線、不輪詢，掛在播報條的 source 上。
// 規則（E:/codex-task-data/g211-ship-events/航程設計.md 第七節，中控 12/29 定案）：
//   人在那座城：進站、開放、剩一分鐘、出發都有條；語音一班最多三句（開放、出發必播，剩一句給進站或最後一分鐘）；晚進來不補語音，只看倒數。
//   人在別處（含掛機中）：開放到截止前可看一次。開放時的語音每支裝置至少隔 15 分鐘，飛空艇和海船輪流。
//   人在船上、飛空艇上：別班的都不跳（甲板上有自己的航班列和機組廣播）。
//   大型天氣正在發生：航班全部讓位，之後也不補。
import { GAME_EPOCH } from './odin-gfx-sky.mjs';
import { BOARD_CLOSE, LAST, shutAt } from './odin-ship-lines.mjs';
import { DOCK, flight, flightAt } from './odin-ship-motion.mjs';
import { deckKind } from './odin-ship-now.mjs';
import { FLIGHT_LINES } from './odin-flight-lines.mjs';
import { eventsAt, nextNotice, noticesNow } from './odin-weather-events.mjs';

// board：登船口旁（傳過來站的地方）；view：岸上看進站的地方，沒有＝進站那一則不能點
export const PORTS = Object.freeze({
  air: Object.freeze({ einbroch: { name: '艾音布羅克', key: 'ein', board: [92, 278], view: [119, 226] }, yuno: { name: '朱諾', key: 'yuno', board: [52, 207] }, lighthalzen: { name: '里希塔樂', key: 'lhz', board: [265, 76] }, izlude: { name: '依斯魯得', key: 'izl', board: [200, 73] } }),
  ship: Object.freeze({ alberta: { name: '艾爾貝塔', key: 'alb', board: [243, 82], view: [243, 119] }, izlude: { name: '依斯魯得', key: 'izl', board: [197, 210] } }),
});
const SHUT = DOCK - BOARD_CLOSE;
export const STEPS = Object.freeze({ pre: [-180, 0], open: [3, SHUT - LAST], last: [SHUT - LAST, SHUT], go: [DOCK + 8, DOCK + 28] }); // 秒，從停妥那一刻算；[開始, 結束]。截止後就不再叫人來
const FRESH = 12e3, NEAR = 40, REST = 15 * 60e3, SEEN = 'g8l-flight-seen', LEGS = { air: 4, ship: 2 }, BAR = { pre: 'soon', open: 'open', last: 'last', go: 'gone' };
const hhmm = ms => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const numberOf = f => Number(f.id.slice(f.kind.length + 1));

// 哪一班、哪一步 → 這位玩家的那一則；不該給他＝null。who：{ map, x, y, seen: { remote, spoke } }
export function flightNotice(f, step, ms, who) {
  const here = who.map === f.from, seen = who.seen ?? {};
  if (!here && (step !== 'open' || deckKind(who.map) !== null)) return null;
  const [from, end] = STEPS[step].map(s => f.openAt + s * 1e3), until = here ? end : shutAt(f);
  if (ms < from || ms >= until) return null;
  const port = PORTS[f.kind][f.from], ship = f.kind === 'ship', fresh = ms - from < FRESH;
  const close = Math.hypot(who.x - port.board[0], who.y - port.board[1]) < NEAR, spoke = seen.spoke === `${f.id}:pre`;
  const voice = fresh && (here ? step === 'open' || step === 'go' || (step === 'pre' ? ship : close && !spoke) : ms - (seen.remote?.at ?? -Infinity) >= REST && seen.remote?.kind !== f.kind);
  const lines = FLIGHT_LINES[`${f.kind}-${port.key}-${step}`], late = { pre: `即將進站，請稍候。`, open: `現在開放${ship ? '登船' : '登艇'}，免費搭乘。${hhmm(shutAt(f))} 截止。`, last: `最後一分鐘，請把握時間。`, go: `已經${ship ? '開船' : '起飛'}。` };
  const text = fresh && (here || voice) ? lines[Math.floor(numberOf(f) / LEGS[f.kind]) % lines.length] : late[step], after = f.departAt + LEGS[f.kind] * (f.arriveAt - f.openAt);
  return { id: `${f.id}:${step}`, moment: 'now', at: ms, host: 0, grade: 'wonder', words: [{ text, voice }], remoteVoice: !here && voice,
    flight: { code: f.code, from: port.name, to: PORTS[f.kind][f.to].name, step: BAR[step], at: step === 'pre' ? f.openAt : step === 'last' ? until : f.departAt, arrive: f.arriveAt, ship, next: `${hhmm(after)} ${ship ? '開船' : '起飛'}` },
    event: { id: `${f.id}:${step === 'open' || step === 'last' ? 'board' : step}`, name: ship ? '海船' : '飛空艇', map: f.from, placeName: port.name, to: placeAt(f, step), phases: { clear: step === 'open' ? shutAt(f) : until } } };
}
// 點下去飛到哪：進站前去岸上看，開放後到登船口旁；航行中可去目的地等候
function placeAt(f, step) { const map = step === 'wait' ? f.to : f.from, p = PORTS[f.kind][map], at = step === 'pre' ? p.view : step === 'go' ? null : p.board; return at ? { map, at, action: 'town' } : null; }
// 伺服器端：頁面送來的事件編號（'air-12:open'）現在真的有嗎、站哪裡
export function flightView(id, map, ms) {
  const [, kind, n, step] = /^(air|ship)-(-?\d+):(pre|open|last|board|wait)$/.exec(id) ?? [];
  if (!kind || !Number.isSafeInteger(Number(n)) || !Number.isFinite(ms)) return null;
  const f = flight(kind, Number(n), GAME_EPOCH), to = placeAt(f, step);
  const from = step === 'wait' ? f.departAt : step === 'board' ? f.openAt : f.openAt + STEPS[step][0] * 1e3;
  const until = step === 'wait' ? f.arriveAt : step === 'pre' ? f.openAt : shutAt(f);
  if (id !== `${f.id}:${step}` || !to || to.map !== map || ms < from || ms >= until) return null;
  return { x: to.at[0], y: to.at[1] };
}
const bigNow = ms => eventsAt(ms, 0).current.some(e => e.size === 'big' && ms >= e.phases.warn);

// 給播報條的 source：天氣照舊，航班接在後面。place() → { map, x, y }；播了哪一則由 took 記在這支手機上
// events：天氣有沒有開；沒開就只有航班
export function withFlights({ place, store = null, events = true, busy = events ? bigNow : () => false }) {
  const seen = {};
  function sync() {
    try {
      const saved = JSON.parse(store?.getItem(SEEN) ?? '{}');
      if (Number.isFinite(saved?.remote?.at) && Object.hasOwn(LEGS, saved.remote.kind) && saved.remote.at > (seen.remote?.at ?? -Infinity)) seen.remote = saved.remote;
      seen.spoke ??= saved?.spoke;
    } catch { /* 無痕：只記在這一頁 */ }
  }
  const near = ms => ['air', 'ship'].flatMap(kind => { const n = numberOf(flightAt(kind, ms, GAME_EPOCH)); return Array.from({ length: LEGS[kind] + 2 }, (_, i) => flight(kind, n + i, GAME_EPOCH)); });
  const at = (ms, list, starting = false) => {
    const who = { ...place(), seen };
    return list.flatMap(f => Object.keys(STEPS)
      .filter(step => !starting || ms === f.openAt + STEPS[step][0] * 1e3)
      .map(step => flightNotice(f, step, ms, who)).filter(Boolean))
      .sort((a, b) => (b.event.map === who.map) - (a.event.map === who.map) || b.remoteVoice - a.remoteVoice || b.event.phases.clear - a.event.phases.clear);
  };
  return {
    now(ms) {
      sync();
      return [...(events ? noticesNow(ms) : []), ...(busy(ms) ? [] : at(ms, near(ms)))];
    },
    next(ms) {
      sync();
      const weather = events ? nextNotice(ms) : null, list = near(ms), starts = list.flatMap(f => Object.values(STEPS).map(([s]) => f.openAt + s * 1e3)).filter(t => t > ms && t < (weather?.at ?? Infinity)).sort((a, b) => a - b);
      const map = place()?.map; // 遠方只為語音預排；文字在醒來時看當下。
      for (const t of starts) { const n = busy(t) ? null : at(t, list, true).find(x => x.event.map === map || x.remoteVoice); if (n) return n; } return weather;
    },
    took(n) {
      const pre = n.flight && n.words[0].voice && n.id.endsWith(':pre');
      if (!n.remoteVoice && !pre) return;
      sync();
      if (n.remoteVoice) {
        const [kind] = n.id.split('-');
        if (n.at - (seen.remote?.at ?? -Infinity) < REST || seen.remote?.kind === kind) return;
        seen.remote = { at: n.at, kind };
      }
      if (pre) seen.spoke = n.id;
      try { store?.setItem(SEEN, JSON.stringify(seen)); } catch { /* 無痕：只記在這一頁 */ }
    },
  };
}
