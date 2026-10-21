// W1 熱修 v2（DECISIONS「W1 熱修第四輪仍出新 MAJOR——拿掉網頁的『傳送中』守門，交給 Native」＋「W1 熱修 v2 步驟 0」選項 1）。
// 原廠：忙碌由伺服器拒絕並回訊息（clif_msg MSI_BUSY）；客戶端只有畫面鎖，不保存跨請求的持久守門。
// 這裡跑 dashboard.mjs 的真函式（以原始碼切片載入；SQL、檔案、Native 傳輸是記憶體替身），驗：
//   A. W1 smoke ②：待機中按「玩家狩獵」被 Native 拒絕後再按，不再被網頁 409 farm_relocation_in_progress 擋，第二按照樣送給 Native。
//   B. 開頁自動回城（preservePendingTeleport）：網頁不擋、不圍欄、不停農、不動上一趟的紀錄；只送一筆 world_map_teleport＋preserveTrip:true，
//      由 Native 決定（忙碌回 WORLD_MAP_BUSY）。玩家主動按的回世界樹（沒有這個旗標）行為不變、不帶 preserveTrip。
//   C. 殘留：dashboard.mjs 不再有 pendingRelocations／relocationRequests／farm_relocation_in_progress；admin-rescue 不再讀 farm.pending。
//   D. 不得有 unhandled rejection；dashboard.mjs 行數不比 main（4a0a48e52：12525）多。
// W1_HF2_STACK 可指向變異副本的 ops/ro-stack。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId }
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { W1_ACTION, buildW1CommandPayload } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, runWithHandlerNativeWaitContext }
  from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

await import('../ops/ro-stack/dashboard/supply-travel-guard.js');
const { isSupplyTravelBlocked, isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT } = globalThis.SupplyTravelGuard;

const unhandled = [];
process.on('unhandledRejection', (reason) => { unhandled.push(String(reason?.stack ?? reason)); });

