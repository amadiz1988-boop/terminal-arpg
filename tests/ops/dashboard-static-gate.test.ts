import {afterEach, expect, it} from 'vitest';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';

const {checkDashboardStaticPresence} = createRequire(import.meta.url)('../../scripts/check-dashboard-static-presence.mjs');
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0).reverse()) stop();});
const temp = () => {const root = mkdtempSync(join(tmpdir(), 'g211-static-plan-')); cleanup.push(() => rmSync(root, {recursive: true, force: true})); return root;};
const put = (base: string, file: string, value: string) => {const path = join(base, file); mkdirSync(resolve(path, '..'), {recursive: true}); writeFileSync(path, value);};

it('automatically checks actual publication paths that belong in a clean checkout', () => {
  const manifest = JSON.parse(readFileSync('scripts/dashboard-static-files.json', 'utf8'));
  const prefix = 'ops/ro-stack/dashboard/';
  const ignored = spawnSync('git', ['check-ignore', '--no-index', '--stdin'], {input: manifest.files.map((file: string) => prefix + file).join('\n') + '\n', encoding: 'utf8', timeout: 10000, windowsHide: true});
  expect([0, 1]).toContain(ignored.status);
  const privateFiles = new Set(ignored.stdout.trim().split(/\r?\n/));
  const files = manifest.files.filter((file: string) => !privateFiles.has(prefix + file));
  const result = checkDashboardStaticPresence(resolve(prefix), {files});
  console.log(`CHECKOUT_PRESENCE total=${result.total} missing=${result.missing.length}`);
  expect(result.total).toBe(files.length);
  expect(result.missing).toEqual([]);
}, 15000);

for (const mode of ['missing', 'overlay-present', 'removed', 'directory', 'malformed', 'module-only']) it.runIf(process.platform === 'win32')(`deployment publication gate/${mode}: checks the final installed plus candidate tree`, () => {
  const root = temp();
  const target = join(root, 'target'), candidate = join(root, 'candidate'), runs = join(root, 'runs');
  put(target, 'ops/ro-stack/dashboard.mjs', 'import "./dashboard/backend.mjs";');
  put(target, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>fixture</title>');
  if (mode !== 'module-only') put(candidate, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>candidate</title>');
  // This installed/candidate publication policy defines what the server will serve, including private media.
  put(candidate, 'ops/ro-stack/dashboard-static-files.mjs', mode === 'malformed' ? 'const browserFiles = arbitrary();\n'
    : 'const browserFiles = ["index.html", "assets/private/media.jpg"];\n');
  if (mode === 'overlay-present') put(candidate, 'ops/ro-stack/dashboard/assets/private/media.jpg', 'candidate media');
  if (mode === 'removed' || mode === 'directory') put(target, 'ops/ro-stack/dashboard/assets/private/media.jpg', 'installed media');
  if (mode === 'directory') mkdirSync(join(candidate, 'ops/ro-stack/dashboard/assets/private/media.jpg'), {recursive: true});
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve('ops/ro-stack/deploy-211/deploy-211.ps1'),
    '-DeployId', 'presence', '-FixtureRoot', root, '-ProductionRoot', target, '-CandidateDir', candidate, '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40),
    ...(mode === 'removed' ? ['-RemovePaths', 'ops/ro-stack/dashboard/assets/private/media.jpg'] : [])],
  {encoding: 'utf8', timeout: 30000, windowsHide: true});
  console.log(`STATIC_PLAN ${mode} exit=${result.status}`);
  const plan = JSON.parse(readFileSync(join(runs, 'presence/plan.json'), 'utf8'));
  if (mode === 'overlay-present') {expect(plan.blockers, result.stdout + result.stderr).toEqual([]); expect(result.status).toBe(0);}
  else {
    expect(plan.blockers.join('\n'), result.stdout + result.stderr).toContain('STATIC_PUBLICATION_MISSING');
    expect(plan.blockers.join('\n')).toContain(mode === 'malformed' ? 'Invalid static publication module' : 'assets/private/media.jpg');
    expect(result.status).toBe(2);
  }
  expect(readFileSync(join(target, 'ops/ro-stack/dashboard/index.html'), 'utf8')).toContain('fixture');
}, 60000);

