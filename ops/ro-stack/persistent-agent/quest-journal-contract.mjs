export const QuestTaskStatus = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  ACTIVE: 'ACTIVE',
  READY_TO_REPORT: 'READY_TO_REPORT',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  PAUSED: 'PAUSED',
});

const edenCourseA = Object.freeze({
  taskId: 7113001,
  taskType: 'AUTO_QUEST',
  sequenceId: 'eden_course_a_v1',
  sequenceName: 'Eden Course A / Conquer the Desert',
  questIds: Object.freeze([7128, 7129, 7130, 7131, 7132]),
  mobs: Object.freeze([
    Object.freeze({ questId: 7129, mobId: 1009, mobName: 'Condor', required: 10 }),
    Object.freeze({ questId: 7130, mobId: 1107, mobName: 'Baby Desert Wolf', required: 10 }),
    Object.freeze({ questId: 7131, mobId: 1001, mobName: 'Scorpion', required: 5 }),
  ]),
  rewards: Object.freeze([
    Object.freeze({ type: 'ITEM', id: 5583, fallbackName: '伊甸園圓帽', quantity: 1 }),
    Object.freeze({ type: 'ITEM', id: 2560, fallbackName: '伊甸園斗篷', quantity: 1 }),
    Object.freeze({ type: 'ITEM', id: 2456, fallbackName: '伊甸園短靴 I', quantity: 1 }),
    Object.freeze({ type: 'ITEM', id: 15009, fallbackName: '伊甸園制服 I', quantity: 1 }),
  ]),
});

const failureMessages = Object.freeze({
  prerequisite_incomplete: '尚未完成任務前置條件。',
  already_completed: '任務已完成，無法重複執行或領取獎勵。',
  route_failed: '前往任務目的地失敗。',
  path_retry_exhausted: '尋路重試次數已用完。',
  npc_missing: '找不到指定任務 NPC。',
  npc_failed: 'NPC 對話未能完成。',
  target_unresolved: '找不到合法的任務怪物目標。',
  inventory_full: '道具欄空間不足。',
  overweight: '角色負重超過可執行任務的限制。',
  ownership_conflict: '角色目前由其他控制來源持有。',
  stale_revision: '任務狀態已更新，請重新整理。',
  reward_missing: '原生任務獎勵尚未完整取得。',
  unexpected_map: '角色目前所在地圖與任務步驟不一致。',
  timeout: '任務步驟等待逾時。',
  quarantined: '角色已進入安全隔離狀態，請由管理員處理。',
  rollout_disabled: 'Server Agent 尚未開放給測試帳號。',
  rollout_not_allowlisted: '此角色不在 Server Agent 測試名單內。',
  rollout_schema_unavailable: 'Server Agent 開放設定尚未就緒。',
  rollout_identity_invalid: '角色識別資料無效，無法啟動 Server Agent。',
  eden_course_a_disabled: '伊甸園 Course A 暫停開放。',
  eden_haunted_cave_disabled: '伊甸園幽靈洞穴任務暫停開放。',
  rollout_course_unsupported: '此任務序列未納入 Server Agent 開放政策。',
  emergency_disabled: 'Server Agent 已緊急停用，角色將安全返回待機狀態。',
  task_failed: '任務目前無法繼續，請稍後再試。',
});

const rawFailureCodes = Object.freeze({
  QUEST_PREREQUISITE_INCOMPLETE: 'prerequisite_incomplete',
  QUEST_ALREADY_COMPLETED: 'already_completed',
  QUEST_SEQUENCE_ALREADY_COMPLETED: 'already_completed',
  QUEST_SEQUENCE_ROUTE_FAILED: 'route_failed',
  ROUTE_FAILED: 'route_failed',
  PATH_RETRY_EXHAUSTED: 'path_retry_exhausted',
  QUEST_SEQUENCE_NPC_MISSING: 'npc_missing',
  NPC_MISSING: 'npc_missing',
  QUEST_SEQUENCE_DIALOG_STATE_MISMATCH: 'npc_failed',
  QUEST_SEQUENCE_TARGET_UNRESOLVED: 'target_unresolved',
  TARGET_UNRESOLVED: 'target_unresolved',
  INVENTORY_FULL: 'inventory_full',
  OVERWEIGHT: 'overweight',
  OWNERSHIP_CONFLICT: 'ownership_conflict',
  STALE_REVISION: 'stale_revision',
  QUEST_SEQUENCE_REWARD_MISSING: 'reward_missing',
  REWARD_MISSING: 'reward_missing',
  QUEST_SEQUENCE_COMBAT_MAP_MISMATCH: 'unexpected_map',
  QUEST_SEQUENCE_NPC_MAP_INVALID: 'unexpected_map',
  UNEXPECTED_MAP: 'unexpected_map',
  TIMEOUT: 'timeout',
  QUEST_TIMEOUT: 'timeout',
  QUARANTINED: 'quarantined',
  ROLLOUT_DISABLED: 'rollout_disabled',
  ROLLOUT_NOT_ALLOWLISTED: 'rollout_not_allowlisted',
  ROLLOUT_SCHEMA_UNAVAILABLE: 'rollout_schema_unavailable',
  ROLLOUT_IDENTITY_INVALID: 'rollout_identity_invalid',
  EDEN_COURSE_A_DISABLED: 'eden_course_a_disabled',
  EDEN_HAUNTED_CAVE_DISABLED: 'eden_haunted_cave_disabled',
  ROLLOUT_COURSE_UNSUPPORTED: 'rollout_course_unsupported',
  EMERGENCY_DISABLED: 'emergency_disabled',
});

