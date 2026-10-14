// Authority and dispatch admission only. Mutation remains in the existing KRM engines.
import fs from 'node:fs'; import {G145_CLOSURE,g145VerifierRef,validateG145ClosureAuthority} from './krm-g145-failed-closure.mjs';
import {GACHA_CLOSURE_PINS,GACHA_CLOSURE_ACTIONS,GACHA_CLOSURE_REF,validateGachaClosureAuthority} from './krm-gacha-predispatch-closure.mjs';
import path from 'node:path';
import {sameHash,stagesFor,adoptsStage,transactionPath,assertRoot,verifyReference,predecessorEvidence,predecessorLease,effectivePredecessor,G108_HUB_CORRECTION,BUNDLE_V2,verifyPredecessorObjects} from './krm-executor-contract.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sealReleaseData,validateReleaseData,canonical,dataHash,bytesHash,fixedExecutorIdentity,EXECUTOR_SCHEMA,RELEASE_SCHEMA} from './krm-release-data.mjs';
import {validateRebootAuthorization} from './krm-post-reboot-reconciliation.mjs';
import {G108_PINS,G108_RECOVERY_REF,validateG108Authority} from './krm-successor16-recovery.mjs';
import {effectivePredecessorInventoryHash,verifyAppliedForwardPredecessor} from './krm-rollover-admission.mjs';
import {HUNT_NATIVE_RECOVERY,HUNT_BOOT_RECOVERY,HUNT_POSTCOPY_RECOVERY,HUNT_RUNNING_RECOVERY} from './krm-executor-contract.mjs';
import {CF970,CF970_SCHEMA,validateCF970Continuation} from './krm-hunt-cf970-continuation.mjs';
import {toolingRefForRelease,assertHp60Release,hp60ToolingAuthority} from './krm-hp60-successor.mjs';
import {timedSync} from './krm-timing.mjs';
import {validateToolingContinuation,toolingContinuationFacts,headPublished,verifyToolingContinuationRecord,assertContinuationRetainedTooling} from './krm-tooling-continuation.mjs';

export const G108_SERVICE_ROLLBACK=Object.freeze({
  transaction_id:'G108_SERVICE_INDEX_20261006_bfd4c1a',owner:'G8L-108',
  producer:'2efbcd34d8361931cb573265c7bf8b62de53cc2e',
  producer_fingerprint:'24E998A6402581709BB16BA6B70A14FC56E10382C8E2D55DDDAD337347C22A6D',
  bundle_sha256:'5950449BE2C79E5DC3E03A04FFA5A375563EFC5BEA294F05F46B08CE7B670CC0',
  release_digest:'C3F98B89EE73907F1E945FD9DC21CE8773AA818BFF52AF0D17BADB1C6D07D868',
  release_sha256:'A22D58559BD8FBC191FAD4A64E172986A5EA48C052A9DAD0B96B798D44B5997E',
  handoff_sha256:'2B2553A58986173578F902FFDD181DF02D250813A06ABB6E8AA80CDEBA77D1EF',
});
export const G108_SERVICE_ROLLBACK_PATHS=Object.freeze([
  'ops/ro-stack/krm-successor-contract.mjs','ops/ro-stack/krm-rollover-admission.mjs',
  'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-v2-authority.mjs',
  'ops/ro-stack/krm-rollover.mjs','ops/ro-stack/krm-executor-contract.mjs',
  'ops/ro-stack/tests/test-krm-native-rollback-coverage.mjs',
  'ops/ro-stack/krm-authority-adapter.mjs','ops/ro-stack/tests/test-krm-authority-adapter.mjs',
  'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/tests/test-krm-g108-sql4-recovery.mjs',
  'ops/ro-stack/deploy-native-candidate.mjs','ops/ro-stack/native-runtime-adapter.ps1',
]);
export function validateG108ServiceRollbackAuthority(d,authority,facts) {
  const p=G108_SERVICE_ROLLBACK,a=authority.release_admissions?.[p.transaction_id]?.rollback_continuation;
  requireFact(a?.schema_version==='g108-service-rollback-continuation-v1'&&same(a.original,p)&&
    d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
    d.cutover.executor_exact_sha===p.producer&&d.cutover.bundle_sha256===p.bundle_sha256&&
    d.executor.sha256===p.producer_fingerprint,'SERVICE_ROLLBACK_ORIGINAL');
  requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
    facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&facts.clean===true&&
    facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,
    'SERVICE_ROLLBACK_EXECUTOR');
  return a;
}
// One retained handoff only. The original release and sealed bundle stay immutable.
export function verifyG108ServiceRollbackTooling({bundle,bundleHash,root,toolingRoot,executorFiles,hashFile}) {
  const p=G108_SERVICE_ROLLBACK,dir=path.join(root,'.local/ro-stack/krm-transactions',p.transaction_id);
  requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&
    bundle.owner_task_id===p.owner,'SERVICE_ROLLBACK_BUNDLE');
  const bytes=fs.readFileSync(path.join(dir,'release-data.json'));
  requireFact(bytesHash(bytes)===p.release_sha256&&
    bytesHash(fs.readFileSync(path.join(dir,'handoff.intent.json')))===p.handoff_sha256,'SERVICE_ROLLBACK_HANDOFF');
  const identity=canonicalLiveAuthority(JSON.parse(bytes));
  requireFact(identity.service_rollback_continuation,'SERVICE_ROLLBACK_AUTHORITY_REQUIRED');
  const changed=git('diff','--name-only',p.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
  requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT)&&
    same(changed,[...G108_SERVICE_ROLLBACK_PATHS].sort()),'SERVICE_ROLLBACK_SOURCE_SCOPE');
  requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i]&&(G108_SERVICE_ROLLBACK_PATHS.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
    bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
    'SERVICE_ROLLBACK_RETAINED_TOOLING');
  return identity;
}

// PC_G111_ASSETS_ONE_SHOT_REISSUE_20261007: the sealed G111 release keeps its
// original producer 857ed13c; one exact executor continuation may resume it.
export const G111_ASSETS_CONTINUATION=Object.freeze({
  transaction_id:'G111_RAINBOW_WORLD_MAP_20261007_b0a7938',owner:'G8L-111',
  producer:'857ed13c25d577f563d95be183fab73cf567f048',
  producer_fingerprint:'D1344471E36D9C8428DA9D6EB0CB293E120CD6E575ABCC1C7D46466E97EB8A75',
  bundle_sha256:'5C6909780CCDD242E1A3EBAE15B5B14A719B2517A9208E737E322768F092D2E2',
  release_digest:'90F1B52BC88B129562C90B960AE3CBA8A2B5B7909855BC0905CF1F37CF1B015F',
  release_sha256:'98038201A515289F99BA89AE7B5EBF4D57B62B6760D123A219937BA44ACBFE86',
  handoff_sha256:'22EBA5FEF9921D9A607021B83A0A7F15D527AB08A960ACF425A48C88EB8CDBFE',
});
export const G111_ASSETS_CONTINUATION_PATHS=Object.freeze([
  'ops/ro-stack/deploy-dashboard-manifest.ps1','ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-v2-authority.mjs',
  'ops/ro-stack/tests/test-krm-dashboard-stop-generation.mjs',
  'ops/ro-stack/tests/test-krm-release-executor.mjs',
  'ops/ro-stack/tests/test-krm-g111-assets-continuation.mjs','ops/ro-stack/tests/test-krm-rollover-binary-history.mjs',
]);
export const G111B_CLOSURE_CONTINUATION=Object.freeze({
  transaction_id:'G111B_WORLD_MAP_FOLLOWUP_20261007_3316c7e3',owner:'G8L-111',
  producer:'cc7f6f66b9e95b1e9ed1e8505b650e50c0bd5888',
  producer_fingerprint:'9FE479A007283BBC5454FC6446FB8762898F47C2A8FF17CE33987C6C71D25618',
  bundle_sha256:'A6A9CA06833050AE69AED8FD916657409E4908BED3AAF47ABDAD3728437488D9',
  release_digest:'2BA74EED5D46E64D6177EDA82649FF291C62A8B97E7A669D3B7D9C66A305A699',
  release_sha256:'8227AF5F527883A341BFA8774E5631FCFA9E284B6D7F1BDCC4FA49C2B6B1B2C6',
  handoff_sha256:'839ADF63D3F7F7CD1D6D01542BAC7DEA51577125684E7D3E6D905D97E790FD01',
});
export const G111B_CLOSURE_PATHS=Object.freeze([
  'ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/tests/test-krm-release-executor.mjs'
]);
export const G112_CLOSURE_CONTINUATION=Object.freeze({
  transaction_id:'G112_HUB_SUPPLY_20261007_4259c5ff',owner:'G8L-112',
  producer:'0ef1893dc9196f4028faa9a042702bf459c975bf',
  producer_fingerprint:'F7F9BD0456F97432B33709D700EBFCB0AA8DC2CEE2D005E0B7B34E8CD32A1F34',
  bundle_sha256:'51B6D9C3EBD3CAE9C28E6D90FEABD30FA1161A457AB585AA07BBCB1DE0786BF6',
  release_digest:'1778410E5572792C9947A6A1FDC5BEEF7D559790068D57DEA9ADC39B31DCDE51',
  release_sha256:'EE366EFC30B2D2F1687B31CF7B6747780C51EE851D404FC9E21D3EF489D37E35',
  handoff_sha256:'CB3E22EBF77E7DB531286A46FFDFD5BF241139414E26A3881B392AD51D129663',
});
export const G112_CLOSURE_PATHS=Object.freeze([
  'ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/tests/test-krm-g112-closure.mjs'
]);
export const G106_CLOSURE_CONTINUATION=Object.freeze({
  transaction_id:'G106_PRESENTATION_20261007',owner:'G106_PRESENTATION_INTEGRATION_20261007',
  producer:'d59bdf8cc79b34bf6cba112eeb1383163c1aefba',
  producer_fingerprint:'AA2E9002333B65B134D942B2C0075027BB805AA4DB293BA69E3D7AFE3568D16B',
  bundle_sha256:'3C7F008A9C98B15EB2B6E6DF688194DEE7A7AF072D7D0B530D17DEC625331209',
  release_digest:'62A92ECCC34C4BBBC8477A8BFAC9D148F817011B64E32C7CC2BF60812AB70CD8',
  release_sha256:'C251740EB44B6B7CA6EAC70796D208041BC57E6B3C8F0D08BB560C19F9E5564D',
  handoff_sha256:'6F5F767D8A5D3D74045EE3C906DEAC38FB21ED177352D6110B814742A6EA65B7'
});
export const G106_CLOSURE_PATHS=Object.freeze([
  'ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/tests/test-krm-g106-closure.mjs',
  'docs/CURRENT_STATUS.md','docs/debugging/g106-release-consumer-registry.json'
]);
export function assertG111BClosureAction(identity,action){
  if(identity?.gacha_recovery){requireFact(GACHA_CLOSURE_ACTIONS.includes(action),'GACHA_CLOSURE_ACTION');return;}
  if(identity?.acceptance_continuation){requireFact(ACCEPTANCE_ACTIONS.includes(action),'ACCEPTANCE_CONTINUATION_ACTION');return;}
  if(identity?.hunt_repair_continuation){requireFact([...HUNT_REPAIR_ACTIONS,'rollover','mutation-entry'].includes(action),'HUNT_REPAIR_ACTION');return;}
  if(identity?.hunt_recovery){requireFact(['postapply-precheck','close-failed'].includes(action),'HUNT_RECOVERY_CLOSURE_ONLY');return;}
  requireFact((!identity?.g111b_technical_closure&&!identity?.g112_technical_closure&&!identity?.g106_technical_closure&&!identity?.g105_technical_closure&&!identity?.hunt_technical_closure&&!identity?.refine_technical_closure)||['health','acceptance','finalize'].includes(action),'G111B_CLOSURE_ONLY');
}
export function validateG111AssetsContinuationAuthority(d,authority,facts) {
  const g106=d.release_id===G106_CLOSURE_CONTINUATION.transaction_id;
  const g112=d.release_id===G112_CLOSURE_CONTINUATION.transaction_id;
  const closure=g112||d.release_id===G111B_CLOSURE_CONTINUATION.transaction_id;
  const p=g106?G106_CLOSURE_CONTINUATION:g112?G112_CLOSURE_CONTINUATION:closure?G111B_CLOSURE_CONTINUATION:G111_ASSETS_CONTINUATION,a=authority.release_admissions?.[p.transaction_id]?.executor_continuation;
  requireFact(a?.schema_version===(g106?'g106-technical-closure-continuation-v1':g112?'g112-technical-closure-continuation-v1':closure?'g111b-technical-closure-continuation-v1':'g111-assets-executor-continuation-v1')&&same(a.original,p)&&
    d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
    d.cutover.executor_exact_sha===p.producer&&d.cutover.bundle_sha256===p.bundle_sha256&&
    d.executor.sha256===p.producer_fingerprint,'G111_CONTINUATION_ORIGINAL');
  requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
    facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&facts.clean===true&&
    facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,
    'G111_CONTINUATION_EXECUTOR');
  return a;
}
// Bundle-open counterpart: only the declared paths may differ from the producer.
export function verifyG111AssetsContinuationTooling({bundle,bundleHash,root,toolingRoot,executorFiles,hashFile}) {
  const g106=sameHash(bundleHash,G106_CLOSURE_CONTINUATION.bundle_sha256);
  const g112=sameHash(bundleHash,G112_CLOSURE_CONTINUATION.bundle_sha256);
  const closure=g112||sameHash(bundleHash,G111B_CLOSURE_CONTINUATION.bundle_sha256);
  const p=g106?G106_CLOSURE_CONTINUATION:g112?G112_CLOSURE_CONTINUATION:closure?G111B_CLOSURE_CONTINUATION:G111_ASSETS_CONTINUATION,
    paths=g106?G106_CLOSURE_PATHS:g112?G112_CLOSURE_PATHS:closure?G111B_CLOSURE_PATHS:G111_ASSETS_CONTINUATION_PATHS,
    dir=path.join(root,'.local/ro-stack/krm-transactions',p.transaction_id);
  requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&
    bundle.owner_task_id===p.owner,'G111_CONTINUATION_BUNDLE');
  const bytes=fs.readFileSync(path.join(dir,'release-data.json'));
  requireFact(bytesHash(bytes)===p.release_sha256&&
    bytesHash(fs.readFileSync(path.join(dir,'handoff.intent.json')))===p.handoff_sha256,'G111_CONTINUATION_HANDOFF');
  const identity=canonicalLiveAuthority(JSON.parse(bytes));
  requireFact(g106?identity.g106_technical_closure:g112?identity.g112_technical_closure:closure?identity.g111b_technical_closure:identity.g111_assets_continuation,'G111_CONTINUATION_AUTHORITY_REQUIRED');
  const changed=git('diff','--name-only',p.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
  requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT)&&
    same(changed,[...paths].sort()),'G111_CONTINUATION_SOURCE_SCOPE');
  requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i]&&(paths.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
    bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
    'G111_CONTINUATION_RETAINED_TOOLING');
  return identity;
}

