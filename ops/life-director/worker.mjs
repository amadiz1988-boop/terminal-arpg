// Life Director V1: one scheduling pass. All I/O is injected so the pass is
// deterministic under test. The MariaDB adapter (store.mjs builders) and the
// process loop are wired separately and are not started by this module.
//
// Guarantees per resident per pass:
// - the kill switch is checked first; when off nothing is written;
// - the decision state is saved with CAS before any command is enqueued, so a
//   concurrent writer can never cause a command without a recorded decision;
// - at most one PA command (macro step or chat reply), tracked as pending;
// - every decision, including WAIT and STAND_DOWN, is recorded with reasons.

import { DEFAULT_CONFIG, Outcome, decide, initialState } from './policy.mjs';
import { DEFAULT_LIMITS, composeReply, planReply, pruneUsage } from './dialogue.mjs';
import { generateGenesis, personaStyle, personalizeConfig } from './genesis.mjs';
import { temperamentWords } from './genesis.mjs';
import { gameDay, motiveConfig, reflectDay, ruleDayPlan } from './day-plan.mjs';
import { buildDayFacts, summarizeDay } from './day-facts.mjs';
import { initialMood, moodWords, reconcileMood } from './mood.mjs';
import { legalHuntOptions } from './hunt-map.mjs';
import { checkAction } from './permissions.mjs';
import { nextVoiceState, voiceLines } from './voice.mjs';

const SPEAKING = new Set([Outcome.CONTINUE, Outcome.OBSERVE]);

// Once per game day: reflect on the finished day (diary + mood) and plan the
// new one. The first day of a resident has nothing to reflect on, so it only
// plans from rules. Returns reason codes for the decision record.
async function dailyReflection({ io, state, resident, observation, now, usage, limits, provider }) {
  const today = gameDay(now);
  if (state.reflectedDay === today || !observation.live?.resident || !Array.isArray(observation.huntOptions)) return [];
  const temperament = state.genesis.temperament;
  const baseLevel = observation.live.baseLevel;
  const options = legalHuntOptions(observation.huntOptions, baseLevel);
  const reasons = [];
  if (state.reflectedDay == null) {
    state.dayPlan = ruleDayPlan({ charId: state.charId, day: today, temperament, experience: state.experience ?? {},
      options, baseLevel, previousMap: state.lastHuntMap ?? null, mood: state.mood });
  } else {
    const record = await io.loadDayRecord(state.charId, state.reflectedDay);
    const events = record?.events ?? [], messages = record?.messages ?? [];
    const facts = buildDayFacts({ events, messages, mapNames: observation.mapNames ?? {}, yesterdayPlan: state.dayPlan });
    state.mood = reconcileMood(state.mood, summarizeDay({ events, messages, huntMs: state.dayHuntMs ?? 0 }), temperament);
    const result = await reflectDay({
      provider, charId: state.charId, name: resident.name, style: temperamentWords(temperament),
      moodText: moodWords(state.mood, temperament), temperament, mood: state.mood, experience: state.experience ?? {},
      options, baseLevel, previousMap: state.lastHuntMap ?? null, facts,
      knownNames: [...new Set(messages.map((m) => m.senderName).filter(Boolean))], now, usage, limits,
    });
    if (result.called) usage.calls.push({ at: now, residentId: state.charId, sender: '__REFLECTION__' });
    await io.saveDiary({ charId: state.charId, day: state.reflectedDay, diary: result.diary, facts, plan: result.plan });
    state.dayPlan = result.plan;
    reasons.push(`DIARY:${result.diary.source}`);
  }
  state.reflectedDay = today;
  state.dayHuntMs = 0;
  reasons.push(`DAY_PLAN:${state.dayPlan.source}:${state.dayPlan.motive}`);
  return reasons;
}

