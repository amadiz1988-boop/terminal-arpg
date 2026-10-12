// Read-only capacity preflight. PASS grants neither execution nor deletion authority.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const LIMITS = Object.freeze({newBytes: 5 * 2**30, freeReserve: 100 * 2**30,
  repeatedBytes: 256 * 2**20, maxFiles: 100000, growthRatio: 1.25});

export function evaluate(p) {
  const errors=[],warnings=[];
  const fail=(v,code)=>{if(!v)errors.push(code);};
  const warn=(v,code)=>{if(!v)warnings.push(code);};
  fail(p?.schema==='storage-plan-v1','SCHEMA');
  fail(['seal','build','test','worktree','backup'].includes(p?.operation),'OPERATION');
  fail(typeof p?.owner==='string' && p.owner.trim().length>0,'OWNER_REQUIRED');
  fail(typeof p?.outputRoot==='string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(p.outputRoot),'ABSOLUTE_OUTPUT_ROOT');
  // Scope labels the destination; this read-only check never grants execution.
  fail(['NON_PRODUCTION','PRODUCTION'].includes(p?.scope),'SCOPE_REQUIRED');
  const normalizedRoot=path.win32.normalize(String(p?.outputRoot??'')).replaceAll('\\','/').toLowerCase();
  fail(!normalizedRoot.split('/').includes('ghost-island-production') || p?.scope==='PRODUCTION','PRODUCTION_SCOPE_MISMATCH');
  fail(Number.isSafeInteger(p?.freeBytes) && p.freeBytes>=0,'FREE_SPACE_REQUIRED');
  fail(Number.isSafeInteger(p?.extraBytes) && p.extraBytes>=0,'EXTRA_BYTES_REQUIRED');
  fail(Array.isArray(p?.files) && p.files.length<=LIMITS.maxFiles,'BOUNDED_FILE_LIST');
  let bytes=0,repeated=0;
  const paths=new Set(),hashes=new Map();
  for(const f of (Array.isArray(p?.files)?p.files.slice(0,LIMITS.maxFiles):[])) {
    const name=typeof f?.path==='string'?f.path.replaceAll('\\','/'):'',parts=name.split('/');
    fail(name && !name.startsWith('/') && !name.includes(':') && parts.every(x=>x && x!=='.' && x!=='..'),'RELATIVE_PATH');
    fail(!paths.has(name.toLowerCase()),'DUPLICATE_PATH');paths.add(name.toLowerCase());
    fail(Number.isSafeInteger(f?.bytes) && f.bytes>=0,'FILE_BYTES');
    fail(typeof f?.sha256==='string' && /^[0-9a-f]{64}$/i.test(f.sha256),'FILE_HASH');
    fail(!parts.map(x=>x.toLowerCase()).includes('predecessor-evidence'),'EMBEDDED_PREDECESSOR_FORBIDDEN');
    fail(!/\.local\/ro-stack\/krm-transactions(?:\/|$)/i.test(name),'TRANSACTION_TREE_COPY_FORBIDDEN');
    if(Number.isSafeInteger(f?.bytes) && f.bytes>=0) {
      bytes+=f.bytes;
      const hash=String(f.sha256).toLowerCase();
      if(hashes.has(hash)) {
        fail(hashes.get(hash)===f.bytes,'HASH_SIZE_CONFLICT');
        repeated+=f.bytes;
      } else hashes.set(hash,f.bytes);
    }
  }
  bytes+=Number.isSafeInteger(p?.extraBytes)?p.extraBytes:0;
  fail(Number.isSafeInteger(bytes),'TOTAL_BYTES_INVALID');
  warn(bytes<=LIMITS.newBytes,'NEW_BYTES_LIMIT');
  warn(repeated<=LIMITS.repeatedBytes,'REPEATED_BYTES_LIMIT');
  fail(Number.isSafeInteger(p?.freeBytes) && p.freeBytes-bytes>=LIMITS.freeReserve,'FREE_RESERVE');
  if(p?.operation==='seal') {
    fail(p.evidenceContract==='REFERENCE_ONLY_V1','LEGACY_SEAL_HOLD');
    fail(Number.isSafeInteger(p.previousBytes) && p.previousBytes>0,'PREVIOUS_SIZE_REQUIRED');
    if(Number.isSafeInteger(p.previousBytes) && p.previousBytes>0)
      warn(bytes<=p.previousBytes*LIMITS.growthRatio,'SEAL_GROWTH_LIMIT');
    fail(p.referenceVerification==='PASS','REFERENCE_VERIFICATION_REQUIRED');
  }
  if(p?.operation==='build') {
    fail(p.cleanupAfterVerifiedSuccess===true,'BUILD_CLEANUP_REQUIRED');
    for(const name of ['binary','symbols','receipt','sourceIdentity','testEvidence'])
      fail(Array.isArray(p.preserve) && p.preserve.includes(name),`PRESERVE_${name.toUpperCase()}`);
  }
  if(p?.operation==='test') {
    fail(p.finallyCleanup===true,'FIXTURE_FINALLY_REQUIRED');
    fail(Number.isInteger(p.maxAttempts) && p.maxAttempts>=1 && p.maxAttempts<=3,'BOUNDED_RETRY');
  }
  if(p?.operation==='worktree')fail(p.existingReuseChecked===true,'REUSE_CHECK_REQUIRED');
  const riskCodes=['NEW_BYTES_LIMIT','REPEATED_BYTES_LIMIT','FREE_RESERVE','SEAL_GROWTH_LIMIT',
    'EMBEDDED_PREDECESSOR_FORBIDDEN','TRANSACTION_TREE_COPY_FORBIDDEN'];
  const capacityAlerts=[...new Set([...errors,...warnings].filter(code=>riskCodes.includes(code)))];
  const remainingBytes=Number.isSafeInteger(p?.freeBytes) && Number.isSafeInteger(bytes)
    ? p.freeBytes-bytes : null;
  return {result:errors.length?'BLOCKED':'PASS',errors:[...new Set(errors)],warnings:[...new Set(warnings)],projectedBytes:bytes,
    freeBytes:p?.freeBytes??null,remainingBytes,capacityAlerts,requiresCapacityReport:capacityAlerts.length>0,
    repeatedBytes:repeated,limits:LIMITS,authority:'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT'};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv.length!==4 || process.argv[2]!=='--plan')throw Error('Usage: --plan <exact-plan.json>');
    if(fs.statSync(process.argv[3]).size>32*2**20)throw Error('PLAN_TOO_LARGE');
    const plan=JSON.parse(fs.readFileSync(process.argv[3],'utf8').replace(/^\uFEFF/,''));
    // Do not trust a caller-supplied free-space claim at execution time.
    let ancestor=path.resolve(plan.outputRoot??'');
    while(!fs.existsSync(ancestor)) {
      const parent=path.dirname(ancestor);if(parent===ancestor)throw Error('OUTPUT_VOLUME_UNKNOWN');ancestor=parent;
    }
    const stat=fs.statfsSync(ancestor);plan.freeBytes=stat.bavail*stat.bsize;
    const result=evaluate(plan);console.log(JSON.stringify(result,null,2));process.exitCode=result.result==='PASS'?0:2;
  } catch(e) {console.error(JSON.stringify({result:'BLOCKED',errors:[e.message]}));process.exitCode=2;}
}
