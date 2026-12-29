// G8L-211 彩虹橋 page (layout 丙, 12/24): the list under the map, its one search box (maps, monsters, items), a region's maps and one map's detail.
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs. It only draws: everything comes from
// the availability answer the opening already loaded and the item index file; the travel itself stays in app.js (selectWorldMap, selectTownWorldMap).
const RAINBOW_TABS = [['fits', '適合你'], ['wild', '野外'], ['caves', '洞穴'], ['towns', '城鎮']];
const RAINBOW_HIT_TABS = [['all', '全部'], ['maps', '地圖'], ['mobs', '怪物'], ['items', '道具']];
const RAINBOW_RECENT_KEY = 'rainbowBridgeRecent', RAINBOW_LIST_LIMIT = 40;
let rainbowBridge = { rows: [], cells: [], tab: 'fits', hitTab: 'all', family: '', hit: null, searching: false, recent: [] };

function rainbowNode(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}
const rainbowLevel = (range) => !range ? '等級未知' : range.min === range.max ? `${range.min} 級` : `${range.min}～${range.max} 級`;
// Every map the server offers now, once per opening. `towns` are the destinations of the 城鎮 tab.
function rainbowRows(data, config, cells) {
  const maps = data.worldMap.maps, level = Number(data.player?.baseLevel) || 1;
  const family = new Map(cells.flatMap((cell) => cell.mapIds.map((id) => [id, cell.family])));
  const kind = new Map(['wild', 'caves'].flatMap((id) => (data.destinationList?.[id] ?? []).map((row) => [row.map, id])));
  const row = (source, extra) => ({ map: source.map, name: maps[source.map]?.name ?? source.name, state: source.buttonState, minLevel: source.minLevel,
    range: RainbowWorldMap.range(maps, [source.map]), family: family.get(source.map) ?? '', mobs: maps[source.map]?.primaryMonsters ?? [], ...extra });
  const farms = data.maps.filter((source) => source.farmSelectionAvailable && maps[source.map] && kind.has(source.map) && !RainbowWorldMap.hidden(source.map))
    .map((source) => {
      const fit = RainbowWorldMap.mapFit(maps[source.map], level, config);
      return row(source, { kind: kind.get(source.map), gap: fit.average === null ? Infinity : Math.abs(fit.average - level),
        fits: fit.rate >= 100 && source.buttonState !== 'LEVEL_TOO_LOW' });
    });
  // Save hubs and service interiors stay server destinations but are not towns.
  const towns = new Map(data.towns.map((source) => [source.map, source]));
  return [...farms, ...(data.destinationList?.towns ?? []).filter(({ map }) => towns.has(map) && maps[map]?.category === 'TOWN' && !/_in\d*$/.test(map))
    .map(({ map }) => row(towns.get(map), { kind: 'towns', gap: Infinity, fits: false }))];
}
// The nearest first; a level with fewer than five fits (150 and up) is filled with the nearest maps the player may enter.
function rainbowFits(rows) {
  const near = rows.filter((row) => row.kind !== 'towns' && row.state !== 'LEVEL_TOO_LOW').sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name, 'zh-Hant'));
  const fits = near.filter((row) => row.fits);
  return fits.length >= 5 ? fits : [...fits, ...near.filter((row) => !row.fits).slice(0, 5 - fits.length)];
}
// 最近去過: this device's last five farm maps. The bridge writes down where the character stands each time it opens, so a refused trip is never listed.
function rainbowRecent(current, rows) {
  let stored = [];
  try { stored = JSON.parse(localStorage.getItem(RAINBOW_RECENT_KEY)) ?? []; } catch { /* private window or damaged value */ }
  if (!Array.isArray(stored)) stored = [];
  if (rows.some((row) => row.map === current && row.kind !== 'towns')) stored = [current, ...stored.filter((map) => map !== current)].slice(0, 6);
  try { localStorage.setItem(RAINBOW_RECENT_KEY, JSON.stringify(stored)); } catch { /* the list only lives in this window */ }
  return stored.filter((map) => map !== current).map((map) => rows.find((row) => row.map === map)).filter(Boolean).slice(0, 5);
}
// 「你在這裡」 (12/24): the player's own character stands on the pin of the region they are in, under a badge, and hops; the motion is CSS
// (rainbow-bridge.css). The picture is drawn once per look, with the page's own paperdoll, and kept.
let rainbowFigure = { key: '', ready: null };
async function drawRainbowFigure(look) {
  await window.RoAppearanceReady;
  if (!window.RoAppearanceModule || !window.RoAppearanceLookApi) return null;
  const SCALE = 2, EDGE = 6, sheet = document.createElement('canvas');
  // The sheet takes the size of the body itself, so the feet stand on its lower edge.
  const fit = { fitLayout: (body) => {
    sheet.width = Math.ceil((body.right - body.left) * SCALE) + EDGE * 2; sheet.height = Math.ceil((body.bottom - body.top) * SCALE) + EDGE * 2;
    return { left: EDGE - body.left * SCALE, top: EDGE - body.top * SCALE, scale: SCALE };
  } };
  const doll = window.RoAppearanceModule.createBrowserAppearancePaperdoll({ lookApi: window.RoAppearanceLookApi, canvas: sheet, fit, ownRaf: false });
  try {
    await doll.update({ look });
    await doll.setVisible(true);
    if (doll.status !== 'ready') return null;
    doll.draw(0);
    // A white edge lifts the sprite off the map: its silhouette laid down around it, then the sprite.
    const [white, figure] = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: sheet.width, height: sheet.height }));
    const ink = white.getContext('2d'), paint = figure.getContext('2d');
    ink.drawImage(sheet, 0, 0); ink.globalCompositeOperation = 'source-in'; ink.fillStyle = '#fff'; ink.fillRect(0, 0, white.width, white.height);
    for (let at = 0; at < 16; at += 1) paint.drawImage(white, Math.cos(at * Math.PI / 8) * (EDGE - 1), Math.sin(at * Math.PI / 8) * (EDGE - 1));
    paint.drawImage(sheet, 0, 0);
    return figure;
  } finally { doll.destroy(); }
}
function loadRainbowFigure() {
  const look = window.RoAppearanceEnabled ? characterShowcase.character?.look : null, key = JSON.stringify(look ?? '');
  if (!look) return Promise.resolve(null);
  if (rainbowFigure.key !== key) rainbowFigure = { key, ready: drawRainbowFigure(look).catch(() => null).then((figure) => {
    if (!figure && rainbowFigure.key === key) rainbowFigure.key = ''; // try again at the next opening
    return figure;
  }) };
  return rainbowFigure.ready;
}
// Before the bridge shows: last time's mark goes, so it falls in once, and the picture starts loading.
function prepareRainbowBridge() {
  document.querySelector('.rainbow-you')?.remove();
  void loadRainbowFigure();
}
// On the pin of a region, or afloat over the map's lower left corner for a place that is on no region (世界樹).
function placeRainbowYou(parent, words, afloat = false) {
  document.querySelector('.rainbow-you')?.remove();
  const you = rainbowNode('i', afloat ? 'rainbow-you afloat' : 'rainbow-you'), hop = rainbowNode('i', 'rainbow-you-hop'), figure = rainbowNode('i', 'rainbow-you-figure');
  you.setAttribute('aria-hidden', 'true');
  figure.innerHTML = '<svg viewBox="0 0 44 60"><path d="M22 58C10 40 3 32 3 21a19 19 0 0 1 38 0c0 11-7 19-19 37z" /><circle cx="22" cy="21" r="7.5" /></svg>';
  hop.append(rainbowNode('b', '', words), figure);
  if (!afloat) you.append(rainbowNode('i', 'rainbow-you-ring'));
  you.append(hop);
  parent.append(you);
  void loadRainbowFigure().then((canvas) => { if (canvas && you.isConnected) figure.replaceChildren(canvas); });
}
// The mark went off the map's window: a small arrow at the edge points to it, a tap slides back. Runs when the map moves, never by itself.
function aimRainbowYou(model) {
  const { tucked } = rainbowBridge;
  if (tucked && (model.state.x !== tucked.x || model.state.y !== tucked.y)) {
    for (const node of tucked.words) node.parentElement.classList.remove('tucked');
    rainbowBridge.tucked = null;
  }
  const { you } = rainbowBridge, view = model.window, aim = $('#worldMapAim');
  if (!you || !view) return void aim.classList.add('hidden');
  const { x, y, scale, width, height } = model.state, middle = [view.width / 2, (view.top + view.height - view.bottom) / 2];
  const to = [x + you[0] * width * scale - middle[0], y + (you[1] * height - RAINBOW_YOU.up / 2) * scale - middle[1]];
  const half = [middle[0], (view.height - view.bottom - view.top) / 2], away = Math.abs(to[0]) > half[0] || Math.abs(to[1]) > half[1] + 24;
  aim.classList.toggle('hidden', !away);
  if (!away) return;
  const reach = Math.min((half[0] - 30) / Math.abs(to[0]), (half[1] - 26) / Math.abs(to[1]));
  aim.style.transform = `translate(${middle[0] + to[0] * reach}px, ${middle[1] + to[1] * reach}px) rotate(${Math.atan2(to[1], to[0])}rad)`;
}
function returnToRainbowYou() {
  const canvas = $('#worldMapCanvas'), from = canvas.style.transform || 'none';
  worldMapZoom.reset();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    canvas.animate([{ transform: from }, { transform: canvas.style.transform || 'none' }], { duration: 420, easing: 'cubic-bezier(.2, .8, .2, 1)' });
}
// What the mark takes around the middle of its pin, the top of its hop included.
const RAINBOW_YOU = { side: 42, up: 126, down: 16 };
const RAINBOW_STEPS = Array.from({ length: 25 * 85 }, (_, at) => [(at % 85 - 42) * 4, (Math.floor(at / 85) - 12) * 4]).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
const rainbowTouch = (a, b, gap = 0) => a.left - gap < b.right && b.left - gap < a.right && a.top - gap < b.bottom && b.top - gap < a.bottom;
// A name under the mark is never cut in two: its pin steps aside, the shortest way that is free of the mark and of every other pin.
function clearRainbowYou(words, pins, own) {
  const x = (own.left + own.right) / 2, y = (own.top + own.bottom) / 2, { up, side } = RAINBOW_YOU;
  const mark = [{ left: x - side, right: x + side, top: y - up, bottom: y - 76 }, { left: x - 24, right: x + 24, top: y - 90, bottom: y }];
  const move = (pin, [dx, dy]) => ({ left: pin.left + dx, right: pin.right + dx, top: pin.top + dy, bottom: pin.bottom + dy });
  pins.forEach((pin, at) => {
    if (pin === own || !mark.some((part) => rainbowTouch(pin, part))) return;
    const step = RAINBOW_STEPS.find((aside) => {
      const next = move(pin, aside);
      return !mark.some((part) => rainbowTouch(next, part, 2)) && !pins.some((other, n) => n !== at && rainbowTouch(next, other, 4));
    });
    pins[at] = move(pin, step);
    words[at].parentElement.style.translate = `${step[0]}px ${step[1]}px`;
  });
}
// Called once per opening, with the availability just loaded.
function mountRainbowBridge(data) {
  const { cells } = RainbowWorldMap.grid(data.worldMap, RainbowWorldMapConfig), current = data.player?.currentMap ?? '';
  const rows = rainbowRows(data, RainbowWorldMapConfig, cells);
  rainbowBridge = { rows, cells, tab: 'fits', hitTab: 'all', family: '', hit: null, searching: false, recent: rainbowRecent(current, rows) };
  const fits = new Set(rows.filter((row) => row.fits).map((row) => row.map));
  const input = $('#worldMapRegionSearch');
  RainbowWorldMap.mount({ view: data.worldMap, config: RainbowWorldMapConfig, nodes: $('#worldMapNodes'), current, fits: (map) => fits.has(map),
    pick: (cell) => { input.value = ''; Object.assign(rainbowBridge, { family: cell.family, hit: null, searching: false }); drawRainbowBridge(); } });
  input.value = '';
  // Leaving the box draws nothing: a redraw between a press and its click would take the pressed row away.
  input.onfocus = () => { rainbowBridge.searching = true; void loadRainbowItems(); drawRainbowBridge(); };
  input.oninput = () => { rainbowBridge.hit = null; rainbowBridge.family = ''; rainbowBridge.hitTab = 'all'; drawRainbowBridge(); };
  $('#worldMapSearchClear').onclick = () => {
    if (input.value || rainbowBridge.hit) { input.value = ''; rainbowBridge.hit = null; input.focus(); } else rainbowBridge.searching = false;
    drawRainbowBridge();
  };
  drawRainbowBridge();
  // The map opens on the region the character is in, their mark a little above the middle, else on 普隆德拉.
  const { width, height } = RainbowWorldMapConfig.map;
  const here = cells.find((cell) => cell.name && cell.mapIds.includes(current)), home = here ?? RainbowWorldMapConfig.placements.prontera;
  const elsewhere = here ? '' : data.worldMap.maps[current]?.name ?? '', afloat = elsewhere ? `你在${elsewhere}` : '';
  if (here) placeRainbowYou(document.querySelectorAll('#worldMapNodes .here')[0], '你在這裡');
  else if (afloat) placeRainbowYou($('#worldMapOverlay .world-map-stage'), afloat, true);
  void globalThis.roWeather?.bridge(cells, $('#worldMapNodes'));
  if (!worldMapZoom) return;
  if (here) rainbowBridge.you = [home.x / width, home.y / height];
  $('#worldMapAim').onclick = returnToRainbowYou;
  worldMapZoom.home(home.x / width, home.y / height);
  if (!worldMapZoom.model.state.width) return; // drawn once more when an arrival has closed the bridge
  // The shortest step aside that keeps the whole mark in sight and every pin out from under the title and ×. Where a small phone has no
  // such place the fewest pins are under them, and those stay hidden until the map moves. The less of the strip above the map shows the
  // better. Measured once per opening; a step is arithmetic.
  const box = (node) => node.getBoundingClientRect(), covers = [$('#worldMapOverlay .world-map-header h2'), $('#closeWorldMap')].map(box);
  const words = [...document.querySelectorAll('#worldMapNodes .rainbow-cell > span')], pins = words.map(box), { model } = worldMapZoom, start = model.state;
  const { up, down, side } = RAINBOW_YOU, view = model.window, low = here ? (up - down) / 2 : 0; // the pin lower, so that the mark stands in the middle
  const place = ([x, y]) => [home.x / width - x / start.width, home.y / height - (y + low) / start.height,
    here ? Math.max(0, up + covers[1].top - view.top - home.y / height * start.height) : 0]; // a region at the map's top edge needs room for its mark
  const under = (p, x, y) => covers.some((c) => rainbowTouch({ left: p.left + x, right: p.right + x, top: p.top + y, bottom: p.bottom + y }, c));
  const own = pins[words.findIndex((node) => node.parentElement.dataset.family === (here?.family ?? 'prontera'))];
  if (here) clearRainbowYou(words, pins, own);
  if (afloat) { // rainbow-bridge.css .afloat: 12px from the left, 8px over the list
    const bottom = view.height - view.bottom - 8;
    covers.push({ left: 0, right: 12 + Math.max(64, afloat.length * 14 + 22) + 4, top: bottom - up - 4, bottom });
  }
  let best = { step: [0, 0], hidden: words, cost: Infinity };
  for (const step of RAINBOW_STEPS) {
    if (Math.hypot(...step) >= best.cost) break;
    model.setHome(...place(step));
    const { x, y } = model.state, px = x + home.x / width * start.width, py = y + home.y / height * start.height; // what the map's edges leave of it
    if (here && (px < side || px > view.width - side || py + down > view.height - view.bottom || py - up < covers[1].top ||
      under({ left: px - side, right: px + side, top: py - up, bottom: py }, 0, 0))) continue;
    if (!here && own && (under(own, x - start.x, y - start.y) || own.left + x - start.x < 0 || own.right + x - start.x > view.width)) continue;
    const hidden = words.filter((_, at) => under(pins[at], x - start.x, y - start.y));
    const cost = hidden.length * 1000 + Math.max(0, y) + Math.hypot(...step);
    if (cost < best.cost) best = { step, hidden, cost };
  }
  worldMapZoom.home(...place(best.step));
  for (const node of best.hidden) node.parentElement.classList.add('tucked');
  rainbowBridge.tucked = { words: best.hidden, x: model.state.x, y: model.state.y };
}
function loadRainbowItems() {
  const search = globalThis.RainbowItemSearch;
  if (!search) return Promise.resolve(null);
  const bridge = rainbowBridge, known = Boolean(search.index);
  const redraw = (failed) => {
    bridge.itemsFailed = failed;
    if (!known && bridge === rainbowBridge && $('#worldMapRegionSearch').value.trim()) drawRainbowBridge();
  };
  bridge.itemsFailed = false;
  return search.load().then((index) => { redraw(false); return index; }, () => { redraw(true); return null; });
}
// 前往 goes straight to the confirm step; a map that cannot be entered now opens its page, which says why.
function goRainbowMap(row, from) {
  if (row.kind === 'towns') selectTownWorldMap(row.map);
  else void selectWorldMap(row.map, { from: row.state === 'AVAILABLE' ? from : null });
}
function rainbowMobImage(mob) {
  const path = window.roAssetResolver?.resolveMonsterAsset({ mobId: mob.id, name: mob.name })?.asset?.webPath;
  if (!path) return null;
  const image = rainbowNode('img');
  image.src = path; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
  image.onerror = () => image.remove();
  return image;
}
const rainbowGoText = { AVAILABLE: '前往', ALREADY_ON_TARGET_MAP: '在這裡', WORLD_MAP_TELEPORT_COOLDOWN: '冷卻中', INSUFFICIENT_ZENY: '錢不夠' };
function rainbowRowNode(row, note = null) {
  const node = rainbowNode('div', 'world-map-destination'), open = rainbowNode('button', 'rainbow-open'), mobs = rainbowNode('span', 'rainbow-mobs');
  node.dataset.mapId = row.map;
  node.classList.toggle('closed', row.state === 'LEVEL_TOO_LOW');
  const level = rainbowNode('small', row.fits ? 'fits' : '', note ?? (row.kind === 'towns' ? '安全的地方，沒有怪物' : rainbowLevel(row.range)));
  open.append(rainbowNode('b', '', row.name), level);
  const names = new Set();
  for (const mob of row.mobs) {
    if (names.size === 3 || names.has(mob.name)) continue;
    const image = rainbowMobImage(mob);
    if (image) { names.add(mob.name); mobs.append(image); }
  }
  const go = rainbowNode('button', row.state === 'AVAILABLE' ? 'lg-key rainbow-go' : 'rainbow-go quiet',
    row.state === 'LEVEL_TOO_LOW' ? `要 ${row.minLevel} 級` : rainbowGoText[row.state] ?? '不能去');
  go.setAttribute('aria-label', `${go.textContent} ${row.name}`);
  open.onclick = () => row.kind === 'towns' ? goRainbowMap(row, go) : void selectWorldMap(row.map);
  go.onclick = () => goRainbowMap(row, go);
  node.append(open, mobs, go);
  return node;
}
// Levels first, unknown last, as the bridge always sorted its lists.
const rainbowByLevel = (rows) => [...rows].sort((a, b) => (a.range?.min ?? Infinity) - (b.range?.min ?? Infinity) || (a.range?.max ?? Infinity) - (b.range?.max ?? Infinity) ||
  a.name.localeCompare(b.name, 'zh-Hant') || a.map.localeCompare(b.map));
