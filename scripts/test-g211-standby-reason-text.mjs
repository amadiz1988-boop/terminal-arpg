// G8L-211 standby-text: every standbyReason Native can push must have a Chinese sentence on the base chain.
// The set is not written here: docs/g211/native-contract/standby-reasons.json is copied byte for byte from Native's
// generated artifact by scripts/g211-tt/sync-native-contract.mjs (DECISIONS.md:1860).
// The consumer is the real one: syncAutomationControls paints #automationNotice from derived.standbyReason through
// ReasonText.known(code, 'base') (state-delta.js). A miss stays blank, so the player only sees the title 待機中; the generator
// does not require a sentence for a non-REJECT code, which is why the gaps existed.
// The base sentence is shared by every base-chain screen, and a code such as ROUTE_TIMEOUT is also pushed after a plain
// navigation that never was a farm: a base sentence states what happened and what to do, never that farming stopped.
// With STANDBY_NATIVE_ROOT or NATIVE_REPO (NATIVE_REF, default origin/main) the synchronized artifact's hash must
// equal Native's hash; without a Native checkout the manifest still verifies the artifact (same as the other pins).
// Display only. No game rule changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CONTRACT_NAME, contractOf, diffContract, extract } from './g211-tt/extract-standby-reasons.mjs';
import { readNativeFiles, nativePath } from './g211-tt/sync-native-contract.mjs';
import { sha256 } from './lib/g211-tt/pins.mjs';
import { join } from 'node:path';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const contract = JSON.parse(read(`docs/g211/native-contract/${CONTRACT_NAME}`));
const codes = Object.keys(contract.codes);
const manifest = JSON.parse(read('docs/g211/native-contract/manifest.json'));
const nativeRoot = process.env.STANDBY_NATIVE_ROOT, nativeRepo = process.env.NATIVE_REPO;
// NATIVE_REPO first: the sync copies the git blob, and a Windows working tree (core.autocrlf) holds CRLF bytes whose
// hash never equals the manifest (CI sets both variables to the same checkout).
const webBytes = readFileSync(new URL(`../docs/g211/native-contract/${CONTRACT_NAME}`, import.meta.url));
// Without a Native checkout there is nothing to compare against: the Native comparisons skip instead of comparing the Web
// copy with itself (Grok #337 11/01 #508 scan); the manifest still verifies the Web copy.
const nativeBytes = nativeRepo ? readNativeFiles(nativeRepo, process.env.NATIVE_REF || 'origin/main').files.get(CONTRACT_NAME)
  : nativeRoot ? readFileSync(join(nativeRoot, nativePath(CONTRACT_NAME))) : null;
// Skip only when neither variable is set; a set variable whose checkout lacks the contract is a failure, not a skip
// (Grok #337 11/02 #509 scan: files.get() returning undefined used to turn the comparison into a silent skip).
const noNative = nativeRepo || nativeRoot ? false : 'no Native checkout (NATIVE_REPO / STANDBY_NATIVE_ROOT unset): the manifest hash still verifies the Web copy';
// A base sentence must not tell the player that farming (or anything) stopped: the title already says 待機中, and the same
// code is pushed outside farming too. (scopes.standby is Native's own five sentences, locked by test-w1-standby-reason-text.mjs.)
const STATUS_CLAIM = /掛機已(停止|中斷|結束)|已停止掛機|掛機中|補給中/;

function loadPage() {
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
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
  assert.match(manifest.nativeSha, /^[0-9a-f]{40}$/);
  for (const code of ['STORAGE_FULL', 'SUPPLY_RETRY_EXHAUSTED', 'STORAGE_ITEM_REJECTED', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE',
    'DEATH_RETURN_INVALID_CONTEXT', 'SUPPLY_RETURN_FUNDS_BLOCKED', 'SUPPLY_SERVICE_ROUTE_FAILED', 'ROUTE_TIMEOUT', 'INVENTORY_MAJOR_OVERWEIGHT'])
    assert.ok(contract.codes[code], `${code} missing from ${CONTRACT_NAME}`);
  assert.ok(codes.length > 0, 'Native standby contract must not be empty');
  assert.equal(manifest.files[CONTRACT_NAME], sha256(webBytes));
});

