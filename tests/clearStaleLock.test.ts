import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('G8L-218 ro-stack clear-stale-lock (temp dirs only)', () => {
  it('clears empty/invalid/dead-owner locks, refuses live owner and held files', () => {
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.resolve('ops/ro-stack/tests/test-clear-stale-lock.ps1'),
    ], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    const result = JSON.parse(output.trim().split('\n').pop() as string) as {
      result: string; tests: number; cases: string[]; failures: string[]; production_touched: boolean;
    };
    expect(result.failures).toEqual([]);
    expect(result.result).toBe('PASS');
    expect(result.cases).toEqual(['no-lock', 'empty-lock-deleted', 'invalid-json-deleted', 'dead-pid-deleted', 'live-pid-busy', 'held-open-not-deleted']);
    expect(result.production_touched).toBe(false);
  }, 125_000);
});