function integer(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

function questRow(questStates, questId) {
  return questStates?.[questId] ?? questStates?.[String(questId)] ?? null;
}

function nativeQuestState(row) {
  if (!row) return 'ABSENT';
  return integer(row.state, 0) === 2 ? 'COMPLETE' : 'ACTIVE';
}

function sequenceStepIndex(taskPhase) {
  const match = String(taskPhase ?? '').match(/^(?:STEP|NAV)_(\d{3})$/);
  return match ? integer(match[1], 0) : null;
}

function sequenceContext(steps, index) {
  if (!Array.isArray(steps) || index === null || !steps[index])
    return { step: null, npcName: null, map: null };
  let npcName = null;
  let map = null;
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    npcName ||= steps[cursor]?.npcName || null;
    map ||= steps[cursor]?.map || null;
    if (npcName && map) break;
  }
  return { step: steps[index], npcName, map };
}

function normalizeFailure(rawCode) {
  const raw = String(rawCode ?? '').trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  let code = rawFailureCodes[upper] ?? null;
  if (!code && /PATH.*RETRY.*EXHAUSTED/.test(upper)) code = 'path_retry_exhausted';
  else if (!code && /ROUTE/.test(upper)) code = 'route_failed';
  else if (!code && /NPC.*MISSING/.test(upper)) code = 'npc_missing';
  else if (!code && /NPC/.test(upper)) code = 'npc_failed';
  else if (!code && /TARGET/.test(upper)) code = 'target_unresolved';
  else if (!code && /INVENTORY.*FULL/.test(upper)) code = 'inventory_full';
  else if (!code && /OVERWEIGHT/.test(upper)) code = 'overweight';
  else if (!code && /OWNERSHIP|ACTIVE_OPENKORE|ACTIVE_CLIENT/.test(upper)) code = 'ownership_conflict';
  else if (!code && /STALE.*REVISION/.test(upper)) code = 'stale_revision';
  else if (!code && /REWARD/.test(upper)) code = 'reward_missing';
  else if (!code && /MAP/.test(upper)) code = 'unexpected_map';
  else if (!code && /TIMEOUT/.test(upper)) code = 'timeout';
  else if (!code && /QUARANTIN/.test(upper)) code = 'quarantined';
  else if (!code) code = 'task_failed';
  return { code, message: failureMessages[code] };
}

function phasePresentation({ step, npcName, map, mobObjectives, completed }) {
  if (completed)
    return {
      phase: 'COMPLETE',
      phaseLabel: '任務完成',
      currentAction: 'COMPLETE',
      currentActionLabel: '任務完成',
      targetNpc: null,
      targetMap: null,
    };
  const type = step?.type ?? 'AVAILABLE';
  if (type === 'GO_NPC')
    return {
      phase: type,
      phaseLabel: '前往 NPC',
      currentAction: 'NAVIGATE_NPC',
      currentActionLabel: `正在前往 ${step.npcName}`,
      targetNpc: step.npcName,
      targetMap: step.map,
    };
  if (type === 'GO_MAP')
    return {
      phase: type,
      phaseLabel: '前往任務地圖',
      currentAction: 'NAVIGATE_MAP',
      currentActionLabel: `正在前往 ${step.map}`,
      targetNpc: null,
      targetMap: step.map,
    };
  if (type === 'RETURN_NPC')
    return {
      phase: type,
      phaseLabel: '返回回報 NPC',
      currentAction: 'RETURN_NPC',
      currentActionLabel: '任務條件完成，正在返回 NPC',
      targetNpc: step.npcName,
      targetMap: step.map,
    };
  if (type === 'KILL_MONSTER') {
    const objective = mobObjectives.find((entry) => entry.mobId === integer(step.mobId));
    return {
      phase: type,
      phaseLabel: '討伐目標',
      currentAction: 'KILL_MONSTER',
      currentActionLabel: `正在擊殺 ${objective?.mobName ?? `怪物 ${step.mobId}`} ${objective?.current ?? 0} / ${objective?.required ?? integer(step.count)}`,
      targetNpc: null,
      targetMap: step.map,
    };
  }
  if (type === 'CONFIRM_REWARD')
    return {
      phase: type,
      phaseLabel: '確認原生獎勵',
      currentAction: 'CONFIRM_REWARD',
      currentActionLabel: '正在確認原生任務獎勵',
      targetNpc: npcName,
      targetMap: map,
    };
  if (type === 'TALK_NPC' || type.startsWith('DIALOG_'))
    return {
      phase: type,
      phaseLabel: 'NPC 對話',
      currentAction: 'TALK_NPC',
      currentActionLabel: `正在與 ${npcName ?? '任務 NPC'} 對話`,
      targetNpc: npcName,
      targetMap: map,
    };
  if (type === 'COMPLETE_QUEST')
    return {
      phase: type,
      phaseLabel: '回報任務',
      currentAction: 'REPORT_QUEST',
      currentActionLabel: '正在與 Instructor Boya 對話',
      targetNpc: 'Instructor Boya#para01',
      targetMap: 'moc_para01',
    };
  return {
    phase: type,
    phaseLabel: type === 'AVAILABLE' ? '尚未開始' : '同步原生任務狀態',
    currentAction: type,
    currentActionLabel: type === 'AVAILABLE' ? '尚未開始' : '正在同步原生任務狀態',
    targetNpc: npcName,
    targetMap: map,
  };
}

