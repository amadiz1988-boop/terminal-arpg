// W2 fix21 M1 (整合預演 r4 §2 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): every refused code reaches the page.
// r4: Kafra / refine / card synthesis showed "伺服器操作失敗", the merchant showed the English `stale_revision`, because
// KAFRA/MERCHANT/REFINE/CARD_SYNTHESIS_SELECTION_STALE were not in PLAYER_REFUSAL_CODES (the body then carries no code).
// This scans the production source for every site that marks a refusal and checks the HTTP edge for each code. The plain-text half
// (the page has a sentence for each code) is in test-w2-fix21-refused-codes-text.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandAdmissionSource, dashboardSource, refusedCodes, refusedSentences, refusedSites, unaccountedDynamicSites, MANUAL_PATH_FUNCTIONS, edgeBody, constructorCalls } from './lib/w2-refused-codes.mjs';

class HttpError extends Error { constructor(statusCode, message, retryAfter = 0, publicCode = '') { super(message); Object.assign(this, { statusCode, retryAfter, publicCode }); } }
const { body, publicErrorMessage } = edgeBody(HttpError, codedErrorBody);

test('掃描有找到 W2 的 refused 點（不是空集合）', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  assert.ok(refusedSites().length >= 40, `sites ${refusedSites().length}`);
  for (const code of ['KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE', 'stale_revision',
    // W3-HF2: task_already_active is Native's busy now, the Web no longer refuses with it; the hunt's own refusal stands in.
    'WORLD_MAP_BUSY', 'farm_map_not_released', 'MERCHANT_CATALOG_UNAVAILABLE'])
    assert.ok(codes.includes(code), `scan misses ${code}`);
});

test('M1：每個標 refused 的原因碼，頁面都收得到（body.code 等於該碼，或該碼本身是允許公開的訊息）', () => {
  const missing = [];
  for (const { code, status, viaPublicCode } of refusedCodes()) {
    // a site with a public code reaches the page by it (codedErrorBody); every other code only when PLAYER_REFUSAL_CODES lists it
    const wire = body(new HttpError(status >= 500 && !viaPublicCode ? status : 409, code, 0, viaPublicCode ? code : ''), status >= 500 && !viaPublicCode ? status : 409);
    if (wire.code !== code && wire.error !== code) missing.push(`${code}（${status}）→ ${JSON.stringify(wire)}`);
  }
  assert.deepEqual(missing, [], '這些碼會被換成通用字「伺服器操作失敗」：\n' + missing.join('\n'));
});

test('M1：標 refused 的中文句子本身就是白話，必須能原樣送到頁面（publicErrorMessage 放行）', () => {
  const swallowed = refusedSentences().filter((text) => publicErrorMessage(new Error(text)) !== text);
  assert.deepEqual(swallowed, [], '這些句子會被換成通用字：\n' + swallowed.join('\n'));
});

test('M1：卡普拉／商人／精煉／合成的過期選擇與 stale_revision 在清單裡（r4 的四條）', () => {
  for (const code of ['KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE', 'stale_revision']) {
    const wire = body(new HttpError(409, code), 409);
    assert.equal(wire.code, code, code);
    // stale_revision is also an allowed public message (the page must show the sentence for the code, not this text)
    assert.ok(wire.error === '伺服器操作失敗' || wire.error === code, JSON.stringify(wire));
  }
});

test('M1：原本不送 code 的規則不變：沒列入、前綴相像、非 HttpError 都不送', () => {
  assert.deepEqual(body(new HttpError(409, 'UNLISTED_REASON'), 409), { error: '伺服器操作失敗' });
  assert.deepEqual(body(new Error('KAFRA_SELECTION_STALE'), 500), { error: '伺服器操作失敗' });
  assert.deepEqual(body(new HttpError(409, 'KAFRA_SELECTION_STALE_EXTRA'), 409), { error: '伺服器操作失敗' });
});

// W2 fix22 (review21 M-3): the scan covers refusals passed as a variable, the 4xx claimManualRefusal marks after the fact, the Native stop
// reasons, the gacha and auction validators; there is no coverage discount any more (it was `scanned >= marked * 0.9`).
test('fix22 M-c：來源裡每個有標記的 refused 建構式都被掃到（100%，不是 0.9）— 獨立的 regex 對照', () => {
  const marked = [...dashboardSource.matchAll(/new HttpError\([^;]*?,\s*(?:'(?:refused|invalid)'|refusal|[^;,]*\?\s*'refused'\s*:\s*'')\s*\)/g)].length;
  const scanned = refusedSites().filter((site) => !site.marker.startsWith('manual path') && !['item-action-admission', 'json body', 'gacha-transaction', 'command-admission'].includes(site.marker)).length;
  assert.equal(scanned, marked, `scanner saw ${scanned} of ${marked} marked HttpError constructors`);
});

