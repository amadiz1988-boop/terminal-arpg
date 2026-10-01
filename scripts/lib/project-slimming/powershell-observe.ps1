param([Parameter(Mandatory=$true)][string]$Snapshot,[Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $Output){throw 'OUTPUT_ALREADY_EXISTS'}
$plan=Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json
$root=[IO.Path]::GetFullPath($plan.source_root)
$records=@(foreach($row in $plan.rows){
  if($row.path -notmatch '\.ps1$'){continue}
  $file=[IO.Path]::GetFullPath((Join-Path (Join-Path $root $row.repo) $row.path))
  if(!$file.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'PATH_ESCAPE'}
  $hasher=[Security.Cryptography.SHA256]::Create()
  try { $digest=[BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($file))).Replace('-','').ToLowerInvariant() } finally { $hasher.Dispose() }
  if($digest -ne $row.sha256){throw 'SNAPSHOT_HASH_CHANGED'}
  $tokens=$null;$parseErrors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$parseErrors)
  $values=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.StringConstantExpressionAst]},$true) | ForEach-Object {
    if($_.Value.Length -lt 2048 -and $_.Value -notmatch '[\r\n]' -and $_.Value -match '\.(json|mjs|js|ps1|py|yml|yaml|sql|conf|txt|png|mp4|html|css)$'){
      @{value=$_.Value;line=$_.Extent.StartLineNumber;kind='POWERSHELL_STATIC_PATH'}
    }
  })
  $commands=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst]},$true) | ForEach-Object { @{name=$_.GetCommandName();line=$_.Extent.StartLineNumber} })
  @{id=$row.id;references=$values;commands=$commands;parse_errors=@($parseErrors).Count;dynamic_closed=$false;engine='System.Management.Automation.Language.Parser'}
})
@{schema='ghost-island.slimming-powershell-observations.v1';records=$records;execution_performed=$false} | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath $Output -Encoding utf8
