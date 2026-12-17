// W1 熱修 part2：Native full／PHASE 的 standbyReason 是目前狀態；arv 只是歷史，不推算原因。
// 跑真 createDeltaClient → project → app.js applyStateBody／mergeDashboardState → syncAutomationControls。
// W1_SH_DASH 可指向變異副本；所有原因文字走現有單一白話表。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK, NATIVE_STANDBY_REASONS } from './lib/w1-d7-native-reasons.mjs';
import { mergeFields } from '../ops/ro-stack/pa-live-projection.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_SH_DASH ? resolve(process.env.W1_SH_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const { ReasonText } = await import(pathToFileURL(join(DASH, 'reason-text.generated.mjs')).href);
const app = playerPageSource().replaceAll('\r\n', '\n');
const delta = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'].map(read).join('\n');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
const CODES = [...Object.keys(NATIVE_STANDBY_REASONS), 'WORLD_MAP_BUSY', 'WORLD_MAP_TELEPORT_COOLDOWN'];
const CODE_LIKE = /[A-Za-z]{2,}_[A-Za-z0-9_]+|^[A-Z][A-Z0-9]{3,}$/;
const plain = value => JSON.parse(JSON.stringify(value));
const history = (rc, at = 1000) => ({ cmd: null, src: 'FARM', st: 'STANDBY', rc, at });

function fixture() {
  const nodes = new Map(), titles = [];
  const query = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', disabled: false, title: '' }); return nodes.get(key); };
  const c = vm.createContext({ console, AbortController, $: query, lastState: { character: { charId: 7 }, running: false, derived: {} },
    setTimeout() { return {}; }, clearTimeout() {}, statCommandQueue: [], optimisticItemActions: new Map(), window: { dispatchEvent() {} },
    Event: class {}, document: { activeElement: null, get title() { return titles.at(-1); }, set title(label) { titles.push(label); } }, duration: () => '', taskInProgress: () => false,
    farmTargetBlockedMessage: value => `BLOCKER:${value}`, beginLatencyInteraction: () => ({}), completeLatencyInteraction() {},
    api: async () => assert.fail('不得重讀 API'), reconcilePendingStatCommands() {},
    appCommandController: null, appCommandCharId: null, statAuthoritativeState: null, statCharacterId: null,
    skillCommandProjections: new Map(), itemCommandObservers: new Map(), pendingItemCommands: new Set() });
  vm.runInContext(delta, c);
  assert.deepEqual({ ...c.ReasonText.scope('standby') }, { ...ReasonText.scope('standby') }, 'module 與頁面使用同一生成表');
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'renderMinimap', 'renderOnboarding',
    'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary'])
    c[name] = () => {};
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  vm.runInContext(app.slice(app.indexOf('const afkStatusSupplyPhases'), app.indexOf('// G8L-211: supply is a fixed part')), c);
  vm.runInContext(['syncAutomationControls', 'applyAutomationController', 'resetAppCommandScope', 'applyStateBody'].map(extract).join('\n'), c);
  const client = c.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: c.applyStateBody, fullState: c.applyStateBody,
    reconnect: () => assert.fail('no reconnect') });
  c.stateDeltaClient = client;
  let seq = 0, epoch = 0;
  const send = (type, f, cid = 7) => { seq += 1; return client.handle(type, { cid, seq, epoch: `native.${epoch}`, f }); };
  return {
    c, query, nodes, titles, send, client,
    full: (phase, extra = {}, cid = 7) => { seq = 0; epoch += 1; return send('full', { rev: 1, phase, mode: 'AUTO_FARM', ...extra }, cid); },
    delta: f => send('delta', f), notice: () => query('#automationNotice').textContent,
    gone: () => { seq += 1; return client.handle('gone', { cid: 7, seq, epoch: `native.${epoch}` }); },
  };
}

