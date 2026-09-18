import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const GUARDRAIL =
  'docs/autonomous-character/AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md';
const AC_INDEX =
  'docs/autonomous-character/00-AUTONOMOUS_CHARACTER_V1_INDEX.md';
const REFERENCES = 'docs/autonomous-character/REFERENCES.md';

const read = (relative: string): string =>
  fs.readFileSync(path.join(repoRoot, relative), 'utf8');

describe('autonomous architecture guardrails — canonical governance (GOV4)', () => {
  it('canonical guardrail exists with the required top-level principle', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toContain(
      'The autonomous-character system must remain replaceable, asynchronous,',
    );
    expect(guardrail).toContain(
      'low-frequency, bounded, observable, and unable to block the RO world.',
    );
    expect(guardrail).toContain(
      'Do not optimize only for whether a feature works today.',
    );
  });

  it('declares the canonical rule count of 24', () => {
    expect(read(GUARDRAIL)).toMatch(/RULE_COUNT = 24/);
    expect(read(GUARDRAIL)).toContain('### Rule 24 —');
  });

  it('AGENTS.md points at the canonical guardrail', () => {
    expect(read('AGENTS.md')).toContain(GUARDRAIL);
  });

  it('WORKSPACE_INDEX.md exposes the canonical guardrail exact path', () => {
    expect(read('WORKSPACE_INDEX.md')).toContain(
      'terminal-arpg/docs/autonomous-character/AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md',
    );
  });

  it('AC index points at the canonical guardrail', () => {
    expect(read(AC_INDEX)).toContain(GUARDRAIL);
  });

  it('rAthena world authority and intent/execution separation are explicit', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toMatch(/rAthena must remain world authority/);
    expect(guardrail).toMatch(/High-level intent and execution must be separate/);
    expect(guardrail).toMatch(
      /Do NOT let Life Director absorb low-level execution logic/,
    );
  });

  it('asynchronous-only and LLM real-time prohibition are explicit', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toMatch(/Asynchronous only/);
    expect(guardrail).toMatch(
      /LLM must never be in the real-time decision path/,
    );
    expect(guardrail).toMatch(/No synchronous LLM dependency/);
  });

  it('player-granted autonomy levels are explicit', () => {
    const guardrail = read(GUARDRAIL);
    for (const token of [
      'LEVEL 0 = MANUAL',
      'LEVEL 1 = SAFETY_ASSIST',
      'LEVEL 2 = FARM_AUTONOMY',
      'LEVEL 3 = OFFLINE_LIFE_AUTONOMY',
      'HUMAN_PLAYER autonomy is opt-in.',
      'Player manual control always overrides Life Director.',
    ]) {
      expect(guardrail).toContain(token);
    }
  });

  it('safety precedence over personality is explicit', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toMatch(/Safety overrides personality/);
    expect(guardrail).toContain('PLAYER / ADMIN HARD COMMAND');
    expect(guardrail).toContain('SAFETY / SURVIVAL AUTHORITY');
    expect(guardrail).toContain('AUTONOMY PERMISSIONS');
  });

  it('real-time O(N^2) social scan is prohibited', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toMatch(/No real-time O\(N\^2\) social scans/);
    expect(guardrail).toContain(
      'Full relationship-graph scans are\nprohibited in the real-time path.',
    );
  });

  it('scaling, degradation, isolation and 1000-character gate are explicit', () => {
    const guardrail = read(GUARDRAIL);
    for (const token of [
      'Stagger decision scheduling',
      'Backpressure / degradation mode',
      'Failure isolation',
      '1000-character feasibility gate',
      'DECISION_EVAL_P95_MS',
      'RELATIONSHIP_CANDIDATES_PER_DECISION',
      'LLM_CALLS_PER_CHARACTER',
      '100 characters',
      '500 characters',
      '1000 characters',
    ]) {
      expect(guardrail).toContain(token);
    }
  });

  it('fact ledger, bounded history and provenance rules are explicit', () => {
    const guardrail = read(GUARDRAIL);
    expect(guardrail).toMatch(/Event Ledger must store facts/);
    expect(guardrail).toMatch(/Relationship history must be bounded/);
    expect(guardrail).toMatch(/Source \/ provenance traceability/);
    expect(read(REFERENCES)).toContain('SOURCE_ID');
  });

  it('rollback, observability, cost control and review gate are explicit', () => {
    const guardrail = read(GUARDRAIL);
    for (const token of [
      'No irreversible integration',
      'kill switch',
      'rollback path',
      'Observability is required',
      'score breakdown',
      'Cost control is an architecture constraint',
      'Architecture review before each major AC phase',
    ]) {
      expect(guardrail).toContain(token);
    }
  });
});
