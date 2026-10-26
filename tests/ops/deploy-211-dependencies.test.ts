import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { capacityEnv } from './fixtures/deploy-capacity';

function snapshot(root: string): string {
  const entries: string[] = [];
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name), rel = path.relative(root, file);
      entries.push(entry.isDirectory() ? `${rel}/` : `${rel}:${Buffer.from(fs.readFileSync(file)).toString('base64')}`);
      if (entry.isDirectory()) visit(file);
    }
  };
  visit(root);
  return createHash('sha256').update(entries.join('\n')).digest('hex');
}
function ok(result: ReturnType<typeof spawnSync>) {
  expect(result.status, String(result.stdout) + String(result.stderr)).toBe(0);
}

// The public tools require Windows PowerShell, CIM and ScheduledTasks.
describe.runIf(process.platform === 'win32')('Windows deploy-211 CLI', () => {
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const put = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
let packageRoot: string, tarball: string;
function npm(cwd: string, args: string[]) {
  return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true });
}
beforeAll(() => {
  packageRoot = fs.mkdtempSync(path.resolve('../g211-npm-package-'));
  put(path.join(packageRoot, 'package.json'), { name: 'fixture-dep', version: '2.0.0' });
  put(path.join(packageRoot, 'index.js'), 'module.exports = "installed from lock";');
  ok(npm(packageRoot, ['pack', '--offline', '--ignore-scripts']));
  tarball = path.join(packageRoot, 'fixture-dep-2.0.0.tgz').replaceAll('\\', '/');
});
afterAll(() => { fs.rmSync(packageRoot, { recursive: true, force: true }); });
function fixture(nestedCandidate = false) {
  const root = fs.mkdtempSync(path.resolve('../g211-nm-deploy-fixture-'));
  roots.push(root);
  const target = path.join(root, 'target'), runs = path.join(root, 'runs');
  const candidate = nestedCandidate ? path.join(runs, 'fixture/candidate') : path.join(root, 'candidate');
  fs.mkdirSync(path.join(target, 'ops/ro-stack'), { recursive: true });
  for (const [dir, version] of [[target, '1.0.0'], [candidate, '2.0.0']]) {
    put(path.join(dir, 'package.json'), { name: 'deploy-fixture', version, scripts: { postinstall: 'node -e "require(\'fs\').mkdirSync(\'node_modules\',{recursive:true});require(\'fs\').writeFileSync(\'node_modules/built.txt\',require(\'./package.json\').version)"' } });
    put(path.join(dir, 'package-lock.json'), { name: 'deploy-fixture', version, lockfileVersion: 3, packages: { '': { name: 'deploy-fixture', version, hasInstallScript: true } } });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8'));
  manifest.dependencies = { 'fixture-dep': `file:${tarball}` };
  manifest.devDependencies = { 'fixture-dev': `file:${tarball}` };
  put(path.join(candidate, 'package.json'), manifest);
  ok(npm(candidate, ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund']));
  put(path.join(target, 'node_modules/obsolete/index.js'), 'previous dependency bytes');
  const storagePlan = path.join(root, 'storage-plan.json');
  put(storagePlan, { schema: 'storage-plan-v1', operation: 'build', owner: 'G8L-211 fixture', scope: 'NON_PRODUCTION', outputRoot: path.join(runs, 'fixture/npm-stage'), freeBytes: 0, extraBytes: 4 * 1024 * 1024, files: [], cleanupAfterVerifiedSuccess: true, preserve: ['binary', 'symbols', 'receipt', 'sourceIdentity', 'testEvidence'] });
  const run = (script: string, ...args: string[]) => spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'fixture',
    '-ProductionRoot', target, '-RunRoot', runs, '-FixtureRoot', root,
    ...(script === 'deploy' ? ['-CandidateDir', candidate, '-SourceCommit', 'a'.repeat(40), '-StoragePlan', storagePlan] : []), ...args,
  ], { encoding: 'utf8', timeout: 90000, windowsHide: true, env: capacityEnv(200 * 2**30) });
  return { root, target, candidate, runs, run };
}

test('lock change dry-run plans staged install, backup, tree swap and verification without changing target', () => {
  const f = fixture();
  const before = fs.readFileSync(path.join(f.target, 'node_modules/obsolete/index.js'), 'utf8');
  const result = f.run('deploy');
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const plan = JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/plan.json'), 'utf8'));
  expect(plan.dependencies.actions).toEqual(['npm ci --omit=dev', 'backup node_modules + package.json + package-lock.json', 'swap dependency tree', 'verify dependency tree']);
  expect(fs.readFileSync(path.join(f.target, 'node_modules/obsolete/index.js'), 'utf8')).toBe(before);
  expect(fs.existsSync(path.join(f.target, 'deploy-backups'))).toBe(false);
}, 120000);

test('Execute promotes the npm-built whole tree and rollback restores the exact previous tree and package bytes', () => {
  const f = fixture();
  put(path.join(f.target, 'node_modules/.hidden'), 'hidden bytes');
  fs.mkdirSync(path.join(f.target, 'node_modules/empty'), { recursive: true });
  const before = snapshot(path.join(f.target, 'node_modules'));
  const packagesBefore = ['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)));
  ok(f.run('deploy'));
  ok(f.run('deploy', '-Execute'));
  const result = JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/result.json'), 'utf8'));
  expect(result.status).toBe('DEPLOYED_FILESYSTEM_VERIFIED');
  expect(fs.readFileSync(path.join(f.target, 'node_modules/built.txt'), 'utf8')).toBe('2.0.0');
  expect(fs.readFileSync(path.join(f.target, 'node_modules/fixture-dep/index.js'), 'utf8')).toBe('module.exports = "installed from lock";');
  expect(fs.existsSync(path.join(f.target, 'node_modules/fixture-dev'))).toBe(false);
  expect(fs.existsSync(path.join(f.target, 'node_modules/obsolete'))).toBe(false);
  const after = snapshot(path.join(f.target, 'node_modules'));
  expect(after).toBe(snapshot(path.join(f.runs, 'fixture/npm-stage/node_modules')));
  ok(f.run('rollback', '-CheckRollback'));
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(after);
  ok(f.run('rollback', '-Execute'));
  expect(JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/rollback-result.json'), 'utf8')).status).toBe('ROLLED_BACK_FILESYSTEM_VERIFIED');
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)))).toEqual(packagesBefore);
}, 120000);

