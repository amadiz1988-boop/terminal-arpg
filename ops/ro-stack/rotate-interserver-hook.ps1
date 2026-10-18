# G8L-211 I-46: restart-group.ps1 -HookScript adapter that runs rotate-interserver.ps1 at the right stages.
# Contract (char-lifecycle.lib.ps1 Invoke-RestartHook): -Stage <stage> -RunId <id> -ReceiptPath <restart-group receipt>
# [-Result <r>]; exit 0 = OK; stdout/stderr are dropped by the caller (this script prints one JSON line of statuses).
#   before_stop       check, then backup (char/map still up): any failure = restart-group stops nothing.
#   while_stopped     rotate. 0 = rotated. 1 = not rotated, the old value is in all four places (char may start).
#                     4 = rotate and a second restore both failed: the places may disagree (escalate, RB-I46).
#   char_gate_failed  the new char did not get ready: restore (when this run may have changed anything), then check.
#                     0 = old value back, restart-group may try char once more; 4 = not restored, map stays stopped.
#   after_ready, finished  check only (after_ready 1 = restart-group reports HOOK_FAILED).
# Exit 4 is restart-group's hold code (PR #285 28f2fdb): on while_stopped it does not start char, on char_gate_failed it
# does not retry; map and char stay stopped, the run's backup stays, receipt next_step STOPPED_HOOK_HOLD_ESCALATE.
# Then escalate: restore by hand from this run's backup (rotate-interserver.ps1 -Action restore), check, then resume.
# Time: each rotate-interserver.ps1 run has its own limits (-StepTimeoutSeconds per DB call, -DeadlineSeconds overall;
# restore only per step) and runs in a kill-on-close job with a hard limit above that, so it never outlives this adapter
# (if restart-group kills the adapter, rotate and its mariadb die with it). Worst case per stage (two runs) is refused
# above 270 s, under restart-group's default -HookTimeoutSeconds 300.
# Settings: <production_root>\ops\ro-stack\stack.config.psd1 (MariaDbPort, DatabaseUser, MainDatabase; optional
# I46StepTimeoutSeconds 1-30, default 10; I46DeadlineSeconds 5-120, default 45). production_root comes from the receipt.
# Backup (holds the old value; owner and ACL Administrators+SYSTEM): <production_root>\deploy-backups\G8L211-i46-rotate\<RunId>.
# Receipts (statuses, exit codes, paths only): <receipt dir>\<RunId>.i46-hook.json, rotate's under <receipt dir>\<RunId>.i46\<stage>\.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('before_stop', 'while_stopped', 'char_gate_failed', 'after_ready', 'finished')][string]$Stage,
  [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$RunId,
  [Parameter(Mandatory = $true)][string]$ReceiptPath,
  [string]$Result = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$utf8 = New-Object Text.UTF8Encoding($false)
$rotateScript = [IO.Path]::Combine($PSScriptRoot, 'rotate-interserver.ps1')
$shell = [IO.Path]::Combine($env:SystemRoot, 'System32\WindowsPowerShell\v1.0\powershell.exe')
$ReceiptPath = [IO.Path]::GetFullPath($ReceiptPath)
$receiptDir = [IO.Path]::GetDirectoryName($ReceiptPath)
$statePath = [IO.Path]::Combine($receiptDir, "$RunId.i46-hook.json")
$exitCode = 1
$state = [ordered]@{ tool = 'rotate-interserver-hook'; run = $RunId; state = 'NEW'; stages = @() }
if ([IO.File]::Exists($statePath)) {
  $saved = [IO.File]::ReadAllText($statePath) | ConvertFrom-Json
  $state.state = [string]$saved.state
  $state.stages = @($saved.stages)
}

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class I46HookJob {
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long a, b; public uint LimitFlags; public UIntPtr c, d; public uint e; public UIntPtr f; public uint g, h; }
  [StructLayout(LayoutKind.Sequential)] struct IOC { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)] struct EXT { public BASIC Basic; public IOC Io; public UIntPtr p, j, pp, jp; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, d, t; public int x, y, xs, ys, xc, yc, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr hp, ht; public int pid, tid; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref EXT i, int l);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr j, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr p, uint code);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string a, StringBuilder c, IntPtr pa, IntPtr ta, bool inh, uint f, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
  // Starts commandLine suspended (no window, no inherited handles) inside a new KILL_ON_JOB_CLOSE job, then waits.
  // Returns the exit code, or -1 when timeoutMs passed (the whole job, child and grandchildren, is terminated).
  // The job handle dies with this process, so a killed caller takes the child tree with it.
  public static long Run(string app, string commandLine, string cwd, int timeoutMs) {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      EXT x = new EXT(); x.Basic.LimitFlags = 0x2000;
      if (!SetInformationJobObject(job, 9, ref x, Marshal.SizeOf(typeof(EXT)))) throw new Win32Exception(Marshal.GetLastWin32Error());
      SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); PI pi;
      if (!CreateProcessW(app, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero, cwd, ref si, out pi))
        throw new Win32Exception(Marshal.GetLastWin32Error());
      try {
        if (!AssignProcessToJobObject(job, pi.hp)) { int e = Marshal.GetLastWin32Error(); TerminateProcess(pi.hp, 1); throw new Win32Exception(e); }
        ResumeThread(pi.ht);
        if (WaitForSingleObject(pi.hp, (uint)timeoutMs) != 0) { TerminateJobObject(job, 1); WaitForSingleObject(pi.hp, 10000); return -1; }
        uint code; if (!GetExitCodeProcess(pi.hp, out code)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return code;
      } finally { CloseHandle(pi.ht); CloseHandle(pi.hp); }
    } finally { CloseHandle(job); }
  }
}
'@

