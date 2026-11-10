// Manual mutation run for the ops_lifecycle item (RUNBOOK.md "ops 項"); 0 survivors besides the listed equivalents.
// A run that is red only because of EBUSY / READY_TIMEOUT (no AssertionError), or only because a launcher case met a reused
// pid (R3), is FLAKE and is run again, never KILLED.
// Every condition, comparison and regex in the code this item added, plus deleting each new call. PS/runtime-scope
// mutants live only in each test's disposable tool copy (DEPLOY_211_OPS_MUTATION); make-web-manifest uses registerHooks.
// Usage: node --max-old-space-size=1024 scripts/mutate-deploy-211-ops-lifecycle.mjs <log dir> [name filter]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const T = 'ops/ro-stack/deploy-211/';
// R2: the (b) entry list is derived from ops-lifecycle-scripts.json (registered scripts minus notEntry).
const NOT_ENTRY = '$_ -notin $OpsLifecycleNotEntry';
const DERIVE = `$OpsLifecycleEntryScripts=@($OpsLifecycleRegistry.scripts|Where-Object{${NOT_ENTRY}}|ForEach-Object{$_ -replace '\\.ps1$',''})`;
const LIST = "$OpsLifecycleEntryScripts=@('ro-stack','restart-map','restart-group','cutover-login-char-boot-tasks','register-boot-tasks','login-launcher','char-launcher')";
const ENTRY = ['ro-stack', 'restart-map', 'restart-group', 'cutover-login-char-boot-tasks', 'register-boot-tasks', 'login-launcher', 'char-launcher', 'map-launcher'];
const O = 'ops-lifecycle.ps1', D = 'deploy-211.ps1', R = 'rollback-211.ps1', S = 'runtime-scope.mjs', W = 'scripts/make-web-manifest.mjs';
const PROBE = '$probe=Get-OpsLifecycleDryRunFindings;$blockers+=$probe.blockers;$uncertain+=$probe.uncertain';
const LOOKAHEAD = "\\.ps1(?=[\"''\\s]|$)'"; // as written in ops-lifecycle.ps1 Get-OpsLifecycleJobs
const CREATED = ' -and $_.CreationDate -ge $p.CreationDate';
// The cases where a launcher with no child must be blocked (not the reused-pid case): the ones a reused pid could turn red.
const LAUNCHER_BLOCKED = /> (a lifecycle job running PROD's ops\/ro-stack\/(login|char)-launcher\.ps1 blocks the dry run|PROD's map-launcher\.ps1 waiting for its server|a PROD caller form is found by the dry run: mixed case, forward slashes, quoted)/;
const UNREADABLE_DETAIL = " path=$($p.ExecutablePath) created=$($p.CreationDate.ToString('o')) parent=$($p.ParentProcessId)";
// equivalent: the reason the public CLI cannot tell it apart (counter-proof: scripts run by the REPORT's M70 section).
const mutations = [
  ...ENTRY.map(name => ({ name: `O-entry-drop-${name}`, file: O, from: NOT_ENTRY, to: `${NOT_ENTRY} -and $_ -ne '${name}.ps1'` })),
  { name: 'O-lock-path', file: O, from: "'.local\\ro-stack\\lifecycle.lock'", to: "'.local\\ro-stack\\lifecycle.lock.mutant'" },
  { name: 'O-worker-share-readwrite', file: O, from: "'OpenOrCreate','ReadWrite','None')}", to: "'OpenOrCreate','ReadWrite','ReadWrite')}" },
  { name: 'O-worker-open-no-create', file: O, from: "[IO.File]::Open((Get-OpsLifecycleLockPath),'OpenOrCreate'", to: "[IO.File]::Open((Get-OpsLifecycleLockPath),'Open'" },
  { name: 'O-probe-creates-lock', file: O, from: "'Open','ReadWrite','None')}", to: "'OpenOrCreate','ReadWrite','None')}" },
  { name: 'O-probe-share-readwrite', file: O, from: "'Open','ReadWrite','None')}", to: "'Open','ReadWrite','ReadWrite')}" },
  { name: 'O-missing-lock-cond-false', file: O, from: 'if($e -is [IO.FileNotFoundException]){return $null}', to: 'if($false){return $null}' },
  { name: 'O-missing-lock-line-deleted', file: O, from: '    if($e -is [IO.FileNotFoundException]){return $null}\n', to: '' },
  { name: 'O-missing-lock-isnot', file: O, from: '-is [IO.FileNotFoundException]', to: '-isnot [IO.FileNotFoundException]' },
  { name: 'O-busy-not-returned', file: O, from: 'return "LIFECYCLE_BUSY($($e.Message.Trim()))"', to: 'return $null' },
  { name: 'O-regex-root-anchor-dropped', file: O, from: "[regex]::Escape($opsRoot+'\\')+", to: '' },
  { name: 'O-regex-case-sensitive', file: O, from: "$pattern='(?i)'+", to: "$pattern=''+" },
  { name: 'O-regex-end-word-boundary', file: O, from: "\\.ps1(?=[\"''\\s]|$)'", to: "\\.ps1\\b'" },
  { name: 'O-name-filter-false', file: O, from: "if($p.Name -notin 'powershell.exe','pwsh.exe'){continue}", to: 'if($false){continue}' },
  { name: 'O-name-filter-in', file: O, from: "-notin 'powershell.exe','pwsh.exe'", to: "-in 'powershell.exe','pwsh.exe'" },
  { name: 'O-slash-normalize-dropped', file: O, from: "($cmd -replace '[\\\\/]+','\\')", to: '($cmd)' },
  { name: 'O-match-guard-false', file: O, from: 'if(-not $m.Success){continue}', to: 'if($false){continue}' },
  { name: 'O-match-guard-inverted', file: O, from: 'if(-not $m.Success){continue}', to: 'if($m.Success){continue}' },
  { name: 'O-parent-ne', file: O, from: '$_.ParentProcessId -eq $p.ProcessId', to: '$_.ParentProcessId -ne $p.ProcessId' },
  { name: 'O-conhost-kept', file: O, from: " -and $_.Name -ne 'conhost.exe'", to: '' },
  { name: 'O-conhost-eq', file: O, from: "$_.Name -ne 'conhost.exe'", to: "$_.Name -eq 'conhost.exe'" },
  { name: 'O-launcher-name-dropped', file: O, from: "$m.Groups[1].Value -like '*-launcher' -and $child", to: '$child' },
  { name: 'O-launcher-child-dropped', file: O, from: "-like '*-launcher' -and $child)", to: "-like '*-launcher')" },
  { name: 'O-launcher-notlike', file: O, from: "-like '*-launcher'", to: "-notlike '*-launcher'" },
  { name: 'O-busy-cond-false', file: O, from: 'if($busy){$findings.blockers+=$busy}', to: 'if($false){$findings.blockers+=$busy}' },
  { name: 'O-call-lockbusy-deleted', file: O, from: '$busy=Get-OpsLifecycleLockBusy;', to: '$busy=$null;' },
  { name: 'O-call-dryrun-jobs-deleted', file: O, from: '  $jobs=Get-OpsLifecycleJobs\n  foreach', to: '  $jobs=[ordered]@{running=@();resident=@()}\n  foreach' },
  { name: 'O-running-loop-deleted', file: O, from: 'foreach($job in $jobs.running){$findings.blockers+="OPS_SCRIPT_RUNNING($job)"}', to: '' },
  { name: 'O-resident-loop-deleted', file: O, from: 'foreach($job in $jobs.resident){$findings.uncertain+="resident launcher keeps the copy it loaded until its next start: $job"}', to: '' },
  { name: 'O-lock-fail-status-deleted', file: O, from: "catch{$result.status='FAILED_NOTHING_CHANGED';throw", to: 'catch{throw' },
  { name: 'O-call-open-lock-deleted', file: O, from: 'try{$script:opsLock=Open-OpsLifecycleLock}', to: 'try{$script:opsLock=$null}' },
  { name: 'O-call-worker-jobs-deleted', file: O, from: '  $jobs=Get-OpsLifecycleJobs\n  $result.stages', to: '  $jobs=[ordered]@{running=@();resident=@()}\n  $result.stages' },
  { name: 'O-worker-running-cond-false', file: O, from: "if($jobs.running.Count){$result.status=", to: 'if($false){$result.status=' },
  { name: 'O-worker-running-status-deleted', file: O, from: "if($jobs.running.Count){$result.status='FAILED_NOTHING_CHANGED';throw", to: 'if($jobs.running.Count){throw' },
  { name: 'O-syntax-cond-false', file: O, from: 'if(@($errors).Count){return', to: 'if($false){return' },
  { name: 'O-bare-lf-guard-deleted', file: O, from: '  if(-not (Test-Path -LiteralPath $path -PathType Leaf)){return $false}\n', to: '' },
  { name: 'O-bare-lf-guard-inverted', file: O, from: 'if(-not (Test-Path -LiteralPath $path -PathType Leaf))', to: 'if((Test-Path -LiteralPath $path -PathType Leaf))' },
  { name: 'O-bare-lf-regex-any-lf', file: O, from: "'(?<!\\r)\\n'", to: "'\\n'" },

  { name: 'D-call-dot-source-deleted', file: D, from: ". (Join-Path $here 'ops-lifecycle.ps1')", to: '$null' },
  { name: 'D-scope-class-dropped', file: D, from: "-in 'runtime_doc','launcher','ops_lifecycle'", to: "-in 'runtime_doc','launcher'" },
  { name: 'D-ext-exemption-dropped', file: D, from: "if($scope -notin 'launcher','ops_lifecycle'){", to: "if($scope -ne 'launcher'){" },
  { name: 'D-put-checks-cond-false', file: D, from: "if($scope -eq 'ops_lifecycle' -and $e.action -eq 'put'){", to: 'if($false){' },
  { name: 'D-put-checks-on-delete', file: D, from: "if($scope -eq 'ops_lifecycle' -and $e.action -eq 'put'){", to: "if($scope -eq 'ops_lifecycle'){" },
  { name: 'D-line-endings-eq', file: D, from: '(Test-BareLineFeed $e.src) -ne (Test-BareLineFeed $target)', to: '(Test-BareLineFeed $e.src) -eq (Test-BareLineFeed $target)' },
  { name: 'D-line-endings-line-deleted', file: D, from: "if((Test-BareLineFeed $e.src) -ne (Test-BareLineFeed $target)){$blockers+=\"OPS_LINE_ENDINGS_DIFFER($rel) - keep PROD's line endings (PROD and new ops scripts are CRLF)\"}", to: '' },
  { name: 'D-syntax-cond-false', file: D, from: 'if($syntax){$blockers+="OPS_SCRIPT_SYNTAX', to: 'if($false){$blockers+="OPS_SCRIPT_SYNTAX' },
  { name: 'D-call-syntax-deleted', file: D, from: '$syntax=Get-OpsScriptSyntaxError $e.src;', to: '$syntax=$null;' },
  { name: 'D-plan-scope-deleted', file: D, from: 'scope=$scope;', to: '' },
  { name: 'D-ops-filter-ne', file: D, from: "$ops=@($files|Where-Object{$_.scope -eq 'ops_lifecycle'})", to: "$ops=@($files|Where-Object{$_.scope -ne 'ops_lifecycle'})" },
  { name: 'D-ops-cond-false', file: D, from: '  if($ops.Count){\r\n', to: '  if($false){\r\n' },
  { name: 'D-ops-cond-true', file: D, from: '  if($ops.Count){\r\n', to: '  if($true){\r\n' },
  { name: 'D-other-filter-eq', file: D, from: "Where-Object{$_.scope -ne 'ops_lifecycle'}", to: "Where-Object{$_.scope -eq 'ops_lifecycle'}" },
  { name: 'D-mixed-cond-false', file: D, from: 'if($other.Count)', to: 'if($false)' },
  { name: 'D-base-cond-false', file: D, from: "if(-not $BaseManifest){$blockers+='OPS_BASE", to: "if($false){$blockers+='OPS_BASE" },
  { name: 'D-base-cond-inverted', file: D, from: "if(-not $BaseManifest){$blockers+='OPS_BASE", to: "if($BaseManifest){$blockers+='OPS_BASE" },
  { name: 'D-dryrun-cond-false', file: D, from: "if($mode -eq 'DRY_RUN'){$probe=", to: 'if($false){$probe=' },
  { name: 'D-dryrun-cond-true', file: D, from: "if($mode -eq 'DRY_RUN'){$probe=", to: 'if($true){$probe=' },
  { name: 'D-call-probe-deleted', file: D, from: `{${PROBE}}`, to: '{}' },
  { name: 'D-uncertain-cond-false', file: D, from: "}elseif($ops.Count){$uncertain+='ops_lifecycle", to: "}elseif($false){$uncertain+='ops_lifecycle" },
  { name: 'D-worker-filter-ne', file: D, from: "$opsFiles=@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'})", to: "$opsFiles=@($plan.files|Where-Object{$_.scope -ne 'ops_lifecycle'})" },
  { name: 'D-worker-cond-false', file: D, from: 'if($opsFiles.Count){Enter-OpsLifecycleSwap', to: 'if($false){Enter-OpsLifecycleSwap' },
  { name: 'D-call-enter-deleted', file: D, from: "Enter-OpsLifecycleSwap $result;L 'lifecycle.lock held'", to: "L 'lifecycle.lock held'" },
  { name: 'D-record-scope-deleted', file: D, from: 'scope=$_.scope;', to: '' },
  { name: 'D-after-swap-parse-deleted', file: D, equivalent: 'swap re-check: target SHA256 = candidate bytes the same worker parsed', from: "foreach($f in $opsFiles){if($f.action -ne 'delete'){$syntax=Get-OpsScriptSyntaxError $f.target;if($syntax){throw \"OPS_SCRIPT_SYNTAX_AFTER_SWAP($($f.rel) $syntax)\"}}}", to: '' },
  { name: 'D-after-swap-parse-on-delete', file: D, from: "if($f.action -ne 'delete'){$syntax=Get-OpsScriptSyntaxError $f.target", to: "if($true){$syntax=Get-OpsScriptSyntaxError $f.target" },
  { name: 'D-after-swap-syntax-cond-false', file: D, equivalent: 'swap re-check: target SHA256 = candidate bytes the same worker parsed', from: 'if($syntax){throw "OPS_SCRIPT_SYNTAX_AFTER_SWAP', to: 'if($false){throw "OPS_SCRIPT_SYNTAX_AFTER_SWAP' },
  { name: 'D-lock-dispose-deleted', file: D, equivalent: 'the worker process ends right after this finally; the OS closes the handle', from: 'if($opsLock){$opsLock.Dispose()}', to: '' },

  { name: 'R-call-dot-source-deleted', file: R, from: ". (Join-Path $here 'ops-lifecycle.ps1')", to: '$null' },
  { name: 'R-plan-scope-deleted', file: R, from: 'scope=$f.scope;', to: '' },
  { name: 'R-dryrun-cond-false', file: R, from: "if(@($files|Where-Object{$_.scope -eq 'ops_lifecycle'}).Count -and $mode -eq 'DRY_RUN')", to: 'if($false)' },
  { name: 'R-dryrun-filter-ne', file: R, from: "@($files|Where-Object{$_.scope -eq 'ops_lifecycle'})", to: "@($files|Where-Object{$_.scope -ne 'ops_lifecycle'})" },
  { name: 'R-dryrun-mode-dropped', file: R, from: " -and $mode -eq 'DRY_RUN'){", to: '){' },
  { name: 'R-call-probe-deleted', file: R, from: `    ${PROBE}`, to: '    $null' },
  { name: 'R-worker-cond-false', file: R, from: "if(@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'}).Count){Enter", to: 'if($false){Enter' },
  { name: 'R-worker-filter-ne', file: R, from: "@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'})", to: "@($plan.files|Where-Object{$_.scope -ne 'ops_lifecycle'})" },
  { name: 'R-call-enter-deleted', file: R, from: "Enter-OpsLifecycleSwap $result;L 'lifecycle.lock held'", to: "L 'lifecycle.lock held'" },
  { name: 'R-lock-dispose-deleted', file: R, equivalent: 'the worker process ends right after this finally; the OS closes the handle', from: 'if($opsLock){$opsLock.Dispose()}', to: '' },

  { name: 'S-class-dropped', file: S, from: "opsLifecycle.has(p) ? 'ops_lifecycle' :", to: '' },
  { name: 'S-prefix-dropped', file: S, from: ".map(p => 'ops/ro-stack/' + p)", to: '.map(p => p)' },
  { name: 'S-call-registry-deleted', file: S, from: "JSON.parse(fs.readFileSync(new URL('./ops-lifecycle-scripts.json', import.meta.url), 'utf8')).scripts", to: '[]' },

  { name: 'W-absent-guard-deleted', file: W, from: '  if (!snapshot.tree.has(registry)) return new Set();\n', to: '' },
  { name: 'W-absent-guard-inverted', file: W, from: 'if (!snapshot.tree.has(registry))', to: 'if (snapshot.tree.has(registry))' },
  { name: 'W-category-dropped', file: W, from: "ops.has(p) ? 'OPS' : ", to: '' },
  { name: 'W-base-snapshot', file: W, from: 'ops = opsScripts(after)', to: 'ops = opsScripts(before)' },
  { name: 'W-call-deleted', file: W, from: 'ops = opsScripts(after)', to: 'ops = new Set()' },
  { name: 'W-prefix-dropped', file: W, from: ".map(p => 'ops/ro-stack/' + p)", to: '.map(p => p)' },

  // R1: the PR #611 reviewer's surviving mutants (g211-pr611-review logs/reviewer-mutants-3776f6b7b), same names and edits.
  { name: 'V01-worker-lock-released-at-once', file: O, from: 'try{$script:opsLock=Open-OpsLifecycleLock}', to: 'try{(Open-OpsLifecycleLock).Dispose()}' },
  { name: 'V02-deploy-lock-dropped-before-swap', file: D, from: "  L 'swap'\r\n", to: "  L 'swap';if($opsLock){$opsLock.Dispose()}\r\n" },
  { name: 'V03-rollback-lock-dropped-after-take', file: R, from: "Enter-OpsLifecycleSwap $result;L 'lifecycle.lock held'", to: "Enter-OpsLifecycleSwap $result;if($opsLock){$opsLock.Dispose()};L 'lifecycle.lock held'" },
  { name: 'V04-delete-only-item-takes-no-lock', file: D, from: "$opsFiles=@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'})", to: "$opsFiles=@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle' -and $_.action -ne 'delete'})" },
  { name: 'V08-lookahead-eol-only', file: O, from: LOOKAHEAD, to: "\\.ps1(?=$)'" },
  { name: 'V09-lookahead-no-space', file: O, from: LOOKAHEAD, to: "\\.ps1(?=[\"'']|$)'" },
  { name: 'V10-lookahead-no-quotes', file: O, from: LOOKAHEAD, to: "\\.ps1(?=\\s|$)'" },
  { name: 'V12-slash-collapse-single', file: O, from: "-replace '[\\\\/]+','\\'", to: "-replace '[\\\\/]','\\'" },
  { name: 'V13-slash-forward-only', file: O, from: "-replace '[\\\\/]+','\\'", to: "-replace '/','\\'" },
  { name: 'V16-mixed-ignores-launcher', file: D, from: "$other=@($files|Where-Object{$_.scope -ne 'ops_lifecycle'}", to: "$other=@($files|Where-Object{$_.scope -notin 'ops_lifecycle','launcher'}" },
  { name: 'V18-ops-checks-need-two-files', file: D, from: '  if($ops.Count){\r\n', to: '  if($ops.Count -gt 1){\r\n' },
  { name: 'V19-base-required-only-multi', file: D, from: "if(-not $BaseManifest){$blockers+='OPS_BASE", to: "if(-not $BaseManifest -and $ops.Count -gt 1){$blockers+='OPS_BASE" },
  { name: 'V20-new-file-syntax-unchecked', file: D, from: 'if($syntax){$blockers+="OPS_SCRIPT_SYNTAX', to: 'if($syntax -and $act -ne \'add\'){$blockers+="OPS_SCRIPT_SYNTAX' },
  { name: 'V21-rollback-probe-only-when-none-already', file: R, from: " -and $mode -eq 'DRY_RUN'){", to: " -and $mode -eq 'DRY_RUN' -and -not $already){" },

  // R1 MINOR-1: ro-stack's own lock is {mode,pid} content (ro-stack.ps1 Enter-LifecycleLock), busy while that pid lives.
  { name: 'N-owner-cond-false', file: O, from: 'if($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)){return', to: 'if($false){return' },
  { name: 'N-owner-line-deleted', file: O, from: '  if($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)){return "LIFECYCLE_BUSY(ro-stack $($owner.mode) pid=$ownerPid)"}\n', to: '' },
  { name: 'N-owner-alive-dropped', file: O, from: 'if($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue))', to: 'if($ownerPid)' },
  { name: 'N-owner-pid-dropped', file: O, from: 'if($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue))', to: 'if((Get-Process -Id $ownerPid -ErrorAction SilentlyContinue))' },
  { name: 'N-owner-bom-kept', file: O, from: '.TrimStart([char]0xFEFF)', to: '' },
  { name: 'N-owner-bad-content-throws', file: O, from: '$ownerPid=[int]$owner.pid}catch{return $null}', to: '$ownerPid=[int]$owner.pid}catch{throw}' },
  { name: 'N-probe-owner-call-deleted', file: O, from: 'try{Get-OpsLifecycleLockOwner $stream}finally', to: 'try{$null}finally' },
  { name: 'N-probe-dispose-deleted', file: O, equivalent: 'the dry-run process ends right after the plan; nothing else in it opens the lock and the OS closes the handle', from: 'finally{$stream.Dispose()}', to: 'finally{}' },
  { name: 'N-worker-owner-call-deleted', file: O, from: '$owner=Get-OpsLifecycleLockOwner $script:opsLock', to: '$owner=$null' },
  { name: 'N-worker-owner-cond-false', file: O, from: "if($owner){$result.status=", to: 'if($false){$result.status=' },
  { name: 'N-worker-owner-status-deleted', file: O, from: "if($owner){$result.status='FAILED_NOTHING_CHANGED';throw $owner}", to: 'if($owner){throw $owner}' },
  // R1 MINOR-2: an ops item refuses -RestartDashboard.
  { name: 'N-restart-cond-false', file: D, from: "if($RestartDashboard){$blockers+='OPS_RESTART", to: "if($false){$blockers+='OPS_RESTART" },
  { name: 'N-restart-cond-inverted', file: D, from: "if($RestartDashboard){$blockers+='OPS_RESTART", to: "if(-not $RestartDashboard){$blockers+='OPS_RESTART" },
  { name: 'N-restart-line-deleted', file: D, from: "    if($RestartDashboard){$blockers+='OPS_RESTART_DASHBOARD_REFUSED - an ops item never restarts the Dashboard; drop -RestartDashboard'}\r\n", to: '' },
  // R1 MINOR-3: a PowerShell whose command line cannot be read is a running job (fail closed).
  // The re-read keeps an exiting PowerShell (empty for a moment, gone on the next read) from blocking; its kill needs such a
  // process during a run (this machine starts and ends one about every 30 s).
  { name: 'N-unreadable-cond-false', file: O, from: 'if(-not $cmd -and @(Get-CimInstance', to: 'if($false -and @(Get-CimInstance' },
  { name: 'N-unreadable-cond-inverted', file: O, from: 'if(-not $cmd -and @(Get-CimInstance', to: 'if($cmd -and @(Get-CimInstance' },
  { name: 'N-unreadable-reread-dropped', file: O, from: ' -and @(Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ProcessId)"|Where-Object{-not $_.CommandLine}).Count', to: '' },
  { name: 'N-unreadable-reread-filter-inverted', file: O, from: 'Where-Object{-not $_.CommandLine}', to: 'Where-Object{$_.CommandLine}' },
  { name: 'N-unreadable-block-deleted', file: O, from: `      $jobs.running+="$($p.Name) pid=$($p.ProcessId) command line unreadable${UNREADABLE_DETAIL}";continue\n`, to: '' },
  { name: 'N-cmd-read-deleted', file: O, from: '$cmd=[string]$p.CommandLine', to: "$cmd=''" },
  // R2 (Grok #337): entry scripts derived from the registry; notEntry (dot-sourced libraries) excluded.
  { name: 'R2-derive-hardcoded', file: O, from: DERIVE, to: LIST },
  { name: 'R2-registry-read-deleted', file: O, from: "$OpsLifecycleRegistry=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ops-lifecycle-scripts.json'))|ConvertFrom-Json", to: '$OpsLifecycleRegistry=$null' },
  { name: 'R2-notentry-read-deleted', file: O, from: '$OpsLifecycleNotEntry=@($OpsLifecycleRegistry.notEntry.PSObject.Properties|ForEach-Object{$_.Name})', to: '$OpsLifecycleNotEntry=@()' },
  { name: 'R2-notentry-filter-deleted', file: O, from: `|Where-Object{${NOT_ENTRY}}`, to: '' },
  { name: 'R2-notentry-filter-inverted', file: O, from: NOT_ENTRY, to: '$_ -in $OpsLifecycleNotEntry' },
  { name: 'R2-ps1-strip-deleted', file: O, from: "|ForEach-Object{$_ -replace '\\.ps1$',''}", to: '' },
  { name: 'R2-ps1-strip-regex-dot-dropped', file: O, from: "'\\.ps1$',''", to: "'ps1$$',''" }, // $$: String.replace pattern for a literal $
  // R3 (REVIEW-r1 MAJOR-1): a child is never older than its parent (pid reuse); MINOR-A: the unreadable blocker names the process.
  { name: 'R3-creation-date-dropped', file: O, from: CREATED, to: '' },
  { name: 'R3-creation-date-lt', file: O, from: CREATED, to: ' -and $_.CreationDate -lt $p.CreationDate' },
  { name: 'R3-unreadable-path-dropped', file: O, from: ' path=$($p.ExecutablePath)', to: '' },
  { name: 'R3-unreadable-created-dropped', file: O, from: " created=$($p.CreationDate.ToString('o'))", to: '' },
  { name: 'R3-unreadable-parent-dropped', file: O, from: ' parent=$($p.ParentProcessId)', to: '' },
];

