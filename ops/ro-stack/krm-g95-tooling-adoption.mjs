// A single, independently authorized verifier handoff for the already sealed G95
// bridge. This module never grants authority from a local file or writes state.
import path from 'node:path';
import {check,equal,sameHash,verifyReference,STATE} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {dataHash,bytesHash} from './krm-release-data.mjs';
export const G95_ADOPTION_SCHEMA='krm-g95-sealed-bridge-tooling-adoption-v1';
export const G95_ADOPTION_TUPLE=Object.freeze({transaction_id:'G95_V2_GLASS_20261001T080312Z_e1f91d02',
  owner_task_id:'01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4',lease_id:'9993d00e-1805-4b84-809a-00bc77655ddc',fence:17});
export const G95_BRIDGE_AUTHORITY='f6025b7ccc6a881c8bb51746ae06247e671343a9';
export const G95_BRIDGE_TOOLING='8f458a49c832350d01ae29ac3aeab26acec87381';
const keys=(v,names)=>check(v&&equal(Object.keys(v).sort(),names.sort()),'G95_ADOPTION_SCHEMA');
const sha=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(v);
export const adoptionWrites=()=>['acceptance.json','terminal.intent.json','final-receipt.json','journal.json','closed.json','lease-released.json',STATE,KRM_PENDING,KRM_LEASE];
export function validateG95ToolingAdoption(d,auth,facts,action){
  const x=auth.g95_tooling_adoption;if(x===undefined)return null;
  keys(x,['schema_version','status','tuple','deployment_root','open_drift','allowed_writes','release_manifest_digest','bridge','deploy_receipt','anchors','producer','verifier','allowed_actions']);
  keys(x.producer,['tooling_sha','fingerprint','authority_sha','authority_file_sha256','continuation_sha256']);
  keys(x.verifier,['tooling_sha','fingerprint']);keys(x.bridge,['path','sha256']);keys(x.deploy_receipt,['path','sha256']);
  keys(x.anchors,['admission_sha256','manifest_sha256','journal_sha256','lease_sha256','pending_sha256','production_state_sha256']);
  check(x.schema_version===G95_ADOPTION_SCHEMA&&x.status==='ACTIVE'&&auth.status==='ACTIVE'&&
    equal(x.tuple,G95_ADOPTION_TUPLE)&&d.release_id===x.tuple.transaction_id&&d.owner_task_id===x.tuple.owner_task_id&&
    x.release_manifest_digest===d.digest&&equal(x.allowed_actions,['health','acceptance','finalize'])&&
    x.allowed_actions.includes(action)&&equal(x.allowed_writes,adoptionWrites())&&
    typeof x.deployment_root==='string'&&path.isAbsolute(x.deployment_root)&&
    equal(x.open_drift,{production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING'}),'G95_ADOPTION_NOT_AUTHORIZED');
  check(x.producer.tooling_sha===G95_BRIDGE_TOOLING&&x.producer.authority_sha===G95_BRIDGE_AUTHORITY&&
    sha(x.producer.fingerprint)&&sha(x.producer.authority_file_sha256)&&sha(x.producer.continuation_sha256)&&
    sha(x.verifier.tooling_sha,40)&&sha(x.verifier.fingerprint)&&x.verifier.tooling_sha!==x.producer.tooling_sha&&
    x.verifier.tooling_sha!==d.cutover.executor_exact_sha&&auth.tooling_sha===x.verifier.tooling_sha&&
    auth.executor_fingerprint===x.verifier.fingerprint&&facts.head===x.verifier.tooling_sha&&
    facts.remote_tooling_sha===x.verifier.tooling_sha&&facts.fingerprint===x.verifier.fingerprint&&facts.clean===true,
    'G95_ADOPTION_EXECUTOR_IDENTITY');
  check(typeof facts.historical_authority_bytes==='string'&&
    sameHash(bytesHash(facts.historical_authority_bytes),x.producer.authority_file_sha256),'G95_ADOPTION_AUTHORITY_HASH');
  const old=JSON.parse(facts.historical_authority_bytes),q=old.runtime_continuations?.[d.release_id];
  check(old.schema_version===auth.schema_version&&old.status==='ACTIVE'&&old.repository===auth.repository&&
    old.tooling_ref===auth.tooling_ref&&old.executor_schema===auth.executor_schema&&old.release_manifest_schema===auth.release_manifest_schema&&
    old.g95_tooling_adoption===undefined&&old.tooling_sha===x.producer.tooling_sha&&old.executor_fingerprint===x.producer.fingerprint&&
    equal(old.release_admissions,auth.release_admissions)&&equal(old.runtime_continuations,auth.runtime_continuations)&&
    q&&dataHash(q)===x.producer.continuation_sha256&&Object.entries(x.tuple).every(([k,v])=>q[k]===v),
    'G95_ADOPTION_HISTORICAL_AUTHORITY');
  check(x.bridge.path==='.local/ro-stack/krm-transactions/'+d.release_id+'/post-reboot-reconciliation.json'&&
    sha(x.bridge.sha256)&&sha(x.deploy_receipt.sha256)&&typeof x.deploy_receipt.path==='string'&&
    Object.values(x.anchors).every(v=>sha(v))&&x.anchors.admission_sha256===q.admission_sha256&&x.anchors.manifest_sha256===q.manifest_sha256,
    'G95_ADOPTION_SEALED_REFERENCES');
  return {contract:x,historicalAuthority:old};
}
export function adoptionBridgeTooling(root,adoption,j,anchors,state){
  const b=verifyReference(root,adoption.bridge);
  check(path.resolve(root)===path.resolve(adoption.deployment_root)&&
    state.production_drift===adoption.open_drift.production_drift&&state.drift_reason===adoption.open_drift.drift_reason&&
    equal(j.stages?.web,adoption.deploy_receipt)&&equal(anchors,adoption.anchors)&&
    j.status==='APPLIED'&&j.revision===2&&Object.entries(adoption.tuple).every(([k,v])=>b[k]===v)&&
    b.tooling_source_sha===adoption.producer.tooling_sha&&b.authority_source_sha===adoption.producer.authority_sha&&
    b.continuation_authorization_sha256===adoption.producer.continuation_sha256,'G95_ADOPTION_BRIDGE_BINDING');
  return {executor_sha:adoption.producer.tooling_sha,authority_sha:adoption.producer.authority_sha};
}
export function adoptionReceiptIdentity(tooling){
  const x=tooling?.adoption;if(!x)return {};
  return {tooling_adoption:{schema_version:G95_ADOPTION_SCHEMA,authorization_sha256:dataHash(x),
    authority_sha:tooling.authority_sha,executing_tooling:x.verifier,bridge_producer:x.producer,bridge:x.bridge}};
}
