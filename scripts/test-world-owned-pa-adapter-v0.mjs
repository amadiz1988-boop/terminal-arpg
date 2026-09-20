import assert from 'node:assert/strict';

import {
  CONTROL_AUTHORITY,
  MacroGoal,
  applyLifeDirectorEvent,
  createWorldOwnedLifeState,
} from './world-owned-life-director-v0.mjs';
import {
  IdempotencyState,
  LifeIntentType,
  PaCapability,
  PaExecutionMode,
  PaResultClass,
  WorldOwnedPaAdapterV0,
  capabilityMappingForGoal,
} from './world-owned-pa-adapter-v0.mjs';

const checks = [];
function check(label, fn) {
  try {
    fn();
    checks.push({ label, ok: true });
    console.log(`PASS  ${label}`);
  } catch (error) {
    checks.push({ label, ok: false, error });
    console.log(`FAIL  ${label}: ${error.message}`);
  }
}

function intent(overrides = {}) {
  return {
    characterId: 190001,
    controlAuthority: CONTROL_AUTHORITY,
    origin: 'LIFE_DIRECTOR',
    decisionId: 'decision-1',
    macroGoal: MacroGoal.HUNT,
    intentType: MacroGoal.HUNT,
    reasonCodes: ['INITIAL_GOAL'],
    parentGoal: null,
    interrupt: null,
    resumeTarget: null,
    worldRevision: 7,
    capabilityPayload: { targetMap: 'prt_fild08' },
    ...overrides,
  };
}

check('HUNT maps to existing AUTO_FARM command surface', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent());
  assert.equal(result.accepted, true);
  assert.equal(result.request.capability, PaCapability.AUTO_FARM);
  assert.equal(result.request.action, 'start_farm');
  assert.equal(result.request.executionMode, PaExecutionMode.PERSISTENT_AGENT_COMMAND);
});

check('SUPPLY maps to the existing internal PA supply sub-state', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-supply', macroGoal: MacroGoal.SUPPLY, intentType: MacroGoal.SUPPLY,
    reasonCodes: ['SUPPLY_REQUIRED'], parentGoal: MacroGoal.HUNT,
    interrupt: { type: MacroGoal.SUPPLY }, resumeTarget: MacroGoal.HUNT,
  }));
  assert.equal(result.request.capability, PaCapability.SUPPLY);
  assert.equal(result.request.action, null);
  assert.equal(result.request.executionMode, PaExecutionMode.PA_INTERNAL_SUBSTATE);
});

check('RECOVER maps to native PA recovery', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-recover', macroGoal: MacroGoal.RECOVER, intentType: MacroGoal.RECOVER,
    reasonCodes: ['DANGER_DETECTED'], parentGoal: MacroGoal.HUNT,
    interrupt: { type: MacroGoal.RECOVER }, resumeTarget: MacroGoal.HUNT,
  }));
  assert.equal(result.request.capability, PaCapability.RECOVERING);
  assert.equal(result.request.action, null);
  assert.equal(result.request.executionMode, PaExecutionMode.PA_NATIVE_RECOVERY);
});

check('QUEST maps to the existing Quest Runtime command surface', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-quest', macroGoal: MacroGoal.QUEST, intentType: MacroGoal.QUEST,
    reasonCodes: ['QUEST_SELECTED'], capabilityPayload: { questId: 'eden-course-a' },
  }));
  assert.equal(result.request.capability, PaCapability.QUEST_RUNTIME);
  assert.equal(result.request.action, 'start_quest');
});

check('IDLE generates local WAIT without gameplay command', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-idle', macroGoal: MacroGoal.IDLE, intentType: MacroGoal.IDLE,
    reasonCodes: ['NO_ACTION_REQUIRED'], capabilityPayload: {},
  }));
  assert.equal(result.request.capability, PaCapability.WAIT);
  assert.equal(result.request.action, null);
  assert.equal(result.request.localOnly, true);
});

