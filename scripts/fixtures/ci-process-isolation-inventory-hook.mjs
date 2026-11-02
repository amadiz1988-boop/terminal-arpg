// Put a recycled PPID candidate first, as Windows can do after its old parent exits.
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';

const execFile = cp.execFile;
cp.execFile = function(command, args, options, callback) {
  if (!options?.env?.G211_WAIT_START) return execFile(command, args, options, callback);
  const prefix = `
$script:regressionHandles=@{}
function Get-ContaminatedInventory {
  param([string]$ClassName,[string]$Filter)
  $rows=@(CimCmdlets\\Get-CimInstance $ClassName -Filter $Filter)
  if ($Filter -ne ('ParentProcessId='+$env:G211_WAIT_PID)) { return $rows }
  foreach($row in $rows) {
    $created=$row.CreationDate.ToUniversalTime()
    if ($created -lt [DateTime]::Parse($env:G211_WAIT_START).ToUniversalTime() -or $created -gt [DateTime]::Parse($env:G211_WAIT_EXIT).ToUniversalTime()) { continue }
    $p=[Diagnostics.Process]::GetProcessById([int]$row.ProcessId)
    [void]$p.Handle
    if ($p.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') -eq $created.ToString('yyyyMMddHHmmssffffff')) {
      $script:regressionHandles[[int]$row.ProcessId]=$p
    } else { $p.Dispose() }
  }
  $foreign=[Diagnostics.Process]::GetProcessById(${Number(process.argv[3])})
  try {
    [pscustomobject]@{ProcessId=$foreign.Id;ParentProcessId=[int]$env:G211_WAIT_PID;CreationDate=$foreign.StartTime}
  } finally { $foreign.Dispose() }
  $rows
}
try { & {
`;
  const suffix = `
} } finally {
  # A broken fixture must fail, but must not leave its real child holding a pipe.
  $survived=$false
  foreach($p in $script:regressionHandles.Values) {
    try { if (!$p.HasExited) { $survived=$true; $p.Kill(); [void]$p.WaitForExit(10000) } }
    finally { $p.Dispose() }
  }
  if ($survived) { throw 'fixture inventory abandoned an owned descendant' }
}
`;
  const script = args.at(-1).replaceAll('CimCmdlets\\Get-CimInstance', 'Get-ContaminatedInventory');
  return execFile(command, [...args.slice(0, -1), prefix + script + suffix], options, callback);
};
syncBuiltinESMExports();
