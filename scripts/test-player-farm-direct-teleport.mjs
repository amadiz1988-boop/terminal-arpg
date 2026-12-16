import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { isKafraAction } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { isGachaAction } from '../ops/ro-stack/gacha-transaction.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { scenario } from './test-player-farm-coordinator-classification.mjs';

const account = { accountId: 1, characterId: 2 };
const starts = (f) => f.calls.filter(x => x.action === 'start_farm');
const arrive = (f, map = 'pay_fild04') => Object.assign(f.observation, {
  map, mode: 'PERSISTENT_IDLE', revision: f.observation.revision + 1,
});
const stop = (f) => f.api.stop(account, {}, { action: 'stop' });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

const remote = scenario();
await remote.select();
assert.ok(remote.durable().activation.rules.combatProfile);
assert.equal(starts(remote).length, 0, 'HTTP acceptance does not start a second Web command');
assert.equal(remote.calls[0].payload.farmRules.targetMap, 'pay_fild04');
assert.equal(remote.pendingRelocations.size, 0);
assert.equal(remote.api.reconcile, undefined);

// Same-map activation is still shipped and must validate authoritative position.
const same = scenario();
arrive(same);
await same.select();
assert.deepEqual(same.calls.map(x => x.action), ['start_farm']);
const stale = scenario(); arrive(stale);
stale.context.readPersistentAgentLiveStatusView = async () => ({ fresh: false, map: 'pay_fild04' });
await assert.rejects(stale.select(), /farm_arrival_not_confirmed/);
assert.equal(starts(stale).length, 0);

const town = scenario();
town.context.playerWorldMapProjection.townRows.set('payon', { kind: 'town', townTeleportAvailable: true });
town.context.playerWorldMapAvailability = async () => ({ towns: [{ map: 'payon', buttonState: 'AVAILABLE' }] });
await town.api.select(account, { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 7 }, 'payon', 'town');
assert.deepEqual(town.calls.map(x => x.action), ['world_map_teleport']);
assert.equal('farmRules' in town.calls[0].payload, false);

const invalidReplacement = scenario();
await invalidReplacement.select();
const prior = invalidReplacement.durable();
await assert.rejects(invalidReplacement.api.select(account,
  { liveStatus: { fresh: true, map: 'prontera' }, agentMode: 'PERSISTENT_IDLE', revision: 7 }, 'invalid_map'), /WORLD_MAP_DESTINATION_UNAVAILABLE/);
assert.equal(invalidReplacement.durable(), prior, 'read-only refusal preserves the earlier admitted trip');
assert.equal(invalidReplacement.calls.length, 1);

const uncertain = scenario();
uncertain.context.queueOwnershipCommand = async () => { throw Object.assign(new Error('lost reply'), {commandMayBeStored: true}); };
await assert.rejects(uncertain.select(), /lost reply/);
assert.equal(starts(uncertain).length, 0, 'uncertain admission never auto-resends from Web');

// The production command boundary must fence again after asynchronous policy
// resolution; the VM command stub does not stand in for SQL/Native acceptance.
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
assert.doesNotMatch(source, /async function (?:reconcilePersistedRelocations|reconcileDeferredFarmRestores|reconcileRelocations)\(/);
assert.match(source, /farmOperations\.assertCurrent\(\);\s*if \(action === 'start_farm'\) farmOperations\.recordActivation\(charId, commandId\);/);
// TypeScript parses the real write call: no suspension may intervene between the final fence and SQL invocation.
const ts = (await import('typescript')).default;
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const queue = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'queueOwnershipCommand');
assert.ok(queue?.body, 'actual queueOwnershipCommand must exist');
const awaits = [], fences = [];
function visit(node) {
  if (ts.isAwaitExpression(node)) awaits.push(node);
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'farmOperations.assertCurrent') fences.push(node);
  ts.forEachChild(node, visit);
}
visit(queue.body);
const write = awaits.find(node => ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'sql' && node.expression.arguments[0]?.getText(ast).startsWith('buildAgentCommandInsertSql('));
assert.ok(write, 'find the real SQL command INSERT');
const fence = fences.filter(node => node.end < write.pos).at(-1);
assert.ok(fence, 'the final operation fence precedes INSERT');
assert.equal(awaits.filter(node => node.pos > fence.end && node.pos < write.pos).length, 0, 'assertCurrent to write invocation has no intervening await');
assert.ok(source.slice(fence.end, write.pos).includes('commandResultPush.register(charId, commandId, action)'), 'result registration remains inside the synchronous fence/write interval');
const gate = createFarmOperationLifecycle();
const policyEntered = deferred(), policyRelease = deferred();
let inserts = 0;
const queueSource = source.slice(source.indexOf('async function queueOwnershipCommand('),
  source.indexOf('await sql(`CREATE TABLE IF NOT EXISTS web_sessions ('));
const actualQueue = runInNewContext(`${queueSource}\nqueueOwnershipCommand`, {
  farmOperations: gate, ownershipActions: new Set(['start_farm']), rolloutGatedActions: new Set(),
  isKafraAction, isGachaAction, activeRequestIntent, allocationPayload, SERVER_AGENT_OWNER, STATE_REVISION: Symbol('fixture revision'),
  runtimeMode: 'production', commandIdPattern: /^[a-f0-9-]{36}$/, randomUUID, createHash,
  nativeSupplyPolicyCommandEnabled: false,
  buildCanonicalFarmRules: async (_account, payload) => {
    policyEntered.resolve(); await policyRelease.promise; return payload;
  },
  sql: async () => { inserts++; throw new Error('unexpected SQL'); },
});
const resolving = gate.run(2, () => actualQueue(account, 2,
  { action: 'start_farm', expectedRevision: 7 }, { targetMap: 'pay_fild04' }));
await policyEntered.promise;
const stopping = gate.cancel(2, async () => {});
policyRelease.resolve();
await assert.rejects(resolving, /farm_intent_cancelled/);
await stopping;
assert.equal(inserts, 0, 'actual queue SQL fence blocks cancellation during policy await');
await tick();
console.log('DIRECT_TELEPORT_FARM_REGRESSION=PASS native-arrival-handoff same-map town stale-authority invalid-replacement uncertain-no-resend policy-await-cancellation');