export function buildEdenCourseAQuestJournal({
  ownership = null,
  questStates = {},
  rewards = [],
  member = false,
  firstJobEligible = false,
  baseLevel = 0,
  openKoreJourney = null,
  localizedItemName = (_id, fallback) => fallback,
  observedAt = new Date().toISOString(),
} = {}) {
  const rows = edenCourseA.questIds
    .map((questId) => ({ questId, row: questRow(questStates, questId) }))
    .filter((entry) => entry.row);
  const current = rows.at(-1) ?? null;
  const currentIndex = current ? edenCourseA.questIds.indexOf(current.questId) : -1;
  const rewardAmounts = new Map(
    rewards.map((entry) => [integer(entry.itemId ?? entry.id), integer(entry.amount ?? entry.quantity)]),
  );
  const rewardSummary = edenCourseA.rewards.map((reward) => ({
    type: reward.type,
    id: reward.id,
    name: localizedItemName(reward.id, reward.fallbackName),
    quantity: reward.quantity,
    confirmed: (rewardAmounts.get(reward.id) ?? 0) >= reward.quantity,
  }));
  const rewardsConfirmed = rewardSummary.every((entry) => entry.confirmed);
  const nativeCompletion = nativeQuestState(questRow(questStates, 7132)) === 'COMPLETE';
  const completed = nativeCompletion && rewardsConfirmed;
  const mobObjectives = edenCourseA.mobs.map((objective) => {
    const row = questRow(questStates, objective.questId);
    const objectiveIndex = edenCourseA.questIds.indexOf(objective.questId);
    const authoritativeComplete = Boolean(
      completed ||
        currentIndex > objectiveIndex ||
        (row &&
          integer(row.counts?.[0] ?? row.count1) >= objective.required),
    );
    const currentCount = authoritativeComplete
      ? objective.required
      : Math.min(objective.required, Math.max(0, integer(row?.counts?.[0] ?? row?.count1)));
    return {
      mobId: objective.mobId,
      mobName: objective.mobName,
      current: currentCount,
      required: objective.required,
      completed: authoritativeComplete,
    };
  });
  const executor =
    ownership?.owner === 'SERVER_AGENT' ? 'SERVER_AGENT' : 'OPENKORE';
  const courseAJourney =
    openKoreJourney?.taskId === 'equipment12' ? openKoreJourney : null;
  const taskRules = ownership?.targetRules ?? null;
  const taskPhase = ownership?.taskPhase ?? null;
  const stepIndex = sequenceStepIndex(taskPhase);
  const sequence = sequenceContext(taskRules?.steps, stepIndex);
  let step = sequence.step;
  if (!step && courseAJourney?.active) {
    const openKoreSteps = {
      equipment_accept: { type: 'GO_NPC', npcName: 'Instructor Boya#para01', map: 'moc_para01' },
      equipment_route_field: { type: 'GO_MAP', map: 'moc_fild11' },
      equipment_dog: { type: 'TALK_NPC', npcName: 'Talking Dog#para03', map: 'moc_fild11' },
      equipment_hunt_condor: { type: 'KILL_MONSTER', mobId: 1009, count: 10, map: 'moc_fild11' },
      equipment_hunt_wolf: { type: 'KILL_MONSTER', mobId: 1107, count: 10, map: 'moc_fild11' },
      equipment_hunt_scorpion: { type: 'KILL_MONSTER', mobId: 1001, count: 5, map: 'moc_fild11' },
      equipment_report_boya: { type: 'RETURN_NPC', npcName: 'Instructor Boya#para01', map: 'moc_para01' },
      equipment_reward: { type: 'TALK_NPC', npcName: 'Administrator Michael', map: 'moc_para01' },
      equipment_complete: { type: 'CONFIRM_REWARD' },
    };
    step = openKoreSteps[courseAJourney.phase] ?? null;
  }
  const context = step === sequence.step
    ? sequence
    : { step, npcName: step?.npcName ?? null, map: step?.map ?? null };
  let presentation = phasePresentation({ ...context, mobObjectives, completed });
  const rawFailure = ownership?.ownershipState === 'QUARANTINED'
    ? 'QUARANTINED'
    : ownership?.lastErrorCode || courseAJourney?.error || null;
  let failure = normalizeFailure(rawFailure);
  const prerequisiteIncomplete = !member || !firstJobEligible || integer(baseLevel) < 12;
  if (!failure && prerequisiteIncomplete && !rows.length && !completed)
    failure = normalizeFailure('QUEST_PREREQUISITE_INCOMPLETE');
  const currentObjective = mobObjectives.find((entry) => !entry.completed);
  const readyToReport =
    !completed &&
    (nativeCompletion ||
      Boolean(current && edenCourseA.mobs.some((entry) => entry.questId === current.questId) && currentObjective === undefined));
  if (completed) failure = null;
  let taskStatus = QuestTaskStatus.AVAILABLE;
  if (completed) taskStatus = QuestTaskStatus.COMPLETED;
  else if (failure) taskStatus = QuestTaskStatus.FAILED;
  else if (readyToReport) taskStatus = QuestTaskStatus.READY_TO_REPORT;
  else if (ownership?.agentMode === 'AUTO_QUEST' || courseAJourney?.active)
    taskStatus = QuestTaskStatus.ACTIVE;
  else if (ownership?.taskType === 'QUEST' || ownership?.taskType === 'QUEST_SEQUENCE')
    taskStatus = QuestTaskStatus.PAUSED;
  if (readyToReport && presentation.currentAction === 'AVAILABLE')
    presentation = {
      ...presentation,
      phase: 'RETURN_NPC',
      phaseLabel: '可回報',
      currentAction: 'RETURN_NPC',
      currentActionLabel: nativeCompletion
        ? '任務已回報，正在領取原生獎勵'
        : '任務條件完成，正在返回 NPC',
    };
  return {
    taskId: integer(ownership?.taskId, edenCourseA.taskId),
    taskType: edenCourseA.taskType,
    sequenceId: taskRules?.sequenceId ?? edenCourseA.sequenceId,
    sequenceName: edenCourseA.sequenceName,
    currentQuestId: current?.questId ?? (nativeCompletion ? 7132 : null),
    currentQuestState: current ? nativeQuestState(current.row) : 'ABSENT',
    phase: presentation.phase,
    phaseLabel: presentation.phaseLabel,
    currentAction: presentation.currentAction,
    currentActionLabel: presentation.currentActionLabel,
    targetNpc: presentation.targetNpc,
    targetMap: presentation.targetMap ?? ownership?.targetMap ?? null,
    mobObjectives,
    collectObjectives: [],
    navigation: {
      status: ['GO_NPC', 'GO_MAP', 'RETURN_NPC'].includes(presentation.phase)
        ? 'ACTIVE'
        : failure && ['route_failed', 'path_retry_exhausted', 'unexpected_map'].includes(failure.code)
          ? 'FAILED'
          : 'IDLE',
      destination: presentation.targetNpc ?? presentation.targetMap ?? null,
      retryCount: integer(taskRules?._navigationRetryCount, 0),
    },
    npc: {
      status: presentation.phase === 'TALK_NPC' || presentation.phase.startsWith('DIALOG_')
        ? 'ACTIVE'
        : failure && ['npc_missing', 'npc_failed'].includes(failure.code)
          ? 'FAILED'
          : 'IDLE',
      npcName: presentation.targetNpc,
    },
    rewardSummary,
    taskStatus,
    failure,
    ownership: {
      owner: ownership?.owner ?? 'OPENKORE',
      agentMode: ownership?.agentMode ?? (courseAJourney?.active ? 'AUTO_QUEST' : 'PERSISTENT_IDLE'),
    },
    executor,
    updatedAt: ownership?.updatedAt ?? observedAt,
    revision: integer(ownership?.revision, 0),
  };
}

