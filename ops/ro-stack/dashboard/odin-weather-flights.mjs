// G8L-211 登船廣播：班次由伺服器時刻直接算（odin-ship-motion.mjs，一份時刻表），這裡只決定「這位玩家現在該看到、聽到哪一則」。不連線、不輪詢，掛在播報條的 source 上。
// 規則（E:/codex-task-data/g211-ship-events/航程設計.md 第七節，中控 12/29 定案）：
//   人在那座城：進站、開放、剩一分鐘、出發都有條；語音一班最多三句（開放、出發必播，剩一句給進站或最後一分鐘）；晚進來不補語音，只看倒數。
//   人在別處（含掛機中）：不出聲，只在開放搭乘時跳一次條，30 分鐘最多一次，飛空艇和海船輪流。每天第一次遇到的那一班例外：播一句。
//   人在船上、飛空艇上：別班的都不跳（甲板上有自己的航班列和機組廣播）。
//   大型天氣正在發生：航班全部讓位，之後也不補。
import { GAME_EPOCH } from './odin-gfx-sky.mjs';
import { BOARD_CLOSE, LAST } from './odin-ship-lines.mjs';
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
const FRESH = 12e3, NEAR = 40, REST = 30 * 60e3, SEEN = 'g8l-flight-seen', LEGS = { air: 4, ship: 2 }, BAR = { pre: 'soon', open: 'open', last: 'last', go: 'gone' };
const hhmm = ms => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; }, day = ms => new Date(ms).toDateString();
const numberOf = f => Number(f.id.slice(f.kind.length + 1));

// 哪一班、哪一步 → 這位玩家的那一則；不該給他＝null。who：{ map, x, y, seen: { at, kind, day, spoke } }
export function flightNotice(f, step, ms, who) {
  const [from, until] = STEPS[step].map(s => f.openAt + s * 1e3), port = PORTS[f.kind][f.from], ship = f.kind === 'ship', here = who.map === f.from, seen = who.seen ?? {}, first = seen.day !== day(ms); if (ms < from || ms >= until) return null;
  const fresh = ms - from < FRESH;
  if (!here && (deckKind(who.map) !== null || step !== 'open' || (first ? !fresh : (ms - (seen.at ?? -Infinity) < REST || seen.kind === f.kind)))) return null;
  const close = Math.hypot(who.x - port.board[0], who.y - port.board[1]) < NEAR, spoke = seen.spoke === `${f.id}:pre`;
  const voice = fresh && (here ? step === 'open' || step === 'go' || (step === 'pre' ? ship : close && !spoke) : first);
  const lines = FLIGHT_LINES[`${f.kind}-${port.key}-${step}`], late = { pre: `即將進站，請稍候。`, open: `現在開放${ship ? '登船' : '登艇'}，免費搭乘。`, last: `最後一分鐘，請把握時間。`, go: `已經${ship ? '開船' : '起飛'}。` };
  const text = fresh ? lines[Math.floor(numberOf(f) / LEGS[f.kind]) % lines.length] : late[step], after = f.departAt + LEGS[f.kind] * (f.arriveAt - f.openAt);
  return { id: `${f.id}:${step}`, moment: 'now', at: ms, host: 0, grade: 'wonder', words: [{ text, voice }],
    flight: { code: f.code, from: port.name, to: PORTS[f.kind][f.to].name, step: BAR[step], at: step === 'pre' ? f.openAt : step === 'last' ? until : f.departAt, arrive: f.arriveAt, ship, next: `${hhmm(after)} ${ship ? '開船' : '起飛'}` },
    event: { id: `${f.id}:${step}`, name: ship ? '海船' : '飛空艇', map: f.from, placeName: port.name, to: placeAt(f, step), phases: { clear: until } } };
}
// 點下去飛到哪：進站前去岸上看，開放後到登船口旁；出發後不能去
function placeAt(f, step) { const p = PORTS[f.kind][f.from], at = step === 'pre' ? p.view : step === 'go' ? null : p.board; return at ? { map: f.from, at, action: 'town' } : null; }
// 伺服器端：頁面送來的事件編號（'air-12:open'）現在真的有嗎、站哪裡
export function flightView(id, map, ms) {
  const [, kind, n, step] = /^(air|ship)-(\d+):(pre|open|last)$/.exec(id) ?? []; if (!kind) return null;
  const f = flight(kind, Number(n), GAME_EPOCH), to = placeAt(f, step), [from, until] = STEPS[step]; if (!to || to.map !== map || ms < f.openAt + from * 1e3 || ms >= f.openAt + until * 1e3 + (step === 'open' ? LAST * 1e3 : 0)) return null;
  return { x: to.at[0], y: to.at[1] };
}
const bigNow = ms => eventsAt(ms, 0).current.some(e => e.size === 'big' && ms >= e.phases.warn);

// 給播報條的 source：天氣照舊，航班接在後面。place() → { map, x, y }；播了哪一則由 took 記在這支手機上
// events：天氣有沒有開；沒開就只有航班
export function withFlights({ place, store = null, events = true, busy = events ? bigNow : () => false }) {
  let seen = {}; try { seen = JSON.parse(store?.getItem(SEEN) ?? '{}') ?? {}; } catch { /* 壞掉當第一次 */ }
  const near = ms => ['air', 'ship'].flatMap(kind => { const n = numberOf(flightAt(kind, ms, GAME_EPOCH)); return Array.from({ length: LEGS[kind] + 2 }, (_, i) => flight(kind, n + i, GAME_EPOCH)); });
  const at = (ms, list) => { const who = { ...place(), seen }; return list.flatMap(f => Object.keys(STEPS).map(step => flightNotice(f, step, ms, who)).filter(Boolean)).sort((a, b) => (b.event.map === who.map) - (a.event.map === who.map) || b.event.phases.clear - a.event.phases.clear); };
  return {
    now: ms => [...(events ? noticesNow(ms) : []), ...(busy(ms) ? [] : at(ms, near(ms)))],
    next(ms) {
      const weather = events ? nextNotice(ms) : null, list = near(ms), starts = list.flatMap(f => Object.values(STEPS).map(([s]) => f.openAt + s * 1e3)).filter(t => t > ms && t < (weather?.at ?? Infinity)).sort((a, b) => a - b);
      for (const t of starts) { const n = busy(t) ? null : at(t, list).find(x => x.at === t); if (n) return n; } return weather;
    },
    took(n) { if (!n.flight) return; const [kind] = n.id.split('-'); seen = { at: n.flight.step === 'open' ? n.at : seen.at, kind: n.flight.step === 'open' ? kind : seen.kind, day: day(n.at), spoke: n.words[0].voice && n.id.endsWith(':pre') ? n.id : seen.spoke }; try { store?.setItem(SEEN, JSON.stringify(seen)); } catch { /* 無痕：只記在這一頁 */ } },
  };
}
