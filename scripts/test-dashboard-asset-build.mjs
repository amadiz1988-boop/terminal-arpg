import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import * as versions from './gen-dashboard-asset-versions.mjs';

const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
function fixture(run) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'dashboard-asset-build-')));
  const base = join(root, 'base'), candidate = join(root, 'candidate');
  const page = 'ops/ro-stack/dashboard/index.html';
  const put = (tree, name, value) => { const path = join(tree, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, value); };
  const code = name => `ops/ro-stack/dashboard/${name}`;
  put(base, page, '<link rel="stylesheet" href="/styles.css"><script src="/app.js"></script><script type="module" src="/parent.mjs"></script>');
  put(base, code('styles.css'), 'body{}');
  put(base, code('app.js'), 'globalThis.a=1;');
  put(base, code('parent.mjs'), 'export * from "./leaf.mjs?v=legacy";');
  put(base, code('leaf.mjs'), 'export const n=1;');
  mkdirSync(candidate);
  try { run({ root, base, candidate, page, code, put, read: (tree, name) => readFileSync(join(tree, name), 'utf8') }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('build emits versioned HTML/importmap outside source; leaf edits need no source HTML edits', () => fixture(({ base, candidate, page, code, put, read }) => {
  const source = read(base, page);
  versions.checkDashboardAssetSources(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base });
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  const before = read(candidate, page);
  assert.match(before, new RegExp(`/app.js\\?v=${hash('globalThis.a=1;')}`));
  assert.match(before, /type="importmap"/);
  assert.ok(before.includes(`/leaf.mjs?v=${hash('export const n=1;')}`));
  assert.equal(read(base, page), source);
  put(base, code('leaf.mjs'), 'export const n=2;');
  versions.checkDashboardAssetSources(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base });
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  assert.notEqual(read(candidate, page), before);
  assert.equal(read(base, page), source);
  assert.ok(read(candidate, page).includes(`/leaf.mjs?v=${hash('export const n=2;')}`));
  assert.throws(() => versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: base }), /source|overlap/i);
}));

test('source check rejects committed tokens/maps, not changed asset bytes', () => fixture(({ base, page, put }) => {
  const dashboard = join(base, 'ops/ro-stack/dashboard');
  assert.equal(typeof versions.checkDashboardAssetSources, 'function');
  for (const html of ['<script src="/app.js?v=1234567890abcdef"></script>', '<script type="importmap" data-dashboard-asset-versions>{"imports":{}}</script><script src="/app.js"></script>']) {
    put(base, page, html);
    assert.throws(() => versions.checkDashboardAssetSources(dashboard, { repoRoot: base }), /generated|source/i);
  }
}));

test('sparse candidate overlay is checked against served bytes; omission/stale HTML fails; rollback preserves old pair', () => fixture(({ base, candidate, page, code, put, read }) => {
  // Seal an initial release in the fixture base, never in a source checkout.
  versions.syncDashboardAssetVersions(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base, write: true });
  const previous = read(base, page);
  const oldAsset = read(base, code('app.js'));
  put(candidate, code('app.js'), 'globalThis.a=2;');
  assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate), /STALE/);
  versions.buildDashboardAssetVersions({ repoRoot: base, overlayRoot: candidate, outputDir: candidate });
  assert.ok(read(candidate, page).includes(`/app.js?v=${hash('globalThis.a=2;')}`));
  assert.equal(versions.checkDashboardCandidateVersions(base, candidate).changed, false);
  put(candidate, page, previous);
  assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate), /STALE/);
  // Rollback restores captured bytes; it must not generate an old page against new assets.
  put(base, code('app.js'), oldAsset);
  put(base, page, previous);
  assert.equal(versions.syncDashboardAssetVersions(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base }).changed, false);
}));

test('nested classic/CSS and module URLs use their document base, preserving other query/fragment', () => fixture(({ base, candidate, code, put, read }) => {
  put(base, code('sub/view.html'), '<link rel="stylesheet" href="../styles.css?lang=zh#x"><script src="./local.js"></script>');
  put(base, code('sub/local.js'), 'globalThis.local=1;');
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  const html = read(candidate, code('sub/view.html'));
  assert.ok(html.includes(`../styles.css?lang=zh&amp;v=${hash('body{}')}#x`));
  assert.ok(html.includes(`./local.js?v=${hash('globalThis.local=1;')}`));
}));