test('fix22 M-c：標記是變數（refusal）的建構式也被掃到 — WORLD_MAP_BUSY、agent_position_unavailable（W1 熱修 v2：farm_relocation_in_progress 已拿掉）', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['WORLD_MAP_BUSY', 'agent_position_unavailable', 'WORLD_MAP_DESTINATION_UNAVAILABLE']) assert.ok(codes.includes(code), code);
  assert.equal(codes.includes('farm_relocation_in_progress'), false, 'W1 熱修 v2：網頁不再有「傳送中」守門');
});

test('fix22 M-c：claimManualRefusal 事後補標的整類（世界地圖手動傳送路徑上的 4xx）被掃到 — 補給落點碼、待機落後碼', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE', 'WORLD_MAP_STATUS_SYNCING', 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', 'SERVER_AGENT_REQUIRED'])
    assert.ok(codes.includes(code), `scan misses ${code}`);
  assert.ok(MANUAL_PATH_FUNCTIONS.length >= 10);
});

test('fix22 M-c：settleStop 帶出的 Native 停止拒絕碼被掃到，而且不認得的碼收成 MANUAL_TRAVEL_STOP_UNCONFIRMED', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['revision_conflict', 'not_resident', 'agent_quarantined', 'MANUAL_TRAVEL_STOP_UNCONFIRMED']) assert.ok(codes.includes(code), code);
});

test('fix22 M-c：gacha-transaction 與拍賣驗證的 refused 碼被掃到', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['GACHA_INVENTORY_STALE', 'GACHA_MACHINE_INVALID', 'GACHA_DISABLED', 'AUCTION_REQUEST_INVALID', 'MAIL_CLAIM_SELECTION_INVALID']) assert.ok(codes.includes(code), code);
});

test('fix22 M-c：訊息是變數的 refused 點都在 KNOWN_DYNAMIC 裡（新增一個變數來源的拒絕必須先登記）', () => {
  assert.deepEqual(unaccountedDynamicSites(), []);
});

// W2 fix23 (review22 M-2, DECISIONS 2026-10-19「review21 的三個 major」M-c): the scan reaches the classes review22 found it missed -
// gacha-transaction's fail() with a variable code, item-action-admission's attribute mark (`error.admission = 'refused'`) - and the
// json-body marks of dashboard.mjs whatever their error is. Each class is counted against an independent regex, like the HttpError one.
// the same text the scanner reads (the self-test below points GACHA_SRC / ITEM_ACTION_SRC at a mutant)
const overrides = { 'ops/ro-stack/gacha-transaction.mjs': process.env.GACHA_SRC, 'ops/ro-stack/item-action-admission.mjs': process.env.ITEM_ACTION_SRC };
const sourceOf = (path) => readFileSync(overrides[path] ?? new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const withoutComments = (text) => text.split('\n').map((line) => line.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
const sitesOf = (marker) => refusedSites().filter((site) => site.marker === marker);

test('fix1 command-admission public codes must also have a specific sentence, not just pass through the HTTP edge', () => {
  const table = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/reason-text.json', import.meta.url), 'utf8'));
  for (const site of sitesOf('command-admission')) for (const code of site.literals)
    assert.ok(table.text[code], `command-admission has no single-table sentence: ${code}`);
});

test('fix23 M-2：gacha 以變數傳入的 refused 碼被掃到（Native 報價原因、入口原因）— GACHA_NATIVE_CONTRACT_PENDING 等', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['GACHA_NATIVE_CONTRACT_PENDING', 'GACHA_CHARACTER_UNAVAILABLE', 'GACHA_WORLD_TREE_REQUIRED', 'GACHA_DISABLED',
    'GACHA_COSTUME_LOCKED', 'GACHA_INSUFFICIENT_CURRENCY', 'GACHA_COINS_REQUIRED', 'GACHA_POLICY_PENDING']) assert.ok(codes.includes(code), `scan misses ${code}`);
});

test("fix23 M-2：item-action-admission 的屬性標記（.admission = 'refused'）與帶 retryAfter 的建構式被掃到", () => {
  const codes = refusedCodes().map((entry) => entry.code);
  for (const code of ['ITEM_ACTION_ADMISSION_CAPACITY', 'PLAYER_COMMAND_RATE_LIMITED', 'character_required', 'invalid_command_id']) assert.ok(codes.includes(code), `scan misses ${code}`);
});

test('fix23 M-2：gacha-transaction 每個有標記的 fail() 都被掃到（100%）— 獨立的 regex 對照', () => {
  const marked = [...sourceOf('ops/ro-stack/gacha-transaction.mjs').matchAll(/\bfail\(\s*\d{3}\s*,[^;]*?,\s*'(?:refused|invalid)'\s*\)/g)].length;
  assert.ok(marked >= 15, `regex saw ${marked}`);
  assert.equal(sitesOf('gacha-transaction').length, marked);
});