for (const entry of ['full', 'delta']) {
  test(`${entry}：每個已知原因都立即顯示同一張表白話；不要求 arv 或時間戳`, () => {
    for (const code of CODES) {
      const h = fixture();
      if (entry === 'delta') h.full('AUTO_FARM', { standbyReason: null });
      if (entry === 'full') h.full('RECOVERY_BLOCKED', { standbyReason: code });
      else h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: code });
      assert.equal(h.notice(), h.c.StateDelta.knownReasonText(code), `${entry} ${code}`);
      assert.ok(h.notice(), code);
      assert.ok(!CODE_LIKE.test(h.notice()), code);
      assert.equal(h.c.lastState.running, false);
      assert.equal(h.c.afkStatusLabel(h.c.lastState, false), '待機中');
      assert.deepEqual(plain(h.c.lastState.derived.standbyReason), { code });
      assert.ok(!Object.hasOwn(h.c.lastState, 'standbyReason'), '仍是既有提示格，不是新狀態');
      for (const label of h.titles) assert.ok(['掛機中', '補給中', '待機中'].includes(label) || label === undefined, label);
    }
    for (const [code, text] of Object.entries(NATIVE_STANDBY_REASONS)) assert.equal(fixture().c.StateDelta.knownReasonText(code), text);
  });

  test(`${entry}：null 清掉原因，即使 arv 是不同的新歷史也不能蓋回來`, () => {
    const h = fixture();
    h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '前置原因');
    const fields = { standbyReason: null, arv: history('INVENTORY_FULL_NO_STORAGE', 9000) };
    if (entry === 'full') h.full('RECOVERY_BLOCKED', fields);
    else h.delta({ phase: 'RECOVERY_BLOCKED', ...fields });
    assert.equal(h.notice(), '');
    assert.equal(h.c.lastState.derived.standbyReason, null);
  });

  test(`${entry}：未知／不合法原因不顯示，不洩漏英文或任意文字`, () => {
    for (const code of ['SOME_NEW_NATIVE_REASON', 'STORAGE_FULL_V2', 'farm_future_reason', 'X', '原樣不得外露', '', 5, {}, []]) {
      const h = fixture();
      h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
      if (entry === 'full') h.full('RECOVERY_BLOCKED', { standbyReason: code });
      else h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: code });
      assert.equal(h.notice(), '', JSON.stringify(code));
      for (const [selector, node] of h.nodes) assert.ok(!CODE_LIKE.test(String(node.textContent)), selector);
    }
  });

  test(`${entry}：舊 Native 沒欄位＝不顯示；不從歷史 arv 恢復原因`, () => {
    const h = fixture();
    h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
    const fields = { arv: history('INVENTORY_FULL_NO_STORAGE', 9999) };
    if (entry === 'full') h.full('RECOVERY_BLOCKED', fields);
    else h.delta({ phase: 'RECOVERY_BLOCKED', ...fields });
    assert.equal(h.notice(), '');
    assert.equal(h.c.lastState.derived.standbyReason, null);
  });
}

test('舊 Native 首次進場只有 arv；新的歷史 delta 也不得被當成目前原因', () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { arv: history('STORAGE_FULL') });
  assert.equal(h.notice(), '');
  h.delta({ phase: 'RECOVERY_BLOCKED', arv: history('INVENTORY_FULL_NO_STORAGE', 2000) });
  assert.equal(h.notice(), '', 'arv 是歷史，不是目前原因');
});

test('PHASE 相同也換原因；不相關 delta 缺欄位保留；明確帶 null 清掉', () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL', arv: history('INVENTORY_FULL_NO_STORAGE') });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '目前原因優先於歷史');
  h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: 'INVENTORY_FULL_NOTHING_STORABLE' });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NOTHING_STORABLE);
  h.delta({ hp: [95, 100] });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NOTHING_STORABLE, 'HP 事件不清原因');
  h.delta({ arv: history('STORAGE_FULL', 2000) });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NOTHING_STORABLE, '新 arv 不能覆蓋');
  h.delta({ standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '同相位 reason-only delta 直接更新');
  h.delta({ standbyReason: null });
  assert.equal(h.notice(), '');
});

test('重連同原因仍顯示；新 full 換角沒有欄位不沿用舊原因', () => {
  const h = fixture();
  for (let i = 0; i < 3; i++) {
    h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  }
  h.full('IDLE', {}, 99);
  assert.equal(h.notice(), '');
});

test('離開待機由 Native null 清除；回到待機不得用舊 arv 復活', () => {
  for (const phase of ['AUTO_FARM', 'SUPPLY', 'RETURN_TO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD']) {
    const h = fixture();
    h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, phase);
    h.delta({ phase, standbyReason: null, arv: history('STORAGE_FULL') });
    assert.equal(h.notice(), '', phase);
    h.delta({ phase: 'INV_MAINT_BLOCKED', standbyReason: null, arv: history('STORAGE_FULL') });
    assert.equal(h.notice(), '', `${phase} 回到無原因待機`);
    h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: 'INVENTORY_FULL_NO_STORAGE' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NO_STORAGE);
  }
});

