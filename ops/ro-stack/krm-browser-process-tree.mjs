import path from 'node:path';
import {execFile} from 'node:child_process';

// PowerShell's redirected stdout follows the console code page (cp936 on zh-CN); Node decodes utf8, so pin both ends.
// Only the browser's own tree leaves PowerShell: rows whose --user-data-dir equals the profile (exact, normalized path),
// rows already captured (by PID; Node re-checks the creation time) and their descendants. Command lines of every other row
// stay in PowerShell, and rows not selected by profile are sent without a command line.
const inventoryScript=`[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
function NormalPath([string]$value) {
  $full=[IO.Path]::GetFullPath($value).Replace('/','\\').ToLowerInvariant()
  if($full.Length -gt 3) { $full=$full.TrimEnd('\\') }
  $full
}
function Inventory([string]$Profile,[string[]]$Captured) {
  $expected=$null
  if($Profile) { $expected='--user-data-dir='+(NormalPath $Profile) }
  $all=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,@{n='Created';e={$_.CreationDate.ToUniversalTime().ToString('o')}},@{n='At';e={$_.CreationDate.ToUniversalTime()}})
  $selected=@{}
  foreach($row in $all) {
    $byProfile=$false
    if($expected -and $row.CommandLine) {
      foreach($m in [regex]::Matches([string]$row.CommandLine,'(?:"[^"]*"|[^\\s"]+)+')) {
        $arg=$m.Value.Replace('"','')
        if($arg.StartsWith('--user-data-dir=',[StringComparison]::Ordinal)) {
          try { if(('--user-data-dir='+(NormalPath $arg.Substring(16))) -ceq $expected) { $byProfile=$true } } catch { }
        }
      }
    }
    if($byProfile) { $selected[[int]$row.ProcessId]=@{Row=$row;Command=$true} }
    elseif($Captured -contains [string]$row.ProcessId) { $selected[[int]$row.ProcessId]=@{Row=$row;Command=$false} }
  }
  do {
    $added=$false
    foreach($row in $all) {
      $parent=$selected[[int]$row.ParentProcessId]
      if(-not $selected.ContainsKey([int]$row.ProcessId) -and $parent -and $row.At -and $parent.Row.At -and $row.At -ge $parent.Row.At) {
        $selected[[int]$row.ProcessId]=@{Row=$row;Command=$false};$added=$true
      }
    }
  } while($added)
  @($selected.Values | ForEach-Object { [pscustomobject]@{ProcessId=$_.Row.ProcessId;ParentProcessId=$_.Row.ParentProcessId;CommandLine=$(if($_.Command){$_.Row.CommandLine}else{$null});Created=$_.Row.Created} })
}
`;
// UTF-16 code units, so no quoting rule of the PowerShell parser applies to the profile path.
const inventoryCall=(profile,captured=[])=>{
  const units=String(profile??'').split('').map(c=>c.charCodeAt(0)).join(',');
  const identities=captured.map(p=>`'${Number(p.ProcessId)}'`).join(',');
  return `ConvertTo-Json -InputObject @(Inventory ([string]::Join('',[char[]]@(${units}))) @(${identities})) -Compress`;
};
const errorDetails=error=>({name:error.name,message:error.message,stack:error.stack,code:error.code,
  errno:error.errno,syscall:error.syscall,signal:error.signal,killed:error.killed});
