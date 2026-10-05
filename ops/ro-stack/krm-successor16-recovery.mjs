import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git } from './web-complete-manifest.mjs';
import { nativeNotStarted } from './krm-successor10-recovery.mjs';
import { check,equal,sameHash,hash,read,at,now,writeNew,reference,verifyReference } from './krm-executor-contract.mjs';

// PC G8L-92 decision 697f1d02-e65f-480f-92bf-35a34aacc24f. This is an
// independently published amendment to one sealed transaction, never a
// general permission to replay Native or to replace the sealed authority.
export const S16_TRANSACTION='CI824_KRM_SERVICE_SUCCESSOR_20260930_16';
export const S16_BUNDLE='BBCCED4F0FBB1E8F0722BD6B5A211E61F6AF5DAF50E9D2525068E5CC0BE70246';
export const S16_SEALED_TOOLING='45e8906194d5c197dc4886032c995a5ca927ea23';
export const S16_RECOVERY_REF='refs/tags/ci824-g8l92-s16-not-started-recovery-v1';
export const S16_LEASE='90a7785d-c967-40e0-963e-249b3ec2a6b9';
export const S16_INTENT_HASH='29FDAF9CD773DD9C077E70E3149B5BAD9BF248ACE0BF10F766C3D13AB76DA1FB';
const journalHash='313B183164BACB44DF37207A135514324AA65D501E3188133475D2120C200F84';
const failurePath='failures/2026-09-30T02-26-23.156Z-7561f1b6-5765-4856-b683-bdc4787cb3ce.json';
const failureHash='65AB626A4EF536178A958551DDDC6F9E67C5510BEEC9A66515E5B93B62445646';
const stageHashes={
  'sql-0':'1933B8D0D2143024580C063FD9877F931E6A7105C70E6B2274C19A78355EFAFD',
  'sql-1':'E0E6221614A028A1389EBCCB1BCAB532D7BEF7D8EA5E1B8046CDAAD2D9BEF341',
  'sql-2':'3EDB75A968F944B4BA98B37BF5C2EB731C3E0C5A7779B044EDE6DAA9C6A714FC',
  'sql-3':'17FD0482CB68775D777B0ECDF23BC223F6A747E64FC083F9DC39DD21F23CC6E1',
  config:'F7B8259B538BA9A025CBBC3B47C7151B1D642D709960F7DDDBEE995858E6B1FB',
};
const history={
  'rollback.json':'E86659B037EAD8AA3174D0D8B4C088D4412185392ECE15D850632037F931E49D',
  'handoff.intent.json':'FA2CEAC771026EAE3B3D00D551F1EBD125D1E488216498A07B778C4A9EF0866C',
  'handoff.complete.json':'C3DB60E2565377454EF5C39C088762375962AAF37F991126B9654CE07D670EBE',
};
const allowed=[
  'ops/ro-stack/deploy-native-candidate.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/tests/test-krm-successor16-recovery.mjs',
];
const attemptPath='recovery/s16-native-reissue-attempt.json';
const roles=['login','char','map'];
const original={login:[13824,'2026-09-29T12:02:36.3700480Z'],char:[34348,'2026-09-29T12:02:38.4246990Z'],
  map:[24776,'2026-09-29T12:02:41.5983840Z']};
const slash=p=>String(p).replaceAll('\\','/').toLowerCase();

export const isSuccessor16Recovery=ctx=>!ctx.testMode && ctx.transactionId===S16_TRANSACTION && sameHash(ctx.bundleHash,S16_BUNDLE);

