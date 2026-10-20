// PR-W1 fix2：D7 的三個原因碼（Native 為單一真相，Web 只做「碼→中文」）在 Web 每一張原因表都要有白話，查不到時不外露英文碼。
//   STORAGE_FULL                     倉庫已滿，請整理倉庫
//   INVENTORY_FULL_NO_STORAGE        負重已滿，請整理背包或開啟自動存倉
//   INVENTORY_FULL_NOTHING_STORABLE  負重已滿，請整理背包
// 碼與文字釘自 Native：PR-N1 fix2 REPORT §3（note_goal_blocked 的兩句、test-supply-switch-removal.cpp:185-188）＋DECISIONS 2026-10-20
// 「中控裁定：N1 fix2 待確認兩點」（NOTHING_STORABLE）。有 Native checkout 時再核對原始碼（沒有就略過）；要直接跑
// `node scripts/test-w1-d7-reason-text.mjs --native-root <Native 根目錄>`，不能用 `node --test`（它會把參數當檔案）。
// 比對前先解開 C++ u8 的 \uXXXX 逸出，三碼三句＋碼→句配對都核對；CI 預設另用真實逸出的原始碼節錄
// （scripts/fixtures/native-note-goal-blocked-75af69f.cpp.txt）跑同一個比對器。
// 變異測試用 W1_D7_DASH 指到被改過的 dashboard 目錄副本；工作樹不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK } from './lib/w1-d7-native-reasons.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_D7_DASH ? resolve(process.env.W1_D7_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = (file) => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');

const CODES = Object.keys(NATIVE_CAPACITY_BLOCK);
const GENERIC = '這次操作沒有完成，請稍後再試';
const CODE_LIKE = /[A-Za-z]{2,}_[A-Za-z0-9_]+|^[A-Z][A-Z0-9]{3,}$/;
const simplified = /[务进请战斗动态应确认时资败无开关为这个们门错误码员问题获须态线连启场达]/;

// ---- 載入真的表 -------------------------------------------------------------------------------------------------------------
const stateDeltaContext = vm.createContext({ setTimeout, clearTimeout, AbortController, console });
stateDeltaContext.globalThis = stateDeltaContext;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) vm.runInContext(read(file), stateDeltaContext);
const StateDelta = stateDeltaContext.StateDelta;
const { SERVICE_ENTRY_MESSAGES, serviceEntryMessage } = await import(pathToFileURL(join(DASH, 'service-entry-messages.mjs')).href);
const teleport = await import(pathToFileURL(join(DASH, 'teleport-reason-messages.mjs')).href);
const app = read('app.js');
const seam = (start, end) => {
  const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return app.slice(a, b);
};
// app.js 的 farmTargetBlockedMessage／teleportBlockedMessage／worldMapRefusalText 與路線表（真的原始碼）
const notice = vm.runInNewContext(`${seam('const farmTargetRouteBlockerMessages = {', 'function renderMapInfo(')}
({ farmTargetBlockedMessage, teleportBlockedMessage, worldMapRefusalText })`,
  { StateDelta, globalThis: { teleportReasonMessage: teleport.teleportReasonMessage, teleportCodeMessage: teleport.teleportCodeMessage } });

const leaks = (text) => CODE_LIKE.test(String(text));

test('Native 對照：三碼＋使用者原文（釘住，改動要先改這裡並說明理由）', () => {
  assert.deepEqual(NATIVE_CAPACITY_BLOCK, {
    STORAGE_FULL: '倉庫已滿，請整理倉庫',
    INVENTORY_FULL_NO_STORAGE: '負重已滿，請整理背包或開啟自動存倉',
    INVENTORY_FULL_NOTHING_STORABLE: '負重已滿，請整理背包',
  });
  for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
    assert.ok(!simplified.test(text), code);
    assert.ok(!leaks(text), `${code}: ${text}`);
    for (const word of ['掛機中', '補給中', '待機中']) assert.ok(!text.includes(word), `${code} 不命名狀態`);
  }
});

