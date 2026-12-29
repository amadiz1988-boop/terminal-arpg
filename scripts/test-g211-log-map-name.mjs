// G8L-211 R2（12/01 R36b 查證）：LOG 標題與地圖窗的地圖名照「目標」同一套（app.js mapDisplayName），玩家看不到地圖代碼；
// 剛進遊戲第一個 farm 幀未到時，掛機統計時間／擊殺等欄是「—」，不是 00:00:00／0；farm 到了照 Native 值。
// 跑真 app.js 的函式原文（TS AST 取出）、真 state-delta-view.js、真 map-info.json；不手抄。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { playerPageSource } from './lib/player-page-source.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const appSource = playerPageSource();
const ast = ts.createSourceFile('app.js', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
// 頂層宣告原文：函式整段；const 只取該宣告子句。
function declarations(names) {
  const found = new Set();
  const text = ast.statements.flatMap(node => {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) { found.add(node.name.text); return [node.getText(ast)]; }
    if (!ts.isVariableStatement(node)) return [];
    return node.declarationList.declarations.filter(d => names.includes(d.name.getText(ast))).map(d => { found.add(d.name.getText(ast)); return `var ${d.getText(ast)};`; });
  }).join('\n');
  assert.deepEqual([...found].sort(), [...names].sort(), 'app.js declarations moved');
  return text;
}
const mapInfo = JSON.parse(readFileSync(join(repo, 'public/ro/data/map-info.json'), 'utf8'));

function appContext(info) {
  const context = vm.createContext({ globalThis: null, window: {}, setTimeout, clearTimeout });
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], context, autoRequires: false});
  vm.runInContext(`${declarations(['mapNames', 'hasHan', 'mapDisplayName', 'logPositionLabel', 'duration'])}\nvar mapInfoData = null;`, context);
  context.mapInfoData = info;
  return context;
}

void test('LOG title names gef_dun01 / pay_dun04 in Chinese like 目標 (mapDisplayName); a map with no name keeps its code', () => {
  const c = appContext(mapInfo);
  assert.equal(c.mapNames.gef_dun01, undefined, 'nonvacuous: the hand table lacks gef_dun01');
  assert.equal(c.mapNames.pay_dun04, undefined, 'nonvacuous: the hand table lacks pay_dun04');
  assert.equal(c.logPositionLabel({ map: 'gef_dun01', playerX: 178, playerY: 62 }, ''), '吉芬地下密穴 2樓 (178, 62)');
  assert.equal(c.logPositionLabel({ map: 'pay_dun04', playerX: 186, playerY: 108 }, ''), '斐揚洞穴 5樓 (186, 108)');
  assert.equal(c.logPositionLabel({ map: 'pay_dun04', playerX: 1, playerY: 2 }, '地圖讀取失敗'), '斐揚洞穴 5樓 · 地圖讀取失敗');
  // 與「目標」同一套：任一圖兩邊一樣。
  for (const id of ['gef_dun01', 'pay_dun04', 'prt_fild08']) assert.equal(c.logPositionLabel({ map: id, playerX: 1, playerY: 1 }, ''), `${c.mapDisplayName(id)} (1, 1)`);
  // 查不到才退回代碼；沒位置仍是「—」。
  assert.equal(c.logPositionLabel({ map: 'zz_unknown9', playerX: 3, playerY: 4 }, ''), 'zz_unknown9 (3, 4)');
  assert.equal(c.logPositionLabel({ map: null, playerX: 0, playerY: 0 }, ''), '—');
  assert.equal(c.logPositionLabel({ map: 'gef_dun01' }, ''), '—');
  // map-info 還沒到：手寫表有的照手寫表，沒有的退回代碼（不顯示 null／undefined）。
  const early = appContext(null);
  assert.equal(early.logPositionLabel({ map: 'gef_dun01', playerX: 5, playerY: 6 }, ''), 'gef_dun01 (5, 6)');
});

void test('map window / location / route texts use mapDisplayName, not the hand table alone', () => {
  assert.doesNotMatch(appSource, /mapNames\[[\w.]+\] \?\? /, 'every map label goes through mapDisplayName');
});

void test('stats show a dash until the first farm frame; Native uptime once it arrives', () => {
  const c = appContext(mapInfo);
  assert.equal(c.duration(null, null, undefined), '—');
  assert.equal(c.duration(undefined, undefined, null), '—');
  assert.equal(c.duration(null, null, 3723000), '01:02:03');
  assert.equal(c.duration(null, null, 0), '00:00:00', 'a real zero uptime is a value, not a dash');
  const html = readFileSync(join(DASH, 'index.html'), 'utf8');
  for (const id of ['duration', 'kills', 'baseExpGained', 'lootTotal', 'deaths'])
    assert.match(html, new RegExp(`<b id="${id}">—</b>`), `#${id} starts as a dash`);
});
