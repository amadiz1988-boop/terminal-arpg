// AC3 test harness. Deterministic clock, programmable fake PA port and a real
// AC2 Event Ledger round-trip sink. This file is test support, NOT production
// code: the fake port is never shipped as an executor.

import type { CharacterKind, WorldSafetyContext } from '../../../../game/autonomous-character/types';
import { createNeeds } from '../../../../game/autonomous-character/needs';
import {
  createHumanAutonomyGrant,
  type HumanAutonomyGrant,
  type LifeDirectorRuntimeView,
} from '../../../../game/autonomous-character/autonomy';
import {
  INTENT_CONTRACT_VERSION,
  type LifeIntent,
} from '../../../../game/autonomous-character/intent/contract';
import type {
  PersistentAgentAdmission,
  PersistentAgentExecutionRequest,
  PersistentAgentLifeFact,
  PersistentAgentObservation,
  PersistentAgentOutcome,
  PersistentAgentPort,
} from '../../../../game/autonomous-character/intent/port';
import {
  StaticDestinationCatalog,
  type DestinationCatalogConfig,
} from '../../../../game/autonomous-character/intent/destinations';
import type {
  AdapterSubmitContext,
  SubmitOutcome,
} from '../../../../game/autonomous-character/intent/adapter';

/** Narrow a rejected SubmitOutcome without tripping the discriminated union. */
export function rejectionReason(outcome: SubmitOutcome): string | undefined {
  return outcome.admitted ? undefined : outcome.reasonCode;
}

export function rejectionDetail(outcome: SubmitOutcome): string | undefined {
  return outcome.admitted ? undefined : outcome.detail;
}
import { LifeEventLedger } from '../../../../game/autonomous-character/persistence/ledger';
import type { LedgerEventInput } from '../../../../game/autonomous-character/persistence/ledger';
import { LifeStateStore } from '../../../../game/autonomous-character/persistence/store';
import { reduceLedgerEvent } from '../../../../game/autonomous-character/persistence/reducer';
import { CURRENT_MODEL_VERSIONS } from '../../../../game/autonomous-character/persistence/versions';
import type { IntentFactSink } from '../../../../game/autonomous-character/intent/ledger-bridge';

export const BASE_MS = Date.UTC(2026, 8, 18, 0, 0, 0);
export const MS_PER_TICK = 15 * 60 * 1000;

export interface TestClock {
  readonly nowMs: () => number;
  readonly nowIso: () => string;
  advance: (ms: number) => void;
}

