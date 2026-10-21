// PR-W1 fix4：待機原因表補兩碼（SUPPLY_RETRY_EXHAUSTED、STORAGE_ITEM_REJECTED），五個待機終態碼的「碼→中文」只有一份：
//   ops/ro-stack/dashboard/standby-reason-text.mjs（匯出 STANDBY_REASON_TEXT，並掛在 globalThis.StandbyReasonText 給 classic script 用）。
//   - 句子逐字取 Native（ghost-island-rathena 75af69f persistent_agent.cpp:862-878，note_goal_blocked 的 facts["message"]）。
//   - state-delta.js 只引用它（不再有自己的中文）、維持 ≤800 行；service-entry-messages.mjs 的 D7 三碼也改成引用，沒有第二份。
//   - 瀏覽器：index.html 在 state-delta.js 之前載入這個 module（module script 與 defer script 依文件順序執行）。
// 預設用 scripts/fixtures 的真實 Native 原始碼節錄；有 Native checkout 時再核對原始碼：
//   node scripts/test-w1-standby-reason-text.mjs --native-root <Native 根目錄>（不能用 node --test，它會把參數當檔案）。
// 變異測試用 W1_SRT_DASH 指到被改過的 dashboard 目錄副本；工作樹不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_STANDBY_REASONS, nativeStandbyMessagesFromRoot } from './lib/w1-d7-native-reasons.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_SRT_DASH ? resolve(process.env.W1_SRT_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = (file) => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const MODULE_FILE = 'standby-reason-text.mjs';
const CODES = ['STORAGE_FULL', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE', 'SUPPLY_RETRY_EXHAUSTED', 'STORAGE_ITEM_REJECTED'];
const { STANDBY_REASON_TEXT, WEB_ADMISSION_REASON_TEXT } = await import(pathToFileURL(join(DASH, MODULE_FILE)).href);

function stateDeltaContext(withModule = true) {
  const context = vm.createContext({ setTimeout, clearTimeout, AbortController, console });
  context.globalThis = context;
  if (withModule) Object.assign(context, { StandbyReasonText: STANDBY_REASON_TEXT, WebAdmissionReasonText: WEB_ADMISSION_REASON_TEXT });
  for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) vm.runInContext(read(file), context);
  return context;
}

test('Native 節錄（75af69f persistent_agent.cpp:862-878，真實 u8 逸出）有五碼，且碼→句已解開', () => {
  assert.deepEqual(Object.keys(NATIVE_STANDBY_REASONS).sort(), [...CODES].sort());
  assert.equal(NATIVE_STANDBY_REASONS.SUPPLY_RETRY_EXHAUSTED, '補給重試已用盡，掛機已停止，請檢查補給設定');
  assert.equal(NATIVE_STANDBY_REASONS.STORAGE_ITEM_REJECTED, '有物品無法存入倉庫，掛機已停止，請檢查背包物品');
});

test('唯一的表：五碼五句逐字等於 Native 節錄，凍結，沒有多的碼', () => {
  assert.equal(Object.isFrozen(STANDBY_REASON_TEXT), true);
  assert.deepEqual({ ...STANDBY_REASON_TEXT }, { ...NATIVE_STANDBY_REASONS });
});

test('有 Native checkout 時：五碼五句逐一對上 Native 原始碼（沒有就略過）', (t) => {
  const index = process.argv.indexOf('--native-root');
  const nativeRoot = (index > 0 ? process.argv[index + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
  if (!nativeRoot || !existsSync(nativeRoot)) return t.skip('沒有 --native-root');
  const native = nativeStandbyMessagesFromRoot(nativeRoot);
  assert.ok(native, 'Native note_goal_blocked 的訊息區塊找不到（來源改了形狀？先更新 scripts/lib/w1-d7-native-reasons.mjs 的解析）');
  assert.deepEqual(Object.keys(native).sort(), [...CODES].sort(), '碼集合（Native 多了或少了待機碼要先說）');
  for (const code of CODES) assert.equal(STANDBY_REASON_TEXT[code], native[code], `Native ${code} 的句子`);
});

test('單一來源：五句中文在整個 ops/ 的 js／mjs／html 只出現在 standby-reason-text.mjs', () => {
  const opsDash = DASH;
  const files = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory()) walk(join(dir, entry.name));
    else if (/\.(js|mjs|html)$/.test(entry.name)) files.push(join(dir, entry.name));
  } };
  walk(opsDash);
  walk(join(root, 'ops/ro-stack/persistent-agent'));
  for (const [code, text] of Object.entries(STANDBY_REASON_TEXT)) {
    const holders = files.filter((file) => readFileSync(file, 'utf8').includes(text)).map((file) => basename(file));
    assert.deepEqual(holders, [MODULE_FILE], `${code} 的句子只能在 ${MODULE_FILE}：${holders.join(', ')}`);
  }
});

test('state-delta.js 沒有五碼的字面（只引用單一來源）且 ≤800 行', () => {
  const source = read('state-delta.js');
  for (const code of CODES) assert.ok(!new RegExp('(^|[^A-Za-z_])' + code + ' *:').test(source), `state-delta.js 不該再列 ${code}`);
  assert.ok(source.split('\n').length - (source.endsWith('\n') ? 1 : 0) <= 800, 'state-delta.js 行數');
  assert.match(source, /root\.StandbyReasonText/, '引用單一來源');
});

