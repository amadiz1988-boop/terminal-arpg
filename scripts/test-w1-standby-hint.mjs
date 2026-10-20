// PR-W1 fix3（review2 m-B）：Native 推 arv {cmd:null, src:'FARM', st:'STANDBY', rc, at}（農場停在待機、原因碼 rc）時，畫面立刻顯示原因。
//   - 同一張原因碼→中文表（StateDelta.knownReasonText），所有待機原因碼通用；沒有 D7 專用分支。
//   - 玩家狀態仍只有 掛機中／補給中／待機中；原因是 #automationNotice 的提示文字，不是新狀態。
//   - 查不到的碼：不顯示（不外露英文碼）。
//   - 完整畫面（full）重複的是「最後一個 arv」＝歷史，不畫；只有 delta 帶來「沒看過的 at」才畫；回到掛機／補給／離線就清掉。
//   - 其他 arv 形狀（FARM_STARTED／FARM_BLOCKED／MAP_EXIT RETURN_BLOCKED）本來就不是待機原因提示，歸 N-ARRIVE-W2，這裡不畫。
// 跑真的 createDeltaClient → 真的 applyStateBody／mergeDashboardState → 真的 StateDelta.syncAutomationControls。
// 變異測試用 W1_SH_DASH 指到被改過的 dashboard 目錄副本；工作樹不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK, NATIVE_STANDBY_REASONS } from './lib/w1-d7-native-reasons.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_SH_DASH ? resolve(process.env.W1_SH_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = (file) => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const { STANDBY_REASON_TEXT } = await import(pathToFileURL(join(DASH, 'standby-reason-text.mjs')).href); // 單一來源（index.html 在 state-delta.js 之前載入）
const app = read('app.js');
const delta = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'].map(read).join('\n'); // index.html order
const extract = (name) => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};

const D7 = Object.keys(NATIVE_CAPACITY_BLOCK);
const STANDBY_CODES = Object.keys(NATIVE_STANDBY_REASONS); // fix4：D7 三碼＋SUPPLY_RETRY_EXHAUSTED＋STORAGE_ITEM_REJECTED
// 表裡有、但不是 D7 的碼：證明不是 D7 專用分支（文字取自同一張表）
const OTHER_KNOWN = ['WORLD_MAP_BUSY', 'WORLD_MAP_TELEPORT_COOLDOWN'];
const CODE_LIKE = /[A-Za-z]{2,}_[A-Za-z0-9_]+|^[A-Z][A-Z0-9]{3,}$/;
const plain = (value) => JSON.parse(JSON.stringify(value)); // vm 內的物件跨 realm，deepEqual 先轉純 JSON
const standby = (rc, at) => ({ cmd: null, src: 'FARM', st: 'STANDBY', rc, at });

function fixture() {
  const nodes = new Map();
  const query = (key) => { if (!nodes.has(key)) nodes.set(key, { textContent: '', disabled: false, title: '' }); return nodes.get(key); };
  const c = vm.createContext({ console, AbortController, $: query, lastState: { character: { charId: 7 }, running: false, derived: {} },
    setTimeout() { return {}; }, clearTimeout() {}, statCommandQueue: [], optimisticItemActions: new Map(), window: { dispatchEvent() {} },
    Event: class {}, document: { activeElement: null }, duration: () => '', taskInProgress: () => false,
    farmTargetBlockedMessage: (value) => `BLOCKER:${value}`, beginLatencyInteraction: () => ({}), completeLatencyInteraction() {}, api: async () => ({}),
    reconcilePendingStatCommands() {} });
  c.StandbyReasonText = STANDBY_REASON_TEXT;
  vm.runInContext(delta, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'renderMinimap', 'renderOnboarding',
    'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary'])
    c[name] = () => {};
  const titles = [];
  c.setAfkStatus = (label) => titles.push(label);
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  vm.runInContext(app.slice(app.indexOf('const afkStatusSupplyPhases'), app.indexOf('// G8L-211: the only writer of the title-bar #status')), c);
  vm.runInContext(['syncAutomationControls', 'applyAutomationController', 'applyStateBody'].map(extract).join('\n'), c);
  const client = c.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: c.applyStateBody, fullState: c.applyStateBody,
    reconnect: () => assert.fail('no reconnect') });
  let seq = 0, epoch = 0; // 每個 full 是新的 epoch（Native 重連／重進場）
  const send = (type, f, cid = 7) => { seq += 1; return client.handle(type, { cid, seq, epoch: `native.${epoch}`, f }); };
  return {
    c, query, nodes, titles, send,
    full: (phase, extra = {}) => { seq = 0; epoch += 1; return send('full', { rev: 1, phase, mode: 'AUTO_FARM', ...extra }); },
    delta: (f) => send('delta', f),
    notice: () => query('#automationNotice').textContent,
    gone: () => { seq += 1; return client.handle('gone', { cid: 7, seq, epoch: `native.${epoch}` }); },
  };
}

