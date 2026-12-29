// G8L-211 鬼島航空、鬼島海運的航班顯示：上方航班條、登機門牌、完整看板。排法照國際機場（g211-ship-events/航班顯示依據.md）。
// 全部由班表算出來（odin-ship-motion.mjs flight），不存狀態、不輪詢；要停飛或延誤由伺服器給 hold，沒給就不會出現。
import { NEAR, flight, flightAt } from './odin-ship-motion.mjs';
import { LAST, shutAt } from './odin-ship-lines.mjs';

const CITY = Object.freeze({ einbroch: '艾音布羅克', yuno: '朱諾', lighthalzen: '里希塔樂', izlude: '依斯魯得', alberta: '艾爾貝塔' });
const GATE = Object.freeze({ air: Object.freeze({ einbroch: 'A1', yuno: 'A2', lighthalzen: 'A3', izlude: 'A4' }), ship: Object.freeze({ alberta: '1', izlude: '2' }) });
const WORD = Object.freeze({ air: Object.freeze({ gate: '登機門', open: '開放登艇', last: '最後登艇', closed: '登艇截止', gone: '已起飛', near: '即將降落', go: '起飛' }), ship: Object.freeze({ gate: '碼頭', open: '開放登船', last: '最後登船', closed: '登船截止', gone: '已開船', near: '即將進港', go: '開船' }) });
const HM = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const LATE = '已截止登船，請等下一班';
export const gateOf = f => GATE[f.kind][f.from];
export const clock = ms => HM.format(ms);
export const left = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// hold：伺服器說這班延誤或停飛時才有 { [班次 id]: 'late' | 'cancel' }
export function status(f, now, hold = {}) {
  const w = WORD[f.kind], h = hold[f.id];
  if (h) return h === 'cancel' ? { key: 'cancel', text: '取消' } : { key: 'late', text: '延誤' };
  if (now < f.openAt) return { key: 'due', text: '準時' };
  if (now < shutAt(f) - LAST * 1000) return { key: 'open', text: w.open };
  if (now < shutAt(f)) return { key: 'last', text: w.last };
  if (now < f.departAt) return { key: 'closed', text: w.closed };
  if (now < f.arriveAt - NEAR[f.kind] * 1000) return { key: 'gone', text: w.gone };
  return now < f.arriveAt ? { key: 'near', text: w.near } : { key: 'there', text: '已抵達' };
}
// 抵達那一區看的是「到我們這裡了沒」：還沒從上一站離開就是準時
const inbound = (f, now, hold) => now < f.departAt && !hold?.[f.id] ? { key: 'due', text: '準時' } : status(f, now, hold);
// 看板只列本站：出發（剛走的留 20 秒，同廣播）、抵達（剛到的留 2 分鐘）。via＝同一艘接著去哪，繞回本站之前
export function station(here, now, epochs, count = 3) {
  const all = Object.entries(epochs).flatMap(([kind, epoch]) => { const n = Number(flightAt(kind, now, epoch).id.split('-')[1]); return Array.from({ length: count * 4 + 4 }, (_, i) => flight(kind, n - 1 + i, epoch)); });
  const via = f => { const L = [], n = Number(f.id.split('-')[1]); for (let i = 1; i < 8; i++) { const { to } = flight(f.kind, n + i, epochs[f.kind]); if (to === here) break; L.push(to); } return L; };
  return { out: all.filter(f => f.from === here && now < f.departAt + 20000).sort((a, b) => a.departAt - b.departAt).slice(0, count).map(f => ({ f, via: via(f) })), in: all.filter(f => f.to === here && now < f.arriveAt + 120000).sort((a, b) => a.arriveAt - b.arriveAt).slice(0, count).map(f => ({ f, via: [] })) };
}

const el = (cls, ...kids) => { const e = document.createElement('span'); e.className = cls; e.append(...kids); return e; };
const chip = s => { const e = el('fb-chip', s.text); e.dataset.state = s.key; return e; };
const craft = () => { const e = el('fb-craft'); e.setAttribute('aria-hidden', 'true'); return e; };
const field = (name, value) => el('fb-field', el('fb-name', name), el('fb-value', value));
const box = (tag, cls, ...kids) => { const e = document.createElement(tag); e.className = `fb ${cls}`; e.append(...kids); return e; };

