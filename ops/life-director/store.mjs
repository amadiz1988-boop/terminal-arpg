// Life Director V1: SQL builders for the MariaDB adapter. Pure string
// builders so they can be tested without a database. Every PA command written
// here carries issuer LIFE_DIRECTOR and the authority epoch; the Native fence
// (ghost-island-rathena ed51cb1) rejects anything else.

import { createHash } from 'node:crypto';

export function escapeSql(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\u0000/g, '');
}

function uint(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`${name} must be a non-negative integer`);
  return n;
}

export function stateInsertSql(state) {
  return `INSERT IGNORE INTO life_director_state (char_id,account_id,state_json,revision,updated_at) VALUES (` +
    `${uint(state.charId, 'charId')},${uint(state.accountId, 'accountId')},'${escapeSql(JSON.stringify(state))}',1,CURRENT_TIMESTAMP(3));`;
}

// CAS: succeeds only when nobody else advanced the revision.
export function stateCasUpdateSql(state, expectedRevision) {
  return `UPDATE life_director_state SET state_json='${escapeSql(JSON.stringify(state))}',revision=revision+1,` +
    `updated_at=CURRENT_TIMESTAMP(3) WHERE char_id=${uint(state.charId, 'charId')} AND revision=${uint(expectedRevision, 'expectedRevision')};`;
}

export function decisionInsertSql(entry) {
  const reasons = escapeSql((entry.reasons ?? []).join(',').slice(0, 512));
  const opt = (value) => (value == null ? 'NULL' : `'${escapeSql(value)}'`);
  return `INSERT INTO life_director_decision (char_id,authority_epoch,outcome,goal,reason_codes,command_id,command_action,reply_source,created_at) VALUES (` +
    `${uint(entry.charId, 'charId')},${uint(entry.authorityEpoch, 'authorityEpoch')},'${escapeSql(entry.outcome)}',${opt(entry.goal)},` +
    `'${reasons}',${opt(entry.commandId)},${opt(entry.commandAction)},${opt(entry.replySource)},CURRENT_TIMESTAMP(3));`;
}

// persistent_agent_command.command_id is CHAR(36): a canonical UUID only.
export const COMMAND_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Plain INSERT (no IGNORE): a truncated or invalid row must fail loudly.
export function commandInsertSql({ commandId, charId, action, payload, expectedRevision, authorityEpoch }) {
  if (!/^[a-z_]{3,48}$/.test(action)) throw new TypeError('action');
  if (!COMMAND_ID_PATTERN.test(String(commandId))) throw new TypeError('commandId');
  const body = JSON.stringify(payload ?? {});
  const hash = createHash('sha256').update(`${action}\0${charId}\0${expectedRevision}\0${body}`).digest('hex');
  return `INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at,issuer,authority_epoch) VALUES (` +
    `'${escapeSql(commandId)}',${uint(charId, 'charId')},'${action}','${escapeSql(body)}','${hash}',${uint(expectedRevision, 'expectedRevision')},` +
    `'QUEUED',CURRENT_TIMESTAMP(3),'LIFE_DIRECTOR',${uint(authorityEpoch, 'authorityEpoch')});`;
}

export function inboxReadSql(charId, accountId, afterId, limit = 20) {
  return `SELECT inbox_id,kind,sender_char_id,HEX(sender_name),HEX(message),UNIX_TIMESTAMP(created_at)*1000 FROM persistent_agent_inbox ` +
    `WHERE char_id=${uint(charId, 'charId')} AND account_id=${uint(accountId, 'accountId')} AND inbox_id>${uint(afterId, 'afterId')} ` +
    `ORDER BY inbox_id LIMIT ${Math.min(uint(limit, 'limit'), 50)};`;
}

// One diary per resident per game day (idempotent). The text is narrative;
// facts_json keeps the numbered facts it was checked against, so every diary
// stays traceable to Event Ledger facts. plan_json is intent, never fact.
export function diaryInsertSql({ charId, day, diary, facts, plan }) {
  if (!['LLM', 'FACTUAL'].includes(diary?.source)) throw new TypeError('diary.source');
  return `INSERT IGNORE INTO life_director_diary (char_id,game_day,diary_text,diary_source,cited_fact_ids,facts_json,plan_json,created_at) VALUES (` +
    `${uint(charId, 'charId')},${uint(day, 'day')},'${escapeSql(String(diary.text).slice(0, 400))}','${diary.source}',` +
    `'${escapeSql((diary.factIds ?? []).join(',').slice(0, 255))}','${escapeSql(JSON.stringify(facts ?? []))}',` +
    `'${escapeSql(JSON.stringify(plan ?? null))}',CURRENT_TIMESTAMP(3));`;
}

// Intent panel lines (G8L-85). Player Web reads text only; source_reason stays
// for debugging and is never returned to Player Web.
export const THOUGHT_KINDS = new Set(['PLAN', 'THOUGHT', 'MOOD']);
export const THOUGHT_KEEP = 200;

export function thoughtInsertSql(charId, lines) {
  const id = uint(charId, 'charId');
  const values = lines.map((l) => {
    if (!THOUGHT_KINDS.has(l.kind)) throw new TypeError('thought.kind');
    return `(${id},CURRENT_TIMESTAMP(3),'${l.kind}','${escapeSql(String(l.text).slice(0, 160))}','${escapeSql(String(l.sourceReason ?? '').slice(0, 64))}')`;
  });
  return `INSERT INTO life_director_thought (char_id,occurred_at,kind,text,source_reason) VALUES ${values.join(',')};`;
}

export function thoughtPruneSql(charId, keep = THOUGHT_KEEP) {
  const id = uint(charId, 'charId');
  return `DELETE FROM life_director_thought WHERE char_id=${id} AND thought_id < (SELECT m FROM (SELECT MIN(thought_id) AS m FROM ` +
    `(SELECT thought_id FROM life_director_thought WHERE char_id=${id} ORDER BY thought_id DESC LIMIT ${uint(keep, 'keep')}) k) x);`;
}