export function verifySuccessor16Amendment({bundle,bundleHash,toolingRoot,executorFiles,hashFile}) {
  check(sameHash(bundleHash,S16_BUNDLE) && bundle.tooling?.git_sha===S16_SEALED_TOOLING,'KRM_S16_AMENDMENT_NOT_AUTHORIZED');
  check(git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')==='','KRM_S16_TOOLING_DIRTY');
  const head=git(toolingRoot,'rev-parse','HEAD');
  check(head!==S16_SEALED_TOOLING && git(toolingRoot,'rev-parse',S16_RECOVERY_REF+'^{commit}')===head,'KRM_S16_CHECKPOINT_NOT_PINNED');
  check(git(toolingRoot,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','KRM_S16_REMOTE_CHANGED');
  const remote=spawnSync('git',['ls-remote','origin',S16_RECOVERY_REF+'^{}',S16_RECOVERY_REF],
    {cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000});
  check(remote.status===0 && remote.stdout.split(/\r?\n/).some(l=>l.startsWith(head+'\t')),'KRM_S16_REF_NOT_PUBLISHED');
  check(git(toolingRoot,'rev-parse',head+'^')===S16_SEALED_TOOLING,'KRM_S16_DIRECT_PARENT_CHANGED');
  const changed=git(toolingRoot,'diff','--name-only',S16_SEALED_TOOLING,head).split(/\r?\n/).filter(Boolean);
  check(changed.length===allowed.length && allowed.every(p=>changed.includes(p)),'KRM_S16_SCOPE_CHANGED');
  check(bundle.executor_tooling?.length===executorFiles.length && bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i] && (allowed.includes(r.path)||sameHash(hashFile(r.path),r.sha256))),'KRM_S16_SEALED_TOOLING_CHANGED');
  check(bundle.abort_tooling?.length===2 && bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256)),
    'KRM_S16_ABORT_TOOLING_CHANGED');
  check(bundle.dashboard_caller_helper && sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
    'KRM_S16_DASHBOARD_HELPER_CHANGED');
  return {git_sha:head,ref:S16_RECOVERY_REF,changed};
}

export function assertS16NativeNotStarted(root,expected,current) {
  check(nativeNotStarted(expected,current),'KRM_S16_NATIVE_NOT_STARTED_UNPROVEN');
  const c=current.runtime;
  for(const n of roles) {
    const p=c.processes[n];
    check(p.pid===original[n][0] && p.started_at===original[n][1] && p.in_any_job===false &&
      slash(p.executable_path)===slash(at(root,'.local/ro-stack/rathena/'+n+'-server.exe')) &&
      equal(c.native_port_owners?.[n],[p.pid]),'KRM_S16_ORIGINAL_RUNTIME_CHANGED');
  }
  check(c.dashboard_pid>0 && c.database_pid>0 && c.procdump_receipt?.runtimeGenerationId==='ro-1790683361617' &&
    c.procdump_receipt?.procdumpAttachStatus==='ATTACHED' && c.procdump_receipt.mapPid===original.map[0] &&
    c.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' && c.procdump_process_identity.target_pid===original.map[0],
    'KRM_S16_ORIGINAL_GENERATION_UNPROVEN');
  return current;
}

export function verifyS16Staging(ctx,intent) {
  const staging=at(ctx.txRoot,'native-authority'),pre=read(at(staging,'preimages.json'));
  check(pre.transaction_id===ctx.transactionId && pre.artifacts?.length===4 && intent.expected.files?.length===4,
    'KRM_S16_PREIMAGE_COVERAGE_INVALID');
  const seen=new Set();
  for(let i=0;i<pre.artifacts.length;i++) {
    const r=pre.artifacts[i],e=intent.expected.files[i];
    check(!seen.has(r.path) && r.path===e.path && r.backup==='preimages/'+i && sameHash(r.sha256,e.sha256),
      'KRM_S16_PREIMAGE_IDENTITY_CHANGED');seen.add(r.path);
    const backup=at(staging,r.backup),live=at(ctx.root,r.path);
    check(sameHash(hash(backup),r.sha256) && sameHash(hash(live),r.sha256) &&
      fs.statSync(backup).size===fs.statSync(live).size,'KRM_S16_PREIMAGE_BYTES_CHANGED');
  }
  return reference(ctx.root,at(staging,'preimages.json'));
}

