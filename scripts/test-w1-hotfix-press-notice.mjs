// W1 熱修（上線後 smoke 失敗 ①b）：待機中按「玩家狩獵」被 Native 拒絕，拒絕原因（#automationNotice）只出現 9 ms 就被下一個串流事件清掉
// （syncAutomationControls 在「沒在掛機、standbyReason 為空」時寫 ''）。
// 規則：被拒的原因一直留著，直到「真的離開待機」（回到掛機／補給／被任務佔用／離線／換角色）或玩家又按一次；單純的串流事件（full／delta、
// 控制器重送）不得清掉。原因文字來自指令結果推送的拒絕碼（單一真相＝Native 的 REJECTED），不是 HTTP 重讀、也不是本機推算。
// 跑真的 StateDelta（state-delta.js＋state-delta-view.js＋command-tracking.js＋state-delta-commands.js）：真的指令匯流排、
// 真的 settleAutomationCommand、真的 syncAutomationControls。變異測試用 W1_HF_DASH 指到被改過的 dashboard 目錄副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK } from './lib/w1-d7-native-reasons.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_HF_DASH ? resolve(process.env.W1_HF_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = (file) => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const { STANDBY_REASON_TEXT } = await import(pathToFileURL(join(DASH, 'standby-reason-text.mjs')).href);
const CHAR = 7;
const CODE_LIKE = /[A-Za-z]{2,}_[A-Za-z0-9_]+/;

function page(state = {}, timers = { setTimeout, clearTimeout }) {
  const context = vm.createContext({ console, ...timers, AbortController });
  context.globalThis = context;
  context.StandbyReasonText = STANDBY_REASON_TEXT;
  for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) vm.runInContext(read(file), context);
  const nodes = new Map();
  const query = (key) => nodes.get(key) ?? (nodes.set(key, { textContent: '', disabled: false, title: '' }), nodes.get(key));
  const h = { context, state: { character: { charId: CHAR }, running: false, derived: { runtimePhase: 'INV_MAINT_BLOCKED' }, ...state }, query,
    notice: () => query('#automationNotice').textContent };
  // 串流事件進來時 app.js 做的事：用現在的狀態重畫掛機控制（沒有按壓、沒有指令）
  h.stream = () => context.StateDelta.syncAutomationControls(h.state, { query, taskInProgress: () => false, message: (code) => `BLOCKER:${code}` });
  h.press = async (commandId, reasonCode, { confirmed = false } = {}) => {
    const row = { commandId, charId: CHAR, action: 'world_map_teleport', status: confirmed ? 'CONFIRMED' : 'REJECTED', ...(confirmed ? {} : { reasonCode }) };
    context.StateDelta.commands.deliver({ command: row });
    try {
      await context.StateDelta.settleAutomationCommand({ commandId, charId: CHAR }, { isCurrent: () => true, applyController() {}, sync: h.stream, query });
      return null;
    } catch (error) {
      // app.js act() 的 catch：把錯誤文字寫進提示（原樣，見 app.js 的 act）
      query('#automationNotice').textContent = context.StateDelta.automationReasonText(error.code, error.message);
      return error;
    }
  };
  return h;
}

for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
  test(`${code}：待機中按狩獵被拒 → 原因顯示後，後續串流事件不得清掉（仍在待機）`, async () => {
    const h = page();
    const error = await h.press(`00000000-0000-4000-8000-00000000000${1}`, code);
    assert.ok(error, '被拒');
    assert.equal(h.notice(), text, '剛被拒就顯示白話原因');
    for (let i = 0; i < 5; i++) h.stream(); // 後續任何串流事件／控制器重送
    assert.equal(h.notice(), text, '被拒的原因一直留著，不是閃一下（原本 9 ms 就被清成空白）');
    assert.ok(!CODE_LIKE.test(h.notice()), '不外露英文碼');
  });
}

test('真的離開待機才清：回到掛機／補給／離線；被任務佔用時改顯示任務提示', async () => {
  const code = 'INVENTORY_FULL_NOTHING_STORABLE';
  for (const [name, mutate, expected] of [
    ['掛機中', (s) => { s.running = true; }, ''],
    ['離線', (s) => { s.derived = { ...s.derived, runtimePhase: 'OFFLINE' }; }, ''],
  ]) {
    const h = page();
    await h.press('00000000-0000-4000-8000-000000000001', code);
    h.stream();
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK[code], `${name} 前置`);
    mutate(h.state);
    h.stream();
    assert.equal(h.notice(), expected, name);
    // 離開之後再回到待機：不得復活舊的拒絕原因
    h.state.running = false; h.state.derived = { runtimePhase: 'INV_MAINT_BLOCKED' };
    h.stream();
    assert.equal(h.notice(), '', `${name}：回到待機後不復活舊原因`);
  }
  const h = page();
  await h.press('00000000-0000-4000-8000-000000000001', code);
  h.context.StateDelta.syncAutomationControls(h.state, { query: h.query, taskInProgress: () => true, message: String });
  assert.equal(h.notice(), '目前正在執行任務，完成後會自動恢復掛機。');
  h.stream();
  assert.equal(h.notice(), '', '任務佔用已經是「離開待機」，之後不復活');
});

