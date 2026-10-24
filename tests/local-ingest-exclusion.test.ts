import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { LOCAL_INGEST_ROOT, assertDeployablePath, isLocalIngestPath, selectDeployablePaths } from '../ops/ro-stack/local-ingest-policy.mjs';
import { boundedPath, windowsPowerShellEnv } from '../ops/ro-stack/legacy-production-baseline.mjs';
import { webPath, expectedPayload } from '../ops/ro-stack/web-complete-manifest.mjs';
import { webRuntimeSourceClass } from '../ops/ro-stack/web-runtime-source-policy.mjs';
import { safePath } from '../ops/ro-stack/krm-release-data.mjs';
import { copyVerified } from '../ops/ro-stack/krm-release-bundle.mjs';
import { FiniteArchiveSeal } from '../ops/ro-stack/krm-finite-archive.mjs';
import { validateManifest, materializePackage } from '../scripts/materialize-web-runtime-assets.mjs';

const root = process.cwd();
const blocked = LOCAL_INGEST_ROOT + '/ops/ro-stack/dashboard/assets/pets/bulbasaur/preview-sheet.png';
const runtime = 'ops/ro-stack/dashboard/assets/pets/bulbasaur/idle.webp';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
interface LocalAssetRow {
  path: string;
  original_path: string;
  deployment_status: 'runtime-pending' | 'never-deploy';
  followup_task?: string;
  sha256: string;
  size: number;
  storage: 'lfs' | 'git';
  source_sha256?: string;
  ingest_sha256?: string;
  transformations: { references: [string, string][] }[];
}
const manifest = JSON.parse(fs.readFileSync('docs/assets/G8L-158_LOCAL_ASSET_MANIFEST.json', 'utf8')) as { assets: LocalAssetRow[] };
const reject = (fn: () => unknown) => expect(fn).toThrow('LOCAL_INGEST_NEVER_DEPLOY');
describe('local-ingest release exclusion', () => {
  it.each([
    blocked, LOCAL_INGEST_ROOT, 'C:\\repo\\PRIVATE-ASSETS\\LOCAL-INGEST\\x.png',
    'assets/' + blocked, './private-assets/x/../local-ingest/x.png',
  ])('rejects isolated path %s', p => { expect(isLocalIngestPath(p)).toBe(true); reject(() => assertDeployablePath(p)); });
  it('filters isolated rows while retaining runtime and unrelated private packages', () => {
    expect(selectDeployablePaths([runtime, blocked, '.local/private-assets/auction/panel.webp'])).toEqual([runtime, '.local/private-assets/auction/panel.webp']);
  });
  it('rejects isolated Web and KRM paths even when supplied directly', () => {
    reject(() => webPath(blocked)); reject(() => safePath(blocked));
    expect(webRuntimeSourceClass(blocked)).toBeNull();
    expect(webPath(runtime)).toBe(runtime);
    expect(safePath(runtime)).toBe(runtime);
  });
  it('rejects injected asset manifest rows before runtime closure', () => {
    reject(() => expectedPayload(root, 'HEAD', { assets: [{ relative_path: blocked }] }));
    reject(() => validateManifest({ schema_version: 1, asset_count: 1, assets: [{ relative_path: blocked }] }));
  }, 30000);
  it('rejects bounded source roots and relative paths', () => {
    reject(() => boundedPath(root, blocked));
    reject(() => boundedPath(path.join(root, LOCAL_INGEST_ROOT), 'manifest.json'));
    expect(boundedPath(root, runtime)).toBe(path.join(root, runtime));
  });
  it('rejects bundle copies before any write or source read', () => {
    reject(() => copyVerified(path.join(root, blocked), path.join(root, '.local/never-created/asset'), '0'.repeat(64)));
    reject(() => copyVerified(path.join(root, runtime), path.join(root, blocked), '0'.repeat(64)));
    expect(fs.existsSync('.local/never-created')).toBe(false);
  });
  it('rejects finite archive names, sources and output roots', () => {
    const seal = new FiniteArchiveSeal();
    reject(() => seal.bytes(blocked, 'test'));
    reject(() => seal.source('payload.png', path.join(root, blocked), '0'.repeat(64)));
    reject(() => seal.write(path.join(root, LOCAL_INGEST_ROOT), () => {}, () => {}));
    expect(seal.rows.size).toBe(0);
  });
  it('rejects materializer roots before package reads', () => {
    reject(() => materializePackage(path.join(root, LOCAL_INGEST_ROOT), root, {}, '', {}));
    reject(() => materializePackage(root, path.join(root, LOCAL_INGEST_ROOT), {}, '', {}));
  });
  it('rejects both package builders before reading manifests or creating output', () => {
    for (const [script, args] of [
      ['build-web-runtime-private-asset-package.mjs', ['--source-root', LOCAL_INGEST_ROOT, '--client-root', '.', '--package', '.local/never-created/package']],
      ['build-web-runtime-asset-package-v1.2.0.mjs', ['--base-package', LOCAL_INGEST_ROOT, '--package', '.local/never-created/package', '--web-head', '0'.repeat(40)]],
    ] as const) {
      const r = spawnSync(process.execPath, ['scripts/' + script, ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
      expect(r.status).not.toBe(0); expect(r.stderr).toContain('LOCAL_INGEST_NEVER_DEPLOY');
    }
    expect(fs.existsSync('.local/never-created')).toBe(false);
  }, 30000);
  it('rejects Python native inputs and release extraction roots without networking', () => {
    const code = [
      "import sys; sys.path.insert(0, 'scripts')",
      'import importlib.util, types',
    ];
    code.push("def load(name, file):\n spec=importlib.util.spec_from_file_location(name,file); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m");
    code.push("native=load('native','scripts/build-native-candidate.py')");
    code.push("release=load('release','scripts/fetch-web-runtime-private-release.py')");
    code.push("from local_ingest_policy import assert_deployable_path");
    code.push("for fn in [lambda: assert_deployable_path('C:\\\\repo\\\\PRIVATE-ASSETS\\\\LOCAL-INGEST\\\\x'),lambda: native.digest('private-assets/local-ingest/missing'), lambda: release.execute(types.SimpleNamespace(checkout='private-assets/local-ingest'))]:\n try: fn()\n except ValueError as e: assert 'LOCAL_INGEST_NEVER_DEPLOY' in str(e)\n else: raise AssertionError('isolation bypass')");
    expect(execFileSync('python', ['-B', '-c', code.join('\n')], { cwd: root, encoding: 'utf8', windowsHide: true })).toBe('');
  }, 30000);
  it('rejects PowerShell selection and copies without loading deployment code', () => {
    // Extract only pure functions via AST; never dot-source the deploy script.
    const code = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $pwd 'ops/ro-stack/deploy-dashboard-manifest.ps1'),[ref]$null,[ref]$null)
foreach($name in @('Assert-NotLocalIngest','Assert-WithinRoot','Copy-Validated')) {
 $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 Invoke-Expression $fn.Extent.Text
}
$legacy=[Management.Automation.Language.Parser]::ParseFile((Join-Path $pwd 'ops/ro-stack/deploy-dashboard-checkpoint.ps1'),[ref]$null,[ref]$null)
$fn=$legacy.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Normalize-AuthorizedPath'},$true)
Invoke-Expression $fn.Extent.Text
foreach($action in @(
 { Normalize-AuthorizedPath 'PRIVATE-ASSETS\LOCAL-INGEST\source.png' },
 { Assert-WithinRoot $pwd 'private-assets/local-ingest/asset.png' },
 { Copy-Validated 'private-assets/local-ingest/asset.png' '.local/never-created/asset.png' 'bad' },
 { Copy-Validated 'missing' 'private-assets/local-ingest/asset.png' 'bad' }
)) {
 try { & $action; throw 'ISOLATION_BYPASS' } catch { if($_.Exception.Message -notlike 'LOCAL_INGEST_NEVER_DEPLOY:*'){throw} }
}
Write-Output 'LOCAL_INGEST_POWERSHELL_PASS'
`;
    const encoded = Buffer.from(code, 'utf16le').toString('base64');
    expect(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { cwd: root, encoding: 'utf8', windowsHide: true, env: windowsPowerShellEnv() }).trim()).toBe('LOCAL_INGEST_POWERSHELL_PASS');
    expect(fs.existsSync('.local/never-created')).toBe(false);
  }, 30000);
});
describe('G8L-158 asset isolation evidence', () => {
  it('keeps exactly 18 runtime rows and moves exactly 211', () => {
    const pending = manifest.assets.filter(r => r.deployment_status === 'runtime-pending');
    const moved = manifest.assets.filter(r => r.deployment_status === 'never-deploy');
    expect(pending.length).toBe(18); expect(moved.length).toBe(211);
    for (const r of pending) { expect(r.path).toBe(r.original_path); expect(r.followup_task).toBe('G8L-161'); }
    for (const r of moved) { expect(r.path).toBe(LOCAL_INGEST_ROOT + '/' + r.original_path); expect(fs.existsSync(r.original_path)).toBe(false); }
  });
  it('verifies all 229 payload hashes, sizes and exact LFS attributes', () => {
    expect(manifest.assets.length).toBe(229);
    const attrs = execFileSync('git', ['check-attr', '--stdin', '-z', 'filter'], {
      cwd: root, encoding: 'utf8', windowsHide: true,
      input: manifest.assets.map(r => r.path + '\0').join(''),
    }).split('\0');
    expect(attrs.pop()).toBe('');
    expect(attrs.length).toBe(manifest.assets.length * 3);
    for (const [index, r] of manifest.assets.entries()) {
      const bytes = fs.readFileSync(r.path);
      expect(hash(bytes), r.path).toBe(r.sha256); expect(bytes.length, r.path).toBe(r.size);
      expect(attrs[index * 3], r.path).toBe(r.path);
      expect(attrs[index * 3 + 1], r.path).toBe('filter');
      expect(attrs[index * 3 + 2], r.path).toBe(r.storage === 'lfs' ? 'lfs' : 'unspecified');
    }
    expect(manifest.assets.filter(r => r.storage === 'lfs').length).toBe(208);
  }, 30000);
  it('resolves all 18 dashboard references with their original content hashes', () => {
    const evidence = fs.readFileSync('docs/assets/G8L-158_RUNTIME_DEPENDENCIES.md', 'utf8');
    const rows = [...evidence.matchAll(/^\| (ops\/[^|]+) \| ([^|]+) \|/gm)];
    expect(rows.length).toBe(18);
    for (const [, asset, references] of rows) {
      const r = manifest.assets.find(r => r.path === asset)!;
      expect(hash(fs.readFileSync(asset))).toBe(r.source_sha256);
      for (const ref of references.split('; ')) {
        const file = ref.replace(/:\d+$/, '');
        const source = fs.readFileSync(file, 'utf8');
        const url = asset.replace('ops/ro-stack/dashboard/', '/');
        expect(source, ref).toContain(url);
      }
    }
  });
  it('resolves every rewritten pet-manifest link and retains the ingest hashes', () => {
    const changed = manifest.assets.filter(r => r.ingest_sha256);
    expect(changed.length).toBe(3);
    for (const r of changed) {
      const original = execFileSync('git', ['show', '61a202dd90ab015fee1dd43d644637dcf8374165:' + r.original_path], { cwd: root, windowsHide: true });
      expect(r.ingest_sha256).toBe(hash(original));
      const text = fs.readFileSync(r.path, 'utf8');
      for (const [, link] of r.transformations.at(-1)!.references) {
        expect(text).toContain(link);
        expect(fs.existsSync(path.resolve(path.dirname(r.path), link)), link).toBe(true);
      }
    }
  }, 30000);
});