// decideFn is injectable for tests only; production uses policy.decide.
// provider serves short chat replies; reflectionProvider serves the daily
// reflection, which needs a longer reply (defaults to provider).
export async function runTick({ io, now, config = DEFAULT_CONFIG, limits = DEFAULT_LIMITS, provider = null,
  reflectionProvider = provider, decideFn = decide }) {
  if (!(await io.enabled())) return { stopped: true, reason: 'KILL_SWITCH', decisions: [] };
  const decisions = [];
  let usage = pruneUsage(await io.loadUsage(), now);
  for (const resident of await io.listResidents()) {
    const stored = await io.loadState(resident.charId);
    const state = stored ?? initialState({
      charId: resident.charId, accountId: resident.accountId, authority: resident.authority,
      authorityEpoch: resident.authorityEpoch, profile: resident.profile,
    });
    state.inboxCursor ??= 0;
    state.lastReplyAt ??= {};
    // Genesis is generated once and stored; a reload never re-rolls it.
    state.genesis ??= resident.genesis ?? generateGenesis(state.charId);
    const observation = await io.loadObservation(state, now);
    state.experience ??= {};
    state.mood ??= initialMood(state.genesis.temperament);
    const dayReasons = io.loadDayRecord
      ? await dailyReflection({ io, state, resident, observation, now, usage, limits, provider: reflectionProvider })
      : [];
    const personal = motiveConfig(personalizeConfig(config, state.genesis.temperament),
      state.dayPlan?.motive, state.mood, state.genesis.temperament);
    const decision = decideFn(state, observation, personal);
    let next = decision.nextState;
    let command = decision.command;
    let replySource = null;

    if (!command && SPEAKING.has(decision.outcome) && observation.live?.resident) {
      const inbox = await io.loadInbox(state.charId, state.inboxCursor);
      for (const message of inbox) {
        next.inboxCursor = Math.max(next.inboxCursor, message.inboxId);
        if (message.kind === 'AREA' && !personal.replyToAreaMentions) continue;
        const plan = planReply({ message, residentName: resident.name, residentId: state.charId, usage, now, limits, lastReplyAt: next.lastReplyAt });
        if (plan.mode === 'SKIP') continue;
        const reply = await composeReply({
          plan, provider, persona: { name: resident.name, style: personaStyle(state.genesis.temperament) },
          facts: observation.facts ?? [], message, limits, seed: message.inboxId,
          busy: observation.live.agentMode === 'AUTO_FARM',
        });
        if (!reply.text) continue;
        if (reply.source === 'LLM') usage.calls.push({ at: now, residentId: state.charId, sender: message.senderName });
        next.lastReplyAt[message.senderName] = now;
        command = {
          action: 'social_private',
          payload: { target: message.senderName, message: reply.text },
          issuer: 'LIFE_DIRECTOR',
          authorityEpoch: next.authorityEpoch,
          expectedRevision: observation.live.revision,
        };
        next.pendingCommand = { goal: 'REPLY', step: 'REPLY', commandId: null };
        replySource = reply.source;
        break;
      }
    }

    let commandId = null;
    // Permission gate: equipment belongs to the owner of an AUTONOMOUS
    // character; a refused command is never enqueued and is recorded.
    let permissionReason = null;
    if (command) {
      const permitted = checkAction(next.authority, command);
      if (!permitted.ok) {
        permissionReason = `PERMISSION_DENIED:${permitted.reason}:${command.action}`;
        command = null;
        next.pendingCommand = null;
      }
    }
    if (command) {
      commandId = io.newCommandId();
      next.pendingCommand = { ...next.pendingCommand, commandId };
    }
    // The character's voice for the intent panel (G8L-85): fixed templates,
    // arrival only after Native confirmed the teleport.
    const lines = voiceLines({ before: stored ?? {}, next, decision, command, observation, dayReasons });
    if (dayReasons.some((r) => r.startsWith('DIARY:'))) {
      const mood = moodWords(next.mood, next.genesis.temperament);
      if (mood) lines.unshift({ kind: 'MOOD', text: mood.replace(/^最近的狀態：/, '').replace(/。$/, ''), sourceReason: 'DAILY_MOOD' });
    }
    next.voice = nextVoiceState({ before: stored ?? {}, command, commandId, observation, lines });
    const saved = await io.saveState(next, stored ? stored.revision : null);
    if (!saved) {
      const entry = { charId: state.charId, authorityEpoch: next.authorityEpoch, outcome: 'CAS_CONFLICT', reasons: ['STATE_REVISION_CHANGED'] };
      await io.recordDecision(entry);
      decisions.push(entry);
      continue;
    }
    if (command) await io.enqueueCommand({ commandId, charId: state.charId, ...command });
    const top = next.goalStack[next.goalStack.length - 1];
    const entry = {
      charId: state.charId,
      authorityEpoch: next.authorityEpoch,
      outcome: command && decision.outcome !== Outcome.ISSUE ? 'REPLY' : decision.outcome,
      goal: top?.goal ?? null,
      reasons: [...dayReasons, ...decision.reasons, ...(permissionReason ? [permissionReason] : [])],
      ...(permissionReason ? { outcome: 'DENIED' } : {}), // outcome column is VARCHAR(16)
      commandId,
      commandAction: command?.action ?? null,
      replySource,
    };
    await io.recordDecision(entry);
    decisions.push(entry);
    if (lines.length && io.recordThoughts) await io.recordThoughts(state.charId, lines);
    entry.thoughts = lines.map((l) => l.text);
  }
  await io.saveUsage(usage);
  return { stopped: false, decisions };
}
