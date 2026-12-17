// G8L-211 P-IR-0: Butterfly Wing (602) and Fly Wing (601) are refused while supplying, at the server layer,
// with one shared check (dashboard/supply-travel-guard.js) that the button layer will also call. Offline:
// the real queueItemAction / publicErrorMessage source runs under node:vm on the real relay mirror and push read
// model (no mocked snapshot); no Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { createItemActionAdmission, createPlayerCommandCap } from '../ops/ro-stack/item-action-admission.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';
import '../ops/ro-stack/dashboard/state-delta-view.js';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

// Loaded dynamically so a missing module is a behavioural FAIL per case, not a crash of the whole file.
await import('../ops/ro-stack/dashboard/supply-travel-guard.js').catch(() => {});
const guard = globalThis.SupplyTravelGuard;

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../ops/ro-stack/dashboard.mjs');
const app = playerPageSource().replaceAll('\r\n', '\n');
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
// Same signature as dashboard.mjs HttpError (the fifth argument is the W2 admission verdict).
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}
const publicErrorMessage = vm.runInNewContext(`${fn('publicErrorMessage')}; publicErrorMessage`, { Error });
const body = (error, status = error.statusCode) => codedErrorBody(error, status, HttpError, publicErrorMessage);
const TEXT = '補給中，完成後再操作';
const account = { accountId: 1, characterId: 2 };

// Review r2 MAJOR-1: the server snapshot is never mocked. Native frames go through the real relay mirror
// (mergeFields) and the real push read model, in push order, exactly as dashboard.mjs wires them.
function serverReadModel(frames, cid = account.characterId) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => ({}), clearTimer: () => {} });
  const live = createLiveProjection({ relay, clock: () => 1000 });
  const model = createPushReadModel({ mirror: id => live.mirror(id) });
  relay.onEvent(event => model.accept(event));
  relay.subscribe(cid);
  frames.forEach((f, n) => transport.emit({ v: 1, t: n ? 'delta' : 'full', cid, epoch: 'e1', seq: n + 1, ts: 1, f }));
  return model;
}
// The browser side of the same frames: the real StateDelta client and the title bar label.
function browserState(frames, cid = account.characterId) {
  let state = { derived: {}, running: false };
  const client = globalThis.StateDelta.createDeltaClient({ getState: () => state, fullState() {}, reconnect() {}, flashSupply() {},
    apply(patch) { state = { ...state, ...patch, derived: { ...state.derived, ...patch.derived } }; } });
  frames.forEach((f, n) => client.handle(n ? 'delta' : 'full', { cid, epoch: 'e1', seq: n + 1, f }));
  return state;
}
// One supply frame after the phase full: supplyPhase undefined sends none, null ends the cycle.
const supplyFrames = (phase, supplyPhase) =>
  [{ phase }, ...(supplyPhase === undefined ? [] : [{ supply: supplyPhase === null ? null : { phase: supplyPhase } }])];