const stack = resolve(process.env.W1_HF2_STACK ?? join(import.meta.dirname, '../ops/ro-stack'));
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');
const { createControllerStatus, resolveFarmTarget } = await import(pathToFileURL(join(stack, 'persistent-agent/web-canary.mjs')).href);
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source seam: ${start}`);
  return source.slice(a, b);
}
// A top-level declaration ends at the first line that is exactly "}".
function topLevel(head) {
  const a = source.indexOf(`\n${head}`);
  assert.ok(a >= 0, `declaration: ${head}`);
  return source.slice(a + 1, source.indexOf('\n}\n', a) + 2);
}
const HttpError = runInNewContext(between('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const CHAR = 7, account = { accountId: 3, characterId: CHAR };
const FARM = 'pay_fild04', HUB = 'g8l_hub';
const fixtureRoot = mkdtempSync(join(process.env.G211_TEST_TMP ?? tmpdir(), 'w3-target-'));
after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
const farmRow = { kind: 'farm', farmSelectionAvailable: true, name: 'Field', landing: { x: 1, y: 2 } };
const hubRow = { kind: 'town', townTeleportAvailable: true, name: 'World Tree', landing: { x: 19, y: 16 } };

// One in-memory world: the command table (INSERT IGNORE by command id), the durable marker file, the controller read.
function world({ mode = 'PERSISTENT_IDLE', phase = 'IDLE', map = HUB, supply = false, preflight = { allowed: true }, controllerStatus = null } = {}) {
  const commands = [], admissions = [], rows = new Map(), cancels = [], grindWrites = [];
  let marker = null, revision = 40;
  const root = mkdtempSync(join(fixtureRoot, 'case-'));
  mkdirSync(join(root, String(account.accountId)));
  const targetPath = join(root, String(account.accountId), 'grind-target.json');
  const oldTarget = { mapId: 'prt_fild06', source: 'PLAYER_OVERRIDE', updatedAt: 1 };
  writeFileSync(targetPath, JSON.stringify(oldTarget));
  const readTarget = () => JSON.parse(readFileSync(targetPath, 'utf8'));
  const farmOperations = createFarmOperationLifecycle();
  const cancel = farmOperations.cancel;
  farmOperations.cancel = (...args) => { cancels.push(args[0]); return cancel(...args); };
  // controllerStatus: a fixed controller, or a function of the in-memory mode/map/revision (the real createControllerStatus per read)
  const controller = () => (typeof controllerStatus === 'function' ? controllerStatus({ mode, map, revision }) : controllerStatus) ?? ({ available: true, controller: 'SERVER_AGENT', agentMode: mode, revision,
    liveStatus: { fresh: true, map, revision }, farmTarget: { targetMap: FARM }, actions: { startFarm: true, stopFarm: true }, actionBlockers: {} });
  const context = {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    isSupplyTravelBlocked, isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT,
    pushReadModel: { snapshot: () => ({ runtimePhase: phase }) },
    HttpError, W1_ACTION, buildW1CommandPayload, createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId,
    randomUUID, farmOperations, Date, Number, String, JSON, Promise, Set, Map, Object, Array,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000, nativeSupplyPolicyCommandEnabled: supply,
    stoppableAgentModes: new Set(['AUTO_FARM']),
    farmMapEligibility: m => ({ map: { map: m }, farmable: true, farmSelectionAvailable: true }),
    playerWorldMapProjection: { farmRows: new Map([[FARM, farmRow]]), townRows: new Map([[HUB, hubRow], ['payon', { ...hubRow, name: 'Payon' }]]) },
    playerWorldMapAvailability: async () => ({ maps: [{ map: FARM, buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 0 }],
      towns: [HUB, 'payon'].map(m => ({ map: m, buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 0 })) }),
    readFarmMapSupplyPreflight: async () => preflight,
    ensureIdleFarmSupplyPolicy: async (_a, c) => c,
    nativeSupplyServicePlan: async () => ({}), loadNativeSupplyPolicy: async () => ({ enabled: true }),
    buildCanonicalFarmRules: async (_a, rules) => rules,
    mapRoutingIndex: { maps: {} }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    coordinatorDeadlineMsForRouteSteps: () => 1000,
    readFile: async () => readFileSync(targetPath, 'utf8'),
    unlink: async () => rmSync(targetPath),
    join: (...parts) => parts.join('/'), instancesRoot: root, instanceId: String,
    observationConfigCache: new Map([[`grind:${account.accountId}`, { at: Date.now(), value: oldTarget }]]),
    persistedRelocationPath: () => 'marker',
    readPersistedRelocation: async () => marker,
    writePersistedRelocation: async (_a, targetMap, kind, extra = {}) => { marker = { characterId: CHAR, targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { marker = null; },
    writeJsonAtomic: async (path, value) => {
      if (path === 'marker') marker = value;
      else if (String(path).endsWith('grind-target.json')) {
        writeFileSync(targetPath, JSON.stringify(value));
        grindWrites.push({ value, queuedBefore: commands.map(row => row.action) });
      }
    },
    readCharacterControllerStatus: async () => controller(),
    getOwnershipStatus: async () => ({ controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT' }),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 0, revision, hp: 100, runtimePhase: phase }),
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map }),
    liveStatusViewOf: (_c, row) => ({ fresh: true, map, revision: row?.revision }),
    readAgentStateRow: async () => ({ revision }),
    awaitLiveRevision: async () => true,
    getOwnershipCommand: async (_a, _c, id) => {
      if (!rows.has(id)) throw new HttpError(404, 'command_not_found');
      return rows.get(id);
    },
    queueOwnershipCommand: async (_a, _c, command, payload = null) => {
      admissions.push(command);
      await context.onInsert?.(readTarget(), await context.readGrindTarget(account));
      const commandId = command.commandId ?? randomUUID();
      if (!rows.has(commandId)) {
        const row = { ...command, charId: CHAR, commandId, payload: payload && JSON.parse(JSON.stringify(payload)), status: 'QUEUED' };
        rows.set(commandId, row); commands.push(row);
      }
      return rows.get(commandId);
    },
    queueArrivedFarmActivation: async (a, pending, rev) => context.queueOwnershipCommand(a, CHAR,
      { action: 'start_farm', expectedRevision: rev, commandId: pending.activation.commandId }),
    waitForResetCommand: async (_a, _c, id) => {
      assertHandlerNativeWaitAllowed('waitForResetCommand');
      mode = 'PERSISTENT_IDLE'; phase = 'IDLE'; revision += 1;
      return Object.assign(rows.get(id), { status: 'CONFIRMED', resultingRevision: revision });
    },
    requestBody: async request => request.body,
    json: (_, statusCode, body) => ({ statusCode, body }),
  };
  const code = [
    // W3-HF4 seams (grind-target commit section, may-be-stored mark); absent before fix4
    source.includes('\nconst grindTargetCommits = ') ? 'const grindTargetCommits = new Map();' : '',
    ...['function normalizeGrindTarget(', 'function grindTargetGeneration(', 'async function commitGrindTarget(', 'function commandMayBeStored(']
      .map(head => source.includes(`\n${head}`) ? topLevel(head) : ''),
    topLevel('async function readGrindTarget('),
    'globalThis.readGrindTarget = readGrindTarget;',
    topLevel('function refuseWhileSupplying('),
    topLevel('async function farmSelectionActivation('),
    between('const teleportRequests = createTeleportRequestDedupe();', '\nasync function queuePlayerWorldMapTeleport('),
    // W3-HF2 helper; absent in the pre-fix source (so the pre-fail run measures behaviour, not a missing seam)
    source.includes('\nasync function adoptWorldMapFarmTarget(') ? topLevel('async function adoptWorldMapFarmTarget(') : '',
    topLevel('async function queuePlayerWorldMapTeleport('),
    topLevel('async function queueCanaryAutomation('),
    `const worldMapRoute = async (request, response, url, account) => {${between(
      "    if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {", "    if (url.pathname === '/api/saved-town'")}};`,
    '({ queueCanaryAutomation, worldMapRoute, manualAdmissions: charId => manualRainbowAdmissions.get(charId) })',
  ].join('\n');
  const api = runInNewContext(code, context);
  return {
    context, commands, admissions, rows, cancels, grindWrites, readTarget, oldTarget, targetPath, marker: () => marker, setMarker: value => { marker = value; },
    manualAdmissions: () => api.manualAdmissions(CHAR),
    reject: (id, reasonCode) => Object.assign(rows.get(id), { status: 'REJECTED', reasonCode }),
    hunt: commandId => api.queueCanaryAutomation(account, controller(), { action: 'start', commandId }),
    stop: commandId => api.queueCanaryAutomation(account, controller(), { action: 'stop', commandId }),
    hub: body => {
      const run = () => api.worldMapRoute({ method: 'POST', body }, {}, { pathname: '/api/world-map-teleport' }, account);
      return body.preservePendingTeleport === true ? runWithHandlerNativeWaitContext({ mode: 'test' }, run) : run();
    },
  };
}
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));

// W3-HF2: historical statistics are display data, never the start/stop authority.
// These tests prove Web admission/forwarding only, not Native cancellation or a live arrival.
function nativeController({ mode = 'PERSISTENT_IDLE', farmRunning = true, map = FARM, farmTarget = { targetMap: FARM }, revision = 40 } = {}) {
  return createControllerStatus({ charId: CHAR,
    stateRow: { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      runtimeState: 'ACTIVE', agentMode: mode, agentEnabled: true, revision },
    rollout: { allowed: true }, farmTarget,
    liveStatus: { available: true, resident: true, fresh: true, map, phase: 'IDLE', revision },
    farmRunning, farmSession: { sessionId: 'old-life-session', status: 'ACTIVE',
      startId: 1245582, stopId: null } });
}

test('W3-HF2 舊 START 無 STOP、即時 PERSISTENT_IDLE：真 controller 不得在 INSERT 前拒絕狩獵', async () => {
  const status = nativeController();
  const w = world({ map: FARM, controllerStatus: status });
  const id = randomUUID();
  const result = await outcome(w.hunt(id));
  assert.equal(result.error, undefined, `歷史統計不能拒絕：${result.error?.message}`);
  assert.equal(result.value.command.commandId, id);
  assert.deepEqual(w.commands.map(row => row.action), ['start_farm']);
  assert.equal(status.farmRunning, true, '統計照樣顯示（只顯示、不擋）');
});

for (const mode of ['PERSISTENT_IDLE', 'AUTO_FARM', 'NAVIGATING']) {
  test(`W3-HF2 ${mode}：開始／停止不以歷史統計或另一份 Web mode 守門替 Native 裁定`, () => {
    const status = nativeController({ mode });
    assert.equal(status.actions.startFarm, true, '開始忙碌由 Native 拒絕');
    assert.equal(status.actions.stopFarm, true, '停止由 Native 冪等處理');
    assert.equal(status.actionBlockers.startFarm, undefined);
    assert.equal(status.actionBlockers.stopFarm, undefined);
  });
}

// 選掛機圖傳送（帶 farmRules）：玩家的掛機目標同步成該圖，與 Native 到站開掛的 farmRules.targetMap 一致。
// W3-HF3：先提交目標再 INSERT；依 DECISIONS「M2 補充裁定」，只在同請求入列失敗時還原，Native 拒絕保留選擇。
for (const entry of ['rainbow-idle', 'rainbow-farming', 'supply-branch']) {
  test(`W3-HF2 ${entry}：選圖後掛機目標同步成該圖，真 resolveFarmTarget 不再被舊 PLAYER_OVERRIDE 壓住`, async () => {
    const mode = entry === 'rainbow-farming' ? 'AUTO_FARM' : 'PERSISTENT_IDLE';
    // the manual path reads the controller with includeFarmTarget:false, so farmTarget is null there
    const w = world({ mode, supply: entry === 'supply-branch',
      preflight: entry === 'supply-branch' ? { allowed: false, reason: 'SUPPLY_REQUIRED' } : { allowed: true },
      controllerStatus: now => nativeController({ ...now, farmTarget: null }) });
    await w.context.queueManualRainbowIntent(account, FARM, 'farm', randomUUID());
    // farming: the manual press stops first (Native CONFIRMED in this double), then teleports from standby
    const queued = entry === 'supply-branch' ? 'prepare_farm_switch' : 'world_map_teleport';
    assert.equal(w.commands.at(-1).action, queued);
    assert.equal(w.grindWrites.length, 1, '選圖寫一次掛機目標');
    const written = w.grindWrites[0];
    assert.equal(written.queuedBefore.includes(queued), false, 'Native 可以在 INSERT 當下完成：之前就必須寫好新目標');
    assert.equal(written.value.mapId, FARM);
    assert.equal(written.value.source, 'PLAYER_OVERRIDE');
    const target = resolveFarmTarget({ stateRow: { agentMode: 'PERSISTENT_IDLE', targetMap: 'prt_fild06' }, grindTarget: written.value });
    assert.equal(target.targetMap, FARM, '畫面目標＝實際去的圖');
  });
}

test('W3-HF3 狩獵既有目標不改政策', async () => {
  const hunt = world();
  await hunt.hunt(randomUUID());
  assert.equal(hunt.commands.at(-1).action, 'world_map_teleport');
  assert.equal(hunt.grindWrites.length, 0, '預設政策目標不被改成 PLAYER_OVERRIDE');
});

for (const supply of [false, true]) {
  test(`W3-HF3 M2 supply=${supply}：入列失敗同步還原舊目標與快取`, async () => {
    const w = world({ supply, preflight: supply ? { allowed: false, reason: 'SUPPLY_REQUIRED' } : { allowed: true },
      controllerStatus: now => nativeController({ ...now, farmTarget: null }) });
    const refusal = new HttpError(409, 'WORLD_MAP_TELEPORT_COOLDOWN', 0, '', 'refused');
    w.context.queueOwnershipCommand = async () => {
      assert.equal(w.readTarget().mapId, FARM, '失敗也必須曾先提交目標');
      assert.equal((await w.context.readGrindTarget(account)).mapId, FARM, 'INSERT 前消費端快取已失效');
      throw refusal;
    };
    const result = await outcome(w.context.queueManualRainbowIntent(account, FARM, 'farm', randomUUID()));
    assert.equal(result.error, refusal, '保留原拒絕');
    assert.deepEqual(w.readTarget(), w.oldTarget, 'HTTP 失敗返回前同步還原原值');
    assert.equal((await w.context.readGrindTarget(account)).mapId, w.oldTarget.mapId, '還原時也清新目標快取');
    assert.equal(w.commands.length, 0);
  });

  // DECISIONS「M2 補充裁定」：保留原拒絕案例，但拒絕傳送不撤銷玩家選圖；不再要求 Native 結果入口。
  test(`W3-HF3 M2 supply=${supply}：快速 Native 第一次 state 讀到新目標；Native 拒絕與未定均保留選擇`, async () => {
    const w = world({ supply, preflight: supply ? { allowed: false, reason: 'SUPPLY_REQUIRED' } : { allowed: true },
      controllerStatus: now => nativeController({ ...now, farmTarget: null }) });
    const firstReads = [];
    w.context.onInsert = (value, projected) => firstReads.push([value.mapId, projected.mapId]);
    await w.context.queueManualRainbowIntent(account, FARM, 'farm', randomUUID());
    assert.deepEqual(firstReads, [[FARM, FARM]], '入列前檔案及真 readGrindTarget 首次投射均為新圖，不能命中舊 cache');
    const row = w.commands.at(-1);
    Object.assign(row, { status: 'ACCEPTED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' });
    assert.equal(w.readTarget().mapId, FARM, 'UNCERTAIN 不撤銷玩家選擇');
    w.reject(row.commandId, 'invalid_transition');
    assert.equal(w.readTarget().mapId, FARM, '補充裁定：Native 明確拒絕仍保留新 PLAYER_OVERRIDE');
    assert.equal((await w.context.readGrindTarget(account)).mapId, FARM);
    assert.equal(w.grindWrites.length, 1, '結果不觸發額外落檔或回退');
  });
}

for (const sameMap of [false, true]) {
  test(`W3-HF3 M2 sameMap=${sameMap}：原本無選圖檔，入列失敗仍還原不存在`, async () => {
    const w = world({ map: sameMap ? FARM : HUB,
      controllerStatus: now => nativeController({ ...now, farmTarget: null }) });
    rmSync(w.targetPath);
    const refusal = new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused');
    w.context.queueOwnershipCommand = async () => {
      assert.equal(w.readTarget().mapId, FARM);
      throw refusal;
    };
    const result = await outcome(w.context.queueManualRainbowIntent(account, FARM, 'farm', randomUUID()));
    assert.equal(result.error, refusal);
    assert.throws(w.readTarget, { code: 'ENOENT' });
    assert.equal(await w.context.readGrindTarget(account), null);
  });
}

test('W3-HF3 M1 舊 PLAYER_OVERRIDE A、實際在 B 掛機：開始拒絕，不得送 stop 或改 UUID', async () => {
  const status = nativeController({ mode: 'AUTO_FARM', map: 'prt_fild06' });
  const w = world({ mode: 'AUTO_FARM', map: 'prt_fild06', controllerStatus: status });
  const id = randomUUID();
  const result = await outcome(w.hunt(id));
  assert.equal(result.error?.message, 'FARM_START_REQUIRES_STOP');
  assert.equal(result.error?.admission, 'refused', '既有頁面用本次 UUID 合成 REJECTED 終態');
  assert.equal(w.commands.length, 0, 'B 繼續掛機；不改寫成停止、不派生 UUID');
  assert.equal(status.agentMode, 'AUTO_FARM');
  assert.equal(status.liveStatus.map, 'prt_fild06');
  assert.equal(w.grindWrites.length, 0);
});

// M1 → I-74（DECISIONS 2026-10-21「W3 熱修的停止取消到站開掛交給 N-HUNT-a」）：正式 Native b7ef86d5 的 stop_farm 取消不了
// TELEPORT 到站開掛，這裡不宣稱已取消。熱修只保證：停止一律交 Native（不再用 Web 標記回 PENDING_FARM_CANCELLED／noop 冒充
// 已停止），同 commandId 不重複入列；Native 拒絕時畫面顯示原因（test-w1-hotfix2-press-lock.mjs 的 I-74 測試）。
for (const stage of ['queued', 'confirmed-before-arrival', 'web-restarted']) {
  test(`W3-HF2 I-74 ${stage}：farm-bearing teleport 後停止交 Native、不回 Web 自判的已停止，同 commandId 不重複入列`, async () => {
    const status = nativeController({ farmRunning: false, map: HUB });
    const w = world({ controllerStatus: status });
    if (stage === 'web-restarted') {
      w.setMarker({ characterId: CHAR, targetMap: FARM, kind: 'world-map-farm', requestId: randomUUID() });
    } else {
      await w.hunt(randomUUID());
      const teleport = w.commands.find(row => row.action === 'world_map_teleport');
      assert.ok(teleport.payload.farmRules, '已把到站開掛意圖交給 Native');
      if (stage === 'confirmed-before-arrival') teleport.status = 'CONFIRMED';
    }
    const id = randomUUID();
    const result = await w.stop(id);
    assert.equal(result.command?.commandId, id, '取消 Web marker 不是 Native 的停止受理');
    assert.notEqual(result.reason, 'PENDING_FARM_CANCELLED');
    assert.equal(result.settled, undefined, '不由 Web 讀值回「沒有在掛機」');
    assert.deepEqual(w.commands.filter(row => row.action === 'stop_farm').map(row => row.commandId), [id]);
    await w.stop(id);
    assert.equal(w.commands.filter(row => row.action === 'stop_farm').length, 1);
  });
}

// W3-HF: the real departure paths must hand the saved farm to N-ARRIVE-N1.
// These are transport doubles, not a replacement Native validator or arrival simulator.
for (const supply of [false, true]) {
  for (const entry of ['rainbow-idle', 'rainbow-farming', 'hunt']) {
    test(`W3-HF ${entry}, supply=${supply}: departure carries canonical rules, never a Web arrival start`, async () => {
      const w = world({ supply, mode: entry === 'rainbow-farming' ? 'AUTO_FARM' : 'PERSISTENT_IDLE' });
      const rules = { targetMap: FARM, lootEnabled: true, survivalEnabled: true, deathRecoveryEnabled: true,
        attackDistance: 3, maxAttackDistance: 6, skillEnabled: false };
      w.context.buildCanonicalFarmRules = async (_account, requested) => ({ ...rules, ...requested });
      const id = randomUUID();
      if (entry === 'hunt') await w.hunt(id);
      else await w.context.queueManualRainbowIntent(account, FARM, 'farm', id);
      const teleport = w.commands.find(row => row.action === 'world_map_teleport');
      assert.ok(teleport, 'the real entry reaches the teleport command');
      assert.deepEqual(teleport.payload.farmRules, rules, 'N-ARRIVE-N1 needs the complete canonical farmRules at departure');
      assert.equal(teleport.commandId, id);
      assert.equal(teleport.payload.targetMap, FARM);
      assert.equal(teleport.payload.kind, 'farm');
      assert.equal(w.commands.some(row => row.action === 'start_farm'), false, 'Web does not wait for arrival or enqueue start_farm');
      if (supply) assert.deepEqual(teleport.payload.supplyPolicy, { enabled: true });
      console.log(`W3-HF farmRules bytes=${Buffer.byteLength(JSON.stringify(teleport.payload.farmRules))}`);
    });
  }
}

test('W3-HF same-map hunt still starts directly; same-map selection retains the activation id', async () => {
  const hunt = world({ map: FARM });
  await hunt.hunt(randomUUID());
  assert.deepEqual(hunt.commands.map(row => row.action), ['start_farm']);
  const selection = world({ map: FARM });
  const id = randomUUID();
  const result = await selection.context.queuePlayerWorldMapTeleport(account,
    await selection.context.readCharacterControllerStatus(), FARM, 'farm', { requestId: id });
  assert.equal(result.cost, 0);
  assert.equal(result.cooldownSeconds, 0);
  assert.equal(result.command.commandId, teleportStepCommandId(id, 'farm-activation'));
  assert.deepEqual(selection.commands.map(row => row.action), ['start_farm']);
});

test('W3-HF town departure has no farmRules; duplicate manual request does not requeue', async () => {
  const w = world();
  const id = randomUUID();
  await w.context.queueManualRainbowIntent(account, 'payon', 'town', id);
  await w.context.queueManualRainbowIntent(account, 'payon', 'town', id);
  assert.equal(w.commands.length, 1);
  assert.equal(Object.hasOwn(w.commands[0].payload, 'farmRules'), false);
});

test('A. smoke ②：待機中按狩獵被 Native 拒絕後再按，第二按照樣送給 Native（不是網頁 409）', async () => {
  const w = world();
  const first = randomUUID(), second = randomUUID();
  const one = await w.hunt(first);
  assert.equal(one.command.commandId, first, '第一按的傳送指令以按壓 id 命名');
  assert.equal(w.commands.at(-1).action, 'world_map_teleport');
  w.reject(first, 'STORAGE_FULL'); // Native 的待機原因碼（persistent_agent.cpp:13786-13800）
  const again = await outcome(w.hunt(second));
  assert.equal(again.error?.message, undefined, `第二按不得被網頁擋：${again.error?.message}`);
  assert.equal(again.value.command.commandId, second);
  assert.deepEqual(w.commands.map(row => row.action), ['world_map_teleport', 'world_map_teleport'], '兩按都送到 Native，由 Native 拒絕');
});

test('A. 第一按還沒結果就再按：網頁也不擋，兩筆都送 Native（Native 以 TP pending／STALE_REVISION 拒絕第二筆）', async () => {
  const w = world();
  await w.hunt(randomUUID());
  const again = await outcome(w.hunt(randomUUID()));
  assert.equal(again.error?.message, undefined, `不得 409：${again.error?.message}`);
  assert.equal(w.commands.length, 2);
});

test('A. 補給分支（prepare_farm_switch）被拒後再按，同樣送給 Native', async () => {
  const w = world({ supply: true, preflight: { allowed: false, reason: 'SUPPLY_REQUIRED', supplyReason: 'POTION' } });
  const first = randomUUID();
  await w.hunt(first);
  assert.equal(w.commands[0].action, 'prepare_farm_switch');
  w.reject(first, 'SUPPLY_IN_PROGRESS');
  const again = await outcome(w.hunt(randomUUID()));
  assert.equal(again.error?.message, undefined, `不得 409：${again.error?.message}`);
  assert.deepEqual(w.commands.map(row => row.action), ['prepare_farm_switch', 'prepare_farm_switch']);
});

test('A. 已在目標地圖（start_farm）被拒後再按，同樣送給 Native', async () => {
  const w = world({ map: FARM });
  const runCase = async () => w.context.queuePlayerWorldMapTeleport(account, await w.context.readCharacterControllerStatus(), FARM, 'farm', { requestId: randomUUID() });
  const one = await runCase();
  assert.equal(one.command.action, 'start_farm');
  w.reject(one.command.commandId, 'INVALID_TRANSITION');
  const again = await outcome(runCase());
  assert.equal(again.error?.message, undefined, `不得 409：${again.error?.message}`);
  assert.equal(w.commands.filter(row => row.action === 'start_farm').length, 2);
});

for (const [label, options] of [
  ['補給旅程中（AUTO_FARM／SUPPLY_BUY）', { mode: 'AUTO_FARM', phase: 'SUPPLY_BUY', map: 'prontera' }],
  ['掛機中（AUTO_FARM／COMBAT）', { mode: 'AUTO_FARM', phase: 'COMBAT', map: 'moc_fild01' }],
  ['待機（PERSISTENT_IDLE）', { map: 'prontera' }],
]) {
  test(`B. 開頁自動回城，${label}：只送一筆 world_map_teleport＋preserveTrip:true；不圍欄、不停農、不動上一趟紀錄`, async () => {
    const w = world(options);
    const earlier = { characterId: CHAR, targetMap: FARM, kind: 'world-map-farm', requestId: randomUUID() };
    w.setMarker(earlier);
    const requestId = randomUUID();
    const result = await outcome(w.hub({ mapId: HUB, requestId, commandId: requestId, preservePendingTeleport: true }));
    assert.equal(result.error?.message, undefined, `網頁不得自己擋：${result.error?.message}`);
    assert.equal(result.value.statusCode, 202);
    assert.deepEqual(w.commands.map(row => row.action), ['world_map_teleport'], '沒有 stop_farm：中斷與否由 Native 決定');
    const [row] = w.commands;
    assert.equal(row.commandId, requestId, '指令 id＝按壓 id（結果推送用它解鎖）');
    assert.deepEqual(row.payload, { targetMap: HUB, kind: 'town', anchorX: 19, anchorY: 16, preserveTrip: true });
    assert.deepEqual(w.cancels, [], '不取消上一代');
    assert.equal(w.marker(), earlier, '上一趟的 durable 紀錄原封不動');
    assert.equal(result.value.body.command.commandId, requestId);
  });
}

test('B. 開頁回城被 Native 拒絕（WORLD_MAP_BUSY）後再開頁：照樣送 Native，網頁沒有殘留守門', async () => {
  const w = world({ mode: 'AUTO_FARM', phase: 'SUPPLY_BUY', map: 'prontera' });
  const first = randomUUID();
  await w.hub({ mapId: HUB, requestId: first, commandId: first, preservePendingTeleport: true });
  w.reject(first, 'WORLD_MAP_BUSY');
  const second = randomUUID();
  const again = await outcome(w.hub({ mapId: HUB, requestId: second, commandId: second, preservePendingTeleport: true }));
  assert.equal(again.error?.message, undefined, `不得網頁擋：${again.error?.message}`);
  assert.deepEqual(w.commands.map(row => row.commandId), [first, second]);
  const replay = await w.hub({ mapId: HUB, requestId: second, commandId: second, preservePendingTeleport: true });
  assert.equal(replay.statusCode, 202, '同一按重送冪等');
  assert.equal(w.commands.length, 2, '重送不產生第二筆');
});

test('B. 開頁回城重啟後依同一指令 id 重播，仍不等 Native、不重寫', async () => {
  const w = world({ map: 'prontera' });
  const commandId = randomUUID();
  const original = { commandId, action: 'world_map_teleport', status: 'REJECTED', reasonCode: 'WORLD_MAP_BUSY' };
  w.rows.set(commandId, original);
  const reply = await w.hub({ mapId: HUB, commandId, preservePendingTeleport: true });
  assert.equal(reply.statusCode, 202);
  assert.equal(reply.body.command, original);
  assert.equal(w.commands.length, 0, 'durable replay does not enqueue again');
  assert.equal(w.admissions.length, 0, 'durable replay returns before command admission, not merely INSERT dedupe');
  assert.deepEqual(w.cancels, []);
});

test('B. 開頁回城無 id、已在世界樹、非法 id 與不可用地點：真 handler scope 都不等 Native', async () => {
  const w = world({ map: 'prontera' });
  assert.equal((await w.hub({ mapId: HUB, preservePendingTeleport: true })).statusCode, 202);
  assert.equal(w.commands.length, 1);
  assert.equal(w.commands[0].payload.preserveTrip, true);
  const hub = world();
  const already = await hub.hub({ mapId: HUB, commandId: randomUUID(), preservePendingTeleport: true });
  assert.equal(already.body.reason, 'ALREADY_ON_TARGET_MAP');
  assert.equal(hub.commands.length, 0);
  const invalid = await outcome(w.hub({ mapId: HUB, commandId: 'invalid', preservePendingTeleport: true }));
  assert.equal(invalid.error?.statusCode, 422);
  const absent = await outcome(w.hub({ mapId: 'absent', commandId: randomUUID(), preservePendingTeleport: true }));
  assert.equal(absent.error?.statusCode, 409);
  assert.equal(w.commands.length, 1, 'refusals do not write');
});

test('B. 開頁回城只到世界樹：其他城鎮帶旗標＝拒絕（沒有任何寫入）', async () => {
  const w = world({ map: 'prontera' });
  const requestId = randomUUID();
  const result = await outcome(w.hub({ mapId: 'payon', requestId, commandId: requestId, preservePendingTeleport: true }));
  assert.equal(result.error?.statusCode, 409);
  assert.equal(result.error?.admission, 'refused');
  assert.equal(w.commands.length, 0);
});

test('B. 玩家主動按回世界樹（沒有旗標）行為不變：掛機中先停再傳，payload 不帶 preserveTrip', async () => {
  const w = world({ mode: 'AUTO_FARM', phase: 'COMBAT', map: 'moc_fild01' });
  const requestId = randomUUID();
  const result = await w.hub({ mapId: HUB, requestId, commandId: requestId });
  assert.equal(result.statusCode, 202);
  assert.deepEqual(w.commands.map(row => row.action), ['stop_farm', 'world_map_teleport']);
  assert.equal(Object.hasOwn(w.commands[1].payload, 'preserveTrip'), false);
  assert.deepEqual(w.cancels, [CHAR], '主動按照舊圍欄（D3 既有行為）');
});

test('MINOR 4：手動 stop 已確認、teleport 未送時開頁回城仍送 Native，不接管另一分頁的手動意圖', async () => {
  const w = world({ mode: 'AUTO_FARM', phase: 'COMBAT', map: 'moc_fild01' });
  const stopped = Promise.withResolvers(), resume = Promise.withResolvers();
  const wait = w.context.waitForResetCommand;
  w.context.waitForResetCommand = async (...args) => {
    const receipt = await wait(...args);
    stopped.resolve(receipt);
    await resume.promise;
    return receipt;
  };
  const manualId = randomUUID(), openId = randomUUID();
  const manual = w.hub({ mapId: 'payon', requestId: manualId, commandId: manualId });
  try {
    assert.equal((await stopped.promise).status, 'CONFIRMED');
    assert.deepEqual(w.commands.map(row => row.action), ['stop_farm'], '手動傳送尚未送出');
    assert.equal(w.manualAdmissions(), 1, '另一分頁仍在兩段式手動 admission');
    const marker = w.marker();
    const opened = await outcome(w.hub({ mapId: HUB, requestId: openId, commandId: openId, preservePendingTeleport: true }));
    assert.equal(opened.error, undefined, '開頁回城不得因另一分頁手動 admission 而被 Web 拒絕');
    const opening = opened.value;
    assert.equal(opening.statusCode, 202, '開頁回城不以 Web 手動 admission 當忙碌真相');
    assert.equal(w.commands.length, 2);
    assert.equal(w.commands[1].commandId, openId);
    assert.equal(w.commands[1].payload.preserveTrip, true);
    assert.equal(w.marker(), marker, '不覆寫手動意圖檔');
    assert.deepEqual(w.cancels, [CHAR], '只有原手動按壓的 fence');
  } finally {
    resume.resolve();
    await manual;
  }
  assert.deepEqual(w.commands.map(row => row.action), ['stop_farm', 'world_map_teleport', 'world_map_teleport']);
  assert.equal(w.commands[2].commandId, manualId, '手動傳送照常送出；Native 決定接受或 STALE_REVISION');
  assert.equal(Object.hasOwn(w.commands[2].payload, 'preserveTrip'), false);
  assert.equal(w.manualAdmissions(), undefined, '手動 admission 正常收尾');
});

test('B. 相同 requestId 的開頁回城不接手動流程的 Native 等待 Promise', async () => {
  const w = world({ mode: 'AUTO_FARM', phase: 'COMBAT', map: 'moc_fild01' });
  const stopped = Promise.withResolvers(), resume = Promise.withResolvers();
  const wait = w.context.waitForResetCommand;
  w.context.waitForResetCommand = async (...args) => {
    const receipt = await wait(...args);
    stopped.resolve();
    await resume.promise;
    return receipt;
  };
  const commandId = randomUUID();
  const manual = w.hub({ mapId: HUB, commandId });
  let opening;
  try {
    await stopped.promise;
    const marker = w.marker();
    let completed = false;
    opening = outcome(w.hub({ mapId: HUB, commandId, preservePendingTeleport: true }));
    opening.then(() => { completed = true; });
    await new Promise(setImmediate);
    assert.equal(completed, true, '開頁受理不可共用仍在等 Native 的手動 Promise');
    const reply = await opening;
    assert.equal(reply.error, undefined);
    assert.equal(reply.value.statusCode, 202);
    assert.equal(reply.value.body.command.payload.preserveTrip, true);
    assert.equal(w.marker(), marker);
    assert.deepEqual(w.cancels, [CHAR]);
  } finally {
    resume.resolve();
    await manual;
    await opening;
  }
});

test('C. MINOR 2：無呼叫者的 Web 補給覆寫必須移除', () => {
  assert.equal(/\bwithDashboardSupplyPhase\b|\bdashboardSupplyWaitStages\b/.test(readFileSync(join(stack, 'persistent-agent/web-canary.mjs'), 'utf8')), false,
    '無 production 呼叫者的補給覆寫仍存在');
});

test('C. MINOR 2：無寫入者的暫緩恢復 Map 與全部讀者必須移除', () => {
  assert.equal(/\bdeferredFarmResume(?:Running)?\b/.test(source), false, 'dashboard 無寫入者的暫緩恢復 Map/讀者仍存在');
  assert.equal(/farm\.deferred/.test(readFileSync(join(stack, 'dashboard/admin-rescue.mjs'), 'utf8')), false, 'admin-rescue 仍拿到死 Map');
});

test('C. 殘留：沒有網頁的「傳送中」持久守門與其讀者', () => {
  for (const name of ['pendingRelocations', 'relocationRequests', 'farm_relocation_in_progress', 'releaseSettledTownPending', 'queueServerAgentRelocation'])
    assert.equal(source.includes(name), false, `dashboard.mjs 仍有 ${name}`);
  const rescue = readFileSync(join(stack, 'dashboard/admin-rescue.mjs'), 'utf8');
  assert.equal(/farm\.pending/.test(rescue), false, 'admin-rescue 仍讀 farm.pending');
});

test('C. 蝴蝶翅膀：沒有記憶體 pending 之後，待機中仍以磁碟上的移動意圖檔決定先停再用（PROBE-S2 行為不變）', async () => {
  const block = between('    if (Number(item.itemId) === 602 && !farmOperations.owns(charId)) {', '    // G8L-211 P-ASYNC-Q: a use takes the push mirror revision');
  for (const [persisted, stops] of [[{ targetMap: FARM }, 1], [null, 0]]) {
    const calls = [];
    const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      HttpError, item: { itemId: 602 }, charId: CHAR, account, input: {},
      farmOperations: { owns: () => false, run: async (_c, work) => work() },
      readCharacterControllerStatus: async () => ({ agentMode: 'PERSISTENT_IDLE' }),
      readPersistedRelocation: async () => persisted,
      queueCanaryAutomation: async (_a, _c, body) => { calls.push(body.action); return { command: { commandId: 'stop-1' } }; },
      waitForResetCommand: async () => ({ status: 'CONFIRMED' }),
      queueItemAction: async () => 'used' };
    const run = runInNewContext(`(async () => {\n${block}\n})()`, context);
    assert.equal(await run, 'used');
    assert.equal(calls.length, stops, JSON.stringify(persisted));
  }
});

test('C. admin-rescue：grind-target 只看自己那筆指令（沒有 farm.pending 的後續指令），被拒＝FAILED、排隊中＝PENDING', async () => {
  const { createAdminRescueTransport } = await import(pathToFileURL(join(stack, 'dashboard/admin-rescue.mjs')).href);
  for (const [status, phase] of [['REJECTED', 'FAILED'], ['QUEUED', 'PENDING'], ['UNCERTAIN', 'FAILED']]) {
    const requestId = randomUUID();
    const receipt = { action: 'grind-target', accountId: 3, phase: 'QUEUED', body: { mapId: FARM }, command: { commandId: requestId } };
    const transport = createAdminRescueTransport({
      readIdentity: async () => ({ accountId: 3, charId: CHAR, online: true }),
      readState: async () => ({ accountId: 3, revision: 9, agentMode: 'PERSISTENT_IDLE', controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT' }),
      readLive: async () => ({ fresh: true, resident: true, revision: 9, map: HUB }),
      readConfig: async () => null, readKafra: async () => null,
      readCommand: async (_a, _c, id) => ({ commandId: id, status }),
      farm: {}, audit: async () => {}, store: { read: async () => receipt, write: async () => {} },
    });
    const out = await transport.result({ adminContext: { actorAdminId: 1 }, originAllowed: true, charId: String(CHAR), requestId });
    assert.equal(out.body.state, phase, status);
  }
});

test('D. dashboard.mjs 行數不比 main（4a0a48e52：12525）多', () => {
  assert.ok(source.split('\n').length - 1 <= 12525, `lines=${source.split('\n').length - 1}`);
});

test('D. 全程沒有 unhandled rejection', async () => {
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});
