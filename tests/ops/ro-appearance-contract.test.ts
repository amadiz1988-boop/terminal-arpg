import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const probe = fileURLToPath(new URL('../../scripts/lib/ro-appearance-contract-case.mjs', import.meta.url));
describe('RAP1 producer → independent reference consumer', () => {
  it('round trips original ACT semantics and deterministic br-only content store', () => {
    const output = execFileSync(process.execPath, ['--max-old-space-size=512', probe], { encoding: 'utf8', timeout: 60000 });
    expect(JSON.parse(output).pass).toBe(true);
  }, 65000);
});
