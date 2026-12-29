// G8L-211 W-RESULT-a / W1: Native owns the five standby sentences; reason-text.json is their only authoring table.
// The real generator emits the module and classic-script block. Keep the Native fixture/checkout pins and test real consumers.
// node scripts/test-w1-standby-reason-text.mjs --native-root <Native root>
// W1_SRT_DASH points to a mutation dashboard copy without changing the working tree.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_STANDBY_REASONS, nativeStandbyMessagesFromRoot } from './lib/w1-d7-native-reasons.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_SRT_DASH ? resolve(process.env.W1_SRT_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const MODULE_FILE = 'reason-text.generated.mjs';
const CODES = ['STORAGE_FULL', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE', 'SUPPLY_RETRY_EXHAUSTED', 'STORAGE_ITEM_REJECTED'];
const { ReasonText } = await import(pathToFileURL(join(DASH, MODULE_FILE)).href);
const STANDBY_REASON_TEXT = ReasonText.scope('standby');

function stateDeltaContext() {
  const context = vm.createContext({ setTimeout, clearTimeout, AbortController, console });
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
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
  assert.deepEqual(JSON.parse(read('reason-text.json')).scopes.standby, { ...NATIVE_STANDBY_REASONS });
});

test('有 Native checkout 時：五碼五句逐一對上 Native 原始碼（沒有就略過）', t => {
  const index = process.argv.indexOf('--native-root');
  const nativeRoot = (index > 0 ? process.argv[index + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
  if (!nativeRoot || !existsSync(nativeRoot)) return t.skip('沒有 --native-root');
  const native = nativeStandbyMessagesFromRoot(nativeRoot);
  assert.ok(native, 'Native note_goal_blocked 的訊息區塊找不到（來源改了形狀？先更新 scripts/lib/w1-d7-native-reasons.mjs 的解析）');
  assert.deepEqual(Object.keys(native).sort(), [...CODES].sort(), '碼集合（Native 多了或少了待機碼要先說）');
  for (const code of CODES) assert.equal(STANDBY_REASON_TEXT[code], native[code], `Native ${code} 的句子`);
});

test('單一來源：五句中文只在 reason-text.json 與兩個真實生成輸出，沒有散落的手寫表', () => {
  const files = [];
  const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory()) walk(join(dir, entry.name));
    else if (/\.(js|mjs|html|json)$/.test(entry.name)) files.push(join(dir, entry.name));
  } };
  walk(DASH);
  walk(join(root, 'ops/ro-stack/persistent-agent'));
  for (const [code, text] of Object.entries(STANDBY_REASON_TEXT)) {
    const holders = files.filter(file => readFileSync(file, 'utf8').includes(text)).map(file => relative(DASH, file).replaceAll('\\', '/')).sort();
    assert.deepEqual(holders, [MODULE_FILE, 'reason-text.json', 'state-delta.js'].sort(), `${code} 的唯一來源與生成輸出`);
    const table = JSON.parse(read('reason-text.json'));
    const scopes = [['base', table.text], ...Object.entries(table.scopes)];
    assert.deepEqual(scopes.filter(([, values]) => Object.values(values).includes(text)).map(([name]) => name), ['standby'], `${code} 不得複製到其他 scope`);
  }
});

test('state-delta.js 只查生成表、沒有五碼手寫表且 ≤800 行', () => {
  const source = read('state-delta.js');
  const handwritten = source.replace(/ {2}\/\/ BEGIN GENERATED reason-text[\s\S]*?\/\/ END GENERATED reason-text/, '');
  for (const code of CODES) assert.ok(!new RegExp('(^|[^A-Za-z_])' + code + ' *:').test(handwritten), `state-delta.js 不該再列 ${code}`);
  assert.ok(source.split('\n').length - (source.endsWith('\n') ? 1 : 0) <= 800, 'state-delta.js 行數');
  assert.match(handwritten, /ReasonText\.known\(code, field \? 'fieldStandby' : 'base'\)/, '原有 base 鏈後加 standby，不撿別畫面的句子');
  assert.doesNotMatch(handwritten, /StandbyReasonText/, '不再依賴舊 module 全域表');
});

