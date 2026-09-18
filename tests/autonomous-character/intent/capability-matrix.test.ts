import { describe, expect, it } from 'vitest';
import { HIGH_LEVEL_ACTIONS } from '../../../game/autonomous-character/types';
import {
  ACTION_CAPABILITY_MATRIX,
  BLOCKED_ACTIONS,
  DEFERRED_ACTIONS,
  IMPLEMENTED_ACTIONS,
  MATRIX_COVERS_ALL_ACTIONS,
  PA_ADMITTED_ACTION_SET,
  capabilityFor,
  feasibilityOf,
  isImplementedAction,
} from '../../../game/autonomous-character/intent/capability-matrix';

describe('AC3 Phase A — capability matrix', () => {
  it('covers the accepted AC1R action set exactly once', () => {
    expect(MATRIX_COVERS_ALL_ACTIONS).toBe(true);
    expect(ACTION_CAPABILITY_MATRIX).toHaveLength(HIGH_LEVEL_ACTIONS.length);
    expect(new Set(ACTION_CAPABILITY_MATRIX.map((row) => row.action)).size).toBe(
      HIGH_LEVEL_ACTIONS.length,
    );
  });

  it('partitions actions into implemented / deferred / blocked', () => {
    const union = [...IMPLEMENTED_ACTIONS, ...DEFERRED_ACTIONS, ...BLOCKED_ACTIONS];
    expect(new Set(union).size).toBe(HIGH_LEVEL_ACTIONS.length);
    expect(IMPLEMENTED_ACTIONS).toEqual(
      expect.arrayContaining(['SOLO_FARM', 'RETURN_TOWN', 'IDLE_PERSONAL_TIME']),
    );
  });

  it('never marks an action PASS when a required PA command is missing', () => {
    for (const row of ACTION_CAPABILITY_MATRIX) {
      if (row.feasibility === 'PASS') {
        expect(row.missingPaCapabilities).toHaveLength(0);
        expect(row.safeToImplementNow).toBe(true);
      } else {
        expect(row.safeToImplementNow).toBe(false);
      }
    }
  });

  it('only references real PA command-contract actions', () => {
    for (const row of ACTION_CAPABILITY_MATRIX) {
      for (const command of row.requiredPaCapabilities) {
        expect(PA_ADMITTED_ACTION_SET.has(command)).toBe(true);
      }
    }
  });

  it('maps social actions to BLOCKED and quest/explore/money to DEFER', () => {
    expect(feasibilityOf('SEEK_PARTY')).toBe('BLOCKED');
    expect(feasibilityOf('JOIN_FRIEND')).toBe('BLOCKED');
    expect(feasibilityOf('HELP_NEARBY')).toBe('BLOCKED');
    expect(feasibilityOf('SOCIALIZE')).toBe('BLOCKED');
    expect(feasibilityOf('QUEST')).toBe('DEFER');
    expect(feasibilityOf('EXPLORE')).toBe('DEFER');
    expect(feasibilityOf('EARN_MONEY')).toBe('DEFER');
  });

  it('reports missing capabilities for blocked rows instead of inventing them', () => {
    for (const action of BLOCKED_ACTIONS) {
      const row = capabilityFor(action);
      expect(row).toBeDefined();
      expect(row?.feasibility).toBe('BLOCKED');
      expect(isImplementedAction(action)).toBe(false);
    }
  });
});
