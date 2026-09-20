import { actionLabel, actionLabels } from './web-experience/action-labels.mjs';

export const DIAGNOSTIC_STATUSES = Object.freeze([
  'PASS', 'FAIL', 'PARTIAL', 'DEGRADED', 'BLOCKED', 'NO_EVIDENCE',
  'STALE_EVIDENCE', 'NOT_SUPPORTED',
]);

const STALENESS_WINDOWS = Object.freeze({
  interactive: 15 * 60_000,
  background: 60 * 60_000,
  runtime: 60_000,
});

const functionSpec = (functionKey, zhTWLabel, category, options = {}) => ({
  functionKey,
  zhTWLabel,
  category,
  mutating: options.mutating === true,
  readOnly: options.mutating !== true,
  expectedActionKeys: Object.freeze([...(options.expectedActionKeys ?? [])]),
  expectedApi: Object.freeze([...(options.expectedApi ?? [])]),
  terminalSuccessCondition: options.terminalSuccessCondition ?? 'authoritative terminal evidence',
  evidenceSource: Object.freeze([...(options.evidenceSource ?? ['RATHENA_NATIVE', 'PA_EVENT_LEDGER', 'WEB_EXPERIENCE_RUM'])]),
  stalenessWindowMs: options.stalenessWindowMs ?? STALENESS_WINDOWS.interactive,
  diagnosticImportance: options.diagnosticImportance ?? 'NORMAL',
});

// This is the one diagnostic registry. Web Experience labels remain the source
// for action names; the entries below only add the diagnostic function contract.
export const FUNCTION_REGISTRY = Object.freeze([
  functionSpec('CHARACTER_ENTRY', '進入角色', 'CHARACTER', { expectedActionKeys: ['character_select', 'enter_game'], expectedApi: ['/api/session?view=entry'], terminalSuccessCondition: '角色入口 read model 可讀且 authoritative character state 已收斂', diagnosticImportance: 'HIGH' }),
  functionSpec('INVENTORY_LOAD', '載入背包', 'INVENTORY', { expectedActionKeys: ['inventory_open'], expectedApi: ['/api/state?interest=INVENTORY_PAGE'], terminalSuccessCondition: '背包 authoritative revision 與項目資料可見', diagnosticImportance: 'HIGH' }),
  functionSpec('QUEST_OPEN', '開啟任務', 'QUEST', { expectedActionKeys: ['quest_open'], expectedApi: ['/api/state?interest=QUEST_PAGE'], terminalSuccessCondition: '任務列表與 authoritative quest state 可見', diagnosticImportance: 'HIGH' }),
  functionSpec('START_FARM', '開始指定掛機', 'AUTOMATION', { mutating: true, expectedActionKeys: ['automation_start'], expectedApi: ['/api/automation', '/api/ro/agents/{charId}/commands'], terminalSuccessCondition: 'SERVER_AGENT command confirmed 且 PA_STATE 進入掛機狀態', evidenceSource: ['BROWSER', 'API', 'CONTROLLER', 'COMMAND_DISPATCH', 'RATHENA_NATIVE', 'PA_EVENT_LEDGER'], diagnosticImportance: 'CRITICAL' }),
  functionSpec('STOP_FARM', '停止指定掛機', 'AUTOMATION', { mutating: true, expectedActionKeys: ['automation_stop'], expectedApi: ['/api/automation'], terminalSuccessCondition: 'stop_farm confirmed 且 PA_STATE 回到待機', diagnosticImportance: 'HIGH' }),
  functionSpec('CHANGE_FARM_MAP', '更換掛機地圖', 'ROUTING', { mutating: true, expectedActionKeys: ['farm_map_switch'], expectedApi: ['/api/automation', '/api/state'], terminalSuccessCondition: 'route 完成、目標地圖 authoritative 到達且掛機目標收斂', evidenceSource: ['BROWSER', 'API', 'CONTROLLER', 'RATHENA_NATIVE', 'PA_EVENT_LEDGER', 'ROUTE_PLANNER'], diagnosticImportance: 'CRITICAL' }),
  functionSpec('USE_FLY_WING', '使用蒼蠅翅膀', 'RELOCATION', { mutating: true, expectedActionKeys: ['item_use'], expectedApi: ['/api/item-action'], terminalSuccessCondition: 'rAthena item use 成功且位置變更事件可見', diagnosticImportance: 'HIGH' }),
  functionSpec('USE_BUTTERFLY_WING', '使用蝴蝶翅膀', 'RELOCATION', { mutating: true, expectedActionKeys: ['item_use'], expectedApi: ['/api/item-action'], terminalSuccessCondition: 'rAthena item use 成功且回存點位置事件可見', diagnosticImportance: 'HIGH' }),
  functionSpec('SUPPLY_RETURN', '補給返回', 'SUPPLY', { mutating: true, expectedActionKeys: ['automation_start'], expectedApi: ['/api/automation'], terminalSuccessCondition: 'supply route、服務事件與返回掛機地事件全部 confirmed', evidenceSource: ['RATHENA_NATIVE', 'PA_EVENT_LEDGER', 'ROUTE_PLANNER'], diagnosticImportance: 'CRITICAL' }),
  functionSpec('COMBAT_TARGET', '戰鬥目標', 'COMBAT', { expectedActionKeys: ['target_change_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: 'authoritative target event 可見', diagnosticImportance: 'HIGH' }),
  functionSpec('COMBAT_ATTACK', '戰鬥攻擊', 'COMBAT', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: 'MONSTER_ATTACK event 可見', diagnosticImportance: 'HIGH' }),
  functionSpec('COMBAT_HIT', '戰鬥命中', 'COMBAT', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: 'MONSTER_HIT event 可見', diagnosticImportance: 'HIGH' }),
  functionSpec('COMBAT_KILL', '戰鬥擊殺', 'COMBAT', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: 'MONSTER_KILL event 可見', diagnosticImportance: 'CRITICAL' }),
  functionSpec('LOOT', '拾取戰利品', 'COMBAT', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: 'LOOT_ACQUIRED event 可見', diagnosticImportance: 'HIGH' }),
  functionSpec('COMBAT_LOG', '戰鬥紀錄', 'COMBAT', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/events', '/api/combat-stream'], terminalSuccessCondition: '戰鬥事件 ledger 可讀', diagnosticImportance: 'NORMAL' }),
  functionSpec('FARM_STATS', '掛機統計', 'AUTOMATION', { expectedActionKeys: ['combat_state_visible'], expectedApi: ['/api/state'], terminalSuccessCondition: 'PA farm stats 與事件 ledger 可讀', diagnosticImportance: 'HIGH' }),
  functionSpec('WORLD_MAP', '世界地圖', 'MAP', { expectedActionKeys: ['minimap_open', 'minimap_freshness'], expectedApi: ['/api/ro/maps', '/api/live-position'], terminalSuccessCondition: '地圖資料與 authoritative marker 可見', diagnosticImportance: 'NORMAL' }),
]);