export function verifyS16Continuity(ctx,{executorClaim=null}={}) {
  check(isSuccessor16Recovery(ctx) && ctx.lease.lease_id===S16_LEASE && ctx.lease.fencing_generation===13 &&
    ctx.s16RecoveryTooling?.ref===S16_RECOVERY_REF,'KRM_S16_RECOVERY_NOT_AUTHORIZED');
  ctx.assertOwned();
  const j=read(at(ctx.txRoot,'journal.json'));
  check(j.status==='READY' && j.revision===6 && sameHash(hash(at(ctx.txRoot,'journal.json')),journalHash),
    'KRM_S16_JOURNAL_CHANGED');
  check(sameHash(hash(at(ctx.txRoot,'stages/native.intent.json')),S16_INTENT_HASH) &&
    sameHash(hash(at(ctx.txRoot,failurePath)),failureHash),'KRM_S16_ORIGINAL_ATTEMPT_CHANGED');
  check(!fs.existsSync(at(ctx.txRoot,'authority/native.json')) && !fs.existsSync(at(ctx.txRoot,'stages/native.json')) &&
    !fs.existsSync(at(ctx.txRoot,attemptPath)),'KRM_S16_NATIVE_REPLAY_FORBIDDEN');
  for(const [s,h] of Object.entries(stageHashes)) {
    check(j.stages[s]?.path===path.relative(ctx.root,at(ctx.txRoot,'stages/'+s+'.json')).replaceAll('\\','/') &&
      sameHash(j.stages[s].sha256,h),'KRM_S16_COMPLETED_STAGE_CHANGED');verifyReference(ctx.root,j.stages[s]);
  }
  for(const [p,h] of Object.entries(history))check(sameHash(hash(at(ctx.txRoot,p)),h),'KRM_S16_HISTORY_CHANGED');
  const lockFile=at(ctx.txRoot,'executor.lock.json');
  if(executorClaim)check(fs.existsSync(lockFile) && equal(read(lockFile),executorClaim) && executorClaim.pid===process.pid,
    'KRM_S16_EXECUTOR_CHANGED');
  else check(!fs.existsSync(lockFile),'KRM_S16_EXECUTOR_BUSY');
  return read(at(ctx.txRoot,'stages/native.intent.json'));
}

export function validateS16Admission(ctx,file,sha256) {
  check(file && sha256 && sameHash(hash(file),sha256),'KRM_S16_ADMISSION_REQUIRED');
  const a=read(file);
  check(a.schema_version==='krm-s16-native-not-started-admission-v1' && a.pass===true && a.production_mutated===false &&
    a.transaction_id===S16_TRANSACTION && sameHash(a.bundle_sha256,S16_BUNDLE) && a.lease_id===S16_LEASE &&
    a.fencing_generation===13 && a.journal_revision===6 && equal(a.tooling,ctx.s16RecoveryTooling) &&
    a.original_intent.sha256===S16_INTENT_HASH && a.original_failure.sha256===failureHash,
    'KRM_S16_ADMISSION_IDENTITY_CHANGED');
  verifyReference(path.dirname(file),a.tests);
  return a;
}

export function claimS16NativeAttempt(ctx,{admissionFile,admissionSha256,observed}) {
  const executorClaim=read(at(ctx.txRoot,'executor.lock.json'));
  const intent=verifyS16Continuity(ctx,{executorClaim});
  const a=validateS16Admission(ctx,admissionFile,admissionSha256);
  assertS16NativeNotStarted(ctx.root,intent.expected,observed);
  const staging=verifyS16Staging(ctx,intent);
  return writeS16Attempt(ctx,{schema_version:'krm-s16-native-reissue-attempt-v1',
    transaction_id:ctx.transactionId,bundle_sha256:ctx.bundleHash,lease_id:ctx.lease.lease_id,fencing_generation:13,
    journal_revision:6,original_intent:reference(ctx.root,at(ctx.txRoot,'stages/native.intent.json')),
    original_failure:reference(ctx.root,at(ctx.txRoot,failurePath)),staging,admission:{path:path.resolve(admissionFile),sha256:admissionSha256},
    admitted_tooling:a.tooling,executor_claim:executorClaim,observed,max_attempts:1,claimed_at:now()});
}

export function writeS16Attempt(ctx,value) {
  check(!fs.existsSync(at(ctx.txRoot,attemptPath)),'KRM_S16_SINGLE_ATTEMPT_CONSUMED');
  writeNew(at(ctx.txRoot,attemptPath),value);return reference(ctx.root,at(ctx.txRoot,attemptPath));
}

