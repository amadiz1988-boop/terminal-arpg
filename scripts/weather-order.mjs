// 隨時排一場天氣（本機指令，沒有對外入口）：寫進伺服器設定旁的 weather-orders.json，再叫伺服器重讀設定，線上的頁面馬上收到。
//   node scripts/weather-order.mjs 流星雨 斐揚 10:50        那一刻最強；也可以寫「馬上」、「明天 10:50」
//   node scripts/weather-order.mjs 列出 ｜ 取消 <編號｜全部>
// 可加：--強度 弱|中|強|30～100　--最強 <分鐘，1～60，預設 15>　--硬排（時段或天氣不合也排，當地天色跟著換）　--測試帳號 [編號,編號]（只給測試名單看；不寫編號＝用上次的名單）
//       --設定 <伺服器的 runtime 資料夾>　--port <埠>。預設就是這份程式旁邊的那台，所以要在正式機的資料夾裡執行
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { eventsBetween, hasLine, momentAt, nowFrom, orderEvent, unfit } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { KINDS, PLACES, placeName, placesOf, visitOf } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';

const MIN = 60e3, ZONE = 8 * 3600e3, DAY = 86400e3, MOST = 20, SKY = Object.freeze(['aurora', 'meteors', 'eclipse', 'bloodmoon', 'rainbow']), POWER = Object.freeze({ 弱: 0.4, 中: 0.7, 強: 1 });
const clock = ms => new Date(ms + ZONE).toISOString().slice(11, 16), day = ms => Math.floor((ms + ZONE) / DAY); // 台灣時間
class Refused extends Error {}
const no = text => { throw new Refused(text); };
// 這種天氣可以排在哪：天上的到處都行，其他的只有畫得出來的地方；都要飛得過去看
const spotsOf = (kind, place) => PLACES[place].map((s, i) => [s, i]).filter(([s]) => !s.todo && !s.not?.includes(kind) && visitOf({ map: s.map, view: { x: s.view[0], y: s.view[1] } }));
export const placesFor = kind => (SKY.includes(kind) ? Object.keys(PLACES) : [...new Set([...placesOf(kind), ...(KINDS[kind].rare ? [KINDS[kind].rare.place] : [])])]).filter(p => spotsOf(kind, p).length);
function peakOf(words, now) {
  if (words.length === 1 && ['馬上', '現在'].includes(words[0])) return now;
  const m = /^(明天)?(\d{1,2})[:：](\d{2})$/.exec(words.join('')); if (!m || m[2] > 23 || m[3] > 59) no('時間看不懂。寫 10:50、明天 10:50，或「馬上」');
  const at = (day(now) + (m[1] ? 1 : 0)) * DAY - ZONE + (Number(m[2]) * 60 + Number(m[3])) * MIN; if (at < now - MIN) no(`${clock(at)} 已經過了。現在就要演寫「馬上」，要明天演寫「明天 ${clock(at)}」`); return at;
}
// 下單：回新的清單與要說的話。純函式
export function order(file, [name, spoken, ...when], { now, strength = '強', minutes = '15', force = false, test = null }) {
  const kind = Object.keys(KINDS).find(k => KINDS[k].name === name), open = Object.keys(KINDS).filter(k => !KINDS[k].unseen), notes = [];
  if (!kind) no(`沒有「${name ?? ''}」這種天氣。可以選：${open.map(k => KINDS[k].name).join('、')}`);
  if (KINDS[kind].unseen && test === null) no(`「${name}」還沒開放，只能加 --測試帳號 排給測試名單看。已經開放的：${open.map(k => KINDS[k].name).join('、')}`);
  const places = placesFor(kind); if (!places.length) no(`「${name}」還沒有可以排的地點`);
  const place = places.find(p => p === spoken || placeName(p) === spoken); if (!place) no(`「${name}」不能排在「${spoken ?? ''}」。可以選：${places.map(placeName).join('、')}`);
  const power = POWER[strength] ?? Number(strength) / 100, long = Number(minutes); if (!(power >= 0.3 && power <= 1)) no('強度寫 弱、中、強，或 30～100'); if (!(Number.isInteger(long) && long >= 1 && long <= 60)) no('最強幾分鐘要寫 1～60 的整數');
  const testers = test?.length ? test : file.testers; if (test !== null && !testers.length) no('還沒有測試名單。第一次要寫編號：--測試帳號 <帳號編號,帳號編號>');
  const orders = file.orders.filter(o => orderEvent(o)?.phases.clear > now); if (orders.length >= MOST) no(`已經排了 ${MOST} 場，先取消幾場`);
  const id = `o${now.toString(36)}`, options = spotsOf(kind, place), spot = options[now % options.length][1], one = { id, kind, place, spot, at: now, peak: peakOf(when, now), minutes: long, strength: power, ...(test !== null && { test: true }) }, e = orderEvent(one), p = e.phases;
  const near = x => (x.map === e.map || x.place === e.place) && x.phases.announce < p.clear && p.announce < x.phases.clear, taken = orders.map(orderEvent).find(near); if (taken) no(`${taken.placeName}那段時間已經加排了${taken.name}（編號 ${taken.id}），先取消它或換個時間`);
  const why = unfit(kind, e.map, p.peak, p.fade); if (why && !force) no(`${why}。還是要排就加 --硬排${KINDS[kind].hours ? '，當地的天色和雲會調到看得見' : '，當地會換成合適的天氣'}`);
  for (const x of eventsBetween(p.announce, p.clear).filter(near)) notes.push(`原本 ${clock(x.phases.peak)} 的${x.placeName}${x.name}讓給這一場`);
  for (const [moment, at, label] of [['ahead', p.announce, '預告'], ['now', Math.max(p.announce, nowFrom(e)), '正在發生']]) if (momentAt(e, at) === moment && !hasLine(e, moment, at)) notes.push(`提醒：${e.placeName}${e.name}的「${label}」還沒有錄音，那一則會先出字、再播結尾那句`);
  const at = (day(p.peak) > day(now) ? '明天 ' : '') + clock(p.peak);
  return { file: { testers, orders: [...orders, one] }, id, said: [`排好了：${e.placeName}${e.name}，${at} 最強（編號 ${id}${test !== null ? '，只有測試名單看得到' : ''}）`, `${clock(p.warn)} 開始看得到，${clock(p.fade)} 開始減弱，${clock(p.clear)} 結束${e.brief ? '；時間太近，不播預告，只播正在發生' : `；主播 ${clock(p.announce)} 預告`}`, ...notes] };
}
export function cancel(file, which, now) {
  const live = file.orders.filter(o => orderEvent(o)?.phases.clear > now), gone = live.filter(o => which === '全部' || o.id === which); if (!gone.length) no(live.length ? `沒有編號「${which ?? ''}」。現在有：${live.map(o => o.id).join('、')}` : '現在沒有加排的天氣');
  return { file: { ...file, orders: live.filter(o => !gone.includes(o)) }, said: gone.map(o => `取消了：${orderEvent(o).placeName}${orderEvent(o).name}（${o.id}）`) };
}
export const listed = (file, now) => { const live = file.orders.map(o => [o, orderEvent(o)]).filter(([, e]) => e?.phases.clear > now); return live.length ? live.map(([o, e]) => `${o.id}　${day(e.phases.peak) > day(now) ? '明天 ' : ''}${clock(e.phases.peak)} 最強，${clock(e.phases.clear)} 結束　${e.placeName}${e.name}${o.test ? '（測試）' : ''}`) : ['現在沒有加排的天氣']; };

