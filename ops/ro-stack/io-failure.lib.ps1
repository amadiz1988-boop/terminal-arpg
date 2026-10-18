# G8L-211 I-41 helper: classify an IO failure without sibling typed catch clauses.
# Windows PowerShell 5.1 can match `catch [IO.DirectoryNotFoundException]` against a sharing-violation IOException after
# many throws (reproduced: ~270 of 300 iterations); a locked state file would then read as "absent". Callers use one
# plain catch and this classifier, which tests the unwrapped .NET exception with -is. Import performs no IO.
function Get-IoFailureKind {
  param([Parameter(Mandatory=$true)]$ErrorRecord)
  $x=$ErrorRecord.Exception
  while($x -is [Management.Automation.RuntimeException] -and $null -ne $x.InnerException){$x=$x.InnerException}
  $hr=$x.HResult -band 0xffff
  $kind='OTHER'
  if($x -is [IO.FileNotFoundException] -or $x -is [IO.DirectoryNotFoundException]){$kind='NOTFOUND'}
  elseif($x -is [UnauthorizedAccessException]){$kind='DENIED'}
  elseif($x -is [IO.IOException]){$kind=$(if($hr -in @(32,33)){'SHARING'}else{'IO'})}
  return [pscustomobject]@{kind=$kind;hresult=$hr;type=$x.GetType().Name;exception=$x}
}
