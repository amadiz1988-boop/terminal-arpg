import { describe, expect, it } from 'vitest';
import { planIntent } from '../../../game/autonomous-character/intent/planner';
import {
  makeIntent,
  observationWith,
  TEST_OBSERVATION,
  testCatalog,
} from './support/harness';

const catalog = testCatalog();

describe('AC3 planner — intent to PA command contract', () => {
  it('plans a single start_farm when already on the farm map', () => {
    const outcome = planIntent(makeIntent(), { catalog, observation: TEST_OBSERVATION });
    expect(outcome.kind).toBe('PLAN');
    if (outcome.kind !== 'PLAN') return;
    expect(outcome.plan.steps).toHaveLength(1);
    expect(outcome.plan.steps[0].action).toBe('start_farm');
    expect(outcome.plan.steps[0].payload).toMatchObject({
      targetMap: 'prt_fild08',
      mobId: 1002,
      skillEnabled: false,
      skillId: 0,
      survivalEnabled: true,
      deathRecoveryEnabled: false,
    });
  });

  it('plans navigation then farm for a remote zone with a route', () => {
    const outcome = planIntent(
      makeIntent({ logicalDestination: 'zone:remote' }),
      { catalog, observation: TEST_OBSERVATION },
    );
    expect(outcome.kind).toBe('PLAN');
    if (outcome.kind !== 'PLAN') return;
    expect(outcome.plan.steps.map((step) => step.action)).toEqual([
      'start_navigation',
      'start_farm',
    ]);
    expect(outcome.plan.steps[0].payload).toMatchObject({
      route: [{ map: 'prt_fild08', x: 200, y: 200, portalTo: 'pay_fild01' }],
    });
  });

  it('defers instead of guessing when a route is unavailable', () => {
    const outcome = planIntent(
      makeIntent({ logicalDestination: 'zone:noroute' }),
      { catalog, observation: TEST_OBSERVATION },
    );
    expect(outcome.kind).toBe('DEFER');
    if (outcome.kind !== 'DEFER') return;
    expect(outcome.reasonCode).toBe('DESTINATION_UNRESOLVED');
    expect(outcome.detail).toContain('NO_ROUTE_TO');
  });

  it('defers an unknown or missing logical destination', () => {
    expect(planIntent(makeIntent({ logicalDestination: 'zone:ghost' }), { catalog }).kind).toBe(
      'DEFER',
    );
    expect(planIntent(makeIntent({ logicalDestination: undefined }), { catalog }).kind).toBe(
      'DEFER',
    );
  });

  it('completes RETURN_TOWN without a command when already in town', () => {
    const outcome = planIntent(
      makeIntent({ intentType: 'RETURN_TOWN', logicalDestination: 'town:prontera' }),
      { catalog, observation: observationWith({ map: 'prontera' }) },
    );
    expect(outcome.kind).toBe('NOOP');
  });

  it('no-ops IDLE_PERSONAL_TIME when already idle and stops otherwise', () => {
    const idle = planIntent(
      makeIntent({ intentType: 'IDLE_PERSONAL_TIME' }),
      { catalog, observation: TEST_OBSERVATION },
    );
    expect(idle.kind).toBe('NOOP');

    const busy = planIntent(
      makeIntent({ intentType: 'IDLE_PERSONAL_TIME' }),
      { catalog, observation: observationWith({ agentMode: 'AUTO_FARM' }) },
    );
    expect(busy.kind).toBe('PLAN');
    if (busy.kind !== 'PLAN') return;
    expect(busy.plan.steps[0].action).toBe('stop');
    expect(busy.plan.steps[0].tolerateRejection).toBe(true);
  });

  it('never emits a route step for a deferred/blocked action', () => {
    const outcome = planIntent(makeIntent({ intentType: 'QUEST' }), {
      catalog,
      observation: TEST_OBSERVATION,
    });
    expect(outcome.kind).toBe('DEFER');
    if (outcome.kind !== 'DEFER') return;
    expect(outcome.reasonCode).toBe('CAPABILITY_NOT_PASS');
  });
});
