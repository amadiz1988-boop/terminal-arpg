// One forward WEB_ONLY release; historical releases keep their original authority.
export const WEB_FORWARD_SHA='6b18929200250339f9e32c60787006377b5fc0cb';
export const WEB_FORWARD_PREDECESSOR='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';
export const WEB_FORWARD_OWNER='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1';
// Only WEB_ONLY releases enter this pin; other kinds may legitimately retain web 6b18929 (G8L-175).
export const isMainWebForward=d=>d?.kind==='WEB_ONLY'&&(d?.sources?.web?.sha===WEB_FORWARD_SHA||/^PC10_G8L169_WEB6B18_FORWARD_\d{8}$/.test(d?.release_id||''));
const need=(ok,code)=>{if(!ok)throw Error('KRM_WEB_MAIN_'+code);};
export function assertMainWebForward(d){
  if(!isMainWebForward(d))return;
  const p=d.predecessor?.product,t=d.predecessor?.transaction;
  need(d.kind==='WEB_ONLY'&&d.sources?.web?.sha===WEB_FORWARD_SHA&&
    /^PC10_G8L169_WEB6B18_FORWARD_20\d{6}$/.test(d.release_id||'')&&d.owner_task_id===WEB_FORWARD_OWNER&&
    d.executor?.adapter==='canonical-dashboard','SCOPE');
  need(p?.deploy_id===WEB_FORWARD_PREDECESSOR&&t?.transaction_id===p.deploy_id&&
    t.status==='FINALIZED'&&p.fence===41&&t.fence===41&&t.receipt_sha256===p.receipt_sha256&&
    d.sources.native.sha===p.native_sha&&d.sources.assets.sha===p.asset_sha,'FINALIZED_PREDECESSOR');
  need(d.cutover?.mutation_scope?.length===1&&d.cutover.mutation_scope[0]==='WEB'&&
    d.cutover.web_overlay_chain?.length===0&&d.cutover.bundle_sha256===null,'WEB_ONLY_SCOPE');
}
export function webMainToolingAuthority(d,authority){
  if(!isMainWebForward(d))return authority;
  assertMainWebForward(d);
  const pin=authority?.release_admissions?.[d.release_id]?.tooling_pin;
  need(pin&&Object.keys(pin).sort().join(',')==='executor_fingerprint,schema_version,tooling_ref,tooling_sha'&&
    pin.schema_version==='krm-exact-tooling-pin-v1'&&pin.tooling_ref==='refs/heads/main'&&
    /^[a-f0-9]{40}$/i.test(pin.tooling_sha||'')&&/^[a-f0-9]{64}$/i.test(pin.executor_fingerprint||'')&&
    pin.tooling_sha===d.cutover.executor_exact_sha&&pin.executor_fingerprint===d.executor.sha256,'TOOLING_PIN');
  return {...authority,tooling_ref:pin.tooling_ref,tooling_sha:pin.tooling_sha,executor_fingerprint:pin.executor_fingerprint};
}
