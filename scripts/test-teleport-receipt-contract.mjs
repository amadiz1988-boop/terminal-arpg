import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseWorldMapTeleportReceipt, parseTravelWingReceipt, parseWorldMapAdmissionProjection,
  parseTeleportFixtureReceipt, TELEPORT_RECEIPT_PARSERS } from '../ops/ro-stack/teleport-receipt-contract.mjs';
import { normalizeTeleportFixtureRequest, TELEPORT_FIXTURE_PROFILES } from '../ops/ro-stack/teleport-test-fixture.mjs';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const base = { operation: 'WORLD_MAP_TELEPORT', status: 'CONFIRMED', result: 'CONFIRMED', reasonCode: null,
  commandId: id, charId: 150200, kind: 'farm', sourceMap: 'prontera', sourceX: 116, sourceY: 73,
  destinationMap: 'prt_fild08', targetMap: 'prt_fild08', destinationX: 20, destinationY: 186,
  characterLevel: 70, requiredLevel: 3, fee: 30, zenyBefore: 100, zenyAfter: 70,
  cooldownApplied: true, cooldownStart: 1000, cooldownEnd: 1060, resultingRevision: 9, secret: 'x' };
const confirmed = parseWorldMapTeleportReceipt(base);
assert.equal(confirmed.fee, 30);
assert.equal(confirmed.secret, undefined, 'unknown fields are not projected');
assert.equal(parseWorldMapTeleportReceipt({ ...base, zenyAfter: 71 }), null, 'fee must match Zeny delta');
assert.equal(parseWorldMapTeleportReceipt({ ...base, destinationX: null }), null, 'confirmed needs arrival cell');
assert.equal(parseWorldMapTeleportReceipt({ ...base, targetMap: 'izlude' }), null);
const rejected = { ...base, status: 'REJECTED', result: 'REJECTED', reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN',
  destinationX: null, destinationY: null, fee: 30, zenyAfter: 100, cooldownApplied: false,
  cooldownStart: null, cooldownEnd: null, cooldownRemainingSeconds: 42 };
assert.equal(parseWorldMapTeleportReceipt(rejected).cooldownRemainingSeconds, 42);
assert.equal(parseWorldMapTeleportReceipt({ ...rejected, zenyAfter: 90 }), null, 'reject cannot move Zeny');

const fly = { operation: 'USE_FLY_WING', status: 'CONFIRMED', result: 'CONFIRMED', reasonCode: null,
  commandId: id, itemId: 601, sourceMap: 'prt_fild08', sourceX: 1, sourceY: 2, destinationMap: 'prt_fild08',
  targetMap: 'prt_fild08', destinationX: 3, destinationY: 4, savePoint: null, itemAmountBefore: 1,
  itemAmountAfter: 1, zenyBefore: 5, zenyAfter: 5, resultingRevision: 3 };
assert.ok(parseTravelWingReceipt(fly));
assert.equal(parseTravelWingReceipt({ ...fly, itemId: 602 }), null);
assert.ok(parseTravelWingReceipt({ ...fly, operation: 'USE_BUTTERFLY_WING', itemId: 602,
  savePoint: { map: 'prontera', x: 150, y: 33 } }));
assert.equal(parseTravelWingReceipt({ ...fly, operation: 'USE_BUTTERFLY_WING', itemId: 602 }), null,
  'butterfly receipt needs the authoritative save point');

const projection = { operation: 'WORLD_MAP_ADMISSION_PROJECTION', status: 'CONFIRMED', commandId: id,
  policy: { freeFarmLevelMax: 66, feePerRequiredLevel: 10, townFee: 0, townCooldownSeconds: 30,
    farmCooldownSeconds: 60, fieldToTownCooldownSeconds: 0 },
  entries: [{ mapId: 'prt_fild08', kind: 'farm', admitted: true, reason: 'ADMITTED', requiredLevel: 3,
    cooldownSeconds: 60 }], nativeInventory: null, resultingRevision: 4 };
assert.equal(parseWorldMapAdmissionProjection(projection).entries.length, 1);
assert.equal(parseWorldMapAdmissionProjection({ ...projection, policy: {} }), null);
assert.equal(TELEPORT_RECEIPT_PARSERS.world_map_admission_probe, parseWorldMapAdmissionProjection);
assert.ok(parseTeleportFixtureReceipt({ operation: 'TELEPORT_TEST_FIXTURE', status: 'CONFIRMED', commandId: id,
  profile: 'TELEPORT_ZENY_V1', before: {}, after: {} }));

assert.deepEqual(Object.keys(TELEPORT_FIXTURE_PROFILES).sort(), ['TELEPORT_BASE_LEVEL_V1',
  'TELEPORT_COOLDOWN_RESET_V1', 'TELEPORT_SAVE_POINT_V1', 'TELEPORT_WINGS_V1', 'TELEPORT_ZENY_V1']);
assert.equal(normalizeTeleportFixtureRequest({ profile: 'TELEPORT_BASE_LEVEL_V1', targetValue: 99 }).ok, true);
assert.equal(normalizeTeleportFixtureRequest({ profile: 'TELEPORT_BASE_LEVEL_V1', targetValue: 100 }).ok, false);
assert.equal(normalizeTeleportFixtureRequest({ profile: 'TELEPORT_WINGS_V1', targetValue: 1 }).ok, false);
assert.equal(normalizeTeleportFixtureRequest({ profile: 'TELEPORT_WINGS_V1', charId: 1 }).ok, false,
  'request cannot name a character');
assert.equal(normalizeTeleportFixtureRequest({ profile: 'TELEPORT_ARRIVAL_V1' }).ok, false);

const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
assert.match(dashboard, /TELEPORT_RECEIPT_PARSERS\[command\.action\] \|\| command\.action === 'use_item'/);
assert.match(dashboard, /url\.pathname === '\/api\/world-map-admission'/);
assert.match(dashboard, /adminContext\?\.authMethod !== 'LOCAL_ADMIN_TOKEN'/);
assert.match(dashboard, /savePoint: \/\^\[a-z0-9_\]\{1,31\}\$\/\.test\(savedMap/);
const app = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
assert.match(app, /function startWorldMapCooldown\(element, until, render, onExpire\)/);
assert.equal((app.match(/startWorldMapCooldown\(/g) ?? []).length, 3, 'farm button and town notice both tick');
assert.match(app, /Math\.ceil\(\(until - Date\.now\(\)\) \/ 1000\)/);
console.log('TELEPORT_RECEIPT_CONTRACT_PASS');