test('瀏覽器載入：index.html 在 state-delta.js 之前載入 module，且只載入一次', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  const mine = scripts.filter((match) => match[1].split('?')[0] === `/${MODULE_FILE}`);
  assert.equal(mine.length, 1, `${MODULE_FILE} 載入一次`);
  assert.match(mine[0][1], /^[/]standby-reason-text[.]mjs[?]v=[A-Za-z0-9_-]+$/);
  assert.match(mine[0][0], /\btype="module"/, 'module script 與 defer 的 classic script 依文件順序執行');
  const delta = scripts.find((match) => match[1].split('?')[0] === '/state-delta.js');
  assert.ok(delta && mine[0].index < delta.index, '要在 state-delta.js 之前');
});

test('module 掛 globalThis.StandbyReasonText（classic script 的單一入口）：Node 載入後掛的就是匯出的同一個表', () => {
  assert.equal(globalThis.StandbyReasonText, STANDBY_REASON_TEXT);
});

test('StateDelta：五碼都查得到那一句（knownReasonText／automationReasonText，含只有 message＝碼的情形）', () => {
  const { StateDelta } = stateDeltaContext();
  for (const code of CODES) {
    const text = NATIVE_STANDBY_REASONS[code];
    assert.equal(StateDelta.knownReasonText(code), text, `knownReasonText ${code}`);
    assert.equal(StateDelta.automationReasonText(code), text, `automationReasonText ${code}`);
    assert.equal(StateDelta.automationReasonText(code, '伺服器操作失敗'), text, `帶通用 message ${code}`);
    assert.equal(StateDelta.automationReasonText(undefined, code), text, `message＝碼 ${code}`);
  }
});

test('fix5（review3 m-1）：呼叫當下才查表——module 比 state-delta.js 晚掛上（例如被加 async）也查得到；一直沒掛上則「查不到」不報錯', () => {
  const late = stateDeltaContext(false);
  const { StateDelta } = late;
  for (const code of CODES) assert.equal(StateDelta.knownReasonText(code), undefined, `module 還沒掛上時 ${code}`);
  late.StandbyReasonText = STANDBY_REASON_TEXT;
  for (const code of CODES) {
    assert.equal(StateDelta.knownReasonText(code), NATIVE_STANDBY_REASONS[code], `module 晚掛上後 knownReasonText ${code}`);
    assert.equal(StateDelta.automationReasonText(code), NATIVE_STANDBY_REASONS[code], `module 晚掛上後 automationReasonText ${code}`);
  }
  assert.equal(StateDelta.knownReasonText('stale_revision'), '角色狀態剛更新，請再按一次', '原表照舊');
  assert.equal(StateDelta.knownReasonText('SOME_NEW_NATIVE_REASON'), undefined);
  assert.equal(StateDelta.knownReasonText('hasOwnProperty'), undefined, '原型鏈上的名字不算碼');
});

test('原表其餘的碼不受影響（搬走五碼後，其他碼的句子照舊）', () => {
  const { StateDelta } = stateDeltaContext();
  assert.equal(StateDelta.knownReasonText('WORLD_MAP_BUSY'), '角色正在進行其他傳送或行動，請等目前動作結束後再重試。');
  assert.equal(StateDelta.knownReasonText('stale_revision'), '角色狀態剛更新，請再按一次');
  assert.equal(StateDelta.knownReasonText('SOME_NEW_NATIVE_REASON'), undefined);
});

test('W3-HF3：Web 忙碌拒絕另表凍結，M1 句子只在既有訊息模組，不混入 Native 五碼', () => {
  const code = 'FARM_START_REQUIRES_STOP', text = '掛機中，請先停止再換掛機圖';
  assert.deepEqual(WEB_ADMISSION_REASON_TEXT, { [code]: text });
  assert.ok(Object.isFrozen(WEB_ADMISSION_REASON_TEXT));
  assert.equal(globalThis.WebAdmissionReasonText, WEB_ADMISSION_REASON_TEXT);
  assert.equal(Object.hasOwn(STANDBY_REASON_TEXT, code), false);
  const holders = readdirSync(DASH).filter(file => /\.(js|mjs|html)$/.test(file) && read(file).includes(text));
  assert.deepEqual(holders, [MODULE_FILE]);
  const { StateDelta } = stateDeltaContext();
  assert.equal(StateDelta.knownReasonText(code), text);
  assert.equal(StateDelta.automationReasonText(code, '伺服器操作失敗'), text);
  assert.equal(StateDelta.automationReasonText(undefined, code), text);
});

test('W3-HF3：Web 拒絕表晚掛仍可查，未掛不報錯，原型鏈不算原因碼', () => {
  const late = stateDeltaContext(false), code = 'FARM_START_REQUIRES_STOP';
  assert.equal(late.StateDelta.knownReasonText(code), undefined);
  assert.equal(late.StateDelta.automationReasonText(code), '這次操作沒有完成，請稍後再試');
  late.WebAdmissionReasonText = WEB_ADMISSION_REASON_TEXT;
  assert.equal(late.StateDelta.knownReasonText(code), '掛機中，請先停止再換掛機圖');
  assert.equal(late.StateDelta.knownReasonText('hasOwnProperty'), undefined);
  assert.equal(late.StateDelta.knownReasonText('toString'), undefined);
});

test('service-entry-messages.mjs：D7 三碼引用同一份（沒有第二份中文）', async () => {
  const { SERVICE_ENTRY_MESSAGES } = await import(pathToFileURL(join(DASH, 'service-entry-messages.mjs')).href);
  for (const code of CODES.slice(0, 3)) assert.equal(SERVICE_ENTRY_MESSAGES[code], STANDBY_REASON_TEXT[code], code);
  assert.match(read('service-entry-messages.mjs'), /from '\.\/standby-reason-text\.mjs'/);
});
