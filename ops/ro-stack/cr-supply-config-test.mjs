import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from './persistent-agent/handler-native-wait-context.mjs';
// CR1/CR2 supply prerequisites only. Existing player config and Native command
// remain authoritative; this transport creates no player session or GM grant.
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { atomicJsonWrite, canonicalConfigPath } from './dashboard/config-storage.mjs';
import { clone, defaultConfigRow } from './dashboard/config-schema.mjs';
import { nativeSupplyPolicy } from './persistent-agent/native-supply-policy.mjs';
import { fixtureTransportEnabled } from './test-fixture-command.mjs';

export const CR_SUPPLY_TARGETS = Object.freeze({
  CR1: Object.freeze({ accountId: 2000102, characterId: 150069, name: '賴清德' }),
  CR2: Object.freeze({ accountId: 2000111, characterId: 150075, name: '蕭美琴' }),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEAL = ['501', '502', '503', '504'];
const MAX_ITEM_COUNT = 30_000; // nativeSupplyPolicy / rAthena MAX_AMOUNT, item quantity.
const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(k => keys.includes(k));
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const resultStatus = native => native.verified ? 200 :
  ['QUEUED', 'ACCEPTED'].includes(native.command?.status) ? 202 : native.command ? 409 : 503;

// The existing fixture context resolver, extracted without changing authority.
// G8L-211 PR271: the dashboard passes the verified Cloudflare Access check
// (admin-access-auth.mjs) as isAdminSurfaceHost; the Host header grants nothing.
export function createAdminTestFixtureContext({ adminActorFromRequest, loopbackRequest, isAdminSurfaceHost }) {
  return request => {
    const localActor = adminActorFromRequest(request);
    const localHost = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(String(request.headers.host ?? ''));
    if (localActor && localHost && loopbackRequest(request))
      return { context: 'ADMIN_TRANSPORT', actorAdminId: localActor, authMethod: 'LOCAL_ADMIN_TOKEN' };
    if (isAdminSurfaceHost(request))
      return { context: 'ADMIN_TRANSPORT', actorAdminId: 'CLOUDFLARE_ACCESS_EDGE', authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
    return null;
  };
}

export function crSupplySettings(config, settings) {
  if (!only(settings, ['minAmount', 'buy']) || !Number.isInteger(settings.minAmount) ||
      settings.minAmount < 1 || settings.minAmount > MAX_ITEM_COUNT || !only(settings.buy, HEAL) ||
      !Object.keys(settings.buy).length) fail(422, 'cr_supply_settings_invalid');
  const next = clone(config);
  const rules = next.supply.services.buy.rules;
  for (const item of HEAL) {
    if (!Object.hasOwn(settings.buy, item)) continue;
    const amount = settings.buy[item];
    if (!Number.isInteger(amount) || amount < settings.minAmount || amount > MAX_ITEM_COUNT)
      fail(422, 'cr_supply_settings_invalid');
    const prior = rules.find(row => String(row.item) === item);
    const row = clone(prior ?? defaultConfigRow('buy'));
    Object.assign(row, { item, disabled: false, minAmount: settings.minAmount, maxAmount: amount });
    next.supply.services.buy.rules = next.supply.services.buy.rules
      .filter(entry => String(entry.item) !== item);
    next.supply.services.buy.rules.push(row);
  }
  next.supply.services.buy.enabled = true;
  nativeSupplyPolicy(next);
  return next;
}

export function createCrSupplyConfigTestTransport({ instancesRoot, readIdentity,
  readConfig, saveConfig, readNative, readCommand, locks = new Map(), store }) {
  const storage = store ?? {
    async read(target) {
      try { return JSON.parse(await readFile(canonicalConfigPath(instancesRoot,
        target.accountId, target.characterId) + '.cr-supply-test.json', 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    },
    write(target, receipt) { return atomicJsonWrite(canonicalConfigPath(instancesRoot,
      target.accountId, target.characterId) + '.cr-supply-test.json', receipt); },
  };
  async function nativeResult(account, config, operation) {
    const native = await readNative(account);
    const command = operation?.commandId ? await readCommand(account, operation.commandId) : null;
    const live = native.controller?.liveStatus;
    const verified = command?.charId === account.characterId &&
      command.action === 'configure_supply_policy' && command.status === 'CONFIRMED' &&
      Number.isSafeInteger(command.resultingRevision) &&
      native.ownership?.charId === account.characterId && native.ownership?.accountId === account.accountId &&
      native.controller?.charId === account.characterId && live?.fresh === true &&
      live.resident === true && native.controller.controller === 'SERVER_AGENT' &&
      live.revision === native.controller.revision && live.revision >= command.resultingRevision &&
      isDeepStrictEqual(native.ownership?.targetRules?.supplyPolicy, nativeSupplyPolicy(config));
    return { verified, command, live: { fresh: live?.fresh, resident: live?.resident,
      revision: live?.revision, map: live?.map, x: live?.x, y: live?.y,
      phase: live?.phase }, policyMatches: isDeepStrictEqual(
      native.ownership?.targetRules?.supplyPolicy, nativeSupplyPolicy(config)) };
  }
  async function request({ method, body, adminContext, supportSession = false, originAllowed = true }) {
    assertHandlerNativeWaitAllowed('transport.request');
    try {
      if (supportSession || adminContext?.supportSessionId ||
          adminContext?.context !== 'ADMIN_TRANSPORT' || !adminContext.actorAdminId ||
          !['LOCAL_ADMIN_TOKEN', 'CLOUDFLARE_ACCESS_EDGE'].includes(adminContext.authMethod))
        fail(403, 'admin_auth_required');
      if (!originAllowed) fail(403, 'origin_denied');
      if (!['GET', 'POST'].includes(method)) fail(405, 'method_not_allowed');
      const keys = method === 'GET' ? ['role'] :
        ['role', 'operation', 'requestId', 'snapshotId', 'expectedRevision', 'settings'];
      if (!only(body, keys)) fail(422, 'cr_supply_request_invalid');
      const target = Object.hasOwn(CR_SUPPLY_TARGETS, body.role) ? CR_SUPPLY_TARGETS[body.role] : null;
      if (!target) fail(403, 'cr_supply_target_denied');
      const identity = await readIdentity(target.characterId);
      if (identity?.accountId !== target.accountId || identity?.charId !== target.characterId ||
          identity?.name !== target.name) fail(403, 'cr_supply_identity_mismatch');
      const account = { accountId: target.accountId, characterId: target.characterId };
      if (locks.has(target.characterId)) fail(409, 'operation_in_progress');
      locks.set(target.characterId, 'cr_supply_config_test');
      try {
        const current = await readConfig(account);
        let receipt = await storage.read(target);
        async function settle(key) {
          const operation = receipt?.[key];
          const native = await nativeResult(account, current.config, operation);
          const expected = key === 'restore' ? receipt?.originalSupply : receipt?.preparedSupply;
          const supplyMatches = expected != null && isDeepStrictEqual(current.config.supply, expected);
          if (operation && native.verified && supplyMatches) {
            operation.native = native;
            operation.supplyMatches = true;
            receipt.phase = key === 'restore' ? 'RESTORED' : 'PREPARED';
            await storage.write(target, receipt);
          }
          return { ...native, verified: native.verified && supplyMatches, supplyMatches };
        }
        if (method === 'GET') {
          const native = await settle(receipt?.restore ? 'restore' : 'prepare');
          return { status: 200, body: { role: body.role, target, config: current.config,
            receipt, native } };
        }
        if (!UUID.test(body.requestId ?? '') || !Number.isSafeInteger(body.expectedRevision) ||
            !['PREPARE', 'RESTORE'].includes(body.operation)) fail(422, 'cr_supply_request_invalid');
        const requestHash = fingerprint({ operation: body.operation,
          expectedRevision: body.expectedRevision, snapshotId: body.snapshotId ?? null,
          settings: body.settings ?? null });
        const previous = body.operation === 'PREPARE' ? receipt?.prepare : receipt?.restore;
        if (previous?.requestId === body.requestId) {
          if (previous.requestHash !== requestHash) fail(409, 'idempotency_conflict');
          if (body.operation === 'PREPARE' && receipt.restore) fail(409, 'operation_superseded');
          const native = await settle(body.operation === 'PREPARE' ? 'prepare' : 'restore');
          return { status: resultStatus(native), body: { receipt, native } };
        }
        if (current.config.revision !== body.expectedRevision) fail(409, 'CONFIG_REVISION_CONFLICT');
        if (receipt?.phase === 'RESTORE_PENDING_NATIVE') await settle('restore');
        const controller = (await readNative(account)).controller;
        if (controller?.charId !== target.characterId || !controller.liveStatus?.fresh ||
            !controller.liveStatus.resident || controller.controller !== 'SERVER_AGENT' ||
            current.execution?.editable !== true) fail(409, 'cr_supply_native_unavailable');
        let next;
        if (body.operation === 'PREPARE') {
          if (body.snapshotId !== undefined) fail(422, 'cr_supply_request_invalid');
          if (receipt && receipt.phase !== 'RESTORED') fail(409, 'cr_supply_snapshot_active');
          next = crSupplySettings(current.config, body.settings);
          receipt = { schema: 'cr-supply-config-test-v1', role: body.role, target,
            snapshotId: body.requestId, originalSupply: clone(current.config.supply),
            preparedSupply: clone(next.supply), beforeConfigRevision: current.config.revision,
            beforeNativeRevision: controller.revision, phase: 'PREPARING' };
        } else {
          if (body.settings !== undefined || !receipt || receipt.phase === 'RESTORED' ||
              body.snapshotId !== receipt.snapshotId) fail(409, 'cr_supply_snapshot_mismatch');
          if (!isDeepStrictEqual(current.config.supply, receipt.preparedSupply) &&
              !isDeepStrictEqual(current.config.supply, receipt.originalSupply))
            fail(409, 'cr_supply_config_drift');
          for (const operation of [receipt.prepare, receipt.restore]) {
            if (!operation?.commandId) continue;
            const pending = await readCommand(account, operation.commandId);
            if (['QUEUED', 'ACCEPTED'].includes(pending?.status)) fail(409, 'native_command_pending');
          }
          next = { ...clone(current.config), supply: clone(receipt.originalSupply) };
        }
        const key = body.operation === 'PREPARE' ? 'prepare' : 'restore';
        receipt[key] = { requestId: body.requestId, requestHash,
          actorAdminId: adminContext.actorAdminId, authMethod: adminContext.authMethod,
          at: new Date().toISOString(), expectedRevision: body.expectedRevision };
        receipt.phase = key === 'prepare' ? 'PREPARING' : 'RESTORING';
        // Durable snapshot before the existing config write and Native enqueue.
        await storage.write(target, receipt);
        const saved = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/cr-supply-config-test.mjs::createCrSupplyConfigTestTransport>request::call:saveConfig", "(account,{config:next,expectedRevision:body.expectedRevision}) @try>try", "savePlayerConfig", () => saveConfig(account, { config: next, expectedRevision: body.expectedRevision }));
        const operation = receipt[key];
        operation.configRevision = saved.config.revision;
        operation.commandId = saved.execution?.command?.commandId ?? null;
        operation.executionReason = saved.execution?.reason ?? null;
        receipt.phase = key === 'prepare' ? 'PREPARED_PENDING_NATIVE' : 'RESTORE_PENDING_NATIVE';
        await storage.write(target, receipt);
        const readback = await readConfig(account);
        const native = await nativeResult(account, readback.config, operation);
        const supplyMatches = isDeepStrictEqual(readback.config.supply, next.supply);
        if (native.verified && supplyMatches) receipt.phase = key === 'prepare' ? 'PREPARED' : 'RESTORED';
        operation.native = native;
        operation.supplyMatches = supplyMatches;
        await storage.write(target, receipt);
        return { status: resultStatus({ ...native, verified: native.verified && supplyMatches }),
          body: { receipt, native, config: readback.config, supplyMatches,
            supplyCycleAcceptance: 'NOT_MEASURED' } };
      } finally { locks.delete(target.characterId); }
    } catch (error) {
      return { status: error.status ?? error.statusCode ?? (error.code === 'CONFIG_REVISION_CONFLICT' ? 409 : 503),
        body: { error: error.code ?? 'cr_supply_config_unavailable' } };
    }
  }
  return { request };
}

export function createCrSupplyConfigTestRoute({ resolveAdminContext, requestBody, json,
  enabled = () => fixtureTransportEnabled('GENERIC'), ...dependencies }) {
  const transport = createCrSupplyConfigTestTransport(dependencies);
  return async (url, request, response) => {
    assertHandlerNativeWaitAllowed('handleCrSupplyConfigTest');
    if (url.pathname !== '/api/admin/test-fixture/cr-supply-config') return false;
    if (!enabled()) {
      json(response, 503, { error: 'fixture_transport_disabled' });
      return true;
    }
    const adminContext = resolveAdminContext(request);
    const body = adminContext && request.method === 'POST' ? await requestBody(request, 8192) :
      request.method === 'GET' ? Object.fromEntries(url.searchParams) : {};
    const result = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/cr-supply-config-test.mjs::createCrSupplyConfigTestRoute::call:transport.request", "({method:request.method,body,adminContext})", "transport.request", () => transport.request({ method: request.method, body, adminContext }));
    json(response, result.status, result.body);
    return true;
  };
}
