import { randomUUID } from 'node:crypto';

export const DialogueEventType = Object.freeze({
  NPC_DIALOG_OPEN: 'NPC_DIALOG_OPEN',
  NPC_DIALOG_LINE: 'NPC_DIALOG_LINE',
  NPC_DIALOG_NEXT: 'NPC_DIALOG_NEXT',
  NPC_DIALOG_CHOICE: 'NPC_DIALOG_CHOICE',
  NPC_DIALOG_INPUT: 'NPC_DIALOG_INPUT',
  NPC_DIALOG_CLOSE: 'NPC_DIALOG_CLOSE',
  PLAYER_RESPONSE: 'PLAYER_RESPONSE',
});

export const DialogueInteractionMode = Object.freeze({
  AUTO_CONTINUE: 'AUTO_CONTINUE',
  PLAYER_REQUIRED: 'PLAYER_REQUIRED',
});

export const DialogueStatus = Object.freeze({
  ACTIVE: 'ACTIVE',
  WAITING_FOR_PLAYER: 'WAITING_FOR_PLAYER',
  ANSWERED: 'ANSWERED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  COMPLETED: 'COMPLETED',
});

export const DialogueSpeaker = Object.freeze({
  NPC: 'NPC',
  PLAYER: 'PLAYER',
  SYSTEM: 'SYSTEM',
});

export class DialogueRuntimeError extends Error {
  constructor(code, detail = null) {
    super(code);
    this.name = 'DialogueRuntimeError';
    this.code = code;
    this.detail = detail;
  }
}

function clone(value) {
  return structuredClone(value);
}

function nowIso(clock) {
  return new Date(clock()).toISOString();
}

function makeEvent(session, eventType, payload, { clock, idFactory }) {
  const event = {
    eventId: idFactory(),
    eventType,
    questSessionId: session.questSessionId,
    interactionId: session.interactionId,
    npcId: session.npcId,
    npcName: session.npcName,
    sequence: session.sequence,
    timestamp: nowIso(clock),
    ...clone(payload),
  };
  return event;
}

function appendTranscript(session, speaker, text, { clock, idFactory }) {
  if (text == null || text === '') return session;
  session.transcript.push({
    transcriptId: idFactory(),
    speaker,
    text: String(text),
    sequence: session.sequence,
    interactionId: session.interactionId,
    at: nowIso(clock),
  });
  return session;
}

function emit(session, eventType, payload, options) {
  const event = makeEvent(session, eventType, payload, options);
  session.events.push(event);
  return event;
}

function setStatus(session, status, clock) {
  if (session.status === status) return;
  session.status = status;
  session.statusHistory ??= [];
  session.statusHistory.push({ status, at: nowIso(clock) });
}

function lineAt(session) {
  return session.lines[session.sequence] ?? null;
}

function normalizeOptions(input) {
  return {
    responseType: input?.responseType ?? input?.type ?? null,
    options: clone(input?.options ?? []),
    prompt: input?.prompt == null ? null : String(input.prompt),
  };
}

export function createDialogueSession(
  {
    questSessionId,
    interactionId,
    npcId,
    npcName,
    mode,
    lines = [],
    expectedResponse = null,
    sourceRef = null,
  },
  { clock = Date.now, idFactory = randomUUID } = {},
) {
  if (!questSessionId || !interactionId || !npcId || !npcName)
    throw new TypeError('dialogue identity is required');
  if (!Object.values(DialogueInteractionMode).includes(mode))
    throw new TypeError('dialogue mode is invalid');
  if (!Array.isArray(lines) || lines.some((line) => line == null))
    throw new TypeError('dialogue lines are invalid');
  return {
    questSessionId: String(questSessionId),
    interactionId: String(interactionId),
    npcId: String(npcId),
    npcName: String(npcName),
    sourceRef: sourceRef == null ? null : String(sourceRef),
    mode,
    status: DialogueStatus.ACTIVE,
    statusHistory: [{ status: DialogueStatus.ACTIVE, at: nowIso(clock) }],
    sequence: 0,
    lines: clone(lines),
    expectedResponse: expectedResponse ? normalizeOptions(expectedResponse) : null,
    answeredResponseId: null,
    authorityEvidence: null,
    events: [],
    transcript: [],
    createdAt: nowIso(clock),
    updatedAt: nowIso(clock),
  };
}

export function openDialogueSession(sessionInput, options = {}) {
  const session = clone(sessionInput);
  const runtimeOptions = { clock: Date.now, idFactory: randomUUID, ...options };
  emit(session, DialogueEventType.NPC_DIALOG_OPEN, {
    sourceRef: session.sourceRef,
    interactionMode: session.mode,
  }, runtimeOptions);
  const line = lineAt(session);
  if (line != null) {
    emit(session, DialogueEventType.NPC_DIALOG_LINE, { text: String(line) }, runtimeOptions);
    appendTranscript(session, DialogueSpeaker.NPC, line, runtimeOptions);
  }
  if (session.mode === DialogueInteractionMode.PLAYER_REQUIRED) {
    setStatus(session, DialogueStatus.WAITING_FOR_PLAYER, runtimeOptions.clock);
    if (session.expectedResponse?.responseType === 'choice' || session.expectedResponse?.responseType === 'quiz') {
      emit(session, DialogueEventType.NPC_DIALOG_CHOICE, clone(session.expectedResponse), runtimeOptions);
    } else if (session.expectedResponse) {
      emit(session, DialogueEventType.NPC_DIALOG_INPUT, clone(session.expectedResponse), runtimeOptions);
    }
  }
  session.updatedAt = nowIso(runtimeOptions.clock);
  return session;
}