test('瀏覽器載入：不再載入 standby module；state-delta 內直接提供生成的 ReasonText', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  assert.equal(scripts.filter(match => match[1].split('?')[0] === '/standby-reason-text.mjs').length, 0);
  assert.equal(existsSync(join(DASH, 'standby-reason-text.mjs')), false, '移除散落表檔案');
  assert.equal(scripts.filter(match => match[1].split('?')[0] === '/state-delta.js').length, 1);
  const context = stateDeltaContext();
  assert.ok(context.ReasonText, 'classic script 真正生成並掛載 ReasonText');
  assert.equal(context.StandbyReasonText, undefined);
});

test('module 與 classic script 共用五碼五句；每條受影響 chain 都走真實查表', () => {
  const page = stateDeltaContext().ReasonText;
  for (const code of CODES) {
    assert.equal(page.scope('standby')[code], STANDBY_REASON_TEXT[code]);
    for (const chain of ['base', 'serviceEntry', 'teleport', 'huntButton', 'teleportBlocked']) {
      assert.equal(ReasonText.chains[chain].at(-1), 'standby');
      assert.equal(ReasonText.known(code, chain), NATIVE_STANDBY_REASONS[code], `${chain}/${code}`);
      assert.equal(page.known(code, chain), NATIVE_STANDBY_REASONS[code], `page ${chain}/${code}`);
    }
  }
  assert.equal(ReasonText.chains.any.at(-1), 'standby');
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

test('base 鏈維持隔離：不讀服務／旅行專用句，未知碼與原型鍵查不到', () => {
  const { StateDelta } = stateDeltaContext();
  for (const code of ['SERVICE_ENTRY_COMBAT_RESTRICTED', 'HUB_RETURN_BUSY', 'SOME_NEW_NATIVE_REASON', 'hasOwnProperty'])
    assert.equal(StateDelta.knownReasonText(code), undefined, code);
  assert.equal(StateDelta.knownReasonText('stale_revision'), '角色狀態剛更新，請再按一次');
  assert.equal(ReasonText.known('STORAGE_FULL', 'kafra'), '倉庫空間不足', '倉庫服務保持自己的句子');
});

test('原表其餘的碼不受影響（搬走五碼後，其他碼的句子照舊）', () => {
  const { StateDelta } = stateDeltaContext();
  assert.equal(StateDelta.knownReasonText('WORLD_MAP_BUSY'), '角色正在進行其他傳送或行動，請等目前動作結束後再重試。');
  assert.equal(StateDelta.knownReasonText('stale_revision'), '角色狀態剛更新，請再按一次');
  assert.equal(StateDelta.knownReasonText('SOME_NEW_NATIVE_REASON'), undefined);
});

test('service-entry-messages.mjs：五碼查同一份 standby，不在 serviceEntry scope 複製句子', async () => {
  const { SERVICE_ENTRY_MESSAGES, serviceEntryMessage } = await import(pathToFileURL(join(DASH, 'service-entry-messages.mjs')).href);
  for (const code of CODES) {
    assert.equal(serviceEntryMessage(code), STANDBY_REASON_TEXT[code], code);
    assert.equal(Object.hasOwn(SERVICE_ENTRY_MESSAGES, code), false, `${code} 用 chain，不複製表`);
  }
  assert.match(read('service-entry-messages.mjs'), /ReasonText\.known\(text, 'serviceEntry'\)/);
});

test('W3-HF3／HF5：Web 自有拒絕碼只在單一表的共用句，不混入 Native 五碼，畫面查得到中文', () => {
  const table = JSON.parse(read('reason-text.json'));
  const page = stateDeltaContext();
  for (const [code, text] of [['FARM_START_REQUIRES_STOP', '掛機中，請先停止再換掛機圖'], ['GRIND_TARGET_BUSY', '掛機地圖設定正在更新，請稍後再選一次']]) {
    assert.equal(table.text[code], text, `${code} 在 reason-text.json 的 text`);
    assert.equal(Object.hasOwn(STANDBY_REASON_TEXT, code), false, `${code} 不是 Native 待機碼`);
    const holders = readdirSync(DASH).filter(file => /\.(js|mjs|html|json)$/.test(file) && read(file).includes(text)).sort();
    assert.deepEqual(holders, [MODULE_FILE, 'reason-text.json', 'state-delta.js'].sort(), `${code} 只有單一表與生成輸出`);
    assert.equal(page.StateDelta.knownReasonText(code), text);
    assert.equal(page.StateDelta.automationReasonText(code, '伺服器操作失敗'), text);
    assert.equal(page.StateDelta.automationReasonText(undefined, code), text);
  }
});
