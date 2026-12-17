#!/usr/bin/env node
// G8L-211 12/08：隔離角色沒人知道（150075 因 GACHA_RESULT_UNKNOWN 停 33 天）。每日一次（排程）掃描：
//   1. 每個被隔離（persistent_agent_state／live 的 ownership_state 或 runtime_state = QUARANTINED）的角色，
//      Telegram 發一則（角色名、原因、隔離時間）；同一次隔離＋同一個處理結果只發一次（--state 記錄）。
//   2. GACHA_RESULT_UNKNOWN 的兌換（GACHA_REDEEM）已被 COMMAND_UNKNOWN_ACKNOWLEDGED，且帳面一致
//      （來源道具已扣 request.amount、扭蛋幣已加 currencyDelta）→ 排進既有管理員隔離解除 API；不一致只告警。
// 原廠對照：rAthena 存檔不確定只 ShowError 到主控台（src/map/chrif.cpp chrif_save），以 DB 為準，
//   玩家重新登入時 chrif_authok→pc_authok 重讀；本專案是 SERVER_AGENT 代管、沒人看主控台也沒人重新登入，
//   所以改成推到既有 Telegram 通道，恢復走既有 /quarantine-recovery（＝從 DB 重載，對應原廠重新登入）。
// 用法（唯讀 DB；密碼只從環境變數 RO_DB_PASSWORD；Telegram 照 vote-site lib/auth.js：TELEGRAM_BOT_TOKEN／
//   TELEGRAM_CHAT_ID 沒設就不發；恢復照 admin-character-lifecycle-cli.mjs：RO_LOCAL_ADMIN_TOKEN、RO_DASHBOARD_PORT）：
//   node ops/ro-stack/quarantine-watch.mjs --host=H --port=P --database=D --user=U --state=<json 檔> [--no-recover]
import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecoveryCharId } from './dashboard/admin-quarantine-recovery.mjs';

// SAFETY.md：150069 只讀，不自動恢復（照樣告警）。
export const NEVER_AUTO_RECOVER = new Set([150069]);
const STATE_LIMIT = 500;

// G8L-211 PK-N5 (#12): Native writes QUARANTINED to persistent_agent_state (lifecycle.cpp quarantine ->
// persistent_agent_state_mark_quarantined) with its rollout event, so the state row alone finds it; the live export is not read.
export const QUARANTINE_SQL = `SELECT s.char_id, c.name, s.account_id, s.revision, COALESCE(f.is_test,0) is_test,
  q.event_id q_event_id, q.created_at q_at, COALESCE(q.error_code, s.last_error_code) reason,
  a.event_id ack_event_id, p.action ack_action, p.result_json ack_result
FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id
LEFT JOIN web_account_flags f ON f.account_id=s.account_id
LEFT JOIN persistent_agent_rollout_event q ON q.event_id=(SELECT MAX(e.event_id) FROM persistent_agent_rollout_event e
  WHERE e.char_id=s.char_id AND e.event_type='QUARANTINED')
LEFT JOIN persistent_agent_rollout_event a ON a.event_id=(SELECT MAX(e.event_id) FROM persistent_agent_rollout_event e
  WHERE e.char_id=s.char_id AND e.event_type='COMMAND_UNKNOWN_ACKNOWLEDGED' AND e.error_code='GACHA_RESULT_UNKNOWN'
  AND e.event_id>COALESCE(q.event_id,0))
LEFT JOIN persistent_agent_command p ON p.command_id=a.command_id AND p.char_id=s.char_id
WHERE 'QUARANTINED' IN (s.ownership_state, s.runtime_state)
ORDER BY s.char_id`;

const int = (v) => Number.isSafeInteger(v);

