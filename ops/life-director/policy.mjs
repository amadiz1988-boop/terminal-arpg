// Life Director V1: pure decision policy.
//
// Decides the next high-level intent for one resident character. It owns no
// world truth: rAthena and the Persistent Agent (PA) are the execution and world
// authorities, the Event Ledger is history. This module never performs I/O.
//
// Rules (docs/research/character-autonomy-pre-implementation-research-v1.md):
// - CONTINUITY IS DEFAULT. CONTINUE_CURRENT_ACTIVITY is always a candidate and
//   wins unless another candidate beats it by the hysteresis margin after the
//   minimum dwell time.
// - HARD interrupts (survival, supply, death, capacity) belong to PA reflexes.
//   Life Director only observes them; GOAL_BLOCKED hands control back.
// - Stale or non-resident observations produce WAIT, never a command.
// - At most one command per character per decision; every command carries
//   issuer LIFE_DIRECTOR and the current authority epoch.

import { legalHuntOptions } from './hunt-map.mjs';
import { addHuntTime, foldEvents, markVisit, scoreMap } from './experience.mjs';
import { effectiveTemperament } from './mood.mjs';

export const Goal = Object.freeze({ HUNT: 'HUNT', SOCIAL_BREAK: 'SOCIAL_BREAK', IDLE: 'IDLE', QUEST: 'QUEST' });

export const Outcome = Object.freeze({
  STAND_DOWN: 'STAND_DOWN',
  WAIT: 'WAIT',
  OBSERVE: 'OBSERVE',
  CONTINUE: 'CONTINUE',
  ISSUE: 'ISSUE',
});

export const Reason = Object.freeze({
  AUTHORITY_NOT_OWNED: 'AUTHORITY_NOT_OWNED',
  AUTHORITY_EPOCH_CHANGED: 'AUTHORITY_EPOCH_CHANGED',
  DISCORD_IDENTITY_REQUIRED: 'DISCORD_IDENTITY_REQUIRED',
  LIVE_STALE: 'LIVE_STALE',
  NOT_RESIDENT: 'NOT_RESIDENT',
  COMMAND_PENDING: 'COMMAND_PENDING',
  COMMAND_REJECTED: 'COMMAND_REJECTED',
  PA_REFLEX_ACTIVE: 'PA_REFLEX_ACTIVE',
  GOAL_BLOCKED: 'GOAL_BLOCKED',
  DEATH_RECOVERED: 'DEATH_RECOVERED',
  NATURAL_BOUNDARY: 'NATURAL_BOUNDARY',
  HEARTBEAT: 'HEARTBEAT',
  CONTINUITY_DEFAULT: 'CONTINUITY_DEFAULT',
  MIN_DWELL_NOT_REACHED: 'MIN_DWELL_NOT_REACHED',
  HYSTERESIS_NOT_EXCEEDED: 'HYSTERESIS_NOT_EXCEEDED',
  INITIAL_GOAL: 'INITIAL_GOAL',
  GOAL_NOT_RUNNING: 'GOAL_NOT_RUNNING',
  RETRY_BUDGET_EXHAUSTED: 'RETRY_BUDGET_EXHAUSTED',
  SOCIAL_BREAK_DUE: 'SOCIAL_BREAK_DUE',
  SOCIAL_BREAK_COMPLETE: 'SOCIAL_BREAK_COMPLETE',
  RESUME_PARENT_GOAL: 'RESUME_PARENT_GOAL',
  EXECUTOR_NOT_ACCEPTED: 'EXECUTOR_NOT_ACCEPTED',
  GOAL_ON_COOLDOWN: 'GOAL_ON_COOLDOWN',
  FALLBACK_IDLE: 'FALLBACK_IDLE',
  STEP_ADVANCE: 'STEP_ADVANCE',
  HUNT_MAP_PROFILE: 'HUNT_MAP_PROFILE',
});

export const OWNED_AUTHORITIES = new Set(['WORLD_OWNED', 'AUTONOMOUS']);

