// G8L-300 試算用累計值，未接入遊戲。攻擊、魔法、治療與生命、魔力以基點表示。
const stages = [
  // 進度, 傷害與治療, HP與SP, 步行速度百分比, 額外負重, 六圍
  [0, 0, 0, 0, 0, 0],
  [5, 50, 100, 0, 0, 0],
  [10, 100, 200, 0, 0, 0],
  [20, 200, 300, 0, 0, 0],
  [30, 300, 400, 0, 0, 0],
  [40, 400, 500, 0, 0, 0],
  [50, 500, 600, 0, 0, 0],
  [60, 600, 800, 0, 0, 0],
  [70, 700, 900, 0, 0, 0],
  [75, 800, 1000, 0, 200, 0],
  [80, 850, 1100, 0, 200, 0],
  [85, 900, 1200, 0, 400, 0],
  [90, 1000, 1400, 3, 400, 0],
  [95, 1000, 1400, 6, 600, 1],
  [100, 1000, 1400, 10, 1000, 2],
];

export function rewardTable(v1Size) {
  if (!Number.isSafeInteger(v1Size) || v1Size <= 0 || !Number.isSafeInteger(v1Size * 100))
    throw new RangeError('invalid V1 size');
  return stages.map(([percent, powerBp, poolBp, walkPercent, capacity, stats]) => ({
    percent, required: Math.ceil(v1Size * percent / 100), powerBp, poolBp, walkPercent, capacity, stats,
  }));
}

// Only distinct eligible IDs already registered on this account count. Freeze the V1 denominator.
export function rewardFor(v1Size, registeredIds) {
  const count = new Set(registeredIds).size;
  return rewardTable(v1Size).findLast(row => row.required <= count);
}

// Ordinary walking only. Equipment, buffs and brave potion are already included in stepMs.
export function walkInterval(stepMs, walkPercent, minimumMs) {
  return Math.max(minimumMs, Math.round(stepMs * 100 / (100 + walkPercent)));
}