// Native 的中文是 C++ u8"\uXXXX" 逸出（persistent_agent.cpp note_goal_blocked），比對前先解開；三碼三句都要逐一對上（碼 → 句 的配對也核對）。
const decodeCppEscapes = (text) => text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
export function nativeCapacityMessages(source) {
  const block = /if \(std::strcmp\(reason, "(\w+)"\) == 0 \|\| std::strcmp\(reason, "(\w+)"\) == 0 \|\|\s*std::strcmp\(reason, "(\w+)"\) == 0\) \{[\s\S]*?facts\["message"\] = std::strcmp\(reason, "(\w+)"\) == 0\s*\?\s*u8"([^"]*)"\s*:\s*std::strcmp\(reason, "(\w+)"\) == 0\s*\?\s*u8"([^"]*)"\s*:\s*u8"([^"]*)";/.exec(source);
  if (!block) return null;
  const [, c1, c2, c3, first, firstText, second, secondText, otherText] = block;
  const rest = [c1, c2, c3].filter((code) => code !== first && code !== second);
  if (rest.length !== 1) return null;
  return { [first]: decodeCppEscapes(firstText), [second]: decodeCppEscapes(secondText), [rest[0]]: decodeCppEscapes(otherText) };
}

test('有 Native checkout 時：三碼與三句中文（u8 逸出解開後）逐一對上 Native 原始碼（沒有就略過）', (t) => {
  const index = process.argv.indexOf('--native-root');
  const nativeRoot = (index > 0 ? process.argv[index + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
  if (!nativeRoot || !existsSync(nativeRoot)) return t.skip('沒有 --native-root');
  const dir = join(nativeRoot, 'src/map');
  const text = readdirSync(dir).filter((f) => /^persistent_agent.*\.(cpp|inc|hpp)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const native = nativeCapacityMessages(text);
  assert.ok(native, 'Native note_goal_blocked 的三碼訊息區塊找不到（來源改了形狀？先更新這個比對）');
  assert.deepEqual(Object.keys(native).sort(), Object.keys(NATIVE_CAPACITY_BLOCK).sort(), '碼集合');
  for (const [code, sentence] of Object.entries(NATIVE_CAPACITY_BLOCK)) assert.equal(native[code], sentence, `Native ${code} 的句子`);
});

test('Native 原始碼節錄（ghost-island-rathena 75af69f persistent_agent.cpp:862-869，真實逸出；CI 預設就跑）：三碼三句對得上', () => {
  const excerpt = readFileSync(join(root, 'scripts/fixtures/native-note-goal-blocked-75af69f.cpp.txt'), 'utf8').replaceAll('\r\n', '\n');
  assert.ok(excerpt.includes('\\u5009\\u5eab'), '節錄是未解碼的 u8 逸出（不是已經轉成中文）');
  assert.deepEqual({ ...nativeCapacityMessages(excerpt) }, { ...NATIVE_CAPACITY_BLOCK });
});

test('比對器本身：解開 u 逸出、碼→句配對（用 Native 的真實形狀；形狀不對回傳 null）', () => {
  const shape = (messages) => `if (std::strcmp(reason, "A") == 0 || std::strcmp(reason, "B") == 0 ||
		std::strcmp(reason, "C") == 0) {
		facts["message"] = std::strcmp(reason, "A") == 0
			? u8"${messages[0]}"
			: std::strcmp(reason, "C") == 0
			? u8"${messages[1]}"
			: u8"${messages[2]}";
	}`;
  assert.deepEqual({ ...nativeCapacityMessages(shape(['\\u5009', '\\u8ca0', '\\u6eff'])) }, { A: '倉', C: '負', B: '滿' });
  assert.equal(nativeCapacityMessages('facts["message"] = 1;'), null);
});

test('狩獵按鈕／指令終態（StateDelta.automationReasonText／knownReasonText）：三碼各一句白話', () => {
  for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
    assert.equal(StateDelta.knownReasonText(code), text, `knownReasonText ${code}`);
    assert.equal(StateDelta.automationReasonText(code), text, `automationReasonText ${code}`);
    assert.equal(StateDelta.automationReasonText(code, '伺服器操作失敗'), text, `帶通用 message ${code}`);
    assert.equal(StateDelta.automationReasonText(undefined, code), text, `只有 message=碼 ${code}`);
  }
});

test('傳送失敗路徑（teleport 表：teleportCodeMessage／teleportReasonMessage／serviceEntryMessage）：三碼各一句白話', () => {
  for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
    assert.equal(SERVICE_ENTRY_MESSAGES[code], text, `SERVICE_ENTRY_MESSAGES ${code}`);
    assert.equal(teleport.teleportCodeMessage(code), text, `teleportCodeMessage ${code}`);
    assert.equal(teleport.teleportReasonMessage(code), text, `teleportReasonMessage ${code}`);
    assert.equal(serviceEntryMessage(code), text, `serviceEntryMessage ${code}`);
  }
});

test('app.js 三條顯示路徑：狩獵按鈕提示、傳送失敗提示、世界地圖按下後被拒', () => {
  for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
    assert.equal(notice.farmTargetBlockedMessage(code), text, `farmTargetBlockedMessage ${code}`);
    assert.equal(notice.teleportBlockedMessage(code), text, `teleportBlockedMessage ${code}`);
    // 推送的 REJECTED 列 → waitForWorldMapAuthority 以 Error(reasonCode) 拒絕；HTTP 擋下則 body.code
    assert.equal(notice.worldMapRefusalText(new Error(code)), text, `worldMapRefusalText(message) ${code}`);
    assert.equal(notice.worldMapRefusalText(Object.assign(new Error('伺服器操作失敗'), { code })), text, `worldMapRefusalText(code) ${code}`);
  }
});

