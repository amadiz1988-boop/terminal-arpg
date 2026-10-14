// Read the PowerShell entry contract without evaluating the deployment script.
import {spawnSync} from 'node:child_process';
import {windowsPowerShellEnv} from './legacy-production-baseline.mjs';

export function dashboardManifestArgs({manifest,root,owner,transactionId,v2,rollback=false,
  rollbackContinuation=false,payloadRecovery=false,receiptPath}) {
  const args=[rollback?'-Rollback':'-Deploy','-Manifest',manifest,'-ProductionRoot',root,
    '-OwnerTaskId',owner,v2?'-V2Transaction':'-G95Transaction',transactionId];
  if(rollbackContinuation)args.push('-V2RollbackContinuation');
  if(payloadRecovery)args.push('-V2PayloadRecovery');
  if(rollback&&!payloadRecovery)args.push('-ReceiptPath',receiptPath);
  return args;
}

export function readDashboardEntryParameters(scriptFile) {
  const quoted=String(scriptFile).replaceAll("'","''");
  const command=`$tokens=$null; $parseErrors=$null; `+
    `$ast=[System.Management.Automation.Language.Parser]::ParseFile('${quoted}',[ref]$tokens,[ref]$parseErrors); `+
    `if($parseErrors.Count -or -not $ast.ParamBlock){throw 'DASHBOARD_ENTRY_PARSE_FAILED'}; `+
    `ConvertTo-Json -Compress -InputObject @($ast.ParamBlock.Parameters | ForEach-Object {$_.Name.VariablePath.UserPath})`;
  const result=spawnSync('powershell.exe',['-NoProfile','-Command',command],{
    windowsHide:true,encoding:'utf8',env:windowsPowerShellEnv(),timeout:10000,maxBuffer:65536});
  if(result.error||result.status!==0)throw Error('G95_DASHBOARD_ENTRY_INSPECTION_FAILED');
  let names;
  try{names=JSON.parse(result.stdout.replace(/^\uFEFF/,'').trim());}catch{throw Error('G95_DASHBOARD_ENTRY_INSPECTION_FAILED');}
  if(!Array.isArray(names)||!names.every(n=>typeof n==='string'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(n)))
    throw Error('G95_DASHBOARD_ENTRY_INSPECTION_FAILED');
  return names;
}

export function assertDashboardEntryArguments(scriptFile,args) {
  const names=readDashboardEntryParameters(scriptFile),known=new Set(names.map(n=>n.toLowerCase()));
  const missing=[...new Set(args.filter(a=>typeof a==='string'&&/^-[A-Za-z]/.test(a))
    .map(a=>a.slice(1)).filter(n=>!known.has(n.toLowerCase())))];
  if(missing.length)throw Error('G95_DASHBOARD_ENTRY_PARAMETERS_MISSING:'+missing.join(','));
  return {parameters:names};
}
