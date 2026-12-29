// 全服氣象事件的統計與清單（docs/cloud/weather-1-news.md「完成」一節要附的）。只算、只印 markdown。
// 用法：node scripts/weather-events-report.mjs [開始日期，預設 2026-12-29] [天數，預設 30]
import { cycleAt, cycleNotices, eventsAt } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { KINDS, LINES, PLACES } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';

const MIN = 60e3, from = Date.parse(process.argv[2] ?? '2026-12-29'), days = Number(process.argv[3] ?? 30), to = from + days * 24 * 60 * MIN;
if (!Number.isFinite(from) || !(days > 0)) throw new Error('用法：node scripts/weather-events-report.mjs 2026-12-29 30');
const notices = []; for (let c = cycleAt(from); c <= cycleAt(to); c++) notices.push(...cycleNotices(c).filter(n => n.event.phases.announce >= from && n.event.phases.announce < to));
const events = [...new Map(notices.map(n => [n.event.id, n.event])).values()], range = f => { const v = events.map(f); return `${Math.min(...v)}～${Math.max(...v)}`; };
let big = 0, small = 0; const held = {}; // 每分鐘看一次同時幾件
for (let t = from; t < to; t += MIN) { const now = eventsAt(t, 0).current, b = now.filter(e => e.size === 'big').length; big = Math.max(big, b); small = Math.max(small, now.length - b); held[now.length] = (held[now.length] ?? 0) + 1; }
const total = days * 24 * 60, voiced = notices.filter(n => n.words.some(w => w.voice)), spoken = new Set(voiced.flatMap(n => n.words.filter(w => w.voice).map(w => w.text))), hosts = Array(7).fill(0); for (const n of voiced) hosts[n.host]++;
const row = (...cells) => console.log(`| ${cells.join(' | ')} |`);
console.log(`### ${days} 天排程統計（${new Date(from).toISOString().slice(0, 10)} 起）\n`);
row('項目', '結果'); row('---', '---'); row('事件', `${events.length} 件（大型 ${events.filter(e => e.size === 'big').length}、小型 ${events.filter(e => e.size === 'small').length}）`); row('同時最多', `大型 ${big}、小型 ${small}`);
row('提前預報（分鐘）', range(e => (e.phases.peak - e.phases.announce) / MIN)); row('高峰長度（分鐘）', range(e => (e.phases.fade - e.phases.peak) / MIN)); row('同時 0／1／2／3 件的時間', [0, 1, 2, 3].map(n => `${Math.round((held[n] ?? 0) / total * 100)}%`).join('／'));
row('播報', `${notices.length} 則，${voiced.length} 則有主播語音、${notices.length - voiced.length} 則只有字`); row('相鄰兩則同一位主播', `${notices.filter((n, i) => i && n.host === notices[i - 1].host).length} 次`); row('七位主播各念', `${hosts.join('、')} 則`); row('念到的台詞', `${spoken.size}／${LINES.length} 句`);
console.log('\n| 現象 | 大小 | 次數 | 發生地 |\n| --- | --- | --- | --- |');
for (const [kind, K] of Object.entries(KINDS)) { const mine = events.filter(e => e.kind === kind), places = {}; for (const e of mine) places[e.placeName] = (places[e.placeName] ?? 0) + 1; row(K.name, K.size === 'big' ? '大型' : '小型', mine.length, Object.entries(places).map(([p, n]) => `${p} ${n}`).join('、')); }
console.log('\n### 停用的台詞\n\n| 編號 | 台詞 | 原因 |\n| --- | --- | --- |'); LINES.forEach((l, i) => { if (l.off) row(i + 1, l.text, l.why); });
console.log('\n### 待補座標\n\n| 地名 | 地圖 | 目前座標 | 觀看點 | 原因 |\n| --- | --- | --- | --- | --- |'); for (const [place, list] of Object.entries(PLACES)) for (const s of list) if (s.todo) row(place, s.map, s.at.join(', '), s.view.join(', '), s.why);
console.log('\n### 現在不會念到的台詞（沒停用）\n'); LINES.forEach((l, i) => { if (!l.off && !spoken.has(l.text)) console.log(`- ${i + 1}. ${l.text}`); });
