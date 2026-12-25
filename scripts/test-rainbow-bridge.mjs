// G8L-211 彩虹橋 layout 丙: the pins, the names, 適合你, the list, the one search box and a map's page. The real page scripts run on a
// small DOM double with the committed map data; the item index is the file production serves. No browser, no server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import '../ops/ro-stack/dashboard/map-zoom.js';
import { productionItemDropFile } from '../ops/ro-stack/production-item-drop-files.mjs';

const { MapZoom } = globalThis;
const DASH = 'ops/ro-stack/dashboard/';
const source = name => fs.readFileSync(DASH + name, 'utf8');
const mapInfo = fs.readFileSync('public/ro/data/map-info.json', 'utf8');
const dropIndex = JSON.parse(fs.readFileSync(productionItemDropFile('.', '/ro/data/rainbow-item-drops.json') ?? 'public/ro/data/rainbow-item-drops.json', 'utf8'));

class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this.classes = new Set(); this.words = ''; this.value = '';
    this.style = { setProperty: (name, value) => { this.style[name] = value; } };
    this.classList = { add: (...c) => c.forEach(x => this.classes.add(x)), remove: (...c) => c.forEach(x => this.classes.delete(x)), contains: c => this.classes.has(c),
      toggle: (c, on = !this.classes.has(c)) => { this.classes[on ? 'add' : 'delete'](c); return on; } }; }
  set className(v) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(v) { this.words = String(v); this.children = []; }
  get textContent() { return this.words + this.children.map(c => c.textContent).join(''); }
  append(...kids) { for (const kid of kids) { kid.parentElement = this; this.children.push(kid); } }
  querySelector(tag) { for (const kid of this.children) { const hit = kid.tagName === tag.toUpperCase() ? kid : kid.querySelector(tag); if (hit) return hit; } return null; }
  replaceChildren(...kids) { this.words = ''; this.children = []; this.append(...kids); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  focus() { this.focused = true; }
  getBoundingClientRect() { return this.box?.() ?? this.parentElement?.box?.() ?? { left: 0, right: 0, top: 0, bottom: 0 }; }
  remove() { this.parentElement.children = this.parentElement.children.filter(c => c !== this); }
  all(match) { return [...(match(this) ? [this] : []), ...this.children.flatMap(c => c.all(match))]; }
  cls(name) { return this.all(e => e.classes.has(name)); }
}
// The offered maps of the committed catalogue, as /api/farm-map-availability answers them.
function answer({ level = 62, current = 'gef_fild10', state = () => 'AVAILABLE' } = {}) {
  const info = JSON.parse(mapInfo), offered = Object.values(info.maps).filter(m => m.farmSelectionAvailable && m.normalMonsterCount > 0 || m.id === 'jor_back1');
  const rows = offered.map(m => ({ map: m.id, name: m.name, farmSelectionAvailable: true, minLevel: 1, cost: 0, buttonState: m.id === current ? 'ALREADY_ON_TARGET_MAP' : state(m) }));
  const maps = Object.fromEntries([...offered, info.maps.izlude].map(m => [m.id, m]));
  maps.g8l_hub = { id: 'g8l_hub', name: '世界樹', category: 'TOWN' };
  const towns = ['izlude', 'g8l_hub'].map(map => ({ map, name: maps[map].name, buttonState: 'AVAILABLE', cost: 0 }));
  const regions = info.worldMap.regions.map(r => ({ ...r, mapIds: r.mapIds.filter(id => maps[id]) })).filter(r => r.mapIds.length);
  return { maps: rows, towns, player: { baseLevel: level, currentMap: current }, worldMap: { regions, maps },
    destinationList: { towns: towns.map(t => ({ map: t.map, name: t.name })), caves: offered.filter(m => m.dungeon).map(m => ({ map: m.id, name: m.name })),
      wild: offered.filter(m => !m.dungeon).map(m => ({ map: m.id, name: m.name })) } };
}
// Phones: width, height of the map's window and the height the title takes (rainbow-bridge.css at 393x852, 375x812 and 320x568 with their safe areas).
const PHONES = [[393, 339, 115], [375, 318, 103], [320, 220, 56]];
const HEIGHT = 760 * 1122 / 1402;
function page(options = {}, { stored = null, index = dropIndex, phone = PHONES[0] } = {}) {
  const zoom = MapZoom.createModel(), [width, height, top] = phone ?? [0, 0, 0]; zoom.setSize(phone && 760, phone && HEIGHT, { width, height, top, bottom: 30 });
  const nodes = new Map(), calls = [], store = new Map(stored === null ? [] : [['rainbowBridgeRecent', stored]]);
  const $ = id => { if (!nodes.has(id)) nodes.set(id, new El('div')); return nodes.get(id); };
  const context = { console, calls, $, setTimeout, clearTimeout, document: { createElement: tag => new El(tag), querySelector: () => null,
      querySelectorAll: selector => selector.endsWith('.here') ? $('#worldMapNodes').cls('here') : $('#worldMapNodes').cls('rainbow-cell').flatMap(e => selector.endsWith('> span') ? e.children.filter(c => c.tagName === 'SPAN') : [e]) },
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    CommandTracking: { boundedAsset: run => run({ throwIfAborted() {} }) }, fetch: async () => ({ ok: true, json: async () => index }),
    localizedItemDisplayName: ({ itemId, name }) => name ?? `道具${itemId}`,
    // The real zoom model in a 393x852 window; `at` is where the map stands on the screen.
    worldMapZoom: { model: zoom, home: (x, y, over) => { zoom.setHome(x, y, over); calls.push(['home', x, y]); } },
    selectWorldMap: (map, { from = null } = {}) => calls.push(['farm', map, Boolean(from)]), selectTownWorldMap: map => calls.push(['town', map]) };
  context.globalThis = context.window = context;
  context.roAssetResolver = { resolveMonsterAsset: ({ mobId }) => mobId === 1023 ? null : { asset: { webPath: `/mob/${mobId}.png` } }, resolveItemIcon: id => id === 4001 ? null : `/item/${id}.png` };
  vm.createContext(context);
  for (const file of ['world-map-grid-config.js', 'world-map-grid.js']) vm.runInContext(source(file), context);
  vm.runInContext(fs.readFileSync(productionItemDropFile('.', '/rainbow-item-search.js'), 'utf8'), context);
  vm.runInContext(source('player-rainbow-bridge.js'), context);
  const data = context.RainbowWorldMap.nameMaps(answer(options), context.RainbowWorldMapConfig);
  context.farmMapAvailabilityData = data;
  // Where things stand on the screen: the title, × and every pin's words on the moved map.
  const title = $('#worldMapOverlay .world-map-header h2'), close = $('#closeWorldMap');
  title.box = () => ({ left: 18, right: 82, top: top - 43, bottom: top - 14 }); close.box = () => ({ left: width - 56, right: width - 12, top: top - 56, bottom: top - 12 });
  El.prototype.box = function box() {
    if (!this.classes.has('rainbow-cell')) return undefined;
    const at = context.RainbowWorldMapConfig.placements[this.dataset.family], font = at.city === 2 ? 17 : at.city ? 14 : 13, half = ([...at.name].length * font + 18) / 2;
    const [dx, dy] = (this.style.translate ?? '0 0').split(' ').map(parseFloat);
    const x = zoom.state.x + at.x / 1402 * 760 + dx, y = zoom.state.y + at.y / 1122 * HEIGHT + dy; return { left: x - half, right: x + half, top: y - 14, bottom: y + 14 };
  };
  context.mountRainbowBridge(data);
  const list = $('#worldMapRegionIndex'), input = $('#worldMapRegionSearch');
  return { $, context, calls, store, data, list, input, rows: () => list.cls('world-map-destination').map(e => e.dataset.mapId),
    tab: id => $('#worldMapCategoryTabs').children.find(b => b.dataset.category === id), pin: family => $('#worldMapNodes').cls('rainbow-cell').find(e => e.dataset.family === family),
    type: async text => { input.onfocus(); input.value = text; input.oninput(); await new Promise(setImmediate); } };
}
const config = page().context.RainbowWorldMapConfig;

