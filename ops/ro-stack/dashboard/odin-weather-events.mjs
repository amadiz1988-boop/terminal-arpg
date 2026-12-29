// 全服氣象事件（純函式）：輸入伺服器時間，輸出誰在哪裡、什麼階段、要播哪幾則。沒有 DOM、不連線、不存東西；同一毫秒每個人算出來完全一樣。
// 時鐘、天氣、亂數全部沿用 odin-gfx-sky.mjs（gameHour、weatherAt、hash32；伺服器時間差由呼叫端用它的 serverNow()）。
// 排法：現實每 4 小時一輪（GAME_EPOCH 起算），一輪 1 個大型＋2 個小型，從預報到解除都落在自己那一輪裡，所以同時最多就是 1＋2。
//   種類用洗牌：大型 5 種 5 輪（20 小時）、小型 8 種 4 輪（16 小時）一定各輪到一次；那一輪排不進去的（例如雨沒停就沒有彩虹）換別種補。
import { GAME_DAY, GAME_EPOCH, gameDay, gameHour, hash32, weatherAt } from './odin-gfx-sky.mjs';
import { KINDS, LINES, PLACES, placeName, placesOf } from './odin-weather-spots.mjs';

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
  const rounds = kinds.length / each, bag = Math.floor(cycle / rounds), at = i => list.slice(i * each, (i + 1) * each), list = shuffled(kinds, bag), last = shuffled(kinds, bag - 1).slice(-each);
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
const overlap = (a, b) => a.announce < b.clear && b.announce < a.clear;
function plan(cycle, slot, kind, others) {
  const start = GAME_EPOCH + cycle * CYCLE, id = `w${cycle}-${slot}`, span = ([a, b], what) => (a + Math.floor(unit(what, id) * (b - a + 1))) * MIN;
  const lead = span(TIMES.lead, 'lead'), length = span(TIMES.peak, 'peak'), places = placesOf(kind), turn = Math.floor(unit('place', id) * places.length);
  for (let i = 0; i < places.length; i++) {
    const place = places[(turn + i) % places.length], where = pickOf(PLACES[place].filter(s => !s.todo), 'spot', id, place), { map } = where, all = [], liked = [];
    for (let peak = start + lead; peak + length + TIMES.fade * MIN <= start + CYCLE; peak += MIN) {
      const time = { announce: peak - lead, clear: peak + length + TIMES.fade * MIN };
      if (others.some(o => (o.map === map || o.place === place) && overlap(o.phases, time)) || !fits(kind, map, peak, peak + length)) continue; // 同一張圖、同一個地名不會同時有兩件事
      all.push(peak); if (KINDS[kind].likes?.(weatherAt(map, peak))) liked.push(peak);
    }
    if (!all.length) continue;
    const peak = pickOf(liked.length ? liked : all, 'at', id), fade = peak + length, { name, size, grade, radius } = KINDS[kind];
    return Object.freeze({ id, number: cycle * 3 + slot, kind, name, size, grade, place, placeName: placeName(place), map, x: where.at[0], y: where.at[1], view: Object.freeze({ x: where.view[0], y: where.view[1] }),
      focus: where.focus ? Object.freeze({ x: where.focus[0], y: where.focus[1] }) : null, radius, strength: Math.round((0.7 + 0.3 * unit('strength', id)) * 100) / 100,
      phases: Object.freeze({ announce: peak - lead, warn: peak - TIMES.warn * MIN, peak, fade, clear: fade + TIMES.fade * MIN }),
      rogueAt: kind === 'typhoon' ? peak + Math.round(length * (0.25 + 0.35 * unit('rogue', id)) / 1000) * 1000 : null }); // 瘋狗浪什麼時候打上來：畫面和播報用同一個時刻
  }
  return null;
}
const kept = new Map(), KEEP = 8; // 算過的幾輪留著（一輪最多試 240 分鐘 × 幾個地點）；滿了丟最舊的
export function cycleEvents(cycle) {
  if (kept.has(cycle)) return kept.get(cycle);
  const out = [], put = (slot, kinds) => { for (const kind of kinds) { const event = plan(cycle, slot, kind, out); if (event) { out.push(event); return kind; } } return null; };
  put(0, dealt(BIG, 1, cycle));
  const pair = dealt(SMALL, 2, cycle), turn = Math.floor(unit('spare', cycle) * SMALL.length), spare = SMALL.map((_, i) => SMALL[(i + turn) % SMALL.length]).filter(k => !pair.includes(k));
  const first = put(1, [pair[0], ...spare]); put(2, [pair[1], ...spare.filter(k => k !== first)]);
  if (kept.size >= KEEP) kept.delete(kept.keys().next().value);
  kept.set(cycle, Object.freeze(out)); return kept.get(cycle);
}
const cyclesBetween = (from, to) => { const out = []; for (let c = cycleAt(from); c <= cycleAt(to); c++) out.push(...cycleEvents(c)); return out; };

