// G8L-211 W2-B F15 + C12 + C13 + rule A1 (指令結果推送合約 v0.4 §1.1, §1.5, §3.7, §9.2): every transaction consumer settles a
// REJECTED row at once, frees its pending id and keeps the read it does after a result; it takes the POST response as the
// first row (0 GET command); UNKNOWN_CLOSED is shown as closed, never as a failure; nothing classifies by the receipt's own
// outcome/status except the allowlisted game-result uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { RefineController } from '../ops/ro-stack/dashboard/refine-session.mjs';
import { CardSynthesisController } from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import { MerchantController } from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import { JobChangeSession } from '../ops/ro-stack/dashboard/job-change-session.mjs';
import { createAuctionClient } from '../ops/ro-stack/dashboard/auction-client.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const vmContext = { setTimeout, clearTimeout, AbortController };
vmContext.globalThis = vmContext;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) // index.html order
  runInNewContext(readFileSync(join(root, 'ops/ro-stack/dashboard', file), 'utf8'), vmContext);
const id = '623e4567-e89b-42d3-a456-426614174000';
const flush = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const scaledBus = () => vmContext.StateDelta.createCommandBus({ setTimer: (fn, ms) => setTimeout(fn, Math.ceil(ms / 60)), clearTimer: clearTimeout });
const row = (action, status, reasonCode) => ({ commandId: id, charId: 7, action, status, reasonCode, expectedRevision: 10,
  resultingRevision: null, confirmedAt: status === 'ACCEPTED' ? null : 1, receipt: null });
const OUTCOMES = [['REJECTED', 'STALE_INVENTORY_GENERATION', 'REJECTED'], ['CANCELLED', 'AGENT_QUARANTINED_RESULT_UNKNOWN', 'CLOSED']];
const CLOSED_TEXT = '結果未定（已結案），請以目前的背包、倉庫與金錢為準';
const GENERIC_TEXT = '這次操作沒有完成，請稍後再試'; // an unregistered reason code never reaches the player text
// G8L-211 standby-text fix1: STALE_INVENTORY_GENERATION is a standbyReason Native pushes (standby-reasons.json), so it has a base sentence now;
// the hunt notice shares that table (StateDelta.knownReasonText). An unregistered code still gets GENERIC_TEXT (the next tests).
const HUNT_REJECTED_TEXT = '背包剛更新，這次操作沒有完成，請核對後再試';

// One counting request: the POST answers the given row (C12: the consumer must use it), a GET of the command is counted.
function counter(first, extra = {}) {
  const calls = { get: 0, post: 0, reads: [] };
  const request = async (path, options) => {
    if (options?.method === 'POST') { calls.post += 1; return { command: first }; }
    if (path.includes('/ownership/commands/')) { calls.get += 1; return { command: first }; }
    calls.reads.push(path);
    if (Object.hasOwn(extra, path)) return extra[path];
    throw new Error(`unexpected ${path}`);
  };
  return { calls, request };
}

