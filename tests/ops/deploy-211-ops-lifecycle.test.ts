import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

// Expectations: g211-ops-place-design DESIGN.md §2.2 items 1-4/6 (ops_lifecycle item, OPS_ITEM_MIXED,
// OPS_BASE_MANIFEST_REQUIRED, PROD line endings, dry-run (a) syntax (b) OPS_SCRIPT_RUNNING (c) LIFECYCLE_BUSY,
// worker lifecycle.lock -> FAILED_NOTHING_CHANGED, rollback same checks), §2.3 (resident launcher is uncertain, not
// blocked). The (b) entry scripts are the seven DESIGN §2.2 3(b) names. Lock opening is the one restart-map.ps1:48 /
// restart-group.ps1:163 / cutover:227 use (FileShare None).
// Only the public CLI in -FixtureRoot mode is driven; every process started here is killed by its own PID.
const CRLF = (lines: string[]) => lines.join('\r\n') + '\r\n';
const ENTRY = ['ro-stack', 'restart-map', 'restart-group', 'cutover-login-char-boot-tasks', 'register-boot-tasks', 'login-launcher', 'char-launcher']
  .map(name => `ops/ro-stack/${name}.ps1`);
// Every fixture script is runnable: a sleeper, or with G211_CHILD a parent that waits on one child (a resident launcher).
const runnable = (header: string) => CRLF([`# ${header}`,
  "if($env:G211_CHILD){$c=Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 600' -WindowStyle Hidden -PassThru;Set-Content -LiteralPath $env:G211_READY -Value $c.Id;Wait-Process -Id $c.Id}elseif($env:G211_READY){Set-Content -LiteralPath $env:G211_READY -Value $PID;Start-Sleep -Seconds 600}"]);
const PREVIOUS: Record<string, string> = Object.fromEntries([...ENTRY, 'ops/ro-stack/restart-map.lib.ps1', 'ops/ro-stack/runtime-guard.ps1']
  .map(rel => [rel, runnable(`previous ${rel}`)]));
const ADDED = 'ops/ro-stack/restart-map-conf.lib.ps1';
const ITEM = [ADDED, 'ops/ro-stack/restart-map.lib.ps1', 'ops/ro-stack/restart-map.ps1'];
const candidateBytes = (rel: string) => runnable(`candidate ${rel}`);
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const ps = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const win = (rel: string) => rel.replaceAll('/', '\\');
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const roots: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise(resolve => child.once('exit', resolve));
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    await exited;
  }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
