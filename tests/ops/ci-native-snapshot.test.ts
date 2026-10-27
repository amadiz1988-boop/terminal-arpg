import {expect, it} from 'vitest';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {readNativeFiles} from '../../scripts/g211-tt/sync-native-contract.mjs';

const {load} = createRequire(import.meta.url)('js-yaml') as {load: (input: string) => unknown};
type Step = {name?: string; run?: string; if?: string; 'continue-on-error'?: boolean};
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
    mkdirSync(join(root, 'docs/g211/native-contract'), {recursive: true});
    writeFileSync(join(root, 'docs/g211/native-contract/manifest.json'), JSON.stringify({nativeSha: firstSha}));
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

function lockedFixture() {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci native lock-'));
  const source = join(root, 'source');
  const manifest = join(root, 'docs/g211/native-contract/manifest.json');
  const envFile = join(root, 'github-env');
  const summary = join(root, 'summary');
  mkdirSync(source);
  mkdirSync(join(root, 'docs/g211/native-contract'), {recursive: true});
  const git = (...args: string[]) => execFileSync('git', ['-C', source, ...args], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'CI lock fixture');
  git('config', 'user.email', 'ci-lock@example.invalid');
  git('config', 'core.autocrlf', 'false');
  mkdirSync(join(source, 'tools/pa-command-contract'), {recursive: true});
  const contract = join(source, 'tools/pa-command-contract/command-actions.json');
  const first = '{"commands":["locked"]}\n';
  writeFileSync(contract, first);
  const hub = join(source, 'tools/shared-service-hub');
  mkdirSync(hub, {recursive: true});
  writeFileSync(join(hub, 'hub.json'), JSON.stringify({cache: 'locked-geometry'}));
  writeFileSync(join(hub, 'build.py'), `from pathlib import Path
import argparse, json
parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, required=True)
output = parser.parse_args().output
output.mkdir()
cache = output / 'db/import/map_cache.dat'
cache.parent.mkdir(parents=True)
cache.write_text(json.loads(Path(__file__).with_name('hub.json').read_text())['cache'])
`);
  git('add', '.');
  git('-c', 'commit.gpgsign=false', 'commit', '-m', 'locked');
  const locked = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', source.replaceAll('\\', '/'));
  writeFileSync(contract, '{"commands":["new-main"]}\n');
  writeFileSync(join(hub, 'hub.json'), JSON.stringify({cache: 'new-main-geometry'}));
  git('add', '.');
  git('-c', 'commit.gpgsign=false', 'commit', '-m', 'main advances before Web CI');
  const latest = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', latest);
  writeFileSync(manifest, JSON.stringify({nativeSha: locked}));
  writeFileSync(envFile, '');
  writeFileSync(summary, '');
  const env: NodeJS.ProcessEnv = {...process.env,
    NATIVE_SOURCE_REPO: source.replaceAll('\\', '/'),
    NATIVE_REPO: source.replaceAll('\\', '/'), NATIVE_REF: 'origin/main',
    RUNNER_TEMP: root.replaceAll('\\', '/'), GITHUB_RUN_ID: 'fixture',
    GITHUB_ENV: envFile.replaceAll('\\', '/'), GITHUB_STEP_SUMMARY: summary.replaceAll('\\', '/')};
  const run = (step: Step, effective = env) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run!], {
    cwd: root, env: effective, encoding: 'utf8', timeout: 60_000, windowsHide: true,
  });
  const exported = () => Object.fromEntries(readFileSync(envFile, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => {
    const equal = line.indexOf('=');
    return [line.slice(0, equal), line.slice(equal + 1)];
  }));
  const dispose = () => {
    const result = run(cleanup, {...env, ...exported()});
    try {
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(existsSync(join(root, 'native-main-fixture'))).toBe(false);
      expect(existsSync(join(root, 'native-hub-fixture'))).toBe(false);
      expect(git('for-each-ref', '--format=%(refname)', 'refs/ci/')).toBe('');
    } finally { rmSync(root, {recursive: true, force: true}); }
  };
  return {root, source, manifest, summary, envFile, env, git, locked, latest, first, run, exported, dispose};
}

