import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  ControlOwner,
  EvidenceStatus,
  EvidenceType,
  OPS_API_VERSION,
  OwnershipState,
  ReasonCode,
  RuntimeActivity,
  RuntimeProvider,
  RuntimeLifecycle,
  ServiceProvider,
  ServiceState,
  assertCharacterRuntimeStatus,
  assertServiceStatus,
} from './contracts.mjs';
import {
  evidence,
  headContains,
  probeEdge,
  probeHttp,
  probeProcess,
  probeStatus,
  probeTcp,
  queryMariaDb,
  readJson,
  reasonForProbe,
  safeProcessSummary,
} from './probes.mjs';

const readOnlyCapabilities = Object.freeze({
  readStatus: true,
  start: false,
  stop: false,
  restart: false,
  claim: false,
  release: false,
});

const stoppableCapabilities = Object.freeze({
  ...readOnlyCapabilities,
  stop: true,
});

const observedCombatAtByAccount = new Map();

function epochToIso(value) {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0
    ? new Date(timestamp).toISOString()
    : null;
}

function taskActivity(status) {
  if (Number(status?.edenJourney?.resumePending) > 0) return 'eden_resume';
  if (status?.jobRoute && status.jobRoute.arrived !== true) {
    return String(status.jobRoute.job ?? 'job_route');
  }
  const candidates = [
    status?.questRuntimeAgent,
    status?.edenJourney,
    status?.onboarding,
    status?.grindHubTransition,
  ];
  const active = candidates.find((entry) => entry?.active === true);
  if (!active) return null;
  return String(active.phase ?? active.stage ?? active.taskId ?? active.job ?? 'task');
}

function deriveRuntimeActivity(lifecycle, status, stale = false) {
  if (lifecycle === RuntimeLifecycle.STOPPED) {
    return { activity: RuntimeActivity.STOPPED, detail: null };
  }
  if (lifecycle === RuntimeLifecycle.UNKNOWN || stale || !status) {
    return { activity: RuntimeActivity.UNKNOWN, detail: null };
  }
  const task = taskActivity(status);
  if (task) return { activity: RuntimeActivity.QUESTING, detail: task };
  const aiAction = String(status?.supplyCycle?.stage ?? '').trim();
  if (aiAction === 'manual') {
    return { activity: RuntimeActivity.IDLE, detail: aiAction };
  }
  return {
    activity: RuntimeActivity.GRINDING,
    detail: aiAction || null,
  };
}

function combatTimestamp(accountId, lifecycle, status) {
  const explicit = epochToIso(status?.lastCombatAt);
  if (explicit) {
    observedCombatAtByAccount.set(accountId, explicit);
    return explicit;
  }
  const fighting =
    lifecycle === RuntimeLifecycle.ACTIVE &&
    (status?.supplyCycle?.stage === 'attack' ||
      status?.monsters?.some((monster) => monster?.engaged === true));
  if (fighting) {
    const observedAt = epochToIso(status?.updatedAt);
    if (observedAt) observedCombatAtByAccount.set(accountId, observedAt);
  }
  return observedCombatAtByAccount.get(accountId) ?? null;
}

function makeEvidence(type, ok, failureCode, summary, now, unknown = false) {
  return evidence(
    type,
    ok ? EvidenceStatus.PASS : unknown ? EvidenceStatus.UNKNOWN : EvidenceStatus.FAIL,
    ok ? null : failureCode,
    summary,
    now,
  );
}

