#!/usr/bin/env node
// G8L-211 W-NEXTDEST: every reason code Native PR #90 (N-NEXTDEST + fix1/fix2) can put on a pushed world_map_teleport / prepare_farm_switch /
// stop_farm row has a plain Traditional-Chinese sentence on the World Map press path, and the W2 scan covers the new Web admission.
//   node scripts/test-w-nextdest-reasons.mjs [--native-root <ghost-island-rathena checkout>]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SERVICE_ENTRY_MESSAGES } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import { teleportReasonMessage, teleportCodeMessage } from '../ops/ro-stack/dashboard/teleport-reason-messages.mjs';
import { MANUAL_PATH_FUNCTIONS, refusedCodes } from './lib/w2-refused-codes.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const simplified = /[务进请战斗动态应确认时资败无开关为这个们门错误码员问题获须态线连启场达态]/;
const stateWords = ['掛機中', '補給中', '待機中'];

// tools/pa-command-contract/next-destination-reasons.json (Native feat/G8L-211-n-nextdest 9f2555a), plus SUPPLY_REQUIRED (fix1: a stale mirror
// can reach farm v2 on a farm that needs supply; R0).
const CONFIRMED = ['NEXT_DESTINATION_SET', 'NEXT_DESTINATION_UNCHANGED'];
const WORDED_HERE = ['NEXT_DESTINATION_REPLACED', 'NEXT_DESTINATION_JOURNEY_ENDED', 'SUPPLY_INTERRUPTED_BY_TRAVEL', 'DEATH_RETURN_IN_PROGRESS',
  'SUPPLY_PARENT_INTENT_INVALID', 'FARM_MAP_ACCESS_RESTRICTED', 'NO_ELIGIBLE_NORMAL_FARM_MONSTER', 'FARM_MAP_LEVEL_TOO_LOW', 'SUPPLY_REQUIRED',
  'SERVICE_CANCEL_COMMAND_UPDATE_FAILED'];
const WORDED_BEFORE = ['SUPPLY_IN_PROGRESS', 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'WORLD_MAP_SAFE_LANDING_UNAVAILABLE', 'FARM_INTENT_INVALID'];
const NATIVE_CODES = [...CONFIRMED, ...WORDED_HERE.filter(c => c !== 'SUPPLY_REQUIRED' && c !== 'SERVICE_CANCEL_COMMAND_UPDATE_FAILED'), ...WORDED_BEFORE];

