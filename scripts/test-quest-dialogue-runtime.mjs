import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DialogueInteractionMode,
  DialogueStatus,
  acknowledgeAuthoritativeResult,
  advanceAutoContinue,
  createDialogueSession,
  openDialogueSession,
  resumeDialogueSession,
  submitPlayerResponse,
} from '../ops/ro-stack/quest-runtime/dialogue-runtime.mjs';
import {
  QuestTransitionType,
  TransitionFailureCode,
  TypedQuestTransitionRuntime,
  classifyQuestTransition,
} from '../ops/ro-stack/quest-runtime/transition-runtime.mjs';
import {
  MissionStageType,
  QuestStepType,
} from '../ops/ro-stack/quest-runtime/contracts.mjs';
import {
  acknowledgeDialogueResult,
  createQuestState,
  publicQuestState,
  reconcileRestart,
  startDialogueInteraction,
  submitDialogueResponse,
  startQuestSession,
} from '../ops/ro-stack/quest-runtime/runtime.mjs';
import { MemoryQuestRuntimeStore } from '../ops/ro-stack/quest-runtime/store.mjs';
import { QuestRuntimeService } from '../ops/ro-stack/quest-runtime/service.mjs';

const fixedNow = () => 1_700_000_000_000;
let idCounter = 0;
const idFactory = () => `synthetic-${++idCounter}`;
const runtimeOptions = { clock: fixedNow, idFactory };

function expectCode(fn, code) {
  assert.throws(fn, (error) => error?.code === code || error?.message === code);
}

for (const type of Object.values(QuestTransitionType)) {
  assert.equal(
    classifyQuestTransition({ transitionId: `transition-${type}`, type }).type,
    type,
  );
}
assert.equal(
  classifyQuestTransition({ transitionId: 'hint-1', kind: 'navigateto' }).type,
  QuestTransitionType.NAVIGATION_HINT,
);
const transitionRuntime = new TypedQuestTransitionRuntime({
  executors: {
    [QuestTransitionType.STATIC_WARP]: async (transition) => ({
      map: transition.destinationMap,
    }),
  },
});
const staticDispatch = await transitionRuntime.dispatch({
  transitionId: 'warp-1',
  type: QuestTransitionType.STATIC_WARP,
  destinationMap: 'prt_fild08',
});
assert.equal(staticDispatch.status, 'DISPATCHED');
assert.equal(staticDispatch.result.map, 'prt_fild08');
assert.equal(
  transitionRuntime.reconcile({
    transitionId: 'warp-1',
    type: QuestTransitionType.STATIC_WARP,
    destinationMap: 'prt_fild08',
  }, { authority: 'rAthena', confirmed: true }).status,
  'COMPLETED',
);
const navigationHint = await transitionRuntime.dispatch({
  transitionId: 'hint-2',
  kind: 'navigateto',
  destinationMap: 'prt_fild08',
});
assert.equal(navigationHint.status, 'HINT_ONLY');
expectCode(
  () => transitionRuntime.reconcile({ transitionId: 'hint-3', kind: 'navigateto' }, {
    authority: 'rAthena',
    confirmed: true,
  }),
  TransitionFailureCode.NAVIGATION_HINT_NOT_AUTHORITY,
);
const unsupported = await transitionRuntime.dispatch({
  transitionId: 'script-1',
  type: QuestTransitionType.SCRIPT_WARP,
});
assert.equal(unsupported.status, 'UNSUPPORTED');
assert.equal(unsupported.code, TransitionFailureCode.UNSUPPORTED_TRANSITION_TYPE);

const autoBase = createDialogueSession({
  questSessionId: 'quest-knight-synthetic',
  interactionId: 'knight-accepting',
  npcId: 'knight-captain',
  npcName: 'Captain Herman',
  mode: DialogueInteractionMode.AUTO_CONTINUE,
  lines: ['Welcome.', 'The guild will guide your trial.', 'Proceed when ready.'],
  sourceRef: 'npc/jobs/2-1/knight.txt:97-160',
}, runtimeOptions);
let auto = openDialogueSession(autoBase, runtimeOptions);
assert.equal(auto.events[0].eventType, 'NPC_DIALOG_OPEN');
assert.equal(auto.events[1].eventType, 'NPC_DIALOG_LINE');
assert.equal(auto.transcript.every((entry) => entry.speaker === 'NPC'), true);
auto = advanceAutoContinue(auto, runtimeOptions);
auto = advanceAutoContinue(auto, runtimeOptions);
auto = advanceAutoContinue(auto, runtimeOptions);
assert.equal(auto.status, DialogueStatus.COMPLETED);
assert.equal(auto.events.at(-1).eventType, 'NPC_DIALOG_CLOSE');
assert.equal(auto.transcript.length, 3);