export function advanceAutoContinue(sessionInput, options = {}) {
  const session = clone(sessionInput);
  const runtimeOptions = { clock: Date.now, idFactory: randomUUID, ...options };
  if (session.mode !== DialogueInteractionMode.AUTO_CONTINUE)
    throw new DialogueRuntimeError('PLAYER_INTERACTION_REQUIRED');
  if (session.status === DialogueStatus.COMPLETED) return session;
  if (session.status !== DialogueStatus.ACTIVE)
    throw new DialogueRuntimeError('QUEST_DIALOGUE_NOT_OBSERVED');
  session.sequence += 1;
  emit(session, DialogueEventType.NPC_DIALOG_NEXT, { sequence: session.sequence }, runtimeOptions);
  const line = lineAt(session);
  if (line != null) {
    emit(session, DialogueEventType.NPC_DIALOG_LINE, { text: String(line) }, runtimeOptions);
    appendTranscript(session, DialogueSpeaker.NPC, line, runtimeOptions);
  } else {
    emit(session, DialogueEventType.NPC_DIALOG_CLOSE, {}, runtimeOptions);
    setStatus(session, DialogueStatus.COMPLETED, runtimeOptions.clock);
  }
  session.updatedAt = nowIso(runtimeOptions.clock);
  return session;
}

export function requirePlayerResponse(sessionInput, options = {}) {
  const session = clone(sessionInput);
  if (session.mode !== DialogueInteractionMode.PLAYER_REQUIRED)
    throw new DialogueRuntimeError('PLAYER_RESPONSE_REJECTED');
  setStatus(session, DialogueStatus.WAITING_FOR_PLAYER, options.clock ?? Date.now);
  session.updatedAt = nowIso(options.clock ?? Date.now);
  return session;
}

export function submitPlayerResponse(sessionInput, response, options = {}) {
  const session = clone(sessionInput);
  const runtimeOptions = { clock: Date.now, idFactory: randomUUID, ...options };
  if (session.mode !== DialogueInteractionMode.PLAYER_REQUIRED)
    throw new DialogueRuntimeError('PLAYER_RESPONSE_REJECTED');
  if (session.answeredResponseId === response?.responseId) {
    return { session, duplicate: true };
  }
  if (session.status !== DialogueStatus.WAITING_FOR_PLAYER)
    throw new DialogueRuntimeError('PLAYER_RESPONSE_REJECTED');
  if (!response?.responseId || response.sequence !== session.sequence)
    throw new DialogueRuntimeError('DIALOGUE_OPTION_MISMATCH');
  session.answeredResponseId = String(response.responseId);
  setStatus(session, DialogueStatus.ANSWERED, runtimeOptions.clock);
  emit(session, DialogueEventType.PLAYER_RESPONSE, {
    responseId: session.answeredResponseId,
    responseType: response.responseType ?? session.expectedResponse?.responseType ?? null,
    value: clone(response.value ?? response.optionId ?? null),
  }, runtimeOptions);
  appendTranscript(session, DialogueSpeaker.PLAYER, response.text ?? response.value ?? response.optionId, runtimeOptions);
  session.updatedAt = nowIso(runtimeOptions.clock);
  return { session, duplicate: false };
}

export function acknowledgeAuthoritativeResult(sessionInput, evidence, options = {}) {
  const session = clone(sessionInput);
  const runtimeOptions = { clock: Date.now, idFactory: randomUUID, ...options };
  if (session.status !== DialogueStatus.ANSWERED && session.status !== DialogueStatus.ACKNOWLEDGED)
    throw new DialogueRuntimeError('QUEST_STATE_NOT_ADVANCED');
  if (evidence?.authority !== 'rAthena' || evidence?.confirmed !== true)
    throw new DialogueRuntimeError('QUEST_DIALOGUE_NOT_OBSERVED');
  if (session.status === DialogueStatus.ACKNOWLEDGED) return session;
  session.authorityEvidence = clone(evidence);
  setStatus(session, DialogueStatus.ACKNOWLEDGED, runtimeOptions.clock);
  emit(session, DialogueEventType.NPC_DIALOG_NEXT, {
    authorityEvidence: clone(evidence),
  }, runtimeOptions);
  emit(session, DialogueEventType.NPC_DIALOG_CLOSE, {}, runtimeOptions);
  setStatus(session, DialogueStatus.COMPLETED, runtimeOptions.clock);
  session.updatedAt = nowIso(runtimeOptions.clock);
  return session;
}

export function resumeDialogueSession(sessionInput) {
  if (!sessionInput?.interactionId || !sessionInput?.questSessionId)
    throw new DialogueRuntimeError('CHECKPOINT_RESUME_FAILED');
  return clone(sessionInput);
}

export function projectDialogueSession(session) {
  return clone({
    dialogueSession: session,
    dialogueEvents: session?.events ?? [],
    dialogueTranscript: session?.transcript ?? [],
  });
}
