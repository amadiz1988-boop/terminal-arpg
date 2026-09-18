import { describe, expect, it } from 'vitest';
import {
  INTENT_CONTRACT_VERSION,
  validateIntent,
} from '../../../game/autonomous-character/intent/contract';
import {
  applyTransition,
  canTransition,
  createLifecycleRecord,
  IllegalIntentTransitionError,
  isTerminalState,
} from '../../../game/autonomous-character/intent/lifecycle';
import { makeIntent } from './support/harness';

describe('AC3 Phase B — intent contract', () => {
  it('accepts a well-formed high-level intent', () => {
    const result = validateIntent(makeIntent());
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it('rejects a forbidden low-level route field', () => {
    const intent = { ...makeIntent(), route: [{ map: 'prt_fild08', x: 1, y: 1 }] };
    const result = validateIntent(intent as never);
    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.field === 'route')).toBe(true);
  });

  it('rejects a raw utility score as execution authority', () => {
    const intent = { ...makeIntent(), utilityScore: 12.5 };
    const result = validateIntent(intent as never);
    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.field === 'utilityScore')).toBe(true);
  });

  it('rejects an unknown action and a wrong contract version', () => {
    const badAction = validateIntent({ ...makeIntent(), intentType: 'DANCE' } as never);
    expect(badAction.valid).toBe(false);
    const badVersion = validateIntent({ ...makeIntent(), intentVersion: INTENT_CONTRACT_VERSION + 1 });
    expect(badVersion.valid).toBe(false);
  });
});

describe('AC3 — intent lifecycle', () => {
  it('allows the documented transitions only', () => {
    expect(canTransition('PROPOSED', 'ACCEPTED')).toBe(true);
    expect(canTransition('ACCEPTED', 'EXECUTING')).toBe(true);
    expect(canTransition('EXECUTING', 'COMPLETED')).toBe(true);
    expect(canTransition('EXECUTING', 'INTERRUPTED')).toBe(true);
    expect(canTransition('PROPOSED', 'COMPLETED')).toBe(false);
    expect(canTransition('COMPLETED', 'EXECUTING')).toBe(false);
  });

  it('never lets a terminal state be reinterpreted', () => {
    const record = createLifecycleRecord({ intentId: 'i', characterId: 'c', at: 't0' });
    applyTransition(record, 'ACCEPTED', 'LIFE_DIRECTOR_SELECTED', 't1');
    applyTransition(record, 'EXECUTING', 'EXECUTION_STARTED', 't2');
    applyTransition(record, 'FAILED', 'PA_COMMAND_FAILED', 't3');
    expect(isTerminalState(record.state)).toBe(true);
    expect(() => applyTransition(record, 'COMPLETED', 'PA_COMMAND_COMPLETED', 't4')).toThrow(
      IllegalIntentTransitionError,
    );
  });
});
