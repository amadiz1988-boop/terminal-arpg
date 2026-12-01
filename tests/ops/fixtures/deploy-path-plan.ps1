# Execute the real planner without the top-level runtime/worker launcher.
# No collaborator is mocked; FixtureRoot only suppresses runtime probes as in the CLI.
param([string]$Config)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$c=Get-Content -LiteralPath $Config -Raw|ConvertFrom-Json
$here=$c.tool
. (Join-Path $here 'dependencies.ps1')
$ProductionRoot=Normalize-DeployPath $c.target
$CandidateDir=Normalize-DeployPath $c.candidate
$FixtureRoot=$c.root
$DeployId='matrix'
$RunRoot=Join-Path $c.root 'runs'
$run=Normalize-DeployPath (Join-Path $RunRoot $DeployId)
$backupRoot=Normalize-DeployPath (Join-Path $ProductionRoot "deploy-backups\$DeployId")
$opsRoot=Normalize-DeployPath (Join-Path $ProductionRoot 'ops\ro-stack')
$BaseManifest=$null;$StoragePlan=$null;$RestartDashboard=$false
$SourceCommit='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
$RemovePaths=@($c.remove)
$mode='DRY_RUN'
$allowedExt='.mjs','.js','.css','.html','.json','.gz','.svg','.png','.webp','.jpg','.woff2','.txt','.bin'
$recordPath=Join-Path $run 'record.json'
$file=Join-Path $here ($c.script+'-211.ps1')
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if($errors.Count){throw ($errors -join '; ')}
$names=@('Get-Plan','Get-BackendLoaded','Get-ServiceMediaFiles','Sha','Get-Url','Now8')
foreach($fn in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]},$false)){
  if($fn.Name -in $names){Invoke-Expression $fn.Extent.Text}
}
# Disk-root identity probes are read-only; keep unrelated ops scans/backups in scratch.
if($c.productionRoot){$ProductionRoot=Normalize-DeployPath $c.productionRoot}
Get-Plan|ConvertTo-Json -Depth 12 -Compress