test('unchanged lock leaves node_modules bytes and mtime alone, even alongside an ordinary file deployment', () => {
  const f = fixture();
  for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(f.target, name), path.join(f.candidate, name));
  put(path.join(f.candidate, 'public/ro/fixture.txt'), 'static payload');
  const file = path.join(f.target, 'node_modules/obsolete/index.js');
  fs.utimesSync(file, new Date(100000), new Date(100000));
  const before = snapshot(path.join(f.target, 'node_modules')), mtime = fs.statSync(file).mtimeMs;
  ok(f.run('deploy'));
  const plan = JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/plan.json'), 'utf8'));
  expect(plan.dependencies.changed).toBe(false);
  expect(fs.existsSync(path.join(f.runs, 'fixture/npm-stage'))).toBe(false);
  ok(f.run('deploy', '-Execute'));
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(fs.statSync(file).mtimeMs).toBe(mtime);
  expect(fs.existsSync(path.join(f.target, 'deploy-backups/fixture/prev/node_modules'))).toBe(false);
  ok(f.run('rollback'));
  ok(f.run('rollback', '-Execute'));
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(fs.statSync(file).mtimeMs).toBe(mtime);
}, 120000);

test.each(['stage', 'target', 'candidate'])('Execute refuses %s drift after dry-run without changing target bytes', (where) => {
  const f = fixture();
  ok(f.run('deploy'));
  const file = where === 'stage' ? path.join(f.runs, 'fixture/npm-stage/node_modules/fixture-dep/index.js')
    : where === 'target' ? path.join(f.target, 'node_modules/obsolete/index.js') : path.join(f.candidate, 'package.json');
  fs.appendFileSync(file, '\n ');
  const before = snapshot(path.join(f.target, 'node_modules'));
  const packagesBefore = ['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)));
  expect(f.run('deploy', '-Execute').status).not.toBe(0);
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)))).toEqual(packagesBefore);
  expect(fs.existsSync(path.join(f.target, 'deploy-backups'))).toBe(false);
}, 120000);

test.each(['backup', 'target'])('check-rollback refuses %s tree corruption and does not write target', (where) => {
  const f = fixture();
  ok(f.run('deploy'));
  ok(f.run('deploy', '-Execute'));
  const file = where === 'backup' ? path.join(f.target, 'deploy-backups/fixture/prev/node_modules/obsolete/index.js')
    : path.join(f.target, 'node_modules/fixture-dep/index.js');
  fs.appendFileSync(file, 'corrupted');
  const before = snapshot(path.join(f.target, 'node_modules'));
  expect(f.run('rollback', '-CheckRollback').status).not.toBe(0);
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(f.run('rollback', '-Execute').status).not.toBe(0);
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
}, 120000);

