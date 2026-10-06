import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git } from './web-complete-manifest.mjs';
import { nativeNotStarted } from './krm-successor10-recovery.mjs';
import { check,equal,sameHash,hash,read,at,now,writeNew,reference,verifyReference,G108_HUB_CORRECTION,G108_HUB_RISK_ACCEPTANCE,G108_HUB_RECONCILIATION,G108_JOB_WEB } from './krm-executor-contract.mjs';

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
export const G108_ASSETS_PARENT='9a3fec53e022845ecd95da6fff5323200a268e77';
export const G108_HASH_CASE_PARENT='fcdaa24ab1f9b397178e248a22c0153d4ea81c27';
export const G108_DASHBOARD_PARENT='043f65f0083c294b31850c17f02f3d4b2e8e60f8';
export const G108_DASHBOARD_PATHS=Object.freeze(['ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-successor16-recovery.mjs','ops/ro-stack/krm-session-runner.mjs',
  'ops/ro-stack/krm-dashboard-phase.ps1','ops/ro-stack/deploy-dashboard-manifest.ps1',
  'ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_DASHBOARD_RECOVERY=Object.freeze({
  failure:'payload/assets/failure-b249a3ab1b7a4e5a9d747f97586139f8.json',
  failure_sha256:'EECB527C312D9DA388E7B132EC2AB28B780087B807C10310E47C69B128B3FB23',
  directory:'recovery/g108-dashboard-restored-start',file_count:1391,
  prior_pids:[33924,15416,32352,36408],
  shell:{path:'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe',sha256:'362A356CE7F0940EC74F73A8FC2C990A2CC24A38A11C90BBD8ECA947110AD139'},
  node:{path:'C:/Program Files/nodejs/node.exe',sha256:'2FFE3ACC0458FDDE999F50D11809BBE7C9B7EF204DCF17094E325D26ACE101D8'},
  service:{path:'ops/ro-stack/dashboard-service.ps1',sha256:'DC63578870F8B3245AC1A3FC1DB9D38C2EF30FE7912FE212676EF80F5F7A34B3'},
});
export const G108_DASHBOARD_RECONCILE_PARENT='45fd2524249cca57adbe591380aff5a29ed5cf35';
export const G108_DASHBOARD_RECONCILE_PATHS=Object.freeze(['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/krm-dashboard-phase.ps1','ops/ro-stack/deploy-dashboard-manifest.ps1','ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_DASHBOARD_RECONCILE=Object.freeze({
  "directory": "recovery/g108-dashboard-live-reconciliation",
  "history": {
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/admission.json": "BAE3CB587C7A05ED69ABE694ABB510C68D5A16F12F647400656635AF424775AB",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/attempt.json": "0260FE73B1820D204D24F07BC6C788CF3D46F786E81DF935EB1EB3C1849BC6EA",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/launch-claim.json": "35C37F733F9CFB7C02E756E5607516ED9571262BABE5F80D0DBA18B1DCAF9BEC",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/failure.json": "483A3EE8BEFF6163399A82C509DE2542AEB068DA143A0E00604E751DDA1F25DA",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.request.json": "9834CD9EC507A0C7484305DE16B5DD6A95989F3B16BDAD51554B393B66DF3D8F",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.failed.json": "B0D512BB85E8C951D1DFF04576765753DCE387EECA70804EB5CFF136FACFAE9D",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.failure.json": "7315B945EE6C8697976D447A211D7582F01F8E940D7E0E43E562972042899549",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.service.out.log.0b3688e1afc24b139f5f8692e69a35ce.started.json": "A22F01E2CDE18FBD80BE74FF07A2B8E8018B7800B9396CFA6DADD8352284F57C",
    ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.service.out.log.0b3688e1afc24b139f5f8692e69a35ce.done.json": "D1DD908BBA027C629161BFE413C8058C377F6B6AF4100775F3450C5448B0AB0D"
  },
  "external": [
    {
      "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1d1bd9ca-07f5-4a6c-88fd-359528d7585f/result.json",
      "sha256": "2B6BE292DE1F9149B7131BE10D25848C1191885519ADF0D39524A8A671370886"
    },
    {
      "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1d1bd9ca-07f5-4a6c-88fd-359528d7585f/descriptor.json",
      "sha256": "9393A92FA02F379ED395303E2EA3ADB9321C1B80CBAF3FED86F8D34A70CCA6B9"
    }
  ],
  "source_admission": ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/admission.json",
  "failure": ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/failure.json",
  "request": ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.request.json",
  "launcher": ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.service.out.log.0b3688e1afc24b139f5f8692e69a35ce.started.json",
  "done": ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-restored-start-2/caller-job-4f544e9751454bc0b13a0f5374048bbd.service.out.log.0b3688e1afc24b139f5f8692e69a35ce.done.json",
  "caller_token": "4f544e9751454bc0b13a0f5374048bbd",
  "prior_pids": [
    22144,
    8716,
    20352,
    29684
  ],
  "state_sha256": "91862D75E45096543631ACD18320BA680E3F744482AA44A49B7D7AB7843F0B07",
  "windows_sid": "S-1-5-21-220817471-3995599019-1496438077-500",
  "session_id": 1,
  "generation": {
    "pid": 37920,
    "started_at": "2026-10-05T17:16:15.9636551Z",
    "executable_path": "C:\\Program Files\\nodejs\\node.exe",
    "executable_sha256": "2FFE3ACC0458FDDE999F50D11809BBE7C9B7EF204DCF17094E325D26ACE101D8",
    "parent_pid": 29684,
    "account": "WIN-ROC1OKI84D9\\Administrator",
    "in_any_job": true
  }
});
export const G108_DASHBOARD_RECONCILE_RETRY_PARENT='11bee6dd5178547a40c8897585cb1fa3ceada0a9';
export const G108_DASHBOARD_RECONCILE_RETRY_PATHS=Object.freeze(['ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-successor16-recovery.mjs','ops/ro-stack/krm-dashboard-phase.ps1','ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_DASHBOARD_RECONCILE_RETRY=Object.freeze({
  ...G108_DASHBOARD_RECONCILE,
  directory:"recovery/g108-dashboard-live-reconciliation-2",
  history:{...G108_DASHBOARD_RECONCILE.history,...{
  ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-live-reconciliation/admission.json": "88D5FAB51ACA0DBA698B58A642F6A81E3FD8EE651EC83F30440FDB64D329A806",
  ".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-live-reconciliation/failure.json": "FA8FAC9D1B795474135A8066DF24A7F6C356C36BEDCE30090F86346C6EBB7DCD"
}},
  external:[...G108_DASHBOARD_RECONCILE.external,...[
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1d1bd9ca-07f5-4a6c-88fd-359528d7585f/claim.json",
    "sha256": "7FF082FBBEA14C5474BFF87C54BD976E1C45E3FD9F1F12A2E109C82AB6814A70"
  },
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1d1bd9ca-07f5-4a6c-88fd-359528d7585f/child.json",
    "sha256": "EC2CDEF171E620F36E81E37668032E4DF63697DF4A422DC33B15C3E924E39603"
  },
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1daced09-83c5-4989-ac93-d4230457e5de/claim.json",
    "sha256": "0D26C7C84ADF7B370CD5BBEEC7772AB70E6681D349795FAF564042AF7CF52441"
  },
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1daced09-83c5-4989-ac93-d4230457e5de/child.json",
    "sha256": "6249A4F6605E6BF348C7675BFC9DBBC0AD01FF240E4B7A68BD5BEBADE523A230"
  },
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1daced09-83c5-4989-ac93-d4230457e5de/descriptor.json",
    "sha256": "7539B6DF14CF607C9FC45BF12EC303EDCFB2608151DABE13EFAE4AEE1E39F8DC"
  },
  {
    "path": "C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/1daced09-83c5-4989-ac93-d4230457e5de/result.json",
    "sha256": "A653790DE0FA8B86F5151FFF176F4E6BA38CC6CC86F9C46DFA7C518BA5401D9E"
  }
]],
  prior_pids:[
  22144,
  8716,
  20352,
  29684,
  22524,
  4224
],
  prior_generations:[
  {
    "pid": 22144,
    "started_at": "2026-10-05T16:53:55.3495920Z",
    "executable_path": "C:\\Program Files\\nodejs\\node.exe",
    "role": "runner"
  },
  {
    "pid": 8716,
    "started_at": "2026-10-05T16:54:10.7105550Z",
    "executable_path": "C:\\Program Files\\nodejs\\node.exe",
    "role": "executor"
  },
  {
    "pid": 22524,
    "started_at": "2026-10-05T17:47:00.1047170Z",
    "executable_path": "C:\\Program Files\\nodejs\\node.exe",
    "role": "runner"
  },
  {
    "pid": 4224,
    "started_at": "2026-10-05T17:47:14.9163530Z",
    "executable_path": "C:\\Program Files\\nodejs\\node.exe",
    "role": "executor"
  },
  {
    "pid": 20352,
    "started_at": "2026-10-05T17:16:14.7096724Z",
    "executable_path": "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    "role": "launch-worker"
  },
  {
    "pid": 29684,
    "started_at": "2026-10-05T17:16:15.4334802Z",
    "executable_path": "C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\native\\powershell\\pwsh.exe",
    "role": "launch-child"
  }
],
  previous_reconciliation_failure:".local/ro-stack/krm-transactions/G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2/recovery/g108-dashboard-live-reconciliation/failure.json"
});
export const G108_DASHBOARD_PARENT_PATH_PARENT='f485d3740610d1c7b94eb27bc811a072174fcfc6';
export const G108_DASHBOARD_PARENT_PATH_PATHS=Object.freeze(['ops/ro-stack/krm-dashboard-phase.ps1','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_DASHBOARD_CONTINUATION_PARENT='e48d8610a07236c698c036db5ad9fc0015a282b9';
export const G108_DASHBOARD_CONTINUATION=Object.freeze({
  directory:'recovery/g108-dashboard-restored-start-2',
  parent_shell:{path:'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',sha256:'529EE9D30EEF7E331B24E66D68205AB4554B6EB3487193D53ED3A840CA7DDE5D'},
  prior_pids:[30288,10580,32844],
  history:{
    'recovery/g108-dashboard-restored-start/admission.json':'02C328BB096DC9F18D17675A08710517D9CED326B05B30C7A9350D34073A1EFE',
    'recovery/g108-dashboard-restored-start/attempt.json':'022A221F1403A1E762025E980FC20BD12145A1FC26B91B4C44C9EF7FF64F8802',
    'recovery/g108-dashboard-restored-start/failure.json':'D7F3094350498B775536E6542C89BA3BA572E68DDD67E371C89437E5CC21885E'},
  run_root:'C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g108-job-change/hardening/g108-independent-resume-20261005/420cb324-0504-434f-a77a-1dd27c19b5f6',
  run_files:{'descriptor.json':'50A1DDA404E739502CB3FC5962E18AC921BC59D1A565B6EFCB88CB294CBF1FC7',
    'result.json':'8F2ABEB9D27E0DF0E850011B859B23F3ADFE9D2E7BBEE7C582F39C47FA2798A8'}
});
export const G108_HASH_CASE_PATHS=Object.freeze(['ops/ro-stack/krm-session-runner.mjs','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/tests/test-krm-session-runner.ps1','ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_REPRESENTATION_PARENT='0c121bc6531298425f85d1badd26d6c006a139fd';
export const G108_REPRESENTATION=Object.freeze({
  "schema_version": "g108-retained-representation-v1",
  "source_sha": "0c121bc6531298425f85d1badd26d6c006a139fd",
  "authority_sha": "18eb975dfbe5a6be2b0b946c42f40fd9d3fdde7e",
  "executor_fingerprint": "FA0AE953E1E985379E04561195C2E74893D5580BFD3A9A8AE7FC9294E7DE1251",
  "files": [
    {
      "path": "ops/ro-stack/krm-executor-contract.mjs",
      "blob_oid": "f0a694bd264dc6f52de104e8d163a5f5448d3f48",
      "raw_sha256": "A9512C23487B0CB79D470194CA1A2915A2C5FDD00C592D9283648EF71F9286D1",
      "provenance": "ORIGINAL_SEALED_EXECUTOR_ROW_MATCH"
    },
    {
      "path": "ops/ro-stack/krm-private-asset-gate.mjs",
      "blob_oid": "f54676291453d49130eba5879a56a980f085e027",
      "raw_sha256": "CB3D970DD337778388A8A9D41B870993F5EC095F9847022DE3CFFE8C33EF967B",
      "provenance": "PC_ACCEPTED_CURRENT_EXECUTOR_GRAPH_MEMBER"
    },
    {
      "path": "ops/ro-stack/krm-release-precheck.mjs",
      "blob_oid": "752c94ce2a29f4d0461f5f966e290d9a552d3225",
      "raw_sha256": "F203D99A0FD0DD1DD7ACED039CEE64707F237F9787D842FA186D87C75145C822",
      "provenance": "ORIGINAL_SEALED_EXECUTOR_ROW_MATCH"
    },
    {
      "path": "ops/ro-stack/krm-rollover-admission.mjs",
      "blob_oid": "66cb6ba6bbab9fda3a0682f5fe43766dc101c444",
      "raw_sha256": "F13ED026E7F0F5C023577DE1E127085BF91EDE6FB0F980B3AD437C2B3EB31B64",
      "provenance": "ORIGINAL_SEALED_EXECUTOR_ROW_MATCH"
    },
    {
      "path": "ops/ro-stack/krm-rollover.mjs",
      "blob_oid": "4af6fc5646da10cf4f9ee26f6caca3c511a9037e",
      "raw_sha256": "91A4BC7B06A9CFF3D922AADB24ABF04D5E84ED3EA6D8B7896D2019090D2DA2F6",
      "provenance": "ORIGINAL_SEALED_EXECUTOR_ROW_MATCH"
    },
    {
      "path": "ops/ro-stack/web-complete-manifest.mjs",
      "blob_oid": "e6673a9e71e59a5a3089b16e0d0d4ac2d0aa2e69",
      "raw_sha256": "3213CAA8942843A95045088CB93F825342F7215B6A055ED2D9F025B81750BF4D",
      "provenance": "PC_ACCEPTED_CURRENT_EXECUTOR_GRAPH_MEMBER"
    }
  ]
});
// Exact completed reconciliation; subsequent assets execution retains the spent attempts.
export const G108_CLOSURE_PARENT='be25c46c3df43b823df5ce7386057b1e0e4f26e2';
export const G108_CLOSURE_PATHS=Object.freeze(['krm-successor16-recovery.mjs','krm-release-executor.mjs','krm-executor-contract.mjs','krm-session-runner.mjs','krm-dashboard-phase.ps1','deploy-dashboard-manifest.ps1','tests/test-krm-successor10-recovery.mjs','tests/test-krm-session-runner.ps1','tests/test-krm-release-executor.mjs'].map(p=>'ops/ro-stack/'+p));
export const G108_CLOSURE_REPRESENTATION=Object.freeze({...G108_REPRESENTATION,files:G108_REPRESENTATION.files.filter(f=>f.path!=='ops/ro-stack/krm-executor-contract.mjs')});
export const G108_CLOSURE=Object.freeze({
  parent:G108_CLOSURE_PARENT,preserved:'payload/assets.superseded-g108-2',attempt:'recovery/g108-assets-restored-attempt.json',
  qualified:'recovery/g108-dashboard-live-reconciliation-2/result.json',
  qualified_sha256:'04E2FE7D409D7AA1F2A53EA8DBA61D4812477B5D3A67B1E5647C027BCCC801FF',
  admission:'recovery/g108-dashboard-live-reconciliation-2/admission.json',
  admission_sha256:'74FA8434B477662090E57313EDA8EAFEC8DA965E86AD80AD71BE3B18C3747644',
  prior_attempt_sha256:'A1F74D5EB8A8B4CCF278B5A6C17606C00BB49CF9A5780D375D4818FCA0A299D4',
  human_visual_authorization:'PC_G108_OVERNIGHT_VISUAL_DEFERRAL_20261006'
});
export const G108_RUNNER_PARENT='ce469af490b603670008109f304bf9a302d3fbe1';
export const G108_RUNNER_PATHS=Object.freeze(['ops/ro-stack/krm-session-runner.mjs','ops/ro-stack/krm-successor16-recovery.mjs',
  'ops/ro-stack/tests/test-krm-session-runner.ps1','ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_WIRE_PARENT='f1d4235fd3d2f9a53730fd16cf9ab93b791e7a40';
export const G108_WIRE_PATHS=Object.freeze(['ops/ro-stack/deploy-dashboard-manifest.ps1',
  'ops/ro-stack/krm-successor16-recovery.mjs','ops/ro-stack/tests/test-krm-successor10-recovery.mjs']);
export const G108_ASSETS_PATHS=Object.freeze([
  'ops/ro-stack/krm-successor16-recovery.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/deploy-dashboard-manifest.ps1','ops/ro-stack/krm-dashboard-phase.ps1',
  'ops/ro-stack/tests/test-krm-successor10-recovery.mjs','ops/ro-stack/tests/test-krm-seal-binding.mjs',
]);
export const G108_ASSETS_PINS=Object.freeze({
  parent:G108_ASSETS_PARENT,revision:7,watchdog_prior_intent:'UNKNOWN',watchdog_desired_enabled:false,
  state_sha256:'F313C7CD94B57BB2F5E40AE3BC7877C57700589DFCCFB04B37F452FF08EB9485',
  failure:'payload/assets/failure-f37dae1320384fd3a940e23494e50bcf.json',
  history:Object.freeze({
    'journal.json':'74F942794DD97B832F915EAB1036D60EA1F4EC159664161C933E7070E6C4E3C2',
    'stages/native.json':'03185436515E76FD9825791720EC13E5935A43AF2F26DB274288A0813BA20800',
    'stages/assets.intent.json':'704351FEAFF6FE3CEA2481E336258C7735D56605EB8C739E114FA1E62AF86163',
    'payload/assets/deploy-intent.json':'E851DD3051344B70AD491F744998B603E1B48EBC4AFEE39E9E1CB885632D9F99',
    'payload/assets/failure-f37dae1320384fd3a940e23494e50bcf.json':'3AFAA394FF52A300CA374ED2809D4E1D02AFBB0CB8DE70EB3DA05E2E1D20E34E',
  }),
});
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
  const parentHead=git(toolingRoot,'rev-parse',head+'^'),job=parentHead===G108_JOB_WEB.source_parent;
  if(job)check(equal(git(toolingRoot,'diff','--name-only',parentHead,head).split(/\r?\n/).filter(Boolean).sort(),[...G108_JOB_WEB_PATHS].sort()),'KRM_G108_JOB_TOOLING_SCOPE');
  const hubHead=job?parentHead:head,hubParent=git(toolingRoot,'rev-parse',hubHead+'^');
  if([G108_HUB_CORRECTION.source_parent,G108_HUB_QUALIFIED_PARENT,G108_HUB_RECONCILIATION.source_parent].includes(hubParent)){
    const reconcile=hubParent===G108_HUB_RECONCILIATION.source_parent,qualified=reconcile||hubParent===G108_HUB_QUALIFIED_PARENT;
    const direct=git(toolingRoot,'diff','--name-only',hubParent,hubHead).split(/\r?\n/).filter(Boolean);
    check(equal(direct.sort(),[...(reconcile?G108_HUB_RECONCILIATION_PATHS:qualified?G108_HUB_QUALIFIED_PATHS:G108_HUB_PATHS)].sort()),'KRM_G108_HUB_TOOLING_SCOPE');
    if(reconcile)check(git(toolingRoot,'rev-parse',hubParent+'^')===G108_HUB_QUALIFIED_PARENT,'KRM_G108_HUB_RECONCILIATION_ANCESTRY');
    if(qualified)check(git(toolingRoot,'rev-parse',hubParent+(reconcile?'^^':'^'))===G108_HUB_CORRECTION.source_parent&&
      equal(git(toolingRoot,'diff','--name-only',G108_HUB_CORRECTION.source_parent,hubHead).split(/\r?\n/).filter(Boolean).sort(),[...G108_HUB_PATHS].sort()),
      'KRM_G108_HUB_QUALIFIED_ANCESTRY');
    check(git(toolingRoot,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git'&&
      git(toolingRoot,'ls-remote','--exit-code','origin',G108_RECOVERY_REF)===head+'\t'+G108_RECOVERY_REF,'KRM_G108_HUB_PUBLISHED_REF');
    const changed=git(toolingRoot,'diff','--name-only',p.producer,head).split(/\r?\n/).filter(Boolean);
    const allowed=[...new Set([...G108_RECOVERY_PATHS,...G108_ASSETS_PATHS,...G108_RUNNER_PATHS,...G108_CLOSURE_PATHS,
      ...G108_HUB_PATHS,...(job?G108_JOB_WEB_PATHS:[]),'ops/ro-stack/krm-rollover-admission.mjs','ops/ro-stack/tests/test-krm-hub-package.mjs'])];
    check(equal(changed.sort(),allowed.sort()),'KRM_G108_HUB_CUMULATIVE_SCOPE');
    check(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>r.path===executorFiles[i]&&
      (allowed.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
      sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),'KRM_G108_HUB_RETAINED_TOOLING');
    return {git_sha:head,ref:G108_RECOVERY_REF,changed,hub_correction:true,...(job?{job_web:true}:{}),
      assets_parent:G108_ASSETS_PARENT,closure_parent:G108_CLOSURE_PARENT};
  }
  const parent=git(toolingRoot,'rev-parse',head+'^'),closure=parent===G108_CLOSURE_PARENT,retry=parent===G108_DASHBOARD_RECONCILE_RETRY_PARENT||closure,reconcile=parent===G108_DASHBOARD_RECONCILE_PARENT||retry,parentPath=parent===G108_DASHBOARD_PARENT_PATH_PARENT||reconcile,continuation=parent===G108_DASHBOARD_CONTINUATION_PARENT||parentPath,dashboard=parent===G108_DASHBOARD_PARENT||continuation,hashCase=parent===G108_HASH_CASE_PARENT||dashboard,representation=parent===G108_REPRESENTATION_PARENT||hashCase,runner=parent===G108_RUNNER_PARENT||representation,wire=parent===G108_WIRE_PARENT||runner,assets=parent===G108_ASSETS_PARENT||wire;
  check(head!==p.producer&&(assets||parent===p.producer),'KRM_G108_PARENT_CHANGED');
  check(git(toolingRoot,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','KRM_G108_REMOTE_CHANGED');
  check(git(toolingRoot,'ls-remote','--exit-code','origin',G108_RECOVERY_REF)===head+'\t'+G108_RECOVERY_REF,'KRM_G108_REF_NOT_PUBLISHED');
  const changed=git(toolingRoot,'diff','--name-only',p.producer,head).split(/\r?\n/).filter(Boolean);
  const allowed=assets?[...new Set([...G108_RECOVERY_PATHS,...G108_ASSETS_PATHS,...(runner?G108_RUNNER_PATHS:[]),...(closure?G108_CLOSURE_PATHS:[])])]:[...G108_RECOVERY_PATHS];
  check(equal([...changed].sort(),allowed.sort()),'KRM_G108_SCOPE_CHANGED');
  if(assets)check(equal(git(toolingRoot,'diff','--name-only',parent,head).split(/\r?\n/).filter(Boolean).sort(),[...(closure?G108_CLOSURE_PATHS:retry?G108_DASHBOARD_RECONCILE_RETRY_PATHS:reconcile?G108_DASHBOARD_RECONCILE_PATHS:parentPath?G108_DASHBOARD_PARENT_PATH_PATHS:dashboard?G108_DASHBOARD_PATHS:runner?G108_RUNNER_PATHS:wire?G108_WIRE_PATHS:G108_ASSETS_PATHS)].sort()),'KRM_G108_ASSETS_SCOPE_CHANGED');
  check(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i]&&(allowed.includes(r.path)||sameHash(hashFile(r.path),r.sha256))),'KRM_G108_SEALED_TOOLING_CHANGED');
  check(bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),'KRM_G108_UNCHANGED_HELPER_CHANGED');
  return {git_sha:head,ref:G108_RECOVERY_REF,changed,...(assets?{assets_parent:G108_ASSETS_PARENT}:{}),...(wire?{wire_parent:G108_WIRE_PARENT}:{}),...(runner?{runner_parent:G108_RUNNER_PARENT}:{}),...(representation?{representation_parent:G108_REPRESENTATION_PARENT}:{}),...(hashCase?{hash_case_parent:G108_HASH_CASE_PARENT}:{}),...(dashboard?{dashboard_parent:G108_DASHBOARD_PARENT}:{}),...(continuation?{dashboard_continuation_parent:G108_DASHBOARD_CONTINUATION_PARENT}:{}),...(reconcile?{dashboard_reconcile_parent:G108_DASHBOARD_RECONCILE_PARENT}:{}),...(retry?{dashboard_reconcile_retry_parent:G108_DASHBOARD_RECONCILE_RETRY_PARENT}:{}),...(closure?{closure_parent:parent}:{})};
}
export const G108_HUB_PATHS=Object.freeze(['krm-release-executor.mjs','krm-authority-adapter.mjs','native-runtime-adapter.ps1',
  'krm-executor-contract.mjs','krm-v2-authority.mjs','krm-session-runner.mjs','krm-successor16-recovery.mjs',
  'krm-launch-ownership.mjs','krm-rollover-admission.mjs','tests/test-krm-release-executor.mjs'].map(p=>'ops/ro-stack/'+p));
export const G108_HUB_REPRESENTATION=Object.freeze({...G108_CLOSURE_REPRESENTATION,
  files:G108_CLOSURE_REPRESENTATION.files.filter(f=>f.path!=='ops/ro-stack/krm-rollover-admission.mjs')});
export const G108_JOB_WEB_PATHS=Object.freeze(['krm-executor-contract.mjs','krm-release-executor.mjs','krm-launch-ownership.mjs',
  'krm-rollover-admission.mjs','krm-successor16-recovery.mjs','krm-session-runner.mjs','krm-dashboard-phase.ps1',
  'tests/test-krm-release-executor.mjs'].map(p=>'ops/ro-stack/'+p));
export const G108_HUB_QUALIFIED_PARENT='ee2ba5c45121c6c15c7ed21d9d9b50f8f4fb7395';
export const G108_HUB_RECONCILIATION_PATHS=Object.freeze(['krm-executor-contract.mjs','krm-release-executor.mjs',
  'krm-successor16-recovery.mjs','tests/test-krm-release-executor.mjs'].map(p=>'ops/ro-stack/'+p));
export const G108_HUB_QUALIFIED_PATHS=Object.freeze(['krm-executor-contract.mjs','krm-authority-adapter.mjs',
  'krm-release-executor.mjs','krm-successor16-recovery.mjs','krm-session-runner.mjs',
  'tests/test-krm-release-executor.mjs'].map(p=>'ops/ro-stack/'+p));
export function validateG108HubAuthority(d,authority,facts) {
  const a=authority.g108_hub_config_amendment,p=G108_PINS,h=G108_HUB_CORRECTION;
  const job=a?.job_web!==undefined;
  if(job)check(equal(a.job_web,G108_JOB_WEB)&&equal(a.job_web_paths,G108_JOB_WEB_PATHS),'KRM_G108_JOB_AUTHORITY');
  check(a?.schema_version===h.schema_version&&a.status==='ACTIVE'&&equal(a.correction,h)&&equal(a.original,p)&&
    a.parent===h.source_parent&&a.authority_parent===h.authority_parent&&equal(a.retained_representation,G108_HUB_REPRESENTATION)&&
    equal([...a.changed_paths].sort(),[...G108_HUB_PATHS].sort()),'KRM_G108_HUB_AUTHORITY_SCOPE');
  check(equal(a.risk_acceptance,G108_HUB_RISK_ACCEPTANCE)&&a.qualified_parent===G108_HUB_QUALIFIED_PARENT&&
    equal(a.qualified_paths,G108_HUB_QUALIFIED_PATHS),'KRM_G108_HUB_QUALIFIED_AUTHORITY');
  check(equal(a.reconciliation,G108_HUB_RECONCILIATION),'KRM_G108_RECONCILIATION_AUTHORITY');
  check(d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
    d.cutover.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&d.executor.sha256===p.producer_fingerprint,
    'KRM_G108_HUB_ORIGINAL_RELEASE');
  check(facts.clean===true&&a.executor?.ref===G108_RECOVERY_REF&&a.executor.git_sha===facts.head&&
    facts.head===facts.remote_tooling_sha&&facts.head===facts.g108_ref_sha&&facts.head===authority.tooling_sha&&
    /^[a-f0-9]{40}$/.test(facts.head)&&a.executor.fingerprint===facts.fingerprint&&/^[A-F0-9]{64}$/.test(facts.fingerprint),
    'KRM_G108_HUB_EXECUTOR_BINDING');
  const historical=facts.g108_previous_authority;
  check(historical?.tooling_sha==='1d8c006262b15aeffdf189ebb89d8afe4f44e009'&&
    Object.keys(historical).every(k=>['tooling_sha','executor_fingerprint','updated_at','source_checkpoint'].includes(k)||equal(authority[k],historical[k]))&&
    Object.keys(authority).every(k=>k==='g108_hub_config_amendment'||Object.hasOwn(historical,k)),
    'KRM_G108_HUB_PREVIOUS_AUTHORITY_CHANGED');
  return {producer_sha:p.producer,executor_sha:facts.head,amendment:a};
}
export function validateG108Authority(d,authority,facts) {
  if(authority.g108_hub_config_amendment!==undefined)return validateG108HubAuthority(d,authority,facts);
  const p=G108_PINS,hashCase=authority.g108_hash_case_amendment!==undefined,representation=authority.g108_representation_amendment!==undefined,runner=authority.g108_runner_amendment!==undefined,wire=authority.g108_assets_wire_amendment!==undefined,assets=authority.g108_assets_amendment!==undefined;
  const closure=authority.g108_closure_amendment!==undefined,retry=authority.g108_dashboard_reconcile_retry_amendment!==undefined,reconcile=authority.g108_dashboard_reconcile_amendment!==undefined,parentPath=authority.g108_dashboard_parent_path_amendment!==undefined,continuation=authority.g108_dashboard_continuation_amendment!==undefined,dashboard=authority.g108_dashboard_amendment!==undefined;
  const a=closure?authority.g108_closure_amendment:retry?authority.g108_dashboard_reconcile_retry_amendment:reconcile?authority.g108_dashboard_reconcile_amendment:parentPath?authority.g108_dashboard_parent_path_amendment:continuation?authority.g108_dashboard_continuation_amendment:dashboard?authority.g108_dashboard_amendment:hashCase?authority.g108_hash_case_amendment:representation?authority.g108_representation_amendment:runner?authority.g108_runner_amendment:wire?authority.g108_assets_wire_amendment:assets?authority.g108_assets_amendment:authority.g108_not_started_amendment;
  if(closure)check(retry&&a.parent===G108_CLOSURE_PARENT&&equal(a.closure,G108_CLOSURE)&&equal(a.retained_representation,G108_CLOSURE_REPRESENTATION)&&authority.g108_dashboard_reconcile_retry_amendment.executor.git_sha===G108_CLOSURE_PARENT,'KRM_G108_CLOSURE_AUTHORITY_CHANGED');
  const retryRecord=authority.g108_dashboard_reconcile_retry_amendment;
  if(retry)check(reconcile&&retryRecord.parent===G108_DASHBOARD_RECONCILE_RETRY_PARENT&&equal(retryRecord.reconciliation,G108_DASHBOARD_RECONCILE_RETRY)&&authority.g108_dashboard_reconcile_amendment.executor.git_sha===G108_DASHBOARD_RECONCILE_RETRY_PARENT,'KRM_G108_RECONCILE_RETRY_AUTHORITY_CHANGED');
  const reconcileRecord=authority.g108_dashboard_reconcile_amendment;
  if(reconcile)check(parentPath&&reconcileRecord.parent===G108_DASHBOARD_RECONCILE_PARENT&&equal(reconcileRecord.reconciliation,G108_DASHBOARD_RECONCILE)&&
    equal(reconcileRecord.continuation,G108_DASHBOARD_CONTINUATION)&&equal(reconcileRecord.recovery,G108_DASHBOARD_RECOVERY)&&equal(reconcileRecord.retained_representation,G108_REPRESENTATION)&&
    authority.g108_dashboard_parent_path_amendment.executor.git_sha===G108_DASHBOARD_RECONCILE_PARENT,'KRM_G108_RECONCILE_AUTHORITY_CHANGED');
  const pathRecord=authority.g108_dashboard_parent_path_amendment;
  if(parentPath)check(continuation&&pathRecord.parent===G108_DASHBOARD_PARENT_PATH_PARENT&&equal(pathRecord.continuation,G108_DASHBOARD_CONTINUATION)&&
    equal(pathRecord.recovery,G108_DASHBOARD_RECOVERY)&&equal(pathRecord.retained_representation,G108_REPRESENTATION)&&
    authority.g108_dashboard_continuation_amendment.executor.git_sha===G108_DASHBOARD_PARENT_PATH_PARENT,'KRM_G108_PARENT_PATH_AUTHORITY_CHANGED');
  const continuationRecord=authority.g108_dashboard_continuation_amendment;
  if(continuation)check(dashboard&&continuationRecord.parent===G108_DASHBOARD_CONTINUATION_PARENT&&equal(continuationRecord.continuation,G108_DASHBOARD_CONTINUATION)&&
    equal(continuationRecord.recovery,G108_DASHBOARD_RECOVERY)&&equal(continuationRecord.retained_representation,G108_REPRESENTATION)&&
    authority.g108_dashboard_amendment.executor.git_sha===G108_DASHBOARD_CONTINUATION_PARENT,'KRM_G108_DASHBOARD_CONTINUATION_AUTHORITY_CHANGED');
  const previous=authority.g108_dashboard_amendment;
  if(dashboard)check(hashCase&&previous.parent===G108_DASHBOARD_PARENT&&equal(previous.recovery,G108_DASHBOARD_RECOVERY)&&
    equal(previous.retained_representation,G108_REPRESENTATION)&&authority.g108_hash_case_amendment.executor.git_sha===G108_DASHBOARD_PARENT,'KRM_G108_DASHBOARD_AUTHORITY_CHANGED');
  if(hashCase)check(representation&&authority.g108_hash_case_amendment.parent===G108_HASH_CASE_PARENT&&equal(authority.g108_hash_case_amendment.retained_representation,G108_REPRESENTATION)&&
    authority.g108_representation_amendment.executor.git_sha===G108_HASH_CASE_PARENT,'KRM_G108_HASH_CASE_AUTHORITY_CHANGED');
  if(representation)check(runner&&authority.g108_representation_amendment.parent===G108_REPRESENTATION_PARENT&&equal(authority.g108_representation_amendment.retained_representation,G108_REPRESENTATION)&&
    authority.g108_runner_amendment.executor.git_sha===G108_REPRESENTATION_PARENT,'KRM_G108_REPRESENTATION_AUTHORITY_CHANGED');
  if(runner)check(wire&&authority.g108_runner_amendment.parent===G108_RUNNER_PARENT&&authority.g108_assets_wire_amendment.executor.git_sha===G108_RUNNER_PARENT,'KRM_G108_RUNNER_AUTHORITY_CHANGED');
  if(wire)check(assets&&authority.g108_assets_wire_amendment.parent===G108_WIRE_PARENT&&authority.g108_assets_amendment.executor.git_sha===G108_WIRE_PARENT,'KRM_G108_WIRE_AUTHORITY_CHANGED');
  if(assets)check(equal(a.assets,G108_ASSETS_PINS)&&authority.g108_not_started_amendment?.executor.git_sha===G108_ASSETS_PARENT,'KRM_G108_ASSETS_AUTHORITY_CHANGED');
  check(a?.schema_version===(closure?'krm-g108-closure-amendment-v1':continuation?'krm-g108-dashboard-continuation-amendment-v1':dashboard?'krm-g108-dashboard-amendment-v1':hashCase?'krm-g108-hash-case-amendment-v1':representation?'krm-g108-representation-amendment-v1':runner?'krm-g108-runner-amendment-v1':wire?'krm-g108-assets-wire-amendment-v1':assets?'krm-g108-assets-amendment-v1':'krm-g108-not-started-amendment-v1')&&a.status==='ACTIVE'&&
    equal(a.original,p)&&d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
    d.cutover?.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&d.executor.sha256===p.producer_fingerprint,'KRM_G108_AUTHORITY_BINDING_CHANGED');
  check(a.executor?.ref===G108_RECOVERY_REF&&a.executor.git_sha!==p.producer&&/^[a-f0-9]{40}$/.test(a.executor.git_sha||'')&&
    a.executor.git_sha===authority.tooling_sha&&facts.head===a.executor.git_sha&&facts.remote_tooling_sha===a.executor.git_sha&&
    facts.g108_ref_sha===a.executor.git_sha&&facts.fingerprint===a.executor.fingerprint&&/^[A-F0-9]{64}$/.test(a.executor.fingerprint||'')&&
    facts.clean===true&&equal([...a.changed_paths].sort(),[...(closure?G108_CLOSURE_PATHS:retry?G108_DASHBOARD_RECONCILE_RETRY_PATHS:reconcile?G108_DASHBOARD_RECONCILE_PATHS:parentPath?G108_DASHBOARD_PARENT_PATH_PATHS:dashboard?G108_DASHBOARD_PATHS:runner?G108_RUNNER_PATHS:wire?G108_WIRE_PATHS:assets?G108_ASSETS_PATHS:G108_RECOVERY_PATHS)].sort()),'KRM_G108_EXECUTOR_NOT_ADMITTED');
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

const assetsAttempt='recovery/g108-assets-reissue-attempt.json';
const assetsPins=ctx=>ctx.testMode?ctx.g108TestAssets:G108_ASSETS_PINS;
const dashboardState='.local/ro-stack/dashboard/state.json';
export const isG108AssetsRecovery=ctx=>isG108Recovery(ctx)&&ctx.g108RecoveryTooling?.assets_parent===G108_ASSETS_PARENT;
const boundG108=(ctx,r)=>r.transaction_id===ctx.transactionId&&r.owner_task_id===ctx.lease.owner_task_id&&
  r.lease_id===ctx.lease.lease_id&&r.fencing_generation===ctx.lease.fencing_generation&&sameHash(r.bundle_sha256,ctx.bundleHash);
export function g108DashboardProof(ctx,phase,requireAttempt=false){
  const p=assetsPins(ctx),refs=[],j=read(at(ctx.txRoot,'journal.json'));
  check(isG108AssetsRecovery(ctx)&&p,'KRM_G108_ASSETS_NOT_ADMITTED');ctx.assertOwned();
  const nr=reference(ctx.root,at(ctx.txRoot,'stages/native.json'));
  check(sameHash(nr.sha256,p.history['stages/native.json'])&&equal(j.stages.native,nr),'KRM_G108_NATIVE_COMPLETE_CHANGED');
  const n=verifyReference(ctx.root,nr);refs.push(nr);
  check(boundG108(ctx,n)&&n.result==='COMPLETE'&&n.stage==='native','KRM_G108_NATIVE_COMPLETE_REQUIRED');
  let identity,state;
  if(phase==='assets'&&isG108AssetsContinuation(ctx)){
    const q=qualifiedG108Dashboard(ctx,refs);identity=q.generation;state=q.dashboard_state;
    if(requireAttempt){
      const c=closurePins(ctx),ar=reference(ctx.root,at(ctx.txRoot,c.attempt)),a=verifyReference(ctx.root,ar);refs.push(ar);
      check(boundG108(ctx,a)&&a.max_attempts===1&&a.result==='RESTORED_PREIMAGES_VERIFIED'&&a.preserved===c.preserved&&
        equal(a.executor_claim,read(at(ctx.txRoot,'executor.lock.json')))&&equal(a.admitted_tooling,ctx.g108RecoveryTooling),'KRM_G108_ASSETS_ATTEMPT_CHANGED');
      for(const ref of a.history){verifyReference(ctx.root,ref);refs.push(ref);}
    }
  }else if(phase==='assets'){
    if(requireAttempt){
      const ar=reference(ctx.root,at(ctx.txRoot,assetsAttempt)),a=verifyReference(ctx.root,ar);refs.push(ar);
      check(boundG108(ctx,a)&&a.max_attempts===1&&equal(a.executor_claim,read(at(ctx.txRoot,'executor.lock.json')))&&
        equal(a.admitted_tooling,ctx.g108RecoveryTooling),'KRM_G108_ASSETS_ATTEMPT_CHANGED');
      for(const [file,sha] of Object.entries(p.history)){
        const f=file.startsWith('payload/assets/')?file.replace('payload/assets/',a.preserved+'/'):file;
        const r=reference(ctx.root,at(ctx.txRoot,f));check(sameHash(r.sha256,sha),'KRM_G108_ASSETS_HISTORY_CHANGED');refs.push(r);
      }
    }
    identity=n.actual.runtime_after.services.dashboard;
    state={path:dashboardState,sha256:p.state_sha256};
  }else{
    check(phase==='web'&&j.stages.assets,'KRM_G108_ASSETS_COMPLETE_REQUIRED');
    const a=verifyReference(ctx.root,j.stages.assets);refs.push(j.stages.assets);
    check(boundG108(ctx,a)&&a.result==='COMPLETE'&&a.stage==='assets','KRM_G108_ASSETS_RECEIPT_CHANGED');
    const child=verifyReference(ctx.root,a.actual.receipt);refs.push(a.actual.receipt);
    check(boundG108(ctx,child)&&child.result==='COMPLETE'&&child.phase==='assets','KRM_G108_ASSETS_RECEIPT_CHANGED');
    const expected=path.relative(ctx.root,at(ctx.txRoot,'payload/assets/dashboard-start-ownership.json')).replaceAll('\\','/');
    check(child.job_independence?.path===expected,'KRM_G108_DASHBOARD_PROOF_PATH_CHANGED');
    const owner=verifyReference(ctx.root,child.job_independence);refs.push(child.job_independence);
    check(owner.transaction_id===ctx.transactionId&&owner.lease_id===ctx.lease.lease_id&&
      owner.fencing_generation===ctx.lease.fencing_generation&&sameHash(owner.bundle_sha256,ctx.bundleHash)&&owner.role==='dashboard','KRM_G108_DASHBOARD_PROOF_CHANGED');
    identity=owner.services.dashboard;state=owner.dashboard_state;
    check(state?.path===dashboardState,'KRM_G108_DASHBOARD_STATE_PATH_CHANGED');
  }
  check(identity?.pid>0&&typeof identity.started_at==='string'&&identity.executable_path&&identity.account&&
    identity.parent_pid>0&&/^[A-Fa-f0-9]{64}$/.test(identity.executable_sha256||''),'KRM_G108_DASHBOARD_IDENTITY_INCOMPLETE');
  const s=verifyReference(ctx.root,state);refs.push(state);
  check(s.pid===identity.pid,'KRM_G108_DASHBOARD_STATE_CHANGED');
  return {transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,
    bundle_sha256:ctx.bundleHash,phase,identity,state,refs,watchdog_prior_intent:p.watchdog_prior_intent,
    watchdog_desired_enabled:p.watchdog_desired_enabled};
}
export function claimG108AssetsAttempt(ctx,observed,rows){
  if(isG108AssetsContinuation(ctx))return claimG108RestoredAssets(ctx,observed,rows);
  const p=assetsPins(ctx),base=g108Pins(ctx);ctx.assertOwned();
  check(isG108AssetsRecovery(ctx)&&p&&ctx.lease.owner_task_id===base.owner&&ctx.lease.lease_id===base.lease_id&&
    ctx.lease.fencing_generation===base.fence&&ctx.lease.executor_sha===base.producer&&
    ctx.lease.release_manifest_digest===base.release_digest,'KRM_G108_ASSETS_NOT_ADMITTED');
  const j=read(at(ctx.txRoot,'journal.json')),claim=read(at(ctx.txRoot,'executor.lock.json'));
  check(j.status==='READY'&&j.revision===p.revision&&claim.pid===process.pid&&claim.transaction_id===ctx.transactionId,'KRM_G108_ASSETS_CONTINUITY_CHANGED');
  const preserved='payload/assets.superseded-g108-1';
  check(!fs.existsSync(at(ctx.txRoot,assetsAttempt))&&!fs.existsSync(at(ctx.txRoot,preserved))&&
    ['stages/assets.json','stages/web.intent.json','stages/web.json','payload/assets/deploy-receipt.json','abort/intent.json'].every(f=>!fs.existsSync(at(ctx.txRoot,f))),
    'KRM_G108_ASSETS_REPLAY_FORBIDDEN');
  for(const [f,h] of Object.entries(p.history))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_G108_ASSETS_HISTORY_CHANGED');
  const intent=read(at(ctx.txRoot,'stages/assets.intent.json')),failed=read(at(ctx.txRoot,p.failure)),child=read(at(ctx.txRoot,'payload/assets/deploy-intent.json'));
  check(boundG108(ctx,intent)&&intent.stage==='assets'&&boundG108(ctx,failed)&&failed.phase==='assets'&&failed.result==='FAILED'&&
    failed.failure_phase==='DASHBOARD_STOP'&&failed.error==='DASHBOARD_STOP_GENERATION_CHANGED'&&
    equal(failed.files_mutated,[])&&equal(failed.files_restored,[])&&equal(failed.runtime_before,failed.runtime_after)&&
    sameHash(failed.manifest_sha256,ctx.bundle.manifest.sha256)&&child.result==='INTENT'&&child.transaction_id===ctx.transactionId&&
    child.lease_id===ctx.lease.lease_id&&child.owner_task_id===base.owner&&sameHash(child.bundle_sha256,ctx.bundleHash)&&
    sameHash(child.manifest_sha256,ctx.bundle.manifest.sha256)&&equal(child.files,failed.files),'KRM_G108_ASSETS_NOT_STARTED_UNPROVEN');
  check(nativeNotStarted(intent.expected,observed),'KRM_G108_ASSETS_RUNTIME_CHANGED');
  const proof=g108DashboardProof(ctx,'assets'),fields=['pid','started_at','executable_path','executable_sha256','parent_pid','account'];
  check(fields.every(k=>observed.runtime.services?.dashboard?.[k]===proof.identity[k]),'KRM_G108_DASHBOARD_GENERATION_CHANGED');
  check(rows.length===child.files.length&&rows.length===observed.files.length,'KRM_G108_ASSETS_COVERAGE_CHANGED');
  for(let i=0;i<rows.length;i++){
    const r=rows[i],f=child.files[i];
    check(r.path===f.path&&sameHash(r.sha256,f.sha256)&&r.preimage_sha256===f.preimage_sha256&&
      observed.files[i].path===r.path&&observed.files[i].sha256===r.preimage_sha256,'KRM_G108_ASSETS_PREIMAGE_CHANGED');
    check(r.sha256!==null&&sameHash(hash(at(ctx.txRoot,'payload/assets/staged/'+r.path)),r.sha256),'KRM_G108_ASSETS_STAGED_CHANGED');
    if(r.preimage_sha256===null)check(f.backup_path===null&&!fs.existsSync(at(ctx.root,r.path)),'KRM_G108_ASSETS_PREIMAGE_CHANGED');
    else check(sameHash(hash(at(ctx.root,r.path)),r.preimage_sha256)&&sameHash(hash(at(ctx.root,f.backup_path)),r.preimage_sha256),'KRM_G108_ASSETS_PREIMAGE_CHANGED');
  }
  writeNew(at(ctx.txRoot,assetsAttempt),{schema_version:'krm-g108-assets-reissue-attempt-v1',transaction_id:ctx.transactionId,
    lease_id:base.lease_id,fencing_generation:base.fence,bundle_sha256:ctx.bundleHash,owner_task_id:base.owner,
    executor_claim:claim,admitted_tooling:ctx.g108RecoveryTooling,original_intent:reference(ctx.root,at(ctx.txRoot,'stages/assets.intent.json')),
    preserved,max_attempts:1,dashboard:proof,claimed_at:now()});
  fs.renameSync(at(ctx.txRoot,'payload/assets'),at(ctx.txRoot,preserved));
  return intent;
}

const closurePins=ctx=>ctx.testMode?ctx.g108TestClosure:G108_CLOSURE;
export const isG108AssetsContinuation=ctx=>isG108AssetsRecovery(ctx)&&ctx.g108RecoveryTooling?.closure_parent===G108_CLOSURE_PARENT;
function qualifiedG108Dashboard(ctx,refs=[]){
  const c=closurePins(ctx),r=ctx.testMode?ctx.g108TestReconcile:G108_DASHBOARD_RECONCILE_RETRY;
  for(const [name,sha] of [[c.qualified,c.qualified_sha256],[c.admission,c.admission_sha256]]){
    const ref=reference(ctx.root,at(ctx.txRoot,name));check(sameHash(ref.sha256,sha),'KRM_G108_QUALIFIED_CHANGED');refs.push(ref);
  }
  const q=read(at(ctx.txRoot,c.qualified));
  check(q.schema_version==='krm-g108-qualified-live-reconciliation-v1'&&q.transaction_id===ctx.transactionId&&q.lease_id===ctx.lease.lease_id&&
    q.fencing_generation===ctx.lease.fencing_generation&&sameHash(q.bundle_sha256,ctx.bundleHash)&&sameHash(q.admission_sha256,c.admission_sha256)&&
    q.result==='CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES'&&q.formal_caller_proof==='UNPROVEN'&&q.no_lifecycle_action===true&&q.assets_complete===false&&
    q.request_instance==='CURRENT_REQUEST_INSTANCE_ABSENT'&&q.caller_job_observation?.status==='NOT_FOUND'&&q.caller_job_observation.win32_error===2&&
    equal(q.generation,r.generation)&&q.dashboard_state?.sha256===r.state_sha256,'KRM_G108_QUALIFIED_REQUIRED');
  return q;
}
function claimG108RestoredAssets(ctx,observed,rows){
  const c=closurePins(ctx),p=assetsPins(ctx),base=g108Pins(ctx),r=ctx.testMode?ctx.g108TestDashboard:G108_DASHBOARD_RECOVERY;
  ctx.assertOwned();const j=read(at(ctx.txRoot,'journal.json')),claim=read(at(ctx.txRoot,'executor.lock.json'));
  check(ctx.lease.owner_task_id===base.owner&&ctx.lease.lease_id===base.lease_id&&ctx.lease.fencing_generation===base.fence&&
    ctx.lease.executor_sha===base.producer&&ctx.lease.release_manifest_digest===base.release_digest&&j.status==='READY'&&j.revision===7&&
    claim.pid===process.pid&&claim.transaction_id===ctx.transactionId,'KRM_G108_ASSETS_CONTINUITY_CHANGED');
  check(!fs.existsSync(at(ctx.txRoot,c.attempt))&&!fs.existsSync(at(ctx.txRoot,c.preserved))&&
    ['stages/assets.json','stages/web.intent.json','stages/web.json','payload/assets/deploy-receipt.json','abort/intent.json'].every(f=>!fs.existsSync(at(ctx.txRoot,f))),'KRM_G108_ASSETS_REPLAY_FORBIDDEN');
  const history=[];
  for(const [file,sha] of [...Object.entries(p.history).map(([f,h])=>[f.replace('payload/assets/','payload/assets.superseded-g108-1/'),h]),
    [assetsAttempt,c.prior_attempt_sha256],[r.failure,r.failure_sha256],['payload/assets/deploy-intent.json',p.history['payload/assets/deploy-intent.json']]]){
    const ref=reference(ctx.root,at(ctx.txRoot,file));check(sameHash(ref.sha256,sha),'KRM_G108_ASSETS_HISTORY_CHANGED');
    history.push({...ref,path:ref.path.replace('/payload/assets/','/'+c.preserved+'/')});
  }
  const intent=read(at(ctx.txRoot,'stages/assets.intent.json')),failed=read(at(ctx.txRoot,r.failure)),child=read(at(ctx.txRoot,'payload/assets/deploy-intent.json'));
  check(boundG108(ctx,intent)&&boundG108(ctx,failed)&&failed.phase==='assets'&&failed.result==='FAILED'&&failed.failure_phase==='DASHBOARD_START'&&
    failed.automatic_rollback_attempted===true&&failed.files.length===r.file_count&&equal(failed.files,child.files)&&
    failed.files_mutated.length===r.file_count&&equal([...failed.files_mutated].sort(),[...failed.files_restored].sort())&&
    new Set(failed.files_mutated).size===r.file_count&&equal([...failed.files_mutated].sort(),rows.map(f=>f.path).sort()),'KRM_G108_RESTORATION_UNPROVEN');
  // This predicate proves only unchanged Native generation and current preimage bytes.
  // The assets attempt did run and is recorded as RESTORED, never NOT_STARTED.
  check(nativeNotStarted(intent.expected,observed),'KRM_G108_ASSETS_RUNTIME_CHANGED');
  const proof=g108DashboardProof(ctx,'assets');
  check(['pid','started_at','executable_path','executable_sha256','parent_pid','account','in_any_job'].every(k=>observed.runtime.services?.dashboard?.[k]===proof.identity[k]),'KRM_G108_DASHBOARD_GENERATION_CHANGED');
  check(rows.length===child.files.length&&rows.length===observed.files.length,'KRM_G108_ASSETS_COVERAGE_CHANGED');
  for(let i=0;i<rows.length;i++){
    const row=rows[i],f=child.files[i];
    check(row.path===f.path&&sameHash(row.sha256,f.sha256)&&row.preimage_sha256===f.preimage_sha256&&observed.files[i].path===row.path&&
      observed.files[i].sha256===row.preimage_sha256&&sameHash(hash(at(ctx.txRoot,'payload/assets/staged/'+row.path)),row.sha256),'KRM_G108_ASSETS_PREIMAGE_CHANGED');
    if(row.preimage_sha256===null)check(f.backup_path===null&&!fs.existsSync(at(ctx.root,row.path)),'KRM_G108_ASSETS_PREIMAGE_CHANGED');
    else check(sameHash(hash(at(ctx.root,row.path)),row.preimage_sha256)&&sameHash(hash(at(ctx.root,f.backup_path)),row.preimage_sha256),'KRM_G108_ASSETS_PREIMAGE_CHANGED');
  }
  const source=at(ctx.txRoot,'payload/assets'),dest=at(ctx.txRoot,c.preserved),prefix=path.resolve(ctx.txRoot)+path.sep;
  check(path.resolve(source).startsWith(prefix)&&path.resolve(dest).startsWith(prefix)&&!fs.lstatSync(source).isSymbolicLink(),'KRM_G108_ASSETS_MOVE_SCOPE');
  writeNew(at(ctx.txRoot,c.attempt),{schema_version:'krm-g108-assets-restored-attempt-v1',transaction_id:ctx.transactionId,owner_task_id:base.owner,
    lease_id:base.lease_id,fencing_generation:base.fence,bundle_sha256:ctx.bundleHash,executor_claim:claim,admitted_tooling:ctx.g108RecoveryTooling,
    result:'RESTORED_PREIMAGES_VERIFIED',preserved:c.preserved,max_attempts:1,dashboard:proof,history,claimed_at:now()});
  fs.renameSync(source,dest);return intent;
}
export function g108RetainedStaging(ctx){
  check(isG108AssetsContinuation(ctx),'KRM_G108_STAGING_NOT_ADMITTED');const c=closurePins(ctx);
  return at(ctx.txRoot,c.preserved+'/staged');
}
