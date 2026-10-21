// W2 fix15 (整合預演 r3 §3、DECISIONS 2026-10-18「整合預演 r3 失敗的裁定」): a refusal that main showed with its plain reason must still
// reach the player as a refusal. fix11~13 made `admission: 'refused'` opt-in, and the hunt / rainbow-bridge refusals (and the
// Kafra / merchant / service-entry / auction / gacha ones) did not opt in, so they became "結果未定". Every site below is a refusal
// that is decided from reads before this request wrote anything; the wrapper still downgrades it once the request has written
// (intent.wrote) and never trusts it on a marked resend. No runtime, DB connection or Native executor: production source is
// cut out of dashboard.mjs and run in a vm with stubbed collaborators.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID, createHash } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import * as intentModule from '../ops/ro-stack/command-request-intent.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import * as mark from '../ops/ro-stack/command-admission-mark.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { manualTravelIntent, teleportStepCommandId } from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import { normalizeGachaIntent, prepareGachaIntent, admitGachaIntent } from '../ops/ro-stack/gacha-transaction.mjs';
import { createLiveStatusView, withDashboardSupplyPhase } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const id = () => randomUUID();
const failure = promise => promise.then(() => null, error => error);
const verdict = error => mark.admissionVerdict(error);
// What the browser would see: the production catch block and json(), exactly as dashboard.mjs runs them.
function edge() {
  const publicErrorMessage = runInNewContext(section('function publicErrorMessage(', '\nfunction ') + '\npublicErrorMessage', { Error });
  const refusalCodes = runInNewContext(section('const PLAYER_REFUSAL_CODES = ', '// The code is the message') + '\nPLAYER_REFUSAL_CODES');
  const playerRefusalCode = runInNewContext(section('function playerRefusalCode(', '// END PLAYER_REFUSAL_CODES') + '\nplayerRefusalCode', { String, PLAYER_REFUSAL_CODES: refusalCodes });
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, httpErrorStatus, codedErrorBody, publicErrorMessage, playerRefusalCode,
    console: { error() {} }, Buffer, performance, addWebLatencyDuration() {}, securityHeaders: {}, JSON,
    queueFullResponse: () => null, requestMetricUrl: new URL('http://x/api/automation'), request: { method: 'POST' },
    databaseQueueFull: () => false,
  };
  context.withAdmission = mark.withAdmission; context.admissionVerdict = mark.admissionVerdict;
  const json = runInNewContext(section('function json(response, status, body', '\nfunction requestOrigin(') + '\njson', context);
  context.json = json;
  const failed = runInNewContext('(async (response, error) => {' + section('  } catch (error) {\n    response.admissionVerdict = admissionVerdict(error);', '\n}\n\nconst dashboardServer')
    .replace('  } catch (error) {\n', '').replace(/\n  \}$/, '') + '\n})', context);
  const response = () => ({ playerCommandRoute: true, writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } });
  return {
    async send(operation, namespace = '/api/automation', options = {}) {
      const out = response();
      try {
        const reply = await createItemActionAdmission({ HttpError })(account, { commandId: id() }, operation, namespace, options);
        out.admissionVerdict = mark.admissionVerdict(reply);
        json(out, reply.status, reply.data, reply.headers);
      } catch (error) { await failed(out, error); }
      return out;
    },
  };
}

// ---- 1. hunt (開始掛機): task_already_active and the other blockers of a start -------------------------------------
function canary(overrides = {}) {
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, HttpError, W1_ACTION: { START_FARM: 'start_farm', STOP_FARM: 'stop_farm' }, farmOperations: { owns: () => true },
    farmMapEligibility: () => ({ map: { name: 'm' }, farmable: true, farmSelectionAvailable: true }),
    teleportRequestId: (value) => value, queuePlayerWorldMapTeleport: async () => { throw new Error('unexpected relocation'); },
    String, Number, ...overrides };
  return runInNewContext(section('async function queueCanaryAutomation(', '\nfunction parseNoviceCommandRow(') + '\nqueueCanaryAutomation', context);
}
const blocked = (blocker, stop) => ({ actions: { startFarm: false, stopFarm: false }, actionBlockers: stop ? { stopFarm: blocker } : { startFarm: blocker }, revision: 3,
  liveStatus: { fresh: true, map: 'prt_fild08' }, farmTarget: { targetMap: 'prt_fild08' } });