test('mapped archive bytes, including candidate override, win over same-named dashboard bytes', () => fixture(({ base, candidate, page, code, put, read }) => {
  const archive = 'archive/G8L-236-production-payload/ops/ro-stack/dashboard/rainbow-item-search.js';
  put(base, page, '<script src="/rainbow-item-search.js"></script>');
  put(base, code('rainbow-item-search.js'), 'globalThis.wrong=1;');
  put(base, archive, 'globalThis.frozen=1;');
  put(candidate, archive, 'globalThis.frozen=2;');
  versions.buildDashboardAssetVersions({ repoRoot: base, overlayRoot: candidate, outputDir: candidate });
  assert.ok(read(candidate, page).includes(`v=${hash('globalThis.frozen=2;')}`));
  assert.equal(versions.checkDashboardCandidateVersions(base, candidate).changed, false);
  let responseBytes;
  serveStaticContent('/rainbow-item-search.js', join(base, archive), Buffer.from(read(candidate, archive)),
    { writeHead(status) { assert.equal(status, 200); }, end(value) { responseBytes = value; } },
    { method: 'GET', headers: {} }, { '.js': 'text/javascript' }, {});
  assert.ok(read(candidate, page).includes(`v=${hash(responseBytes)}`), 'token hashes actual response bytes');
}));

test('candidate deletions cannot silently retain a page referencing removed code', () => fixture(({ base, candidate, code }) => {
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate, [code('leaf.mjs')]), /removed by candidate/);
}));

test('removed paths obey host filesystem case rules before dependency checks', () => fixture(({ base, candidate, code }) => {
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  if (process.platform === 'win32') {
    assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate, [code('LEAF.MJS').toUpperCase()]), /removed by candidate/);
  } else {
    assert.equal(versions.checkDashboardCandidateVersions(base, candidate, [code('LEAF.MJS').toUpperCase()]).changed, false);
  }
}));

test('source guard preserves author query bytes when no version is present', () => fixture(({ base, page, put }) => {
  const source = '<script src="/app.js?lang=zh&mode=light"></script>';
  put(base, page, source);
  assert.equal(versions.dashboardAssetSource(source), source);
  assert.equal(versions.checkDashboardAssetSources(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base }).changed, false);
}));

test('CLI source/build/sealed modes are separate and all checks are read-only', () => fixture(({ base, candidate, page, code, put, read }) => {
  const cli = (...args) => spawnSync(process.execPath, ['--max-old-space-size=256', fileURLToPath(new URL('./gen-dashboard-asset-versions.mjs', import.meta.url)), ...args],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
  const source = read(base, page);
  assert.equal(cli('--repo-root', base, '--check').status, 0);
  assert.equal(cli('--repo-root', base, '--output-dir', candidate).status, 0);
  assert.equal(cli('--repo-root', base, '--check-candidate', candidate).status, 0);
  const saved = read(candidate, page);
  put(candidate, code('leaf.mjs'), 'export const n=2;');
  const stale = cli('--repo-root', base, '--check-candidate', candidate);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /STALE/);
  assert.equal(read(candidate, page), saved);
  assert.equal(read(base, page), source);
  const forbidden = cli('--write');
  assert.equal(forbidden.status, 1);
  assert.match(forbidden.stderr, /source/);
}));

for (const [name, removed, reason] of [
  ['leading slash', '/ops/ro-stack/dashboard/leaf.mjs', /removed by candidate/],
  ['backslashes', String.fromCharCode(92) + ['ops', 'ro-stack', 'dashboard', 'leaf.mjs'].join(String.fromCharCode(92)), /removed by candidate/],
  ['outside repo', '../outside.mjs', /outside repo/i],
]) {
  test(`CLI removed-path rejects referenced or invalid deletion: ${name}`, () => fixture(({ base, candidate, page, read }) => {
    versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
    const before = read(candidate, page);
    const result = spawnSync(process.execPath, ['--max-old-space-size=256', fileURLToPath(new URL('./gen-dashboard-asset-versions.mjs', import.meta.url)),
      '--repo-root', base, '--check-candidate', candidate, '--removed-path', removed],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(read(candidate, page), before);
  }));
}

function plan(base, candidate, removed = []) {
  const deploy = fileURLToPath(new URL('../ops/ro-stack/deploy-211/deploy-211.ps1', import.meta.url));
  const quote = text => `'${text.replaceAll("'", "''")}'`;
  const script = `$ErrorActionPreference='Stop';
      $tokens=$null;$errors=$null;
      $ast=[Management.Automation.Language.Parser]::ParseFile(${quote(deploy)},[ref]$tokens,[ref]$errors);
      if($errors.Count){throw 'POWERSHELL_PARSE_FAILED'};
      $allowed=$ast.Find({param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$allowedExt'},$true);
      . ([scriptblock]::Create($allowed.Extent.Text));
      foreach($name in @('Get-Plan','Sha','Get-Url','Get-DashboardListen')){
        $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);
        . ([scriptblock]::Create($fn.Extent.Text));
      };
      function Get-BackendLoaded{return ,([Collections.Generic.HashSet[string]]::new())};
      function Get-NetTCPConnection{};
      $here=${quote(dirname(deploy))};$ProductionRoot=${quote(base)};$CandidateDir=${quote(candidate)};
      $SourceCommit='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';$BaseManifest=$null;
      $RemovePaths=@(${removed.map(quote).join(',')});$RestartDashboard=$false;
      $backupRoot=Join-Path $ProductionRoot 'fixture-no-backup';$mode='DRY_RUN';
      $DeployId='fixture';$service='fixture-no-service';$taskName='fixture-no-task';
      function Now8{return 'fixture-time'};
      $result=Get-Plan;ConvertTo-Json -Depth 10 -Compress -InputObject $result;`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout.trim());
}

