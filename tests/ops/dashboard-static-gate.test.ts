import {afterEach, expect, it} from 'vitest';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';

const {checkDashboardStaticPresence} = createRequire(import.meta.url)('../../scripts/check-dashboard-static-presence.mjs');
const roots: string[] = [];
afterEach(() => {for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});});

it('automatically checks actual publication paths that belong in a clean checkout', () => {
  const manifest = JSON.parse(readFileSync('scripts/dashboard-static-files.json', 'utf8'));
  const prefix = 'ops/ro-stack/dashboard/';
  const ignored = spawnSync('git', ['check-ignore', '--no-index', '--stdin'], {input: manifest.files.map((file: string) => prefix + file).join('\n') + '\n', encoding: 'utf8', windowsHide: true});
  expect([0, 1]).toContain(ignored.status);
  const privateFiles = new Set(ignored.stdout.trim().split(/\r?\n/));
  const files = manifest.files.filter((file: string) => !privateFiles.has(prefix + file));
  const result = checkDashboardStaticPresence(resolve(prefix), {files});
  expect(result.total).toBe(files.length);
  expect(result.missing).toEqual([]);
});

it('deployment planning rejects a nonexistent publication path before any promotion', () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-static-plan-'));
  roots.push(root);
  const target = join(root, 'target'), candidate = join(root, 'candidate'), runs = join(root, 'runs');
  const put = (base: string, file: string, value: string) => {const path = join(base, file); mkdirSync(resolve(path, '..'), {recursive: true}); writeFileSync(path, value);};
  put(target, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>fixture</title>');
  put(candidate, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>candidate</title>');
  // Only this installed/candidate publication policy defines what the server will serve, including private media.
  put(candidate, 'ops/ro-stack/dashboard-static-files.mjs', 'const browserFiles = ["index.html", "assets/private/missing.mp4"];\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve('ops/ro-stack/deploy-211/deploy-211.ps1'),
    '-DeployId', 'presence', '-FixtureRoot', root, '-ProductionRoot', target, '-CandidateDir', candidate, '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40)],
  {encoding: 'utf8', timeout: 30000, windowsHide: true});
  const plan = JSON.parse(readFileSync(join(runs, 'presence/plan.json'), 'utf8'));
  expect(plan.blockers.join('\n')).toContain('STATIC_PUBLICATION_MISSING');
  expect(plan.blockers.join('\n')).toContain('assets/private/missing.mp4');
  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(readFileSync(join(target, 'ops/ro-stack/dashboard/index.html'), 'utf8')).toContain('fixture');
});
