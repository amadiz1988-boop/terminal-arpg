const interval = (marks, start, end) => {
  const a = marks?.[start], b = marks?.[end];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (b < a) throw new Error(`NON_MONOTONIC_TIMING:${start}:${end}`);
  return b - a;
};

export function actionSegments(record) {
  const marks = record.marks ?? {};
  // The final exchange's marks do not describe an entire multi-request action.
  const single = (record.requestTimings?.length ?? 1) <= 1;
  return {
    sendToReceive: single ? interval(marks, 'client_send', 'server_receive') : null,
    serverProcessing: single ? interval(marks, 'server_receive', 'server_response') : null,
    returnAndParse: single ? interval(marks, 'server_response', 'client_parse') : null,
    stateUpdate: interval(marks, Number.isFinite(marks.authoritative_readback) ? 'authoritative_readback' :
      Number.isFinite(marks.command_confirm) ? 'command_confirm' : 'client_parse', 'state_update'),
    serverGenerate: interval(marks, 'client_send', 'server_generate'),
    eventDelivery: interval(marks, 'server_generate', 'transport'),
    eventParse: interval(marks, 'transport', 'client_parse'),
    commandConfirmation: interval(marks, 'client_parse', 'command_confirm'),
    authoritativeReadback: interval(marks, 'command_confirm', 'authoritative_readback'),
    total: interval(marks, 'client_send', 'state_update'),
  };
}

export async function collectLatencySamples(runSample) {
  const records = [];
  // Match the tooling latency command's 20 independent samples; retain failures, never retry.
  for (let sample = 0; sample < 20; sample++) records.push(await runSample());
  return records;
}

export function percentiles(values) {
  if (values.some(value => !Number.isFinite(value) || value < 0)) throw new Error('INVALID_LATENCY_SAMPLE');
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, p50Ms: null, p95Ms: null, maxMs: null };
  const nearestRank = p => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
  return { count: sorted.length, p50Ms: nearestRank(0.5), p95Ms: nearestRank(0.95), maxMs: sorted.at(-1) };
}

/** @param {Array<any>} records
 * @param {{thresholds?: Record<string, any>, mode?: string, sourceDigest?: string, deployedSha?: string|null, measuredAt?: string}} options */
