import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildHauntedCaveQuestJournal,
  evaluateQuestCondition,
  normalizeQuestSequenceDefinition,
  resolveQuestAdmission,
} from '../ops/ro-stack/persistent-agent/quest-journal-contract.mjs';
import {
  readEdenCourseARollout,
  readHauntedCaveRollout,
} from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';

const root = new URL('../', import.meta.url);
const sequence = normalizeQuestSequenceDefinition(JSON.parse(await readFile(
  new URL('ops/ro-stack/persistent-agent/quest-sequences/eden-haunted-cave.json', root), 'utf8',
)));
const courseASequence = normalizeQuestSequenceDefinition(JSON.parse(await readFile(
  new URL('ops/ro-stack/persistent-agent/quest-sequences/eden-course-a.json', root), 'utf8',
)));
const dashboard = await readFile(new URL('ops/ro-stack/dashboard.mjs', root), 'utf8');
const browser = await readFile(new URL('ops/ro-stack/dashboard/app.js', root), 'utf8');
const stack = await readFile(new URL('ops/ro-stack/stack.config.psd1', root), 'utf8');
const stackScript = await readFile(new URL('ops/ro-stack/ro-stack.ps1', root), 'utf8');
const rolloutSql = await readFile(new URL('ops/ro-stack/sql/004-persistent-agent-rollout.sql', root), 'utf8');
const cpp = await readFile(new URL('ops/ro-stack/patches/persistent-agent-rollout.patch', root), 'utf8');

