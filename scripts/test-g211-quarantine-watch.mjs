// G8L-211 隔離告警＋帳面一致自動恢復（ops/ro-stack/quarantine-watch.mjs）。
// 規則：每個隔離角色，每次隔離＋處理結果只 Telegram 一則；只有「GACHA_RESULT_UNKNOWN 的兌換、已 COMMAND_UNKNOWN_ACKNOWLEDGED、
// 帳面一致、不是 150069」才排進既有管理員隔離解除 API，其他只告警。
// 期望值出處：E:/codex-task-data/g211-hsiao-farm/REPORT.md（150075：卡片 4025 從倉庫扣 1、扭蛋幣 60000 從 1 變 2＝帳面一致，
// 管理員 quarantine-recovery 恢復成功）；收據欄位照 Native gacha_redeem_uncertain／redeem_intent_receipt。
import test from 'node:test';
import assert from 'node:assert/strict';
import { QUARANTINE_SQL, alertText, decide, ledgerSql, parseCli, recoveryRequestId, redeemExpectation, requestRecovery,
  runQuarantineWatch, sendTelegram } from '../ops/ro-stack/quarantine-watch.mjs';

// 150075 真實 UNCERTAIN 收據（g211-hsiao-farm/q4.tsv，只留本模組讀的欄位）。
const RECEIPT = { accountId: 2000111, charId: 150075, commandId: '1bb3591b-67dc-495f-a67f-55ecd9dc8888', currencyAfter: null,
  currencyBefore: 1, currencyDelta: 1, currencyItemId: 60000, inventorySave: 'UNKNOWN', operation: 'GACHA_REDEEM', outcome: 'UNCERTAIN',
  reason: 'GACHA_RESULT_UNKNOWN', redeem: { amount: 1, itemId: 4025, source: 'storage', sourceAmountAfter: null, sourceAmountBefore: 1,
    sourceIndex: 8, itemIdentity: { attribute: 0, bound: 0, cards: [0, 0, 0, 0], itemId: 4025, refine: 0, uniqueId: '0' } } };
const ROW = { char_id: 150075, name: '蕭美琴', account_id: 2000111, revision: 3689, is_test: 0, q_event_id: 8833,
  q_at: '2026-11-05 10:44:36.557', reason: 'GACHA_RESULT_UNKNOWN', ack_event_id: 8834, ack_action: 'service_gacha_redeem',
  ack_result: JSON.stringify(RECEIPT) };
const CONSISTENT = { currency: 2, source: 0 };

function harness(rows, ledger = CONSISTENT, recoverResult = { ok: true, code: 'QUEUED' }) {
  const calls = { ledger: [], recover: [], sent: [] };
  return {
    calls,
    query: async (sql, params) => {
      if (sql === QUARANTINE_SQL) return rows;
      calls.ledger.push({ sql, params });
      return [ledger];
    },
    recover: async (row) => { calls.recover.push(row.char_id); return recoverResult; },
    send: async (text) => { calls.sent.push(text); return true; },
  };
}

const TABLE = [
  ['帳面一致的兌換 → 排恢復', ROW, CONSISTENT, 'recover'],
  ['其他隔離原因 → 只告警', { ...ROW, reason: 'DUPLICATE_OWNERSHIP' }, CONSISTENT, 'alert'],
  ['結果不明但未確認 → 只告警', { ...ROW, ack_event_id: null, ack_action: null, ack_result: null }, CONSISTENT, 'alert'],
  ['確認的是抽獎不是兌換 → 只告警', { ...ROW, ack_action: 'service_gacha_draw' }, CONSISTENT, 'alert'],
  ['幣沒加 → 只告警', ROW, { currency: 1, source: 0 }, 'alert'],
  ['道具沒扣 → 只告警', ROW, { currency: 2, source: 1 }, 'alert'],
  ['幣多加 → 只告警', ROW, { currency: 3, source: 0 }, 'alert'],
  ['150069 只讀 → 只告警', { ...ROW, char_id: 150069, ack_result: JSON.stringify({ ...RECEIPT, charId: 150069 }) }, CONSISTENT, 'alert'],
  ['收據角色對不上 → 只告警', { ...ROW, ack_result: JSON.stringify({ ...RECEIPT, charId: 150076 }) }, CONSISTENT, 'alert'],
  ['收據帳號對不上 → 只告警', { ...ROW, ack_result: JSON.stringify({ ...RECEIPT, accountId: 1 }) }, CONSISTENT, 'alert'],
  ['收據壞掉 → 只告警', { ...ROW, ack_result: '{' }, CONSISTENT, 'alert'],
];