export function phaseAt(event, ms) {
  const p = event.phases; return ms < p.announce ? null : ms < p.warn ? 'forecast' : ms < p.peak ? 'warn' : ms < p.fade ? 'peak' : ms < p.clear ? 'fade' : 'clear';
}
// 這一刻畫多強（0～1，已乘 strength）：警戒一開始就看得到（高峰前 10 分鐘那則說「出現」時是真的），高峰全滿，減弱期退到 0。颱風預報期先有長浪
const ease = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
export function intensityAt(event, ms) {
  const p = event.phases, phase = phaseAt(event, ms), swell = event.kind === 'typhoon' ? 0.15 : 0; let v = 0;
  if (phase === 'forecast') v = swell * ease((ms - p.announce) / (5 * MIN));
  else if (phase === 'warn') v = swell + (1 - swell) * (0.4 * ease((ms - p.warn) / (4 * MIN)) + 0.6 * ease((ms - p.warn) / (p.peak - p.warn)));
  else if (phase === 'peak') v = 1; else if (phase === 'fade') v = 1 - ease((ms - p.fade) / (p.clear - p.fade));
  return v * event.strength;
}
// 主函式：current 已發布、還沒解除；upcoming 未來兩小時內會發布的
export function eventsAt(ms, ahead = AHEAD) {
  const list = cyclesBetween(ms, ms + ahead).filter(e => e.phases.clear > ms && e.phases.announce <= ms + ahead).sort((a, b) => a.phases.announce - b.phases.announce || a.number - b.number);
  return { current: list.filter(e => e.phases.announce <= ms).map(e => ({ ...e, phase: phaseAt(e, ms), intensity: intensityAt(e, ms) })), upcoming: list.filter(e => e.phases.announce > ms) };
}