function Save-State { [IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 6), $utf8) }
function Get-ErrorCode($ErrorRecord) {
  $message = [string]$ErrorRecord.Exception.Message
  if ($message -cmatch '^[A-Z_]+$') { return $message }
  return $ErrorRecord.Exception.GetType().Name
}
function Read-Settings {
  $rg = [IO.File]::ReadAllText($ReceiptPath) | ConvertFrom-Json
  if (-not $rg.PSObject.Properties['run'] -or [string]$rg.run -cne $RunId) { throw 'RECEIPT_RUN_MISMATCH' }
  $prod = if ($rg.PSObject.Properties['production_root']) { [string]$rg.production_root } else { '' }
  if (-not $prod -or -not [IO.Path]::IsPathRooted($prod)) { throw 'RECEIPT_PRODUCTION_ROOT_MISSING' }
  $prod = [IO.Path]::GetFullPath($prod).TrimEnd('\')
  $config = Import-PowerShellDataFile -LiteralPath ([IO.Path]::Combine($prod, 'ops\ro-stack\stack.config.psd1'))
  $step = if ($config.ContainsKey('I46StepTimeoutSeconds')) { [int]$config.I46StepTimeoutSeconds } else { 10 }
  $deadline = if ($config.ContainsKey('I46DeadlineSeconds')) { [int]$config.I46DeadlineSeconds } else { 45 }
  if ($step -lt 1 -or $step -gt 30 -or $deadline -lt 5 -or $deadline -gt 120) { throw 'CONFIG_LIMITS_OUT_OF_RANGE' }
  # Hard limit for one rotate-interserver.ps1 run: its deadline + restore (3 DB calls) + process start.
  $limit = $deadline + 3 * ($step + 2) + 20
  if (2 * $limit -gt 270) { throw 'CONFIG_LIMITS_TOO_LONG' }
  $port = [int]$config.MariaDbPort; $user = [string]$config.DatabaseUser; $db = [string]$config.MainDatabase
  if ($port -le 0 -or $user -notmatch '^[A-Za-z0-9_]{1,32}$' -or $db -notmatch '^[A-Za-z0-9_]{1,64}$') { throw 'CONFIG_DB_INVALID' }
  $state.limits = [ordered]@{ step_timeout_s = $step; deadline_s = $deadline; run_limit_s = $limit }
  return @{
    runtime = [IO.Path]::Combine($prod, '.local\ro-stack')
    backup = [IO.Path]::Combine($prod, "deploy-backups\G8L211-i46-rotate\$RunId")
    port = $port; user = $user; db = $db; step = $step; deadline = $deadline; limitMs = $limit * 1000
  }
}
# One rotate-interserver.ps1 run in its own job; no value ever passes through here (only paths and settings).
function Invoke-RotateAction([hashtable]$S, [string]$Action) {
  $dir = [IO.Path]::Combine($receiptDir, "$RunId.i46\$Stage")
  [void][IO.Directory]::CreateDirectory($dir)
  $a = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $rotateScript, '-Action', $Action, '-RuntimeRoot', $S.runtime,
    '-BackupRoot', $S.backup, '-ReceiptDir', $dir, '-DbPort', $S.port, '-DbUser', $S.user, '-Database', $S.db,
    '-StepTimeoutSeconds', $S.step, '-DeadlineSeconds', $S.deadline)
  $line = '"' + $shell + '" ' + (($a | ForEach-Object { $v = [string]$_; if ($v -match '[\s"]' -or -not $v) { '"' + $v + '"' } else { $v } }) -join ' ')
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $code = [I46HookJob]::Run($shell, $line, $PSScriptRoot, $S.limitMs)
  $receipt = @(Get-ChildItem -LiteralPath $dir -File -Filter "G8L211-i46-rotate-$Action-*.json" | Sort-Object Name | Select-Object -Last 1)
  $status = $null
  if ($receipt.Count -eq 1) { try { $status = [string]([IO.File]::ReadAllText($receipt[0].FullName) | ConvertFrom-Json).status } catch { $status = 'RECEIPT_UNREADABLE' } }
  $state.stages = @($state.stages) + @([ordered]@{ stage = $Stage; action = $Action; exit = $(if ($code -lt 0) { 'TIMEOUT' } else { [int]$code });
      status = $status; seconds = [math]::Round($watch.Elapsed.TotalSeconds, 2); receipt = $(if ($receipt.Count -eq 1) { $receipt[0].FullName } else { $null }) })
  Save-State
  return [int]$code
}

