// G8L-211 自然力：每種天氣怎麼推人（純資料＋純函式）。網頁伺服器照這份告訴遊戲伺服器一次；頁面用同一份 natureOf(event).force 算預兆，所以預兆和真的被推是同一刻。
// 欄位、範圍、誰不會被推：伺服器 repo 的 docs/g211/nature-force-contract.md。一格一種天氣，回傳動作的陣列；沒有這一格＝只有畫面，不送。
// 只准用 event 和 hash32 算，不准用亂數或現在時間；同一筆事件每次算出來要完全一樣。
import { hash32 } from './odin-gfx-sky.mjs';
import { surgeForces } from './odin-sea-event.mjs'; // 颱風天大浪：哪一道、幾點、漫多遠，畫面和推人是同一份
import { devilForce, spoutForce, tornadoForce } from './odin-gfx-funnel-path.mjs';
import { stormForces } from './odin-weather-storm.mjs'; // 雷暴：畫面哪裡打雷、伺服器就推那裡

const SEC = 1e3, ALL = Object.freeze([0, 0, 999, 999]), HOLD = Object.freeze(['sit', 'lee', 'crowd']), MOST = 96; // ALL：整張圖；HOLD：坐下、背風、三人擠一起就不被推；MOST：一場最多幾筆
export const CELL = Object.freeze([[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]].map(Object.freeze)); // RO 方向 0～7 往哪一格
export function dirOf(dx, dy) { // 最接近的 RO 方向（伺服器 pa_nature::dir_of 同一條規則）；沒有方向回 -1
  const s = (a, b) => (Math.abs(a) * 2 < Math.abs(b) ? 0 : Math.sign(a)), x = s(dx, dy), y = s(dy, dx);
  return CELL.findIndex(c => c[0] === x && c[1] === y);
}
// 一陣一陣的風：每隔 lo～hi 秒一陣，間隔固定跟著事件編號；一場最多 MOST 筆
export function gustTimes(event, from, until, [lo, hi], room = MOST) {
  const out = []; for (let i = 0, t = from; out.length < room; i++) { t += Math.round((lo + (hi - lo) * hash32('gust', event.id, i) / 2 ** 32) * SEC); if (t >= until) break; out.push(t); }
  return out;
}
// 沙牆：高峰那一刻撞到觀賞點，最後 40 格走 20 秒（每秒 2 格），從事件那一側推過來
export const WALL = Object.freeze({ far: 40, speed: 2 });
const toward = e => dirOf(e.view.x - e.x, e.view.y - e.y);
function sandstorm(e) {
  const dir = toward(e), [cx, cy] = CELL[dir], n = Math.hypot(cx, cy), { peak, fade } = e.phases, x = Math.round(e.view.x - cx / n * WALL.far), y = Math.round(e.view.y - cy / n * WALL.far);
  return [{ act: 'gust', at: peak - WALL.far / WALL.speed * SEC, speed: WALL.speed, x, y, dir, box: ALL, cells: 2, rest: 9 * SEC, safe: HOLD },
    ...gustTimes(e, peak, fade, [10, 15], MOST - 1).map(at => ({ act: 'gust', at, dir, box: ALL, cells: 1, rest: 9 * SEC, safe: HOLD }))];
}
// 暴風雪：橫著吹（和畫面的風同一個方向，odin-weather-stage.mjs placeOf）
const blizzard = e => gustTimes(e, e.phases.peak, e.phases.fade, [12, 18]).map(at => ({ act: 'gust', at, dir: dirOf(e.view.y - e.y, e.x - e.view.x), box: ALL, cells: 1, rest: 11 * SEC, safe: HOLD }));

// 被捲走的人在哪裡醒來、那句提示寫什麼：全部天氣共用這一個值，要換地方只改這裡（伺服器只收世界樹或沒有怪、搖桿能走的地圖）
export const CARRY_TO = Object.freeze({ map: 'g8l_hub', x: 200, y: 170, text: '你被風捲到世界樹了' });

export const FORCES = { sandstorm, blizzard, typhoon: surgeForces, tornado: tornadoForce, waterspout: spoutForce, thunder: stormForces, dustdevil: e => devilForce(e, HOLD) };
export const OFF = new Set(['waterspout']); // 寫好、先不送：要開就把那一種拿掉（水龍捲等下一支伺服器 PR 一起上）
const LIMIT = Object.freeze({ sandstorm: 10, blizzard: 10, dustdevil: 10 }); // 一場最多把同一個人推幾格

// 送給遊戲伺服器的那一筆；不推人的回 null
export function natureOf(event) {
  const force = (!OFF.has(event.kind) && FORCES[event.kind]?.(event)) || []; if (!force.length) return null;
  const { warn, clear } = event.phases, most = LIMIT[event.kind];
  return { id: event.id, map: event.map, x: event.x, y: event.y, from: warn, until: clear, ...(most && { most }),
    ...(force.some(f => f.act === 'carry') && { to: { map: CARRY_TO.map, x: CARRY_TO.x, y: CARRY_TO.y } }), force };
}