test('fix23 M-2：item-action-admission 每個有標記的拒絕（建構式或屬性）都被掃到（100%）— 獨立的 regex 對照', () => {
  const source = withoutComments(sourceOf('ops/ro-stack/item-action-admission.mjs'));
  const constructors = [...source.matchAll(/new HttpError\([^;]*?,\s*(?:options\.resend \? '' : )?'(?:refused|invalid)'\s*\)/g)].length;
  const attributes = [...source.matchAll(/\.admission\s*=\s*'(?:refused|invalid)'/g)].length;
  assert.ok(constructors >= 3 && attributes >= 1, `regex saw ${constructors} + ${attributes}`);
  assert.equal(sitesOf('item-action-admission').length, constructors + attributes);
});

test("fix23 M-2：dashboard.mjs 的 JSON 本體標記（{ error, admission: 'refused' }）每一個都被掃到（100%），不論 error 是字面或變數", () => {
  const marked = [...withoutComments(dashboardSource).matchAll(/admission:\s*'(?:refused|invalid)'/g)].length;
  // fix1: retain the >=6 floor across both representations; each class must also match its independent count exactly.
  const admitted = [...withoutComments(commandAdmissionSource()).matchAll(/\brefuse\(\s*\d{3}\s*,[^;]*?,\s*'(?:refused|invalid)'\s*\)/g)].length;
  assert.ok(marked + admitted >= 6, `regex saw ${marked} JSON + ${admitted} admission sites`);
  assert.ok(admitted >= 11, 'the new module must not disappear from the scan');
  assert.equal(sitesOf('json body').length, marked);
  assert.equal(sitesOf('command-admission').length, admitted);
});

