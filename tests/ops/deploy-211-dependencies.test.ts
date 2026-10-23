import { afterEach, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const put = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
function fixture() {
  const root = fs.mkdtempSync(path.resolve('../g211-nm-deploy-fixture-'));
  roots.push(root);
  const target = path.join(root, 'target'), candidate = path.join(root, 'candidate'), runs = path.join(root, 'runs');
  fs.mkdirSync(path.join(target, 'ops/ro-stack'), { recursive: true });
  for (const [dir, version] of [[target, '1.0.0'], [candidate, '2.0.0']]) {
    put(path.join(dir, 'package.json'), { name: 'deploy-fixture', version, scripts: { postinstall: 'node -e "require(\'fs\').mkdirSync(\'node_modules\',{recursive:true});require(\'fs\').writeFileSync(\'node_modules/built.txt\',process.env.npm_package_version)"' } });
    put(path.join(dir, 'package-lock.json'), { name: 'deploy-fixture', version, lockfileVersion: 3, packages: { '': { name: 'deploy-fixture', version, hasInstallScript: true } } });
  }
  put(path.join(target, 'node_modules/obsolete/index.js'), 'previous dependency bytes');
  const run = (script: string, ...args: string[]) => spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.resolve(`ops/ro-stack/deploy-211/${script}-211.ps1`), '-DeployId', 'fixture',
    '-ProductionRoot', target, '-RunRoot', runs, '-FixtureRoot', root,
    ...(script === 'deploy' ? ['-CandidateDir', candidate, '-SourceCommit', 'a'.repeat(40)] : []), ...args,
  ], { encoding: 'utf8', timeout: 90000, windowsHide: true });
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
