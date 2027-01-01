// G8L-211 全服氣象事件在頁面這一端的總管：播報條、小地圖標示、彩虹橋小頭像、「飛到現場看」與「回去繼續狩獵」、舞台畫面。
// 天氣（events：伺服器總開關，網址 ?weatherart=0 可以自己關）或航班（flights：伺服器 ships）有一個開著，app.js 才會載這一支；沒載＝頁面一個請求都不多。
// 什麼時候、在哪裡、播什麼全部照伺服器時刻算（odin-weather-events.mjs），不問伺服器、不輪詢。傳送全走彩虹橋既有的那條路，這裡不送指令。
import { environment, GAME_EPOCH, serverNow } from './odin-gfx-sky.mjs';
import { eventsAt, noticesNow, setWeatherOrders } from './odin-weather-events.mjs';
import { GRADES, markIcon } from './odin-weather-marks.mjs';
import { newsDesk, voiceFor, whereText } from './odin-weather-news.mjs';
import { PORTS, withFlights } from './odin-weather-flights.mjs';
import { shutAt } from './odin-ship-lines.mjs';
import { flightAt } from './odin-ship-motion.mjs';
import { visitOf } from './odin-weather-spots.mjs';
import { portrait } from './odin-weather-talk.mjs';

export const PACK = '/ro/client/weather/pack.6314e771e47ea263.json'; // scripts/build-weather-pack.mjs 印出來的那個名字
const HOME = 'g8l-weather-home', HOME_MS = 2 * 3600e3, ENDING_MS = 4 * 60e3, clock = () => serverNow() ?? Date.now();
const craftName = kind => kind === 'air' ? '飛空艇' : '海船';
function routeTrip(f, ms) {
  const wait = ms >= f.departAt, clear = wait ? f.arriveAt : shutAt(f);
  if (ms < f.openAt || ms >= clear) return null;
  const map = wait ? f.to : f.from, port = PORTS[f.kind][map];
  const prompt = wait ? '前往下一站等候' : f.kind === 'air' ? '前往登艇口' : '前往登船口';
  return { id: f.id + (wait ? ':wait' : ':board'), name: craftName(f.kind), map, placeName: port.name, prompt,
    to: { map, at: port.board, action: 'town' }, phases: { warn: wait ? f.departAt : f.openAt, clear } };
}
// 大地圖、小地圖的三種狀態：快開始、進行中、快結束（減弱期或剩四分鐘內）
export function pinState(e, ms) { const p = e.phases; return ms < p.warn ? 'soon' : ms >= p.fade || p.clear - ms < ENDING_MS ? 'ending' : 'live'; }
// 流星雨預報期天黑了就看得到（odin-meteor-shower.mjs，發布三分鐘後），那時就能去
const early = (e, ms) => e.kind === 'meteors' && ms >= e.phases.announce + 3 * 60e3 && environment(e.map, ms).tod.night > 0.75;
// 「飛到現場看」：去哪裡（odin-weather-spots.mjs visitOf）、能不能去、不能的話為什麼。沒有可以去看的地方＝null，只播報、不出按鈕
export function tripFor(e, ms, state, to = e.to === undefined ? visitOf(e) : e.to) { // e.to：航班自己帶著（登船口旁、岸上看進站的地方；null＝不能去）
  if (ms >= e.phases.clear || !to) return null;
  const why = state.map === to.map ? (e.to ? `你已經在${e.placeName}了，登船口在 ${to.at.join('、')}` : '你已經在這張地圖上了') : !state.map ? '角色資料還沒到，請稍候' : e.phases.warn && ms < e.phases.warn && !early(e, ms) ? `還沒開始，約 ${Math.max(1, Math.round((e.phases.warn - ms) / 60e3))} 分後才看得到` : null;
  return { text: e.to ? '前往' : '飛到現場看', why, to };
}

