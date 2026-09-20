import assert from "node:assert/strict";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import {
  buildWebExperienceActionDetail,
  buildWebExperienceSummary,
  compareTrend,
  computePainScore,
  createTelemetryAggregator,
  createTelemetrySampler,
  evaluateFreshness,
  evaluateRootCauseHints,
  evaluateTrafficLight,
  validateTelemetryEvent,
} from "./telemetry-aggregator.mjs";

const registry = JSON.parse(
  fs.readFileSync(new URL("./action-registry.json", import.meta.url), "utf8"),
);
const baseMs = Date.parse("2026-09-15T00:00:00.000Z");

function timestamp(ms) {
  return new Date(ms).toISOString();
}

function event(actionId, overrides = {}) {
  const action = registry.actions.find((candidate) => candidate.actionId === actionId);
  if (!action) throw new Error("missing fixture action " + actionId);
  return {
    actionId,
    category: action.category,
    timestamp: timestamp(baseMs),
    durationMs: 180,
    authorityDurationMs: 120,
    visibleDurationMs: 180,
    freshnessMs: 120,
    success: true,
    error: false,
    reject: false,
    timeout: false,
    stale: false,
    anonymousKey: "anon_fixture",
    deviceClass: "desktop",
    deploymentId: "fixture-A",
    authoritySource: "OPENKORE_BRIDGE",
    ...overrides,
  };
}

function localPercentile(values, rank) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(rank * sorted.length) - 1)];
}

function measure(fn, repetitions = 20) {
  const samples = [];
  for (let index = 0; index < repetitions; index += 1) {
    const started = performance.now();
    fn();
    samples.push(performance.now() - started);
  }
  return {
    p95: Number(localPercentile(samples, 0.95).toFixed(3)),
    max: Number(Math.max(...samples).toFixed(3)),
  };
}

function assertContract() {
  // 25 canonical observatory actions + 5 WEB_REAL_USER_EXPERIENCE_V1 slice
  // actions (equip_item, unequip_item, use_item, npc_dialog_action,
  // minimap_freshness). stat_allocate already existed.
  assert.equal(registry.actions.length, 30);
  assert.equal(new Set(registry.actions.map((action) => action.category)).size, 7);
  assert.equal(registry.stateFreshnessDomains.length, 6);
  const valid = validateTelemetryEvent(event("stat_allocate"), registry);
  assert.equal(valid.ok, true);
  assert.equal(valid.event.durationMs, 180);
  assert.equal(valid.event.category, "CHARACTER");
  const missing = validateTelemetryEvent(
    {
      actionId: "login",
      category: "SYSTEM",
      timestamp: timestamp(baseMs),
      anonymousKey: "anon_missing",
    },
    registry,
  );
  assert.equal(missing.ok, true);
  assert.equal(missing.event.durationMs, null);
  assert.equal(missing.event.error, null);
  const forbidden = validateTelemetryEvent(
    { ...event("login"), password: "secret" },
    registry,
  );
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.errors[0], /FORBIDDEN_PRIVATE_FIELD/);
  const unknown = validateTelemetryEvent(
    { ...event("login"), actionId: "made_up", category: "SYSTEM" },
    registry,
  );
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.includes("UNKNOWN_ACTION"));
}

function assertPercentileAndRollover() {
  const aggregator = createTelemetryAggregator(registry, { sampleLimit: 256 });
  for (let index = 1; index <= 100; index += 1) {
    aggregator.ingest(
      event("enter_game", {
        timestamp: timestamp(baseMs + index * 1000),
        durationMs: index,
        anonymousKey: "anon_p" + index,
      }),
    );
  }
  const summary = aggregator.query("enter_game", { window: "1h", nowMs: baseMs + 120000 });
  assert.equal(summary.count, 100);
  assert.equal(summary.p50, 50);
  assert.equal(summary.p95, 95);
  assert.equal(summary.p99, 99);
  aggregator.ingest(
    event("enter_game", {
      timestamp: timestamp(baseMs - 3700000),
      durationMs: 9999,
      anonymousKey: "anon_old",
    }),
  );
  const rolled = aggregator.query("enter_game", { window: "1h", nowMs: baseMs + 120000 });
  assert.equal(rolled.count, 100);
}

