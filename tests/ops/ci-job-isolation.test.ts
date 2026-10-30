import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createRequire} from 'node:module';

const exec = promisify(execFile);
const {load} = createRequire(import.meta.url)('js-yaml');
const workflow = load(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'));

it('two jobs execute the real bootstrap and inherit private TEMP and npm cache without deleting foreign state', async () => {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci jobs with spaces-'));
  try {
    const step = workflow.jobs.test.steps.find((s: {name?: string}) => s.name === '隔離 job TEMP 與 runner npm cache');
    expect(step, 'workflow must initialize private job state before tests').toBeDefined();
    const script = join(root, 'bootstrap.ps1');
    writeFileSync(script, step.run);
    const jobs = await Promise.all(['A', 'B'].map(async name => {
      const home = join(root, name), runnerTemp = join(home, '_temp'), workspace = join(home, 'repo');
      mkdirSync(runnerTemp, {recursive: true}); mkdirSync(workspace);
      const envFile = join(home, 'env'); writeFileSync(envFile, '');
      await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
        windowsHide: true, timeout: 60_000,
        env: {...process.env, RUNNER_TEMP: runnerTemp, GITHUB_WORKSPACE: workspace,
          GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_ENV: envFile},
      });
      const env = Object.fromEntries(readFileSync(envFile, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).map(line => {
        const equal = line.indexOf('='); return [line.slice(0, equal), line.slice(equal + 1)];
      }));
      const {stdout} = await exec(process.execPath, ['--max-old-space-size=128', '-e',
        'console.log(JSON.stringify({tmp:require("node:os").tmpdir(),cache:process.env.npm_config_cache,root:process.env.G211_TEST_TMP_ROOT,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR}))'],
      {env: {...process.env, ...env}, windowsHide: true, timeout: 10_000});
      const actual = JSON.parse(stdout);
      for (const value of [actual.tmp, actual.root, actual.TMP, actual.TMPDIR]) expect(resolve(value)).toBe(resolve(env.TEMP));
      expect(resolve(actual.tmp).startsWith(resolve(runnerTemp) + '\\')).toBe(true);
      const sentinel = join(actual.tmp, 'foreign-profile'); writeFileSync(sentinel, name);
      return {actual, sentinel};
    }));
    expect(jobs[0].actual.tmp).not.toBe(jobs[1].actual.tmp);
    expect(jobs[0].actual.cache).not.toBe(jobs[1].actual.cache);
    rmSync(jobs[0].actual.tmp, {recursive: true});
    expect(existsSync(jobs[1].sentinel)).toBe(true);
    expect(readFileSync(jobs[1].sentinel, 'utf8')).toBe('B');
  } finally {rmSync(root, {recursive: true, force: true});}
}, 120_000);
