// SOURCE tests for WEB_REAL_USER_EXPERIENCE_V1 rolling experience read model.
// Covers: trace calculation, percentiles, health classification, bounded
// buffer / batching, rolling windows and fail-soft ingest.
import assert from "node:assert/strict";
import {
  classifyHealth,
  computeExperienceMetrics,
  createExperienceHealth,
  percentile,
  profileForAction,
  normalizeThresholds,
} from "./experience-health.mjs";
import { actionLabel, actionTrafficClass } from "./action-labels.mjs";

const BASE = Date.parse("2026-09-19T00:00:00.000Z");

/* ---- trace calculation ---- */
{
  const metrics = computeExperienceMetrics({
    requestStartedAt: 10,
    responseAt: 110,
    authoritativeStateAt: 180,
    visibleAt: 200,
    serverMs: 90,
    freshnessMs: 40,
  });
  assert.equal(metrics.requestRttMs, 100);
  assert.equal(metrics.serverMs, 90);
  assert.equal(metrics.stateConvergenceMs, 70);
  assert.equal(metrics.renderMs, 20);
  assert.equal(metrics.playerPerceivedMs, 200);
  assert.equal(metrics.freshnessMs, 40);

  const explicit = computeExperienceMetrics({ visibleAt: 200, playerPerceivedMs: 175 });
  assert.equal(explicit.playerPerceivedMs, 175);

  const broken = computeExperienceMetrics({ requestStartedAt: 100, responseAt: 40 });
  assert.equal(broken.requestRttMs, null);
  assert.equal(broken.playerPerceivedMs, null);

  const empty = computeExperienceMetrics();
  assert.deepEqual(empty, {
    requestRttMs: null,
    fetchTotalMs: null,
    serverMs: null,
    networkBrowserWaitMs: null,
    stateConvergenceMs: null,
    renderMs: null,
    frontendApplyMs: null,
    playerPerceivedMs: null,
    clientTotalMs: null,
    freshnessMs: null,
  });
}

/* ---- percentiles ---- */
{
  const values = Array.from({ length: 100 }, (_, index) => index + 1);
  assert.equal(percentile(values, 0.5), 50);
  assert.equal(percentile(values, 0.95), 95);
  assert.equal(percentile(values, 0.99), 99);
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([null, undefined, Number.NaN], 0.5), null);
  assert.equal(percentile([7], 0.99), 7);
}

/* ---- management labels + traffic separation ---- */
{
  assert.equal(actionLabel("automation_start"), "開始掛機");
  assert.equal(actionLabel("unknown_action"), "未知操作（unknown_action）");
  assert.equal(actionTrafficClass("inventory_open"), "FOREGROUND");
  assert.equal(actionTrafficClass("minimap_freshness"), "BACKGROUND");
}

/* ---- health classification ---- */
{
  const base = { healthyMs: 500, degradedMs: 1000, slowMs: 2000 };
  assert.equal(classifyHealth(0, base), "HEALTHY");
  assert.equal(classifyHealth(499.9, base), "HEALTHY");
  assert.equal(classifyHealth(500, base), "DEGRADED");
  assert.equal(classifyHealth(999, base), "DEGRADED");
  assert.equal(classifyHealth(1000, base), "SLOW");
  assert.equal(classifyHealth(1999, base), "SLOW");
  assert.equal(classifyHealth(2000, base), "BAD");
  assert.equal(classifyHealth(5000, base), "BAD");
  assert.equal(classifyHealth(null, base), "NO_DATA");

  const thresholds = normalizeThresholds({
    windows: { "1m": 60000 },
    defaultWindow: "1m",
    profiles: {
      default: base,
      realtime: { healthyMs: 300, degradedMs: 600, slowMs: 1200 },
    },
    profileByAction: { minimap_freshness: "realtime" },
  });
  assert.deepEqual(profileForAction("minimap_freshness", thresholds), {
    healthyMs: 300,
    degradedMs: 600,
    slowMs: 1200,
  });
  assert.deepEqual(profileForAction("equip_item", thresholds), base);
}