function put(file: string, bytes: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
function fixture(item = ITEM) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-ops-lifecycle-')));
  roots.push(root);
  // Disposable tool copy at the same relative place as the real one, so runtime-scope.mjs stays byte-identical.
  const tool = path.join(root, 'ops/ro-stack/deploy-211');
  fs.cpSync('ops/ro-stack/deploy-211', tool, { recursive: true });
  for (const name of ['gacha-media.mjs', 'web-runtime-source-policy.mjs']) {
    put(path.join(root, 'ops/ro-stack', name), `export * from ${JSON.stringify(pathToFileURL(path.resolve('ops/ro-stack', name)).href)};\n`);
  }
  fs.mkdirSync(path.join(root, 'ops/ro-stack/dashboard'));
  fs.copyFileSync('ops/ro-stack/dashboard/service-media-list.mjs', path.join(root, 'ops/ro-stack/dashboard/service-media-list.mjs'));
  // PS has no registerHooks: mutate only this disposable copy, never the checkout.
  if (process.env.DEPLOY_211_OPS_MUTATION) {
    const m = JSON.parse(process.env.DEPLOY_211_OPS_MUTATION);
    const file = path.join(tool, m.file), text = fs.readFileSync(file, 'utf8');
    if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
    fs.writeFileSync(file, text.replace(m.from, m.to));
    fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED!, 'applied\n');
  }
  const target = path.join(root, 'target'), candidate = path.join(root, 'candidate'), runs = path.join(root, 'runs');
  for (const [rel, bytes] of Object.entries(PREVIOUS)) put(path.join(target, rel), bytes);
  fs.mkdirSync(path.join(target, '.local/ro-stack'), { recursive: true });
  fs.mkdirSync(candidate);
  for (const rel of item) put(path.join(candidate, rel), candidateBytes(rel));
  const base = path.join(root, 'base.json');
  put(base, JSON.stringify({ ...Object.fromEntries(Object.keys(PREVIOUS).map(rel => [rel, sha(PREVIOUS[rel])])), [ADDED]: 'ABSENT' }));
  return { root, tool, target, candidate, runs, base, lock: path.join(target, '.local/ro-stack/lifecycle.lock') };
}
type Fixture = ReturnType<typeof fixture>;
async function cli(f: Fixture, script: 'deploy' | 'rollback', args: string[], base = true) {
  const deployArgs = ['-CandidateDir', f.candidate, '-SourceCommit', 'a'.repeat(40), ...(base ? ['-BaseManifest', f.base] : [])];
  return progressChild('powershell.exe', [...ps, '-File', path.join(f.tool, `${script}-211.ps1`), '-DeployId', 'ops',
    '-ProductionRoot', f.target, '-RunRoot', f.runs, '-FixtureRoot', f.root, ...(script === 'deploy' ? deployArgs : []), ...args,
  ], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
}
const read = (f: Fixture, name: string) => JSON.parse(fs.readFileSync(path.join(f.runs, 'ops', name), 'utf8').replace(/^﻿/, ''));
const bytesAt = (f: Fixture, rel: string) => fs.existsSync(path.join(f.target, rel)) ? fs.readFileSync(path.join(f.target, rel), 'utf8') : 'ABSENT';
const previousOf = (rel: string) => PREVIOUS[rel] ?? 'ABSENT';
async function waitForFile(file: string, child: ChildProcess) {
  const deadline = Date.now() + 60_000;
  while (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) {
    if (child.exitCode !== null) throw Error(`helper exited ${child.exitCode} before ${file}`);
    if (Date.now() > deadline) throw Error(`READY_TIMEOUT ${file}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
async function start(f: Fixture, command: string, args: string[], env: Record<string, string> = {}) {
  const ready = path.join(f.root, `ready-${children.length}.txt`);
  const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, ...env, G211_READY: ready } });
  children.push(child);
  await waitForFile(ready, child);
  return child;
}
// Holds a file the way restart-map.ps1:48 holds lifecycle.lock (or, with share ReadWrite, any other open handle).
const hold = (f: Fixture, file: string, share = 'None') => start(f, 'powershell.exe', [...ps, '-Command',
  `$h=[IO.File]::Open('${file.replaceAll("'", "''")}','OpenOrCreate','ReadWrite','${share}');Set-Content -LiteralPath $env:G211_READY -Value $PID;Start-Sleep -Seconds 600`]);
const SHARES = ['None', 'ReadWrite'];
// A real PowerShell process running PROD's own copy of the script (or another spelling of that path).
const running = (f: Fixture, rel: string, spell = (p: string) => p, env: Record<string, string> = {}) =>
  start(f, 'powershell.exe', [...ps, '-File', spell(path.join(f.target, rel))], env);
function expectExit(result: Awaited<ReturnType<typeof progressChild>>, code: number) {
  expect(result.status, result.stdout + result.stderr).toBe(code);
}
const blockers = (plan: { blockers: string[] }) => plan.blockers.join('\n');
const runningBlocker = (rel: string, pid?: number) => new RegExp(`^OPS_SCRIPT_RUNNING\\(${path.basename(rel).replaceAll('.', '\\.')} pid=${pid}\\)`, 'm');

describe.runIf(process.platform === 'win32')('deploy-211 ops_lifecycle item (public CLI, -FixtureRoot)', () => {
  test('places a registered ops group (modify + add) without a Dashboard restart and rolls it back by hash', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    expect(fs.existsSync(f.lock), 'a dry run writes nothing to PROD, not even the lock file').toBe(false);
    const plan = read(f, 'plan.json');
    expect(plan.blockers).toEqual([]);
    expect(plan.restart_dashboard).toBe(false);
    expect(plan.uncertain).toContain('ops_lifecycle: no Dashboard restart; each script takes effect at its next start');
    expect(plan.files.map((row: { rel: string; scope: string; action: string }) => [row.rel, row.scope, row.action].join('|')).sort(byText))
      .toEqual(ITEM.map(rel => [win(rel), 'ops_lifecycle', rel === ADDED ? 'add' : 'modify'].join('|')).sort(byText));
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    expect(read(f, 'result.json').status).toBe('DEPLOYED_FILESYSTEM_VERIFIED');
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
    expect(read(f, 'record.json').files.map((row: { scope: string }) => row.scope)).toEqual(ITEM.map(() => 'ops_lifecycle'));
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expect(read(f, 'rollback-plan.json').restart_dashboard).toBe(false);
    expectExit(await cli(f, 'rollback', ['-Execute']), 0);
    expect(read(f, 'rollback-result.json').status).toBe('ROLLED_BACK_FILESYSTEM_VERIFIED');
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
  }, 180_000);

  test('an ops item may retire a registered script and the rollback puts it back', async () => {
    const f = fixture([]);
    const retired = 'ops/ro-stack/restart-map.lib.ps1';
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired]), 0);
    expect(read(f, 'plan.json').files.map((row: { rel: string; scope: string; action: string }) => [row.rel, row.scope, row.action]))
      .toEqual([[win(retired), 'ops_lifecycle', 'delete']]);
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired, '-Execute']), 0);
    expect(bytesAt(f, retired)).toBe('ABSENT');
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expectExit(await cli(f, 'rollback', ['-Execute']), 0);
    expect(bytesAt(f, retired)).toBe(PREVIOUS[retired]);
  }, 180_000);

  test('a scripts-only item may not carry Dashboard files: OPS_ITEM_MIXED', async () => {
    const f = fixture();
    put(path.join(f.candidate, 'public/ro/mixed.txt'), 'static');
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_ITEM_MIXED\(public\\ro\\mixed\.txt\)/m);
  }, 120_000);

  test('an ops item without -BaseManifest is refused: OPS_BASE_MANIFEST_REQUIRED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', [], false), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_BASE_MANIFEST_REQUIRED/m);
  }, 120_000);

  test.each([
    ['CRLF PROD, LF candidate', 'ops/ro-stack/restart-map.ps1', 'lf'],
    ['LF PROD, CRLF candidate', 'ops/ro-stack/restart-map.ps1', 'prod-lf'],
    ['new file must be CRLF', ADDED, 'lf'],
  ])('candidate line endings must match PROD: %s', async (_name, rel, kind) => {
    const f = fixture();
    if (kind === 'lf') put(path.join(f.candidate, rel), candidateBytes(rel).replaceAll('\r\n', '\n'));
    else {
      const lf = PREVIOUS[rel].replaceAll('\r\n', '\n');
      put(path.join(f.target, rel), lf);
      put(f.base, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.base, 'utf8')), [rel]: sha(lf) }));
    }
    expectExit(await cli(f, 'deploy', []), 2);
    expect(read(f, 'plan.json').blockers).toEqual([`OPS_LINE_ENDINGS_DIFFER(${win(rel)}) - keep PROD's line endings (PROD and new ops scripts are CRLF)`]);
  }, 120_000);

  test('a candidate that does not parse is refused in the dry run', async () => {
    const f = fixture();
    put(path.join(f.candidate, ITEM[2]), CRLF(['function Broken {', '  if(']));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_SCRIPT_SYNTAX\(ops\\ro-stack\\restart-map\.ps1 line \d+: /m);
  }, 120_000);

  test('an unregistered .ps1 (KEEP runtime-guard) stays outside the item', async () => {
    const f = fixture(['ops/ro-stack/runtime-guard.ps1']);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^FILE_TYPE_NOT_IN_211_SCOPE\(ops\\ro-stack\\runtime-guard\.ps1\)/m);
  }, 120_000);

  test.each(ENTRY)('a lifecycle job running PROD\'s %s blocks the dry run: OPS_SCRIPT_RUNNING', async rel => {
    const f = fixture();
    const child = await running(f, rel);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker(rel, child.pid));
  }, 120_000);

  test.each([
    ['forward slashes', (p: string) => p.replaceAll('\\', '/')],
    ['upper case', (p: string) => p.toUpperCase()],
  ])('the job is found whatever the path spelling: %s', async (_name, spell) => {
    const f = fixture();
    const child = await running(f, ITEM[2], spell);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(new RegExp(`^OPS_SCRIPT_RUNNING\\(restart-map\\.ps1 pid=${child.pid}\\)`, 'mi'));
  }, 120_000);

  test('a job that has a child but is not a launcher still blocks', async () => {
    const f = fixture();
    const child = await running(f, 'ops/ro-stack/ro-stack.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker('ro-stack.ps1', child.pid));
  }, 120_000);

  test('the same script name running from another tree is not PROD\'s job', async () => {
    const f = fixture();
    put(path.join(f.root, 'elsewhere/ops/ro-stack/restart-map.ps1'), PREVIOUS['ops/ro-stack/restart-map.ps1']);
    await start(f, 'powershell.exe', [...ps, '-File', path.join(f.root, 'elsewhere/ops/ro-stack/restart-map.ps1')]);
    expectExit(await cli(f, 'deploy', []), 0);
  }, 120_000);

  test('a process that is not PowerShell (it only names the script) is not a job', async () => {
    const f = fixture();
    const script = path.join(f.target, ITEM[2]);
    await start(f, process.execPath, ['-e', "require('fs').writeFileSync(process.env.G211_READY,'1');setTimeout(()=>{},600000)", script]);
    expectExit(await cli(f, 'deploy', []), 0);
  }, 120_000);

  test('a resident launcher (live server child) is reported, not blocked', async () => {
    const f = fixture();
    const child = await running(f, 'ops/ro-stack/login-launcher.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'deploy', []), 0);
    const plan = read(f, 'plan.json');
    expect(plan.blockers).toEqual([]);
    expect(plan.uncertain.join('\n')).toMatch(new RegExp(`resident launcher.*login-launcher\\.ps1 pid=${child.pid} child=\\d+`));
  }, 120_000);

  test.each(SHARES)('a held lifecycle.lock (holder share %s) blocks the dry run: LIFECYCLE_BUSY', async share => {
    const f = fixture();
    await hold(f, f.lock, share);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^LIFECYCLE_BUSY\(/m);
  }, 120_000);

  test('a held lifecycle.lock does not concern a Dashboard-only item', async () => {
    const f = fixture([]);
    put(path.join(f.candidate, 'public/ro/static.txt'), 'static');
    await hold(f, f.lock);
    expectExit(await cli(f, 'deploy', [], false), 0);
  }, 120_000);

  test.each(SHARES)('the worker cannot take lifecycle.lock (holder share %s): FAILED_NOTHING_CHANGED', async share => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    await hold(f, f.lock, share);
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toMatch(/^LIFECYCLE_BUSY\(/);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
    expect(fs.existsSync(path.join(f.target, 'deploy-backups/ops'))).toBe(false);
  }, 120_000);

  test('a job started after the dry run stops the worker under the lock: FAILED_NOTHING_CHANGED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toBe(`OPS_SCRIPT_RUNNING(restart-map.ps1 pid=${child.pid})`);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
    expect(fs.existsSync(path.join(f.target, 'deploy-backups/ops'))).toBe(false);
  }, 120_000);

  test('a swap failure on a later member puts the whole ops group back by hash', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    // A reader holding the last member's temp copy: earlier members are already swapped when it fails.
    await hold(f, path.join(f.target, `${ITEM[2]}.g211deploy.tmp`));
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_SWAP_RESTORED');
    expect([...result.stages.partial_restore].sort(byText)).toEqual(ITEM.map(rel => `${win(rel)}=${rel === ADDED ? 'removed' : 'restored'}`).sort(byText));
    for (const rel of ITEM) expect(bytesAt(f, rel) === 'ABSENT' ? 'ABSENT' : sha(bytesAt(f, rel))).toBe(rel === ADDED ? 'ABSENT' : sha(PREVIOUS[rel]));
  }, 120_000);
});