test('every region with an open map has its own named pin, and no two pins touch at the narrowest map', () => {
  const p = page(), families = new Set(p.context.RainbowWorldMap.grid(p.data.worldMap, config).cells.map(c => c.family)), pins = p.$('#worldMapNodes').cls('rainbow-cell');
  assert.equal(pins.length, 34); assert.deepEqual(new Set(pins.map(e => e.dataset.family)), families);
  const names = pins.map(e => e.children[0].textContent);
  assert.equal(new Set(names).size, 34); for (const name of names) assert.match(name, /^[\u4e00-\u9fff]{2,6}$/);
  // The box a finger may press: 44 px high, at least 44 wide; the words are 13 px (14 a main city, 17 the capital) in a 20 px wider pill (rainbow-bridge.css).
  assert.equal(config.map.minWidth, 760);
  const scale = 760 / 1402, boxes = pins.map(e => {
    const at = config.placements[e.dataset.family], font = at.city === 2 ? 17 : at.city ? 14 : 13, half = Math.max(44, [...at.name].length * font + 20) / 2;
    assert.equal(e.style.left, `${at.x / 1402 * 100}%`); assert.equal(e.style.top, `${at.y / 1122 * 100}%`);
    return { name: at.name, l: at.x * scale - half, r: at.x * scale + half, t: at.y * scale - 22, b: at.y * scale + 22 };
  });
  for (const a of boxes) {
    assert.ok(a.l >= 0 && a.t >= 0 && a.r <= 760 && a.b <= 760 * 1122 / 1402, `${a.name} leaves the map`);
    for (const b of boxes) if (a !== b) assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${a.name} on ${b.name}`);
  }
});

test('the nine main cities stand out, 普隆德拉 most and right under the red-roofed castle; blue pins are the fits; the map opens on the character', () => {
  const p = page(), marked = cls => p.$('#worldMapNodes').cls(cls).map(e => e.children[0].textContent);
  assert.deepEqual(marked('capital'), ['普隆德拉']);
  assert.deepEqual(new Set(marked('city')), new Set(['夢羅克', '吉芬', '斐揚', '艾爾貝塔', '依斯魯得', '艾爾帕蘭', '朱諾', '克魔島']));
  const { x, y } = config.placements.prontera; // the castle stands on x 590..665, y 255..340 of the picture
  assert.ok(x > 600 && x < 655 && y > 340 && y < 400, `${x},${y}`);
  assert.deepEqual(marked('here'), ['吉芬']);
  const fits = new Set(p.tab('fits') && p.rows().map(id => p.context.RainbowWorldMap.grid(p.data.worldMap, config).cells.find(c => c.mapIds.includes(id)).name));
  assert.deepEqual(new Set(marked('fits')), fits); assert.ok(fits.size > 3 && fits.size < 34);
  assert.deepEqual(p.calls[0], ['home', config.placements.geffen.x / 1402, config.placements.geffen.y / 1122]);
  assert.deepEqual(page({ current: 'g8l_hub' }).calls[0], ['home', x / 1402, y / 1122], 'a place that is on no region opens on 普隆德拉');
});

test('wherever the character is, the map opens with its pin in sight and no pin under the title or ×', () => {
  const touch = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom, wrong = [];
  for (const phone of PHONES) for (const family of page().$('#worldMapNodes').cls('rainbow-cell').map(e => [e.children[0].textContent, e.dataset.mapIds.split(' ')[0]])) {
    const p = page({ current: family[1] }, { phone }), covers = [p.$('#worldMapOverlay .world-map-header h2'), p.$('#closeWorldMap')].map(e => e.box()), [width, height] = phone;
    const pins = p.$('#worldMapNodes').cls('rainbow-cell'), under = pins.filter(e => !e.classes.has('tucked') && covers.some(c => touch(e.box(), c))).map(e => e.children[0].textContent), own = p.$('#worldMapNodes').cls('here')[0].box();
    // 「你在這裡」 with its hop: 42 px to each side of the pin's middle, 126 above it.
    const middle = [(own.left + own.right) / 2, (own.top + own.bottom) / 2], mark = { left: middle[0] - 42, right: middle[0] + 42, top: middle[1] - 126, bottom: middle[1] };
    if (covers.some(c => touch(mark, c)) || mark.left < 0 || mark.right > width || mark.top < covers[1].top) wrong.push([width, family[0], '你在這裡']);
    // No name is cut by the mark, and the pins that stepped aside touch nothing.
    const figure = { left: middle[0] - 20, right: middle[0] + 20, top: middle[1] - 90, bottom: middle[1] - 14 }, badge = { ...mark, bottom: middle[1] - 78 };
    const others = pins.filter(e => !e.classes.has('here'));
    for (const e of others) if (touch(e.box(), figure) || touch(e.box(), badge)) wrong.push([width, family[0], 'cut', e.textContent]);
    for (const e of pins) for (const o of pins) if (e !== o && touch(e.box(), o.box())) wrong.push([width, family[0], 'on', e.children[0].textContent, o.children[0].textContent]);
    for (const e of others) if (e.style.translate && Math.hypot(...e.style.translate.split(' ').map(parseFloat)) > 96) wrong.push([width, family[0], 'far', e.textContent, e.style.translate]);
    if (p.$('#worldMapNodes').cls('tucked').length > (width === 320 ? 3 : 1)) wrong.push([width, family[0], 'too many hidden']);
    if (under.length || own.left < 0 || own.right > width || own.top < 0 || own.bottom > height - 28) wrong.push([width, family[0], ...under]);
  }
  assert.deepEqual(wrong, []);
  // app.js draws the bridge once more right after an arrival has closed it: nothing has a size then.
  const shut = page({}, { phone: null }); assert.ok(shut.calls.length); assert.ok(shut.calls.flat().filter(v => typeof v === 'number').every(Number.isFinite), JSON.stringify(shut.calls));
});

test('「你在這裡」 stands on the character\'s own region only, keeps its words free, and an arrow at the edge leads back to it', async () => {
  const p = page(), mark = () => p.$('#worldMapNodes').cls('rainbow-you'), aim = p.$('#worldMapAim'), { model } = p.context.worldMapZoom, move = (x, y) => { model.panBy(x, y); p.context.aimRainbowYou(model); };
  assert.equal(mark().length, 1); assert.ok(mark()[0].parentElement.classes.has('here')); assert.equal(mark()[0].textContent, '你在這裡');
  p.context.aimRainbowYou(model); assert.ok(aim.classes.has('hidden'), 'in sight: no arrow');
  const home = { ...model.state };
  move(-400, 0); assert.ok(!aim.classes.has('hidden'));
  const [, x, y] = /translate\((.+)px, (.+)px\)/.exec(aim.style.transform).map(Number);
  assert.ok(x >= 22 && x < 60 && y > 115 + 22 && y < 309 - 22, `${x},${y}`); // at the left edge, clear of the title and the list
  p.context.matchMedia = () => ({ matches: true }); p.context.worldMapZoom.reset = () => { model.reset(); p.context.aimRainbowYou(model); };
  aim.onclick(); assert.deepEqual({ ...model.state }, home); assert.ok(aim.classes.has('hidden'));
  // 世界樹 is on no region: the mark floats at the lower left without a ring, no name under it, and no arrow ever.
  for (const phone of PHONES) {
    const at = page({ current: 'g8l_hub' }, { phone }), stage = at.$('#worldMapOverlay .world-map-stage'), pins = at.$('#worldMapNodes').cls('rainbow-cell').filter(e => !e.classes.has('tucked'));
    assert.equal(stage.cls('afloat')[0].textContent, '你在世界樹'); assert.equal(stage.cls('rainbow-you-ring').length, 0); assert.equal(at.$('#worldMapNodes').cls('rainbow-you').length, 0);
    const low = phone[1] - 38; assert.deepEqual(pins.filter(e => { const b = e.box(); return b.right > 0 && b.left < 104 && b.bottom > low - 124 && b.top < low; }).map(e => e.textContent), []);
    const capital = at.pin('prontera').box(); assert.ok(capital.left > 104 && capital.right < phone[0] && capital.bottom < phone[1] - 30, JSON.stringify(capital)); assert.ok(34 - pins.length <= 3, `${34 - pins.length}`);
  }
  const hub = page({ current: 'g8l_hub' });
  // A pin hidden at the opening stays so until the map really moves, then comes back.
  hub.context.aimRainbowYou(hub.context.worldMapZoom.model); assert.equal(hub.$('#worldMapNodes').cls('tucked').length, 2);
  hub.context.worldMapZoom.model.panBy(-400, 0); hub.context.aimRainbowYou(hub.context.worldMapZoom.model); assert.ok(hub.$('#worldMapAim').classes.has('hidden'));
  assert.equal(hub.$('#worldMapNodes').cls('tucked').length, 0);
});

test('one name per map everywhere: shared names take their number, code names a Chinese one, twice changes nothing', () => {
  const p = page(), { maps } = p.data.worldMap, names = Object.values(maps).filter(m => !p.context.RainbowWorldMap.hidden(m.id)).map(m => m.name);
  assert.equal(new Set(names).size, names.length); for (const name of names) assert.doesNotMatch(name, /[A-Za-z_]{2}/);
  assert.equal(maps.gw_fild01.name, '灰狼原野 1 號'); assert.equal(maps.prt_fild08.name, '普隆德拉原野 8 號');
  const raw = JSON.parse(mapInfo).maps, [a, b] = ['moc_fild16', 'moc_fild17'];
  assert.equal(raw[a].name, raw[b].name); assert.equal(maps[a].name, `${raw[a].name} 16 號`); assert.equal(maps.pay_dun04.name, raw.pay_dun04.name);
  assert.equal(p.data.maps.find(r => r.map === a).name, maps[a].name); assert.equal(p.data.destinationList.wild.find(r => r.map === a).name, maps[a].name);
  const before = JSON.stringify(p.data); p.context.RainbowWorldMap.nameMaps(p.data, config); assert.equal(JSON.stringify(p.data), before);
});

test('適合你 is the experience rAthena really gives (db/re/level_penalty.yml, Exp)', () => {
  const { mapFit } = page().context.RainbowWorldMap, rate = gap => mapFit({ primaryMonsters: [{ level: 100 + gap, count: 4 }] }, 100, config).rate;
  for (const [gap, want] of [[30, 40], [16, 40], [15, 115], [10, 140], [3, 105], [2, 100], [0, 100], [-5, 100], [-6, 95], [-10, 95], [-11, 90], [-16, 85], [-21, 60], [-26, 35], [-31, 10], [-90, 10]]) assert.equal(rate(gap), want, `gap ${gap}`);
  assert.equal(JSON.stringify(mapFit({ primaryMonsters: [{ level: 110, count: 3 }, { level: 60, count: 1 }] }, 100, config)), JSON.stringify({ average: 97.5, rate: (140 * 3 + 10) / 4 }));
  assert.equal(mapFit({}, 100, config).rate, 0);
});

test('適合你 opens first, nearest first; a level with too few fits is filled up to five, never with a map that asks a higher level', () => {
  const near = (p, id) => { const mobs = p.data.worldMap.maps[id].primaryMonsters, n = mobs.reduce((s, m) => s + m.count, 0); return mobs.reduce((s, m) => s + m.level * m.count, 0) / n; };
  const p = page(), rows = p.rows();
  assert.equal(p.tab('fits').attributes['aria-selected'], 'true'); assert.ok(rows.length > 5);
  const gaps = rows.map(id => Math.abs(near(p, id) - 62)); assert.deepEqual(gaps, [...gaps].sort((a, b) => a - b));
  assert.equal(p.tab('fits').textContent, `適合你${rows.length}`);
  // level_penalty.yml written as a rule: +3..+10 gives 105..140, +11..+15 135..115, +2..-5 100, below that less.
  const exp = gap => gap > 15 ? 40 : gap > 10 ? 190 - 5 * gap : gap > 2 ? 90 + 5 * gap : gap >= -5 ? 100 : gap >= -20 ? 85 + 5 * Math.floor((gap + 20) / 5 - 0.1) : 50;
  const good = p.data.maps.map(m => m.map).filter(id => { const mobs = p.data.worldMap.maps[id].primaryMonsters ?? [], n = mobs.reduce((s, m) => s + m.count, 0); return n && mobs.reduce((s, m) => s + exp(m.level - 62) * m.count, 0) / n >= 100; });
  assert.deepEqual([...rows].sort(), good.sort());
  const top = page({ level: 185, state: m => near({ data: { worldMap: { maps: { [m.id]: m } } } }, m.id) > 170 ? 'LEVEL_TOO_LOW' : 'AVAILABLE' });
  assert.equal(top.rows().length, 5); for (const id of top.rows()) assert.ok(near(top, id) <= 170, id);
});

test('a row: 前往 goes straight to the confirm step, the name opens the page, a closed map says why', () => {
  const states = { pay_dun04: 'LEVEL_TOO_LOW', pay_dun03: 'WORLD_MAP_TELEPORT_COOLDOWN', pay_dun02: 'INSUFFICIENT_ZENY' }, p = page({ state: m => states[m.id] ?? 'AVAILABLE' });
  p.tab('caves').onclick(); p.calls.length = 0;
  const row = id => p.list.cls('world-map-destination').find(e => e.dataset.mapId === id), go = id => row(id).cls('rainbow-go')[0];
  go('pay_dun01').onclick(); row('pay_dun01').cls('rainbow-open')[0].onclick(); go('pay_dun03').onclick();
  assert.deepEqual(p.calls, [['farm', 'pay_dun01', true], ['farm', 'pay_dun01', false], ['farm', 'pay_dun03', false]]);
  assert.deepEqual(['pay_dun01', 'pay_dun02', 'pay_dun03', 'pay_dun04'].map(id => go(id).textContent), ['前往', '錢不夠', '冷卻中', '要 1 級']);
  assert.ok(row('pay_dun04').classes.has('closed')); assert.ok(!row('pay_dun01').classes.has('closed'));
  assert.equal(row('pay_dun04').cls('fits').length, 0, 'good levels, but not open yet'); assert.equal(row('pay_dun03').cls('rainbow-go')[0].attributes['aria-label'], '冷卻中 斐揚洞穴 4樓');
  assert.equal(Math.max(...p.list.cls('rainbow-mobs').map(e => e.children.length)), 3);
  p.tab('towns').onclick(); p.calls.length = 0; assert.deepEqual(p.rows(), ['izlude', 'g8l_hub']);
  go('g8l_hub').onclick(); assert.deepEqual(p.calls, [['town', 'g8l_hub']]);
  p.tab('wild').onclick(); const least = p.rows().map(id => p.data.worldMap.maps[id].levelRange?.min ?? Infinity); assert.deepEqual(least, [...least].sort((a, b) => a - b));
  assert.equal(go('gef_fild10').textContent, '在這裡');
  const all = [...p.rows(), ...(p.tab('caves').onclick(), p.rows())];
  assert.ok(p.data.maps.some(m => /^jor_/.test(m.map))); assert.ok(!all.some(id => /^jor_/.test(id)), 'maps the bridge never showed stay out');
});

test('最近去過: the last five farm maps on this device, the present one left out, damaged storage ignored', () => {
  const six = ['pay_dun01', 'pay_dun02', 'pay_dun03', 'pay_dun04', 'gef_dun01', 'gef_dun02'], p = page({}, { stored: JSON.stringify(six) }), chips = p.$('#worldMapRecent');
  assert.deepEqual(chips.children.slice(1).map(e => e.dataset.mapId), six.slice(0, 5)); assert.ok(!chips.classes.has('hidden'));
  assert.deepEqual(JSON.parse(p.store.get('rainbowBridgeRecent')), ['gef_fild10', ...six.slice(0, 5)]);
  assert.equal(chips.children[1].textContent, p.data.worldMap.maps.pay_dun01.name, 'the same name as in the list');
  p.calls.length = 0; chips.children[1].onclick(); assert.deepEqual(p.calls, [['farm', 'pay_dun01', true]]);
  for (const stored of ['{', '7', JSON.stringify(['no_such_map'])]) assert.ok(page({ current: 'g8l_hub' }, { stored }).$('#worldMapRecent').classes.has('hidden'), stored);
  assert.deepEqual(JSON.parse(page({ current: 'g8l_hub' }, { stored: '["pay_dun01"]' }).store.get('rainbowBridgeRecent')), ['pay_dun01'], 'a town is not written down');
});

test('a pin opens its region: that region only, fits first; 返回 goes back to the list that was open', () => {
  const p = page(); p.tab('caves').onclick(); const before = p.rows(); p.pin('payon').onclick({});
  assert.equal(p.$('#worldMapRegionHead').children[1].textContent, '斐揚'); assert.ok(p.pin('payon').classes.has('picked')); assert.ok(!p.pin('geffen').classes.has('picked'));
  const inside = new Set(p.pin('payon').dataset.mapIds.split(' ')), rows = p.rows(); assert.ok(rows.length > 5); for (const id of rows) assert.ok(inside.has(id), id);
  const fits = p.list.cls('world-map-destination').map(e => e.cls('fits').length); assert.deepEqual(fits, [...fits].sort((a, b) => b - a)); assert.ok(fits.includes(1) && fits.includes(0));
  assert.ok(p.$('#worldMapCategoryTabs').classes.has('hidden'));
  p.$('#worldMapRegionHead').children[0].onclick(); assert.deepEqual(p.rows(), before); assert.ok(p.$('#worldMapRegionHead').classes.has('hidden')); assert.ok(!p.pin('payon').classes.has('picked'));
});

test('one box finds maps, monsters and items, in Chinese, English or by number, and shows no code', async () => {
  const p = page(); await p.type('獸人');
  assert.deepEqual(p.list.cls('rainbow-section').map(e => e.textContent.slice(0, 2)), ['地圖', '怪物', '道具']);
  assert.deepEqual(p.$('#worldMapCategoryTabs').children.map(e => e.dataset.category), ['all', 'maps', 'mobs', 'items']);
  assert.doesNotMatch(p.list.textContent, /[a-z]+_[a-z0-9]+|MVP/);
  p.tab('mobs').onclick(); const mob = p.list.cls('rainbow-hit').find(e => e.cls('rainbow-hit').length && e.all(n => n.tagName === 'B')[0].textContent === '獸人戰士'); mob.onclick();
  const where = p.rows(); assert.ok(where.includes('gef_fild10'));
  for (const id of where) assert.ok(p.data.worldMap.maps[id].primaryMonsters.some(m => m.name === '獸人戰士') || dropIndex.items.some(i => i.drops.some(([map, m]) => map === id && dropIndex.mobs[m][0] === '獸人戰士')), id);
  p.$('#worldMapRegionHead').children[0].onclick(); assert.ok(p.list.cls('rainbow-hit').length, '返回 keeps the results');
  await p.type('斐揚洞穴'); assert.ok(p.rows().includes('pay_dun00'));
  await p.type('pay_dun04'); assert.deepEqual(p.rows(), ['pay_dun04']);
  for (const query of ['4001', 'poring card', '波利卡片']) {
    await p.type(query); const item = p.list.all(e => e.dataset.itemId === '4001')[0]; assert.ok(item, query);
    if (query === '4001') assert.ok(p.rows().length, 'the only item lists its maps at once'); else if (!p.rows().length) item.onclick();
    const card = dropIndex.items.find(i => i.id === 4001); assert.deepEqual(new Set(p.rows()), new Set(card.drops.map(d => d[0]).filter(id => p.data.worldMap.maps[id])), query);
    assert.match(p.list.textContent, /波利 5%/);
  }
  const mvp = dropIndex.items.find(i => i.mvpDrops?.some(([map]) => p.data.worldMap.maps[map])); await p.type(String(mvp.id));
  assert.match(p.list.textContent, /魔王/); assert.doesNotMatch(p.list.textContent, /MVP/);
  await p.type('沒有這種東西'); assert.equal(p.list.textContent, '找不到，換個字試試');
});

test('the item part says so while its file loads or when it fails; the rest already works', async () => {
  const p = page(); let release; p.context.fetch = () => new Promise(done => { release = done; });
  p.input.onfocus(); p.input.value = '獸人'; p.input.oninput();
  assert.ok(p.rows().length); assert.match(p.list.textContent, /正在載入掉落資料/);
  release({ ok: true, json: async () => dropIndex }); await new Promise(setImmediate); await new Promise(setImmediate);
  assert.ok(p.list.cls('rainbow-hit').some(e => e.dataset.itemId)); assert.doesNotMatch(p.list.textContent, /正在載入/);
  const broken = page(); broken.context.fetch = async () => ({ ok: false, status: 503 }); await broken.type('獸人'); await new Promise(setImmediate);
  assert.match(broken.list.textContent, /掉落資料載入失敗/); assert.ok(broken.rows().length);
});

test('× first empties the box, then gives the map back; choosing a tab does too', async () => {
  const p = page(), panel = p.$('#worldMapOverlay .world-map-destinations'), clear = p.$('#worldMapSearchClear'); assert.ok(clear.classes.has('hidden'));
  await p.type('獸人'); assert.ok(panel.classes.has('searching'));
  p.list.scrollTop = 90; p.input.onfocus(); assert.equal(p.list.scrollTop, 90, 'a redraw of the same list stays where it is'); p.tab('items').onclick(); assert.equal(p.list.scrollTop, 0);
  clear.onclick(); assert.equal(p.input.value, ''); assert.ok(p.input.focused); assert.ok(panel.classes.has('searching'));
  clear.onclick(); assert.ok(!panel.classes.has('searching')); assert.ok(clear.classes.has('hidden'));
  p.input.onfocus(); assert.ok(panel.classes.has('searching')); p.tab('wild').onclick(); assert.ok(!panel.classes.has('searching'));
});

test("a map's page: its floors in order, its monsters, what each drops (a card first), and the way back", async () => {
  const p = page(), closed = [], picked = [], maps = p.data.worldMap.maps;
  const { heading, teleportInfo, floorPicker, monsters } = p.context.rainbowMapDetail(maps.pay_dun04, { cost: 0 }, { close: () => closed.push(1), select: id => picked.push(id) });
  await new Promise(setImmediate); await new Promise(setImmediate);
  assert.equal(heading.children[1].textContent, maps.pay_dun04.name); heading.children[0].onclick(); assert.equal(closed.length, 1);
  assert.match(teleportInfo.textContent, new RegExp(`怪物 ${maps.pay_dun04.normalMonsterCount} 隻傳送免費$`));
  assert.deepEqual(floorPicker.children.map(e => e.dataset.mapId), ['pay_dun00', 'pay_dun01', 'pay_dun02', 'pay_dun03', 'pay_dun04']);
  assert.deepEqual(floorPicker.children.map(e => e.attributes['aria-pressed']), ['false', 'false', 'false', 'false', 'true']);
  floorPicker.children[1].onclick(); assert.deepEqual(picked, ['pay_dun01']);
  assert.equal(monsters.children.length, maps.pay_dun04.primaryMonsters.length);
  maps.pay_dun04.primaryMonsters.forEach((mob, at) => {
    const items = dropIndex.items.filter(i => i.drops.some(([map, id]) => map === 'pay_dun04' && id === mob.id)), holder = monsters.children[at].cls('rainbow-drops')[0];
    if (!items.length) return assert.equal(holder.textContent, '只掉錢');
    assert.equal(holder.cls('rainbow-item').length, Math.min(4, items.length)); assert.equal(holder.cls('rainbow-item')[0].classes.has('card'), items.some(i => i.card));
  });
  const paid = p.context.rainbowMapDetail(maps.prt_fild08, { cost: 1200 }, { close() {}, select() {} }); assert.match(paid.teleportInfo.textContent, /傳送費 1,200 Zeny$/);
  assert.deepEqual(paid.floorPicker.children.length, 0, 'a field has no floors');
});

test('G8L-211: once Native pushes the endless potions the search no longer finds the drops that are gone', async () => {
  const items = p => p.list.all(e => e.dataset.itemId).map(e => e.dataset.itemId);
  for (const [potion, count] of [[null, 7], [{ price: [0, 0, 0] }, 0]]) {
    const p = page(); p.context.lastState = { derived: { potion } }; let found = 0;
    for (const id of ['504', '505', '522', '526', '553', '607', '608']) { await p.type(id); found += items(p).includes(id); }
    assert.equal(found, count); await p.type('603'); assert.ok(items(p).includes('603'), 'the others stay');
  }
});
