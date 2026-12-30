// 全服氣象事件（純函式）：輸入伺服器時間，輸出誰在哪裡、什麼階段、要播哪幾則。沒有 DOM、不連線、不存東西；同一毫秒每個人算出來完全一樣。
// 時鐘、天氣、亂數全部沿用 odin-gfx-sky.mjs（gameHour、weatherAt、hash32；伺服器時間差由呼叫端用它的 serverNow()）。
// 排法：現實每 4 小時一輪（GAME_EPOCH 起算），一輪 1 個大型＋2 個小型，從預報到解除都落在自己那一輪裡，所以同時最多就是 1＋2。
//   種類用洗牌：大型幾種就幾輪、小型兩種一輪，一袋裡一定各輪到一次；那一輪排不進去的（例如雨沒停就沒有彩虹）換別種補。
import { GAME_DAY, GAME_EPOCH, gameDay, gameHour, hash32, weatherAt } from './odin-gfx-sky.mjs';
import { KINDS, LINES, PLACES, SHOWS, placeName, placesOf } from './odin-weather-spots.mjs';

const MIN = 60e3, unit = (...p) => hash32('wx', ...p) / 4294967296, pickOf = (list, ...p) => list[Math.floor(unit(...p) * list.length)];
export const CYCLE = 4 * 3600e3, AHEAD = 2 * 3600e3, SOON = 10 * MIN;
export const TIMES = Object.freeze({ lead: Object.freeze([30, 60]), peak: Object.freeze([10, 20]), warn: 15, fade: 8 }); // 分鐘：發布到高峰、高峰多久、高峰前多久開始警戒、減弱多久
export const PHASES = Object.freeze({ forecast: '預報', warn: '警戒', peak: '高峰', fade: '減弱', clear: '解除' });
const seen = size => Object.freeze(Object.keys(KINDS).filter(k => KINDS[k].size === size && !KINDS[k].unseen)), BIG = seen('big'), SMALL = seen('small'); // 只排真的有畫面的
export const cycleAt = ms => Math.floor((ms - GAME_EPOCH) / CYCLE);
const mod = (a, n) => ((a % n) + n) % n;

