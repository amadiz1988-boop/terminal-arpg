#!/usr/bin/env node
// Teleport refusal reason codes (Native PR #70 and the existing world_map_teleport rejects) must reach the
// player as neutral Traditional Chinese text: no English code, no internal state name, never blank.
//   node scripts/test-teleport-reason-messages.mjs [--native-root <ghost-island-rathena checkout>]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import { SERVICE_ENTRY_MESSAGES } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import * as teleportModule from '../ops/ro-stack/dashboard/teleport-reason-messages.mjs';
import { TELEPORT_GENERIC_MESSAGE, teleportReasonMessage } from '../ops/ro-stack/dashboard/teleport-reason-messages.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const simplified = /[务进请战斗动态应确认时资败无开关为这个们门错误码员问题获须态线连启场达态]/;
const internal = /PREPARE|MARKER|BOOTSTRAP|FENCE|PERSISTENT|AGENT|SERVER_AGENT|SESSION|COMMIT|ACCEPTED|REJECTED|QUARANTIN|[A-Z]{3,}_[A-Z_]+/i;

// Pinned from ghost-island-rathena main 320b230 (after #70, #77 I-34, #87): tools/pa-command-contract/arrival-reasons.json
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
// path words them itself. RUNTIME_RESTARTED_RESULT_UNKNOWN is Native's CANCELLED row and WORLD_MAP_TELEPORT_RESULT_UNKNOWN its
// still-open ACCEPTED row (I-34, Native #77: the map already moved and charged, COMMIT unknown): the teleport may have landed and
// the fee may have been taken, so neither text may promise "no charge".
const UNCERTAIN_REASONS = ['RUNTIME_RESTARTED_RESULT_UNKNOWN', 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN'];
const TELEPORT_CONTEXT_REASONS = [
  'invalid_transition', 'ownership_conflict', 'already_owned', 'active_client', 'active_openkore', 'agent_not_owner',
  ...UNCERTAIN_REASONS,
];
// Codes the World Map notice already words itself (farmTargetRouteBlockerMessages in app.js).
const appSource = playerPageSource();
// The table is now spread from reason-text scopes (`{...globalThis.ReasonText.scope('farmRoute')}`), so read those
// scopes' keys from the same generated module instead of only literal `KEY:` lines.
const appTableSource = appSource.slice(appSource.indexOf('const farmTargetRouteBlockerMessages = {'), appSource.indexOf('function farmTargetBlockedMessage('));
const appTableKeys = new Set([
  ...[...appTableSource.matchAll(/^\s+([A-Za-z_]+):/gm)].map((m) => m[1]),
  ...[...appTableSource.matchAll(/ReasonText\.scope\('([A-Za-z]+)'\)/g)].flatMap((m) => Object.keys(ReasonText.scope(m[1]))),
]);
assert.ok(appTableKeys.size > 0, 'APP_ROUTE_TABLE_KEYS_EMPTY');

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
} else console.log('SKIP native cross-check (pass --native-root or GHOST_ISLAND_NATIVE_ROOT); pinned 320b230 list used');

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
for (const code of TELEPORT_CONTEXT_REASONS.filter((c) => !UNCERTAIN_REASONS.includes(c)))
  assert.match(teleportReasonMessage(code), /傳送/, `CONTEXT_MESSAGE_NOT_ABOUT_TELEPORT ${code}`);
// An unknown result must not tell the player the teleport failed, that nothing was charged, or to resend blindly. Native #77 (I-34)
// saves the moved/paid state, so the Zeny may already be taken: say it may have been, and that the screen updates once it is known.
for (const code of UNCERTAIN_REASONS) {
  const unknownText = teleportReasonMessage(code);
  assert.match(unknownText, /(無法|尚未)確認|確認中/, `UNKNOWN_NOT_UNCERTAIN ${code}`);
  assert.match(unknownText, /可能已到達/, `UNKNOWN_HIDES_MAY_HAVE_ARRIVED ${code}`);
  assert.doesNotMatch(unknownText, /沒有扣費|未扣費|不會扣費|沒有被扣|沒扣|不扣/, `UNKNOWN_PROMISES_NO_CHARGE ${code}: ${unknownText}`);
  assert.match(unknownText, /可能已經扣費/, `UNKNOWN_HIDES_MAY_HAVE_CHARGED ${code}`);
  assert.match(unknownText, /自動更新/, `UNKNOWN_NOT_CONFIRMED_BY_UPDATE ${code}`);
  assert.match(unknownText, /先.*(查看|確認).*(所在|位置|地圖).*Zeny/, `UNKNOWN_NO_CHECK_ADVICE ${code}`);
  assert.notEqual(unknownText, TELEPORT_GENERIC_MESSAGE, `UNKNOWN_IS_GENERIC ${code}`);
}

// 2. Unknown codes: generic text, never blank, never the raw code. Chinese text passes through. Prose is untouched.
for (const unknown of ['SOME_NEW_TELEPORT_CODE', 'WORLD_MAP_TELEPORT_FUTURE_REASON', 'farm_future_reason', 'STALE_REV2']) {
  const text = teleportReasonMessage(unknown);
  assert.equal(text, TELEPORT_GENERIC_MESSAGE, `UNKNOWN_NOT_GENERIC ${unknown}`);
  assert.ok(/[一-鿿]/.test(text) && !text.includes(unknown) && !/[A-Z]{3,}/.test(text), `UNKNOWN_TEXT_BAD ${unknown}`);
}
for (const blank of [undefined, null, '', '  ']) assert.equal(teleportReasonMessage(blank), TELEPORT_GENERIC_MESSAGE, 'BLANK_CODE_NOT_GENERIC');
assert.equal(teleportReasonMessage('伺服器尚未確認傳送，請查看角色目前地圖'), '伺服器尚未確認傳送，請查看角色目前地圖');
assert.equal(teleportReasonMessage('Failed to fetch'), 'Failed to fetch'); // not a reason code: left to the caller

