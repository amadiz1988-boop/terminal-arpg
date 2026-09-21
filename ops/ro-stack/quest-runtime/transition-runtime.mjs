export const QuestTransitionType = Object.freeze({
  STATIC_WARP: 'STATIC_WARP',
  ONTOUCH: 'ONTOUCH',
  ONTOUCH_HIDDEN: 'ONTOUCH_HIDDEN',
  NPC_DIALOGUE: 'NPC_DIALOGUE',
  NPC_MENU: 'NPC_MENU',
  SCRIPT_WARP: 'SCRIPT_WARP',
  INSTANCE_ENTER: 'INSTANCE_ENTER',
  NAVIGATION_HINT: 'NAVIGATION_HINT',
  ITEM_USE: 'ITEM_USE',
  COMBAT_KILL: 'COMBAT_KILL',
  QUEST_STATE_CHANGE: 'QUEST_STATE_CHANGE',
  JOB_CHANGE: 'JOB_CHANGE',
  PLAYER_CONFIRMATION: 'PLAYER_CONFIRMATION',
  PLAYER_CHOICE: 'PLAYER_CHOICE',
  PLAYER_QUIZ: 'PLAYER_QUIZ',
});

export const TransitionFailureCode = Object.freeze({
  UNSUPPORTED_TRANSITION_TYPE: 'UNSUPPORTED_TRANSITION_TYPE',
  AUTHORITATIVE_ARRIVAL_NOT_OBSERVED: 'AUTHORITATIVE_ARRIVAL_NOT_OBSERVED',
  NAVIGATION_HINT_NOT_AUTHORITY: 'NAVIGATION_HINT_NOT_AUTHORITY',
  TRANSITION_EXECUTOR_MISSING: 'TRANSITION_EXECUTOR_MISSING',
});

export class QuestTransitionError extends Error {
  constructor(code, detail = null) {
    super(code);
    this.name = 'QuestTransitionError';
    this.code = code;
    this.detail = detail;
  }
}

function clean(value, label, maximum = 128) {
  const normalized = String(value ?? '');
  if (!new RegExp(`^[A-Za-z0-9_.:#-]{1,${maximum}}$`).test(normalized)) {
    throw new TypeError(`${label} is invalid`);
  }
  return normalized;
}

function normalizeType(input) {
  const raw = String(input?.type ?? input?.kind ?? '').toUpperCase();
  if (raw === 'NAVIGATETO' || raw === 'NAVIGATE_TO' || raw === 'NAVIGATION') {
    return QuestTransitionType.NAVIGATION_HINT;
  }
  if (!Object.values(QuestTransitionType).includes(raw)) {
    throw new QuestTransitionError(
      TransitionFailureCode.UNSUPPORTED_TRANSITION_TYPE,
      { received: input?.type ?? input?.kind ?? null },
    );
  }
  return raw;
}

export function classifyQuestTransition(input) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('transition is required');
  }
  const type = normalizeType(input);
  return {
    transitionId: clean(input.transitionId ?? input.id, 'transitionId'),
    type,
    questSessionId: input.questSessionId
      ? clean(input.questSessionId, 'questSessionId')
      : null,
    stepId: input.stepId ? clean(input.stepId, 'stepId') : null,
    destinationMap: input.destinationMap
      ? clean(input.destinationMap, 'destinationMap')
      : null,
    npcId: input.npcId ? clean(input.npcId, 'npcId') : null,
    sourceRef: input.sourceRef ? String(input.sourceRef) : null,
    payload: structuredClone(input.payload ?? null),
  };
}

export function completeQuestTransition(transitionInput, evidence) {
  const transition = classifyQuestTransition(transitionInput);
  if (transition.type === QuestTransitionType.NAVIGATION_HINT) {
    throw new QuestTransitionError(
      TransitionFailureCode.NAVIGATION_HINT_NOT_AUTHORITY,
      { transitionId: transition.transitionId },
    );
  }
  if (evidence?.authority !== 'rAthena' || evidence?.confirmed !== true) {
    throw new QuestTransitionError(
      TransitionFailureCode.AUTHORITATIVE_ARRIVAL_NOT_OBSERVED,
      { transitionId: transition.transitionId },
    );
  }
  return {
    transition,
    status: 'COMPLETED',
    authority: 'rAthena',
    evidence: structuredClone(evidence),
  };
}

export class TypedQuestTransitionRuntime {
  constructor({ executors = {} } = {}) {
    this.executors = new Map(Object.entries(executors));
  }

  classify(input) {
    return classifyQuestTransition(input);
  }

  async dispatch(input, context = {}) {
    const transition = this.classify(input);
    if (transition.type === QuestTransitionType.NAVIGATION_HINT) {
      return {
        status: 'HINT_ONLY',
        transition,
        authorityRequired: true,
      };
    }
    const executor = this.executors.get(transition.type);
    if (typeof executor !== 'function') {
      return {
        status: 'UNSUPPORTED',
        code: TransitionFailureCode.UNSUPPORTED_TRANSITION_TYPE,
        transition,
      };
    }
    const result = await executor(transition, context);
    return { status: 'DISPATCHED', transition, result };
  }

  reconcile(input, evidence) {
    return completeQuestTransition(input, evidence);
  }
}