test('各張表的同一個碼文字一致（不會一處新文字、一處舊文字）', () => {
  for (const code of CODES) {
    const texts = new Set([StateDelta.knownReasonText(code), SERVICE_ENTRY_MESSAGES[code], teleport.teleportReasonMessage(code),
      notice.farmTargetBlockedMessage(code), notice.worldMapRefusalText(new Error(code))]);
    assert.equal(texts.size, 1, `${code}: ${[...texts].join(' | ')}`);
  }
});

test('查不到的碼：每個顯示入口都不外露英文碼（含三碼的未來變種）', () => {
  const unknown = ['INVENTORY_FULL_FUTURE_CODE', 'STORAGE_FULL_V2', 'INVENTORY_FULL_NOTHING', 'RECOVERY_BLOCKED', 'SOME_NEW_NATIVE_REASON', 'farm_future_reason'];
  for (const code of unknown) {
    const shown = {
      automationReasonText: StateDelta.automationReasonText(code),
      automationReasonTextMsg: StateDelta.automationReasonText(code, code),
      teleportReasonMessage: teleport.teleportReasonMessage(code),
      serviceEntryMessage: serviceEntryMessage(code),
      teleportBlockedMessage: notice.teleportBlockedMessage(code),
      worldMapRefusalText: notice.worldMapRefusalText(new Error(code)),
      worldMapRefusalTextCode: notice.worldMapRefusalText(Object.assign(new Error(code), { code })),
      farmTargetBlockedMessage: notice.farmTargetBlockedMessage(code),
    };
    for (const [entry, text] of Object.entries(shown)) {
      assert.ok(/[一-鿿]/.test(text) && !leaks(text) && !String(text).includes(code), `${entry}(${code}) 外露：${text}`);
    }
  }
  // 伺服器已給的中文句子照原樣顯示（按鈕提示不吃掉）
  assert.equal(notice.farmTargetBlockedMessage('角色目前不在線上，請稍後再試'), '角色目前不在線上，請稍後再試');
  assert.equal(notice.farmTargetBlockedMessage(''), GENERIC);
  assert.equal(notice.farmTargetBlockedMessage(undefined), GENERIC);
});

test('舊句「倉庫已滿，暫停存倉」Web 沒有（也不能出現）；STORAGE_FULL 在 Web 只有新句（倉庫服務自己的「倉庫空間不足」是存入動作失敗，另一個情境）', () => {
  const files = readdirSync(DASH).filter((f) => /\.(js|mjs|html)$/.test(f));
  for (const file of files) assert.ok(!read(file).includes('暫停存倉'), `${file} 還有舊句`);
  assert.equal(StateDelta.knownReasonText('STORAGE_FULL'), '倉庫已滿，請整理倉庫');
});

