import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../persistent-agent/handler-native-wait-context.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { createTestCharacterLifecycleRoute } from './test-character-lifecycle.mjs';
import { readFile, mkdir, open } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atomicJsonWrite, canonicalConfigPath } from './config-storage.mjs';
import { validateCanonicalConfig } from './config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from './config-capabilities.mjs';
import { nativeSupplyPolicy } from '../persistent-agent/native-supply-policy.mjs';
import { kafraCommandPayload, sameIdentity, kafraReadbackReady } from './kafra-contract.mjs';
import { authorizeAdminRecovery, parseRecoveryCharId, parseRecoveryRequestId,
  createAdminQuarantineRecoveryTransport } from './admin-quarantine-recovery.mjs';
import { authorizeAdminCharacterLifecycle, createAdminCharacterLifecycleTransport } from './admin-character-lifecycle.mjs';

const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
// Only these statuses mean Native or the command layer explicitly refused; 401/403/429 and 5xx stay UNKNOWN.
const REJECTION_STATUSES = new Set([400, 404, 409, 410, 412, 422]);
const int = value => Number.isSafeInteger(value) && value >= 0;
const actions = { stop: 'stop_farm', 'grind-target': 'grind_target',
  'supply-rules': 'configure_supply_policy', 'storage-deposit': 'service_storage_deposit' };
const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, canonical(value[key])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

