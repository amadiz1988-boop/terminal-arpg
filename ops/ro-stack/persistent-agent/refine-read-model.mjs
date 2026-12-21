import {refineSnapshot} from '../dashboard/refine-contract.mjs';
import {snapshotRefineRow} from './service-snapshots.mjs';
// Accepted Refine service identity from 1f18315e refine-service-zones.mjs.
// Native independently enforces configured NPC/map allowlists and approach rules.
export const REFINE_SERVICES=Object.freeze([{npcName:'Hollgrehenn',targetMap:'prt_in',label:'忽克連'}]);
export async function readRefineSnapshot(account,{sql,readState,readLive,readModel,maxAgeMs,snapshot=null}) {
  const charId=Number(account?.characterId),accountId=Number(account?.accountId);
  const unavailable=reason=>({charId,accountId,consistent:false,available:false,reason});
  if(!Number.isSafeInteger(charId)||charId<=0||!Number.isSafeInteger(accountId)||accountId<=0)
    return unavailable('REFINE_CHARACTER_UNAVAILABLE');
  // G8L-211 PK-N5 1b: the snapshot pushed when the window opened carries the same catalog (refine_options_json) at the
  // live row's age (one push); no SQL.
  if(snapshot){const [state,live,model]=await Promise.all([readState(charId),readLive(charId),readModel(charId)]);
    return refineWindow({charId,accountId,state,live,model,row:snapshotRefineRow(snapshot,live?.ageMs),maxAgeMs});}
  const schema=await sql("SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_live_refine'),(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' AND COLUMN_NAME='result_json');");
  if(schema!=='1\t1')return unavailable('REFINE_SCHEMA_UNAVAILABLE');
  const [state,live,model,output]=await Promise.all([readState(charId),readLive(charId),readModel(charId),
    sql(`SELECT revision,inventory_generation,HEX(catalog_json),ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000) FROM persistent_agent_live_refine WHERE char_id=${charId} AND account_id=${accountId} LIMIT 1;`)]);
  let row=null;
  if(output)try{const [revision,inventoryGeneration,hex,age]=output.split('\t');row={revision,inventoryGeneration,
    catalog:JSON.parse(Buffer.from(hex,'hex').toString('utf8')),ageMs:Number(age)};}catch{return unavailable('REFINE_CATALOG_INVALID');}
  return refineWindow({charId,accountId,state,live,model,row,maxAgeMs});
}
// The window from its rows, at once (also the pushed window, service-window-push.mjs).
export function refineWindow({charId,accountId,state,live,model,row,maxAgeMs}) {
  // Hub endpoint presence is projected by Native; the map name alone grants no service.
  const services=live?.map==='g8l_hub'
    ? (Array.isArray(row?.catalog?.services)?row.catalog.services:[]).filter(s=>
      s?.npcName==='G8L_HubRefine' && s.targetMap==='g8l_hub')
    : REFINE_SERVICES;
  return refineSnapshot({charId,accountId,state,live,model,row,maxAgeMs,services});
}