// queueItemAction reading the real push read model; records every queued command.
// P-ASYNC-Q: use_item asks queueOwnershipCommand for the push mirror revision (no state-row read in queueItemAction).
const STATE_REVISION = Symbol('push-mirror.revision');
function itemHarness({ itemId = 602, phase = 'SUPPLY', supplyPhase, frames = supplyFrames(phase, supplyPhase),
  mode = 'AUTO_FARM', inventoryIndex = 3 } = {}) {
  const commands = [];
  let revision = 8;
  const slot = inventoryIndex === null ? { id: itemId, n: 1 } : { i: inventoryIndex, id: itemId, n: 1 };
  const model = serverReadModel([{ ...frames[0], inv: { gen: 44, d: [slot] } }, ...frames.slice(1)]);
  // G8L-211 P-ASYNC-Q: names the sliced code now uses (mirror revision symbol, W2 view builder).
  // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
  const context = vm.createContext({ ITEM_ACTIONS, HttpError, Number, Set, Map, Date, STATE_REVISION,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    ...(guard ? { isSupplyTravelBlocked: guard.isSupplyTravelBlocked, isSupplyTravelItemBlocked: guard.isSupplyTravelItemBlocked,
      SUPPLY_TRAVEL_BLOCKED_TEXT: guard.SUPPLY_TRAVEL_BLOCKED_TEXT } : {}),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production', instanceId: () => 'test',
    currentCharacterLiveSnapshot: async () => model.snapshot(account),
    findInventoryEntry: rows => rows[0], equipmentRestriction: () => null,
    farmOperations: createFarmOperationLifecycle(), pendingRelocations: new Map(), relocationRequests: new Set(),
    readPersistedRelocation: async () => null,
    readAgentStateRow: async () => ({ revision, agentMode: mode }),
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT', agentMode: mode, revision }),
    queueCanaryAutomation: async (_a, _c, request) => {
      commands.push({ action: `${request.action}_farm` });
      return { command: { commandId: 'stop', status: 'QUEUED' } };
    },
    waitForResetCommand: async () => { revision++; mode = 'PERSISTENT_IDLE'; return { status: 'CONFIRMED', resultingRevision: revision }; },
    queueOwnershipCommand: async (_a, _id, request) => { commands.push(request); return { commandId: request.commandId, status: 'QUEUED' }; },
  });
  vm.runInContext(fn('queueItemAction'), context);
  const run = () => context.queueItemAction(account, { action: 'use', inventoryIndex: 3, inventoryGeneration: 44, commandId: 'c1' });
  return { run, commands };
}
const refused = async h => {
  let error = null;
  try { await h.run(); } catch (caught) { error = caught; }
  return error;
};
const assertSupplyRefusal = (error, commands) => {
  assert.ok(error, 'request is refused');
  assert.equal(error.statusCode, 409);
  assert.deepEqual(body(error), { error: TEXT, code: 'SUPPLY_IN_PROGRESS' });
  assert.deepEqual(commands, [], 'no stop_farm and no use_item are queued');
};

test('(a) 602 while supplying: 409 SUPPLY_IN_PROGRESS with the player sentence, 0 stop_farm', async () => {
  for (const phase of ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM']) {
    const h = itemHarness({ itemId: 602, phase });
    assertSupplyRefusal(await refused(h), h.commands);
  }
});

test('(b) 601 while supplying: same 409', async () => {
  for (const phase of ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM']) {
    const h = itemHarness({ itemId: 601, phase });
    assertSupplyRefusal(await refused(h), h.commands);
  }
});

test('(c) regression: an ordinary potion while supplying is queued unchanged', async () => {
  const h = itemHarness({ itemId: 501, phase: 'SUPPLY' });
  await h.run();
  assert.deepEqual(h.commands.map(c => [c.action, c.itemId, c.inventoryIndex, c.expectedRevision]), [['use_item', 501, 3, STATE_REVISION]]);
});

test('(c) regression: wings outside supply keep their existing paths', async () => {
  const butterfly = itemHarness({ itemId: 602, phase: 'AUTO_FARM' });
  await butterfly.run();
  assert.deepEqual(butterfly.commands.map(c => c.action), ['stop_farm', 'use_item']);
  const fly = itemHarness({ itemId: 601, phase: 'AUTO_FARM' });
  await fly.run();
  assert.deepEqual(fly.commands.map(c => c.action), ['use_item']);
});

test('(d) 429 carries code PLAYER_COMMAND_RATE_LIMITED, a Chinese sentence and retry-after 1', () => {
  const logs = [];
  const cap = createPlayerCommandCap({ consume: () => false, HttpError, log: line => logs.push(line) });
  let error = null;
  try { cap(account, '/api/item-action'); } catch (caught) { error = caught; }
  assert.equal(error?.statusCode, 429);
  assert.equal(error.retryAfter, 1);
  assert.deepEqual(body(error), { error: '操作太快，這次沒有送出', code: 'PLAYER_COMMAND_RATE_LIMITED' });
  assert.match(logs[0], /PLAYER_COMMAND_RATE_LIMITED char=2 path=\/api\/item-action/);
});