for (const blocker of ['task_already_active', 'agent_quarantined', 'not_resident', 'invalid_transition']) {
  test(`hunt: 開始掛機 refused by "${blocker}" is a refusal with its plain-reason code on the wire`, async () => {
    const run = canary();
    const out = await edge().send(() => run(account, blocked(blocker), { action: 'start', commandId: id() }));
    assert.equal(out.status, 409);
    assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
    if (blocker === 'task_already_active') assert.equal(out.payload.code, 'task_already_active', 'the page maps this code to 角色已在掛機中或正在進行其他動作');
  });
}

test('hunt: the other start refusals decided from the controller read (target, map, position) are refusals too', async () => {
  const cases = {
    farm_target_unresolved: { farmMapEligibility: () => ({ map: null }) },
    farm_map_not_farmable: { farmMapEligibility: () => ({ map: {}, farmable: false }) },
    farm_map_not_released: { farmMapEligibility: () => ({ map: {}, farmable: true, farmSelectionAvailable: false }) },
  };
  for (const [code, overrides] of Object.entries(cases)) {
    const controller = { actions: { startFarm: true }, actionBlockers: {}, revision: 3, liveStatus: { fresh: true, map: 'prt_fild08' }, farmTarget: { targetMap: 'x' } };
    const out = await edge().send(() => canary(overrides)(account, controller, { action: 'start', commandId: id() }));
    assert.equal(out.status, 409); assert.equal(out.payload.admission, 'refused', code);
  }
  const noPosition = { actions: { startFarm: true }, actionBlockers: {}, revision: 3, liveStatus: { fresh: false }, farmTarget: { targetMap: 'x' } };
  const out = await edge().send(() => canary()(account, noPosition, { action: 'start', commandId: id() }));
  assert.equal(out.payload.admission, 'refused', 'agent_position_unavailable');
});

test('hunt: a refused 停止掛機 claims nothing (the cancel that precedes it already wrote the intent marker)', async () => {
  const out = await edge().send(() => canary()(account, blocked('nothing_to_stop', true), { action: 'stop', commandId: id() }));
  assert.equal(out.status, 409);
  assert.equal(Object.hasOwn(out.payload, 'admission'), false, JSON.stringify(out.payload));
});

test('hunt: a refusal after this request wrote a command row is still 結果未定 (the wrapper downgrades it)', async () => {
  const run = canary();
  const out = await edge().send(() => { intentModule.noteWrite(); return run(account, blocked('task_already_active'), { action: 'start', commandId: id() }); });
  assert.equal(Object.hasOwn(out.payload, 'admission'), false);
});

test('hunt: on a marked resend the same refusal is settled by the durable lookup, never claimed (empty lookup = unknown)', async () => {
  let lookups = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return mark.NO_STORED_COMMAND; } });
  const error = await failure(submit(account, { commandId: id() }, () => canary()(account, blocked('task_already_active'), { action: 'start' }), '/api/automation', { resend: true }));
  assert.equal(lookups, 1); assert.equal(verdict(error), 'unknown');
});

// ---- 2. rainbow bridge: the refusals of queuePlayerWorldMapTeleport (cooldown, zeny, level, ...) -------------------
function teleport(overrides = {}) {
  const row = { kind: 'farm', farmSelectionAvailable: true, townTeleportAvailable: true, landing: { x: 1, y: 2 }, name: 'f' };
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, HttpError, farmOperations: { owns: () => true, replaceCurrent() {} }, teleportStepCommandId,
    releaseSettledTownPending: async () => {}, pendingRelocations: new Map(), relocationRequests: new Set(),
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row]]), townRows: new Map([['prontera', { ...row, kind: 'town' }]]) },
    nativeSupplyPolicyCommandEnabled: false, playerWorldMapAvailability: async () => ({ maps: [], towns: [] }),
    // fix17: the cooldown / level / Zeny verdict is one shared function (also run before the fence by the manual press)
    worldMapSelectionRefusal: runInNewContext(section('function worldMapSelectionRefusal(', '\n// W2 fix17 (review15 B1, layer 1)') + '\nworldMapSelectionRefusal', { HttpError }),
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'p' }, mapRoutingIndex: { maps: {} }, Date, String, Number, ...overrides };
  return runInNewContext(section('async function queuePlayerWorldMapTeleport(', '\n// G8L-211 W-RELOC: a town / World Tree teleport pending') + '\nqueuePlayerWorldMapTeleport', context);
}
const idleController = { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 5 };
const availability = (buttonState, extra = {}) => async () => ({
  maps: [{ map: 'prt_fild08', buttonState, cost: 100, currentZeny: 5, cooldownSeconds: 60, ...extra }],
  towns: [{ map: 'prontera', buttonState, cost: 100, currentZeny: 5, cooldownSeconds: 60, ...extra }] });