for (const [status, reason, expected] of OUTCOMES) {
  test(`refine: ${status}/${reason} from the POST response → ${expected}, pending freed, 0 GET command`, async () => {
    const storage = memory(), { calls, request } = counter(row('service_refine_item', status, reason));
    const c = new RefineController({ request, storage, results: scaledBus() });
    c.pending = { charId: 7, accountId: 8, commandId: id };
    storage.setItem(`refine-pending-7`, '{}');
    await c.checkResult(await request('/x', { method: 'POST' }).then((r) => r.command));
    assert.equal(c.state, expected);
    if (expected === 'CLOSED') assert.equal(c.detail, CLOSED_TEXT);
    assert.equal(c.pending, null);
    assert.equal(storage.m.size, 0);
    assert.equal(calls.get, 0);
  });

  test(`card synthesis: ${status}/${reason} → ${expected}, pending freed, 0 GET command`, async () => {
    const storage = memory(), { calls, request } = counter(row('service_card_synthesis', status, reason));
    const c = new CardSynthesisController({ request, storage, results: scaledBus() });
    c.pending = { charId: 7, accountId: 8, commandId: id };
    storage.setItem(`card-synthesis-pending-7`, '{}');
    await c.checkResult(await request('/x', { method: 'POST' }).then((r) => r.command));
    assert.equal(c.state, expected);
    assert.equal(c.pending, null);
    assert.equal(calls.get, 0);
  });

  test(`merchant: ${status}/${reason} → ${expected}, pending freed, 0 GET command`, async () => {
    const storage = memory(), { calls, request } = counter(row('service_shop_buy', status, reason));
    const c = new MerchantController({ request, storage, results: scaledBus(), update: () => {} });
    c.pending = { charId: 7, commandId: id, operation: 'BUY' };
    storage.setItem('merchant-pending-7', '{}');
    await c.checkResult(await request('/x', { method: 'POST' }).then((r) => r.command));
    assert.equal(c.state, expected);
    assert.equal(c.pending, null);
    assert.equal(storage.m.size, 0);
    assert.equal(calls.get, 0);
  });

  test(`job change (submit path): ${status}/${reason} → settled at once, not a failure when closed, 0 GET command`, async () => {
    const storage = memory(), updates = [];
    const { calls, request } = counter(row('service_job_change', status, reason));
    const s = new JobChangeSession({ request, storage, results: scaledBus(), newId: () => id, update: (state, detail) => updates.push([state, detail]) });
    const snapshot = { charId: 7, accountId: 8, available: true, consistent: true, revision: 10, currentJob: 0, options: [{ nextJob: 1 }] };
    assert.equal(await s.confirm(snapshot, 1), false);
    // b3: like every other page, a closed result is CLOSED (with the closed text), not a REJECTED page.
    assert.equal(updates.at(-1)[0], expected);
    if (expected === 'CLOSED') assert.equal(updates.at(-1)[1], CLOSED_TEXT);
    assert.equal(storage.m.size, 0);
    assert.equal(calls.get, 0);
  });

  test(`auction (submit path): ${status}/${reason} pushed after the POST → ${expected === 'CLOSED' ? 'CLOSED' : 'REJECTED'}, pending freed`, async () => {
    const storage = memory(), bus = scaledBus();
    globalThis.StateDelta = { commands: bus };
    const snapshot = { accountId: 8, charId: 7, revision: 10, consistent: true, map: 'g8l_hub', mail: [], attachments: [], items: {} };
    const fetcher = async (url, options) => ({ ok: true, json: async () => (options?.method === 'POST'
      ? { command: row('auction_order_cancel', 'QUEUED', null) } : url.startsWith('/api/auction/snapshot') ? snapshot : {}) });
    const client = createAuctionClient({ fetcher, storage, uuid: () => id });
    await client.refresh();
    const sent = client.command('auction_order_cancel', { orderId: 5 });
    await flush();
    bus.deliver({ command: row('auction_order_cancel', status, reason) });
    const result = await sent;
    assert.equal(result.state, expected === 'CLOSED' ? 'CLOSED' : 'REJECTED');
    assert.equal(client.pending, null);
  });

  test(`player hunt (settleAutomationCommand): ${status}/${reason} → ${expected === 'CLOSED' ? 'closed text' : 'its reason'}`, async () => {
    vmContext.StateDelta.commands = scaledBus();
    const command = row('start_farm', 'QUEUED', null), notice = { textContent: '' };
    const settled = vmContext.StateDelta.settleAutomationCommand(command, { isCurrent: () => true, applyController() {}, sync() {},
      query: () => notice });
    await flush();
    vmContext.StateDelta.commands.deliver({ command: row('start_farm', status, reason) });
    await assert.rejects(settled, (error) => error.message === (expected === 'CLOSED' ? CLOSED_TEXT : HUNT_REJECTED_TEXT) && (expected === 'CLOSED' || error.reasonCode === reason));
  });
}

test('player hunt: known refusal codes show Chinese, unknown codes show the generic line, never the raw code', () => {
  const text = vmContext.StateDelta.automationReasonText;
  assert.equal(text('nothing_to_stop'), '目前沒有進行中的掛機。');
  assert.match(text('ownership_conflict'), /其他控制來源/);
  for (const code of ['SOME_NEW_CODE', 'farm_brand_new', 'x-1.2:y', '', null, undefined]) assert.equal(text(code), GENERIC_TEXT);
  assert.equal(text('已是中文的原因'), '已是中文的原因');
});

