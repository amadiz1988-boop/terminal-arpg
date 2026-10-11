// Exact G145 closure admission. Payload rollback remains with its sealed 4eadd producer.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
export const G145_VERIFIER_REF='refs/heads/codex/pc9-g145-failed-closure-tooling-20261011';
export const G145_CLOSURE_ACTIONS=Object.freeze(['postapply-precheck','close-failed']);
export const G145_CLOSURE=Object.freeze({
  schema_version:'g145-failed-closure-v1',transaction:'G145_APP_ICON_F35_20261010',owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  leaseId:'3170c47d-9db7-42cc-b655-3d41bdf2dfe0',fence:36,tooling:'4eaddc277b540bb8b062a0735a763a80be7a5d70',
  authority:'82db6e49b39ef9f3e5afad3d4c27213da956e56e',authorityHash:'aad5bb74c1b96c3b4248c9954042190ffc007d72b2b61160e87b98a0da185df0',
  fingerprint:'42D52DC3F01E420F17C34343A4A4F5A8CA47317BAC332CADB8A9CD4ECAC4F06A',ui:'85fc947c3b0fd3ceb48c33e5047b6226e0f3b6bd',
  digest:'8971A0B778E9CB9DD3A1169106DFFD129FB9C1EB24FE806B646E5948024571D2',
  admission:'1538AB23D787D3F3747029D6A0F0D8304292A7C954A961E0D7B864455D35562A',
  manifest:'36B7D379018BAE86E3518C2D02FC3530DDED4E78C185B28419E6EA2FADC029D9',
  appliedJournal:'ad01a1b91f21ff14877d454e8395621c8b7f206e134c27c2461bbaae77b6fe5b',
  state:'e0acfd2fb0b50d9960d07fb2fe0e5b994c72d5f342ee4bc42d84f89d219dedff',
  applyReceipt:'ee3ecec7903a1dc3022d5a7f47da19a69b8757719f15002b56ef4e1b76ca4789',
  product:'G121_WORLD_TREE_FIVE_TRACKS_F33_20261010',productFence:35,
  productReceipt:'82DA780DC2E0E8324591A2FF63D1ED2137A2F38EA522C8B5D59CE826A65B2284',
  rollbackPath:'.local/ro-stack/dashboard/deploy-receipts/manifest-edba8bf1c4564fd6bd84b28c10a5b41a/rollback-receipt.json',
  failureHashes:Object.freeze(['cd5ad22a40cf3a8a7acc80f0a0a8a4d5065612fb254330c2195924b2f25f7969'])
});
export const G145_FAILURE=Object.freeze({path:'C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/g145-rollback-corrected-run/live-acceptance.json',sha256:G145_CLOSURE.failureHashes[0]});
const check=(ok,code)=>{if(!ok)throw Error(code);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sameHash=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
export const isG145Pins=p=>p?.schema_version===G145_CLOSURE.schema_version&&p.transaction===G145_CLOSURE.transaction;
export function g145ClosureContinuation({sha,fingerprint,diff_sha256}){
  const p=G145_CLOSURE;
  return {schema_version:'g145-failed-closure-continuation-v1',status:'ACTIVE',allowed_actions:[...G145_CLOSURE_ACTIONS],
    producer:{sha:p.tooling,fingerprint:p.fingerprint,authority_sha:p.authority,authority_sha256:p.authorityHash},
    tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence},
    anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]])),
    verifier:{sha,fingerprint,ref:G145_VERIFIER_REF},diff_sha256,failure_evidence:[{...G145_FAILURE}]};
}
export function validateG145ClosureAuthority(d,authority,facts,action){
  const p=G145_CLOSURE,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  check(x?.schema_version==='g145-failed-closure-continuation-v1'&&x.status==='ACTIVE'&&G145_CLOSURE_ACTIONS.includes(action),'G145_CLOSURE_ACTION');
  check(d.release_id===p.transaction&&d.owner_task_id===p.owner&&sameHash(d.digest,p.digest)&&d.sources.web.sha===p.ui&&
    d.cutover.executor_exact_sha===p.tooling&&sameHash(d.executor.sha256,p.fingerprint),'G145_CLOSURE_PRODUCER');
  check(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&hex(x.verifier.fingerprint,64)&&hex(x.diff_sha256,64)&&
    equal(x,g145ClosureContinuation(x.verifier?{...x.verifier,diff_sha256:x.diff_sha256}:{})),'G145_CLOSURE_CONTRACT');
  check(typeof facts.g145_original_authority_bytes==='string'&&sameHash(hash(facts.g145_original_authority_bytes),p.authorityHash),'G145_ORIGINAL_AUTHORITY_HASH');
  const original=JSON.parse(facts.g145_original_authority_bytes),retained=structuredClone(authority);
  delete retained.release_admissions[p.transaction].recovery_continuation;
  check(equal(retained,original)&&authority.tooling_sha===p.tooling&&sameHash(authority.executor_fingerprint,p.fingerprint)&&
    facts.remote_tooling_sha===p.tooling,'G145_CANONICAL_BASELINE_CHANGED');
  check(facts.repository===original.repository&&facts.clean===true&&facts.head===x.verifier.sha&&facts.g145_verifier_remote_sha===x.verifier.sha&&
    sameHash(facts.fingerprint,x.verifier.fingerprint)&&sameHash(facts.g145_diff_sha256,x.diff_sha256),'G145_CLOSURE_VERIFIER');
  return x;
}
export function verifyG145FailedAcceptance(p,f){
  check(isG145Pins(p)&&f?.schema_version==='g106-failed-acceptance-v1'&&f.result==='BLOCKED'&&f.transaction_id===p.transaction&&
    f.web_sha===p.ui&&sameHash(f.manifest_sha256,p.manifest)&&f.evidence?.length===1,'G145_FAILED_ACCEPTANCE_CHANGED');
  const r=f.evidence[0],raw=Buffer.from(r.raw_base64??'','base64');
  check(raw.toString('base64')===r.raw_base64&&sameHash(hash(raw),r.sha256)&&sameHash(r.sha256,p.failureHashes[0]),'G145_FAILED_EVIDENCE_HASH');
  const live=JSON.parse(raw.toString('utf8'));
  check(live.schema_version==='v2-live-acceptance-v1'&&live.pass===false&&live.transaction_id===p.transaction&&
    live.owner_task_id===p.owner&&live.web_sha===p.ui&&sameHash(live.manifest_sha256,p.manifest)&&
    live.desktop?.browser_observed===true&&live.desktop.pass===false,'G145_FAILED_LIVE_ACCEPTANCE_REQUIRED');
}
