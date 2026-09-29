// G8L-89 teleport test fixture transport. Admin transport admission only;
// Native rechecks identity, is_test, group and the admin session per command.
import { createHash, randomUUID } from 'node:crypto';
const sessionIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const TELEPORT_FIXTURE_USERNAME = 'jobtest_ci824_teleport';
export const TELEPORT_FIXTURE_CHARACTER = 'CI824_TELEPORT_TEST';
export const TELEPORT_FIXTURE_PROFILES = Object.freeze({
  TELEPORT_BASE_LEVEL_V1: { min: 1, max: 99 },
  TELEPORT_ZENY_V1: { min: 0, max: 10000000 },
  TELEPORT_COOLDOWN_RESET_V1: null,
  TELEPORT_WINGS_V1: null,
  TELEPORT_SAVE_POINT_V1: null,
});

export function normalizeTeleportFixtureRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['profile', 'targetValue', 'requestId'].includes(key)) ||
      !Object.hasOwn(TELEPORT_FIXTURE_PROFILES, body.profile))
    return { ok: false, status: 422, error: 'invalid_teleport_fixture_profile' };
  const bounds = TELEPORT_FIXTURE_PROFILES[body.profile];
  if (bounds ? !Number.isSafeInteger(body.targetValue) || body.targetValue < bounds.min ||
      body.targetValue > bounds.max : body.targetValue !== undefined)
    return { ok: false, status: 422, error: 'invalid_teleport_fixture_value' };
  const requestId = String(body.requestId ?? randomUUID()).toLowerCase();
  if (!commandIdPattern.test(requestId))
    return { ok: false, status: 422, error: 'invalid_request_id' };
  return { ok: true, profile: body.profile, targetValue: bounds ? body.targetValue : null, requestId };
}

export function createTeleportTestFixtureTransport({ sql, escapeSql, audit, nativeGrant, parseReceipt }) {
  const action = 'prepare_teleport_test_fixture';
  const localAdmin = (context) => context?.context === 'ADMIN_TRANSPORT' &&
    context.authMethod === 'LOCAL_ADMIN_TOKEN' && !!context.actorAdminId;

  async function identity() {
    const output = await sql(`SELECT c.char_id,c.account_id,l.group_id,COALESCE(f.is_test,0),
      COALESCE(s.revision,-1) FROM \`char\` c JOIN login l ON l.account_id=c.account_id
      LEFT JOIN web_account_flags f ON f.account_id=c.account_id
      LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id AND s.account_id=c.account_id
      WHERE l.userid='${escapeSql(TELEPORT_FIXTURE_USERNAME)}'
      AND c.name='${escapeSql(TELEPORT_FIXTURE_CHARACTER)}' LIMIT 2;`);
    const rows = String(output ?? '').split('\n').filter(Boolean);
    if (rows.length !== 1) return null;
    const [charId, accountId, groupId, testFlag, revision] = rows[0].split('\t').map(Number);
    return Number.isSafeInteger(charId) && charId > 0 && Number.isSafeInteger(accountId) &&
      groupId === 0 && testFlag === 1 && Number.isSafeInteger(revision) && revision >= 0
      ? { charId, accountId, revision } : null;
  }

  async function submit(body, context) {
    if (!localAdmin(context) || !sessionIdPattern.test(String(context.sessionId ?? '')))
      return { status: 403, body: { state: 'DENIED', error: 'local_admin_required' } };
    const request = normalizeTeleportFixtureRequest(body);
    if (!request.ok) return { status: request.status, body: { state: 'DENIED', error: request.error } };
    const target = await identity();
    if (!target)
      return { status: 403, body: { requestId: request.requestId, state: 'DENIED', error: 'fixture_identity_rejected' } };
    const payload = JSON.stringify({ adminSessionId: context.sessionId, targetCharId: target.charId,
      profile: request.profile, ...(request.targetValue === null ? {} : { targetValue: request.targetValue }) });
    const payloadHash = createHash('sha256')
      .update(`${action}\0${target.charId}\0${target.revision}\0${payload}`).digest('hex');
    await audit({ accountId: target.accountId, charId: target.charId,
      eventType: 'TELEPORT_FIXTURE_REQUEST', errorCode: 'admission_checked', commandId: request.requestId });
    await nativeGrant({ adminSessionId: context.sessionId, adminActorId: context.actorAdminId,
      adminAuthMethod: context.authMethod, createdFrom: request.profile });
    await sql(`INSERT IGNORE INTO persistent_agent_command
      (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at)
      VALUES ('${escapeSql(request.requestId)}',${target.charId},'${action}',
      '${escapeSql(payload)}','${payloadHash}',${target.revision},'QUEUED',CURRENT_TIMESTAMP(3));`);
    const stored = await sql(`SELECT payload_hash FROM persistent_agent_command
      WHERE command_id='${escapeSql(request.requestId)}' AND char_id=${target.charId} LIMIT 1;`);
    if (stored !== payloadHash)
      return { status: 409, body: { requestId: request.requestId, state: 'FAILED', error: 'idempotency_conflict' } };
    return { status: 202, body: { requestId: request.requestId, targetCharId: target.charId,
      targetAccountId: target.accountId, profile: request.profile, targetValue: request.targetValue, state: 'QUEUED' } };
  }

  async function result(requestId, context) {
    if (!localAdmin(context)) return { status: 403, body: { error: 'local_admin_required' } };
    if (!commandIdPattern.test(String(requestId ?? '')))
      return { status: 422, body: { error: 'invalid_request_id' } };
    const target = await identity();
    if (!target) return { status: 403, body: { error: 'fixture_identity_rejected' } };
    const output = await sql(`SELECT c.command_status,COALESCE(c.reason_code,''),HEX(COALESCE(c.result_json,'')),
      COALESCE(c.resulting_revision,'') FROM persistent_agent_command c
      WHERE c.command_id='${escapeSql(requestId)}' AND c.char_id=${target.charId} AND c.action='${action}' LIMIT 1;`);
    if (!output) return { status: 404, body: { error: 'command_not_found' } };
    const [status, reasonCode, hex, resultingRevision] = output.split('\t');
    let receipt = null;
    try { receipt = hex ? parseReceipt(JSON.parse(Buffer.from(hex, 'hex').toString('utf8'))) : null; }
    catch { receipt = null; }
    const eventOutput = await sql(`SELECT COALESCE(error_code,'') FROM persistent_agent_rollout_event
      WHERE command_id='${escapeSql(requestId)}' AND event_type='TELEPORT_TEST_FIXTURE'
      ORDER BY event_id DESC LIMIT 1;`);
    const nativeEvent = String(eventOutput ?? '');
    const confirmed = status === 'CONFIRMED' && receipt?.status === 'CONFIRMED' && nativeEvent === 'READY';
    return { status: 200, body: { requestId, targetCharId: target.charId,
      state: confirmed ? 'CONFIRMED' : status === 'REJECTED' ? 'REJECTED' : status === 'CONFIRMED' ? 'FAILED' : 'QUEUED',
      reason: reasonCode || null, nativeEvent: nativeEvent || null,
      resultingRevision: resultingRevision ? Number(resultingRevision) : null, receipt } };
  }

  return { submit, result, identity };
}