// Move the existing audit contract out of the large Dashboard entrypoint.
export function createRescueAudit({ sql, escapeSql }) {
  let schemaPromise;
  return async event => {
    schemaPromise ??= (async () => {
      await sql(`CREATE TABLE IF NOT EXISTS web_admin_quarantine_recovery_events (
        event_id CHAR(36) NOT NULL PRIMARY KEY, actor_admin_id VARCHAR(128) NULL,
        source VARCHAR(32) NOT NULL DEFAULT 'ADMIN_BROWSER', request_id CHAR(36) NULL,
        char_id INT UNSIGNED NOT NULL, command_id CHAR(36) NULL, action VARCHAR(48) NOT NULL,
        result VARCHAR(64) NOT NULL, before_state_json LONGTEXT NULL, after_state_json LONGTEXT NULL,
        occurred_at BIGINT UNSIGNED NOT NULL, INDEX recovery_char_time_idx (char_id,occurred_at),
        INDEX recovery_command_idx (command_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
      await sql(`ALTER TABLE web_admin_quarantine_recovery_events
        ADD COLUMN IF NOT EXISTS source VARCHAR(32) NOT NULL DEFAULT 'ADMIN_BROWSER',
        ADD COLUMN IF NOT EXISTS request_id CHAR(36) NULL;`);
    })().catch(error => { schemaPromise = null; throw error; });
    await schemaPromise;
    const nullable = value => value == null ? 'NULL' : `'${escapeSql(value)}'`;
    await sql(`INSERT INTO web_admin_quarantine_recovery_events
      (event_id,actor_admin_id,source,request_id,char_id,command_id,action,result,before_state_json,after_state_json,occurred_at)
      VALUES ('${randomUUID()}',${nullable(event.adminIdentity)},'${escapeSql(event.source)}',
      ${nullable(event.requestId)},${Number(event.charId) || 0},${nullable(event.commandId)},
      '${escapeSql(event.action)}','${escapeSql(event.result)}',
      ${nullable(event.beforeState && JSON.stringify(event.beforeState))},
      ${nullable(event.afterState && JSON.stringify(event.afterState))},${Number(event.timestamp)});`);
  };
}

export function createRescueStorage({ sql, instancesRoot, outputRoot }) {
  const requestPath = (charId, requestId) => join(outputRoot, 'requests', String(charId), `${requestId}.json`);
  return {
    async read(charId, requestId) {
      try { return JSON.parse(await readFile(requestPath(charId, requestId), 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    write: receipt => atomicJsonWrite(requestPath(receipt.charId, receipt.requestId), receipt),
    async backup({ charId, requestId, beforeState, tables: tableNames = ['char', 'persistent_agent_state', 'inventory', 'storage', 'persistent_agent_command'] }) {
      const accountId = beforeState.accountId;
      const tables = {};
      // G8L-287 A: the account's extension storages 1..8 go with storage, once their tables exist (none before the upgrade SQL).
      const extension = /^storage_ext[1-8]$/;
      if (tableNames.includes('storage')) tableNames = [...tableNames, ...String(await sql(`SELECT TABLE_NAME FROM information_schema.TABLES
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('storage_ext1','storage_ext2','storage_ext3','storage_ext4','storage_ext5','storage_ext6','storage_ext7','storage_ext8') ORDER BY TABLE_NAME;`) ?? '').split('\n').filter(name => extension.test(name))];
      for (const table of tableNames) {
        const key = table === 'storage' || extension.test(table) ? `account_id=${accountId}` : `char_id=${charId}`;
        const columns = await sql(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' ORDER BY ORDINAL_POSITION;`);
        tables[table] = { columns: columns.split('\n'), rowsTsv: await sql(`SELECT * FROM \`${table}\` WHERE ${key};`) };
      }
      const path = canonicalConfigPath(instancesRoot, accountId, charId);
      const configBytes = await readFile(path, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      const backupPath = join(outputRoot, 'backups', String(charId), `${requestId}.json`);
      await mkdir(dirname(backupPath), { recursive: true });
      let file;
      try { file = await open(backupPath, 'wx'); }
      catch (error) {
        // A retry of the same requestId keeps the original pre-mutation backup.
        if (error.code !== 'EEXIST') throw error;
        let existing;
        try { existing = JSON.parse(await readFile(backupPath, 'utf8')); } catch { existing = null; }
        if (existing?.schema !== 'admin-rescue-backup-v1' || existing.requestId !== requestId)
          throw Object.assign(new Error('backup_incomplete'), { code: 'BACKUP_INCOMPLETE' });
        return requestId;
      }
      try {
        await file.writeFile(JSON.stringify({ schema: 'admin-rescue-backup-v1', charId, accountId,
          requestId, capturedAt: Date.now(), tables, config: { path, bytes: configBytes } }, null, 2), 'utf8');
        await file.sync();
      } finally { await file.close(); }
      return requestId;
    },
  };
}

export function createAdminRescueTransport(deps) {
  const { readIdentity, readState, readLive, readConfig, readKafra, queueCommand,
    readCommand, saveConfig, selectMap, supplyEnabled, farm, audit, store,
    locks = new Map() } = deps;
  const accountFor = identity => ({ accountId: identity.accountId, characterId: identity.charId });
  async function snapshot(charId, { includeConfig = true, includeKafra = true } = {}) {
    const identity = await readIdentity(charId);
    const account = accountFor(identity);
    const [state, live, config, kafra] = await Promise.all([
      readState(charId), readLive(charId), includeConfig ? readConfig(account) : null,
      includeKafra ? readKafra(account) : null,
    ]);
    return { charId, accountId: identity.accountId, online: identity.online,
      state, live, config: config?.config ?? null, kafra };
  }
  async function state(input) {
    authorizeAdminRecovery(input);
    return { status: 200, body: { ok: true, ...await snapshot(parseRecoveryCharId(input.charId)) } };
  }
  async function submit(input) {
    assertHandlerNativeWaitAllowed('transport.submit');
    let charId = 0, requestId = null, beforeState = null, receipt = null;
    const event = result => ({ adminIdentity: input.adminContext?.actorAdminId ?? null,
      source: input.adminContext?.authMethod === 'LOCAL_ADMIN_TOKEN' ? 'LOCAL_DEVELOPER_ACTION' : 'ADMIN_BROWSER',
      requestId, charId, commandId: receipt?.command?.commandId ?? null,
      action: actions[input.action] ?? 'admin_rescue', beforeState, result,
      afterState: receipt ? { backupId: receipt.backupId, phase: receipt.phase } : null, timestamp: Date.now() });
    let locked = false;
    try {
      authorizeAdminRecovery(input);
      charId = parseRecoveryCharId(input.charId);
      if (!actions[input.action]) fail(422, 'invalid_payload');
      const body = input.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(422, 'invalid_payload');
      if (!body.requestId) fail(422, 'invalid_request_id');
      requestId = parseRecoveryRequestId(body.requestId);
      if (!int(body.expectedRevision)) fail(422, 'invalid_payload');
      const keys = ['requestId', 'expectedRevision', ...(input.action === 'grind-target' ? ['mapId'] :
        input.action === 'supply-rules' ? ['supply', 'configRevision'] :
        input.action === 'storage-deposit' ? ['itemId','inventoryIndex','inventoryGeneration','storageGeneration','quantity','itemIdentity'] : [])];
      if (Object.keys(body).some(key => !keys.includes(key))) fail(422, 'invalid_payload');
      if (locks.has(charId)) fail(409, 'operation_in_progress');
      locks.set(charId, input.action); locked = true;
      const requestHash = hash({ action: input.action, body: { ...body, requestId }, charId });
      const prior = await store.read(charId, requestId);
      if (prior) {
        if (prior.requestHash !== requestHash) fail(409, 'idempotency_conflict');
        receipt = prior;
        await audit(event('REPLAY'));
        if (!prior.response) fail(503, 'RESCUE_RESULT_UNKNOWN');
        return prior.response;
      }
      beforeState = await snapshot(charId, { includeConfig: input.action === 'supply-rules',
        includeKafra: input.action === 'storage-deposit' });
      const current = beforeState.state;
      const account = accountFor(beforeState);
      if (!current || current.accountId !== beforeState.accountId || !current.agentEnabled ||
          current.controlOwner !== 'SERVER_AGENT' || current.ownershipState !== 'SERVER_AGENT')
        fail(409, 'SERVER_AGENT_REQUIRED');
      if (current.revision !== body.expectedRevision) fail(409, 'stale_revision');
      if (!beforeState.live?.fresh || !beforeState.live.resident ||
          beforeState.live.revision !== current.revision) fail(409, 'agent_position_unavailable');
      let intent = null, config = null;
      if (input.action === 'grind-target' && !/^[a-z0-9_]{1,31}$/.test(body.mapId ?? '')) fail(422, 'invalid_payload');
      if (input.action === 'supply-rules') {
        if (!supplyEnabled()) fail(501, 'CAPABILITY_NOT_NATIVE');
        if (!['PERSISTENT_IDLE', 'AUTO_FARM'].includes(current.agentMode)) fail(409, 'SUPPLY_REQUIRES_SAFE_STOP');
        if (!int(body.configRevision) || body.configRevision !== beforeState.config.revision)
          fail(409, 'CONFIG_REVISION_CONFLICT');
        config = { ...structuredClone(beforeState.config), supply: structuredClone(body.supply) };
        if (validateCanonicalConfig(config).length) fail(422, 'invalid_payload');
        try { nativeSupplyPolicy(config); } catch { fail(422, 'SUPPLY_POLICY_UNAVAILABLE'); }
        const admission = configWriteAdmission(beforeState.config, config, {
          editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) });
        if (!admission.ok) fail(422, 'CONFIG_EXECUTOR_UNAVAILABLE');
      }
      if (input.action === 'storage-deposit') {
        const snap = beforeState.kafra;
        const row = snap.inventory?.find(row => row.inventoryIndex === body.inventoryIndex);
        if (snap.revision !== body.expectedRevision || snap.inventoryGeneration !== body.inventoryGeneration ||
            snap.storageGeneration !== body.storageGeneration || row?.itemId !== body.itemId ||
            !sameIdentity(row?.itemIdentity, body.itemIdentity)) fail(409, 'KAFRA_SELECTION_STALE');
        try { intent = kafraCommandPayload(snap, row, 'DEPOSIT', body.quantity, requestId); }
        catch { fail(409, snap.reason ?? 'KAFRA_SELECTION_STALE'); }
      }
      let backupId;
      try { backupId = await store.backup({ charId, requestId, beforeState }); }
      catch { fail(503, 'BACKUP_FAILED'); }
      if (!backupId) fail(503, 'BACKUP_FAILED');
      receipt = { charId, accountId: beforeState.accountId, requestId, requestHash, action: input.action,
        body, backupId, phase: 'ADMITTED', intent, policy: config ? nativeSupplyPolicy(config) : null };
      await audit(event('ADMITTED'));
      await store.write(receipt);
      let command = null, operation = null;
      if (input.action === 'stop') {
        command = await farm.operations.cancel(charId, async () => {
          await farm.writeMarker(account, { cancelled: true, characterId: charId, createdAt: Date.now() });
          const activationId = farm.operations.activation(charId);
          if (activationId) {
            const activation = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard/admin-rescue.mjs::createAdminRescueTransport>submit::call:farm.waitCommand", "(account,charId,activationId) @try>if(input.action==='stop')>if(activationId)", "waitForResetCommand", () => farm.waitCommand(account, charId, activationId));
            if (!['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(activation?.status))
              fail(409, 'farm_activation_settling');
          }
          const fresh = await readState(charId);
          if (fresh?.revision !== body.expectedRevision) fail(409, 'stale_revision');
          return queueCommand(account, charId, { action: 'stop_farm', commandId: requestId,
            expectedRevision: body.expectedRevision });
        });
      } else if (input.action === 'grind-target') {
        operation = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard/admin-rescue.mjs::createAdminRescueTransport>submit::call:selectMap", "(account,body.mapId,'farm',{expectedRevision:body.expectedRev) @try>else(input.action==='stop')>if(input.action==='grind-ta)", "queueManualRainbowIntent", () => selectMap(account, body.mapId, 'farm', { expectedRevision: body.expectedRevision }));
        command = operation?.command ?? null;
      } else if (input.action === 'supply-rules') {
        const saved = await saveConfig(account, { config, expectedRevision: body.configRevision });
        receipt.configRevision = saved.config.revision;
        await store.write(receipt);
        command = await queueCommand(account, charId, { action: 'configure_supply_policy',
          expectedRevision: body.expectedRevision, commandId: requestId }, { supplyPolicy: receipt.policy });
      } else {
        command = await queueCommand(account, charId, intent);
      }
      receipt.command = command;
      receipt.phase = 'QUEUED';
      const response = { status: 202, body: { ok: true, charId, action: input.action, state: 'QUEUED',
        requestId, command, operation, backupId, configRevision: receipt.configRevision ?? null,
        resultUrl: `/api/admin/characters/${charId}/rescue-commands/${requestId}` } };
      receipt.response = response;
      await store.write(receipt);
      await audit(event('QUEUED'));
      return response;
    } catch (error) {
      const explicit = error.status ?? error.statusCode ??
        (error.code === 'CONFIG_REVISION_CONFLICT' ? 409 : undefined);
      const response = { status: explicit ?? 503,
        body: { ok: false, error: error.code ?? (error.statusCode ? error.message : 'rescue_unavailable'), requestId } };
      // An explicit rejection is FAILED; any other error after admission has an unknown outcome
      // and a retry cannot re-execute it.
      if (receipt?.phase === 'ADMITTED') {
        receipt.phase = REJECTION_STATUSES.has(explicit) ? 'FAILED' : 'UNKNOWN'; receipt.response = response;
        await store.write(receipt).catch(() => {});
      }
      try { await audit(event(response.body.error)); }
      catch { return { status: 503, body: { ok: false, error: 'AUDIT_FAILED', requestId } }; }
      return response;
    } finally { if (locked) locks.delete(charId); }
  }
  async function result(input) {
    authorizeAdminRecovery(input);
    const charId = parseRecoveryCharId(input.charId);
    const requestId = parseRecoveryRequestId(input.requestId);
    const receipt = await store.read(charId, requestId);
    if (!receipt) fail(404, 'command_not_found');
    const after = await snapshot(charId, { includeConfig: receipt.action === 'supply-rules',
      includeKafra: receipt.action === 'storage-deposit' }), account = accountFor(after);
    const command = receipt.command ? await readCommand(account, charId, receipt.command.commandId) : null;
    const live = after.live, state = after.state;
    const targetRules = typeof state?.targetRules === 'string'
      ? (() => { try { return JSON.parse(state.targetRules); } catch { return null; } })() : state?.targetRules;
    const fresh = state?.accountId === receipt.accountId && live?.fresh && live.resident &&
      state.controlOwner === 'SERVER_AGENT' && state.ownershipState === 'SERVER_AGENT' &&
      live.revision === state.revision;
    const confirmed = command?.status === 'CONFIRMED' && int(command.resultingRevision) &&
      state?.revision >= command.resultingRevision;
    const readback = fresh && (receipt.action === 'grind-target'
      ? (confirmed || !receipt.command) && receipt.phase === 'QUEUED' && state.agentMode === 'AUTO_FARM'
        && state.targetMap === receipt.body.mapId && live.map === receipt.body.mapId
      : receipt.action === 'stop' ? confirmed && state.agentMode === 'PERSISTENT_IDLE' && !state.taskType && !state.targetMap
      : receipt.action === 'supply-rules' ? confirmed && isDeepStrictEqual(targetRules?.supplyPolicy, receipt.policy)
        && isDeepStrictEqual(nativeSupplyPolicy(after.config), receipt.policy)
      : confirmed && kafraReadbackReady(after.kafra, command.receipt, receipt.intent));
    const failed = receipt.phase === 'FAILED' ||
      ['REJECTED', 'FAILED', 'CANCELLED', 'UNCERTAIN'].includes(command?.status);
    const phase = readback ? 'CONFIRMED' : failed ? 'FAILED' : receipt.phase === 'UNKNOWN' ? 'UNKNOWN' : 'PENDING';
    // Polling a pending result must not grow the audit table; record only state changes.
    if (phase !== 'PENDING' && (receipt.lastReadback !== phase || (phase === 'FAILED' && receipt.phase !== 'FAILED'))) {
      await audit({ adminIdentity: input.adminContext.actorAdminId,
        source: input.adminContext.authMethod === 'LOCAL_ADMIN_TOKEN' ? 'LOCAL_DEVELOPER_ACTION' : 'ADMIN_BROWSER',
        requestId, charId, commandId: command?.commandId ?? null, action: actions[receipt.action],
        beforeState: null, afterState: { state, live, backupId: receipt.backupId }, result: phase, timestamp: Date.now() });
      // FAILED is sticky: persist it so a later read keeps it.
      await store.write({ ...receipt, lastReadback: phase, ...(phase === 'FAILED' ? { phase } : {}) }).catch(() => {});
    }
    return { status: 200, body: { ok: Boolean(readback), state: phase, requestId, charId,
      command, afterState: { state, live }, backupId: receipt.backupId } };
  }
  return { submit, result, state };
}

export function createAdminRescueRoute({ resolveContext, originAllowed, requestBody, json,
  sql, escapeSql, instancesRoot, outputRoot, issueGrant, maxLiveAgeMs, wake = () => {}, ...deps }) {
  const lifecycle = createTestCharacterLifecycleRoute({ sql, escapeSql, resolveContext,
    originAllowed, requestBody, json, issueGrant, wake });
  const audit = deps.audit ?? createRescueAudit({ sql, escapeSql });
  const store = deps.store ?? createRescueStorage({ sql, instancesRoot, outputRoot });
  const transport = createAdminRescueTransport({ ...deps, audit, store });
  const recovery = createAdminQuarantineRecoveryTransport({ sql, audit, issueGrant, backup: store.backup, readLiveRow: deps.readLiveRow,
    maxLiveAgeMs, wake });
  const characterLifecycle = createAdminCharacterLifecycleTransport({ sql, audit, issueGrant,
    backup: input => store.backup(input), viewerDemand: deps.viewerDemand ?? (() => null), readLiveRow: deps.readLiveRow, wake });
  async function characterLifecycleRoute(match, request, response) {
    const read = Boolean(match[3]);
    if (request.method !== (read ? 'GET' : 'POST')) {
      json(response, 405, { ok: false, error: 'method_not_allowed' }); return;
    }
    const context = { charId: match[1], adminContext: resolveContext(request),
      originAllowed: originAllowed(request), supportSession: false };
    authorizeAdminCharacterLifecycle(context);
    if (read) {
      const result = await characterLifecycle.result({ ...context, requestId: match[3] });
      json(response, result.status, result.body); return;
    }
    let body;
    try { body = await requestBody(request, 8192); }
    catch (error) { if (error.statusCode === 413) throw error; fail(422, 'invalid_payload'); }
    const charId = parseRecoveryCharId(match[1]);
    if (deps.locks?.has(charId)) fail(409, 'operation_in_progress');
    deps.locks?.set(charId, 'admin-character-lifecycle');
    try {
      const result = await characterLifecycle.submit({ ...context, operation: match[2], body });
      json(response, result.status, result.body);
    } finally { deps.locks?.delete(charId); }
  }
  async function submitRecovery(input) {
    const charId = parseRecoveryCharId(input.charId);
    if (deps.locks?.has(charId)) fail(409, 'operation_in_progress');
    deps.locks?.set(charId, 'quarantine-recovery');
    try { return await recovery.submit(input); }
    finally { deps.locks?.delete(charId); }
  }
  return async (url, request, response) => {
    assertHandlerNativeWaitAllowed('handleAdminRescueRequest');
    if (await lifecycle(url, request, response)) return true;
    const characterMatch = url.pathname.match(/^\/api\/admin\/characters\/(\d{1,10})\/(unload|reload|lifecycle-commands\/([0-9a-fA-F-]{36}))$/);
    if (characterMatch) {
      try { await characterLifecycleRoute(characterMatch, request, response); }
      catch (error) {
        json(response, error.status ?? error.statusCode ?? 503,
          { ok: false, error: error.code ?? (error.statusCode ? error.message : 'admin_character_unavailable') });
      }
      return true;
    }
    const match = url.pathname.match(/^\/api\/admin\/characters\/(\d{1,10})\/(agent\/stop|grind-target|supply-rules|storage-deposit|rescue-state|rescue-commands\/[0-9a-f-]{36}|quarantine-recovery(?:\/[0-9a-f-]{36})?)$/i);
    if (!match) return false;
    const [action, id] = match[2].startsWith('agent/') ? ['stop'] : match[2].split('/');
    const read = action === 'rescue-state' || action === 'rescue-commands' || Boolean(id);
    if (request.method !== (read ? 'GET' : 'POST')) {
      json(response, 405, { ok: false, error: 'method_not_allowed' }); return true;
    }
    try {
      const context = { charId: match[1], adminContext: resolveContext(request),
        originAllowed: originAllowed(request), supportSession: false };
      authorizeAdminRecovery(context);
      let body = {};
      if (!read) {
        try { body = await requestBody(request, 262144); }
        catch (error) { if (error.statusCode === 413) throw error; fail(422, 'invalid_payload'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail(422, 'invalid_payload');
      }
      const result = action === 'quarantine-recovery'
        ? id ? await recovery.result({ ...context, commandId: id })
          : await submitRecovery({ ...context, requestId: body.requestId ?? request.headers['x-ro-developer-request-id'],
            expectedRevision: body.expectedRevision })
        : action === 'rescue-state' ? await transport.state(context)
        : action === 'rescue-commands' ? await transport.result({ ...context, requestId: id })
        : await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard/admin-rescue.mjs::createAdminRescueRoute::call:transport.submit", "({...context,action,body}) @try>:(action==='quarantine-rec)>:(action==='rescue-state')>:(action==='rescue-command)", "transport.submit", () => transport.submit({ ...context, action, body }));
      json(response, result.status, result.body);
    } catch (error) {
      json(response, error.status ?? error.statusCode ?? 503,
        { ok: false, error: error.code ?? (error.statusCode ? error.message : 'rescue_unavailable') });
    }
    return true;
  };
}
