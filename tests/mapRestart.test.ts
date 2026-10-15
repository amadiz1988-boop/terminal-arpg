import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('G8L-231 map lifecycle with mocked Windows APIs', () => {
  for (const script of ['test-restart-map.ps1', 'test-map-console-mock.ps1']) {
    it(script, () => {
      const output = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        path.resolve('ops/ro-stack/tests', script),
      ], { encoding: 'utf8', windowsHide: true, timeout: 90_000 });
      const result = JSON.parse(output) as {
        result: string; tests: number; cases: string[]; runtime: string; production_touched: boolean;
        real_processes_started: number; os_tasks_created: number; real_ports_opened: number;
      };
      expect(result.result).toBe('PASS');
      expect(result.tests).toBeGreaterThan(10);
      if (script === 'test-restart-map.ps1') {
        expect(result.cases).toContain('entry-administrator-s4u-restarts-with-unchanged-principal');
        expect(result.cases).toContain('entry-helper-preserves-existing-runlevel');
        expect(result.cases).toContain('success-log-with-disconnected-char-never-ready');
        expect(result.cases).toContain('entry-success-log-disconnected-char-timeout');
        expect(result.cases).toContain('actual-launcher-disconnected-char-never-ready-or-kill');
      }
      expect(result.runtime).toBe('MOCK_ONLY');
      expect(result.production_touched).toBe(false);
      expect(result.real_processes_started).toBe(0);
      expect(result.os_tasks_created).toBe(0);
      expect(result.real_ports_opened).toBe(0);
    }, 95_000);
  }
});
