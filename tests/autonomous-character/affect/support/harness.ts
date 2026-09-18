import { LifeEventLedger } from '../../../../game/autonomous-character/persistence/ledger';
import type { LedgerEventRecord } from '../../../../game/autonomous-character/persistence/ledger';
import { reduceLedgerEvent } from '../../../../game/autonomous-character/persistence/reducer';
import type { EventReductionResult } from '../../../../game/autonomous-character/persistence/reducer';
import { LifeStateStore } from '../../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../../game/autonomous-character/persistence/versions';
import { createNeeds } from '../../../../game/autonomous-character/needs';
import { createTraits } from '../../../../game/autonomous-character/personality';
import { createAffect } from '../../../../game/autonomous-character/affect/affect-vector';
import type { AffectVector, LifeControlSource } from '../../../../game/autonomous-character/affect/types';
import type { NeedVector, TraitVector } from '../../../../game/autonomous-character/types';

export const NOW = '2026-01-01T00:00:00.000Z';

export interface SeedOptions {
  readonly traits?: Partial<Record<keyof TraitVector, number>>;
  readonly needs?: Partial<Record<keyof NeedVector, number>>;
  readonly affect?: Partial<Record<keyof AffectVector, number>>;
}

export function seedCharacter(store: LifeStateStore, id: string, options: SeedOptions = {}): void {
  store.putCharacterKind({
    characterId: id,
    characterKind: 'AUTONOMOUS_CHARACTER',
    displayName: id,
    createdAtInGameDay: 0,
  });
  store.setPersonality(
    id,
    createTraits(options.traits ?? {}),
    CURRENT_MODEL_VERSIONS.personalityModelVersion,
    NOW,
  );
  store.setNeeds({
    characterId: id,
    values: createNeeds(options.needs ?? {}),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: NOW,
    lastEvaluatedTick: 0,
  });
  store.setAffect({
    characterId: id,
    values: createAffect(options.affect ?? {}),
    modelVersion: CURRENT_MODEL_VERSIONS.affectModelVersion,
    lastEvaluatedAt: NOW,
    lastEvaluatedTick: 0,
  });
}

export interface EventOptions {
  readonly targetIds?: readonly string[];
  readonly sequence?: number;
  readonly tick?: number;
  readonly controlSource?: LifeControlSource;
  readonly facts?: Readonly<Record<string, unknown>>;
}

export function makeEvent(
  actorId: string,
  eventType: string,
  options: EventOptions = {},
): LedgerEventRecord {
  const tick = options.tick ?? 1;
  const sequence = options.sequence ?? tick;
  return {
    eventId: `${actorId}:${eventType}:${tick}:${sequence}`,
    sessionId: actorId,
    sequence,
    actorId,
    targetIds: options.targetIds ?? [],
    eventType,
    occurredAt: NOW,
    inGameDay: Math.floor(tick / 96),
    tick,
    world: { map: 'test' },
    facts: options.facts ?? {},
    importance: 1,
    source: 'TEST',
    schemaVersion: 1,
    controlSource: options.controlSource ?? 'AUTONOMOUS_LIFE',
  };
}

/** Reduce one factual event through the single canonical AC2/AC2A reducer. */
export function processEvent(store: LifeStateStore, event: LedgerEventRecord): EventReductionResult {
  const ledger = new LifeEventLedger();
  const appended = ledger.append(event);
  return reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
}

export function affectOf(store: LifeStateStore, id: string): AffectVector {
  const record = store.getAffect(id);
  if (!record) throw new Error(`no affect for ${id}`);
  return record.values;
}