const NAMES = TABLE.map((t) => /** @type {string} */ (t[0]));

// 處理說明要指出真正原因（不是籠統的「需確認」）。
const NOTE = {
  '其他隔離原因 → 只告警': /未自動處理，需管理員確認/,
  '結果不明但未確認 → 只告警': /尚未確認.*先不處理/,
  '確認的是抽獎不是兌換 → 只告警': /不是可核對的扭蛋幣兌換/,
  '幣沒加 → 只告警': /帳面不一致（扭蛋幣 1／應為 2；道具 4025 剩 0／應為 0）/,
  '道具沒扣 → 只告警': /帳面不一致（扭蛋幣 2／應為 2；道具 4025 剩 1／應為 0）/,
  '150069 只讀 → 只告警': /帳面一致，但此角色只讀不自動恢復/,
};

for (const [i, [, row, ledger, kind]] of TABLE.entries()) {
  const name = NAMES[i];
  test(`decide：${name}`, async () => {
    const h = harness([row], ledger);
    const { results } = await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover });
    assert.equal(results.length, 1);
    assert.equal(results[0].decision, kind);
    assert.deepEqual(h.calls.recover, kind === 'recover' ? [row.char_id] : []);
    assert.equal(h.calls.sent.length, 1, '每個隔離角色都要告警一則');
    assert.match(h.calls.sent[0], new RegExp(`角色：${row.name}（${row.char_id}，真人）`));
    assert.match(h.calls.sent[0], new RegExp(`原因：${row.reason}`));
    assert.match(h.calls.sent[0], /隔離時間：2026-11-05 10:44:36\.557/);
    assert.match(h.calls.sent[0], kind === 'recover' ? /已自動排入管理員隔離解除（QUEUED）/ : NOTE[name] ?? /需管理員確認/);
  });
}

test('帳面查詢：倉庫來源查 account、同 identity，幣查本角色', async () => {
  const h = harness([ROW]);
  await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover });
  assert.equal(h.calls.ledger.length, 1);
  assert.match(h.calls.ledger[0].sql, /FROM storage WHERE account_id=\? AND nameid=\? AND refine=\? AND bound=\?\s+AND card0=\? AND card1=\? AND card2=\? AND card3=\? AND unique_id=\?/);
  assert.deepEqual(h.calls.ledger[0].params, [150075, 60000, 2000111, 4025, 0, 0, 0, 0, 0, 0, '0']);
  const inv = ledgerSql(redeemExpectation({ ...RECEIPT, redeem: { ...RECEIPT.redeem, source: 'inventory' } }));
  assert.match(inv.sql, /FROM inventory WHERE char_id=\? AND nameid=\? AND refine/);
  assert.equal(inv.params[2], 150075);
});

test('自動恢復失敗 → 告警寫明失敗', async () => {
  const h = harness([ROW], CONSISTENT, { ok: false, code: 'RECOVERY_PRECONDITION_BLOCKED' });
  const { results } = await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover });
  assert.equal(results[0].decision, 'recover');
  assert.match(h.calls.sent[0], /自動排入恢復失敗（RECOVERY_PRECONDITION_BLOCKED）/);
});

test('--no-recover（recover=null）→ 不排恢復、只告警', async () => {
  const h = harness([ROW]);
  const { results } = await runQuarantineWatch({ query: h.query, send: h.send, recover: null });
  assert.equal(results[0].decision, 'alert');
  assert.match(h.calls.sent[0], /本輪未啟用自動恢復/);
});

test('帳面查詢丟錯 → 只告警', async () => {
  const h = harness([ROW]);
  const query = async (sql) => { if (sql === QUARANTINE_SQL) return [ROW]; throw new Error('db'); };
  const { results } = await runQuarantineWatch({ query, send: h.send, recover: h.recover });
  assert.equal(results[0].decision, 'alert');
  assert.deepEqual(h.calls.recover, []);
});

