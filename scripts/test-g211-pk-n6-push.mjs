// G8L-211 PK-N6（雙來源剩兩件）：傳送冷卻到期與掛機目標圖的顯示只有 Native 推送一個來源。
// 規則：Native 在 PHASE 位元推 f.tpAt（伺服器 epoch 秒）；Web 有這欄就 0 句冷卻 SQL、抵達後不讀 /api/farm-map-availability，
// 倒數用伺服器時鐘（roServerTime）換算；舊 Native 沒帶就走原本那一句讀法一次。掛機目標：顯示只看 grind.map，玩家意圖另一個函式。
// 期望出處：E:/codex-task-data/g211-poll-audit/PACKAGES.md:102-106、AUDIT.md:63（W-C-08）、:126（F-64、F-66）。
// N6_ROOT 可指向變異副本（內含 ops/ro-stack/…）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createContext } from 'node:vm';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runClassicAppInContext } from './lib/classic-app-fixture.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const root = process.env.N6_ROOT ? resolve(process.env.N6_ROOT) : here;
const stack = join(root, 'ops/ro-stack');
const read = file => readFileSync(join(stack, file), 'utf8').replaceAll('\r\n', '\n');
const dash = read('dashboard.mjs'), app = playerPageSource().replaceAll('\r\n', '\n');
const bust = process.env.N6_ROOT ? `?r=${Date.now()}` : '';
const { worldMapTeleportDecision, worldMapTeleportCost } =
  await import(pathToFileURL(join(here, 'ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs')));
const { createPushReadModel } = await import(pathToFileURL(join(stack, 'dashboard-push-read-model.mjs')) + bust);
const { resolveFarmIntent } = await import(pathToFileURL(join(stack, 'persistent-agent/web-canary.mjs')) + bust);
const StateDelta = globalThis.StateDelta; // loaded by dashboard-push-read-model.mjs (state-delta.js of the same tree)