// 3. The World Map notice path (app.js teleportBlockedMessage) uses the same table.
const app = appSource;
const start = app.indexOf('const farmTargetRouteBlockerMessages = {');
const end = app.indexOf('function renderWorldMapNodes(');
assert.ok(start > 0 && end > start, 'APP_FUNCTION_NOT_FOUND teleportBlockedMessage');
const context = vm.createContext({ globalThis: { ReasonText } });
vm.runInContext(`${app.slice(start, end)}\nglobalThis.teleportBlockedMessage = teleportBlockedMessage;`, context);
const notice = context.globalThis.teleportBlockedMessage;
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
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: stateDeltaContext});
const pressContext = vm.createContext({ globalThis: { teleportReasonMessage, ReasonText }, StateDelta: stateDeltaContext.StateDelta });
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

// 3c. The hunt Start/Stop buttons (syncAutomationControls -> farmTargetBlockedMessage) share the route-blocker table with the World
// Map but are not a teleport: a blocker code shows W2's plain text (StateDelta.knownReasonText), never "傳送沒有完成".
const buttonContext = vm.createContext({ globalThis: { teleportReasonMessage, ReasonText, teleportCodeMessage: teleportModule.teleportCodeMessage }, StateDelta: stateDeltaContext.StateDelta });
vm.runInContext(`${app.slice(start, end)}
globalThis.farmTargetBlockedMessage = farmTargetBlockedMessage;`, buttonContext);
const buttonText = buttonContext.globalThis.farmTargetBlockedMessage;
// web-canary.mjs actionBlockers + the other plain-text blockers the controller can carry.
const BUTTON_BLOCKERS = ['farm_target_unresolved', 'not_resident', 'nothing_to_stop', 'task_already_active', 'agent_quarantined',
  'rollout_not_allowlisted', 'invalid_transition', 'ownership_conflict', 'already_owned', 'active_client', 'active_openkore', 'agent_not_owner'];
for (const code of BUTTON_BLOCKERS) {
  const text = buttonText(code);
  const w2 = stateDeltaContext.StateDelta.knownReasonText(code);
  assert.notEqual(w2, undefined, `BUTTON_BLOCKER_NOT_IN_W2_TABLE ${code}`);
  assert.equal(text, w2, `BUTTON_TEXT_NOT_W2 ${code}: ${text}`);
  assert.ok(!/傳送/.test(text), `BUTTON_TEXT_SAYS_TELEPORT ${code}: ${text}`);
}
// The real syncAutomationControls with the same message hook: title and notice carry the plain blocker text.
const nodes = {};
const query = (selector) => (nodes[selector] ??= { disabled: false, title: '', textContent: '' });
stateDeltaContext.StateDelta.syncAutomationControls({
  ownership: { charId: 1, actions: { startFarm: false, stopFarm: false }, actionBlockers: { startFarm: 'not_resident', stopFarm: 'nothing_to_stop' } },
  character: { charId: 1 }, derived: { runtimePhase: 'IDLE' }, running: false,
}, { query, taskInProgress: () => false, message: buttonText, rejected: false });
assert.equal(nodes['#start'].title, '角色目前不在線上，請稍後再試', 'START_TITLE_NOT_W2');
assert.equal(nodes['#automationNotice'].textContent, '角色目前不在線上，請稍後再試', 'NOTICE_NOT_W2');
assert.equal(nodes['#stop'].title, '目前沒有進行中的掛機。', 'STOP_TITLE_NOT_W2');
// A teleport-only code keeps its teleport wording on the button; a code nobody words is not called a teleport.
assert.equal(buttonText('WORLD_MAP_TELEPORT_PREPARE_REFUSED'), SERVICE_ENTRY_MESSAGES.WORLD_MAP_TELEPORT_PREPARE_REFUSED, 'BUTTON_TELEPORT_CODE_NOT_MAPPED');
assert.ok(!buttonText('SOME_NEW_BLOCKER').includes('傳送'), 'BUTTON_UNKNOWN_SAYS_TELEPORT');
// Wiring: the buttons keep the button function, the teleport paths use the teleport function.
assert.match(app, /message: farmTargetBlockedMessage, rejected:/, 'BUTTONS_NOT_USING_BUTTON_MESSAGE');
assert.match(app, /showWorldMapNotice\(teleportBlockedMessage\(error\?\.message \?\? '傳送未完成'\)\)/, 'TELEPORT_FAILURE_NOT_USING_TELEPORT_MESSAGE');
assert.match(app, /String\(teleportBlockedMessage\(error\?\.message\) \?\? ''\)\.trim\(\)/, 'REFUSAL_TEXT_NOT_USING_TELEPORT_MESSAGE');

// 4. The module is loaded by the page and installs the hook that app.js reads.
const html = readFileSync(join(root, 'ops/ro-stack/dashboard/index.html'), 'utf8');
assert.match(html, /<script type="module" src="\/teleport-reason-messages\.mjs[^"]*"><\/script>/, 'PAGE_DOES_NOT_LOAD_MODULE');
const moduleSource = readFileSync(join(root, 'ops/ro-stack/dashboard/teleport-reason-messages.mjs'), 'utf8');
assert.match(moduleSource, /globalThis\.teleportReasonMessage\s*=\s*teleportReasonMessage/, 'MODULE_DOES_NOT_INSTALL_HOOK');

console.log(`TELEPORT_REASON_MESSAGES PASS codes=${TELEPORT_REASONS.length}`);