check('SOCIAL_BREAK is WAIT NOOP only', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-social', macroGoal: MacroGoal.SOCIAL_BREAK,
    intentType: MacroGoal.SOCIAL_BREAK, reasonCodes: ['SOCIAL_BREAK_DUE'], capabilityPayload: {},
  }));
  assert.equal(result.request.executionMode, PaExecutionMode.NOOP);
  assert.equal(result.request.action, null);
});

check('CONTINUE_CURRENT_ACTIVITY emits no duplicate gameplay command', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({
    decisionId: 'decision-continue', intentType: LifeIntentType.CONTINUE_CURRENT_ACTIVITY,
    reasonCodes: ['CONTINUITY_DEFAULT'],
  }));
  assert.equal(result.request.capability, PaCapability.AUTO_FARM);
  assert.equal(result.request.action, null);
  assert.equal(result.request.localOnly, true);
});

check('request contract carries revision, reason and interrupt context', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent());
  assert.equal(result.request.characterId, 190001);
  assert.equal(result.request.decisionId, 'decision-1');
  assert.equal(result.request.expectedRevision, 7);
  assert.deepEqual(result.request.reasonCodes, ['INITIAL_GOAL']);
  assert.equal(result.request.payload.parameters.targetMap, 'prt_fild08');
});

check('PLAYER_OWNED authority is rejected before request creation', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({ controlAuthority: 'PLAYER_OWNED' }));
  assert.equal(result.accepted, false);
  assert.equal(result.resultClass, PaResultClass.REJECTED);
  assert.equal(result.reasonCode, 'WORLD_OWNED_AUTHORITY_REQUIRED');
  assert.equal(result.request, null);
});

check('PLAYER origin is rejected before request creation', () => {
  const result = new WorldOwnedPaAdapterV0().translate(intent({ origin: 'PLAYER' }));
  assert.equal(result.accepted, false);
  assert.equal(result.reasonCode, 'PLAYER_ORIGIN_FORBIDDEN');
  assert.equal(result.request, null);
});

check('same decision replays the same deterministic request', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const first = adapter.translate(intent());
  const replay = adapter.translate(intent());
  assert.equal(first.idempotencyState, IdempotencyState.NEW);
  assert.equal(replay.idempotencyState, IdempotencyState.DUPLICATE);
  assert.deepEqual(replay.request, first.request);
});

check('same decision with different payload fails idempotency', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  adapter.translate(intent());
  const conflict = adapter.translate(intent({ capabilityPayload: { targetMap: 'pay_fild01' } }));
  assert.equal(conflict.accepted, false);
  assert.equal(conflict.reasonCode, 'IDEMPOTENCY_CONFLICT');
});

check('new decision with older revision is stale', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  adapter.translate(intent({ worldRevision: 9 }));
  const stale = adapter.translate(intent({ decisionId: 'decision-older', worldRevision: 8 }));
  assert.equal(stale.idempotencyState, IdempotencyState.STALE);
  assert.equal(stale.reasonCode, 'STALE_REVISION');
});

check('SUPPLY completed resumes parent HUNT through Life Director', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const initial = createWorldOwnedLifeState({ charId: 190001 });
  const supply = applyLifeDirectorEvent(initial, { type: 'SUPPLY_REQUIRED', cause: 'LOW_RESERVE' }).state;
  const translated = adapter.translate(intent({
    decisionId: 'decision-supply-result', macroGoal: MacroGoal.SUPPLY, intentType: MacroGoal.SUPPLY,
    reasonCodes: ['SUPPLY_REQUIRED'], parentGoal: MacroGoal.HUNT,
    interrupt: supply.INTERRUPT, resumeTarget: MacroGoal.HUNT,
  }));
  const applied = adapter.applySimulatedResult(supply, translated.request, {
    resultClass: PaResultClass.COMPLETED,
  });
  assert.equal(applied.lifeEvent.type, 'SUPPLY_COMPLETE');
  assert.equal(applied.state.CURRENT_MACRO_GOAL, MacroGoal.HUNT);
  assert.equal(applied.state.INTERRUPT, null);
});