test('同一次隔離＋同一結果只發一次；結果變了再發；發送失敗不記（隔天重發）', async () => {
  const h = harness([{ ...ROW, reason: 'DUPLICATE_OWNERSHIP' }]);
  const r1 = await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover });
  const r2 = await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover, state: r1.state });
  assert.equal(r2.results[0].alert, 'skip');
  assert.equal(h.calls.sent.length, 1);
  const h2 = harness([{ ...ROW, q_event_id: 9999, reason: 'DUPLICATE_OWNERSHIP' }]);
  const r3 = await runQuarantineWatch({ query: h2.query, send: h2.send, recover: h2.recover, state: r2.state });
  assert.equal(r3.results[0].alert, 'sent', '新的隔離事件要再發');
  const fail = await runQuarantineWatch({ query: h.query, send: async () => false, recover: h.recover });
  assert.equal(fail.results[0].alert, 'send-failed');
  assert.deepEqual(fail.state.seen, []);
  const many = { seen: Array.from({ length: 600 }, (_, i) => `x${i}`) };
  const r4 = await runQuarantineWatch({ query: h2.query, send: h2.send, recover: h2.recover, state: many });
  assert.equal(r4.state.seen.length, 500, '記錄有上限，留最新');
  assert.equal(r4.state.seen.at(-1).startsWith('150075:9999:'), true);
});

test('沒有隔離角色 → 不發任何訊息', async () => {
  const h = harness([]);
  const { results } = await runQuarantineWatch({ query: h.query, send: h.send, recover: h.recover });
  assert.deepEqual(results, []);
  assert.equal(h.calls.sent.length, 0);
});

test('測試帳號標示', () => {
  assert.match(alertText({ ...ROW, is_test: 1 }, { kind: 'alert', note: 'n' }), /（150075，測試帳號）/);
});

test('redeemExpectation：150075 真收據 → 期望 倉庫卡片剩 0、幣 2', () => {
  assert.deepEqual(redeemExpectation(JSON.stringify(RECEIPT)), { accountId: 2000111, charId: 150075, source: 'storage',
    item: { nameid: 4025, refine: 0, bound: 0, cards: [0, 0, 0, 0], uniqueId: '0' }, currencyItemId: 60000, sourceAfter: 0, currencyAfter: 2 });
});

test('redeemExpectation：缺／null／0／空字串／false／原型鍵都回 null', () => {
  const bad = [undefined, null, 0, '', false, 'toString', '__proto__', 'constructor', '{', '[]', {}, Object.create(null),
    { ...RECEIPT, operation: 'GACHA_DRAW' }, { ...RECEIPT, outcome: 'CONFIRMED' }, { ...RECEIPT, reason: 'X' },
    { ...RECEIPT, currencyDelta: 0 }, { ...RECEIPT, currencyBefore: null }, { ...RECEIPT, currencyItemId: '60000' },
    { ...RECEIPT, redeem: undefined }, { ...RECEIPT, redeem: { ...RECEIPT.redeem, amount: 0 } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, sourceAmountBefore: 0 } }, { ...RECEIPT, redeem: { ...RECEIPT.redeem, source: 'cart' } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, itemIdentity: undefined } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, itemIdentity: { ...RECEIPT.redeem.itemIdentity, itemId: 4026 } } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, itemIdentity: { ...RECEIPT.redeem.itemIdentity, cards: [0, 0, 0] } } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, itemIdentity: { ...RECEIPT.redeem.itemIdentity, uniqueId: "0' OR 1" } } },
    { ...RECEIPT, redeem: { ...RECEIPT.redeem, itemIdentity: { ...RECEIPT.redeem.itemIdentity, refine: null } } }];
  for (const v of bad) assert.equal(redeemExpectation(typeof v === 'object' && v !== null ? JSON.stringify(v) : v), null, String(JSON.stringify(v)));
  assert.notEqual(redeemExpectation(RECEIPT), null, '物件也收');
  assert.equal(redeemExpectation({ ...RECEIPT, redeem: { ...RECEIPT.redeem, sourceAmountBefore: 3, amount: 2 } }).sourceAfter, 1);
});

