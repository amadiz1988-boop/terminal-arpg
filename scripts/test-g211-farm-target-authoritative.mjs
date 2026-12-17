// G8L-211 目標顯示：「本次掛機統計」的目標只顯示 Native 權威目標（push frame grind.map），
// 不用 Web 自存的 grindTarget（正式機 R35：Native gef_dun01、Web 檔 10/15 的 pay_fild04 蘇克拉特沙漠）。
// 跑真 createDeltaClient → project → app.js applyStateBody → 真 syncGrindTargetSummary；伺服器端走真 createPushReadModel.snapshot。
// FT_DASH 可指向變異副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.FT_DASH ? resolve(process.env.FT_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const app = playerPageSource().replaceAll('\r\n', '\n');
const delta = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'].map(read).join('\n');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
const STALE = { mapId: 'pay_fild04', name: '蘇克拉特沙漠', source: 'PLAYER_OVERRIDE' }; // Web 自存、10/15 的舊值
const MAPS = { gef_dun01: { name: '吉芬地下洞穴' }, moc_fild01: { name: '蘇克拉特沙漠北' }, pay_fild04: { name: '蘇克拉特沙漠' } };

function fixture(grindTarget = STALE) {
  const nodes = new Map();
  const query = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', disabled: false, title: '' }); return nodes.get(key); };
  const c = vm.createContext({ console, AbortController, $: query, lastState: { character: { charId: 7 }, running: false, derived: {}, grindTarget },
    mapInfoData: { maps: MAPS }, setTimeout() { return {}; }, clearTimeout() {}, statCommandQueue: [], optimisticItemActions: new Map(),
    window: { dispatchEvent() {} }, Event: class {}, document: { activeElement: null, title: '' }, duration: () => '', taskInProgress: () => false,
    farmTargetBlockedMessage: value => `BLOCKER:${value}`, beginLatencyInteraction: () => ({}), completeLatencyInteraction() {},
    api: async () => assert.fail('不得重讀 API'), reconcilePendingStatCommands() {},
    appCommandController: null, appCommandCharId: null, statAuthoritativeState: null, statCharacterId: null,
    skillCommandProjections: new Map(), itemCommandObservers: new Map(), pendingItemCommands: new Set() });
  vm.runInContext(delta, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'renderMinimap', 'renderOnboarding',
    'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle'])
    c[name] = () => {};
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  vm.runInContext(app.slice(app.indexOf('const afkStatusSupplyPhases'), app.indexOf('// G8L-211: supply is a fixed part')), c);
  vm.runInContext(['syncGrindTargetSummary', 'syncAutomationControls', 'applyAutomationController', 'resetAppCommandScope', 'applyStateBody'].map(extract).join('\n'), c);
  const client = c.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: c.applyStateBody, fullState: c.applyStateBody,
    reconnect: () => assert.fail('no reconnect') });
  c.stateDeltaClient = client;
  let seq = 0, epoch = 0;
  const send = (type, f) => { seq += 1; return client.handle(type, { cid: 7, seq, epoch: `native.${epoch}`, f }); };
  return {
    c, summary: () => query('#grindTargetSummary').textContent,
    full: f => { seq = 0; epoch += 1; return send('full', { rev: 1, phase: 'COMBAT', mode: 'AUTO_FARM', ...f }); },
    delta: f => send('delta', f),
  };
}

test('Native 目標 gef_dun01 ≠ Web 自存 pay_fild04：顯示 Native 值', () => {
  const t = fixture();
  t.full({ grind: { map: 'gef_dun01' } });
  assert.equal(t.summary(), '目標：吉芬地下洞穴');
  assert.equal(t.c.lastState.grindTarget.mapId, 'pay_fild04', '自存值留著給其他功能，但不畫在畫面上');
});

test('Native 自動換圖（delta）立刻換顯示，Web 自存值不介入', () => {
  const t = fixture();
  t.full({ grind: { map: 'gef_dun01' } });
  t.delta({ grind: { map: 'moc_fild01' } });
  assert.equal(t.summary(), '目標：蘇克拉特沙漠北');
});

test('沒有 Native 目標：尚未設定，不回退到 Web 自存的別張圖', () => {
  const t = fixture();
  t.full({ grind: null });
  assert.equal(t.summary(), '目標：尚未設定');
  const none = fixture();
  none.full({});
  assert.equal(none.summary(), '目標：尚未設定');
});

test('補給途中 grind 變 null：保留最後的 Native 目標，不閃「尚未設定」', () => {
  const t = fixture();
  t.full({ grind: { map: 'gef_dun01' } });
  t.delta({ phase: 'SUPPLY_TRAVEL', grind: null });
  assert.equal(t.summary(), '目標：吉芬地下洞穴');
});

test('/api/state 的 grindTarget（Web 檔）帶舊值時，畫面仍以 derived.grindMap 為準', () => {
  const t = fixture(null);
  t.c.applyStateBody({ character: { charId: 7 }, running: true, derived: { grindMap: 'gef_dun01' }, grindTarget: STALE });
  assert.equal(t.summary(), '目標：吉芬地下洞穴');
  const stale = fixture(null);
  stale.c.applyStateBody({ character: { charId: 7 }, running: true, derived: {}, grindTarget: STALE });
  assert.equal(stale.summary(), '目標：尚未設定');
});

test('伺服器 push read model：Native frame 的 grind.map 進 derived.grindMap；null 不帶', () => {
  const frame = grind => ({ f: { rev: 3, hp: [10, 10], map: 'gef_dun01', grind }, epoch: 'e', updatedAt: 1, skills: [] });
  const account = { characterId: 7, characterName: 'x' };
  let live = frame({ map: 'gef_dun01' });
  const model = createPushReadModel({ mirror: () => live, classify: () => ({}) });
  assert.equal(model.snapshot(account).grindMap, 'gef_dun01');
  live = frame(null);
  assert.equal(model.snapshot(account).grindMap, undefined);
});

test('空字串的 grind.map 不蓋掉已有的 Native 目標', () => {
  const t = fixture();
  t.full({ grind: { map: 'gef_dun01' } });
  t.delta({ grind: { map: '' } });
  assert.equal(t.summary(), '目標：吉芬地下洞穴');
});

test('地圖名稱查不到：顯示 Native 的地圖代碼，不借 Web 自存的名稱', () => {
  const t = fixture();
  t.full({ grind: { map: 'new_dun99' } });
  assert.equal(t.summary(), '目標：new_dun99');
});
