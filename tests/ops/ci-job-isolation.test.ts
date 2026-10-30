import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve, parse} from 'node:path';
import {createRequire} from 'node:module';

const exec = promisify(execFile);
const {load} = createRequire(import.meta.url)('js-yaml');
const workflow = load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));

function jobEnv(values: Record<string, string>) {
  const env = {...process.env};
  // Windows names are case-insensitive; Node otherwise keeps the first sorted spelling.
  for (const [key, value] of Object.entries(values)) {
    for (const inherited of Object.keys(env)) {
      if (inherited.toUpperCase() === key.toUpperCase()) delete env[inherited];
    }
    env[key] = value;
  }
  return env;
}

it('two jobs execute the real bootstrap and inherit private TEMP and npm cache without deleting foreign state', async () => {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci jobs with spaces-'));
  const ownedRoots: string[] = [];
  try {
    const step = workflow.jobs.test.steps.find((s: {name?: string}) => s.name === '隔離 job TEMP 與 runner npm cache');
    expect(step, 'workflow must initialize private job state before tests').toBeDefined();
    const script = join(root, 'bootstrap.ps1');
    writeFileSync(script, step.run);
    const runnerTemp = join(root, '_temp'); mkdirSync(runnerTemp);
    const jobs = await Promise.all(['A', 'B'].map(async name => {
      const home = join(root, name), workspace = join(home, 'repo');
      mkdirSync(workspace, {recursive: true});
      const envFile = join(home, 'env'); writeFileSync(envFile, '');
      await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
        windowsHide: true, timeout: 60_000,
        env: jobEnv({RUNNER_TEMP: runnerTemp, GITHUB_WORKSPACE: workspace,
          GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_ENV: envFile}),
      });
      const env = Object.fromEntries(readFileSync(envFile, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).map(line => {
        const equal = line.indexOf('='); return [line.slice(0, equal), line.slice(equal + 1)];
      }));
      if (env.G211_CI_JOB_ROOT) ownedRoots.push(env.G211_CI_JOB_ROOT);
      return {env};
    }));
    for (const {env} of jobs) {
      expect(env.G211_CI_JOB_ROOT, 'bootstrap must export the owned job root for cleanup').toBeDefined();
      expect(parse(env.TEMP).root.toLowerCase()).toBe(parse(process.env.SystemRoot!).root.toLowerCase());
      expect(resolve(env.TEMP).startsWith(resolve(runnerTemp) + '\\')).toBe(false);
      const {stdout} = await exec(process.execPath, ['--max-old-space-size=128', '-e',
        'console.log(JSON.stringify({tmp:require("node:os").tmpdir(),cache:process.env.npm_config_cache,root:process.env.G211_TEST_TMP_ROOT,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR}))'],
      {env: jobEnv(env), windowsHide: true, timeout: 10_000});
      const actual = JSON.parse(stdout);
      for (const value of [actual.tmp, actual.root, actual.TMP, actual.TMPDIR]) expect(resolve(value)).toBe(resolve(env.TEMP));
      for (const value of [actual.tmp, actual.cache]) expect(resolve(value).startsWith(resolve(env.G211_CI_JOB_ROOT) + '\\')).toBe(true);
      const long = join(actual.tmp, 'long folder requiring a short name'); mkdirSync(long);
      const short = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${long.replaceAll("'", "''")}').ShortPath`],
      {windowsHide: true, timeout: 10_000});
      expect(short.stdout, 'private TEMP must preserve real 8.3 coverage').toContain('~');
      writeFileSync(join(actual.tmp, 'foreign-profile'), 'belongs to ' + env.G211_CI_JOB_ROOT);
      writeFileSync(join(actual.cache, 'foreign-cache'), 'cache belongs to ' + env.G211_CI_JOB_ROOT);
    }
    expect(jobs[0].env.TEMP).not.toBe(jobs[1].env.TEMP);
    expect(jobs[0].env.npm_config_cache).not.toBe(jobs[1].env.npm_config_cache);
    const cleanup = workflow.jobs.test.steps.find((s: {name?: string}) => s.name === '移除 job TEMP 與 npm cache');
    expect(cleanup, 'workflow must clean its C: job state even after failure').toBeDefined();
    expect(cleanup.if).toBe("${{ always() && steps.job-isolation.outcome == 'success' }}");
    const cleanupScript = join(root, 'cleanup.ps1'); writeFileSync(cleanupScript, cleanup.run);
    for (const [index, {env}] of jobs.entries()) {
      await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', cleanupScript], {
        windowsHide: true, timeout: 60_000, env: jobEnv(env),
      });
      expect(existsSync(env.G211_CI_JOB_ROOT)).toBe(false);
      if (index === 0) {
        expect(readFileSync(join(jobs[1].env.TEMP, 'foreign-profile'), 'utf8')).toBe('belongs to ' + jobs[1].env.G211_CI_JOB_ROOT);
        expect(readFileSync(join(jobs[1].env.npm_config_cache, 'foreign-cache'), 'utf8')).toBe('cache belongs to ' + jobs[1].env.G211_CI_JOB_ROOT);
      }
    }
  } finally {
    for (const owned of ownedRoots) rmSync(owned, {recursive: true, force: true});
    rmSync(root, {recursive: true, force: true});
  }
}, 120_000);
