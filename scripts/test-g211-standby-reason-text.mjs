// G8L-211 standby-text: every standbyReason Native can push must have a Chinese sentence on the base chain.
// The set is not written here: it is docs/g211/native-contract/standby-reasons.json, derived from Native source by
// scripts/g211-tt/extract-standby-reasons.mjs (every return of live_standby_reason resolved back to its literals).
// The consumer is the real one: syncAutomationControls paints #automationNotice from derived.standbyReason through
// ReasonText.known(code, 'base') (state-delta.js). A miss stays blank, so the player only sees the title 待機中; the generator
// does not require a sentence for a non-REJECT code, which is why the gaps existed.
// The base sentence is shared by every base-chain screen, and a code such as ROUTE_TIMEOUT is also pushed after a plain
// navigation that never was a farm: a base sentence states what happened and what to do, never that farming stopped.
// With STANDBY_NATIVE_ROOT=<dir with src/map> or NATIVE_REPO (NATIVE_REF, default origin/main) the contract is re-derived
// from Native and must be equal; without it that comparison is skipped (CI has no Native checkout, same as the pins).
// Display only. No game rule changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { CONTRACT_NAME, contractOf, diffContract, extract, readNativeSources } from './g211-tt/extract-standby-reasons.mjs';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const contract = JSON.parse(read(`docs/g211/native-contract/${CONTRACT_NAME}`));
const codes = Object.keys(contract.codes);
// A base sentence must not tell the player that farming (or anything) stopped: the title already says 待機中, and the same
// code is pushed outside farming too. (scopes.standby is Native's own five sentences, locked by test-w1-standby-reason-text.mjs.)
const STATUS_CLAIM = /掛機已(停止|中斷|結束)|已停止掛機|掛機中|補給中/;

function loadPage() {
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  vm.runInNewContext(read('ops/ro-stack/dashboard/state-delta.js'), context);
  return context.StateDelta;
}

// What the standby notice shows for one pushed code (PHASE standbyReason -> derived.standbyReason, state-delta.js project).
function standbyNotice(StateDelta, code) {
  const nodes = new Map();
  const query = (selector) => { if (!nodes.has(selector)) nodes.set(selector, { disabled: false, title: '', textContent: '' }); return nodes.get(selector); };
  const state = { running: false, derived: { runtimePhase: 'IDLE', standbyReason: { code } } };
  StateDelta.syncAutomationControls(state, { query, taskInProgress: () => false, message: (value) => String(value), rejected: false });
  return query('#automationNotice').textContent;
}

test('the contract is Native-derived and non-trivial (the five Native sentences, the review-named codes, the overweight gate)', () => {
  assert.match(contract.nativeSha, /^[0-9a-f]{40}$/);
  for (const code of ['STORAGE_FULL', 'SUPPLY_RETRY_EXHAUSTED', 'STORAGE_ITEM_REJECTED', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE',
    'DEATH_RETURN_INVALID_CONTEXT', 'SUPPLY_RETURN_FUNDS_BLOCKED', 'SUPPLY_SERVICE_ROUTE_FAILED', 'ROUTE_TIMEOUT', 'INVENTORY_MAJOR_OVERWEIGHT'])
    assert.ok(contract.codes[code], `${code} missing from ${CONTRACT_NAME}`);
  assert.ok(codes.length >= 200, `ANCHOR: only ${codes.length} codes`);
  const manifest = JSON.parse(read('docs/g211/native-contract/manifest.json'));
  assert.equal(manifest.derived?.[CONTRACT_NAME]?.nativeSha, contract.nativeSha);
});

test('Native 會推的每個 standbyReason，待機畫面都有一句中文，而且句子裡沒有英文碼', () => {
  const StateDelta = loadPage();
  const missing = [], english = [];
  for (const code of codes) {
    const sentence = standbyNotice(StateDelta, code);
    if (!/[一-鿿]/.test(sentence)) missing.push(`${code} (${contract.codes[code].sites.join(', ')})`);
    else if (/[A-Z_]{4,}|\b[a-z]+_[a-z_]+\b/.test(sentence)) english.push(`${code}: ${sentence}`);
  }
  assert.deepEqual(missing, [], `待機畫面看不到中文:\n${missing.join('\n')}`);
  assert.deepEqual(english, [], english.join('\n'));
});