test('玩家又按一次：舊的拒絕原因收掉；新的被拒換成新的原因；成功就不再顯示舊原因', async () => {
  const h = page();
  await h.press('00000000-0000-4000-8000-000000000001', 'INVENTORY_FULL_NOTHING_STORABLE');
  h.stream();
  const second = await h.press('00000000-0000-4000-8000-000000000002', 'STORAGE_FULL');
  assert.ok(second);
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  h.stream();
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '新的原因同樣留著');
  const third = await h.press('00000000-0000-4000-8000-000000000003', null, { confirmed: true });
  assert.equal(third, null);
  h.stream();
  assert.notEqual(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '成功的那一按之後，舊的拒絕原因不再顯示');
  assert.notEqual(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NOTHING_STORABLE);
});

test('別的角色的拒絕原因不顯示（換角色後不沿用）', async () => {
  const h = page();
  await h.press('00000000-0000-4000-8000-000000000001', 'STORAGE_FULL');
  h.state = { ...h.state, character: { charId: 99 } };
  h.stream();
  assert.equal(h.notice(), '');
});

test('既有優先順序不變：開始掛機被擋的原因（blockers.startFarm）排在被拒原因前面；連線名額滿的提示最優先', async () => {
  const h = page();
  await h.press('00000000-0000-4000-8000-000000000001', 'STORAGE_FULL');
  h.state.ownership = { charId: CHAR, revision: 2, actions: { startFarm: false, stopFarm: false }, actionBlockers: { startFarm: 'WORLD_MAP_BUSY' } };
  h.stream();
  assert.equal(h.notice(), 'BLOCKER:WORLD_MAP_BUSY');
  h.context.StateDelta.syncAutomationControls(h.state, { query: h.query, taskInProgress: () => false, message: String, rejected: true });
  assert.equal(h.notice(), '連線名額已滿，稍後自動重試');
});

test('沒有被拒過的待機：行為不變（沒有 standbyReason ＝ 空白；有就顯示表上的白話）', () => {
  const h = page();
  h.stream();
  assert.equal(h.notice(), '');
  h.state.derived = { ...h.state.derived, standbyReason: { code: 'STORAGE_FULL', at: 1 } };
  h.stream();
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
});

