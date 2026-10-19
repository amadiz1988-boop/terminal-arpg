import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { auctionResultLines, createAuctionClient } from '../ops/ro-stack/dashboard/auction-client.mjs';
import { COMMAND_OUTCOME_TEXT } from '../ops/ro-stack/dashboard/command-outcome.mjs';

// G8L-112: auction result sheet text and the AUCTION_SAVE_PENDING interim receipt.
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const message = (code) => `操作未完成：${code}`;
const CMD = '0cf40cf9-a18c-438d-b961-04a344c5282b';
const intent = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

await check('confirmed_ok_shows_no_error_line', () => {
  const lines = auctionResultLines({ state: 'CONFIRMED', commandId: CMD, reason: 'OK',
    ops: [{ outcome: 'CONFIRMED', reason: 'OK' }, { outcome: 'CONFIRMED', reason: 'OK' }] }, message);
  assert.deepEqual(lines, [`指令 ${CMD}`, '附件／步驟 1：CONFIRMED', '附件／步驟 2：CONFIRMED']);
  assert.ok(!lines.some((line) => line.includes('操作未完成')));
});
await check('real_reasons_are_still_shown', () => {
  const lines = auctionResultLines({ state: 'REJECTED', commandId: CMD, reason: 'AUCTION_LISTING_GONE',
    ops: [{ outcome: 'REJECTED', reason: 'AUCTION_LISTING_GONE' }, { outcome: null, reason: null }] }, message);
  assert.deepEqual(lines, [`指令 ${CMD}`, '操作未完成：AUCTION_LISTING_GONE', '附件／步驟 1：REJECTED，AUCTION_LISTING_GONE', '附件／步驟 2：待確認']);
  assert.deepEqual(auctionResultLines({ state: 'PENDING', commandId: CMD }, message), [`指令 ${CMD}`]);
});
await check('live_bootstrap_uses_shared_lines', async () => {
  const source = (await readFile(new URL('../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(source, /for \(const text of auctionResultLines\(result, message\)\)/);
  assert.match(source, /AUCTION_SAVE_PENDING: '/);
});

// reconcile() against a fake server: mail claim of two ITEM attachments.
// G8L-211: there is no polling. reconcile() reads the command ONCE; later rows arrive as pushed
// `command` events through StateDelta.commands.wait (fake bus below), never by repeated reads.
function harness(commands, pushed = []) {
  const raw = { accountId: 2000185, charId: 150123, consistent: true, map: 'g8l_hub', revision: 139, inventoryGeneration: 31, zeny: 9611 };
  const store = new Map([[`auction-command:${raw.accountId}:${raw.charId}`, JSON.stringify({ commandId: CMD, action: 'service_mail_claim' })]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  let reads = 0, waits = 0;
  const fetcher = async (url) => {
    let body;
    if (url.startsWith('/api/auction/snapshot')) body = raw;
    else { body = { command: commands[Math.min(reads, commands.length - 1)] }; reads += 1; }
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  // Mirrors StateDelta.commands.wait: feeds pushed rows to `until`, resolves with the first satisfying row, else null (timeout).
  globalThis.StateDelta = { commands: { wait: async (commandId, { until }) => {
    waits += 1;
    for (const row of pushed) if (until(structuredClone(row))) return structuredClone(row);
    return null;
  } } };
  const client = createAuctionClient({ fetcher, storage, uuid: () => CMD });
  return { client, store, polls: () => reads, waits: () => waits };
}
const op = (n, outcome, reason, after) => ({ intentId: intent(n), kind: 'MAIL_CLAIM', outcome, reason, params: { attachmentId: n },
  itemId: 501, itemAmountBefore: after === null ? null : after - 1, itemAmountAfter: after, zenyBefore: after === null ? null : 9611,
  zenyAfter: after === null ? null : 9611, resultId: null });
const receipt = (outcome, reason, ops) => ({ commandId: CMD, action: 'service_mail_claim', operation: 'MAIL_CLAIM', accountId: 2000185,
  charId: 150123, outcome, status: outcome, reason, resultingRevision: 139, inventoryGenerationBefore: 0, inventoryGenerationAfter: 31, ops });
const command = (status, rec, reasonCode = null) => ({ commandId: CMD, action: 'service_mail_claim', charId: 150123, status,
  reasonCode, resultingRevision: 139, receipt: rec });
const savePending = command('ACCEPTED', receipt('UNCERTAIN', 'AUCTION_SAVE_PENDING', [op(1, 'CONFIRMED', 'OK', 77), op(2, null, null, null)]));
const confirmed = command('CONFIRMED', receipt('CONFIRMED', 'OK', [op(1, 'CONFIRMED', 'OK', 77), op(2, 'CONFIRMED', 'OK', 78)]));

await check('save_pending_waits_for_push_until_confirmed', async () => {
  const h = harness([savePending], [savePending, confirmed]);
  await h.client.refresh();
  const result = await h.client.reconcile();
  assert.equal(result.state, 'CONFIRMED');
  assert.equal(h.polls(), 1, 'exactly one explicit read; the rest is pushed');
  assert.equal(h.waits(), 1);
  assert.equal(h.client.pending, null);
  assert.deepEqual(auctionResultLines(result, message), [`指令 ${CMD}`, '附件／步驟 1：CONFIRMED', '附件／步驟 2：CONFIRMED']);
});
await check('save_pending_never_reports_manual_review', async () => {
  const h = harness([savePending], [savePending]);
  await h.client.refresh();
  const result = await h.client.reconcile();
  // W2 fix4 (連線鐵律 8): a deadline with no pushed result is 結果確認中 (the push is still awaited), never a manual-review stop.
  assert.equal(result.state, 'CHECKING');
  assert.equal(result.reason, COMMAND_OUTCOME_TEXT.CHECKING);
  assert.notEqual(result.state, 'UNCERTAIN');
  assert.equal(h.polls(), 1, 'no re-read loop while the save is pending');
  assert.ok(h.client.pending, 'pending key is kept for later read-only recovery');
});
await check('other_uncertain_still_stops_for_manual_review', async () => {
  // W2 contract: UNCERTAIN is not a final outcome. The screen shows it (manual review text, no CHECKING overwrite) and the
  // single observer stays on the original id; with no later push the state stays UNCERTAIN and the id is kept.
  const h = harness([command('ACCEPTED', receipt('UNCERTAIN', 'AUCTION_LEDGER_MISMATCH', [op(1, 'UNCERTAIN', 'AUCTION_LEDGER_MISMATCH', null)]), 'AUCTION_RESULT_UNKNOWN') /* rule A1: the row's reason code, not the receipt, says UNCERTAIN */], []);
  await h.client.refresh();
  const result = await h.client.reconcile();
  assert.equal(result.state, 'UNCERTAIN');
  assert.equal(h.polls(), 1, 'one explicit read, never a re-read loop');
  assert.equal(h.waits(), 2, 'one deadline wait, then one wait with no timer, both on the original id; no timer-driven read');
  assert.ok(h.client.pending);
});
await check('uncertain_is_superseded_by_a_later_pushed_final', async () => {
  const h = harness([command('ACCEPTED', receipt('UNCERTAIN', 'AUCTION_LEDGER_MISMATCH', [op(1, 'UNCERTAIN', 'AUCTION_LEDGER_MISMATCH', null)]), 'AUCTION_RESULT_UNKNOWN') /* rule A1: the row's reason code, not the receipt, says UNCERTAIN */], [confirmed]);
  await h.client.refresh();
  const result = await h.client.reconcile();
  assert.equal(result.state, 'CONFIRMED');
  assert.equal(h.polls(), 1); assert.equal(h.client.pending, null);
});

console.log('AUCTION_RESULT_MESSAGES_PASS checks=' + checks);