function deriveState(entries, { stoppedWhenProcessMissing = false } = {}) {
  if (entries.every((entry) => entry.status === EvidenceStatus.PASS)) {
    return { state: ServiceState.HEALTHY, lastErrorCode: null };
  }
  const firstFailure = entries.find((entry) => entry.status === EvidenceStatus.FAIL);
  const firstUnknown = entries.find((entry) => entry.status === EvidenceStatus.UNKNOWN);
  if (!firstFailure && firstUnknown) {
    return {
      state: ServiceState.UNKNOWN,
      lastErrorCode: firstUnknown.reasonCode,
    };
  }
  const processFailure = entries.find(
    (entry) => entry.type === EvidenceType.PROCESS && entry.status === EvidenceStatus.FAIL,
  );
  const endpointStillResponding = entries.some(
    (entry) =>
      [EvidenceType.HTTP, EvidenceType.LISTENER].includes(entry.type) &&
      entry.status === EvidenceStatus.PASS,
  );
  if (
    stoppedWhenProcessMissing &&
    !endpointStillResponding &&
    processFailure?.reasonCode === ReasonCode.PROCESS_NOT_FOUND
  ) {
    return { state: ServiceState.STOPPED, lastErrorCode: processFailure.reasonCode };
  }
  const unreachable = entries.some(
    (entry) =>
      entry.status === EvidenceStatus.FAIL &&
      [EvidenceType.HTTP, EvidenceType.LISTENER].includes(entry.type),
  );
  return {
    state: unreachable ? ServiceState.UNREACHABLE : ServiceState.DEGRADED,
    lastErrorCode: firstFailure?.reasonCode ?? firstUnknown?.reasonCode ?? null,
  };
}

function serviceStatus({
  serviceId,
  pid = null,
  port = null,
  startedAt = null,
  lastHeartbeatAt = null,
  evidence: entries,
  stoppedWhenProcessMissing = false,
}) {
  const state = deriveState(entries, { stoppedWhenProcessMissing });
  return assertServiceStatus({
    schemaVersion: OPS_API_VERSION,
    serviceId,
    provider: ServiceProvider.WINDOWS_NATIVE,
    state: state.state,
    pid,
    port,
    startedAt,
    lastHeartbeatAt,
    restartCount: 0,
    lastExitCode: null,
    lastErrorCode: state.lastErrorCode,
    evidence: entries,
  });
}

async function trackedService(
  serviceId,
  tracked,
  port,
  linkMarker,
  config,
  dependencies,
  now,
) {
  const [processResult, listener, linked] = await Promise.all([
    tracked
      ? dependencies.probeProcess(tracked, { timeoutMs: config.timeoutMs })
      : Promise.resolve({ state: 'unknown' }),
    dependencies.probeTcp(port, { timeoutMs: config.timeoutMs }),
    tracked
      ? dependencies.headContains(tracked.stdout, linkMarker)
      : Promise.resolve(false),
  ]);
  const processReason =
    processResult.state === 'mismatch'
      ? ReasonCode.PROCESS_IDENTITY_MISMATCH
      : processResult.state === 'unknown'
        ? ReasonCode.EVIDENCE_INSUFFICIENT
        : ReasonCode.PROCESS_NOT_FOUND;
  const entries = [
    evidence(
      EvidenceType.PROCESS,
      probeStatus(processResult),
      processResult.state === 'running' ? null : processReason,
      safeProcessSummary(processResult, tracked?.path),
      now,
    ),
    makeEvidence(
      EvidenceType.LISTENER,
      listener.ok,
      reasonForProbe(listener, ReasonCode.PORT_NOT_LISTENING),
      listener.ok ? `loopback port ${port} is listening` : `loopback port ${port} unavailable`,
      now,
    ),
    makeEvidence(
      EvidenceType.SERVICE_LINK,
      linked,
      ReasonCode.SERVICE_LINK_FAILED,
      linked ? 'service-link marker observed' : 'service-link marker unavailable',
      now,
    ),
  ];
  return serviceStatus({
    serviceId,
    pid: processResult.state === 'running' ? processResult.pid : null,
    port,
    startedAt: processResult.startedAt ?? null,
    lastHeartbeatAt: linked ? new Date(now()).toISOString() : null,
    evidence: entries,
    stoppedWhenProcessMissing: true,
  });
}

function findTracked(stackState, name) {
  return stackState?.processes?.find((entry) => entry.name === name) ?? null;
}

