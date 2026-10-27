import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createWorldTreeServer } from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import { createRolloutGate } from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { isGachaAction } from '../ops/ro-stack/gacha-transaction.mjs';

// Execute the actual controller function only. Never import dashboard.mjs:
// its top level opens runtime services and performs schema operations.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const begin = source.indexOf('async function queueOwnershipCommand(');
const end = source.indexOf('await sql(`CREATE TABLE IF NOT EXISTS web_sessions (', begin);
assert.ok(begin >= 0 && end > begin);
const controller = source.slice(begin, end).trim();
assert.ok(controller.endsWith('}'));

const account = { accountId: 2000163, characterId: 150105 };
const commandId = '123e4567-e89b-42d3-a456-426614174000';
// Native npc/re/merchants/Dealer_Update.txt:168, no runtime/DB fixture.
const npcName = 'Tool Dealer#Extended_Prt';
function fixture() {
  return {
    consistent: true, available: true, revision: 660, inventoryGeneration: 10,
    map: 'prt_fild05', inventory: [
      { itemId: 501, inventoryIndex: 4, inventoryGeneration: 10, amount: 3 },
      { itemId: 501, inventoryIndex: 9, inventoryGeneration: 10, amount: 2 },
    ],
    shops: [{ npcName, targetMap: 'prt_fild05', shopType: 'NORMAL_ZENY',
      buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }],
      sell: [{ itemId: 501, inventoryIndex: 9, inventoryGeneration: 10, amount: 2, unitPrice: 25 }],
    }],
  };
}
function intent(overrides = {}) {
  return { action: 'service_shop_buy', commandId, expectedRevision: 660,
    npcName, targetMap: 'prt_fild05', itemId: 501, quantity: 1, ...overrides };
}
function harness(snapshot = fixture()) {
  const inserts = [];
  let stored;
  let reads = 0;
  class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const gate = createCommandGate({mode: 'enforce'});
  const rolloutGate = createRolloutGate({sql: async query => {
    if (query === 'SELECT global_enabled,eden_course_a_enabled,emergency_disabled,revision,updated_at FROM persistent_agent_rollout_policy WHERE policy_id=1 LIMIT 1;') return '1\t1\t0\t1\t0';
    assert.equal(query, 'SELECT COUNT(*) FROM persistent_agent_rollout_allowlist WHERE enabled=1 AND course_key=\'eden_course_a_v1\' AND (account_id=2000163 OR char_id=150105);');
    return '1';
  }});
  const context = vm.createContext({
    HttpError, createHash, farmOperations: { assertCurrent() {} },
    rolloutGate, commandWriteGrant, enqueueCommand, activeRequestIntent, buildCommandView, allocationPayload, SERVER_AGENT_OWNER,
    AUCTION_ACTIONS, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION, isGachaAction,
    stateSseBroker: {expectWake: cid => assert.equal(cid, account.characterId)}, notifyPersistentAgentCommand() {},
    commandResultPush: {has: () => false, register: (cid, id, action) => {
      assert.equal(cid, account.characterId); assert.equal(id, commandId); assert.ok(['service_shop_buy', 'service_shop_sell', 'service_heal'].includes(action));
    }, unregister: () => assert.fail('a valid fixture INSERT must not fail'), readAdmission: () => assert.fail('first insert needs no admission read')},
    ownershipActions: new Set(['service_shop_buy', 'service_shop_sell', 'service_heal']),
    worldTree: createWorldTreeServer({ HttpError }),
    rolloutGatedActions: new Set(['service_shop_buy', 'service_shop_sell']),
    recordRolloutEvent: async () => assert.fail('the fixture is allowlisted'), runtimeMode: 'offline-test',
    isKafraAction: () => false,
    commandIdPattern: /^[0-9a-f-]{36}$/i,
    readMerchantSnapshot: async () => { reads++; return snapshot; },
    escapeSql: (value) => String(value).replaceAll("'", "''"),
    sql: async (query) => {
      if (query.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
        const match = query.match(/VALUES \('([^']+)',150105,'([^']+)','(.*)','([a-f0-9]{64})',660,'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/);
        assert.ok(match, 'mock accepts only the expected single command INSERT');
        stored = { commandId: match[1], action: match[2], payload: JSON.parse(match[3]), hash: match[4] };
        inserts.push(stored);
        return '1\t42';
      }
      assert.match(query, /^SELECT payload_hash FROM persistent_agent_command WHERE command_id=/);
      return stored?.hash ?? '';
    },
    getOwnershipCommand: async () => {
      assert.ok(stored);
      return { commandId: stored.commandId, action: stored.action, expectedRevision: 660, status: 'QUEUED' };
    },
  });
  const helpers = source.slice(source.indexOf('function buildAgentCommandInsertSql('), begin);
  vm.runInContext(helpers + '\n' + controller, context, { timeout: 1000 });
  return { submit: (body) => gate.dispatch({method: 'POST', path: '/api/ro/agents/150105/ownership/commands', body},
      () => context.queueOwnershipCommand(account, 150105, body)),
    // The unregistered legacy action is tested at the controller boundary; it must reject before requesting a write grant.
    submitController: body => context.queueOwnershipCommand(account, 150105, body),
    inserts, reads: () => reads };
}
async function rejects(body, snapshot = fixture(), error = /MERCHANT_SELECTION_STALE|invalid_transition|invalid_payload/) {
  const h = harness(snapshot);
  await assert.rejects(h.submit(body), error);
  assert.equal(h.inserts.length, 0, 'rejected intent must not create a command');
}

test('real controller admits exact Native Tool Dealer space/# identity and queues one price-free item', async () => {
  const h = harness();
  const result = await h.submit(intent({ unitPrice: 1, totalAmount: 1, items: [{ itemId: 999 }] }));
  assert.equal(result.status, 'QUEUED');
  assert.equal(h.reads(), 1);
  assert.equal(h.inserts.length, 1);
  assert.deepEqual(h.inserts[0].payload, { npcName, targetMap: 'prt_fild05', itemId: 501, quantity: 1 });
});

test('existing simple NPC name still queues through catalog selection without quantity scope errors', async () => {
  const snapshot = fixture();
  snapshot.shops[0].npcName = 'ToolDealer';
  const h = harness(snapshot);
  await h.submit(intent({ npcName: 'ToolDealer' }));
  assert.equal(h.inserts.length, 1);
});

test('legal interior Tool Dealer#Extended_Prt1 requires its own map and catalog', async () => {
  const snapshot = fixture();
  snapshot.map = 'prt_in';
  Object.assign(snapshot.shops[0], { npcName: 'Tool Dealer#Extended_Prt1', targetMap: 'prt_in' });
  const h = harness(snapshot);
  await h.submit(intent({ npcName: 'Tool Dealer#Extended_Prt1', targetMap: 'prt_in' }));
  assert.equal(h.inserts.length, 1);
});

test('NPC aliases, unoffered item and quantity beyond selected catalog row reject', async () => {
  await rejects(intent({ npcName: 'ToolDealer' }));
  await rejects(intent({ npcName: 'Tool Dealer#Extended_Prt1' }));
  await rejects(intent({ itemId: 999 }));
  const snapshot = fixture();
  snapshot.shops[0].buy[0].maxQuantityPerCommand = 1;
  await rejects(intent({ quantity: 2 }), snapshot);
});

test('wrong requested map and catalog map inconsistent with current snapshot reject', async () => {
  await rejects(intent({ targetMap: 'prontera' }));
  const snapshot = fixture();
  snapshot.map = 'prontera';
  await rejects(intent(), snapshot);
});

test('unsupported shop type rejects even with matching NPC and item', async () => {
  const snapshot = fixture();
  snapshot.shops[0].shopType = 'CASH';
  await rejects(intent(), snapshot);
});

test('unavailable, inconsistent and revision-stale catalog cannot queue', async () => {
  await rejects(intent(), { ...fixture(), available: false }, /MERCHANT_CATALOG_UNAVAILABLE/);
  await rejects(intent(), { ...fixture(), consistent: false }, /MERCHANT_CATALOG_UNAVAILABLE/);
  await rejects(intent({ expectedRevision: 659 }), fixture(), /stale_revision/);
});

test('malicious and control-character NPC names reject even if an invalid catalog echoes them', async () => {
  for (const name of ["Tool'; DROP TABLE login;--", 'Tool\\Dealer', '<script>x</script>',
    'ToolDealer\n', 'Tool\rDealer', 'Tool\tDealer', 'Tool\0Dealer', 'Tool\x7fDealer', '', 'T'.repeat(32)]) {
    const snapshot = fixture();
    snapshot.shops[0].npcName = name;
    await rejects(intent({ npcName: name }), snapshot);
  }
});

test('map control characters reject even if the catalog echoes them', async () => {
  const snapshot = fixture();
  snapshot.map = snapshot.shops[0].targetMap = 'prt_fild05\n';
  await rejects(intent({ targetMap: 'prt_fild05\n' }), snapshot);
});

test('SELL preserves selected duplicate-item slot and generation, never first matching item', async () => {
  const h = harness();
  await h.submit(intent({ action: 'service_shop_sell', inventoryIndex: 9, inventoryGeneration: 10 }));
  assert.deepEqual(h.inserts[0].payload, { npcName, targetMap: 'prt_fild05',
    itemId: 501, quantity: 1, inventoryIndex: 9, inventoryGeneration: 10 });
});

test('SELL wrong slot, stale generation, missing identity and excessive amount cannot queue', async () => {
  const sale = intent({ action: 'service_shop_sell', inventoryIndex: 9, inventoryGeneration: 10 });
  for (const change of [{ inventoryIndex: 4 }, { inventoryGeneration: 9 },
    { inventoryIndex: undefined }, { inventoryGeneration: undefined }, { itemId: 502 }, { quantity: 3 }]) {
    await rejects({ ...sale, ...change });
  }
});

test('invalid or multi-item-only quantities cannot become commands', async () => {
  for (const quantity of [0, -1, 1.5, 30001, undefined]) await rejects(intent({ quantity }));
  await rejects(intent({ itemId: undefined, items: [{ itemId: 501, quantity: 1 }] }));
});

test('SELL catalog row and request cannot agree on a generation older than the snapshot', async () => {
  const snapshot = fixture();
  snapshot.shops[0].sell[0].inventoryGeneration = 9;
  await rejects(intent({ action: 'service_shop_sell', inventoryIndex: 9,
    inventoryGeneration: 9 }), snapshot, /MERCHANT_SELECTION_STALE/);
});

test('non-Merchant generic service keeps its original restricted NPC syntax', async () => {
  const h = harness();
  await assert.rejects(h.submitController(intent({ action: 'service_heal' })), /invalid_transition/);
  assert.equal(h.inserts.length, 0);
  assert.equal(h.reads(), 0);
});