test('UNKNOWN_CLOSED／UNCERTAIN 不是「被拒」：不留住（結果未定的提示由原本的路徑處理）', async () => {
  const h = page();
  const row = { commandId: '00000000-0000-4000-8000-000000000009', charId: CHAR, action: 'world_map_teleport', status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' };
  h.context.StateDelta.commands.deliver({ command: row });
  await assert.rejects(h.context.StateDelta.settleAutomationCommand({ commandId: row.commandId, charId: CHAR },
    { isCurrent: () => true, applyController() {}, sync: h.stream, query: h.query }));
  h.stream();
  assert.equal(h.notice(), '', '結果未定不是原因');
});

// fix3（審查 MINOR）：先是 UNCERTAIN（受理但結果未定），之後才推來 REJECTED：晚到的拒絕原因同樣留住，不閃一下就被串流事件清掉。
test('UNCERTAIN 之後才到的 REJECTED：白話原因留著；再按一次之後，舊指令晚到的拒絕不再留住', async () => {
  const h = page();
  const id = '00000000-0000-4000-8000-000000000011';
  const step = { isCurrent: () => true, applyController() {}, sync: h.stream, query: h.query };
  h.context.StateDelta.commands.deliver({ command: { commandId: id, charId: CHAR, action: 'start_farm', status: 'ACCEPTED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  await assert.rejects(h.context.StateDelta.settleAutomationCommand({ commandId: id, charId: CHAR }, step));
  h.context.StateDelta.commands.deliver({ command: { commandId: id, charId: CHAR, action: 'start_farm', status: 'REJECTED', reasonCode: 'STORAGE_FULL' } });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '晚到的拒絕顯示白話原因');
  for (let i = 0; i < 3; i++) h.stream();
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '晚到的拒絕也留住，不被串流事件清掉');

  // 舊指令 UNCERTAIN → 玩家又按（新的一按）→ 舊指令才被拒：過期的結果不得留住
  const g = page();
  const old = '00000000-0000-4000-8000-000000000012', next = '00000000-0000-4000-8000-000000000013';
  const gstep = { isCurrent: () => true, applyController() {}, sync: g.stream, query: g.query };
  g.context.StateDelta.commands.deliver({ command: { commandId: old, charId: CHAR, action: 'start_farm', status: 'ACCEPTED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  await assert.rejects(g.context.StateDelta.settleAutomationCommand({ commandId: old, charId: CHAR }, gstep));
  g.context.StateDelta.commands.deliver({ command: { commandId: next, charId: CHAR, action: 'start_farm', status: 'CONFIRMED' } });
  await g.context.StateDelta.settleAutomationCommand({ commandId: next, charId: CHAR }, gstep);
  g.context.StateDelta.commands.deliver({ command: { commandId: old, charId: CHAR, action: 'start_farm', status: 'REJECTED', reasonCode: 'STORAGE_FULL' } });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  g.stream();
  assert.notEqual(g.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '新的一按之後，舊指令晚到的拒絕不得留住');
});

// fix4（review2 MINOR；中控裁定「最新一次按壓的提示不被舊結果覆寫（以 commandId 比對）」）：舊指令晚到的結果在 callback 當下就不得寫提示，
// 不是等下一次串流事件才蓋回來。
test('舊 late result 不覆寫新提示：舊指令 UNCERTAIN → 新的一按已確認 → 舊指令才被拒，畫面當下仍是新的一按的提示', async () => {
  const g = page();
  const old = '00000000-0000-4000-8000-000000000021', next = '00000000-0000-4000-8000-000000000022';
  const step = { isCurrent: () => true, applyController() {}, sync: g.stream, query: g.query };
  g.context.StateDelta.commands.deliver({ command: { commandId: old, charId: CHAR, action: 'start_farm', status: 'ACCEPTED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  await assert.rejects(g.context.StateDelta.settleAutomationCommand({ commandId: old, charId: CHAR }, step));
  g.context.StateDelta.commands.deliver({ command: { commandId: next, charId: CHAR, action: 'start_farm', status: 'CONFIRMED' } });
  await g.context.StateDelta.settleAutomationCommand({ commandId: next, charId: CHAR }, step);
  const fresh = g.notice();
  assert.equal(fresh, '遊戲伺服器已確認掛機指令', '前置：新的一按已確認');
  g.context.StateDelta.commands.deliver({ command: { commandId: old, charId: CHAR, action: 'start_farm', status: 'REJECTED', reasonCode: 'STORAGE_FULL' } });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(g.notice(), fresh, '舊指令晚到的拒絕不得在 callback 當下覆寫新的一按的提示（不靠下一次串流事件）');

  // 第一段等待裡的舊指令：新的一按之後才拿到結果，也不寫提示、不丟出拒絕給呼叫者顯示
  const h = page();
  const a = '00000000-0000-4000-8000-000000000023', b = '00000000-0000-4000-8000-000000000024';
  const hstep = { isCurrent: () => true, applyController() {}, sync: () => {}, query: h.query };
  const waitingA = h.context.StateDelta.settleAutomationCommand({ commandId: a, charId: CHAR }, hstep);
  h.context.StateDelta.commands.deliver({ command: { commandId: b, charId: CHAR, action: 'start_farm', status: 'CONFIRMED' } });
  await h.context.StateDelta.settleAutomationCommand({ commandId: b, charId: CHAR }, hstep);
  h.context.StateDelta.commands.deliver({ command: { commandId: a, charId: CHAR, action: 'start_farm', status: 'REJECTED', reasonCode: 'STORAGE_FULL' } });
  await assert.doesNotReject(waitingA, '過期的結果不丟出拒絕（呼叫者會把它寫上提示）');
  assert.equal(h.notice(), '遊戲伺服器已確認掛機指令', '舊指令的結果不覆寫新的一按');
});

test('舊指令的等待期限到了：「結果確認中」不覆寫新的一按的提示（期限是測試手動觸發的假計時器）', async () => {
  const due = [];
  const g = page({}, { setTimeout: (fn) => { due.push(fn); return due.length; }, clearTimeout: () => {} });
  const a = '00000000-0000-4000-8000-000000000031', b = '00000000-0000-4000-8000-000000000032';
  const step = { isCurrent: () => true, applyController() {}, sync: () => {}, query: g.query };
  void g.context.StateDelta.settleAutomationCommand({ commandId: a, charId: CHAR }, step);
  await new Promise((r) => setImmediate(r));
  assert.ok(due.length >= 1, '前置：舊指令有一個等待期限');
  g.context.StateDelta.commands.deliver({ command: { commandId: b, charId: CHAR, action: 'start_farm', status: 'CONFIRMED' } });
  await g.context.StateDelta.settleAutomationCommand({ commandId: b, charId: CHAR }, step);
  for (const fire of due.splice(0)) fire();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.equal(g.notice(), '遊戲伺服器已確認掛機指令', '舊指令的期限不得把新的一按的提示改成結果確認中');
});

test('UNCERTAIN 之後才到的「結果未定（已結案）」不是拒絕：顯示一次，但不留住', async () => {
  const h = page();
  const id = '00000000-0000-4000-8000-000000000014';
  const step = { isCurrent: () => true, applyController() {}, sync: h.stream, query: h.query };
  h.context.StateDelta.commands.deliver({ command: { commandId: id, charId: CHAR, action: 'start_farm', status: 'ACCEPTED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  await assert.rejects(h.context.StateDelta.settleAutomationCommand({ commandId: id, charId: CHAR }, step));
  h.context.StateDelta.commands.deliver({ command: { commandId: id, charId: CHAR, action: 'start_farm', status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.notEqual(h.notice(), '', '結案的提示有寫出');
  h.stream();
  assert.equal(h.notice(), '', '結果未定不是原因，不留住');
});