export async function collectServices(config, options = {}) {
  const now = options.now ?? Date.now;
  const dependencies = {
    probeHttp: options.probeHttp ?? probeHttp,
    probeEdge: options.probeEdge ?? probeEdge,
    probeProcess: options.probeProcess ?? probeProcess,
    probeTcp: options.probeTcp ?? probeTcp,
    queryMariaDb: options.queryMariaDb ?? queryMariaDb,
    headContains: options.headContains ?? headContains,
  };
  const [stackState, dashboardState, tunnelState, adminTunnelState, adminTunnelConfig] =
    await Promise.all([
      readJson(join(config.runtimeRoot, 'state.json')).catch(() => null),
      readJson(join(config.runtimeRoot, 'dashboard', 'state.json')).catch(
        () => null,
      ),
      readJson(join(config.runtimeRoot, 'dashboard', 'tunnel-state.json')).catch(
        () => null,
      ),
      readJson(join(config.runtimeRoot, 'ops-agent', 'tunnel-state.json')).catch(
        () => null,
      ),
      readJson(join(config.runtimeRoot, 'ops-agent', 'tunnel-config.json')).catch(
        () => null,
      ),
    ]);

  const opsAgent = serviceStatus({
    serviceId: 'ops-agent',
    pid: process.pid,
    port: config.port || null,
    startedAt: epochToIso(options.startedAt ?? Date.now()),
    lastHeartbeatAt: new Date(now()).toISOString(),
    evidence: [
      makeEvidence(
        EvidenceType.RUNTIME,
        true,
        null,
        'read-only provider active',
        now,
      ),
    ],
  });

  const [dashboardProcess, dashboardListener, dashboardHttp] = await Promise.all([
    dashboardState
      ? dependencies.probeProcess(
          { ...dashboardState, expectedName: 'node.exe' },
          { timeoutMs: config.timeoutMs },
        )
      : Promise.resolve({ state: 'unknown' }),
    dependencies.probeTcp(config.dashboardPort, { timeoutMs: config.timeoutMs }),
    dependencies.probeHttp(
      `http://127.0.0.1:${config.dashboardPort}/api/internal/health`,
      { timeoutMs: config.timeoutMs },
    ),
  ]);
  const dashboardEntries = [
    evidence(
      EvidenceType.PROCESS,
      probeStatus(dashboardProcess),
      dashboardProcess.state === 'running'
        ? null
        : dashboardProcess.state === 'unknown'
          ? ReasonCode.EVIDENCE_INSUFFICIENT
          : dashboardProcess.state === 'mismatch'
            ? ReasonCode.PROCESS_IDENTITY_MISMATCH
            : ReasonCode.PROCESS_NOT_FOUND,
      safeProcessSummary(dashboardProcess, 'node'),
      now,
    ),
    makeEvidence(
      EvidenceType.LISTENER,
      dashboardListener.ok,
      reasonForProbe(dashboardListener, ReasonCode.PORT_NOT_LISTENING),
      dashboardListener.ok
        ? `loopback port ${config.dashboardPort} is listening`
        : `loopback port ${config.dashboardPort} unavailable`,
      now,
    ),
    makeEvidence(
      EvidenceType.HTTP,
      dashboardHttp.ok,
      reasonForProbe(dashboardHttp, ReasonCode.HEALTHCHECK_FAILED),
      dashboardHttp.ok
        ? `health endpoint returned HTTP ${dashboardHttp.status}`
        : 'health endpoint unavailable',
      now,
    ),
  ];
  const dashboard = serviceStatus({
    serviceId: 'dashboard',
    pid: dashboardProcess.state === 'running' ? dashboardProcess.pid : null,
    port: config.dashboardPort,
    startedAt:
      dashboardProcess.startedAt ?? epochToIso(dashboardState?.startedAt),
    lastHeartbeatAt: dashboardHttp.ok ? new Date(now()).toISOString() : null,
    evidence: dashboardEntries,
    stoppedWhenProcessMissing: true,
  });

  let publicHealthUrl = null;
  try {
    const candidate = new URL(tunnelState?.publicUrl ?? '');
    if (candidate.protocol === 'https:' && !candidate.username && !candidate.password) {
      candidate.pathname = '/api/health';
      candidate.search = '';
      candidate.hash = '';
      publicHealthUrl = candidate.href;
    }
  } catch {}
  const [tunnelProcess, tunnelHttp] = await Promise.all([
    tunnelState
      ? dependencies.probeProcess(
          { ...tunnelState, expectedName: 'cloudflared.exe' },
          { timeoutMs: config.timeoutMs },
        )
      : Promise.resolve({ state: 'unknown' }),
    publicHealthUrl
      ? dependencies.probeHttp(publicHealthUrl, { timeoutMs: config.timeoutMs })
      : Promise.resolve({ ok: false }),
  ]);
  const tunnelEntries = [
    evidence(
      EvidenceType.PROCESS,
      probeStatus(tunnelProcess),
      tunnelProcess.state === 'running'
        ? null
        : tunnelProcess.state === 'unknown'
          ? ReasonCode.EVIDENCE_INSUFFICIENT
          : ReasonCode.PROCESS_NOT_FOUND,
      safeProcessSummary(tunnelProcess, 'cloudflared'),
      now,
    ),
    makeEvidence(
      EvidenceType.HTTP,
      tunnelHttp.ok,
      reasonForProbe(tunnelHttp, ReasonCode.HEALTHCHECK_FAILED),
      tunnelHttp.ok
        ? `public health returned HTTP ${tunnelHttp.status}`
        : 'public health unavailable',
      now,
    ),
  ];
  const tunnel = serviceStatus({
    serviceId: 'cloudflare-tunnel',
    pid: tunnelProcess.state === 'running' ? tunnelProcess.pid : null,
    startedAt: tunnelProcess.startedAt ?? epochToIso(tunnelState?.startedAt),
    lastHeartbeatAt: tunnelHttp.ok ? new Date(now()).toISOString() : null,
    evidence: tunnelEntries,
    stoppedWhenProcessMissing: true,
  });

  let adminPublicHealthUrl = null;
  try {
    const candidate = new URL(
      adminTunnelConfig?.publicUrl ?? adminTunnelState?.publicUrl ?? '',
    );
    if (candidate.protocol === 'https:' && !candidate.username && !candidate.password) {
      candidate.pathname = '/health';
      candidate.search = '';
      candidate.hash = '';
      adminPublicHealthUrl = candidate.href;
    }
  } catch {}
  const localAdminOriginUrl = config.port
    ? `http://127.0.0.1:${config.port}/health`
    : null;
  const [adminTunnelProcess, adminEdge, adminLocalOrigin] = await Promise.all([
    adminTunnelState
      ? dependencies.probeProcess(
          { ...adminTunnelState, expectedName: 'cloudflared.exe' },
          { timeoutMs: config.timeoutMs },
        )
      : Promise.resolve({ state: 'unknown' }),
    adminPublicHealthUrl
      ? dependencies.probeEdge(adminPublicHealthUrl, {
          timeoutMs: config.timeoutMs,
        })
      : Promise.resolve({
          reachable: false,
          status: null,
          authGateActive: false,
          originHealthy: false,
          timeout: false,
        }),
    localAdminOriginUrl
      ? dependencies.probeHttp(localAdminOriginUrl, {
          timeoutMs: config.timeoutMs,
        })
      : Promise.resolve({ ok: false, skipped: true }),
  ]);

  // Three independent concepts, never collapsed into one boolean:
  //  - TUNNEL: the external edge/tunnel answered (an Access challenge counts).
  //  - AUTH_GATE: the external entry is protected by the Cloudflare Access gate.
  //  - LOCAL_ORIGIN: the loopback ops-agent origin itself is healthy.
  const tunnelEntry = adminEdge.reachable
    ? makeEvidence(
        EvidenceType.TUNNEL,
        true,
        null,
        adminEdge.status === 200
          ? 'admin public edge returned HTTP 200'
          : `admin public edge reachable (HTTP ${adminEdge.status ?? 'unknown'})`,
        now,
      )
    : makeEvidence(
        EvidenceType.TUNNEL,
        false,
        adminEdge.timeout ? ReasonCode.CHECK_TIMEOUT : ReasonCode.TUNNEL_UNREACHABLE,
        'admin public edge did not answer',
        now,
      );
  const authGateEntry = !adminEdge.reachable
    ? makeEvidence(
        EvidenceType.AUTH_GATE,
        false,
        ReasonCode.AUTH_GATE_DISABLED,
        'authentication gate state cannot be confirmed without edge reachability',
        now,
        true,
      )
    : adminEdge.authGateActive
      ? makeEvidence(
          EvidenceType.AUTH_GATE,
          true,
          null,
          'Cloudflare Access challenge observed',
          now,
        )
      : makeEvidence(
          EvidenceType.AUTH_GATE,
          false,
          ReasonCode.AUTH_GATE_DISABLED,
          'admin entry answered without an authentication challenge',
          now,
        );
  const localOriginEntry = adminLocalOrigin.skipped
    ? makeEvidence(
        EvidenceType.LOCAL_ORIGIN,
        false,
        ReasonCode.EVIDENCE_INSUFFICIENT,
        'local admin origin port is not configured',
        now,
        true,
      )
    : makeEvidence(
        EvidenceType.LOCAL_ORIGIN,
        adminLocalOrigin.ok,
        reasonForProbe(adminLocalOrigin, ReasonCode.HEALTHCHECK_FAILED),
        adminLocalOrigin.ok
          ? 'local admin origin health endpoint returned HTTP 200'
          : 'local admin origin health endpoint unavailable',
        now,
      );
  const adminTunnel = serviceStatus({
    serviceId: 'ops-admin-tunnel',
    pid:
      adminTunnelProcess.state === 'running' ? adminTunnelProcess.pid : null,
    port: config.port || null,
    startedAt:
      adminTunnelProcess.startedAt ?? epochToIso(adminTunnelState?.startedAt),
    lastHeartbeatAt:
      adminEdge.reachable && adminLocalOrigin.ok
        ? new Date(now()).toISOString()
        : null,
    evidence: [
      evidence(
        EvidenceType.PROCESS,
        probeStatus(adminTunnelProcess),
        adminTunnelProcess.state === 'running'
          ? null
          : adminTunnelProcess.state === 'unknown'
            ? ReasonCode.EVIDENCE_INSUFFICIENT
            : ReasonCode.PROCESS_NOT_FOUND,
        safeProcessSummary(adminTunnelProcess, 'cloudflared'),
        now,
      ),
      tunnelEntry,
      authGateEntry,
      localOriginEntry,
    ],
    stoppedWhenProcessMissing: true,
  });

  const databaseResult = await Promise.allSettled([
    dependencies.probeTcp(config.mariaDbPort, { timeoutMs: config.timeoutMs }),
    dependencies.queryMariaDb(config, 'SELECT 1;'),
  ]);
  const databaseListener =
    databaseResult[0].status === 'fulfilled'
      ? databaseResult[0].value
      : { ok: false };
  const queryResult = databaseResult[1];
  const queryError = queryResult.status === 'rejected' ? queryResult.reason : null;
  const databaseQuery = {
    ok: queryResult.status === 'fulfilled' && queryResult.value === '1',
    unknown: queryError?.code === 'EVIDENCE_INSUFFICIENT',
    reason:
      queryError?.code === 'CHECK_TIMEOUT'
        ? ReasonCode.CHECK_TIMEOUT
        : queryError?.code === 'EVIDENCE_INSUFFICIENT'
          ? ReasonCode.EVIDENCE_INSUFFICIENT
          : ReasonCode.DATABASE_QUERY_FAILED,
  };
  const databaseEntries = [
    makeEvidence(
      EvidenceType.LISTENER,
      databaseListener.ok,
      reasonForProbe(databaseListener, ReasonCode.PORT_NOT_LISTENING),
      databaseListener.ok
        ? `loopback port ${config.mariaDbPort} is listening`
        : `loopback port ${config.mariaDbPort} unavailable`,
      now,
    ),
    makeEvidence(
      EvidenceType.DATABASE,
      databaseQuery.ok,
      databaseQuery.reason,
      databaseQuery.ok ? 'read-only query succeeded' : 'read-only query unavailable',
      now,
      databaseQuery.unknown,
    ),
  ];
  const database = serviceStatus({
    serviceId: 'mariadb',
    port: config.mariaDbPort,
    lastHeartbeatAt: databaseQuery.ok ? new Date(now()).toISOString() : null,
    evidence: databaseEntries,
  });

  const [login, character, map] = await Promise.all([
    trackedService(
      'login-server',
      findTracked(stackState, 'login'),
      config.loginPort,
      'The login-server is ready',
      config,
      dependencies,
      now,
    ),
    trackedService(
      'char-server',
      findTracked(stackState, 'char'),
      config.characterPort,
      'Connected to login-server',
      config,
      dependencies,
      now,
    ),
    trackedService(
      'map-server',
      findTracked(stackState, 'map'),
      config.mapPort,
      'Successfully logged on to Char Server',
      config,
      dependencies,
      now,
    ),
  ]);

  return [
    opsAgent,
    adminTunnel,
    dashboard,
    tunnel,
    database,
    login,
    character,
    map,
  ];
}