export function questJournalFailureMessage(code) {
  return failureMessages[code] ?? '任務目前無法繼續，請稍後再試。';
}

const conditionTypes = new Set(['AND', 'OR', 'NOT', 'LEVEL', 'ITEM', 'CHAR_VAR', 'JOB', 'QUEST', 'CHOICE']);
const questStepTypes = new Set([
  'LEVEL_GATE', 'ITEM_GATE', 'CHARACTER_VARIABLE_GATE', 'JOB_BRANCH', 'CONDITIONAL_MENU',
  'GO_NPC', 'TALK_NPC', 'DIALOG_NEXT', 'DIALOG_MENU_SELECT', 'ACCEPT_QUEST',
  'WAIT_QUEST_STATE', 'GO_MAP', 'KILL_MONSTER', 'COLLECT_ITEM', 'USE_ITEM', 'RETURN_NPC',
  'COMPLETE_QUEST', 'CONFIRM_REWARD',
]);

function assertCondition(node, depth = 0) {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 16)
    throw new TypeError('invalid_condition_node');
  if (!conditionTypes.has(node.type)) throw new TypeError('unknown_condition_operator');
  if (node.type === 'AND' || node.type === 'OR') {
    if (!Array.isArray(node.conditions) || node.conditions.length < 1 || node.conditions.length > 32)
      throw new TypeError('invalid_condition_children');
    node.conditions.forEach((child) => assertCondition(child, depth + 1));
  } else if (node.type === 'NOT') {
    assertCondition(node.condition, depth + 1);
  }
}