const between = (text, a, b) => {
  const i = text.indexOf(a), j = text.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, `source boundary: ${a}`);
  return text.slice(i, j);
};
const fn = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app.js 缺 ${name}`);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};

// ---- 1 伺服器端：世界地圖開窗的冷卻 ----
const availabilitySource = between(read('persistent-agent/player-world-map-projection.mjs'), 'async function playerWorldMapAvailability(', '\n  return playerWorldMapAvailability;');
const farmRow = { map: 'moc_fild01', name: '田野', kind: 'farm', minLevel: 30 };
const townRow = { map: 'g8l_hub', name: '世界樹', kind: 'town', minLevel: 1 };
const NATIVE = { baseLevel: 50, zeny: 5_000_000, map: 'prontera' };
async function availability({ push, dbCooldown = '0', now = Date.now() }) {
  const queries = [];
  const get = vm.runInNewContext(availabilitySource + '\nplayerWorldMapAvailability', {
    sql: async text => { queries.push(text); return dbCooldown; },
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: 'prontera', phase: 'IDLE', x: 1, y: 1 }),
    pushReadModel: { snapshot: () => push, savePoint: () => ({ map: 'g8l_hub', x: 200, y: 170 }) },
    worldMapTownFlagMaps: new Set(['prontera']), worldMapTeleportDecision, worldMapTeleportCost,
    playerWorldMapProjection: { farmRows: new Map([[farmRow.map, farmRow]]), townRows: new Map([[townRow.map, townRow]]),
      worldMap: {}, destinationList: [] },
    Date: { now: () => now }, Number, String, Math,
  });
  return { result: await get({ accountId: 1, characterId: 7 }), queries };
}

test('開窗：Native 推了冷卻到期（f.tpAt）→ 0 句冷卻 SQL，按鈕與剩餘秒數照推送值', async () => {
  const now = 1_800_000_000_000;
  const { result, queries } = await availability({ push: { ...NATIVE, teleportAvailableAt: now / 1000 + 40 }, dbCooldown: '0', now });
  assert.deepEqual(queries, []);
  assert.equal(result.maps[0].buttonState, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.equal(result.maps[0].cooldownRemaining, 40);
  assert.equal(result.player.availableAt, now / 1000 + 40);
});

test('開窗：推送值 0（沒有冷卻）也是推送值，0 句 SQL，DB 的舊到期時間不介入', async () => {
  const now = 1_800_000_000_000;
  const { result, queries } = await availability({ push: { ...NATIVE, teleportAvailableAt: 0 }, dbCooldown: String(now / 1000 + 50), now });
  assert.deepEqual(queries, []);
  assert.equal(result.maps[0].buttonState, 'AVAILABLE');
});

test('舊 Native 相容：沒帶 tpAt（缺／null／字串／NaN／原型鍵）→ 走原本那一句 char_reg_num，一次', async () => {
  const now = 1_800_000_000_000;
  for (const push of [NATIVE, { ...NATIVE, teleportAvailableAt: null }, { ...NATIVE, teleportAvailableAt: undefined },
    { ...NATIVE, teleportAvailableAt: '1800000040' }, { ...NATIVE, teleportAvailableAt: NaN }, { ...NATIVE, teleportAvailableAt: false },
    { ...NATIVE, teleportAvailableAt: '' }, { ...NATIVE, teleportAvailableAt: 'toString' }, { ...NATIVE, teleportAvailableAt: '__proto__' },
    { ...NATIVE, teleportAvailableAt: 'constructor' }, { ...NATIVE, teleportAvailableAt: 1.5 }]) {
    const { result, queries } = await availability({ push, dbCooldown: String(now / 1000 + 30), now });
    assert.equal(queries.length, 1, JSON.stringify(push));
    assert.match(queries[0], /world_teleport_available_at/);
    assert.equal(result.maps[0].cooldownRemaining, 30);
  }
});

// ---- 2 推送鏡像：伺服器端拿得到 f.tpAt ----
test('推送鏡像 snapshot 帶出 f.tpAt；沒推就沒有這欄', () => {
  let f = { map: 'prontera', tpAt: 1_800_000_040 };
  const model = createPushReadModel({ mirror: () => ({ f, epoch: 1, seq: 1 }) });
  assert.equal(model.snapshot({ characterId: 7 }).teleportAvailableAt, 1_800_000_040);
  f = { map: 'prontera' };
  assert.equal(model.snapshot({ characterId: 7 }).teleportAvailableAt, undefined);
});

// ---- 3 瀏覽器：投影與伺服器時鐘倒數 ----
test('state-delta 投影：f.tpAt 只收整數，進 derived.teleportAvailableAt', () => {
  assert.equal(StateDelta.project({ tpAt: 1_800_000_040 }, 7).derived.teleportAvailableAt, 1_800_000_040);
  assert.equal(StateDelta.project({ tpAt: 0 }, 7).derived.teleportAvailableAt, 0);
  for (const tpAt of [undefined, null, '1800000040', 1.5, NaN, false, ''])
    assert.equal('teleportAvailableAt' in StateDelta.project({ tpAt }, 7).derived, false, String(tpAt));
});

test('倒數用伺服器時鐘換算，手機時鐘偏一小時也對；缺推送或缺時鐘回 null（舊讀法）', () => {
  const serverMs = 1_800_000_000_000, clock = { serverMs, localMs: 500 };
  const realNow = Date.now;
  Date.now = () => serverMs + 3_600_000; // 手機時鐘快一小時
  try {
    assert.equal(StateDelta.teleportCooldownLeft({ teleportAvailableAt: serverMs / 1000 + 45 }, clock, 5500), 40);
    assert.equal(StateDelta.teleportCooldownLeft({ teleportAvailableAt: serverMs / 1000 + 45 }, clock, 50_500), 0, '到期後 0，不出現負數');
    assert.equal(StateDelta.teleportCooldownLeft({ teleportAvailableAt: 0 }, clock, 5500), 0);
  } finally { Date.now = realNow; }
  assert.equal(StateDelta.teleportCooldownLeft({}, clock, 5500), null);
  assert.equal(StateDelta.teleportCooldownLeft({ teleportAvailableAt: serverMs / 1000 }, null, 5500), null);
  assert.equal(StateDelta.teleportCooldownLeft({ teleportAvailableAt: serverMs / 1000 }, { serverMs }, 5500), null);
  assert.equal(StateDelta.teleportCooldownLeft(undefined, clock, 5500), null);
});

test('世界地圖按鈕倒數吃推送；舊 Native 仍用開窗快照', () => {
  const c = createContext({ farmMapAvailabilityLoadedAt: 0, Date: { now: () => 10_000 }, Math, Number });
  c.globalThis = c;
  vm.runInContext(`let lastState = null;\n${fn('worldMapCooldownLeft')}\nglobalThis.left = worldMapCooldownLeft;\nglobalThis.setState = s => { lastState = s; };`, c);
  const row = { buttonState: 'WORLD_MAP_TELEPORT_COOLDOWN', cooldownRemaining: 30 };
  c.StateDelta = { teleportCooldownLeft: derived => Number.isSafeInteger(derived?.teleportAvailableAt) ? 12 : null };
  c.setState({ derived: { teleportAvailableAt: 1 } });
  assert.equal(c.left(row), 12);
  c.setState({ derived: {} });
  assert.equal(c.left(row), 20, '舊 Native：快照 30 秒減掉開窗後 10 秒');
  assert.equal(c.left({ buttonState: 'AVAILABLE' }), 0);
});

// ---- 4 抵達後（W-C-08）：有推送就不讀 ----
function arrivalWaiter({ pushed }) {
  const reads = [], nodes = new Map();
  const $ = key => { if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key); };
  const context = createContext({ console, crypto, AbortController, Response, setTimeout, clearTimeout, $,
    performance: { now: () => 5500 }, stateStreamSession: { isTaken: () => false, generation: () => 1 },
    fetch: async url => { reads.push(String(url)); return new Response(JSON.stringify({ player: {} }), { status: 200, headers: { 'content-type': 'application/json' } }); } });
  context.globalThis = context;
  loadDashboardCore({ files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context });
  context.StateDelta.commands = context.StateDelta.createCommandBus({ setTimer: () => 1, clearTimer: () => {} });
  if (pushed) context.roServerTime = { serverMs: 1_800_000_000_000, localMs: 500 };
  const derived = pushed ? { teleportAvailableAt: 1_800_000_040 } : {};
  const api = runClassicAppInContext(`let lastState = {character: {charId: 7}, derived: ${JSON.stringify(derived)}},
    farmMapAvailabilityData = {maps: [{map: 'moc_fild01', name: '田野'}], towns: [], player: {phase: 'IDLE'}}, farmMapAvailabilityLoadedAt = 0;
    const pushedStateWaiters = new Set(); let worldMapTravelLifetime = new AbortController();
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${between(app, 'const statCommandQueue = [];', '\nfunction trackStatIntent(')}
    ${fn('settlePushedStateWaiters')}
    ${fn('pushedPlayerView')}
    async ${fn('waitForWorldMapAuthority')}
    ({wait: waitForWorldMapAuthority, settle: settlePushedStateWaiters,
      arrive(map) {lastState = {...lastState, derived: {...lastState.derived, map, runtimePhase: 'AUTO_FARM'}};},
      switchCharacter() {lastState = {...lastState, character: {charId: 8}};}})`, context, app);
  return Object.assign(api, { reads });
}
const flush = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise(r => setImmediate(r)); };

test('抵達：Native 有推冷卻 → 不讀 /api/farm-map-availability，回傳推送的地圖與相位', async () => {
  const w = arrivalWaiter({ pushed: true });
  const pending = w.wait(({ player }) => player.currentMap === 'moc_fild01', 30000, { commandId: 'n6-1', charId: 7 });
  await flush();
  w.arrive('moc_fild01');
  w.settle();
  const arrival = await pending;
  assert.deepEqual(w.reads, []);
  assert.equal(arrival.player.currentMap, 'moc_fild01');
  assert.equal(arrival.player.phase, 'AUTO_FARM');
  assert.equal(arrival.maps[0].name, '田野', '名稱用開窗時已有的目錄');
});

test('抵達：有推送但結果到時已換角色 → COMMAND_SCOPE_STALE，不讀也不回傳舊角色的資料', async () => {
  const w = arrivalWaiter({ pushed: true });
  const pending = w.wait(({ player }) => player.currentMap === 'moc_fild01', 30000, { commandId: 'n6-3', charId: 7 });
  await flush();
  w.arrive('moc_fild01');
  w.settle();
  w.switchCharacter(); // 同一個同步段：resolve 之後、續行之前
  await assert.rejects(pending, /COMMAND_SCOPE_STALE/);
  assert.deepEqual(w.reads, []);
});

test('抵達：舊 Native 沒推冷卻 → 照舊讀一次（不輪詢）', async () => {
  const w = arrivalWaiter({ pushed: false });
  const pending = w.wait(({ player }) => player.currentMap === 'moc_fild01', 30000, { commandId: 'n6-2', charId: 7 });
  await flush();
  w.arrive('moc_fild01');
  w.settle();
  await pending;
  assert.deepEqual(w.reads, ['/api/farm-map-availability']);
});

// ---- 5 掛機目標圖：顯示目標 vs 玩家意圖 ----
test('顯示目標只看 Native 推送的 grind.map，沒有就不顯示', () => {
  assert.equal(StateDelta.farmTargetDisplay({ grind: { map: 'prt_fild06' } }), 'prt_fild06');
  for (const f of [{}, { grind: null }, { grind: { map: '' } }, { grind: { map: 7 } }, undefined,
    { grind: null, grindTarget: { mapId: 'moc_fild01', source: 'PLAYER_OVERRIDE' } }, { grind: null, targetMap: 'moc_fild01' }])
    assert.equal(StateDelta.farmTargetDisplay(f), undefined, '玩家意圖（grind-target 檔）不當顯示值：' + JSON.stringify(f));
  assert.equal(StateDelta.farmTargetDisplay({ grind: { map: 'prt_fild06' }, grindTarget: { mapId: 'moc_fild01' } }), 'prt_fild06');
  assert.equal(StateDelta.project({ grind: { map: 'prt_fild06' } }, 7).derived.grindMap, 'prt_fild06');
  assert.equal('grindMap' in StateDelta.project({ grind: null }, 7).derived, false, 'null 不清掉畫面上的目標');
  let f = { grind: { map: 'moc_fild01' } };
  const model = createPushReadModel({ mirror: () => ({ f, epoch: 1, seq: 1 }) });
  assert.equal(model.snapshot({ characterId: 7 }).grindMap, 'moc_fild01');
});

test('玩家意圖（控制用）照舊：PLAYER_OVERRIDE 先於 Native 舊 target_map，控制語意不變', () => {
  const intent = resolveFarmIntent({ stateRow: { agentMode: 'AUTO_FARM', targetMap: 'prt_fild06' },
    grindTarget: { mapId: 'moc_fild01', source: 'PLAYER_OVERRIDE' } });
  assert.equal(intent.targetMap, 'moc_fild01');
  // 控制路徑（start_farm 指令、adopt 判斷）只吃意圖；意圖不從推送的顯示值來。
  assert.match(between(dash, 'async function readCharacterControllerStatus(', 'const status = createControllerStatus({'),
    /farmTarget = resolveFarmIntent\(\{\s*stateRow,\s*grindTarget: policyTarget,/);
  assert.doesNotMatch(dash, /resolveFarmTarget|farmTargetDisplay|grindMap[^\n]*farmTarget|farmTarget[^\n]*grindMap/);
});
