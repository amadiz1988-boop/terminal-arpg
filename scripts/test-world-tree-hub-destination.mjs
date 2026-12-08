// Hub destination under the current admission (P-ASYNC-5 §4.3): one world_map_teleport from memory.
// The route refuses a town destination while supplying, before any write; the World Tree hub is the exception
// (dashboard.mjs refuseWhileSupplying; supply-travel-guard.js isSupplyTownTravelBlocked). Native decides the rest.
// Real modules only: createCommandAdmission, createPushReadModel, SupplyTravelGuard. No source slice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommandAdmission} from '../ops/ro-stack/command-admission.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {buildPlayerWorldMapProjection} from '../ops/ro-stack/persistent-agent/player-world-map-projection.mjs';
import '../ops/ro-stack/dashboard/supply-travel-guard.js';

const {isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT} = globalThis.SupplyTravelGuard;
const ROW = {id: 'travel.town'};
const ID = '123e4567-e89b-42d3-a456-426614174000';
const ACCOUNT = {accountId: 1, characterId: 2};
// The hub row comes from the real projection, which places it without any map data
// (player-world-map-projection.mjs). The other two towns are catalogue fixtures.
const hubRow = buildPlayerWorldMapProjection({mapInfo: {maps: {}, worldMap: {regions: []}}, catalog: new Map(),
  mapCache: new Map(), townFlagMaps: new Set(), sourceIndex: {maps: []}, savedPointSources: []}).townRows.get('g8l_hub');
const TOWNS = new Map([
  ['g8l_hub', hubRow],
  ['prontera', {kind: 'town', townTeleportAvailable: true, landing: {x: 156, y: 191}}],
  ['closed', {kind: 'town', townTeleportAvailable: false}],
]);

// The route's two steps, in its order: the supply guard reads the pushed mirror, then admission writes once.
function route(frame, {revision = 7, capability = {controller: 'SERVER_AGENT', resident: true, rolloutAllowed: true}} = {}) {
  const mirror = new Map();
  const model = createPushReadModel({mirror: id => mirror.get(Number(id)) ?? null, classify: () => undefined});
  if (frame) {
    mirror.set(ACCOUNT.characterId, {epoch: 1, f: frame, updatedAt: 1, sentAt: {}});
    model.accept({type: 'full', cid: ACCOUNT.characterId, epoch: 1, f: frame});
  }
  const inserts = [];
  const admission = createCommandAdmission({
    capabilities: {read: () => capability},
    mapRow: (kind, mapId) => kind === 'town' ? TOWNS.get(mapId) ?? null : null,
    farmProfile: async () => ({}),
    currentRevision: () => revision,
    enqueue: async (_account, charId, body, payload) => {
      inserts.push({charId, action: body.action, commandId: body.commandId, expectedRevision: body.expectedRevision, payload});
      return {commandId: body.commandId, status: 'QUEUED', charId, action: body.action};
    },
    refuse: (status, code, mark) => Object.assign(new Error(code), {statusCode: status, code, mark}),
  });
  return async body => {
    const snapshot = model.snapshot(ACCOUNT);
    if (isSupplyTownTravelBlocked(body.mapId, snapshot?.runtimePhase, snapshot?.supplyPhase, snapshot?.supplyFlowOwns))
      return {statusCode: 409, body: {error: SUPPLY_TRAVEL_BLOCKED_TEXT, code: 'SUPPLY_IN_PROGRESS'}, inserts};
    try {
      const admitted = await admission.admitCommandRow(ROW, ACCOUNT, body);
      return {statusCode: 202, body: admitted, inserts};
    } catch (error) {
      return {statusCode: error.statusCode, body: {error: error.message, code: error.code}, inserts};
    }
  };
}
const idle = {map: 'prontera', phase: 'IDLE', rev: 7};

