// The priority scope is the requested common workflows available in this Web.
// Its action IDs and hashes are supplied by current-source discovery/definitions.
// Full 484-entry coverage remains a separate result with its uncovered list.
export function priorityGate(inventory, required, definitions, results, minimumSamples = 20) {
  const gaps = [];
  const categories = [
    ['登入／選角', /登入表單|session與健康/, 5], ['進入遊戲', /進入遊戲狀態/, 1],
    ['移動／地圖', /小地圖|世界地圖/, 4], ['聊天／隊伍頻道', /聊天|隊伍頻道/, 3],
    ['道具使用／穿脫', /道具 (use|equip|unequip)/, 3], ['能力加點', /能力加點/, 1], ['技能加點', /技能加點/, 1],
    ['補給', /HP60補給往返/, 4], // G8L-270 removed the player-Web claim/start_farm/stop_farm controls; G8L-211 removed the legacy supply form (submit + callback workflows), so only the four phase projections remain.
    ['掛機開關／控制', /角色控制|自動操作/, 2],
    ['log與推送', /log |SSE /, 3], ['背包／裝備／技能／log頁籤', /玩家頁籤/, 4],
    ['倉庫存取', /倉庫/, 5], ['商店買賣', /商店/, 6], // Q20 removes terminal state GET: open 1 + category 1 + BUY/SELL POST 2 + command GET 2.
  ].map(([name, pattern, minimum]) => ({ name, minimum,
    count: required.filter(d => pattern.test(d.name)).length }));
  for (const category of categories) if (category.count < category.minimum)
    gaps.push({ category: category.name, reason: 'COMMON_WORKFLOW_MISSING', expected: category.minimum, actual: category.count });
  if (inventory.missing.length) gaps.push({ reason: 'CLIENT_SOURCE_MISSING' });
  const scenarios = required.map(expected => {
    const action = inventory.actions.find(a => a.id === expected.actionId && a.sourceHash === expected.sourceHash);
    const definition = definitions.find(d => d.actionId === expected.actionId && d.name === expected.name && d.status === 'READY' &&
      d.sourceHash === expected.sourceHash);
    const samples = results.filter(r => r.actionId === expected.actionId && r.name === expected.name);
    const passing = samples.filter(r => ['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(r.result) &&
      r.sourceHash === expected.sourceHash &&
      r.assertions?.state > 0 && (action?.kind !== 'request' || r.assertions?.request > 0 && r.assertions?.response > 0));
    const reason = !action || !definition ? 'PRIORITY_SCENARIO_MISSING_OR_STALE'
      : passing.length < minimumSamples || samples.some(r => !passing.includes(r)) ? 'PRIORITY_ASSERTIONS_OR_SAMPLES_INCOMPLETE' : null;
    if (reason) gaps.push({ actionId: expected.actionId, name: expected.name, reason });
    return { actionId: expected.actionId, sourceHash: expected.sourceHash, name: expected.name,
      sampleCount: passing.length, requiredSamples: minimumSamples, result: reason ? 'BLOCKED' : 'PASS' };
  });
  if (!required.length) gaps.push({ reason: 'PRIORITY_SCOPE_EMPTY' });
  return { schema: 'player-common-action-gate-v1', result: gaps.length ? 'BLOCKED' : 'PRIORITY_COVERED',
    sourceDigest: inventory.sourceDigest, minimumSamples, scope: 'CURRENT_WEB_COMMON_WORKFLOWS',
    categories, scenarios, gaps, fullCoverageRequired: false,
    excluded: ['完整其餘入口涵蓋另列', '建立／加入隊伍入口在現行可達Web來源未提供', 'Native補給、GM／郵件authority另行驗收'] };
}
