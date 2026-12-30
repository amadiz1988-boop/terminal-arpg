// G8L-211 飛空艇與海船的頁面這一端：上方航班條、登機門牌與登艇（登船）鈕、航班看板、機長（船長）與空服員（船務員）的播報、下艇（下船）、上船後走去欄杆、亂流後去扶欄杆。
// 只有人在登船口附近或甲板上才掛出來、才走一秒一次的錶；其他時候什麼都沒有。時刻全由班表算；登艇、下艇能不能成由遊戲伺服器說了算。
import { GAME_EPOCH } from './odin-gfx-sky.mjs';
import { LATE, board, gate, strip } from './odin-flight-board.mjs';
import { inGate, shipWarpId, shutAt } from './odin-ship-lines.mjs';
import { NEAR, flight, flightAt } from './odin-ship-motion.mjs';
import { deckKind } from './odin-ship-now.mjs';
import { stagger } from './odin-ship-sway.mjs';
import { cueNow, crewOf, numberOf, stormOn } from './odin-ship-voyage.mjs';
import { PORTS } from './odin-weather-flights.mjs';

export const VOICES = '/ro/client/ship-voice/pack.a014df97fc77d47f.json'; // scripts/build-weather-pack.mjs 印出來的那個名字
const SWAY = 'ghost-island.ship-sway.v1', AROUND = 40, SECOND = 1000, SAME = 4, EPOCHS = Object.freeze({ air: GAME_EPOCH, ship: GAME_EPOCH });
const WORDS = Object.freeze({ air: Object.freeze({ on: '登艇', off: '下艇', cap: '機長', crew: '空服員' }), ship: Object.freeze({ on: '登船', off: '下船', cap: '船長', crew: '船務員' }) });
const typing = doc => /^(INPUT|TEXTAREA|SELECT)$/.test(doc.activeElement?.tagName ?? '') || doc.activeElement?.isContentEditable === true;

// 站在哪一種船的登船口附近（依斯魯得空港、港口都有，看近的那個）；都不是＝null
export const portKind = ({ map, x, y }) => Object.keys(PORTS).map(k => [PORTS[k][map] ? Math.hypot(x - PORTS[k][map].board[0], y - PORTS[k][map].board[1]) : Infinity, k]).filter(([d]) => d < AROUND).sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
// 站在岸上要看哪一班：剛到的留 3 秒「已抵達」→ 快到的那班 → 下一班從這裡開的；不在登船口附近＝null
export function shoreFlight(me, ms) {
  const { map } = me, kind = portKind(me); if (!kind) return null;
  const now = flightAt(kind, ms, GAME_EPOCH), n = numberOf(now), was = flight(kind, n - 1, GAME_EPOCH); if (was.to === map && ms < was.arriveAt + 3 * SECOND) return { f: was, come: true };
  if (now.to === map && ms >= now.arriveAt - NEAR[kind] * SECOND) return { f: now, come: true };
  let k = n; while (flight(kind, k, GAME_EPOCH).from !== map || flight(kind, k, GAME_EPOCH).departAt <= ms) k++; return { f: flight(kind, k, GAME_EPOCH), come: false };
}

