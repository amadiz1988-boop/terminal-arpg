import {isGachaPrivateAddition,GACHA_CLOSED_CONTROL_TRANSACTION} from './krm-release-data.mjs';
// One forward Web release; historical releases keep their original authority.
export const WEB_FORWARD_SHA='6b18929200250339f9e32c60787006377b5fc0cb';
export const WEB_FORWARD_PREDECESSOR='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';
export const WEB_FORWARD_OWNER='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1';
// This named forward Web release uses main; historical private additions retain their pins.
const mainWebTransaction=/^PC10_G8L169_WEB[A-F0-9]{4}_FORWARD_20\d{6}$/;
export const isMainWebForward=d=>(d?.kind==='WEB_ONLY'||isGachaPrivateAddition(d))&&
  (d?.sources?.web?.sha===WEB_FORWARD_SHA||/^PC10_G8L169_WEB6B18_FORWARD_\d{8}$/.test(d?.release_id||'')||
    isGachaPrivateAddition(d)&&mainWebTransaction.test(d?.release_id||''));
const need=(ok,code)=>{if(!ok)throw Error('KRM_WEB_MAIN_'+code);};
export function assertMainWebForward(d){
  if(!isMainWebForward(d))return;
  const p=d.predecessor?.product,t=d.predecessor?.transaction;
  const privateAdd=isGachaPrivateAddition(d);
  const web=d.sources?.web,legacy=web?.sha===WEB_FORWARD_SHA&&/^PC10_G8L169_WEB6B18_FORWARD_20\d{6}$/.test(d.release_id||'');
  // A new gacha batch uses the same reviewed main commit for Web and tooling.
  // The exact remote main SHA and fingerprint are still checked by publication.
  const mainGacha=privateAdd&&/^[a-f0-9]{40}$/.test(web?.sha||'')&&web.sha===d.cutover?.executor_exact_sha&&
    web.ref==='refs/heads/pin/gacha-web-'+web.sha.slice(0,8)&&
    new RegExp('^PC10_G8L169_WEB'+web.sha.slice(0,4).toUpperCase()+'_FORWARD_20\\d{6}$').test(d.release_id||'');
  need((d.kind==='WEB_ONLY'||privateAdd)&&(legacy||mainGacha)&&d.owner_task_id===WEB_FORWARD_OWNER&&
    d.executor?.adapter==='canonical-dashboard','SCOPE');
  const finalized=t?.transaction_id===p?.deploy_id&&t?.status==='FINALIZED'&&t.fence===41&&t.receipt_sha256===p.receipt_sha256,
    closed=t?.transaction_id===GACHA_CLOSED_CONTROL_TRANSACTION&&t.status==='FAILED_CLOSED'&&t.fence===42&&t.revision===2&&
      /^[a-f0-9]{64}$/i.test(t.receipt_sha256||'')&&t.receipt_sha256!==p?.receipt_sha256;
  need(d.release_id!==t?.transaction_id,'SCOPE');
  need(p?.deploy_id===WEB_FORWARD_PREDECESSOR&&p.fence===41&&(finalized||closed)&&
    d.sources.native.sha===p.native_sha&&(privateAdd?d.sources.assets.sha!==p.asset_sha:d.sources.assets.sha===p.asset_sha),'FINALIZED_PREDECESSOR');
  need(JSON.stringify(d.cutover?.mutation_scope)===JSON.stringify(privateAdd?['WEB','ASSETS']:['WEB'])&&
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
