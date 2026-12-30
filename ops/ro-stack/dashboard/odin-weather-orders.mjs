// 全服氣象事件的「點播單」：伺服器設定檔裡排好的天氣，頁面與伺服器讀同一份（scripts/weather-order.mjs 寫入，經既有的重新讀設定＋推送送到玩家）。
// 純函式、沒有 DOM、不連線、不存東西；點播的事件和自動排程的事件長同一個樣子，畫面、播報、小地圖、飛到現場都走原來的路，不另外做一套。
// 時間一律台灣時間；指定的時刻是「最強（高峰）開始」的時刻，預報、形成、減弱照自動天氣同一個節奏往前後推（odin-weather-events.mjs TIMES）。
import { KINDS, LINES, PLACES, placeName, placesOf } from './odin-weather-spots.mjs';

const MIN = 60e3;
export const ORDER_TIMES = Object.freeze({ lead: 30, warn: 15, peak: 15, fade: 8 }); // 分鐘：高峰前多久發布預報、多久開始形成、預設高峰多久、減弱多久（lead 取自動排程 30～60 的下限，排的時候比較好算）
export const ORDER_LIMITS = Object.freeze({ strength: Object.freeze([0.1, 1]), durationMin: Object.freeze([1, 240]) });

// 現在能點播的種類＝畫面已經做好的（KINDS 沒有 unseen 的，和自動排程同一份名單）；還沒做好的點了也看不到，不給排
export const orderableKinds = () => Object.entries(KINDS).filter(([, k]) => !k.unseen).map(([key, k]) => ({ key, name: k.name }));
const kindKeyOf = text => (KINDS[text] ? text : Object.keys(KINDS).find(k => KINDS[k].name === text) ?? null); // 中文名或英文代號都可以
const placeKeyOf = text => (PLACES[text] ? text : Object.keys(PLACES).find(p => placeName(p) === text) ?? null); // 薑餅城＝姜餅城（畫面上的字和台詞表差一個字，兩個都收）
// 這種天氣能點播到哪些地方：自動排程會去的，加上補錄台詞有念到、而且有站得到的觀賞點的地方（每種天氣在每個城市都有台詞，點播就該去得了）
export function orderPlacesOf(kind) {
  const usable = p => PLACES[p]?.some(s => !s.todo && !s.not?.includes(kind));
  return [...new Set([...placesOf(kind), ...LINES.filter(l => l.kind === kind && !l.off).map(l => l.place)])].filter(usable);
}
const spotOf = (kind, place) => PLACES[place]?.find(s => !s.todo && !s.not?.includes(kind)) ?? null; // 觀賞點固定用第一個站得到的，排的人和看的人都知道去哪裡看

export const orderPhases = order => { const peak = order.peakAt, fade = peak + order.durationMin * MIN; return Object.freeze({ announce: peak - ORDER_TIMES.lead * MIN, warn: peak - ORDER_TIMES.warn * MIN, peak, fade, clear: fade + ORDER_TIMES.fade * MIN }); };
// 設定檔或推送裡的一筆 → 乾淨的點播單；不合的回 null（手改壞了就當沒有這一筆，不讓整個天氣停下來）。peakAt 可以是毫秒或 ISO 字串（設定檔裡寫 ISO，人看得懂）
export function normalizeOrder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id), kind = kindKeyOf(String(raw.kind ?? '')), place = placeKeyOf(String(raw.place ?? ''));
  const peakAt = typeof raw.peakAt === 'string' ? Date.parse(raw.peakAt) : Number(raw.peakAt);
  const durationMin = raw.durationMin === undefined ? ORDER_TIMES.peak : Number(raw.durationMin), strength = raw.strength === undefined ? 1 : Number(raw.strength);
  if (!Number.isSafeInteger(id) || id <= 0 || !kind || KINDS[kind].unseen || !place || !orderPlacesOf(kind).includes(place) || !spotOf(kind, place)) return null;
  if (!Number.isFinite(peakAt) || !(durationMin >= ORDER_LIMITS.durationMin[0] && durationMin <= ORDER_LIMITS.durationMin[1]) || !(strength > 0 && strength <= ORDER_LIMITS.strength[1])) return null;
  return Object.freeze({ id, kind, place, peakAt, durationMin, strength, testOnly: raw.testOnly === true, hard: raw.hard === true });
}
// 整份清單：壞的丟掉、同編號留最後一筆、照編號排；給了 now 就順手把已經結束的清掉（過期自動失效）
export function normalizeOrders(raw, { now = null } = {}) {
  if (!Array.isArray(raw)) return Object.freeze([]);
  const byId = new Map(); for (const item of raw) { const order = normalizeOrder(item); if (order) byId.set(order.id, order); }
  return Object.freeze([...byId.values()].filter(o => now === null || orderPhases(o).clear > now).sort((a, b) => a.id - b.id));
}
// 點播單 → 事件（和 odin-weather-events.mjs plan() 同一個形狀）
export function orderEvent(order) {
  const where = spotOf(order.kind, order.place), { name, size, grade, radius } = KINDS[order.kind];
  return Object.freeze({ id: `o${order.id}`, number: 1_000_000 + order.id, kind: order.kind, name, size, grade, place: order.place, placeName: placeName(order.place), map: where.map, x: where.at[0], y: where.at[1],
    view: Object.freeze({ x: where.view[0], y: where.view[1] }), focus: where.focus ? Object.freeze({ x: where.focus[0], y: where.focus[1] }) : null, ...where.pier && { pier: where.pier }, ...where.lane && { lane: where.lane },
    radius, strength: order.strength, phases: orderPhases(order), rogueAt: null, eye: null, ordered: true, orderId: order.id, testOnly: order.testOnly, hard: order.hard });
}
// 兩件事撞不撞：同一張圖或同一個地名、時間重疊（和自動排程 plan() 同一條規則）
export const orderClashes = (a, b) => (a.map === b.map || a.place === b.place) && a.phases.announce < b.phases.clear && b.phases.announce < a.phases.clear;
// 自動事件＋點播單 → 玩家看到的那一份。硬排的蓋掉撞到的（自動的或先排的）；沒硬排又撞到的不出現（指令那邊本來就會拒絕，這裡是手改設定檔時的保險）。
// 取消的觀賞事件（held）不算撞：它本來就只有一句取消播報，不擋天氣。
export function mergeOrderedEvents(auto, orders) {
  if (!orders.length) return auto;
  let out = [...auto];
  for (const order of orders) {
    const event = orderEvent(order), clash = out.filter(e => !e.held && orderClashes(e, event));
    if (clash.length && !order.hard) continue;
    if (clash.length) out = out.filter(e => !clash.includes(e));
    out.push(event);
  }
  return out;
}
// 送給某個玩家的那一份：測試帳號專用的只給測試帳號，一般玩家連收都不會收到
export const ordersForViewer = (orders, isTest) => orders.filter(o => !o.testOnly || isTest === true).map(({ id, kind, place, peakAt, durationMin, strength, hard }) => ({ id, kind, place, peakAt, durationMin, strength, hard }));
export const orderHost = order => (order.orderId ?? order.id) % 7; // 點播的播報由哪位主播念（照編號輪，連著排的兩張不會同一位）

