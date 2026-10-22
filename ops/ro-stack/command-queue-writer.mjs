// The only production constructor/executor of persistent_agent_command INSERTs.
// Preserve the incumbent SQL shape, transaction and ROW_COUNT contract; add no query.
import { assertCommandGrant } from './command-gate.mjs';

export function enqueueCommand(grant, row, { sql, escapeSql = String, parameterized = false, escapePayload = true, rowCount = true, resultSeq = false } = {}) {
  assertCommandGrant(grant, row.action);
  const { commandId, charId, action, payload, payloadHash, expectedRevision } = row;
  if (row.abandon || action === 'abandon') {
    if (row.abandon !== true || action !== 'abandon' || parameterized || row.recovery) throw Error('invalid_abandon_write');
    return sql(`INSERT IGNORE INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,reason_code,requested_at,confirmed_at) VALUES ('${escapeSql(commandId)}',${charId},'abandon','{}','${payloadHash}',0,'ABANDONED','COMMAND_NOT_DELIVERED',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3)); SELECT ROW_COUNT();`);
  }
  if (parameterized) assertCommandGrant(grant, 'auction_mail_prune', 'auction.prune');
  if (row.recovery) assertCommandGrant(grant, 'recover_quarantined_to_idle', 'admin.rescue');
  if (parameterized) return sql("INSERT INTO persistent_agent_command(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES (?,?,'auction_mail_prune',?,?,0,'QUEUED',CURRENT_TIMESTAMP(3))",
    [commandId, charId, payload, payloadHash]);
  if (row.recovery) {
    const { sessionId, accountId } = row.recovery;
    return sql(`INSERT IGNORE INTO persistent_agent_command
        (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at)
        SELECT '${commandId}',s.char_id,'${action}','${payload}',
        '${payloadHash}',s.revision,'QUEUED',CURRENT_TIMESTAMP(3)
        FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id
        JOIN web_admin_sessions a ON a.session_id='${sessionId}'
        WHERE s.char_id=${charId} AND s.account_id=${accountId}
          AND s.revision=${expectedRevision} AND s.agent_enabled=1
          AND s.control_owner='SERVER_AGENT' AND s.ownership_state='QUARANTINED'
          AND s.runtime_state='QUARANTINED' AND c.online=0
          AND a.revoked_at IS NULL AND a.expires_at>UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000
          AND a.actor_admin_id<>''
          AND NOT EXISTS (SELECT 1 FROM persistent_agent_command p
            WHERE p.char_id=s.char_id AND p.action='recover_quarantined_to_idle'
              AND p.command_status IN ('QUEUED','ACCEPTED'));
        SELECT ROW_COUNT();`);
  }
  return sql(`INSERT IGNORE INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ('${escapeSql(commandId)}',${charId},'${action}','${escapePayload ? escapeSql(payload) : payload}','${payloadHash}',${expectedRevision},'QUEUED',CURRENT_TIMESTAMP(3));${rowCount ? (resultSeq ? ' SELECT ROW_COUNT(), LAST_INSERT_ID();' : ' SELECT ROW_COUNT();') : ''}`);
}