it('required consumers use the manifest lock even when Native main already has different pin bytes; drift only warns', () => {
  const f = lockedFixture();
  try {
    const result = f.run(snapshot);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const effective = {...f.env, ...f.exported()};
    const required = () => {
      const pinned = readNativeFiles(effective.NATIVE_REPO!, effective.NATIVE_REF);
      expect(pinned.sha).toBe(f.locked);
      expect(pinned.files.get('command-actions.json')?.toString()).toBe(f.first);
      for (const name of ['NATIVE_REPO', 'G108_NATIVE_ROOT', 'GHOST_ISLAND_NATIVE_ROOT', 'STANDBY_NATIVE_ROOT',
        'RO_RATHENA_ROOT', 'CARD_SYNTHESIS_NATIVE_ROOT', 'WORLD_TREE_NATIVE_ROOT']) {
        expect(resolve(effective[name]!)).toBe(resolve(effective.NATIVE_REPO!));
        expect(readFileSync(join(effective[name]!, 'tools/pa-command-contract/command-actions.json'), 'utf8')).toBe(f.first);
      }
      expect(effective.W_HUNT_NATIVE_VALIDATOR).toBe('');
      expect(existsSync(join(effective.NATIVE_REPO!, 'db/import/map_cache.dat'))).toBe(true);
      expect(readFileSync(join(effective.NATIVE_REPO!, 'db/import/map_cache.dat'), 'utf8')).toBe('locked-geometry');
    };
    required();
    const drift = steps.find(step => step.name?.startsWith('Native 漂移提醒'));
    expect(drift).toBeDefined();
    expect(drift!['continue-on-error']).toBe(true);
    const lockedEnv = readFileSync(f.envFile, 'utf8');
    const warning = f.run(drift!, effective);
    expect(readFileSync(f.envFile, 'utf8')).toBe(lockedEnv);
    expect(warning.status, warning.stdout + warning.stderr).toBe(0);
    expect(warning.stdout).toContain('::warning::WARN');
    const summary = readFileSync(f.summary, 'utf8');
    expect(summary).toContain('WARN');
    expect(summary).toContain(f.locked);
    expect(summary).toContain(f.latest);
    expect(summary).toContain('tools/pa-command-contract/command-actions.json');
    required();
    expect(f.git('rev-parse', 'HEAD')).toBe(f.latest);
    expect(f.git('status', '--porcelain')).toBe('');
    // A failed advisory fetch must not change the required input either.
    f.git('remote', 'set-url', 'origin', join(f.root, 'missing-remote'));
    const unavailable = f.run(drift!, effective);
    expect(unavailable.status, unavailable.stdout + unavailable.stderr).toBe(0);
    expect(unavailable.stdout).toContain('::warning::WARN');
    required();
  } finally { f.dispose(); }
}, 120_000);

it('a failed locked Hub materializer fails closed before exporting any consumer root', () => {
  const f = lockedFixture();
  try {
    writeFileSync(join(f.source, 'tools/shared-service-hub/build.py'), 'raise RuntimeError("invalid locked hub source")\n');
    f.git('add', 'tools/shared-service-hub/build.py');
    f.git('-c', 'commit.gpgsign=false', 'commit', '-m', 'broken locked generator');
    const locked = f.git('rev-parse', 'HEAD');
    writeFileSync(f.manifest, JSON.stringify({nativeSha: locked}));
    const result = f.run(snapshot);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).not.toBe(0);
    expect(result.stderr).toContain('invalid locked hub source');
    expect(readFileSync(f.envFile, 'utf8')).toBe('');
    expect(f.git('rev-parse', 'HEAD')).toBe(locked);
    expect(f.git('status', '--porcelain')).toBe('');
  } finally { f.dispose(); }
}, 120_000);