check('RECOVER completed resumes parent HUNT through Life Director', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const initial = createWorldOwnedLifeState({ charId: 190001 });
  const recovery = applyLifeDirectorEvent(initial, { type: 'DANGER_DETECTED', cause: 'HP_CRITICAL' }).state;
  const translated = adapter.translate(intent({
    decisionId: 'decision-recover-result', macroGoal: MacroGoal.RECOVER, intentType: MacroGoal.RECOVER,
    reasonCodes: ['DANGER_DETECTED'], parentGoal: MacroGoal.HUNT,
    interrupt: recovery.INTERRUPT, resumeTarget: MacroGoal.HUNT,
  }));
  const applied = adapter.applySimulatedResult(recovery, translated.request, {
    resultClass: PaResultClass.COMPLETED,
  });
  assert.equal(applied.lifeEvent.type, 'RECOVER_COMPLETE');
  assert.equal(applied.state.CURRENT_MACRO_GOAL, MacroGoal.HUNT);
});

check('HUNT blocked records GOAL_BLOCKED without silent goal switch', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const state = createWorldOwnedLifeState({ charId: 190001 });
  const translated = adapter.translate(intent({ decisionId: 'decision-hunt-blocked' }));
  const applied = adapter.applySimulatedResult(state, translated.request, {
    resultClass: PaResultClass.BLOCKED,
    reasonCode: 'NO_VALID_TARGET',
  });
  assert.equal(applied.lifeEvent.type, 'GOAL_BLOCKED');
  assert.equal(applied.state.CURRENT_MACRO_GOAL, MacroGoal.HUNT);
  assert.deepEqual(applied.state.GOAL_STACK.map((entry) => entry.goal), [MacroGoal.HUNT]);
  assert.equal(applied.transition.decision.selectedAction, 'GOAL_BLOCKED');
});

check('QUEST completed records QUEST_SESSION_COMPLETE', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const state = createWorldOwnedLifeState({ charId: 190001, initialGoal: MacroGoal.QUEST });
  const translated = adapter.translate(intent({
    decisionId: 'decision-quest-result', macroGoal: MacroGoal.QUEST, intentType: MacroGoal.QUEST,
    reasonCodes: ['QUEST_SELECTED'], capabilityPayload: { questId: 'eden-course-a' },
  }));
  const applied = adapter.applySimulatedResult(state, translated.request, {
    resultClass: PaResultClass.COMPLETED,
  });
  assert.equal(applied.lifeEvent.type, 'QUEST_SESSION_COMPLETE');
  assert.equal(applied.state.CURRENT_MACRO_GOAL, MacroGoal.QUEST);
  assert.equal(applied.transition.decision.selectedAction, 'QUEST_SESSION_COMPLETE');
});

check('ACCEPTED and IN_PROGRESS results do not invent Life transitions', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const state = createWorldOwnedLifeState({ charId: 190001 });
  const request = adapter.translate(intent()).request;
  for (const resultClass of [PaResultClass.ACCEPTED, PaResultClass.IN_PROGRESS]) {
    const applied = adapter.applySimulatedResult(state, request, { resultClass });
    assert.equal(applied.transition, null);
    assert.equal(applied.state, state);
  }
});

check('mismatched result correlation fails closed', () => {
  const adapter = new WorldOwnedPaAdapterV0();
  const state = createWorldOwnedLifeState({ charId: 190001 });
  const request = adapter.translate(intent()).request;
  assert.throws(
    () => adapter.applySimulatedResult(state, request, {
      requestId: '00000000-0000-5000-8000-000000000000',
      resultClass: PaResultClass.COMPLETED,
    }),
    /PA_RESULT_CORRELATION_MISMATCH/,
  );
});

check('capability mapping API rejects unsupported goals', () => {
  assert.throws(() => capabilityMappingForGoal('ROMANCE'), /MACRO_GOAL_INVALID/);
});

const failed = checks.filter((entry) => !entry.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} WORLD_OWNED PA Adapter V0 checks passed`);
if (failed.length) process.exitCode = 1;

