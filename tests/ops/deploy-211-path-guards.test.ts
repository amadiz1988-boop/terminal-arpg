import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Expectations: task MAJOR-1/2 and LESSONS H; only disposable filesystem fixtures.
describe.runIf(process.platform === 'win32')('deploy-211 public path admission', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function put(file: string, value: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  }
  function fixture() {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-path-guards-')));
    roots.push(root);
    const target = path.join(root, 'target'), run = path.join(root, 'runs/fixture'), candidate = path.join(root, 'candidate');
    for (const dir of [target, run, candidate]) fs.mkdirSync(dir, { recursive: true });
    for (const [dir, version] of [[target, '1.0.0'], [candidate, '2.0.0']]) {
      put(path.join(dir, 'package.json'), { name: 'path-fixture', version });
      put(path.join(dir, 'package-lock.json'), { name: 'path-fixture', version, lockfileVersion: 3, packages: { '': { name: 'path-fixture', version } } });
    }
    put(path.join(target, 'ops/ro-stack/fixture.txt'), 'offline');
    put(path.join(target, 'node_modules/old.txt'), 'previous bytes');
    const storage = path.join(root, 'storage.json');
    put(storage, { schema: 'storage-plan-v1', operation: 'build', owner: 'G8L-211 path fixture', scope: 'NON_PRODUCTION', outputRoot: path.join(run, 'npm-stage'), freeBytes: 0, extraBytes: 4194304, files: [], cleanupAfterVerifiedSuccess: true, preserve: ['binary', 'symbols', 'receipt', 'sourceIdentity', 'testEvidence'] });
    return { root, target, run, candidate, storage };
  }
  function cli(...args: string[]) {
    return spawnSync(process.execPath, ['--max-old-space-size=512', 'ops/ro-stack/deploy-211/dependencies.mjs', ...args], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  }
  function ps(script: string, f: ReturnType<typeof fixture>, extra: string[] = []) {
    return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'fixture', '-FixtureRoot', f.root, '-ProductionRoot', f.target, '-RunRoot', path.dirname(f.run), ...(script === 'deploy' ? ['-CandidateDir', f.candidate, '-SourceCommit', 'a'.repeat(40), '-StoragePlan', f.storage] : []), ...extra], { encoding: 'utf8', timeout: 90000, windowsHide: true });
  }
  function ok(r: ReturnType<typeof cli>) { expect(r.status, r.stdout + r.stderr).toBe(0); }
  function refused(r: ReturnType<typeof cli>, reason: string) {
    expect(r.stderr + r.stdout).toContain(reason);
    expect(r.status).not.toBe(0);
  }
  const forms: [string, (p: string) => string][] = [
    ['long control', p => p],
    ['8.3 short name', p => {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${p.replaceAll("'", "''")}').ShortPath`], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      ok(r);
      const short = r.stdout.trim();
      expect(short).toContain('~');
      return short;
    }],
    ['UNC', p => `\\\\localhost\\${p[0]}$${p.slice(2)}`],
    ['extended prefix', p => `\\\\?\\${p}`],
    ['trailing dot', p => p + '.'],
    ['trailing space', p => p + ' '],
    ['forward slash', p => p.replaceAll('\\', '/')],
    ['backslash', p => p.replaceAll('/', '\\')],
    ['dotdot', p => path.join(p, 'unused') + '\\..'],
    ['case', p => p.toUpperCase()],
    ['relative', p => path.relative(process.cwd(), p)],
  ];

  test.each(forms)('outside-root guard uses the action path: %s', (_name, form) => {
    const f = fixture(), outside = fixture();
    const r = cli('fixture', f.root, form(outside.target), f.run, f.candidate);
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_PATH_OUTSIDE_ROOT|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(path.join(outside.target, 'node_modules/old.txt'), 'utf8')).toBe('previous bytes');
  });

  test.each(forms)('production-overlap guard uses the action path without scanning production: %s', (_name, form) => {
    const f = fixture();
    // This ancestor contains the protected production root, but all scan operands are our temp directories.
    // Even deleting the overlap guard cannot scan/read/write the real production directory.
    const r = cli('fixture', form(os.homedir()), f.target, f.run, f.candidate);
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_OVERLAPS_PRODUCTION|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
  });

  test.each(forms)('fixture-overlap guard uses the action path: %s', (_name, form) => {
    const f = fixture();
    const r = cli('fixture', f.root, f.target, f.run, form(f.target));
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_PATHS_OVERLAP|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
  });

  test('dependency plan rejects candidate equal to target outside fixture admission', () => {
    const f = fixture();
    refused(cli('plan', f.target, f.run, f.target, f.storage), 'DEPENDENCY_PATHS_OVERLAP');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  });

  test('dependency plan requires both package files', () => {
    const f = fixture();
    fs.rmSync(path.join(f.candidate, 'package-lock.json'));
    refused(cli('plan', f.target, f.run, f.candidate, f.storage), 'DEPENDENCY_PACKAGE_PAIR_REQUIRED');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  });

  test('changed-lock staging requires an explicit capacity plan', () => {
    const f = fixture();
    refused(cli('plan', f.target, f.run, f.candidate), 'NPM_STORAGE_PLAN_REQUIRED');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  });

  test('npm lifecycle may not rewrite either staged package file', () => {
    const f = fixture();
    const manifest = JSON.parse(fs.readFileSync(path.join(f.candidate, 'package.json'), 'utf8'));
    manifest.scripts = { postinstall: 'node -e "require(\'fs\').appendFileSync(\'package.json\',\' \' )"' };
    put(path.join(f.candidate, 'package.json'), manifest);
    refused(cli('plan', f.target, f.run, f.candidate, f.storage), 'NPM_CHANGED_PACKAGE_FILES');
    expect(fs.existsSync(path.join(f.run, 'npm-stage.json'))).toBe(false);
    expect(fs.readFileSync(path.join(f.target, 'node_modules/old.txt'), 'utf8')).toBe('previous bytes');
  });

  test('restore refuses an unknown saved previous tree rather than deleting it', () => {
    const f = fixture();
    ok(ps('deploy', f));
    ok(ps('deploy', f, ['-Execute']));
    put(path.join(f.target, 'node_modules.g211-restore-previous/unknown.txt'), 'not transaction data');
    refused(cli('restore', f.target, f.run), 'RESTORE_PREVIOUS_TREE_UNKNOWN');
    expect(fs.readFileSync(path.join(f.target, 'node_modules.g211-restore-previous/unknown.txt'), 'utf8')).toBe('not transaction data');
    expect(fs.existsSync(path.join(f.target, 'node_modules/old.txt'))).toBe(false);
  }, 120000);
});
