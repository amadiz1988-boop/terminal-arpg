import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCrSupplyConfigTestTransport, createCrSupplyConfigTestRoute,
  createAdminTestFixtureContext } from '../ops/ro-stack/cr-supply-config-test.mjs';
import { defaultCanonicalConfig, clone, validateCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
// G8L-211 design v3 §2.0-2: the CR route is a tool route (direct loopback + local admin token only).
const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
const accessAdmin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
process.on('uncaughtException', error => {
  console.error(JSON.stringify({ result: 'FAIL', layer: 'SOURCE_SYNTHETIC', error: String(error.message).slice(0, 400) }));
  process.exit(1);
});
setTimeout(() => { throw Error('source test timeout'); }, 15000).unref();
// Re-review MINOR-1: the canonical TEST_PLAYER (150105) is never a CR target (see
// test-g211-admin-auth-fix3.mjs), so the transport logic is exercised on a stand-in is_test character.
const TEST_TARGETS = Object.freeze({ TEST_PLAYER: Object.freeze({ accountId: 2000990, characterId: 150990 }) });
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
function fixture(role = 'TEST_PLAYER', overrides = {}) {
  const target = TEST_TARGETS[role];
  const state = { config: defaultCanonicalConfig(7), receipt: null, saves: 0,
    revision: 20, pending: false, wrongPolicy: false, wrongChar: false, fresh: true, writes: [] };
  state.policy = nativeSupplyPolicy(state.config);
  const commands = new Map(), locks = new Map();
  const deps = { locks, targets: TEST_TARGETS, isTestCharacter: async () => true,
    readIdentity: async () => ({ ...target, charId: target.characterId }),
    readConfig: async () => ({ config: clone(state.config), execution: { editable: true } }),
    readNative: async () => ({ controller: { charId: target.characterId, controller: 'SERVER_AGENT',
      revision: state.revision, liveStatus: { fresh: state.fresh, resident: true, revision: state.revision } },
      ownership: { charId: target.characterId, accountId: target.accountId,
        targetRules: { supplyPolicy: state.wrongPolicy ? {} : state.policy } } }),
    readCommand: async (_account, id) => clone(commands.get(id)),
    store: { read: async () => clone(state.receipt), write: async (_t, value) => {
      state.receipt = clone(value); state.writes.push(clone(value)); } },
    saveConfig: async (account, body) => {
      eq(account, { accountId: target.accountId, characterId: target.characterId });
      eq(state.receipt.phase, state.receipt.restore ? 'RESTORING' : 'PREPARING');
      assert.ok(state.receipt.originalSupply); checks++;
      eq(body.expectedRevision, state.config.revision);
      eq(validateCanonicalConfig(body.config), []);
      state.saves++;
      state.config = { ...clone(body.config), revision: state.config.revision + 1 };
      const command = { commandId: randomUUID(), charId: state.wrongChar ? 1 : target.characterId,
        action: 'configure_supply_policy', status: state.rejected ? 'REJECTED' : state.pending ? 'ACCEPTED' : 'CONFIRMED',
        resultingRevision: ++state.revision };
      commands.set(command.commandId, command);
      if (!state.pending) state.policy = nativeSupplyPolicy(state.config);
      return { config: clone(state.config), execution: { command } };
    }, ...overrides };
  const service = createCrSupplyConfigTestTransport(deps);
  const call = (body, extra = {}) => service.request({ method: 'POST', body, adminContext: admin, ...extra });
  const prepare = (extra = {}) => ({ role, operation: 'PREPARE', requestId: randomUUID(),
    expectedRevision: state.config.revision, settings: { minAmount: 50, buy: { 501: 200 } }, ...extra });
  const restore = () => ({ role, operation: 'RESTORE', requestId: randomUUID(),
    snapshotId: state.receipt.snapshotId, expectedRevision: state.config.revision });
  const get = () => service.request({ method: 'GET', body: { role }, adminContext: admin });
  return { state, deps, commands, locks, call, prepare, restore, get };
}
for (const role of ['TEST_PLAYER']) {
  const f = fixture(role), original = clone(f.state.config), body = f.prepare();
  eq((await f.call(body)).status, 200);
  eq(f.state.receipt.phase, 'PREPARED');
  eq(f.state.receipt.prepare.actorAdminId, admin.actorAdminId);
  eq(f.state.config.combat, original.combat);
  eq(f.state.receipt.originalSupply, original.supply);
  eq(nativeSupplyPolicy(f.state.config).buyRules.find(row => row.itemId === 501),
    { itemId: 501, minAmount: 50, maxAmount: 200 });
  eq((await f.call(body)).status, 200); eq(f.state.saves, 1);
  eq((await f.call({ ...body, settings: { minAmount: 60, buy: { 501: 200 } } })).status, 409);
  // Concurrent unrelated settings survive supply-only restoration.
  f.state.config.combat.attack.useWeapon = false; f.state.config.revision++;
  const restore = f.restore(); eq((await f.call(restore)).status, 200);
  eq(f.state.config.supply, original.supply); eq(f.state.config.combat.attack.useWeapon, false);
  eq(f.state.receipt.phase, 'RESTORED'); eq((await f.call(restore)).status, 200);
  eq((await f.call(body)).status, 409);
  eq((await f.call(f.prepare())).status, 200);
}
const denied = fixture();
for (const context of [null, {}, { ...admin, supportSessionId: randomUUID() }, { ...admin, authMethod: 'PLAYER' }, accessAdmin])
  eq((await denied.call(denied.prepare(), { adminContext: context })).status, 403);
eq((await denied.call(denied.prepare(), { supportSession: true })).status, 403);
eq((await denied.call(denied.prepare(), { originAllowed: false })).status, 403);
eq((await denied.call(denied.prepare(), { method: 'DELETE' })).status, 405);
// G8L-211: CR1 was real player 150069; CR1/CR2 are no longer targets.
for (const role of ['CR1', 'CR2', 'CR3', '__proto__', 'constructor'])
  eq((await denied.call(denied.prepare({ role }))).status, 403);
eq((await denied.call(denied.prepare({ accountId: 2000163 }))).status, 422);
eq((await denied.call(denied.prepare({ expectedRevision: 6 }))).status, 409);
for (const settings of [{ minAmount: 0, buy: { 501: 200 } }, { minAmount: 30001, buy: { 501: 30001 } },
  { minAmount: 50, buy: { 501: 49 } }, { minAmount: 50, buy: { 501: 30001 } },
  { minAmount: 1.5, buy: { 501: 200 } }, { minAmount: 50, buy: { 501: 200.5 } },
  { potionBelow: 301, buy: { 501: 333 } },
  { minAmount: 50, buy: { 512: 100 } }, { minAmount: 50, buy: {} },
  { minAmount: 50, buy: { 501: 200 }, weight: 80 }])
  eq((await denied.call(denied.prepare({ settings }))).status, 422);
eq(denied.state.saves, 0); eq(denied.state.receipt, null);
// Lawful prerequisite: existing stock 300, buy minimum 301, refill target 333.
const cr2 = fixture('TEST_PLAYER');
cr2.state.inventory = [{ itemId: 501, amount: 300 }];
for (const row of cr2.state.config.combat.itemUse) row.conditions.hp = '<60%';
const cr2Original = clone(cr2.state.config), cr2Inventory = clone(cr2.state.inventory);
eq((await cr2.call(cr2.prepare({ settings: { minAmount: 301, buy: { 501: 333 } } }))).status, 200);
eq(nativeSupplyPolicy(cr2.state.config).buyRules.find(row => row.itemId === 501),
  { itemId: 501, minAmount: 301, maxAmount: 333 });
eq(nativeSupplyPolicy(cr2.state.config, { healTotal: true }).healTotalBelow, 301);
eq(cr2.state.inventory[0].amount < 301 && cr2.state.inventory[0].amount < 333, true);
eq(cr2.state.inventory, cr2Inventory); eq(cr2.state.config.combat, cr2Original.combat);
eq((await cr2.call(cr2.restore())).status, 200);
eq(cr2.state.config.supply, cr2Original.supply);
eq(cr2.state.config.combat, cr2Original.combat); eq(cr2.state.inventory, cr2Inventory);
const upper = fixture('TEST_PLAYER');
eq((await upper.call(upper.prepare({ settings: { minAmount: 30000, buy: { 501: 30000 } } }))).status, 200);
eq(nativeSupplyPolicy(upper.state.config).buyRules.find(row => row.itemId === 501),
  { itemId: 501, minAmount: 30000, maxAmount: 30000 });
eq((await fixture('TEST_PLAYER', { readIdentity: async () => ({ accountId: 2000102, charId: 150990 }) })
  .call(denied.prepare())).status, 403);
// G8L-211: a target that is not is_test=1 (or an unwired check) is refused before any read/write.
for (const isTestCharacter of [async () => false, undefined]) {
  const notTest = fixture('TEST_PLAYER', { isTestCharacter });
  eq((await notTest.call(notTest.prepare())).status, 403);
  eq((await notTest.get()).status, 403);
  eq(notTest.state.saves, 0); eq(notTest.state.receipt, null);
}
const busy = fixture(); busy.locks.set(150990, 'other'); eq((await busy.call(busy.prepare())).status, 409);
const stale = fixture(); stale.state.fresh = false; eq((await stale.call(stale.prepare())).status, 409);
const pending = fixture(); pending.state.pending = true;
eq((await pending.call(pending.prepare())).status, 202);
eq((await pending.call(pending.restore())).status, 409);
pending.state.pending = false;
for (const command of pending.commands.values()) command.status = 'CONFIRMED';
pending.state.policy = nativeSupplyPolicy(pending.state.config);
eq((await pending.get()).body.receipt.phase, 'PREPARED');
pending.state.pending = true; const restorePending = pending.restore();
eq((await pending.call(restorePending)).status, 202);
eq((await pending.call(pending.restore())).status, 409);
pending.state.pending = false;
for (const command of pending.commands.values()) command.status = 'CONFIRMED';
pending.state.policy = nativeSupplyPolicy(pending.state.config);
eq((await pending.get()).body.receipt.phase, 'RESTORED');
eq((await pending.call(pending.prepare())).status, 200);
for (const property of ['wrongPolicy', 'wrongChar', 'rejected']) {
  const f = fixture(); f.state[property] = true; eq((await f.call(f.prepare())).status, 409);
  assert.ok(f.state.receipt.originalSupply); checks++;
}
const noCommand = fixture('TEST_PLAYER', { saveConfig: async (_a, body) => ({ config: body.config, execution: { reason: 'NATIVE_UNAVAILABLE' } }) });
eq((await noCommand.call(noCommand.prepare())).status, 503);
const drift = fixture(); await drift.call(drift.prepare());
drift.state.config.supply.weightTriggerPercent = 88;
eq((await drift.call(drift.restore())).status, 409); eq(drift.state.saves, 1);
const auditFail = fixture('TEST_PLAYER', { store: { read: async () => null, write: async () => { throw Error('disk unavailable'); } } });
eq((await auditFail.call(auditFail.prepare())).status, 503); eq(auditFail.state.saves, 0);
const saveFail = fixture('TEST_PLAYER', { saveConfig: async () => { throw Object.assign(Error('conflict'), { statusCode: 409 }); } });
eq((await saveFail.call(saveFail.prepare())).status, 409); assert.ok(saveFail.state.receipt.originalSupply); checks++;
// Durable bounded snapshot survives module/transport recreation.
const temp = await mkdtemp(join(tmpdir(), 'g106-cr-supply-'));
try {
  const f = fixture(); const deps = { ...f.deps, store: undefined, instancesRoot: temp };
  // The mock also checks the durable snapshot exists before saving config.
  deps.saveConfig = async (account, body) => {
    f.state.receipt = JSON.parse(await readFile(join(temp, 'player_2000990/config/character_150990.json.cr-supply-test.json')));
    return f.deps.saveConfig(account, body);
  };
  const durable = createCrSupplyConfigTestTransport(deps);
  eq((await durable.request({ method: 'POST', body: f.prepare(), adminContext: admin })).status, 200);
  const restarted = createCrSupplyConfigTestTransport(deps);
  const snapshot = await restarted.request({ method: 'GET', body: { role: 'TEST_PLAYER' }, adminContext: admin });
  eq(snapshot.body.receipt.phase, 'PREPARED');
} finally { await rm(temp, { recursive: true, force: true }); }
// Exercise the actual route with server-resolved Admin authority, never a player session.
const ctx = createAdminTestFixtureContext({ adminAuthFromRequest: r => r.identity ?? null });
const access = { actorAdminId: 'developer-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
const jwtIdentity = { actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
const routed = fixture(), output = [], route = createCrSupplyConfigTestRoute({ ...routed.deps,
  enabled: () => true,
  resolveAdminContext: ctx, requestBody: async r => r.body,
  json: (_response, status, body) => output.push({ status, body }) });
const url = new URL('https://admin.g8land.com/api/admin/test-fixture/cr-supply-config?role=TEST_PLAYER');
await route(url, { method: 'GET', headers: { host: 'play.g8land.com' }, actor: 'forged', local: true }, {});
eq(output.pop().status, 403);
// G8L-211: the Admin Host header alone is not an identity.
await route(url, { method: 'POST', headers: { host: 'admin.g8land.com' }, body: routed.prepare() }, {});
eq(output.pop().status, 403); eq(routed.state.saves, 0);
// A verified Access JWT is a human identity: tool routes refuse it.
await route(url, { method: 'POST', headers: { host: 'admin.g8land.com' }, identity: jwtIdentity, body: routed.prepare() }, {});
eq(output.pop().status, 403); eq(routed.state.saves, 0);
await route(url, { method: 'POST', headers: { host: '127.0.0.1:8788' }, identity: access, body: routed.prepare() }, {});
eq(output.pop().status, 200);
// The HTTP entry stays closed until the existing generic fixture flag is exactly 1.
const priorFlag = process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
let disabledReads = 0;
const gatedOutput = [], gated = fixture();
const gatedRoute = createCrSupplyConfigTestRoute({ ...gated.deps,
  resolveAdminContext: r => { disabledReads++; return ctx(r); },
  requestBody: async r => { disabledReads++; return r.body; },
  json: (_response, status, body) => gatedOutput.push({ status, body }) });
try {
  for (const value of [undefined, '0', 'true']) {
    if (value === undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
    else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = value;
    for (const method of ['GET', 'POST']) {
      eq(await gatedRoute(url, { method, headers: { host: 'admin.g8land.com' }, identity: access, body: gated.prepare() }, {}), true);
      eq(gatedOutput.pop(), { status: 503, body: { error: 'fixture_transport_disabled' } });
    }
  }
  eq(disabledReads, 0); eq(gated.state.saves, 0); eq(gated.state.writes, []);
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = '1';
  await gatedRoute(url, { method: 'GET', headers: { host: 'admin.g8land.com' }, identity: access }, {});
  eq(gatedOutput.pop().status, 200); eq(gated.state.saves, 0);
} finally {
  if (priorFlag === undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
  else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED = priorFlag;
}
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const invocation = source.indexOf('if (await handleCrSupplyConfigTest(url, request, response)) return');
for (const guard of ['supportRequestContext && isAdminApiPath(url.pathname)', '!mutationOriginAllowed(request)']) {
  const position = source.indexOf(guard);
  assert.ok(position >= 0 && invocation > position); checks++;
}
console.log(JSON.stringify({ result: 'PASS', layer: 'SOURCE_SYNTHETIC', checks,
  liveNative: 'NOT_RUN', browser: 'NOT_RUN', actorMutation: false }));
