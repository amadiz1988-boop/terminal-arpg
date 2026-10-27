import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

// Expectations: task MAJOR-1/2 and LESSONS H; only disposable filesystem fixtures.
describe.runIf(process.platform === 'win32')('deploy-211 public path admission', async () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function put(file: string, value: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  }
  function fixture(label = '') {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `g211-path-guards-${label}`)));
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
  async function cli(...args: string[]) {
    return await progressChild(process.execPath, ['--max-old-space-size=512', 'ops/ro-stack/deploy-211/dependencies.mjs', ...args], { encoding: 'utf8', windowsHide: true });
  }
  async function ps(script: string, f: ReturnType<typeof fixture>, extra: string[] = []) {
    return await progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'fixture', '-FixtureRoot', f.root, '-ProductionRoot', f.target, '-RunRoot', path.dirname(f.run), ...(script === 'deploy' ? ['-CandidateDir', f.candidate, '-SourceCommit', 'a'.repeat(40), '-StoragePlan', f.storage] : []), ...extra], { encoding: 'utf8', windowsHide: true });
  }
  function ok(r: Awaited<ReturnType<typeof cli>>) { expect(r.status, r.stdout + r.stderr).toBe(0); }
  function refused(r: Awaited<ReturnType<typeof cli>>, reason: string) {
    expect(r.stderr + r.stdout).toContain(reason);
    expect(r.status).not.toBe(0);
  }
  const forms: [string, (p: string) => string | Promise<string>][] = [
    ['long control', p => p],
    ['8.3 short name', async p => {
      const r = await progressChild('cmd.exe', ['/d', '/e:on', '/v:off', '/c', 'for %I in ("%G211_SHORT_PATH%") do @echo %~sI'], {
        encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true,
        env: { ...process.env, G211_SHORT_PATH: p },
      });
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

  test.each(forms)('outside-root guard uses the action path: %s', async (_name, form) => {
    const f = fixture(), outside = fixture();
    const r = await cli('fixture', f.root, await form(outside.target), f.run, f.candidate);
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_PATH_OUTSIDE_ROOT|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(path.join(outside.target, 'node_modules/old.txt'), 'utf8')).toBe('previous bytes');
  }, 0);

  test.each(forms)('production-overlap guard uses the action path without scanning production: %s', async (_name, form) => {
    const f = fixture();
    // This ancestor contains the protected production root, but all scan operands are our temp directories.
    // Even deleting the overlap guard cannot scan/read/write the real production directory.
    const r = await cli('fixture', await form(os.homedir()), f.target, f.run, f.candidate);
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_OVERLAPS_PRODUCTION|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
  }, 0);

  test.each(forms)('fixture-overlap guard uses the action path: %s', async (_name, form) => {
    const f = fixture();
    const r = await cli('fixture', f.root, f.target, f.run, await form(f.target));
    expect(r.stderr + r.stdout).toMatch(/FIXTURE_PATHS_OVERLAP|PATH_NOT_LOCAL/);
    expect(r.status).not.toBe(0);
  }, 0);

  test.each(forms)('deploy and rollback consume the admitted action paths: %s', async (_name, form) => {
    const f = fixture();
    for (const name of ['package.json', 'package-lock.json']) fs.rmSync(path.join(f.candidate, name));
    put(path.join(f.candidate, 'public/ro/path.txt'), 'canonical payload');
    const aliased = { ...f, root: await form(f.root), target: await form(f.target), candidate: await form(f.candidate) };
    const dry = await ps('deploy', aliased);
    if (_name === 'UNC' || _name === 'extended prefix') {
      refused(dry, 'PATH_NOT_LOCAL');
      expect(fs.existsSync(path.join(f.run, 'plan.json'))).toBe(false);
      return;
    }
    ok(dry);
    const plan = JSON.parse(fs.readFileSync(path.join(f.run, 'plan.json'), 'utf8'));
    expect(plan.files[0].rel).toBe('public\\ro\\path.txt');
    expect(plan.files[0].target.toLowerCase()).toBe(path.join(f.target, 'public/ro/path.txt').toLowerCase());
    ok(await ps('deploy', aliased, ['-Execute']));
    expect(fs.readFileSync(path.join(f.target, 'public/ro/path.txt'), 'utf8')).toBe('canonical payload');
    ok(await ps('rollback', aliased));
    ok(await ps('rollback', aliased, ['-Execute']));
    expect(fs.existsSync(path.join(f.target, 'public/ro/path.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(f.target, 'node_modules/old.txt'), 'utf8')).toBe('previous bytes');
  }, 0);

  test('canonical admission and staging preserve Unicode path bytes across PowerShell and Node', async () => {
    const f = fixture('中文-');
    ok(await cli('fixture', f.root, f.target, f.run, f.candidate));
    ok(await cli('plan', f.target, f.run, f.candidate, f.storage));
    expect(fs.existsSync(path.join(f.run, 'npm-stage.json'))).toBe(true);
  }, 0);

  test('single-file scope rejects a short-name alias of a forbidden target directory', async () => {
    const f = fixture();
    for (const name of ['package.json', 'package-lock.json']) fs.rmSync(path.join(f.candidate, name));
    const protectedDir = path.join(f.target, 'ops/ro-stack/node_modules');
    fs.mkdirSync(protectedDir, { recursive: true });
    const shortName = path.basename(await forms[1][1](protectedDir));
    expect(shortName.toLowerCase()).not.toBe('node_modules');
    put(path.join(f.candidate, `ops/ro-stack/${shortName}/pkg/index.js`), 'must not deploy');
    refused(await ps('deploy', f), 'FORBIDDEN_PATH');
    expect(fs.existsSync(path.join(protectedDir, 'pkg/index.js'))).toBe(false);
  }, 0);

  test('mapped DOS drive aliases are resolved before containment admission', async () => {
    const f = fixture();
    const mappings = await progressChild('subst.exe', [], { encoding: 'utf8', windowsHide: true });
    ok(mappings);
    const drive = 'ZYXWVUTSRQPONMLKJIHGF'.split('').find(letter => !fs.existsSync(`${letter}:/`) && !mappings.stdout.includes(`${letter}:`));
    expect(drive).toBeDefined();
    const mapped = `${drive}:`;
    ok(await progressChild('subst.exe', [mapped, f.root], { encoding: 'utf8', windowsHide: true }));
    try {
      ok(await cli('fixture', f.root, `${mapped}\\target`, f.run, f.candidate));
    } finally {
      ok(await progressChild('subst.exe', [mapped, '/d'], { encoding: 'utf8', windowsHide: true }));
    }
  }, 0);

  test('dependency plan rejects candidate equal to target outside fixture admission', async () => {
    const f = fixture();
    refused(await cli('plan', f.target, f.run, f.target, f.storage), 'DEPENDENCY_PATHS_OVERLAP');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  }, 0);

  test('dependency plan requires both package files', async () => {
    const f = fixture();
    fs.rmSync(path.join(f.candidate, 'package-lock.json'));
    refused(await cli('plan', f.target, f.run, f.candidate, f.storage), 'DEPENDENCY_PACKAGE_PAIR_REQUIRED');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  }, 0);

  test('changed-lock staging requires an explicit capacity plan', async () => {
    const f = fixture();
    refused(await cli('plan', f.target, f.run, f.candidate), 'NPM_STORAGE_PLAN_REQUIRED');
    expect(fs.existsSync(path.join(f.run, 'npm-stage'))).toBe(false);
  }, 0);

  test('npm lifecycle may not rewrite either staged package file', async () => {
    const f = fixture();
    const manifest = JSON.parse(fs.readFileSync(path.join(f.candidate, 'package.json'), 'utf8'));
    manifest.scripts = { postinstall: 'node -e "require(\'fs\').appendFileSync(\'package.json\',\' \' )"' };
    put(path.join(f.candidate, 'package.json'), manifest);
    refused(await cli('plan', f.target, f.run, f.candidate, f.storage), 'NPM_CHANGED_PACKAGE_FILES');
    expect(fs.existsSync(path.join(f.run, 'npm-stage.json'))).toBe(false);
    expect(fs.readFileSync(path.join(f.target, 'node_modules/old.txt'), 'utf8')).toBe('previous bytes');
  }, 0);

  test('restore refuses an unknown saved previous tree rather than deleting it', async () => {
    const f = fixture();
    ok(await ps('deploy', f));
    ok(await ps('deploy', f, ['-Execute']));
    put(path.join(f.target, 'node_modules.g211-restore-previous/unknown.txt'), 'not transaction data');
    refused(await cli('restore', f.target, f.run), 'RESTORE_PREVIOUS_TREE_UNKNOWN');
    expect(fs.readFileSync(path.join(f.target, 'node_modules.g211-restore-previous/unknown.txt'), 'utf8')).toBe('not transaction data');
    expect(fs.existsSync(path.join(f.target, 'node_modules/old.txt'))).toBe(false);
  }, 0);
});