// page（app.js 給）：state() → { charId, map, x, y }；shown() 眼睛全開、可以探索；idle() 玩家沒在推搖桿；through(warpId, 說明) 登艇／下艇；walk(x, y)。news：主播小視窗；ship()：舞台那一端（odin-ship-stage.mjs，還沒載好是 null）
export function createShipDesk({ page, news, ship = () => null, doc = document, now, store = globalThis.localStorage, fetcher = (...a) => fetch(...a) }) {
  const el = (cls, tag = 'div') => { const e = doc.createElement(tag); e.className = cls; return e; }, root = el('ship-desk'), top = el('ship-top'), side = el('ship-side'), note = el('ship-note', 'p'), sheet = el('ship-board'); note.setAttribute('role', 'status'); root.append(top, side, sheet); root.hidden = sheet.hidden = note.hidden = true;
  let on = false, timer = 0, link = null, pack = null, lines = null, trip = null, spoke = new Set(), noteAt = 0, legs = 0; // trip：這次上船 { kind, from 上船時那一班的編號, at, map, greeted, walked, rail }
  const lie = () => { try { return store?.getItem(SWAY) !== 'off'; } catch { return true; } }, calm = () => (!lie() ? 0 : typing(doc) ? 0.3 : globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0.5 : 1);
  const load = () => { pack ??= fetcher(VOICES).then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(j => { lines = new Map(j.lines.map(l => [l.id, l])); }).catch(error => { pack = null; lines = null; console.warn('Ship voices unavailable', error); }); };

  const where = () => { const me = page.state(), p = ship()?.me(); return p ? { ...me, x: Math.round(p[0]), y: Math.round(p[1]) } : me; }; // 舞台上的角色一步一步走，比狀態推送新

  const kindNow = () => { const me = where(); return deckKind(me.map) ?? portKind(me) ?? trip?.kind ?? 'air'; };

  // ── 說話：機長、空服員都用主播小視窗；台詞照代號找，沒有這句就不說 ──
  function say(id, { urgent = false, voice = true, ms = 20e3 } = {}) {
    const l = lines?.get(id), who = l?.variants?.[0]?.voice_id; if (!who) return Promise.resolve(false);
    return news.say({ who, text: l.text, tag: WORDS[kindNow()][id.includes('-cap-') ? 'cap' : 'crew'], index: VOICES, kind: 'voyage', urgent, voice, until: now() + ms });
  }
  function talk(f, ms) {
    if (!lines) return;
    const { cue, quiet } = cueNow(f, ms, { legs, storm: stormOn(f) }), key = cue && `${f.id}:${cue.id}`, crew = ship()?.crew;
    if (cue && !spoke.has(key)) { spoke.add(key); if (cue.ground === false && /左邊|右邊/.test(lines?.get(cue.id)?.text ?? '')) return; const speak = () => void say(cue.id, { urgent: cue.urgent, voice: legs < SAME }); if (cue.visit && crew) crew.visit(speak); else speak(); return; }
    if (!quiet && !trip.greeted && ms > trip.at + 5 * SECOND && crew) { trip.greeted = true; crew.visit(() => void say(`crew-talk-hi-${1 + trip.from % 3}-${crewOf(f)}`)); }
  }
  // 點到空服員：說一句；20 秒內不重複
  function tap(x, y) {
    const s = trip && ship(); if (!s?.tap(x, y)) return false; const ms = now(), f = flightAt(trip.kind, ms, GAME_EPOCH); if (ms > (trip.tapped ?? -Infinity) + 20e3 && !cueNow(f, ms, { legs }).quiet) { trip.tapped = ms; s.crew.visit(); void say(`crew-talk-tap-${1 + Math.floor(ms / 1000) % 3}-${crewOf(f)}`); } return true;
  }

  // ── 自己走幾步：玩家在推搖桿、打字、開視窗時都不動他 ──
  function rail(far) {
    const me = where(), r = ship()?.spots()?.rails; if (!r?.length || !page.idle() || typing(doc)) return false; const L = r.filter(q => q.open).map(q => [Math.max(Math.abs(q.x - me.x), Math.abs(q.y - me.y)), q]).filter(([d]) => d <= far).sort((a, b) => a[0] - b[0]); return L.length > 0 && L[0][0] > 0 && page.walk(L[0][1].x, L[0][1].y);
  }
  function steps(f, ms, k) {
    if (!trip.walked && ms > trip.at + 3 * SECOND) { trip.walked = true; rail(16); } // 上船後不罰站
    const hit = stagger(f, ms, { storm: stormOn(f), k }); if (hit?.at === 2) trip.rail = f.id; else if (trip.rail === f.id && trip.held !== f.id) { trip.held = f.id; rail(4); ship()?.crew.visit(); } // 第三下之後去扶欄杆，空服員走回旁邊
  }

  // ── 畫面 ──
  const swap = (box, make, key) => { if (box.dataset.key !== key) { box.dataset.key = key; box.replaceChildren(...make()); } };
  function hint(text) { note.textContent = text; note.hidden = false; noteAt = now(); }
  function paint(ms) {
    const me = where(), kind = kindNow(), deck = deckKind(me.map) !== null, f = flightAt(kind, ms, GAME_EPOCH), shore = deck ? null : shoreFlight(me, ms), sec = Math.floor(ms / SECOND);
    if (note.isConnected && !note.hidden && ms > noteAt + 4 * SECOND) note.hidden = true;
    if (deck && ms < f.departAt) { const was = flight(kind, numberOf(f) - 1, GAME_EPOCH); swap(top, () => [strip(was, ms, { mode: 'there', next: f })], `there:${was.id}`); }
    else if (deck || shore.come) { const g = deck ? f : shore.f; swap(top, () => [strip(g, ms, { mode: 'fly' })], `fly:${g.id}:${sec}`); } else swap(top, () => [strip(shore.f, ms, { mode: 'gate' })], `gate:${shore.f.id}:${sec}`);
    const at = shore && !shore.come && ms >= shore.f.openAt - NEAR[kind] * SECOND * 3 && inGate(kind, me.map, me.x, me.y) ? shore.f : null; side.hidden = !at; if (at) swap(side, () => [gate(at, ms), note], `${at.id}:${ms < at.openAt ? 0 : ms < shutAt(at) ? 1 : 2}`);
    if (!sheet.hidden) { const here = deck ? (ms < f.departAt ? f.from : f.to) : me.map; swap(sheet, () => [board(here, ms, EPOCHS), swayRow()], `${here}:${Math.floor(sec / 10)}`); }
    root.hidden = !page.shown(); doc.documentElement.classList.toggle('ship-desk-on', !root.hidden); doc.documentElement.classList.toggle('ship-deck', deck && !root.hidden);
  }
  function swayRow() { // 設定：航程搖晃（預設開，只記在這支手機）
    const row = el('fb ship-sway', 'label'), box = doc.createElement('input'); box.type = 'checkbox'; box.checked = lie(); box.addEventListener('change', () => { try { store?.setItem(SWAY, box.checked ? 'on' : 'off'); } catch { /* 無痕：這次不記 */ } }); row.append('航程搖晃', box); return row;
  }
  root.addEventListener('click', event => {
    const act = event.target.closest?.('[data-act]')?.dataset.act, ms = now(), kind = kindNow(), f = flightAt(kind, ms, GAME_EPOCH), { on: aboard, off: ashore } = WORDS[kind];
    if (act === 'on') { if (!page.through(shipWarpId(kind), aboard)) hint(`現在不能${aboard}，請稍候`); }
    else if (act === 'late') hint(LATE);
    else if (act === 'off') { if (page.through(shipWarpId(kind), ashore)) void say(`crew-talk-bye-${1 + Math.floor(ms / 1000) % 2}-${crewOf(f)}`, { ms: 5e3 }); } // 不等她說完，馬上走
    else if (event.target.closest?.('.fb-strip')) { sheet.hidden = !sheet.hidden; sheet.dataset.key = ''; paint(ms); }
    else if (event.target.closest?.('.fb-board')) { sheet.hidden = true; }
  });
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) root.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 不讓搖桿、轉鏡頭跟著動

  const here = () => { const me = where(); return deckKind(me.map) ? 'deck' : shoreFlight(me, now()) ? 'shore' : null; };
  function tick() {
    clearTimeout(timer); if (!on || doc.hidden) return; const place = here(), ms = now(); if (!place) { leave(); return; }
    if (!root.isConnected) { doc.body.append(root); link ??= doc.head.appendChild(Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: '/odin-flight-board.css' })); }
    const kind = kindNow(), f = flightAt(kind, ms, GAME_EPOCH), s = ship();
    if (place === 'deck') { load(); if (trip?.kind !== kind) { trip = { kind, from: numberOf(f), at: ms }; spoke.clear(); } legs = numberOf(f) - trip.from; const k = calm(); s?.calm(k); s?.storm(stormOn(f)); s?.crew.set(crewOf(f)); talk(f, ms); steps(f, ms, k); }
    else trip = null;
    paint(ms); timer = setTimeout(tick, SECOND - ms % SECOND + 5);
  }
  function leave() { clearTimeout(timer); trip = null; legs = 0; sheet.hidden = true; root.remove(); doc.documentElement.classList.remove('ship-desk-on', 'ship-deck'); }
  const awake = () => { if (on && !doc.hidden) tick(); };
  return {
    set(next) { if (next === on) return; on = next; if (on) { doc.addEventListener('visibilitychange', awake); tick(); } else { doc.removeEventListener('visibilitychange', awake); leave(); link?.remove(); link = null; } },
    look: () => { if (on && !root.isConnected) tick(); else if (on && here() === 'deck' !== Boolean(trip)) tick(); }, // 換地圖、走到登船口：app.js 每次收到狀態叫一次，平常只比地圖和距離
    tap, diagnostics: () => ({ on, trip, legs, lines: lines?.size ?? 0, spoke: [...spoke] }),
  };
}