// 第 bag 袋的順序。接袋的地方不連著同一種：第一組和上一袋最後一組有重複，就和後面第一個沒重複的組對調（只動最後一組以外的，所以不用往前追）
function shuffled(kinds, bag) {
  const out = [...kinds];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(unit('bag', out.length, bag, i) * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
function dealt(kinds, each, cycle) {
  if (!kinds.length) return []; // 這一類全關著＝這個位子空著
  const rounds = Math.ceil(kinds.length / each), bag = Math.floor(cycle / rounds), at = i => list.slice(i * each, (i + 1) * each), list = shuffled(kinds, bag), last = shuffled(kinds, bag - 1).slice(-each);
  let first = 0; while (first < rounds - 1 && at(first).some(k => last.includes(k))) first++;
  const i = mod(cycle, rounds); return at(i === 0 ? first : i === first ? 0 : i);
}

const inHours = (ms, [from, to]) => { const h = gameHour(ms); return (h >= from && h <= to) || h + 24 <= to; };
// 這個時刻開始高峰行不行：時段對、該剛下過雨的真的剛停
function fits(kind, map, peak, fade) {
  const K = KINDS[kind], soon = peak - SOON;
  if (K.hours && !(inHours(soon, K.hours) && inHours(fade, K.hours))) return false;
  if (K.after !== 'rain') return true;
  const w = weatherAt(map, soon); return w.blend === 1 && w.rain === 0 && weatherAt(map, w.startsAt - 1).rain > 0 && fade <= w.endsAt; // 播「雨勢停歇」時雨已經停透，整段高峰都沒再下
}
// 颱風眼經過的那 60～90 秒：排在瘋狗浪（最晚在高峰的六成）之後，過完高峰至少還剩一分鐘，看得到風雨吹回來。這是唯一定時間的地方：風雨、浪讀這一格（odin-sea-event.mjs eyeAt），雲和天色讀算好的 weather.eye
const eyeOf = (id, peak, length) => { const from = peak + Math.round(length * (0.68 + 0.04 * unit('eye', id)) / 1000) * 1000; return Object.freeze({ from, until: from + Math.round(60 + 30 * unit('eye-long', id)) * 1000 }); };
const overlap = (a, b) => a.announce < b.clear && b.announce < a.clear;
// 一件事的完整資料：固定排的（plan）和加排的（orderEvent）都從這裡出來。where＝PLACES 的一個點
function eventOf({ id, number, kind, place, where, strength, phases, ...more }) {
  const { name, size, grade, radius } = KINDS[kind], { peak, fade } = phases, length = fade - peak;
  return Object.freeze({ id, number, kind, name, size, grade, place, placeName: placeName(place), map: where.map, x: where.at[0], y: where.at[1], view: Object.freeze({ x: where.view[0], y: where.view[1] }),
    focus: where.focus ? Object.freeze({ x: where.focus[0], y: where.focus[1] }) : null, ...where.pier && { pier: where.pier }, ...where.lane && { lane: where.lane }, radius, strength, phases,
    rogueAt: kind === 'typhoon' ? peak + Math.round(length * (0.25 + 0.35 * unit('rogue', id)) / 1000) * 1000 : null, eye: kind === 'typhoon' ? eyeOf(id, peak, length) : null, ...more }); // 瘋狗浪什麼時候打上來、颱風眼什麼時候經過：畫面和播報用同一個時刻
}
function plan(cycle, slot, kind, others) {
  const start = GAME_EPOCH + cycle * CYCLE, id = `w${cycle}-${slot}`, span = ([a, b], what) => (a + Math.floor(unit(what, id) * (b - a + 1))) * MIN;
  const { rare } = KINDS[kind], lead = span(TIMES.lead, 'lead'), length = span(TIMES.peak, 'peak'), usual = placesOf(kind), turn = Math.floor(unit('place', id) * usual.length), places = usual.map((_, i) => usual[(turn + i) % usual.length]);
  if (rare && unit('rare', id) < rare.odds) places.unshift(rare.place); // 天氣不合就往下挑平常的
  for (const place of places) {
    const where = pickOf(PLACES[place].filter(s => !s.todo && !s.not?.includes(kind)), 'spot', id, place), { map } = where, all = [], liked = [];
    for (let peak = start + lead; peak + length + TIMES.fade * MIN <= start + CYCLE; peak += MIN) {
      const time = { announce: peak - lead, clear: peak + length + TIMES.fade * MIN };
      if (others.some(o => (o.map === map || o.place === place) && overlap(o.phases, time)) || !fits(kind, map, peak, peak + length) || (place === rare?.place && !rare.when(weatherAt(map, peak), peak))) continue; // 同一張圖、同一個地名不會同時有兩件事
      all.push(peak); if (KINDS[kind].likes?.(weatherAt(map, peak))) liked.push(peak);
    }
    if (!all.length) continue;
    const peak = pickOf(liked.length ? liked : all, 'at', id), fade = peak + length;
    return eventOf({ id, number: cycle * 3 + slot, kind, place, where, strength: Math.round((0.7 + 0.3 * unit('strength', id)) * 100) / 100, phases: Object.freeze({ announce: peak - lead, warn: peak - TIMES.warn * MIN, peak, fade, clear: fade + TIMES.fade * MIN }) });
  }
  return null;
}
// 觀賞事件（SHOWS）：固定時刻到場。同一張圖或同一個地名、那段時間有警報類天氣＝天氣優先，這一趟取消（held：只播取消那一句，沒有畫面也不能飛過去）
const ALERT = Object.freeze(['yellow', 'orange', 'red']);
function showsIn(cycle, weather) {
  const out = [], from = GAME_EPOCH + cycle * CYCLE;
  for (const s of SHOWS) if (s.on && s.spots.length) for (let turn = Math.ceil((from - GAME_EPOCH) / (s.every * MIN)), t; (t = GAME_EPOCH + turn * s.every * MIN) < from + CYCLE; turn++) {
    const where = s.spots[mod(turn, s.spots.length)], warn = t + s.at * MIN, peak = warn + s.come * MIN, fade = peak + s.stay * MIN, phases = Object.freeze({ announce: warn - s.lead * MIN, warn, peak, fade, clear: fade + s.leave * MIN });
    out.push(Object.freeze({ id: `s${turn}-${s.kind}`, number: cycle * 3 + 3, kind: s.kind, show: s, name: s.name, size: 'show', grade: 'wonder', place: where.place, placeName: placeName(where.place), map: where.map, x: where.at[0], y: where.at[1], view: Object.freeze({ x: where.view[0], y: where.view[1] }),
      focus: where.focus ? Object.freeze({ x: where.focus[0], y: where.focus[1] }) : null, radius: s.radius, strength: 1, phases, rogueAt: null,
      held: weather.some(w => ALERT.includes(w.grade) && (w.map === where.map || w.place === where.place) && w.phases.warn < phases.clear && phases.warn < w.phases.clear) }));
  }
  return out;
}
const kept = new Map(), KEEP = 8; // 算過的幾輪留著（一輪最多試 240 分鐘 × 幾個地點）；滿了丟最舊的
export function cycleEvents(cycle) {
  if (kept.has(cycle)) return kept.get(cycle);
  const out = [], put = (slot, kinds) => { for (const kind of kinds) { const event = plan(cycle, slot, kind, out); if (event) { out.push(event); return kind; } } return null; };
  put(0, dealt(BIG, 1, cycle));
  const pair = dealt(SMALL, 2, cycle), turn = Math.floor(unit('spare', cycle) * SMALL.length), spare = SMALL.map((_, i) => SMALL[(i + turn) % SMALL.length]).filter(k => !pair.includes(k));
  const first = put(1, [pair[0], ...spare]); put(2, [...pair.slice(1), ...spare.filter(k => k !== first)]); // 小型種類是單數時，每袋最後一輪只發到一個，另一個用替補
  out.push(...showsIn(cycle, out));
  if (kept.size >= KEEP) kept.delete(kept.keys().next().value);
  kept.set(cycle, Object.freeze(out)); return kept.get(cycle);
}
const cyclesBetween = (from, to) => { const out = []; for (let c = cycleAt(from); c <= cycleAt(to); c++) out.push(...cycleEvents(c)); return out; };

// ── 加排（scripts/weather-order.mjs 下單 → 伺服器設定 → 推給頁面）── 一筆 { id, kind, place, spot 第幾個觀賞點, at 下單時刻, peak, minutes 最強幾分鐘, strength }。
// 同一張圖或同一個地名、時間重疊的固定場次讓給它；固定場次本身的排法、主播都不變。時間太近（不到 BRIEF）就不預告，只播正在發生
export const LEAST = 2 * MIN, BRIEF = 5 * MIN;
let orders = Object.freeze([]);
export function orderEvent(o) { // 看不懂的（別的版本才有的天氣或地點）＝沒有這一筆
  const where = PLACES[o?.place]?.[o.spot]; if (!KINDS[o?.kind] || !where || where.todo || ![o.at, o.peak, o.minutes, o.strength].every(Number.isFinite)) return null;
  const announce = Math.max(o.at, o.peak - TIMES.lead[1] * MIN), warn = Math.max(announce + MIN, o.peak - TIMES.warn * MIN), peak = Math.max(o.peak, warn + MIN), fade = peak + o.minutes * MIN;
  return eventOf({ id: String(o.id), number: -1, kind: o.kind, place: o.place, where, strength: o.strength, phases: Object.freeze({ announce, warn, peak, fade, clear: fade + TIMES.fade * MIN }), ordered: true, brief: peak - announce < BRIEF });
}
export function setOrders(list) { orders = Object.freeze((Array.isArray(list) ? list : []).map(orderEvent).filter(Boolean)); }
const yields = e => orders.some(o => (o.map === e.map || o.place === e.place) && overlap(o.phases, e.phases) && (!e.show || ALERT.includes(o.grade)));
export const eventsBetween = (from, to) => [...cyclesBetween(from, to).filter(e => !yields(e)), ...orders];
// 這個時間、這個地方適不適合；適合＝null，不然說原因（下單時提醒；硬排的當地天色照 hourShift、雲照事件自己的天氣換過去）
export function unfit(kind, map, peak, fade) {
  const K = KINDS[kind], w = weatherAt(map, peak), clear = { rain: 0, snow: 0, fog: 0, petal: 0 };
  if (K.hours && !(inHours(peak, K.hours) && inHours(fade, K.hours))) return `${K.name}要在${K.hours[1] > 24 ? '晚上' : '白天'}才看得到，那時候遊戲裡是 ${Math.floor(gameHour(peak))} 點`;
  if (K.after === 'rain') return fits(kind, map, peak, fade) ? null : `${K.name}要雨剛停才有，那時候當地沒有剛下過雨`;
  return K.likes?.(clear) && !K.likes(w) ? `那時候當地${w.snow > 0 ? '在下雪' : w.rain > 0 ? '在下雨' : w.fog >= 0.5 ? '有霧' : '飄著花瓣'}，不容易看清楚` : null;
}
// 加排的事件時段不合（白天排流星雨）：當地的太陽要往前或往後撥多少（毫秒），撥到那種天氣看得見的時段邊上；時段合、固定場次＝0
export function hourShift(event, ms) {
  const { hours } = KINDS[event.kind] ?? {}; if (!event.ordered || !hours || inHours(ms, hours)) return 0;
  const gap = t => [mod(hours[0] - gameHour(t), 24), mod(gameHour(t) - hours[1], 24)], end = event.phases.clear, [on, back] = gap(end); // 往哪邊撥看結束那一刻：中途不會換邊
  return (inHours(end, hours) || on <= back ? gap(ms)[0] : -gap(ms)[1]) * GAME_DAY / 24;
}

export function phaseAt(event, ms) {
  const p = event.phases; return ms < p.announce ? null : ms < p.warn ? 'forecast' : ms < p.peak ? 'warn' : ms < p.fade ? 'peak' : ms < p.clear ? 'fade' : 'clear';
}
// 這一刻畫多強（0～1，已乘 strength）：警戒一開始就看得到（高峰前 10 分鐘那則說「出現」時是真的），高峰全滿，減弱期退到 0。颱風預報期先有長浪
const ease = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
// 日蝕照實錄（g211-weather-evidence/tables/日蝕.md）：全食只有 3 分鐘，最後 45 秒才忽然黑、結束 15 秒就亮回來，其餘時間停在細月牙
const TOTAL = 3 * MIN;
export const totalUntil = event => Math.min(event.phases.fade, event.phases.peak + TOTAL);
export const ECLIPSE_IN = 45e3, ECLIPSE_OUT = 15e3, CRESCENT = 0.9; // 從細月牙到全遮、從全遮回細月牙各多久；停在細月牙時遮多少
export function eclipseAt(p, ms) { // 遮了多少（0～1）：天空、光照、地上的互動（odin-eclipse-touch.mjs）和播報都看這一條
  const end = totalUntil({ phases: p }), at = (a, b, from, to) => from + (to - from) * Math.min(1, Math.max(0, (ms - a) / (b - a)));
  return ms < p.warn || ms >= p.clear ? 0 : ms < p.peak - ECLIPSE_IN ? at(p.warn, p.peak - ECLIPSE_IN, 0, CRESCENT) : ms < p.peak ? at(p.peak - ECLIPSE_IN, p.peak, CRESCENT, 1) : ms < end ? 1 : ms < end + ECLIPSE_OUT ? at(end, end + ECLIPSE_OUT, 1, CRESCENT) : ms < p.fade ? at(end + ECLIPSE_OUT, p.fade, CRESCENT, 0.7) : at(p.fade, p.clear, 0.7, 0);
}
export function intensityAt(event, ms) {
  if (event.kind === 'eclipse') return eclipseAt(event.phases, ms) * event.strength;
  const p = event.phases, phase = phaseAt(event, ms), swell = event.kind === 'typhoon' ? 0.15 : 0; let v = 0;
  if (phase === 'forecast') v = swell * ease((ms - p.announce) / (5 * MIN));
  else if (phase === 'warn') v = swell + (1 - swell) * (0.4 * ease((ms - p.warn) / (4 * MIN)) + 0.6 * ease((ms - p.warn) / (p.peak - p.warn)));
  else if (phase === 'peak') v = 1; else if (phase === 'fade') v = 1 - ease((ms - p.fade) / (p.clear - p.fade));
  return v * event.strength;
}
const during = (ms, ahead) => eventsBetween(ms, ms + ahead).filter(e => e.phases.clear > ms && e.phases.announce <= ms + ahead).sort((a, b) => a.phases.announce - b.phases.announce || a.number - b.number);
// 主函式：current 已發布、還沒解除；upcoming 未來兩小時內會發布的
export function eventsAt(ms, ahead = AHEAD) {
  const list = during(ms, ahead).filter(e => !e.held);
  return { current: list.filter(e => e.phases.announce <= ms).map(e => ({ ...e, phase: phaseAt(e, ms), intensity: intensityAt(e, ms) })), upcoming: list.filter(e => e.phases.announce > ms) };
}

// ── 播報 ── 一件事只播兩種、各一次：預告（ahead，發布那一刻）、正在發生（now，畫面看得到的時候）。結束不播。取消的觀賞事件只播 held 那一句
// 寫死時間的台詞，在 ms 這一刻念對不對（遊戲時刻：世界的日夜就是照它走）。一晚＝傍晚那天的 05:00 到隔天 05:00
export function lineFits(line, event, ms) {
  if (line.off || (line.only && !line.only.includes(event.kind))) return false;
  const evening = t => gameDay(t - 5 * GAME_DAY / 24), { peak, fade } = event.phases;
  if (line.when === 'today') return gameDay(ms) === gameDay(peak);
  if (line.when === 'tonight') return evening(ms) === evening(peak) && inHours(peak, KINDS.noctiluca.hours);
  if (line.when === 'eight') { const eight = GAME_EPOCH + gameDay(ms) * GAME_DAY + 20 * GAME_DAY / 24; return ms < eight && peak <= eight && eight < fade; }
  if (line.when === 'before') return ms < peak;
  if (line.when === 'total') return ms >= peak && ms < totalUntil(event);
  if (line.when === 'rogue') return event.rogueAt !== null && ms >= event.rogueAt && ms < fade;
  return true;
}
const minutes = ms => Math.max(1, Math.round(ms / MIN));
const TAKE_CARE = Object.freeze({ red: '請勿靠近', orange: '請提高警覺', yellow: '請留意安全', blue: '經過請留意', wonder: '觀賞請注意安全' });
// 「正在發生」什麼時候播：有危險的（黃、橘、紅）高峰前 10 分鐘，警戒期就叫人避開；來看的（天象奇觀、藍）高峰開始那一刻，人飛過去正好最好看；觀賞事件＝到場
export const nowFrom = event => (event.show ? event.phases.warn : event.grade === 'wonder' || event.grade === 'blue' ? event.phases.peak : event.phases.peak - SOON);
export const momentAt = (event, ms) => (ms < event.phases.announce || ms >= event.phases.clear || (event.brief && ms < nowFrom(event)) ? null : event.held ? 'held' : ms < nowFrom(event) ? 'ahead' : 'now');
// 這一則的第一句有沒有錄音（沒有＝先出字）
export const hasLine = (event, moment, ms) => spoken(event, moment, ms) !== null;
const spoken = (event, moment, ms) => {
  const named = l => l.place === event.place || (l.kind === 'opener' && event.place.startsWith(l.place)), fit = kind => LINES.filter(l => l.kind === kind && l.say === moment && named(l) && lineFits(l, event, ms));
  const own = fit(event.kind), list = own.length ? own : moment === 'ahead' ? fit('opener') : [];
  return list.length ? pickOf(list, 'line', event.id, moment) : null;
};
// 現在到哪一步、還有多久：播報的字、展開那一行、大地圖小卡都用這一句，才不會互相矛盾
export function stateText(event, ms) {
  const p = event.phases, phase = event.show && ms >= p.warn && ms < p.clear ? 'peak' : phaseAt(event, ms), left = `約再持續${minutes(p.clear - ms)}分鐘`;
  if (event.held) return '這一趟取消';
  return phase === 'forecast' ? (event.show ? `約${minutes(p.warn - ms)}分鐘後開始` : `預計約${minutes(p.peak - ms)}分鐘後達到高峰`) : phase === 'warn' ? `正在形成，約${minutes(p.peak - ms)}分鐘後最強` : phase === 'peak' ? `正在進行，${left}` : phase === 'fade' ? `正在減弱，${left}` : '已結束';
}
// 一則播報的字，分段：voice: true 的是錄好的原句（有語音就同播），其餘是現算的時間與地點，只有字。錄好的排在一起念，中間不空白
export function wordsOf(event, moment, ms) {
  const { placeName: where, name, phases: p, show } = event, said = text => ({ text, voice: true }), more = text => ({ text, voice: false }), state = stateText(event, ms);
  if (show) {
    const step = moment !== 'now' ? moment : ms < p.peak ? 'come' : ms < p.fade ? 'stay' : 'leave', list = show.says[step], out = [list.length ? said(pickOf(list, 'line', event.id, step)) : more(`${where}的${name}${state}。`)];
    return moment === 'held' || step === 'leave' ? out : [...out, said(pickOf(show.end, 'end', event.id, moment)), ...(moment === 'ahead' ? [more(`${state}。`)] : [])];
  }
  const line = spoken(event, moment, ms), closer = said(pickOf(LINES.filter(l => l.kind === 'closer'), 'end', event.id, moment).text), peak = `預計約${minutes(p.peak - ms)}分鐘後`;
  const tail = moment === 'ahead' ? (line && line.kind !== 'opener' ? `${state}。` : `${where}${peak}出現${name}高峰，${TAKE_CARE[event.grade]}。`) : line ? `目前${state}。` : `${where}的${name}${state}，${TAKE_CARE[event.grade]}。`;
  return line ? [said(line.text), closer, more(tail)] : [more(tail), closer];
}
const momentsOf = event => (event.brief ? [['now', Math.max(event.phases.announce, nowFrom(event))]] : event.held ? [['held', event.phases.announce]] : [['ahead', event.phases.announce], ['now', nowFrom(event)]]);
// 主播：照事件編號決定（那一輪所有播報依時間排好，每則往下跳固定幾位）。7 位都是質數跳法，相鄰兩則一定不同人；奇數輪再避開左右兩輪頭尾
export const HOSTS = 7;
const step = cycle => 1 + Math.floor(unit('step', cycle) * (HOSTS - 1));
function bare(cycle) { return cycleEvents(cycle).flatMap(event => momentsOf(event).map(([moment, at]) => ({ id: `${event.id}:${moment}`, event, moment, at }))).sort((a, b) => a.at - b.at || a.event.number - b.event.number); }
function firstHost(cycle) {
  const base = Math.floor(unit('host', cycle) * HOSTS); if (mod(cycle, 2) === 0) return base;
  const before = mod(firstHost(cycle - 1) + (bare(cycle - 1).length - 1) * step(cycle - 1), HOSTS), after = firstHost(cycle + 1), reach = (bare(cycle).length - 1) * step(cycle);
  for (let i = 0; i < HOSTS; i++) { const h = (base + i) % HOSTS; if (h !== before && mod(h + reach, HOSTS) !== after) return h; }
  return base;
}
export function cycleNotices(cycle) {
  const from = firstHost(cycle), by = step(cycle);
  return bare(cycle).map((n, i) => ({ ...n, host: mod(from + i * by, HOSTS), grade: n.event.grade, words: wordsOf(n.event, n.moment, n.at) }));
}
// 加排的主播照編號抽，預告和正在發生相鄰兩位
const orderHost = (event, moment) => (Math.floor(unit('host', event.id) * HOSTS) + (moment === 'now' ? 1 : 0)) % HOSTS;
// (from, to] 之間該播的（只有固定場次）；下一則（最多往後看兩輪）
export function noticesBetween(from, to) { const out = []; for (let c = cycleAt(from); c <= cycleAt(to); c++) out.push(...cycleNotices(c).filter(n => n.at > from && n.at <= to)); return out; }
export function nextNotice(ms) {
  let next = null; for (let c = cycleAt(ms); c <= cycleAt(ms) + 2 && !next; c++) next = cycleNotices(c).find(x => x.at > ms && !yields(x.event)) ?? null;
  for (const event of orders) for (const [moment, at] of momentsOf(event)) if (at > ms && !(next?.at <= at)) next = { id: `${event.id}:${moment}`, event, moment, at, host: orderHost(event, moment), grade: event.grade, words: wordsOf(event, moment, at) };
  return next;
}
// 這一刻該播的（還沒結束的每件事各一則，字照現在算）：正在發生的先、天氣先於觀賞事件、大型先、誰的高峰近誰先。頁面開著、剛打開、回到前景都只問這一個，播過沒有由頁面自己記
export function noticesNow(ms) {
  const rank = n => (n.moment === 'now' ? 0 : 10) + (n.event.show ? 5 : 0) + (n.event.size === 'big' ? 0 : 1);
  return during(ms, 0).filter(event => !event.brief || momentAt(event, ms)).map(event => { const moment = momentAt(event, ms), id = `${event.id}:${moment}`, { host, grade } = event.ordered ? { host: orderHost(event, moment), grade: event.grade } : cycleNotices(cycleAt(event.phases.announce)).find(n => n.id === id); return { id, event, moment, at: ms, host, grade, words: wordsOf(event, moment, ms) }; })
    .sort((a, b) => rank(a) - rank(b) || a.event.phases.peak - b.event.phases.peak || a.event.number - b.event.number);
}