assert.equal(sequence.taskId, 7113002);
assert.equal(sequence.sequenceId, 'eden_haunted_cave_v1');
assert.equal(sequence.steps.length, 110);
const boundedSearchPolicy = {
  mode: 'BOUNDED_ROAMING', anchorX: 73, anchorY: 78, scanRadius: 60, maxRadius: 100, ringStep: 25,
  maxAttempts: 32, searchIntervalMs: 1000, movementTimeoutMs: 15000,
  relocationPolicy: {
    strategies: ['FLY_WING_IF_AVAILABLE', 'WALK_ANCHOR'], maxRelocationsPerProgressEpoch: 2,
    flyWing: { itemId: 601, maxUsesPerProgressEpoch: 1, reserveItemCount: 2 },
    walkAnchor: { maxUsesPerProgressEpoch: 1 },
  },
};
for (const step of sequence.steps.filter((entry) => entry.type === 'KILL_MONSTER')) {
  assert.deepEqual(step.timeoutPolicy, { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 });
  assert.deepEqual(step.searchPolicy, boundedSearchPolicy);
}
const routeRejoinPolicy = {
  mode: 'DYNAMIC_ROUTE_REJOIN', allowedSearchRadius: 512, maxCandidateAttempts: 32,
  maxPathRetries: 3, movementTimeoutMs: 15000, absoluteTimeoutMs: 120000,
};
const hauntedRejoinSteps = sequence.steps.filter((entry) => entry.routeRejoinPolicy !== undefined);
assert.deepEqual(hauntedRejoinSteps.map((step) => [step.type, step.map, step.x, step.y]), [
  ['GO_MAP', 'pay_dun00', 29, 111], ['GO_MAP', 'pay_dun00', 29, 111],
]);
for (const step of hauntedRejoinSteps) assert.deepEqual(step.routeRejoinPolicy, routeRejoinPolicy);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_rejoin_step',
  steps: [{ type: 'KILL_MONSTER', routeRejoinPolicy }],
}), /invalid_route_rejoin_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_unbounded_rejoin',
  steps: [{ type: 'GO_MAP', map: 'pay_dun00', route: [], retryPolicy: { maxRetries: 3, timeoutMs: 120000 },
    routeRejoinPolicy: { ...routeRejoinPolicy, allowedSearchRadius: 2048 } }],
}), /invalid_route_rejoin_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_timeout',
  steps: [{ type: 'KILL_MONSTER', timeoutPolicy: { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 60000 } }],
}), /invalid_kill_timeout_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_search_without_timeout',
  steps: [{ type: 'KILL_MONSTER', searchPolicy: boundedSearchPolicy }],
}), /invalid_kill_search_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_relocation_restart_budget',
  steps: [{ type: 'KILL_MONSTER', timeoutPolicy: { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 },
    searchPolicy: { ...boundedSearchPolicy, relocationPolicy: {
      ...boundedSearchPolicy.relocationPolicy, maxRelocationsPerProgressEpoch: 3,
    } } }],
}), /invalid_kill_relocation_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_relocation_reserve',
  steps: [{ type: 'KILL_MONSTER', timeoutPolicy: { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 },
    searchPolicy: { ...boundedSearchPolicy, relocationPolicy: {
      ...boundedSearchPolicy.relocationPolicy,
      flyWing: { ...boundedSearchPolicy.relocationPolicy.flyWing, reserveItemCount: 30001 },
    } } }],
}), /invalid_kill_relocation_fly_wing/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_relocation_none_mix',
  steps: [{ type: 'KILL_MONSTER', timeoutPolicy: { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 },
    searchPolicy: { ...boundedSearchPolicy, relocationPolicy: {
      strategies: ['NONE', 'WALK_ANCHOR'], maxRelocationsPerProgressEpoch: 1,
      walkAnchor: { maxUsesPerProgressEpoch: 1 },
    } } }],
}), /invalid_kill_relocation_none/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'bad_unbounded_search',
  steps: [{ type: 'KILL_MONSTER', timeoutPolicy: { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 },
    searchPolicy: { ...boundedSearchPolicy, maxAttempts: 64 } }],
}), /invalid_kill_search_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({ taskId: 1, sequenceId: 'bad', steps: [{ type: 'UNKNOWN' }] }), /invalid_sequence_step/);
const grantOnlyPolicy = {
  mode: 'GRANT_ONLY', requiredPriorItems: [], consumedPriorItems: [],
  removeExisting: false, autoEquip: false,
};
assert.equal(courseASequence.steps.length, 93);
assert.equal(courseASequence.steps.at(-1).type, 'CONFIRM_REWARD');
assert.equal(courseASequence.steps.at(-1).equipmentPolicy, undefined);
const courseASearchPolicy = {
  mode: 'BOUNDED_ROAMING', anchorX: 180, anchorY: 250, scanRadius: 60, maxRadius: 90, ringStep: 30,
  maxAttempts: 24, searchIntervalMs: 1000, movementTimeoutMs: 15000,
};
const courseAKillSteps = courseASequence.steps.filter((entry) => entry.type === 'KILL_MONSTER');
assert.deepEqual(courseAKillSteps.map((step) => [step.questId, step.mobId, step.count]), [
  [7129, 1009, 10], [7130, 1107, 10], [7131, 1001, 5],
]);
for (const step of courseAKillSteps) {
  assert.deepEqual(step.timeoutPolicy, { mode: 'NO_PROGRESS', noProgressMs: 120000, absoluteMs: 600000 });
  assert.deepEqual(step.searchPolicy, courseASearchPolicy);
}
const legacyKill = normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'legacy_kill_without_search',
  steps: [{ type: 'KILL_MONSTER', map: 'moc_fild11', questId: 7129, mobId: 1009, count: 1 }],
});
assert.equal(legacyKill.steps[0].searchPolicy, undefined);
assert.equal(courseASequence.steps.some((step) => step.routeRejoinPolicy !== undefined), false);
assert.doesNotThrow(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'legacy_navigation_without_rejoin',
  steps: [{ type: 'GO_MAP', map: 'moc_fild11', route: [{ map: 'moc_fild11', x: 1, y: 1 }],
    retryPolicy: { maxRetries: 3, timeoutMs: 120000 } }],
}));
assert.doesNotThrow(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'fixed_reward',
  steps: [{ type: 'CONFIRM_REWARD', expectedRewards: [{ itemId: 5583, count: 1 }] }],
}));
assert.doesNotThrow(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'grant_only_reward',
  steps: [{ type: 'CONFIRM_REWARD', expectedRewards: [{ itemId: 2457, count: 1 }],
    branchRewards: [{ branchKey: 'job', branchId: 'archer', itemId: 1747, count: 1 }],
    equipmentPolicy: grantOnlyPolicy }],
}));
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'missing_policy',
  steps: [{ type: 'CONFIRM_REWARD', expectedRewards: [{ itemId: 2457, count: 1 }],
    branchRewards: [{ branchKey: 'job', branchId: 'archer', itemId: 1747, count: 1 }] }],
}), /missing_equipment_policy/);
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1, sequenceId: 'invalid_policy',
  steps: [{ type: 'CONFIRM_REWARD', expectedRewards: [{ itemId: 2457, count: 1 }],
    equipmentPolicy: { ...grantOnlyPolicy, autoEquip: true } }],
}), /invalid_equipment_policy/);
assert.deepEqual(sequence.steps.find((step) => step.type === 'CONFIRM_REWARD').equipmentPolicy, grantOnlyPolicy);
assert.equal(sequence.steps[106].dialogResumePolicy, 'REPLAY_FROM_TALK_NPC');
assert.throws(() => normalizeQuestSequenceDefinition({
  taskId: 1,
  sequenceId: 'invalid_dialog_resume_policy',
  steps: [{ type: 'DIALOG_NEXT', expectedDialogState: 'WAIT_NEXT', dialogResumePolicy: 'UNKNOWN' }],
}), /invalid_dialog_resume_policy/);
let deep = { type: 'LEVEL', baseMin: 1 };
for (let i = 0; i < 18; i += 1) deep = { type: 'NOT', condition: deep };
assert.throws(() => evaluateQuestCondition(deep, {}), /invalid_condition_node/);

