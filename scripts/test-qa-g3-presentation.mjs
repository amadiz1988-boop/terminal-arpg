import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {parse} from 'parse5';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = name => readFileSync(new URL(name, root), 'utf8');
const app = source('app.js');
const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
// Extract declarations with the existing TypeScript parser; assertions only inspect rendered output.
function parts(names) {
  return ast.statements.flatMap(node => {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) return [node.getText(ast)];
    if (!ts.isVariableStatement(node)) return [];
    return node.declarationList.declarations.filter(d => names.includes(d.name.getText(ast)))
      .map(d => `var ${d.getText(ast)};`);
  }).join('\n');
}
class Element {
  constructor(tag = 'div') {
    this.tagName = tag; this.children = []; this.text = ''; this.dataset = {};
    this.style = {setProperty() {}};
    this.classList = {add() {}, contains: name => name === 'active'};
  }
  set textContent(value) {this.text = String(value); this.children = [];}
  get textContent() {return this.text + this.children.map(c => c.textContent).join('');}
  append(...children) {this.children.push(...children);}
  replaceChildren(...children) {this.text = ''; this.children = children;}
  addEventListener() {}
  setAttribute() {}
}
function fixture(names, bindings = {}) {
  const elements = new Map();
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  };
  const document = {createElement: tag => new Element(tag), documentElement: new Element('html'), querySelectorAll: () => []};
  const c = vm.createContext({$, document, console, URLSearchParams, Map, Set, ...bindings});
  c.window = c;
  vm.runInContext(parts(names), c);
  return {c, $, document};
}
function mapFixture({maps = {}, canonical = {}, npcs = [], readClassicAsset = async () => ({})} = {}) {
  return fixture(['mapNames', 'hasHan', 'mapDisplayName', 'renderMapInfo', 'loadMapInfo'], {
    mapInfoData: {maps}, mapInfoCache: new Map(), mapInfoRenderedId: '', mapInfoLoadingId: '', mapInfoRequestId: 0,
    openMapMonsters: new Set(), openMapDrops: new Set(), minimapLive: null,
    currentMapInfoId: () => 'unknown_map', captureClassicAccountScope: () => ({isCurrent: () => true}),
    roAssetResolver: {resolveMapAsset: id => ({name: id}), resolveMapDisplayName: id => canonical[id], resolveNpcAssetsForMap: () => npcs},
    readClassicAsset,
  });
}
const entry = (classId, rank = 1) => ({classId, rank, name: `角色${rank}`, baseLevel: 20, jobLevel: 10});

// Independent expectations: Native mmo.hpp e_job, pc.cpp job_name; existing zh-TW job names.
test('Q15 canonical job IDs render correct names and unique ranking choices', () => {
  const f = fixture(['jobNames', 'rankingJobIds', 'setupRankings', 'renderRanking'], {
    rankingState: {entries: [], generatedAt: 0}, rankingCard: () => new Element(),
    requestAnimationFrame() {}, formatLogTime: () => '',
  });
  f.c.setupRankings();
  const choices = f.$('#rankingJob').children.map(option => [option.value, option.textContent]);
  assert.deepEqual(choices, [
    ['0', '初心者'], ['1', '劍士'], ['2', '魔法師'], ['3', '弓箭手'], ['4', '服事'],
    ['5', '商人'], ['6', '盜賊'], ['21', '十字軍'], ['23', '超級初心者'],
    ['24', '神槍手'], ['25', '忍者'], ['4046', '跆拳'],
  ]);
  assert.equal(new Set(choices.map(([, label]) => label)).size, choices.length);
  // Render every row in the shared table, including IDs not offered by the ranking menu.
  const all = [[0, '初心者'], [1, '劍士'], [2, '魔法師'], [3, '弓箭手'], [4, '服事'],
    [5, '商人'], [6, '盜賊'], [12, '刺客'], [14, '十字軍'], [21, '十字軍'],
    [23, '超級初心者'], [24, '神槍手'], [25, '忍者'], [4046, '跆拳']];
  f.c.rankingState.entries = [...Array.from({length: 10}, (_, i) => entry(0, i + 1)), ...all.map(([id], i) => entry(id, i + 11))];
  f.c.renderRanking();
  assert.deepEqual(f.$('#rankingRows').children.map(row => row.children[2].textContent), all.map(([, name]) => name));
});

test('Q14 map information uses existing Chinese names on empty, detail, NPC and loading paths', async () => {
  for (const [id, options, detail, expected] of [
    ['g8l_hub', {}, undefined, '伊格德拉希爾(世界樹)'],
    ['unknown_map', {}, undefined, '未命名地圖'],
    ['unknown_map', {maps: {unknown_map: {name: 'Unknown Field'}}}, undefined, '未命名地圖'],
    ['unknown_map', {canonical: {unknown_map: '夢幻原野'}}, undefined, '夢幻原野'],
    ['unknown_map', {}, {name: 'Unknown Field', monsters: [], totalMonsters: 0}, '未命名地圖'],
    ['unknown_map', {}, {name: '既有中文地圖', monsters: [], totalMonsters: 0}, '既有中文地圖'],
  ]) {
    const f = mapFixture(options);
    f.c.renderMapInfo(id, detail);
    assert.equal(f.$('#mapInfoTitle').textContent, expected);
    assert.doesNotMatch(f.$('#mapInfoSource').textContent, /g8l_hub|unknown_map|Unknown Field/);
    if (!detail) assert.match(f.$('#mapInfoSource').textContent, new RegExp(expected));
  }
  const npc = mapFixture({npcs: [{name: '服務人員', map: 'g8l_hub', position: {x: 19, y: 16}}]});
  npc.c.renderMapInfo('g8l_hub', {monsters: [], totalMonsters: 0});
  assert.match(npc.$('#mapMonsterList').textContent, /伊格德拉希爾\(世界樹\) \(19, 16\)/);
  assert.doesNotMatch(npc.$('#mapMonsterList').textContent, /g8l_hub/);
  let resolveDetail;
  const calls = [];
  const loading = mapFixture({maps: {unknown_map: {name: 'Unknown Field', detail: '/ro/data/map-info/unknown_map.json'}},
    readClassicAsset: (url, options) => {calls.push([url, options]); return new Promise(resolve => {resolveDetail = resolve;});}});
  const pending = loading.c.loadMapInfo('unknown_map');
  assert.equal(loading.$('#mapInfoTitle').textContent, '未命名地圖');
  assert.equal(loading.$('#mapInfoSource').textContent, '正在讀取 未命名地圖 地圖資料');
  assert.equal(calls[0][0], '/ro/data/map-info/unknown_map.json', 'machine key remains in the asset URL');
  resolveDetail({name: 'Unknown Field', monsters: [], totalMonsters: 0});
  await pending;
  assert.equal(loading.$('#mapInfoTitle').textContent, '未命名地圖');
});