export function normalizeQuestSequenceDefinition(raw) {
  const sequence = structuredClone(raw);
  if (!Number.isSafeInteger(Number(sequence?.taskId)) || Number(sequence.taskId) <= 0)
    throw new TypeError('invalid_task_id');
  if (!/^[a-z0-9_]{1,64}$/.test(String(sequence?.sequenceId ?? '')))
    throw new TypeError('invalid_sequence_id');
  if (!Array.isArray(sequence.steps) || sequence.steps.length < 1 || sequence.steps.length > 512)
    throw new TypeError('invalid_sequence_steps');
  for (const step of sequence.steps) {
    if (!step || typeof step !== 'object' || !questStepTypes.has(step.type))
      throw new TypeError('invalid_sequence_step');
    if (step.condition) assertCondition(step.condition);
    if (step.type === 'JOB_BRANCH') {
      if (!Array.isArray(step.branches) || step.branches.length < 1 || step.branches.length > 32)
        throw new TypeError('invalid_job_branch');
      step.branches.forEach((branch) => branch.condition && assertCondition(branch.condition));
    }
    if (step.type === 'CONDITIONAL_MENU') {
      if (!Array.isArray(step.cases) || step.cases.length < 1 || step.cases.length > 32)
        throw new TypeError('invalid_conditional_menu');
      step.cases.forEach((entry) => assertCondition(entry.condition));
    }
    if (step.dialogResumePolicy !== undefined &&
        (step.type !== 'DIALOG_NEXT' || step.dialogResumePolicy !== 'REPLAY_FROM_TALK_NPC'))
      throw new TypeError('invalid_dialog_resume_policy');
    if (step.timeoutPolicy !== undefined) {
      const policy = step.timeoutPolicy;
      if (step.type !== 'KILL_MONSTER' || !policy || typeof policy !== 'object' || Array.isArray(policy) ||
          Object.keys(policy).length !== 3 || policy.mode !== 'NO_PROGRESS' ||
          !Number.isSafeInteger(policy.noProgressMs) || policy.noProgressMs < 5000 || policy.noProgressMs > 300000 ||
          !Number.isSafeInteger(policy.absoluteMs) || policy.absoluteMs < policy.noProgressMs ||
          policy.absoluteMs > 1800000)
        throw new TypeError('invalid_kill_timeout_policy');
    }
    if (step.searchPolicy !== undefined) {
      const policy = step.searchPolicy;
      const availableAttempts = Math.floor(policy?.maxRadius / Math.max(policy?.ringStep ?? 0, 1)) * 8;
	  const hasRelocation = policy?.relocationPolicy !== undefined;
      if (step.type !== 'KILL_MONSTER' || step.timeoutPolicy === undefined || !policy ||
		  typeof policy !== 'object' || Array.isArray(policy) ||
		  Object.keys(policy).length !== (hasRelocation ? 10 : 9) ||
          policy.mode !== 'BOUNDED_ROAMING' ||
          !Number.isSafeInteger(policy.anchorX) || policy.anchorX < 0 || policy.anchorX > 32767 ||
          !Number.isSafeInteger(policy.anchorY) || policy.anchorY < 0 || policy.anchorY > 32767 ||
          !Number.isSafeInteger(policy.scanRadius) || policy.scanRadius < 10 || policy.scanRadius > 60 ||
          !Number.isSafeInteger(policy.maxRadius) || policy.maxRadius < 10 || policy.maxRadius > 200 ||
          !Number.isSafeInteger(policy.ringStep) || policy.ringStep < 5 || policy.ringStep > policy.maxRadius ||
          !Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1 || policy.maxAttempts > 64 ||
          policy.maxAttempts > availableAttempts ||
          !Number.isSafeInteger(policy.searchIntervalMs) || policy.searchIntervalMs < 200 || policy.searchIntervalMs > 30000 ||
          !Number.isSafeInteger(policy.movementTimeoutMs) || policy.movementTimeoutMs < 1000 || policy.movementTimeoutMs > 30000)
        throw new TypeError('invalid_kill_search_policy');
	  if (hasRelocation) {
		const relocation = policy.relocationPolicy;
		if (!relocation || typeof relocation !== 'object' || Array.isArray(relocation) ||
			!Array.isArray(relocation.strategies) || relocation.strategies.length < 1 ||
			relocation.strategies.length > 3 || new Set(relocation.strategies).size !== relocation.strategies.length ||
			!Number.isSafeInteger(relocation.maxRelocationsPerProgressEpoch) ||
			relocation.maxRelocationsPerProgressEpoch < 0 || relocation.maxRelocationsPerProgressEpoch > 8)
		  throw new TypeError('invalid_kill_relocation_policy');
		const validStrategies = new Set(['FLY_WING_IF_AVAILABLE', 'WALK_ANCHOR', 'NONE']);
		if (relocation.strategies.some((strategy) => !validStrategies.has(strategy)))
		  throw new TypeError('invalid_kill_relocation_strategy');
		const hasFly = relocation.strategies.includes('FLY_WING_IF_AVAILABLE');
		const hasWalk = relocation.strategies.includes('WALK_ANCHOR');
		const hasNone = relocation.strategies.includes('NONE');
		if (hasNone && (relocation.strategies.length !== 1 ||
			relocation.maxRelocationsPerProgressEpoch !== 0))
		  throw new TypeError('invalid_kill_relocation_none');
		if (!hasNone && relocation.maxRelocationsPerProgressEpoch < 1)
		  throw new TypeError('invalid_kill_relocation_budget');
		if (hasFly) {
		  const fly = relocation.flyWing;
		  if (!fly || typeof fly !== 'object' || Array.isArray(fly) || Object.keys(fly).length !== 3 ||
			  !Number.isSafeInteger(fly.itemId) || fly.itemId < 1 || fly.itemId > 65535 ||
			  !Number.isSafeInteger(fly.maxUsesPerProgressEpoch) || fly.maxUsesPerProgressEpoch < 1 ||
			  fly.maxUsesPerProgressEpoch > 8 || !Number.isSafeInteger(fly.reserveItemCount) ||
			  fly.reserveItemCount < 0 || fly.reserveItemCount > 30000)
			throw new TypeError('invalid_kill_relocation_fly_wing');
		} else if (relocation.flyWing !== undefined) {
		  throw new TypeError('unexpected_kill_relocation_fly_wing');
		}
		if (hasWalk) {
		  const walk = relocation.walkAnchor;
		  if (!walk || typeof walk !== 'object' || Array.isArray(walk) || Object.keys(walk).length !== 1 ||
			  !Number.isSafeInteger(walk.maxUsesPerProgressEpoch) || walk.maxUsesPerProgressEpoch < 1 ||
			  walk.maxUsesPerProgressEpoch > 8)
			throw new TypeError('invalid_kill_relocation_walk_anchor');
		} else if (relocation.walkAnchor !== undefined) {
		  throw new TypeError('unexpected_kill_relocation_walk_anchor');
		}
		const availableRelocations = (hasFly ? relocation.flyWing.maxUsesPerProgressEpoch : 0) +
		  (hasWalk ? relocation.walkAnchor.maxUsesPerProgressEpoch : 0);
		if (!hasNone && (Object.keys(relocation).length !== 2 + Number(hasFly) + Number(hasWalk) ||
			relocation.maxRelocationsPerProgressEpoch > availableRelocations))
		  throw new TypeError('invalid_kill_relocation_policy');
	  }
    }
    if (step.routeRejoinPolicy !== undefined) {
      const policy = step.routeRejoinPolicy;
      if (!['GO_MAP', 'GO_NPC', 'RETURN_NPC'].includes(step.type) || !Array.isArray(step.route) ||
          !step.retryPolicy || !policy || typeof policy !== 'object' || Array.isArray(policy) ||
          Object.keys(policy).length !== 6 || policy.mode !== 'DYNAMIC_ROUTE_REJOIN' ||
          !Number.isSafeInteger(policy.allowedSearchRadius) || policy.allowedSearchRadius < 16 ||
          policy.allowedSearchRadius > 1024 ||
          !Number.isSafeInteger(policy.maxCandidateAttempts) || policy.maxCandidateAttempts < 1 ||
          policy.maxCandidateAttempts > 64 ||
          !Number.isSafeInteger(policy.maxPathRetries) || policy.maxPathRetries < 0 ||
          policy.maxPathRetries > 10 ||
          !Number.isSafeInteger(policy.movementTimeoutMs) || policy.movementTimeoutMs < 1000 ||
          policy.movementTimeoutMs > 30000 ||
          !Number.isSafeInteger(policy.absoluteTimeoutMs) || policy.absoluteTimeoutMs < 1000 ||
          policy.absoluteTimeoutMs > Number(step.retryPolicy.timeoutMs))
        throw new TypeError('invalid_route_rejoin_policy');
    }
    if (step.type === 'CONFIRM_REWARD') {
      const hasBranchRewards = step.branchRewards !== undefined;
      if (step.equipmentPolicy !== undefined) {
        const policy = step.equipmentPolicy;
        if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
            Object.keys(policy).length !== 5 || policy.mode !== 'GRANT_ONLY' ||
            !Array.isArray(policy.requiredPriorItems) || policy.requiredPriorItems.length !== 0 ||
            !Array.isArray(policy.consumedPriorItems) || policy.consumedPriorItems.length !== 0 ||
            policy.removeExisting !== false || policy.autoEquip !== false)
          throw new TypeError('invalid_equipment_policy');
      } else if (hasBranchRewards) {
        throw new TypeError('missing_equipment_policy');
      }
    }
  }
  return sequence;
}

