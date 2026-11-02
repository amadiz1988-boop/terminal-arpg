// Execute only the launcher's real root-admission function, never the service or production config.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {it} from 'vitest';

const record = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')) as {assetTreeSha256: string; fileCount: number; files: unknown[]};
const script = readFileSync(new URL('../../ops/ro-stack/dashboard-service.ps1', import.meta.url), 'utf8');
const config = resolve('ops/ro-stack/stack.config.psd1');
const admitted = '.local/ro-stack/private-assets/auction/' + record.assetTreeSha256;
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";

function probe({mutate = false, badCount = 0} = {}) {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT || resolve('..'), 'draconia-launcher-'));
  try {
    mkdirSync(join(root, admitted), {recursive: true});
    mkdirSync(join(root, 'docs/project-control'), {recursive: true});
    writeFileSync(join(root, 'docs/project-control/world-tree-auction-v1-private-assets.json'), JSON.stringify({...record, record: 'WORLD_TREE_AUCTION_V1_PRIVATE_ASSETS', ...(badCount ? {fileCount: badCount} : {})}));
    const source = join(root, 'function-source.ps1');
    writeFileSync(source, mutate ? script.replaceAll(record.assetTreeSha256, '67f45d8dd6640620b4723bb404eaa2bae132cf0564794070c0d390679c4b1cc1') : script);
    const command = `$ErrorActionPreference='Stop'; $tokens=$null; $errors=$null; $ast=[Management.Automation.Language.Parser]::ParseFile(${quote(source)},[ref]$tokens,[ref]$errors); if($errors.Count){throw 'parse failure'}; $fn=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Resolve-AuctionAssetRoot'},$true); if(-not $fn){throw 'function missing'}; Invoke-Expression $fn.Extent.Text; $config=Import-PowerShellDataFile -LiteralPath ${quote(config)}; $result=Resolve-AuctionAssetRoot $config.AuctionAssetRootRelative ${quote(root)}; @{root=$result; relative=$config.AuctionAssetRootRelative}|ConvertTo-Json -Compress`;
    const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {encoding: 'utf8', windowsHide: true, timeout: 60000});
    assert.ifError(result.error);
    return {status: result.status, stdout: result.stdout, stderr: result.stderr, root};
  } finally { rmSync(root, {recursive: true, force: true}); }
}

it('the repo config and real PowerShell launcher admit the new 268-file private tree', () => {
  const result = probe();
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout) as {root: string; relative: string};
  assert.equal(parsed.relative, admitted);
  assert.equal(parsed.root.toLowerCase(), join(result.root, admitted).toLowerCase());
}, 90000);

it('kills the old launcher-tree pin and rejects the old inventory count', () => {
  const oldPin = probe({mutate: true});
  assert.notEqual(oldPin.status, 0);
  assert.match(oldPin.stderr, /Auction private root is not admitted/);
  for (const badCount of [22, 31, 40, 42, 54, 56, 207]) {
    const wrongCount = probe({badCount});
    assert.notEqual(wrongCount.status, 0);
    assert.match(wrongCount.stderr, /Auction private record identity failed/);
  }
}, 180000);
