// G8L-211 W-RESULT-a K5 (M1 PLAN §3.6): the hand-copied reason tables are gone; every screen reads the one generated table
// (dashboard/reason-text.json -> ReasonText). Real modules, real app.js slices; no network, no DOM. Cases are plain data (TT C1 / A3b shape).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import { SERVICE_ENTRY_MESSAGES, serviceEntryMessage } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import { teleportCodeMessage, teleportReasonMessage } from '../ops/ro-stack/dashboard/teleport-reason-messages.mjs';
import { HUB_RETURN_MESSAGES, hubReturnMessage } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { COMMON_REASONS } from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import { reasons as KAFRA_REASONS } from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { MAIL_MESSAGES, mailMessage } from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const plain = (value) => ({ ...value });

// Where each former table lived and the literal that must not come back.
const FORMER_TABLES = [
  ['state-delta.js', /const AUTOMATION_REASON_TEXT\s*=/], ['state-delta.js', /const UNCERTAIN_REASONS\s*=\s*new Set\(/], ['state-delta.js', /const PROGRESS_REASONS\s*=\s*new Set\(/],
  ['state-delta.js', /const COMMAND_OUTCOME_TEXT\s*=\s*Object\.freeze\(/], ['command-outcome.mjs', /'AUCTION_SAVE_PENDING'/], ['command-outcome.mjs', /Object\.freeze\(\{\s*CHECKING/],
  ['state-delta-commands.js', /const ITEM_REASON_TEXT\s*=/], ['app.js', /farm_route_unavailable:\s*'/], ['app.js', /insufficient_skill_points:/],
  ['teleport-reason-messages.mjs', /const TELEPORT_CONTEXT_MESSAGES\s*=/], ['service-entry-messages.mjs', /SERVICE_ENTRY_ACTIVITY_BUSY:/],
  ['world-tree-return.mjs', /ARRIVED:\s*'/], ['job-change-ui.mjs', /JOB_CHANGE_SKILL_POINTS_UNSPENT:/], ['card-synthesis-ui.mjs', /ZENY_INSUFFICIENT:/],
  ['mail-panel.mjs', /READ_TIMEOUT:\s*'/], ['supply-weight-api.mjs', /CONFIG_REVISION_CONFLICT:\s*'/], ['kafra-ui.mjs', /STORAGE_ADMISSION_REJECTED:\s*'/],
  ['world-tree/core.mjs', /SERVICE_FEE_PENDING:\s*'/],
];
for (const [file, literal] of FORMER_TABLES)
  test(`K5: ${file} keeps no private wording table (${literal})`, () => assert.doesNotMatch(read(file), literal));

test('K5: every former wording site reads ReasonText', () => {
  for (const file of ['state-delta.js', 'command-outcome.mjs', 'state-delta-commands.js', 'app.js', 'teleport-reason-messages.mjs', 'service-entry-messages.mjs',
    'world-tree-return.mjs', 'job-change-ui.mjs', 'mail-panel.mjs', 'supply-weight-api.mjs', 'kafra-ui.mjs', 'world-tree/core.mjs', 'world-tree/ui.mjs'])
    assert.match(read(file), /ReasonText/, file);
  // The card surface now shares the service-entry facade; verify both edges, not a token in a comment.
  const card = read('card-synthesis-ui.mjs');
  assert.match(card, /import \{serviceEntryMessage\} from '\.\/service-entry-messages\.mjs';/);
  assert.match(card, /const reasonText = serviceEntryMessage;/);
  assert.match(card, /reasonText\(error\.message\)/);
  assert.match(card, /reasonText\(detail\)/);
  const entry = read('service-entry-messages.mjs');
  assert.match(entry, /import \{ ReasonText \} from '\.\/reason-text\.generated\.mjs';/);
  assert.match(entry, /ReasonText\.known\(text, 'serviceEntry'\)/);
  for (const code of Object.keys(ReasonText.scope('cardSynthesis'))) {
    const expected = ReasonText.known(code, 'serviceEntry');
    assert.notEqual(expected, undefined, code);
    assert.equal(serviceEntryMessage(code), expected, code);
  }
});

// Ratchet: a file with this many code-keyed Chinese lines is a wording table. New ones are refused; the listed files are UI label maps
// and other non-reason tables, their count may only go down.
const WORDING_LINE = /^\s*["']?[A-Za-z_][A-Za-z0-9_]*["']?:\s*['`][^'`]*[一-鿿]/;
const NOT_REASON_TABLES = Object.freeze({ 'app.js': 33, 'chat-channels.js': 28, 'voice-message-contract.mjs': 18, 'ro-ui-kit.js': 17,
  // Split out of app.js word for word (its 241 became 33): map, item and job names, OAuth lines, ammo names.
  'player-tables.js': 65, 'player-account.js': 26, 'player-character.js': 10, 'hunt-settings-model.mjs': 6,
  'poc/auction-v1/live-bootstrap.mjs': 11, 'poc/minimap-live-combat/app.js': 6 });
function wordingFiles(dir = '') {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => {
    const rel = dir + entry.name;
    if (entry.isDirectory()) return /^(assets|app-icon|admin|private-assets)$/.test(entry.name) ? [] : wordingFiles(rel + '/');
    return /\.(mjs|js)$/.test(entry.name) && !/\.generated\.mjs$/.test(entry.name) ? [rel] : [];
  });
}
test('K5 ratchet: no dashboard file outside the allowance carries a code-keyed Chinese wording table (state-delta.js holds the generated block only)', () => {
  const found = {};
  for (const rel of wordingFiles()) {
    let text = read(rel);
    if (rel === 'state-delta.js') text = text.replace(/ {2}\/\/ BEGIN GENERATED reason-text[\s\S]*?\/\/ END GENERATED reason-text/, '');
    const count = text.split('\n').filter((line) => WORDING_LINE.test(line)).length;
    if (count >= 5) found[rel] = count;
  }
  for (const [rel, count] of Object.entries(found)) {
    assert.ok(Object.hasOwn(NOT_REASON_TABLES, rel), `${rel} has ${count} code-keyed Chinese lines: put the wording in reason-text.json`);
    assert.ok(count <= NOT_REASON_TABLES[rel], `${rel}: ${count} > ${NOT_REASON_TABLES[rel]} (the allowance only goes down)`);
  }
});

test('K5: the modules\' exported tables are views of the one table (not copies)', () => {
  assert.deepEqual(plain(SERVICE_ENTRY_MESSAGES), plain(ReasonText.scope('serviceEntry')));
  assert.deepEqual(plain(HUB_RETURN_MESSAGES), plain(ReasonText.scope('hubReturn')));
  assert.deepEqual(plain(COMMON_REASONS), plain(ReasonText.scope('worldTree')));
  assert.deepEqual(plain(KAFRA_REASONS), plain(ReasonText.scope('kafra')));
  assert.deepEqual(plain(MAIL_MESSAGES), plain(ReasonText.scope('mail')));
  assert.ok(Object.isFrozen(SERVICE_ENTRY_MESSAGES) && Object.isFrozen(HUB_RETURN_MESSAGES) && Object.isFrozen(COMMON_REASONS));
});

test('K5: wording stays where it was: service entry, teleport and hub return keep their own sentences for a shared code', () => {
  assert.equal(serviceEntryMessage('ownership_conflict'), '角色目前由其他控制端操作，無法前往服務。');
  assert.equal(teleportCodeMessage('ownership_conflict'), '角色目前由其他控制端操作，無法傳送。');
  assert.equal(teleportCodeMessage('SERVICE_TIMEOUT'), '前往服務逾時，請重試。', 'teleport falls through to the service-entry wording (chain teleport > serviceEntry)');
  assert.equal(hubReturnMessage('WORLD_MAP_BUSY'), '角色正在進行其他傳送或行動，請等目前動作結束後再重試。');
  assert.equal(hubReturnMessage('ownership_conflict'), '角色目前由其他控制端操作，無法前往服務。', 'hub return falls through to service entry');
});

// A screen never shows a code: unknown codes show that screen's own plain fallback.
const UNKNOWN = ['SOME_NEW_NATIVE_CODE', 'some_new_code', 'ERR_42', 'x.y:z'];
const UNKNOWN_CODES = UNKNOWN.filter((code) => /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/.test(code)); // the teleport helper passes other text through as the caller's prose
test('K5: unknown codes show the screen fallback, never themselves', () => {
  for (const code of UNKNOWN_CODES) assert.equal(teleportReasonMessage(code), '傳送沒有完成，請稍後再重試。');
  for (const code of UNKNOWN) {
    assert.equal(serviceEntryMessage(code), '服務尚未就緒，請重試核對。');
    assert.equal(hubReturnMessage(code), '服務尚未就緒，請重試核對。');
    assert.equal(ReasonText.text(code), ReasonText.GENERIC);
    assert.equal(ReasonText.display(code, 'any'), ReasonText.GENERIC);
  }
});

test('K5: ReasonText.display: wording, else prose already in Chinese, else the fallback; empty stays empty', () => {
  assert.equal(ReasonText.display('LEVEL_TOO_LOW', 'any'), '等級不足，無法前往這個地圖');
  assert.equal(ReasonText.display('請先選擇卡片', 'any'), '請先選擇卡片');
  assert.equal(ReasonText.display('Failed to fetch', 'any'), ReasonText.GENERIC);
  assert.equal(ReasonText.display('NOPE', 'any', '自訂'), '自訂');
  for (const empty of ['', '  ', null, undefined]) assert.equal(ReasonText.display(empty, 'any'), '');
});

// The reason helpers that stay inside classic app.js / state-delta-commands.js, run for real in a vm.
const context = { setTimeout, clearTimeout, AbortController, console };
context.globalThis = context;
loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
const app = playerPageSource();
const fn = (name) => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}', a) + 2); };
vm.runInNewContext(`${fn('skillRefusalText')} this.skillRefusalText = skillRefusalText;`, context);

test('K5: skill refusal text: shared wording first, then the skill wording, then the screen fallback', () => {
  const text = (reasonCode) => context.skillRefusalText({ reasonCode });
  assert.equal(text('LEVEL_TOO_LOW'), '等級不足，無法前往這個地圖');
  assert.equal(text('insufficient_skill_points'), '技能點數不足');
  assert.equal(text('INSUFFICIENT_SKILL_POINTS'), '技能點數不足', 'lower-cased lookup is kept');
  assert.equal(text('skill_max_level'), '這個技能已達等級上限');
  for (const code of UNKNOWN) assert.equal(text(code), '伺服器拒絕了這次技能配點');
});

test('K5: item refusal text: item wording, shared wording, the server sentence, then the screen fallback', () => {
  const text = (reasonCode, extra = {}) => context.StateDelta.itemRefusalText({ status: 'REJECTED', reasonCode, ...extra });
  assert.equal(text('slot_conflict'), '這個部位已穿著其他裝備，請先卸下原本的裝備');
  assert.equal(text('LEVEL_TOO_LOW'), '等級不足，無法前往這個地圖');
  assert.equal(text('SOME_NEW_NATIVE_CODE', { reasonText: '背包已滿，請整理後再試' }), '背包已滿，請整理後再試');
  for (const code of UNKNOWN) assert.equal(text(code), '伺服器拒絕了這次道具操作');
  assert.equal(context.StateDelta.itemRefusalText({ status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }), '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
});

test('K5: mail messages: a known code shows its sentence, an unknown code or an English error shows the generic line, never the code', () => {
  assert.equal(mailMessage('AUCTION_WORLD_TREE_REQUIRED'), '領取附件需位於世界樹，請先回到世界樹並停止掛機。');
  assert.equal(mailMessage('請先登入角色'), '請先登入角色');
  for (const code of [...UNKNOWN, 'Failed to fetch', 'AUCTION_LISTING_GONE']) assert.equal(mailMessage(code), ReasonText.GENERIC);
});
