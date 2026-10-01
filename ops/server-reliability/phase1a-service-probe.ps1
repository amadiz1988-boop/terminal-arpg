# Runs as the disposable SCM service account before its real executable.
param([string]$Spec)
$ErrorActionPreference='Stop'
$m=Get-Content -LiteralPath $Spec -Raw|ConvertFrom-Json
Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs') -Raw)
$probe=[Phase1TokenProbe]::Current([string[]]$m.reads,[string[]]$m.writes)
$probe|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $m.output -Encoding utf8
# The real binary inherits this service primary token and stdout/stderr.
# Its parent queries the actual child token, without modifying any token DACL.
$start=[Diagnostics.ProcessStartInfo]::new($m.binary,$m.argumentString)
$start.UseShellExecute=$false
$child=[Diagnostics.Process]::Start($start)
try {
 $token=[Phase1TokenProbe]::ProcessIdentity($child.Handle)
 @{pid=$child.Id;token=$token}|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $m.payloadTokenOutput -Encoding utf8
} catch {
 @{pid=$child.Id;error=$_.Exception.Message}|ConvertTo-Json|Set-Content -LiteralPath $m.payloadTokenOutput -Encoding utf8
}
$child.WaitForExit()
exit $child.ExitCode