export const DEFAULT_CONFIG = Object.freeze({
  staleLiveMs: 15_000,
  heartbeatMs: 60_000,
  minDwellMs: 20 * 60_000,
  hysteresis: 0.15,
  blockedCooldownMs: 30 * 60_000,
  rejectedCooldownMs: 10 * 60_000,
  goalRetryBudget: 2,
  socialBreakAfterMs: 90 * 60_000,
  socialBreakDurationMs: 10 * 60_000,
  // V1 executors accepted for autonomy. QUEST waits for M2.
  acceptedGoals: ['HUNT', 'SOCIAL_BREAK', 'IDLE'],
});

// A new resident starts with this state. The worker persists it with a CAS
// revision; nothing here is authoritative world state.
export function initialState({ charId, accountId, authority, authorityEpoch, profile }) {
  if (!Number.isSafeInteger(charId) || charId <= 0) throw new TypeError('charId');
  return {
    charId,
    accountId,
    authority,
    authorityEpoch,
    profile, // { huntMap, farmRules, town: { map, x, y }, emotionIds }
    goalStack: [],   // [{ goal, startedAt, parent, resumeAt, step }]
    cooldowns: {},   // goal -> until ms
    retries: {},     // goal -> count of GOAL_NOT_RUNNING reissues
    ledgerCursor: 0,
    pendingCommand: null, // { commandId, goal, step }
    lastHeartbeatAt: 0,
    revision: 0,
  };
}

export function currentGoal(state) {
  return state.goalStack.length ? state.goalStack[state.goalStack.length - 1] : null;
}

function clone(value) {
  return structuredClone(value);
}

function result(outcome, reasons, nextState, extra = {}) {
  return { outcome, reasons, nextState, command: null, ...extra };
}

function onCooldown(state, goal, now) {
  return (state.cooldowns[goal] ?? 0) > now;
}

// A resumed parent goal counts time from its resumption, not its first start.
function activeSince(entry) {
  return entry.resumedAt ?? entry.startedAt;
}

// Hunt target for a HUNT that starts, resumes or recovers (decision C):
// layer 1 legal window (shared teleport catalog + level fit), then the day
// plan's preferred maps in order, then the resident's own experience ranked
// with today's motive and mood-adjusted temperament. Without huntOptions the
// fixed profile map is used.
export function chooseHuntTarget(state, observation) {
  const profile = state.profile ?? {};
  if (Array.isArray(observation.huntOptions)) {
    const baseLevel = observation.live?.baseLevel;
    if (!Number.isSafeInteger(baseLevel) || baseLevel <= 0) return { choice: null, reasons: ['HUNT_MAP_LEVEL_UNKNOWN'] };
    const legal = legalHuntOptions(observation.huntOptions, baseLevel);
    if (!legal.length) return { choice: null, reasons: ['HUNT_MAP_NO_LEVEL_FIT'] };
    const previousMap = state.lastHuntMap ?? null;
    const pick = (option, by) => {
      const reasons = [`HUNT_MAP:${option.map}`, `HUNT_MAP_BY:${by}`];
      if (previousMap && option.map === previousMap) reasons.push('HUNT_MAP_KEPT');
      else if (previousMap) reasons.push('HUNT_MAP_CHANGED');
      return { choice: { map: option.map, anchor: { x: option.landing.x, y: option.landing.y } }, reasons };
    };
    const byMap = new Map(legal.map((o) => [o.map, o]));
    const planned = (state.dayPlan?.maps ?? []).map((m) => byMap.get(m)).find(Boolean);
    if (planned) return pick(planned, 'DAY_PLAN');
    const temperament = effectiveTemperament(state.genesis?.temperament, state.mood);
    const motive = state.dayPlan?.motive ?? 'LEVEL_UP';
    const ranked = legal.map((option) => ({ option, score: scoreMap({ option, baseLevel, experience: state.experience, temperament, motive, previousMap }).total }))
      .sort((a, b) => b.score - a.score || a.option.map.localeCompare(b.option.map));
    return pick(ranked[0].option, 'EXPERIENCE');
  }
  if (profile.huntMap && profile.huntAnchor)
    return { choice: { map: profile.huntMap, anchor: profile.huntAnchor }, reasons: [Reason.HUNT_MAP_PROFILE] };
  return { choice: null, reasons: ['HUNT_MAP_NO_PROFILE'] };
}

