import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('G8L-211 boot tasks with mocked Windows APIs', () => {
  it('test-boot-tasks.ps1', () => {
    const output = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.resolve('ops/ro-stack/tests/test-boot-tasks.ps1'),
    ], { encoding: 'utf8', windowsHide: true, timeout: 480_000 });
    const result = JSON.parse(output) as {
      result: string; tests: number; cases: string[]; runtime: string; production_touched: boolean;
      game_processes_started: number; os_tasks_created: number; real_ports_opened: number;
    };
    expect(result.result).toBe('PASS');
    expect(result.tests).toBeGreaterThan(50);
    expect(result.cases).toContain('preflight-char-session0-caller-session1-passes');
    expect(result.cases).toContain('preflight-char-in-session1-fails-even-from-session1');
    expect(result.cases).toContain('restart-from-session1-graceful-through-tasks');
    expect(result.cases).toContain('cutover-default-is-dry-run');
    expect(result.cases).toContain('cutover-execute-moves-to-session0');
    expect(result.cases).toContain('rollback-from-switched-returns-to-todays-layout');
    expect(result.runtime).toBe('MOCK_ONLY');
    expect(result.production_touched).toBe(false);
    expect(result.game_processes_started).toBe(0);
    expect(result.os_tasks_created).toBe(0);
    expect(result.real_ports_opened).toBe(0);
  }, 485_000);
});