export function evaluateQuestCondition(node, state, depth = 0) {
  assertCondition(node, depth);
  const itemAmount = (id) => integer(state?.items?.[id] ?? state?.items?.[String(id)], 0);
  const quest = (id) => questRow(state?.quests, id);
  switch (node.type) {
    case 'AND': return node.conditions.every((child) => evaluateQuestCondition(child, state, depth + 1));
    case 'OR': return node.conditions.some((child) => evaluateQuestCondition(child, state, depth + 1));
    case 'NOT': return !evaluateQuestCondition(node.condition, state, depth + 1);
    case 'LEVEL': {
      const base = integer(state?.baseLevel), job = integer(state?.jobLevel);
      return (node.baseMin === undefined || base >= integer(node.baseMin)) &&
        (node.baseMax === undefined || base <= integer(node.baseMax)) &&
        (node.jobMin === undefined || job >= integer(node.jobMin)) &&
        (node.jobMax === undefined || job <= integer(node.jobMax));
    }
    case 'ITEM': return node.possession === false
      ? itemAmount(node.itemId) < integer(node.quantity, 1)
      : itemAmount(node.itemId) >= integer(node.quantity, 1);
    case 'CHAR_VAR': {
      const value = integer(state?.charVariables?.[node.variable]);
      return (node.equals === undefined || value === integer(node.equals)) &&
        (node.min === undefined || value >= integer(node.min)) &&
        (node.max === undefined || value <= integer(node.max));
    }
    case 'JOB': return Array.isArray(node.classIds) && node.classIds.map(Number).includes(integer(state?.classId));
    case 'QUEST': return nativeQuestState(quest(node.questId)) === String(node.state);
    case 'CHOICE': return String(state?.choices?.[node.choiceKey] ?? '') === String(node.value ?? '');
    default: throw new TypeError('unknown_condition_operator');
  }
}

