import {describe, expect, it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {createRequire} from 'node:module';
import {parseShard, shardStages, stages} from '../../scripts/run-notify-suite.mjs';
import {decideSkip} from '../../scripts/ci-skip-decision.mjs';
import {classify, MAX_TRUSTED_FILES} from '../../scripts/ci-change-classifier.mjs';

const {load} = createRequire(import.meta.url)('js-yaml') as {load: (input: string) => unknown};
type Step = {name?: string; run?: string; if?: string; 'continue-on-error'?: boolean};
type Job = {needs?: string | string[]; if?: string; env?: Record<string, string>; steps: Step[];
  strategy?: {'fail-fast'?: boolean | string; matrix: {include: Record<string, string>[]}}};
const workflow = load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')) as {
  jobs: Record<string, Job>;
};
const allRuns = Object.values(workflow.jobs).flatMap(job => job.steps.map(step => step.run ?? ''));

describe('notify shards: lanes change where stages run, never which stages run', () => {
  it('shards 1..n of every supported n select each stage exactly once and keep the order', () => {
    for (const count of [1, 2, 3]) {
      const joined = Array.from({length: count}, (_, i) => shardStages(stages, i + 1, count)).flat();
      expect(joined).toEqual(stages);
    }
  });

  it('the serial Native-wait guard lane (heavy, --test-concurrency=1) is its own shard when n=3', () => {
    const middle = shardStages(stages, 2, 3);
    expect(middle).toHaveLength(1);
    expect(middle[0].join(' ')).toContain('scripts/test-check-no-handler-native-wait.mjs');
    expect(shardStages(stages, 1, 3).length).toBeGreaterThan(1);
    expect(shardStages(stages, 3, 3).length).toBeGreaterThan(1);
  });

  it('falls back to an even contiguous split (still complete) when the marker stage is renamed', () => {
    const renamed = stages.map((args: string[]) => args.map(a => a.replace('test-check-no-handler-native-wait.mjs', 'x.mjs')));
    const joined = [1, 2, 3].flatMap(i => shardStages(renamed, i, 3));
    expect(joined).toEqual(renamed);
    expect(shardStages(renamed, 2, 3).length).toBeGreaterThan(1);
  });

  it('parseShard reads --shard i/n and rejects anything that could silently skip stages', () => {
    expect(parseShard([])).toBeNull();
    expect(parseShard(['--shard', '2/3'])).toEqual({index: 2, count: 3});
    for (const bad of ['0/3', '4/3', '1/0', '1/9', 'a/b', '2', '1/3/3', '1.5/3', ''])
      expect(() => parseShard(['--shard', bad]), bad).toThrow();
    expect(() => parseShard(['--shard'])).toThrow();
    expect(() => parseShard(['--shards', '1/3'])).toThrow();
  });
});

describe('docs-only skip decision stays conservative', () => {
  const never = () => false;
  it('plain docs markdown nobody reads is docs', () => {
    expect(decideSkip(['docs/notes/a.md', 'docs/b.md'], never).mode).toBe('docs');
  });
  it('a doc that any non-markdown file refers to is full (a test may pin its text)', () => {
    const referenced = (file: string) => file === 'docs/g211/flow-registry.md';
    const decision = decideSkip(['docs/g211/flow-registry.md'], referenced);
    expect(decision.mode).toBe('full');
    expect(decision.reason).toContain('docs/g211/flow-registry.md');
  });
  it('anything else changing keeps full, including root markdown and policy docs', () => {
    for (const files of [['README.md'], ['docs/a.md', 'scripts/x.mjs'], ['docs/project-control/a.md'], ['AGENTS.md'], [], null])
      expect(decideSkip(files, never).mode, JSON.stringify(files)).toBe('full');
  });
  it('git-backed CLI: pull_request docs-only diff is docs, a referenced doc or a push is full', () => {
    const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci skip decision-'));
    const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', ...args],
      {encoding: 'utf8', timeout: 30_000, windowsHide: true}).trim();
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), {recursive: true});
      writeFileSync(join(root, path), text);
    };
    const cli = (...args: string[]) => execFileSync(process.execPath, [join(process.cwd(), 'scripts/ci-skip-decision.mjs'), ...args],
      {cwd: root, encoding: 'utf8', timeout: 30_000, windowsHide: true});
    try {
      git('init', '-b', 'main');
      git('config', 'user.name', 'skip fixture');
      git('config', 'user.email', 'skip@example.invalid');
      put('docs/free.md', 'a\n');
      put('docs/pinned.md', 'a\n');
      put('scripts/reader.mjs', "readFileSync('docs/pinned.md')\n");
      git('add', '.');
      git('-c', 'commit.gpgsign=false', 'commit', '-m', 'base');
      const base = git('rev-parse', 'HEAD');
      put('docs/free.md', 'b\n');
      git('commit', '-am', 'doc', '--no-gpg-sign');
      expect(cli('--event', 'pull_request', '--base', base)).toContain('mode=docs');
      expect(cli('--event', 'push', '--base', base)).toContain('mode=full');
      put('docs/pinned.md', 'b\n');
      git('commit', '-am', 'pinned doc', '--no-gpg-sign');
      const out = cli('--event', 'pull_request', '--base', base);
      expect(out).toContain('mode=full');
      expect(out).toContain('docs/pinned.md');
    } finally {rmSync(root, {recursive: true, force: true});}
  }, 120_000);
});