it('sync reader freezes the actual source SHA before a shared ref moves during its git reads', () => {
  const f = lockedFixture();
  try {
    f.git('update-ref', 'refs/remotes/origin/main', f.locked);
    const moduleUrl = new URL('../../scripts/g211-tt/sync-native-contract.mjs', import.meta.url).href;
    // Instrument only the boundary between real git calls; never substitute their output.
    const script = `
      import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const result = next(url, context);
        if (url !== ${JSON.stringify(moduleUrl)}) return result;
        return {...result, source: String(result.source).replace(
          "import { execFileSync } from 'node:child_process';",
          \`import {execFileSync as realExec} from 'node:child_process';
          let moved = false;
          const execFileSync = (file, args, options) => {
            const output = realExec(file, args, options);
            if (!moved) {
              moved = true;
              realExec('git', ['-C', args[1], 'update-ref', 'refs/remotes/origin/main', ${JSON.stringify(f.latest)}]);
            }
            return output;
          };\`)};
      }});
      const {readNativeFiles} = await import(${JSON.stringify(moduleUrl)});
      const result = readNativeFiles(${JSON.stringify(f.source)}, 'origin/main');
      console.log(JSON.stringify({sha: result.sha, bytes: result.files.get('command-actions.json').toString()}));
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', timeout: 60_000, windowsHide: true,
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({sha: f.locked, bytes: f.first});
    expect(f.git('rev-parse', 'origin/main')).toBe(f.latest);
  } finally { f.dispose(); }
}, 120_000);

it('invalid lock strings are rejected before any Native Git access, independently of commit identity validation', () => {
  const f = lockedFixture();
  try {
    const trace = join(f.root, 'git-trace');
    for (const nativeSha of ['origin/main', f.locked.slice(0, 7), f.locked.toUpperCase()]) {
      writeFileSync(f.manifest, JSON.stringify({nativeSha}));
      writeFileSync(trace, '');
      const result = f.run(snapshot, {...f.env, GIT_TRACE: trace.replaceAll('\\', '/')});
      expect(result.error).toBeUndefined();
      expect(result.status, result.stdout + result.stderr).not.toBe(0);
      expect(result.stderr).toContain('Native lock requires manifest.nativeSha: full commit SHA; no main fallback');
      expect(readFileSync(trace, 'utf8')).toBe('');
      expect(readFileSync(f.envFile, 'utf8')).toBe('');
      expect(existsSync(join(f.root, 'native-main-fixture'))).toBe(false);
    }
  } finally { f.dispose(); }
}, 120_000);

it('an annotated tag object SHA cannot stand in for the exact locked commit identity', () => {
  const f = lockedFixture();
  try {
    f.git('-c', 'tag.gpgsign=false', 'tag', '-a', 'lock-tag', f.locked, '-m', 'not a commit object');
    const tag = f.git('rev-parse', 'refs/tags/lock-tag');
    expect(f.git('cat-file', '-t', tag)).toBe('tag');
    expect(f.git('rev-parse', `${tag}^{commit}`)).toBe(f.locked);
    expect(tag).not.toBe(f.locked);
    writeFileSync(f.manifest, JSON.stringify({nativeSha: tag}));
    const result = f.run(snapshot);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).not.toBe(0);
    expect(readFileSync(f.envFile, 'utf8')).toBe('');
    expect(existsSync(join(f.root, 'native-main-fixture'))).toBe(false);
    expect(f.git('rev-parse', 'HEAD')).toBe(f.latest);
    expect(f.git('status', '--porcelain')).toBe('');
  } finally { f.dispose(); }
}, 120_000);

it('notify and npmtest run only after a successful snapshot and never after failure, skip or cancellation', () => {
  const f = lockedFixture();
  try {
    writeFileSync(f.manifest, JSON.stringify({nativeSha: '1'.repeat(40)}));
    const failed = f.run(snapshot);
    expect(failed.error).toBeUndefined();
    expect(failed.status, failed.stdout + failed.stderr).not.toBe(0);
    expect(readFileSync(f.envFile, 'utf8')).toBe('');
    const consumers = ['notify（test:g211-notify）', 'npmtest（npm test）'].map(name => {
      const step = steps.find(candidate => candidate.name === name);
      expect(step, name).toBeDefined();
      return step!;
    });
    const marker = join(f.root, 'consumer-runs');
    for (const [outcome, cancelled, expected] of [
      ['success', false, true], ['failure', false, false], ['skipped', false, false],
      ['cancelled', false, false], ['success', true, false], ['failure', true, false],
    ] as const) {
      writeFileSync(marker, '');
      for (const step of consumers) {
        // These conditions use the shared JS/Actions boolean operators. Bracket access preserves dashed step IDs.
        const expression = (step.if ?? 'success()').replace(/^\s*\$\{\{|\}\}\s*$/g, '')
          .replace(/\bsteps\.([\w-]+)/g, 'steps["$1"]');
        const enabled = runInNewContext(expression, {
          cancelled: () => cancelled, success: () => outcome === 'success',
          steps: {'native-snapshot': {outcome}},
        }, {timeout: 1000});
        expect(enabled, `${step.name}: ${outcome}, cancelled=${cancelled}`).toBe(expected);
        // Probe the command boundary, not the expensive suites; the YAML condition itself is unchanged.
        if (enabled) {
          const result = f.run({...step, run: 'printf "ran\\n" >> "$RUNNER_TEMP/consumer-runs"'});
          expect(result.error).toBeUndefined();
          expect(result.status, result.stdout + result.stderr).toBe(0);
        }
      }
      expect(readFileSync(marker, 'utf8')).toBe(expected ? 'ran\nran\n' : '');
    }
  } finally { f.dispose(); }
}, 120_000);

it('fetches the exact locked commit from origin when the local source has never had that object', () => {
  const f = lockedFixture();
  try {
    const origin = join(f.root, 'origin');
    const remoteGit = (...args: string[]) => execFileSync('git', ['-C', origin, ...args], {
      encoding: 'utf8', timeout: 30_000, windowsHide: true,
    }).trim();
    execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '--no-hardlinks', f.source, origin], {
      encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    remoteGit('config', 'user.name', 'CI remote fixture');
    remoteGit('config', 'user.email', 'ci-remote@example.invalid');
    remoteGit('config', 'core.autocrlf', 'false');
    const bytes = '{"commands":["origin-only-lock"]}\n';
    writeFileSync(join(origin, 'tools/pa-command-contract/command-actions.json'), bytes);
    remoteGit('add', 'tools/pa-command-contract/command-actions.json');
    remoteGit('-c', 'commit.gpgsign=false', 'commit', '-m', 'new origin-only lock after local clone');
    const locked = remoteGit('rev-parse', 'HEAD');
    f.git('remote', 'set-url', 'origin', origin.replaceAll('\\', '/'));
    const missing = spawnSync('git', ['-C', f.source, 'cat-file', '-e', `${locked}^{commit}`], {
      encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    expect(missing.error).toBeUndefined();
    expect(missing.status, missing.stderr).toBe(128);
    const refs = f.git('for-each-ref', '--format=%(refname) %(objectname)');
    const fetchHead = join(f.source, '.git/FETCH_HEAD');
    expect(existsSync(fetchHead)).toBe(false);
    writeFileSync(f.manifest, JSON.stringify({nativeSha: locked}));
    const result = f.run(snapshot);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(f.git('rev-parse', `${locked}^{commit}`)).toBe(locked);
    const effective = {...f.env, ...f.exported()};
    const pinned = readNativeFiles(effective.NATIVE_REPO!, effective.NATIVE_REF);
    expect(pinned.sha).toBe(locked);
    expect(pinned.files.get('command-actions.json')?.toString()).toBe(bytes);
    expect(readFileSync(join(effective.NATIVE_REPO!, 'tools/pa-command-contract/command-actions.json'), 'utf8')).toBe(bytes);
    expect(f.git('rev-parse', 'HEAD')).toBe(f.latest);
    expect(existsSync(fetchHead)).toBe(false);
    const cleaned = f.run(cleanup, effective);
    expect(cleaned.status, cleaned.stdout + cleaned.stderr).toBe(0);
    expect(f.git('for-each-ref', '--format=%(refname) %(objectname)')).toBe(refs);
    expect(f.git('status', '--porcelain')).toBe('');
    expect(remoteGit('status', '--porcelain')).toBe('');
  } finally { f.dispose(); }
}, 120_000);

for (const [name, lock] of [
  ['missing manifest', null], ['missing nativeSha', {}], ['floating ref', {nativeSha: 'origin/main'}],
  ['abbreviated SHA', {nativeSha: 'abcdef0'}], ['nonexistent SHA', {nativeSha: '1'.repeat(40)}],
] as const) {
  it(`snapshot fails closed for ${name}, never exports a main fallback`, () => {
    const f = lockedFixture();
    try {
      if (lock === null) rmSync(f.manifest);
      else writeFileSync(f.manifest, JSON.stringify(lock));
      const result = f.run(snapshot);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stdout + result.stderr).not.toBe(0);
      expect(readFileSync(f.envFile, 'utf8')).toBe('');
      expect(existsSync(join(f.root, 'native-main-fixture'))).toBe(false);
      expect(f.git('rev-parse', 'HEAD')).toBe(f.latest);
      expect(f.git('status', '--porcelain')).toBe('');
    } finally { f.dispose(); }
  }, 120_000);
}
