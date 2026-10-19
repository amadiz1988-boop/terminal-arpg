#!/usr/bin/env node
// Teleport refusal reason codes (Native PR #70 and the existing world_map_teleport rejects) must reach the
// player as neutral Traditional Chinese text: no English code, no internal state name, never blank.
//   node scripts/test-teleport-reason-messages.mjs [--native-root <ghost-island-rathena checkout>]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SERVICE_ENTRY_MESSAGES } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import { TELEPORT_GENERIC_MESSAGE, teleportReasonMessage } from '../ops/ro-stack/dashboard/teleport-reason-messages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const simplified = /[务进请战斗动态应确认时资败无开关为这个们门错误码员问题获须态线连启场达态]/;
const internal = /PREPARE|MARKER|BOOTSTRAP|FENCE|PERSISTENT|AGENT|SERVER_AGENT|SESSION|COMMIT|ACCEPTED|REJECTED|QUARANTIN|[A-Z]{3,}_[A-Z_]+/i;

// Pinned from ghost-island-rathena main 7e06ab93 (PR #70): tools/pa-command-contract/arrival-reasons.json
// (teleportRejectedBeforeEffect + pendingRegistration + process_world_map_teleport admission rejects) plus the
// literal reject_command_reason() codes of process_world_map_teleport.
const TELEPORT_REASONS = [
  'WORLD_MAP_TELEPORT_PREPARE_REFUSED', 'WORLD_MAP_TELEPORT_PREPARE_LOST', 'WORLD_MAP_TELEPORT_PREPARE_NOT_SENT',
  'WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT', 'WORLD_MAP_TELEPORT_AUTHORITY_CHANGED', 'WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED',
  'WORLD_MAP_TELEPORT_REJECTED', 'WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE', 'WORLD_MAP_TELEPORT_STORAGE_NOT_ADMITTED',
  'WORLD_MAP_DESTINATION_UNAVAILABLE', 'WORLD_MAP_SAFE_LANDING_UNAVAILABLE', 'INSUFFICIENT_ZENY',
  'FARM_INTENT_INVALID', 'ACCOUNT_AUTOMATION_LIMIT', 'STALE', 'SUPPLY_INTENT_PERSIST_FAILED',
];
// Native guarantees no Zeny is taken for these (the only charge point, pc_payzeny, is after every one of them; or
// pc_payzeny itself failed), so each text must say so. The first 8 are Native's teleportRejectedBeforeEffect set.
const NO_CHARGE_CODES = [
  'WORLD_MAP_TELEPORT_PREPARE_NOT_SENT', 'WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT', 'WORLD_MAP_TELEPORT_AUTHORITY_CHANGED',
  'WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED', 'WORLD_MAP_TELEPORT_REJECTED', 'WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE',
  'INSUFFICIENT_ZENY', 'WORLD_MAP_TELEPORT_PREPARE_REFUSED', 'WORLD_MAP_TELEPORT_PREPARE_LOST', 'WORLD_MAP_TELEPORT_STORAGE_NOT_ADMITTED',
];
// Codes that reach a World Map teleport with service wording in the shared table (or no entry yet): the teleport
// path words them itself. RUNTIME_RESTARTED_RESULT_UNKNOWN is Native's CANCELLED row: the teleport may have landed.
const TELEPORT_CONTEXT_REASONS = [
  'invalid_transition', 'ownership_conflict', 'already_owned', 'active_client', 'active_openkore', 'agent_not_owner',
  'RUNTIME_RESTARTED_RESULT_UNKNOWN',
];
// Codes the World Map notice already words itself (farmTargetRouteBlockerMessages in app.js).
const appSource = readFileSync(join(root, 'ops/ro-stack/dashboard/app.js'), 'utf8');
const appTableKeys = new Set([...appSource.slice(appSource.indexOf('const farmTargetRouteBlockerMessages = {'), appSource.indexOf('function farmTargetBlockedMessage('))
  .matchAll(/^\s+([A-Za-z_]+):/gm)].map((m) => m[1]));

