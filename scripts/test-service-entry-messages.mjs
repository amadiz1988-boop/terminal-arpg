#!/usr/bin/env node
// Every service-entry reasonCode reachable from Native and Web must map to Traditional Chinese player text.
//   node scripts/test-service-entry-messages.mjs --native-root <ghost-island-rathena checkout>
import { expandNativeSource } from './lib/pa-source.mjs';
import { nativeFunctionSource } from './lib/pa-source.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE_ENTRY_MESSAGES, SERVICE_ENTRY_PENDING_NATIVE_CODES, serviceEntryMessage } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const argIndex = process.argv.indexOf('--native-root');
if (argIndex > 0 && !process.argv[argIndex + 1]?.trim()) {
  console.error('NATIVE_ROOT_REQUIRED: --native-root requires a non-empty path');
  process.exit(1);
}
const nativeRoot = (argIndex > 0 ? process.argv[argIndex + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
// Native sources live in a separate repo (ghost-island-rathena). Without a checkout, the Native extraction
// and the duel/PK branch checks are skipped explicitly (reported below); all Web/message checks still run.
// CI or a reviewer with a Native checkout passes --native-root to run the full contract.
const nativeSkipReason = nativeRoot ? null : 'NATIVE_ROOT_NOT_PROVIDED (pass --native-root or GHOST_ISLAND_NATIVE_ROOT)';
if (nativeSkipReason) console.log(`SKIP native checks: ${nativeSkipReason}`);
const read = (...parts) => readFileSync(join(...parts), 'utf8');
const all = (text, re) => [...text.matchAll(re)].map((m) => m[1]);

// Brace-balanced body of a top-level C++/JS function definition.
function body(source, signature, label) {
  source = nativeFunctionSource(source, signature);
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `FUNCTION_NOT_FOUND ${label}: ${signature}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`FUNCTION_UNTERMINATED ${label}`);
}

// Native: every literal reason in the service-entry admission, travel and restore paths.
const pa = nativeRoot ? expandNativeSource(read(nativeRoot, 'src/map/persistent_agent.cpp'), nativeRoot, undefined, null, true) : null;
const state = pa;
const nativeFunctions = [
  'void process_service_enter(const PersistentAgentCommand& command)',
  'void tick_service_entry(PersistentAgentRuntime& runtime)',
  'bool service_approach_ready(PersistentAgentRuntime& runtime, npc_data* nd)',
  'void restore_service_entry_interrupted(PersistentAgentRuntime& runtime)',
  'void fail_service(PersistentAgentRuntime& runtime, const char* reason)',
  'const char* service_entry_teleport_restriction(map_session_data* sd, npc_data* nd) {',
];
const nativeCodes = new Set();
if (nativeRoot) {
for (const signature of nativeFunctions) {
  const text = body(pa, signature, 'native');
  const reasonCall = /\b(?:reject_command_reason|fail_service|quarantine|persistent_agent_state_service_uncertain|service_entry_receipt)\(([^;{]*?)\);/g;
  const reasonArgs = all(text, reasonCall).flatMap((args) => all(args, /"([A-Za-z_]+)"/g));
  for (const code of [...reasonArgs, ...all(text, /failure = "([A-Z_]+)"/g), ...all(text, /return "([A-Z_]+)"/g)])
    if (code !== 'OK') nativeCodes.add(code);
  // reject_payload_semantic persists the payload class code, never its detail.
  if (/\breject_payload_semantic\(/.test(text)) nativeCodes.add('invalid_payload');
}
// reject_command(command, result, ...) persists persistent_agent_ownership_reason(result).
const ownership = body(state, 'const char* persistent_agent_ownership_reason(PersistentOwnershipResult result)', 'ownership');
for (const code of all(ownership, /return "([A-Za-z_]+)"/g)) if (code !== 'confirmed') nativeCodes.add(code);
for (const required of ['SERVICE_ENTRY_COMBAT_RESTRICTED', 'SERVICE_ENTRY_ACTIVITY_BUSY', 'SERVICE_TIMEOUT', 'SERVICE_UNREACHABLE', 'storage_error', 'invalid_payload'])
  assert.ok(nativeCodes.has(required), `NATIVE_EXTRACTION_INCOMPLETE ${required}`);
}

// Web: every reason literal in the service-entry modules and the Dashboard admission path.
const dashboard = join(root, 'ops/ro-stack');
const nonReasonLiterals = new Set(['SERVICE_FAILED', 'SERVICE_ENTER']);
const webCodes = new Set();
for (const file of ['service-entry-session.mjs', 'service-entry-contract.mjs', 'service-entry.mjs', 'service-entry-heimdall.mjs', 'service-entry-media-http.mjs'])
  for (const code of all(read(dashboard, 'dashboard', file), /'(SERVICE_[A-Z_]+)'/g))
    if (!nonReasonLiterals.has(code)) webCodes.add(code);
const admission = read(dashboard, 'service-entry-admission.mjs');
for (const code of [...all(admission, /busy\('([A-Za-z_]+)'/g), ...all(admission, /HttpError\(\d+, '([A-Za-z_]+)'/g)]) webCodes.add(code);
const server = read(dashboard, 'dashboard.mjs');
for (const signature of ['async function queueServiceEntryCommand(', 'async function getOwnershipStatus(', 'async function readOwnershipCommand(', 'async function getOwnershipCommandView('])
  for (const code of all(body(server, signature, 'dashboard'), /HttpError\(\d+, '([A-Za-z_]+)'/g)) webCodes.add(code);
for (const required of ['SERVICE_ENTRY_INTENT_INVALID', 'SERVICE_ENTRY_REJECTED', 'SERVICE_ENTRY_WAIT_TIMEOUT', 'idempotency_conflict', 'stale_revision'])
  assert.ok(webCodes.has(required), `WEB_EXTRACTION_INCOMPLETE ${required}`);

const codes = [...new Set([...nativeCodes, ...webCodes])].sort((a, b) => a.localeCompare(b));
const missing = codes.filter((code) => !Object.hasOwn(SERVICE_ENTRY_MESSAGES, code));
assert.deepEqual(missing, [], `SERVICE_ENTRY_MESSAGE_MISSING ${missing.join(',')}`);

// Messages: non-empty Traditional Chinese, never the raw code.
const simplified = /[务进请战斗动态应确认时资败无开关为这个们门错误码员问题获须态线连启场达态]/;
for (const [code, text] of Object.entries(SERVICE_ENTRY_MESSAGES)) {
  assert.ok(typeof text === 'string' && text.trim().length >= 4, `MESSAGE_EMPTY ${code}`);
  assert.ok(/[一-鿿]/.test(text), `MESSAGE_NOT_CHINESE ${code}`);
  assert.ok(!simplified.test(text), `MESSAGE_SIMPLIFIED ${code}: ${text}`);
  assert.equal(serviceEntryMessage(code), text);
}
assert.equal(serviceEntryMessage('COMMAND_NOT_DELIVERED'), '沒有送達，請再試一次', 'verified transport terminal has exact player text');
const combat = serviceEntryMessage('SERVICE_ENTRY_COMBAT_RESTRICTED');
// G8L-227 user rule: AUTO_FARM combat never refuses; this code now means duel/PK only.
for (const word of ['決鬥', 'PK']) assert.ok(combat.includes(word), `COMBAT_MESSAGE_MISSING ${word}`);
for (const word of ['停止', '自動狩獵', '掛機']) assert.ok(!combat.includes(word), `COMBAT_MESSAGE_FORBIDDEN ${word}`);
// Duel/PK: today Native shares SERVICE_ENTRY_COMBAT_RESTRICTED; the distinct codes are pending Native
// (G8L-197 Q3). Either way the duel/killer branch must reject with a code that has player text.
if (nativeRoot) for (const signature of ['void process_service_enter(const PersistentAgentCommand& command)', 'void tick_service_entry(PersistentAgentRuntime& runtime)']) {
  const text = body(pa, signature, 'native');
  const match = text.match(/(?:duel_group != 0|state\.killer)[^{]*\{[^}]*?(?:reject_command_reason\(command, |fail_service\(runtime, )"([A-Z_]+)"/);
  assert.ok(match, `DUEL_PK_BRANCH_NOT_FOUND ${signature}`);
  assert.ok(Object.hasOwn(SERVICE_ENTRY_MESSAGES, match[1]), `DUEL_PK_CODE_NEEDS_MESSAGE ${match[1]}`);
}
for (const code of [...nativeCodes].filter((c) => /DUEL|PK|KILLER/.test(c)))
  assert.ok(Object.hasOwn(SERVICE_ENTRY_MESSAGES, code), `NATIVE_DUEL_PK_CODE_NEEDS_MESSAGE ${code}`);
const duel = serviceEntryMessage('SERVICE_ENTRY_DUEL_RESTRICTED'), pk = serviceEntryMessage('SERVICE_ENTRY_PK_RESTRICTED');
assert.ok(duel.includes('決鬥') && !duel.includes('PK'), 'DUEL_MESSAGE_NOT_DISTINCT');
assert.ok(pk.includes('PK') && !pk.includes('決鬥'), 'PK_MESSAGE_NOT_DISTINCT');
const pendingNative = SERVICE_ENTRY_PENDING_NATIVE_CODES.filter((code) => !nativeCodes.has(code));
for (const code of SERVICE_ENTRY_PENDING_NATIVE_CODES) assert.ok(Object.hasOwn(SERVICE_ENTRY_MESSAGES, code), `PENDING_CODE_NEEDS_MESSAGE ${code}`);
// 「回世界樹」 / off-hub travel reasons render as Chinese too.
const { HUB_RETURN_MESSAGES, hubReturnMessage } = await import('../ops/ro-stack/dashboard/world-tree-return.mjs');
for (const [code, text] of Object.entries(HUB_RETURN_MESSAGES)) {
  assert.ok(/[一-鿿]/.test(text) && !simplified.test(text), `HUB_RETURN_MESSAGE_INVALID ${code}`);
  assert.equal(hubReturnMessage(code), text);
}
assert.equal(hubReturnMessage('SERVICE_ENTRY_COMBAT_RESTRICTED'), combat);
assert.doesNotMatch(serviceEntryMessage('SOME_NEW_CODE'), /SOME_NEW_CODE|[A-Za-z]{4,}/, 'an unknown code never reaches the player text');
assert.ok(/[一-鿿]/.test(serviceEntryMessage('SOME_NEW_CODE')));
assert.ok(serviceEntryMessage(undefined).length > 0);
assert.equal(serviceEntryMessage('伺服器操作失敗'), '伺服器操作失敗');

// UI: the single ERROR surface renders through the map.
const view = read(dashboard, 'dashboard', 'service-entry.mjs');
assert.match(view, /import \{serviceEntryMessage\} from '\.\/service-entry-messages\.mjs';/);
const errorStart = view.indexOf("if (state === 'ERROR' || readFailure) {");
assert.ok(errorStart >= 0, 'UI_ERROR_BRANCH_NOT_FOUND');
const errorBranch = view.slice(errorStart, view.indexOf("if (state === 'CLOSED') {"));
assert.match(errorBranch, /if\(state==='ERROR'\)\{[^}]*view\.status\.textContent = serviceEntryMessage\(error\);/, 'UI_ERROR_PATH_NOT_MAPPED');

console.log(`SERVICE_ENTRY_MESSAGES_WEB PASS codes=${webCodes.size}`);
console.log(`SERVICE_ENTRY_MESSAGES ${nativeSkipReason ? 'SKIP (native ' + nativeSkipReason + ')' : 'PASS'} codes=${codes.length} native=${nativeCodes.size} web=${webCodes.size} pendingNative=${pendingNative.join(',') || 'none'}`);
