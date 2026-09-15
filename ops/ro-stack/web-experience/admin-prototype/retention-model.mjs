import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const policyPath = fileURLToPath(new URL("./retention-policy.json", import.meta.url));

export async function loadRetentionPolicy() {
  return JSON.parse(await readFile(policyPath, "utf8"));
}

export function estimateRetentionStorage(policy, users) {
  const key = String(users);
  const hot = policy.storageModel.hotBytesPerDay[key];
  const warm = policy.storageModel.warmBytesRetained[key];
  if (!Number.isFinite(hot) || !Number.isFinite(warm)) throw new RangeError("unsupported user model");
  return {
    users,
    hotBytesPerDay: hot,
    warmBytesRetained: warm,
    coldBytesRetainedAtSteadyState: policy.storageModel.coldBytesRetainedAtSteadyState,
    coldBytesWrittenPer30DayMonth: policy.storageModel.coldBytesWrittenPer30DayMonth,
  };
}

export function tierForAge(ageHours, policy) {
  if (!Number.isFinite(ageHours) || ageHours < 0) throw new RangeError("ageHours must be non-negative");
  if (ageHours < policy.tiers.HOT.retentionHours) return "HOT";
  if (ageHours < policy.tiers.WARM.retentionDays * 24) return "WARM";
  if (ageHours < policy.tiers.COLD.retentionDays * 24) return "COLD";
  return "EXPIRED";
}

export function rotateRollingRecords(records, nowMs, policy) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  const kept = records.filter((record) => {
    const ageHours = (nowMs - Date.parse(record.timestamp)) / 3600000;
    return tierForAge(ageHours, policy) !== "EXPIRED";
  });
  return kept.slice(-policy.caps.hotBuckets - policy.caps.warmBuckets - policy.caps.coldHourlyBuckets);
}