// One PowerShell query has no partial progress to observe, so its dead-man bound is for a hung WMI call, not for a slow one: measured on a
// CPU-saturated host `powershell -NoProfile exit` alone takes 4-6s (0.2s idle) and the Win32_Process query 4-17s (0.5s idle), so the
// caller's 10s step deadline killed healthy queries (INVENTORY_EXEC_FAILED) and, on a failed launch capture, closed settlement for good.
const POWERSHELL_HANG_BOUND_MS=60000;
function powershell(script,deadline,diagnostics,operation){
  return new Promise((resolve,reject)=>{
    const started=Date.now(),timeout=deadline-started;
    const row={phase:diagnostics?.phase,operation,started_at:started,deadline,callback_at:null,error:null};
    // Diagnostic collection must never change the native callback's resolution or rejection.
    try{diagnostics?.inventory.push(row);}catch{}
    if(timeout<=0){const error=Error('BROWSER_CLEANUP_TIMEOUT:inventory');
      try{row.error=errorDetails(error);}catch{}reject(error);return;}
    execFile('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {windowsHide:true,encoding:'utf8',timeout:Math.max(timeout,POWERSHELL_HANG_BOUND_MS),maxBuffer:4*1024*1024},(error,stdout,stderr)=>{
        try{row.callback_at=Date.now();row.error=error?errorDetails(error):null;row.stderr=stderr??'';}catch{}
        if(error){reject(Error('BROWSER_CLEANUP_INVENTORY_EXEC_FAILED'));return;}
        try{const rows=JSON.parse(stdout.replace(/^﻿/,''));if(!Array.isArray(rows)||rows.length>32768)throw Error('PROCESS_LIMIT');resolve(rows);}
        catch(error){try{row.error=errorDetails(error);}catch{}reject(Error('BROWSER_CLEANUP_INVENTORY_PARSE_FAILED'));}
      });
  });
}
function ownedRows(rows,profile,captured=[]){
  const normalize=value=>path.resolve(value).toLowerCase(),expected='--user-data-dir='+normalize(profile);
  const selected=new Map();
  for(const row of rows){
    if(!Number.isSafeInteger(row.ProcessId)||row.ProcessId<=0||typeof row.Created!=='string')continue;
    const args=String(row.CommandLine??'').match(/(?:"[^"]*"|[^\s"]+)+/g)??[];
    const ownsProfile=args.some(arg=>{const value=arg.replaceAll('"','');return value.startsWith('--user-data-dir=')&&
      '--user-data-dir='+normalize(value.slice(16))===expected;});
    if(ownsProfile||captured.some(p=>p.ProcessId===row.ProcessId&&p.Created===row.Created))selected.set(row.ProcessId,row);
  }
  let added;
  do{added=false;for(const row of rows)if(!selected.has(row.ProcessId)&&selected.has(row.ParentProcessId)&&
    Date.parse(row.Created)>=Date.parse(selected.get(row.ParentProcessId).Created)){
    selected.set(row.ProcessId,row);added=true;
  }}while(added);
  if(selected.size>512)throw Error('BROWSER_CLEANUP_PROCESS_LIMIT');
  return [...selected.values()];
}
export async function captureBrowserTree(profile,deadline,diagnostics){
  return ownedRows(await powershell(inventoryScript+inventoryCall(profile),deadline,diagnostics,'capture'),profile);
}
export async function reapBrowserTree(profile,captured,rootPid,deadline,diagnostics){
  if(!captured.length)return;
  const current=ownedRows(await powershell(inventoryScript+inventoryCall(profile,captured),deadline,diagnostics,'inventory'),profile,captured);
  if(!current.length)return;
  const residual=ownedRows(await killOwnedDescendants(current,rootPid,deadline,diagnostics,profile),profile,current);
  if(residual.some(p=>p.ProcessId!==rootPid))throw Error('BROWSER_CLEANUP_FAILED:descendants');
}
// Hold a process handle, verify its creation time, kill descendants, then wait for their exit; returns a fresh inventory.
// The root belongs to ChildProcess and is waited through its original exit Promise by the caller.
export async function killOwnedDescendants(owned,rootPid,deadline,diagnostics,profile){
  const encoded=Buffer.from(JSON.stringify(owned),'utf8').toString('base64');
  const script=inventoryScript+`
$owned=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')))
$handles=@();$until=[DateTime]::UtcNow.AddMilliseconds(${Math.max(0,deadline-Date.now())})
try {
  foreach($row in $owned) {
    if($row.ProcessId -eq ${Number(rootPid)||0}) { continue }
    try {
      $p=[Diagnostics.Process]::GetProcessById([int]$row.ProcessId)
      $expected=[DateTime]::Parse($row.Created).ToUniversalTime().ToString('yyyyMMddHHmmssffffff')
      # A reused PID is neither killed nor waited for.
      if($p.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') -ne $expected) { $p.Dispose(); continue }
      $handles+=,$p
      if(-not $p.HasExited) { $p.Kill() }
    } catch { }
  }
  foreach($p in $handles) {
    try { [void]$p.WaitForExit([Math]::Max(0,[int]($until-[DateTime]::UtcNow).TotalMilliseconds)) } catch { }
  }
  ${inventoryCall(profile,owned)}
} finally { foreach($p in $handles) { $p.Dispose() } }
`;
  return powershell(script,deadline,diagnostics,'reap');
}
