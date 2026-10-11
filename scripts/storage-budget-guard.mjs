// Read-only capacity preflight. PASS grants neither execution nor deletion authority.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const LIMITS = Object.freeze({newBytes: 5 * 2**30, freeReserve: 100 * 2**30,
  repeatedBytes: 256 * 2**20, maxFiles: 100000, growthRatio: 1.25});

// Optional file.kind=GENERATED_TEST_PAYLOAD_V1 classifies only new single-file
// backup/staging output in an isolated TEMP test. file.source must resolve to
// an ordinary file with the declared bytes/hash, outside transaction/history
// paths. All classified bytes still consume the ordinary capacity budget.
const historyPath=value=>/(?:^|\/)predecessor-evidence(?:\/|$)|(?:^|\/)\.local\/ro-stack\/krm-transactions(?:\/|$)/i.test(value.replaceAll('\\','/'));
function futureRealPath(value) {
  let ancestor=path.resolve(value),tail=[];
  while(!fs.existsSync(ancestor)) {
    const parent=path.dirname(ancestor);if(parent===ancestor)throw Error('UNKNOWN_ROOT');
    tail.unshift(path.basename(ancestor));ancestor=parent;
  }
  return path.join(fs.realpathSync.native(ancestor),...tail);
}
function within(root,target) {
  const rel=path.relative(root,target);
  return rel && rel!=='..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
function verifiedGeneratedPayload(p,f,name) {
  try {
    if(p.operation!=='test' || p.scope!=='NON_PRODUCTION' || p.finallyCleanup!==true ||
      !Number.isInteger(p.maxAttempts) || p.maxAttempts<1 || p.maxAttempts>3) return false;
    const match=/^[^/]+\/production\/\.local\/ro-stack\/krm-transactions\/[^/]+\/payload\/web\/(?:backup|staging\/staged)\/(.+)$/i.exec(name);
    if(!match || !name.split('/').every(x=>x && x!=='.' && x!=='..') || name.includes(':'))return false;
    const root=futureRealPath(p.outputRoot),target=futureRealPath(path.join(root,name));
    if(!within(fs.realpathSync.native(os.tmpdir()),root) || !within(root,target) || fs.existsSync(target))return false;
    if(typeof f.source!=='string' || !path.isAbsolute(f.source) || historyPath(f.source))return false;
    const source=fs.realpathSync.native(f.source),stat=fs.lstatSync(f.source);
    if(historyPath(source) || !stat.isFile() || stat.size!==f.bytes ||
      !source.replaceAll('\\','/').toLowerCase().endsWith('/'+match[1].toLowerCase()))return false;
    const hash=createHash('sha256'),fd=fs.openSync(source,'r'),buffer=Buffer.alloc(65536);
    try {let size;while((size=fs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,size));}
    finally {fs.closeSync(fd);}
    return hash.digest('hex')===String(f.sha256).toLowerCase();
  } catch {return false;}
}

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
    const generated=f?.kind==='GENERATED_TEST_PAYLOAD_V1' && verifiedGeneratedPayload(p,f,name);
    fail(f?.kind===undefined || generated,'GENERATED_TEST_PAYLOAD_INVALID');
    fail(!/\.local\/ro-stack\/krm-transactions(?:\/|$)/i.test(name) || generated,'TRANSACTION_TREE_COPY_FORBIDDEN');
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
