import { estimateRetentionStorage, loadRetentionPolicy, rotateRollingRecords, tierForAge } from "./retention-model.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const policy = await loadRetentionPolicy();
assert(policy.deletePolicy.mode === "rolling-file", "rolling file policy");
assert(tierForAge(1, policy) === "HOT", "HOT age");
assert(tierForAge(24 * 2, policy) === "WARM", "WARM age");
assert(tierForAge(24 * 8, policy) === "COLD", "COLD age");
assert(tierForAge(24 * 31, policy) === "EXPIRED", "expiry");
for (const users of [100, 300, 1000]) {
  const estimate = estimateRetentionStorage(policy, users);
  assert(estimate.hotBytesPerDay > 0 && estimate.warmBytesRetained > 0, "storage estimate " + users);
}
const now = Date.parse("2026-09-15T00:00:00.000Z");
const rotated = rotateRollingRecords([
  { timestamp: "2026-09-14T23:00:00.000Z" },
  { timestamp: "2026-09-01T00:00:00.000Z" },
  { timestamp: "2026-08-01T00:00:00.000Z" },
], now, policy);
assert(rotated.length === 2, "expired records removed");
console.log(JSON.stringify({ status: "PASS", mode: policy.deletePolicy.mode, hot: policy.tiers.HOT, warm: policy.tiers.WARM, cold: policy.tiers.COLD }, null, 2));