for (const mode of ['dashboard-only', 'archive-only', 'candidate-target', 'removed-target', 'directory-target', 'dashboard-removed']) it.runIf(process.platform === 'win32')(`deployment mapped publication/${mode}: checks the actual serveFile target`, () => {
  const root = temp();
  const target = join(root, 'target'), candidate = join(root, 'candidate'), runs = join(root, 'runs');
  put(target, 'ops/ro-stack/dashboard.mjs', 'import "./dashboard/backend.mjs";');
  put(target, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>fixture</title>');
  put(candidate, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>candidate</title>');
  put(candidate, 'ops/ro-stack/dashboard-static-files.mjs', 'const browserFiles = ["index.html", "rainbow-item-search.js"];\n');
  // dashboard.mjs serves this URL from the frozen archive, not the same-named dashboard copy.
  const mapped = 'archive/G8L-236-production-payload/ops/ro-stack/dashboard/rainbow-item-search.js';
  const duplicate = 'ops/ro-stack/dashboard/rainbow-item-search.js';
  if (mode === 'dashboard-only' || mode === 'dashboard-removed') put(target, duplicate, '/* duplicate */');
  if (mode !== 'dashboard-only' && mode !== 'candidate-target') put(target, mapped, '/* fixture */');
  if (mode === 'candidate-target') put(candidate, mapped, '/* candidate */');
  if (mode === 'directory-target') mkdirSync(join(candidate, mapped), {recursive: true});
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve('ops/ro-stack/deploy-211/deploy-211.ps1'),
    '-DeployId', 'mapped', '-FixtureRoot', root, '-ProductionRoot', target, '-CandidateDir', candidate, '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40),
    ...(mode === 'removed-target' || mode === 'dashboard-removed' ? ['-RemovePaths', mode === 'removed-target' ? mapped : duplicate] : [])],
  {encoding: 'utf8', timeout: 30000, windowsHide: true});
  const plan = JSON.parse(readFileSync(join(runs, 'mapped/plan.json'), 'utf8'));
  console.log(`MAPPED_PLAN ${mode} exit=${result.status} blockers=${JSON.stringify(plan.blockers)}`);
  if (mode === 'archive-only' || mode === 'dashboard-removed') {expect(plan.blockers, result.stdout + result.stderr).toEqual([]); expect(result.status).toBe(0);}
  else if (mode === 'candidate-target') {
    // Presence sees the candidate bytes; the independent deploy scope gate still forbids archive writes.
    expect(plan.blockers.join('\n')).not.toContain('STATIC_PUBLICATION_MISSING');
    expect(plan.blockers.join('\n')).toContain('OUT_OF_ITEM_SCOPE'); expect(result.status).toBe(2);
  } else {expect(plan.blockers.join('\n')).toContain('STATIC_PUBLICATION_MISSING'); expect(result.status).toBe(2);}
}, 60000);

it('the CLI entered through a junction cannot silently succeed on missing files', () => {
  const root = temp(), scripts = join(root, 'scripts'), alias = join(root, 'alias'), empty = join(root, 'empty');
  mkdirSync(scripts); mkdirSync(empty);
  for (const file of ['check-dashboard-static-presence.mjs', 'generate-dashboard-static-files.mjs']) copyFileSync(join('scripts', file), join(scripts, file));
  mkdirSync(join(root, 'ops/ro-stack/dashboard'), {recursive: true});
  copyFileSync('ops/ro-stack/dashboard/service-media-list.mjs', join(root, 'ops/ro-stack/dashboard/service-media-list.mjs'));
  copyFileSync('ops/ro-stack/production-item-drop-files.mjs', join(root, 'ops/ro-stack/production-item-drop-files.mjs'));
  put(scripts, 'dashboard-static-files.json', JSON.stringify({files: ['missing.html']}));
  // The link points only to disposable fixture scripts, never to the repo, node_modules or real assets.
  symlinkSync(scripts, alias, 'junction'); cleanup.push(() => unlinkSync(alias));
  const result = spawnSync(process.execPath, [join(alias, 'check-dashboard-static-presence.mjs'), '--web-root', empty], {encoding: 'utf8', timeout: 10000, windowsHide: true});
  expect(result.status, result.stderr).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({total: 1, missing: [{file: 'missing.html', isFile: false}]});
}, 15000);
