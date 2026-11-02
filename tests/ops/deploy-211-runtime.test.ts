import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

const files = [
  'docs/project-control/world-tree-auction-v1-private-assets.json',
  'docs/project-control/world-tree-gacha-v1-private-assets.json',
  'docs/ro-asset-index/equipment.json',
  'docs/ro-asset-index/items.json',
  'ops/ro-stack/dashboard-service.ps1',
];
const roots: string[] = [];
function put(file: string, bytes: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
function fixture(extra: string[] = []) {
  const root = fs.mkdtempSync(path.resolve('../g211-runtime-fixture-'));
  roots.push(root);
  const target = path.join(root, 'target'), candidate = path.join(root, 'candidate'), runs = path.join(root, 'runs');
  for (const rel of [...files, ...extra]) {
    put(path.join(target, rel), `previous:${rel}`);
    put(path.join(candidate, rel), `candidate:${rel}`);
  }
  async function run(script: string, ...args: string[]) {
    return progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'runtime',
      '-ProductionRoot', target, '-RunRoot', runs, '-FixtureRoot', root,
      ...(script === 'deploy' ? ['-CandidateDir', candidate, '-SourceCommit', 'a'.repeat(40)] : []), ...args,
    ], { encoding: 'utf8', windowsHide: true });
  }
  return { root, target, candidate, runs, run };
}
function ok(result: Awaited<ReturnType<typeof progressChild>>) {
  expect(result.status, result.stdout + result.stderr).toBe(0);
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe.runIf(process.platform === 'win32')('deploy runtime manifest CLI', () => {
  test('admits four runtime docs and pinned launcher, deploys and rolls back their exact bytes', async () => {
    const f = fixture();
    ok(await f.run('deploy', '-DryRun'));
    const plan = JSON.parse(fs.readFileSync(path.join(f.runs, 'runtime/plan.json'), 'utf8'));
    expect(plan.blockers).toEqual([]);
    expect(plan.restart_dashboard).toBe(true);
    expect(plan.files.map((row: { rel: string }) => row.rel.replaceAll('\\', '/')).sort()).toEqual([...files].sort());
    ok(await f.run('deploy', '-Execute'));
    for (const rel of files) expect(fs.readFileSync(path.join(f.target, rel), 'utf8')).toBe(`candidate:${rel}`);
    ok(await f.run('rollback', '-DryRun'));
    ok(await f.run('rollback', '-Execute'));
    for (const rel of files) expect(fs.readFileSync(path.join(f.target, rel), 'utf8')).toBe(`previous:${rel}`);
  }, 120_000);
});
