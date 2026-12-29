// G8L-211 PK-N5 1a (N-05): the Web's live values are this server's push mirror, never the Native live export table.
// The controller status, manual travel, the M1 supply preflight, the admin roster and the public chat feed read 0 rows of
// persistent_agent_live_*; check-no-state-polling findRemovedReads turns any new FROM/JOIN of a live table red.
// rAthena be09a2bb: clif_updatestatus (clif.cpp:3637) sends the changed value to the viewer; nothing writes a table for another
// process to poll. Real dashboard.mjs functions (source slices), real relay + live projection; fake transport, fake SQL.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {mirrorLiveRow} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {createLiveStatusView, createControllerStatus, createUnavailableControllerStatus} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {farmMapSupplyPreflight} from '../ops/ro-stack/persistent-agent/farm-map-supply-preflight.mjs';
import {findRemovedReads, withoutFunctions, LIVE_EXPORT_READERS, LIVE_EXPORT_SCAN_FILES} from './check-no-state-polling.mjs';
import {FakeTransport} from './g211-notify-fixtures.mjs';
import {createAdminLive} from '../ops/ro-stack/persistent-agent/admin-live.mjs';

const STACK = new URL('../ops/ro-stack/', import.meta.url);
const source = ['dashboard.mjs', 'admin-roster.mjs'].map(f => readFileSync(new URL(f, STACK), 'utf8').replaceAll('\r\n', '\n')).join('\n');
function fn(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `dashboard.mjs function ${name}`);
  return source.slice(start, source.indexOf('\n}\n', start) + 2);
}
const CID = 7, AID = 70;

function rig() {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  transport.up();
  const live = createLiveProjection({relay});
  relay.subscribe(CID, 'page');
  const sql = [];
  const push = (f, seq = 1) => transport.emit({v: 1, t: seq === 1 ? 'full' : 'delta', cid: CID, epoch: 'e1', seq, f});
  return {transport, relay, live, sql, push, broker: {relay, live}};
}

function load(names, extra) {
  return vm.runInNewContext(`${names.map(fn).join('\n')}; ({${names.join(',')}})`, {
    Number, Array, Object, JSON, Math, Date, Promise, String, Map, Set, LIVE_STATUS_MAX_AGE_MS: 15000,
    mirrorLiveRow, createLiveStatusView, createControllerStatus, createUnavailableControllerStatus, farmMapSupplyPreflight,
    ...extra,
  });
}

const LIVE = {rev: 5, resident: true, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', mode: 'PERSISTENT_IDLE', phase: 'IDLE',
  hp: [80, 100], sp: [5, 10], zeny: 900, weight: [10, 1000], slots: [3, 100], map: 'prontera', x: 150, y: 180,
  supply: {item: 501, amount: 4, required: false, reason: ''}};

test('controller status takes the live view from the push mirror (0 SQL); no mirror = not live, never a table read', async () => {
  const r = rig();
  const stateRow = {charId: CID, accountId: AID, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true,
    agentMode: 'PERSISTENT_IDLE', revision: 5, runtimeState: 'ACTIVE', targetRules: null};
  const {readCharacterControllerStatus} = load(['liveStatusViewOf', 'pushedLiveStatusRow', 'pushedLiveStatusRowWithRules', 'withStateRules',
    'readCharacterControllerStatus', 'agentStateSchemaUnavailable'], {stateSseBroker: r.broker,
    sql: async (q) => { r.sql.push(q); throw new Error(`no SQL here: ${q}`); },
    readAgentStateRow: async () => stateRow, rolloutGate: {read: async () => ({allowed: true})},
    readNativeFarmStats: async () => ({available: false})});
  const before = await readCharacterControllerStatus({accountId: AID}, CID);
  assert.equal(before.liveStatus.available, false);
  assert.equal(before.liveStatus.reason, 'live_status_unavailable');
  r.push(LIVE);
  const status = await readCharacterControllerStatus({accountId: AID}, CID);
  assert.equal(status.liveStatus.fresh, true);
  assert.deepEqual([status.liveStatus.map, status.liveStatus.hp, status.liveStatus.zeny, status.liveStatus.revision], ['prontera', 80, 900, 5]);
  // The state row's target_rules at the live revision still drive the M1 supply phase (the export's subquery rule).
  stateRow.targetRules = JSON.stringify({_pendingFarmSwitch: {kind: 'farm', stage: 'HUB_TRAVEL'}});
  r.push({phase: 'NAVIGATING', mode: 'AUTO_FARM'}, 2);
  assert.equal((await readCharacterControllerStatus({accountId: AID}, CID)).liveStatus.supplyPhase, 'SUPPLY');
  stateRow.revision = 4;
  assert.equal((await readCharacterControllerStatus({accountId: AID}, CID)).liveStatus.supplyPhase, null);
  assert.deepEqual(r.sql, []);
});

