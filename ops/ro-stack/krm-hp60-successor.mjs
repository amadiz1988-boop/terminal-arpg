// Exact HP60 forward scope. Authority still pins SHA, fingerprint and digest.
import {assertMainWebForward,isMainWebForward,webMainToolingAuthority} from './krm-web-main-pin.mjs';
export const LEGACY_TOOLING_REF='refs/heads/codex/canonical-deployment-tooling-v2';
export const MAIN_TOOLING_REF='refs/heads/main';
export const HP60_SUCCESSOR=Object.freeze({
  transaction:'PC10_G8L162_HP60_NATIVE_FORWARD_20261012',
  predecessor:'PC10_NATIVE_E783_WEB742_RECOVERY_20261012',
  owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  lease:'90a7785d-c967-40e0-963e-249b3ec2a6b9',
  native:'208b9d6a707b12015e4f155e7a628b782a25b94b',
  parent:'e783ec59ec552f70e7fe1f99b7734810302aec56',
  // Retained Web candidate. Its release branch advanced to a WIP commit, so the exact
  // accepted commit itself is the immutable pin (G8L-169).
  web:'74290a56ce7015c9b951f713f326bd6625ef9e22',
  journal:'9DCF7A44B96AF6213DB2A30B092C5B249E9AA450FBBFBE819936DFA0637C2E1C',
  revision:12,fence:40,nextFence:41,
});
const p=HP60_SUCCESSOR;
const need=(ok,code)=>{if(!ok)throw Error('KRM_HP60_SUCCESSOR_'+code);};
export const isHp60Successor=d=>d?.release_id===p.transaction||
  d?.kind==='NATIVE_SUCCESSOR'&&d?.sources?.native?.sha===p.native;
export function assertHp60Release(d){
  if(!isHp60Successor(d))return;
  const t=d.predecessor?.transaction;
  need(d.release_id===p.transaction&&d.sources?.native?.sha===p.native&&d.kind==='NATIVE_SUCCESSOR'&&d.owner_task_id===p.owner&&
    d.executor?.adapter==='canonical-krm-native','SCOPE');
  need(t?.transaction_id===p.predecessor&&t.status==='APPLIED'&&t.fence===p.fence&&t.revision===p.revision&&
    t.receipt_sha256?.toUpperCase()===p.journal,'PREDECESSOR');
  need(d.cutover?.mutation_scope?.length===1&&d.cutover.mutation_scope[0]==='NATIVE','MUTATION_SCOPE');
}
export function toolingRefForRelease(d){
  assertHp60Release(d);assertMainWebForward(d);
  return isHp60Successor(d)||isMainWebForward(d)?MAIN_TOOLING_REF:LEGACY_TOOLING_REF;
}
// Named pins retain the legacy authority for all historical transactions.
export function hp60ToolingAuthority(d,authority){
  if(!isHp60Successor(d))return webMainToolingAuthority(d,authority);
  assertHp60Release(d);
  const pin=authority?.release_admissions?.[p.transaction]?.tooling_pin;
  if(pin===undefined)return authority; // Existing globally pinned main contract.
  need(pin&&Object.keys(pin).sort().join(',')==='executor_fingerprint,schema_version,tooling_ref,tooling_sha'&&
    pin.schema_version==='krm-exact-tooling-pin-v1'&&pin.tooling_ref===MAIN_TOOLING_REF&&
    /^[a-f0-9]{40}$/i.test(pin.tooling_sha||'')&&/^[a-f0-9]{64}$/i.test(pin.executor_fingerprint||'')&&
    pin.tooling_sha===d.cutover.executor_exact_sha&&pin.executor_fingerprint===d.executor.sha256,'TOOLING_PIN');
  return {...authority,tooling_ref:pin.tooling_ref,tooling_sha:pin.tooling_sha,executor_fingerprint:pin.executor_fingerprint};
}
export function assertHp60Contract(d,c){
  if(!isHp60Successor(d))return;
  assertHp60Release(d);
  const r=c.rollover,pred=r?.predecessor;
  need(c.tooling_ref===MAIN_TOOLING_REF,'TOOLING_REF');
  need(c.web?.accepted_source_sha===p.web&&c.web.release_commit===p.web,'WEB_PIN');
  need(pred?.lease_id===p.lease&&pred.owner_task_id===p.owner&&pred.terminal==='APPLIED'&&
    pred.transaction_id===p.predecessor&&pred.journal_revision===p.revision&&
    pred.journal_sha256?.toUpperCase()===p.journal&&pred.release?.native_sha===p.parent,'LEASE_BINDING');
  need(r.native_mode==='APPLY'&&r.config?.mode==='ADOPT'&&r.evidence_closure==='CURRENT_BASELINE_V1'&&
    !(pred.web_overlays||[]).length,'RETAINED_BASELINE');
}
