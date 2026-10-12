import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  QuestTaskStatus,
  buildEdenCourseAQuestJournal,
} from '../ops/ro-stack/persistent-agent/quest-journal-contract.mjs';

const sequence = JSON.parse(
  await readFile(
    'ops/ro-stack/persistent-agent/quest-sequences/eden-course-a.json',
    'utf8',
  ),
);
const dashboard = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');
const browser = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const localizedNames = new Map([
  [5583, '伊甸園圓帽'],
  [2560, '伊甸園斗篷'],
  [2456, '伊甸園短靴 I'],
  [15009, '伊甸園制服 I'],
]);
const localize = (id, fallback) => localizedNames.get(Number(id)) ?? fallback;
const observedAt = '2026-09-13T12:00:00.000Z';

function stepIndex(type, predicate = () => true) {
  const index = sequence.steps.findIndex(
    (step) => step.type === type && predicate(step),
  );
  assert.notEqual(index, -1, `missing ${type} fixture step`);
  return index;
}

function ownership(step, overrides = {}) {
  return {
    owner: 'SERVER_AGENT',
    ownershipState: 'SERVER_AGENT',
    agentMode: 'AUTO_QUEST',
    taskType: 'QUEST_SEQUENCE',
    taskId: sequence.taskId,
    taskPhase: `STEP_${String(step).padStart(3, '0')}`,
    targetMap: 'moc_fild11',
    targetRules: sequence,
    lastErrorCode: null,
    updatedAt: observedAt,
    revision: 42,
    ...overrides,
  };
}

function build(overrides = {}) {
  return buildEdenCourseAQuestJournal({
    ownership: null,
    questStates: {},
    rewards: [],
    member: true,
    firstJobEligible: true,
    baseLevel: 12,
    localizedItemName: localize,
    observedAt,
    ...overrides,
  });
}

const goNpc = stepIndex(
  'GO_NPC',
  (step) => step.npcName === 'Instructor Boya#para01',
);
const goMap = stepIndex('GO_MAP', (step) => step.map === 'moc_fild11');
const condor = stepIndex('KILL_MONSTER', (step) => step.mobId === 1009);
const wolf = stepIndex('KILL_MONSTER', (step) => step.mobId === 1107);
const scorpion = stepIndex('KILL_MONSTER', (step) => step.mobId === 1001);
const returnAfterScorpion = sequence.steps.findIndex(
  (step, index) => index > scorpion && step.type === 'RETURN_NPC',
);
const michael = stepIndex(
  'TALK_NPC',
  (step) => step.npcName === 'Administrator Michael',
);

const checkpoints = [];
function check(name, journal, expected) {
  assert.equal(journal.taskStatus, expected.taskStatus, `${name} status`);
  assert.equal(journal.phase, expected.phase, `${name} phase`);
  assert.match(journal.currentActionLabel, expected.action, `${name} action`);
  assert.equal(journal.currentQuestId, expected.questId, `${name} quest`);
  assert.equal(journal.executor, expected.executor ?? 'SERVER_AGENT', `${name} executor`);
  checkpoints.push({ name, status: journal.taskStatus, action: journal.currentActionLabel });
}

