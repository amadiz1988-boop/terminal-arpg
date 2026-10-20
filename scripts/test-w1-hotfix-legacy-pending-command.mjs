// W1 熱修：「換掛機圖」的三個舊階段（WAIT_START_FARM、WAIT_IDLE、RELOCATION）以前沒有記下 stop_farm 指令的 commandId，
// 所以 Native 拒絕那個 stop_farm 時沒有任何東西對得上、pending 永遠卡著（再按一律 409 farm_relocation_in_progress）。
// 現在每個階段都帶 commandId，終態推送（pending-release.mjs）才找得到它。
// 跑 dashboard.mjs 真的 queueServerAgentRelocationPrepared（原文切片），指令佇列／檔案是有界的替身；pending 取回後交給真的 createPendingRelease 釋放。
// 變異測試用 W1_HF_STACK 指到被改過的 ops/ro-stack 副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const stack = process.env.W1_HF_STACK ? resolve(process.env.W1_HF_STACK) : join(root, 'ops/ro-stack');
const { createPendingRelease } = await import(pathToFileURL(join(stack, 'dashboard/pending-release.mjs')).href);
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');
const body = (() => {
  const a = source.indexOf('async function queueServerAgentRelocationPrepared(');
  const b = source.indexOf('\n// ---------------------------------------------------------------------------', a);
  assert.ok(a > 0 && b > a, 'production seam: queueServerAgentRelocationPrepared');
  return source.slice(a, b);
})();

function fixture({ plan, agentMode = 'AUTO_FARM', rejectCommand = false }) {
  const pendingRelocations = new Map(), relocationRequests = new Map(); // W1 fix4: charId -> guard token
  let marker = null;
  const files = new Map();
  const queued = [];
  const context = {
    HttpError: class HttpError extends Error {}, console: { warn() {}, info() {} }, createHash, randomUUID,
    RELOCATION_REASON: { FARM_ROUTE_UNAVAILABLE: 'farm_route_unavailable' }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    instancesRoot: 'fixture-root', instanceId: () => '1', join, observationConfigCache: new Map(), pendingRelocations,
    farmMapEligibility: () => ({ map: { name: 'Field' }, farmable: true, farmSelectionAvailable: true }),
    readServerAgentReadModel: async () => ({ inventory: [] }), readCharacterSavePoint: async () => ({ map: 'prontera' }),
    serverAgentWarpGraph: async () => ({}), planFarmMapChange: () => plan, readGrindTarget: async () => ({ mapId: 'other', source: 'PLAYER_OVERRIDE' }),
    readFile: async (target) => files.get(target), writeJsonAtomic: async (target, value) => { files.set(target, JSON.stringify(value)); },
    writeFile: async (target, value) => { files.set(target, value); }, rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    unlink: async (target) => { files.delete(target); },
    writePersistedRelocation: async (_account, targetMap) => { marker = { characterId: 1, targetMap, kind: 'route-farm' }; },
    clearPersistedRelocation: async () => { marker = null; },
    queueOwnershipCommand: async (_account, _char, command) => {
      if (rejectCommand) throw new Error('bounded dispatch failure');
      const row = { ...command, commandId: command.commandId ?? randomUUID() }; // W1 fix4: the caller chose the id before sending
      queued.push(row); return row;
    },
    coordinatorDeadlineMsForRouteSteps: () => 60_000, kafraContextForPlan: () => ({ npcName: 'fixture' }),
    createRelocationProgress: () => ({ index: 0 }),
  };
  const pendingRelease = createPendingRelease({ pendingRelocations, relocationRequests,
    readPersistedRelocation: async () => marker, clearPersistedRelocation: async () => { marker = null; } });
  context.pendingRelease = pendingRelease; // fix4: the code under test creates its pending (before sending) through this same send
  const select = vm.runInNewContext(`${body}\nqueueServerAgentRelocationPrepared`, context);
  return { pendingRelocations, queued, marker: () => marker, pendingRelease,
    press: () => select({ accountId: 1, characterId: 1 }, { liveStatus: { fresh: true, map: 'prontera' }, agentMode, revision: 7 }, 'prt_fild08') };
}

const PLANS = {
  WAIT_START_FARM: { mode: 'ALREADY_AT_DESTINATION', policy: 'DIRECT', reason: 'already_here' },
  WAIT_IDLE: { mode: 'DIRECT', policy: 'DIRECT', reason: 'direct', steps: [{ kind: 'START' }, { kind: 'DIRECT_TO_TARGET', route: [{ map: 'prontera' }, { map: 'prt_fild08' }] }] },
  RELOCATION: { mode: 'MULTIMODAL', policy: 'MULTIMODAL', reason: 'multi', steps: [{ kind: 'KAFRA_DIALOG_TRANSFER', npcMap: 'prontera' }, { kind: 'START_FARM', targetMap: 'prt_fild08' }] },
};
for (const [stage, plan] of Object.entries(PLANS)) {
  test(`${stage}：pending 記下 stop_farm 的 commandId；那個指令被拒就釋放（再按不會 409）`, async () => {
    const h = fixture({ plan });
    await h.press();
    const pending = h.pendingRelocations.get(1);
    assert.equal(pending?.stage, stage);
    const STOP_ID = h.queued.find((row) => row.action === 'stop_farm')?.commandId;
    assert.ok(STOP_ID, '前置：送出了 stop_farm');
    assert.equal(pending.commandId, STOP_ID, '舊階段也要帶指令 ID，終態推送才對得上');
    assert.notEqual(h.marker(), null, '拒絕之前意圖還在');
    h.pendingRelease.onSettled({ charId: 1, commandId: STOP_ID, action: 'stop_farm', status: 'REJECTED', reasonCode: 'STOP_NOT_ALLOWED' });
    assert.equal(h.pendingRelocations.size, 0, '被拒的 stop_farm 一到就釋放');
    await new Promise((r) => setImmediate(r));
    assert.equal(h.marker(), null);
  });
}

test('沒有指令可帶（farm 沒在跑、不用先停）：pending 沒有 commandId，不會被誤釋放', async () => {
  const h = fixture({ plan: PLANS.WAIT_IDLE, agentMode: 'PERSISTENT_IDLE' });
  await h.press();
  assert.equal(h.pendingRelocations.get(1)?.commandId, undefined);
  h.pendingRelease.onSettled({ charId: 1, commandId: randomUUID(), status: 'REJECTED' });
  assert.equal(h.pendingRelocations.size, 1);
});