// 10/23 D31: gone keeps Native's last reason until the next full (Web only observes).
test('supply-only 進行中不畫原因；gone 沿用 Native 原因', () => {
  for (const [leave, expected] of [
    [h => h.delta({ supply: { stage: 'storageAuto' } }), ''],
    [h => h.gone(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL],
  ]) {
    const h = fixture();
    h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
    leave(h);
    assert.equal(h.notice(), expected);
  }
});

test('舊 seq／外角色 delta 不蓋原因；同值重送冪等', () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  const f = { phase: 'RECOVERY_BLOCKED', standbyReason: null };
  assert.equal(h.client.handle('delta', { cid: 7, seq: 1, epoch: 'native.1', f }), 'dup');
  assert.equal(h.client.handle('delta', { cid: 99, seq: 2, epoch: 'native.1', f }), 'ignored');
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
  h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL);
});

test('按狩獵被拒原因優先；full／PHASE 的原因及 null 不蓋掉 heldPressNotice', async () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  const commandId = '00000000-0000-4000-8000-000000000001';
  h.c.StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'start_farm', status: 'REJECTED', reasonCode: 'INVENTORY_FULL_NO_STORAGE' } });
  await assert.rejects(h.c.StateDelta.settleAutomationCommand({ commandId, charId: 7 },
    { isCurrent: () => true, applyController() {}, sync: h.c.syncAutomationControls, query: h.query }));
  for (const standbyReason of ['STORAGE_FULL', null, 'WORLD_MAP_BUSY']) {
    h.full('RECOVERY_BLOCKED', { standbyReason });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NO_STORAGE, 'full 不蓋拒絕');
    h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason });
    assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.INVENTORY_FULL_NO_STORAGE, 'PHASE 不蓋拒絕');
  }
  h.delta({ phase: 'AUTO_FARM', standbyReason: null });
  assert.equal(h.notice(), '');
  h.delta({ phase: 'RECOVERY_BLOCKED', standbyReason: 'STORAGE_FULL' });
  assert.equal(h.notice(), NATIVE_CAPACITY_BLOCK.STORAGE_FULL, '離開待機清 held，新的目前原因可畫');
});

test('既有 blockers.startFarm 仍優先於目前待機原因', () => {
  const h = fixture();
  h.full('RECOVERY_BLOCKED', { standbyReason: 'STORAGE_FULL' });
  h.c.applyAutomationController({ charId: 7, revision: 2, actions: { startFarm: false, stopFarm: false }, actionBlockers: { startFarm: 'WORLD_MAP_BUSY' } });
  assert.equal(h.notice(), 'BLOCKER:WORLD_MAP_BUSY');
});

test('StateApply 欄位表與髒格：standbyReason 只畫 automation，null 也觸發；歷史 arv 不畫', () => {
  const ctx = vm.createContext({ setTimeout, clearTimeout });
  loadDashboardCore({files: ['state-delta', 'state-apply'], autoRequires: false, context: ctx});
  const { StateApply, StateDelta } = ctx;
  assert.equal(StateApply.classifyNativeField('standbyReason'), 'cells');
  assert.equal(StateApply.classifyNativeField('arv'), 'known');
  assert.deepEqual(plain(StateApply.NATIVE_FIELDS.standbyReason), ['derived.standbyReason']);
  let before = { character: { charId: 7 }, derived: { standbyReason: null }, running: false };
  for (const value of ['STORAGE_FULL', null]) {
    const projected = StateDelta.project({ standbyReason: value }, 7, before);
    const after = { ...before, derived: { ...before.derived, ...projected.derived } };
    const unknown = [];
    const cells = StateApply.dirtyCells(projected, before, after, { onUnknown: paths => unknown.push(...paths) });
    assert.deepEqual([...cells], ['automation']);
    assert.deepEqual(unknown, []);
    for (const key of Object.keys(projected.derived)) assert.ok(Object.hasOwn(StateApply.MODEL_CELLS, `derived.${key}`), key);
    before = after;
  }
});

test('relay 真 mergeFields 原樣保留字串／null；不由 arv 推算', () => {
  const first = mergeFields({}, { phase: 'RECOVERY_BLOCKED', standbyReason: 'STORAGE_FULL' });
  assert.equal(first.standbyReason, 'STORAGE_FULL');
  assert.equal(mergeFields(first, { hp: [5, 10] }).standbyReason, 'STORAGE_FULL');
  assert.equal(mergeFields(first, { standbyReason: null, arv: history('STORAGE_FULL') }).standbyReason, null);
});