// G8L-211 PK-N5 D3 (D31, R2/R3): the admin / fixture source moved from the export to the push (admin-live.mjs); the assertions that
// pinned the export read now pin the push, and the export reader is gone from these paths.
test('admin and test-fixture tools take the live row from the push (a viewer mirror or one tool SUB), never the export', async () => {
  const r = rig();
  r.push(LIVE);
  const stateRow = {charId: CID, accountId: AID, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true,
    agentMode: 'PERSISTENT_IDLE', revision: 5, runtimeState: 'ACTIVE', targetRules: null};
  const adminLive = createAdminLive({relay: r.relay, live: r.live, fail: (status, code) => Object.assign(new Error(code), {status})});
  const names = ['liveStatusViewOf', 'pushedLiveStatusRow', 'pushedLiveStatusRowWithRules', 'withStateRules', 'readAdminLiveView',
    'readCharacterControllerStatus', 'agentStateSchemaUnavailable', 'readAdminAgentSnapshot'];
  const api = load(names, {stateSseBroker: r.broker, adminLive, sql: async (q) => { r.sql.push(q); throw new Error(`no SQL here: ${q}`); },
    readAgentStateRow: async () => stateRow, rolloutGate: {read: async () => ({allowed: true})},
    readNativeFarmStats: async () => ({available: false})});
  assert.equal((await api.readCharacterControllerStatus({accountId: AID}, CID)).liveStatus.map, 'prontera');
  const fixtureRow = {...mirrorLiveRow(r.broker, CID, 0), map: 'izlude'};
  assert.equal((await api.readCharacterControllerStatus({accountId: AID}, CID, {liveRow: fixtureRow})).liveStatus.map, 'izlude');
  assert.equal((await api.readAdminAgentSnapshot(CID)).live.map, 'prontera');
  // A character no page watches: the admin view subscribes for it and shows its first full (not an empty mirror).
  const other = api.readAdminAgentSnapshot(CID + 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(r.transport.calls.filter(c => c[0] === 'SUB').map(c => c[1]), [CID, CID + 1]);
  r.transport.emit({v: 1, t: 'full', cid: CID + 1, epoch: 'e1', seq: 1, f: {rev: 7, resident: true, map: 'geffen', owner: 'SERVER_AGENT', own: 'SERVER_AGENT'}});
  assert.equal((await other).live.map, 'geffen');
  assert.deepEqual(r.sql, []);
  // Wiring: the test-fixture supply route and admin rescue use the push reader; the export reader and its option are gone.
  assert.match(source, /readNative: async account => \(\{ controller: await readCharacterControllerStatus\(account, account\.characterId, \{ liveRow: await adminLive\.row\(account\.characterId\) \}\)/);
  assert.match(source, /readLive: readAdminLiveView, readKafra: readKafraSnapshot,/);
  assert.equal(/readAdminLiveStatusView|adminExport/.test(source), false);
});

test('the state row target_rules reach the pushed view only at the same revision (the export subquery rule)', () => {
  const r = rig();
  r.push({...LIVE, phase: 'NAVIGATING', mode: 'AUTO_FARM'});
  const {pushedLiveStatusRowWithRules} = load(['pushedLiveStatusRow', 'pushedLiveStatusRowWithRules', 'withStateRules'], {stateSseBroker: r.broker});
  const rules = JSON.stringify({_pendingFarmSwitch: {kind: 'farm', stage: 'HUB_TRAVEL'}});
  const same = pushedLiveStatusRowWithRules(CID, {revision: 5, targetRules: rules});
  assert.equal(same.targetRules, rules);
  assert.equal(pushedLiveStatusRowWithRules(CID, {revision: 4, targetRules: rules}).targetRules, undefined);
  assert.equal(pushedLiveStatusRowWithRules(CID, null).targetRules, undefined);
  assert.equal(pushedLiveStatusRowWithRules(8, {revision: 5, targetRules: rules}), null);
});

test('M1 supply preflight reads Native required/reason, slots and weight from the mirror; nothing pushed = unavailable', () => {
  const r = rig();
  const {readFarmMapSupplyPreflight} = load(['readFarmMapSupplyPreflight'], {stateSseBroker: r.broker,
    sql: async (q) => { r.sql.push(q); return ''; }});
  const account = {accountId: AID, characterId: CID};
  const controller = {revision: 5, liveStatus: {map: 'prontera'}};
  assert.deepEqual(readFarmMapSupplyPreflight(account, controller), {allowed: false, reason: 'SUPPLY_PREFLIGHT_UNAVAILABLE'});
  r.push(LIVE);
  assert.deepEqual(readFarmMapSupplyPreflight(account, controller), {allowed: true, reason: 'READY'});
  r.push({supply: {item: 501, amount: 0, required: true, reason: 'SUPPLY_ITEM_LOW'}}, 2);
  assert.deepEqual(readFarmMapSupplyPreflight(account, controller), {allowed: false, reason: 'SUPPLY_REQUIRED', supplyReason: 'SUPPLY_ITEM_LOW'});
  assert.equal(readFarmMapSupplyPreflight(account, {...controller, revision: 6}).reason, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  r.push({slots: ['3', 100]}, 3);
  assert.equal(readFarmMapSupplyPreflight(account, controller).reason, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  r.push({slots: [101, 100]}, 4);
  assert.equal(readFarmMapSupplyPreflight(account, controller).reason, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  r.relay.healthy = false;
  assert.equal(readFarmMapSupplyPreflight(account, controller).reason, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  assert.deepEqual(r.sql, []);
  // A frame without Native's decision or without capacity is unavailable, never "not required".
  for (const missing of [{supply: {item: 501, amount: 4}}, {slots: undefined}, {weight: undefined}]) {
    const other = rig();
    const {readFarmMapSupplyPreflight: read} = load(['readFarmMapSupplyPreflight'], {stateSseBroker: other.broker});
    other.push(JSON.parse(JSON.stringify({...LIVE, ...missing})));
    assert.equal(read(account, controller).reason, 'SUPPLY_PREFLIGHT_UNAVAILABLE', JSON.stringify(missing));
  }
});

test('admin roster: saved values from char/state, pushed values only for a character with a mirror', async () => {
  const r = rig();
  r.push(LIVE);
  // 36 columns as the SELECT lists them; column 11 is char.online, 30/31 NULL (no export age).
  const row = (cid) => [cid, AID, 'acct', 'Hero', 0, 10, 5, 'izlude', 1, 'U', 'U', cid === CID ? 0 : 1, 40, 50, 1, 2, 300, 20, 30, 'izlude', 1, 1, '',
    'SERVER_AGENT', 'SERVER_AGENT', 'ACTIVE', 'PERSISTENT_IDLE', '', '', '', 'NULL', 'NULL', '', '', 0, 0].join('\t');
  const {listAdminCharacters} = load(['listAdminCharacters', 'adminFreshness'], {stateSseBroker: r.broker,
    sql: async (q) => { r.sql.push(q); return [row(CID), row(8)].join('\n'); },
    resolveJobName: () => 'Novice', sceneOf: map => map, JOB_MAPPING_SOURCE: 'x', parseAdminFarmTargetSource: () => null,
    readAdminCharacterActivity: async () => ({available: false, byChar: new Map()})});
  const [pushed, saved] = await listAdminCharacters(10);
  assert.doesNotMatch(r.sql[0], /persistent_agent_live_/);
  assert.match(r.sql[0], /LEFT JOIN persistent_agent_state st ON st\.char_id=c\.char_id/);
  assert.match(r.sql[0], /COALESCE\(m\.character_role,'UNKNOWN'\),c\.online,c\.hp,/); // saved resident = char.online
  assert.deepEqual([pushed.map, pushed.hp, pushed.zeny, pushed.x, pushed.liveAgeMs, pushed.freshness, pushed.resident], ['prontera', 80, 900, 150, 0, 'LIVE', true]);
  assert.deepEqual([saved.map, saved.hp, saved.zeny, saved.x, saved.liveAgeMs, saved.freshness, saved.resident], ['izlude', 40, 300, 20, null, 'UNKNOWN', true]);
});

test('findRemovedReads: no live-table FROM/JOIN outside the named PK-N5 1b readers; red on the 12/17 main shapes', () => {
  for (const file of LIVE_EXPORT_SCAN_FILES)
    assert.deepEqual(findRemovedReads(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file), [], file);
  const red = (text, file = 'ops/ro-stack/dashboard.mjs') => findRemovedReads(text, file).length === 1;
  // main 140805384: admin roster, M1 supply preflight, public chat feed.
  assert.ok(red("SELECT c.char_id FROM `char` c LEFT JOIN persistent_agent_live_status s ON s.char_id=c.char_id"));
  assert.ok(red('function readFarmMapSupplyPreflight(a) {\n  sql(`SELECT supply_required FROM persistent_agent_live_status WHERE char_id=1`);\n}\n'));
  assert.ok(red('x FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c', 'ops/ro-stack/social-chat.mjs'));
  assert.ok(red('x JOIN `persistent_agent_live_inventory` i'));
  // The named readers may still read it; a reader name inside another function does not hide that function.
  for (const name of LIVE_EXPORT_READERS)
    assert.equal(red(`async function ${name}(id) {\n  return sql('SELECT 1 FROM persistent_agent_live_status');\n}\n`), false, name);
  assert.ok(red("function other() {\n  readKafraSnapshot();\n  sql('SELECT 1 FROM persistent_agent_live_storage');\n}\n"));
  assert.ok(red("export async function readKafraSnapshotX(id) {\n  sql('SELECT 1 FROM persistent_agent_live_storage');\n}\n"));
  // Prose is not a read; other files are not scanned by this rule.
  assert.equal(red('// liveStateAgeMs comes from persistent_agent_live_status.'), false);
  assert.equal(findRemovedReads('SELECT 1 FROM persistent_agent_live_status', 'ops/ro-stack/other.mjs').length, 0);
  assert.equal(withoutFunctions('a\r\nfunction readKafraSnapshot() {\r\n  q;\r\n}\r\nb', ['readKafraSnapshot']), 'a\nb');
  assert.equal(withoutFunctions('function readKafraSnapshot() {\n  q;', ['readKafraSnapshot']), '');
  assert.equal(withoutFunctions('abc\n}\n', ['readKafraSnapshot']), 'abc\n}\n');
});