test('共用的 base 句只說發生什麼與怎麼做，不宣稱掛機已停止或其他狀態', () => {
  const table = JSON.parse(read('ops/ro-stack/dashboard/reason-text.json'));
  const claims = codes.filter((code) => STATUS_CLAIM.test(table.text[code] ?? '')).map((code) => `${code}: ${table.text[code]}`);
  assert.deepEqual(claims, [], claims.join('\n'));
});

test('INVENTORY_MAJOR_OVERWEIGHT 照 SC_WEIGHT90 的語意：負重達九成、暫停的是攻擊', () => {
  const sentence = standbyNotice(loadPage(), 'INVENTORY_MAJOR_OVERWEIGHT');
  assert.match(sentence, /九成/);
  assert.match(sentence, /暫停攻擊/);
  assert.doesNotMatch(sentence, /上限|無法行動/);
});

test('extractor: a literal, a parameter, a ternary, a field and a persisted STANDBY marker resolve; an unknown value fails closed', () => {
  const source = (extra = '') => new Map([['src/map/persistent_agent.cpp', `
struct PersistentAgentRuntime { std::string last_goal_blocked_reason; };
void note_goal_blocked(PersistentAgentRuntime& runtime, const char* reason) {
	if (reason == nullptr) reason = "UNSPECIFIED";
	runtime.last_goal_blocked_reason = reason;
}
void park(PersistentAgentRuntime& runtime, const char* reason) { note_goal_blocked(runtime, reason); }
void tick(PersistentAgentRuntime& runtime, bool a) {
	ShowStatus("reason=%s\\n", "NOT_A_SITE");
	note_goal_blocked(runtime, a ? "A_CODE" : "B_CODE");
	park(runtime, "C_CODE");
	const auto block = [&](const char* why) { park(runtime, why); };
	block("D_CODE");
	rules["_farmRestore"] = {{"version", 1}, {"state", "STANDBY"}, {"reason", "E_CODE"}};
	rules["_farmRestore"] = {{"version", 1}, {"state", "DEFERRED"}, {"reason", "DEFERRED_ONLY"}};
	${extra}
}
bool persistent_agent_state_restore_standby(const PersistentAgentRecord& record, std::string& reason) {
	reason = "FARM_RESTORE_INVALID";
	const auto& marker = rules.at("_farmRestore");
	reason = marker.at("reason").get<std::string>();
	return true;
}
std::string live_standby_reason(const PersistentAgentRuntime& runtime) {
	if (!runtime.last_goal_blocked_reason.empty())
		return runtime.last_goal_blocked_reason;
	std::string reason;
	if (persistent_agent_state_restore_standby(runtime.record, reason))
		return reason;
	return {};
}`]]);
  const ok = extract(source());
  assert.deepEqual(ok.errors.filter((line) => !line.startsWith('RULE_STALE:')), [], ok.errors.join('\n'));
  assert.deepEqual([...ok.codes.keys()].sort(), ['A_CODE', 'B_CODE', 'C_CODE', 'D_CODE', 'E_CODE', 'FARM_RESTORE_INVALID', 'UNSPECIFIED']);
  const added = extract(source('note_goal_blocked(runtime, "NEW_CODE");'));
  assert.deepEqual(diffContract(contractOf(ok, 'x'), contractOf(added, 'x')).map((line) => line.split(' ')[0]), ['STANDBY_CODE_NEW:NEW_CODE']);
  const unknown = extract(source('note_goal_blocked(runtime, some_table_lookup_result + 1);'));
  assert.ok(unknown.errors.some((line) => line.startsWith('UNRESOLVED:')), unknown.errors.join('\n'));
});

const nativeRoot = process.env.STANDBY_NATIVE_ROOT, nativeRepo = process.env.NATIVE_REPO;
test('contract vs Native: re-derived from Native source it is the same set of codes and sites', { skip: nativeRoot || nativeRepo ? false : 'STANDBY_NATIVE_ROOT / NATIVE_REPO not set: the contract was not re-derived from Native' }, () => {
  const { files } = readNativeSources(nativeRoot ? { root: nativeRoot } : { repo: nativeRepo, ref: process.env.NATIVE_REF || 'origin/main' });
  const result = extract(files);
  assert.deepEqual(result.errors, [], result.errors.join('\n'));
  const failures = diffContract(contract, contractOf(result, null));
  assert.deepEqual(failures, [], failures.join('\n'));
});