function resolveJobBranch(sequence, state) {
  const branchStep = sequence.steps.find((step) => step.type === 'JOB_BRANCH');
  if (!branchStep) return null;
  const persisted = state?.resolvedBranches?.[branchStep.branchKey];
  if (persisted) return { branchKey: branchStep.branchKey, branchId: String(persisted), persisted: true };
  const selected = branchStep.branches.find((branch) => branch.condition && evaluateQuestCondition(branch.condition, state)) ??
    branchStep.branches.find((branch) => branch.fallback === true);
  return selected ? { branchKey: branchStep.branchKey, branchId: selected.branchId, persisted: false } : null;
}

export function resolveQuestAdmission(sequenceInput, state = {}, requestedChoices = {}) {
  const sequence = normalizeQuestSequenceDefinition(sequenceInput);
  const jobBranch = resolveJobBranch(sequence, state);
  if (!jobBranch) throw new TypeError('job_branch_unresolved');
  const choices = {};
  for (const input of sequence.choiceInputs ?? []) {
    const options = input.options.filter((option) => option.branchId === jobBranch.branchId);
    const requested = requestedChoices[input.choiceKey];
    const selected = requested === undefined && options.length === 1
      ? options[0]
      : options.find((option) => option.value === requested);
    if (!selected) throw new TypeError(requested === undefined ? 'reward_choice_required' : 'reward_choice_invalid');
    choices[input.choiceKey] = selected.value;
  }
  return { jobBranch, choices };
}