const state = (overrides = {}) => ({
  baseLevel: 26,
  jobLevel: 1,
  classId: 3,
  charVariables: { para_suv01: 12 },
  items: { 6219: 1 },
  quests: {},
  ...overrides,
});
const levelGate = sequence.steps.find((step) => step.type === 'LEVEL_GATE').condition;
const itemGate = sequence.steps.find((step) => step.type === 'ITEM_GATE').condition;
assert.equal(evaluateQuestCondition(levelGate, state({ baseLevel: 25 })), false);
for (const level of [26, 27, 32]) assert.equal(evaluateQuestCondition(levelGate, state({ baseLevel: level })), true);
assert.equal(evaluateQuestCondition(levelGate, state({ baseLevel: 33 })), false);
assert.equal(evaluateQuestCondition(itemGate, state({ items: {} })), false);
assert.equal(evaluateQuestCondition(itemGate, state({ items: { 6219: 1 } })), true);
assert.equal(evaluateQuestCondition(itemGate, state({ items: { 22508: 1 } })), true);

const branchCases = [
  [1, 'swordman', ['swordman_slayer', 'swordman_saber']],
  [6, 'thief_ninja_novice', ['thief_dagger']],
  [25, 'thief_ninja_novice', ['thief_dagger']],
  [0, 'thief_ninja_novice', ['thief_dagger']],
  [5, 'merchant', ['merchant_saber', 'merchant_mace']],
  [3, 'archer', ['archer_bow']],
  [4, 'acolyte', ['acolyte_mace', 'acolyte_staff']],
  [2, 'mage', ['mage_staff']],
  [24, 'gunslinger', ['gunslinger_revolver']],
  [4218, 'summoner', ['summoner_foxtail']],
  [9999, 'fallback', ['fallback_dagger']],
];
for (const [classId, branchId, options] of branchCases) {
  const firstChoice = options[0];
  const admission = resolveQuestAdmission(sequence, state({ classId }), options.length > 1 ? { weapon: firstChoice } : {});
  assert.equal(admission.jobBranch.branchId, branchId);
  assert.equal(admission.choices.weapon, firstChoice);
  for (const option of options) {
    assert.equal(resolveQuestAdmission(sequence, state({ classId }), { weapon: option }).choices.weapon, option);
  }
  assert.throws(() => resolveQuestAdmission(sequence, state({ classId }), { weapon: 'wrong_branch' }), /reward_choice_invalid/);
}
for (const classId of [1, 5, 4])
  assert.throws(() => resolveQuestAdmission(sequence, state({ classId }), {}), /reward_choice_required/);

const ownership = (classId, branchId, choice, taskPhase = 'STEP_000') => ({
  owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentMode: 'AUTO_QUEST',
  revision: 9, updatedAt: '2026-09-14 00:00:00.000', taskPhase,
  targetRules: {
    sequenceId: sequence.sequenceId,
    steps: sequence.steps,
    _resolvedBranches: { weapon_job: branchId },
    _resolvedChoices: { weapon: { value: choice, branchKey: 'weapon_job', branchId, classId } },
  },
});
const active = buildHauntedCaveQuestJournal({
  sequence, ownership: ownership(1, 'swordman', 'swordman_saber'),
  baseLevel: 26, classId: 1, charVariables: { para_suv01: 12 }, items: { 6219: 1 },
  rollout: { allowed: true },
});
for (const field of [
  'taskId','sequenceId','currentQuestId','phase','currentAction','targetMap','targetNpc',
  'navigation','mobObjectives','gates','jobBranch','conditionalMenu','persistedWeaponChoice',
  'rewardState','executor','ownership','revision','updatedAt','failure',
]) assert.ok(field in active, field);
assert.equal(active.persistedWeaponChoice, 'swordman_saber');
assert.equal(active.rewardChoice.immutable, true);
assert.deepEqual(active.rewardChoice.legalOptions.map((entry) => entry.itemId), [1192, 13423]);
assert.equal(active.equipmentPolicy.mode, 'GRANT_ONLY');
assert.equal(active.equipmentPolicy.removeExisting, false);
assert.equal(active.equipmentPolicy.autoEquip, false);