describe.runIf(process.platform === 'win32')('rollback-211 of an ops_lifecycle item (public CLI, -FixtureRoot)', () => {
  async function deployed() {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    return f;
  }

  test('a lifecycle job running PROD\'s copy blocks the rollback dry run: OPS_SCRIPT_RUNNING', async () => {
    const f = await deployed();
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(blockers(read(f, 'rollback-plan.json'))).toMatch(runningBlocker(ITEM[2], child.pid));
  }, 180_000);

  test('a resident launcher is reported, not blocked, on rollback', async () => {
    const f = await deployed();
    await running(f, 'ops/ro-stack/login-launcher.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expect(read(f, 'rollback-plan.json').uncertain.join('\n')).toMatch(/resident launcher.*login-launcher\.ps1/);
  }, 180_000);

  test('a held lifecycle.lock blocks the rollback dry run: LIFECYCLE_BUSY', async () => {
    const f = await deployed();
    await hold(f, f.lock);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(blockers(read(f, 'rollback-plan.json'))).toMatch(/^LIFECYCLE_BUSY\(/m);
  }, 180_000);

  test('the rollback worker cannot take lifecycle.lock: FAILED_NOTHING_CHANGED', async () => {
    const f = await deployed();
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    await hold(f, f.lock);
    expectExit(await cli(f, 'rollback', ['-Execute']), 2);
    const result = read(f, 'rollback-result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toMatch(/^LIFECYCLE_BUSY\(/);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
  }, 180_000);

  test('a job started after the rollback dry run stops the worker under the lock: FAILED_NOTHING_CHANGED', async () => {
    const f = await deployed();
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'rollback', ['-Execute']), 2);
    const result = read(f, 'rollback-result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toBe(`OPS_SCRIPT_RUNNING(restart-map.ps1 pid=${child.pid})`);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
  }, 180_000);
});
