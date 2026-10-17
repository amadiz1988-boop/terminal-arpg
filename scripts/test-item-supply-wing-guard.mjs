// G8L-211 P-IR-0: Butterfly Wing (602) and Fly Wing (601) are refused while supplying, at the server layer,
// with one shared check (dashboard/supply-travel-guard.js) that the button layer will also call. Offline:
// the real queueItemAction / publicErrorMessage source runs under node:vm; no Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { createItemActionAdmission, createPlayerCommandCap } from '../ops/ro-stack/item-action-admission.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';

// Loaded dynamically so a missing module is a behavioural FAIL per case, not a crash of the whole file.
await import('../ops/ro-stack/dashboard/supply-travel-guard.js').catch(() => {});
const guard = globalThis.SupplyTravelGuard;

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../ops/ro-stack/dashboard.mjs');
const app = read('../ops/ro-stack/dashboard/app.js');
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
// Same signature as dashboard.mjs HttpError.
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
  }
}
const publicErrorMessage = vm.runInNewContext(`${fn('publicErrorMessage')}; publicErrorMessage`, { Error });
const body = (error, status = error.statusCode) => codedErrorBody(error, status, HttpError, publicErrorMessage);
const TEXT = '補給中，完成後再操作';
const account = { accountId: 1, characterId: 2 };

// queueItemAction with the push mirror phase as the only phase input; records every queued command.
function itemHarness({ itemId = 602, phase = 'SUPPLY', supplyPhase, mode = 'AUTO_FARM', inventoryIndex = 3 } = {}) {
  const commands = [];
  let revision = 8;
  const item = { itemId, inventoryIndex, inventoryGeneration: 44 };
  const context = vm.createContext({ HttpError, Number, Set, Map, Date,
    ...(guard ? { isSupplyTravelBlocked: guard.isSupplyTravelBlocked, isSupplyTravelItemBlocked: guard.isSupplyTravelItemBlocked,
      SUPPLY_TRAVEL_BLOCKED_TEXT: guard.SUPPLY_TRAVEL_BLOCKED_TEXT } : {}),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production', instanceId: () => 'test',
    currentCharacterLiveSnapshot: async () => ({ serverAgentReadModel: true, runtimePhase: phase, supplyPhase, inventory: [item] }),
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
  assert.deepEqual(h.commands.map(c => [c.action, c.itemId, c.inventoryIndex, c.expectedRevision]), [['use_item', 501, 3, 8]]);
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
  // Card insert and equip/unequip name the same failure with the same code.
  assert.equal(source.match(/new Error\('SERVER_AGENT (?:背包|卡片或裝備)索引不可用'\)/g), null);
  assert.equal(source.match(/HttpError\(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE'\)/g)?.length, 3);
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
  assert.match(serverUse, /isSupplyTravelItemBlocked\(item\.itemId, snapshot\?\.runtimePhase, snapshot\?\.supplyPhase\)/);
  assert.doesNotMatch(serverUse, /afkStatusLabel|補給中'/);
});

// Review MINOR-1: the title bar also shows 補給中 from derived.supplyPhase (a frame with f.supply but no f.phase leaves
// the phase at AUTO_FARM), so the shared check takes the same two inputs.
test('(e) supplyPhase leg: button, server and title bar agree for every phase x supplyPhase', async () => {
  const supplyPhases = [undefined, null, 'IDLE', 'SUPPLY', 'RETURN_TO_FARM', 'MAP_ROUTE', 'DEATH_RETURN', 'STUCK_RECOVERY'];
  for (const phase of [...PHASES, undefined]) for (const supplyPhase of supplyPhases) {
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
  assert.match(serverUse, /new HttpError\(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS'\)/);
  assert.match(source, /import '\.\/dashboard\/supply-travel-guard\.js';/);
  assert.equal(source.match(/補給中，完成後再操作/g), null, 'the sentence lives only in the shared module');
});
