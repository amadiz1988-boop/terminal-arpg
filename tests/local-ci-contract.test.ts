import { describe, expect, it } from 'vitest';
import { canonicalOfflineResult, sameCanonicalFailures } from '../scripts/test-local-ci.mjs';

const programs = ['scripts/test-farm-map-supply-synthetic.mjs', ...Array.from({ length: 15 }, (_, i) => `suite-${i}`)];
const output = (failures: string[]) => programs.map((program) => JSON.stringify({ program,
  exitCode: failures.includes(program) ? 1 : 0 })).join('\n') + '\n' +
  JSON.stringify({ scope: 'OFFLINE_SOURCE_ONLY', programs: 16, failures: failures.length });
describe('LOCAL_CI_PASS canonical offline comparison', () => {
  const known = programs.slice(1, 6);
  const baseline = canonicalOfflineResult(output(known));
  it('accepts only the same five main failures', () => {
    expect(sameCanonicalFailures(canonicalOfflineResult(output(known)), baseline)).toBe(true);
  });
  it('rejects the reviewed extra synthetic regression', () => {
    expect(sameCanonicalFailures(canonicalOfflineResult(output([...known, programs[0]])), baseline)).toBe(false);
  });
  it('rejects five failures with a different name', () => {
    expect(sameCanonicalFailures(canonicalOfflineResult(output([programs[0], ...known.slice(1)])), baseline)).toBe(false);
  });
  it('rejects a suite that omitted synthetic', () => {
    expect(() => canonicalOfflineResult(output(known).replace(programs[0], 'omitted-synthetic'))).toThrow('CANONICAL_OFFLINE_INCOMPLETE');
  });
});
