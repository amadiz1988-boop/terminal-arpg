// Explicit synthetic records for oracle tests. Never a Native fixture transport.
import { sealTrace } from './trace.mjs';
export const EXAMPLE_BINDING=Object.freeze({caseId:'pa-example',charId:999999,paSessionId:'synthetic-session',traceId:'synthetic-trace'});
export const exampleState=(patch={})=>({mode:'AUTO_FARM',hp:100,revision:10,generation:1,
  runtimeInstanceId:'synthetic-runtime',map:'prt_fild08',homeMap:'prontera',homeLegal:true,
  supplyRequired:false,potion:21,...patch});
export function rowsFor(dataRows) {
  return dataRows.map(([kind,data],i)=>({...EXAMPLE_BINDING,recordId:'r'+i,kind,data,
    producer:kind==='PROJECTION'||kind==='WEB_ACTION'?'WEB':'RATHENA',
    stream:'synthetic-total-order',epoch:1,sequence:i+1}));
}
export const projectionFor=state=>({webState:state.mode==='PERSISTENT_IDLE'?'READY':'RUNNING',
  runtimeInstanceId:state.runtimeInstanceId,revision:state.revision,generation:state.generation,
  map:state.map,combatActive:state.mode==='AUTO_FARM'});
export function supplyExample(potion=0,{lowHp=false,seed=93}={}) {
  if(![0,19,20,21].includes(potion))throw new Error('EXAMPLE_BOUNDARY');
  const start=exampleState({potion,hp:lowHp?1:100});
  const rows=[['SNAPSHOT',start],['DECISION',{cycle:1,firstCycle:1,initialDelayMs:0,supplyRequired:potion<20}]];
  let final=start;
  if(potion<20) {
    rows.push(['BUTTERFLY',{cycle:1,initialDelayMs:0,consumption:0,weightCheck:'N/A',inventoryRequirement:'N/A',availability:'ALWAYS',map:'prontera'}],
      ['SUPPLY_COMPLETE',{receipt:{authority:'RATHENA',charId:999999,commandId:'synthetic-purchase',receiptId:'purchase-1',itemId:501,
        quantity:100-potion,potionBefore:potion,zenyBefore:10000,zenyAfter:5000},
        readback:{authority:'RATHENA',charId:999999,commandId:'synthetic-purchase',receiptId:'purchase-1',potion:100,zeny:5000}}],
      ['RETURN',{map:'prt_fild08'}]);
    final=exampleState({potion:100,revision:11,generation:2});
    rows.push(['SNAPSHOT',final],['FARM_RESUME',{}]);
  }
  rows.push(['TARGET',{entityId:'mob-1'}],['HIT',{entityId:'mob-1',damage:4}],['PROJECTION',projectionFor(final)]);
  return sealTrace({binding:EXAMPLE_BINDING,seed,records:rowsFor(rows),provenance:{kind:'SYNTHETIC_ORACLE_EXAMPLE'}});
}
export function commandExample() {
  const state=exampleState({mode:'PERSISTENT_IDLE'});
  return sealTrace({binding:EXAMPLE_BINDING,seed:93,records:rowsFor([
    ['SNAPSHOT',state],['COMMAND',{commandId:'cmd1',intentId:'intent1',action:'merchant_buy',expectedRevision:10,expectedGeneration:1}],
    ['ACCEPT',{commandId:'cmd1'}],['EFFECT',{commandId:'cmd1',effectId:'effect1',operation:'BUY'}],
    ['RECEIPT',{commandId:'cmd1',status:'CONFIRMED',receiptId:'receipt1',resultingRevision:10}],
    ['SNAPSHOT',state],
    ['PROJECTION',projectionFor(state)],
  ]),provenance:{kind:'SYNTHETIC_ORACLE_EXAMPLE'}});
}

export function injectFault(trace,{type,recordId}) {
  const records=structuredClone(trace.records),i=records.findIndex(r=>r.recordId===recordId);
  if(i<0)throw new Error('FAULT_RECORD_MISSING');
  if(type==='DROP')records.splice(i,1);
  else if(type==='DUPLICATE')records.splice(i,0,structuredClone(records[i]));
  else if(type==='REORDER'&&i+1<records.length)[records[i],records[i+1]]=[records[i+1],records[i]];
  else if(type==='STALE_PROJECTION'&&records[i].kind==='PROJECTION')records[i].data.revision--;
  else throw new Error('FAULT_NOT_SUPPORTED_OFFLINE');
  const {digest,...payload}=trace;
  return sealTrace({...payload,records,provenance:{...payload.provenance,fault:{type,recordId}}});
}
