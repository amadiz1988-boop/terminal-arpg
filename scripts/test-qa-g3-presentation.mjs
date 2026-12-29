import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {parse} from 'parse5';
import {spawnSync} from 'node:child_process';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import {PLAYER_PAGE_FILES} from './lib/player-page-source.mjs';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = name => readFileSync(new URL(name, root), 'utf8');
const app = PLAYER_PAGE_FILES.map(source).join('\n'); // the player page, file by file (G8L-211 T0 list)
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
async function mapFixture({maps = {}, canonical = {}, npcs = [], readClassicAsset = async () => ({})} = {}) {
  const f = fixture(['mapNames', 'hasHan', 'mapDisplayName', 'renderMapInfo', 'loadMapInfo'], {
    mapInfoData: {maps}, mapInfoCache: new Map(), mapInfoRenderedId: '', mapInfoLoadingId: '', mapInfoRequestId: 0,
    openMapMonsters: new Set(), openMapDrops: new Set(), minimapLive: null,
    currentMapInfoId: () => 'unknown_map', captureClassicAccountScope: () => ({isCurrent: () => true}),
    CommandTracking: {boundedAsset: action => action(new AbortController().signal)},
    fetch: async () => ({ok: true, json: async () => ({version: 'fixture', indexes: {
      maps: Object.entries(canonical).map(([mapId, canonicalZhHant]) => ({mapId, canonicalZhHant})),
      npcs: npcs.map((npc, i) => ({...npc, npcId: i + 1, canonicalZhHant: npc.name})),
    }})}),
    readClassicAsset,
  });
  vm.runInContext(source('ro-asset-resolver.js'), f.c);
  await f.c.roAssetResolver.load();
  return f;
}
function textOf(node) {return node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(textOf).join('');}
function findNode(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {const found = findNode(child, predicate); if (found) return found;}
  return null;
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
    ['5', '商人'], ['6', '盜賊'], ['7', '騎士'], ['8', '祭司'], ['9', '巫師'], ['10', '鐵匠'],
    ['11', '獵人'], ['12', '刺客'], ['14', '十字軍'], ['15', '武道家'], ['16', '賢者'], ['17', '流氓'],
    ['18', '鍊金術師'], ['19', '吟遊詩人'], ['20', '舞孃'], ['23', '超級初心者'],
    ['24', '神槍手'], ['25', '忍者'],
    // #468, #694, #701: advanced, second and third classes joined the shared job table.
    ['4001', '進階初學者'], ['4002', '進階劍士'], ['4003', '進階魔法師'], ['4004', '進階弓箭手'], ['4005', '進階服事'], ['4006', '進階商人'],
    ['4007', '進階盜賊'], ['4008', '騎士領主'], ['4009', '神官'], ['4010', '超魔導師'], ['4011', '神工匠'], ['4012', '神射手'],
    ['4013', '十字刺客'], ['4015', '聖殿十字軍'], ['4016', '武術宗師'], ['4017', '智者'], ['4018', '神行太保'], ['4019', '創造者'],
    ['4020', '搞笑藝人'], ['4021', '冷豔舞姬'], ['4046', '跆拳'], ['4047', '拳聖'], ['4049', '悟靈士'], ['4054', '盧恩騎士'],
    ['4055', '咒術士'], ['4056', '遊俠'], ['4057', '大主教'], ['4058', '機械工匠'], ['4059', '十字斬首者'], ['4060', '盧恩騎士'],
    ['4061', '咒術士'], ['4062', '遊俠'], ['4063', '大主教'], ['4064', '機械工匠'], ['4065', '十字斬首者'], ['4066', '皇家禁衛隊'],
    ['4067', '妖術師'], ['4068', '宮廷樂師'], ['4069', '浪姬舞者'], ['4070', '修羅'], ['4071', '基因學者'], ['4072', '魅影追蹤者'],
    ['4073', '皇家禁衛隊'], ['4074', '妖術師'], ['4075', '宮廷樂師'], ['4076', '浪姬舞者'], ['4077', '修羅'], ['4078', '基因學者'],
    ['4079', '魅影追蹤者'],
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
    const f = await mapFixture(options);
    f.c.renderMapInfo(id, detail);
    assert.equal(f.$('#mapInfoTitle').textContent, expected);
    assert.doesNotMatch(f.$('#mapInfoSource').textContent, /g8l_hub|unknown_map|Unknown Field/);
    if (!detail) assert.equal(f.$('#mapInfoSource').textContent, `目前地圖 ${expected} 尚無已查核的固定怪物資料`);
  }
  const npc = await mapFixture({npcs: [{name: '服務人員', map: 'g8l_hub', position: {x: 19, y: 16}}]});
  npc.c.renderMapInfo('g8l_hub', {monsters: [], totalMonsters: 0});
  assert.match(npc.$('#mapMonsterList').textContent, /伊格德拉希爾\(世界樹\) \(19, 16\)/);
  assert.doesNotMatch(npc.$('#mapMonsterList').textContent, /g8l_hub/);
  let resolveDetail;
  const calls = [];
  const loading = await mapFixture({maps: {unknown_map: {name: 'Unknown Field', detail: '/ro/data/map-info/unknown_map.json'}},
    readClassicAsset: (url, options) => {calls.push([url, options]); return new Promise(resolve => {resolveDetail = resolve;});}});
  const pending = loading.c.loadMapInfo('unknown_map');
  assert.equal(loading.$('#mapInfoTitle').textContent, '未命名地圖');
  assert.equal(loading.$('#mapInfoSource').textContent, '正在讀取 未命名地圖 地圖資料');
  assert.equal(calls[0][0], '/ro/data/map-info/unknown_map.json', 'machine key remains in the asset URL');
  assert.equal(calls[0][1].cache, 'no-cache', 'a changed map detail is seen on the next read; an unchanged one answers 304');
  resolveDetail({name: 'Unknown Field', monsters: [], totalMonsters: 0});
  await pending;
  assert.equal(loading.$('#mapInfoTitle').textContent, '未命名地圖');
});