function parse(argv) {
  const words = [], o = { force: false, test: null }, take = { '--強度': 'strength', '--最強': 'minutes', '--設定': 'runtime', '--port': 'port' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (take[a]) o[take[a]] = argv[++i] ?? no(`${a} 後面要寫值`); else if (a === '--硬排') o.force = true;
    else if (a === '--測試帳號') o.test = /^\d+(,\d+)*$/.test(argv[i + 1] ?? '') ? argv[++i].split(',').map(Number) : []; else if (a.startsWith('--')) no(`沒有「${a}」這個選項`); else words.push(a);
  }
  return { words, o };
}
export async function main(argv, { env = process.env, now = Date.now(), say = console.log, post = fetch } = {}) {
  const { words, o } = parse(argv), home = resolve(o.runtime ?? env.RO_RUNTIME_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '../.local/ro-stack')), path = join(home, 'dashboard/weather-orders.json');
  if (!statSync(home, { throwIfNoEntry: false })?.isDirectory()) no(`找不到伺服器的資料夾 ${home}。請在正式機的程式資料夾裡執行，或加 --設定`);
  let file = { testers: [], orders: [] }; try { file = { ...file, ...JSON.parse(readFileSync(path, 'utf8')) }; } catch (error) { if (error.code !== 'ENOENT') no(`${path} 讀不懂，沒有動它：${error.message}`); }
  if (words[0] === '列出') { listed(file, now).forEach(t => say(t)); return; }
  const done = words[0] === '取消' ? cancel(file, words[1], now) : order(file, words, { now, ...o });
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(`${path}.new`, `${JSON.stringify(done.file, null, 1)}\n`); renameSync(`${path}.new`, path); done.said.forEach(t => say(t));
  let body = null; try { const r = await post(`http://127.0.0.1:${o.port ?? env.RO_DASHBOARD_PORT ?? 8788}/api/internal/config-reload`, { method: 'POST' }); if (r.ok) body = await r.json(); } catch { /* 下面一起說 */ }
  if (!body) no('已經存好，但是伺服器沒有回應：它下次啟動時才會生效');
  const ids = body.weatherOrders?.ids; if (!ids || (done.id ? !ids.includes(done.id) : done.file.orders.length !== ids.length)) no('已經存好，但是伺服器沒讀到這一份：它是舊版，或用的是別的設定資料夾');
  say(body.stateSse?.weatherArt === true ? '伺服器收到了，線上的玩家不用重新整理' : '伺服器收到了，但是天氣總開關（weatherArt）關著，玩家看不到');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error instanceof Refused ? error.message : error); process.exitCode = 1; });
