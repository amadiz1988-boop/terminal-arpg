import path from 'node:path';
import {execFile} from 'node:child_process';

const inventoryScript=`$ErrorActionPreference='Stop'
function Inventory {
  @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,@{n='Created';e={$_.CreationDate.ToUniversalTime().ToString('o')}})
}
`;
const errorDetails=error=>({name:error.name,message:error.message,stack:error.stack,code:error.code,
  errno:error.errno,syscall:error.syscall,signal:error.signal,killed:error.killed});
function powershell(script,deadline,diagnostics,operation){
  return new Promise((resolve,reject)=>{
    const started=Date.now(),timeout=deadline-started;
    const row={phase:diagnostics?.phase,operation,started_at:started,deadline,callback_at:null,error:null};
    // Diagnostic collection must never change the native callback's resolution or rejection.
    try{diagnostics?.inventory.push(row);}catch{}
    if(timeout<=0){const error=Error('BROWSER_CLEANUP_TIMEOUT:inventory');
      try{row.error=errorDetails(error);}catch{}reject(error);return;}
    execFile('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      {windowsHide:true,encoding:'utf8',timeout,maxBuffer:4*1024*1024},(error,stdout,stderr)=>{
        try{row.callback_at=Date.now();row.error=error?errorDetails(error):null;row.stderr=stderr??'';}catch{}
        if(error){reject(Error('BROWSER_CLEANUP_INVENTORY_FAILED'));return;}
        try{const rows=JSON.parse(stdout.replace(/^﻿/,''));if(!Array.isArray(rows)||rows.length>32768)throw Error('PROCESS_LIMIT');resolve(rows);}
        catch(error){try{row.error=errorDetails(error);}catch{}reject(Error('BROWSER_CLEANUP_INVENTORY_FAILED'));}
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
  return ownedRows(await powershell(inventoryScript+'ConvertTo-Json -InputObject @(Inventory) -Compress',deadline,diagnostics,'capture'),profile);
}
export async function reapBrowserTree(profile,captured,rootPid,deadline,diagnostics){
  if(!captured.length)return;
  const current=ownedRows(await powershell(inventoryScript+'ConvertTo-Json -InputObject @(Inventory) -Compress',deadline,diagnostics,'inventory'),profile,captured);
  if(!current.length)return;
  const residual=ownedRows(await killOwnedDescendants(current,rootPid,deadline,diagnostics),profile,current);
  if(residual.some(p=>p.ProcessId!==rootPid))throw Error('BROWSER_CLEANUP_FAILED:descendants');
}
// Hold a process handle, verify its creation time, kill descendants, then wait for their exit; returns a fresh inventory.
// The root belongs to ChildProcess and is waited through its original exit Promise by the caller.
export async function killOwnedDescendants(owned,rootPid,deadline,diagnostics){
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
  ConvertTo-Json -InputObject @(Inventory) -Compress
} finally { foreach($p in $handles) { $p.Dispose() } }
`;
  return powershell(script,deadline,diagnostics,'reap');
}
