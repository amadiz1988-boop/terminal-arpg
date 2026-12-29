// Ranking cards draw Native look (costume view ids) through the shared A0 paperdoll; showcase layers only as body fallback.
// Expectations come from Native pc_set_costume_view semantics (char.head_* already hold the costume view) and the select-page look shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {mountAppearancePaperdoll} from '../ops/ro-stack/dashboard/appearance-paperdoll.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const functions = (path, names) => {
  const text = path === 'ops/ro-stack/dashboard/app.js' ? playerPageSource() : read(path), ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const factory = path === 'ops/ro-stack/player-stats-read.mjs' ? ast.statements.find(ts.isFunctionDeclaration).body : ast; // bodies live inside the factory
  const found = factory.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text));
  assert.equal(found.length, names.length, `missing function in ${path}: ${names}`);
  return found.map(n => n.getText(ast)).join('\n');
};
const plain = value => JSON.parse(JSON.stringify(value));

// ---- backend: queryClassRanking carries Native look -------------------------------------------------------------
// char row: char_id,name,class,base_level,job_level,sex,hair,hair_color,clothes_color,body,weapon,shield,head_top,head_mid,head_bottom,robe
const sameJobTable = path => /const rankingSameJob = Object\.freeze\(\{[^}]*\}\);/.exec(read(path))[0];
function rankingBackend(row, classId = 4059) {
  const queries = [];
  const ctx = vm.createContext({Number, Map, Date, rankingCache: new Map(), rankingCacheDurationMs: 60000, rankingClassIds: new Set([7, 4059, 4060, 4065, 4079, 4072]),
    HttpError: class extends Error {}, queryEquipmentForCharacters: async () => new Map(), sql: async q => {queries.push(q); return row.join('\t');}});
  vm.runInContext(sameJobTable('ops/ro-stack/player-stats-read.mjs') + '\n' + functions('ops/ro-stack/dashboard.mjs', ['charLookFromColumns']) + '\n' +
    functions('ops/ro-stack/player-stats-read.mjs', ['queryClassRanking']) + '\nglobalThis.run = queryClassRanking;', ctx);
  return {run: (id = classId) => ctx.run(id), queries};
}
const costumeRow = ['150040', 'Fix', '4059', '99', '50', 'M', '23', '8', '2', '0', '1201', '0', '1016', '1198', '1028', '154'];
test('RC-01 ranking appearance.look is the Native head_*/robe view ids (costume view, not equipment)', async () => {
  const {run} = rankingBackend(costumeRow);
  const [entry] = (await run()).entries;
  assert.deepEqual(plain(entry.appearance.look), {job: 4059, hair: 23, weapon: 1201, shield: 0, headBottom: 1028, headTop: 1016, headMid: 1198,
    hairColor: 8, clothesColor: 2, robe: 154, sex: 1, body: 0});
});
test('RC-02 ranking query selects the same char columns as character select, F maps to sex 0, body2 range maps to 1', async () => {
  const {run, queries} = rankingBackend(['1', 'N', '4059', '1', '1', 'F', '1', '0', '0', '4340', '0', '0', '0', '0', '0', '0']);
  const [entry] = (await run()).entries;
  for (const column of ['c.weapon', 'c.shield', 'c.head_top', 'c.head_mid', 'c.head_bottom', 'c.robe']) assert.ok(queries[0].includes(column), column);
  assert.equal(entry.appearance.look.sex, 0);
  assert.equal(entry.appearance.look.body, 1);
  assert.equal(entry.appearance.sex, 'F');
});

for (const [body, expected] of [[4331, 0], [4332, 1], [4349, 1], [4350, 0], [0, 0]])
  test(`RC-02b body column ${body} -> look.body ${expected} (same range as character select)`, async () => {
    const {run} = rankingBackend(['1', 'N', '4059', '1', '1', 'M', '1', '0', '0', String(body), '0', '0', '0', '0', '0', '0']);
    assert.equal((await run()).entries[0].appearance.look.body, expected);
  });

// ---- third classes have two ids and one name: one choice, everyone in it --------------------------------------------
for (const [asked, both] of [[4059, [4059, 4065]], [4065, [4059, 4065]], [4072, [4072, 4079]], [4079, [4072, 4079]], [7, [7]]])
  test(`RC-02c ranking of ${asked} reads class ids ${both}; order and size stay`, async () => {
    const {run, queries} = rankingBackend(costumeRow, asked);
    await run();
    assert.deepEqual(/WHERE c\.class IN \(([\d,]+)\)/.exec(queries[0])[1].split(',').map(Number), both);
    assert.match(queries[0], /ORDER BY c\.base_level DESC,c\.job_level DESC,c\.base_exp DESC,c\.job_exp DESC,c\.char_id ASC\s+LIMIT 100;/);
  });
