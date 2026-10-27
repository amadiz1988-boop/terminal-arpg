import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  RESOURCE_EXIT_CODE, ResourceShortageError, ensureFreeMemory, waitForFreeMemorySync,
} from '../../scripts/lib/resource-wait.mjs';

const GIB = 2 ** 30;
function fakeClock(readings: number[]) {
  let time = 0;
  const sleeps: number[] = [];
  let index = 0;
  return {
    sleeps,
    options: {
      readFree: () => readings[Math.min(index++, readings.length - 1)],
      sleep: (ms: number) => { sleeps.push(ms); time += ms; },
      now: () => time,
      log: () => {},
      pollMs: 1000,
      timeoutMs: 15 * 60 * 1000,
    },
  };
}

describe('resource wait for mutation/test starts', () => {
  it('runs immediately without waiting when memory is already enough', () => {
    const clock = fakeClock([5 * GIB]);
    expect(waitForFreeMemorySync(4 * GIB, clock.options)).toBe(5 * GIB);
    expect(clock.sleeps).toEqual([]);
  });

  it('waits while memory is short, then proceeds once it is enough', () => {
    const clock = fakeClock([1 * GIB, 2 * GIB, 3.9 * GIB, 4.5 * GIB]);
    expect(waitForFreeMemorySync(4 * GIB, clock.options)).toBe(4.5 * GIB);
    expect(clock.sleeps).toEqual([1000, 1000, 1000]);
  });

  it('times out as ResourceShortageError with an explicit not-a-test-failure message', () => {
    const clock = fakeClock([1 * GIB]);
    let caught: unknown;
    try { waitForFreeMemorySync(4 * GIB, clock.options); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ResourceShortageError);
    expect((caught as Error).message).toContain('環境資源不足，不是測試失敗');
    expect((caught as ResourceShortageError).exitCode).toBe(RESOURCE_EXIT_CODE);
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBe(15 * 60 * 1000);
  });

  it('script entry exits with the dedicated resource exit code on timeout, and not when memory recovers', () => {
    const exits: number[] = [];
    const errors: string[] = [];
    const recovering = fakeClock([1 * GIB, 6 * GIB]);
    ensureFreeMemory(4 * GIB, { ...recovering.options, exit: (c: number) => exits.push(c), error: (m: string) => errors.push(m) });
    expect(exits).toEqual([]);
    const stuck = fakeClock([1 * GIB]);
    try { ensureFreeMemory(4 * GIB, { ...stuck.options, exit: (c: number) => exits.push(c), error: (m: string) => errors.push(m) }); } catch { /* exit stub does not terminate */ }
    expect(exits).toEqual([75]);
    expect(errors.join('\n')).toContain('環境資源不足，不是測試失敗');
  });

  it('a real process that never gets enough memory exits 75, distinct from a test failure (1)', () => {
    const code = `import {ensureFreeMemory} from ${JSON.stringify(new URL('../../scripts/lib/resource-wait.mjs', import.meta.url).href)};`
      + 'ensureFreeMemory(2 ** 60, {timeoutMs: 60, pollMs: 10, log: () => {}});';
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 });
    expect(run.status).toBe(75);
    expect(run.stderr).toContain('環境資源不足，不是測試失敗');
  });
});