export const TRACE_LAYERS = Object.freeze([
  'BROWSER', 'API', 'AUTH', 'OWNERSHIP', 'CONTROLLER', 'COMMAND_DISPATCH',
  'NATIVE_RECEIVE', 'NATIVE_ACCEPT', 'PA_STATE', 'RATHENA_AUTHORITY',
  'EVENT_LEDGER', 'RECONCILE',
]);

const failureLayerFor = (failure) => {
  const code = String(failure?.errorCode ?? '').toLowerCase();
  if (code === 'supply_route_unavailable' || code.includes('route')) return 'CONTROLLER';
  if (code.includes('ownership') || code.includes('rollout')) return 'OWNERSHIP';
  if (Number(failure?.httpStatus) >= 500) return 'API';
  if (failure?.commandStatus === 'REJECTED') return 'CONTROLLER';
  return failure?.failureLayer ?? 'UNKNOWN';
};

export function classifyStatus({ failure = null, success = null, partial = false, blocked = false, notSupported = false, ageMs = null, stalenessWindowMs = STALENESS_WINDOWS.interactive, performanceStatus = null } = {}) {
  if (notSupported) return 'NOT_SUPPORTED';
  if (failure) return 'FAIL';
  if (blocked) return 'BLOCKED';
  if (partial) return 'PARTIAL';
  if (performanceStatus === 'DEGRADED' || performanceStatus === 'BAD') return 'DEGRADED';
  if (success === true) {
    if (Number.isFinite(ageMs) && ageMs > stalenessWindowMs) return 'STALE_EVIDENCE';
    return 'PASS';
  }
  if (Number.isFinite(ageMs) && ageMs > stalenessWindowMs) return 'STALE_EVIDENCE';
  return 'NO_EVIDENCE';
}