// Scores are a readable rule table, not a tuned utility function.
function scoreCandidates(state, observation, config) {
  const now = observation.now;
  const top = currentGoal(state);
  const huntedFor = top && top.goal === 'HUNT' ? now - activeSince(top) : 0;
  const rows = [];
  const add = (goal, score, reason) => rows.push({ goal, score, reason });
  for (const goal of ['HUNT', 'SOCIAL_BREAK', 'IDLE', 'QUEST']) {
    if (!config.acceptedGoals.includes(goal)) { add(goal, null, Reason.EXECUTOR_NOT_ACCEPTED); continue; }
    if (onCooldown(state, goal, now)) { add(goal, null, Reason.GOAL_ON_COOLDOWN); continue; }
    if (goal === 'HUNT')
      add(goal, state.profile?.farmRules && chooseHuntTarget(state, observation).choice ? 0.6 : null, 'HUNT_PROFILE');
    if (goal === 'SOCIAL_BREAK')
      add(goal, state.profile?.town ? (huntedFor >= config.socialBreakAfterMs ? 0.8 : 0.2 + (config.socialBias ?? 0)) : null,
        huntedFor >= config.socialBreakAfterMs ? Reason.SOCIAL_BREAK_DUE : 'SOCIAL_BASELINE');
    if (goal === 'IDLE') add(goal, 0.1, Reason.FALLBACK_IDLE);
  }
  return rows;
}

// Translate the current goal and its step into at most one PA command.
export function planCommand(state, observation) {
  const top = currentGoal(state);
  if (!top) return null;
  const live = observation.live;
  const profile = state.profile ?? {};
  if (top.goal === 'HUNT') {
    const target = top.target ?? { map: profile.huntMap, anchor: profile.huntAnchor };
    if (live.agentMode === 'AUTO_FARM') {
      // A re-chosen map ends the old farm session first. farmMap is the PA
      // farm target (persistent_agent_state.target_map), so a supply trip
      // through town never looks like a different hunt.
      if (live.farmMap && live.farmMap !== target.map) return { action: 'stop_farm', payload: {}, step: 'STOP_FARM' };
      return null;
    }
    if (live.map !== target.map)
      return {
        action: 'world_map_teleport',
        payload: { targetMap: target.map, kind: 'farm', anchorX: target.anchor.x, anchorY: target.anchor.y },
        step: 'TRAVEL',
      };
    return { action: 'start_farm', payload: { ...profile.farmRules, targetMap: target.map }, step: 'FARM' };
  }
  if (top.goal === 'SOCIAL_BREAK') {
    if (live.agentMode === 'AUTO_FARM') return { action: 'stop_farm', payload: {}, step: 'STOP_FARM' };
    const town = profile.town;
    if (live.map !== town.map)
      return { action: 'world_map_teleport', payload: { targetMap: town.map, kind: 'town', anchorX: town.x, anchorY: town.y }, step: 'TRAVEL' };
    if (!top.lingered && live.agentMode === 'PERSISTENT_IDLE')
      return { action: 'start_navigation', payload: { route: [{ map: town.map, x: town.x, y: town.y }] }, step: 'LINGER' };
    const emotions = profile.emotionIds ?? [];
    if (emotions.length && top.lingered && !top.emoted)
      return { action: 'social_emotion', payload: { emotionId: emotions[top.startedAt % emotions.length] }, step: 'EMOTE' };
    return null;
  }
  if (top.goal === 'IDLE') {
    if (live.agentMode === 'AUTO_FARM') return { action: 'stop_farm', payload: {}, step: 'STOP_FARM' };
    return null;
  }
  return null;
}

function pushGoal(state, goal, now, parent = null) {
  state.goalStack.push({ goal, startedAt: now, parent, step: null });
}

function replaceGoal(state, goal, now) {
  state.goalStack = [];
  pushGoal(state, goal, now);
}

