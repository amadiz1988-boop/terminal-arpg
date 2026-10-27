import { afterEach, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { capacityEnv } from './fixtures/deploy-capacity';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.mkdtempSync(path.resolve('../g211-capacity-fixture-'));
  roots.push(root);
  const target = path.join(root, 'target'), run = path.join(root, 'run'), candidate = path.join(root, 'candidate');
  for (const dir of [target, run, candidate]) fs.mkdirSync(dir, { recursive: true });
  const plan = path.join(root, 'storage-plan.json');
  fs.writeFileSync(plan, JSON.stringify({ schema: 'storage-plan-v1', operation: 'build', owner: 'G8L-211 capacity fixture',
    scope: 'NON_PRODUCTION', outputRoot: path.join(run, 'npm-stage'), freeBytes: 200 * 2**30, extraBytes: 4 * 2**20,
    files: [], cleanupAfterVerifiedSuccess: true, preserve: ['binary', 'symbols', 'receipt', 'sourceIdentity', 'testEvidence'] }));
  return { root, target, run, candidate, plan };
}
function cli(freeBytes: number, ...args: string[]) {
  return spawnSync(process.execPath, ['--max-old-space-size=512', ...args], {
    encoding: 'utf8', timeout: 90000, windowsHide: true, env: capacityEnv(freeBytes),
  });
}

// RUNBOOK.md:40 and the 100 GiB reserve: retain the reserve after the 4 MiB stage budget.
test.each([
  ['below reserve', 99 * 2**30, 'BLOCKED', 2],
  ['one byte below post-build reserve', 100 * 2**30 + 4 * 2**20 - 1, 'BLOCKED', 2],
  ['exact post-build reserve', 100 * 2**30 + 4 * 2**20, 'PASS', 0],
])('capacity CLI enforces injected statistics: %s', (_name, freeBytes, verdict, status) => {
  const f = fixture();
  const result = cli(Number(freeBytes), 'scripts/storage-budget-guard.mjs', '--plan', f.plan);
  expect(result.status, result.stdout + result.stderr).toBe(status);
  const receipt = JSON.parse(result.stdout);
  expect(receipt.result).toBe(verdict);
  expect(receipt.freeBytes).toBe(freeBytes);
  expect(receipt.remainingBytes).toBe(Number(freeBytes) - 4 * 2**20);
  expect(receipt.limits.freeReserve).toBe(100 * 2**30);
  expect(receipt.errors).toEqual(verdict === 'BLOCKED' ? ['FREE_RESERVE'] : []);
}, 120000);

test.runIf(process.platform === 'win32')('low-capacity preflight refuses before npm staging or target mutation', () => {
  const f = fixture();
  for (const [dir, version] of [[f.target, '1.0.0'], [f.candidate, '2.0.0']]) {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'capacity-fixture', version }));
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'capacity-fixture', version, lockfileVersion: 3,
      packages: { '': { name: 'capacity-fixture', version } } }));
  }
  fs.mkdirSync(path.join(f.target, 'node_modules'));
  fs.writeFileSync(path.join(f.target, 'node_modules/previous.txt'), 'original dependency bytes');
  const before = ['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)));
  const result = cli(99 * 2**30, 'ops/ro-stack/deploy-211/dependencies.mjs', 'plan', f.target, f.run, f.candidate, f.plan);
  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(result.stderr).toContain('NPM_STORAGE_PREFLIGHT_FAILED');
  const receipt = JSON.parse(fs.readFileSync(path.join(f.run, 'npm-capacity.json'), 'utf8'));
  expect(receipt.result).toBe('BLOCKED');
  expect(receipt.errors).toEqual(['FREE_RESERVE']);
  expect(receipt.freeBytes).toBe(99 * 2**30);
  expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  expect(fs.existsSync(path.join(f.run, 'npm-ci.log'))).toBe(false);
  expect(fs.existsSync(path.join(f.target, 'deploy-backups'))).toBe(false);
  expect(fs.readFileSync(path.join(f.target, 'node_modules/previous.txt'), 'utf8')).toBe('original dependency bytes');
  expect(['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)))).toEqual(before);
}, 120000);