test('(g) admission store full: 503 carries code ITEM_ACTION_ADMISSION_CAPACITY and a Chinese sentence, nothing executed', async () => {
  // Design v2.1 §2.2: lets the browser tell "never reached the DB" from a network failure (L3a).
  let ran = 0;
  const submit = createItemActionAdmission({ HttpError, maxEntries: 1,
    queueItemAction: () => { ran++; return new Promise(() => {}); } });
  const input = commandId => ({ action: 'use', inventoryIndex: 3, inventoryGeneration: 44, commandId });
  submit(account, input('00000000-0000-4000-8000-000000000001')).catch(() => {});
  await Promise.resolve();
  let error = null;
  try { await submit(account, input('00000000-0000-4000-8000-000000000002')); } catch (caught) { error = caught; }
  assert.equal(error?.statusCode, 503);
  assert.equal(error.publicCode, 'ITEM_ACTION_ADMISSION_CAPACITY');
  const reply = body(error);
  assert.equal(reply.code, 'ITEM_ACTION_ADMISSION_CAPACITY');
  assert.match(reply.error, /[一-鿿]/, 'player sentence is Chinese');
  assert.doesNotMatch(reply.error, /ITEM_ACTION|ADMISSION|CAPACITY/, 'no internal name in the player text');
  assert.equal(ran, 1, 'the refused request was never executed');
});

test('(m3) a missing inventory index is a coded 503 with a Chinese sentence, nothing queued', async () => {
  const h = itemHarness({ itemId: 501, phase: 'AUTO_FARM', inventoryIndex: null });
  const error = await refused(h);
  assert.equal(error?.statusCode, 503);
  assert.deepEqual(body(error), { error: '背包資料尚未就緒，請稍後再試', code: 'INVENTORY_INDEX_UNAVAILABLE' });
  assert.deepEqual(h.commands, []);
  assert.equal(error.admission, 'refused', 'nothing was stored: the browser may close the wait');
  // Card insert and equip/unequip name the same failure with the same code.
  assert.equal(source.match(/new Error\('SERVER_AGENT (?:背包|卡片或裝備)索引不可用'\)/g), null);
  assert.equal(source.match(/HttpError\(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused'\)/g)?.length, 3);
});

// (e): the title bar decides 補給中 first from afkStatusSupplyPhases (app.js); the shared check is that condition.
const titlePhases = vm.runInNewContext(app.match(/const afkStatusSupplyPhases = (Object\.freeze\(\[[^\]]*\]\))/)[1]);
const afkStatusLabel = vm.runInNewContext(`${app.match(/function afkStatusLabel\([\s\S]*?\n}\n/)[0]}
  const afkStatusSupplyPhases = ${JSON.stringify(titlePhases)}, afkStatusSupplyStages = ['storageAuto','sellAuto','buyAuto','mapRoute'];
  afkStatusLabel`);
const PHASES = ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM', 'AUTO_FARM', 'IDLE', 'SUPPLY_HOME_REQUIRED', 'DEATH_TOWN_MAINTENANCE'];

test('(e) button check and server check give the same answer for every phase, equal to the title bar first condition', async () => {
  assert.equal(typeof guard?.isSupplyTravelBlocked, 'function', 'shared isSupplyTravelBlocked exists');
  assert.equal(guard.SUPPLY_TRAVEL_BLOCKED_TEXT, TEXT);
  for (const phase of PHASES) {
    const button = guard.isSupplyTravelBlocked(phase);
    assert.equal(button, titlePhases.includes(phase), `title bar first condition: ${phase}`);
    for (const itemId of [601, 602]) {
      assert.equal(guard.isSupplyTravelItemBlocked(itemId, phase), button, `button ${itemId} ${phase}`);
      const h = itemHarness({ itemId, phase, mode: 'PERSISTENT_IDLE' });
      const error = await refused(h);
      assert.equal(error?.publicCode === 'SUPPLY_IN_PROGRESS', button, `server ${itemId} ${phase}`);
    }
    assert.equal(guard.isSupplyTravelItemBlocked(501, phase), false, `ordinary item ${phase}`);
  }
  // The server reads the raw pushed phase through the shared function, never the title text.
  const serverUse = fn('queueItemAction');
  assert.match(serverUse, /isSupplyTravelItemBlocked\(item\.itemId, snapshot\?\.runtimePhase, snapshot\?\.supplyPhase, snapshot\?\.supplyFlowOwns\)/);
  assert.doesNotMatch(serverUse, /afkStatusLabel|補給中'/);
});

// Review MINOR-1: the title bar also shows 補給中 from derived.supplyPhase (a frame with f.supply but no f.phase leaves
// the phase at AUTO_FARM), so the shared check takes the same two inputs.
test('(e) supplyPhase leg: button, server and title bar agree for every phase x supplyPhase', async () => {
  const supplyPhases = [undefined, null, 'IDLE', 'SUPPLY', 'RETURN_TO_FARM', 'MAP_ROUTE', 'DEATH_RETURN', 'STUCK_RECOVERY'];
  for (const phase of [...PHASES, null]) for (const supplyPhase of supplyPhases) {
    const title = afkStatusLabel({ running: true, derived: { runtimePhase: phase, supplyPhase } }) === '補給中';
    const diverges = /DEATH|STUCK/.test(supplyPhase ?? '') && titlePhases.includes(phase); // recorded divergence above
    const label = `${phase} / ${supplyPhase}`;
    const button = guard?.isSupplyTravelBlocked(phase, supplyPhase);
    if (!diverges) assert.equal(button, title, `title bar: ${label}`);
    for (const itemId of [601, 602]) {
      assert.equal(guard?.isSupplyTravelItemBlocked(itemId, phase, supplyPhase), button, `button ${itemId} ${label}`);
      const error = await refused(itemHarness({ itemId, phase, supplyPhase, mode: 'PERSISTENT_IDLE' }));
      assert.equal(error?.publicCode === 'SUPPLY_IN_PROGRESS', button, `server ${itemId} ${label}`);
    }
  }
});

// Review r2 MAJOR-1: the same Native frames, in the same order, reach the title bar (browser StateDelta) and the
// server check (relay mirror + push read model). Both sides must hold the same phase and supplyPhase and the wing
// answer must equal the title bar 補給中.
const SEQUENCES = [
  ['supply delta after an AUTO_FARM full (reviewer case)', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'SUPPLY', stage: 'mapRoute' } }], true],
  ['stage-only supply delta (stage -> SUPPLY)', [{ phase: 'AUTO_FARM', cycles: { supply: 1 } }, { supply: { stage: 'buyAuto', item: 501, amount: 10 } }], true],
  ['supply delta after an IDLE full', [{ phase: 'IDLE' }, { supply: { phase: 'RETURN_TO_FARM' } }], true],
  ['an unrelated delta keeps the supply', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'SUPPLY' } }, { hp: [5, 10] }], true],
  ['phase itself is a supply phase', [{ phase: 'SUPPLY', supply: { phase: 'SUPPLY' } }, { phase: 'RETURN_TO_FARM' }], true],
  ['AUTO_FARM pushed again ends the supply', [{ phase: 'AUTO_FARM' }, { supply: { stage: 'buyAuto' } }, { phase: 'AUTO_FARM', cycles: { supply: 2 } }], false],
  ['supply null ends the supply', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'SUPPLY' } }, { supply: null }], false],
  ['phase and supply in one delta: phase AUTO_FARM wins', [{ phase: 'AUTO_FARM' }, { phase: 'AUTO_FARM', supply: { phase: 'SUPPLY' } }], false],
  ['full with AUTO_FARM and a supply object', [{ phase: 'AUTO_FARM', supply: { phase: 'SUPPLY' } }], false],
  ['supply delta without phase or stage', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'SUPPLY' } }, { supply: { item: 501 } }], false],
  ['DEATH supply stage shows 待機中', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'DEATH_RETURN' } }], false],
  ['DEATH supply phase with a route stage shows 待機中', [{ phase: 'AUTO_FARM' }, { supply: { phase: 'DEATH_RETURN', stage: 'mapRoute' } }], false],
];