for (const kind of ['farm', 'town']) {
  for (const state of ['WORLD_MAP_TELEPORT_COOLDOWN', 'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY', 'PLAYER_STATE_UNAVAILABLE']) {
    test(`rainbow bridge (${kind}): "${state}" is a refusal and its code reaches the page`, async () => {
      const run = teleport({ playerWorldMapAvailability: availability(state) });
      const controller = kind === 'farm' ? idleController : { ...idleController, liveStatus: { fresh: true, map: 'prt_fild08' } };
      const out = await edge().send(() => run(account, controller, kind === 'farm' ? 'prt_fild08' : 'prontera', kind, { requestId: id() }), '/api/world-map-teleport');
      assert.equal(out.status, 409);
      assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
      assert.equal(out.payload.code, state, 'PLAYER_REFUSAL_CODES carries the reason; the page maps it (傳送冷卻中，請稍候幾秒再重試。)');
    });
  }
}

test('rainbow bridge: destination unavailable, busy mode and an unreadable position are refusals', async () => {
  const noRow = teleport({ playerWorldMapProjection: { farmRows: new Map(), townRows: new Map() } });
  assert.equal(verdict(await failure(noRow(account, idleController, 'nowhere', 'farm', {}))), 'refused', 'row missing');
  const busy = teleport();
  assert.equal(verdict(await failure(busy(account, { ...idleController, agentMode: 'AUTO_SOMETHING' }, 'prt_fild08', 'farm', {}))), 'refused', 'mode');
  const blind = teleport();
  assert.equal(verdict(await failure(blind(account, { ...idleController, liveStatus: { fresh: false } }, 'prt_fild08', 'farm', {}))), 'refused', 'position');
});

test('rainbow bridge: farm_relocation_in_progress is a refusal, unless this request already replaced a pending farm switch', async () => {
  const pending = new Map([[7, { kind: 'town' }]]);
  const plain = teleport({ pendingRelocations: pending });
  const error = await failure(plain(account, idleController, 'prt_fild08', 'farm', { requestId: id() }));
  assert.equal(error.message, 'farm_relocation_in_progress'); assert.equal(verdict(error), 'refused');
  // A pending switch to another farm map is replaced first (marker cleared, pending dropped): that is a write, so no claim.
  const replaced = teleport({
    pendingRelocations: new Map([[7, { kind: 'farm', targetMap: 'other_map', stage: 'WAIT_WORLD_MAP_ARRIVAL' }]]),
    relocationRequests: new Set([7]), playerWorldMapAvailability: availability('AVAILABLE'),
    farmSelectionActivation: async () => ({ commandId: id() }), clearPersistedRelocation: async () => {},
  });
  const afterReplace = await failure(replaced(account, idleController, 'prt_fild08', 'farm', { requestId: id() }));
  assert.equal(afterReplace.message, 'farm_relocation_in_progress');
  assert.notEqual(verdict(afterReplace), 'refused', 'the replacement already cleared the old pending switch');
});

