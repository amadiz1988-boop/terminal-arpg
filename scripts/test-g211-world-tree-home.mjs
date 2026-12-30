#!/usr/bin/env node
// World Tree home (user, 12/24): the character on a service card is the one inside. Real modules, a fake localStorage shared by "tabs".
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test, beforeEach} from 'node:test';

const D = '../ops/ro-stack/dashboard/', read = file => readFileSync(new URL(D + file, import.meta.url), 'utf8');
const fakeStorage = () => { const map = new Map(); return {map, getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: k => map.delete(k)}; };
const broken = {getItem() { throw Error('SecurityError'); }, setItem() { throw Error('SecurityError'); }};
const full = store => ({getItem: store.getItem, setItem() { throw Error('QuotaExceededError'); }});
const use = storage => Object.defineProperty(globalThis, 'localStorage', {value: storage, configurable: true, writable: true});
globalThis.document = {hidden: false, querySelector: () => null, addEventListener() {}, createElement: () => ({style: {}, classList: {add() {}}, append() {}, setAttribute() {}, addEventListener() {}})};
globalThis.window = globalThis; Object.defineProperty(globalThis, 'sessionStorage', {value: fakeStorage(), configurable: true});
globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
use(fakeStorage());
const cell = await import(D + 'service-rotation.mjs'), tabB = await import(D + 'service-rotation.mjs?tab=b');
const kafra = await import(D + 'kafra-themes.mjs'), {valkyrieDuty, VALKYRIE_FILMS} = await import(D + 'valkyrie-film.mjs');
const {thumbOf, SERVICE_THUMBS} = await import(D + 'service-thumbs.mjs');
const manifest = JSON.parse(read('kafra-themes-manifest.json'));
const KEY = kafra.KAFRA_ROTATION_STORAGE_KEY;
// Entering storage exactly as kafra-surface.mjs does.
const enterKafra = (m = manifest) => { const theme = kafra.resolveKafraTheme(m, null), pick = kafra.takeKafraFilm(m, theme, kafra.readKafraRotation()); kafra.saveKafraRotation(pick.rotation); return pick; };
beforeEach(() => use(fakeStorage()));