const logDir = path.resolve(process.argv[2] || 'mutants-ops-lifecycle');
const filter = process.argv[3] && process.argv[3] !== '--validate' ? new RegExp(process.argv[3]) : null;
const TIMEOUT_MS = 900_000, PARALLEL = 2, FLAKE_RERUNS = 3;
fs.mkdirSync(logDir, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-ops-mutants-'));
const hook = path.join(scratch, 'hook.mjs');
fs.writeFileSync(hook, `import { registerHooks } from 'node:module';
import fs from 'node:fs';
const m = JSON.parse(process.env.DEPLOY_211_NODE_MUTATION);
registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!url.endsWith('/scripts/make-web-manifest.mjs')) return result;
  const text = String(result.source);
  if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
  fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED, 'applied\\n');
  return { ...result, source: text.replace(m.from, m.to) };
} });
`);

// A mutant that no longer parses proves nothing: check it before running the tests.
function valid(m) {
  const source = fs.readFileSync(m.file === W ? W : T + m.file, 'utf8');
  if (source.split(m.from).length !== 2) return 'MUTATION_TARGET_NOT_UNIQUE';
  const file = path.join(scratch, `${m.name}${path.extname(m.file)}`);
  fs.writeFileSync(file, source.replace(m.from, m.to));
  const r = m.file.endsWith('.ps1')
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$e=$null;[void][Management.Automation.Language.Parser]::ParseFile('${file}',[ref]$null,[ref]$e);if($e){$e|ForEach-Object{$_.Message};exit 1}`], { encoding: 'utf8', windowsHide: true })
    : spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? null : 'MUTANT_DOES_NOT_PARSE: ' + (r.stdout + r.stderr).trim();
}
function run(m, attempt = 0) {
  return new Promise(resolve => {
    const applied = path.join(scratch, `${m.name}.applied${attempt}`);
    const env = { ...process.env, DEPLOY_211_MUTATION_APPLIED: applied, NODE_OPTIONS: '--max-old-space-size=1024' };
    let args;
    if (m.file === W) {
      env.DEPLOY_211_NODE_MUTATION = JSON.stringify(m);
      env.NODE_OPTIONS += ` --import=${pathToFileURL(hook).href}`;
      args = ['--max-old-space-size=1024', '--test', 'scripts/test-make-web-manifest-ops.mjs'];
    } else {
      env.DEPLOY_211_OPS_MUTATION = JSON.stringify(m);
      args = ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run', 'tests/ops/deploy-211-ops-lifecycle.test.ts', '--bail=1'];
    }
    const started = Date.now();
    const child = spawn(process.execPath, args, { env, windowsHide: true });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    const timer = setTimeout(() => { spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); }, TIMEOUT_MS);
    child.on('close', status => {
      clearTimeout(timer);
      const seconds = Math.round((Date.now() - started) / 1000);
      const loaded = fs.existsSync(applied);
      // A red run with no assertion failure that hit a busy file or a helper that never got ready says nothing about the
      // mutant (reviewer MECHANIZE): FLAKE, run it again.
      const assertions = (output.match(/AssertionError/g) || []).length;
      // R3 (REVIEW-r1 MAJOR-1): a waiting launcher taken for resident because an older orphan names its (reused) pid, in a
      // case that is not the reused-pid one, is the machine's luck: FLAKE too. The reused-pid case runs first and kills
      // every mutant that lets an older process count as a child, by name.
      const failed = output.match(/^ FAIL .*$/gm) || [];
      const reusedPidLuck = /resident launcher[^\n]*-launcher\.ps1 pid=\d+ child=\d/.test(output) && failed.length > 0
        && failed.every(line => LAUNCHER_BLOCKED.test(line));
      const outcome = seconds * 1000 >= TIMEOUT_MS ? 'TIMEOUT'
        : !loaded || /MUTATION_TARGET_NOT_UNIQUE/.test(output) ? 'INVALID'
          : status !== 0 && ((!assertions && /EBUSY|READY_TIMEOUT/.test(output)) || reusedPidLuck) ? 'FLAKE'
            : status !== 0 && /(FAIL|✖|AssertionError)/.test(output) ? 'KILLED' : 'SURVIVED';
      fs.writeFileSync(path.join(logDir, `${m.name}${attempt ? `.attempt${attempt}` : ''}.log`), output);
      resolve({ mutation: m.name, file: m.file, outcome, exit: status, seconds, equivalent: m.equivalent || null });
    });
  });
}

if (process.argv[3] === '--validate') {
  const bad = mutations.map(m => [m.name, valid(m)]).filter(([, error]) => error);
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(JSON.stringify({ total: mutations.length, names_unique: new Set(mutations.map(m => m.name)).size === mutations.length, bad }));
  process.exit(bad.length ? 1 : 0);
}
const selected = mutations.filter(m => !filter || filter.test(m.name));
const results = [];
const queue = [...selected];
async function worker() {
  for (let m = queue.shift(); m; m = queue.shift()) {
    const invalid = valid(m);
    let result = invalid ? { mutation: m.name, file: m.file, outcome: 'INVALID', error: invalid, equivalent: m.equivalent || null } : await run(m);
    const flakes = [];
    while (result.outcome === 'FLAKE' && flakes.length < FLAKE_RERUNS) {
      flakes.push(`${result.exit}/${result.seconds}s`);
      result = await run(m, flakes.length);
    }
    if (flakes.length) result.flake_reruns = flakes;
    results.push(result);
    fs.appendFileSync(path.join(logDir, 'results.jsonl'), JSON.stringify(result) + '\n');
    console.log(JSON.stringify(result));
  }
}
try { await Promise.all(Array.from({ length: PARALLEL }, worker)); }
finally { fs.rmSync(scratch, { recursive: true, force: true }); }
const count = outcome => results.filter(r => r.outcome === outcome).length;
const unexpected = results.filter(r => r.outcome === 'SURVIVED' && !r.equivalent);
const summary = { total: results.length, killed: count('KILLED'), survived: count('SURVIVED'), equivalent_survived: results.filter(r => r.outcome === 'SURVIVED' && r.equivalent).length,
  timeout: count('TIMEOUT'), invalid: count('INVALID'), flake: count('FLAKE'), flake_reruns: results.filter(r => r.flake_reruns).map(r => r.mutation),
  unexpected_survivors: unexpected.map(r => r.mutation) };
fs.writeFileSync(path.join(logDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
process.exitCode = unexpected.length || summary.timeout || summary.invalid || summary.flake ? 1 : 0;