check('尚未開始', build(), {
  taskStatus: QuestTaskStatus.AVAILABLE,
  phase: 'AVAILABLE',
  action: /尚未開始/,
  questId: null,
  executor: 'OPENKORE',
});
check('GO_NPC', build({ ownership: ownership(goNpc) }), {
  taskStatus: QuestTaskStatus.ACTIVE,
  phase: 'GO_NPC',
  action: /正在前往 Instructor Boya#para01/,
  questId: null,
});
check('GO_MAP', build({ ownership: ownership(goMap) }), {
  taskStatus: QuestTaskStatus.ACTIVE,
  phase: 'GO_MAP',
  action: /正在前往 moc_fild11/,
  questId: null,
});
check(
  'Condor',
  build({
    ownership: ownership(condor),
    questStates: { 7129: { state: 0, counts: [4, 0, 0] } },
  }),
  {
    taskStatus: QuestTaskStatus.ACTIVE,
    phase: 'KILL_MONSTER',
    action: /Condor 4 \/ 10/,
    questId: 7129,
  },
);
check(
  'Baby Desert Wolf',
  build({
    ownership: ownership(wolf),
    questStates: { 7130: { state: 0, counts: [7, 0, 0] } },
  }),
  {
    taskStatus: QuestTaskStatus.ACTIVE,
    phase: 'KILL_MONSTER',
    action: /Baby Desert Wolf 7 \/ 10/,
    questId: 7130,
  },
);
check(
  'Scorpion',
  build({
    ownership: ownership(scorpion),
    questStates: { 7131: { state: 0, counts: [3, 0, 0] } },
  }),
  {
    taskStatus: QuestTaskStatus.ACTIVE,
    phase: 'KILL_MONSTER',
    action: /Scorpion 3 \/ 5/,
    questId: 7131,
  },
);
check(
  'RETURN_NPC',
  build({
    ownership: ownership(returnAfterScorpion),
    questStates: { 7131: { state: 0, counts: [5, 0, 0] } },
  }),
  {
    taskStatus: QuestTaskStatus.READY_TO_REPORT,
    phase: 'RETURN_NPC',
    action: /任務條件完成，正在返回 NPC/,
    questId: 7131,
  },
);
check(
  '領獎前',
  build({
    ownership: ownership(michael),
    questStates: { 7132: { state: 2, counts: [0, 0, 0] } },
  }),
  {
    taskStatus: QuestTaskStatus.READY_TO_REPORT,
    phase: 'TALK_NPC',
    action: /Administrator Michael/,
    questId: 7132,
  },
);

const completedRewards = [...localizedNames].map(([itemId]) => ({
  itemId,
  amount: 1,
}));
const completed = build({
  ownership: ownership(sequence.steps.length, {
    agentMode: 'PERSISTENT_IDLE',
    taskPhase: 'COMPLETE',
  }),
  questStates: { 7132: { state: 2, counts: [0, 0, 0] } },
  rewards: completedRewards,
});
check('完成', completed, {
  taskStatus: QuestTaskStatus.COMPLETED,
  phase: 'COMPLETE',
  action: /任務完成/,
  questId: 7132,
});
const completedWithLaterTierReturnFailure = build({
  questStates: { 7132: { state: 2, counts: [0, 0, 0] } },
  rewards: completedRewards,
  openKoreJourney: {
    active: false,
    completed: true,
    taskId: 'equipment26',
    phase: 'equipment_returning_hunt',
    error: 'route_stuck',
  },
});
assert.equal(
  completedWithLaterTierReturnFailure.taskStatus,
  QuestTaskStatus.COMPLETED,
  'a later Eden tier return failure must not mark Course A as stopped',
);
assert.equal(
  completedWithLaterTierReturnFailure.failure,
  null,
  'a later Eden tier error must stay outside the Course A journal',
);
const failedCourseAReturn = build({
  openKoreJourney: {
    active: false,
    completed: false,
    taskId: 'equipment12',
    phase: 'equipment_returning_hunt',
    error: 'route_stuck',
  },
});
assert.equal(failedCourseAReturn.taskStatus, QuestTaskStatus.FAILED);
assert.equal(failedCourseAReturn.failure.code, 'route_failed');
check('completed replay', build({
  ownership: ownership(sequence.steps.length, {
    agentMode: 'PERSISTENT_IDLE',
    taskPhase: 'COMPLETE',
  }),
  questStates: { 7132: { state: 2, counts: [0, 0, 0] } },
  rewards: completedRewards,
}), {
  taskStatus: QuestTaskStatus.COMPLETED,
  phase: 'COMPLETE',
  action: /任務完成/,
  questId: 7132,
});