// ---- 3. manual rainbow press (grind-target / world-map-teleport): the intent marker is written before the refusal -----
function manual({ stepCommand = () => null, teleportThrows = null, controller = null } = {}) {
  const store = new Map(), cleared = [];
  const pendingRelocations = new Map(), relocationRequests = new Set();
  const row = { kind: 'farm', farmSelectionAvailable: true, townTeleportAvailable: true };
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, randomUUID, manualTravelIntent, teleportStepCommandId, pendingRelocations, relocationRequests,
    deferredFarmResume: new Map(), manualRainbowAdmissions: new Map(), farmOperations: createFarmOperationLifecycle(),
    playerWorldMapProjection: { farmRows: new Map([['prt_fild08', row]]), townRows: new Map([['prontera', { ...row, kind: 'town' }]]) },
    readAgentStateRow: async () => ({ revision: 5 }), readPersistedRelocation: async () => store.get('marker') ?? null,
    persistedRelocationPath: () => 'marker', writeJsonAtomic: async (path, value) => { store.set(path, value); },
    clearPersistedRelocation: async () => { store.delete('marker'); cleared.push(true); },
    getOwnershipCommand: async (_a, _c, commandId) => {
      const found = stepCommand(commandId);
      if (found) return found;
      throw Object.assign(new Error('command_not_found'), { statusCode: 404 });
    },
    readCharacterControllerStatus: async () => controller ?? { available: true, controller: 'SERVER_AGENT', revision: 5, agentMode: 'PERSISTENT_IDLE', liveStatus: { fresh: true, map: 'prontera' } },
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 10, revision: 5, hp: 100, map: 'prontera', runtimePhase: 'IDLE' }),
    LIVE_STATUS_MAX_AGE_MS: 5000, SERVER_AGENT_OWNER: 'SERVER_AGENT', awaitLiveRevision: async () => true,
    // W2 fix23 (review22 M-1): the position the teleport uses is the same-revision live row's, turned into a view by this production helper
    liveStatusViewOf: runInNewContext(section('function liveStatusViewOf(', '\nasync function readPersistentAgentLiveStatusView(') + '\nliveStatusViewOf',
      { createLiveStatusView, withDashboardSupplyPhase, pendingRelocations, Number, LIVE_STATUS_MAX_AGE_MS: 5000 }),
    waitForResetCommand: async () => ({ status: 'CONFIRMED' }), queueOwnershipCommand: async () => ({ commandId: id() }),
    queuePlayerWorldMapTeleport: async () => { throw teleportThrows(); },
    // fix17: the read-only refusals run before the fence; nothing here refuses, so these tests still exercise the post-fence claim
    playerWorldMapAvailability: async () => ({ maps: [{ map: 'prt_fild08', buttonState: 'AVAILABLE' }], towns: [{ map: 'prontera', buttonState: 'AVAILABLE' }] }),
    nativeSupplyPolicyCommandEnabled: false, readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    Date, Promise, Number, String, Array, Object, Set, Map, Boolean,
  };
  const run = runInNewContext(section('function teleportStepCommand(', '\nasync function queuePlayerWorldMapTeleport(') + '\nqueueManualRainbowIntentOnce', context);
  return { run, store, cleared, pendingRelocations };
}
const press = (m, mapId = 'prt_fild08', kind = 'farm', preserve = false) => m.run(account, mapId, kind, id(), undefined, preserve);
const cooldown = () => new HttpError(409, 'WORLD_MAP_TELEPORT_COOLDOWN', 0, '', 'refused'); // what queuePlayerWorldMapTeleport throws