// 兌換收據（Native gacha_redeem_uncertain 寫的 UNCERTAIN receipt）→ 要查的帳面與期望值；不是可判的兌換就回 null。
export function redeemExpectation(receiptJson) {
  let r;
  try { r = typeof receiptJson === 'string' ? JSON.parse(receiptJson) : receiptJson; } catch { return null; }
  const d = r?.redeem, id = d?.itemIdentity;
  if (r?.operation !== 'GACHA_REDEEM' || r.outcome !== 'UNCERTAIN' || r.reason !== 'GACHA_RESULT_UNKNOWN') return null;
  if (!['storage', 'inventory'].includes(d?.source) || !id || id.itemId !== d.itemId || !Array.isArray(id.cards) || id.cards.length !== 4) return null;
  const nums = [r.accountId, r.charId, r.currencyItemId, r.currencyBefore, r.currencyDelta, d.itemId, d.amount, d.sourceAmountBefore,
    id.refine, id.bound, ...id.cards];
  if (!nums.every(int) || d.amount <= 0 || r.currencyDelta <= 0 || d.sourceAmountBefore < d.amount || !/^\d+$/.test(String(id.uniqueId))) return null;
  return {
    accountId: r.accountId, charId: r.charId, source: d.source,
    item: { nameid: d.itemId, refine: id.refine, bound: id.bound, cards: id.cards, uniqueId: String(id.uniqueId) },
    currencyItemId: r.currencyItemId,
    sourceAfter: d.sourceAmountBefore - d.amount,
    currencyAfter: r.currencyBefore + r.currencyDelta,
  };
}

export function ledgerSql(exp) {
  const [table, owner] = exp.source === 'storage' ? ['storage', 'account_id'] : ['inventory', 'char_id'];
  return {
    sql: `SELECT (SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=? AND nameid=?) currency,
  (SELECT COALESCE(SUM(amount),0) FROM ${table} WHERE ${owner}=? AND nameid=? AND refine=? AND bound=?
    AND card0=? AND card1=? AND card2=? AND card3=? AND unique_id=?) source`,
    params: [exp.charId, exp.currencyItemId, exp.source === 'storage' ? exp.accountId : exp.charId,
      exp.item.nameid, exp.item.refine, exp.item.bound, ...exp.item.cards, exp.item.uniqueId],
  };
}

// 決定一個隔離角色怎麼處理：recover（排進恢復 API）或只告警（附原因）。
export async function decide(row, query) {
  if (row.reason !== 'GACHA_RESULT_UNKNOWN') return { kind: 'alert', note: '未自動處理，需管理員確認' };
  if (!row.ack_event_id) return { kind: 'alert', note: '結果不明尚未確認（沒有 COMMAND_UNKNOWN_ACKNOWLEDGED），先不處理' };
  const exp = row.ack_action === 'service_gacha_redeem' ? redeemExpectation(row.ack_result) : null;
  if (!exp || exp.charId !== Number(row.char_id) || exp.accountId !== Number(row.account_id))
    return { kind: 'alert', note: '不是可核對的扭蛋幣兌換，需管理員確認' };
  const { sql, params } = ledgerSql(exp);
  const [ledger] = await query(sql, params);
  const currency = Number(ledger?.currency), source = Number(ledger?.source);
  if (currency !== exp.currencyAfter || source !== exp.sourceAfter)
    return { kind: 'alert', note: `帳面不一致（扭蛋幣 ${currency}／應為 ${exp.currencyAfter}；道具 ${exp.item.nameid} 剩 ${source}／應為 ${exp.sourceAfter}），需管理員確認` };
  if (NEVER_AUTO_RECOVER.has(Number(row.char_id))) return { kind: 'alert', note: '帳面一致，但此角色只讀不自動恢復' };
  return { kind: 'recover', note: '帳面一致（道具已扣、幣已加）' };
}

// 同一個確認事件永遠用同一個 requestId：既有 API 對同 requestId 回 REPLAY，不會重複排恢復。
export function recoveryRequestId(ackEventId) {
  const h = createHash('sha256').update(`g211-quarantine-watch:${ackEventId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function requestRecovery(row, { env = process.env, fetchImpl = fetch } = {}) {
  const token = String(env.RO_LOCAL_ADMIN_TOKEN ?? '');
  if (!token) return Promise.resolve({ ok: false, code: 'local_admin_token_required' });
  const port = Number(env.RO_DASHBOARD_PORT ?? 8788);
  const charId = parseRecoveryCharId(row.char_id), requestId = recoveryRequestId(row.ack_event_id);
  return fetchImpl(`http://127.0.0.1:${port}/api/admin/characters/${charId}/quarantine-recovery`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { accept: 'application/json', 'content-type': 'application/json',
      'x-ro-local-admin-token': token, 'x-ro-developer-request-id': requestId },
    body: JSON.stringify({ requestId, expectedRevision: Number(row.revision) }) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); return { ok: r.status < 300, code: j.state ?? j.commandStatus ?? j.error ?? `http_${r.status}`, requestId }; })
    .catch((e) => ({ ok: false, code: e?.name ?? 'fetch_failed', requestId }));
}