const quizBase = createDialogueSession({
  questSessionId: 'quest-knight-synthetic',
  interactionId: 'knight-quiz',
  npcId: 'sir-siracuse',
  npcName: 'Sir Siracuse',
  mode: DialogueInteractionMode.PLAYER_REQUIRED,
  lines: ['Answer the guild question.'],
  expectedResponse: {
    responseType: 'quiz',
    prompt: 'Choose the authoritative answer.',
    options: ['A', 'B', 'C'],
  },
  sourceRef: 'npc/jobs/2-1/knight.txt:673-1000',
}, runtimeOptions);
const quizOpen = openDialogueSession(quizBase, runtimeOptions);
assert.equal(quizOpen.status, DialogueStatus.WAITING_FOR_PLAYER);
assert.equal(quizOpen.events.some((event) => event.eventType === 'NPC_DIALOG_CHOICE'), true);
const answered = submitPlayerResponse(quizOpen, {
  responseId: 'response-1',
  responseType: 'quiz',
  sequence: 0,
  value: 'B',
  text: 'B',
}, runtimeOptions);
assert.equal(answered.duplicate, false);
assert.equal(answered.session.status, DialogueStatus.ANSWERED);
assert.deepEqual(
  answered.session.statusHistory.map((entry) => entry.status),
  [DialogueStatus.ACTIVE, DialogueStatus.WAITING_FOR_PLAYER, DialogueStatus.ANSWERED],
);
const duplicate = submitPlayerResponse(answered.session, {
  responseId: 'response-1',
  responseType: 'quiz',
  sequence: 0,
  value: 'B',
}, runtimeOptions);
assert.equal(duplicate.duplicate, true);
assert.equal(duplicate.session.events.length, answered.session.events.length);
expectCode(
  () => submitPlayerResponse(quizOpen, {
    responseId: 'response-wrong-sequence',
    sequence: 1,
    value: 'A',
  }, runtimeOptions),
  'DIALOGUE_OPTION_MISMATCH',
);
const acknowledged = acknowledgeAuthoritativeResult(answered.session, {
  authority: 'rAthena',
  confirmed: true,
  result: { questState: 1 },
}, runtimeOptions);
assert.equal(acknowledged.status, DialogueStatus.COMPLETED);
assert.equal(acknowledged.authorityEvidence.authority, 'rAthena');
assert.deepEqual(
  acknowledged.statusHistory.map((entry) => entry.status),
  [
    DialogueStatus.ACTIVE,
    DialogueStatus.WAITING_FOR_PLAYER,
    DialogueStatus.ANSWERED,
    DialogueStatus.ACKNOWLEDGED,
    DialogueStatus.COMPLETED,
  ],
);
const inputSession = openDialogueSession(createDialogueSession({
  questSessionId: 'quest-knight-synthetic',
  interactionId: 'knight-final-input',
  npcId: 'captain-herman',
  npcName: 'Captain Herman',
  mode: DialogueInteractionMode.PLAYER_REQUIRED,
  lines: ['Confirm your name.'],
  expectedResponse: { responseType: 'input', prompt: 'Name' },
  sourceRef: 'npc/jobs/2-1/knight.txt:304-439',
}, runtimeOptions), runtimeOptions);
assert.equal(inputSession.events.at(-1).eventType, 'NPC_DIALOG_INPUT');