test('requestRecovery：既有 API、固定 requestId（重跑＝REPLAY）、expectedRevision；沒 token 不呼叫', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, init }); return { status: 202, json: async () => ({ state: 'QUEUED' }) }; };
  assert.deepEqual(await requestRecovery(ROW, { env: {}, fetchImpl }), { ok: false, code: 'local_admin_token_required' });
  assert.equal(seen.length, 0);
  const r = await requestRecovery(ROW, { env: { RO_LOCAL_ADMIN_TOKEN: 't' }, fetchImpl });
  assert.equal(r.ok, true); assert.equal(r.code, 'QUEUED');
  assert.equal(seen[0].url, 'http://127.0.0.1:8788/api/admin/characters/150075/quarantine-recovery');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['x-ro-local-admin-token'], 't');
  const body = JSON.parse(seen[0].init.body);
  assert.deepEqual(body, { requestId: recoveryRequestId(8834), expectedRevision: 3689 });
  assert.match(body.requestId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.equal(recoveryRequestId(8834), recoveryRequestId(8834));
  assert.notEqual(recoveryRequestId(8834), recoveryRequestId(8835));
  const bad = await requestRecovery(ROW, { env: { RO_LOCAL_ADMIN_TOKEN: 't', RO_DASHBOARD_PORT: '9000' },
    fetchImpl: async (url) => { seen.push({ url }); return { status: 409, json: async () => ({ error: 'stale_revision' }) }; } });
  assert.deepEqual([bad.ok, bad.code, seen.at(-1).url.startsWith('http://127.0.0.1:9000/')], [false, 'stale_revision', true]);
  const down = await requestRecovery(ROW, { env: { RO_LOCAL_ADMIN_TOKEN: 't' }, fetchImpl: async () => { throw new TypeError('x'); } });
  assert.equal(down.ok, false);
});

test('sendTelegram：照 vote-site 寫法，沒設不發、失敗回 false', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, init }); return { json: async () => ({ ok: true }) }; };
  assert.equal(await sendTelegram('x', { env: { TELEGRAM_BOT_TOKEN: 'b' }, fetchImpl }), false);
  assert.equal(await sendTelegram('x', { env: { TELEGRAM_CHAT_ID: 'c' }, fetchImpl }), false);
  assert.equal(seen.length, 0);
  assert.equal(await sendTelegram('hi', { env: { TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: 'c' }, fetchImpl }), true);
  assert.equal(seen[0].url, 'https://api.telegram.org/botb/sendMessage');
  assert.deepEqual(JSON.parse(seen[0].init.body), { chat_id: 'c', text: 'hi', disable_web_page_preview: true });
  assert.equal(await sendTelegram('hi', { env: { TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: 'c' }, fetchImpl: async () => ({ json: async () => ({ ok: false }) }) }), false);
  assert.equal(await sendTelegram('hi', { env: { TELEGRAM_BOT_TOKEN: 'b', TELEGRAM_CHAT_ID: 'c' }, fetchImpl: async () => { throw new Error('x'); } }), false);
});

test('隔離清單 SQL：state 與 live 兩邊的兩個欄位都算；確認事件要在隔離之後', () => {
  // G8L-211 PK-N5 (#12, D31): the persistent state row is the source (Native mark_quarantined); the live export is no longer joined.
  assert.match(QUARANTINE_SQL, /'QUARANTINED' IN \(s\.ownership_state, s\.runtime_state\)/);
  assert.equal(/persistent_agent_live_/.test(QUARANTINE_SQL), false);
  assert.match(QUARANTINE_SQL, /event_type='COMMAND_UNKNOWN_ACKNOWLEDGED' AND e\.error_code='GACHA_RESULT_UNKNOWN'\s+AND e\.event_id>COALESCE\(q\.event_id,0\)/);
  assert.equal(/\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP)\b/i.test(QUARANTINE_SQL + ledgerSql(redeemExpectation(RECEIPT)).sql), false, '只讀');
});

test('parseCli：連線四項與 --state 必填，--no-recover 關恢復', () => {
  assert.throws(() => parseCli([]), /ARGS_REQUIRED/);
  assert.throws(() => parseCli(['--host=h', '--port=3307', '--database=d', '--user=u']), /ARGS_REQUIRED/, '--state 必填');
  assert.throws(() => parseCli(['--host=h', '--port=0', '--database=d', '--user=u', '--state=s']), /ARGS_REQUIRED/);
  assert.deepEqual(parseCli(['--host=h', '--port=3307', '--database=d', '--user=u', '--state=s']),
    { host: 'h', port: 3307, database: 'd', user: 'u', statePath: 's', recover: true });
  assert.equal(parseCli(['--host=h', '--port=3307', '--database=d', '--user=u', '--state=s', '--no-recover']).recover, false);
});

test('decide 直接呼叫：帳面一致回 recover', async () => {
  assert.equal((await decide(ROW, async () => [CONSISTENT])).kind, 'recover');
  assert.equal((await decide(ROW, async () => [])).kind, 'alert');
});
