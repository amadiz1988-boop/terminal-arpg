// W1 熱修 v2 步驟 2：瀏覽器只保留按鈕鎖（原廠：客戶端畫面鎖，收到伺服器的結果封包就解；忙碌由伺服器判斷）。
//   - 送出即鎖 #start／#stop；串流事件重畫不得提早解鎖；收到「該 commandId」的結果（HTTP 拒絕或 Native 推送）就解。
//   - 被拒顯示原因（Native 的拒絕碼走同一張白話表），角色仍在待機時串流事件不清掉（W1 smoke ②，原因只閃 9 ms）。
//   - 最新一按的提示不被舊按壓的結果覆寫（以 commandId 判定，不靠可淘汰的歷史）；頁面恢復（bfcache）重新進入舊按壓的等待不算新按壓。
//   - 舊熱修審查反例（review-sol #5、review2 #3、review4 m1／m2／m3＝C4／C5／C6，C7）在新設計仍相關者都要綠。
// 跑真的 StateDelta（state-delta.js＋state-delta-view.js＋command-tracking.js＋state-delta-commands.js）與 app.js 的真 act()／
// waitAppCommandAcrossPages／syncAutomationControls／applyStateBody。W1_HF2_DASH 可指向變異副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK } from './lib/w1-d7-native-reasons.mjs';

