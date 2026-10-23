import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Expectations: LESSONS H / REVIEW-STANDARDS input forms / prompt r2 (2026-10-24).
// A same-name prefix sibling is not a descendant; only scratch files are used.
describe.runIf(process.platform === 'win32')('deploy path form matrix', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function put(file: string, bytes: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
  }
  function fixture() {
    const root = fs.mkdtempSync('E:/codex-task-data/g211-pathnorm/matrix-'); roots.push(root);
    const tool = path.join(root, 'tool'), target = path.join(root, 'target'), candidate = target + '-candidate';
    fs.cpSync('ops/ro-stack/deploy-211', tool, { recursive: true });
    const paths = path.join(tool, 'paths.ps1');
    const source = fs.readFileSync(paths, 'utf8');
    fs.writeFileSync(paths, source.replace(/\$DefaultProductionRoot='[^']*'/, `$DefaultProductionRoot='${root}\\fake-live\\ro-stack'`));
    put(path.join(target, 'ops/ro-stack/offline.txt'), 'offline');
    put(path.join(candidate, 'public/ro/path.txt'), 'payload');
    return { root, tool, target, candidate, runRoot: path.join(root, 'runs') };
  }
  function cli(f: ReturnType<typeof fixture>, extra: string[] = []) {
    return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(f.tool, 'deploy-211.ps1'), '-DeployId', 'matrix', '-FixtureRoot', f.root, '-ProductionRoot', f.target, '-CandidateDir', f.candidate, '-RunRoot', f.runRoot, '-SourceCommit', 'a'.repeat(40), ...extra], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  }
  test('candidate same-name prefix sibling is accepted, not treated as under production', () => {
    const f = fixture(), r = cli(f);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const plan = JSON.parse(fs.readFileSync(path.join(f.runRoot, 'matrix/plan.json'), 'utf8'));
    expect(plan.blockers).toEqual([]);
    expect(plan.files[0].target.toLowerCase()).toBe(path.join(f.target, 'public/ro/path.txt').toLowerCase());
  });
});