const skeleton0 = buildHauntedCaveQuestJournal({ sequence, ownership: ownership(3, 'archer', 'archer_bow'), baseLevel: 26, classId: 3, charVariables: { para_suv01: 14 }, items: { 6219: 1 }, questStates: { 7139: { state: 1, counts: [0,0,0] } }, rollout: { allowed: true } });
const skeleton15 = buildHauntedCaveQuestJournal({ sequence, ownership: ownership(3, 'archer', 'archer_bow'), baseLevel: 26, classId: 3, charVariables: { para_suv01: 14 }, items: { 6219: 1 }, questStates: { 7139: { state: 1, counts: [15,0,0] } }, rollout: { allowed: true } });
assert.equal(skeleton0.mobObjectives[0].current, 0);
assert.equal(skeleton15.mobObjectives[0].current, 15);
const poporing = buildHauntedCaveQuestJournal({ sequence, ownership: ownership(3, 'archer', 'archer_bow'), baseLevel: 26, classId: 3, charVariables: { para_suv01: 15 }, items: { 6219: 1 }, questStates: { 7140: { state: 1, counts: [10,0,0] } }, rollout: { allowed: true } });
assert.equal(poporing.mobObjectives[1].current, 10);

const completed = buildHauntedCaveQuestJournal({ sequence, ownership: ownership(3, 'archer', 'archer_bow', 'STEP_107'), baseLevel: 26, classId: 3, charVariables: { para_suv01: 23 }, items: { 6219: 1, 2457: 1, 15010: 1, 1747: 1 }, rollout: { allowed: true } });
assert.equal(completed.taskStatus, 'COMPLETED');
assert.equal(completed.rewardState, 'CONFIRMED');
assert.equal(completed.rewardSummary.length, 3);

const rolloutStub = ({ global = 1, courseA = 0, haunted = 0, allowed = 0 }) => async (query) =>
  query.includes('FROM persistent_agent_rollout_policy')
    ? `${global}\t${courseA}\t${haunted}\t0\t7\t2026-09-14 00:00:00.000`
    : String(allowed);
assert.equal((await readHauntedCaveRollout(rolloutStub({ global: 0, haunted: 1, allowed: 1 }), 1, 2)).allowed, false);
assert.equal((await readHauntedCaveRollout(rolloutStub({ global: 1, haunted: 0, allowed: 1 }), 1, 2)).reason, 'eden_haunted_cave_disabled');
assert.equal((await readHauntedCaveRollout(rolloutStub({ global: 1, haunted: 1, allowed: 0 }), 1, 2)).reason, 'rollout_not_allowlisted');
assert.equal((await readHauntedCaveRollout(rolloutStub({ global: 1, haunted: 1, allowed: 1 }), 1, 2)).allowed, true);
assert.equal((await readEdenCourseARollout(rolloutStub({ global: 1, courseA: 1, haunted: 0, allowed: 1 }), 1, 2)).allowed, true);

for (const token of ['PersistentAgentHauntedCaveEnabled = $false', 'eden_haunted_cave_v1', 'PersistentAgentHauntedCaveAccountAllowlist'])
  assert.ok(stack.includes(token), token);
for (const token of ['persistent-agent-rollout.patch', 'eden_haunted_cave_enabled', 'PERSISTENT_AGENT_QUEST_CONDITION_ITEMS', 'PERSISTENT_AGENT_CID_ALLOWLIST'])
  assert.ok(stackScript.includes(token), token);
assert.match(rolloutSql, /eden_haunted_cave_enabled[^\n]+DEFAULT 0/);
for (const token of ['readHauntedCaveRollout', 'buildHauntedCaveQuestJournal', 'resolveQuestAdmission', "action: 'start_quest_sequence'"])
  assert.ok(dashboard.includes(token), token);
for (const token of ['journal.currentActionLabel', 'journal.mobObjectives', 'journal.rewardSummary', 'rewardChoice.legalOptions'])
  assert.ok(browser.includes(token), token);
for (const token of ['EDEN_HAUNTED_CAVE_DISABLED', 'ROLLOUT_COURSE_UNSUPPORTED', 'HAUNTED_CAVE_STARTED', 'HAUNTED_CAVE_COMPLETED', 'QUEST_SEQUENCE_CHOICE_INVALID'])
  assert.ok(cpp.includes(token), token);
assert.doesNotMatch(dashboard, /99990[1-4]|PAHC_PoC|6905|6127|5127/);
assert.doesNotMatch(stackScript, /99990[1-4]|PAHC_PoC|6905|6127|5127/);

console.log(JSON.stringify({ result: 'HAUNTED_CAVE_PHASE2_STATIC_PASS', steps: sequence.steps.length, branches: branchCases.length }, null, 2));