assert.deepEqual(
  completed.mobObjectives.map(({ current, required, completed: done }) => [
    current,
    required,
    done,
  ]),
  [
    [10, 10, true],
    [10, 10, true],
    [5, 5, true],
  ],
);
assert.ok(
  completed.mobObjectives.every(
    (objective) => typeof objective.completed === 'boolean',
  ),
  'mob completed flags must be booleans',
);
const openKoreOwned = build({
  ownership: ownership(goNpc, {
    owner: 'OPENKORE',
    ownershipState: 'OPENKORE',
    agentMode: 'PERSISTENT_IDLE',
  }),
});
assert.equal(openKoreOwned.executor, 'OPENKORE');
assert.deepEqual(
  completed.rewardSummary.map(({ id, name, quantity, confirmed }) => [
    id,
    name,
    quantity,
    confirmed,
  ]),
  [
    [5583, '伊甸園圓帽', 1, true],
    [2560, '伊甸園斗篷', 1, true],
    [2456, '伊甸園短靴 I', 1, true],
    [15009, '伊甸園制服 I', 1, true],
  ],
);

for (const [raw, expected] of [
  ['QUEST_PREREQUISITE_INCOMPLETE', 'prerequisite_incomplete'],
  ['QUEST_SEQUENCE_ALREADY_COMPLETED', 'already_completed'],
  ['QUEST_SEQUENCE_ROUTE_FAILED', 'route_failed'],
  ['PATH_RETRY_EXHAUSTED', 'path_retry_exhausted'],
  ['QUEST_SEQUENCE_NPC_MISSING', 'npc_missing'],
  ['QUEST_SEQUENCE_DIALOG_STATE_MISMATCH', 'npc_failed'],
  ['TARGET_UNRESOLVED', 'target_unresolved'],
  ['INVENTORY_FULL', 'inventory_full'],
  ['OVERWEIGHT', 'overweight'],
  ['ACTIVE_OPENKORE', 'ownership_conflict'],
  ['STALE_REVISION', 'stale_revision'],
  ['QUEST_SEQUENCE_REWARD_MISSING', 'reward_missing'],
  ['QUEST_SEQUENCE_COMBAT_MAP_MISMATCH', 'unexpected_map'],
  ['QUEST_TIMEOUT', 'timeout'],
  ['QUARANTINED', 'quarantined'],
]) {
  const failed = build({ ownership: ownership(goNpc, { lastErrorCode: raw }) });
  assert.equal(failed.taskStatus, QuestTaskStatus.FAILED, raw);
  assert.equal(failed.failure.code, expected, raw);
  assert.match(failed.failure.message, /[\p{Script=Han}]/u, raw);
  assert.doesNotMatch(failed.failure.message, /\n|\bat\s+\w+|\.mjs:\d+/i, raw);
}

for (const field of [
  'taskId', 'taskType', 'sequenceId', 'sequenceName', 'currentQuestId',
  'currentQuestState', 'phase', 'phaseLabel', 'currentAction',
  'currentActionLabel', 'targetNpc', 'targetMap', 'mobObjectives',
  'collectObjectives', 'navigation', 'npc', 'rewardSummary', 'taskStatus',
  'failure', 'ownership', 'executor', 'updatedAt', 'revision',
])
  assert.ok(field in completed, `contract field missing: ${field}`);

for (const token of [
  'buildEdenCourseAQuestJournal',
  'questJournal',
  'getOwnershipStatusOrNull',
  "action: 'start_quest_sequence'",
  "action: 'claim_agent'",
  "ownershipTransition: 'CLAIMING_AGENT'",
])
  assert.ok(dashboard.includes(token), `Dashboard integration missing: ${token}`);
for (const token of [
  'journal.currentActionLabel',
  'journal.mobObjectives',
  'journal.rewardSummary',
  'journal.failure.message',
  "journal.taskStatus === 'READY_TO_REPORT'",
])
  assert.ok(browser.includes(token), `existing quest journal mapping missing: ${token}`);
assert.doesNotMatch(
  browser,
  /localStorage[^\n]{0,120}(?:questJournal|AUTO_QUEST|eden_course_a)/i,
  'quest journal must not restore task state from localStorage',
);

console.log(
  JSON.stringify(
    {
      result: 'PERSISTENT_AGENT_QUEST_JOURNAL_CONTRACT_PASS',
      checkpoints,
      fields: Object.keys(completed),
      failures: Object.keys(QuestTaskStatus),
    },
    null,
    2,
  ),
);