const authority = {
  currentJob: 1,
  baseLevel: 1,
  jobLevel: 1,
  hp: 100,
  maxHp: 100,
  sp: 20,
  maxSp: 20,
  online: true,
  map: 'prt_in',
};
let state = createQuestState({ charId: 150105, accountId: 2000163, authority, clock: fixedNow });
state = startQuestSession(state, {
  questId: 2001,
  firstStep: {
    id: 'KNIGHT_DIALOGUE',
    type: QuestStepType.DIALOG,
    interruptPolicy: 'SAFE',
  },
  objective: { kind: 'dialogue' },
  missionStage: { type: MissionStageType.DIALOG, status: 'RUNNING' },
  questSessionId: 'quest-knight-runtime',
}, runtimeOptions);
state = startDialogueInteraction(state, {
  interactionId: 'knight-runtime-quiz',
  npcId: 'sir-siracuse',
  npcName: 'Sir Siracuse',
  mode: DialogueInteractionMode.PLAYER_REQUIRED,
  lines: ['Answer the guild question.'],
  expectedResponse: { responseType: 'quiz', options: ['A', 'B'] },
  sourceRef: 'npc/jobs/2-1/knight.txt:673-1000',
}, runtimeOptions);
assert.equal(state.questStatus, 'SUSPENDED');
assert.equal(state.checkpoint.data.status, DialogueStatus.WAITING_FOR_PLAYER);
const restarted = reconcileRestart(state, authority, runtimeOptions);
const resumedSession = resumeDialogueSession(restarted.dialogueSession);
assert.equal(resumedSession.interactionId, 'knight-runtime-quiz');
assert.equal(resumedSession.events.length, state.dialogueSession.events.length);
const responseState = submitDialogueResponse(restarted, {
  responseId: 'runtime-response-1',
  responseType: 'quiz',
  sequence: 0,
  value: 'A',
}, runtimeOptions);
assert.equal(responseState.checkpoint.data.status, DialogueStatus.ANSWERED);
const responseDuplicateState = submitDialogueResponse(responseState, {
  responseId: 'runtime-response-1',
  responseType: 'quiz',
  sequence: 0,
  value: 'A',
}, runtimeOptions);
assert.equal(responseDuplicateState.revision, responseState.revision);
const runtimeAcknowledged = acknowledgeDialogueResult(responseState, {
  authority: 'rAthena',
  confirmed: true,
  result: { questState: 1 },
}, runtimeOptions);
assert.equal(runtimeAcknowledged.dialogueSession.status, DialogueStatus.COMPLETED);
assert.equal(runtimeAcknowledged.missionStage.status, DialogueStatus.COMPLETED);
assert.equal(runtimeAcknowledged.dialogueTranscript.some((entry) => entry.speaker === 'PLAYER'), true);
const projected = publicQuestState(runtimeAcknowledged);
assert.equal(projected.dialogueEvents.length > 0, true);
assert.equal(projected.playerLog.length, 0);
assert.equal(projected.dialogueTranscript.length > 0, true);

const store = new MemoryQuestRuntimeStore();
const service = new QuestRuntimeService({
  store,
  authorityReader: async () => authority,
  dialogueAuthorityResponder: async ({ response }) => ({
    verified: true,
    authorityEvidence: {
      authority: 'rAthena',
      confirmed: true,
      result: { responseId: response.responseId, questState: 1 },
    },
  }),
});
const identity = { charId: 150106, accountId: 2000164 };
const started = await service.startDialogue(identity, {
  questSessionId: 'service-session',
  interactionId: 'service-interaction',
  npcId: 'captain-herman',
  npcName: 'Captain Herman',
  mode: DialogueInteractionMode.PLAYER_REQUIRED,
  lines: ['Accept the quest.'],
  expectedResponse: { responseType: 'choice', options: ['ACCEPT_QUEST', 'DECLINE'] },
  sourceRef: 'npc/jobs/2-1/knight.txt:97-160',
});
assert.equal(started.dialogueSession.status, DialogueStatus.WAITING_FOR_PLAYER);
const serviceResult = await service.respondToDialogue(identity, {
  responseId: 'service-response-1',
  responseType: 'choice',
  sequence: 0,
  optionId: 'ACCEPT_QUEST',
  value: 'ACCEPT_QUEST',
});
assert.equal(serviceResult.dialogueSession.status, DialogueStatus.COMPLETED);
assert.equal(serviceResult.dialogueSession.authorityEvidence.authority, 'rAthena');

const transitionSource = await readFile(
  new URL('../ops/ro-stack/quest-runtime/transition-runtime.mjs', import.meta.url),
  'utf8',
);
assert.equal(/KNIGHT|ASSASSIN|ROGUE/.test(transitionSource), false);
assert.equal(/NO_DIRECT_ROUTE/.test(transitionSource), false);

console.log(JSON.stringify({
  transitionTypes: Object.keys(QuestTransitionType).length,
  staticWarp: 'PASS',
  navigationHint: 'CLASSIFIED_ONLY',
  autoContinue: 'PASS',
  playerRequired: 'PASS',
  duplicateResponse: 'PASS',
  authorityAcknowledgement: 'PASS',
  checkpointResume: 'PASS',
  syntheticResult: 'PASS',
}, null, 2));