// 開著的時候掛在 globalThis.roWeather（app.js 收到狀態、彩虹橋畫好格子時各叫一次）；沒開＝undefined。
// page：app.js 給的幾個動作。state() → { charId, map, hunting, home }（home：正在掛機的地圖）；town(to, scene)、back(map)：走彩虹橋（to＝visitOf 給的目的地）；stage()：奧丁之眼的舞台
export function createWeatherLive({ page, events = true, flights = false, orders = [], doc = document, store = globalThis.localStorage, now = clock }) {
  if (events) setWeatherOrders(orders); // 點播單（伺服器推送的）：事件、播報、標示、舞台全部照同一份算
  let on = false, art = null, ship = null, artLoad = null, chip = null, pins = [], pinTimer = 0, card = null, marked = [], markedAt = -Infinity, markedMap = null, pack = null, wanted = null, lastMap = null;
  let clearRoutes = () => {};
  const news = newsDesk({ now, first: page.first, ...(flights && { source: withFlights({ place: page.state, store, events }) }), visit: e => { const t = tripFor(e, now(), page.state()); return t && { ...t, go: () => fly(e) }; } });

  const happening = ms => (events ? eventsAt(ms, 0).current : []); let voyage = null; if (flights) import('./odin-ship-desk.mjs').then(m => { voyage = m.createShipDesk({ page, news, ship: () => ship, doc, now, store }); voyage.set(on); }).catch(error => console.warn('Ship desk unavailable', error)); // 飛空艇：航班條、登艇、機長與空服員

  // ── 飛過去、回去 ──
  let kept; // 記在這支手機上；每次狀態推過來都會看，所以只讀一次
  const readHome = () => { if (kept === undefined) try { kept = JSON.parse(store?.getItem(HOME) ?? 'null'); } catch { kept = null; } return kept && now() - kept.at < HOME_MS && kept.charId === page.state().charId ? kept : null; };
  const writeHome = h => { kept = h; try { if (h) store?.setItem(HOME, JSON.stringify(h)); else store?.removeItem(HOME); } catch { /* 無痕：重新整理就忘了 */ } };
  function fly(e) {
    const s = page.state(), t = tripFor(e, now(), s); if (!t || t.why) return;
    wanted = e.id; art?.face(e.id); // 到了那張圖鏡頭會轉過去
    const home = s.hunting && s.home ? { charId: s.charId, map: s.home, at: now(), event: e.id, on: t.to.map } : null;
    void page[t.to.action](t.to, { event: e.id, title: s.hunting ? '暫停狩獵飛過去？' : e.prompt ? `${e.prompt}？` : e.to ? `前往${e.placeName}？` : `飛到${e.placeName}看${e.name}？`, note: `${e.placeName}・${e.name}\n傳送費用：免費${home ? '\n看完按一下「回去繼續狩獵」就會回到原來的地圖' : ''}`, submit: e.prompt ?? '飛過去',
      arrived: () => { writeHome(home); paintBack(); } });
  }
  function paintBack() {
    const h = on ? readHome() : null, s = page.state(), show = h !== null && !s.hunting && s.map === h.on;
    if (h && s.hunting) writeHome(null); // 已經自己回去掛機了
    if (!show) { chip?.remove(); chip = null; return; }
    if (chip) return;
    chip = doc.createElement('div'); chip.className = 'weather-back';
    const go = doc.createElement('button'), no = doc.createElement('button'); go.type = no.type = 'button'; go.textContent = '回去繼續狩獵'; no.textContent = '先不用';
    go.addEventListener('click', () => { void page.back(h.map); }); no.addEventListener('click', () => { writeHome(null); paintBack(); });
    for (const type of ['pointerdown', 'mousedown', 'touchstart']) chip.addEventListener(type, event => event.stopPropagation(), { passive: true });
    chip.append(go, no); doc.body.append(chip); css();
  }
  // 樣式和播報條同一份：先到的人載，news 自己也會找同一條
  function css() { if (doc.querySelector('link[data-weather-news], link[data-weather-live]')) return; const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = '/odin-weather-news.css'; link.dataset.weatherLive = ''; doc.head.append(link); }

  // ── 小地圖：一秒算一次，沒變就給同一份（小地圖才不會重畫）──
  function marks(map) {
    const ms = now(); if (map === markedMap && Math.abs(ms - markedAt) < 1000) return marked; markedAt = ms;
    const next = on ? happening(ms).filter(e => e.map === map).map(e => ({ id: e.id, x: (e.focus ?? e).x, y: (e.focus ?? e).y, color: GRADES[e.grade], state: pinState(e, ms) })) : [];
    if (map !== markedMap || JSON.stringify(next) !== JSON.stringify(marked)) marked = next; markedMap = map; return marked;
  }

  // ── 彩虹橋大地圖：小頭像貼在那一格旁邊（格子由 world-map-grid-config 的歸屬決定，不用手抓座標）──
  const faceOf = (index, e) => { const n = noticesNow(now()).find(x => x.event.id === e.id), voice = n && voiceFor(index, n.words, n.host); return index.hosts.find(h => h.voice_id === voice) ?? index.hosts[0]; }; // 和播報同一位
  const anchorIn = (inner, index, e) => { const h = faceOf(index, e); return portrait(inner, { ...h, img: new URL(h.img, new URL(PACK, location.origin)).pathname }); };
  function clearPins() { clearTimeout(pinTimer); clearRoutes(); for (const p of pins) { p.face?.free(); p.node.remove(); } pins = []; shut(); }
  async function bridge(cells, nodes) {
    clearPins(); if (!on || !nodes) return; css();
    const ms = now(), list = happening(ms), used = new Map();
    const made = [];
    for (const e of list) {
      const cell = cells.find(c => c.mapIds.includes(e.map)), at = cell && nodes.querySelector(`.rainbow-cell[data-family="${cell.family}"]`); if (!at) continue;
      const node = doc.createElement('button'), box = doc.createElement('span'), k = used.get(cell.family) ?? 0; used.set(cell.family, k + 1);
      node.type = 'button'; node.className = 'weather-pin'; node.setAttribute('aria-label', `${e.placeName}・${e.name}`); node.style.left = at.style.left; node.style.top = at.style.top; node.style.translate = `${k * 30}px 0`; box.className = 'wn-face'; box.innerHTML = markIcon(e.kind); node.append(box);
      node.addEventListener('click', event => { event.stopPropagation(); open(e); }); nodes.append(node); made.push({ e, node, box, face: null });
    }
    pins = made; tick();
    if (flights) routes(cells, nodes);
    if (!made.length) return;
    pack ??= fetch(PACK).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const index = await pack; if (pins !== made || !index?.hosts?.length) return;
    for (const p of made) { const inner = doc.createElement('span'); p.box.replaceChildren(inner); p.face = anchorIn(inner, index, p.e); }
  }
  function tick() { // 大地圖開著才走（關了就收掉）：半分鐘換一次狀態圈；結束的拿掉
    clearTimeout(pinTimer); const ms = now(); if (!pins.length) return;
    for (const p of pins) { const c = p.e.phases; if (ms >= c.clear) { p.face?.free(); p.node.remove(); continue; } p.node.dataset.state = pinState(p.e, ms); p.node.style.setProperty('--left', `${Math.round(100 * Math.min(1, (c.clear - ms) / Math.max(ENDING_MS, c.clear - c.fade)))}%`); }
    pinTimer = setTimeout(() => { if (doc.getElementById('worldMapOverlay')?.classList.contains('hidden')) clearPins(); else tick(); }, 30e3);
  }
  function routes(cells, nodes) {
    const overlay = doc.getElementById('worldMapOverlay'), stage = overlay?.querySelector('.world-map-stage');
    if (!stage || overlay.classList.contains('hidden')) return;
    const points = new Map([...new Set(Object.values(PORTS).flatMap(Object.keys))].map(map => {
      const cell = cells.find(c => c.mapIds.includes(map));
      const pin = cell && nodes.querySelector(`.rainbow-cell[data-family="${cell.family}"]`);
      return [map, pin && [parseFloat(pin.style.left), parseFloat(pin.style.top)]];
    }));
    const svg = tag => doc.createElementNS('http://www.w3.org/2000/svg', tag);
    const place = (node, [x, y]) => { node.style.left = `${x}%`; node.style.top = `${y}%`; };
    const line = (node, a, b) => [a, b].forEach(([x, y], i) => {
      node.setAttribute(`x${i + 1}`, `${x}%`); node.setAttribute(`y${i + 1}`, `${y}%`);
    });
    let timer = 0, detail = null;
    const tracks = ['air', 'ship'].map(kind => {
      const layer = doc.createElement('div'), path = svg('svg'), rest = svg('line'), done = svg('line');
      const halo = doc.createElement('span'), craft = doc.createElement('button');
      layer.className = 'flight-route'; layer.dataset.kind = kind;
      path.setAttribute('aria-hidden', 'true'); rest.setAttribute('stroke-dasharray', '5 5');
      halo.className = 'flight-halo'; craft.className = 'flight-craft'; craft.type = 'button';
      craft.innerHTML = markIcon(kind === 'air' ? 'airship' : 'ship');
      craft.setAttribute('aria-label', craftName(kind));
      craft.onclick = event => {
        event.stopPropagation(); shut();
        card = doc.createElement('div'); card.className = 'weather-card flight-card';
        const title = doc.createElement('p'), status = doc.createElement('p'), reason = doc.createElement('p');
        const foot = doc.createElement('footer'), go = doc.createElement('button'), close = doc.createElement('button');
        go.type = close.type = 'button'; close.textContent = '關閉'; close.onclick = () => { shut(); craft.focus(); };
        detail = { kind, node: card, title, status, reason, go };
        foot.append(go, close); card.append(title, status, reason, foot); stage.append(card);
        update(); close.focus();
      };
      path.append(rest, done); layer.append(path, halo, craft); nodes.append(layer);
      return { kind, layer, rest, done, halo, craft };
    });
    function update() {
      clearTimeout(timer);
      if (overlay.classList.contains('hidden') || !tracks[0].layer.isConnected) { clearPins(); return; }
      if (doc.hidden) return;
      const ms = now();
      let delay = 1000;
      for (const { kind, layer, rest, done, halo, craft } of tracks) {
        const f = flightAt(kind, ms, GAME_EPOCH), from = points.get(f.from), to = points.get(f.to);
        const close = shutAt(f), moving = ms >= f.departAt, next = moving ? f.arriveAt : ms < close ? close : f.departAt;
        delay = Math.min(delay, next - ms);
        layer.hidden = !from || !to;
        if (layer.hidden) { if (detail?.kind === kind && detail.node === card) shut(); continue; }
        const progress = moving ? (ms - f.departAt) / (f.arriveAt - f.departAt) : 0;
        const at = from.map((x, i) => x + (to[i] - x) * progress);
        const phase = moving ? '航行中' : ms >= close ? '停止搭乘' : close - ms <= 60000 ? '最後一分鐘' : '開放搭乘';
        if (craft.dataset.phase !== phase) craft.dataset.phase = phase;
        const label = craftName(kind) + '・' + phase + '・前往' + PORTS[kind][f.to].name;
        if (craft.title !== label) craft.title = label;
        place(craft, at); place(halo, to); line(done, from, at); line(rest, at, to);
        if (detail?.node !== card || detail?.kind !== kind) continue;
        const e = routeTrip(f, ms), t = e && tripFor(e, ms, page.state());
        const seconds = Math.ceil((next - ms) / 1000);
        detail.title.textContent = `${craftName(kind)} ${f.code}・${PORTS[kind][f.from].name} → ${PORTS[kind][f.to].name}`;
        detail.status.textContent = `${moving ? '航行中・抵達' : e ? phase + '・截止' : '停止搭乘・出發'}倒數 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        detail.reason.textContent = t?.why ?? '';
        detail.go.textContent = e?.prompt ?? '停止搭乘';
        detail.go.disabled = !t || Boolean(t.why);
        detail.go.onclick = () => { if (e) { fly(e); shut(); } };
      }
      timer = setTimeout(update, delay);
    }
    const observer = new MutationObserver(() => { if (overlay.classList.contains('hidden')) clearPins(); });
    observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    doc.addEventListener('visibilitychange', update);
    clearRoutes = () => {
      clearTimeout(timer); observer.disconnect(); doc.removeEventListener('visibilitychange', update);
      for (const { layer } of tracks) layer.remove();
      clearRoutes = () => {};
    };
    update();
  }
  const shut = () => { card?.face?.free(); card?.remove(); card = null; };
  function open(e) { // 小卡：播報的那位主播、事件、一句播報；地圖捲到標記在小卡上方
    shut(); const t = tripFor(e, now(), page.state());
    card = doc.createElement('div'); card.className = 'weather-card'; const p = (text) => { const n = doc.createElement('p'); n.textContent = text; return n; }, b = (text, fn) => { const n = doc.createElement('button'); n.type = 'button'; n.textContent = text; n.addEventListener('click', fn); return n; };
    const foot = doc.createElement('footer'); if (t) { const go = b(t.text, () => { shut(); fly(e); }); go.disabled = Boolean(t.why); foot.append(go); } foot.append(b('關閉', shut));
    const head = doc.createElement('header'), face = doc.createElement('span'), text = doc.createElement('div'), say = noticesNow(now()).find(n => n.event.id === e.id)?.words[0].text.match(/^[^。]+。?/)?.[0], mine = card, pin = pins.find(x => x.e.id === e.id);
    face.className = 'wn-face'; face.innerHTML = markIcon(e.kind); text.append(p(e.name), p(whereText(e, now()))); head.append(face, text);
    card.append(head, ...(say ? [p(say)] : []), ...(t?.why ? [p(t.why)] : []), foot); doc.querySelector('#worldMapOverlay .world-map-stage')?.append(card);
    void pack?.then(index => { if (card !== mine || !index?.hosts?.length) return; const inner = doc.createElement('span'); face.replaceChildren(inner); mine.face = anchorIn(inner, index, e); });
    if (pin) { const a = pin.node.getBoundingClientRect(), c = card.getBoundingClientRect(); page.pan?.(c.left + c.width / 2 - a.left - a.width / 2, c.top - 16 - a.bottom); }
  }

  // ── 奧丁之眼的舞台：眼睛要開了才載 ──
  function stage() {
    if (!on) return; if (art) { art.start(); ship?.start(); return; }
    artLoad ??= Promise.all([page.stage(), events ? import('./odin-weather-stage.mjs') : null, flights ? import('./odin-ship-stage.mjs') : null]).then(([s, m, sail]) => { art = s?.weather?.(P => { if (!sail) return m.installWeatherArt(P); ship = sail.installShip(P); const a = m ? m.installWeatherArt({ ...P, tuneEnvironment: ship.tune }) : { start() {}, stop() {}, face() {} }, renew = a.contextRestored; return Object.assign(a, { contextRestored() { renew?.(); ship.contextRestored(); } }); }) ?? null; if (!art) { artLoad = null; return; } if (!on) { art.stop(); ship?.stop(); } else if (wanted) art.face(wanted); }).catch(error => { artLoad = null; console.warn('Odin weather art unavailable', error); });
  }
  const api = {
    set(next) { if (next === on) return; on = next; globalThis.roWeather = on ? api : undefined; if (on) { news.set({ on: true, index: PACK }); voyage?.set(true); paintBack(); } else { news.set(null); voyage?.set(false); art?.stop(); ship?.stop(); clearPins(); paintBack(); doc.querySelector('link[data-weather-live]')?.remove(); } },
    // 點播單換了（新增／取消）：整份換掉、播報立刻重看當下（馬上開始的那張現在就播），舞台一秒內自己跟上，不用重新整理
    orders(list) { if (!events) return; setWeatherOrders(list ?? []); markedAt = -Infinity; if (on) news.look(); },
    stage, marks, bridge, tap: (x, y) => voyage?.tap(x, y) ?? false, state() { paintBack(); voyage?.look(); if (flights && on && page.state().map !== lastMap) { lastMap = page.state().map; news.look(); } }, fly, news, art: () => art,
  };
  return api;
}