test('Q13 damage settings render player language on success and fallback without altering resource requests', async () => {
  const urls = ['/digits.png', '/critical.png', '/background.png', '/ray.png'];
  for (const fails of [false, true]) {
    const calls = [];
    const f = fixture(['loadOfficialDamageAssets'], {
      officialDamageSources: {digits: [urls[0]], criticalDigits: [urls[1]], criticalBackground: urls[2], rays: [urls[3]]},
      officialDamageAssetsReady: false, decorateOfficialDamage() {}, layoutDamageFloatPreview() {}, requestAnimationFrame() {},
      preloadImage: async url => {calls.push(url); if (fails) throw Error('unavailable');},
    });
    await f.c.loadOfficialDamageAssets();
    assert.equal(f.$('#damageAssetStatus').textContent, fails ? '傷害特效暫時無法顯示，目前使用基本數字' : '傷害數字與暴擊特效已啟用');
    assert.deepEqual(calls, urls);
    assert.equal(f.c.officialDamageAssetsReady, !fails);
  }
  const html = parse(source('index.html'));
  const status = findNode(html, node => node.attrs?.some(attr => attr.name === 'id' && attr.value === 'damageAssetStatus'));
  assert.ok(status);
  const copy = textOf(status.parentNode).replace(/\s+/g, ' ').trim();
  assert.doesNotMatch(copy, /숫자|msg\.spr|\.spr|EF_HIT2|Sprite|字型|逐字元|素材|LOG/iu);
  assert.match(copy, /拖曳/);
  assert.match(copy, /暴擊/);
});

test('Q06 ranking remainder reflects actual entries and uses the existing Taiwan clock', () => {
  for (const count of [0, 1, 8, 10, 11, 12]) {
    const f = fixture(['jobNames', 'renderRanking'], {
      rankingState: {entries: Array.from({length: count}, (_, i) => entry(21, i + 1)), generatedAt: Date.parse('2026-10-28T16:02:03Z')},
      // Character sprite painting is outside this count/time behavior; keep its card text visible.
      rankingCard: value => {const card = new Element(); card.textContent = value.name; return card;},
    });
    vm.runInContext(source('native-log-presentation.js'), f.c);
    f.c.formatLogTime = f.c.GhostIslandNativeLog.createPresentation({state: {}}).formatLogTime;
    f.c.renderRanking();
    assert.equal(f.$('#rankingPodium').children.length, count ? Math.min(count, 10) : 1);
    assert.equal(f.$('#rankingRows').children.length, count > 10 ? count - 10 : 1);
    if (count <= 10) assert.equal(f.$('#rankingRows').textContent, count ? `共 ${count} 名，皆已顯示於前十名展示區` : '目前沒有上榜角色');
    else assert.equal(f.$('#rankingRows').children[0].children[0].textContent, '11');
    assert.equal(f.$('#rankingUpdated').textContent, '榜單更新（台灣時間）00:02:03');
    assert.match(f.$('#rankingStatus').textContent, new RegExp(`^共 ${count} 名`));
    f.c.rankingState.generatedAt = '2026-10-28T15:59:59Z';
    f.c.renderRanking();
    assert.equal(f.$('#rankingUpdated').textContent, '榜單更新（台灣時間）23:59:59');
  }
});

