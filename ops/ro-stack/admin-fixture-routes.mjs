// G8L-211 dashboard.mjs 第三輪 S1：管理端測試角色與客服代登的函式本體，逐字搬自 dashboard.mjs；外部相依從參數傳入。
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { clientAddress } from './dashboard-query-monitor.mjs';
import { runtimeDocUrl } from './gacha-media.mjs';
import { LOCAL_ADMIN_CLI, localAdminPlayerActor } from './local-admin-player-session.mjs';
import { buildAdminFixtureNavigationRoute, navigationCommandIsPending, parseAdminFixtureNavigationInput } from './persistent-agent/admin-fixture-navigation.mjs';
import { planWebRelocation } from './persistent-agent/map-route.mjs';
import { readPersistentAgentRollout, recordRolloutEvent } from './persistent-agent/rollout-gate.mjs';
import { SERVER_AGENT_OWNER } from './persistent-agent/web-canary.mjs';
import { readFile } from './static-file-content-cache.mjs';
import { SUPPORT_SESSION_CREATED_FROM, SUPPORT_SESSION_MODE, normalizeSupportActor, normalizeSupportSessionInput, supportContextView } from './support-session.mjs';
import { createM1AcceptanceFixtureTransport, createTestFixtureCommandTransport, fixtureTransportEnabled } from './test-fixture-command.mjs';
import { recordSupportSessionEvent, tokenHash } from './web-auth-session.mjs';

