param(
  [ValidateSet('launch','worker','status','remove-completed')][string]$Action='status',
  [Parameter(Mandatory=$true)][string]$Descriptor,
  [Parameter(Mandatory=$true)][string]$DescriptorSha256
)
$ErrorActionPreference='Stop'
$bytes=[IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Descriptor))
$hash=([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes))).Replace('-','')
if($hash -ne $DescriptorSha256.ToUpperInvariant()){throw 'RUNNER_DESCRIPTOR_HASH'}
$d=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
if($d.schema_version -ne 'krm-session-runner-v1' -or $d.run_id -notmatch '^[0-9a-f-]{36}$'){throw 'RUNNER_DESCRIPTOR_SCHEMA'}
$name='GhostIsland-KRM-'+$d.run_id
$scheduler=New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$folder=$scheduler.GetFolder('\')
function Get-ExactTask {
  try { return $folder.GetTask($name) } catch {
    if ($_.Exception.HResult -eq -2147024894) { return $null }
    throw
  }
}
function Quote-Argument([string]$s){
  if($s.Contains('"') -or $s.Contains("`r") -or $s.Contains("`n")){throw 'RUNNER_ARGUMENT_UNSAFE'}
  return '"'+$s+'"'
}
if($Action -eq 'launch'){
  $existing=Get-ExactTask
  if($existing){throw 'RUNNER_TASK_ALREADY_EXISTS'}
  $current=[Security.Principal.WindowsIdentity]::GetCurrent()
  if($d.windows_sid -ne $current.User.Value){throw 'RUNNER_PRINCIPAL_CHANGED'}
  $task=$scheduler.NewTask(0)
  $task.RegistrationInfo.Description='Bounded canonical KRM executor; immutable descriptor '+$hash
  $task.Principal.UserId=$current.Name
  $task.Principal.LogonType=3 # TASK_LOGON_INTERACTIVE_TOKEN, no saved password/SYSTEM
  $task.Principal.RunLevel=0
  $task.Settings.Hidden=$true
  $task.Settings.MultipleInstances=2 # TASK_INSTANCES_IGNORE_NEW
  $task.Settings.ExecutionTimeLimit='PT'+([int]$d.timeout_seconds+30)+'S'
  $task.Settings.DisallowStartIfOnBatteries=$false
  $task.Settings.StopIfGoingOnBatteries=$false
  $task.Settings.AllowDemandStart=$true
  $task.Settings.Enabled=$true
  $exec=$task.Actions.Create(0)
  $exec.Path=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $exec.WorkingDirectory=$d.source_root
  $exec.Arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File '+(Quote-Argument $PSCommandPath)+' -Action worker -Descriptor '+(Quote-Argument $Descriptor)+' -DescriptorSha256 '+$hash
  $registered=$folder.RegisterTaskDefinition($name,$task,2,$current.Name,$null,3,$null)
  $running=$registered.Run($null)
  [pscustomobject]@{result='SCHEDULED';run_id=$d.run_id;task_name=$name;hidden=$true;principal=$current.User.Value;instance_guid=$running.InstanceGuid} | ConvertTo-Json -Compress
}elseif($Action -eq 'worker'){
  $worker=$null;$receiptValid=$false;$workerExit=1
  try{
  if((Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash -ne $d.runner_script_sha256){throw 'RUNNER_SCRIPT_CHANGED'}
  if((Get-FileHash -LiteralPath $d.node_path -Algorithm SHA256).Hash -ne $d.node_sha256){throw 'RUNNER_NODE_CHANGED'}
  if([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -ne $d.windows_sid){throw 'RUNNER_PRINCIPAL_CHANGED'}
  if([IO.Path]::GetFullPath($d.node_path) -ne [IO.Path]::GetFullPath((Get-Command node.exe -ErrorAction Stop).Source)){throw 'RUNNER_NODE_PATH_NOT_REGISTERED'}
  if([IO.Path]::GetFullPath($d.executor_path) -ne [IO.Path]::GetFullPath((Join-Path $d.source_root 'ops/ro-stack/krm-release-executor.mjs'))){throw 'RUNNER_EXECUTOR_PATH'}
  $dep=$d.runtime_dependency
  if($dep.module_name -ne 'acorn' -or -not [IO.Path]::IsPathRooted($dep.node_path) -or $dep.node_path -match '[;\r\n]'){throw 'RUNNER_DEPENDENCY_PATH'}
  $packageRoot=[IO.Path]::GetFullPath((Join-Path $dep.node_path 'acorn'))
  if([IO.Path]::GetFullPath($dep.package_path) -ne (Join-Path $packageRoot 'package.json') -or -not [IO.Path]::GetFullPath($dep.entry_path).StartsWith($packageRoot+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'RUNNER_DEPENDENCY_PATH'}
  if((Get-FileHash -LiteralPath $dep.package_path -Algorithm SHA256).Hash -ne $dep.package_sha256 -or (Get-FileHash -LiteralPath $dep.entry_path -Algorithm SHA256).Hash -ne $dep.entry_sha256){throw 'RUNNER_DEPENDENCY_CHANGED'}
  $env:NODE_PATH=$dep.node_path
  $arguments=(Quote-Argument $d.executor_path)+' --action accelerator-runner-worker --descriptor '+(Quote-Argument $Descriptor)+' --descriptor-sha256 '+$hash
  $worker=Start-Process -FilePath $d.node_path -ArgumentList $arguments -WorkingDirectory $d.source_root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $d.run_directory 'scheduler-worker.stdout.log') -RedirectStandardError (Join-Path $d.run_directory 'scheduler-worker.stderr.log')
  $worker.WaitForExit()
  $final=Join-Path $d.run_directory 'result.json'
  if(Test-Path -LiteralPath $final){
    $r=Get-Content -LiteralPath $final -Raw | ConvertFrom-Json
    $receiptValid=($r.run_id -eq $d.run_id -and $r.descriptor_sha256 -eq $hash)
  }
  $workerExit=$worker.ExitCode
  if(-not $receiptValid){throw 'RUNNER_FINAL_RECEIPT_ABSENT_OR_CHANGED'}
  }finally{
  # Deleting this completed registration does not own or stop a product service.
  try{
    $folder.DeleteTask($name,0)
    $cleanup=[pscustomobject]@{schema_version='krm-runner-cleanup-v1';run_id=$d.run_id;descriptor_sha256=$hash;result='TASK_REMOVED';final_receipt_valid=$receiptValid;worker_exit_code=$workerExit;at=[DateTime]::UtcNow.ToString('o')}
  }catch{
    $cleanup=[pscustomobject]@{schema_version='krm-runner-cleanup-v1';run_id=$d.run_id;descriptor_sha256=$hash;result='CLEANUP_FAILED';hresult=$_.Exception.HResult;at=[DateTime]::UtcNow.ToString('o')}
  }
  $cleanup | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $d.run_directory 'cleanup.json') -Encoding UTF8 -NoNewline
  }
  exit $workerExit
}elseif($Action -eq 'status'){
  $task=Get-ExactTask
  if($task){[pscustomobject]@{task_present=$true;state=$task.State;last_result=$task.LastTaskResult;task_name=$name}|ConvertTo-Json -Compress}
  else{[pscustomobject]@{task_present=$false;task_name=$name}|ConvertTo-Json -Compress}
}else{
  $final=Join-Path $d.run_directory 'result.json'
  if(-not (Test-Path -LiteralPath $final)){throw 'RUNNER_CLEANUP_FINAL_RECEIPT_REQUIRED'}
  $r=Get-Content -LiteralPath $final -Raw | ConvertFrom-Json
  if($r.run_id -ne $d.run_id -or $r.descriptor_sha256 -ne $hash -or $r.status -notin @('EXITED','INTERRUPTED')){throw 'RUNNER_CLEANUP_IDENTITY'}
  $task=Get-ExactTask
  if($task){if($task.State -eq 4){throw 'RUNNER_CLEANUP_STILL_RUNNING'};$folder.DeleteTask($name,0)}
  [pscustomobject]@{result='COMPLETED_TASK_CLEANUP';run_id=$d.run_id}|ConvertTo-Json -Compress
}