test('manual press: a cooldown refusal is claimed when no stop / teleport / switch-stop row exists and the marker is cleared', async () => {
  const m = manual({ teleportThrows: cooldown });
  const out = await edge().send(() => press(m), '/api/world-map-teleport');
  assert.equal(out.status, 409);
  assert.equal(out.payload.admission, 'refused', JSON.stringify(out.payload));
  assert.equal(out.payload.code, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.equal(m.cleared.length, 1, 'the intent marker written for this press was removed again');
  assert.equal(m.store.has('marker'), false);
});

test('manual press: if a step of this press was stored, the inner claim is withdrawn (結果未定)', async () => {
  const m = manual({ teleportThrows: cooldown, stepCommand: () => ({ status: 'ACCEPTED' }) });
  const error = await failure(press(m));
  assert.equal(error.message, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.notEqual(error.manualTravelUnqueued, true);
  assert.notEqual(verdict(error), 'refused', 'a marker we could not clear / a row that exists: no proof');
  assert.equal(Object.hasOwn(error, 'admission'), false);
});

test('manual press: the proof is also what claims a refusal the inner site did not mark (busy mode before any queue)', async () => {
  const m = manual({ teleportThrows: () => new HttpError(409, 'WORLD_MAP_BUSY') });
  const error = await failure(press(m));
  assert.equal(error.manualTravelUnqueued, true); assert.equal(verdict(error), 'refused');
});

test('manual press: only a business 4xx is claimed from the proof (a 5xx or a bare Error is not)', async () => {
  for (const make of [() => new HttpError(503, 'agent_position_unavailable'), () => new Error('boom')]) {
    const error = await failure(press(manual({ teleportThrows: make })));
    assert.notEqual(verdict(error), 'refused', error.message);
  }
});

test('manual press: the refusals decided before the intent marker exists are claimed outright', async () => {
  const busy = manual();
  busy.pendingRelocations.set(7, { kind: 'farm' });
  const error = await failure(press(busy, 'prt_fild08', 'farm', true));
  assert.equal(error.message, 'WORLD_MAP_BUSY'); assert.equal(verdict(error), 'refused'); assert.equal(busy.store.size, 0, 'nothing written yet');
  const missing = await failure(press(manual(), 'nowhere'));
  assert.equal(missing.message, 'WORLD_MAP_DESTINATION_UNAVAILABLE'); assert.equal(verdict(missing), 'refused');
  const stale = await failure(manual().run(account, 'prt_fild08', 'farm', id(), 4, false));
  assert.equal(stale.message, 'stale_revision'); assert.equal(verdict(stale), 'refused');
});

// ---- 4. generic ownership command (Kafra, merchant, refine, card synthesis, job change, service entry, auction) -----------
function ownership(overrides = {}) {
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, farmOperations: { assertCurrent() {} }, serviceEntryAdmission: {}, runtimeMode: 'production',
    ownershipActions: new Set(['service_storage_deposit', 'service_shop_buy', 'service_refine_item', 'service_card_synthesis', 'service_job_change', 'bogus']),
    rolloutGatedActions: new Set(), commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    isKafraAction: (action) => action === 'service_storage_deposit', isGachaAction: () => false, AUCTION_ACTIONS: {},
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'voice', worldTree: { ownsAction: () => false },
    nativeSupplyPolicyCommandEnabled: false, activeRequestIntent: () => null, createHash, escapeSql: (value) => value,
    // G8L-211 P-ASYNC-Q: the module-level names queueOwnershipCommand now uses (numeric revisions here, so no mirror read).
    STATE_REVISION: Symbol('push-mirror.revision'), buildCommandView,
    sql: async () => '', Number, String, Array, Object, JSON, randomUUID,
    normalizeKafraPayload: () => ({}), validateKafraSelection: () => {}, readKafraSnapshot: async () => ({}),
    jobChangePayload: () => ({}), serviceEntryPayload: () => ({}),
    readRefineSnapshot: async () => ({}), validateRefineIntent: () => ({}),
    readCardSynthesisSnapshot: async () => ({}), validateCardSynthesisIntent: () => ({}),
    readMerchantSnapshot: async () => ({ consistent: true, available: true, revision: 9, map: 'prontera', shops: [], inventoryGeneration: 1 }),
    ...overrides };
  return runInNewContext(section('async function queueOwnershipCommand(', '\n// P2I canonical job-commit transport.') + '\nqueueOwnershipCommand', context);
}
const intent = (action, extra = {}) => ({ action, commandId: id(), expectedRevision: 9, npcName: 'Kafra', targetMap: 'prontera', itemId: 501, quantity: 1, ...extra });
const ownershipFailure = (run, body) => failure(run(account, 7, body));

test('Kafra: a stale selection and an invalid intent are refusals (main reached REJECTED for these two codes)', async () => {
  const stale = await ownershipFailure(ownership({ validateKafraSelection: () => { throw new Error('stale'); } }), intent('service_storage_deposit'));
  assert.equal(stale.message, 'KAFRA_SELECTION_STALE'); assert.equal(verdict(stale), 'refused');
  const invalid = await ownershipFailure(ownership({ normalizeKafraPayload: () => { throw new Error('bad'); } }), intent('service_storage_deposit'));
  assert.equal(invalid.message, 'KAFRA_INTENT_INVALID'); assert.equal(verdict(invalid), 'refused');
});

test('merchant: a stale revision and a stale selection are refusals (main reached REJECTED for these two codes)', async () => {
  const stale = await ownershipFailure(ownership(), intent('service_shop_buy', { expectedRevision: 8 }));
  assert.equal(stale.message, 'stale_revision'); assert.equal(stale.statusCode, 409); assert.equal(verdict(stale), 'refused');
  const selection = await ownershipFailure(ownership(), intent('service_shop_buy'));
  assert.equal(selection.message, 'MERCHANT_SELECTION_STALE'); assert.equal(verdict(selection), 'refused');
  const unavailable = await ownershipFailure(ownership({ readMerchantSnapshot: async () => ({ consistent: true, available: false, reason: 'MERCHANT_NOT_AT_SHOP' }) }), intent('service_shop_buy'));
  assert.equal(unavailable.message, 'MERCHANT_NOT_AT_SHOP'); assert.equal(verdict(unavailable), 'refused');
});

test('refine / card synthesis / job change / unknown action / malformed revision: refused before anything is stored', async () => {
  const cases = [
    [ownership({ validateRefineIntent: () => { throw new Error('x'); } }), intent('service_refine_item'), 'REFINE_SELECTION_STALE'],
    [ownership({ validateCardSynthesisIntent: () => { throw new Error('x'); } }), intent('service_card_synthesis'), 'CARD_SYNTHESIS_SELECTION_STALE'],
    [ownership({ jobChangePayload: () => { throw new Error('x'); } }), intent('service_job_change'), 'JOB_CHANGE_INTENT_INVALID'],
    [ownership(), intent('not_an_action'), 'invalid_transition'],
    [ownership(), intent('service_shop_buy', { expectedRevision: -1 }), 'stale_revision'],
  ];
  for (const [run, body, code] of cases) {
    const error = await ownershipFailure(run, body);
    assert.equal(error.message, code); assert.equal(verdict(error), 'refused', code);
  }
});

test('auction: an invalid command request is a refusal (main dropped the stored id for 400/401/403/422)', async () => {
  const run = ownership({ AUCTION_ACTIONS: { auction_bid: {} }, auctionCommandRequest: () => { throw new Error('AUCTION_FIELD_INVALID'); },
    ownershipActions: new Set(['auction_bid']) });
  const error = await ownershipFailure(run, intent('auction_bid'));
  assert.equal(error.statusCode, 422); assert.equal(error.message, 'AUCTION_FIELD_INVALID'); assert.equal(verdict(error), 'refused');
});

test('a refusal that follows a write of the same request is not claimed (rollout audit event, stop command, ...)', async () => {
  const run = ownership({ sql: async () => { intentModule.noteWrite(); return ''; }, validateKafraSelection: () => { throw new Error('stale'); } });
  const out = await edge().send(() => run(account, 7, intent('service_storage_deposit')), '/api/ro/agents/7/ownership/commands');
  assert.equal(out.status, 409); assert.equal(Object.hasOwn(out.payload, 'admission'), false);
});

// ---- 5. service entry ----------------------------------------------------------------------------------------------
function entry(overrides = {}) {
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    HttpError, farmOperations: { assertCurrent() {} }, serviceEntryPayload: () => ({}), activeRequestIntent: () => null, createHash,
    serviceEntryAdmission: { run: async (_key, operation) => operation() }, ENTRY_COOLDOWN_MS: 750, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    escapeSql: (value) => value, sql: async () => '', getOwnershipStatus: async () => ({ owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 9 }),
    getOwnershipCommandView: async () => ({}), queueOwnershipCommand: async () => ({}), Number, String, JSON, Math, ...overrides };
  return runInNewContext(section('async function queueServiceEntryCommand(', '\n// Server-internal command read') + '\nqueueServiceEntryCommand', context);
}
const entryBody = (extra = {}) => ({ action: 'service_enter', commandId: id(), expectedRevision: 9, serviceKind: 'KAFRA', ...extra });