describe('ci.yml fast lane then parallel lanes: nothing that ran before is dropped', () => {
  const originalCommands = [
    'node node_modules/vitest/vitest.mjs run --config ops/ro-stack/tests/player-tooling/vitest.config.mjs',
    'node --test --test-timeout=120000 --import ./scripts/lib/resource-deadline.mjs scripts/test-gacha-transaction.mjs scripts/test-gacha-exchange-ui.mjs scripts/test-gacha-adapter.mjs scripts/test-gacha-preview.mjs',
    'node --test --test-timeout=120000 --import ./scripts/lib/resource-deadline.mjs --test-skip-pattern="isolated PowerShell checks" --test-skip-pattern="executable token port preserves" --test-skip-pattern="real isolated Chrome" --test-skip-pattern="PowerShell stderr isolation" ops/ro-stack/tests/test-krm*.mjs',
    'npm run test:g211-notify',
    'node --max-old-space-size=2048 scripts/check-no-handler-native-wait.mjs --base "$BASE_SHA"',
    'node --max-old-space-size=2048 --test --test-timeout=120000 --import ./scripts/lib/resource-deadline.mjs --test-concurrency=1 scripts/test-handler-native-wait-runtime.mjs scripts/test-handler-native-wait-release.mjs',
    'node scripts/check-debug-tool-evidence.mjs --registry-only --repository-paths-only',
    'node scripts/check-structure-budget.mjs',
    'node scripts/test-live-exp-next-projection.mjs',
    'node scripts/player-scenario-runner.mjs --matrix --source prontera --dry-run --runtime-root ./.ci-no-runtime',
    'node scripts/test-auction-result-messages.mjs',
    'node --test --test-timeout=120000 --import ./scripts/lib/resource-deadline.mjs scripts/test-g273-status-authority.mjs',
    'node scripts/test-hunt-live-weight-projection.mjs',
    'node scripts/test-hunt-live-weight-projection.mjs --ammo',
    'node scripts/test-g108-direct-autofarm.mjs',
    'npm run lint',
    'npm test -- --maxWorkers=2',
  ];
  it.each(originalCommands)('still runs: %s', command => {
    expect(allRuns.some(run => run.includes(command))).toBe(true);
  });

  it('no test step is allowed to fail silently', () => {
    for (const job of Object.values(workflow.jobs))
      for (const step of job.steps)
        if (step.run && /\b(node|npm)\b/.test(step.run) && !/Native 漂移提醒/.test(step.name ?? ''))
          expect(step['continue-on-error'], step.name).toBeUndefined();
  });

  it('heavy lanes wait for the fast lane on pull requests but main pushes run everything', () => {
    const lanes = workflow.jobs.test;
    expect([lanes.needs].flat()).toContain('fast');
    expect(lanes.if).toMatch(/needs\.fast\.result == 'success'/);
    expect(lanes.if).toMatch(/needs\.fast\.outputs\.mode == 'full'/);
    expect(lanes.if).toMatch(/github\.event_name == 'push'/);
    expect(lanes.strategy?.['fail-fast']).toBe(false);
  });

  it('the two lanes are complementary halves: every notify shard and every vitest shard runs exactly once', () => {
    const job = workflow.jobs.test;
    const include = job.strategy!.matrix.include;
    for (const key of ['notify', 'vitest']) {
      const shards = include.map(row => row[key]);
      const count = Number(shards[0].split('/')[1]);
      expect(count).toBe(include.length);
      expect([...shards].sort()).toEqual(Array.from({length: count}, (_, i) => `${i + 1}/${count}`));
    }
    expect(new Set(include.map(row => row.lane)).size).toBe(include.length);
    expect(allRuns.some(run => run.includes('npm run test:g211-notify -- --shard ${{ matrix.notify }}'))).toBe(true);
    expect(allRuns.some(run => run.includes('npm test -- --maxWorkers=2 --shard=${{ matrix.vitest }}'))).toBe(true);
    const guard = job.steps.find(step => step.name?.startsWith('Handler Native-wait guard'))!;
    const lane = /matrix\.lane == '(\w+)'/.exec(guard.if!)![1];
    expect(include.filter(row => row.lane === lane)).toHaveLength(1);
  });

  it('a lane stops at its first red step but still honours cancellation and the snapshot gate', () => {
    for (const name of ['notify（test:g211-notify）', 'npmtest（npm test）']) {
      const step = workflow.jobs.test.steps.find(candidate => candidate.name === name)!;
      expect(step.if, name).toContain('success()');
      expect(step.if, name).toContain('!cancelled()');
      expect(step.if, name).toContain("steps.native-snapshot.outcome == 'success'");
      expect(step.if, `${name}: main pushes keep running after a red, to list every failure`).toContain("github.event_name == 'push'");
    }
    const guard = workflow.jobs.test.steps.find(candidate => candidate.name?.startsWith('Handler Native-wait guard'))!;
    expect(guard.if).toContain('success()');
    expect(guard.if).toContain("github.event_name == 'push'");
  });

  it('every job that touches the Native snapshot cleans up its own, uniquely named one', () => {
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const snapshot = job.steps.find(step => step.name?.startsWith('Native 原始碼快照'));
      if (!snapshot) continue;
      expect(snapshot.run, name).toContain('NATIVE_SNAPSHOT_TAG');
      expect(snapshot.run, `${name}: same snapshot script as the test job`).toBe(workflow.jobs.test.steps.find(step => step.name?.startsWith('Native 原始碼快照'))!.run);
      const cleanup = job.steps.find(step => step.name === '移除 Native 快照');
      expect(cleanup?.if, name).toBe('always()');
      expect(cleanup?.run, name).toContain('NATIVE_SNAPSHOT_TAG');
    }
  });

  it('every job runs the #488 private TEMP/npm-cache bootstrap first and removes its own job root last, each under its own lane label', () => {
    const labels = new Map<string, string>();
    for (const [name, job] of Object.entries(workflow.jobs)) {
      expect(job.steps[0].name, name).toBe('隔離 job TEMP 與 runner npm cache');
      expect(job.steps[0].run, `${name}: same bootstrap as the test job`).toBe(workflow.jobs.test.steps[0].run);
      expect(job.steps[0].run, name).toContain('$env:G211_CI_JOB_LABEL');
      expect(job.steps[0].run, `${name}: the lane label is part of the job root path`).toContain('$env:GITHUB_RUN_ATTEMPT-$label-');
      const last = job.steps[job.steps.length - 1];
      expect(last.name, name).toBe('移除 job TEMP 與 npm cache');
      expect(last.if, name).toBe("${{ always() && steps.job-isolation.outcome == 'success' }}");
      expect(last.run, name).toContain('G211_CI_JOB_ROOT');
      const label = job.env?.G211_CI_JOB_LABEL ?? '';
      expect(label, `${name}: lane label feeds the job root path`).toMatch(/^(fast|test-\$\{\{ matrix\.lane \}\})$/);
      labels.set(name, label);
    }
    expect(new Set(labels.values()).size, 'fast and the matrix lanes must not share a job root name').toBe(labels.size);
    const lanes = workflow.jobs.test.strategy!.matrix.include.map(entry => entry.lane);
    expect(new Set(lanes).size, 'matrix lanes feed the label, so they must differ').toBe(lanes.length);
  });
});