export function validateS16NativeAction(ctx,executorClaim,action,intentHash) {
  check(['stop','start'].includes(action),'KRM_S16_ACTION_NOT_AUTHORIZED');
  const attempt=read(at(ctx.txRoot,attemptPath));
  check(attempt.schema_version==='krm-s16-native-reissue-attempt-v1' && attempt.transaction_id===S16_TRANSACTION &&
    sameHash(attempt.bundle_sha256,S16_BUNDLE) && attempt.lease_id===S16_LEASE && attempt.fencing_generation===13 &&
    attempt.max_attempts===1 && equal(attempt.executor_claim,executorClaim) && equal(attempt.admitted_tooling,ctx.s16RecoveryTooling) &&
    sameHash(intentHash,S16_INTENT_HASH),'KRM_S16_LAUNCH_CLAIM_CHANGED');
  const file=at(ctx.txRoot,'recovery/s16-native-'+action+'-claim.json');
  check(!fs.existsSync(file),'KRM_S16_NATIVE_ACTION_ALREADY_CLAIMED');
  if(action==='start') {
    const stop=read(at(ctx.txRoot,'recovery/s16-native-stop-claim.json'));
    check(equal(stop.attempt,reference(ctx.root,at(ctx.txRoot,attemptPath))) && equal(stop.executor_claim,executorClaim),
      'KRM_S16_STOP_CLAIM_REQUIRED');
  }
  return file;
}

export function claimS16NativeAction(ctx,executorClaim,action) {
  const file=validateS16NativeAction(ctx,executorClaim,action,hash(at(ctx.txRoot,'stages/native.intent.json')));
  writeNew(file,{transaction_id:S16_TRANSACTION,lease_id:S16_LEASE,fencing_generation:13,action,
    attempt:reference(ctx.root,at(ctx.txRoot,attemptPath)),executor_claim:executorClaim,claimed_at:now()});
}