test('(e) same frames, same data: server read model and title bar agree on phase, supplyPhase and 補給中', async () => {
  for (const [name, frames, supplying] of SEQUENCES) {
    const browser = browserState(frames).derived;
    const server = serverReadModel(frames).snapshot(account);
    assert.equal(server.runtimePhase, browser.runtimePhase, `phase: ${name}`);
    assert.equal(server.supplyPhase ?? null, browser.supplyPhase ?? null, `supplyPhase: ${name}`);
    assert.equal(afkStatusLabel(browserState(frames)) === '補給中', supplying, `title bar: ${name}`);
    assert.equal(guard?.isSupplyTravelBlocked(browser.runtimePhase, browser.supplyPhase), supplying, `button: ${name}`);
    for (const itemId of [601, 602]) {
      const h = itemHarness({ itemId, frames, mode: 'PERSISTENT_IDLE' });
      const error = await refused(h);
      assert.equal(error?.publicCode === 'SUPPLY_IN_PROGRESS', supplying, `server ${itemId}: ${name}`);
      if (supplying) assertSupplyRefusal(error, h.commands);
    }
    // An ordinary item is never refused by the supply check.
    const potion = itemHarness({ itemId: 501, frames });
    await potion.run();
    assert.deepEqual(potion.commands.map(c => c.action), ['use_item'], `potion: ${name}`);
  }
});