test('service entry: not the owner, stale revision, foreign character and invalid intent are refusals (main dropped the stored id for 403/409/422)', async () => {
  const cases = [
    [entry({ getOwnershipStatus: async () => ({ owner: 'OPENKORE', ownershipState: 'OPENKORE', agentEnabled: false, revision: 9 }) }), 7, entryBody(), 'agent_not_owner'],
    [entry(), 7, entryBody({ expectedRevision: 8 }), 'stale_revision'],
    [entry(), 8, entryBody(), 'ownership_conflict'],
    [entry({ serviceEntryPayload: () => { throw new Error('x'); } }), 7, entryBody(), 'SERVICE_ENTRY_INTENT_INVALID'],
  ];
  for (const [run, charId, body, code] of cases) {
    const error = await failure(run(account, charId, body));
    assert.equal(error.message, code); assert.equal(verdict(error), 'refused', code);
  }
});

test('service entry: the payload conflict and the busy / cooldown answers keep claiming nothing', async () => {
  const conflict = await failure(entry({ sql: async () => 'a-different-hash' })(account, 7, entryBody()));
  assert.equal(conflict.message, 'idempotency_conflict'); assert.notEqual(verdict(conflict), 'refused');
  const busy = await failure(entry({ sql: async (statement) => (/command_status NOT IN/.test(statement) ? 'pending-id' : '') })(account, 7, entryBody()));
  assert.equal(busy.statusCode, 429); assert.notEqual(verdict(busy), 'refused');
});