test('fix23 M-2：掃描自測（變異）— 新增沒登記的碼、手動傳送路徑新增沒標記的 4xx、gacha 變數碼、屬性標記、JSON 本體變數，掃描測試都要變紅', { skip: process.env.W2_SCAN_SELFTEST === '1' }, () => {
  const dir = mkdtempSync(join(process.env.W_HUNT_TEST_TMP ?? tmpdir(), 'w2-scan-'));
  const targets = {
    DASH: ['dashboard.mjs', dashboardSource],
    GACHA_SRC: ['gacha-transaction.mjs', sourceOf('ops/ro-stack/gacha-transaction.mjs')],
    ITEM_ACTION_SRC: ['item-action-admission.mjs', sourceOf('ops/ro-stack/item-action-admission.mjs')],
    COMMAND_ADMISSION_SRC: ['command-admission.mjs', commandAdmissionSource()],
  };
  try {
    const mutants = {
      'command-admission 新字面碼': ['COMMAND_ADMISSION_SRC', /(throw refuse\(422, 'invalid_destination', 'invalid'\);)/, "$1\n    throw refuse(422, 'FIX1_UNKNOWN_CODE', 'invalid');"],
      'command-admission 新變數來源': ['COMMAND_ADMISSION_SRC', /(throw refuse\(422, 'invalid_destination', 'invalid'\);)/, "$1\n    throw refuse(422, body.newReason, 'invalid');"],
      '標 refused 但訊息是變數 refusal 的新碼': ['DASH', /(throw new HttpError\(409, 'WORLD_MAP_BUSY', 0, '', refusal\);)/, "$1\n    if (mode === 'X') throw new HttpError(409, 'FIX22_NEW_CODE_A', 0, '', refusal);"],
      '手動傳送路徑上沒標記的新 4xx（由 claimManualRefusal 補標）': ['DASH', /(    if \(!currentMap\) throw new HttpError\(503, 'agent_position_unavailable', 0, '', refusal\);)/, "$1\n    if (mode === 'Y') throw new HttpError(409, 'FIX22_NEW_CODE_B');"],
      '直接標 refused 的新碼': ['DASH', /(throw new HttpError\(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 0, '', 'refused'\);)/, "$1\n  throw new HttpError(409, 'FIX22_NEW_CODE_C', 0, '', 'refused');"],
      'gacha：fail() 的訊息是新的變數來源（review22 G2）': ['GACHA_SRC', /(  if \(!entry\.onHub\) fail\(409, 'GACHA_WORLD_TREE_REQUIRED', 'refused'\);)/, "$1\n  if (entry.y) fail(409, entry.y || 'FIX23_GACHA_DYNAMIC', 'refused');"],
      'gacha：fail() 新的字面碼（review22 G1）': ['GACHA_SRC', /(  if \(!entry\.onHub\) fail\(409, 'GACHA_WORLD_TREE_REQUIRED', 'refused'\);)/, "$1\n  if (entry.y) fail(409, 'FIX23_GACHA_LITERAL', 'refused');"],
      'item-action-admission：屬性標記的新碼（review22 I1）': ['ITEM_ACTION_SRC', /(      const full = new HttpError\(503, 'ITEM_ACTION_ADMISSION_CAPACITY', 0, 'ITEM_ACTION_ADMISSION_CAPACITY'\);)/, "      const other = new HttpError(409, 'FIX23_ITEM_ASSIGN', 0, '');\n      other.admission = 'refused';\n$1"],
      'item-action-admission：屬性標記但前面沒有建構式': ['ITEM_ACTION_SRC', /(      if \(!options\.resend\) full\.admission = 'refused';)/, "      someError.admission = 'refused';\n$1"],
      'dashboard：claimManualRefusal 以外的屬性標記': ['DASH', /(function claimManualRefusal\()/, "function fix23OtherMark(error) { error.admission = 'refused'; }\n$1"],
      // W-HUNT-a: anchored on the automation route (the SERVER_AGENT_REQUIRED json mark went into command-admission.mjs)
      'dashboard：JSON 本體的 error 是變數': ['DASH', /(      \/\/ Authoritative controller is OPENKORE, or the Persistent Agent schema is)/, "        return json(response, 409, { error: someVariableCode, admission: 'refused' });\n$1"],
      // W2 fix24 (review23 m-1): the four spellings review23 found the scan did not see
      'gacha：不經 fail() 的 Object.assign 標記（review23 G5）': ['GACHA_SRC', /(  if \(!entry\.onHub\) fail\(409, 'GACHA_WORLD_TREE_REQUIRED', 'refused'\);)/, "$1\n  if (entry.y) throw Object.assign(new Error('FIX24_GACHA_ASSIGN'), { admission: 'refused' });"],
      'dashboard：JSON 本體 admission 寫在 error 前面（review23 D2）': ['DASH', /(      \/\/ Authoritative controller is OPENKORE, or the Persistent Agent schema is)/, "        return json(response, 409, { admission: 'refused', error: 'FIX24_D2_NEW_CODE' });\n$1"],
      'dashboard：Object.assign 標記（review23 D3）': ['DASH', /(      \/\/ Authoritative controller is OPENKORE, or the Persistent Agent schema is)/, "        throw Object.assign(new HttpError(409, 'FIX24_D3_NEW_CODE'), { admission: 'refused' });\n$1"],
      'item-action-admission：屬性標記用三元式（review23 I3）': ['ITEM_ACTION_SRC', /(      if \(!options\.resend\) full\.admission = 'refused';)/, "      full.admission = options.x ? 'refused' : '';\n$1"],
    };
    // control: the unmutated sources pass the same child run, so a red child below is caused by the mutation alone
    const control = join(dir, 'control.mjs');
    writeFileSync(control, dashboardSource);
    const child = (envFile) => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-reporter=tap', '--test-timeout=60000', fileURLToPath(import.meta.url)], {
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, W2_SCAN_SELFTEST: '1', ...envFile }, encoding: 'utf8', timeout: 90_000 });
    const clean = child({ DASH: control });
    assert.equal(clean.status, 0, 'control run must be green' + String.fromCharCode(10) + clean.stdout.slice(-600));
    for (const [label, [target, pattern, replacement]] of Object.entries(mutants)) {
      const [name, text] = targets[target];
      assert.ok(pattern.test(text), `mutation anchor missing: ${label}`);
      const file = join(dir, name);
      writeFileSync(file, text.replace(pattern, replacement));
      const result = child({ [target]: file });
      assert.equal(result.error, undefined, `scan child must finish, not time out: ${label}`);
      assert.equal(result.status, 1, `scan stayed green for: ${label}\n${result.stdout.slice(-600)}`);
      assert.match(result.stdout, /^# fail [1-9]\d*$/m, `a failed assertion must kill: ${label}`);
      assert.match(result.stdout, /ERR_ASSERTION|AssertionError/, `scan child must fail an assertion: ${label}`);
      assert.doesNotMatch(result.stdout, /testTimeoutFailure|SyntaxError|ERR_MODULE_NOT_FOUND/, `infrastructure failure must not kill: ${label}`);
      console.log(`SCAN_MUTATION KILLED ${label}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fix23 M-2：呼叫解析器只認真正的呼叫（prefail( 與 x.fail( 不算），括號平衡、變數訊息取整個運算式', () => {
  assert.deepEqual(constructorCalls("prefail(409, 'A', 'refused'); x.fail(409, 'B', 'refused');", 'fail('), []);
  const [call] = constructorCalls("  fail(409, (n === 10 ? q?.a : q?.b) || 'C', 'refused');", 'fail(');
  assert.deepEqual(call.args, ['409', "(n === 10 ? q?.a : q?.b) || 'C'", "'refused'"]);
});
