import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

const POLICY = 'docs/TEST_EXECUTION_POLICY.md';

const read = (relative: string): string =>
  fs.readFileSync(path.join(repoRoot, relative), 'utf8');

describe('test execution policy — canonical governance (GOV3)', () => {
  it('canonical policy exists with the required canonical wording', () => {
    const policy = read(POLICY);
    expect(policy).toContain('Test from the nearest legal reproducible state.');
    expect(policy).toContain(
      'Accelerate preconditions; never fake the behavior under test.',
    );
  });

  it('AGENTS.md points at the canonical policy', () => {
    expect(read('AGENTS.md')).toContain(POLICY);
  });

  it('WORKSPACE_INDEX.md exposes the canonical policy exact path', () => {
    expect(read('WORKSPACE_INDEX.md')).toContain(
      'terminal-arpg/docs/TEST_EXECUTION_POLICY.md',
    );
  });

  it('references existing authorities instead of redefining them', () => {
    const policy = read(POLICY);
    expect(policy).toContain('docs/testing-fixture-policy.md');
    expect(policy).toContain('.agents/skills/nearest-valid-test-state/SKILL.md');
    expect(policy).toContain('docs/openkore-exit-source-of-truth.md');
  });

  it('wording forbids fake result injection', () => {
    const policy = read(POLICY);
    expect(policy).toContain('Prohibited:');
    for (const token of [
      'DEAD_ENTER',
      'RECOVERY_COMPLETE',
      'SUPPLY_ENTERED',
      'MAP_CHANGED',
      'CONFIRMED',
    ]) {
      expect(policy).toContain(token);
    }
    expect(policy).toContain(
      'The real authoritative runtime must produce the behavior being tested.',
    );
  });

  it('prerequisite skip policy is explicit', () => {
    const policy = read(POLICY);
    expect(policy).toContain('SKIPPED_PREREQUISITE');
    expect(policy).toContain('DEAD_ENTER = FAIL');
    expect(policy).toContain('RESPAWN  = SKIPPED_PREREQUISITE');
    expect(policy).toMatch(/PASS[\s\S]*FAIL[\s\S]*TIMEOUT[\s\S]*SKIPPED_PREREQUISITE/);
  });

  it('rerun limit is explicit', () => {
    const policy = read(POLICY);
    expect(policy).toMatch(/1 corrective rerun/i);
    expect(policy).toMatch(/STOP and diagnose/i);
  });

  it('harness lifecycle requirements are explicit', () => {
    const policy = read(POLICY);
    for (const token of [
      'heartbeat',
      'per-request',
      'overall deadline',
      'child-process leaks',
      'Select-Object -Last',
    ]) {
      expect(policy).toContain(token);
    }
  });

  it('time / token efficiency targets are explicit', () => {
    const policy = read(POLICY);
    expect(policy).toContain('10 seconds');
    expect(policy).toContain('60 seconds');
    expect(policy).toContain('run once and bounded');
  });
});