// ── 播報 ──
// 寫死時間的台詞，在 ms 這一刻念對不對（遊戲時刻：世界的日夜就是照它走）。一晚＝傍晚那天的 05:00 到隔天 05:00
export function lineFits(line, event, ms) {
  if (line.off || (line.only && !line.only.includes(event.kind))) return false;
  const evening = t => gameDay(t - 5 * GAME_DAY / 24), { peak, fade } = event.phases;
  if (line.when === 'today') return gameDay(ms) === gameDay(peak);
  if (line.when === 'tonight') return evening(ms) === evening(peak) && inHours(peak, KINDS.noctiluca.hours);
  if (line.when === 'eight') { const eight = GAME_EPOCH + gameDay(ms) * GAME_DAY + 20 * GAME_DAY / 24; return ms < eight && peak <= eight && eight < fade; }
  return true;
}
const minutes = ms => Math.max(1, Math.round(ms / MIN));
const TAKE_CARE = Object.freeze({ red: '請勿靠近', orange: '請提高警覺', yellow: '請留意安全', blue: '經過請留意', wonder: '觀賞請注意安全' });
const spoken = (event, moment, ms) => {
  const named = l => l.place === event.place || (l.kind === 'opener' && event.place.startsWith(l.place)), fit = kind => LINES.filter(l => l.kind === kind && l.say === moment && (l.place === null || named(l)) && lineFits(l, event, ms));
  const own = fit(event.kind), list = own.length ? own : moment === 'publish' ? fit('opener') : moment === 'clear' ? fit('closer') : [];
  return list.length ? pickOf(list, 'line', event.id, moment) : null;
};
// 一則播報的字，分段：voice: true 的是錄好的原句（有語音就同播），其餘是現算的時間與地點，只有字
export function wordsOf(event, moment, ms) {
  const line = spoken(event, moment, ms), said = line ? [{ text: line.text, voice: true }] : [], more = text => [...said, { text, voice: false }], { placeName: where, name } = event, p = event.phases;
  if (moment === 'publish') return more(line && line.kind !== 'opener' ? `預計約${minutes(p.peak - ms)}分鐘後達到高峰。` : `${where}預計約${minutes(p.peak - ms)}分鐘後出現${name}高峰，${TAKE_CARE[event.grade]}。`);
  if (moment === 'soon') return more(line ? `預計約${minutes(p.peak - ms)}分鐘後達到高峰。` : `${where}的${name}約${minutes(p.peak - ms)}分鐘後達到高峰，${TAKE_CARE[event.grade]}。`);
  if (moment === 'rogue' || moment === 'total') return said;
  if (moment === 'clear') return line?.kind === event.kind ? said : [{ text: `${where}的${name}已經結束${event.grade === 'wonder' ? '' : '，警報解除'}。`, voice: false }, ...said];
  return [];
}
const hasLine = (event, say) => LINES.some(l => l.kind === event.kind && l.say === say && l.place === event.place && !l.off);
const momentsOf = event => [['publish', event.phases.announce], ['soon', event.phases.peak - SOON], ...(hasLine(event, 'total') ? [['total', event.phases.peak]] : []), ...(event.rogueAt !== null && hasLine(event, 'rogue') ? [['rogue', event.rogueAt]] : []), ['clear', event.phases.clear]];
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
  return bare(cycle).map((n, i) => ({ ...n, host: mod(from + i * by, HOSTS), grade: n.moment === 'clear' && n.event.grade !== 'wonder' ? 'blue' : n.event.grade, words: wordsOf(n.event, n.moment, n.at) }));
}
// (from, to] 之間該播的；下一則（最多往後看兩輪）
export function noticesBetween(from, to) { const out = []; for (let c = cycleAt(from); c <= cycleAt(to); c++) out.push(...cycleNotices(c).filter(n => n.at > from && n.at <= to)); return out; }
export function nextNotice(ms) { for (let c = cycleAt(ms); c <= cycleAt(ms) + 2; c++) { const n = cycleNotices(c).find(x => x.at > ms); if (n) return n; } return null; }
// 剛上線、剛回到前景補的那一則：高峰中 → 警戒 → 已發布 → 減弱中，同級先大型、再看誰的高峰近。沒有事件＝null
export function catchUp(ms) {
  const RANK = ['peak', 'warn', 'forecast', 'fade'], event = eventsAt(ms, 0).current.sort((a, b) => RANK.indexOf(a.phase) - RANK.indexOf(b.phase) || (a.size === 'big' ? 0 : 1) - (b.size === 'big' ? 0 : 1) || a.phases.peak - b.phases.peak || a.number - b.number)[0];
  if (!event) return null;
  const { placeName: where, name, phases: p, phase } = event, moment = phase === 'forecast' ? 'publish' : phase === 'peak' && hasLine(event, 'total') ? 'total' : 'soon', source = cycleNotices(Math.floor(event.number / 3)).find(n => n.event.id === event.id && n.moment === moment);
  const tail = text => [{ text, voice: false }], line = phase === 'peak' && moment === 'soon' && event.kind === 'typhoon' ? null : spoken(event, moment, ms); // 「即將達到高峰」在高峰中就不對了
  const words = phase === 'forecast' ? wordsOf(event, 'publish', ms) : phase === 'warn' ? wordsOf(event, 'soon', ms)
    : phase === 'peak' ? [...(line ? [{ text: line.text, voice: true }] : []), ...tail(`${where}的${name}正值高峰，約再持續${minutes(p.fade - ms)}分鐘。`)] : tail(`${where}的${name}正在減弱，約${minutes(p.clear - ms)}分鐘後結束。`);
  return { id: `${event.id}:late`, event, moment: 'late', at: ms, host: source.host, grade: event.grade, words };
}
