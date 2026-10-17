import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createTestFixtureCommandTransport, fixtureTransportEnabled, protectedFixtureIdentity,
  canonicalGmForbidden } from '../test-fixture-command.mjs';

const readCanonicalRegistry = async () => JSON.parse(await readFile(
  new URL('../../../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));

// Shares the admitted Admin grant and Native command ledger. No character or
// ownership SQL is written here; Native disables residency before logging out.
// The canonical registry is read per request (rare tool route, no SQL) so the same identity gate
// as the GM route applies: 150105 is refused before any SQL, and an empty or unreadable
// registry refuses every character (fail closed).
export function createTestCharacterLifecycleRoute({ sql, escapeSql, resolveContext,
  originAllowed, requestBody, json, issueGrant, wake, loadRegistry = readCanonicalRegistry }) {
  const transportFor = registry => createTestFixtureCommandTransport({ sql, escapeSql, registry, wake,
    nativeGrant: n => issueGrant({ sessionId: n.adminSessionId,
      actorAdminId: n.adminActorId, authMethod: n.adminAuthMethod }),
    audit: async e => {
      await sql(`INSERT INTO persistent_agent_rollout_event
        (account_id,char_id,event_type,error_code,command_id,created_at)
        VALUES (${e.accountId},${e.charId},'${escapeSql(e.eventType)}',
        '${escapeSql(e.errorCode)}','${escapeSql(e.commandId)}',CURRENT_TIMESTAMP(3));`);
    } });
  return async (url, request, response) => {
    const match = url.pathname.match(/^\/api\/admin\/test-fixture\/characters\/(\d{1,10})\/(unload|reload|commands\/([0-9a-f-]{36}))$/i);
    if (!match) return false;
    const context = resolveContext(request);
    if (!context?.actorAdminId || context.context !== 'ADMIN_TRANSPORT' || !originAllowed(request)) {
      json(response, 403, { error: 'admin_auth_required' }); return true;
    }
    if (!fixtureTransportEnabled('GENERIC')) {
      json(response, 503, { error: 'fixture_transport_disabled' }); return true;
    }
    if (request.method !== (match[3] ? 'GET' : 'POST')) {
      json(response, 405, { error: 'method_not_allowed' }); return true;
    }
    try {
      const charId = Number(match[1]);
      if (protectedFixtureIdentity({ charId })) {
        json(response, 403, { error: 'protected_identity' }); return true;
      }
      const registry = await loadRegistry();
      const transport = transportFor(registry);
      const row = await sql(`SELECT c.account_id,COALESCE(f.is_test,0) FROM \`char\` c
        LEFT JOIN web_account_flags f ON f.account_id=c.account_id WHERE c.char_id=${charId} LIMIT 1;`);
      const [accountId, isTest] = String(row ?? '').split('\t').map(Number);
      if (isTest !== 1) { json(response, 403, { error: 'fixture_identity_rejected' }); return true; }
      if (canonicalGmForbidden(registry, { accountId, charId })) {
        json(response, 403, { error: 'protected_identity' }); return true;
      }
      const role = `TEST_ACCOUNT_${accountId}_${charId}`;
      let result;
      if (match[3]) result = await transport.result(match[3], role, context);
      else {
        const body = await requestBody(request, 8192);
        if (!body || Array.isArray(body) || Object.keys(body).some(key => key !== 'requestId')) {
          json(response, 422, { error: 'invalid_fixture_command_request' }); return true;
        }
        result = await transport.submit({ accountId, characterId: charId,
          command: `fixture_${match[2]}`, requestId: body.requestId ?? randomUUID() },
          { ...context, sessionId: randomUUID() });
      }
      json(response, result.status, result.body);
    } catch { json(response, 503, { error: 'fixture_command_unavailable' }); }
    return true;
  };
}