export function createAdminFixtureRoutes({
  HttpError, adminActorFromRequest, adminAgentOperationLocks, adminTestFixtureTransportContext, escapeSql, json,
  mapRoutingIndex, notifyPersistentAgentCommand, queueOwnershipCommand, readAdminAgentSnapshot,
  readAdminCharacterIdentity, readLatestNoviceCommand, requestBody, serverAgentWarpGraph, sql,
}) {
// PHASE_4B_ADMIN_FIXTURE_NAVIGATION_PRODUCER: the Admin surface may submit a
// bounded fixture movement intent for an already-authorized test character.
// The route is resolved here and delivered through the existing ownership
// command contract. No player session, projection write, Social dispatch or
// second navigation executor is introduced.
async function runAdminFixtureNavigation(charId, input) {
  const id = Number(charId);
  const identity = await readAdminCharacterIdentity(id);
  const parsed = parseAdminFixtureNavigationInput(input);
  if (!parsed.ok) throw new HttpError(422, parsed.reason);
  if (!mapRoutingIndex.maps?.[parsed.targetMap])
    throw new HttpError(409, 'target_map_unresolved');

  const rollout = await readPersistentAgentRollout(
    sql,
    identity.accountId,
    id,
  );
  if (!rollout.allowed) throw new HttpError(403, rollout.reason);

  const snapshot = await readAdminAgentSnapshot(id);
  const stateRow = snapshot.stateRow;
  const live = snapshot.live;
  if (
    !stateRow ||
    stateRow.controlOwner !== SERVER_AGENT_OWNER ||
    stateRow.ownershipState !== SERVER_AGENT_OWNER ||
    !stateRow.agentEnabled
  )
    throw new HttpError(409, 'agent_not_owner');
  if (!live?.resident || !live.fresh || !live.map)
    throw new HttpError(409, 'agent_position_unavailable');

  const latestNavigation = await readLatestNoviceCommand(id, 'start_navigation');
  if (navigationCommandIsPending(latestNavigation?.status))
    throw new HttpError(409, 'navigation_already_pending');

  const plan = live.map === parsed.targetMap
    ? { route: null, reason: 'already_at_destination' }
    : planWebRelocation(
      await serverAgentWarpGraph(),
      live.map,
      parsed.targetMap,
    );
  const route = buildAdminFixtureNavigationRoute({
    currentMap: live.map,
    targetMap: parsed.targetMap,
    targetX: parsed.targetX,
    targetY: parsed.targetY,
    resolvedRoute: plan.route,
  });
  if (!route) throw new HttpError(409, 'route_failed');

  const account = { accountId: identity.accountId, characterId: id };
  const command = await queueOwnershipCommand(
    account,
    id,
    { action: 'start_navigation', expectedRevision: Number(stateRow.revision) },
    { route },
  );
  await recordRolloutEvent(sql, {
    accountId: identity.accountId,
    charId: id,
    eventType: 'ADMIN_FIXTURE_NAVIGATION_QUEUED',
    commandId: command.commandId,
  }).catch(() => {});
  return {
    ok: true,
    charId: id,
    executor: SERVER_AGENT_OWNER,
    target: {
      map: parsed.targetMap,
      x: parsed.targetX,
      y: parsed.targetY,
    },
    command,
  };
}

async function handleAdminFixtureNavigationRequest(url, request, response) {
  const match = url.pathname.match(
    /^\/api\/admin\/characters\/(\d{1,10})\/agent\/fixture-navigation$/,
  );
  if (!match) return false;
  const requestedCharId = Number(match[1]);
  // Admin identity is enforced by the /api/admin entry gate (local token or Access JWT).
  if (request.method !== 'POST') {
    json(response, 405, { error: 'method_not_allowed' });
    return true;
  }
  if (adminAgentOperationLocks.has(requestedCharId)) {
    json(response, 409, {
      ok: false,
      charId: requestedCharId,
      action: 'fixture_navigation',
      phase: 'failed',
      error: 'operation_in_progress',
      blocker: 'operation_in_progress',
    });
    return true;
  }
  adminAgentOperationLocks.set(requestedCharId, 'fixture_navigation');
  try {
    const result = await runAdminFixtureNavigation(
      requestedCharId,
      await requestBody(request),
    );
    json(response, 202, result);
  } catch (error) {
    if (error?.databaseWriteNotStarted === true) throw error;
    const blocker =
      error instanceof HttpError ? error.message : 'fixture_navigation_failed';
    await recordRolloutEvent(sql, {
      accountId: 0,
      charId: requestedCharId,
      eventType: 'ADMIN_FIXTURE_NAVIGATION_REJECTED',
      errorCode: blocker,
    }).catch(() => {});
    console.error(
      `Admin fixture navigation failed char=${requestedCharId}:`,
      error,
    );
    json(response, error instanceof HttpError ? error.statusCode : 500, {
      ok: false,
      charId: requestedCharId,
      action: 'fixture_navigation',
      phase: 'failed',
      error: blocker,
      blocker,
    });
  } finally {
    adminAgentOperationLocks.delete(requestedCharId);
  }
  return true;
}

async function grantNativeTestFixtureCommand(normalized) {
  // One short-lived command grant satisfies Native's existing session check.
  // It is never a Browser credential or a Player Web session.
  await sql(`CREATE TABLE IF NOT EXISTS web_admin_sessions (
    session_hash CHAR(64) NOT NULL PRIMARY KEY,
    session_id CHAR(36) NOT NULL UNIQUE,
    actor_admin_id VARCHAR(128) NOT NULL,
    auth_method VARCHAR(48) NOT NULL,
    created_from VARCHAR(64) NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    revoked_at BIGINT UNSIGNED NULL,
    INDEX admin_session_actor_idx (actor_admin_id),
    INDEX admin_session_expiry_idx (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
  const createdAt = Date.now();
  const sessionHash = createHash('sha256').update(normalized.adminSessionId).digest('hex');
  const createdFrom = ['M1_FLY_SUPPLY_V1', 'M1_ECONOMY_SETUP_V1',
    'M1_ECONOMY_CLEANUP_V1', 'M1_TEST_PLAYER_HEALTH_V1', 'M1_REFINE_SETUP_V1',
    'M1_REFINE_CLEANUP_V1'].includes(normalized.createdFrom)
    ? normalized.createdFrom : 'TEST_FIXTURE_COMMAND';
  await sql(`INSERT INTO web_admin_sessions
    (session_hash,session_id,actor_admin_id,auth_method,created_from,created_at,expires_at,revoked_at)
    VALUES ('${sessionHash}','${escapeSql(normalized.adminSessionId)}',
    '${escapeSql(normalized.adminActorId)}','${escapeSql(normalized.adminAuthMethod)}',
    '${createdFrom}',${createdAt},${createdAt + 300000},NULL);`);
}

async function handleAdminTestFixtureCommand(url, request, response) {
  const isSubmit = url.pathname === '/api/admin/test-fixture/command';
  const resultMatch = url.pathname.match(/^\/api\/admin\/test-fixture\/command\/([0-9a-f-]{36})$/i);
  const isM1Submit = url.pathname === '/api/admin/test-fixture/m1-acceptance';
  const m1ResultMatch = url.pathname.match(/^\/api\/admin\/test-fixture\/m1-acceptance\/([0-9a-f-]{36})$/i);
  if (!isSubmit && !resultMatch && !isM1Submit && !m1ResultMatch) return false;
  const adminContext = adminTestFixtureTransportContext(request);
  if (!adminContext || ((isM1Submit || m1ResultMatch) && adminContext.authMethod !== 'LOCAL_ADMIN_TOKEN')) {
    json(response, 403, { error: 'admin_auth_required' });
    return true;
  }
  if (((isSubmit || isM1Submit) && request.method !== 'POST') ||
      ((resultMatch || m1ResultMatch) && request.method !== 'GET')) {
    json(response, 405, { error: 'method_not_allowed' });
    return true;
  }
  if (!fixtureTransportEnabled((isM1Submit || m1ResultMatch) ? 'M1_ACCEPTANCE' : 'GENERIC')) {
    json(response, 503, { error: 'fixture_transport_disabled' });
    return true;
  }
  try {
    const registry = JSON.parse(await readFile(
      runtimeDocUrl('testFixtures'), 'utf8'));
    const transport = (isM1Submit || m1ResultMatch
      ? createM1AcceptanceFixtureTransport : createTestFixtureCommandTransport)({
      sql, escapeSql, registry,
      audit: (event) => recordRolloutEvent(sql, event),
      nativeGrant: grantNativeTestFixtureCommand,
      wake: notifyPersistentAgentCommand,
    });
    const result = (isSubmit || isM1Submit)
      ? await transport.submit(await requestBody(request),
        { ...adminContext, sessionId: randomUUID() })
      : m1ResultMatch
        ? await transport.result(m1ResultMatch[1], adminContext)
        : await transport.result(resultMatch[1], url.searchParams.get('fixtureRole'), adminContext);
    json(response, result.status, result.body);
  } catch {
    console.error('Admin test fixture command unavailable.');
    json(response, 503, { error: 'fixture_command_unavailable' });
  }
  return true;
}

async function createSupportSession(request, body, createdFrom = SUPPORT_SESSION_CREATED_FROM) {
  const local = createdFrom === LOCAL_ADMIN_CLI;
  const actorAdminId = local
    ? localAdminPlayerActor(request, normalizeSupportActor(process.env.RO_LOCAL_ADMIN_ACTOR_ID),
      process.env.RO_LOCAL_ADMIN_TOKEN, clientAddress(request))
    : adminActorFromRequest(request);
  if (!actorAdminId) throw new HttpError(403, 'admin_auth_required');
  const normalized = normalizeSupportSessionInput(local ? {...body, mode: SUPPORT_SESSION_MODE.PLAYER_ACTIONS} : body);
  if (!normalized.ok) throw new HttpError(422, normalized.error);
  const charOutput = await sql(`SELECT c.char_id,c.account_id,l.userid,c.name
    FROM \`char\` c JOIN login l ON l.account_id=c.account_id
    WHERE c.char_id=${normalized.effectiveCharId} LIMIT 1;`);
  if (!charOutput) throw new HttpError(404, 'character_not_found');
  const [charId, accountId, username, characterName] = charOutput.split('\t');
  if (body.effectiveAccountId != null && Number(body.effectiveAccountId) !== Number(accountId))
    throw new HttpError(403, 'support_effective_account_mismatch');
  const supportSessionId = randomUUID();
  const token = randomBytes(32).toString('hex');
  const now = normalized.createdAt;
  await sql(`DELETE FROM web_sessions WHERE expires_at<=${now};
    INSERT INTO web_sessions (token_hash,account_id,created_at,expires_at,support_session_id,actor_admin_id,effective_char_id,support_reason,support_mode,created_from,support_revoked_at)
    VALUES ('${tokenHash(token)}',${Number(accountId)},${now},${normalized.expiresAt},'${supportSessionId}','${escapeSql(actorAdminId)}',${Number(charId)},'${escapeSql(normalized.reason)}','${normalized.mode}','${createdFrom}',NULL);`);
  const context = {
    supportSessionId, actorAdminId, accountId: Number(accountId), characterId: Number(charId),
    reason: normalized.reason, mode: normalized.mode, createdFrom,
    createdAt: now, expiresAt: normalized.expiresAt,
  };
  await recordSupportSessionEvent({
    ...context,
    effectiveAccountId: Number(accountId),
    effectiveCharId: Number(charId),
    eventType: 'SUPPORT_SESSION_CREATED',
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    occurredAt: now,
  });
  return {
    supportSession: {
      ...supportContextView(context),
      effectiveAccountId: Number(accountId),
      effectiveCharId: Number(charId),
      effectiveUsername: username,
      effectiveCharacterName: characterName,
    },
    token,
  };
}

return { handleAdminFixtureNavigationRequest, handleAdminTestFixtureCommand, createSupportSession };
}