test('待機的那一刻：每個表上有的原因碼（五個待機終態碼＋其他碼）都顯示同一張表的白話；沒有 D7 專用分支', () => {
  for (const code of [...STANDBY_CODES, ...OTHER_KNOWN]) {
    const h = fixture();
    h.full('AUTO_FARM');
    h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby(code, 1000) });
    const text = h.c.StateDelta.knownReasonText(code);
    assert.ok(text, `${code} 在原因碼表上`);
    assert.equal(h.notice(), text, code);
    assert.ok(!CODE_LIKE.test(h.notice()), `${code} 不外露英文碼`);
  }
  for (const code of STANDBY_CODES) assert.equal(fixture().c.StateDelta.knownReasonText(code), NATIVE_STANDBY_REASONS[code], `${code} 與 Native 逐字相同`);
});

test('玩家狀態仍只有 掛機中／補給中／待機中：原因不是新狀態（標題不變、提示文字不含狀態名以外的新詞）', () => {
  const h = fixture();
  h.full('AUTO_FARM');
  h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
  assert.equal(h.c.lastState.running, false);
  assert.equal(h.c.afkStatusLabel(h.c.lastState, false), '待機中');
  assert.ok(!Object.hasOwn(h.c.lastState, 'standbyReason'), '不是頂層狀態欄位');
  assert.deepEqual(plain(h.c.lastState.derived.standbyReason), { code: 'STORAGE_FULL', at: 1000 });
  for (const label of h.titles) assert.ok(['掛機中', '補給中', '待機中'].includes(label) || label === undefined, label);
});

test('查不到的碼：不顯示（不外露英文碼，也不編句子）', () => {
  for (const code of ['SOME_NEW_NATIVE_REASON', 'STORAGE_FULL_V2', 'farm_future_reason', 'X']) {
    const h = fixture();
    h.full('AUTO_FARM');
    h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby(code, 1000) });
    assert.equal(h.notice(), '', code);
    for (const [selector, node] of h.nodes) assert.ok(!String(node.textContent).includes(code), `${selector} 外露 ${code}`);
  }
});

test('完整畫面（full）重複的 arv 是歷史：不畫；之後 delta 帶新的 at 才畫', () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { arv: standby('STORAGE_FULL', 1000) });
  assert.equal(h.notice(), '', 'full 的 arv＝歷史');
  h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
  assert.equal(h.notice(), '', '同一個 at 重複＝看過了');
  h.delta({ rev: 3, phase: 'RECOVERY_BLOCKED', arv: standby('INVENTORY_FULL_NOTHING_STORABLE', 2000) });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NOTHING_STORABLE);
  // 重新進場（任何 full）是權威重設：顯示中的提示收掉，full 帶的 arv 只當歷史記下 at，不重畫
  h.full('RECOVERY_BLOCKED', { arv: standby('INVENTORY_FULL_NOTHING_STORABLE', 2000) });
  assert.equal(h.notice(), '', 'full 之後不重畫');
  h.delta({ rev: 4, phase: 'RECOVERY_BLOCKED', arv: standby('INVENTORY_FULL_NOTHING_STORABLE', 2000) });
  assert.equal(h.notice(), '', 'full 記下的 at 之後重複＝看過了');
});

test('回到掛機／補給／被擊倒等進行中階段：提示立刻清掉；之後的待機若 arv 沒更新（at 相同）不得顯示舊原因', () => {
  for (const phase of ['AUTO_FARM', 'SUPPLY', 'RETURN_TO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD']) {
    const h = fixture();
    h.full('AUTO_FARM');
    h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, `${phase} 前置`);
    h.delta({ rev: 3, phase, arv: standby('STORAGE_FULL', 1000) }); // Native 的 PHASE 欄位組會把最後一個 arv 一起帶
    assert.equal(h.notice(), '', `${phase} 清掉`);
    h.delta({ rev: 4, phase: 'INV_MAINT_BLOCKED', arv: standby('STORAGE_FULL', 1000) }); // 例：死亡旅程的待機，沒有新的 arv
    assert.equal(h.notice(), '', `${phase} 之後的待機不顯示舊原因`);
    h.delta({ rev: 5, phase: 'RECOVERY_BLOCKED', arv: standby('INVENTORY_FULL_NO_STORAGE', 3000) });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NO_STORAGE, `${phase} 新的待機顯示新原因`);
  }
});

test('補給進行中（只有 supply 欄位、沒有 phase）：running 為真時不顯示待機原因；沒有 at 的 arv 不算新的待機', () => {
  const h = fixture();
  h.full('AUTO_FARM');
  h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  h.delta({ rev: 3, supply: { stage: 'storageAuto' } });
  assert.equal(h.c.lastState.running, true);
  assert.equal(h.notice(), '', '補給中不顯示待機原因');
  h.delta({ rev: 4, phase: 'AUTO_FARM' });
  h.delta({ rev: 5, phase: 'RECOVERY_BLOCKED', arv: { cmd: null, src: 'FARM', st: 'STANDBY', rc: 'INVENTORY_FULL_NO_STORAGE' } });
  assert.equal(h.notice(), '', '沒有 at＝無法判斷是不是新的，不顯示');
});