function finite(value) { return Number.isFinite(Number(value)) ? Number(value) : null; }
function ageOf(ts, now) { return finite(ts) === null ? null : Math.max(0, now - Number(ts)); }
function compactActionMetric(action, now) {
  if (!action) return { status: 'NO_EVIDENCE', sampleCount: 0, ageMs: null, clientP50: null, clientP95: null, serverP50: null, serverP95: null, networkP50: null, networkP95: null, frontendP50: null, frontendP95: null, successRate: null, dominantLayer: null };
  return {
    status: action.status ?? 'NO_EVIDENCE', sampleCount: Number(action.sampleCount ?? 0), ageMs: ageOf(action.lastSeenAt, now),
    clientP50: finite(action.p50), clientP95: finite(action.p95),
    serverP50: finite(action.components?.serverMs?.p50), serverP95: finite(action.components?.serverMs?.p95),
    networkP50: finite(action.components?.networkBrowserWaitMs?.p50), networkP95: finite(action.components?.networkBrowserWaitMs?.p95),
    frontendP50: finite(action.components?.frontendApplyMs?.p50), frontendP95: finite(action.components?.frontendApplyMs?.p95),
    successRate: action.successRate === null || action.successRate === undefined ? null : Number(action.successRate),
    dominantLayer: action.primaryBottleneck ?? null,
  };
}

function redactValue(value, key = '') {
  const secretKey = /(password|passwd|cookie|token|secret|credential|authorization|security.?header|database.?password)/i.test(key);
  if (secretKey) return '[REDACTED]';
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, k)]));
  return value;
}

export function redactDiagnostic(value) { return redactValue(value); }

function normalizeFailure(failure, now) {
  if (!failure) return null;
  const occurredAt = finite(failure.occurredAt);
  return {
    occurredAt,
    ageMs: ageOf(occurredAt, now),
    charId: finite(failure.charId),
    characterName: failure.characterName ?? null,
    functionKey: failure.functionKey ?? null,
    action: failure.action ?? null,
    httpStatus: finite(failure.httpStatus),
    errorCode: failure.errorCode || 'UNKNOWN',
    failureLayer: failureLayerFor(failure),
    firstBrokenTransition: failure.firstBrokenTransition ?? 'UNKNOWN',
    traceId: failure.traceId ?? null,
    evidenceSource: failure.evidenceSource ?? 'UNKNOWN',
    commandStatus: failure.commandStatus ?? null,
    controllerCommandCreated: failure.controllerCommandCreated ?? null,
    nativeReceived: failure.nativeReceived ?? null,
  };
}

function functionStatus(spec, actionMetrics, failures, now) {
  const failure = failures.find((entry) => entry.functionKey === spec.functionKey) ?? null;
  const metrics = spec.expectedActionKeys.map((key) => actionMetrics.get(key)).find(Boolean) ?? null;
  const metric = compactActionMetric(metrics, now);
  const status = classifyStatus({
    failure,
    success: false,
    ageMs: metric.ageMs,
    stalenessWindowMs: spec.stalenessWindowMs,
    performanceStatus: metric.status === 'RED' ? 'BAD' : metric.status === 'YELLOW' ? 'DEGRADED' : null,
  });
  return {
    functionKey: spec.functionKey,
    zhTWLabel: spec.zhTWLabel,
    category: spec.category,
    mutating: spec.mutating,
    readOnly: spec.readOnly,
    expectedActionKeys: spec.expectedActionKeys,
    expectedApi: spec.expectedApi,
    terminalSuccessCondition: spec.terminalSuccessCondition,
    status,
    recentSuccessAt: null,
    recentFailureAt: failure?.occurredAt ?? null,
    character: failure ? { charId: failure.charId, name: failure.characterName } : null,
    failureLayer: failure?.failureLayer ?? null,
    errorCode: failure?.errorCode ?? null,
    firstBrokenTransition: failure?.firstBrokenTransition ?? null,
    playerPerceivedP95: metric.clientP95,
    serverP95: metric.serverP95,
    networkBrowserP95: metric.networkP95,
    frontendApplyP95: metric.frontendP95,
    sampleCount: metric.sampleCount,
    successRate: metric.successRate,
    evidenceAgeMs: metric.ageMs,
    traceId: failure?.traceId ?? null,
    commandStatus: failure?.commandStatus ?? null,
    controllerCommandCreated: failure?.controllerCommandCreated ?? null,
    nativeReceived: failure?.nativeReceived ?? null,
    evidenceSource: failure?.evidenceSource ?? (metric.sampleCount > 0 ? 'Web Experience / RUM' : 'NO_EVIDENCE'),
    diagnosticImportance: spec.diagnosticImportance,
  };
}