test('a failed dependency swap automatically restores package files and preserves the previous tree', () => {
  const f = fixture();
  const before = snapshot(path.join(f.target, 'node_modules'));
  const packagesBefore = ['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)));
  ok(f.run('deploy'));
  put(path.join(f.target, 'node_modules.g211-swap-next/unrelated.txt'), 'must not overwrite an existing temporary tree');
  expect(f.run('deploy', '-Execute').status).not.toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/result.json'), 'utf8')).status).toBe('FAILED_SWAP_RESTORED');
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(['package.json', 'package-lock.json'].map(name => fs.readFileSync(path.join(f.target, name)))).toEqual(packagesBefore);
  expect(fs.existsSync(path.join(f.target, 'node_modules.g211-swap-next/unrelated.txt'))).toBe(true);
  expect(fs.readFileSync(path.join(f.target, 'node_modules.g211-swap-next/unrelated.txt'), 'utf8')).toBe('must not overwrite an existing temporary tree');
}, 120000);

test('inconsistent lock fails real npm ci before creating a backup or changing target', () => {
  const f = fixture();
  const manifest = JSON.parse(fs.readFileSync(path.join(f.candidate, 'package.json'), 'utf8'));
  manifest.dependencies['missing-from-lock'] = `file:${tarball}`;
  put(path.join(f.candidate, 'package.json'), manifest);
  const before = snapshot(path.join(f.target, 'node_modules'));
  expect(f.run('deploy').status).not.toBe(0);
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
  expect(fs.existsSync(path.join(f.target, 'deploy-backups'))).toBe(false);
}, 120000);

test.each(['swap', 'restore'])('rollback recovers an interrupted %s rename using the verified backup and saved tree', (phase) => {
  const f = fixture();
  const before = snapshot(path.join(f.target, 'node_modules'));
  ok(f.run('deploy'));
  ok(f.run('deploy', '-Execute'));
  if (phase === 'swap') {
    fs.renameSync(path.join(f.target, 'node_modules'), path.join(f.target, 'node_modules.g211-swap-next'));
    fs.cpSync(path.join(f.target, 'deploy-backups/fixture/prev/node_modules'), path.join(f.target, 'node_modules.g211-swap-previous'), { recursive: true });
  } else {
    fs.renameSync(path.join(f.target, 'node_modules'), path.join(f.target, 'node_modules.g211-restore-previous'));
    put(path.join(f.target, 'node_modules.g211-restore-next/partial-copy.txt'), 'interrupted copy');
  }
  ok(f.run('rollback'));
  ok(f.run('rollback', '-Execute'));
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
}, 120000);

test('ordinary static candidates inside the run directory still deploy and rollback without dependency changes', () => {
  const f = fixture(true);
  for (const name of ['package.json', 'package-lock.json']) fs.rmSync(path.join(f.candidate, name));
  put(path.join(f.candidate, 'public/ro/fixture.txt'), 'ordinary static item');
  const before = snapshot(path.join(f.target, 'node_modules'));
  ok(f.run('deploy'));
  expect(JSON.parse(fs.readFileSync(path.join(f.runs, 'fixture/plan.json'), 'utf8')).dependencies).toBe(null);
  ok(f.run('deploy', '-Execute'));
  expect(fs.readFileSync(path.join(f.target, 'public/ro/fixture.txt'), 'utf8')).toBe('ordinary static item');
  ok(f.run('rollback'));
  ok(f.run('rollback', '-Execute'));
  expect(fs.existsSync(path.join(f.target, 'public/ro/fixture.txt'))).toBe(false);
  expect(snapshot(path.join(f.target, 'node_modules'))).toBe(before);
}, 120000);

test('fixture admission rejects an internal directory link before writing through it', () => {
  const f = fixture();
  const other = path.join(f.root, 'other');
  put(path.join(other, 'ro/fixture.txt'), 'do not touch');
  fs.symlinkSync(other, path.join(f.target, 'public'), 'junction');
  put(path.join(f.candidate, 'public/ro/fixture.txt'), 'must not be promoted');
  expect(f.run('deploy').status).not.toBe(0);
  expect(fs.readFileSync(path.join(other, 'ro/fixture.txt'), 'utf8')).toBe('do not touch');
  expect(fs.existsSync(f.runs)).toBe(false);
}, 120000);
});