function buildCaseAggregator(actionId, overrides) {
  const aggregator = createTelemetryAggregator(registry);
  for (let index = 0; index < 10; index += 1) {
    aggregator.ingest(
      event(actionId, {
        timestamp: timestamp(baseMs + index * 1000),
        anonymousKey: "anon_case_" + index,
        ...overrides(index),
      }),
    );
  }
  return aggregator;
}

function assertKnownCases() {
  const statAggregator = buildCaseAggregator("stat_allocate", () => ({
    durationMs: 350,
    authorityDurationMs: 250,
    visibleDurationMs: 350,
    freshnessMs: 120,
    deploymentId: "deployment-A",
  }));
  const statSummary = statAggregator.query("stat_allocate", {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  const statMeta = registry.actions.find((action) => action.actionId === "stat_allocate");
  const statPain = computePainScore(statMeta, statSummary, { activeUsers: 10 });
  assert.ok(statPain.score < 50);
  assert.equal(
    evaluateTrafficLight(statMeta, statSummary).status,
    "GREEN",
  );
  const statHints = evaluateRootCauseHints({ openKoreTransportMs: 500 });
  assert.equal(statHints[0].hint, "OPENKORE_TRANSPORT_BOUND");

  const minimapBefore = buildCaseAggregator(
    "minimap_marker_update",
    (index) => ({
      durationMs: 1100,
      authorityDurationMs: 800,
      visibleDurationMs: 1100,
      freshnessMs: 1200,
      stale: true,
      deploymentId: "deployment-A",
      anonymousKey: "anon_before_" + index,
    }),
  );
  const minimapBeforeSummary = minimapBefore.query("minimap_marker_update", {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  const minimapMeta = registry.actions.find(
    (action) => action.actionId === "minimap_marker_update",
  );
  const beforeLight = evaluateTrafficLight(minimapMeta, minimapBeforeSummary);
  const beforePain = computePainScore(minimapMeta, minimapBeforeSummary, {
    activeUsers: 10,
    trend: "REGRESSING",
  });
  assert.equal(beforeLight.status, "RED");
  assert.ok(beforePain.score >= 60);

  const minimapAfter = buildCaseAggregator(
    "minimap_marker_update",
    (index) => ({
      durationMs: 180,
      authorityDurationMs: 120,
      visibleDurationMs: 180,
      freshnessMs: 160,
      stale: false,
      deploymentId: "deployment-B",
      anonymousKey: "anon_after_" + index,
    }),
  );
  const minimapAfterSummary = minimapAfter.query("minimap_marker_update", {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  const afterLight = evaluateTrafficLight(minimapMeta, minimapAfterSummary);
  const afterPain = computePainScore(minimapMeta, minimapAfterSummary, {
    activeUsers: 10,
    trend: "IMPROVING",
  });
  assert.equal(afterLight.status, "GREEN");
  assert.ok(afterPain.score < beforePain.score);

  minimapBefore.ingest(
    event("minimap_marker_update", {
      timestamp: timestamp(baseMs + 11000),
      durationMs: 1080,
      authorityDurationMs: 780,
      visibleDurationMs: 1080,
      freshnessMs: 1180,
      stale: true,
      deploymentId: "deployment-B",
      anonymousKey: "anon_deployment_b",
    }),
  );

  const enterAggregator = buildCaseAggregator("enter_game", () => ({
    durationMs: 1000,
    authorityDurationMs: 700,
    visibleDurationMs: 1000,
    freshnessMs: 200,
    deploymentId: "deployment-A",
  }));
  const enterSummary = enterAggregator.query("enter_game", {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  const enterMeta = registry.actions.find((action) => action.actionId === "enter_game");
  assert.equal(evaluateTrafficLight(enterMeta, enterSummary).status, "YELLOW");
  assert.notEqual(
    buildWebExperienceSummary(enterAggregator, {
      window: "1h",
      nowMs: baseMs + 120000,
    }).actions.find((action) => action.actionId === "enter_game").status,
    "RED",
  );

  const empty = createTelemetryAggregator(registry);
  const emptySummary = buildWebExperienceSummary(empty, {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  assert.equal(emptySummary.overallStatus, "GRAY");
  assert.ok(emptySummary.actions.every((action) => action.status === "GRAY"));
  assert.ok(emptySummary.actions.every((action) => action.painScore === null));

  const deploymentDetail = buildWebExperienceActionDetail(minimapBefore, "minimap_marker_update", {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  assert.deepEqual(
    deploymentDetail.deploymentComparison.map((entry) => entry.deploymentId),
    ["deployment-A", "deployment-B"],
  );
  assert.deepEqual(compareTrend(
    { durationMs: { p95: 300 } },
    { durationMs: { p95: 500 } },
  ), { trend: "IMPROVING", deltaPercent: -40 });

  const allHints = evaluateRootCauseHints({
    pollingCount: 10,
    expectedPolls: 1,
    fullStateRefreshCount: 1,
    unrelatedDomainWork: true,
    fixedDelayMs: 500,
    openKoreTransportMs: 50,
    missingImmediateFeedback: true,
    optimisticStaleCount: 1,
    projectionStaleCount: 1,
    renderThrottleMs: 16,
  });
  assert.equal(allHints.length, 9);
  return {
    stat: { status: "GREEN", painScore: statPain.score, hint: statHints[0].hint },
    minimapBefore: { status: beforeLight.status, painScore: beforePain.score },
    minimapAfter: { status: afterLight.status, painScore: afterPain.score },
    enterGame: { status: evaluateTrafficLight(enterMeta, enterSummary).status },
    missingTelemetry: { status: emptySummary.overallStatus },
    deploymentComparison: deploymentDetail.deploymentComparison.length,
  };
}

function runSynthetic(users) {
  const highUsers = Math.round(users * 0.2);
  const sampler = createTelemetrySampler(registry, {
    highFreqWindowMs: 60000,
    normalWindowMs: 5000,
    maxPendingBuckets: Math.max(10000, users * 4),
  });
  const aggregator = createTelemetryAggregator(registry, { sampleLimit: 256 });
  const beforeHeap = process.memoryUsage().heapUsed;
  let rawEvents = 0;
  const ingestStarted = performance.now();
  for (let user = 0; user < highUsers; user += 1) {
    for (let second = 0; second < 60; second += 1) {
      sampler.record(
        event("minimap_marker_update", {
          timestamp: timestamp(baseMs + second * 1000),
          durationMs: 160 + (second % 5),
          authorityDurationMs: 100 + (second % 3),
          visibleDurationMs: 160 + (second % 5),
          freshnessMs: 140 + (second % 7),
          anonymousKey: "anon_u" + user,
          deploymentId: "deployment-load",
          deviceClass: user % 2 ? "mobile" : "desktop",
        }),
      );
      rawEvents += 1;
    }
  }
  const flushed = sampler.flush(baseMs + 120000, true);
  const ingestResult = aggregator.ingestBatch(flushed.events);
  const ingestMs = performance.now() - ingestStarted;
  const summaryMs = measure(() =>
    buildWebExperienceSummary(aggregator, {
      window: "1h",
      nowMs: baseMs + 120000,
      activeUsers: users,
    }),
  );
  const detailMs = measure(() =>
    buildWebExperienceActionDetail(aggregator, "minimap_marker_update", {
      window: "1h",
      nowMs: baseMs + 120000,
      activeUsers: users,
    }),
  );
  const heapDelta = Math.max(0, process.memoryUsage().heapUsed - beforeHeap);
  const modelReportsPerSecond =
    users * 0.2 / 60 +
    users * 4 / 3600 +
    users * 2 / 3600;
  return {
    users,
    rawEvents,
    sampledEvents: flushed.events.length,
    batchesEmitted: flushed.batchesEmitted,
    reductionPercent: Number(
      ((1 - flushed.events.length / Math.max(1, rawEvents)) * 100).toFixed(2),
    ),
    samplerPendingBuckets: flushed.pendingBuckets,
    samplerForcedRejects: flushed.forcedRejects,
    aggregatorAccepted: ingestResult.accepted,
    ingestMs: Number(ingestMs.toFixed(3)),
    summaryP95: summaryMs.p95,
    detailP95: detailMs.p95,
    heapDeltaBytes: heapDelta,
    modelReportsPerSecond: Number(modelReportsPerSecond.toFixed(3)),
    estimatedStoragePerDayMB: Number(
      ((modelReportsPerSecond * 86400 * 600) / 1000000).toFixed(2),
    ),
  };
}

function assertFreshnessSemantics() {
  // 1. NO DATA: a metric with no observations must be GRAY / NO_DATA, never GREEN.
  const empty = createTelemetryAggregator(registry);
  const emptySummary = buildWebExperienceSummary(empty, {
    window: "1h",
    nowMs: baseMs + 120000,
  });
  const emptyAction = emptySummary.actions.find((action) => action.actionId === "inventory_open");
  assert.equal(emptyAction.status, "GRAY");
  assert.equal(emptyAction.freshnessState, "NO_DATA");
  assert.equal(
    evaluateFreshness(
      empty.query("inventory_open", { window: "1h", nowMs: baseMs + 120000 }),
      "GRAY",
    ).state,
    "NO_DATA",
  );
  assert.equal(emptySummary.totals.observedCount, 0);
  assert.equal(emptySummary.freshnessDomains.length, 6);
  assert.ok(
    emptySummary.freshnessDomains.every((domain) => domain.freshnessState === "NO_DATA"),
    "an unobserved freshness domain must be NO_DATA",
  );

  // 2. STALE: observations older than the staleness budget must be STALE, never GREEN.
  const stale = buildCaseAggregator("inventory_open", () => ({ durationMs: 100 }));
  const staleSummary = buildWebExperienceSummary(stale, {
    window: "24h",
    nowMs: baseMs + 20 * 60 * 1000,
  });
  const staleAction = staleSummary.actions.find((action) => action.actionId === "inventory_open");
  assert.equal(staleAction.freshnessState, "STALE");
  assert.equal(staleAction.status, "GRAY");
  assert.equal(staleAction.statusReason, "STALE_DATA");

  // 3. HEALTHY: fresh in-budget observations must be GREEN / HEALTHY.
  const freshAggregator = buildCaseAggregator("inventory_open", () => ({ durationMs: 100 }));
  const freshSummary = buildWebExperienceSummary(freshAggregator, {
    window: "1h",
    nowMs: baseMs + 5000,
  });
  const freshAction = freshSummary.actions.find((action) => action.actionId === "inventory_open");
  assert.equal(freshAction.freshnessState, "HEALTHY");
  assert.equal(freshAction.status, "GREEN");

  // 4. WARNING: fresh but over the green budget must be YELLOW / WARNING.
  // inventory_open is NAVIGATION (green 800ms / yellow 1500ms).
  const warnAggregator = buildCaseAggregator("inventory_open", () => ({ durationMs: 1200 }));
  const warnSummary = buildWebExperienceSummary(warnAggregator, {
    window: "1h",
    nowMs: baseMs + 5000,
  });
  const warnAction = warnSummary.actions.find((action) => action.actionId === "inventory_open");
  assert.equal(warnAction.freshnessState, "WARNING");
  assert.equal(warnAction.status, "YELLOW");

  return {
    noData: { status: emptyAction.status, freshnessState: emptyAction.freshnessState },
    stale: { status: staleAction.status, freshnessState: staleAction.freshnessState },
    healthy: { status: freshAction.status, freshnessState: freshAction.freshnessState },
    warning: { status: warnAction.status, freshnessState: warnAction.freshnessState },
  };
}

function main() {
  assertContract();
  assertPercentileAndRollover();
  const cases = assertKnownCases();
  const freshness = assertFreshnessSemantics();
  const loads = [100, 300, 1000].map(runSynthetic);
  for (const load of loads) {
    assert.equal(load.samplerForcedRejects, 0);
    assert.equal(load.aggregatorAccepted, load.sampledEvents);
    assert.ok(load.summaryP95 < 100, "summary p95 exceeded prototype gate");
    assert.ok(load.detailP95 < 100, "detail p95 exceeded prototype gate");
    assert.ok(load.reductionPercent > 90, "high frequency sampling reduction too low");
  }
  const peakHeapDelta = Math.max(...loads.map((load) => load.heapDeltaBytes));
  const result = {
    eventContract: "PASS",
    registryIntegration: "PASS",
    rollingAggregation: "PASS",
    percentileMethod: "deterministic nearest-rank over bounded 256-sample rolling reservoir",
    painScore: "PASS",
    trafficLight: "PASS",
    trend: "PASS",
    deploymentCorrelation: "PASS",
    rootCauseHints: "PASS",
    freshnessSemantics: freshness,
    knownCases: cases,
    loads,
    peakHeapDeltaBytes: peakHeapDelta,
    summaryP95: Math.max(...loads.map((load) => load.summaryP95)),
    detailP95: Math.max(...loads.map((load) => load.detailP95)),
    estimatedStoragePerDayMeasuredModelMB: loads.at(-1).estimatedStoragePerDayMB,
    recommendedStorage: "memory + rolling file prototype; defer production DB migration",
  };
  console.log(JSON.stringify(result, null, 2));
}

main();