const services = {
  job_change: {peek: () => valkyrieDuty.peek().id, enter: () => valkyrieDuty.take().id, size: VALKYRIE_FILMS.length},
  gacha: {peek: () => cell.gachaDuty.peek().id, enter: () => cell.gachaDuty.take().id, size: 6},
  kafra: {peek: () => kafra.peekKafra(manifest).id, enter: () => enterKafra().film.id, size: manifest.themes[0].films.length},
};
for (const [name, service] of Object.entries(services)) {
  for (const [label, storage] of [['stored', fakeStorage], ['storage refused', () => broken], ['storage full', () => full(fakeStorage())]])
    test(`${name}: 300 visits, outside = inside, never twice in a row, everyone gets a turn (${label})`, () => {
      use(storage()); const seen = new Set(); let last = null;
      for (let i = 0; i < 300; i++) {
        const outside = service.peek(); assert.equal(service.peek(), outside, 'looking twice changes nothing');
        const inside = service.enter(); assert.equal(inside, outside); assert.notEqual(inside, last); seen.add(last = inside);
      }
      assert.equal(seen.size, service.size);
    });
  test(`${name}: entered without ever seeing the home, still no repeat`, () => {
    let last = null; for (let i = 0; i < 60; i++) { const id = service.enter(); assert.notEqual(id, last); last = id; }
  });
}
test('two tabs share one cell: after tab B enters, tab A repaints to the new character and enters that one', () => {
  for (let i = 0; i < 50; i++) {
    const shown = cell.gachaDuty.peek().id; assert.equal(tabB.gachaDuty.take().id, shown);
    const repainted = cell.gachaDuty.peek().id; assert.notEqual(repainted, shown); assert.equal(cell.gachaDuty.take().id, repainted);
  }
});
test('a retired or unknown character in the cell is drawn again and both sides agree', () => {
  localStorage.setItem('valkyrie-film-next', 'v99'); const id = valkyrieDuty.peek().id; assert.ok(VALKYRIE_FILMS.some(f => f.id === id)); assert.equal(valkyrieDuty.take().id, id);
  localStorage.setItem(KEY, JSON.stringify({theme: manifest.themes[0].id, last: 3, nextId: 'gone'})); assert.equal(kafra.peekKafra(manifest).id, enterKafra().film.id);
  localStorage.setItem(KEY, '{not json'); assert.equal(kafra.peekKafra(manifest).id, enterKafra().film.id);
});
test('a new storage manifest between looking and entering: same costume while it exists, another valid one when it is gone', () => {
  const shown = kafra.peekKafra(manifest).id, shuffled = structuredClone(manifest); shuffled.themes[0].films.reverse();
  assert.equal(enterKafra(shuffled).film.id, shown);
  const next = kafra.peekKafra(manifest).id, cut = structuredClone(manifest); cut.themes[0].films = cut.themes[0].films.filter(f => f.id !== next);
  const picked = enterKafra(cut).film.id; assert.notEqual(picked, next); assert.ok(cut.themes[0].films.some(f => f.id === picked));
});
test('the previous version of the page reads the same storage state (rollback)', () => {
  enterKafra(); const state = JSON.parse(localStorage.getItem(KEY)); assert.ok(Number.isInteger(state.last)); assert.equal(state.theme, manifest.themes[0].id);
  valkyrieDuty.take(); assert.match(localStorage.getItem('valkyrie-film-last'), /^v[1-5]$/);
});
test('auction: the sin of the Taipei weekday; a home left open over midnight opens the sin it showed', () => {
  const sunday = new Date('2026-12-27T15:59:00Z'), monday = new Date('2026-12-27T16:01:00Z'); // 23:59 and 00:01 in Taipei
  assert.equal(cell.auctionQuery(monday), '', 'nothing shown yet');
  assert.equal(cell.auctionDuty(sunday).id, 'sin-7'); assert.equal(cell.auctionQuery(sunday), ''); assert.equal(cell.auctionQuery(monday), '&day=7');
  assert.equal(cell.auctionDuty(monday).id, 'sin-1'); assert.equal(cell.auctionQuery(monday), '');
  assert.match(read('poc/auction-v1/app.js'), /const day = Number\(params\.get\('day'\)\) \|\| taipeiWeekday\(\);/);
});
test('gacha: the card click opens the machine of the god shown, in the game page', async () => {
  const opened = []; let click; const note = {textContent: '頭中時裝・有 3 枚'};
  const button = {querySelector: () => note, setAttribute() {}, removeAttribute() {}, addEventListener: (_t, fn) => { click = fn; }};
  const node = () => ({classList: {add() {}, remove() {}, contains: () => true}, after() {}});
  const before = {document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch, MutationObserver: globalThis.MutationObserver};
  globalThis.document = {...before.document, querySelector: s => (s === '[data-world-tree-service="gacha"]' ? button : s === '#auction' ? node() : null), querySelectorAll: () => [], createElement: node,
    body: {append: link => link.onload()}}; // service-shell loadStyle: the panel's stylesheet goes into body and is awaited
  globalThis.window = {addEventListener() {}}; globalThis.MutationObserver = class {observe() {}}; globalThis.openedGacha = opened;
  globalThis.fetch = async () => ({ok: true, json: async () => ({onHub: true})});
  // Only the panel program is a stand-in; the entry, the duty roster and the way it is mounted are the real ones.
  const hooks = registerHooks({load: (url, context, next) => /\/poc\/gacha-v1\/app\.js/.test(url)
    ? {format: 'module', shortCircuit: true, source: 'export const mountGacha = (host, options) => { openedGacha.push(options.query); return {dispose() {}}; };'} : next(url, context)});
  try {
    await import(D + 'gacha-shell.mjs');
    for (let i = 0; i < 20; i++) { const shown = cell.gachaDuty.peek(); await click(); assert.equal(opened.at(-1), 'machine=' + shown.machine); }
    assert.equal(opened.length, 20); assert.ok(!opened.includes('machine=1'), 'the retired material machine never opens');
  } finally { hooks.deregister(); Object.assign(globalThis, before); delete globalThis.openedGacha; }
  // The page picks the machine by the god's own key, so a machine taken off sale moves no other god to the wrong machine.
  const {gachaMachineIndex: at} = await import(D + 'poc/gacha-v1/gacha-client.mjs'), gods = ['refine', 'a', 'b', 'c'].map(machine => ({machine}));
  assert.deepEqual(['1', '2', '4', null, 'x', '9'].map(n => at(['refine', 'a', 'b', 'c'], gods, n)), [0, 1, 3, 0, 0, 0]);
  assert.deepEqual(['1', '2', '3', '4', null].map(n => at(['a', 'b', 'c'], gods, n)), [0, 0, 1, 2, 0], 'refine off sale: its old link opens the first, the others keep their god');
  assert.match(read('poc/gacha-v1/app.js'), /machineIndex = gachaMachineIndex\(machineKeys\(\), gods\.machines, params\.get\('machine'\)\);/);
});
test('every service poster has a small picture in the public list, at most 25 KB; private pictures are only in the private record', () => {
  const media = new Map(JSON.parse(read('service-media-manifest.json')).assets.map(row => [row.file, row]));
  const record = new Map(JSON.parse(readFileSync(new URL('../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url), 'utf8')).files.map(row => [row.path, row]));
  const posters = [...manifest.themes[0].films.map(f => f.poster), ...VALKYRIE_FILMS.map(f => f.poster)];
  for (const poster of posters) assert.ok(SERVICE_THUMBS[poster.split('/').pop()], 'no thumb for ' + poster);
  for (const poster of Object.keys(SERVICE_THUMBS)) { const row = media.get(thumbOf(poster).slice(1)); assert.ok(row && row.bytes <= 25 * 1024, poster); }
  for (let i = 1; i <= 7; i++) for (const kind of ['god-', 'sin-']) { const file = `hub/${kind}${i}.webp`; assert.ok(record.get(file)?.bytes <= 25 * 1024, file); }
  assert.ok(![...media.keys()].some(file => /god-|sin-/.test(file)));
  assert.equal(thumbOf('/x/new-poster.jpg'), '/x/new-poster.jpg', 'a poster without a small picture shows itself');
});
test('card lines come from the pushed bag only; without it the general text stays', async () => {
  const {cardLines} = await import(D + 'world-tree-home.mjs'), {parsePools} = await import(D + 'card-synthesis-contract.mjs');
  const pools = parsePools(JSON.parse(read('card-synthesis-pools.json')));
  assert.deepEqual(cardLines(undefined, {pools, gachaLabel: '頭中'}), {gacha: '頭中', card_synthesis: null});
  const bag = [{itemId: 60000, amount: 120}, {itemId: 4001, amount: 4}, {itemId: 4002, amount: 3}, {itemId: 4003, amount: 9, b: 1}, {itemId: 501, amount: 50}];
  assert.deepEqual(cardLines(bag, {pools, gachaLabel: '頭中'}), {gacha: '頭中・有\u00a0120\u00a0枚轉蛋幣', card_synthesis: '7 張卡・可合成 1 次'});
  assert.equal(cardLines([], {pools}).card_synthesis, '0 張卡・還不夠合成');
});

test('the cards in the page are the open ones of home.json; opening 附魔 adds it in its place', async () => {
  const {HOME_CARDS, cardsHtml, withCards} = await import('./world-tree-home-cards.mjs'), html = read('index.html'), ids = text => [...text.matchAll(/data-world-tree-service="(\w+)"/g)].map(m => m[1]);
  assert.equal(withCards(html), html, 'node scripts/world-tree-home-cards.mjs --write');
  assert.deepEqual(ids(cardsHtml()), ['merchant', 'kafra', 'refine', 'card_synthesis', 'job_change', 'gacha', 'wardrobe', 'auction']); assert.doesNotMatch(html, /<b>附魔<\/b>/);
  assert.match(html, /data-world-tree-service="wardrobe" hidden>/, '時裝圖鑑：伺服器對這個角色開放了才出現');
  const open = HOME_CARDS.map(card => ({...card, open: true}));
  assert.deepEqual(ids(cardsHtml(open)), ['merchant', 'kafra', 'refine', 'enchant', 'card_synthesis', 'job_change', 'gacha', 'wardrobe', 'auction']); assert.match(withCards(html, open), /<b>附魔<\/b>[\s\S]*<b>時裝圖鑑<\/b>/);
});
test('the home is one sheet of the shared glass: one blur, rims from the shared rule, no solid dark sheet', () => {
  const css = read('world-tree-portal.css');
  const html = read('index.html');
  const home = html.slice(html.indexOf('world-tree-window'), html.indexOf('<section id="equipment"'));
  assert.match(home, /^world-tree-window lg-panel"/);
  assert.equal(home.match(/lg-rim/g).length, 10); // eight cards (時裝圖鑑 waits hidden), the home key and 存進倉庫
  assert.doesNotMatch(css, /backdrop-filter/);
});