// Exact unstarted G105 admission uses canonical authority before prepare; producer bytes stay sealed.
export const G105_UNSTARTED_CONTINUATION=Object.freeze({
 transaction_id:'G105_DROP_ZENY_20261007',owner:'G105_DROP_ZENY_INTEGRATION_20261007',
 producer:'a41f368e3581e8f21c858b7356f219101154df43',
 producer_fingerprint:'282B491E95A606D8FA164E4B35BFBDD994191F3EF371F1911B23E66B4D7C2BB4',
 bundle_sha256:'62476592D07FC81D95804CC9577F8A96B8DEB21CD85A189B9ECD7347900071C0',
 producer_release_sha256:'8711DEC82C953A1CF807B91666036EA35838115765C90BFA17153BAD69E2BDBD',
 release_digest:'5B9BA5862161C200DD302EF0CE54A9FCE912E7BDED5D0606D556AB08095F89E4'
});
export const G105_CONTINUATION_PATHS=Object.freeze([
 'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-v2-authority.mjs',
 'ops/ro-stack/tests/test-krm-g112-release-consumers.mjs',
 'ops/ro-stack/tests/test-krm-g105-continuation.mjs','docs/debugging/g105-release-consumer-registry.json'
]);
export const G105_CLOSURE_AUTHORIZATION=Object.freeze({
 authorization_id:'PC_G105_TECHNICAL_CLOSURE_PREP_20261007',
 lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:24,
 authority_parent:'588fd019a591bc728c3fdc2df7feddaee555742b',actions:['health','acceptance','finalize']
});
export const G105_CLOSURE_PATHS=Object.freeze([...G105_CONTINUATION_PATHS,
 'ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-executor.mjs',
 'ops/ro-stack/tests/test-krm-g105-closure.mjs']);
