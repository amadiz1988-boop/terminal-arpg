import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {dashboardManifestArgs,readDashboardEntryParameters,assertDashboardEntryArguments} from '../krm-dashboard-entry.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-entry-contract-'));
const options={manifest:'manifest.json',root:'C:/isolated',owner:'fixture-owner',transactionId:'fixture-tx',v2:true};
const fixture=(name,parameters)=>{
  const file=path.join(root,name+'.ps1');
  fs.writeFileSync(file,'[CmdletBinding()]\nparam('+parameters+')\n'+
    "throw 'DEPLOYMENT_BODY_MUST_NOT_EXECUTE'\n",'utf8');return file;
};
const common='[switch]$Deploy,[switch]$Rollback,[string]$Manifest,[string]$ProductionRoot,[string]$OwnerTaskId';
try {
  await test('actual PowerShell binding rejects the unsupported V2 argument before entering its body',()=>{
    const file=fixture('missing-v2',common);
    const result=spawnSync('powershell.exe',['-NoProfile','-File',file,...dashboardManifestArgs(options)],{
      windowsHide:true,encoding:'utf8',timeout:10000});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/NamedParameterNotFound/);
    assert.doesNotMatch(result.stderr,/DEPLOYMENT_BODY_MUST_NOT_EXECUTE/);
    assert.throws(()=>assertDashboardEntryArguments(file,dashboardManifestArgs(options)),
      /G95_DASHBOARD_ENTRY_PARAMETERS_MISSING:V2Transaction$/);
  });
  await test('inspection admits compatible named parameters without evaluating the body',()=>{
    const file=fixture('compatible',common+',[string]$V2Transaction');
    assert.ok(readDashboardEntryParameters(file).includes('V2Transaction'));
    assert.doesNotThrow(()=>assertDashboardEntryArguments(file,dashboardManifestArgs(options)));
  });
  await test('normal rollback binds receipt and retained legacy transaction entry',()=>{
    const file=fixture('legacy',common+',[string]$G95Transaction,[string]$ReceiptPath');
    const args=dashboardManifestArgs({...options,v2:false,rollback:true,receiptPath:'receipt.json'});
    assert.equal(args[0],'-Rollback');
    assert.deepEqual(args.slice(-2),['-ReceiptPath','receipt.json']);
    assert.doesNotThrow(()=>assertDashboardEntryArguments(file,args));
  });
  await test('resume rollback requires its distinct switch',()=>{
    const file=fixture('resume',common+',[string]$V2Transaction,[string]$ReceiptPath');
    const args=dashboardManifestArgs({...options,rollback:true,rollbackContinuation:true,receiptPath:'receipt.json'});
    assert.throws(()=>assertDashboardEntryArguments(file,args),/PARAMETERS_MISSING:V2RollbackContinuation$/);
  });
  await test('PowerShell parameter matching is case insensitive',()=>{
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