function overallStatus({ runtimeHealth, functionMatrix, dataQuality, performance }) {
  const reasons = [];
  const criticalDown = (runtimeHealth.services ?? []).some((service) => ['Dashboard', 'DB', 'Login', 'Char', 'Map'].includes(service.name) && service.health === 'DOWN');
  const criticalFailure = functionMatrix.some((entry) => entry.status === 'FAIL' && entry.diagnosticImportance === 'CRITICAL');
  const degraded = functionMatrix.some((entry) => ['DEGRADED', 'STALE_EVIDENCE'].includes(entry.status)) || Number(dataQuality.staleCount ?? 0) > 0 || Number(dataQuality.quarantinedCount ?? 0) > 0 || performance.status === 'DEGRADED';
  if (criticalDown) { reasons.push('核心服務停止'); return { status: 'CRITICAL', reasons }; }
  if (criticalFailure) reasons.push('主要玩家功能有近期 authoritative failure');
  if (degraded) reasons.push('資料新鮮度、隔離狀態或效能存在異常');
  if (!reasons.length) reasons.push('目前沒有可證明的高嚴重度失敗');
  return { status: criticalFailure ? 'FAIL' : degraded ? 'DEGRADED' : 'HEALTHY', reasons };
}

export function buildDiagnosticReport(input = {}) {
  const now = finite(input.generatedAt) ?? Date.now();
  const telemetryActions = new Map((input.telemetry?.actions ?? []).map((action) => [action.actionId, action]));
  const failures = (input.recentFailures ?? []).map((failure) => normalizeFailure(failure, now)).filter(Boolean);
  const functionMatrix = FUNCTION_REGISTRY.map((spec) => functionStatus(spec, telemetryActions, failures, now));
  const chars = Array.isArray(input.characters) ? input.characters : [];
  const dataQuality = input.dataQuality ?? {
    characterCount: chars.length,
    liveCount: chars.filter((character) => character.freshness === 'LIVE').length,
    staleCount: chars.filter((character) => character.freshness === 'STALE').length,
    offlineCount: chars.filter((character) => character.freshness === 'OFFLINE').length,
    unknownCount: chars.filter((character) => character.freshness === 'UNKNOWN').length,
    quarantinedCount: chars.filter((character) => character.controlMode === '隔離' || character.ownershipState === 'QUARANTINED').length,
  };
  const runtimeHealth = input.runtimeHealth ?? { services: [], openKoreCount: null, dashboard: null };
  const performance = input.performance ?? { status: 'NO_EVIDENCE', webExperience: null };
  const overall = overallStatus({ runtimeHealth, functionMatrix, dataQuality, performance });
  const topFailures = functionMatrix.filter((entry) => entry.status === 'FAIL').sort((left, right) => (left.diagnosticImportance === 'CRITICAL' ? -1 : 1) - (right.diagnosticImportance === 'CRITICAL' ? -1 : 1) || Number(right.recentFailureAt ?? 0) - Number(left.recentFailureAt ?? 0)).slice(0, 10);
  const report = redactDiagnostic({
    schemaVersion: 'WEB_DIAGNOSTIC_REPORT_V1',
    generatedAt: now,
    overall: { status: overall.status, reasons: overall.reasons },
    productionVersion: input.productionVersion ?? {},
    runtimeHealth,
    functionRegistry: FUNCTION_REGISTRY,
    functionMatrix,
    recentErrors: failures.slice(0, 10),
    actionTraceSummary: { status: input.traceAdapterStatus ?? 'NOT_AVAILABLE', message: input.traceAdapterStatus === 'READY' ? null : 'Trace 尚未完整接入', layers: TRACE_LAYERS },
    performance,
    dbPool: input.dbPool ?? null,
    routeDiagnostic: input.routeDiagnostics ?? [],
    characterDataQuality: dataQuality,
    knownGaps: input.knownGaps ?? [],
    versionProvenance: input.productionVersion ?? {},
    recommendedFirstBrokenTransitions: topFailures,
    reportBounds: { maxFailures: 10, maxImportantActions: 10, maxTraceEvents: 32, defaultFormat: 'compact' },
    readOnly: true,
  });
  return { ...report, markdown: diagnosticMarkdown(report) };
}