const argIndex = process.argv.indexOf('--native-root');
const nativeRoot = (argIndex > 0 ? process.argv[argIndex + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT ?? process.env.NATIVE_REPO; // NATIVE_REPO = the P-GUARD / CI name
if (nativeRoot) {
  const json = JSON.parse(readFileSync(join(nativeRoot, 'tools/pa-command-contract/next-destination-reasons.json'), 'utf8'));
  const native = json.codes.map(c => c.code);
  const unlisted = native.filter(c => !NATIVE_CODES.includes(c));
  assert.deepEqual(unlisted, [], `NATIVE_NEXT_DEST_CODE_NOT_COVERED ${unlisted.join(',')}`);
  const missing = NATIVE_CODES.filter(c => !native.includes(c));
  assert.deepEqual(missing, [], `PINNED_CODE_NOT_IN_NATIVE ${missing.join(',')}`);
} else console.log('SKIP native cross-check (pass --native-root, GHOST_ISLAND_NATIVE_ROOT or NATIVE_REPO); pinned 9f2555a list used');

// The press path as the page runs it: W2's shared StateDelta table first, then the teleport table (app.js worldMapRefusalText).
const app = readFileSync(join(root, 'ops/ro-stack/dashboard/app.js'), 'utf8');
const start = app.indexOf('const farmTargetRouteBlockerMessages = {'), end = app.indexOf('function renderMapInfo(');
assert.ok(start > 0 && end > start, 'APP_FUNCTION_NOT_FOUND');
const stateDeltaContext = vm.createContext({ setTimeout, clearTimeout });
stateDeltaContext.globalThis = stateDeltaContext;
vm.runInContext(readFileSync(join(root, 'ops/ro-stack/dashboard/state-delta.js'), 'utf8'), stateDeltaContext);
vm.runInContext(readFileSync(join(root, 'ops/ro-stack/dashboard/next-destination-ui.js'), 'utf8'), stateDeltaContext);
const pressContext = vm.createContext({ globalThis: { teleportReasonMessage, teleportCodeMessage, NextDestinationUi: stateDeltaContext.NextDestinationUi }, StateDelta: stateDeltaContext.StateDelta });
vm.runInContext(`${app.slice(start, end)}\nglobalThis.worldMapRefusalText = worldMapRefusalText;`, pressContext);
const pressText = pressContext.globalThis.worldMapRefusalText;

for (const code of [...WORDED_HERE, ...WORDED_BEFORE]) {
  const text = pressText(Object.assign(new Error(code), { code }));
  assert.ok(/[一-鿿]/.test(text) && text.length >= 8, `TEXT_MISSING ${code}: ${text}`);
  assert.notEqual(text, '伺服器操作失敗', `PRESS_TEXT_GENERIC ${code}`);
  assert.notEqual(text, '傳送沒有完成，請稍後再重試。', `TELEPORT_GENERIC_TEXT ${code}`);
  assert.ok(!text.includes(code) && !/[A-Z]{3,}_[A-Z_]+/.test(text), `TEXT_SHOWS_CODE ${code}: ${text}`);
  assert.ok(!simplified.test(text), `TEXT_SIMPLIFIED ${code}: ${text}`);
  assert.equal(pressText(new Error(code)), text, `CODE_VS_MESSAGE_DIFFER ${code}`);
}
for (const code of WORDED_HERE) {
  const text = pressText(new Error(code));
  for (const word of stateWords) assert.ok(!text.includes(word), `TEXT_NAMES_STATE ${code}: ${word}`);
  assert.ok(Object.hasOwn(SERVICE_ENTRY_MESSAGES, code) || teleportCodeMessage(code) !== undefined, `NOT_IN_TELEPORT_TABLE ${code}`);
}
// the sentences that matter to the player
assert.match(pressText(new Error('NEXT_DESTINATION_JOURNEY_ENDED')), /補給剛完成.*再按一次/);
assert.match(pressText(new Error('SUPPLY_INTERRUPTED_BY_TRAVEL')), /補給已中斷/);
// Review m2/m3: the wording of a Native-decided press (the error settle() throws carries nativeDecided) differs from the old path's table only for the
// codes whose old text says "the chosen map was kept" - Native's answer to a press keeps nothing. The old path (flag off, legacy route) keeps its text.
const nativeAnswer = (code) => pressText(Object.assign(new Error(code), { code, nativeDecided: true }));
for (const code of ['SUPPLY_REQUIRED', 'SUPPLY_PREFLIGHT_UNAVAILABLE', 'SUPPLY_HOME_REQUIRED', 'SUPPLY_SERVICE_UNAVAILABLE', 'SUPPLY_POLICY_UNAVAILABLE']) {
  const own = nativeAnswer(code), old = pressText(Object.assign(new Error(code), { code }));
  assert.match(own, /再按一次/, 'NATIVE_ANSWER_NOT_ACTIONABLE ' + code);
  assert.ok(!own.includes('已保留') && !own.includes(code) && !simplified.test(own) && !stateWords.some(w => own.includes(w)), 'NATIVE_ANSWER_TEXT_BAD ' + code + ': ' + own);
  assert.match(old, /已保留/, 'OLD_PATH_TEXT_CHANGED ' + code + ': ' + old);
}
assert.match(nativeAnswer('SUPPLY_REQUIRED'), /補給.*再按一次/);
for (const code of ['NEXT_DESTINATION_JOURNEY_ENDED', 'FARM_MAP_LEVEL_TOO_LOW', 'SUPPLY_NOT_REQUIRED'])
  assert.equal(nativeAnswer(code), pressText(Object.assign(new Error(code), { code })), 'SAME_TEXT_BOTH_PATHS ' + code);
assert.match(pressText(new Error('NEXT_DESTINATION_REPLACED')), /其他地圖/);

// W2 scan: the new Web admission is one of the manual-travel functions whose 4xx the scan reads, and its refusals have sentences.
assert.ok(MANUAL_PATH_FUNCTIONS.includes('admitNativeDecidedTravel'), 'W2_SCAN_DOES_NOT_READ_THE_NEW_ADMISSION');
const scanned = refusedCodes().map(({ code }) => code);
for (const code of ['PLAYER_STATE_UNAVAILABLE', 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'invalid_request_id'])
  assert.ok(scanned.includes(code), `W2_SCAN_MISSES ${code}`);
for (const code of ['PLAYER_STATE_UNAVAILABLE', 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'invalid_request_id', 'invalid_payload', 'idempotency_conflict'])
  assert.ok(/[一-鿿]/.test(String(stateDeltaContext.StateDelta.knownReasonText(code))), `ADMISSION_REFUSAL_TEXT_MISSING ${code}`);

console.log(`W_NEXTDEST_REASONS PASS worded=${WORDED_HERE.length} native=${NATIVE_CODES.length}`);
