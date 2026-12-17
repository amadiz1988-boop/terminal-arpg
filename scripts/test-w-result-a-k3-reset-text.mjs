// G8L-211 W-RESULT-a K3 (M1 PLAN §1.2 C7, §1.4): a refused / cancelled character reset (stat or skill) shows ONE plain sentence from the
// single reason table and never the raw code (it used to print `重置未完成：${row.reasonCode}`). The real app.js settleResetCommand runs in a vm
// with the real state-delta.js (so ReasonText is the generated table); every pinned Native code, every web code and unknown codes are cases (TT A3b shape).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const app = playerPageSource();
const fn = (name) => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}', a) + 2); };
const native = (() => { const j = JSON.parse(readFileSync(new URL('../docs/g211/native-contract/reason-codes.json', import.meta.url), 'utf8')); return { ...j.codes, ...j.pushOnly }; })();
const id = '11111111-2222-4333-8444-555555555555';

function harness(type) {
  const nodes = new Map(), node = (key) => { if (!nodes.has(key)) nodes.set(key, { textContent: '' }); return nodes.get(key); };
  const context = { $: node, renderCharacterResetState() {}, console, setTimeout, clearTimeout, AbortController,
    lastState: { character: { charId: 7 } }, characterResetCharId: 7, reads: 0,
    async refreshCharacterResetInfo() { context.reads += 1; } };
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  vm.runInNewContext(`let characterResetPending = ${JSON.stringify(type)}, characterResetPendingCommandId = ${JSON.stringify(id)}, characterResetInfo = {stat: {remainingSeconds: 0}, skill: {remainingSeconds: 0}};
    ${fn('settleResetCommand')}
    this.settle = settleResetCommand; this.pending = () => [characterResetPending, characterResetPendingCommandId]; this.info = () => characterResetInfo;`, context);
  return { settle: (row) => context.settle(row), pending: () => [...context.pending()], info: () => context.info(), reads: () => context.reads, text: (kind) => node(kind === 'stat' ? '#statNotice' : '#skillNotice').textContent };
}

// Every code a reset row can carry: Native REJECT / UNCERTAIN codes (pinned), the web's own codes, lowercase Native codes, and codes nobody has heard of.
const CODES = [...Object.keys(native), 'PLAYER_COMMAND_RATE_LIMITED', 'MANUAL_TRAVEL_RESULT_UNKNOWN', 'character_reset_cooldown', 'SOME_NEW_NATIVE_CODE', 'x_y_z', 'ERR_42'];
for (const type of ['stat', 'skill']) {
  test(`K3: a refused ${type} reset never prints a code, for ${CODES.length} codes and both closing statuses`, () => {
    for (const status of ['REJECTED', 'CANCELLED']) for (const reasonCode of CODES) {
      const h = harness(type);
      h.settle({ commandId: id, charId: 7, status, reasonCode });
      const shown = h.text(type);
      assert.match(shown, /^(重置未完成：|結果未定)/, `${status}/${reasonCode}: ${shown}`);
      assert.match(shown, /[一-鿿]/);
      assert.doesNotMatch(shown, /[A-Z_]{4,}/, `${status}/${reasonCode} shows a code: ${shown}`);
      assert.doesNotMatch(shown, new RegExp(reasonCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${status}/${reasonCode} shows its own code: ${shown}`);
      assert.deepEqual(h.pending(), [null, null], 'the pending reset is cleared');
    }
  });
}

test('K3: a known reason shows its sentence; a missing reason keeps the old plain fallback', () => {
  const h = harness('stat');
  h.settle({ commandId: id, charId: 7, status: 'REJECTED', reasonCode: 'LEVEL_TOO_LOW' });
  assert.equal(h.text('stat'), '重置未完成：等級不足，無法前往這個地圖');
  const g = harness('skill');
  g.settle({ commandId: id, charId: 7, status: 'REJECTED', reasonCode: null });
  assert.equal(g.text('skill'), '重置未完成：伺服器拒絕');
});

test('K3 (m6): a reset looks the code up in the base table only, never another screen sentence', () => {
  const h = harness('stat');
  // SERVICE_ENTRY_COMBAT_RESTRICTED / RUNTIME_RESTARTED_RESULT_UNKNOWN are worded only for the service-entry / teleport screens.
  h.settle({ commandId: id, charId: 7, status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_COMBAT_RESTRICTED' });
  assert.doesNotMatch(h.text('stat'), /決鬥|PK|服務/, h.text('stat'));
  assert.match(h.text('stat'), /^重置未完成：/);
});

test('K3: a closed row with an uncertain result says the result is unknown, not "reset failed"', () => {
  const h = harness('stat');
  h.settle({ commandId: id, charId: 7, status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' });
  assert.equal(h.text('stat'), '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
  assert.deepEqual(h.pending(), [null, null]);
});

// G8L-211 ui-fixes (R52): CONFIRMED used to clear only the command id, so the row kept saying 伺服器確認中 until re-entry.
for (const type of ['stat', 'skill']) test(`K3: a CONFIRMED ${type} reset writes no notice, clears the pending reset and re-reads the cooldown once`, () => {
  const h = harness(type);
  h.settle({ commandId: id, charId: 7, status: 'CONFIRMED' });
  assert.equal(h.text(type), '');
  assert.deepEqual(h.pending(), [null, null]);
  assert.equal(h.info(), null, 'the pre-reset cooldown (0 s) is not shown as 可立即重置 while the re-read is in flight');
  assert.equal(h.reads(), 1);
  h.settle({ commandId: id, charId: 7, status: 'CONFIRMED' });
  assert.equal(h.reads(), 1, 'a repeated frame for the settled command reads nothing');
});
