import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, stat, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { withPerformanceLease } from './lib/performance-lease.mjs';

describe('player-tooling performance admission', () => {
  it('acquires before work and releases only its own lease on success and failure', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g211-performance-lease-'));
    const directory = path.join(root, 'heavy-test');
    try {
      for (const fail of [false, true]) {
        const run = withPerformanceLease(async lease => {
          expect(lease).toMatchObject({ inherited: false, owned: true });
          expect((await stat(directory)).isDirectory()).toBe(true);
          if (fail) throw new Error('MEASUREMENT_FAILED');
          return 'MEASURED';
        }, { directory, inherited: false });
        if (fail) await expect(run).rejects.toThrow('MEASUREMENT_FAILED');
        else await expect(run).resolves.toBe('MEASURED');
        await expect(readdir(root)).resolves.toEqual([]);
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('refuses a busy lease without entering work or changing the holder', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g211-performance-busy-'));
    const directory = path.join(root, 'heavy-test');
    try {
      await mkdir(directory); await writeFile(path.join(directory, 'owner'), 'other');
      let entered = false;
      await expect(withPerformanceLease(async () => { entered = true; }, { directory, inherited: false }))
        .rejects.toThrow('HEAVY_TEST_BUSY');
      expect(entered).toBe(false);
      expect(await readdir(directory)).toEqual(['owner']);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('borrows an inherited merge-gate lease without reacquiring or deleting it, including on failure', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g211-performance-inherited-'));
    const directory = path.join(root, 'heavy-test');
    try {
      await mkdir(directory); await writeFile(path.join(directory, 'mergeq-v1.owner'), '');
      for (const fail of [false, true]) {
        const run = withPerformanceLease(async lease => {
          expect(lease).toMatchObject({ inherited: true, owned: false });
          if (fail) throw new Error('MEASUREMENT_FAILED');
          return 'MEASURED';
        }, { directory, inherited: true });
        if (fail) await expect(run).rejects.toThrow('MEASUREMENT_FAILED');
        else await expect(run).resolves.toBe('MEASURED');
        expect(await readdir(directory)).toEqual(['mergeq-v1.owner']);
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('does not accept an inheritance flag without an actual directory', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'g211-performance-missing-'));
    try {
      let entered = false;
      await expect(withPerformanceLease(async () => { entered = true; }, {
        directory: path.join(root, 'absent'), inherited: true,
      })).rejects.toThrow();
      expect(entered).toBe(false);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
