import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {dashboardManifestArgs,readDashboardEntryParameters,assertDashboardEntryArguments} from '../krm-dashboard-entry.mjs';
import {classifyToolingDiff} from '../krm-tooling-continuation.mjs';
import {HANG_CEILING_MS} from '../../../scripts/lib/hang-ceiling.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-entry-contract-'));
const options={manifest:'manifest.json',root:'C:/isolated',owner:'fixture-owner',transactionId:'fixture-tx',v2:true};
const fixture=(name,parameters)=>{
  const file=path.join(root,name+'.ps1');
  fs.writeFileSync(file,'[CmdletBinding()]\nparam('+parameters+')\n'+
    "throw 'DEPLOYMENT_BODY_MUST_NOT_EXECUTE'\n",'utf8');return file;
};
// readDashboardEntryParameters parses the entry's param block with powershell.exe (Windows PowerShell AST); ubuntu CI has no such binary.
const needsWindowsPowerShell=process.platform!=='win32'&&'requires Windows PowerShell (powershell.exe)';
const common='[switch]$Deploy,[switch]$Rollback,[string]$Manifest,[string]$ProductionRoot,[string]$OwnerTaskId';
try {
  await test('the exact Web-only PowerShell adapter is tooling and look-alikes remain refused',()=>{
    const actual='ops/ro-stack/krm-dashboard-web-only.ps1';
    assert.equal(classifyToolingDiff([actual],{}).tooling_only,true);
    for(const name of [actual+'.bak',actual.replace('web-only','web-other')])
      assert.deepEqual(classifyToolingDiff([name],{}).rejected,[{path:name,reason:'NOT_TOOLING'}]);
  });
  await test('real Web-only PowerShell payload uses the owned run root, tuple receipts and rollback preimages',{skip:process.platform!=='win32'},()=>{
    const script=new URL('./test-krm-web-dashboard.ps1',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
    const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script],{windowsHide:true,encoding:'utf8',timeout:HANG_CEILING_MS});
    assert.equal(r.status,0,r.stderr||r.stdout);assert.equal(JSON.parse(r.stdout.trim()).pass,true);
  });
  await test('the real entry supports every deploy, rollback, continuation, recovery and KRM caller',{skip:needsWindowsPowerShell},()=>{
    const actual=new URL('../deploy-dashboard-manifest.ps1',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
    const all=[dashboardManifestArgs(options),dashboardManifestArgs({...options,v2:false}),
      dashboardManifestArgs({...options,rollback:true,receiptPath:'receipt.json'}),
      dashboardManifestArgs({...options,rollback:true,rollbackContinuation:true,receiptPath:'receipt.json'}),
      dashboardManifestArgs({...options,rollback:true,payloadRecovery:true}),
      ['-V2DashboardRecovery','-V2Transaction','tx','-RecoveryAdmissionSha256','hash','-ProductionRoot','root','-OwnerTaskId','owner'],
      ['-Deploy','-KrmTransaction','tx','-KrmPhase','web','-KrmWebRecovery','-ProductionRoot','root','-OwnerTaskId','owner'],
      ['-G108DashboardRecovery','-KrmTransaction','tx','-RecoveryAdmissionSha256','hash','-ProductionRoot','root','-OwnerTaskId','owner'],
      ['-G108DashboardReconcile','-KrmTransaction','tx','-RecoveryAdmissionSha256','hash','-ProductionRoot','root','-OwnerTaskId','owner'],
      ['-Deploy','-KrmTransaction','tx','-KrmPhase','web','-PayloadBudgetMilliseconds','1740000'],
      ['-TestMode','-V2TestRunRoot','root','-RecoveryTestContextSha256','hash']];
    for(const args of all)assert.doesNotThrow(()=>assertDashboardEntryArguments(actual,args));
  });
  await test('actual PowerShell binding rejects the unsupported V2 argument before entering its body',{skip:needsWindowsPowerShell},()=>{
    const file=fixture('missing-v2',common);
    const result=spawnSync('powershell.exe',['-NoProfile','-File',file,...dashboardManifestArgs(options)],{
      windowsHide:true,encoding:'utf8',timeout:HANG_CEILING_MS});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/NamedParameterNotFound/);
    assert.doesNotMatch(result.stderr,/DEPLOYMENT_BODY_MUST_NOT_EXECUTE/);
    assert.throws(()=>assertDashboardEntryArguments(file,dashboardManifestArgs(options)),
      /G95_DASHBOARD_ENTRY_PARAMETERS_MISSING:V2Transaction$/);
  });
  await test('inspection admits compatible named parameters without evaluating the body',{skip:needsWindowsPowerShell},()=>{
    const file=fixture('compatible',common+',[string]$V2Transaction');
    assert.ok(readDashboardEntryParameters(file).includes('V2Transaction'));
    assert.doesNotThrow(()=>assertDashboardEntryArguments(file,dashboardManifestArgs(options)));
  });
  await test('normal rollback binds receipt and retained legacy transaction entry',{skip:needsWindowsPowerShell},()=>{
    const file=fixture('legacy',common+',[string]$G95Transaction,[string]$ReceiptPath');
    const args=dashboardManifestArgs({...options,v2:false,rollback:true,receiptPath:'receipt.json'});
    assert.equal(args[0],'-Rollback');
    assert.deepEqual(args.slice(-2),['-ReceiptPath','receipt.json']);
    assert.doesNotThrow(()=>assertDashboardEntryArguments(file,args));
  });
  await test('resume rollback requires its distinct switch',{skip:needsWindowsPowerShell},()=>{
    const file=fixture('resume',common+',[string]$V2Transaction,[string]$ReceiptPath');
    const args=dashboardManifestArgs({...options,rollback:true,rollbackContinuation:true,receiptPath:'receipt.json'});
    assert.throws(()=>assertDashboardEntryArguments(file,args),/PARAMETERS_MISSING:V2RollbackContinuation$/);
  });
  await test('payload recovery has a real named entry and does not require a deploy receipt',{skip:needsWindowsPowerShell},()=>{
    const args=dashboardManifestArgs({...options,rollback:true,payloadRecovery:true});
    assert.ok(args.includes('-V2PayloadRecovery'));assert.ok(!args.includes('-ReceiptPath'));
    const actual=new URL('../deploy-dashboard-manifest.ps1',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
    assert.doesNotThrow(()=>assertDashboardEntryArguments(actual,args));
  });
  await test('PowerShell parameter matching is case insensitive',{skip:needsWindowsPowerShell},()=>{
    const file=fixture('lowercase',(common+',[string]$V2Transaction').toLowerCase());
    assert.doesNotThrow(()=>assertDashboardEntryArguments(file,dashboardManifestArgs(options)));
  });
  await test('syntax errors and missing parameter blocks fail closed',()=>{
    const file=fixture('invalid','[string]$broken=');
    assert.throws(()=>readDashboardEntryParameters(file),/INSPECTION_FAILED$/);
    const empty=path.join(root,'empty.ps1');fs.writeFileSync(empty,"throw 'UNSAFE'\n");
    assert.throws(()=>readDashboardEntryParameters(empty),/INSPECTION_FAILED$/);
  });
} finally {
  const actual=fs.realpathSync.native(root),temp=fs.realpathSync.native(os.tmpdir());
  assert.ok(actual.startsWith(temp+path.sep)&&path.basename(actual).startsWith('krm-entry-contract-'));
  fs.rmSync(actual,{recursive:true,force:true});
}