function providerForOwner(owner) {
  if (owner === ControlOwner.SERVER_AGENT) return RuntimeProvider.SERVER_AGENT;
  if (owner === ControlOwner.CLIENT) return RuntimeProvider.CLIENT;
  return RuntimeProvider.OPENKORE;
}

function parseOwnershipRows(output) {
  if (!output) return new Map();
  const rows = new Map();
  for (const line of output.split(/\r?\n/)) {
    const [
      accountId,
      characterId,
      characterName,
      owner,
      ownershipState,
      mode,
      revision,
      lastError,
      lastWebLoginAt,
    ] = line.split('\t');
    const key = Number(accountId);
    const accountRows = rows.get(key) ?? [];
    accountRows.push({
      accountId: key,
      characterId: Number(characterId),
      characterName,
      owner,
      ownershipState,
      mode: mode || null,
      revision: Number(revision),
      lastError: lastError || null,
      lastWebLoginAt: epochToIso(lastWebLoginAt),
    });
    rows.set(key, accountRows);
  }
  return rows;
}

async function instanceDirectories(runtimeRoot) {
  try {
    return (await readdir(join(runtimeRoot, 'instances'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^player_\d+$/.test(entry.name))
      .map((entry) => ({
        name: entry.name,
        accountId: Number(entry.name.slice('player_'.length)),
        path: join(runtimeRoot, 'instances', entry.name),
      }));
  } catch {
    return [];
  }
}

async function countCommandQueue(path) {
  try {
    return (await readdir(join(path, 'commands'), { withFileTypes: true })).filter(
      (entry) => entry.isFile() && entry.name.endsWith('.json'),
    ).length;
  } catch {
    return 0;
  }
}

export async function collectCharacters(config, options = {}) {
  const now = options.now ?? Date.now;
  const query = options.queryMariaDb ?? queryMariaDb;
  const processProbe = options.probeProcess ?? probeProcess;
  const instances = await instanceDirectories(config.runtimeRoot);
  if (!instances.length) return { characters: [], warnings: [] };
  const accountIds = instances.map((instance) => instance.accountId).join(',');
  let ownershipRows;
  try {
    let output;
    try {
      output = await query(
        config,
        `SELECT c.account_id,c.char_id,c.name,COALESCE(s.control_owner,'OPENKORE'),COALESCE(s.ownership_state,'OPENKORE'),COALESCE(s.agent_mode,''),COALESCE(s.revision,0),COALESCE(s.last_error_code,''),COALESCE(w.last_web_login_at,0) FROM \`char\` c LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id AND s.account_id=c.account_id LEFT JOIN web_account_activity w ON w.account_id=c.account_id WHERE c.account_id IN (${accountIds}) ORDER BY c.account_id,c.char_num;`,
      );
    } catch {
      output = await query(
        config,
        `SELECT c.account_id,c.char_id,c.name,COALESCE(s.control_owner,'OPENKORE'),COALESCE(s.ownership_state,'OPENKORE'),COALESCE(s.agent_mode,''),COALESCE(s.revision,0),COALESCE(s.last_error_code,'') FROM \`char\` c LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id AND s.account_id=c.account_id WHERE c.account_id IN (${accountIds}) ORDER BY c.account_id,c.char_num;`,
      );
    }
    ownershipRows = parseOwnershipRows(output);
  } catch {
    return {
      characters: [],
      warnings: [ReasonCode.EVIDENCE_INSUFFICIENT],
    };
  }

  const characters = [];
  const warnings = [];
  for (const instance of instances) {
    const [status, trackedState] = await Promise.all([
      readJson(join(instance.path, 'status.json')).catch(() => null),
      readJson(join(instance.path, 'state.json')).catch(() => null),
    ]);
    const accountCharacters = ownershipRows.get(instance.accountId) ?? [];
    const ownership =
      accountCharacters.find((row) => row.characterName === status?.name) ??
      (accountCharacters.length === 1 ? accountCharacters[0] : null);
    if (!ownership) {
      warnings.push(`OWNERSHIP_MISSING:${instance.accountId}`);
      continue;
    }
    const processResult = trackedState
      ? await processProbe(
          {
            ...trackedState,
            path: join(config.runtimeRoot, 'openkore', 'start.exe'),
            expectedName: 'start.exe',
          },
          { timeoutMs: config.timeoutMs },
        )
      : { state: 'missing' };
    const lifecycle =
      processResult.state === 'running'
        ? RuntimeLifecycle.ACTIVE
        : processResult.state === 'unknown'
          ? RuntimeLifecycle.UNKNOWN
          : RuntimeLifecycle.STOPPED;
    const heartbeat = epochToIso(status?.updatedAt);
    const stale =
      !heartbeat || now() - Number(status.updatedAt) > config.staleHeartbeatMs;
    const ownershipConflict =
      lifecycle === RuntimeLifecycle.ACTIVE &&
      ownership.owner === ControlOwner.SERVER_AGENT &&
      !stale;
    const lastErrorCode = ownershipConflict
      ? ReasonCode.OWNERSHIP_CONFLICT
      : lifecycle === RuntimeLifecycle.ACTIVE && stale
        ? ReasonCode.STALE_HEARTBEAT
        : lifecycle === RuntimeLifecycle.UNKNOWN
          ? ReasonCode.EVIDENCE_INSUFFICIENT
        : null;
    const mode = ownership.owner === ControlOwner.OPENKORE ? null : ownership.mode;
    const runtimeActivity = deriveRuntimeActivity(lifecycle, status, stale);
    const trackedStartedAt = Number(trackedState?.startedAt);
    const actualStartedAt = Date.parse(processResult.startedAt);
    const processIdentityVerified =
      processResult.pathMatched === true &&
      Number.isFinite(trackedStartedAt) &&
      Number.isFinite(actualStartedAt) &&
      Math.abs(trackedStartedAt - actualStartedAt) <= 10_000;
    const stopAllowed =
      lifecycle === RuntimeLifecycle.ACTIVE &&
      ownership.owner === ControlOwner.OPENKORE &&
      ownership.ownershipState === OwnershipState.OPENKORE &&
      processResult.state === 'running' &&
      processIdentityVerified;
    characters.push(
      assertCharacterRuntimeStatus({
        schemaVersion: OPS_API_VERSION,
        accountId: ownership.accountId,
        characterId: ownership.characterId,
        characterName: ownership.characterName,
        owner: ownership.owner,
        ownershipState: ownership.ownershipState,
        provider: providerForOwner(ownership.owner),
        lifecycle,
        activity: runtimeActivity.activity,
        activityDetail: runtimeActivity.detail,
        mode,
        map: status?.map ?? null,
        lastWebLoginAt: ownership.lastWebLoginAt,
        lastCombatAt: combatTimestamp(ownership.accountId, lifecycle, status),
        lastHeartbeatAt: heartbeat,
        revision: ownership.revision,
        commandQueueDepth: await countCommandQueue(instance.path),
        routeFailureCount: Number(status?.routeFailureCount ?? 0),
        lastErrorCode,
        actionAllowed: stopAllowed,
        capabilities: stopAllowed ? stoppableCapabilities : readOnlyCapabilities,
      }),
    );
  }
  return { characters, warnings };
}

export function summarizeServices(services, characters) {
  const serviceCounts = Object.fromEntries(
    Object.values(ServiceState).map((state) => [
      state,
      services.filter((service) => service.state === state).length,
    ]),
  );
  return {
    serviceCounts,
    characterCount: characters.length,
    activeCharacterCount: characters.filter(
      (character) => character.lifecycle === RuntimeLifecycle.ACTIVE,
    ).length,
    stoppedCharacterCount: characters.filter(
      (character) => character.lifecycle === RuntimeLifecycle.STOPPED,
    ).length,
    attentionCharacterCount: characters.filter(
      (character) => character.lastErrorCode != null,
    ).length,
    staleCharacterCount: characters.filter(
      (character) => character.lastErrorCode === ReasonCode.STALE_HEARTBEAT,
    ).length,
    ownershipConflictCount: characters.filter(
      (character) => character.lastErrorCode === ReasonCode.OWNERSHIP_CONFLICT,
    ).length,
  };
}

export const __test = Object.freeze({
  deriveState,
  parseOwnershipRows,
  deriveRuntimeActivity,
});
