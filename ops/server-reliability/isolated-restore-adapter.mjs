import { open, lstat, realpath, readFile } from 'node:fs/promises';
import { resolve, relative, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { executeSpec } from '../../scripts/lib/unified-test/core.mjs';
import { verifyTestReceipt } from '../../scripts/lib/unified-test/receipt.mjs';
import { Blocked } from '../../scripts/lib/unified-test/contracts.mjs';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const digest=b=>createHash('sha256').update(b).digest('hex');
const reject=code=>{throw new Blocked(code);};
const within=(root,path)=>{const r=relative(root,path);return r!==''&&!r.startsWith('..')&&!parse(r).root;};
async function noLinks(path) {
  let p=resolve(path);
  for(;;){const s=await lstat(p);if(s.isSymbolicLink())reject('RESTORE_REPARSE_DENIED');const parent=dirname(p);if(parent===p)break;p=parent;}
  return realpath(path);
}
const cancelled=signal=>{if(signal?.aborted)reject('RESTORE_ABORTED');};

// Approval comes from the caller's trusted control plane, never from spec INPUT.
// No built-in remote transport, credential loader, process launcher or DB client.
export function ISOLATED_DB_RESTORE({approval,transport}={}) {
  const approved=approval ? Object.freeze(structuredClone(approval)) : null;
  let attempted=false,authorized=false;
  async function inspect(input,signal) {
    cancelled(signal);
    if(!approved||approved.authorized!==true||!approved.receiptId)reject('RESTORE_HOST_NOT_APPROVED');
    if(!['TEMP_FILE_FIXTURE','ISOLATED_GUEST'].includes(approved.kind))reject('RESTORE_ENVIRONMENT_INVALID');
    if(input.guestId!==approved.guestId||input.root!==approved.root)reject('RESTORE_HOST_ROOT_MISMATCH');
    if(approved.noProductionMounts!==true||approved.networkIsolated!==true)reject('RESTORE_ISOLATION_REQUIRED');
    if(input.host!=='127.0.0.1'||input.port!==13307||approved.port!==13307)reject('RESTORE_ENDPOINT_DENIED');
    if(!/^[a-f0-9]{64}$/.test(input.backupSha256??'')||input.backupSha256!==approved.backupSha256)reject('RESTORE_HASH_NOT_APPROVED');
    const root=resolve(approved.root),backup=resolve(input.backupPath);
    if(!within(root,backup))reject('RESTORE_INPUT_PATH_ESCAPE');
    // Production and canonical source paths cannot become an approved root by accident.
    if(/ghost-island-production|ghost-island-rathena|[\\/]ProgramData[\\/]GhostIsland/i.test(root))reject('RESTORE_PRODUCTION_PATH_DENIED');
    if(parse(root).root===root)reject('RESTORE_VOLUME_ROOT_DENIED');
    const realRoot=await noLinks(root),realBackup=await noLinks(backup);
    if(!within(realRoot,realBackup))reject('RESTORE_REALPATH_ESCAPE');
    const maxBytes=approved.maxBytes;
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>16*1024*1024)reject('RESTORE_SOURCE_FIXTURE_SIZE_LIMIT');
    const handle=await open(realBackup,'r');
    try {
      const before=await handle.stat();
      if(!before.isFile()||before.nlink!==1||before.size>maxBytes)reject('RESTORE_INPUT_SIZE_OR_LINKS');
      const bytes=Buffer.alloc(before.size);let n=0;
      while(n<bytes.length){cancelled(signal);const {bytesRead}=await handle.read(bytes,n,bytes.length-n,n);if(!bytesRead)reject('RESTORE_INPUT_TRUNCATED');n+=bytesRead;}
      const after=await handle.stat();
      if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||digest(bytes)!==input.backupSha256)reject('RESTORE_HASH_MISMATCH');
      cancelled(signal);
      return {bytes,binding:{guestId:approved.guestId,root:realRoot,backupSha256:input.backupSha256,bytes:bytes.length,host:'127.0.0.1',port:13307,approvalReceipt:approved.receiptId,evidenceClass:approved.kind}};
    } finally {await handle.close();}
  }
  return {
    layers:['L3'],operations:['inspect','restore'],mutates:op=>op==='restore',
    async admit(action,ctx){
      await inspect(action.INPUT,ctx.signal);
      if(approved.kind!=='TEMP_FILE_FIXTURE')reject('RESTORE_GUEST_TRANSPORT_NOT_ADMITTED');
      authorized=true;return true;
    },
    async run(op,input,ctx={}) {
      if(!['inspect','restore'].includes(op))reject('RESTORE_OPERATION_DENIED');
      const {bytes,binding}=await inspect(input,ctx.signal);
      const adapterSha256=digest(await readFile(fileURLToPath(import.meta.url)));
      if(op==='inspect')return {value:{...binding,restore:'NOT_RUN'},evidence:{RESTORE_INPUT:binding,RESTORE_ADAPTER_SHA256:adapterSha256}};
      if(ctx.runMode!=='EXECUTE'||!authorized)reject('RESTORE_EXECUTE_ADMISSION_REQUIRED');
      if(attempted)reject('RESTORE_RETRY_FORBIDDEN');
      if(approved.kind!=='TEMP_FILE_FIXTURE'||!transport||transport.kind!=='TEMP_FILE_FIXTURE')reject('RESTORE_GUEST_TRANSPORT_NOT_ADMITTED');
      attempted=true;
      // The immutable verified bytes are passed, never a reopenable source path.
      const result=await transport.restore(Buffer.from(bytes),Object.freeze(binding),ctx.signal);
      cancelled(ctx.signal);
      if(!result||result.inputSha256!==binding.backupSha256||result.guestId!==binding.guestId||result.root!==binding.root||result.verified!==true)reject('RESTORE_READBACK_MISMATCH');
      return {value:{...binding,verified:true,restore:'FILE_FIXTURE_ONLY',databaseRestore:'NOT_RUN'},evidence:{RESTORE_INPUT:binding,RESTORE_READBACK:result,RESTORE_ADAPTER_SHA256:adapterSha256}};
    },
    async close(){
      if(!attempted)return {residual:0,reason:'NO_RESTORE_ATTEMPT'};
      const closed=await transport.close?.();
      if(closed?.residual!==0)reject('RESTORE_RESIDUAL_UNPROVEN');
      return closed;
    }
  };
}
export function isolatedRestoreSpec(input,{restore=false}={}) {
  return {SPEC_SCHEMA:'ghost-island.test-spec.v1',TEST_ID:'g8l31-isolated-restore',FEATURE:'Isolated restore admission and file fixture contract',PRECONDITIONS:[],TEST_IDENTITY:{role:'TOOL_FIXTURE'},FIXTURE_PROFILE:null,START_STATE:{},
    ACTIONS:[{ID:'restore',ADAPTER:'ISOLATED_DB_RESTORE',OP:restore?'restore':'inspect',LAYER:'L3',INPUT:input,EVIDENCE:['RESTORE_INPUT','RESTORE_ADAPTER_SHA256'],ASSERT:[]}],
    EXPECTED_TRANSITIONS:[],AUTHORITATIVE_ASSERTIONS:[],BROWSER_ASSERTIONS:[],VISUAL_ASSERTIONS:[],TIMEOUTS:{actionMs:5000,caseMs:15000},RETRY_POLICY:{maxAttempts:1,mutationRetry:false},CLEANUP:[],RESIDUAL_POLICY:'ZERO_REQUIRED',REQUIRED_LAYERS:['L3'],EVIDENCE_REQUIRED:['RESTORE_INPUT','RESTORE_ADAPTER_SHA256'],MATRIX:{},PROFILE:'SMOKE',NOTES:'File fixture only. Actual DB restore and approved guest transport remain NOT_RUN / NOT_ADMITTED.'};
}
export async function runIsolatedRestore({input,approval,transport,outDir,mode='DRY_RUN',restore=false}) {
  const adapterSha256=digest(await readFile(fileURLToPath(import.meta.url)));
  const report=await executeSpec(isolatedRestoreSpec(input,{restore}),{root:ROOT,outDir,mode,environment:{kind:'LOCAL_FILE_RESTORE_FIXTURE',databaseRestore:'NOT_RUN'},provenance:{productSha:adapterSha256},createAdapters:()=>({ISOLATED_DB_RESTORE:ISOLATED_DB_RESTORE({approval,transport})})});
  await verifyTestReceipt(report.TEST_RECEIPT.path,{root:ROOT});
  return report;
}