function cell(value) { return value === null || value === undefined || value === '' ? '—' : String(value); }
function diagnosticMarkdown(report) {
  const lines = [
    'WEB_DIAGNOSTIC_REPORT',
    `GENERATED_AT = ${new Date(report.generatedAt).toISOString()}`,
    `OVERALL = ${report.overall.status}`,
    `PRODUCTION_VERSION = ${cell(report.productionVersion?.deployedGitSha ?? report.productionVersion?.dashboardSourceSha ?? 'NO_EVIDENCE')}`,
    '',
    'RUNTIME_HEALTH',
    ...((report.runtimeHealth.services ?? []).map((service) => `- ${service.name}: ${service.health} · PID ${cell(service.pid)} · listener ${cell(service.listenerCount)}`)),
    `- OpenKore count: ${cell(report.runtimeHealth.openKoreCount)}`,
    '',
    'FUNCTION_MATRIX',
    '| 功能 | 狀態 | 最近成功 | 最近失敗 | 角色 | 失敗層 | 錯誤碼 | FIRST_BROKEN_TRANSITION | 玩家 p95 | Server p95 | Evidence Age | Trace ID | 命令鏈 | 來源 |',
    '|---|---|---|---|---|---|---|---|---:|---:|---:|---|---|---|',
    ...report.functionMatrix.slice(0, 10).map((entry) => `| ${entry.zhTWLabel} | ${entry.status} | ${cell(entry.recentSuccessAt)} | ${cell(entry.recentFailureAt)} | ${cell(entry.character?.name ?? entry.character?.charId)} | ${cell(entry.failureLayer)} | ${cell(entry.errorCode)} | ${cell(entry.firstBrokenTransition)} | ${cell(entry.playerPerceivedP95)} | ${cell(entry.serverP95)} | ${cell(entry.evidenceAgeMs)} | ${cell(entry.traceId)} | ${cell(entry.commandStatus)} / Controller=${cell(entry.controllerCommandCreated)} / Native=${cell(entry.nativeReceived)} | ${cell(entry.evidenceSource)} |`),
    '',
    'RECENT_ERRORS',
    ...((report.recentErrors ?? []).map((error) => `- ${cell(error.occurredAt)} · ${cell(error.characterName)} (#${cell(error.charId)}) · ${cell(error.functionKey)} · HTTP ${cell(error.httpStatus)} · ${cell(error.errorCode)} · ${cell(error.failureLayer)} · ${cell(error.firstBrokenTransition)} · commandCreated=${cell(error.controllerCommandCreated)} · nativeReceived=${cell(error.nativeReceived)} · trace ${cell(error.traceId)} · ${cell(error.evidenceSource)}`)),
    '',
    'ACTION_TRACE_SUMMARY',
    `- H_TRACE_INTEGRATION_STATUS = ${report.actionTraceSummary.status}`,
    `- ${report.actionTraceSummary.message ?? 'H trace adapter 已接入'}`,
    '',
    'PERFORMANCE',
    `- Web Experience: ${cell(report.performance.webExperience?.status ?? report.performance.status)}`,
    `- DB pool: ${cell(report.dbPool?.status)} · active ${cell(report.dbPool?.active)} / ${cell(report.dbPool?.limit)} · idle ${cell(report.dbPool?.idle)} · waiting ${cell(report.dbPool?.waiting)}`,
    `- Event Loop p95: ${cell(report.performance.eventLoopP95)}`,
    '',
    'ROUTE_DIAGNOSTIC',
    ...((report.routeDiagnostic ?? []).map((route) => `- ${route.sourceMap} → ${route.targetMap}: farmEligible=${route.farmEligible} · relocationSupported=${route.relocationSupported} · routeFound=${route.routeFound} · reason=${route.reason}`)),
    '',
    'CHARACTER_DATA_QUALITY',
    `- count=${cell(report.characterDataQuality.characterCount)} live=${cell(report.characterDataQuality.liveCount)} stale=${cell(report.characterDataQuality.staleCount)} offline=${cell(report.characterDataQuality.offlineCount)} unknown=${cell(report.characterDataQuality.unknownCount)} quarantined=${cell(report.characterDataQuality.quarantinedCount)}`,
    '',
    'KNOWN_GAPS',
    ...((report.knownGaps ?? []).map((gap) => `- ${gap.code}: ${gap.description}`)),
    '',
    'VERSION_PROVENANCE',
    ...Object.entries(report.versionProvenance ?? {}).map(([key, value]) => `- ${key} = ${cell(value)}`),
    '',
    'RECOMMENDED_FIRST_BROKEN_TRANSITIONS',
    ...((report.recommendedFirstBrokenTransitions ?? []).map((entry, index) => `${index + 1}. ${entry.functionKey} · ${cell(entry.firstBrokenTransition)} · ${cell(entry.errorCode)}`)),
  ];
  return lines.join('\n').slice(0, 40_000);
}

export function registryUsesExistingLabels() {
  return FUNCTION_REGISTRY.every((entry) => entry.expectedActionKeys.every((key) => Object.prototype.hasOwnProperty.call(actionLabels, key) || key === 'automation_start' || key === 'automation_stop' || actionLabel(key)));
}

export const diagnosticInternals = Object.freeze({ STALENESS_WINDOWS, failureLayerFor });