// 上方航班條。mode：gate 在岸上等｜fly 在甲板上航行｜there 在甲板上、停靠中（next＝同一艘的下一班）
export function strip(f, now, { mode = 'gate', hold, next } = {}) {
  const w = WORD[f.kind], s = status(f, now, hold), route = el('fb-route', el('fb-city', CITY[f.from]), el('fb-line', craft()), el('fb-city', CITY[f.to])), e = box('button', 'fb-strip'); e.type = 'button'; e.dataset.mode = mode; e.dataset.kind = f.kind;
  const go = mode === 'gate' ? 0 : Math.min(1, Math.max(0, (now - f.departAt) / (f.arriveAt - f.departAt))); route.style.setProperty('--go', go.toFixed(4));
  if (mode === 'there') { const off = el('fb-off', f.kind === 'air' ? '下艇' : '下船'); off.dataset.act = 'off'; e.append(el('fb-top', route, chip(s)), el('fb-row', field('抵達', clock(f.arriveAt)), field(f.kind === 'air' ? '續飛' : '續航', `${CITY[next.to]} ${clock(next.departAt)}`)), off); return e; }
  e.append(el('fb-top', route, chip(s)), mode === 'fly' ? el('fb-row', field('班次', f.code), field('剩餘', left(f.arriveAt - now)), field('預計抵達', clock(f.arriveAt)))
    : el('fb-row', field('班次', f.code), field(w.gate, gateOf(f)), field(w.go, clock(f.departAt)), field('剩餘', left(f.departAt - now))));
  return e;
}
// 登機門牌：放在登艇鈕上方，和按鈕同一張卡
export function gate(f, now, { hold } = {}) {
  const w = WORD[f.kind], s = status(f, now, hold), can = s.key === 'open' || s.key === 'last', late = s.key === 'closed', key = Object.assign(document.createElement('button'), { type: 'button', className: 'fb-key', disabled: !can && !late, textContent: can ? (f.kind === 'air' ? '登艇' : '登船') : s.key === 'due' ? `${clock(f.openAt)} 靠站` : s.text }); key.dataset.act = can ? 'on' : 'late'; // 截止後仍按得下去，按了給 LATE 那一句
  return box('section', 'fb-gate', el('fb-no', el('fb-name', w.gate), el('fb-big', gateOf(f))), el('fb-to', el('fb-dest', CITY[f.to]), el('fb-code', f.code)), el('fb-times', field('開放', clock(f.openAt)), field('截止', clock(shutAt(f)))), key);
}
// 完整看板：上半出發、下半抵達，都是 時間｜目的地（出發地）｜班次｜登機門｜狀態
export function board(here, now, epochs, { hold, logo = '' } = {}) {
  const row = (tag, cells) => { const r = document.createElement('tr'); for (const c of cells) { const d = document.createElement(tag); d.append(c); r.append(d); } return r; }, L = station(here, now, epochs), port = Object.keys(GATE).filter(k => GATE[k][here] && epochs[k] !== undefined), mark = Object.assign(new Image(), { alt: 'G8LAND', className: 'fb-logo' }); if (logo) mark.src = logo;
  const part = (title, place, list, come) => { const t = document.createElement('table'), head = document.createElement('thead'), body = document.createElement('tbody'); t.createCaption().append(el(`fb-way${come ? ' is-in' : ''}`), title); head.append(row('th', ['時間', place, '班次', port.length === 1 ? WORD[port[0]].gate : '登機門', '狀態']));
    for (const { f, via } of list) body.append(row('td', [clock(come ? f.arriveAt : f.departAt), el('fb-dest', CITY[come ? f.from : f.to], ...(via.length ? [el('fb-via', `${f.kind === 'air' ? '續飛' : '續航'} ${via.map(c => CITY[c]).join('、')}`)] : [])), f.code, el('fb-gateno', ...(f.kind === 'ship' && port.length > 1 ? [el('fb-pier', '碼頭')] : []), GATE[f.kind][here]), chip((come ? inbound : status)(f, now, hold))])); t.append(head, body); return t; };
  return box('section', 'fb-board', el('fb-title', ...(logo ? [mark] : []), el('fb-h', `${CITY[here]}${port.includes('air') ? '空港' : '港'}`), el('fb-now', clock(now))), part('出發', '目的地', L.out, false), part('抵達', '出發地', L.in, true));
}