export function buildHauntedCaveQuestJournal({
  sequence: sequenceInput,
  ownership = null,
  questStates = {},
  items = {},
  baseLevel = 0,
  jobLevel = 0,
  classId = 0,
  charVariables = {},
  rollout = null,
  localizedItemName = (_id, fallback) => fallback,
  observedAt = new Date().toISOString(),
} = {}) {
  const sequence = normalizeQuestSequenceDefinition(sequenceInput);
  const taskRules = ownership?.targetRules ?? {};
  const state = {
    baseLevel, jobLevel, classId, charVariables, items, quests: questStates,
    choices: Object.fromEntries(Object.entries(taskRules?._resolvedChoices ?? {}).map(([key, value]) => [key, value?.value ?? value])),
    resolvedBranches: taskRules?._resolvedBranches ?? {},
  };
  const gates = sequence.steps.filter((step) => step.type.endsWith('_GATE')).map((step) => ({
    type: step.type,
    condition: step.condition,
    passed: evaluateQuestCondition(step.condition, state),
  }));
  const jobBranch = resolveJobBranch(sequence, state);
  const choiceInput = (sequence.choiceInputs ?? [])[0] ?? null;
  const legalOptions = choiceInput && jobBranch
    ? choiceInput.options.filter((option) => option.branchId === jobBranch.branchId).map((option) => {
        const reward = sequence.steps.find((step) => step.type === 'CONFIRM_REWARD')?.branchRewards?.find((entry) =>
          entry.branchKey === jobBranch.branchKey && entry.branchId === jobBranch.branchId && entry.choiceValue === option.value,
        );
        return {
          value: option.value,
          itemId: integer(reward?.itemId),
          name: reward ? localizedItemName(integer(reward.itemId), `Item ${reward.itemId}`) : option.value,
        };
      })
    : [];
  const persistedWeaponChoice = state.choices.weapon ?? null;
  const rewardStep = sequence.steps.find((step) => step.type === 'CONFIRM_REWARD') ?? {};
  const selectedBranchReward = rewardStep.branchRewards?.find((reward) =>
    reward.branchKey === jobBranch?.branchKey && reward.branchId === jobBranch?.branchId &&
    reward.choiceValue === persistedWeaponChoice,
  );
  const rewardRows = [...(rewardStep.expectedRewards ?? []), ...(selectedBranchReward ? [selectedBranchReward] : [])];
  const rewardSummary = rewardRows.map((reward) => ({
    type: 'ITEM', id: integer(reward.itemId),
    name: localizedItemName(integer(reward.itemId), `Item ${reward.itemId}`),
    quantity: integer(reward.count, 1),
    confirmed: integer(items?.[reward.itemId] ?? items?.[String(reward.itemId)]) >= integer(reward.count, 1),
  }));
  const mobs = [
    { questId: 7139, mobId: 1076, mobName: 'Skeleton', required: 15 },
    { questId: 7140, mobId: 1031, mobName: 'Poporing', required: 10 },
  ].map((entry) => {
    const row = questRow(questStates, entry.questId);
    const current = Math.min(entry.required, Math.max(0, integer(row?.counts?.[0] ?? row?.count1)));
    return { ...entry, current, completed: current >= entry.required || integer(charVariables.para_suv01) > (entry.questId === 7139 ? 14 : 15) };
  });
  const stepIndex = sequenceStepIndex(ownership?.taskPhase);
  const context = sequenceContext(sequence.steps, stepIndex);
  const completed = integer(charVariables.para_suv01) >= 23 && rewardSummary.length === 3 && rewardSummary.every((entry) => entry.confirmed);
  const presentation = phasePresentation({ ...context, mobObjectives: mobs, completed });
  const failure = completed ? null : normalizeFailure(ownership?.lastErrorCode);
  const currentQuestId = [7138, 7139, 7140, 7141].find((id) => questRow(questStates, id)) ?? null;
  const taskStatus = completed ? QuestTaskStatus.COMPLETED : failure ? QuestTaskStatus.FAILED :
    ownership?.agentMode === 'AUTO_QUEST' ? QuestTaskStatus.ACTIVE :
      gates.every((gate) => gate.passed) && rollout?.allowed ? QuestTaskStatus.AVAILABLE : QuestTaskStatus.PAUSED;
  return {
    taskId: integer(ownership?.taskId, sequence.taskId), taskType: 'AUTO_QUEST',
    sequenceId: sequence.sequenceId, sequenceName: 'Eden Haunted Cave',
    currentQuestId, currentQuestState: nativeQuestState(questRow(questStates, currentQuestId)),
    phase: presentation.phase, phaseLabel: presentation.phaseLabel,
    currentAction: presentation.currentAction, currentActionLabel: presentation.currentActionLabel,
    targetMap: presentation.targetMap ?? ownership?.targetMap ?? null,
    targetNpc: presentation.targetNpc, navigation: {
      status: ['GO_NPC', 'GO_MAP', 'RETURN_NPC'].includes(presentation.phase) ? 'ACTIVE' : 'IDLE',
      destination: presentation.targetNpc ?? presentation.targetMap ?? null,
      retryCount: integer(taskRules?._navigationRetryCount),
    },
    npc: { status: presentation.currentAction === 'TALK_NPC' ? 'ACTIVE' : 'IDLE', npcName: presentation.targetNpc },
    mobObjectives: mobs, collectObjectives: [], gates,
    jobBranch, conditionalMenu: context.step?.type === 'CONDITIONAL_MENU' ? { cases: context.step.cases, authoritative: true } : null,
    rewardChoice: { choiceKey: 'weapon', legalOptions, selected: persistedWeaponChoice, immutable: Boolean(persistedWeaponChoice) },
    persistedWeaponChoice, rewardSummary, equipmentPolicy: rewardStep.equipmentPolicy ?? null,
    rewardState: completed ? 'CONFIRMED' : persistedWeaponChoice ? 'PENDING_CONFIRMATION' : 'PENDING_CHOICE',
    taskStatus, failure, rollout,
    ownership: { owner: ownership?.owner ?? 'OPENKORE', state: ownership?.ownershipState ?? null },
    executor: ownership?.owner === 'SERVER_AGENT' ? 'SERVER_AGENT' : 'OPENKORE',
    revision: integer(ownership?.revision), updatedAt: ownership?.updatedAt ?? observedAt,
  };
}