// With a Native checkout, the pinned list must still cover every code Native registers.
const argIndex = process.argv.indexOf('--native-root');
const nativeRoot = (argIndex > 0 ? process.argv[argIndex + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
if (nativeRoot) {
  const json = JSON.parse(readFileSync(join(nativeRoot, 'tools/pa-command-contract/arrival-reasons.json'), 'utf8'));
  const native = new Set([
    ...json.arrivalReasons.filter((r) => r.teleportRejectedBeforeEffect).map((r) => r.code),
    ...(json.admissionRejectSites.pendingRegistration ?? []).filter((r) => r.status === 'REJECTED' || /WORLD_MAP/.test(r.code)).map((r) => r.code),
    ...(json.admissionRejectSites.pendingRegistration ?? []).filter((r) => r.status === 'CANCELLED').map((r) => r.code),
    ...Object.values(json.admissionRejectSites.process_world_map_teleport ?? []).map((r) => r.code).filter((c) => /^[A-Z_]+$/.test(c)),
  ]);
  const unlisted = [...native].filter((c) => !TELEPORT_REASONS.includes(c) && !TELEPORT_CONTEXT_REASONS.includes(c) && !appTableKeys.has(c));
  assert.deepEqual(unlisted, [], `NATIVE_TELEPORT_REASON_NOT_COVERED ${unlisted.join(',')}`);
  const uncharged = json.arrivalReasons.filter((r) => r.teleportRejectedBeforeEffect).map((r) => r.code).filter((c) => !NO_CHARGE_CODES.includes(c));
  assert.deepEqual(uncharged, [], `NATIVE_BEFORE_EFFECT_CODE_NOT_IN_NO_CHARGE_LIST ${uncharged.join(',')}`);
} else console.log('SKIP native cross-check (pass --native-root or GHOST_ISLAND_NATIVE_ROOT); pinned 7e06ab93 list used');

// 1. Every reason has neutral Chinese text in the shared table.
for (const code of TELEPORT_REASONS) {
  assert.ok(Object.hasOwn(SERVICE_ENTRY_MESSAGES, code), `TELEPORT_MESSAGE_MISSING ${code}`);
  const text = teleportReasonMessage(code);
  assert.equal(text, SERVICE_ENTRY_MESSAGES[code], `NOT_FROM_SHARED_TABLE ${code}`);
  assert.ok(/[一-鿿]/.test(text) && text.length >= 8, `MESSAGE_TOO_SHORT ${code}`);
  assert.ok(!simplified.test(text), `MESSAGE_SIMPLIFIED ${code}: ${text}`);
  assert.ok(!internal.test(text), `MESSAGE_LEAKS_INTERNAL_NAME ${code}: ${text}`);
  assert.ok(!text.includes(code), `MESSAGE_CONTAINS_CODE ${code}`);
  for (const word of ['掛機中', '補給中', '待機中'].filter((w) => text.includes(w))) assert.fail(`MESSAGE_NAMES_STATE ${code}: ${word}`);
}
// Every code Native guarantees uncharged says so, and none claims a charge.
for (const code of NO_CHARGE_CODES) {
  assert.ok(TELEPORT_REASONS.includes(code), `NO_CHARGE_CODE_NOT_LISTED ${code}`);
  assert.match(teleportReasonMessage(code), /沒有扣費/, `NO_CHARGE_WORDING ${code}`);
}
for (const code of TELEPORT_REASONS) assert.doesNotMatch(teleportReasonMessage(code), /(?<!沒有)(已|被)?扣(費|除|款)/, `CLAIMS_CHARGE ${code}`);
// The N3-TP codes keep their truthful "nothing moved, nothing charged" meaning.
for (const code of ['WORLD_MAP_TELEPORT_PREPARE_REFUSED', 'WORLD_MAP_TELEPORT_PREPARE_LOST', 'WORLD_MAP_TELEPORT_PREPARE_NOT_SENT'])
  assert.match(teleportReasonMessage(code), /沒有傳送.*沒有扣費|沒有扣費.*沒有傳送/, `NO_EFFECT_WORDING ${code}`);

// 1b. Codes shared with service entry get teleport wording on the teleport path, not "go to a service".
for (const code of TELEPORT_CONTEXT_REASONS) {
  const text = teleportReasonMessage(code);
  assert.ok(/[一-鿿]/.test(text) && text.length >= 8, `CONTEXT_MESSAGE_TOO_SHORT ${code}`);
  assert.ok(!/服務/.test(text), `CONTEXT_MESSAGE_SAYS_SERVICE ${code}: ${text}`);
  assert.ok(!simplified.test(text) && !internal.test(text) && !text.includes(code), `CONTEXT_MESSAGE_BAD ${code}: ${text}`);
  for (const word of ['掛機中', '補給中', '待機中'].filter((w) => text.includes(w))) assert.fail(`CONTEXT_MESSAGE_NAMES_STATE ${code}: ${word}`);
}
for (const code of TELEPORT_CONTEXT_REASONS.filter((c) => c !== 'RUNTIME_RESTARTED_RESULT_UNKNOWN'))
  assert.match(teleportReasonMessage(code), /傳送/, `CONTEXT_MESSAGE_NOT_ABOUT_TELEPORT ${code}`);
// The restart-unknown result must not tell the player the teleport failed or to resend blindly.
const restartUnknown = teleportReasonMessage('RUNTIME_RESTARTED_RESULT_UNKNOWN');
assert.match(restartUnknown, /無法確認/, 'RESTART_UNKNOWN_NOT_UNCERTAIN');
assert.match(restartUnknown, /可能已到達/, 'RESTART_UNKNOWN_HIDES_MAY_HAVE_ARRIVED');
assert.match(restartUnknown, /沒有扣費/, 'RESTART_UNKNOWN_NO_CHARGE');
assert.match(restartUnknown, /先.*(查看|確認).*(所在|位置|地圖)/, 'RESTART_UNKNOWN_NO_CHECK_ADVICE');
assert.notEqual(restartUnknown, TELEPORT_GENERIC_MESSAGE, 'RESTART_UNKNOWN_IS_GENERIC');

// 2. Unknown codes: generic text, never blank, never the raw code. Chinese text passes through. Prose is untouched.
for (const unknown of ['SOME_NEW_TELEPORT_CODE', 'WORLD_MAP_TELEPORT_FUTURE_REASON', 'farm_future_reason', 'STALE_REV2']) {
  const text = teleportReasonMessage(unknown);
  assert.equal(text, TELEPORT_GENERIC_MESSAGE, `UNKNOWN_NOT_GENERIC ${unknown}`);
  assert.ok(/[一-鿿]/.test(text) && !text.includes(unknown) && !/[A-Z]{3,}/.test(text), `UNKNOWN_TEXT_BAD ${unknown}`);
}
for (const blank of [undefined, null, '', '  ']) assert.equal(teleportReasonMessage(blank), TELEPORT_GENERIC_MESSAGE, 'BLANK_CODE_NOT_GENERIC');
assert.equal(teleportReasonMessage('伺服器尚未確認傳送，請查看角色目前地圖'), '伺服器尚未確認傳送，請查看角色目前地圖');
assert.equal(teleportReasonMessage('Failed to fetch'), 'Failed to fetch'); // not a reason code: left to the caller

// 3. The World Map notice path (app.js farmTargetBlockedMessage) uses the same table.
const app = appSource;
const start = app.indexOf('const farmTargetRouteBlockerMessages = {');
const end = app.indexOf('function renderMapInfo(');
assert.ok(start > 0 && end > start, 'APP_FUNCTION_NOT_FOUND farmTargetBlockedMessage');
const context = vm.createContext({ globalThis: {} });
vm.runInContext(`${app.slice(start, end)}\nglobalThis.farmTargetBlockedMessage = farmTargetBlockedMessage;`, context);
const notice = context.globalThis.farmTargetBlockedMessage;
// Existing route-blocker texts win and stay unchanged.
assert.equal(notice('farm_map_not_released'), '此地圖尚未開放自動掛機');
// Before the module is loaded nothing may throw.
assert.doesNotThrow(() => notice('WORLD_MAP_TELEPORT_PREPARE_REFUSED'));
context.globalThis.teleportReasonMessage = teleportReasonMessage;
for (const code of TELEPORT_REASONS) assert.equal(notice(code), SERVICE_ENTRY_MESSAGES[code], `NOTICE_NOT_MAPPED ${code}`);
for (const code of TELEPORT_CONTEXT_REASONS) assert.equal(notice(code), teleportReasonMessage(code), `NOTICE_CONTEXT_NOT_MAPPED ${code}`);
assert.equal(notice('SOME_NEW_TELEPORT_CODE'), TELEPORT_GENERIC_MESSAGE, 'NOTICE_UNKNOWN_NOT_GENERIC');
assert.equal(notice('ATTACK_SKILL_CONDITION_UNSUPPORTED').includes('技能'), true);
assert.equal(notice('戰鬥設定與自動掛機不相容'), '戰鬥設定與自動掛機不相容');

// 3b. The World Map press path (app.js worldMapRefusalText, W2): the pushed REJECTED row's reasonCode becomes Error(code); every
// teleport code must show Chinese text there too (W2's shared StateDelta table first, then the notice above), never the raw code or a blank.
const stateDeltaContext = vm.createContext({ setTimeout, clearTimeout });
stateDeltaContext.globalThis = stateDeltaContext;
vm.runInContext(readFileSync(join(root, 'ops/ro-stack/dashboard/state-delta.js'), 'utf8'), stateDeltaContext);
const pressContext = vm.createContext({ globalThis: { teleportReasonMessage }, StateDelta: stateDeltaContext.StateDelta });
vm.runInContext(`${app.slice(start, end)}
globalThis.worldMapRefusalText = worldMapRefusalText;`, pressContext);
const pressText = pressContext.globalThis.worldMapRefusalText;
for (const code of [...TELEPORT_REASONS, ...TELEPORT_CONTEXT_REASONS]) {
  const text = pressText(Object.assign(new Error(code), { code }));
  assert.ok(/[一-鿿]/.test(text) && !text.includes(code) && !/[A-Z]{3,}_[A-Z_]+/.test(text), `PRESS_TEXT_BAD ${code}: ${text}`);
  assert.equal(pressText(new Error(code)), text, `PRESS_TEXT_MESSAGE_ONLY_DIFFERS ${code}`);
  if (!Object.hasOwn(SERVICE_ENTRY_MESSAGES, code) || stateDeltaContext.StateDelta.knownReasonText(code) === undefined)
    assert.notEqual(text, '伺服器操作失敗', `PRESS_TEXT_GENERIC ${code}`);
}
assert.ok(!/[A-Z]{3,}_[A-Z_]+/.test(pressText(new Error('SOME_NEW_TELEPORT_CODE'))), 'PRESS_UNKNOWN_LEAKS_CODE');

// 4. The module is loaded by the page and installs the hook that app.js reads.
const html = readFileSync(join(root, 'ops/ro-stack/dashboard/index.html'), 'utf8');
assert.match(html, /<script type="module" src="\/teleport-reason-messages\.mjs[^"]*"><\/script>/, 'PAGE_DOES_NOT_LOAD_MODULE');
const moduleSource = readFileSync(join(root, 'ops/ro-stack/dashboard/teleport-reason-messages.mjs'), 'utf8');
assert.match(moduleSource, /globalThis\.teleportReasonMessage\s*=\s*teleportReasonMessage/, 'MODULE_DOES_NOT_INSTALL_HOOK');

console.log(`TELEPORT_REASON_MESSAGES PASS codes=${TELEPORT_REASONS.length}`);
