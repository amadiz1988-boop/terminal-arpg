// G8L-211 P-ASYNC-Q test double of the one-call command accept (dashboard.mjs buildAgentCommandAcceptSql):
// INSERT IGNORE ... VALUES (...); SELECT ROW_COUNT(); -> a scalar 0/1. A duplicate id is a SECOND call
// (getOwnershipCommand with includePayloadHash), answered by ownershipRowOutput.
import { createHash } from 'node:crypto';

const ACCEPT = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES (\([\s\S]+\));\s*SELECT ROW_COUNT\(\);\s*$/;
const VALUES = /^\('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\)$/;
const unquote = (text) => text.replaceAll("''", "'").replaceAll('\\\\', '\\');

export const payloadHash = (action, charId, revision, payload) =>
  createHash('sha256').update(`${action}\0${charId}\0${revision}\0${payload}`).digest('hex');
export const isAccept = (statement) => ACCEPT.test(statement);

// -> { row, viewId } ; row is always present (revision is a literal in the statement now).
export function parseAccept(statement) {
  const m = ACCEPT.exec(statement);
  if (!m) throw new Error('NOT_A_COMMAND_ACCEPT ' + statement.slice(0, 120));
  const v = VALUES.exec(m[1]);
  if (!v) throw new Error('BAD_VALUES ' + m[1].slice(0, 120));
  return { viewId: v[1], row: { commandId: v[1], charId: Number(v[2]), action: v[3], payload: unquote(v[4]),
    hash: v[5], expectedRevision: Number(v[6]) } };
}

// The accept call's whole output: ROW_COUNT scalar only.
export const acceptOutput = (inserted) => (inserted ? '1' : '0');

// getOwnershipCommand's single authorized SELECT: original 9 columns + payload_hash + HEX(result_json).
export function ownershipRowOutput(stored) {
  if (!stored) return '';
  return [stored.commandId, stored.charId, stored.action, stored.expectedRevision, stored.status ?? 'QUEUED',
    stored.reasonCode ?? stored.reason ?? '', stored.resultingRevision ?? '', stored.acceptedAt ?? '', stored.confirmedAt ?? '',
    stored.hash, ''].join('\t');
}

// stateSseBroker double: a healthy relay whose memory mirror answers f.rev (epoch required by the product).
// revisionOf(charId) -> number | null/undefined (no mirror). Pass overrides to add broker members.
export function mirrorBroker(revisionOf, extra = {}) {
  const mirror = (charId) => { const rev = revisionOf(Number(charId)); return rev === null || rev === undefined ? null : { epoch: 1, f: { rev } }; };
  return { expectWake() {}, clearWake() {}, ...extra, relay: { healthy: true, position: mirror }, live: { mirror } };
}
// getOwnershipCommand's optional fourth argument: {includePayloadHash:true} -> {command,payloadHash}.
export const withPayloadHash = (command, hash, options) => (options?.includePayloadHash ? { command, payloadHash: hash } : command);
