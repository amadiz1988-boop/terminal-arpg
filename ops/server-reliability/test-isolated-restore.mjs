import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {ISOLATED_DB_RESTORE,isolatedRestoreSpec,runIsolatedRestore} from './isolated-restore-adapter.mjs';
import {executeSpec} from '../../scripts/lib/unified-test/core.mjs';
const repo=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const base=join(repo,'.local','observability');await mkdir(base,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex');
async function setup() {
  const root=await mkdtemp(join(base,'restore-fixture-')),bytes=Buffer.from('{"tables":3,"rows":7}');
  const backupPath=join(root,'input.json');await writeFile(backupPath,bytes,{flag:'wx'});
  const input={guestId:'TEMP-FIXTURE',root,host:'127.0.0.1',port:13307,backupPath,backupSha256:hash(bytes)};
  const approval={...input,kind:'TEMP_FILE_FIXTURE',authorized:true,receiptId:'TEST-ONLY-NOT-PC-APPROVAL',networkIsolated:true,noProductionMounts:true,maxBytes:65536};
  let calls=0;const target=join(root,'restored.json');
  const transport={kind:'TEMP_FILE_FIXTURE',async restore(b,binding,signal){signal?.throwIfAborted();calls++;await writeFile(target,b,{flag:'wx'});const readback=await readFile(target);return {...binding,inputSha256:hash(readback),verified:JSON.parse(readback).rows===7};},async close(){await unlink(target);return {residual:0,scope:'owned fixture output only; input/evidence retained'};}};
  return {root,input,approval,transport,calls:()=>calls};
}
test('default dry-run produces G8L97 receipt without transport invocation',async()=>{const f=await setup();const r=await runIsolatedRestore({...f,outDir:join(f.root,'dry'),restore:true});assert.equal(r.RESULT,'NOT_RUN');assert.equal(f.calls(),0);});
test('file fixture verify/import/readback/cleanup uses G8L97 receipt and source binding',async()=>{const f=await setup();const r=await runIsolatedRestore({...f,outDir:join(f.root,'execute'),mode:'EXECUTE',restore:true});assert.equal(r.RESULT,'PASS');assert.equal(f.calls(),1);assert.match(r.PRODUCT_SHA,/^[a-f0-9]{64}$/);assert.equal(r.CASES[0].ATTEMPTS[0].VALUES.restore.databaseRestore,'NOT_RUN');});
const rejects={
  noApproval:f=>{f.approval=null;}, wrongGuest:f=>{f.input.guestId='PRODUCTION';}, wrongRoot:f=>{f.input.root=dirnameFake(f.root);}, productionPort:f=>{f.input.port=3307;}, remoteHost:f=>{f.input.host='10.0.0.1';}, noIsolation:f=>{f.approval.networkIsolated=false;},
  pathEscape:f=>{f.input.backupPath=join(f.root,'..','outside.sql');}, hashMismatch:async f=>{await writeFile(f.input.backupPath,'changed');}, unapprovedHash:f=>{f.input.backupSha256='0'.repeat(64);}, oversized:f=>{f.approval.maxBytes=1;}, productionRoot:f=>{f.approval.root=f.input.root=join(f.root,'ghost-island-production');}, guestTransport:f=>{f.approval.kind='ISOLATED_GUEST';}
};
function dirnameFake(p){return p+'-wrong';}
for(const [name,change] of Object.entries(rejects))test('reject before side effects: '+name,async()=>{const f=await setup();await change(f);const r=await runIsolatedRestore({...f,outDir:join(f.root,'deny'),mode:'EXECUTE',restore:true});assert.equal(r.RESULT,'BLOCKED',r.CASES[0].FAILURE_CODE);assert.equal(f.calls(),0);});
test('junction input is rejected',async()=>{const f=await setup();const dir=join(f.root,'actual');await mkdir(dir);await writeFile(join(dir,'input.json'),await readFile(f.input.backupPath));const alias=join(f.root,'alias');await symlink(dir,alias,'junction');f.input.backupPath=join(alias,'input.json');const r=await runIsolatedRestore({...f,outDir:join(f.root,'deny'),mode:'EXECUTE',restore:true});assert.equal(r.RESULT,'BLOCKED');assert.equal(f.calls(),0);});
test('abort prevents restore, repeated uncertain mutation never retries',async()=>{const f=await setup();const a=ISOLATED_DB_RESTORE(f);await a.admit({INPUT:f.input},{});const c=new AbortController();c.abort();await assert.rejects(a.run('restore',f.input,{runMode:'EXECUTE',signal:c.signal}),/ABORTED/);f.transport.restore=async()=>{throw new Error('UNCERTAIN');};await assert.rejects(a.run('restore',f.input,{runMode:'EXECUTE'}),/UNCERTAIN/);await assert.rejects(a.run('restore',f.input,{runMode:'EXECUTE'}),/RETRY_FORBIDDEN/);});
test('executor rejects mutation in OBSERVE mode and retry policy above one',async()=>{for(const mode of ['OBSERVE','EXECUTE']){const f=await setup(),spec=isolatedRestoreSpec(f.input,{restore:true});if(mode==='EXECUTE')spec.RETRY_POLICY.maxAttempts=2;const r=await executeSpec(spec,{root:repo,outDir:join(f.root,'blocked'),mode,environment:{kind:'LOCAL_FILE_RESTORE_FIXTURE'},createAdapters:()=>({ISOLATED_DB_RESTORE:ISOLATED_DB_RESTORE(f)})});assert.equal(r.RESULT,'BLOCKED');assert.equal(f.calls(),0);}});
test('forged restore readback cannot pass',async()=>{const f=await setup();f.transport.restore=async()=>({verified:true,inputSha256:'0'.repeat(64)});f.transport.close=async()=>({residual:0});const r=await runIsolatedRestore({...f,outDir:join(f.root,'mismatch'),mode:'EXECUTE',restore:true});assert.equal(r.RESULT,'BLOCKED');assert.match(r.CASES[0].FAILURE_CODE,/READBACK_MISMATCH/);});