describe('G8L-211 affected-only modes (assets / web-ui) stay conservative', () => {
  const never = () => false;
  // #642 browser-side files (opening animation js, icons png/webp, mp3, index.html, registry files).
  const pr642Browser = [
    'ops/ro-stack/dashboard/app-icon/apple-touch-icon.png', 'ops/ro-stack/dashboard/app-icon/icon-192.png',
    'ops/ro-stack/dashboard/app-icon/icon-512.png', 'ops/ro-stack/dashboard/app-icon/idle-icon-512.png',
    'ops/ro-stack/dashboard/app-icon/idle-splash.webp', 'ops/ro-stack/dashboard/app-icon/manifest.json',
    'ops/ro-stack/dashboard/assets/ui-themes/idle-splash/splash.ec5c19095b01ce15.mp3', 'ops/ro-stack/dashboard/idle-splash.js',
    'ops/ro-stack/dashboard/index.html', 'scripts/dashboard-static-files.json', 'tests/ops/dashboard-file-inventory.json',
  ];
  it('#642 browser-side file list is web-ui; #643 (asset manifest json) is assets', () => {
    expect(decideSkip(pr642Browser, never).mode).toBe('web-ui');
    expect(decideSkip(['docs/assets/G8L-158_LOCAL_ASSET_MANIFEST.json'], never).mode).toBe('assets');
  });
  it('the full #642 diff also touches scripts/** and ops/ro-stack/*.mjs, so it stays full', () => {
    const all = [...pr642Browser, 'ops/ro-stack/dashboard-static-files.mjs', 'scripts/check-no-state-polling.mjs', 'scripts/test-dashboard-app-icon.mjs'];
    expect(decideSkip(all, never).mode).toBe('full');
  });
  it('dashboard.mjs, any scripts/*.mjs, service/Native modules, package and workflow files are full', () => {
    for (const file of ['ops/ro-stack/dashboard.mjs', 'scripts/x.mjs', 'ops/ro-stack/dashboard/service-entry.mjs',
      'ops/ro-stack/dashboard/native-log-presentation.js', 'ops/ro-stack/dashboard/helper.mjs', 'ops/ro-stack/other.mjs',
      'package.json', 'package-lock.json', '.github/workflows/ci.yml'])
      expect(decideSkip(['ops/ro-stack/dashboard/idle-splash.js', 'a.png', file], never).mode, file).toBe('full');
  });
  it('empty, unavailable and over-limit diffs are full', () => {
    expect(decideSkip([], never).mode).toBe('full');
    expect(decideSkip(null, never).mode).toBe('full');
    expect(decideSkip(Array.from({length: MAX_TRUSTED_FILES}, (_, i) => `docs/a${i}.png`), never).mode).toBe('full');
  });
  it('a markdown doc that code reads keeps an assets diff full; other assets are not text-pinned', () => {
    const referenced = (file: string) => file === 'docs/notes/pinned.md';
    expect(decideSkip(['a.png', 'docs/notes/pinned.md'], referenced).mode).toBe('full');
    expect(decideSkip(['a.png', 'docs/notes/free.md'], referenced).mode).toBe('assets');
  });
  it('a docs data file that runtime code reads is full; one only tests read stays assets; docs/g211 json is never plain data', () => {
    const runtimeRead = (file: string, scope?: string) => file === 'docs/x/pinned.json' && scope === 'runtime';
    expect(decideSkip(['docs/x/pinned.json'], runtimeRead).mode).toBe('full');
    expect(decideSkip(['docs/x/free.json'], runtimeRead).mode).toBe('assets');
    expect(classify(['docs/g211/flow-registry.json']).mode).toBe('full');
  });
  it('root-level and policy files never count as assets', () => {
    for (const file of ['README.md', 'docs/project-control/a.png.json', 'docs/control/x.json', 'docs/AGENTS.md', 'docs/../scripts/a.png', '/a.png'])
      expect(classify(['x.png', file]).mode, file).toBe('full');
  });
  it('ci.yml: assets/web-ui reach the test job; only assets skips notify; only full runs the Native-wait guard', () => {
    const lanes = workflow.jobs.test;
    for (const mode of ['full', 'assets', 'web-ui']) expect(lanes.if).toContain(`needs.fast.outputs.mode == '${mode}'`);
    expect(lanes.if).not.toContain("outputs.mode == 'docs'");
    expect(lanes.env?.G211_CI_SKIP_NOTIFY).toContain("needs.fast.outputs.mode == 'assets'");
    const guard = lanes.steps.find(step => step.name?.startsWith('Handler Native-wait guard'))!;
    expect(guard.if).toContain("needs.fast.outputs.mode == 'full'");
    const npmTest = lanes.steps.find(step => step.name === 'npmtest（npm test）')!;
    expect(npmTest.if).not.toContain('mode');
    const fast = workflow.jobs.fast.steps.filter(step => ['tooling（player-tooling vitest）', 'gacha', 'krm'].includes(step.name ?? ''));
    expect(fast).toHaveLength(3);
    for (const step of fast) expect(step.if).toContain("steps.skip.outputs.mode != 'docs'");
  });
});