test('the hub is a town landing and a pushed idle press admits one teleport', async () => {
  const hub = TOWNS.get('g8l_hub');
  assert.equal(hub.kind, 'town');
  assert.equal(hub.townTeleportAvailable, true);
  assert.equal(hub.kafraSaveService, false);
  assert.deepEqual({x: hub.landing.x, y: hub.landing.y}, {x: 200, y: 170});
  const post = route(idle);
  const result = await post({mapId: 'g8l_hub', commandId: ID});
  assert.equal(result.statusCode, 202);
  assert.equal(result.body.executor, 'SERVER_AGENT');
  assert.equal(result.body.command.status, 'QUEUED');
  assert.equal(result.body.command.action, 'world_map_teleport');
  assert.equal(result.inserts.length, 1);
  assert.deepEqual(result.inserts[0].payload, {targetMap: 'g8l_hub', kind: 'town', anchorX: 200, anchorY: 170, intentVersion: 2});
  assert.equal(result.inserts[0].expectedRevision, 7);
});

test('supply blocks a town but never the hub, and only before the write', async () => {
  for (const frame of [{...idle, phase: 'SUPPLY'}, {...idle, supplyOwns: true}]) {
    const town = await route(frame)({mapId: 'prontera', commandId: ID});
    assert.equal(town.statusCode, 409, JSON.stringify(frame));
    assert.equal(town.body.code, 'SUPPLY_IN_PROGRESS');
    assert.equal(town.body.error, '補給中，完成後再操作');
    assert.equal(town.inserts.length, 0, 'a supply refusal writes nothing');
    const hub = await route(frame)({mapId: 'g8l_hub', commandId: ID});
    assert.equal(hub.statusCode, 202, JSON.stringify(frame));
    assert.equal(hub.inserts.length, 1);
    assert.equal(hub.inserts[0].payload.targetMap, 'g8l_hub');
  }
  // Native's owner flag decides alone: supplyOwns false admits even while the phase still says SUPPLY.
  const released = await route({...idle, phase: 'SUPPLY', supplyOwns: false})({mapId: 'prontera', commandId: ID});
  assert.equal(released.statusCode, 202);
  assert.equal(released.inserts[0].payload.targetMap, 'prontera');
});

test('a press the catalogue cannot place is refused before the write', async () => {
  const unknown = await route(idle)({mapId: 'unknown', commandId: ID});
  assert.equal(unknown.statusCode, 409);
  assert.equal(unknown.body.code, 'WORLD_MAP_DESTINATION_UNAVAILABLE');
  assert.equal(unknown.inserts.length, 0);
  const closed = await route(idle)({mapId: 'closed', commandId: ID});
  assert.equal(closed.statusCode, 409);
  assert.equal(closed.inserts.length, 0);
  const malformed = await route(idle)({mapId: 'BAD MAP', commandId: ID});
  assert.equal(malformed.statusCode, 422);
  assert.equal(malformed.body.code, 'invalid_destination');
  assert.equal(malformed.inserts.length, 0);
});

test('admission refuses from memory when the session or the pushed revision is missing', async () => {
  const unread = await route(idle, {revision: null})({mapId: 'g8l_hub', commandId: ID});
  assert.equal(unread.statusCode, 503);
  assert.equal(unread.body.code, 'PLAYER_STATE_UNAVAILABLE');
  assert.equal(unread.inserts.length, 0);
  const uncached = await route(idle, {capability: null})({mapId: 'g8l_hub', commandId: ID});
  assert.equal(uncached.statusCode, 503);
  assert.equal(uncached.inserts.length, 0);
  const client = await route(idle, {capability: {controller: 'CLIENT', resident: true, rolloutAllowed: true}})({mapId: 'g8l_hub', commandId: ID});
  assert.equal(client.statusCode, 409);
  assert.equal(client.body.code, 'SERVER_AGENT_REQUIRED');
  assert.equal(client.inserts.length, 0);
});

test('keeping the pending trip is hub only and is copied into the one payload', async () => {
  const kept = await route(idle)({mapId: 'g8l_hub', commandId: ID, preservePendingTeleport: true});
  assert.equal(kept.statusCode, 202);
  assert.equal(kept.inserts[0].payload.preserveTrip, true);
  assert.equal(kept.inserts.length, 1);
  const elsewhere = await route(idle)({mapId: 'prontera', commandId: ID, preservePendingTeleport: true});
  assert.equal(elsewhere.statusCode, 409);
  assert.equal(elsewhere.body.code, 'WORLD_MAP_DESTINATION_UNAVAILABLE');
  assert.equal(elsewhere.inserts.length, 0);
});