// 照 vote-site lib/auth.js notifyNewMember：沒設就不發；失敗不影響其他角色。
export function sendTelegram(text, { env = process.env, fetchImpl = fetch } = {}) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return Promise.resolve(false);
  return fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }) })
    .then((r) => r.json()).then((j) => j?.ok === true).catch(() => false);
}

export function alertText(row, decision, recovery) {
  const handling = decision.kind !== 'recover' ? decision.note
    : recovery?.ok ? `${decision.note}，已自動排入管理員隔離解除（${recovery.code}）`
      : `${decision.note}，但自動排入恢復失敗（${recovery?.code ?? '未知'}），需管理員處理`;
  return ['【角色被隔離】',
    `角色：${row.name}（${row.char_id}，${Number(row.is_test) ? '測試帳號' : '真人'}）`,
    `原因：${row.reason ?? '未知'}`,
    `隔離時間：${row.q_at ?? '未知'}`,
    `處理：${handling}`].join('\n');
}

// 一輪掃描。query(sql, params) → rows；send(text) → bool；recover(row) → {ok, code}。
export async function runQuarantineWatch({ query, send, recover, state = {} }) {
  const seen = Array.isArray(state.seen) ? state.seen : [];
  const out = [];
  for (const row of await query(QUARANTINE_SQL, [])) {
    let decision;
    try { decision = await decide(row, query); } catch { decision = { kind: 'alert', note: '帳面查詢失敗，需管理員確認' }; }
    let recovery = null;
    if (decision.kind === 'recover' && recover) recovery = await recover(row);
    else if (decision.kind === 'recover') decision = { kind: 'alert', note: `${decision.note}，本輪未啟用自動恢復` };
    const key = `${row.char_id}:${row.q_event_id ?? 'none'}:${decision.kind}:${recovery ? (recovery.ok ? 'ok' : recovery.code) : decision.note}`;
    const sent = seen.includes(key) ? 'skip' : (await send(alertText(row, decision, recovery))) ? 'sent' : 'send-failed';
    if (sent === 'sent') seen.push(key);
    out.push({ charId: Number(row.char_id), decision: decision.kind, recovery, alert: sent });
  }
  return { results: out, state: { seen: seen.slice(-STATE_LIMIT) } };
}

export function parseCli(argv) {
  const flags = new Map(argv.map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));
  for (const k of ['host', 'port', 'database', 'user', 'state']) if (typeof flags.get(k) !== 'string') throw new Error('ARGS_REQUIRED: --host --port --database --user --state');
  const port = Number(flags.get('port'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ARGS_REQUIRED: --port');
  return { host: flags.get('host'), port, database: flags.get('database'), user: flags.get('user'),
    statePath: flags.get('state'), recover: flags.get('no-recover') !== true };
}

async function main() {
  const o = parseCli(process.argv.slice(2));
  const password = process.env.RO_DB_PASSWORD;
  if (!password) throw new Error('NO_DB_PASSWORD: set RO_DB_PASSWORD');
  const state = await readFile(o.statePath, 'utf8').then(JSON.parse).catch(() => ({}));
  const { default: mysql } = await import('mysql2/promise');
  const db = await mysql.createConnection({ host: o.host, port: o.port, user: o.user, password, database: o.database, dateStrings: true });
  try {
    const report = await runQuarantineWatch({ query: async (sql, params) => (await db.query(sql, params))[0],
      send: (t) => sendTelegram(t), recover: o.recover ? (row) => requestRecovery(row) : null, state });
    await writeFile(`${o.statePath}.tmp`, JSON.stringify(report.state));
    await rename(`${o.statePath}.tmp`, o.statePath);
    console.log(JSON.stringify(report.results));
    if (report.results.some((r) => r.alert === 'send-failed')) process.exitCode = 1;
  } finally { await db.end(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(JSON.stringify({ error: e.message })); process.exitCode = 2; });
}