/* ---- ingest + rolling windows + fail-soft ---- */
{
  const now = () => BASE;
  const health = createExperienceHealth({ now, sampleLimit: 2000 });

  const ok = health.ingest({
    actionId: "stat_allocate",
    traceId: "trace-0001",
    at: BASE,
    requestStartedAt: 0,
    responseAt: 120,
    authoritativeStateAt: 300,
    visibleAt: 360,
    serverMs: 80,
    success: true,
  });
  assert.equal(ok.accepted, true);

  // 6 minutes ago: inside 15m, outside 5m.
  health.ingest({ actionId: "stat_allocate", at: BASE - 6 * 60_000, visibleAt: 900, success: true });
  // 2 minutes ago: inside 5m.
  health.ingest({ actionId: "stat_allocate", at: BASE - 2 * 60_000, visibleAt: 200, success: false, errorCode: "SERVER_REJECT" });
  // 16 minutes ago: outside every window and pruned.
  health.ingest({ actionId: "stat_allocate", at: BASE - 16 * 60_000, visibleAt: 5000, success: true });

  const oneMinute = health.snapshot({ window: "1m", nowMs: BASE });
  const stat1m = oneMinute.actions.find((action) => action.actionId === "stat_allocate");
  assert.equal(stat1m.sampleCount, 1);
  assert.equal(stat1m.currentMs, 360);
  assert.equal(stat1m.status, "HEALTHY");
  assert.equal(stat1m.errorRate, 0);
  assert.equal(stat1m.breakdown.requestRttMs.p50, 120);
  assert.equal(stat1m.breakdown.stateConvergenceMs.p50, 180);
  assert.equal(stat1m.breakdown.renderMs.p50, 60);
  assert.equal(stat1m.breakdown.playerPerceivedMs.p50, 360);
  assert.equal(stat1m.components.serverMs.p50, 80);
  assert.equal(stat1m.components.networkBrowserWaitMs.p50, 40);
  assert.equal(stat1m.components.frontendApplyMs.p50, 240);
  assert.equal(stat1m.primaryBottleneck, 'SAMPLE_INSUFFICIENT');
  assert.equal(stat1m.displayName, '能力配點');
  assert.equal(stat1m.trafficClass, 'FOREGROUND');
  assert.equal(stat1m.dominantLayer, "stateConvergenceMs");

  const fiveMinute = health.snapshot({ window: "5m", nowMs: BASE });
  const stat5m = fiveMinute.actions.find((action) => action.actionId === "stat_allocate");
  assert.equal(stat5m.sampleCount, 2);
  assert.equal(stat5m.errorCount, 1);
  assert.equal(stat5m.errorRate, 0.5);

  const fifteenMinute = health.snapshot({ window: "15m", nowMs: BASE });
  const stat15m = fifteenMinute.actions.find((action) => action.actionId === "stat_allocate");
  assert.equal(stat15m.sampleCount, 3);

  // Minimal fixture always returns every configured action with a status.
  assert.equal(fifteenMinute.actions.length, health.actions.length);
  assert.ok(fifteenMinute.actions.every((action) => typeof action.status === "string"));
}

/* ---- health model reaches SLOW/BAD from real samples ---- */
{
  const health = createExperienceHealth({ now: () => BASE });
  health.ingest({ actionId: "equip_item", at: BASE, visibleAt: 1200, success: true });
  const slow = health.snapshot({ window: "1m", nowMs: BASE }).actions.find((a) => a.actionId === "equip_item");
  assert.equal(slow.status, "SLOW");
  health.ingest({ actionId: "equip_item", at: BASE, visibleAt: 2500, success: true });
  const bad = health.snapshot({ window: "1m", nowMs: BASE }).actions.find((a) => a.actionId === "equip_item");
  assert.equal(bad.status, "BAD");
}

/* ---- bounded buffer ---- */
{
  const health = createExperienceHealth({ now: () => BASE, sampleLimit: 3 });
  for (let index = 0; index < 5; index += 1)
    health.ingest({ actionId: "use_item", at: BASE + index, visibleAt: 100 + index, success: true });
  const snapshot = health.snapshot({ window: "1m", nowMs: BASE });
  const useItem = snapshot.actions.find((action) => action.actionId === "use_item");
  assert.equal(useItem.sampleCount, 3);
  assert.equal(health.status().dropped, 2);
}

/* ---- minimap freshness data age ---- */
{
  const health = createExperienceHealth({ now: () => BASE });
  for (const age of [120, 300, 1800]) {
    health.ingest({
      actionId: "minimap_freshness",
      at: BASE,
      authoritativeStateAt: 0,
      visibleAt: age,
      freshnessMs: age,
      success: true,
    });
  }
  const minimap = health.actionDetail("minimap_freshness", { window: "1m", nowMs: BASE });
  assert.equal(minimap.current.dataAge.p50, 300);
  assert.equal(minimap.current.dataAge.p95, 1800);
  assert.equal(minimap.current.dataAge.max, 1800);
  assert.equal(minimap.current.thresholds.healthyMs, 400);
}

/* ---- fail-soft + private-field rejection ---- */
{
  const health = createExperienceHealth({ now: () => BASE });
  assert.equal(health.ingest(null).accepted, false);
  assert.equal(health.ingest("not-an-object").accepted, false);
  assert.equal(health.ingest({}).accepted, false);
  assert.equal(health.ingest({ actionId: "unknown_action", visibleAt: 10 }).accepted, false);
  assert.equal(
    health.ingest({ actionId: "equip_item", password: "hunter2", visibleAt: 10 }).accepted,
    false,
  );
  assert.equal(
    health.ingest({ actionId: "equip_item", sessionToken: "abc", visibleAt: 10 }).accepted,
    false,
  );
  assert.equal(health.status().accepted, 0);
  assert.equal(health.status().rejected, 6);
  assert.throws(() => health.actionDetail("nope"), /UNKNOWN_ACTION/);
}

console.log(
  JSON.stringify(
    {
      result: "EXPERIENCE_HEALTH_SOURCE_PASS",
      checks: 8,
      actions: createExperienceHealth({ now: () => BASE }).actions.length,
    },
    null,
    2,
  ),
);
