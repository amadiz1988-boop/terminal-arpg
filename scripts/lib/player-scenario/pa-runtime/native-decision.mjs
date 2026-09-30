// Read-only producer contract verification. File evidence stays L3; this does
// not manufacture full-loop events, sequence numbers, clocks or G97 case IDs.
import { hash } from '../../unified-test/contracts.mjs';
const uint=v=>Number.isSafeInteger(v)&&v>=0;
const text=v=>typeof v==='string'&&v.length>0;
const state=v=>v&&['revision','generation','epoch','target','hp','sp','potion'].every(k=>uint(v[k]))&&text(v.mode)&&text(v.map);

export function ingestNativeDecision(bytes,{startReceipt}={}) {
  const raw=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
  const base={evidenceTier:'L3',liveAcceptance:'NOT_RUN',browserAcceptance:'NOT_RUN',
    supplyClosedLoop:'NOT_MEASURED',rawSha256:hash(raw),clockOffset:'NOT_MEASURED',
    initialDelayMeaning:'REMAINING_NATIVE_SUPPLY_GRACE_GATE',caseIdSource:'NATIVE_START_COMMAND'};
  const stop=(reason,result='BLOCKED')=>({...base,result,reason});
  if(raw.length>8*1024*1024)return stop('CAPTURE_SIZE_LIMIT');
  if(!startReceipt||startReceipt.status!=='CONFIRMED'||startReceipt.action!=='start_farm'||
      !text(startReceipt.commandId)||!uint(startReceipt.charId)||startReceipt.charId===0)
    return stop('OBSERVED_START_RECEIPT_REQUIRED');
  let records;
  try {
    records=raw.toString('utf8').split(/\r?\n/).filter(line=>line.trim()).map(line=>{
      // Exported JSON or the exact Native console marker, including timestamp prefix.
      const marker=line.indexOf('PA_DECISION_TRACE ');
      return JSON.parse(marker>=0?line.slice(marker+'PA_DECISION_TRACE '.length):line);
    });
  } catch {return stop('NATIVE_CAPTURE_JSON_INVALID');}
  if(!records.length||records.length>64)return stop('NATIVE_CAPTURE_RECORD_BOUNDS');
  let previous;
  for(const row of records) {
    if(row?.schema!=='ghost-island.pa-decision.v1'||row.producer!=='RATHENA'||row.availability!=='COMPLETE'||
       row.caseIdSource!=='NATIVE_START_COMMAND'||row.caseId!==row.startCommandId||
       !text(row.paSessionId)||!text(row.clockId)||!text(row.decision)||
       !uint(row.sequence)||row.sequence===0||!uint(row.cycle)||row.cycle===0||row.firstCycle!==1||
       !uint(row.nativeTimeMs)||!uint(row.initialDelayMs)||typeof row.supplyRequired!=='boolean'||
       !state(row.stateBefore)||!state(row.stateAfter)||!uint(row.attackFence?.newAttackInitiations)||
       typeof row.attackFence?.noNewAttackInitiation!=='boolean')return stop('NATIVE_PRODUCER_FIELDS_MISSING');
    if(row.startCommandId!==startReceipt.commandId||row.charId!==startReceipt.charId)
      return stop('NATIVE_START_RECEIPT_BINDING','FAIL');
    if(previous&&(row.paSessionId!==previous.paSessionId||row.clockId!==previous.clockId||
       row.sequence<=previous.sequence||row.cycle<=previous.cycle||row.nativeTimeMs<previous.nativeTimeMs))
      return stop('NATIVE_PRODUCER_ORDER_OR_SESSION','FAIL');
    if(row.attackFence.noNewAttackInitiation!==(row.attackFence.newAttackInitiations===0))
      return stop('NATIVE_ATTACK_FENCE_INCONSISTENT','FAIL');
    if(row.supplyRequired&&(!row.attackFence.noNewAttackInitiation||row.initialDelayMs!==0))
      return stop('FIRST_CYCLE_SUPPLY_INVARIANT','FAIL');
    previous=row;
  }
  if(records[0].cycle!==1||records[0].sequence!==1)return stop('FIRST_CYCLE_NOT_CAPTURED','FAIL');
  return {...base,result:'PASS',reason:null,verificationScope:'PRODUCER_CONTRACT_AND_ATTACK_DELAY_ONLY',
    records,recordCount:records.length,startReceiptSha256:hash(startReceipt),
    eventTimeSource:'NATIVE_GETTICK',orderingSource:'NATIVE_SESSION_CYCLE_SEQUENCE',
    targetAcquisition:'NOT_MEASURED',butterfly:'NOT_MEASURED',cleanup:'NOT_MEASURED'};
}