test('(e) phase still AUTO_FARM while a supply stage is pushed: both wings are refused with 0 stop_farm', async () => {
  for (const itemId of [601, 602]) {
    const h = itemHarness({ itemId, phase: 'AUTO_FARM', supplyPhase: 'SUPPLY' });
    assertSupplyRefusal(await refused(h), h.commands);
  }
  const done = itemHarness({ itemId: 602, phase: 'AUTO_FARM', supplyPhase: null });
  await done.run();
  assert.deepEqual(done.commands.map(c => c.action), ['stop_farm', 'use_item'], 'supply over: the old path is unchanged');
});

test('(e) title bar still holds 補給中 but the phase is AUTO_FARM: button and server both allow the wing', async () => {
  let shown = null, timer = null;
  const hold = globalThis.StateDelta.createLabelHold({ now: () => 0, write: label => { shown = label; },
    setTimer: (callback) => { timer = callback; return 1; }, clearTimer: () => { timer = null; } });
  hold.show('補給中');
  hold.show('掛機中');
  assert.equal(shown, '補給中', 'title is still inside the minimum 補給中 display time');
  assert.ok(timer, 'the hold is pending');
  assert.equal(guard?.isSupplyTravelBlocked('AUTO_FARM'), false);
  for (const itemId of [601, 602]) {
    const h = itemHarness({ itemId, phase: 'AUTO_FARM', mode: 'PERSISTENT_IDLE' });
    await h.run();
    assert.deepEqual(h.commands.map(c => c.action), ['use_item']);
  }
});

test('(e) known divergence (review note): phase SUPPLY with a DEATH/STUCK supply stage shows 待機中 yet the wing is refused', async () => {
  // Design §2.4 keys on the raw phase only; Native #67 also refuses here. Recorded, not changed in P-IR-0.
  assert.equal(afkStatusLabel({ running: true, derived: { runtimePhase: 'SUPPLY', supplyPhase: 'DEATH_RETURN' } }), '待機中');
  assert.equal(guard?.isSupplyTravelBlocked('SUPPLY'), true);
  const h = itemHarness({ itemId: 602, phase: 'SUPPLY' });
  assertSupplyRefusal(await refused(h), h.commands);
});

test('(f) phase push lag: mirror still AUTO_FARM while Native supplies; 601 goes to Native, which refuses with the same code', async () => {
  const fly = itemHarness({ itemId: 601, phase: 'AUTO_FARM' });
  await fly.run();
  assert.deepEqual(fly.commands.map(c => c.action), ['use_item'], '601 reaches Native');
  // Native #67 double: REJECTED SUPPLY_IN_PROGRESS, the same code the server layer returns.
  const native = { status: 'REJECTED', reasonCode: 'SUPPLY_IN_PROGRESS' };
  const h = itemHarness({ itemId: 601, phase: 'SUPPLY' });
  const error = await refused(h);
  assert.equal(error?.publicCode, native.reasonCode);
  assert.equal(error.message, guard?.SUPPLY_TRAVEL_BLOCKED_TEXT);
  // Known residual (design §2.4, I-27 rest, root fix P-ASYNC): 602 in this window still stops AFK first.
  const butterfly = itemHarness({ itemId: 602, phase: 'AUTO_FARM' });
  await butterfly.run();
  assert.deepEqual(butterfly.commands.map(c => c.action), ['stop_farm', 'use_item']);
});

test('the guard is checked before the 602 Stop and is the only owner of the wing ids and sentence', () => {
  const serverUse = fn('queueItemAction');
  const guardAt = serverUse.indexOf('isSupplyTravelItemBlocked(');
  assert.ok(guardAt > 0 && guardAt < serverUse.indexOf("queueCanaryAutomation(account, controller, { action: 'stop' })"));
  assert.match(serverUse, /new HttpError\(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS', 'refused'\)/);
  assert.match(source, /import '\.\/dashboard\/supply-travel-guard\.js';/);
  assert.equal(source.match(/補給中，完成後再操作/g), null, 'the sentence lives only in the shared module');
});