// PC G108 20261005 exact NOT_STARTED amendment. S16 remains unchanged above.
export const G108_RECOVERY_REF='refs/heads/codex/g108-current-baseline-seal-repair-20261005';
export const G108_RECOVERY_PATHS=Object.freeze([
  'ops/ro-stack/native-runtime-adapter.ps1','ops/ro-stack/deploy-native-candidate.mjs',
  'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/tests/test-krm-successor10-recovery.mjs','ops/ro-stack/tests/test-krm-seal-binding.mjs',
]);
export const G108_PINS=Object.freeze({
  transaction_id:'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2',owner:'G8L-108',
  producer:'79978425efe27c0dbfead445f23eef9deb074f92',
  producer_fingerprint:'95F0365E5422A474A9CA80B6E2093EB334D034A02F31CB22C9006C691C8B2AD2',
  bundle_sha256:'9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA',
  release_digest:'12791BED61C9B52415BD113CB2E68A87AAC80A68AE6447F8826E0DEF2B8E6044',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fence:18,revision:6,
  history:Object.freeze({
    'journal.json':'6F43D12F2E4CA0739B88D28ED19E09A8C85420D8A39483F3A84C8539568EA223',
    'stages/native.intent.json':'B237D0CF8343433EE325EB9923B37F234E97E9A64B509284D78D4CE9813C35CA',
    'release-data.json':'92F8BBC56AB9F9C65C64805F0EB905EF8B740F9C466F094F2F0BBB4A0D334ED3',
    'rollback.json':'911BA02A6AD9E162045B00B0280B1B2FB4BEE81F24AAAE4172BA30DB1968D328',
    'handoff.intent.json':'5D7F098FEBB4A0484FD01D422C263B3D81DEE180E9877B9D437EF167A83B391C',
    'handoff.complete.json':'D57C4820342374E90A9E60E0E0D76DA571D42A445D2534DFE2591C594F6A0AC0',
    'failures/2026-10-05T11-09-48.852Z-0f859c9d-459d-4588-b2f8-08dc642f9388.json':'55316AB5CE1E98717BE3C63071DC0E7B19B8B893C1F53251EB5A2248606BE852',
    'stages/sql-0.json':'A6833094B2D15E8F27CECB5289096FDB453C2E52F8C206F4FF7140939DCFB55C',
    'stages/sql-1.json':'63F71FFAF499CC66F6BAC23E8AA08E054E59CC0EE952F8770BA0F80E6093DF02',
    'stages/sql-2.json':'10C92AFD71EF6257730B47D0D86FE4CF2722D5908EDDAA2C70A655D1E911C9A1',
    'stages/sql-3.json':'88CDF26C6E2FA11DE417AFA5B6B9E7B60C82810BBFCBF0F7C42906D4EE95DB55',
    'stages/config.json':'3657E1318C6D238F7244A34840D4C8D38842526B002A479430E959AAB13B25C2',
  }),
});
const g108Attempt='recovery/g108-native-reissue-attempt.json';
// Synthetic identities enter only through the existing isolated test transport.
const g108Pins=ctx=>ctx.testMode?ctx.g108TestPins:G108_PINS;
export const isG108Recovery=ctx=>{
  const p=g108Pins(ctx);return !!p && ctx.transactionId===p.transaction_id && sameHash(ctx.bundleHash,p.bundle_sha256);
};
export function verifyG108Amendment({bundle,bundleHash,toolingRoot,executorFiles,hashFile}) {
  const p=G108_PINS;
  check(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&bundle.owner_task_id===p.owner,'KRM_G108_PRODUCER_CHANGED');
  check(git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')==='','KRM_G108_TOOLING_DIRTY');
  const head=git(toolingRoot,'rev-parse','HEAD');
  check(head!==p.producer&&git(toolingRoot,'rev-parse',head+'^')===p.producer,'KRM_G108_PARENT_CHANGED');
  check(git(toolingRoot,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','KRM_G108_REMOTE_CHANGED');
  check(git(toolingRoot,'ls-remote','--exit-code','origin',G108_RECOVERY_REF)===head+'\t'+G108_RECOVERY_REF,'KRM_G108_REF_NOT_PUBLISHED');
  const changed=git(toolingRoot,'diff','--name-only',p.producer,head).split(/\r?\n/).filter(Boolean);
  check(equal([...changed].sort(),[...G108_RECOVERY_PATHS].sort()),'KRM_G108_SCOPE_CHANGED');
  check(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i]&&(G108_RECOVERY_PATHS.includes(r.path)||sameHash(hashFile(r.path),r.sha256))),'KRM_G108_SEALED_TOOLING_CHANGED');
  check(bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),'KRM_G108_UNCHANGED_HELPER_CHANGED');
  return {git_sha:head,ref:G108_RECOVERY_REF,changed};
}
export function validateG108Authority(d,authority,facts) {
  const p=G108_PINS,a=authority.g108_not_started_amendment;
  check(a?.schema_version==='krm-g108-not-started-amendment-v1'&&a.status==='ACTIVE'&&
    equal(a.original,p)&&d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
    d.cutover?.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&d.executor.sha256===p.producer_fingerprint,'KRM_G108_AUTHORITY_BINDING_CHANGED');
  check(a.executor?.ref===G108_RECOVERY_REF&&a.executor.git_sha!==p.producer&&/^[a-f0-9]{40}$/.test(a.executor.git_sha||'')&&
    a.executor.git_sha===authority.tooling_sha&&facts.head===a.executor.git_sha&&facts.remote_tooling_sha===a.executor.git_sha&&
    facts.g108_ref_sha===a.executor.git_sha&&facts.fingerprint===a.executor.fingerprint&&/^[A-F0-9]{64}$/.test(a.executor.fingerprint||'')&&
    facts.clean===true&&equal([...a.changed_paths].sort(),[...G108_RECOVERY_PATHS].sort()),'KRM_G108_EXECUTOR_NOT_ADMITTED');
  return {producer_sha:p.producer,executor_sha:a.executor.git_sha,amendment:a};
}
export function verifyG108Staging(ctx,intent) {
  const staging=at(ctx.txRoot,'native-authority'),pre=read(at(staging,'preimages.json'));
  check(pre.transaction_id===ctx.transactionId&&pre.artifacts?.length===6&&intent.expected.files?.length===6,'KRM_G108_PREIMAGE_COVERAGE_CHANGED');
  const seen=new Set();
  for(let i=0;i<pre.artifacts.length;i++){
    const r=pre.artifacts[i],e=intent.expected.files[i];
    check(!seen.has(r.path)&&r.path===e.path&&r.sha256===e.sha256,'KRM_G108_PREIMAGE_IDENTITY_CHANGED');seen.add(r.path);
    if(r.sha256===null)check(r.backup===null&&!fs.existsSync(at(ctx.root,r.path)),'KRM_G108_ABSENT_PREIMAGE_CHANGED');
    else check(r.backup==='preimages/'+i&&sameHash(hash(at(staging,r.backup)),r.sha256)&&
      sameHash(hash(at(ctx.root,r.path)),r.sha256),'KRM_G108_PREIMAGE_BYTES_CHANGED');
  }
  return reference(ctx.root,at(staging,'preimages.json'));
}
export function claimG108NativeAttempt(ctx,observed) {
  const p=g108Pins(ctx),tooling=ctx.g108RecoveryTooling;
  check(isG108Recovery(ctx)&&ctx.bundle.tooling.git_sha===p.producer&&ctx.bundle.owner_task_id===p.owner&&
    ctx.lease.owner_task_id===p.owner&&ctx.lease.lease_id===p.lease_id&&ctx.lease.fencing_generation===p.fence&&
    ctx.lease.executor_sha===p.producer&&ctx.lease.release_manifest_digest===p.release_digest&&
    tooling?.ref===G108_RECOVERY_REF&&tooling.git_sha!==p.producer,'KRM_G108_RECOVERY_NOT_AUTHORIZED');
  ctx.assertOwned();
  const j=read(at(ctx.txRoot,'journal.json')),claim=read(at(ctx.txRoot,'executor.lock.json'));
  check(j.status==='READY'&&j.revision===p.revision&&claim.pid===process.pid&&claim.transaction_id===ctx.transactionId,'KRM_G108_CONTINUITY_CHANGED');
  check(!fs.existsSync(at(ctx.txRoot,g108Attempt))&&!fs.existsSync(at(ctx.txRoot,'authority/native.json'))&&
    !fs.existsSync(at(ctx.txRoot,'authority/native-start-ownership.json'))&&!fs.existsSync(at(ctx.txRoot,'stages/native.json'))&&
    !fs.existsSync(at(ctx.txRoot,'abort/intent.json')),'KRM_G108_NATIVE_REPLAY_FORBIDDEN');
  for(const [file,sha] of Object.entries(p.history))check(sameHash(hash(at(ctx.txRoot,file)),sha),'KRM_G108_HISTORY_CHANGED');
  const intent=read(at(ctx.txRoot,'stages/native.intent.json'));
  check(nativeNotStarted(intent.expected,observed),'KRM_G108_NATIVE_NOT_STARTED_UNPROVEN');
  const staging=verifyG108Staging(ctx,intent);
  writeNew(at(ctx.txRoot,g108Attempt),{schema_version:'krm-g108-native-reissue-attempt-v1',
    transaction_id:ctx.transactionId,bundle_sha256:ctx.bundleHash,owner_task_id:p.owner,lease_id:p.lease_id,
    fencing_generation:p.fence,journal_revision:p.revision,max_attempts:1,admitted_tooling:tooling,
    original_intent:reference(ctx.root,at(ctx.txRoot,'stages/native.intent.json')),staging,
    executor_claim:claim,observed,claimed_at:now()});
  return reference(ctx.root,at(ctx.txRoot,g108Attempt));
}
export function claimG108NativeAction(ctx,claim,action) {
  const p=g108Pins(ctx),attempt=read(at(ctx.txRoot,g108Attempt));ctx.assertOwned();
  const file=at(ctx.txRoot,'recovery/g108-native-'+action+'-claim.json');
  check(['stop','start'].includes(action)&&isG108Recovery(ctx)&&attempt.schema_version==='krm-g108-native-reissue-attempt-v1'&&
    attempt.transaction_id===p.transaction_id&&attempt.owner_task_id===p.owner&&sameHash(attempt.bundle_sha256,p.bundle_sha256)&&
    attempt.lease_id===p.lease_id&&ctx.lease.lease_id===p.lease_id&&ctx.lease.owner_task_id===p.owner&&
    attempt.fencing_generation===p.fence&&ctx.lease.fencing_generation===p.fence&&attempt.max_attempts===1&&
    equal(attempt.executor_claim,claim)&&equal(attempt.admitted_tooling,ctx.g108RecoveryTooling)&&
    sameHash(hash(at(ctx.txRoot,'stages/native.intent.json')),p.history['stages/native.intent.json']),'KRM_G108_LAUNCH_CLAIM_CHANGED');
  check(!fs.existsSync(file),'KRM_G108_NATIVE_ACTION_ALREADY_CLAIMED');
  if(action==='start'){
    const stop=read(at(ctx.txRoot,'recovery/g108-native-stop-claim.json'));
    check(equal(stop.attempt,reference(ctx.root,at(ctx.txRoot,g108Attempt)))&&equal(stop.executor_claim,claim),'KRM_G108_STOP_CLAIM_REQUIRED');
  }
  writeNew(file,{transaction_id:ctx.transactionId,lease_id:p.lease_id,fencing_generation:p.fence,action,
    attempt:reference(ctx.root,at(ctx.txRoot,g108Attempt)),executor_claim:claim,claimed_at:now()});
}