const rainbowItemName = (item) => localizedItemDisplayName({ itemId: item.id, name: item.zh });
// G8L-211: these drops of the item index are gone once Native pushes the endless potions (ops/ro-stack/retired-items.mjs).
const RAINBOW_RETIRED = new Set([504, 505, 522, 526, 553, 607, 608]);
const rainbowDropped = (item) => !(RAINBOW_RETIRED.has(item.id) && typeof lastState !== 'undefined' && lastState?.derived?.potion);
const rainbowMvpText = (text) => text.replace(/MVP Boss|MVP/g, '魔王');
// 地圖 by name (or its number), 怪物 from the maps' main monsters and the item index, 道具 as before (Chinese, English or number).
function rainbowSearch(query) {
  const text = query.trim().toLowerCase(), { rows } = rainbowBridge, index = globalThis.RainbowItemSearch?.index ?? null;
  const farms = new Map(rows.filter((row) => row.kind !== 'towns').map((row) => [row.map, row]));
  const mobs = new Map(), add = (id, name, level, map) => {
    if (!farms.has(map) || !name.toLowerCase().includes(text)) return;
    const hit = mobs.get(name) ?? { mob: { id, name }, level, maps: new Set() };
    hit.maps.add(map); mobs.set(name, hit);
  };
  for (const row of farms.values()) for (const mob of row.mobs) add(mob.id, mob.name, mob.level, row.map);
  for (const item of index?.items ?? []) for (const [map, id] of [...item.drops, ...(item.mvpDrops ?? [])])
    if (index.mobs[id]) add(id, index.mobs[id][0], index.mobs[id][1], map);
  const items = !index ? [] : globalThis.RainbowItemSearch.search(index, query, { allowedMaps: new Set(farms.keys()),
    mapNames: Object.fromEntries([...farms].map(([map, row]) => [map, row.name])) }).filter((hit) => rainbowDropped(hit.item));
  return { maps: rainbowByLevel(rows.filter((row) => row.name.toLowerCase().includes(text) || row.map.includes(text))),
    mobs: [...mobs.values()].sort((a, b) => b.maps.size - a.maps.size || a.level - b.level), items, loading: !index && !rainbowBridge.itemsFailed };
}
function rainbowItemIcon(id, name) {
  const holder = rainbowNode('span', 'rainbow-item'), path = window.roAssetResolver?.resolveItemIcon?.(id);
  const words = () => { holder.classList.add('words'); holder.textContent = name.slice(0, 2); };
  holder.title = name;
  if (!path) { words(); return holder; }
  const image = rainbowNode('img');
  image.src = path; image.alt = name; image.loading = 'lazy'; image.decoding = 'async'; image.onerror = words;
  holder.append(image);
  return holder;
}
const rainbowDroppers = (row) => rainbowMvpText(row.droppers.map((d) => `${d.mobName} ${d.rateText}`).join('、'));
const rainbowDropRows = (hit) => hit.rows.map((drop) => rainbowRowNode(rainbowBridge.rows.find((row) => row.map === drop.map), rainbowDroppers(drop)));
function rainbowHitNode(icon, name, note, count, open) {
  const node = rainbowNode('button', 'rainbow-hit'), text = rainbowNode('span');
  text.append(rainbowNode('b', '', name), rainbowNode('small', '', note));
  if (icon) node.append(icon);
  node.append(text, rainbowNode('em', '', `${count} 張圖 ›`));
  node.onclick = open;
  return node;
}
function rainbowHits(query) {
  const found = rainbowSearch(query), tab = rainbowBridge.hitTab, name = (id) => rainbowBridge.rows.find((row) => row.map === id).name;
  const pick = (title, rows) => { rainbowBridge.hit = { title, rows }; drawRainbowBridge(); };
  const sections = [
    ['maps', '地圖', '張', found.maps, 3, (row) => [rainbowRowNode(row)]],
    ['mobs', '怪物', '種', found.mobs, 3, (hit) => [rainbowHitNode(rainbowMobImage(hit.mob), hit.mob.name, `${hit.level} 級 · ${[...hit.maps].slice(0, 2).map(name).join('、')}`,
      hit.maps.size, () => pick(hit.mob.name, () => rainbowByLevel(rainbowBridge.rows.filter((row) => hit.maps.has(row.map))).map((row) => rainbowRowNode(row))))]],
    ['items', '道具', '種', found.items, 5, (hit) => {
      const node = rainbowHitNode(rainbowItemIcon(hit.item.id, rainbowItemName(hit.item)), rainbowItemName(hit.item), rainbowDroppers(hit.rows[0]), hit.rows.length,
        () => pick(rainbowItemName(hit.item), () => rainbowDropRows(hit)));
      node.dataset.itemId = String(hit.item.id);
      node.querySelector('b').append(...[window.roAssetResolver?.cardKindMark?.({ itemId: hit.item.id })].filter(Boolean)); // a TW monster card: 主動 beside its name
      return [node, ...(found.items.length === 1 ? rainbowDropRows(hit) : [])]; // the one item it can be lists its maps at once
    }],
  ];
  const nodes = [];
  for (const [id, title, unit, hits, few, draw] of sections) {
    if (tab !== 'all' && tab !== id) continue;
    if (!hits.length && !(id === 'items' && (found.loading || rainbowBridge.itemsFailed))) continue;
    const head = rainbowNode('h3', 'rainbow-section', title), shown = hits.slice(0, tab === 'all' ? few : RAINBOW_LIST_LIMIT);
    head.append(rainbowNode('small', '', `${hits.length} ${unit}`));
    nodes.push(head, ...shown.flatMap(draw));
    if (id === 'items' && !hits.length) nodes.push(rainbowNode('p', 'rainbow-note', found.loading ? '正在載入掉落資料…' : '掉落資料載入失敗，請稍後再試'));
    if (hits.length <= shown.length) continue;
    if (tab !== 'all') { nodes.push(rainbowNode('p', 'rainbow-note', `還有 ${hits.length - shown.length} ${unit}，多打幾個字就找得到`)); continue; }
    const more = rainbowNode('button', 'rainbow-more', `看全部 ${hits.length} ${unit}${title}`);
    more.onclick = () => { rainbowBridge.hitTab = id; drawRainbowBridge(); };
    nodes.push(more);
  }
  return { found, nodes: nodes.length ? nodes : [rainbowNode('p', 'rainbow-note', '找不到，換個字試試')] };
}
function drawRainbowBridge() {
  const { rows, tab, hitTab, family, hit, recent, cells, searching } = rainbowBridge, input = $('#worldMapRegionSearch'), list = $('#worldMapRegionIndex');
  const query = input.value.trim(), cell = cells.find((entry) => entry.family === family), panel = $('#worldMapOverlay .world-map-destinations');
  const head = $('#worldMapRegionHead'), tabs = $('#worldMapCategoryTabs'), title = hit?.title ?? cell?.name ?? cell?.label;
  panel.classList.toggle('searching', searching);
  $('#worldMapSearchClear').classList.toggle('hidden', !searching);
  document.querySelectorAll('#worldMapNodes .rainbow-cell').forEach((pin) => pin.classList.toggle('picked', pin.dataset.family === family));
  const inside = cell ? rows.filter((row) => row.family === family) : [], hits = query && !hit ? rainbowHits(query) : null;
  const nodes = hit ? hit.rows() : hits ? hits.nodes : cell ? [...inside].sort((a, b) => b.fits - a.fits || (a.range?.min ?? 0) - (b.range?.min ?? 0)).map((row) => rainbowRowNode(row))
    : (tab === 'fits' ? rainbowFits(rows) : tab === 'towns' ? rows.filter((row) => row.kind === tab) : rainbowByLevel(rows.filter((row) => row.kind === tab))).map((row) => rainbowRowNode(row));
  head.classList.toggle('hidden', !title);
  if (title) {
    const back = rainbowNode('button', 'rainbow-back', '‹'), count = hit ? nodes.length : inside.length, fits = inside.filter((row) => row.fits).length;
    back.setAttribute('aria-label', '返回');
    back.onclick = () => { if (hit) rainbowBridge.hit = null; else rainbowBridge.family = ''; drawRainbowBridge(); };
    head.replaceChildren(back, rainbowNode('h3', '', title), rainbowNode('small', '', `${count} 張${fits ? ` · 適合你 ${fits} 張` : ''}`));
  }
  const showRecent = !title && !query && recent.length > 0;
  $('#worldMapRecent').classList.toggle('hidden', !showRecent);
  if (showRecent) $('#worldMapRecent').replaceChildren(rainbowNode('small', '', '最近'), ...recent.map((row) => {
    const chip = rainbowNode('button', '', row.name);
    chip.dataset.mapId = row.map; chip.onclick = () => goRainbowMap(row, chip);
    return chip;
  }));
  tabs.classList.toggle('hidden', Boolean(title));
  const count = (id) => hits ? (id === 'all' ? null : hits.found[id].length) : id === 'fits' ? rainbowFits(rows).length : rows.filter((row) => row.kind === id).length;
  const chosen = hits ? hitTab : tab, choices = hits ? RAINBOW_HIT_TABS : RAINBOW_TABS;
  const choose = (id, focus) => { rainbowBridge[hits ? 'hitTab' : 'tab'] = id; if (!hits) rainbowBridge.searching = false; $('#worldMapNotice').classList.add('hidden'); drawRainbowBridge(); if (focus) $(`#worldMapTab-${id}`)?.focus(); };
  if (!title) tabs.replaceChildren(...choices.map(([id, label], at) => {
    const button = rainbowNode('button', '', label), size = count(id);
    button.role = 'tab'; button.id = `worldMapTab-${id}`; button.dataset.category = id; button.tabIndex = id === chosen ? 0 : -1;
    button.setAttribute('aria-controls', 'worldMapRegionIndex'); button.setAttribute('aria-selected', String(id === chosen));
    if (size !== null) button.append(rainbowNode('small', '', String(size)));
    button.onclick = () => choose(id, false);
    button.onkeydown = (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step) { event.preventDefault(); choose(choices[(at + step + choices.length) % choices.length][0], true); }
    };
    return button;
  }));
  const place = [query, tab, hitTab, family, hit?.title].join('|');
  list.dataset.category = query ? 'search' : cell ? 'region' : tab;
  if (title) list.removeAttribute('aria-labelledby'); else list.setAttribute('aria-labelledby', `worldMapTab-${chosen}`);
  list.replaceChildren(...nodes);
  if (list.dataset.place !== place) { list.dataset.place = place; list.scrollTop = 0; }
}
// One map's page: floors, monsters and what each drops. app.js adds the travel button under it.
function rainbowMapDetail(map, availability, { close, select }) {
  const heading = rainbowNode('div', 'world-map-detail-heading'), back = rainbowNode('button', 'rainbow-back', '‹'), title = rainbowNode('h3', '', map.name);
  const row = rainbowBridge.rows.find((entry) => entry.map === map.id);
  title.id = 'worldMapDetailTitle'; back.setAttribute('aria-label', '返回'); back.onclick = close;
  heading.append(back, title);
  const teleportInfo = rainbowNode('p', 'world-map-teleport-info');
  teleportInfo.append(rainbowNode('b', row?.fits ? 'fits' : '', `${rainbowLevel(row?.range)}${row?.fits ? ' · 適合你' : ''}`),
    rainbowNode('span', '', `怪物 ${map.normalMonsterCount} 隻`), rainbowNode('span', '', availability?.cost === 0 ? '傳送免費'
      : Number.isFinite(availability?.cost) ? `傳送費 ${availability.cost.toLocaleString()} Zeny` : '傳送費待確認'));
  const maps = farmMapAvailabilityData.worldMap.maps, region = farmMapAvailabilityData.worldMap.regions.find((entry) => entry.mapIds?.includes(map.id));
  const floors = (map.dungeon ? Object.values(maps).filter((entry) => entry.dungeon?.id === map.dungeon.id) : region?.labelKind === 'red' ? region.mapIds.map((id) => maps[id]).filter(Boolean) : [])
    .sort((a, b) => (a.dungeon?.order ?? Infinity) - (b.dungeon?.order ?? Infinity) || a.id.localeCompare(b.id));
  const floorPicker = rainbowNode('section', 'world-map-floor-picker world-map-floor-buttons');
  if (floors.length > 1) floorPicker.append(...floors.map((floor) => {
    const button = rainbowNode('button', 'world-map-floor-button', floor.dungeon?.floorLabel ?? floor.name);
    button.dataset.mapId = floor.id;
    button.classList.toggle('selected', floor.id === map.id); button.setAttribute('aria-pressed', String(floor.id === map.id));
    button.append(rainbowNode('small', '', rainbowLevel(RainbowWorldMap.range(maps, [floor.id]))));
    button.onclick = () => select(floor.id);
    return button;
  }));
  const monsters = rainbowNode('ul', 'rainbow-monsters'), drops = new Map();
  for (const mob of map.primaryMonsters ?? []) {
    const line = rainbowNode('li'), text = rainbowNode('span'), items = rainbowNode('span', 'rainbow-drops'), image = rainbowMobImage(mob);
    text.append(rainbowNode('b', '', mob.name), rainbowNode('small', '', `${mob.level} 級 · ${mob.count} 隻`));
    line.append(...(image ? [image] : [rainbowNode('i')]), text, items);
    drops.set(mob.id, items); monsters.append(line);
  }
  void loadRainbowItems().then((index) => {
    if (!index) return;
    for (const [id, holder] of drops) {
      const items = index.items.filter((item) => rainbowDropped(item) && item.drops.some(([where, mob]) => where === map.id && mob === id)).sort((a, b) => Boolean(b.card) - Boolean(a.card));
      holder.replaceChildren(...(items.length ? items.slice(0, 4).map((item) => {
        const icon = rainbowItemIcon(item.id, rainbowItemName(item)); icon.classList.toggle('card', item.card === true); return icon;
      }) : [rainbowNode('small', '', '只掉錢')]), ...(items.length > 4 ? [rainbowNode('small', '', `+${items.length - 4}`)] : []));
    }
  });
  return { heading, teleportInfo, floorPicker, monsters };
}