test('RC-02d both ids share one cached list: the second one costs no query', async () => {
  const {run, queries} = rankingBackend(costumeRow);
  assert.equal(await run(4059), await run(4065));
  assert.equal(queries.length, 1);
});
test('RC-02e page and server pair the same ids, and the page opens on the choice of a character that holds the second id', () => {
  assert.equal(sameJobTable('ops/ro-stack/player-stats-read.mjs'), sameJobTable('ops/ro-stack/dashboard/player-showcase.js'));
  const pick = /if \(rankingJobIds\.includes\(currentClassId\)\)\s+\$\('#rankingJob'\)\.value = [^;]+;/.exec(read('ops/ro-stack/dashboard/app.js'))[0];
  for (const [classId, value] of [[4079, '4072'], [4072, '4072'], [7, '7']]) {
    const select = {}, ctx = vm.createContext({$: () => select, currentClassId: classId, rankingJobIds: [7, 4072, 4079]});
    vm.runInContext(sameJobTable('ops/ro-stack/dashboard/player-showcase.js') + pick, ctx);
    assert.equal(select.value, value);
  }
});

// ---- frontend: card uses the shared paperdoll, falls back to showcase layers --------------------------------------
function frontend({enabled = true, mount, finalStatus = 'ready', look = {job: 4059, headTop: 1016}} = {}) {
  const layers = ['body', 'weapon-back'].map(name => ({name, style: {display: 'none'}}));
  const viewport = {name: 'viewport'}, canvas = {attrs: {}, setAttribute(k, v) {this.attrs[k] = v;}};
  const card = {dataset: {direction: '2'}, isConnected: true, classList: {toggle() {}},
    querySelector: sel => sel === '.ranking-character-viewport' ? viewport : sel === '.ranking-appearance-canvas' ? canvas : ({name: sel}),
    querySelectorAll: () => layers};
  const calls = {mount: [], update: [], destroy: 0, legacyPaint: [], legacyAsset: 0};
  const paperdoll = {status: 'loading', update: async next => {calls.update.push(plain(next)); await Promise.resolve(); paperdoll.status = finalStatus;}, destroy: () => {calls.destroy++;}};
  const window = {RoAppearanceEnabled: enabled, RoAppearanceReady: Promise.resolve(), RoAppearanceLookApi: {api: 1},
    RoAppearanceModule: {mountAppearancePaperdoll: options => {calls.mount.push(options); return mount === null ? null : paperdoll;}}};
  const ctx = vm.createContext({window, performance, Promise,
    rankingLayerAsset: () => {calls.legacyAsset++; return {body: {src: 'b'}};},
    paintRankingLayer: (element, asset) => {calls.legacyPaint.push(element?.name); return Boolean(asset?.src);}});
  vm.runInContext(functions('ops/ro-stack/dashboard/app.js', ['useRankingLegacyLayers', 'attachRankingPaperdoll', 'paintRankingCharacter']) +
    '\nglobalThis.api = {attachRankingPaperdoll, paintRankingCharacter};', ctx);
  const entry = {rank: 1, name: 'x', classId: 4059, appearance: look ? {sex: 'M', look} : {sex: 'M'}, equipment: []};
  return {ctx, card, entry, calls, viewport, layers, canvas};
}
const flush = async () => {for (let i = 0; i < 4; i++) await Promise.resolve();};

test('RC-03 costume look reaches the shared paperdoll untouched, with card direction and action; showcase layers are not used', async () => {
  const look = {job: 4059, hair: 23, weapon: 0, shield: 0, headBottom: 0, headTop: 1016, headMid: 0, hairColor: 0, clothesColor: 0, robe: 154, sex: 1, body: 0};
  const f = frontend({look});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.mount.length, 1);
  assert.equal(f.calls.mount[0].stage, f.viewport);
  assert.deepEqual(f.calls.mount[0].lookApi, {api: 1});
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'walk', 0);
  assert.deepEqual(f.calls.update.at(-1), {look, action: 'walk', dir: 2});
  assert.equal(f.calls.legacyAsset, 0);
  assert.deepEqual(f.calls.legacyPaint, []);
});
test('RC-04 ordinary headgear look takes the same path', async () => {
  const f = frontend({look: {job: 4059, headTop: 18730}});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.update.at(-1).look.headTop, 18730);
});
test('RC-05 A0 has no body for the job: final status unavailable falls back to showcase body layers and releases the paperdoll', async () => {
  const f = frontend({finalStatus: 'unavailable'});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.destroy, 1);
  assert.equal(f.card.dataset.rankingMode, 'legacy');
  assert.ok(f.calls.legacyAsset >= 1);
  assert.ok(f.calls.legacyPaint.includes('.ranking-body-layer'));
  assert.deepEqual(f.layers.map(l => l.style.display), ['', '']);
  assert.equal(f.canvas.attrs.hidden, '');
  assert.equal(f.card.rankingPaperdoll, null);
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'walk', 5);
  assert.equal(f.calls.destroy, 1, 'legacy cards never touch the released paperdoll again');
});
test('RC-05c two in-flight updates fall back once', async () => {
  const f = frontend({finalStatus: 'unavailable'});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await Promise.resolve(); await Promise.resolve();
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'walk', 0);
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'stand', 0);
  await flush(); await flush();
  assert.equal(f.calls.destroy, 1);
  assert.equal(f.calls.legacyAsset, 1, 'one fallback repaint, not one per resolved update');
});
test('RC-05b a paperdoll whose final status is ready (it reports unavailable only while assets stream in) is kept', async () => {
  const f = frontend({finalStatus: 'ready'});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.destroy, 0);
  assert.equal(f.card.dataset.rankingMode, 'appearance');
  assert.deepEqual(f.calls.legacyPaint, []);
});
for (const [name, options] of [['mount refused', {mount: null}], ['A0 not deployed', {enabled: false}], ['entry without look', {look: null}]])
  test(`RC-06 ${name}: legacy showcase painting, no paperdoll`, async () => {
    const f = frontend(options);
    f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
    f.ctx.api.paintRankingCharacter(f.card, f.entry, 'stand', 0);
    assert.deepEqual(f.calls.update, []);
    assert.ok(f.calls.legacyAsset >= 1);
    assert.ok(f.calls.legacyPaint.includes('.ranking-body-layer'));
  });