// ── 台灣時間 ── 台灣沒有夏令時間，固定 UTC+8；不用 Intl，任何機器算出來都一樣
const TAIPEI = 8 * 3600e3, pad = n => String(n).padStart(2, '0');
export function formatTaipei(ms) { const d = new Date(ms + TAIPEI); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
export const taipeiIso = ms => `${formatTaipei(ms).replace(' ', 'T')}:${pad(new Date(ms + TAIPEI).getUTCSeconds())}+08:00`;
// 指令打的時間 → 高峰時刻（毫秒）。「馬上」＝現在就最強；「10:50」＝今天台灣時間 10:50；「明天 01:00」＝明天。錯了丟中文訊息，不默默排下去
export function parseOrderTime(text, now) {
  const said = String(text ?? '').trim();
  if (said === '馬上') return now;
  const m = /^(明天\s*)?(\d{1,2}):(\d{2})$/.exec(said);
  if (!m) throw new Error(`時間「${said}」看不懂。請寫「馬上」，或台灣時間的時:分（例如 10:50），要排明天就寫「明天 01:00」。`);
  const hour = Number(m[2]), minute = Number(m[3]);
  if (hour > 23 || minute > 59) throw new Error(`時間「${said}」不是真的時間：小時要 0～23、分鐘要 0～59（例如 10:50）。`);
  const wall = new Date(now + TAIPEI), peakAt = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + (m[1] ? 1 : 0), hour, minute) - TAIPEI;
  if (peakAt <= now) throw new Error(`時間已經過了：現在是台灣時間 ${formatTaipei(now)}，你排的是 ${formatTaipei(peakAt)}。要排明天的話請寫「明天 ${pad(hour)}:${pad(minute)}」，要馬上開始請寫「馬上」。`);
  return peakAt;
}
// 指令的一筆 → 還沒編號的點播單。每種錯都用中文講清楚哪裡錯、可以填什麼
export function validateOrder({ kindName, placeName: placeText, timeText, strengthText, durationText, testOnly = false, hard = false }, now) {
  const kinds = orderableKinds(), kind = kindKeyOf(String(kindName ?? ''));
  if (!kind) throw new Error(`沒有「${kindName}」這種天氣。可以點播的是：${kinds.map(k => k.name).join('、')}。`);
  if (KINDS[kind].unseen) throw new Error(`「${KINDS[kind].name}」的畫面還沒做好，現在不能點播（${KINDS[kind].unseen}）。可以點播的是：${kinds.map(k => k.name).join('、')}。`);
  const places = orderPlacesOf(kind), place = placeKeyOf(String(placeText ?? ''));
  if (!place) throw new Error(`沒有「${placeText}」這個地點，請檢查有沒有打錯字。「${KINDS[kind].name}」可以排在：${places.map(placeName).join('、')}。`);
  if (!places.includes(place)) throw new Error(`「${KINDS[kind].name}」不能出現在「${placeName(place)}」。可以排在：${places.map(placeName).join('、')}。`);
  const strength = strengthText === undefined ? 1 : Number(strengthText);
  if (!Number.isFinite(strength) || strength < ORDER_LIMITS.strength[0] || strength > ORDER_LIMITS.strength[1]) throw new Error(`強度「${strengthText}」不行：請填 ${ORDER_LIMITS.strength[0]}～${ORDER_LIMITS.strength[1]} 的數字（例如 --強度 0.8），不填就是 1（最強）。`);
  const durationMin = durationText === undefined ? ORDER_TIMES.peak : Number(durationText);
  if (!Number.isFinite(durationMin) || durationMin < ORDER_LIMITS.durationMin[0] || durationMin > ORDER_LIMITS.durationMin[1]) throw new Error(`多久「${durationText}」不行：請填 ${ORDER_LIMITS.durationMin[0]}～${ORDER_LIMITS.durationMin[1]} 的分鐘數（例如 --多久 12），不填就是 ${ORDER_TIMES.peak} 分鐘。`);
  return { kind, place, peakAt: parseOrderTime(timeText, now), durationMin, strength, testOnly: testOnly === true, hard: hard === true };
}