const unhandled = [];
process.on('unhandledRejection', (reason) => { unhandled.push(String(reason?.stack ?? reason)); });

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_HF2_DASH ? resolve(process.env.W1_HF2_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const { STANDBY_REASON_TEXT, WEB_ADMISSION_REASON_TEXT } = await import(pathToFileURL(join(DASH, 'standby-reason-text.mjs')).href);
const app = read('app.js');
const delta = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'].map(read).join('\n');
const extract = name => {
  const start = app.search(new RegExp(`\\n(async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return app.slice(start + 1, app.indexOf('\n}', start + 1) + 2);
};
const CHAR = 7;
const ID = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const CODE_LIKE = /[A-Za-z]{2,}_[A-Za-z0-9_]+/;

function page({ timers = null } = {}) {
  const nodes = new Map();
  const query = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', disabled: false, title: '' }); return nodes.get(key); };
  let nextId = 0;
  const posts = [];
  const c = vm.createContext({ console, AbortController, setTimeout: timers?.setTimeout ?? (() => ({})), clearTimeout: timers?.clearTimeout ?? (() => {}), $: query, lastState: { character: { charId: CHAR }, running: false, derived: {} },
    statCommandQueue: [], optimisticItemActions: new Map(), window: { dispatchEvent() {} }, Event: class {}, document: { activeElement: null },
    duration: () => '', taskInProgress: () => false, farmTargetBlockedMessage: value => `BLOCKER:${value}`,
    beginLatencyInteraction: () => ({}), completeLatencyInteraction() {}, reconcilePendingStatCommands() {}, settleStatIntent() {},
    statAuthoritativeState: null, statCharacterId: null, skillCommandProjections: new Map(), itemCommandObservers: new Map(),
    pendingItemCommands: new Set(), crypto: { randomUUID: () => ID(++nextId) },
    // the POST is accepted (202) and never answers the outcome: the outcome comes only from the pushed row
    api: async (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return new Promise(() => {}); } });
  c.globalThis = c;
  c.StandbyReasonText = STANDBY_REASON_TEXT;
  c.WebAdmissionReasonText = WEB_ADMISSION_REASON_TEXT;
  vm.runInContext(delta, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'renderMinimap', 'renderOnboarding',
    'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary'])
    c[name] = () => {};
  c.setAfkStatus = () => {};
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  vm.runInContext(app.slice(app.indexOf('const afkStatusSupplyPhases'), app.indexOf('// G8L-211: the only writer of the title-bar #status')), c);
  vm.runInContext('let appCommandController = null, appCommandCharId = null, appCommandPageHidden = false;\n' +
    ['syncAutomationControls', 'applyAutomationController', 'resetAppCommandScope', 'appCommandScope', 'applyStateBody', 'act',
      'deliverAppCommand', 'settleNoopAppCommand', 'rejectAppCommand', 'waitAppCommandAcrossPages'].map(extract).join('\n'), c);
  const client = c.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: c.applyStateBody, fullState: c.applyStateBody,
    reconnect: () => assert.fail('no reconnect') });
  let seq = 0, epoch = 0;
  const send = (type, f) => { seq += 1; return client.handle(type, { cid: CHAR, seq, epoch: `native.${epoch}`, f }); };
  const h = {
    c, query, posts,
    full: (phase, extra = {}) => { seq = 0; epoch += 1; return send('full', { rev: 1, phase, mode: 'PERSISTENT_IDLE', ...extra }); },
    delta: f => send('delta', f),
    notice: () => query('#automationNotice').textContent,
    locked: () => query('#start').disabled && query('#stop').disabled,
    // standby in the World Tree, Native says startFarm is allowed (the press is then judged by Native)
    standby: (reason = 'STORAGE_FULL') => {
      h.full('INV_MAINT_BLOCKED', { standbyReason: reason });
      c.applyAutomationController({ charId: CHAR, revision: 1, actions: { startFarm: true, stopFarm: false }, actionBlockers: {} });
    },
    press: async (action = 'start') => { const done = c.act(action); await flush(); return { id: ID(nextId), done }; },
    push: async (commandId, status, reasonCode) => {
      c.StateDelta.commands.deliver({ command: { commandId, charId: CHAR, action: 'world_map_teleport', status, ...(reasonCode ? { reasonCode } : {}) } });
      await flush();
    },
    stream: () => h.delta({ hp: [90 + (seq % 10), 100] }),
    hide: async () => { vm.runInContext('appCommandPageHidden = true; CommandTracking.cancelAll()', c); await flush(); },
    show: async () => { vm.runInContext('appCommandPageHidden = false; for (const o of itemCommandObservers.values()) o.resume?.()', c); await flush(); },
  };
  return h;
}
const text = code => page().c.StateDelta.knownReasonText(code); // the single plain-text table (standby reasons + teleport refusals)

test('smoke ①：開頁（full 帶 standbyReason）就顯示目前待機原因；舊 Native 沒欄位＝不顯示', () => {
  const h = page();
  h.full('INV_MAINT_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  h.full('INV_MAINT_BLOCKED', {});
  assert.equal(h.notice(), '');
});

test('smoke ②：待機中按狩獵被 Native 拒絕，原因留著（串流事件不清）；再按一次照樣送出、照樣顯示 Native 的原因', async () => {
  const h = page();
  h.standby('STORAGE_FULL');
  const first = await h.press();
  assert.equal(h.posts.length, 1);
  assert.equal(h.posts[0].body.commandId, first.id);
  await h.push(first.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  assert.equal(h.notice(), text('INVENTORY_FULL_NO_STORAGE'));
  for (let i = 0; i < 5; i++) h.stream();
  h.full('INV_MAINT_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), text('INVENTORY_FULL_NO_STORAGE'), '串流事件／重新進場不清掉拒絕原因');
  const second = await h.press();
  assert.equal(h.posts.length, 2, '第二按照樣送出（不由網頁擋）');
  assert.equal(h.notice(), '已送出，等待遊戲伺服器確認', '新的一按：上一個拒絕是歷史');
  await h.push(second.id, 'REJECTED', 'WORLD_MAP_BUSY');
  h.stream();
  assert.equal(h.notice(), text('WORLD_MAP_BUSY'));
  assert.ok(!CODE_LIKE.test(h.notice()));
});

test('按鈕鎖：送出即鎖，串流重畫不提早解；收到該 commandId 的結果才解（別的 commandId 不解）', async () => {
  const h = page();
  h.standby();
  assert.equal(h.query('#start').disabled, false);
  const one = await h.press();
  assert.equal(h.locked(), true, '送出即鎖');
  for (let i = 0; i < 3; i++) h.stream();
  h.full('INV_MAINT_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  h.c.applyAutomationController({ charId: CHAR, revision: 2, actions: { startFarm: true, stopFarm: false }, actionBlockers: {} });
  assert.equal(h.locked(), true, '串流事件／控制器重送不解鎖');
  await h.push(ID(999), 'REJECTED', 'STORAGE_FULL');
  assert.equal(h.locked(), true, '別的指令的結果不解鎖');
  await h.push(one.id, 'REJECTED', 'STORAGE_FULL');
  assert.equal(h.query('#start').disabled, false, '該指令的結果到了就解');
});

for (const [status, code] of [[409, 'farm_map_not_released'], [422, 'invalid_request_id'], [409, 'FARM_START_REQUIRES_STOP']]) {
  test(`按鈕鎖：HTTP ${status} 明確拒絕，立即走單一白話表並結案`, async () => {
    const h = page();
    h.standby();
    h.c.api = async () => { throw Object.assign(new Error(code), { status, code, payload: { admission: 'refused', code } }); };
    const press = await h.press();
    await press.done;
    assert.equal(h.query('#start').disabled, false);
    assert.equal(h.notice(), text(code), '精確比對既有單一原因表，不只檢查等待文字消失');
    if (code === 'FARM_START_REQUIRES_STOP') assert.equal(h.notice(), '掛機中，請先停止再換掛機圖');
    assert.equal(h.c.itemCommandObservers.size, 0, '確定拒絕不留下等待者');
    h.stream();
    assert.equal(h.notice(), text(code), '後續推送不清掉拒絕');
    assert.ok(!CODE_LIKE.test(h.notice()));
  });
}

// I-74（DECISIONS 2026-10-21「W3 熱修的停止取消到站開掛交給 N-HUNT-a」）：旅途中（畫面待機中）按停止，伺服器轉交 Native；
// 正式 Native 取消不了 TELEPORT 到站開掛，回 REJECTED invalid_transition。畫面顯示白話原因、不顯示已確認／已停止。
test('I-74：停止交 Native 被拒（invalid_transition），顯示單一白話表原因，不顯示「已停止」假象', async () => {
  const h = page();
  h.full('IDLE');
  h.c.applyAutomationController({ charId: CHAR, revision: 1, actions: { startFarm: true, stopFarm: true }, actionBlockers: {} });
  h.c.api = async (_url, options) => ({ executor: 'SERVER_AGENT',
    command: { commandId: JSON.parse(options.body).commandId, charId: CHAR, action: 'stop_farm', status: 'QUEUED' } });
  const stop = await h.press('stop');
  assert.equal(h.notice(), '已送出，等待遊戲伺服器確認', '受理（QUEUED）不是結果');
  assert.equal(h.locked(), true);
  await h.push(stop.id, 'REJECTED', 'invalid_transition');
  await stop.done;
  assert.equal(h.notice(), text('invalid_transition'));
  assert.ok(!/已停止|已確認/.test(h.notice()), h.notice());
  assert.equal(h.query('#stop').disabled, false, '結果到了就解鎖');
  h.stream();
  assert.equal(h.notice(), text('invalid_transition'), '串流事件不清掉拒絕原因');
  assert.ok(!CODE_LIKE.test(h.notice()));
});

test('review2 #3：舊按壓（UNCERTAIN 後仍在聽）晚到的結果不覆寫最新一按的提示，也不解最新一按的鎖', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  await h.push(a.id, 'ACCEPTED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN'); // UNCERTAIN: A keeps one observer
  const b = await h.press();
  assert.equal(h.locked(), true);
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  assert.equal(h.notice(), '已送出，等待遊戲伺服器確認', '舊結果不畫');
  assert.equal(h.locked(), true, '舊結果不解新按壓的鎖');
  await h.push(b.id, 'REJECTED', 'STORAGE_FULL');
  h.stream();
  assert.equal(h.notice(), text('STORAGE_FULL'));
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NOTHING_STORABLE');
  h.stream();
  assert.equal(h.notice(), text('STORAGE_FULL'), 'B 的拒絕不被 A 蓋掉');
});

test('review-sol #5：最新一按 UNCERTAIN 之後才被拒，原因也留著（不閃掉）', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  await h.push(a.id, 'ACCEPTED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN');
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  for (let i = 0; i < 3; i++) h.stream();
  assert.equal(h.notice(), text('INVENTORY_FULL_NO_STORAGE'));
});

test('review4 m1（C4）：頁面恢復重新進入舊按壓的等待，不覆寫最新一按的拒絕（下一個串流事件之前也不行）', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  const b = await h.press();
  await h.push(b.id, 'REJECTED', 'STORAGE_FULL');
  const before = h.notice();
  assert.equal(before, text('STORAGE_FULL'));
  await h.hide(); await h.show();
  assert.equal(h.notice(), before, '恢復入口不寫「已送出」');
  await h.push(a.id, 'CONFIRMED');
  assert.equal(h.notice(), before);
});

test('review4 m2（C5）：32 個較新的按壓之後恢復舊按壓，舊按壓不奪回「最新」', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  for (let i = 0; i < 32; i++) { const p = await h.press(); await h.push(p.id, 'REJECTED', 'STORAGE_FULL'); }
  const before = h.notice();
  await h.hide(); await h.show();
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NOTHING_STORABLE');
  h.stream();
  assert.equal(h.notice(), before);
});

test('review4 m3（C6）：第一段等待中離開過待機，結果（含 UNCERTAIN 之後的晚到拒絕）不再畫、不再留', async () => {
  for (const uncertain of [false, true]) {
    const h = page();
    h.standby();
    const a = await h.press();
    h.delta({ phase: 'AUTO_FARM', standbyReason: null });
    h.delta({ phase: 'INV_MAINT_BLOCKED', standbyReason: 'INVENTORY_FULL_NOTHING_STORABLE' });
    const before = h.notice();
    assert.equal(before, text('INVENTORY_FULL_NOTHING_STORABLE'));
    if (uncertain) await h.push(a.id, 'ACCEPTED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN');
    await h.push(a.id, 'REJECTED', 'STORAGE_FULL');
    h.stream();
    assert.equal(h.notice(), before, `uncertain=${uncertain}`);
    assert.equal(h.query('#start').disabled, false, '鎖仍要解（該 commandId 的結果到了）');
  }
});

test('review4 C7：掛機中（running）的一般重畫不讓「停止」的晚到確認失效', async () => {
  const h = page();
  h.full('AUTO_FARM', { mode: 'AUTO_FARM' });
  h.c.applyAutomationController({ charId: CHAR, revision: 1, actions: { startFarm: false, stopFarm: true }, actionBlockers: {} });
  const stop = await h.press('stop');
  await h.push(stop.id, 'ACCEPTED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN');
  h.stream(); h.stream();
  await h.push(stop.id, 'CONFIRMED');
  assert.equal(h.notice(), '遊戲伺服器已確認掛機指令');
});

test('離開待機（掛機／補給）清掉拒絕原因；之後回到待機只顯示 Native 的目前原因', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  assert.equal(h.notice(), text('INVENTORY_FULL_NO_STORAGE'));
  h.delta({ phase: 'AUTO_FARM', standbyReason: null });
  assert.equal(h.notice(), '');
  h.delta({ phase: 'INV_MAINT_BLOCKED', standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), text('STORAGE_FULL'));
});

test('期限到（60 秒沒結果）：解鎖、顯示結果確認中，觀察者繼續等；之後的結果照樣畫（期限不等於失敗）', async () => {
  const pending = [];
  const h = page({ timers: { setTimeout: (fn, ms) => { pending.push({ fn, ms }); return pending.length; }, clearTimeout: id => { if (pending[id - 1]) pending[id - 1].fn = null; } } });
  h.standby();
  const a = await h.press();
  assert.equal(h.locked(), true);
  for (const timer of pending.splice(0)) timer.fn?.();
  await flush();
  assert.equal(h.query('#start').disabled, false, '期限到就解鎖（不讓按鈕永遠鎖住）');
  assert.equal(h.notice(), h.c.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING);
  await h.push(a.id, 'REJECTED', 'STORAGE_FULL');
  h.stream();
  assert.equal(h.notice(), text('STORAGE_FULL'), '晚到的拒絕仍是這一按的結果');
});

test('standbyReason 只收字串：數字／物件／陣列不進 model（不是目前原因）', () => {
  for (const value of [5, {}, [], true]) {
    const h = page();
    h.full('INV_MAINT_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    h.full('INV_MAINT_BLOCKED', { standbyReason: value });
    assert.equal(h.c.lastState.derived.standbyReason, null, JSON.stringify(value));
  }
});

test('MINOR 1：舊按壓的 deadline 不重畫、不覆寫新按壓已留住的拒絕提示', async () => {
  const pending = [];
  const h = page({ timers: { setTimeout: (fn, ms) => { const timer = { fn, ms }; pending.push(timer); return timer; }, clearTimeout: timer => { if (timer) timer.fn = null; } } });
  h.standby();
  const a = await h.press();
  const oldDeadline = pending.find(timer => timer.ms === 60_000);
  assert.equal(typeof oldDeadline?.fn, 'function', 'A 的真 command bus 期限計時器已建立');
  const b = await h.press();
  await h.push(b.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  const before = h.notice();
  assert.equal(before, text('INVENTORY_FULL_NO_STORAGE'));
  oldDeadline.fn();
  await flush();
  assert.equal(h.notice(), before, '舊 deadline 不得把 B 的拒絕畫成結果確認中');
  assert.equal(h.query('#start').disabled, false);
  await h.push(a.id, 'REJECTED', 'STORAGE_FULL');
  h.stream();
  assert.equal(h.notice(), before, 'A 期限後的結果也不能奪回提示');
});

test('MINOR 1：按鈕鎖只屬於原角色，換角不繼承；同角色數字字串仍鎖住', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  const state = h.c.lastState;
  assert.equal(h.c.StateDelta.pressLocked(state), true);
  assert.equal(h.c.StateDelta.pressLocked({ ...state, character: { charId: String(CHAR) } }), true);
  assert.equal(h.c.StateDelta.pressLocked({ ...state, character: { charId: CHAR + 1 } }), false, 'B 不得被 A 的按鈕鎖鎖住');
  await h.push(a.id, 'REJECTED', 'STORAGE_FULL');
});

test('MINOR 1：換角清除 held 拒絕原因，換回原角色也不能復活', async () => {
  const h = page();
  h.standby();
  const a = await h.press();
  await h.push(a.id, 'REJECTED', 'INVENTORY_FULL_NO_STORAGE');
  const state = h.c.lastState;
  assert.equal(h.c.StateDelta.heldPressNotice(state, false), text('INVENTORY_FULL_NO_STORAGE'));
  assert.equal(h.c.StateDelta.heldPressNotice({ ...state, character: { charId: CHAR + 1 } }, false), undefined, 'B 不畫 A 的 held');
  assert.equal(h.c.StateDelta.heldPressNotice(state, false), undefined, '回 A 不復活舊 held');
});

test('全程沒有 unhandled rejection', async () => {
  await flush();
  assert.deepEqual(unhandled, []);
});
