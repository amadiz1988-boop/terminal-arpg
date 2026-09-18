// Module 12 — Recent psychological state (derived, short-term).
//
// These are NOT permanent personality traits. They are derived from factual
// recent events and decay on a minutes/hours scale.
//
// Time scales:
//   Needs:               minutes / hours
//   Relationships/Habits: days / weeks
//   Personality:         weeks / months / longer
//   Recent state:        minutes / hours

import type { RecentPsychologicalState } from './types';

export type RecentEventType =
  | 'SUCCESS'
  | 'FAILURE'
  | 'SOCIAL_POSITIVE'
  | 'SOCIAL_NEGATIVE'
  | 'SURVIVAL';

export interface RecentEvent {
  readonly type: RecentEventType;
  readonly tick: number;
  readonly weight: number;
}

export interface RecentEventLog {
  readonly events: readonly RecentEvent[];
  readonly windowTicks: number;
}

export function createRecentEventLog(windowTicks = 24): RecentEventLog {
  return { events: [], windowTicks };
}

/** Append an event, dropping entries older than the window. */
export function pushRecentEvent(log: RecentEventLog, event: RecentEvent): RecentEventLog {
  const cutoff = event.tick - log.windowTicks;
  const kept = log.events.filter((e) => e.tick >= cutoff);
  kept.push(event);
  return { ...log, events: kept };
}

export function pushRecentEvents(log: RecentEventLog, events: readonly RecentEvent[]): RecentEventLog {
  let next = log;
  for (const event of events) next = pushRecentEvent(next, event);
  return next;
}

/**
 * Derive the five short-term states from factual recent events, with linear
 * decay across the window. All values are 0..100.
 */
export function deriveRecentState(log: RecentEventLog, tick: number): RecentPsychologicalState {
  const window = Math.max(1, log.windowTicks);
  let success = 0;
  let failure = 0;
  let socialPos = 0;
  let socialNeg = 0;
  let survival = 0;

  for (const event of log.events) {
    const age = Math.max(0, tick - event.tick);
    if (age > window) continue;
    const decay = 1 - age / window;
    const value = event.weight * decay;
    switch (event.type) {
      case 'SUCCESS': success += value; break;
      case 'FAILURE': failure += value; break;
      case 'SOCIAL_POSITIVE': socialPos += value; break;
      case 'SOCIAL_NEGATIVE': socialNeg += value; break;
      case 'SURVIVAL': survival += value; break;
    }
  }

  const clamp = (v: number) => Math.min(100, Math.max(0, v));
  const recentSuccess = clamp(success * 20);
  const recentFailure = clamp(failure * 20);
  const socialSatisfaction = clamp(socialPos * 25 - socialNeg * 20 + 40);
  const frustration = clamp(recentFailure * 0.8 + socialNeg * 25);
  const confidence = clamp(45 + recentSuccess * 0.9 - recentFailure * 0.9 - survival * 15);

  return {
    RecentSuccess: recentSuccess,
    RecentFailure: recentFailure,
    SocialSatisfaction: socialSatisfaction,
    Frustration: frustration,
    Confidence: confidence,
  };
}

export function neutralRecentState(): RecentPsychologicalState {
  return deriveRecentState(createRecentEventLog(), 0);
}
