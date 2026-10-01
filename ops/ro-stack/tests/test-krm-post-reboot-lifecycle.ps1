$ErrorActionPreference='Stop'
# Execute only the production function's ownership-selection expression, extracted
# with the PowerShell parser. No lifecycle launcher, Native or sidecar is started.
$file=Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'LIFECYCLE_PARSE_FAILED'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-BoundedLauncher'},$true)
$selection=$fn.Find({param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -ceq '$independent'},$true)
if(-not $selection){throw 'LIFECYCLE_SELECTION_MISSING'}
$expression=[scriptblock]::Create($selection.Right.Extent.Text)
foreach($case in @(@('start',$true),@('restart',$true),@('stop',$false))){
  $LauncherAction=[string]$case[0]
  if((& $expression) -ne [bool]$case[1]){throw ('LIFECYCLE_SELECTION_FAILED_'+$LauncherAction)}
}
if($fn.Extent.Text -notmatch 'if \(\$independent\) \{\s*\$process = Start-CimDetachedLauncher'){throw 'EXISTING_DETACHED_HELPER_NOT_REUSED'}
Write-Output 'LIFECYCLE_REBOOT_SELECTION_PASS checks=3'