test('玩家可見狀態只有 掛機中／補給中／待機中：三碼待機的 phase 與未知 phase 都落「待機中」，不另造狀態字', () => {
  const source = seam('const afkStatusSupplyPhases = Object.freeze([', '// G8L-211: the only writer of the title-bar #status');
  const { afkStatusLabel } = vm.runInNewContext(`${source}\n({ afkStatusLabel })`, {});
  const state = (runtimePhase, extra = {}) => ({ running: true, derived: { runtimePhase, supplyPhase: null, ...extra } });
  // Native fix2 §3：待機的 phase 是 RECOVERY_BLOCKED（玩家旅程）或 INV_MAINT_BLOCKED（Native 自己的旅程）；fix1 的標籤與未知 phase 也不能變成別的字
  for (const phase of ['RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED', 'STORAGE_FULL_STOP', 'INVENTORY_FULL_STOP', 'STORAGE_FULL',
    'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE', 'SOME_FUTURE_PHASE'])
    assert.equal(afkStatusLabel(state(phase)), '待機中', phase);
  assert.equal(afkStatusLabel({ running: false, derived: { runtimePhase: 'AUTO_FARM' } }), '待機中');
  assert.equal(afkStatusLabel(state('AUTO_FARM')), '掛機中');
  // 待機已寫入後 phase 若落回 IDLE，或補給階段字是 BLOCKED（Native 的旅程列），也不是補給中
  assert.equal(afkStatusLabel(state('IDLE')), '待機中');
  assert.equal(afkStatusLabel(state('IDLE', { supplyCycle: { stage: 'BLOCKED' } })), '待機中');
  assert.equal(afkStatusLabel(state('SUPPLY')), '補給中');
  // 補給頁不加常駐提示：補給狀態格不認識三碼，也沒有任何一句三碼文字
  const phaseLabels = vm.runInNewContext(`${seam('const supplyPhaseLabels = Object.freeze({', '// G8L-273: the title-bar status')}\nsupplyPhaseLabels`, {});
  for (const code of CODES) assert.equal(Object.hasOwn(phaseLabels, code), false, `supplyPhaseLabels 不該有 ${code}`);
  for (const text of Object.values(NATIVE_CAPACITY_BLOCK)) assert.ok(!Object.values(phaseLabels).includes(text), '補給狀態格沒有常駐提示');
});

test('Native 待機列 → Web 讀出的狀態：supplyPhase 為空、不算補給中', async () => {
  const { createLiveStatusView } = await import(pathToFileURL(join(root, 'ops/ro-stack/persistent-agent/web-canary.mjs')).href);
  const { nativeFarmRunning } = await import(pathToFileURL(join(root, 'ops/ro-stack/web-observation.mjs')).href);
  for (const code of CODES) for (const runtimePhase of ['RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED']) {
    const view = createLiveStatusView({ resident: true, ageMs: 0, runtimePhase, agentMode: 'PERSISTENT_IDLE',
      targetRules: JSON.stringify({ targetMap: 'field', _farmRestore: { version: 1, state: 'STANDBY', reason: code, targetMap: 'field' },
        _pendingFarmSwitch: { stage: 'BLOCKED', reason: code } }) });
    assert.equal(view.supplyPhase, null, `${runtimePhase}/${code}`);
    assert.equal(nativeFarmRunning({}, false, { serverAgentReadModel: true, runtimePhase: view.phase, supplyPhase: view.supplyPhase }), false, `${runtimePhase}/${code} 不是掛機中`);
  }
});

test('狩獵：玩家旅程在待機仍滿時被 Native 取消／拒絕（終態 reasonCode＝三碼）→ 提示是白話，按鈕結案', async () => {
  for (const status of ['REJECTED', 'CANCELLED']) for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
    const commandId = `hunt-${status}-${code}`, charId = 7;
    StateDelta.commands.deliver({ command: { commandId, charId, status, reasonCode: code, action: 'start_farm' } });
    const nodes = {};
    const query = (selector) => (nodes[selector] ??= { disabled: false, title: '', textContent: '' });
    const error = await StateDelta.settleAutomationCommand({ commandId, charId }, { isCurrent: () => true, applyController() {}, sync() {}, query })
      .then(() => null, (thrown) => thrown);
    assert.ok(error, `${status}/${code} 要結案為拒絕`);
    assert.equal(error.message, text, `${status}/${code}`);
    assert.equal(error.reasonCode, code);
    // 頁面 catch 的顯示：automationReasonText(error.code, error.message)
    assert.equal(StateDelta.automationReasonText(error.code, error.message), text);
  }
});