test('離線（gone）清掉提示', () => {
  const h = fixture();
  h.full('AUTO_FARM');
  h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  h.gone();
  assert.equal(h.notice(), '');
});

test('其他 arv 形狀不是待機原因提示（N-ARRIVE-W2 的事）：不畫、不外露', () => {
  const shapes = [
    { cmd: 'cmd-1', st: 'FARM_BLOCKED', rc: 'STORAGE_FULL' },
    { cmd: 'cmd-1', st: 'FARM_STARTED', rc: null },
    { cmd: null, src: 'MAP_EXIT', st: 'RETURN_BLOCKED', rc: 'STORAGE_FULL', at: 1000 },
    { cmd: null, src: 'MAP_EXIT', st: 'STANDBY', rc: 'STORAGE_FULL', at: 1000 },
    { cmd: null, src: 'FARM', st: 'RETURN_BLOCKED', rc: 'STORAGE_FULL', at: 1000 },
    { cmd: null, src: 'FARM', st: 'STANDBY', rc: null, at: 1000 },
    { cmd: null, src: 'FARM', st: 'STANDBY', rc: 'STORAGE_FULL' },
    null,
  ];
  for (const arv of shapes) {
    const h = fixture();
    h.full('AUTO_FARM');
    h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv });
    assert.equal(h.notice(), '', JSON.stringify(arv));
  }
});

test('既有提示的優先順序不變：開始掛機被擋的原因（blockers.startFarm）排在待機原因前面', () => {
  const h = fixture();
  h.full('AUTO_FARM');
  h.delta({ rev: 2, phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) });
  const gated = { charId: 7, revision: 2, actions: { startFarm: false, stopFarm: false }, actionBlockers: { startFarm: 'WORLD_MAP_BUSY' } };
  h.c.applyAutomationController(gated);
  assert.equal(h.notice(), 'BLOCKER:WORLD_MAP_BUSY');
});

test('state-apply 欄位表：arv 有畫（不再是 KNOWN_NOT_DRAWN），model 路徑都在 MODEL_CELLS，原因提示走 automation 格', () => {
  const ctx = vm.createContext({});
  ctx.globalThis = ctx;
  vm.runInContext(read('state-apply.js'), ctx);
  const { StateApply } = ctx;
  assert.equal(StateApply.classifyNativeField('arv'), 'cells');
  assert.equal(Object.hasOwn(StateApply.KNOWN_NOT_DRAWN, 'arv'), false);
  assert.deepEqual(plain(StateApply.NATIVE_FIELDS.arv).sort(), ['derived.standbyArvAt', 'derived.standbyReason']);
  for (const path of StateApply.NATIVE_FIELDS.arv) assert.ok(Object.hasOwn(StateApply.MODEL_CELLS, path), path);
  assert.deepEqual(plain(StateApply.MODEL_CELLS['derived.standbyReason'].cells), ['automation']);
  assert.deepEqual(plain(StateApply.MODEL_CELLS['derived.standbyArvAt'].cells), [], '只是記錄「看過的 at」，不單獨重畫');
  const before = { character: { charId: 7 }, derived: { standbyReason: null }, running: false };
  const after = { character: { charId: 7 }, derived: { standbyReason: { code: 'STORAGE_FULL', at: 1 } }, running: false };
  const unknown = [];
  const cells = StateApply.dirtyCells({ character: { charId: 7 }, derived: { standbyReason: after.derived.standbyReason }, partial: true }, before, after,
    { onUnknown: (paths) => unknown.push(...paths) });
  assert.deepEqual([...cells], ['automation']);
  assert.deepEqual(unknown, []);
});

test('project() 對 arv 只產生表上有的 model 路徑（沒有未登記的新欄位）', () => {
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, AbortController });
  ctx.globalThis = ctx;
  ctx.StandbyReasonText = STANDBY_REASON_TEXT;
  vm.runInContext(read('state-delta.js'), ctx);
  vm.runInContext(read('state-apply.js'), ctx);
  const projected = ctx.StateDelta.project({ phase: 'RECOVERY_BLOCKED', arv: standby('STORAGE_FULL', 1000) }, 7, { derived: {} }, false, 'native.a');
  for (const key of Object.keys(projected.derived)) assert.ok(Object.hasOwn(ctx.StateApply.MODEL_CELLS, `derived.${key}`), `derived.${key} 未登記`);
  assert.deepEqual(plain(projected.derived.standbyReason), { code: 'STORAGE_FULL', at: 1000 });
  assert.equal(projected.derived.standbyArvAt, 1000);
});
