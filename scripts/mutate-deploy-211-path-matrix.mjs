// PS mutants live only in each test's disposable tool copy; Node mutants use registerHooks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const mutations = [
  { name: 'relative-root-length-plus-one', file: 'paths.ps1', from: 'return $Path.Substring($prefix.Length)', to: 'return $Path.Substring($Root.Length+1)', test: 'disk-root ProductionRoot' },
  { name: 'relative-boundary-separator', file: 'paths.ps1', from: "$prefix=$Root.TrimEnd('\\')+'\\'", to: "$prefix=$Root.TrimEnd('\\')", test: 'shared relative-path contract' },
  { name: 'relative-outside-guard', file: 'paths.ps1', from: 'if($Path.Length -le $prefix.Length -or -not $Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase))', to: 'if($false)', test: 'shared relative-path contract' },
  { name: 'rollback-backup-raw', file: 'rollback-211.ps1', from: 'Normalize-DeployPath $f.backup', to: '$f.backup', test: 'rollback backup junction' },
  { name: 'namespace', file: 'paths.ps1', from: "throw 'PATH_NOT_LOCAL'", to: ';', test: 'accepted action path / extended$' },
  { name: 'unavailable-volume', file: 'paths.ps1', from: "throw 'PATH_VOLUME_UNAVAILABLE'", to: ';', test: 'unavailable volume' },
  { name: 'reparse', file: 'paths.ps1', from: 'throw "LINK_REFUSED: $cursor"', to: ';', test: 'reparse admission' },
  { name: 'candidate-under-production', file: 'deploy-211.ps1', from: "$blockers+='CANDIDATE_MUST_NOT_LIVE_UNDER_PROD'", to: '$null', test: 'candidate containment / absolute$' },
  { name: 'candidate-equality', file: 'deploy-211.ps1', from: 'elseif(Test-DeployPathWithin $prodFull $cand -AllowSame)', to: 'elseif(Test-DeployPathWithin $prodFull $cand)', test: 'candidate equal to production' },
  { name: 'target-containment', file: 'deploy-211.ps1', from: '$ok=Test-DeployPathWithin $prodFull $target', to: '$ok=$true', test: 'item scope / absolute$' },
  { name: 'action-target-recomputed', file: 'deploy-211.ps1', from: '$target=$e.target', to: '$target=Join-Path $ProductionRoot $rel', test: 'item scope / absolute$' },
  { name: 'item-scope', file: 'deploy-211.ps1', from: "if(-not $ok -or $scope -eq 'out_of_scope')", to: 'if($false)', test: 'item scope / absolute$' },
  { name: 'forbidden-component', file: 'deploy-211.ps1', from: '{$blockers+="FORBIDDEN_PATH($rel)";continue}', to: '{}', test: 'forbidden component / absolute$' },
  { name: 'file-type', file: 'deploy-211.ps1', from: "if($e.action -eq 'put' -and [IO.Path]::GetExtension($rel).ToLower() -notin $allowedExt)", to: 'if($false)', test: 'file type / absolute$' },
  { name: 'existing-backup', file: 'deploy-211.ps1', from: 'if(Test-Path -LiteralPath $backupRoot)', to: 'if($false)', test: 'backup exists / absolute$' },
  { name: 'rollback-outside', file: 'rollback-211.ps1', from: 'if(-not (Test-DeployPathWithin $prodFull $target))', to: 'if($false)', test: 'rollback target outside / absolute$' },
  { name: 'backend-source-boundary', file: 'deploy-211.ps1', from: '-not (Test-DeployPathWithin $dash (Normalize-DeployPath $_.FullName))', to: '$true', test: 'backend import boundary / absolute$' },
  { name: 'backend-transitive-raw-relative', file: 'deploy-211.ps1', from: '$r=Get-DeployRelativePath $dash $full', to: '$r=$full.Substring($dash.Length+1)', test: 'backend import boundary / absolute$' },
  { name: 'fixture-scan', file: 'dependencies.mjs', from: '    scan(file);', to: ';', test: 'fixture scan refuses' },
  { name: 'dependency-overlap', file: 'dependencies.mjs', from: "throw Error('DEPENDENCY_PATHS_OVERLAP');", to: ';', test: 'dependency pair overlap / absolute$' },
  { name: 'fixture-isolation', file: 'dependencies.mjs', from: "throw Error('FIXTURE_PATH_OUTSIDE_ROOT');", to: ';', test: 'fixture isolation / absolute$' },
  { name: 'fixture-production', file: 'dependencies.mjs', from: "throw Error('FIXTURE_OVERLAPS_PRODUCTION');", to: ';', test: 'fixture production exclusion / absolute$' },
  { name: 'fixture-pair-overlap', file: 'dependencies.mjs', from: "throw Error('FIXTURE_PATHS_OVERLAP');", to: ';', test: 'fixture pair overlap / absolute$' },
];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-path-mutants-'));
const hook = path.join(scratch, 'hook.mjs'), applied = path.join(scratch, 'applied.txt');
fs.writeFileSync(hook, `import { registerHooks } from 'node:module';
import fs from 'node:fs';
const m = JSON.parse(process.env.DEPLOY_211_NODE_MUTATION);
registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!url.endsWith('/dependencies.mjs')) return result;
  const text = String(result.source);
  if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
  fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED, 'applied\\n');
  return { ...result, source: text.replace(m.from, m.to) };
} });
`);
let survivors = 0;
try {
  for (const m of mutations) {
    fs.rmSync(applied, { force: true });
    const env = { ...process.env, DEPLOY_211_MUTATION_APPLIED: applied };
    if (m.file.endsWith('.ps1')) env.DEPLOY_211_PS_MUTATION = JSON.stringify(m);
    else { env.DEPLOY_211_NODE_MUTATION = JSON.stringify(m); env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --import=${pathToFileURL(hook).href}`; }
    const r = spawnSync(process.execPath, ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run', 'tests/ops/deploy-211-path-matrix.test.ts', '-t', m.test], { encoding: 'utf8', timeout: 90000, windowsHide: true, env, maxBuffer: 4 * 1024 * 1024 });
    const output = (r.stdout || '') + (r.stderr || '');
    const loaded = fs.existsSync(applied), killed = loaded && r.status === 1 && output.includes('AssertionError:') && !/MUTATION_TARGET_NOT_UNIQUE|SyntaxError:/.test(output);
    if (!killed) survivors++;
    console.log(JSON.stringify({ mutation: m.name, killed, loaded, exit: r.status, error: r.error?.message }));
    console.log(output);
  }
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
console.log(JSON.stringify({ total: mutations.length, survivors }));
process.exitCode = survivors ? 1 : 0;