test('mutations: all G3 presentation regressions are killed by behavior assertions', {timeout: 120_000}, () => {
  const mutants = [
    ['job-id', 'player-tables.js', "21: '十字軍'", "21: '跆拳'"],
    ['empty-map', 'player-map-info.js', '${displayName} 尚無', '${mapId} 尚無'],
    ['canonical-map', 'player-combat-log.js', 'window.roAssetResolver?.resolveMapAsset?.(id)?.name', 'window.roAssetResolver?.resolveMapDisplayName?.(id)'],
    ['map-title', 'player-map-info.js', "hasHan(map?.name) ? map.name : '未命名地圖'", "map?.name ?? mapId"],
    ['npc-map', 'player-map-info.js', "${mapDisplayName(npc.map, '未命名地圖')}", '${npc.map}'],
    ['loading-map', 'player-map-info.js', "`正在讀取 ${mapDisplayName(targetMap, '未命名地圖')} 地圖資料`", '`正在讀取 ${targetMap} 地圖資料`'],
    ['damage-success', 'app.js', '傷害數字與暴擊特效已啟用', '숫자.spr／msg.spr／EF_HIT2 已啟用'],
    ['damage-fallback', 'app.js', '傷害特效暫時無法顯示，目前使用基本數字', '原廠傷害素材尚未匯入，目前保留相容顯示'],
    ['damage-help', 'index.html', '暴擊時會顯示底圖與白色放射特效。', '暴擊使用 EF_HIT2 Sprite。'],
    ['ranking-count', 'player-ranking.js', '`共 ${rankingState.entries.length} 名，皆已顯示於前十名展示區`', "'第11名後目前沒有角色'"],
    ['ranking-time', 'player-ranking.js', 'formatLogTime(updatedAt.toISOString())', "updatedAt.toLocaleTimeString('en-US', {timeZone: 'UTC'})"],
  ];
  const marker = "const source = name => readFileSync(new URL(name, root), 'utf8');";
  const testUrl = import.meta.url;
  const childEnv = {...process.env};
  delete childEnv.NODE_TEST_CONTEXT;
  for (const [name, file, from, to] of mutants) {
    ensureFreeMemory(4 * 1024 ** 3, {label: `QA G3 ${name}`, timeoutMs: 0});
    assert.equal(source(file).split(from).length, 2, `${name}: unique mutation anchor`);
    const replacement = `const source = name => {const value = readFileSync(new URL(name, root), 'utf8'); return name === ${JSON.stringify(file)} ? value.replace(${JSON.stringify(from)}, ${JSON.stringify(to)}) : value;};`;
    const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url, context, nextLoad) {const loaded = nextLoad(url, context); if (url !== ${JSON.stringify(testUrl)}) return loaded; return {...loaded, source: String(loaded.source).replace(${JSON.stringify(marker)}, ${JSON.stringify(replacement)})};}});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-name-pattern=^Q', '--test-timeout=30000', fileURLToPath(testUrl)],
      {encoding: 'utf8', env: childEnv, timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true});
    const output = child.stdout + child.stderr;
    assert.equal(child.error, undefined, `${name}: child timeout/error is not a kill`);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError/, `${name}: invalid fixture is not a kill`);
    assert.ok(child.status !== 0 && /AssertionError/.test(output), `${name}: survived or failed outside assertions\n${output}`);
    console.log(`KILLED ${name}`);
  }
  console.log(`mutations=${mutants.length} killed=${mutants.length} survived=0`);
});