export function validateG105ContinuationAuthority(d,authority,facts){
 const p=G105_UNSTARTED_CONTINUATION,a=authority.release_admissions?.[p.transaction_id]?.executor_continuation;
 const closure=a?.schema_version==='g105-closure-executor-continuation-v1';
 if(closure)requireFact(same(a.closure,G105_CLOSURE_AUTHORIZATION),'G105_CLOSURE_AUTHORIZATION');
 requireFact((closure||a?.schema_version==='g105-unstarted-executor-continuation-v1')&&same(a.original,p)&&
  d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
  d.cutover.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&
  d.executor.sha256===p.producer_fingerprint,'G105_CONTINUATION_ORIGINAL');
 requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
  facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&facts.clean===true&&
  facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,'G105_CONTINUATION_EXECUTOR');
 requireFact(same(a.changed_paths,[...(closure?G105_CLOSURE_PATHS:G105_CONTINUATION_PATHS)].sort())&&same(facts.g105_changed_paths,a.changed_paths)&&
  hex(a.diff_sha256,64)&&facts.g105_diff_sha256===a.diff_sha256,'G105_CONTINUATION_SOURCE_SCOPE');
 return a;
}
export function g105ReleaseFromSealed(bundle,bundleHash,producerRelease){
 const p=G105_UNSTARTED_CONTINUATION;
 requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&bundle.owner_task_id===p.owner&&
  sameHash(bundle.producer_binding?.release?.sha256,p.producer_release_sha256),'G105_CONTINUATION_BUNDLE');
 const body=structuredClone(producerRelease);
 Object.assign(body.cutover,{bundle_sha256:bundleHash,sql_identity:dataHash(bundle.sql),config_identity:dataHash(bundle.config||[]),
  mutation_scope:[...new Set(stagesFor(bundle).filter(s=>!adoptsStage(bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort()});
 body.cutover.rollback.preimages_sha256=dataHash(bundle.rollback);
 const d=sealReleaseData(body);requireFact(d.digest===p.release_digest,'G105_CONTINUATION_RELEASE');return d;
}
export function assertG105RetainedTooling(bundle,executorFiles,hashFile,closure=false){
 const paths=closure?G105_CLOSURE_PATHS:G105_CONTINUATION_PATHS;
 requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
  r.path===executorFiles[i]&&(paths.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
  bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
  bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
  'G105_CONTINUATION_RETAINED_TOOLING');return true;
}
export function verifyG105ContinuationTooling({bundle,bundleHash,producerRelease,toolingRoot,executorFiles,hashFile}){
 requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'G105_CONTINUATION_ROOT');
 const d=g105ReleaseFromSealed(bundle,bundleHash,producerRelease);
 const identity=canonicalLiveAuthority(d);requireFact(identity.g105_unstarted_continuation||identity.g105_technical_closure,'G105_CONTINUATION_AUTHORITY_REQUIRED');
 assertG105RetainedTooling(bundle,executorFiles,hashFile,!!identity.g105_technical_closure);return identity;
}


// HUNT_SETTINGS_V3 R1 technical closure: sealed producer 20d80689 stays bound;
// the closure executor may differ only in the listed paths.
export const HUNT_CLOSURE_CONTINUATION=Object.freeze({
 transaction_id:'HUNT_SETTINGS_V3_20261007',owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
 producer:'20d80689861d2a8c1dccee9e54052dcc91f98b0c',
 producer_fingerprint:'CD18FA0C64963ACEF864D976B228C3D45291C85B17F3CFC1EC91A107B1BCF910',
 bundle_sha256:'9F5AEEA42A611A32156ACB95DDCC9B55DC4A8B2D47C0E03010DEAD7E0F1E14B3',
 producer_release_sha256:'1506EE78B1FACC89088BEE90568148CB6079DC64CAB0A34F69EAA99A4665BFBC',
 release_digest:'9561DA41F6796B674E298A3744590BEBB212ABF6F3D0616B59B21728A36C5227'
});
export const HUNT_CLOSURE_AUTHORIZATION=Object.freeze({
 authorization_id:'PC9_HUNT_R1_TRUTHFUL_CLOSURE_CONTINUE_20261008',
 lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:25,
 authority_parent:'f9bccb644d06c789a48f4acff2ad586f9c3ccce5',actions:['health','acceptance','finalize']
});
export const HUNT_CLOSURE_PATHS=Object.freeze([
 'docs/debugging/hunt-release-consumer-registry.json','ops/ro-stack/krm-executor-contract.mjs',
 'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-v2-authority.mjs',
 'ops/ro-stack/tests/test-krm-hunt-closure.mjs']);
export function validateHuntClosureAuthority(d,authority,facts){
 const p=HUNT_CLOSURE_CONTINUATION,a=authority.release_admissions?.[p.transaction_id]?.executor_continuation;
 requireFact(a?.schema_version==='hunt-closure-executor-continuation-v1'&&same(a.original,p)&&same(a.closure,HUNT_CLOSURE_AUTHORIZATION)&&
  d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
  d.cutover.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&
  d.executor.sha256===p.producer_fingerprint,'HUNT_CLOSURE_ORIGINAL');
 requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
  facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&facts.clean===true&&
  facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,'HUNT_CLOSURE_EXECUTOR');
 requireFact(same(a.changed_paths,[...HUNT_CLOSURE_PATHS].sort())&&same(facts.hunt_changed_paths,a.changed_paths)&&
  hex(a.diff_sha256,64)&&facts.hunt_diff_sha256===a.diff_sha256,'HUNT_CLOSURE_SOURCE_SCOPE');
 return a;
}
export function huntReleaseFromSealed(bundle,bundleHash,producerRelease){
 const p=HUNT_CLOSURE_CONTINUATION;
 requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&bundle.owner_task_id===p.owner&&
  sameHash(bundle.producer_binding?.release?.sha256,p.producer_release_sha256),'HUNT_CLOSURE_BUNDLE');
 const body=structuredClone(producerRelease);
 Object.assign(body.cutover,{bundle_sha256:bundleHash,sql_identity:dataHash(bundle.sql),config_identity:dataHash(bundle.config||[]),
  mutation_scope:[...new Set(stagesFor(bundle).filter(s=>!adoptsStage(bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort()});
 body.cutover.rollback.preimages_sha256=dataHash(bundle.rollback);
 const d=sealReleaseData(body);requireFact(d.digest===p.release_digest,'HUNT_CLOSURE_RELEASE');return d;
}
export function verifyHuntClosureTooling({bundle,bundleHash,producerRelease,toolingRoot,executorFiles,hashFile}){
 requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'HUNT_CLOSURE_ROOT');
 const d=huntReleaseFromSealed(bundle,bundleHash,producerRelease);
 const identity=canonicalLiveAuthority(d);requireFact(identity.hunt_technical_closure,'HUNT_CLOSURE_AUTHORITY_REQUIRED');
 requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
  r.path===executorFiles[i]&&(HUNT_CLOSURE_PATHS.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
  bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
  bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
  'HUNT_CLOSURE_RETAINED_TOOLING');
 return identity;
}

// One already sealed repair bundle may use its independently admitted reader fix.
export const HUNT_REPAIR_CONTINUATION=Object.freeze({
 transaction_id:'HUNT_SETTINGS_V3_R2_REPAIR_20261009',owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
 producer:'1ddebc7758d5ed60514aed671e8a857a6c7101ba',
 producer_fingerprint:'15698A25AE3B46E791B33FB7A784E644B16DF13AF9E406D0CA5C3B352D4E2C8D',
 bundle_sha256:'2708C3C7BECA8C73A078906F41F4C750579E31BB6D211BE92808D3DB72BEE576',
 producer_release_sha256:'60FF104DC381003CD800663732F8BA79B24A6FCCBD1CBDB60F5EF4603C28E880',
 release_sha256:'9FF14CAC1F177901B88EE4FA9FC5D440763B2750F8E45B501B9084A0E3D50069',
 release_digest:'AEA3F38BDA1B41037563D27BB1F0935133FCE6151657B762289471FCF3FE6277'
});
export const HUNT_REPAIR_PATHS=Object.freeze([
 'ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-v2-authority.mjs',
 'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/native-runtime-adapter.ps1','ops/ro-stack/deploy-native-candidate.mjs',
 'ops/ro-stack/krm-authority-adapter.mjs','ops/ro-stack/krm-dashboard-phase.ps1',
 'ops/ro-stack/krm-release-data.mjs','ops/ro-stack/runtime-procdump-sidecar.lib.ps1',
 'ops/ro-stack/tests/test-runtime-procdump-sidecar.ps1','ops/ro-stack/tests/test-hunt-system-attach.ps1',
 'ops/ro-stack/tests/test-krm-hunt-native-recovery.mjs',
 'ops/ro-stack/tests/test-krm-rollover-binary-history.mjs','ops/ro-stack/tests/test-krm-hunt-repair-continuation.mjs',
 'ops/ro-stack/krm-scoped-native-build.mjs','ops/ro-stack/tests/test-krm-hunt-scoped-build.mjs',
 'ops/ro-stack/krm-private-asset-gate.mjs','ops/ro-stack/tests/test-krm-retirement-admission.mjs',
 'ops/ro-stack/krm-rollover-admission.mjs','ops/ro-stack/tests/test-krm-rollover-admission.mjs','ops/ro-stack/krm-rollover.mjs'
]);
export const HUNT_REPAIR_ACTIONS=Object.freeze(['precheck','admit','apply','health','acceptance','finalize']);
export function validateHuntRepairAuthority(d,authority,facts,action){
 const p=HUNT_REPAIR_CONTINUATION,a=authority.release_admissions?.[p.transaction_id]?.executor_continuation;
 requireFact(a?.schema_version==='hunt-repair-executor-continuation-v1'&&same(a.original,p)&&
  a.authorization_id===HUNT_RUNNING_RECOVERY.authorization_id&&same(a.running_recovery,HUNT_RUNNING_RECOVERY)&&same(a.postcopy_recovery,HUNT_POSTCOPY_RECOVERY)&&same(a.boot_recovery,HUNT_BOOT_RECOVERY)&&same(a.native_recovery,HUNT_NATIVE_RECOVERY)&&same(a.actions,HUNT_REPAIR_ACTIONS)&&
  d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
  d.cutover.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&
  d.executor.sha256===p.producer_fingerprint,'HUNT_REPAIR_ORIGINAL');
 requireFact(action===undefined||HUNT_REPAIR_ACTIONS.includes(action),'HUNT_REPAIR_ACTION');
 requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
  authority.executor_fingerprint===a.fingerprint&&facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&
  facts.clean===true&&facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,'HUNT_REPAIR_EXECUTOR');
 requireFact(same(a.changed_paths,[...HUNT_REPAIR_PATHS].sort())&&same(facts.hunt_repair_changed_paths,a.changed_paths)&&
  hex(a.diff_sha256,64)&&facts.hunt_repair_diff_sha256===a.diff_sha256,'HUNT_REPAIR_SOURCE_SCOPE');
 return a;
}
export function huntRepairReleaseFromSealed(bundle,bundleHash,producerRelease){
 const p=HUNT_REPAIR_CONTINUATION;
 requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&bundle.owner_task_id===p.owner&&
  sameHash(bundle.producer_binding?.release?.sha256,p.producer_release_sha256),'HUNT_REPAIR_BUNDLE');
 const body=structuredClone(producerRelease);
 body.cutover={schema_version:'krm-canonical-cutover-v2',product_version:p.transaction_id,executor_exact_sha:p.producer,
  bundle_sha256:bundleHash,sql_identity:dataHash(bundle.sql),config_identity:dataHash(bundle.config||[]),web_overlay_chain:[],
  mutation_scope:[...new Set(stagesFor(bundle).filter(s=>!adoptsStage(bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),
  rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(bundle.rollback)}};
 const d=sealReleaseData(body);requireFact(d.digest===p.release_digest,'HUNT_REPAIR_RELEASE');return d;
}
export function assertHuntRepairRetainedTooling(bundle,executorFiles,hashFile){
 requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
  r.path===executorFiles[i]&&(HUNT_REPAIR_PATHS.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
  bundle.abort_tooling?.length===2&&['krm-abort.mjs','krm-abort-lineage.mjs'].every((n,i)=>
   bundle.abort_tooling[i].path==='ops/ro-stack/'+n&&sameHash(hashFile(bundle.abort_tooling[i].path),bundle.abort_tooling[i].sha256))&&
  bundle.dashboard_ownership==='krm-dashboard-caller-ownership-v2'&&bundle.dashboard_caller_helper?.path==='ops/ro-stack/dashboard-caller-job.ps1'&&
  sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),'HUNT_REPAIR_RETAINED_TOOLING');
 return true;
}
export function verifyHuntRepairTooling({bundle,bundleHash,producerRelease,toolingRoot,executorFiles,hashFile}){
 requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'HUNT_REPAIR_ROOT');
 const d=huntRepairReleaseFromSealed(bundle,bundleHash,producerRelease),identity=canonicalLiveAuthority(d);
 requireFact(identity.hunt_repair_continuation,'HUNT_REPAIR_AUTHORITY_REQUIRED');
 assertHuntRepairRetainedTooling(bundle,executorFiles,hashFile);return identity;
}

// Exact refine data closure adopts immutable f83 producer bytes for closure actions only.
export const REFINE_CLOSURE_CONTINUATION=Object.freeze({
 transaction_id:'G105_REFINE_DROP_RESTORE_20261008',owner:'G105_REFINE_DROP_RESTORE_20261008',
 producer:'f83a03d18449352b2f4d754d5f4086e899398a33',
 producer_fingerprint:'61D36952F596E4EFA8A84224B7A17930292CBB8D24A17E0479FF6E549622182A',
 bundle_sha256:'3fb70e216460773e3d14bc897ab592682a4489fc9c5c3df49204ce343a93abb7',
 producer_release_sha256:'566F02987CE43D8F7A543621B69A517C0E3FE470590FA55AE5160568C9DC8796',
 release_digest:'F4966DC12051E8AB5DFECC9EB0E35AC1CC9B9DF6DA8B2DF6664A2362FE0CAACA'
});
export const REFINE_CLOSURE_AUTHORIZATION=Object.freeze({
 authorization_id:'PC9_G105_REFINE_TECHNICAL_CLOSURE_PREP_20261008',
 lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:26,
 authority_parent:'83be6da01628625e2608926dad4aac5ce84c120a',actions:['health','acceptance','finalize']
});
export const REFINE_CLOSURE_PATHS=Object.freeze([
 'ops/ro-stack/krm-executor-contract.mjs',
 'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-v2-authority.mjs',
 'ops/ro-stack/tests/test-krm-refine-closure.mjs']);
export function validateRefineClosureAuthority(d,authority,facts){
 const p=REFINE_CLOSURE_CONTINUATION,a=authority.release_admissions?.[p.transaction_id]?.executor_continuation;
 requireFact(a?.schema_version==='refine-closure-executor-continuation-v1'&&same(a.original,p)&&same(a.closure,REFINE_CLOSURE_AUTHORIZATION)&&
  d.release_id===p.transaction_id&&d.owner_task_id===p.owner&&d.digest===p.release_digest&&
  d.cutover.bundle_sha256===p.bundle_sha256&&d.cutover.executor_exact_sha===p.producer&&
  d.executor.sha256===p.producer_fingerprint,'REFINE_CLOSURE_ORIGINAL');
 requireFact(hex(a.executor_sha,40)&&a.executor_sha!==p.producer&&a.executor_sha===authority.tooling_sha&&
  facts.head===a.executor_sha&&facts.remote_tooling_sha===a.executor_sha&&facts.clean===true&&
  facts.repository===REPOSITORY&&hex(a.fingerprint,64)&&facts.fingerprint===a.fingerprint,'REFINE_CLOSURE_EXECUTOR');
 requireFact(same(a.changed_paths,[...REFINE_CLOSURE_PATHS].sort())&&same(facts.refine_changed_paths,a.changed_paths)&&
  hex(a.diff_sha256,64)&&facts.refine_diff_sha256===a.diff_sha256,'REFINE_CLOSURE_SOURCE_SCOPE');
 return a;
}
export function refineReleaseFromSealed(bundle,bundleHash,producerRelease){
 const p=REFINE_CLOSURE_CONTINUATION;
 requireFact(sameHash(bundleHash,p.bundle_sha256)&&bundle.tooling?.git_sha===p.producer&&bundle.owner_task_id===p.owner&&
  sameHash(bundle.producer_binding?.release?.sha256,p.producer_release_sha256),'REFINE_CLOSURE_BUNDLE');
 const body=structuredClone(producerRelease);
 Object.assign(body.cutover,{bundle_sha256:bundleHash,sql_identity:dataHash(bundle.sql),config_identity:dataHash(bundle.config||[]),
  mutation_scope:[...new Set(stagesFor(bundle).filter(s=>!adoptsStage(bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort()});
 body.cutover.rollback.preimages_sha256=dataHash(bundle.rollback);
 const d=sealReleaseData(body);requireFact(d.digest===p.release_digest,'REFINE_CLOSURE_RELEASE');return d;
}
export function verifyRefineClosureTooling({bundle,bundleHash,producerRelease,toolingRoot,executorFiles,hashFile}){
 requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'REFINE_CLOSURE_ROOT');
 const d=refineReleaseFromSealed(bundle,bundleHash,producerRelease);
 const identity=canonicalLiveAuthority(d);requireFact(identity.refine_technical_closure,'REFINE_CLOSURE_AUTHORITY_REQUIRED');
 assertRefineRetainedTooling(bundle,executorFiles,hashFile);
 return identity;
}

export function assertRefineRetainedTooling(bundle,executorFiles,hashFile){
 requireFact(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
  r.path===executorFiles[i]&&(REFINE_CLOSURE_PATHS.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
  bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
  bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
  'REFINE_CLOSURE_RETAINED_TOOLING');
 return true;
}

export const TOOLING_REF='refs/heads/codex/canonical-deployment-tooling-v2';
export const AUTHORITY_REF='refs/heads/codex/canonical-deployment-authority-v2';
export const AUTHORITY_PATH='docs/project-control/canonical-deployment-tooling-v2-authority.json';
export const REPOSITORY='https://github.com/amadiz1988-boop/terminal-arpg.git';
export const ACCEPTANCE_CONTINUATION_SCHEMA='krm-acceptance-executor-continuation-v1';
export const ACCEPTANCE_ACTIONS=Object.freeze(['health','acceptance','finalize']);
export const ACCEPTANCE_PATHS=Object.freeze(['ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-v2-authority.mjs',
  'ops/ro-stack/krm-release-bundle.mjs','ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/tests/test-krm-release-executor.mjs']);
const acceptanceContinuation=(d,a)=>a.release_admissions?.[d.release_id]?.executor_continuation;
export function validateAcceptanceContinuation(d,authority,facts,action){
  const x=acceptanceContinuation(d,authority);if(x?.schema_version!==ACCEPTANCE_CONTINUATION_SCHEMA)return null;
  const p=x.original,c=x.closure;
  requireFact(d.kind==='NATIVE_SUCCESSOR'&&p?.transaction_id===d.release_id&&p.owner_task_id===d.owner_task_id&&
    p.executor_sha===d.cutover.executor_exact_sha&&sameHash(p.fingerprint,d.executor.sha256)&&
    sameHash(p.bundle_sha256,d.cutover.bundle_sha256)&&p.release_digest===d.digest&&
    hex(p.authority_sha,40)&&hex(p.release_sha256,64)&&hex(p.producer_release_sha256,64),'ACCEPTANCE_CONTINUATION_ORIGINAL');
  requireFact(hex(x.executor_sha,40)&&x.executor_sha!==p.executor_sha&&authority.tooling_sha===x.executor_sha&&
    facts.head===x.executor_sha&&facts.remote_tooling_sha===x.executor_sha&&facts.clean===true&&facts.repository===REPOSITORY&&
    hex(x.fingerprint,64)&&sameHash(facts.fingerprint,x.fingerprint)&&sameHash(authority.executor_fingerprint,x.fingerprint),
    'ACCEPTANCE_CONTINUATION_EXECUTOR');
  requireFact(Array.isArray(x.changed_paths)&&x.changed_paths.length>0&&x.changed_paths.every(v=>ACCEPTANCE_PATHS.includes(v))&&
    same(x.changed_paths,[...new Set(x.changed_paths)].sort())&&same(facts.acceptance_changed_paths,x.changed_paths)&&
    hex(x.diff_sha256,64)&&sameHash(facts.acceptance_diff_sha256,x.diff_sha256),'ACCEPTANCE_CONTINUATION_SOURCE_SCOPE');
  const old=JSON.parse(facts.acceptance_original_authority_bytes),before=old.release_admissions?.[d.release_id],now=authority.release_admissions?.[d.release_id];
  requireFact(old.schema_version===authority.schema_version&&old.status==='ACTIVE'&&old.repository===authority.repository&&
    old.tooling_sha===p.executor_sha&&sameHash(old.executor_fingerprint,p.fingerprint)&&before?.executor_continuation===undefined&&
    same(before,Object.fromEntries(Object.entries(now).filter(([k])=>k!=='executor_continuation'))),'ACCEPTANCE_CONTINUATION_ADMISSION');
  requireFact(c&&path.isAbsolute(c.production_root)&&typeof c.lease_id==='string'&&c.lease_id.length>0&&
    Number.isSafeInteger(c.fencing_generation)&&c.fencing_generation>0&&Number.isSafeInteger(c.journal_revision)&&c.journal_revision>0&&
    same(c.allowed_actions,ACCEPTANCE_ACTIONS)&&(action===undefined||ACCEPTANCE_ACTIONS.includes(action)), 'ACCEPTANCE_CONTINUATION_ACTION');
  return x;
}
export function acceptanceReleaseFromSealed(bundle,bundleHash,producerRelease,releaseData){
  const d=validateCutover(releaseData),core=v=>Object.fromEntries(Object.entries(v).filter(([k])=>!['digest','cutover'].includes(k)));
  requireFact(same(core(producerRelease),core(d))&&d.owner_task_id===bundle.owner_task_id&&
    d.cutover.executor_exact_sha===bundle.tooling?.git_sha&&sameHash(d.cutover.bundle_sha256,bundleHash)&&
    d.cutover.sql_identity===dataHash(bundle.sql)&&d.cutover.config_identity===dataHash(bundle.config||[])&&
    d.cutover.rollback.preimages_sha256===dataHash(bundle.rollback)&&same(d.cutover.mutation_scope,
      [...new Set(stagesFor(bundle).filter(s=>!adoptsStage(bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort()),
    'ACCEPTANCE_CONTINUATION_SEALED_RELEASE');return d;
}
export function assertAcceptanceRetainedTooling(bundle,executorFiles,hashFile,changedPaths){
  requireFact(changedPaths.every(p=>ACCEPTANCE_PATHS.includes(p))&&bundle.executor_tooling?.length===executorFiles.length&&
    bundle.executor_tooling.every((r,i)=>r.path===executorFiles[i]&&(changedPaths.includes(r.path)||sameHash(hashFile(r.path),r.sha256)))&&
    bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>sameHash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&sameHash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),
    'ACCEPTANCE_CONTINUATION_RETAINED_TOOLING');return true;
}
export function verifyAcceptanceContinuationTooling({bundle,bundleHash,producerRelease,root,toolingRoot,executorFiles,hashFile}){
  requireFact(path.resolve(toolingRoot)===path.resolve(TOOL_ROOT),'ACCEPTANCE_CONTINUATION_ROOT');
  const releaseData=JSON.parse(fs.readFileSync(path.join(transactionPath(root,producerRelease.release_id),'release-data.json'),'utf8'));
  const d=acceptanceReleaseFromSealed(bundle,bundleHash,producerRelease,releaseData),identity=canonicalLiveAuthority(d),x=identity.acceptance_continuation;
  const tc=!x&&identity.tooling_continuation;
  if(tc){assertContinuationRetainedTooling(bundle,executorFiles,hashFile,tc.changed_paths);return identity;}
  requireFact(x&&bundle.tooling?.git_sha===x.original.executor_sha&&bundle.owner_task_id===x.original.owner_task_id&&
    sameHash(bundle.producer_binding?.release?.sha256,x.original.producer_release_sha256),'ACCEPTANCE_CONTINUATION_BUNDLE');
  assertAcceptanceRetainedTooling(bundle,executorFiles,hashFile,x.changed_paths);return identity;
}
export function assertAcceptanceContinuationState(ctx,tooling){
  const x=tooling?.acceptance_continuation;if(!x)return;
  const c=x.closure,tx=ctx.txRoot,j=JSON.parse(fs.readFileSync(path.join(tx,'journal.json'),'utf8'));
  requireFact(path.resolve(ctx.root)===path.resolve(c.production_root)&&ctx.transactionId===x.original.transaction_id&&
    ctx.lease.lease_id===c.lease_id&&ctx.lease.fencing_generation===c.fencing_generation&&j.status==='APPLIED'&&
    j.revision===c.journal_revision&&same(j.lease,ctx.lease)&&same(j.stages,c.stages)&&same(j.rollback,c.rollback)&&
    Object.keys(j.stages).length===stagesFor(ctx.bundle).length,'ACCEPTANCE_CONTINUATION_APPLIED_STATE');
  const base='.local/ro-stack/krm-transactions/'+ctx.transactionId+'/';
  const paths={journal:base+'journal.json',lease:'.local/ro-stack/production-deployment-lease/lease.json',
    pending:'.local/ro-stack/krm-successor.pending.json',state:'.local/ro-stack/production-deployment-state.json'};
  for(const [key,p]of Object.entries(paths)){requireFact(c.controls?.[key]?.path===p,'ACCEPTANCE_CONTINUATION_CONTROL_PATH');verifyReference(ctx.root,c.controls[key]);}
  for(const ref of [...Object.values(c.stages),c.rollback,c.handoff])verifyReference(ctx.root,ref);
  requireFact(c.handoff?.path===base+'handoff.complete.json'&&
    sameHash(bytesHash(fs.readFileSync(path.join(tx,'release-data.json'))),x.original.release_sha256)&&
    ['terminal.intent.json','final-receipt.json','closed.json','lease-released.json'].every(f=>!fs.existsSync(path.join(tx,f))),
    'ACCEPTANCE_CONTINUATION_TERMINAL_OR_RELEASE');
}
export function acceptanceVerifierIdentity(tooling){
  if(!tooling)return {};
  return {verifier_provenance:{schema_version:'krm-acceptance-verifier-v1',executor_sha:tooling.executor_sha,
    fingerprint:tooling.executor_fingerprint,authority_sha:tooling.authority_sha,authority_file_sha256:tooling.authority_file_sha256,
    continuation:tooling.acceptance_continuation??null,continuation_sha256:tooling.acceptance_continuation?dataHash(tooling.acceptance_continuation):null,
    ...(tooling.tooling_continuation?{tooling_continuation:tooling.tooling_continuation}:{})}};
}
export function validateAcceptanceVerifierProvenance(receipt,d,authority,authorityHash,facts,root=TOOL_ROOT){
  const p=receipt.verifier_provenance,tc=p?.tooling_continuation;
  if(tc){verifyToolingContinuationRecord(tc,d,root);requireFact(sameHash(p.fingerprint,tc.fingerprint),'ACCEPTANCE_VERIFIER_TOOLING_CONTINUATION');}
  const admission=authority.release_admissions?.[d.release_id];
  requireFact(authority.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&authority.repository===REPOSITORY&&
    admission?.status==='ACTIVE'&&admission.owner_task_id===d.owner_task_id&&admission.manifest_digest===d.digest,
    'ACCEPTANCE_VERIFIER_AUTHORITY');
  requireFact(p?.schema_version==='krm-acceptance-verifier-v1'&&hex(p.authority_sha,40)&&sameHash(p.authority_file_sha256,authorityHash)&&
    p.executor_sha===authority.tooling_sha&&sameHash(p.fingerprint,tc?tc.fingerprint:authority.executor_fingerprint), 'ACCEPTANCE_VERIFIER_PROVENANCE');
  const x=validateAcceptanceContinuation(d,authority,facts,'finalize');
  if(x)requireFact(same(p.continuation,x)&&sameHash(p.continuation_sha256,dataHash(x))&&
    receipt.transaction_id===x.original.transaction_id&&receipt.owner_task_id===x.original.owner_task_id&&
    receipt.lease_id===x.closure.lease_id&&receipt.fencing_generation===x.closure.fencing_generation&&
    sameHash(receipt.bundle.sha256,x.original.bundle_sha256),'ACCEPTANCE_VERIFIER_CONTINUATION');
  else {
    const cf970=validateCF970Continuation(d,authority,facts,'finalize');
    requireFact(p.continuation===null&&p.continuation_sha256===null&&p.executor_sha===(cf970?.executor_sha??d.cutover.executor_exact_sha)&&
      sameHash(p.fingerprint,cf970?.fingerprint??tc?.fingerprint??d.executor.sha256)&&(!cf970||receipt.transaction_id===d.release_id&&
      receipt.owner_task_id===d.owner_task_id&&sameHash(receipt.bundle?.sha256,CF970.bundle_sha256)),'ACCEPTANCE_VERIFIER_ORIGINAL');
  }
  return true;
}
// root defaults to the canonical tooling checkout; only isolated test-mode readers pass a temp repository.
export function verifyAcceptanceVerifierProvenance(receipt,d,root=TOOL_ROOT){
  const p=receipt.verifier_provenance;requireFact(p&&hex(p.authority_sha,40),'ACCEPTANCE_VERIFIER_PROVENANCE');
  const gitBytes=(...a)=>gitBytesAt(root,...a),git=(...a)=>gitBytesAt(root,...a).trim();
  const bytes=gitBytes('show',p.authority_sha+':'+AUTHORITY_PATH),a=hp60ToolingAuthority(d,JSON.parse(bytes)),x=acceptanceContinuation(d,a);
  const facts={repository:REPOSITORY,head:p.executor_sha,remote_tooling_sha:p.executor_sha,clean:true,fingerprint:p.fingerprint};
  if(acceptanceContinuation(d,a)?.schema_version===CF970_SCHEMA)Object.assign(facts,{
    cf970_changed_paths:git('diff','--name-only',CF970.producer,p.executor_sha).split(/\r?\n/).filter(Boolean).sort(),
    cf970_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',CF970.producer,p.executor_sha)),
    cf970_original_authority_bytes:gitBytes('show',CF970.authority_sha+':'+AUTHORITY_PATH)});
  if(x?.schema_version===ACCEPTANCE_CONTINUATION_SCHEMA)Object.assign(facts,{
    acceptance_changed_paths:git('diff','--name-only',x.original.executor_sha,p.executor_sha).split(/\r?\n/).filter(Boolean).sort(),
    acceptance_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',x.original.executor_sha,p.executor_sha)),
    acceptance_original_authority_bytes:gitBytes('show',x.original.authority_sha+':'+AUTHORITY_PATH)});
  return validateAcceptanceVerifierProvenance(receipt,d,a,bytesHash(bytes),facts,root);
}
export const TOOL_ROOT=fileURLToPath(new URL('../../',import.meta.url));
const requireFact=(ok,code)=>{if(!ok)throw Error('V2_'+code);};
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(x);
const same=(a,b)=>canonical(a)===canonical(b);
export const G104_MONITOR_SCOPE=Object.freeze({
  schema_version:'krm-g104-monitor-product-scope-v1',workline_id:'G8L-104',
  capability:'DEPLOYMENT_ACCELERATOR_V1',purpose:'SELF_DOGFOOD_MONITOR',
  product_paths:Object.freeze(['ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/admin/server-ops.css',
    'ops/ro-stack/dashboard/admin/server-ops.js','ops/ro-stack/dashboard/deployment-status-read-model.mjs'])
});
export function validateCutover(d){
  validateReleaseData(d);
  const c=d.cutover;
  requireFact(d.sources.web.ref.startsWith('refs/heads/'),'WEB_BRANCH_REQUIRED');
  requireFact(c&&c.schema_version==='krm-canonical-cutover-v2'&&
    Object.keys(c).every(k=>['schema_version','product_version','executor_exact_sha','sql_identity','config_identity',
      'web_overlay_chain','mutation_scope','rollback','bundle_sha256'].includes(k)),'CUTOVER_CONTRACT_REQUIRED');
  requireFact(typeof c.product_version==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(c.product_version)&&
    hex(c.executor_exact_sha,40)&&hex(c.sql_identity,64)&&hex(c.config_identity,64),'RELEASE_IDENTITIES_REQUIRED');
  requireFact(Array.isArray(c.web_overlay_chain)&&
    c.web_overlay_chain.every(o=>typeof o.transaction_id==='string'&&hex(o.final_receipt_sha256,64))&&
    new Set(c.web_overlay_chain.map(o=>o.transaction_id)).size===c.web_overlay_chain.length,'OVERLAY_CONTRACT');
  requireFact(Array.isArray(c.mutation_scope)&&c.mutation_scope.length>0&&
    new Set(c.mutation_scope).size===c.mutation_scope.length&&
    c.mutation_scope.every(x=>['WEB','NATIVE','ASSETS','SQL','CONFIG'].includes(x)),'MUTATION_SCOPE');
  if(d.kind==='WEB_PRIVATE_ADD')requireFact(same(c.mutation_scope,['WEB','ASSETS'])&&c.bundle_sha256===null,'WEB_PRIVATE_ADD_SCOPE');
  else if(d.kind==='WEB_ONLY')requireFact(same(c.mutation_scope,['WEB'])&&c.bundle_sha256===null,'WEB_ONLY_SCOPE');
  else requireFact(hex(c.bundle_sha256,64),'ADMITTED_BUNDLE_REQUIRED');
  requireFact(c.rollback&&same(Object.keys(c.rollback).sort(),['automatic_destructive_sql','preimages_sha256','strategy'])&&
    c.rollback.strategy==='EXACT_OWNED_PREIMAGES_RETAIN_SQL'&&c.rollback.automatic_destructive_sql===false&&
    hex(c.rollback.preimages_sha256,64),'ROLLBACK_CONTRACT');
  return d;
}
export const G106_RECOVERY=Object.freeze({schema_version:'g106-web-recovery-v1',
  transaction:'G106_WORLD_TREE_UI_20261008',owner:'WORLD_TREE_INSTANT_SWITCH_20261008',
  leaseId:'5311e753-6c60-47c5-a9e4-b722398701e4',fence:27,
  tooling:'b3295a7671a02261fbd968f9a24af6731e18388a',ui:'635f1385bb1ce728222523aeb099a0e028d6e0ba',
  fingerprint:'6AB3AD64C61DF8CC0612E871D8207B5D81C1C3B0077308F6C5C3DEC312EE753D',
  digest:'0C12CBEE7FA3703AF4ECCE9BF934CDA1F43ABF1A511B02A92CDF5472FCD5C53C',
  admission:'8411B5EC361EBC2CE966ABC9EAC687C2BEB591EAED3701ED037EF1076F830BE0',
  manifest:'017B6BE62DE0AE5A47F2CEA4B3672ADC63D03411A4DAB7697945FF6F9FF875FA',
  appliedJournal:'C925B94B88AFB4121363E51995ABCFB753192C5C4AD81F833A73B8B8BEAF2248',
  state:'602458D4EE01EBAA21FD6195C566CD19597DAAAA7AF52A0BBEDA703F954B4C54',
  applyReceipt:'96CF94D6F7B25FB8F3A568609BEEC54B9F786C06E3F3966EA97C33AE00F5DA24',
  product:'G105_REFINE_DROP_RESTORE_20261008',productFence:26,
  productReceipt:'954E96250332C33A0BEDA91B4FE708850920018CC51ED78B120EF99D4DB4FEFB',
  failureHashes:Object.freeze(['D17B7EEF6B244105247E369C6E7153913270291E45FF152943CABBD28D1C6F9E',
    '6909289754FCE93DBD7CED52C7F28F38E384F7CECF823A13920149C248B54AA6',
    '5FB2F20C77F39FD332D8365A46A3FA3ACD7585B41F0A0F3BA5D625914A81F2AF',
    '5E97D18B57CA657968B0F0C853FD01ED663BBA77932E4BEC2302D3D9AFFF954A'])});
// Exact failed HUNT batch; sealed producer and previous failed control stay immutable.
export const HUNT_RECOVERY=Object.freeze({
  "schema_version": "hunt-web-recovery-v1",
  "transaction": "HUNT_SETTINGS_V3_UIFIX_20261008",
  "owner": "HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1",
  "leaseId": "7a8bf139-0900-4296-9c07-afcb44b958ba",
  "fence": 28,
  "tooling": "ce9e302c511e8135ae400ca19f8f917ec8706186",
  "ui": "43634e51ea08d695b31265cd97f4cfc515d62050",
  "fingerprint": "F778852976AD9EE5CBA2DA477386A3726476269D5E8B494E86E22E58AF1188BD",
  "digest": "1C80B51920FEB7F7CEA6B15840ABA4BDB05783F80A61835F2587B2A5AB55C013",
  "admission": "3323703A347223A1EEE5EA652F2236BC77227F895E7385D8F40E57D81059D48C",
  "manifest": "3AEA71C712492C121AF4F99CA0D45B0AA22376491B1A67F0DFC3F18A84216A6A",
  "appliedJournal": "9DD13B0FF94C0ECF6A8D16CEFF16DAB29D23D523AE7ED6C1D420F728A534BECB",
  "state": "CA0178D7F688F28392864C083120F01B91AB0509EA9CC9C7AC4653D24EBFD9C0",
  "applyReceipt": "3AB859B6321A12FE1ED46311A1D5471C2C1CC0CDC318669DE00C0204C7418F24",
  "rollbackReceipt": "793DF07376B5430B040F960CDEAD01603CF25708AC7D3A3255023CF75B5B49A1",
  "product": "G105_REFINE_DROP_RESTORE_20261008",
  "productFence": 26,
  "productReceipt": "954E96250332C33A0BEDA91B4FE708850920018CC51ED78B120EF99D4DB4FEFB",
  "predecessor": {
    "transaction_id": "G106_WORLD_TREE_UI_20261008",
    "receipt": {
      "path": ".local/ro-stack/krm-transactions/G106_WORLD_TREE_UI_20261008/failed-closure/receipt.json",
      "sha256": "95cf2cb249d27d16c4de4e7ca7201cfebfaf9509555b262d1603a0530841201a"
    },
    "terminal_receipt": {
      "path": ".local/ro-stack/krm-transactions/G106_WORLD_TREE_UI_20261008/failed-closure/terminal.json",
      "sha256": "59cce1de29b0fa7cee09a125522206421ceca41d08d6c34828b8e8b89f9dee18"
    }
  },
  "control": {
    "transaction_id": "G106_WORLD_TREE_UI_20261008",
    "fence": 27,
    "revision": 4,
    "status": "FAILED_CLOSED",
    "receipt_sha256": "59cce1de29b0fa7cee09a125522206421ceca41d08d6c34828b8e8b89f9dee18"
  },
  "failureHashes": [
    "DFB8BB7531C010B9BA3365D84A86BAD4BCED65855C90A7564DA33C72716BBFFC",
    "924E4269E4E3C53CE3E73A95276D8950B47898E6B3FECD6FADCA02190FE442C8",
    "D6A4699F7662FA651118141CF1E4E4496D25C4B9224F339D5FC48D786F74ED58"
  ]
});
export const G114_RECOVERY=Object.freeze({"schema_version":"g114-f30-recovery-v1","transaction":"G114_WORLD_TREE_SERVICE_UI_20261009","owner":"HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1","leaseId":"ac841526-bd19-4d39-9e53-7c4b66f5cb70","fence":30,"tooling":"801b1110e6be8919b8e74cd0571cd46243f2ba9b","ui":"41578ca29a1c2ef37d664b36649dc07c10f5ddf8","fingerprint":"3AFFC05761CD1135C06BD08A5451A3A6558F695EBB6C02BCA2E31B457CF20E06","digest":"86695FD034D85CF8574AF4896A7F254B27F510B7E2CFAADCB6D15D1647056C75","admission":"C354883129828D4A460EC99A8059FD35BA909F42DE3CB67C28E44724196A19ED","manifest":"BE911952BD9A65F6E113CA15EBE3CBC99229454451925170C1C51D719D3E23BE","appliedJournal":"4F658E6CA8A726F9493EC79B41AFF3086C9D974EF550B707E8DC4AC6F3F950CC","state":"5958FE65F45EBBD2ECC7CF37E429A1331D8F5A5E93BF2A9F783AD243F1E1C9F2","applyReceipt":"6128618350B3CF366B3ED7CDF1DA8AD75661DCD00F2E74C1FC18E3A874B22D41","failureHashes":["AAB4E112625BE3BFC700EBB0B23D73C15B0AAF727768ED7ED22D3AFA3BFA012D"]});
export const G114_SERVICE=Object.freeze({"profile":"G114_F30_V1","directory":"recovery/g114-dashboard-service-1","previous":null,"failure":".local/ro-stack/dashboard/deploy-receipts/manifest-d0d407e355514310aa4f99f167cdfd7f/failure-cfc3638c35fd48f19e89ee422cc885bd.json","failureSha256":"AAB4E112625BE3BFC700EBB0B23D73C15B0AAF727768ED7ED22D3AFA3BFA012D","attemptSha256":"0A7C82602980BCEEBF93A7A0F9926BAF50257B829B8DAE32B86EF1D742D49A9E","dispatchSha256":"2C987EA60D08A26FE306C77851FB4E19F232C34CCE77A3BB27C8587E22502AF6","minDrainMs":600000,"maxAttempts":1,"watchdog":"DISABLED_BY_PC_DECISION","caller_helper_sha256":"B0BB77FD76DEBBCD30464B94401A94AD8B14652667D4D6E25F3C93A706BB401E","launch_helper_sha256":"CE26EFABBD4BD60278BEABB197BECBBB3574D824FF324CECE150075A68A586D1"});
export const G114_RECOVERY_ACTIONS=Object.freeze(['recover-dashboard','reconcile-dashboard','resume-rollback']);
export const G114_CLOSURE_ACTIONS=Object.freeze(['postapply-precheck','close-failed']);
export const G114_CLOSURE=Object.freeze({...G114_RECOVERY,...{"closure_schema_version":"g114-f30-failed-close-v1","closure_status":"ACTIVE","product":"HUNT_SETTINGS_V3_ONLY_20261009","productFence":29,"productReceipt":"67ECDDD23F4B3A2BF17E02363BCF5FEEFD32BE88703FD031C458AA16800B1B68","rollbackReceipt":"68B6296850F2F1C6C4EB0E1618E56C7BD3CD21127267197EE9703695C2CBE525","recoveryHistory":[{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/admission.json","sha256":"4A8DDA69EFABFED702D17650B90592CD6D2558F36F155B48CDD2B693E333D7C2"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/attempt.json","sha256":"257BDE787FC0E5EC8D2FB568E8E4D6D13385F767901EF44AEF1B1E2F644E00CD"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/launch-claim.json","sha256":"43870F737E39519284D7A04064DCED34CB94859220D7BA44A698AFC5E570866B"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/result.json","sha256":"88B96CF2338DF84EEA51418FE4DFB37ABB1A233311C9BE0F020D47636555EFA5"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/child-result.json","sha256":"23A0DF98BA708A35B7C5EA9535C91664AF1A68E76F4C9CAC0BC7D648F3E41732"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/reconciled.json","sha256":"43D90CA0C8FCDA872DCECE11229A139767AF47CEE5422A6462A3079914169664"},{"path":".local/ro-stack/dashboard/deploy-receipts/manifest-d0d407e355514310aa4f99f167cdfd7f/failure-cfc3638c35fd48f19e89ee422cc885bd.json","sha256":"AAB4E112625BE3BFC700EBB0B23D73C15B0AAF727768ED7ED22D3AFA3BFA012D"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/rollback.attempt.json","sha256":"0A7C82602980BCEEBF93A7A0F9926BAF50257B829B8DAE32B86EF1D742D49A9E"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/rollback.dispatch.json","sha256":"2C987EA60D08A26FE306C77851FB4E19F232C34CCE77A3BB27C8587E22502AF6"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/adoption.json","sha256":"2A10078176172F4C5B20D77BDA6CAD83BFBA5FAFC5A0FE5CB2E33C70CD6BD567"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/ownership.json","sha256":"8C2BCCF43340226246DF43D9F6A73E3B4426467E7C3959C119BA3EA932CD6413"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-interrupted-rollback-1/attempt.json","sha256":"AD435DCE2E20D7497DCF74357F34F8B0E9828CEC938256214BE16CDFA01F84A6"},{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-interrupted-rollback-1/dispatch.json","sha256":"5504CE6DFD2680E7D79414D66811DDCC1A09DD7D23B8B98B10C4264DA22164B0"}],"serviceAdmission":{"path":".local/ro-stack/krm-transactions/G114_WORLD_TREE_SERVICE_UI_20261009/recovery/g114-dashboard-service-1/admission.json","sha256":"4A8DDA69EFABFED702D17650B90592CD6D2558F36F155B48CDD2B693E333D7C2"},"serviceVerifier":{"sha":"05584fe725e82792a68d49c40b708df400c1e8ff","authority":"5a3d2861794234afca8e61712cf3106ef53ad050"}}});
export function validateG114RecoveryAuthority(d,authority,facts,action){
 const p=G114_RECOVERY,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
 const actions=x?.closure_continuation?[...G114_RECOVERY_ACTIONS,...G114_CLOSURE_ACTIONS]:G114_RECOVERY_ACTIONS;
 requireFact(x?.schema_version===p.schema_version&&x.status==='ACTIVE'&&actions.includes(action)&&same(x.allowed_actions,actions),'G114_RECOVERY_ACTION');
 if(x.closure_continuation)requireFact(G114_CLOSURE.closure_status==='ACTIVE'&&same(x.closure_continuation,G114_CLOSURE),'G114_CLOSURE_ADMISSION');
 requireFact(d.release_id===p.transaction&&d.owner_task_id===p.owner&&d.digest===p.digest&&d.sources.web.sha===p.ui&&
  d.cutover.executor_exact_sha===p.tooling&&d.executor.sha256===p.fingerprint&&same(x.producer,{sha:p.tooling,fingerprint:p.fingerprint})&&
  same(x.tuple,{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence})&&
  same(x.anchors,Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]]))),'G114_RECOVERY_PRODUCER');
 requireFact(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&x.verifier.sha===authority.tooling_sha&&facts.head===x.verifier.sha&&
  facts.remote_tooling_sha===x.verifier.sha&&facts.clean===true&&facts.repository===REPOSITORY&&hex(x.verifier.fingerprint,64)&&
  facts.fingerprint===x.verifier.fingerprint&&authority.executor_fingerprint===facts.fingerprint&&hex(x.diff_sha256,64)&&facts.g114_diff_sha256===x.diff_sha256,'G114_RECOVERY_VERIFIER');
 requireFact(same(x.service_continuation,G114_SERVICE)&&x.failure_evidence?.length===1&&path.isAbsolute(x.failure_evidence[0].path||'')&&
  x.failure_evidence[0].sha256===p.failureHashes[0]&&x.interrupted_rollback?.directory==='recovery/g114-interrupted-rollback-1'&&
  Object.keys(x.interrupted_rollback).length===1,'G114_RECOVERY_INCIDENT');return x;
}

export const G106_SERVICE=Object.freeze({
  directory:'recovery/g106-dashboard-service-2',
  previous:Object.freeze({directory:'recovery/g106-dashboard-service-1',
    admissionSha256:'76AF59FC75824F1D7296DA4812A27A8BB1BF69B0BCAF534CCF0EA9470444FC44',
    executorPid:12012,executorToken:'817709d8-2bb0-4081-9f41-38de7beda3c7'}),
  failure:'.local/ro-stack/dashboard/deploy-receipts/manifest-b426f764734e4c6eaef3616a9d8aa926/failure-21587c3088ae43089607966716be4e33.json',
  failureSha256:'A5C28E4448CB7C8C4A68DC1E7E57D57C2F793028015E217290F6E7F6AF3A379F',
  attemptSha256:'C90EFA8833869F02CD82F0071BD76F69F7C04C95177F7A297C9B30A5B4368ADD',
  dispatchSha256:'9BC045395FC83B199453E156FA0D00F12656270151D4794DB4C1A904AA5FE016',
  minDrainMs:600000,maxAttempts:1,watchdog:'DISABLED_BY_PC_DECISION'
});
export const G106_SERVICE_RECONCILIATION=Object.freeze({
  directory:G106_SERVICE.directory,token:'85700bf647104bf08b3e9c70e9722ab5',
  original_verifier:{executor_sha:'ecc1ed13086de3687f2cfdaa88b04ae23e6d3038',authority_sha:'5a684dd7dbe86c41e0178a2671573d3ec1871188',fingerprint:'D721E0D349625F967BCD7E578576A18E8862341A5F2EE94A47227BF9D4A3C1B3'},
  files:{'admission.json':'DED4C41A97DD56419115AEEC543B0CB0CC408AB82533DDA23775F615C91CD1E4',
    'attempt.json':'D9F142BE465ED1A8D8AA4ABC1AD60329EE87922198B300CBD50C65954194FEBB',
    'launch-claim.json':'8154C413C9CE416E081E0D7E06EA98A7504614C807527328A9AFD278A4E479D1',
    'failure.json':'980CE616B608B57E848856099D87C2767B85DDC5982CD9272E012319F9EE55D3',
    'child-result.json':'834C5F1315520D9B45930DDAA2F9532B27F3C2E68FAD3FBF9078457DA5626845',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.proof.json':'B9A0D306089E426C82873424B422DF0C8EE1C88AB26C157F9939EAE8966D37BC'},
  request_sha256:'73F573BEC8CA136C86175C7F315B83C9788CA1B4750D438F23082000BB211B9C',
  caller_helper_sha256:'B0BB77FD76DEBBCD30464B94401A94AD8B14652667D4D6E25F3C93A706BB401E',
  launch_helper_sha256:'CE26EFABBD4BD60278BEABB197BECBBB3574D824FF324CECE150075A68A586D1',
  generation:{pid:30772,started_at:'2026-10-08T09:27:20.8042704Z',executable_path:'C:\\Program Files\\nodejs\\node.exe',
    executable_sha256:'2FFE3ACC0458FDDE999F50D11809BBE7C9B7EF204DCF17094E325D26ACE101D8',parent_pid:21444,account:'WIN-ROC1OKI84D9\\Administrator',in_any_job:true}
});
export const G106_ROLLBACK_CONTINUATION=Object.freeze({
  directory:'recovery/g106-interrupted-rollback-1',
  adoptionSha256:'8D9C56520FCACA100C80161BD7B388273245BEDBDECAB7564685DD374791AE1E',
  ownershipSha256:'C3EEE80455F45661B37B159E9055BD0A6E9CD1F8BD15E5B9F7069082B3D43CDB',
  ancillaryFiles:{
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.go.json':'65546350E553C739DC492F2E1656C71F823BA51D7873B22D6C17C0AEF59E19A3',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.started.json':'778A144E8094EEC1B0CF20573CECD8C428847AF823C0E61085C3A36C78775FDF',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.owner.err.log':'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.owner.out.log':'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.service.out.log.3cf9fbcddc4845978daddfc7ce1e8123.done.json':'67F01100A05E52AFB1C7DD4FD4980CF0ED6A11666281C604890660A0F5D31060',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.service.out.log.3cf9fbcddc4845978daddfc7ce1e8123.go.json':'4EC15B4FF4E56AF389627C5248F6B82ECB16825A67AA02505DC9775557A24FAF',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.service.out.log.3cf9fbcddc4845978daddfc7ce1e8123.ready.json':'D0F19015F31A0946B2CB6D22BEA3CDE74FC58398623CC21DF4F725614D30B09B',
    'caller-job-85700bf647104bf08b3e9c70e9722ab5.service.out.log.3cf9fbcddc4845978daddfc7ce1e8123.started.json':'79DE95305C45C637C1727B0B482BF9CA4C9EF7E8078221819252F8325071FFE6'
  },
  // Service stdout/stderr are live, non-authoritative streams; only exact names and regular-file type are admitted.
  streamFiles:['caller-job-85700bf647104bf08b3e9c70e9722ab5.service.err.log','caller-job-85700bf647104bf08b3e9c70e9722ab5.service.out.log']
});
export const G106_RECOVERY_ACTIONS=Object.freeze(['rollback','postapply-precheck','close-failed']);
export function validateG106RecoveryAuthority(d,authority,facts,action){
  const p=G106_RECOVERY,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  requireFact(x&&x.schema_version===p.schema_version&&x.status==='ACTIVE'&&(G106_RECOVERY_ACTIONS.includes(action)||['recover-dashboard','reconcile-dashboard','resume-rollback'].includes(action))&&
    same(x.allowed_actions,[...G106_RECOVERY_ACTIONS,...(x.service_continuation?['recover-dashboard']:[]),...(x.service_reconciliation?['reconcile-dashboard']:[]),...(x.interrupted_rollback?['resume-rollback']:[])]),'G106_RECOVERY_ACTION');
  requireFact(d.release_id===p.transaction&&d.owner_task_id===p.owner&&d.digest===p.digest&&
    d.sources.web.sha===p.ui&&d.cutover.executor_exact_sha===p.tooling&&d.executor.sha256===p.fingerprint&&
    same(x.producer,{sha:p.tooling,fingerprint:p.fingerprint})&&same(x.anchors,{
      admission:p.admission,manifest:p.manifest,appliedJournal:p.appliedJournal,state:p.state,applyReceipt:p.applyReceipt})&&
    same(x.tuple,{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence}),
    'G106_RECOVERY_PRODUCER');
  requireFact(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&x.verifier.sha===authority.tooling_sha&&
    facts.head===x.verifier.sha&&facts.remote_tooling_sha===x.verifier.sha&&facts.clean===true&&facts.repository===REPOSITORY&&
    hex(x.verifier.fingerprint,64)&&facts.fingerprint===x.verifier.fingerprint&&authority.executor_fingerprint===facts.fingerprint&&
    hex(x.diff_sha256,64)&&facts.g106_diff_sha256===x.diff_sha256,'G106_RECOVERY_VERIFIER');
  requireFact(Array.isArray(x.failure_evidence)&&x.failure_evidence.length===p.failureHashes.length&&
    x.failure_evidence.every((r,i)=>path.isAbsolute(r.path||'')&&r.sha256===p.failureHashes[i]),'G106_RECOVERY_FAILURE');
  if(['recover-dashboard','reconcile-dashboard','resume-rollback'].includes(action))requireFact(same(x.service_continuation,G106_SERVICE),'G106_SERVICE_AUTHORITY');
  if(['reconcile-dashboard','resume-rollback'].includes(action))requireFact(same(x.service_reconciliation,G106_SERVICE_RECONCILIATION),'G106_RECONCILIATION_AUTHORITY');
  if(action==='resume-rollback')requireFact(same(x.interrupted_rollback,G106_ROLLBACK_CONTINUATION),'G106_ROLLBACK_AUTHORITY');
  return x;
}
export function validateHuntRecoveryAuthority(d,authority,facts,action){
  const p=HUNT_RECOVERY,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  requireFact(x?.schema_version===p.schema_version&&x.status==='ACTIVE'&&
    ['postapply-precheck','close-failed'].includes(action)&&same(x.allowed_actions,['postapply-precheck','close-failed']),'HUNT_RECOVERY_ACTION');
  requireFact(d.release_id===p.transaction&&d.owner_task_id===p.owner&&d.digest===p.digest&&
    d.sources.web.sha===p.ui&&d.cutover.executor_exact_sha===p.tooling&&d.executor.sha256===p.fingerprint&&
    same(x.producer,{sha:p.tooling,fingerprint:p.fingerprint})&&same(x.anchors,{
      admission:p.admission,manifest:p.manifest,appliedJournal:p.appliedJournal,state:p.state,applyReceipt:p.applyReceipt,rollbackReceipt:p.rollbackReceipt})&&
    same(x.tuple,{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence}),'HUNT_RECOVERY_PRODUCER');
  requireFact(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&x.verifier.sha===authority.tooling_sha&&
    facts.head===x.verifier.sha&&facts.remote_tooling_sha===x.verifier.sha&&facts.clean===true&&facts.repository===REPOSITORY&&
    hex(x.verifier.fingerprint,64)&&facts.fingerprint===x.verifier.fingerprint&&authority.executor_fingerprint===facts.fingerprint&&
    hex(x.diff_sha256,64)&&facts.hunt_recovery_diff_sha256===x.diff_sha256,'HUNT_RECOVERY_VERIFIER');
  requireFact(Array.isArray(x.failure_evidence)&&x.failure_evidence.length===p.failureHashes.length&&
    x.failure_evidence.every((r,i)=>path.isAbsolute(r.path||'')&&r.sha256===p.failureHashes[i]),'HUNT_RECOVERY_FAILURE');
  return x;
}
// Exact f34 producer remains immutable; the future rollback is verified at its sealed intent path.
export const G114_F34_RECOVERY=Object.freeze({"schema_version":"g114-f34-recovery-v1","transaction":"G114_WORLD_TREE_SERVICE_UI_20261010","owner":"HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1","leaseId":"0a5ba5f7-c4ed-46ce-b8fb-3c8f6a4d8a1b","fence":34,"tooling":"d88e3e86946e4680be4a4bc5327209811c56c3f0","ui":"ff9a05ffab1bed4ebb430dc1448849774cca85f5","fingerprint":"69DC1450BA4B337F1BF3964E83780707AF1712078DBA8CDB52C41A0CD30E157D","digest":"CF7D708E794F186E0314B8CCA8F77D622B80D0CE7DC4300225BBECCFA5D37A35","admission":"8DBC6DCA23570D96A7BFE1A785E84D0C882C4696ED846C61259D24371B81AA35","manifest":"F3AB3DE17463F09B74C2FE0BF7565D4112A86809454CA49875AD1068CBAC0E38","appliedJournal":"86870F5C9E0426FFD512D413D8D9606E0D6B222BB8F76D0447182303DAA0564D","state":"E0AFE43E5F6D45A7163E2F41ED3513F0BFB642FEFD9DA40062A7B2BF03BF0414","applyReceipt":"DEFBAA2674BCDFCAB007976683BC81DA63B7659B0527435A76714D020F861EE0","product":"HUNT_SETTINGS_V3_R2_FUNDS_RESUME_20261009","productFence":33,"productReceipt":"90264DDB7FA510A778560042BAA604289DBDA2D7EA6CA2C163AA8CE2140ABEE1","rollbackPath":".local/ro-stack/dashboard/deploy-receipts/manifest-24b8abd96a844dcd93a760802d16e55e/rollback-receipt.json","failureHashes":["D6394CBF44F0439F995A1C20C15A2A2CADF2927B53CD90A5D7A3E610F6B7000E"]});
export const G114_F34_ACTIONS=Object.freeze(['rollback','postapply-precheck','close-failed']);
export function validateG114F34RecoveryAuthority(d,authority,facts,action){
  const p=G114_F34_RECOVERY,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  requireFact(x?.schema_version===p.schema_version&&x.status==='ACTIVE'&&G114_F34_ACTIONS.includes(action)&&same(x.allowed_actions,G114_F34_ACTIONS),'G114_F34_ACTION');
  requireFact(d.kind==='WEB_ONLY'&&d.release_id===p.transaction&&d.owner_task_id===p.owner&&d.digest===p.digest&&
    d.sources.web.sha===p.ui&&d.cutover.executor_exact_sha===p.tooling&&d.executor.sha256===p.fingerprint&&same(x.original,p),'G114_F34_PRODUCER');
  requireFact(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&x.verifier.sha===authority.tooling_sha&&
    facts.head===x.verifier.sha&&facts.remote_tooling_sha===x.verifier.sha&&facts.clean===true&&facts.repository===REPOSITORY&&
    hex(x.verifier.fingerprint,64)&&facts.fingerprint===x.verifier.fingerprint&&authority.executor_fingerprint===facts.fingerprint&&
    hex(x.diff_sha256,64)&&facts.g114_f34_diff_sha256===x.diff_sha256,'G114_F34_VERIFIER');
  requireFact(Array.isArray(x.failure_evidence)&&x.failure_evidence.length===p.failureHashes.length&&
    x.failure_evidence.every((r,i)=>path.isAbsolute(r.path||'')&&r.sha256===p.failureHashes[i]),'G114_F34_FAILURE');return x;
}
export function validateToolingAuthority(d,authority,facts,recoveryAction){
  if(d.release_id===GACHA_CLOSURE_PINS.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined){assertHp60Release(d);validateCutover(d);return validateGachaClosureAuthority(d,authority,facts,recoveryAction);}
  assertHp60Release(d);authority=hp60ToolingAuthority(d,authority);
  validateCutover(d);
  requireFact(authority?.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&
    authority.repository===REPOSITORY&&authority.tooling_ref===toolingRefForRelease(d)&&
    authority.executor_schema===EXECUTOR_SCHEMA&&authority.release_manifest_schema===RELEASE_SCHEMA,'CANONICAL_AUTHORITY_REQUIRED');
  const acceptance=validateAcceptanceContinuation(d,authority,facts,recoveryAction),cf970=validateCF970Continuation(d,authority,facts,recoveryAction);
  const g145=d.release_id===G145_CLOSURE.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined?validateG145ClosureAuthority(d,authority,facts,recoveryAction):null; const f34=d.release_id===G114_F34_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined?
    validateG114F34RecoveryAuthority(d,authority,facts,recoveryAction):null;
  const g114=d.release_id===G114_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined?
    validateG114RecoveryAuthority(d,authority,facts,recoveryAction):null;
  const recovery=d.release_id===G106_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined?
    validateG106RecoveryAuthority(d,authority,facts,recoveryAction):null;
  const huntRecovery=d.release_id===HUNT_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined?
    validateHuntRecoveryAuthority(d,authority,facts,recoveryAction):null;
  const g108=d.release_id===G108_PINS.transaction_id&&authority.g108_not_started_amendment!==undefined?
    validateG108Authority(d,authority,facts):null;
  const service=d.release_id===G108_SERVICE_ROLLBACK.transaction_id&&
    authority.release_admissions?.[d.release_id]?.rollback_continuation!==undefined?
    validateG108ServiceRollbackAuthority(d,authority,facts):null;
  const g111=[G111_ASSETS_CONTINUATION.transaction_id,G111B_CLOSURE_CONTINUATION.transaction_id,G112_CLOSURE_CONTINUATION.transaction_id,G106_CLOSURE_CONTINUATION.transaction_id].includes(d.release_id)&&
    authority.release_admissions?.[d.release_id]?.executor_continuation!==undefined?
    validateG111AssetsContinuationAuthority(d,authority,facts):null;
  const g105=d.release_id===G105_UNSTARTED_CONTINUATION.transaction_id&&authority.release_admissions?.[d.release_id]?.executor_continuation!==undefined?
    validateG105ContinuationAuthority(d,authority,facts):null;
  const hunt=d.release_id===HUNT_CLOSURE_CONTINUATION.transaction_id&&authority.release_admissions?.[d.release_id]?.executor_continuation!==undefined?
    validateHuntClosureAuthority(d,authority,facts):null;
  const refine=d.release_id===REFINE_CLOSURE_CONTINUATION.transaction_id&&authority.release_admissions?.[d.release_id]?.executor_continuation!==undefined?
    validateRefineClosureAuthority(d,authority,facts):null;
  const huntRepair=d.release_id===HUNT_REPAIR_CONTINUATION.transaction_id&&authority.release_admissions?.[d.release_id]?.executor_continuation!==undefined?
    validateHuntRepairAuthority(d,authority,facts,recoveryAction):null;
  const toolingContinuation=!cf970&&!acceptance&&!g145&&!f34&&!g114&&!recovery&&!huntRecovery&&!g108&&!service&&!g111&&!g105&&!hunt&&!refine&&!huntRepair?
    validateToolingContinuation(d,authority,facts,REPOSITORY):null;
  requireFact(facts.repository===REPOSITORY,'CANONICAL_REPOSITORY_CHANGED');
  const allowed=authority.release_admissions?.[d.release_id];
  requireFact(allowed?.status==='ACTIVE'&&allowed.owner_task_id===d.owner_task_id&&
    allowed.manifest_digest===d.digest&&allowed.product_version===d.cutover.product_version,'RELEASE_NOT_ADMITTED');
  if(d.database.old_code_compatible===false)requireFact(
    allowed.post_start_recovery_accepted===true && same(allowed.post_start_recovery,d.database.post_start_recovery),
    'POST_START_RECOVERY_NOT_ADMITTED');
  // Exact admission lookup above remains mandatory. Historical G93/G95 entries
  // keep their original contract; this scope grants no wildcard release authority.
  if(d.release_id.startsWith('G104_')||allowed.workline_id==='G8L-104'||allowed.product_scope!==undefined){
    requireFact(d.release_id.startsWith('G104_MONITOR_')&&allowed.release_id===d.release_id&&
      allowed.workline_id==='G8L-104'&&same(allowed.product_scope,G104_MONITOR_SCOPE)&&
      same(allowed.sources,d.sources)&&d.kind==='WEB_ONLY','G104_MONITOR_ADMISSION');
    const exact=[...G104_MONITOR_SCOPE.product_paths].sort();
    requireFact(Array.isArray(allowed.changed_paths)&&same([...allowed.changed_paths].sort(),exact)&&
      same(d.changes.map(r=>r.path).sort(),exact)&&d.changes.every(r=>r.operation!=='DELETE')&&
      same(allowed.mutation_scope,['WEB']),'G104_MONITOR_PRODUCT_SCOPE');
  }
  return {executor_schema:EXECUTOR_SCHEMA,executor_sha:g145?facts.head:authority.tooling_sha,...(g145?{g145_recovery:g145}:{}),
    ...(acceptance?{acceptance_continuation:acceptance}:{}),...(cf970?{cf970_continuation:cf970}:{}),...(toolingContinuation?{tooling_continuation:toolingContinuation}:{}),
    ...(huntRepair?{hunt_repair_continuation:huntRepair}:{}),
    ...(f34?{g114_f34_recovery:f34}:{}),...(g114?{g114_recovery:g114}:{}),...(recovery?{g106_recovery:recovery}:{}),...(huntRecovery?{hunt_recovery:huntRecovery,hunt_technical_closure:huntRecovery}:{}),
    release_manifest_schema:RELEASE_SCHEMA,release_manifest_digest:d.digest,...(g108?{g108_amendment:g108}: {}),
    ...(g105?{[g105.closure?'g105_technical_closure':'g105_unstarted_continuation']:g105}: {}),...(hunt?{hunt_technical_closure:hunt}: {}),...(refine?{refine_technical_closure:refine}: {}),...(service?{service_rollback_continuation:service}: {}),...(g111?{
      [d.release_id===G106_CLOSURE_CONTINUATION.transaction_id?'g106_technical_closure':d.release_id===G112_CLOSURE_CONTINUATION.transaction_id?'g112_technical_closure':d.release_id===G111B_CLOSURE_CONTINUATION.transaction_id?'g111b_technical_closure':'g111_assets_continuation']:g111}: {})};
}
const gitBytes=(...args)=>gitBytesAt(TOOL_ROOT,...args);
function gitBytesAt(root,...args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});
  requireFact(r.status===0&&!r.error,'GIT_AUTHORITY_UNAVAILABLE');
  return r.stdout;
}
const git=(...args)=>gitBytes(...args).trim();
import {validateG95ToolingAdoption,G95_BRIDGE_AUTHORITY} from './krm-g95-tooling-adoption.mjs';
import {validateG95TerminalResume} from './krm-g95-terminal-resume.mjs';
export function validateContinuationAuthority(d,authority,facts,action){
  validateCutover(d);
  requireFact(authority?.schema_version==='canonical-deployment-authority-v2'&&authority.status==='ACTIVE'&&
    authority.repository===REPOSITORY&&authority.tooling_ref===TOOLING_REF&&facts.repository===REPOSITORY&&
    authority.executor_schema===EXECUTOR_SCHEMA&&authority.release_manifest_schema===RELEASE_SCHEMA,'CANONICAL_AUTHORITY_REQUIRED');
  const adoption=validateG95ToolingAdoption(d,authority,facts,action);
  // Historical producer facts are validated separately, never substituted for
  // the current executor identity checked by the independently pinned authority.
  const continuation=adoption?validateRebootAuthorization(d,adoption.historicalAuthority,{
    head:adoption.contract.producer.tooling_sha,remote_tooling_sha:adoption.contract.producer.tooling_sha,
    fingerprint:adoption.contract.producer.fingerprint,clean:true},action):validateRebootAuthorization(d,authority,facts,action);
  const resume=authority.g95_terminal_prefix_resume===undefined?null:
    validateG95TerminalResume(authority,facts,action,adoption?.contract);
  return {executor_schema:EXECUTOR_SCHEMA,executor_sha:authority.tooling_sha,
    historical_executor_sha:d.cutover.executor_exact_sha,release_manifest_schema:RELEASE_SCHEMA,
    release_manifest_digest:d.digest,continuation,...(adoption?{adoption:adoption.contract}:{}),...(resume?{terminal_resume:resume}:{})};
}
export const canonicalLiveAuthority=(d,options)=>timedSync('authority.live',()=>canonicalLiveAuthorityMeasured(d,options));
function canonicalLiveAuthorityMeasured(d,{continuationAction,recoveryAction}={}){
  const repository=git('remote','get-url','origin');
  requireFact(repository===REPOSITORY,'CANONICAL_REPOSITORY_CHANGED');
  const remote=ref=>{
    const lines=git('ls-remote','--exit-code','origin',ref).split(/\r?\n/);
    requireFact(lines.length===1&&lines[0].split(/\s+/)[1]===ref,'CANONICAL_REF_AMBIGUOUS');
    return lines[0].split(/\s+/)[0];
  };
  const authoritySha=remote(AUTHORITY_REF);
  requireFact(hex(authoritySha,40),'AUTHORITY_COMMIT_INVALID');
  // No implicit fetch. The exact advertised authority commit must be present locally.
  const authority=JSON.parse(git('show',authoritySha+':'+AUTHORITY_PATH));
  const facts={repository,head:git('rev-parse','HEAD'),
    remote_tooling_sha:remote(toolingRefForRelease(d)),clean:git('status','--porcelain=v1','--untracked-files=all')==='',
    fingerprint:fixedExecutorIdentity(TOOL_ROOT).sha256};
  facts.tooling_continuation=toolingContinuationFacts(TOOL_ROOT,d.cutover?.executor_exact_sha,facts.head);
  facts.head_published=headPublished(TOOL_ROOT,facts.head,facts.remote_tooling_sha);
  if(d.release_id===GACHA_CLOSURE_PINS.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined)Object.assign(facts,{gacha_verifier_remote_sha:remote(GACHA_CLOSURE_REF),gacha_original_authority_bytes:gitBytes('show',GACHA_CLOSURE_PINS.authority+':'+AUTHORITY_PATH),gacha_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',GACHA_CLOSURE_PINS.tooling,'HEAD'))});
  if(d.release_id===G145_CLOSURE.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation!==undefined)Object.assign(facts,{g145_verifier_remote_sha:remote(g145VerifierRef(authority.release_admissions[d.release_id].recovery_continuation)),g145_original_authority_bytes:gitBytes('show',G145_CLOSURE.authority+':'+AUTHORITY_PATH),g145_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',G145_CLOSURE.tooling,'HEAD'))});
  const acceptance=acceptanceContinuation(d,authority);
  if(acceptance?.schema_version===CF970_SCHEMA)Object.assign(facts,{cf970_changed_paths:git('diff','--name-only',CF970.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort(),cf970_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',CF970.producer,'HEAD')),cf970_original_authority_bytes:gitBytes('show',CF970.authority_sha+':'+AUTHORITY_PATH)});
  if(acceptance?.schema_version===ACCEPTANCE_CONTINUATION_SCHEMA)Object.assign(facts,{
    acceptance_changed_paths:git('diff','--name-only',acceptance.original.executor_sha,'HEAD').split(/\r?\n/).filter(Boolean).sort(),
    acceptance_diff_sha256:bytesHash(gitBytes('diff','--binary','--no-ext-diff',acceptance.original.executor_sha,'HEAD')),
    acceptance_original_authority_bytes:gitBytes('show',acceptance.original.authority_sha+':'+AUTHORITY_PATH)});
  if(d.release_id===G114_F34_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation)
    facts.g114_f34_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',G114_F34_RECOVERY.tooling,'HEAD'));
  if(d.release_id===G114_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation)
    facts.g114_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',G114_RECOVERY.tooling,'HEAD'));
  if(d.release_id===G106_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation)
    facts.g106_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',G106_RECOVERY.tooling,'HEAD'));
  if(d.release_id===HUNT_RECOVERY.transaction&&authority.release_admissions?.[d.release_id]?.recovery_continuation)
    facts.hunt_recovery_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',HUNT_RECOVERY.tooling,'HEAD'));
  if(d.release_id===G105_UNSTARTED_CONTINUATION.transaction_id){
    facts.g105_changed_paths=git('diff','--name-only',G105_UNSTARTED_CONTINUATION.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
    facts.g105_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',G105_UNSTARTED_CONTINUATION.producer,'HEAD'));
  }
  if(d.release_id===REFINE_CLOSURE_CONTINUATION.transaction_id){
    facts.refine_changed_paths=git('diff','--name-only',REFINE_CLOSURE_CONTINUATION.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
    facts.refine_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',REFINE_CLOSURE_CONTINUATION.producer,'HEAD'));
  }
  if(d.release_id===HUNT_CLOSURE_CONTINUATION.transaction_id){
    facts.hunt_changed_paths=git('diff','--name-only',HUNT_CLOSURE_CONTINUATION.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
    facts.hunt_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',HUNT_CLOSURE_CONTINUATION.producer,'HEAD'));
  }
  if(d.release_id===HUNT_REPAIR_CONTINUATION.transaction_id&&authority.release_admissions?.[d.release_id]?.executor_continuation){
    facts.hunt_repair_changed_paths=git('diff','--name-only',HUNT_REPAIR_CONTINUATION.producer,'HEAD').split(/\r?\n/).filter(Boolean).sort();
    facts.hunt_repair_diff_sha256=bytesHash(gitBytes('diff','--binary','--no-ext-diff',HUNT_REPAIR_CONTINUATION.producer,'HEAD'));
  }
  if(d.release_id===G108_PINS.transaction_id&&authority.g108_not_started_amendment!==undefined)
    facts.g108_ref_sha=remote(G108_RECOVERY_REF);
  if(authority.g108_hub_config_amendment!==undefined)
    facts.g108_previous_authority=JSON.parse(gitBytes('show',G108_HUB_CORRECTION.authority_parent+':'+AUTHORITY_PATH));
  if(authority.g95_tooling_adoption!==undefined)
    facts.historical_authority_bytes=gitBytes('show',G95_BRIDGE_AUTHORITY+':'+AUTHORITY_PATH);
  const identity=continuationAction?validateContinuationAuthority(d,authority,facts,continuationAction):validateToolingAuthority(d,authority,facts,recoveryAction);
  return {...identity,authority_sha:authoritySha,authority_ref:AUTHORITY_REF,executor_fingerprint:facts.fingerprint,
    authority_file_sha256:bytesHash(gitBytes('show',authoritySha+':'+AUTHORITY_PATH))};
}
export const releaseReceiptIdentity=d=>({executor_schema:EXECUTOR_SCHEMA,executor_sha:d.cutover.executor_exact_sha,
  release_manifest_schema:RELEASE_SCHEMA,release_manifest_digest:d.digest,product_version:d.cutover.product_version,
  // PowerShell JSON rejects keys differing only in case. Governance names stay nested.
  receipt_identity:{
  EXECUTOR_SCHEMA,EXECUTOR_SHA:d.cutover.executor_exact_sha,MANIFEST_SCHEMA:RELEASE_SCHEMA,MANIFEST_DIGEST:d.digest,
  RELEASE_MANIFEST_SCHEMA:RELEASE_SCHEMA,RELEASE_MANIFEST_DIGEST:d.digest}});
// Mutation entry guard for retained recovery APIs. Historical readers do not call this.
export function assertV2TransactionAuthority({root,transactionId,owner,testMode=false}){
  root=assertRoot(root,testMode);
  const tx=transactionPath(root,transactionId),file=path.join(tx,'release-data.json');
  if(testMode&&!fs.existsSync(file))return; // Historical isolated fixtures have no V2 admission.
  if(testMode){
    const d=validateCutover(JSON.parse(fs.readFileSync(file,'utf8')));
    requireFact(d.release_id===transactionId&&d.owner_task_id===owner,'RELEASE_OWNER');
    const transport=JSON.parse(fs.readFileSync(path.join(tx,'isolated-authority-facts.json'),'utf8'));
    requireFact(transport.facts.fingerprint===fixedExecutorIdentity(TOOL_ROOT).sha256,'EXECUTOR_CHANGED');
    return validateToolingAuthority(d,transport.authority,transport.facts);
  }
  requireFact(fs.existsSync(file),'LEGACY_ENTRY_NOT_DEPLOYABLE');
  const d=validateCutover(JSON.parse(fs.readFileSync(file,'utf8')));
  requireFact(d.release_id===transactionId&&d.owner_task_id===owner,'RELEASE_OWNER');
  const identity=canonicalLiveAuthority(d);
  // Recovery and payload entry points cannot borrow a closure-only adoption.
  assertG111BClosureAction(identity,'mutation-entry');
  return identity;
}
export const bundleMutationScope=b=>[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort();
// Sealed release identity of a bundle; predecessor lineage is checked by assertBundleRelease.
export function assertBundleReleaseIdentity(d,b,bundleHash,manifest){
  requireFact(d.kind==='NATIVE_SUCCESSOR'&&d.cutover.bundle_sha256===bundleHash,'BUNDLE_IDENTITY');
  requireFact(b.release?.web_sha===d.sources.web.sha&&b.release?.native_sha===d.sources.native.sha&&
    b.release?.asset_sha===d.sources.assets.sha,'BUNDLE_SOURCE_IDENTITIES');
  requireFact(dataHash(b.sql)===d.cutover.sql_identity&&dataHash(b.config||[])===d.cutover.config_identity,'SQL_CONFIG_IDENTITY');
  requireFact(b.owner_task_id===d.owner_task_id||b.owner===d.owner_task_id,'BUNDLE_OWNER');
  requireFact(manifest&&d.private_assets.manifest_sha256===manifest.asset_manifest_sha256&&
    d.private_assets.package_sha256===manifest.asset_package_sha256,'BUNDLE_ASSET_IDENTITY');
  const rows=[...(b.native||[]),...(b.files||[])];
  requireFact(new Set(rows.map(x=>x.path)).size===d.inventory.length&&d.inventory.every(x=>
    rows.some(y=>y.path===x.path&&sameHash(y.sha256,x.sha256))),'BUNDLE_COMPLETE_INVENTORY');
  requireFact(same([...d.cutover.mutation_scope].sort(),bundleMutationScope(b)),'BUNDLE_MUTATION_SCOPE');
  requireFact(dataHash(b.rollback)===d.cutover.rollback.preimages_sha256,'BUNDLE_ROLLBACK_IDENTITY');
}
export function assertBundleRelease(d,b,bundleHash,manifest,bundleRoot,binding){
  validateCutover(d);
  if(binding){const core=v=>Object.fromEntries(Object.entries(v).filter(([k])=>!['digest','cutover'].includes(k)));requireFact(same(core(binding.release),core(d)),'PRODUCER_RELEASE_CHANGED');}
  assertBundleReleaseIdentity(d,b,bundleHash,manifest);
  const evidence=b.schema_version===BUNDLE_V2?verifyPredecessorObjects(b,bundleRoot):bundleRoot;

  if(d.predecessor.transaction.status==='APPLIED'){
    const p=b.predecessor;
    requireFact(binding && typeof bundleRoot==='string' && p && !p.terminal && !p.aborted_lineage &&
      !(p.web_overlays||[]).length && p.transaction_id===d.predecessor.transaction.transaction_id &&
      sameHash(p.journal.sha256,d.predecessor.transaction.receipt_sha256) && !d.cutover.web_overlay_chain.length,
      'APPLIED_PREDECESSOR_REQUIRED');
    const load=r=>predecessorEvidence(b,evidence,r).value;
    const old=load({path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256});
    verifyAppliedForwardPredecessor({release:d,spec:binding.contract.rollover.predecessor,bundle:old,
      journal:verifyReference(evidence,p.journal),lease:verifyReference(evidence,p.lease),
      pending:verifyReference(evidence,p.pending),state:verifyReference(evidence,p.state),load});
    requireFact(same(b.sql,old.sql) && b.sql_adoption_count===b.sql.length && !b.asset_delta &&
      b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').every(r=>
        old.files.some(x=>x.path===r.path&&x.source_class===r.source_class&&sameHash(x.sha256,r.sha256))),
      'APPLIED_RETAINED_STAGES');
    requireFact(b.native.every(r=>old.native.some(x=>x.path===r.path&&sameHash(x.sha256,r.preimage_sha256))) &&
      old.native.every(r=>b.native.some(x=>x.path===r.path)) &&
      b.files.every(r=>old.files.some(x=>x.path===r.path&&sameHash(x.sha256,r.preimage_sha256))) &&
      old.files.every(r=>b.files.some(x=>x.path===r.path)) && b.config_mode==='ADOPT' && same(b.config,old.config),
      'APPLIED_CURRENT_PREIMAGES');
    return releaseReceiptIdentity(d);
  }
  requireFact(b.predecessor?.transaction_id===d.predecessor.product.deploy_id||
    b.predecessor?.web_overlays?.at(-1)?.transaction_id===d.predecessor.product.deploy_id,'PROTECTED_PREDECESSOR');
  requireFact(same(b.predecessor?.web_overlays?.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}))||[],
    d.cutover.web_overlay_chain.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt_sha256}))),'BUNDLE_OVERLAY_CHAIN');
  requireFact(typeof bundleRoot==='string'&&b.predecessor?.terminal,'FINALIZED_COMPOSITE_REQUIRED');
  const p=b.predecessor,old=predecessorEvidence(b,evidence,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
  const lease=predecessorLease(p,evidence),effective=effectivePredecessor(b,evidence,old,lease,binding?.contract);
  const last=p.web_overlays?.at(-1),receiptRef=last?.final_receipt||p.terminal.final_receipt,receipt=verifyReference(evidence,receiptRef);
  const state=verifyReference(evidence,p.state),journal=verifyReference(evidence,p.journal),product=d.predecessor.product,transaction=d.predecessor.transaction;
  requireFact(product.receipt_sha256===receiptRef.sha256&&product.fence===(receipt.fencing_generation??0)&&
    product.native_sha===old.release.native_sha&&product.asset_sha===(effective.chain?.last?.asset_sha??old.release.asset_sha)&&
    product.inventory_sha256===effectivePredecessorInventoryHash(effective.files),
    'BUNDLE_PRODUCT_PREDECESSOR_IDENTITY');
  const marker=state.last_failed_transaction_closure,latest=state.latest_deployment_transaction_state;
  requireFact(!marker||Number.isSafeInteger(marker.fencing_generation)&&marker.fencing_generation>=0&&
    marker.fencing_generation<=state.fencing_generation,'BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY');
  const retained=marker&&marker.fencing_generation<product.fence&&state.fencing_generation===product.fence&&
    transaction.status==='FINALIZED'&&transaction.transaction_id===product.deploy_id&&
    transaction.receipt_sha256===product.receipt_sha256&&latest?.status==='FINALIZED'&&
    latest.transaction_id===product.deploy_id&&latest.fence===product.fence&&
    latest.receipt_sha256===product.receipt_sha256&&latest.revision===transaction.revision&&
    (last||transaction.revision===journal.revision);
  const failed=retained?null:marker;
  requireFact(!failed||failed.fencing_generation===state.fencing_generation&&failed.fencing_generation>product.fence&&
    latest?.status==='FAILED_CLOSED'&&latest.transaction_id===failed.transaction_id&&
    latest.fence===state.fencing_generation&&latest.revision===transaction.revision&&
    latest.receipt_sha256===failed.terminal_receipt?.sha256,'BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY');
  requireFact(transaction.fence===state.fencing_generation&&
    transaction.transaction_id===(failed?.transaction_id||product.deploy_id)&&
    transaction.receipt_sha256===(failed?.terminal_receipt?.sha256||product.receipt_sha256)&&
    transaction.status===(failed?'FAILED_CLOSED':'FINALIZED')&&
    (last||failed||transaction.revision===journal.revision),'BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY');
  return releaseReceiptIdentity(d);
}
export function loadRelease(file,expectedHash){
  requireFact(path.isAbsolute(file||'')&&hex(expectedHash,64),'HASH_BOUND_RELEASE_REQUIRED');
  const bytes=fs.readFileSync(file);
  requireFact(bytesHash(bytes)===expectedHash.toUpperCase(),'RELEASE_BYTES_CHANGED');
  return validateCutover(JSON.parse(bytes.toString('utf8')));
}
export function rejectLegacyProduction(testMode=false){
  requireFact(testMode===true,'LEGACY_ENTRY_NOT_DEPLOYABLE');
}

export {legacyIsolatedOnly} from './krm-entry-boundary.mjs';