try {
  $s = Read-Settings
  switch ($Stage) {
    'before_stop' {
      if ((Invoke-RotateAction $s 'check') -ne 0) { $state.state = 'CHECK_FAILED'; break }
      if ((Invoke-RotateAction $s 'backup') -ne 0) { $state.state = 'BACKUP_FAILED'; break }
      $state.state = 'BACKED_UP'; $exitCode = 0
    }
    'while_stopped' {
      if ($state.state -ne 'BACKED_UP') { $state.note = 'NOT_BACKED_UP'; break }
      $state.state = 'ROTATING'; Save-State
      $code = Invoke-RotateAction $s 'rotate'
      if ($code -eq 0) { $state.state = 'ROTATED'; $exitCode = 0 }
      elseif ($code -eq 2) { $state.state = 'UNCHANGED' }   # refused before anything was written
      elseif ($code -eq 3) { $state.state = 'RESTORED' }
      elseif ((Invoke-RotateAction $s 'restore') -eq 0) { $state.state = 'RESTORED' }
      else { $state.state = 'RESTORE_FAILED'; $exitCode = 4 }
    }
    'char_gate_failed' {
      $exitCode = 4
      if (@('ROTATING', 'ROTATED', 'RESTORE_FAILED') -contains $state.state) {
        if ((Invoke-RotateAction $s 'restore') -ne 0) { $state.state = 'RESTORE_FAILED'; break }
        $state.state = 'RESTORED'
      }
      # The old value is in place (restored, or this run never changed anything): only a clean check lets char retry.
      if ((Invoke-RotateAction $s 'check') -eq 0) { $exitCode = 0 }
    }
    default {
      if ($Stage -eq 'finished') { $state.group_result = $Result }
      if ((Invoke-RotateAction $s 'check') -eq 0) { $exitCode = 0 }
    }
  }
} catch {
  $state.error = Get-ErrorCode $_
  # While stopped or after a failed gate, an unknown outcome is treated as "places may disagree".
  if (@('while_stopped', 'char_gate_failed') -contains $Stage -and @('NEW', 'CHECK_FAILED', 'BACKUP_FAILED', 'UNCHANGED', 'RESTORED') -notcontains $state.state) { $exitCode = 4 } else { $exitCode = 1 }
}
$state.last_stage = $Stage
$state.last_exit = $exitCode
try { Save-State } catch { $exitCode = if ($exitCode -eq 0) { 1 } else { $exitCode } }
[Console]::Out.WriteLine((([ordered]@{ tool = 'rotate-interserver-hook'; run = $RunId; stage = $Stage; state = $state.state; exit = $exitCode }) | ConvertTo-Json -Compress))
exit $exitCode
