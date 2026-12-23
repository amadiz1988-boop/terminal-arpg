// G8L-211 M2: experience telemetry and latency measurement, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
const webLatencyTrace = {
  enabled: false,
  records: [],
  hiddenAt: null,
};
const webExperienceTelemetry = {
  enabled: false,
  eligible: false,
  actions: new Set(),
  deploymentId: null,
};
let minimapTelemetryLastAt = 0;
let minimapTelemetryLastPosition = null;
let minimapFreshnessTelemetryLastAt = 0;
function minimapMotionApi() {
  const api = globalThis.minimapPresence;
  return api && typeof api.updateMotionTrack === 'function' ? api : null;
}
function minimapMotionRumSnapshot() {
  const api = minimapMotionApi();
  return api
    ? {
        ...api.summarizeMotionGaps(minimapMotionGaps),
        spikeLayer: 'UNKNOWN',
        model: 'SNAPSHOT_INTERPOLATION',
        maxExtrapolationMs: api.motionConfig.maxExtrapolationMs,
      }
    : {
        count: 0,
        p50: null,
        p95: null,
        p99: null,
        max: null,
        countGt500Ms: 0,
        countGt1000Ms: 0,
        countGt2000Ms: 0,
        spikeLayer: 'UNKNOWN',
        model: 'SNAPSHOT_INTERPOLATION',
        maxExtrapolationMs: 0,
      };
}
function noteMinimapDeliveryGap(live, now) {
  const map = String(live?.map ?? '');
  const authoritativeAt = Number(
    live?.freshness?.authoritativeAt ?? live?.updatedAt,
  );
  if (!map || !Number.isFinite(authoritativeAt)) return null;
  if (
    minimapMotionLastMap === map &&
    minimapMotionLastAuthoritativeAt === authoritativeAt
  )
    return null;
  const gapMs =
    minimapMotionLastMap === map &&
    Number.isFinite(minimapMotionLastReceivedAt)
      ? Math.max(0, now - minimapMotionLastReceivedAt)
      : null;
  minimapMotionLastMap = map;
  minimapMotionLastAuthoritativeAt = authoritativeAt;
  minimapMotionLastReceivedAt = now;
  if (gapMs === null) return null;
  minimapMotionGaps.push(gapMs);
  if (minimapMotionGaps.length > 240) minimapMotionGaps.shift();
  globalThis.playerWebObservability?.record('MINIMAP', 'snapshot_gap_ms', gapMs, 'ms', { map });
  if (gapMs >= 500) globalThis.playerWebObservability?.record('MINIMAP', gapMs >= 2000 ? 'snapshot_gap_gt2000_ms' : gapMs >= 1000 ? 'snapshot_gap_gt1000_ms' : 'snapshot_gap_gt500_ms', gapMs, 'ms', { map });
  return gapMs;
}
function applyWebExperienceTelemetry(config = {}) {
  webExperienceTelemetry.enabled = config.enabled === true;
  // Canary sampling is not authentication. Anonymous entry must never post
  // to the authenticated telemetry endpoint, even when sampled by config.
  webExperienceTelemetry.eligible = authenticated && config.eligible === true;
  webExperienceTelemetry.actions = new Set(
    Array.isArray(config.actions) ? config.actions : [],
  );
  webExperienceTelemetry.deploymentId = config.deploymentId ?? null;
  globalThis.__webExperienceTelemetryConfig = { enabled: webExperienceTelemetry.enabled, eligible: webExperienceTelemetry.eligible, web: webExperienceTelemetry.deploymentId }; // web: the crash diary's page version (odin-hunt-diary.mjs deviceOf)
  if (webExperienceTelemetry.enabled && webExperienceTelemetry.eligible && !globalThis.__playerWebObservabilityInitialRouteRecorded) {
    const navigation = performance.getEntriesByType('navigation')[0];
    const routeMs = Number(navigation?.loadEventEnd || navigation?.duration);
    if (Number.isFinite(routeMs)) {
      globalThis.playerWebObservability?.record('ROUTE_NAVIGATION', 'route_complete_ms', routeMs, 'ms', { source: 'navigation_timing' });
      globalThis.__playerWebObservabilityInitialRouteRecorded = true;
    }

  }
}
function telemetryActionForInteraction(name) {
  return {
    automation_start: 'automation_start',
    automation_stop: 'automation_stop',
    quest_page_open: 'quest_open',
    inventory_open: 'inventory_open',
    stat_allocate: 'stat_allocate',
    equip_item: 'equip_item',
    unequip_item: 'unequip_item',
    use_item: 'use_item',
    npc_dialog_action: 'npc_dialog_action',
    minimap_freshness: 'minimap_freshness',
  }[name] ?? null;
}
function browserDeviceClass() {
  if (window.innerWidth <= 600) return 'mobile';
  if (window.innerWidth <= 1024) return 'tablet';
  return 'desktop';
}
function telemetryAuthorityDuration(trace) {
  const timing = trace?.requests?.at(-1)?.serverTiming ?? {};
  const stages = ['db', 'projection', 'bridge'];
  const values = stages.map((stage) => Number(timing[stage])).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

// WEB_REAL_USER_EXPERIENCE_V1: batched, bounded, fail-soft browser telemetry
// transport. Never one HTTP request per frame; telemetry never blocks gameplay.
const webExperienceTelemetryQueue = [];
const WEB_EXPERIENCE_QUEUE_LIMIT = 24;
// The telemetry endpoint enforces an 8 KiB request body cap. Batch by BYTES as
// well as count so a realistic burst can never turn into a rejected 413 batch.
const WEB_EXPERIENCE_BATCH_BYTES = 6000;
let webExperienceTelemetryQueuedBytes = 0;
let webExperienceTelemetryFlushTimer = null;
async function sendClassicTelemetry(url, options) { // 回傳送到了沒
  try {const sent = await globalThis.CommandTracking.httpModule(() => import('/http-read.mjs?v=g211-w2-f-http'),
    ({requestResponseJson}, deadline) => requestResponseJson(fetch, url, {...options, deadline, decode: null}), options);
    return sent?.response?.ok === true;
  } catch { return false; }
}
function flushWebExperienceTelemetry() {
  if (webExperienceTelemetryFlushTimer !== null) {
    clearTimeout(webExperienceTelemetryFlushTimer);
    webExperienceTelemetryFlushTimer = null;
  }
  if (!authenticated || !webExperienceTelemetry.enabled || !webExperienceTelemetry.eligible) {
    webExperienceTelemetryQueue.length = 0;
    webExperienceTelemetryQueuedBytes = 0;
    return;
  }
  if (!webExperienceTelemetryQueue.length) {
    webExperienceTelemetryQueuedBytes = 0;
    return;
  }
  const events = webExperienceTelemetryQueue.splice(0, webExperienceTelemetryQueue.length);
  webExperienceTelemetryQueuedBytes = 0;
  try {
    if (stateStreamSession?.isTaken()) return;
    void sendClassicTelemetry('/api/web-experience/telemetry', {
      method: 'POST',
      cache: 'no-store',
      keepalive: true,
      headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' },
      body: JSON.stringify({ events }),
    }).catch(() => {});
  } catch {}
}
// G8L-211: a frame that failed to render -> server safety-net miss log (every account; a write on failure only).
let pushApplyFailureReportedAt = 0;
function reportPushApplyFailure(errorCode, error) {
  if (Date.now() - pushApplyFailureReportedAt < 5_000) return; // console keeps every one; the report is throttled
  pushApplyFailureReportedAt = Date.now();
  try {
    void sendClassicTelemetry('/api/web-experience/telemetry', { method: 'POST', cache: 'no-store', keepalive: true,
      headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' }, body: JSON.stringify({ events: [{ actionId: 'state_push_apply_failed',
        success: false, errorCode, authoritySource: 'STATE_STREAM', detail: String(error?.message ?? error).slice(0, 200) }] }) }).catch(() => {});
  } catch {}
}
// G8L-211 immersive-hunt-crash／crash-report：上一頁在可見中沒有正常離開（疑似當機）時留在手機上的真機紀錄（odin-hunt-diary.mjs），每次開頁第一個有效 full 之後送一次就清掉；同上，每個帳號都送。
let huntDiaryReported = false;
// 也給手機一鍵實測（odin-fxprobe.mjs，?fxprobe=1）量完當場送那一筆
function postHuntDiag(diag) {
  return sendClassicTelemetry('/api/web-experience/telemetry', { method: 'POST', cache: 'no-store', keepalive: true,
    headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' }, body: JSON.stringify({ events: [diag] }) });
}
function reportHuntDiary() {
  if (huntDiaryReported) return;
  huntDiaryReported = true;
  import('./odin-hunt-diary.mjs').then(({ takeHuntDiary }) => {
    const diag = takeHuntDiary(globalThis.localStorage);
    if (diag) void postHuntDiag(diag);
  }).catch(() => {});
}
function payloadByteSize(payload) {
  try {
    return JSON.stringify(payload).length;
  } catch {
    return 0;
  }
}
function enqueueWebExperienceTelemetry(payload) {
  try {
    const size = payloadByteSize(payload);
    // A telemetry upload validates the session. Buffer only until explicit input/navigation.
    webExperienceTelemetryQueue.push(payload);
    webExperienceTelemetryQueuedBytes += size;
    while (webExperienceTelemetryQueue.length &&
      (webExperienceTelemetryQueue.length > WEB_EXPERIENCE_QUEUE_LIMIT ||
       webExperienceTelemetryQueuedBytes > WEB_EXPERIENCE_BATCH_BYTES))
      webExperienceTelemetryQueuedBytes -= payloadByteSize(webExperienceTelemetryQueue.shift());
  } catch {}
}
function sendWebExperienceTelemetry(event) {
  if (!webExperienceTelemetry.enabled || !webExperienceTelemetry.eligible)
    return;
  const actionId = telemetryActionForInteraction(event.name) ?? event.actionId;
  try {
    const actionDomain =
      actionId === 'automation_start' || actionId === 'automation_stop'
        ? 'FARM_STATUS'
        : actionId === 'quest_open' || actionId === 'npc_dialog_action'
          ? 'QUEST_UI'
          : actionId === 'inventory_open' || actionId === 'equip_item' || actionId === 'unequip_item' || actionId === 'use_item'
            ? 'INVENTORY'
            : actionId === 'minimap_freshness'
              ? 'MINIMAP'
              : 'BROWSER_RENDER_HEALTH';
    const duration = Number(event.durationMs);
    if (Number.isFinite(duration))
      globalThis.playerWebObservability?.record(
        actionDomain,
        'action_duration_ms',
        duration,
        'ms',
        { actionId, success: event.success === true, error: event.error === true },
      );
  } catch {}
  if (!webExperienceTelemetry.actions.has(actionId)) return;
  const metric = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  const payload = {
    actionId,
    durationMs: metric(event.durationMs),
    authorityDurationMs: metric(event.authorityDurationMs),
    visibleDurationMs: metric(event.visibleDurationMs),
    freshnessMs: metric(event.freshnessMs),
    success: event.success === true ? true : event.success === false ? false : null,
    error: event.error === true ? true : event.error === false ? false : null,
    reject: event.reject === true ? true : event.reject === false ? false : null,
    timeout: event.timeout === true ? true : event.timeout === false ? false : null,
    stale: event.stale === true ? true : event.stale === false ? false : null,
    deviceClass: browserDeviceClass(),
    authoritySource: event.authoritySource ?? 'WEB_ONLY',
    // V1 layer breakdown. Unknown fields are ignored by the legacy canary
    // pipeline and aggregated by the RUM read model.
    traceId: typeof event.traceId === 'string' ? event.traceId : null,
    requestStartedAt: metric(event.requestStartedAt),
    responseAt: metric(event.responseAt),
    authoritativeStateAt: metric(event.authoritativeStateAt),
    visibleAt: metric(event.visibleAt),
    serverMs: metric(event.serverMs),
    playerPerceivedMs: metric(event.playerPerceivedMs),
    errorCode: /^[A-Z0-9_]{1,64}$/.test(String(event.errorCode ?? ''))
      ? String(event.errorCode)
      : null,
  };
  enqueueWebExperienceTelemetry(payload);
}

// Shared Player Web interaction trace. Every V1 action uses this helper so
// request RTT / server / state convergence / render stay comparable.
const experienceTraceActions = new Set([
  'stat_allocate',
  'equip_item',
  'unequip_item',
  'use_item',
  'npc_dialog_action',
  'minimap_freshness',
]);
function beginExperienceTrace(actionId) {
  if (!experienceTraceActions.has(actionId)) return null;
  return {
    actionId,
    interactionId: crypto.randomUUID(),
    traceId: crypto.randomUUID(),
    captureRequests: true,
    requests: [],
    startedAt: performance.now(),
    requestStartedAt: null,
    responseAt: null,
    authoritativeStateAt: null,
    visibleAt: null,
    serverMs: null,
    errorCode: null,
  };
}
function markExperienceRequest(trace) {
  if (!trace || trace.requestStartedAt !== null) return trace;
  trace.requestStartedAt = performance.now();
  return trace;
}
function experienceServerMs(trace) {
  const timing = trace?.requests?.at(-1)?.serverTiming ?? {};
  const app = Number(timing.app);
  if (Number.isFinite(app)) return app;
  return telemetryAuthorityDuration(trace);
}
function markExperienceResponse(trace) {
  if (!trace || trace.responseAt !== null) return trace;
  const last = trace.requests?.at(-1);
  trace.responseAt = performance.now();
  trace.serverMs = experienceServerMs(trace);
  // Prefer the real fetch start over the click time so request RTT excludes
  // any local queue wait.
  if (Number.isFinite(last?.requestStartMs))
    trace.requestStartedAt = trace.startedAt + last.requestStartMs;
  return trace;
}
function markExperienceAuthoritative(trace) {
  if (!trace || trace.authoritativeStateAt !== null) return trace;
  if (trace.responseAt === null) markExperienceResponse(trace);
  trace.authoritativeStateAt = performance.now();
  return trace;
}
async function settleExperienceTrace(trace, options = {}) {
  if (!trace) return;
  try {
    if (trace.requestStartedAt === null) trace.requestStartedAt = trace.startedAt;
    if (trace.responseAt === null) trace.responseAt = trace.requestStartedAt;
    if (trace.authoritativeStateAt === null)
      trace.authoritativeStateAt = trace.responseAt;
    if (trace.visibleAt === null)
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    if (trace.visibleAt === null) trace.visibleAt = performance.now();
    const perceived = trace.visibleAt - trace.startedAt;
    const success =
      options.success === true ? true : options.success === false ? false : null;
    sendWebExperienceTelemetry({
      actionId: trace.actionId,
      traceId: trace.traceId,
      requestStartedAt: trace.requestStartedAt - trace.startedAt,
      responseAt: trace.responseAt - trace.startedAt,
      authoritativeStateAt: trace.authoritativeStateAt - trace.startedAt,
      visibleAt: perceived,
      serverMs: trace.serverMs,
      durationMs: perceived,
      visibleDurationMs: perceived,
      authorityDurationMs: trace.serverMs,
      playerPerceivedMs: perceived,
      freshnessMs: Number.isFinite(Number(options.freshnessMs))
        ? Number(options.freshnessMs)
        : null,
      success,
      error: success === false ? true : null,
      reject: options.reject === true ? true : null,
      timeout: options.timeout === true ? true : null,
      stale: options.stale === true ? true : null,
      errorCode: options.errorCode ?? trace.errorCode ?? null,
      authoritySource: options.authoritySource ?? 'RATHENA_NATIVE',
    });
  } catch {}
}

// Bounded MutationObserver probe: only a visible render, not a fetch resolution, signals success; no polling.
function observeVisibleChange(node, timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (!node || typeof MutationObserver !== 'function') {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (observed) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(observed);
    };
    const observer = new MutationObserver(() => finish(true));
    const timer = setTimeout(
      () => finish(false),
      Math.max(250, Number(timeoutMs) || 3000),
    );
    observer.observe(node, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
  });
}
function beginLatencyInteraction(name, options = {}) {
  return {
    interactionId: crypto.randomUUID(),
    name,
    startedAt: Number(options.startedAt ?? performance.now()),
    wallStartedAt: Date.now(),
    requests: [],
    metadata: { ...(options.metadata ?? {}) },
  };
}
function parseServerTiming(value) {
  return Object.fromEntries(
    String(value ?? '')
      .split(',')
      .map((entry) => {
        const name = entry.trim().match(/^([a-z][a-z0-9_-]*)/i)?.[1];
        const duration = Number(entry.match(/;dur=([0-9.]+)/i)?.[1]);
        return name && Number.isFinite(duration) ? [name, duration] : null;
      })
      .filter(Boolean),
  );
}
function latencyAssetGroup(pathname) {
  if (pathname.startsWith('/api/')) return 'api';
  if (/world-map/i.test(pathname)) return 'world-map';
  if (/\.(?:css|js)$/i.test(pathname)) return 'js-css';
  if (pathname.startsWith('/ro/client/')) return 'game-assets';
  return 'first-screen';
}
function latencyResourcesSince(startedAt) {
  const groups = {};
  for (const entry of performance.getEntriesByType('resource')) {
    if (entry.startTime < startedAt) continue;
    const pathname = new URL(entry.name, location.href).pathname;
    const group = latencyAssetGroup(pathname);
    const summary = groups[group] ?? {
      count: 0,
      durationMs: 0,
      transferBytes: 0,
      decodedBytes: 0,
    };
    summary.count += 1;
    summary.durationMs += Number(entry.duration ?? 0);
    summary.transferBytes += Number(entry.transferSize ?? 0);
    summary.decodedBytes += Number(entry.decodedBodySize ?? 0);
    groups[group] = summary;
  }
  return groups;
}
async function completeLatencyInteraction(trace, metadata = {}) {
  if (!trace) return;
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  const actionId = telemetryActionForInteraction(trace.name);
  sendWebExperienceTelemetry({
    name: trace.name,
    actionId,
    durationMs: performance.now() - trace.startedAt,
    visibleDurationMs: performance.now() - trace.startedAt,
    authorityDurationMs: telemetryAuthorityDuration(trace),
    success: metadata.success,
    error: metadata.error,
    reject: metadata.reject,
    timeout: metadata.timeout,
    stale: metadata.stale,
    freshnessMs: metadata.freshnessMs,
    authoritySource: metadata.authoritySource,
  });
  if (!webLatencyTrace.enabled) return;
  const navigation = performance.getEntriesByType('navigation')[0],
    record = {
    interactionId: trace.interactionId,
    name: trace.name,
    wallStartedAt: trace.wallStartedAt,
    actionToVisibleMs: performance.now() - trace.startedAt,
    requests: trace.requests,
    resources: latencyResourcesSince(trace.startedAt),
    navigation:
      trace.name === 'initial_entry' && navigation
        ? {
            requestStartMs: navigation.requestStart,
            responseStartMs: navigation.responseStart,
            responseEndMs: navigation.responseEnd,
            domInteractiveMs: navigation.domInteractive,
            domContentLoadedMs: navigation.domContentLoadedEventEnd,
            loadCompleteMs: navigation.loadEventEnd,
            transferBytes: Number(navigation.transferSize ?? 0),
            decodedBytes: Number(navigation.decodedBodySize ?? 0),
          }
        : undefined,
    metadata: { ...trace.metadata, ...metadata },
  };
  webLatencyTrace.records.push(record);
  if (webLatencyTrace.records.length > 200)
    webLatencyTrace.records.splice(0, webLatencyTrace.records.length - 200);
}
