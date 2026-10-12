$ErrorActionPreference='Stop'
$runnerNode=(Get-Command node.exe).Source
$runnerModule=([Uri]([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\krm-session-runner.mjs')))).AbsoluteUri
# Execute the real launch/worker blocks with in-memory OS/file substitutes.
# This fixture never registers a task, starts a process or writes a runtime file.
$source=Join-Path $PSScriptRoot '..\krm-session-runner.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'RUNNER_PARSE_FAILED'}
$dispatch=$ast.Find({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Clauses[0].Item1.Extent.Text -eq "$('$')Action -eq 'launch'"},$true)
if(-not $dispatch){throw 'RUNNER_DISPATCH_MISSING'}
$launchText=$dispatch.Clauses[0].Item2.Extent.Text
$workerText=$dispatch.Clauses[1].Item2.Extent.Text
$launch=[scriptblock]::Create($launchText.Substring(1,$launchText.Length-2))
$worker=[scriptblock]::Create(($workerText.Substring(1,$workerText.Length-2) -replace '(?m)^\s*exit \$workerExit\s*$',''))
$quote=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Quote-Argument'},$true)
Invoke-Expression $quote.Extent.Text
$current=[Security.Principal.WindowsIdentity]::GetCurrent()
$hash='A'*64;$name='GhostIsland-KRM-fixture';$Descriptor='C:\fixture-runner\descriptor.json'
$script:checks=0
$originalNodePath=$env:NODE_PATH
function Check($value,$label){if(-not $value){throw $label};$script:checks++}
function Reject($body,$pattern){try{& $body}catch{Check ($_.Exception.Message -match $pattern) ('WRONG_ERROR '+$_.Exception.Message);return};throw ('ACCEPTED '+$pattern)}
function Get-ExactTask {return $script:existing}
function Get-FileHash {param($LiteralPath,$Algorithm) return @{Hash=$(if($LiteralPath -eq $script:badHash -or ($script:badHash -eq 'SCRIPT' -and [string]::IsNullOrEmpty($LiteralPath))){'B'*64}else{'A'*64})}}
function Get-Command {param($Name,$ErrorAction) return @{Source='C:\fixture-runner\node.exe'}}
function Start-Process {param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,[switch]$PassThru,$RedirectStandardOutput,$RedirectStandardError)
  $script:started=@{path=$FilePath;arguments=$ArgumentList;hidden=$WindowStyle;stdout=$RedirectStandardOutput;stderr=$RedirectStandardError}
  $p=[pscustomobject]@{ExitCode=0};$p|Add-Member ScriptMethod WaitForExit {};return $p
}
function Test-Path {param($LiteralPath) return $script:receiptPresent}
function Get-Content {param($LiteralPath,[switch]$Raw) return ($script:result|ConvertTo-Json -Compress)}
function Set-Content {param($LiteralPath,$Encoding,[switch]$NoNewline,[Parameter(ValueFromPipeline=$true)]$Value) process{$script:written[$LiteralPath]=[string]$Value}}
function Reset {
  $script:existing=$null;$script:badHash='NONE';$script:started=$null;$script:written=@{};$script:deleted=@();$script:cleanupFail=$false;$script:receiptPresent=$true
  $script:d=[pscustomobject]@{run_id='fixture';windows_sid=$current.User.Value;source_root='C:\fixture-runner';run_directory='C:\fixture-runner\run';timeout_seconds=60;runner_script_sha256=$hash;node_path='C:\fixture-runner\node.exe';node_sha256=$hash;executor_path='C:\fixture-runner\ops\ro-stack\krm-release-executor.mjs'}
  $d|Add-Member NoteProperty runtime_dependency ([pscustomobject]@{module_name='acorn';node_path='C:\fixture-runner\node_modules';entry_path='C:\fixture-runner\node_modules\acorn\dist\acorn.js';entry_sha256=$hash;package_path='C:\fixture-runner\node_modules\acorn\package.json';package_sha256=$hash})
  $script:result=@{run_id='fixture';descriptor_sha256=$hash}
  $script:exec=[pscustomobject]@{Path='';WorkingDirectory='';Arguments=''}
  $actions=[pscustomobject]@{};$actions|Add-Member ScriptMethod Create {param($kind) if($kind -ne 0){throw 'ACTION_KIND'};return $script:exec}
  $script:task=[pscustomobject]@{RegistrationInfo=[pscustomobject]@{Description=''};Principal=[pscustomobject]@{UserId='';LogonType=0;RunLevel=-1};Settings=[pscustomobject]@{Hidden=$false;MultipleInstances=0;ExecutionTimeLimit='';DisallowStartIfOnBatteries=$true;StopIfGoingOnBatteries=$true;AllowDemandStart=$false;Enabled=$false};Actions=$actions}
  $script:scheduler=[pscustomobject]@{};$script:scheduler|Add-Member ScriptMethod NewTask {param($flags) return $script:task}
  $script:folder=[pscustomobject]@{}
  $script:folder|Add-Member ScriptMethod RegisterTaskDefinition {param($n,$t,$flags,$user,$password,$logon,$sddl)
    $script:registered=@{name=$n;flags=$flags;user=$user;password=$password;logon=$logon}
    $r=[pscustomobject]@{};$r|Add-Member ScriptMethod Run {param($a) return [pscustomobject]@{InstanceGuid='fixture'}};return $r
  }
  $script:folder|Add-Member ScriptMethod DeleteTask {param($n,$flags) if($script:cleanupFail){throw 'fixture cleanup refused'};$script:deleted+=,$n}
}
Reset;& $launch|Out-Null
Check ($task.Settings.Hidden -and $exec.Arguments.Contains('-WindowStyle Hidden')) 'HIDDEN_REQUIRED'
Check ($task.Principal.UserId -eq $current.Name -and $task.Principal.LogonType -eq 3 -and $task.Principal.RunLevel -eq 0) 'CURRENT_ACCOUNT_ONLY'
Check ($registered.flags -eq 2 -and $registered.password -eq $null -and $registered.logon -eq 3) 'CREATE_ONLY_NO_PASSWORD'
Check ($task.Settings.MultipleInstances -eq 2 -and $task.Settings.ExecutionTimeLimit -eq 'PT90S') 'BOUNDED_SINGLE_INSTANCE'
Check ($exec.Arguments.Contains('-Action worker') -and $exec.Arguments.Contains($hash)) 'DESCRIPTOR_BOUND'
Reset;$script:existing=@{State=4};Reject $launch 'RUNNER_TASK_ALREADY_EXISTS'
Reset;$d.windows_sid='other';Reject $launch 'RUNNER_PRINCIPAL_CHANGED'
Reject {Quote-Argument "bad`nargument"} 'RUNNER_ARGUMENT_UNSAFE'
Reject {Quote-Argument 'bad"argument'} 'RUNNER_ARGUMENT_UNSAFE'
Reset;& $worker|Out-Null
Check ($started.hidden -eq 'Hidden' -and $started.arguments.Contains('accelerator-runner-worker')) 'HIDDEN_CANONICAL_WORKER'
Check ($deleted.Count -eq 1 -and $deleted[0] -eq $name) 'OWN_TASK_ONLY_CLEANUP'
$cleanup=$written[(Join-Path $d.run_directory 'cleanup.json')]|ConvertFrom-Json
Check ($cleanup.result -eq 'TASK_REMOVED' -and $cleanup.final_receipt_valid -and $cleanup.worker_exit_code -eq 0) 'FINAL_CLEANUP_RECEIPT'
Reset;$script:badHash='SCRIPT';Reject $worker 'RUNNER_SCRIPT_CHANGED'
Check ($null -eq $started -and $deleted.Count -eq 1) 'FAILED_PREFLIGHT_CLEANUP'
Reset;$script:badHash=$d.node_path;Reject $worker 'RUNNER_NODE_CHANGED'
Reset;$d.node_path='C:\fixture-runner\different.exe';Reject $worker 'RUNNER_NODE_PATH_NOT_REGISTERED'
Reset;$d.executor_path='C:\fixture-runner\foreign.mjs';Reject $worker 'RUNNER_EXECUTOR_PATH'
Reset;$script:badHash=$d.runtime_dependency.entry_path;Reject $worker 'RUNNER_DEPENDENCY_CHANGED'
Check ($null -eq $started) 'DEPENDENCY_HASH_BLOCKS_BEFORE_PROCESS'
Reset;$d.runtime_dependency.entry_path='C:\foreign\acorn.js';Reject $worker 'RUNNER_DEPENDENCY_PATH'
Reset;$d.runtime_dependency.node_path='C:\fixture;foreign';Reject $worker 'RUNNER_DEPENDENCY_PATH'
Reset;$script:receiptPresent=$false;Reject $worker 'RUNNER_FINAL_RECEIPT_ABSENT_OR_CHANGED'
Reset;$script:result.run_id='other';Reject $worker 'RUNNER_FINAL_RECEIPT_ABSENT_OR_CHANGED'
Reset;$script:cleanupFail=$true;& $worker|Out-Null
Check (($written[(Join-Path $d.run_directory 'cleanup.json')]|ConvertFrom-Json).result -eq 'CLEANUP_FAILED') 'CLEANUP_FAILURE_REPORTED'
$env:NODE_PATH=$originalNodePath
Write-Output ('KRM_SESSION_RUNNER_FIXTURE_PASS checks='+$checks+' OS_MUTATION=NO')

# Exercise the actual JS argument/current-binding validators without task registration.
@'
import assert from 'node:assert/strict';
const {validateRunnerTask,validateRunnerResumeBinding}=await import(process.argv[2]);
const pairs={'--action':'v2-resume','--production-root':'C:/fixture','--release':'C:/fixture/release.json','--release-sha256':'A'.repeat(64),'--transaction':'G108','--owner':'G8L-108','--execute':'true','--lease-id':'90a7785d-c967-40e0-963e-249b3ec2a6b9','--fence':'18','--revision':'7'};
const task=p=>({action:'canonical-operation',argv:Object.entries(p).flat()});
validateRunnerTask(task(pairs));let checks=1;
for(const [key,values] of Object.entries({'--lease-id':[undefined,'','bad'],'--fence':[undefined,'-1','0','1.5','9007199254740992','NaN'],'--revision':[undefined,'-1','1.5','Infinity'],'--production-root':[undefined,'relative'],'--release':[undefined],'--release-sha256':['bad'],'--transaction':[undefined],'--owner':[undefined]}))for(const value of values){const p={...pairs};if(value===undefined)delete p[key];else p[key]=value;assert.throws(()=>validateRunnerTask(task(p)));checks++;}
for(const action of ['v2-apply','v2-health','v2-finalize']){assert.throws(()=>validateRunnerTask(task({...pairs,'--action':action})),/RUNNER_FLAG_NOT_AUTHORIZED/);checks++;}
for(const argv of [[...task(pairs).argv,'--fence','18'],[...task(pairs).argv,'--unknown'],[...task(pairs).argv,'--unknown','x'],[...task(pairs).argv,'--proof','bad\nvalue']]){assert.throws(()=>validateRunnerTask({action:'canonical-operation',argv}));checks++;}
const journal={transaction_id:'G108',owner_task_id:'G8L-108',lease_id:pairs['--lease-id'],fencing_generation:18,revision:7},lease={...journal,status:'ACTIVE'};
validateRunnerResumeBinding(task(pairs),journal,lease);checks++;
for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','revision']){assert.throws(()=>validateRunnerResumeBinding(task(pairs),{...journal,[key]:'changed'},lease));checks++;}
for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','status']){assert.throws(()=>validateRunnerResumeBinding(task(pairs),journal,{...lease,[key]:'changed'}));checks++;}
const ordinary={...pairs,'--action':'v2-health'};for(const key of ['--lease-id','--fence','--revision'])delete ordinary[key];validateRunnerTask(task(ordinary));checks++;
console.log('KRM_RUNNER_RESUME_VALIDATION_PASS checks='+checks+' OS_MUTATION=NO');
const fs=await import('node:fs'),path=await import('node:path'),{fileURLToPath}=await import('node:url');
const {runInNewContext}=await import('node:vm'),{createHash}=await import('node:crypto');
const {G108_PINS,G108_REPRESENTATION,G108_CLOSURE,G108_CLOSURE_REPRESENTATION}=await import(new URL('./krm-successor16-recovery.mjs',process.argv[2]));
const {fixedExecutorIdentity,bytesHash,dataHash,same}=await import(new URL('./krm-release-data.mjs',process.argv[2]));
const {G108_HUB_CORRECTION}=await import(new URL('./krm-executor-contract.mjs',process.argv[2]));
const root=path.resolve(path.dirname(fileURLToPath(process.argv[2])),'../..'),r=structuredClone(G108_CLOSURE_REPRESENTATION),p=G108_PINS,identity=fixedExecutorIdentity(root);
// Run the shipping validator with isolated historical byte pins. Current checkout
// edits must not be compared with a different release's immutable raw hashes.
const bytes=r.files.map(f=>{const raw=Buffer.from(f.path+'\r\nfixture\n'),blob=Buffer.from(f.path+'\nfixture\n');
  f.raw_sha256=bytesHash(raw);f.blob_oid=createHash('sha1').update('blob '+blob.length+'\0').update(blob).digest('hex');return {path:f.path,raw,blob};});
const source=fs.readFileSync(fileURLToPath(process.argv[2]),'utf8');
const validator=source.slice(source.indexOf('export function validateRetainedRepresentation('),source.indexOf('export const liveRepresentation='));
assert.match(validator,/^export function validateRetainedRepresentation\(/);
const validateRetainedRepresentation=runInNewContext('('+validator.replace(/^export /,'')+')',{
  Buffer,G108_PINS,G108_CLOSURE,G108_CLOSURE_REPRESENTATION:r,G108_REPRESENTATION,G108_HUB_CORRECTION,
  bytesHash,dataHash,same,check:(v,c)=>{if(!v)throw Error(c);}});
const m={source_sha:'b'.repeat(40),result:'BLOCK',clean_tree:true,
  errors:r.files.map(f=>({path:f.path,error:'MATERIALIZATION_BYTES_CHANGED'})),files:identity.files.map(f=>{
    const pin=r.files.find(x=>x.path===f.path),b=bytes.find(x=>x.path===f.path);
    return {path:f.path,worktree_sha256:pin?pin.raw_sha256:f.sha256,attributes:[],checkout_filtered_equal:!pin,difference_class:pin?'EOL_ONLY':'EXACT',...(pin?{blob_oid:pin.blob_oid,blob_sha256:bytesHash(b.blob),git_blob_eol:'LF',worktree_eol:'MIXED'}:{})};})};
m.fingerprint=dataHash(m.files.map(f=>({path:f.path,sha256:f.worktree_sha256})).sort((x,y)=>x.path.localeCompare(y.path)));
const a={authority_sha:'c'.repeat(40),g108_amendment:{amendment:{schema_version:'krm-g108-closure-amendment-v1',closure:G108_CLOSURE,original:p,retained_representation:r,executor:{git_sha:m.source_sha,fingerprint:m.fingerprint}}}};
const actual=task({...pairs,'--transaction':p.transaction_id}),sealed=r.files.filter(f=>f.provenance==='ORIGINAL_SEALED_EXECUTOR_ROW_MATCH').map(f=>({path:f.path,sha256:f.raw_sha256}));
assert.equal(validateRetainedRepresentation(actual,m,a,sealed,bytes).filtered_result,'BLOCK');let retainedChecks=1;
const caseAuthority=structuredClone(a);caseAuthority.g108_amendment.amendment.schema_version='krm-g108-hash-case-amendment-v1';
assert.throws(()=>validateRetainedRepresentation(actual,m,caseAuthority,sealed,bytes));retainedChecks++;
caseAuthority.g108_amendment.amendment.schema_version='unrecognized';assert.throws(()=>validateRetainedRepresentation(actual,m,caseAuthority,sealed,bytes));retainedChecks++;
for(const edit of [x=>x.m.files.find(f=>f.path===r.files[0].path).blob_oid='e'.repeat(40),x=>x.m.files.find(f=>f.path===r.files[0].path).worktree_sha256='E'.repeat(64),
  x=>x.m.errors.push({path:'seventh',error:'MATERIALIZATION_BYTES_CHANGED'}),x=>x.m.files[0].attributes=['x: filter: custom'],
  x=>x.a.g108_amendment.amendment.retained_representation.files[1].provenance='MISSING',x=>x.a.g108_amendment.amendment.retained_representation.executor_fingerprint='E'.repeat(64),
  x=>x.a.g108_amendment.amendment.retained_representation=null,x=>x.a.g108_amendment.amendment.original.transaction_id='foreign',x=>x.sealed.pop(),x=>x.sealed[0].sha256='E'.repeat(64)]){
  const x=JSON.parse(JSON.stringify({m,a,sealed}));edit(x);assert.throws(()=>validateRetainedRepresentation(actual,x.m,x.a,x.sealed,bytes));retainedChecks++;}
for(const action of ['v2-apply']){assert.throws(()=>validateRetainedRepresentation(task({...pairs,'--action':action,'--transaction':p.transaction_id}),m,a,sealed,bytes));retainedChecks++;}
const finalPairs={...pairs,'--action':'v2-finalize','--transaction':p.transaction_id};for(const key of ['--lease-id','--fence','--revision'])delete finalPairs[key];
validateRunnerTask(task(finalPairs));assert.equal(validateRetainedRepresentation(task(finalPairs),m,a,sealed,bytes).filtered_result,'BLOCK');retainedChecks++;
for(const edit of [x=>x.a.g108_amendment.amendment.retained_representation=G108_REPRESENTATION,x=>delete x.a.g108_amendment.amendment.closure,
 x=>x.m.files.find(f=>f.path==='ops/ro-stack/krm-executor-contract.mjs').checkout_filtered_equal=false]){
 const x=structuredClone({m,a});edit(x);assert.throws(()=>validateRetainedRepresentation(actual,x.m,x.a,sealed,bytes));retainedChecks++;
}
const changed=bytes.map(f=>({...f,raw:Buffer.from(f.raw)}));changed[0].raw[0]^=1;assert.throws(()=>validateRetainedRepresentation(actual,m,a,sealed,changed));retainedChecks++;
assert.match(source,/runnerMaterialization\(task,materialization,liveAuthority,sourceRoot\)/);
assert.match(source,/runnerMaterialization\(d.task,materialization,liveAuthority,d.source_root\)/);retainedChecks+=2;
console.log('KRM_RETAINED_REPRESENTATION_PASS checks='+retainedChecks+' GENERIC_FILTERED_RESULT=BLOCK OS_MUTATION=NO');
'@ | & $runnerNode --input-type=module - $runnerModule
if($LASTEXITCODE -ne 0){throw 'RUNNER_RESUME_VALIDATION_FAILED'}