export function createClock(startMs = BASE_MS): TestClock {
  let current = startMs;
  return {
    nowMs: () => current,
    nowIso: () => new Date(current).toISOString(),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

export const TEST_CATALOG_CONFIG: DestinationCatalogConfig = {
  farmTargets: {
    'zone:poring': { zoneId: 'zone:poring', targetMap: 'prt_fild08', mobId: 1002 },
    'zone:remote': {
      zoneId: 'zone:remote',
      targetMap: 'pay_fild01',
      mobId: 1002,
      route: [{ map: 'prt_fild08', x: 200, y: 200, portalTo: 'pay_fild01' }],
    },
    'zone:noroute': { zoneId: 'zone:noroute', targetMap: 'geffen_fild01', mobId: 1002 },
  },
  towns: {
    'town:prontera': {
      townId: 'town:prontera',
      targetMap: 'prontera',
      route: [{ map: 'prt_fild08', x: 50, y: 50, portalTo: 'prontera' }],
    },
  },
};

export function testCatalog(): StaticDestinationCatalog {
  return new StaticDestinationCatalog(TEST_CATALOG_CONFIG);
}

export const TEST_OBSERVATION: PersistentAgentObservation = {
  characterId: 'char-1',
  resident: true,
  hp: 1000,
  maxHp: 1000,
  sp: 100,
  maxSp: 100,
  zeny: 5000,
  map: 'prt_fild08',
  x: 100,
  y: 100,
  controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT',
  runtimeState: 'ACTIVE',
  agentMode: 'PERSISTENT_IDLE',
};

export function observationWith(
  overrides: Partial<PersistentAgentObservation>,
): PersistentAgentObservation {
  return { ...TEST_OBSERVATION, ...overrides };
}

export const BENIGN_SAFETY: WorldSafetyContext = {
  survivalEmergency: false,
  hpRatio: 1,
  supplyOk: true,
  dead: false,
};

export function unsafeSafety(overrides: Partial<WorldSafetyContext> = {}): WorldSafetyContext {
  return { ...BENIGN_SAFETY, survivalEmergency: true, hpRatio: 0.1, supplyOk: false, ...overrides };
}

export function makeIntent(overrides: Partial<LifeIntent> = {}): LifeIntent {
  const base: LifeIntent = {
    intentId: 'intent-1',
    characterId: 'char-1',
    intentType: 'SOLO_FARM',
    intentVersion: INTENT_CONTRACT_VERSION,
    createdAt: new Date(BASE_MS).toISOString(),
    expiresAt: new Date(BASE_MS + 10 * MS_PER_TICK).toISOString(),
    priority: 1,
    reasonCode: 'LIFE_DIRECTOR_SELECTED',
    logicalDestination: 'zone:poring',
    goalConstraints: {},
    permissionSnapshot: {
      autonomyLevel: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      offlineLifeOptIn: true,
      grantRevision: 1,
      allowedActions: ['SOLO_FARM', 'RETURN_TOWN', 'IDLE_PERSONAL_TIME'],
      capturedAtTick: 0,
    },
    decisionTraceRef: 'trace:intent-1',
    lifeStateVersion: 1,
    generation: 1,
    lifeStateRevision: 1,
  };
  const merged = { ...base, ...overrides };
  if (overrides.intentId !== undefined && overrides.decisionTraceRef === undefined) {
    merged.decisionTraceRef = `trace:${overrides.intentId}`;
  }
  return merged;
}

export function makeContext(overrides: Partial<AdapterSubmitContext> = {}): AdapterSubmitContext {
  const kind: CharacterKind = overrides.characterKind ?? 'AUTONOMOUS_CHARACTER';
  const grant: HumanAutonomyGrant =
    overrides.autonomyGrant ??
    createHumanAutonomyGrant({
      characterId: 'char-1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      grantedAtTick: 0,
      offlineLifeOptIn: true,
    });
  const runtime: LifeDirectorRuntimeView =
    overrides.runtime ?? { controlOwner: 'SERVER_AGENT', runtimeState: 'ONLINE' };
  const clock = createClock();
  return {
    nowMs: clock.nowMs(),
    nowIso: clock.nowIso(),
    characterKind: kind,
    autonomyGrant: grant,
    runtime,
    playerConnected: false,
    currentLifeStateRevision: 1,
    currentLifeDirectorGeneration: 1,
    safety: BENIGN_SAFETY,
    observation: TEST_OBSERVATION,
    ...overrides,
  };
}

export type FakeAdmissionMode = 'ACCEPT' | 'REJECT' | 'UNAVAILABLE';

export class FakePersistentAgentPort implements PersistentAgentPort {
  readonly dispatched: PersistentAgentExecutionRequest[] = [];
  readonly outcomes = new Map<string, PersistentAgentOutcome>();
  readonly admissions = new Map<string, PersistentAgentAdmission>();
  readonly lifeFacts: PersistentAgentLifeFact[] = [];
  observation: PersistentAgentObservation | null = TEST_OBSERVATION;
  mode: FakeAdmissionMode = 'ACCEPT';
  rejectReasonCode = 'invalid_transition';

  async readFacts(
    _characterId: string,
    sinceEventId: number,
  ): Promise<readonly PersistentAgentLifeFact[]> {
    return this.lifeFacts.filter((fact) => fact.eventId > sinceEventId);
  }

  /** Append a REAL PA life fact (as the map-server would write it). */
  addFact(
    partial: Partial<PersistentAgentLifeFact> & { eventType: string; sequence: number },
  ): PersistentAgentLifeFact {
    const fact: PersistentAgentLifeFact = {
      eventId: partial.eventId ?? partial.sequence,
      characterId: partial.characterId ?? 'char-1',
      sequence: partial.sequence,
      eventType: partial.eventType,
      occurredAt: partial.occurredAt ?? new Date(BASE_MS).toISOString(),
      facts: partial.facts ?? {},
      ...(partial.map === undefined ? {} : { map: partial.map }),
    };
    this.lifeFacts.push(fact);
    return fact;
  }

  async dispatch(
    request: PersistentAgentExecutionRequest,
  ): Promise<PersistentAgentAdmission> {
    this.dispatched.push(request);
    let admission: PersistentAgentAdmission;
    if (this.mode === 'UNAVAILABLE') {
      admission = {
        admitted: false,
        commandId: request.commandId,
        status: 'UNAVAILABLE',
        reasonCode: 'PA_UNAVAILABLE',
      };
    } else if (this.mode === 'REJECT') {
      admission = {
        admitted: false,
        commandId: request.commandId,
        status: 'REJECTED',
        reasonCode: this.rejectReasonCode,
      };
    } else {
      admission = {
        admitted: true,
        commandId: request.commandId,
        status: 'ACCEPTED',
        reasonCode: 'ACCEPTED',
      };
    }
    this.admissions.set(request.commandId, admission);
    return admission;
  }

  async pollOutcome(commandId: string): Promise<PersistentAgentOutcome | null> {
    return this.outcomes.get(commandId) ?? null;
  }

  async observe(): Promise<PersistentAgentObservation | null> {
    return this.observation;
  }

  complete(
    commandId: string,
    overrides: Partial<PersistentAgentOutcome> = {},
  ): PersistentAgentOutcome {
    const outcome: PersistentAgentOutcome = {
      commandId,
      characterId: 'char-1',
      status: 'COMPLETED',
      reasonCode: 'PA_COMMAND_COMPLETED',
      observedAt: new Date(BASE_MS).toISOString(),
      world: { map: 'prt_fild08' },
      ...overrides,
    };
    this.outcomes.set(commandId, outcome);
    return outcome;
  }

  fail(
    commandId: string,
    reasonCode = 'PA_COMMAND_FAILED',
    paReasonCode = 'invalid_transition',
  ): PersistentAgentOutcome {
    return this.complete(commandId, {
      status: 'FAILED',
      reasonCode,
      facts: { paReasonCode },
    });
  }

  interrupt(commandId: string, reasonCode = 'SAFETY_OVERRIDE'): PersistentAgentOutcome {
    return this.complete(commandId, { status: 'INTERRUPTED', reasonCode });
  }
}

export interface LedgerRoundTrip {
  readonly ledger: LifeEventLedger;
  readonly store: LifeStateStore;
  readonly sink: IntentFactSink;
  readonly reducedEventIds: string[];
}

/** Real AC2 Event Ledger + reducer sink (no fake completion events). */
export function createLedgerRoundTrip(characterId = 'char-1'): LedgerRoundTrip {
  const ledger = new LifeEventLedger();
  const store = new LifeStateStore();
  const reducedEventIds: string[] = [];
  const sequences = new Map<string, number>();
  store.setNeeds({
    characterId,
    values: createNeeds(),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: new Date(BASE_MS).toISOString(),
    lastEvaluatedTick: 0,
  });
  const sink: IntentFactSink = {
    emit(input) {
      const sequence = (sequences.get(input.characterId) ?? 0) + 1;
      sequences.set(input.characterId, sequence);
      const event: LedgerEventInput = {
        eventId: `${input.intentId}:${input.eventType}`,
        sessionId: input.characterId,
        sequence,
        actorId: input.characterId,
        eventType: input.eventType,
        occurredAt: input.occurredAt,
        inGameDay: 0,
        tick: sequence,
        world: input.map === undefined ? {} : { map: input.map },
        facts: input.facts,
        importance: input.importance,
        source: 'AC3_ADAPTER',
      };
      const appended = ledger.append(event);
      if (appended.inserted) {
        const reduced = reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
        if (reduced.applied) reducedEventIds.push(reduced.eventId);
      }
      return appended.record.eventId;
    },
  };
  return { ledger, store, sink, reducedEventIds };
}