export function latencyReport(records, { thresholds = { total: { p95Ms: 150 } }, mode = 'mock',
  sourceDigest, deployedSha = null, measuredAt = new Date().toISOString() } = {}) {
  const groups = new Map();
  for (const record of records) {
    const key = `${record.actionId}:${record.name ?? ''}`;
    if (!groups.has(key)) groups.set(key, { actionId: record.actionId, name: record.name ?? record.actionId,
      evidence: record.evidence, samples: [], failures: [], segments: Object.fromEntries(Object.keys(actionSegments({})).map(stage => [stage, []])) });
    const group = groups.get(key);
    if (!['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(record.result)) {
      group.failures.push({ transition: record.firstBrokenTransition, reason: record.reason, result: record.result });
      continue;
    }
    const segments = actionSegments(record);
    group.samples.push(segments);
    for (const [stage, value] of Object.entries(segments)) {
      if (!group.segments[stage]) group.segments[stage] = [];
      if (value != null) group.segments[stage].push(value);
    }
    group.requests ??= new Map();
    for (const request of record.requestTimings ?? []) {
      const key = `${request.index}:${request.method}:${request.url}`;
      if (!group.requests.has(key)) group.requests.set(key, { index: request.index, method: request.method, url: request.url,
        sendToReceive: [], serverProcessing: [], returnAndParse: [], clientRoundTrip: [] });
      const current = group.requests.get(key);
      for (const [segment, start, end] of [['sendToReceive', 'clientSendMs', 'serverReceiveMs'],
        ['serverProcessing', 'serverReceiveMs', 'serverResponseMs'], ['returnAndParse', 'responseReceivedMs', 'parsedMs'],
        ['clientRoundTrip', 'clientSendMs', 'parsedMs']]) {
        const elapsed = interval(request, start, end);
        if (elapsed != null) current[segment].push(elapsed);
      }
    }
  }
  const actions = [], warnings = [];
  for (const group of groups.values()) {
    const segments = Object.fromEntries(Object.entries(group.segments).map(([stage, samples]) =>
      [stage, { ...percentiles(samples), samplesMs: [...samples] }]));
    const missing = Object.entries(segments).filter(([, stats]) => stats.count === 0).map(([stage]) => stage);
    for (const [stage, limits] of Object.entries({ ...thresholds, ...thresholds.actions?.[group.name] })) {
      if (stage === 'actions') continue;
      if (!segments[stage]) throw new Error(`UNKNOWN_LATENCY_STAGE:${stage}`);
      for (const [metric, limit] of Object.entries(limits)) {
        if (!['p50Ms', 'p95Ms', 'maxMs'].includes(metric) || !Number.isFinite(limit) || limit < 0)
          throw new Error('INVALID_LATENCY_THRESHOLD');
        const actual = segments[stage][metric];
        if (actual != null && actual > limit) warnings.push({ name: group.name, actionId: group.actionId,
          stage, metric, actualMs: actual, thresholdMs: limit, excessMs: actual - limit });
      }
    }
    actions.push({ actionId: group.actionId, name: group.name, evidence: group.evidence,
      requests: [...(group.requests?.values() ?? [])].map(r => ({ index: r.index, method: r.method, url: r.url,
        segments: Object.fromEntries(['sendToReceive', 'serverProcessing', 'returnAndParse', 'clientRoundTrip'].map(s =>
          [s, { ...percentiles(r[s]), samplesMs: [...r[s]] }])) })),
      sampleCount: group.samples.length, failures: group.failures, segments, notMeasured: missing,
      timingScope: mode === 'live' ? 'CLIENT_CLOCK; server receive/processing NOT_MEASURED without authoritative trace'
        : 'IN_PROCESS_SOURCE_CLIENT_MOCK_SERVER; production latency NOT_MEASURED' });
  }
  const failures = actions.flatMap(a => a.failures);
  return { schema: 'player-action-latency-v1', result: failures.length ? 'FAIL' :
    !actions.length || actions.some(a => !a.sampleCount) ? 'NOT_MEASURED' : warnings.length ? 'LATENCY_WARNING' : 'MEASURED',
    timingVersion: 3, mode, sourceDigest, deployedSha, measuredAt, thresholds, actions, warnings,
    productionLatency: mode === 'live' ? 'READ_ONLY_ACTIONS_ONLY' : 'NOT_MEASURED' };
}

export function latencyTrend(current, previous, { ratio = 1.2, absoluteMs = 20 } = {}) {
  if (!Number.isFinite(ratio) || ratio < 1 || !Number.isFinite(absoluteMs) || absoluteMs < 0)
    throw new Error('INVALID_TREND_THRESHOLD');
  if (current.mode !== previous.mode) return { result: 'NOT_COMPARABLE', reason: 'SOURCE_AND_LIVE_CANNOT_BE_MIXED', warnings: [] };
  if (current.timingVersion !== previous.timingVersion)
    return { result: 'NOT_COMPARABLE', reason: 'TIMING_BOUNDARY_CHANGED', warnings: [] };
  if (!current.actions?.length || !previous.actions?.length || current.actions.some(a => a.failures?.length) ||
      previous.actions.some(a => a.failures?.length))
    return { result: 'NOT_COMPARABLE', reason: 'MEASUREMENTS_INCOMPLETE', warnings: [] };
  const warnings = [], newlyMeasured = [], notComparable = [];
  for (const action of current.actions) {
    const before = previous.actions.find(a => a.actionId === action.actionId && a.name === action.name && a.evidence === action.evidence);
    if (!before) { newlyMeasured.push(action.name); continue; }
    for (const [stage, statistics] of Object.entries(action.segments)) {
      if (stage === 'stateUpdate' && current.timingVersion !== previous.timingVersion) {
        notComparable.push({ name: action.name, stage, reason: 'TIMING_BOUNDARY_CHANGED' }); continue;
      }
      const old = before.segments[stage]?.p95Ms, actual = statistics.p95Ms;
      if (old == null || actual == null) { notComparable.push({ name: action.name, stage }); continue; }
      const difference = actual - old;
      if (difference > absoluteMs && actual > old * ratio) warnings.push({ name: action.name, stage,
        previousMs: old, currentMs: actual, slowerByMs: difference, ratio: old === 0 ? null : actual / old });
    }
  }
  return { schema: 'player-action-latency-trend-v1', result: warnings.length ? 'REGRESSION_WARNING' :
    notComparable.length || newlyMeasured.length ? 'PARTIAL_COMPARISON' : 'NO_MEASURED_REGRESSION',
    evidence: current.mode === 'live' ? 'LIVE_READ_ONLY' : 'SOURCE_MOCK_ONLY',
    currentSha: current.deployedSha, previousSha: previous.deployedSha, ratio, absoluteMs,
    warnings, newlyMeasured, notComparable };
}

/** @param {any} protocol @param {any} latency @param {any} trend */
export function plainSummary(protocol, latency, trend = null) {
  const lines = ['# 玩家操作測試一頁摘要', '', `測試層：${latency?.mode === 'live' ? '正式環境唯讀' : '源碼 client ＋ mock 伺服器'}`,
    `動作涵蓋：${protocol?.coverage?.covered ?? 0}／${protocol?.coverage?.total ?? 0}；未涵蓋 ${protocol?.coverage?.uncovered?.length ?? 0}。`,
    `協定結果：${protocol?.result ?? '未量測'}。正式環境寫入：${protocol?.productionWrites ?? 0}。`, '',
    '| 動作 | 壞掉的位置 | 完整來回 p95 | 慢在哪段 |', '|---|---|---|---|'];
  const priority = action => action.failures.length ? 0 : latency.warnings.some(w => w.actionId === action.actionId) ||
    trend?.warnings?.some(w => w.name === action.name) ? 1 : 2;
  const actions = [...(latency?.actions ?? [])].sort((a, b) => priority(a) - priority(b));
  for (const action of actions.slice(0, 15)) {
    const failure = action.failures[0];
    const warnings = latency.warnings.filter(w => w.actionId === action.actionId);
    lines.push(`| ${action.name.replaceAll('|', '/')} | ${failure ? `${failure.transition}: ${failure.reason}` : '已測範圍通過'} | ` +
      `${action.segments.total?.p95Ms == null ? '未量測' : action.segments.total.p95Ms.toFixed(2) + ' ms'} | ` +
      `${warnings.length ? warnings.map(w => `${w.stage} 超出 ${w.excessMs.toFixed(2)} ms`).join('；') : '已量測區段未超門檻'} |`);
  }
  if (actions.length > 15) lines.push(`其餘 ${actions.length - 15} 個動作見完整 JSON；本頁優先列出失敗與超標。`);
  lines.push('', `退化警告：${trend?.warnings?.length ?? 0}。`);
  for (const warning of (trend?.warnings ?? []).slice(0, 5))
    lines.push(`${warning.name} 的 ${warning.stage} 比上次慢 ${warning.slowerByMs.toFixed(2)} ms。`);
  lines.push('未量測項目保持留白；源碼測試耗時不代表玩家真實延遲。完整缺口與原始 timing 見 JSON。');
  return lines.join('\n') + '\n';
}
