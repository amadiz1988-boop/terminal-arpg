import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile as writeTextFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registry from "./action-registry.json" with { type: "json" };
import {
  CANARY_ACTIONS,
  createProductionTelemetry,
  deploymentIdentity,
} from "./production-telemetry.mjs";

const nowMs = Date.parse("2026-09-16T00:00:00.000Z");
const root = await mkdtemp(join(tmpdir(), "web-experience-canary-"));
const rollingFilePath = join(root, "telemetry.ndjson");
const blockedParent = join(root, "blocked");
await writeTextFile(blockedParent, "sink blocker", "utf8");

const disabled = createProductionTelemetry({
  registry,
  enabled: false,
  rollingFilePath: join(root, "disabled.ndjson"),
  now: () => nowMs,
});
assert.deepEqual(disabled.record({ actionId: "automation_start" }, { accountId: 1 }), {
  accepted: false,
  dropped: false,
  reason: "CANARY_DISABLED",
});
await disabled.close();

const emptyLive = createProductionTelemetry({
  registry,
  enabled: true,
  canaryAccountIds: ["42"],
  allowTestAccounts: false,
  rollingFilePath: join(root, "empty-live.ndjson"),
  now: () => nowMs,
});
const emptySnapshot = await emptyLive.snapshot({ window: "1h", nowMs });
assert.equal(emptySnapshot.dataSource, "LIVE_CANARY");
assert.ok(emptySnapshot.actions.every((action) => action.status === "GRAY"));
await emptyLive.close();

const failOpen = createProductionTelemetry({
  registry,
  enabled: true,
  canaryAccountIds: ["42"],
  allowTestAccounts: false,
  rollingFilePath: join(blockedParent, "telemetry.ndjson"),
  flushIntervalMs: 60_000,
  now: () => nowMs,
});
assert.equal(
  failOpen.record({ actionId: "automation_start", durationMs: 100 }, { accountId: 42 }).accepted,
  true,
);
await failOpen.close();
assert.equal(failOpen.status().dropped > 0, true);

const telemetry = createProductionTelemetry({
  registry,
  enabled: true,
  canaryAccountIds: ["42"],
  allowTestAccounts: false,
  rollingFilePath,
  flushIntervalMs: 60_000,
  now: () => nowMs,
  deployment: deploymentIdentity({ gitSha: "abc123" }),
});
assert.deepEqual(telemetry.actions, CANARY_ACTIONS);
assert.equal(telemetry.isEligible({ accountId: 42 }), true);
assert.equal(telemetry.isEligible({ accountId: 43 }), false);
assert.equal(
  telemetry.record(
    { actionId: "quest_open", durationMs: "invalid" },
    { accountId: 42 },
  ).accepted,
  false,
);

for (let index = 0; index < 10; index += 1) {
  assert.equal(
    telemetry.record(
      { actionId: "automation_start", durationMs: 100 + index, success: true },
      { accountId: 42, username: "internal" },
    ).accepted,
    true,
  );
  assert.equal(
    telemetry.record(
      { actionId: "automation_stop", durationMs: 90 + index, success: true },
      { accountId: 42, username: "internal" },
    ).accepted,
    true,
  );
}
for (let index = 0; index < 20; index += 1) {
  telemetry.record(
    { actionId: "quest_open", durationMs: 700 + index, visibleDurationMs: 720 + index },
    { accountId: 42, username: "internal" },
  );
  telemetry.record(
    { actionId: "inventory_open", durationMs: 500 + index },
    { accountId: 42, username: "internal" },
  );
}
for (let index = 0; index < 100; index += 1)
  telemetry.record(
    { actionId: "minimap_marker_update", timestamp: new Date(nowMs + index).toISOString() },
    { accountId: 42, username: "internal" },
  );

const snapshot = await telemetry.snapshot({ window: "1h", nowMs: nowMs + 1_000 });
assert.equal(snapshot.dataSource, "LIVE_CANARY");
assert.equal(snapshot.deployment.provenanceType, "GIT_SHA");
assert.equal(snapshot.telemetry.dropped, 0);
assert.equal(snapshot.telemetry.telemetryDropped, 0);
assert.ok(snapshot.telemetry.overheadMs.p95 < 5);
assert.equal(snapshot.actions.find((action) => action.actionId === "automation_start").metrics.count, 10);
assert.equal(snapshot.actions.find((action) => action.actionId === "quest_open").metrics.count, 20);
assert.equal(snapshot.actions.find((action) => action.actionId === "inventory_open").metrics.count, 20);
assert.equal(snapshot.actions.find((action) => action.actionId === "minimap_marker_update").metrics.count, 100);
assert.ok(snapshot.actions.filter((action) => action.status !== "GRAY").every((action) => CANARY_ACTIONS.includes(action.actionId)));

const detail = await telemetry.actionDetail("quest_open", { window: "1h", nowMs: nowMs + 1_000 });
assert.equal(detail.dataSource, "LIVE_CANARY");
assert.equal(detail.current.metrics.count, 20);
await telemetry.close();
assert.ok((await stat(join(root, "telemetry-2026-09-16.ndjson"))).size > 0);
const fileContent = await readFile(join(root, "telemetry-2026-09-16.ndjson"), "utf8");
assert.equal(fileContent.includes("password"), false);
assert.equal(fileContent.includes("sessionToken"), false);
const fileEvents = fileContent
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));
assert.ok(fileEvents.length > 0);
assert.ok(fileEvents.every((event) =>
  event.actionId && event.timestamp && event.deploymentId &&
  event.provenanceType && event.provenanceValue &&
  Object.prototype.hasOwnProperty.call(event, "anonymousUserKey"),
));

console.log(JSON.stringify({
  result: "PRODUCTION_TELEMETRY_CANARY_PASS",
  canaryActionCount: CANARY_ACTIONS.length,
  samples: { automationStart: 10, automationStop: 10, questOpen: 20, inventoryOpen: 20, minimap: 100 },
  dataSource: snapshot.dataSource,
  deployment: snapshot.deployment,
  overheadMs: snapshot.telemetry.overheadMs,
  rollingFile: join(root, "telemetry-2026-09-16.ndjson"),
  telemetryDropped: snapshot.telemetry.telemetryDropped,
}, null, 2));
