import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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
  let nodeOptions: string | undefined;
  async function run(script: string, ...args: string[]) {
    return progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'runtime',
      '-ProductionRoot', target, '-RunRoot', runs, '-FixtureRoot', root,
      ...(script === 'deploy' ? ['-CandidateDir', candidate, '-SourceCommit', 'a'.repeat(40)] : []), ...args,
    ], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}) } });
  }
  return { root, target, candidate, runs, run, files: [...files, ...extra], remove: [] as string[],
    setNodeOptions: (value: string) => { nodeOptions = value; } };
}
function ok(result: Awaited<ReturnType<typeof progressChild>>) {
  expect(result.status, result.stdout + result.stderr).toBe(0);
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

async function drive(f: ReturnType<typeof fixture>, action = 'deploy', ...args: string[]) {
  put(path.join(f.root, 'fixture.json'), JSON.stringify({ files: f.files, remove: f.remove }));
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

  test.each(['move', 'start', 'environment', 'verify'])('%s failure restores the whole group before recovery start', async fault => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'deploy', '-Fault', fault);
    expect(result.status).toBe({ move: 'FAILED_SWAP_RESTORED', start: 'FAILED_DASHBOARD_NOT_UP', environment: 'FAILED_REQUIRED_ENVIRONMENT', verify: 'FAILED_POST_VERIFY' }[fault]);
    expect(result.error).toBeTruthy();
    expect(events.filter(event => event.kind === 'restore')).toHaveLength(files.length);
    expect(events.filter(event => ['move', 'restore'].includes(event.kind)).every(event => !event.live)).toBe(true);
    expect(events.filter(event => event.kind === 'start').map(event => event.bytes)).toEqual(
      fault === 'move' ? [bytes('previous')] : [bytes('candidate'), bytes('previous')]);
    for (const rel of files) expect(fs.readFileSync(path.join(f.target, rel), 'utf8')).toBe(`previous:${rel}`);
  }, 120_000);

  test.each(['move', 'environment'])('%s recovery handles added and deleted members as one byte group', async fault => {
    const added = 'docs/ro-asset-index/maps.json', deleted = 'public/ro/retired.txt';
    const f = fixture([added, deleted]);
    fs.rmSync(path.join(f.target, added));
    fs.rmSync(path.join(f.candidate, deleted));
    f.remove.push(deleted);
    await drive(f, 'deploy', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'deploy', '-Fault', fault);
    expect(result.status).toBe(fault === 'move' ? 'FAILED_SWAP_RESTORED' : 'FAILED_REQUIRED_ENVIRONMENT');
    expect(fs.existsSync(path.join(f.target, added))).toBe(false);
    expect(fs.readFileSync(path.join(f.target, deleted), 'utf8')).toBe(`previous:${deleted}`);
    const starts = events.filter(event => event.kind === 'start');
    expect(starts.at(-1).bytes).toEqual({ ...bytes('previous'), [added]: 'ABSENT', [deleted]: Buffer.from(`previous:${deleted}`).toString('base64') });
  }, 120_000);

  test.each(['stop', 'preverify', 'restore'])('%s failure never starts an unsafe or partial group', async fault => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'deploy', '-Fault', fault);
    expect(result.status).not.toBe('DEPLOYED_VERIFIED');
    const starts = events.filter(event => event.kind === 'start');
    expect(starts.map(event => event.bytes)).toEqual(fault === 'restore' ? [bytes('candidate')] : []);
    if (fault !== 'restore') expect(events.filter(event => event.kind === 'move')).toEqual([]);
    else expect(result.recovery_error).toBe('FILE_RESTORE_INCOMPLETE');
  }, 120_000);

  test('rollback stops before restoring the launcher and starts with the complete previous group', async () => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    await drive(f);
    await drive(f, 'rollback', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'rollback');
    expect(result.status).toBe('ROLLED_BACK_VERIFIED');
    expect(events.filter(event => event.kind === 'restore').every(event => !event.live)).toBe(true);
    expect(events.filter(event => event.kind === 'start').map(event => event.bytes)).toEqual([bytes('previous')]);
  }, 120_000);

  // 12/08 G8L211-1208-n32: the old expectation (SERVICE_STOPPED + last event 'stop') turned a complete rollback whose
  // post-check did not pass into a 502. Rule (中控 12/08): once every file is back, the previous group is what ran
  // before the deploy, so the service is never stopped again; the run only reports which check did not pass.
  test.each([
    ['environment', ['environment']],
    ['verify', ['health']],
    ['start', ['dashboard_up']],
  ])('rollback %s failure after a complete restore keeps the service and reports not_pass', async (fault, notPass) => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    await drive(f);
    await drive(f, 'rollback', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'rollback', '-Fault', fault);
    expect(result.status).toBe('ROLLED_BACK_VERIFY_NOT_PASS');
    expect(result.not_pass).toEqual(notPass);
    const kinds = events.map(event => event.kind);
    expect(kinds.lastIndexOf('stop')).toBeLessThan(kinds.indexOf('start'));
    expect(events.filter(event => event.kind === 'start').map(event => event.bytes)).toEqual([bytes('previous')]);
    for (const rel of files) expect(fs.readFileSync(path.join(f.target, rel), 'utf8')).toBe(`previous:${rel}`);
  }, 120_000);

  test('rollback treats an online character count difference as a warning, not a failure', async () => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    await drive(f);
    await drive(f, 'rollback', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'rollback', '-Fault', 'active');
    expect(result.status).toBe('ROLLED_BACK_VERIFIED');
    expect(result.stages.verify_after.not_pass).toEqual([]);
    expect(result.stages.verify_after.warnings).toEqual(['active_chars']);
    expect(events.at(-1).kind).not.toBe('stop');
  }, 120_000);

  test('a partial rollback keeps Dashboard stopped and never launches a mixed group', async () => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    await drive(f);
    await drive(f, 'rollback', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'rollback', '-Fault', 'restore');
    expect(result.status).toBe('ROLLBACK_PARTIAL_SERVICE_STOPPED');
    expect(events.filter(event => event.kind === 'start')).toEqual([]);
    expect(events.filter(event => event.kind === 'restore')).toHaveLength(files.length);
  }, 120_000);

  test.each(['late-stop', 'ungrouped-restore'])('kills the %s in-memory PowerShell mutation', async mutation => {
    const f = fixture();
    await drive(f, 'deploy', '-Plan');
    fs.rmSync(path.join(f.root, 'events.jsonl'));
    const { events, result } = await drive(f, 'deploy', '-Mutation', mutation,
      ...(mutation === 'ungrouped-restore' ? ['-Fault', 'environment'] : []));
    if (mutation === 'late-stop') expect(events.filter(event => event.kind === 'move').some(event => event.live)).toBe(true);
    else {
      expect(result.recovery_error).toBe('FILE_GROUP_RESTORE_INCOMPLETE');
      expect(events.filter(event => event.kind === 'start').map(event => event.bytes)).toEqual([bytes('candidate')]);
    }
  }, 120_000);

  test('uses registrations beyond the reported four docs and kills a duplicate hardcoded list', async () => {
    const extra = 'docs/ro-asset-index/maps.json', f = fixture([extra]);
    ok(await f.run('deploy', '-DryRun'));
    const hook = path.join(f.root, 'scope-hook.mjs');
    put(hook, `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const result = next(url, context);
  if (url.endsWith('/deploy-211/runtime-scope.mjs')) {
    const source = String(result.source);
    if (!source.includes('docs.has(p)')) throw Error('MUTATION_ANCHOR_MISSING');
    return {...result, source: source.replace('docs.has(p)', ${JSON.stringify(JSON.stringify(files.filter(p => p.startsWith('docs/'))) + '.includes(p)')})};
  }
  return result;
}});`);
    f.setNodeOptions(`--import=${pathToFileURL(hook).href}`);
    const mutant = await f.run('deploy', '-DryRun');
    expect(mutant.status).toBe(2);
    expect(mutant.stdout).toContain('OUT_OF_ITEM_SCOPE(docs\\ro-asset-index\\maps.json)');
    expect(mutant.stderr).not.toContain('MUTATION_ANCHOR_MISSING');
  }, 120_000);

  test.each(['docs/not-runtime.json', 'ops/ro-stack/other-service.ps1', 'ops/ro-stack/stack.config.psd1'])('still refuses non-runtime or unpinned input %s', async extra => {
    const f = fixture([extra]);
    const result = await f.run('deploy', '-DryRun');
    expect(result.status).toBe(2);
    expect(result.stdout).toContain(extra.startsWith('docs/') ? 'OUT_OF_ITEM_SCOPE' : 'FILE_TYPE_NOT_IN_211_SCOPE');
  }, 120_000);
});