test('player hunt: the observer of an UNCERTAIN command shows no raw code when the final row is refused', async t => {
  t.after(() => vmContext.CommandTracking.cancelAll());
  vmContext.StateDelta.commands = scaledBus();
  const notice = { textContent: '' };
  const settled = vmContext.StateDelta.settleAutomationCommand(row('start_farm', 'QUEUED', null), { isCurrent: () => true,
    applyController() {}, sync() {}, query: () => notice });
  await flush();
  let observed = null; void settled.then(value => { observed = {value}; }, error => { observed = {error}; });
  vmContext.StateDelta.commands.deliver({ command: row('start_farm', 'ACCEPTED', 'AGENT_QUARANTINED_RESULT_UNKNOWN') });
  await flush();
  assert.ok(observed?.error, 'UNCERTAIN must release the foreground caller without awaiting another frame');
  await assert.rejects(settled, /結果未定，勿重送/);
  vmContext.StateDelta.commands.deliver({ command: row('start_farm', 'REJECTED', 'BRAND_NEW_NATIVE_CODE') });
  await flush();
  assert.equal(notice.textContent, GENERIC_TEXT);
});

test('player hunt: UNCERTAIN stops waiting at once with the no-resend text and keeps observing for the final row', async t => {
  t.after(() => vmContext.CommandTracking.cancelAll());
  vmContext.StateDelta.commands = scaledBus();
  const notice = { textContent: '' };
  const settled = vmContext.StateDelta.settleAutomationCommand(row('start_farm', 'QUEUED', null), { isCurrent: () => true,
    applyController() {}, sync() {}, query: () => notice });
  await flush();
  const started = Date.now();
  let observed = null; void settled.then(value => { observed = {value}; }, error => { observed = {error}; });
  vmContext.StateDelta.commands.deliver({ command: row('start_farm', 'ACCEPTED', 'AGENT_QUARANTINED_RESULT_UNKNOWN') });
  await flush();
  assert.ok(observed?.error, 'UNCERTAIN must release the foreground caller without awaiting another frame');
  await assert.rejects(settled, /結果未定，勿重送/);
  assert.ok(Date.now() - started < 200);
  vmContext.StateDelta.commands.deliver({ command: row('start_farm', 'CONFIRMED', null) });
  await flush();
  assert.equal(notice.textContent, '遊戲伺服器已確認掛機指令');
});

// Rule A1 / §1.5 static check: a receipt's own outcome/status may only be read as game-result data, never to classify a command.
const RECEIPT_FIELD_ALLOWLIST = Object.freeze([
  // Job change receipt self-check before the sound; the event fires only after jobChangeReadback CONFIRMED (contract §14 app.js:2394).
  "ops/ro-stack/dashboard/app.js::if (!detail?.freshTransition || receipt?.status !== 'CONFIRMED' || receipt.readback !== true ||",
  // auctionCompletion runs only for rows commandOutcome already settled (auction-client.mjs C5).
  "ops/ro-stack/dashboard/auction-contract.mjs::if (receipt.outcome === 'UNCERTAIN') return 'UNCERTAIN';",
  "ops/ro-stack/dashboard/auction-contract.mjs::if (receipt.outcome === 'REJECTED') return 'REJECTED';",
  // Refine result (SUCCESS / BREAK / DOWNGRADE / PRESERVED) shown after CONFIRMED.
  "ops/ro-stack/dashboard/refine-frozen-ui.mjs::const success=receipt.outcome==='SUCCESS',item=displayItem({itemId:receipt.itemId});",
  "ops/ro-stack/dashboard/refine-frozen-ui.mjs::else if(receipt.outcome==='BREAK'){result.textContent=`精煉失敗… +${receipt.refineLevelBefore} ${item.name} 已損毀`;selectedIndex=null;}",
]);
const FIELD = /\breceipt\??\.(?:outcome|status)\b|\br\??\.outcome\s*===?\s*'UNCERTAIN'/;
function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'auction-v1') yield* walk(path); } else if (/\.(?:m?js)$/.test(entry.name)) yield path;
  }
}
test('rule A1: receipt outcome/status reads are limited to the allowlisted game-result uses', () => {
  const found = [];
  for (const file of walk(join(root, 'ops/ro-stack/dashboard')))
    for (const line of readFileSync(file, 'utf8').split('\n'))
      if (FIELD.test(line)) found.push(`${relative(root, file).replaceAll('\\', '/')}::${line.trim()}`);
  const allowed = new Set(RECEIPT_FIELD_ALLOWLIST);
  const unexpected = found.filter((entry) => !allowed.has(entry) &&
    !(entry.startsWith('ops/ro-stack/dashboard/refine-frozen-ui.mjs::else result.textContent=`精煉失敗…')));
  assert.deepEqual(unexpected, []);
});
