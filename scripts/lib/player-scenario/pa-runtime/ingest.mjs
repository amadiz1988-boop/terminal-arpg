// Normalize captured producer records without manufacturing missing facts.
// A file replay is always L3, even when the original producer was Native.
import { hash } from '../../unified-test/contracts.mjs';
import { sealTrace,verifyTrace } from './trace.mjs';
export function ingestCapture(bytes,{binding,startCommandId,provenance={}}={}) {
  const raw=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
  if(raw.length>8*1024*1024)return {result:'BLOCKED',reason:'CAPTURE_SIZE_LIMIT'};
  let records;
  try{records=raw.toString('utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));}
  catch{return {result:'BLOCKED',reason:'CAPTURE_JSON_INVALID',rawSha256:hash(raw)};}
  const base={rawSha256:hash(raw),recordCount:records.length,evidenceTier:'L3',liveAcceptance:'NOT_RUN'};
  if(!binding||typeof startCommandId!=='string'||!startCommandId)return {...base,result:'BLOCKED',reason:'CAPTURE_START_BINDING_REQUIRED'};
  const decision=records.find(r=>r.kind==='DECISION');
  if(!decision)return {...base,result:'BLOCKED',reason:'NATIVE_FIRST_CYCLE_PRODUCER_MISSING'};
  const d=decision.data;
  const integer=v=>Number.isSafeInteger(v)&&v>=0;
  if(!['PA','RATHENA'].includes(decision.producer)||!d||d.startCommandId!==startCommandId||
      !integer(d.cycle)||!integer(d.firstCycle)||!integer(d.initialDelayMs)||
      typeof d.supplyRequired!=='boolean'||typeof d.noNewAttackInitiation!=='boolean'||
      !Number.isFinite(d.nativeTimeMs)||typeof d.clockId!=='string'||!d.clockId||
      !d.stateBefore||!d.stateAfter||!Object.hasOwn(d.stateBefore,'target')||
      !['mode','revision','generation','epoch'].every(k=>Object.hasOwn(d.stateBefore,k)))
    return {...base,result:'BLOCKED',reason:'NATIVE_FIRST_CYCLE_FIELDS_MISSING'};
  const trace=sealTrace({binding,records,origin:'HISTORICAL_REPLAY',provenance:{...provenance,rawSha256:base.rawSha256,startCommandId}});
  if(!records.some(r=>r.kind==='COMMAND'&&r.data?.commandId===startCommandId&&r.data?.action==='start_farm'))return {...base,result:'BLOCKED',reason:'CAPTURE_START_COMMAND_NOT_OBSERVED'};
  if(d.cycle!==d.firstCycle)return {...base,result:'FAIL',reason:'FIRST_CYCLE_NOT_CAPTURED'};
  if(d.supplyRequired&&(!d.noNewAttackInitiation||d.initialDelayMs!==0))return {...base,result:'FAIL',reason:'FIRST_CYCLE_SUPPLY_INVARIANT'};
  const verification=verifyTrace(trace);
  return {...base,result:verification.result,reason:verification.firstBrokenTransition,trace,verification,
    eventTimeSource:'NATIVE_DECLARED_CLOCK',orderingSource:'PRODUCER_EPOCH_SEQUENCE',clockOffset:'NOT_MEASURED'};
}