// ---- 6. gacha: Native owns the result, the transport refusals before the INSERT are claimed ----------------------------
test('gacha: body validation and the admission reads refuse before the INSERT', async () => {
  for (const body of [{}, { commandId: id() }, { commandId: id(), expectedRevision: 1 }]) {
    const error = (() => { try { normalizeGachaIntent('service_gacha_draw', body); } catch (e) { return e; } })();
    assert.ok(error, 'validation throws'); assert.equal(verdict(error), 'refused', error.message);
  }
  assert.equal(verdict((() => { try { normalizeGachaIntent('nope', {}); } catch (e) { return e; } })()), 'refused');
  const draw = { action: 'service_gacha_draw', expectedRevision: 5, payload: { inventoryGeneration: 2, machineId: 'refine', drawCount: 1 } };
  const entryOf = (native, extra = {}) => ({ onHub: true, available: true, native: { admission: { service_gacha_draw: true }, revision: 5, inventoryGeneration: 2, machines: { refine: { admission: { 1: true } } }, ...native }, ...extra });
  const rejects = async (readEntry, code) => {
    const error = await failure(admitGachaIntent(account, draw, { readEntry: async () => readEntry }));
    assert.equal(error?.message, code); assert.equal(verdict(error), 'refused', code);
  };
  await rejects({ onHub: false }, 'GACHA_WORLD_TREE_REQUIRED');
  await rejects(entryOf({ revision: 6 }), 'stale_revision');
  await rejects(entryOf({ inventoryGeneration: 3 }), 'GACHA_INVENTORY_STALE');
  await rejects(entryOf({ machines: { refine: { admission: { 1: false }, reason: 'GACHA_COINS_REQUIRED' } } }), 'GACHA_COINS_REQUIRED');
  assert.equal(typeof prepareGachaIntent, 'function');
});

// ---- 7. the other routes that name a plain reason --------------------------------------------------------------------
test('world-map-teleport / saved-town: the refusals decided from the controller read are claimed', () => {
  const teleportRoute = section("if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {", "if (url.pathname === '/api/saved-town'");
  assert.match(teleportRoute, /json\(response, 409, \{ error: 'SERVER_AGENT_REQUIRED', admission: 'refused' \}\)/);
  const saved = section("if (url.pathname === '/api/saved-town' && request.method === 'POST') {", "if (url.pathname === '/api/job-change'");
  for (const code of ['HUB_SAVE_REQUIRED', 'SERVER_AGENT_IDLE_REQUIRED', 'SAVED_TOWN_REQUIRES_PRESENCE'])
    assert.match(saved, new RegExp(`HttpError\\(409, '${code}', 0, '', 'refused'\\)`), code);
});
