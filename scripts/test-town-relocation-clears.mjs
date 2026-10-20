// G8L-211 W-RELOC (contract v0.4 §12.3, flow-verify P9): after a town / World Tree teleport reaches a terminal
// command state, the player's "hunt" press must not answer 409 farm_relocation_in_progress.
// Source/API regression only: the real queuePlayerWorldMapTeleport runs in a VM; SQL, Native and the hub are fakes.
// The single command read is a player-press read (no loop, no timer).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { createPendingRelease, releasesPending } from '../ops/ro-stack/dashboard/pending-release.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId }
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';

const stack = resolve(process.env.W_RELOC_STACK_ROOT ?? join(import.meta.dirname, '../ops/ro-stack'));
const { buildPlayerWorldMapProjection } = await import(pathToFileURL(join(stack, 'persistent-agent/player-world-map-projection.mjs')));
const { worldMapTeleportDecision, worldMapTeleportCost } = await import(pathToFileURL(join(stack, 'persistent-agent/world-map-teleport-policy.mjs')));
const source = await readFile(join(stack, 'dashboard.mjs'), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source boundary: ${start}`);
  return source.slice(a, b);
}
const availability = between('async function playerWorldMapAvailability(', 'const webExperienceRegistry =');
const queue = between('const teleportRequests = createTeleportRequestDedupe();', 'async function queueServerAgentRelocation(');
const relocation = between('async function queueServerAgentRelocation(', 'async function queueServerAgentRelocationPrepared(');
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const base = buildPlayerWorldMapProjection({ mapInfo: { maps: {}, worldMap: { regions: [], width: 1, height: 1 } },
  catalog: new Map(), mapCache: new Map(), townFlagMaps: new Set(), sourceIndex: { maps: [] }, savedPointSources: [] });
const hub = base.townRows.get('g8l_hub');
const farm = { ...hub, map: 'prt_fild08', name: 'Prontera Field 8', kind: 'farm', farmSelectionAvailable: true,
  townTeleportAvailable: false, minLevel: 1, landing: { x: 100, y: 100 } };
const projection = { ...base, farmRows: new Map([['prt_fild08', farm]]),
  townRows: new Map([['g8l_hub', hub], ['prontera', { ...hub, map: 'prontera', name: 'Prontera', minLevel: 1,
    landing: { x: 150, y: 180 } }]]) };

const TOWN_COMMAND = 'a'.repeat(8) + '-0000-4000-8000-' + 'b'.repeat(12);
function harness({ onRead = null, commandStatus, pendingKind = 'town', stage = 'WAIT_WORLD_MAP_ARRIVAL', commandRow = 'row', pendingTarget = 'g8l_hub',
  durable = { characterId: 2, targetMap: 'g8l_hub', kind: 'world-map-town' } } = {}) {
  const account = { accountId: 1, characterId: 2 };
  const reads = { command: 0 }, commands = [];
  let marker = durable;
  const pendingRelocations = new Map([[2, { accountId: 1, charId: 2, targetMap: pendingTarget, kind: pendingKind, stage,
    commandId: TOWN_COMMAND, deadline: Date.now() + 60_000 }]]);
  const context = { HttpError, createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId,
    randomUUID, worldMapTeleportDecision, worldMapTeleportCost, farmOperations: createFarmOperationLifecycle(),
    playerWorldMapProjection: projection, pendingRelocations, deferredFarmResume: new Map(), relocationRequests: new Map(), // W1 fix4: charId -> guard token
   
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000, nativeSupplyPolicyCommandEnabled: false,
    worldMapTownFlagMaps: new Set(['g8l_hub', 'prontera']),
    sql: async () => '99\t1000000\t0\tg8l_hub\t19\t16',
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: 'g8l_hub', zeny: 1_000_000, agentMode: 'PERSISTENT_IDLE' }),
    readPersistedRelocation: async () => marker,
    writeJsonAtomic: async (_, value) => { marker = value; },
    writePersistedRelocation: async (_, targetMap, kind, extra) => { marker = { characterId: 2, targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { marker = null; },
    getOwnershipCommand: async (_, charId, id) => {
      reads.command++;
      onRead?.(pendingRelocations);
      if (id !== TOWN_COMMAND || commandRow !== 'row') throw new HttpError(404, 'command_not_found');
      return { commandId: id, charId, action: 'world_map_teleport', status: commandStatus };
    },
    queueOwnershipCommand: async (_, charId, command, payload) => {
      const row = { ...command, commandId: command.commandId ?? randomUUID(), payload, status: 'QUEUED' };
      commands.push(row); return row;
    },
    readGrindTarget: async () => null,
    mapRoutingIndex: { maps: {} },
    FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
    farmSelectionActivation: async () => ({ commandId: randomUUID() }),
    ensureIdleFarmSupplyPolicy: async (_, controller) => controller,
    readFarmMapSupplyPreflight: async () => ({ allowed: true }),
    loadNativeSupplyPolicy: async () => ({}),
    farmMapEligibility: () => ({ map: {}, farmable: true, farmSelectionAvailable: true }),
    observationConfigCache: new Map(), instancesRoot: 'in-memory-only', instanceId: () => 'x',
    join: (...parts) => parts.join('/'),
  };
  // the real release helpers (dashboard/pending-release.mjs) over this harness's own maps and marker
  context.releasesPending = releasesPending;
  context.pendingRelease = createPendingRelease({ pendingRelocations, relocationRequests: context.relocationRequests,
    readPersistedRelocation: context.readPersistedRelocation, clearPersistedRelocation: context.clearPersistedRelocation });
  const run = runInNewContext(`${availability}\n${queue}\n${relocation}\n({ queuePlayerWorldMapTeleport, queueServerAgentRelocation })`, context);
  const controller = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: 5,
    liveStatus: { fresh: true, map: 'g8l_hub', revision: 5, zeny: 1_000_000 } };
  return { run, account, controller, pendingRelocations, reads, commands, marker: () => marker,
    press: async () => {
      try { return { ok: true, value: await run.queuePlayerWorldMapTeleport(account, controller, 'prt_fild08', 'farm') }; }
      catch (error) { return { ok: false, statusCode: error.statusCode, error: error.message }; }
    } };
}
let checks = 0;

// 1. P9: town / World Tree teleport already in a terminal state -> the hunt press passes, pending + marker are gone.
for (const status of ['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED']) {
  const h = harness({ commandStatus: status });
  const result = await h.press();
  console.log(JSON.stringify({ case: `town-${status}-then-hunt`, ok: result.ok, statusCode: result.statusCode ?? null,
    error: result.error ?? null, commandReads: h.reads.command, actions: h.commands.map(row => row.action) }));
  assert.equal(result.ok, true, `${status}: hunt press must not be refused, got ${result.statusCode} ${result.error}`);
  assert.equal(result.value.reason, 'WORLD_MAP_TELEPORT_QUEUED');
  assert.deepEqual(h.commands.map(row => row.action), ['world_map_teleport']);
  assert.equal(h.reads.command, 1, 'one player-press read, no loop');
  assert.equal(h.pendingRelocations.get(2)?.kind, 'farm', 'the old town pending is replaced by the new farm one');
  checks++;
}

// 2. Not terminal yet (QUEUED / ACCEPTED): still 409, one read, nothing queued, pending kept.
for (const status of ['QUEUED', 'ACCEPTED']) {
  const h = harness({ commandStatus: status });
  const result = await h.press();
  assert.equal(result.ok, false); assert.equal(result.statusCode, 409); assert.equal(result.error, 'farm_relocation_in_progress');
  assert.equal(h.reads.command, 1); assert.equal(h.commands.length, 0);
  assert.equal(h.pendingRelocations.get(2)?.kind, 'town');
  assert.equal(h.marker()?.kind, 'world-map-town', 'durable intent is untouched while the command is live');
  checks++;
}

// 3. The command row cannot be read: unknown is not terminal -> fail closed with the same 409.
{
  const h = harness({ commandStatus: 'CONFIRMED', commandRow: 'missing' });
  const result = await h.press();
  assert.equal(result.statusCode, 409); assert.equal(result.error, 'farm_relocation_in_progress');
  assert.equal(h.reads.command, 1); assert.equal(h.pendingRelocations.get(2)?.kind, 'town');
  checks++;
}

// 4. A CONFIRMED command releases only a town teleport waiting for arrival. Farm pendings and other stages keep their guard on
//    CONFIRMED (W1 hotfix: they are read once now, because a rejected one is released - group 7 - but a confirmed one is not).
for (const [pendingKind, stage, pendingTarget] of [['farm', 'WAIT_FARM'], ['farm', 'WAIT_WORLD_MAP_ARRIVAL', 'prt_fild08'],
  ['town', 'WAIT_WORLD_MAP_IDLE'], [undefined, 'WAIT_FARM']]) {
  const h = harness({ commandStatus: 'CONFIRMED', pendingKind, stage, ...(pendingTarget ? { pendingTarget } : {}) });
  const result = await h.press();
  assert.equal(result.statusCode, 409, `${pendingKind}/${stage}`); assert.equal(result.error, 'farm_relocation_in_progress');
  assert.equal(h.reads.command, 1, 'one player-press read'); assert.equal(h.commands.length, 0);
  assert.ok(h.pendingRelocations.has(2), `${pendingKind}/${stage}: confirmed keeps the guard`);
  checks++;
}

// 5. queueServerAgentRelocation releases a settled town pending too, and clears only this character's town intent.
{
  const h = harness({ commandStatus: 'CONFIRMED' });
  await h.run.queueServerAgentRelocation(h.account, h.controller, 'prt_fild08').catch(() => {});
  assert.notEqual(h.pendingRelocations.get(2)?.kind, 'town', 'settled town pending released');
  assert.notEqual(h.marker()?.kind, 'world-map-town', 'durable town intent cleared');
  assert.equal(h.reads.command, 1);
  // Another character's / another map's / another kind's durable intent is never cleared by this release.
  for (const durable of [{ characterId: 9, targetMap: 'g8l_hub', kind: 'world-map-town' },
    { characterId: 2, targetMap: 'prontera', kind: 'world-map-town' }, { characterId: 2, targetMap: 'g8l_hub', kind: 'world-map-farm' }]) {
    const o = harness({ commandStatus: 'CONFIRMED', durable });
    await o.run.queueServerAgentRelocation(o.account, o.controller, 'prt_fild08').catch(() => {});
    assert.equal(o.pendingRelocations.get(2)?.kind === 'town', false);
    assert.deepEqual(o.marker(), durable, JSON.stringify(durable));
  }
  checks++;
}

// 6. Static: the release is one read, no timer / loop; the browser shows Chinese, never the raw reason code.
{
  const helper = between('async function releaseSettledTownPending(', 'async function queueServerAgentRelocation(');
  assert.doesNotMatch(helper, /\bsleep\(|setTimeout|setInterval|while\s*\(|for\s*\(/);
  assert.equal((helper.match(/getOwnershipCommand\(/g) ?? []).length, 1);
  // W2-B moved the hunt/stop refusal table from app.js into state-delta.js (StateDelta.automationReasonText).
  const app = await readFile(join(stack, 'dashboard/app.js'), 'utf8') + await readFile(join(stack, 'dashboard/state-delta.js'), 'utf8');
  assert.match(app, /farm_relocation_in_progress:\s*'[^']*[一-鿿][^']*'/, 'app.js automation error table has a Chinese text');
  const tree = await readFile(join(stack, 'dashboard/world-tree-return.mjs'), 'utf8');
  const treeText = tree.match(/farm_relocation_in_progress:\s*'([^']+)'/)?.[1];
  assert.ok(treeText);
  assert.ok(app.includes(`farm_relocation_in_progress: '${treeText}'`), 'same text as world-tree-return.mjs:25');
  checks++;
}

// 7. W1 hotfix (smoke after go-live, 150128): a pending whose command Native REJECTED (or closed without a known result) is released at
//    the player's next press, whatever its stage or kind - the same one read, no loop. The push path (pending-release.mjs onSettled)
//    does it first; this covers a push nobody was watching. After a rejection the very next press is not a 409.
for (const [pendingKind, stage] of [['farm', 'WAIT_WORLD_MAP_ARRIVAL'], ['town', 'WAIT_WORLD_MAP_ARRIVAL'], ['farm', 'WAIT_WORLD_MAP_IDLE'],
  [undefined, 'WAIT_PREPARED_FARM'], [undefined, 'WAIT_FARM'], [undefined, 'WAIT_PAID_FARM_RESUME'], [undefined, 'WAIT_START_FARM']]) {
  for (const status of ['REJECTED', 'FAILED', 'CANCELLED']) {
    const durable = { characterId: 2, targetMap: 'prt_fild08', kind: pendingKind === 'town' ? 'world-map-town' : 'world-map-farm' };
    const h = harness({ commandStatus: status, pendingKind, stage,
      pendingTarget: pendingKind === 'town' ? 'g8l_hub' : 'prt_fild08', durable: pendingKind === 'town' ? { ...durable, targetMap: 'g8l_hub' } : durable });
    const result = await h.press();
    assert.equal(result.ok, true, `${pendingKind}/${stage}/${status}: the press after a rejection must pass, got ${result.statusCode} ${result.error}`);
    assert.equal(result.value.reason, 'WORLD_MAP_TELEPORT_QUEUED');
    assert.equal(h.reads.command, 1, 'one player-press read, no loop');
    assert.equal(h.pendingRelocations.get(2)?.commandId === TOWN_COMMAND, false, 'the rejected pending is replaced by the new press');
    checks++;
  }
}
// A rejected command whose pending was replaced meanwhile, a command we cannot read, and a pending without a command never release.
{
  const h = harness({ commandStatus: 'REJECTED', pendingKind: 'farm', stage: 'WAIT_FARM', commandRow: 'missing' });
  const result = await h.press();
  assert.equal(result.statusCode, 409); assert.equal(h.pendingRelocations.get(2)?.commandId, TOWN_COMMAND);
  checks++;
}
{
  const h = harness({ commandStatus: 'REJECTED', pendingKind: 'farm', stage: 'WAIT_FARM' });
  delete h.pendingRelocations.get(2).commandId;
  const result = await h.press();
  assert.equal(result.statusCode, 409); assert.equal(h.reads.command, 0);
  checks++;
}
// The pending is replaced by a newer press while the one read is in flight: the newer pending is never released by the older command.
{
  const newer = { accountId: 1, charId: 2, targetMap: 'prt_fild08', kind: 'farm', stage: 'WAIT_FARM', commandId: 'c'.repeat(8) + '-0000-4000-8000-' + 'd'.repeat(12) };
  const h = harness({ commandStatus: 'REJECTED', pendingKind: 'farm', stage: 'WAIT_FARM', pendingTarget: 'prt_fild08',
    onRead: (maps) => maps.set(2, newer) });
  const result = await h.press();
  assert.equal(result.statusCode, 409, 'the newer pending still guards');
  assert.equal(h.pendingRelocations.get(2), newer, 'the newer pending is untouched');
  checks++;
}
// Not rejected yet: still the guard (QUEUED / ACCEPTED), for the farm stages too.
for (const status of ['QUEUED', 'ACCEPTED']) {
  const h = harness({ commandStatus: status, pendingKind: 'farm', stage: 'WAIT_WORLD_MAP_ARRIVAL', pendingTarget: 'prt_fild08' });
  const result = await h.press();
  assert.equal(result.statusCode, 409); assert.equal(h.commands.length, 0); assert.ok(h.pendingRelocations.has(2));
  checks++;
}

console.log(`W_RELOC_TOWN_CLEARS_PASS scenarios=${checks} live=NOT_RUN`);
