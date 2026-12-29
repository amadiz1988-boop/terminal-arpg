// G8L-211 鬼島航空、鬼島海運的航班顯示：上方航班條、登機門牌、完整看板。排法照國際機場（g211-ship-events/航班顯示依據.md）。
// 全部由班表算出來（odin-ship-motion.mjs flight），不存狀態、不輪詢；要停飛或延誤由伺服器給 hold，沒給就不會出現。
import { flight, flightAt } from './odin-ship-motion.mjs';

const CITY = Object.freeze({ einbroch: '艾音布羅克', yuno: '朱諾', lighthalzen: '里希塔樂', izlude: '依斯魯得', alberta: '艾爾貝塔' });
const GATE = Object.freeze({ air: Object.freeze({ einbroch: 'A1', yuno: 'A2', lighthalzen: 'A3', izlude: 'A4' }), ship: Object.freeze({ alberta: '1', izlude: '2' }) });
const WORD = Object.freeze({ air: Object.freeze({ gate: '登機門', open: '開放登艇', closed: '停止登艇', gone: '已起飛', near: '即將降落', go: '起飛' }), ship: Object.freeze({ gate: '碼頭', open: '開放登船', closed: '停止登船', gone: '已開船', near: '即將進港', go: '開船' }) });
const LAST = 60, SHUT = 8, NEAR = Object.freeze({ air: 72, ship: 90 }); // 秒；和廣播、機長的時刻一樣（航程設計.md 第七節）
const HM = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const gateOf = f => GATE[f.kind][f.from];
export const clock = ms => HM.format(ms);
export const left = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// hold：伺服器說這班延誤或停飛時才有 { [班次 id]: 'late' | 'cancel' }
export function status(f, now, hold = {}) {
  const w = WORD[f.kind], h = hold[f.id];
  if (h) return h === 'cancel' ? { key: 'cancel', text: '取消' } : { key: 'late', text: '延誤' };
  const s = (now - f.departAt) / 1000;
  if (now < f.openAt) return { key: 'due', text: '準時' };
  if (s < -LAST) return { key: 'open', text: w.open };
  if (s < 0) return { key: 'last', text: '最後召集' };
  if (s < SHUT) return { key: 'closed', text: w.closed };
  if (now < f.arriveAt - NEAR[f.kind] * 1000) return { key: 'gone', text: w.gone };
  return now < f.arriveAt ? { key: 'near', text: w.near } : { key: 'there', text: '已抵達' };
}
// 看板：剛走的留 20 秒（同廣播），其餘是接下來的班次；同一分鐘的，本站先
export function departures(now, epochs, { count = 6, here = '' } = {}) {
  const all = Object.entries(epochs).flatMap(([kind, epoch]) => { const n = Number(flightAt(kind, now, epoch).id.split('-')[1]); return Array.from({ length: count + 1 }, (_, i) => flight(kind, n + i, epoch)); });
  const minute = f => Math.floor(f.departAt / 60000);
  return all.filter(f => now < f.departAt + 20000).sort((a, b) => minute(a) - minute(b) || (b.from === here) - (a.from === here) || a.departAt - b.departAt).slice(0, count);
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
  const w = WORD[f.kind], s = status(f, now, hold), can = s.key === 'open' || s.key === 'last', key = Object.assign(document.createElement('button'), { type: 'button', className: 'fb-key', disabled: !can, textContent: can ? (f.kind === 'air' ? '登艇' : '登船') : s.text });
  return box('section', 'fb-gate', el('fb-no', el('fb-name', w.gate), el('fb-big', gateOf(f))), el('fb-to', el('fb-dest', CITY[f.to]), el('fb-code', f.code)), el('fb-times', field('開放', clock(f.openAt)), field('截止', clock(f.departAt))), key);
}
// 完整看板：時間｜目的地｜班次｜登機門｜狀態；本站的班次標亮，其他站寫出從哪裡出發
export function board(now, epochs, { here = '', hold, logo = '', count = 6 } = {}) {
  const t = document.createElement('table'), row = (tag, cells) => { const r = document.createElement('tr'); for (const c of cells) { const d = document.createElement(tag); d.append(c); r.append(d); } return r; }, head = document.createElement('thead'), body = document.createElement('tbody');
  head.append(row('th', ['時間', '目的地', '班次', '登機門', '狀態']));
  for (const f of departures(now, epochs, { count, here })) { const r = row('td', [clock(f.departAt), el('fb-dest', CITY[f.to], ...(f.from === here ? [] : [el('fb-from', `${CITY[f.from]} 出發`)])), f.code, el('fb-gateno', ...(f.kind === 'ship' ? [el('fb-pier', '碼頭')] : []), gateOf(f)), chip(status(f, now, hold))]); if (f.from === here) r.className = 'is-here'; body.append(r); }
  t.append(head, body); const mark = Object.assign(new Image(), { alt: 'G8LAND', className: 'fb-logo' }); if (logo) mark.src = logo;
  const title = el('fb-title', ...(logo ? [mark] : []), el('fb-h', '出發'), el('fb-sub', here ? `${CITY[here]}` : ''), el('fb-now', clock(now)));
  return box('section', 'fb-board', title, t);
}
