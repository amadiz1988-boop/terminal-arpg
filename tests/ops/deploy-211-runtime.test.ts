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

async function drive(f: ReturnType<typeof fixture>, action = 'deploy', ...args: string[]) {
  put(path.join(f.root, 'fixture.json'), JSON.stringify({ files }));
  const result = await progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.resolve('tests/ops/fixtures/deploy-runtime-driver.ps1'), '-Tool', path.resolve('ops/ro-stack/deploy-211'),
    '-Root', f.root, '-Action', action, ...args,
  ], { encoding: 'utf8', windowsHide: true });
  ok(result);
  const eventFile = path.join(f.root, 'events.jsonl');
  const events = fs.existsSync(eventFile) ? fs.readFileSync(eventFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  return { events, result: JSON.parse(fs.readFileSync(path.join(f.runs, `runtime/${action === 'deploy' ? '' : 'rollback-'}${args.includes('-Plan') ? 'plan' : 'result'}.json`), 'utf8')) };
}
function bytes(prefix: string) {
  return Object.fromEntries(files.map(rel => [rel, Buffer.from(`${prefix}:${rel}`).toString('base64')]));
}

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

  test('pre-verifies while alive, stops before first move and starts only with the entire candidate', async () => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f);
    expect(result.status).toBe('DEPLOYED_VERIFIED');
    const kinds = events.map(event => event.kind);
    expect(kinds.indexOf('verify')).toBeLessThan(kinds.indexOf('stop'));
    expect(kinds.indexOf('stop')).toBeLessThan(kinds.indexOf('move'));
    expect(events.filter(event => event.kind === 'move').every(event => !event.live)).toBe(true);
    expect(events.filter(event => event.kind === 'start').map(event => event.bytes)).toEqual([bytes('candidate')]);
  }, 120_000);
});
