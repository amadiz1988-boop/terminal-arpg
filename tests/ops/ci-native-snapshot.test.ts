import {expect, it} from 'vitest';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {readNativeFiles} from '../../scripts/g211-tt/sync-native-contract.mjs';

const {load} = createRequire(import.meta.url)('js-yaml') as {load: (input: string) => unknown};
type Step = {name?: string; run?: string};
const workflow = load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')) as {
  jobs: {test: {steps: Step[]}};
};
const steps = workflow.jobs.test.steps;
const snapshot = steps.find(step => step.name?.startsWith('Native 原始碼快照'))!;
const cleanup = steps.find(step => step.name === '移除 Native 快照')!;

it('all Native consumers retain the run snapshot when the shared main ref advances, then clean up only that snapshot', () => {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci native snapshot-'));
  const source = join(root, 'source');
  const envFile = join(root, 'github-env');
  const env: NodeJS.ProcessEnv = {...process.env, NATIVE_SOURCE_REPO: source.replaceAll('\\', '/'),
    NATIVE_REPO: source.replaceAll('\\', '/'), NATIVE_REF: 'origin/main',
    RUNNER_TEMP: root.replaceAll('\\', '/'), GITHUB_RUN_ID: 'fixture', GITHUB_ENV: envFile.replaceAll('\\', '/')};
  const git = (...args: string[]) => execFileSync('git', ['-C', source, ...args], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  }).trim();
  const run = (step: Step, stepEnv: NodeJS.ProcessEnv) => {
    const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run!], {
      cwd: root, env: stepEnv, encoding: 'utf8', timeout: 60_000, windowsHide: true,
    });
    expect(result.error, result.stdout + result.stderr).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
  };
  let effective = env;
  try {
    mkdirSync(source);
    git('init', '-b', 'main');
    git('config', 'user.name', 'CI snapshot fixture');
    git('config', 'user.email', 'ci-snapshot@example.invalid');
    git('config', 'core.autocrlf', 'false');
    mkdirSync(join(source, 'tools/pa-command-contract'), {recursive: true});
    const contract = join(source, 'tools/pa-command-contract/command-actions.json');
    const first = '{"commands":["first"]}\n';
    writeFileSync(contract, first);
    git('add', 'tools/pa-command-contract/command-actions.json');
    git('-c', 'commit.gpgsign=false', 'commit', '-m', 'first Native contract');
    const firstSha = git('rev-parse', 'HEAD');
    git('remote', 'add', 'origin', source.replaceAll('\\', '/'));
    // The shared checkout may have a narrow fetch configuration; CI must explicitly fetch main.
    git('config', 'remote.origin.fetch', '+refs/heads/unrelated:refs/remotes/origin/unrelated');
    git('update-ref', 'refs/heads/unrelated', firstSha);
    git('update-ref', 'refs/remotes/origin/main', firstSha);
    writeFileSync(envFile, '');
    run(snapshot, env);
    const exported = Object.fromEntries(readFileSync(envFile, 'utf8').trim().split(/\r?\n/).map(line => {
      const equal = line.indexOf('=');
      return [line.slice(0, equal), line.slice(equal + 1)];
    }));
    effective = {...env, ...exported};
    const snapshotRoot = exported.G108_NATIVE_ROOT;
    expect(git('rev-parse', 'HEAD')).toBe(firstSha);
    writeFileSync(contract, '{"commands":["second"]}\n');
    git('add', 'tools/pa-command-contract/command-actions.json');
    git('-c', 'commit.gpgsign=false', 'commit', '-m', 'next Native contract');
    const secondSha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', secondSha);
    expect(readNativeFiles(source, 'origin/main').sha).toBe(secondSha);
    const pinned = readNativeFiles(effective.NATIVE_REPO, effective.NATIVE_REF);
    expect(pinned.sha).toBe(firstSha);
    expect(pinned.files.get('command-actions.json')?.toString()).toBe(first);
    for (const name of ['NATIVE_REPO', 'GHOST_ISLAND_NATIVE_ROOT'])
      expect(resolve(effective[name]!)).toBe(resolve(snapshotRoot));
    expect(effective.NATIVE_REF).toBe('HEAD');
    expect(readFileSync(join(snapshotRoot, 'tools/pa-command-contract/command-actions.json'), 'utf8')).toBe(first);
    run(cleanup, effective);
    expect(existsSync(snapshotRoot)).toBe(false);
    expect(git('rev-parse', 'HEAD')).toBe(secondSha);
    expect(git('symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(git('status', '--porcelain')).toBe('');
    expect(git('for-each-ref', '--format=%(refname)', 'refs/ci/')).toBe('');
  } finally {
    if (existsSync(join(root, 'native-main-fixture'))) run(cleanup, effective);
    rmSync(root, {recursive: true, force: true});
  }
}, 120_000);