test('Native 會推的每個 standbyReason，待機畫面都有一句中文，而且句子裡沒有英文碼', () => {
  const StateDelta = loadPage();
  const missing = [], english = [];
  for (const code of codes) {
    const sentence = standbyNotice(StateDelta, code);
    if (!/[一-鿿]/.test(sentence)) missing.push(`${code} (${contract.sites.filter(site => site.code === code).map(site => site.function).join(', ')})`);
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

test('INVENTORY_MAJOR_OVERWEIGHT（G8L-211 取消負重顯示）：玩家只看到背包空間受限、暫停的是攻擊，不出現負重／九成', () => {
  const sentence = standbyNotice(loadPage(), 'INVENTORY_MAJOR_OVERWEIGHT');
  assert.doesNotMatch(sentence, /負重|重量|九成/);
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

// Native PR155 normalize_contract_owners: only src/... before the first :: is provenance.
// Two different owners of the same suffix must remain two sites after normalization.
const ownerContract = { codes: {
  A_CODE: { sites: ['src/map/a.cpp::pa_detail::park#2:blocked', 'src/map/b.cpp::pa_detail::park#2:blocked', 'src/map/a.cpp::resume'] },
  B_CODE: { sites: ['src/map/a.cpp::stop'] },
} };
for (const [name, change, expected] of [
  ['only owner filenames change', c => { for (const entry of Object.values(c.codes)) entry.sites = entry.sites.map(site => 'src/map/moved/lifecycle.cpp::' + site.slice(site.indexOf('::') + 2)); }, []],
  ['site order changes', c => c.codes.A_CODE.sites.reverse(), []],
  ['one site is deleted', c => c.codes.A_CODE.sites.splice(0, 1), ['STANDBY_SITE_DIFF:A_CODE']],
  ['one site is added', c => c.codes.A_CODE.sites.push('src/map/c.cpp::other'), ['STANDBY_SITE_DIFF:A_CODE']],
  ['one site is duplicated', c => c.codes.A_CODE.sites.push(c.codes.A_CODE.sites[0]), ['STANDBY_SITE_DIFF:A_CODE']],
  ['one function changes', c => { c.codes.A_CODE.sites[2] = 'src/map/a.cpp::renamed'; }, ['STANDBY_SITE_DIFF:A_CODE']],
  ['one namespace changes', c => { c.codes.A_CODE.sites[0] = 'src/map/a.cpp::other_detail::park#2:blocked'; }, ['STANDBY_SITE_DIFF:A_CODE']],
  ['one overload suffix changes', c => { c.codes.A_CODE.sites[0] = 'src/map/a.cpp::pa_detail::park#3:blocked'; }, ['STANDBY_SITE_DIFF:A_CODE']],
  ['one site label changes', c => { c.codes.A_CODE.sites[0] = 'src/map/a.cpp::pa_detail::park#2:allowed'; }, ['STANDBY_SITE_DIFF:A_CODE']],
  ['one code changes', c => { c.codes.C_CODE = c.codes.A_CODE; delete c.codes.A_CODE; }, ['STANDBY_CODE_NEW:C_CODE', 'STANDBY_CODE_GONE:A_CODE']],
  ['sites move between codes', c => { [c.codes.A_CODE.sites[2], c.codes.B_CODE.sites[0]] = [c.codes.B_CODE.sites[0], c.codes.A_CODE.sites[2]]; }, ['STANDBY_SITE_DIFF:A_CODE', 'STANDBY_SITE_DIFF:B_CODE']],
  ['a non-source prefix changes', c => { c.codes.A_CODE.sites[0] = 'other/owner.cpp::pa_detail::park#2:blocked'; }, ['STANDBY_SITE_DIFF:A_CODE']],
]) test(`site owner contract: ${name}`, () => {
  const committed = structuredClone(ownerContract), fresh = structuredClone(ownerContract);
  change(fresh);
  const before = structuredClone({ committed, fresh });
  assert.deepEqual(diffContract(committed, fresh).map(line => line.split(' ')[0]), expected);
  assert.deepEqual({ committed, fresh }, before, 'comparison must not rewrite provenance or sort inputs in place');
});

// Complete rule anchors keep the public extraction path fail-closed, without filtering errors.
const identityRules = `
std::string live_runtime_phase() { if (runtime.inventory_block_reason == "INVENTORY_MAJOR_OVERWEIGHT")
\t\treturn "INVENTORY_CAPACITY_BLOCKED"; }
void persistent_agent_state_defer_farm() { obj = {{"state", restart_deferred ? "DEFERRED" : "STANDBY"}}; }
bool persistent_agent_state_restore_standby() { if (marker.at("state") == "STANDBY")
\t\t\treason = marker.at("reason").get<std::string>(); }
void persistent_agent_state_teleport_char_lost() { reason = sql_text(1); const char* sql = "\`command_status\`='REJECTED',"; }
std::string execute_service() { const RefineAttemptResult attempt = clif_refineui_attempt(); return attempt.reason; }
`;
function identityContract(file, scope, params = '', qualified = false) {
  const files = new Map([
    ['src/map/persistent_agent.cpp', identityRules + `std::string live_standby_reason() { return ${scope}::park(${params ? '1' : ''}); }`],
    [file, qualified ? `std::string ${scope}::park(${params}) { return "A_CODE"; }` : `namespace ${scope} { std::string park(${params}) { return "A_CODE"; } }`],
  ]);
  const result = extract(files);
  assert.deepEqual(result.errors, [], result.errors.join('\n'));
  return contractOf(result, 'fixture');
}
for (const [name, before, after, expectedSite, expectedDiff] of [
  ['same namespace moves file', ['alpha', ''], ['alpha', ''], 'alpha::park()', []],
  ['namespace changes with file', ['alpha', ''], ['beta', ''], 'beta::park()', ['STANDBY_SITE_DIFF:A_CODE']],
  ['overload changes with file', ['alpha', ''], ['alpha', 'int value'], 'alpha::park(int)', ['STANDBY_SITE_DIFF:A_CODE']],
  ['same-arity overload type changes', ['alpha', 'int value'], ['alpha', 'long value'], 'alpha::park(long)', ['STANDBY_SITE_DIFF:A_CODE']],
  ['unnamed overload type changes', ['alpha', 'int'], ['alpha', 'long'], 'alpha::park(long)', ['STANDBY_SITE_DIFF:A_CODE']],
  ['parameter names and defaults are not identity', ['alpha', 'int before = 1'], ['alpha', 'int after = 2'], 'alpha::park(int)', []],
  ['type whitespace is normalized', ['alpha', 'const std::string & before, unsigned long count'], ['alpha', ' const  std :: string& after , unsigned   long total '], 'alpha::park(const std::string&,unsigned long)', []],
  ['template type arguments are retained', ['alpha', 'std::map<Key, Value> before'], ['alpha', 'std::map<Other, Value> after'], 'alpha::park(std::map<Other,Value>)', ['STANDBY_SITE_DIFF:A_CODE']],
  ['template type whitespace is normalized', ['alpha', 'std::map<Key, Value> before'], ['alpha', 'std::map< Key , Value > after'], 'alpha::park(std::map<Key,Value>)', []],
  ['pointer and reference overloads differ', ['alpha', 'const Item* before'], ['alpha', 'const Item& after'], 'alpha::park(const Item&)', ['STANDBY_SITE_DIFF:A_CODE']],
  ['unnamed multiword type retains all words', ['alpha', 'const Item&, unsigned long'], ['alpha', 'const Item& item, unsigned long count'], 'alpha::park(const Item&,unsigned long)', []],
  ['function pointer parameter name is not identity', ['alpha', 'void (*before)(int)'], ['alpha', 'void (*after)(int)'], 'alpha::park(void(*)(int))', []],
  ['out-of-line qualification matches lexical scope', ['alpha', 'int value'], ['alpha', 'int renamed', true], 'alpha::park(int)', []],
  ['nested namespace is retained', ['alpha::inner', ''], ['beta::inner', ''], 'beta::inner::park()', ['STANDBY_SITE_DIFF:A_CODE']],
  ['nested out-of-line qualification matches lexical scope', ['alpha::inner', 'int value'], ['alpha::inner', 'int renamed', true], 'alpha::inner::park(int)', []],
]) test(`extracted site identity: ${name}`, () => {
  const committed = identityContract('src/map/persistent_agent_before.cpp', ...before);
  const fresh = identityContract('src/map/persistent_agent_after.cpp', ...after);
  assert.deepEqual(diffContract(committed, fresh).map(line => line.split(' ')[0]), expectedDiff);
  assert.deepEqual(fresh.codes.A_CODE.sites, [`src/map/persistent_agent_after.cpp::${expectedSite}`]);
});

test('contract vs Native: Web uses the synchronized Native artifact with the same hash', {skip: noNative}, () => {
  assert.ok(nativeBytes, `${CONTRACT_NAME} not found in the Native checkout (${nativeRepo ? 'NATIVE_REPO' : 'STANDBY_NATIVE_ROOT'})`);
  assert.equal(codes.length, Object.keys(JSON.parse(nativeBytes).codes).length);
  assert.equal(sha256(webBytes), sha256(nativeBytes));
});