// Main entry. observation:
// { now, authority: { value, epoch }, discordLinked,
//   live: { resident, ageMs, agentMode, map, reflexActive, revision },
//   pendingCommand: { status, reason } | null,
//   events: [{ eventId, type, facts }] }  (ledger rows after state.ledgerCursor)
export function decide(stateIn, observation, config = DEFAULT_CONFIG) {
  const state = clone(stateIn);
  const now = observation.now;
  const reasons = [];

  // 1. Authority.
  const authority = observation.authority ?? {};
  if (!OWNED_AUTHORITIES.has(authority.value))
    return result(Outcome.STAND_DOWN, [Reason.AUTHORITY_NOT_OWNED], state);
  if (authority.value === 'AUTONOMOUS' && !observation.discordLinked)
    return result(Outcome.STAND_DOWN, [Reason.DISCORD_IDENTITY_REQUIRED], state);
  if (authority.epoch !== state.authorityEpoch || authority.value !== state.authority) {
    state.authority = authority.value;
    state.authorityEpoch = authority.epoch;
    state.pendingCommand = null;
    reasons.push(Reason.AUTHORITY_EPOCH_CHANGED);
  }

  // 2. Ledger events since the cursor (facts only; order preserved).
  let boundary = false;
  let retarget = false;
  state.experience = foldEvents(state.experience ?? {}, observation.events, now);
  for (const event of observation.events ?? []) {
    state.ledgerCursor = Math.max(state.ledgerCursor, Number(event.eventId) || 0);
    if (event.type === 'GOAL_BLOCKED') {
      const top = currentGoal(state);
      if (top) state.cooldowns[top.goal] = now + config.blockedCooldownMs;
      reasons.push(`${Reason.GOAL_BLOCKED}:${event.facts?.reason ?? 'UNSPECIFIED'}`);
      boundary = true;
    } else if (event.type === 'DEATH_RECOVERED') {
      reasons.push(Reason.DEATH_RECOVERED);
      boundary = true;
      retarget = true;
    } else if (event.type === 'FARM_SESSION_STOPPED' || event.type === 'MAP_CHANGED') {
      boundary = true;
    }
  }

  // 3. Observation freshness.
  const live = observation.live;
  if (!live || !live.resident) return result(Outcome.WAIT, [...reasons, Reason.NOT_RESIDENT], state);
  if (!(live.ageMs <= config.staleLiveMs)) return result(Outcome.WAIT, [...reasons, Reason.LIVE_STALE], state);

  // Time actually spent farming the chosen map feeds the resident's experience.
  {
    const hunting = currentGoal(state);
    if (hunting?.goal === 'HUNT' && hunting.target && live.agentMode === 'AUTO_FARM' &&
        (live.farmMap ?? live.map) === hunting.target.map && state.lastTickAt) {
      const elapsed = Math.min(now - state.lastTickAt, 10 * 60_000);
      state.experience = addHuntTime(state.experience, hunting.target.map, elapsed, now);
      state.dayHuntMs = (state.dayHuntMs ?? 0) + Math.max(0, elapsed);
    }
    state.lastTickAt = now;
  }

  // 4. The previous command.
  if (state.pendingCommand) {
    const status = observation.pendingCommand?.status;
    if (status === 'QUEUED' || status === 'ACCEPTED' || status === undefined)
      return result(Outcome.WAIT, [...reasons, Reason.COMMAND_PENDING], state);
    const done = state.pendingCommand;
    state.pendingCommand = null;
    if (status === 'REJECTED') {
      state.cooldowns[done.goal] = now + config.rejectedCooldownMs;
      reasons.push(`${Reason.COMMAND_REJECTED}:${observation.pendingCommand?.reason ?? 'UNSPECIFIED'}`);
      boundary = true;
    } else {
      const top = currentGoal(state);
      if (top && top.goal === done.goal) {
        top.step = done.step;
        if (done.step === 'LINGER') top.lingered = true;
        if (done.step === 'EMOTE') top.emoted = true;
      }
      reasons.push(Reason.STEP_ADVANCE);
    }
  }

  // 5. PA reflexes own HARD interrupts.
  if (live.reflexActive) return result(Outcome.OBSERVE, [...reasons, Reason.PA_REFLEX_ACTIVE], state);

  // 6. Return Contract: a finished micro activity resumes its parent.
  let top = currentGoal(state);
  if (top && top.goal === 'SOCIAL_BREAK' && now - top.startedAt >= config.socialBreakDurationMs) {
    state.goalStack.pop();
    reasons.push(Reason.SOCIAL_BREAK_COMPLETE);
    top = currentGoal(state);
    if (top) {
      top.step = null;
      top.resumedAt = now;
      reasons.push(Reason.RESUME_PARENT_GOAL);
      retarget = true;
    }
    boundary = true;
  }
  if (top && onCooldown(state, top.goal, now)) {
    state.goalStack = [];
    top = null;
  }

  // 7. Choose a goal at boundaries, on heartbeat, or when there is none.
  const heartbeatDue = now - state.lastHeartbeatAt >= config.heartbeatMs;
  if (heartbeatDue) state.lastHeartbeatAt = now;
  if (!top) {
    const best = scoreCandidates(state, observation, config)
      .filter((row) => row.score !== null)
      .sort((a, b) => b.score - a.score)[0];
    replaceGoal(state, best.goal, now);
    reasons.push(Reason.INITIAL_GOAL, `CHOSEN:${best.goal}`);
    top = currentGoal(state);
    state.retries = {};
  } else if (boundary || heartbeatDue) {
    reasons.push(boundary ? Reason.NATURAL_BOUNDARY : Reason.HEARTBEAT);
    const dwell = now - activeSince(top);
    const rows = scoreCandidates(state, observation, config);
    const current = rows.find((row) => row.goal === top.goal)?.score ?? 0;
    const best = rows.filter((row) => row.score !== null && row.goal !== top.goal)
      .sort((a, b) => b.score - a.score)[0];
    if (!best || best.score <= current + config.hysteresis) {
      reasons.push(Reason.CONTINUITY_DEFAULT, Reason.HYSTERESIS_NOT_EXCEEDED);
    } else if (dwell < config.minDwellMs) {
      reasons.push(Reason.CONTINUITY_DEFAULT, Reason.MIN_DWELL_NOT_REACHED);
    } else if (best.goal === 'SOCIAL_BREAK' && top.goal === 'HUNT') {
      pushGoal(state, 'SOCIAL_BREAK', now, 'HUNT');
      reasons.push(Reason.SOCIAL_BREAK_DUE, `CHOSEN:SOCIAL_BREAK`);
    } else {
      replaceGoal(state, best.goal, now);
      reasons.push(`CHOSEN:${best.goal}`);
    }
    top = currentGoal(state);
  } else {
    reasons.push(Reason.CONTINUITY_DEFAULT);
  }

  // 7b. A HUNT picks its map when it starts, resumes or recovers; never mid-hunt.
  if (top.goal === 'HUNT' && (!top.target || retarget)) {
    const picked = chooseHuntTarget(state, observation);
    reasons.push(...picked.reasons);
    if (!picked.choice) {
      state.cooldowns.HUNT = now + config.blockedCooldownMs;
      state.goalStack = [];
      return result(Outcome.WAIT, reasons, state);
    }
    top.target = picked.choice;
    state.lastHuntMap = picked.choice.map;
    state.experience = markVisit(state.experience ?? {}, picked.choice.map, now);
  }

  // 8. One command toward the current goal.
  const plan = planCommand(state, observation);
  if (!plan) {
    // The goal is running as intended: a later drop counts as a fresh attempt.
    if (top.goal === 'HUNT' && live.agentMode === 'AUTO_FARM') state.retries = {};
    return result(Outcome.CONTINUE, reasons, state);
  }
  const retryKey = `${top.goal}:${plan.step}`;
  state.retries[retryKey] = (state.retries[retryKey] ?? 0) + 1;
  if (plan.step === 'FARM' && state.retries[retryKey] > 1) reasons.push(Reason.GOAL_NOT_RUNNING);
  if (state.retries[retryKey] > config.goalRetryBudget + 1) {
    state.cooldowns[top.goal] = now + config.blockedCooldownMs;
    state.goalStack = [];
    return result(Outcome.WAIT, [...reasons, Reason.RETRY_BUDGET_EXHAUSTED], state);
  }
  const command = {
    action: plan.action,
    payload: plan.payload,
    issuer: 'LIFE_DIRECTOR',
    authorityEpoch: state.authorityEpoch,
    expectedRevision: live.revision,
  };
  state.pendingCommand = { goal: top.goal, step: plan.step, commandId: null };
  return { outcome: Outcome.ISSUE, reasons, nextState: state, command };
}