test('RC-11 an already drawn card never falls back when a later reload (visibility/resize) passes through unavailable', async () => {
  const f = frontend({finalStatus: 'ready'});
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.card.dataset.rankingMode, 'appearance');
  const paperdoll = f.card.rankingPaperdoll;
  paperdoll.update = async () => {paperdoll.status = 'unavailable';};
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'walk', 0); await flush();
  assert.equal(f.calls.destroy, 0);
  assert.equal(f.card.dataset.rankingMode, 'appearance');
  assert.deepEqual(f.calls.legacyPaint, []);
});
test('RC-12 ranking mounts the shared paperdoll with the feet shadow on', async () => {
  const f = frontend();
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.mount[0].shadow, true);
});

test('RC-13 rankingCard paints once before the paperdoll is mounted; that must not consume the first-load fallback check', async () => {
  const f = frontend({finalStatus: 'unavailable'});
  f.card.dataset.rankingMode = 'appearance';
  f.ctx.api.paintRankingCharacter(f.card, f.entry, 'stand', 0);   // rankingCard does this right after attach, before mount resolves
  f.card.dataset.rankingMode = undefined; delete f.card.dataset.rankingMode;
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.destroy, 1, 'A0 has no body: still falls back');
  assert.equal(f.card.dataset.rankingMode, 'legacy');
});
test('RC-07 card detached before A0 is ready never mounts', async () => {
  const f = frontend();
  f.card.isConnected = false;
  f.ctx.api.attachRankingPaperdoll(f.card, f.entry); await flush();
  assert.equal(f.calls.mount.length, 0);
});
test('RC-08 renderRanking releases the previous cards paperdolls', () => {
  assert.match(functions('ops/ro-stack/dashboard/app.js', ['renderRanking']), /\.rankingPaperdoll\?\.destroy\(\)/);
});

test('RC-10 rankingCard wires the paperdoll attach for each card', () => {
  const calls = [];
  const el = () => ({className: '', dataset: {}, style: {}, children: [], append(...c) {this.children.push(...c);}, setAttribute() {}});
  const ctx = vm.createContext({document: {createElement: el}, petsEnabled: false, window: {}, showcaseDirectionLabels: ['正面'], jobNames: {},
    setupRankingCardRotation: () => calls.push('rotation'), attachRankingPaperdoll: (card, entry) => calls.push(['attach', entry.name]),
    paintRankingCharacter: () => calls.push('paint')});
  vm.runInContext(functions('ops/ro-stack/dashboard/app.js', ['rankingCard']) + '\nglobalThis.rankingCard = rankingCard;', ctx);
  ctx.rankingCard({rank: 1, name: 'n1', classId: 4059, baseLevel: 1, jobLevel: 1, appearance: {look: {}}});
  assert.deepEqual(calls, ['rotation', ['attach', 'n1'], 'paint']);
});

// ---- shared mount accepts a per-card stage -----------------------------------------------------------------------
test('RC-09 mountAppearancePaperdoll mounts on an explicit stage element, keeps canvas ids unique', () => {
  const node = () => ({style: {}, children: [], dataset: {}, classList: {remove() {}, add() {}}, querySelectorAll: () => [], querySelector() {return null;},
    append(c) {this.children.push(c);}, getClientRects: () => [], closest: () => null, setAttribute() {}, parentElement: null});
  const document = {baseURI: 'https://x.invalid/', hidden: false, addEventListener() {}, removeEventListener() {}, querySelector() {throw new Error('global lookup');},
    querySelectorAll: () => [{href: 'https://x.invalid/ro/client/appearance/root.0123456789abcdef.json'}],
    createElement: () => ({...node(), getContext: () => ({clearRect() {}})})};
  class Observer {observe() {} disconnect() {}}
  const window = {IntersectionObserver: Observer, MutationObserver: Observer, ResizeObserver: Observer, performance, RoPaperdollFit: {}};
  const stage = node();
  const handle = mountAppearancePaperdoll({lookApi: {}, document, window, stage, canvasSelector: '.ranking-appearance-canvas'});
  assert.ok(handle);
  assert.equal(stage.children[0].className, 'ranking-appearance-canvas');
  assert.equal(stage.children[0].id, undefined);
  handle.destroy();
});
