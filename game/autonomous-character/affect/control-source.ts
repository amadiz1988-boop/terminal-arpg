// AC2A — control provenance admission (GOV7 Parts B, 12).
//
// Control source is PROVENANCE ONLY. It is recorded on factual events so the
// operator can see who caused the event, but it NEVER gates psychological
// reduction and NEVER defines a separate personality / affect state.
//
// Events that predate provenance (or come from an unknown producer) default to
// AUTONOMOUS_LIFE; they are still reduced identically.

import type { LifeControlSource } from './types';

export function admitControlSource(value: unknown): LifeControlSource {
  if (typeof value !== 'string') return 'AUTONOMOUS_LIFE';
  const normalized = value.trim().toUpperCase();
  switch (normalized) {
    case 'PLAYER_CLIENT':
    case 'PLAYER':
    case 'HUMAN_PLAYER':
      return 'PLAYER_CLIENT';
    case 'SERVER_AGENT':
    case 'OPENKORE':
      return 'SERVER_AGENT';
    case 'AUTONOMOUS_LIFE':
    case 'AUTONOMOUS_CHARACTER':
    case 'LIFE_DIRECTOR':
      return 'AUTONOMOUS_LIFE';
    default:
      return 'AUTONOMOUS_LIFE';
  }
}