test('real PowerShell Get-Plan blocks unsealed candidates and accepts sealed bytes without runtime probes', () => fixture(({ base, candidate, code, put }) => {
  put(candidate, code('app.js'), 'globalThis.a=2;');
  const unsealed = plan(base, candidate);
  assert.ok(unsealed.blockers.some(value => value.startsWith('ASSET_VERSIONS_NOT_SEALED(')), JSON.stringify(unsealed));
  versions.buildDashboardAssetVersions({ repoRoot: base, overlayRoot: candidate, outputDir: candidate });
  assert.deepEqual(plan(base, candidate).blockers, []);
}));

for (const [name, removed, scopedOut = false] of [
  ['relative', 'ops/ro-stack/dashboard/leaf.mjs'],
  ['leading slash', '/ops/ro-stack/dashboard/leaf.mjs'],
  ['backslashes', String.raw`\ops\ro-stack\dashboard\leaf.mjs`],
  ['leading dot', './ops/ro-stack/dashboard/leaf.mjs'],
  ['internal parent', 'ops/ro-stack/dashboard/../dashboard/leaf.mjs'],
  ['double slash', 'ops//ro-stack//dashboard//leaf.mjs'],
  ['trailing dot', 'ops/ro-stack/dashboard/leaf.mjs.'],
  ['trailing space', 'ops/ro-stack/dashboard/leaf.mjs '],
  ['trailing dot and space', 'ops/ro-stack/dashboard/leaf.mjs. '],
  ['different case', 'OPS/RO-STACK/DASHBOARD/LEAF.MJS'],
  ['leave and reenter base', '../base/ops/ro-stack/dashboard/leaf.mjs'],
  ['outside repo', '../outside.mjs', true],
  ['same-prefix sibling', '../base-sibling/ops/ro-stack/dashboard/leaf.mjs', true],
]) {
  test(`real PowerShell Get-Plan seals or scope-blocks deletion: ${name}`, () => fixture(({ base, candidate, page, code, read }) => {
    versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
    const beforeBase = read(base, page), beforeCandidate = read(candidate, page);
    const result = plan(base, candidate, [removed]);
    const deletes = result.files.filter(row => row.action === 'delete');
    const scopeBlocked = result.blockers.some(value => value.startsWith('OUT_OF_ITEM_SCOPE('));
    const sealBlocked = result.blockers.some(value => value.startsWith('ASSET_VERSIONS_NOT_SEALED(') && value.includes('removed by candidate'));
    console.log('Get-Plan removal proof:', JSON.stringify({ name, removed, blockers: result.blockers, deletes }));
    assert.ok(scopeBlocked || (deletes.length > 0 && sealBlocked), JSON.stringify(result));
    if (scopedOut) {
      assert.equal(scopeBlocked, true);
      assert.deepEqual(deletes, []);
    } else {
      assert.equal(scopeBlocked, false);
      assert.equal(sealBlocked, true);
      assert.equal(deletes.length, 1);
      const expectedRel = (name === 'different case' ? code('leaf.mjs').toUpperCase() : code('leaf.mjs')).replaceAll('/', String.fromCharCode(92));
      assert.equal(deletes[0].rel, expectedRel);
      assert.equal(deletes[0].target, join(base, expectedRel));
      assert.equal(deletes[0].backup, join(base, 'fixture-no-backup', 'prev', expectedRel));
      assert.notEqual(deletes[0].prod_sha256, 'ABSENT');
    }
    assert.equal(read(base, page), beforeBase);
    assert.equal(read(candidate, page), beforeCandidate);
  }));
}

test('failed dependency planning never writes a partial build', () => fixture(({ base, candidate, page, code, put, read }) => {
  put(candidate, page, 'previous sealed output');
  put(base, code('leaf.mjs'), 'import "./missing.mjs";');
  assert.throws(() => versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate }), /ENOENT/);
  assert.equal(read(candidate, page), 'previous sealed output');
}));
