// Pure, bounded evidence oracle. No sockets, game writes, runtime control or
// fabricated Native events. Even a passing historical capture is only L3 proof.
import { isDeepStrictEqual } from 'node:util';
import { hash, percentiles } from '../../unified-test/contracts.mjs';
import { shrinkSequence } from '../farm/stateful.mjs';
import { expectedSupplyRequired } from '../farm/supply-trigger.mjs';
import { NATIVE_MODES, expectedWebState, SOAK_PROFILES } from './model.mjs';

export const TRACE_SCHEMA='ghost-island.pa-trace.v1';
const BINDING=['caseId','charId','paSessionId','traceId'];
export const TRACE_KINDS=Object.freeze(['SNAPSHOT','COMMAND','ACCEPT','RECEIPT','LOOKUP','EFFECT','DECISION','BUTTERFLY',
  'SUPPLY_COMPLETE','RETURN','FARM_RESUME','TARGET','ATTACK','HIT','KILL','INTERRUPT',
  'RESUME_AUTHORITY','STOP_FENCE','RESTART','PROJECTION','WEB_ACTION']);
const KINDS=new Set(TRACE_KINDS);
const SERVER=new Set(['SNAPSHOT','ACCEPT','RECEIPT','EFFECT','DECISION','BUTTERFLY','SUPPLY_COMPLETE',
  'RETURN','FARM_RESUME','TARGET','ATTACK','HIT','KILL','INTERRUPT','RESUME_AUTHORITY','STOP_FENCE','RESTART']);
const POLICY={buyRules:[{itemId:501,minAmount:20,maxAmount:100}]};
const nonempty=v=>typeof v==='string'&&v.length>0;
const uint=v=>Number.isSafeInteger(v)&&v>=0;

export function sealTrace({binding,records,origin='SYNTHETIC',seed=null,complete=true,provenance={}}) {
  const capture={schema:TRACE_SCHEMA,origin,binding,seed,complete,provenance,records};
  return {...capture,digest:hash(capture)};
}
export function checkTraceEnvelope(trace) {
  if(trace?.schema!==TRACE_SCHEMA||!['SYNTHETIC','HISTORICAL_REPLAY'].includes(trace.origin))return 'TRACE_SCHEMA_OR_ORIGIN';
  if(!trace.binding||BINDING.some(k=>k==='charId'?!Number.isSafeInteger(trace.binding[k])||trace.binding[k]<=0:!nonempty(trace.binding[k])))return 'TRACE_BINDING_MISSING';
  if(!Array.isArray(trace.records)||trace.records.length<1||trace.records.length>10000)return 'TRACE_RECORD_BOUNDS';
  const {digest,...payload}=trace;
  if(digest!==hash(payload))return 'TRACE_DIGEST_MISMATCH';
  if(trace.complete!==true)return 'TRACE_WINDOW_INCOMPLETE';
  return null;
}

export function verifyTrace(trace,{requiredInvariants=[]}={}) {
  const base={evidenceTier:'L3',liveAcceptance:'NOT_RUN',browserAcceptance:'NOT_RUN',origin:trace?.origin??null,
    seed:trace?.seed??null,digest:trace?.digest??null,measuredInvariants:[],duplicateDeliveries:0};
  const malformed=checkTraceEnvelope(trace);
  if(malformed)return {...base,result:'BLOCKED',firstBrokenTransition:malformed};
  const commands=new Map(),intents=new Set(),effects=new Set(),deaths=new Set(),records=new Map(),streams=new Map();
  const measured=new Set();let state=null,stopped=false,yielded=false,supply=null,projectionSeen=false,target=null,expectedRuntime=null;
  const stop=(result,id,index)=>{throw {paFailure:true,result,firstBrokenTransition:id,index};};
  const check=(id,ok,i)=>{measured.add(id);if(!ok)stop('FAIL',id,i);};
  const need=(id,ok,i)=>{if(!ok)stop('BLOCKED',id,i);};
  try {
    for(const [i,row] of trace.records.entries()) {
      need('TRACE_RECORD_FIELDS',row&&KINDS.has(row.kind)&&nonempty(row.recordId)&&nonempty(row.stream)&&uint(row.epoch)&&uint(row.sequence),i);
      check('TRACE_IDENTITY_BINDING',BINDING.every(k=>row[k]===trace.binding[k]),i);
      need('SERVER_ORDERING_PROVENANCE',!SERVER.has(row.kind)||['RATHENA','PA','DB'].includes(row.producer),i);
      need('GAME_EFFECT_RATHENA_AUTHORITY',!['EFFECT','HIT','KILL','RETURN','BUTTERFLY'].includes(row.kind)||row.producer==='RATHENA',i);
      if(records.has(row.recordId)) {
        check('DUPLICATE_DELIVERY_IDENTICAL',isDeepStrictEqual(records.get(row.recordId),row),i);
        base.duplicateDeliveries++;continue;
      }
      records.set(row.recordId,row);
      const previous=streams.get(row.stream);
      check('PRODUCER_ORDER',!previous||row.epoch>previous.epoch||(row.epoch===previous.epoch&&row.sequence>previous.sequence),i);
      streams.set(row.stream,{epoch:row.epoch,sequence:row.sequence});
      const d=row.data??{};
      if(row.kind==='SNAPSHOT') {
        need('AUTHORITATIVE_STATE_FIELDS',NATIVE_MODES.includes(d.mode)&&uint(d.hp)&&uint(d.revision)&&uint(d.generation)&&
          nonempty(d.runtimeInstanceId)&&nonempty(d.map)&&typeof d.supplyRequired==='boolean'&&uint(d.potion),i);
        check('RUNTIME_INSTANCE_BINDING',expectedRuntime===null||d.runtimeInstanceId===expectedRuntime,i);
        expectedRuntime=d.runtimeInstanceId;
        if(state&&state.runtimeInstanceId===d.runtimeInstanceId) {
          check('REVISION_MONOTONIC',d.revision>=state.revision,i);
          check('GENERATION_MONOTONIC',d.generation>=state.generation,i);
        }
        if(state&&(state.map!==d.map||state.runtimeInstanceId!==d.runtimeInstanceId))target=null;
        state={...d};
        projectionSeen=false;
        for(const cmd of commands.values())if(['CONFIRMED','REJECTED'].includes(cmd.status)) {
          if(cmd.status==='CONFIRMED')check('COMMAND_READBACK_REVISION',d.revision>=cmd.receipt.resultingRevision,i);
          cmd.readback=true;
        }
      } else if(row.kind==='COMMAND') {
        need('COMMAND_IDENTITY',nonempty(d.commandId)&&nonempty(d.intentId)&&nonempty(d.action)&&uint(d.expectedRevision)&&uint(d.expectedGeneration),i);
        check('NO_DUPLICATE_COMMAND',!commands.has(d.commandId)&&!intents.has(d.intentId),i);
        commands.set(d.commandId,{...d,status:'PENDING',accepted:false});intents.add(d.intentId);
      } else if(row.kind==='ACCEPT') {
        const cmd=commands.get(d.commandId);need('ACCEPT_ORIGINAL_COMMAND',cmd&&state,i);
        check('ACCEPT_REVISION_GENERATION',cmd.expectedRevision===state.revision&&cmd.expectedGeneration===state.generation,i);
        check('ACCEPT_AT_MOST_ONCE',!cmd.accepted,i);cmd.accepted=true;
      } else if(row.kind==='RECEIPT') {
        const cmd=commands.get(d.commandId);need('RECEIPT_ORIGINAL_COMMAND',cmd,i);
        need('RECEIPT_STATUS', ['CONFIRMED','REJECTED','UNCERTAIN','TIMEOUT'].includes(d.status),i);
        check('RECEIPT_TERMINAL_STABLE',!['CONFIRMED','REJECTED'].includes(cmd.status)||cmd.status===d.status,i);
        if(['CONFIRMED','REJECTED'].includes(cmd.status))check('RECEIPT_PAYLOAD_STABLE',isDeepStrictEqual(cmd.receipt,d),i);
        if(d.status==='CONFIRMED')need('CONFIRMED_AFTER_ACCEPT',cmd.accepted&&nonempty(d.receiptId)&&uint(d.resultingRevision),i);
        if(d.status==='REJECTED')need('REJECTION_REASON',nonempty(d.reason),i);
        cmd.status=d.status;cmd.receipt=d;cmd.readback=false;projectionSeen=false;
      } else if(row.kind==='LOOKUP') {
        need('LOOKUP_ORIGINAL_COMMAND',commands.has(d.commandId),i);
        // Lookup records do not decide success; a correlated RECEIPT must follow.
      } else if(row.kind==='EFFECT') {
        const cmd=commands.get(d.commandId);need('EFFECT_ACCEPTED_COMMAND',cmd?.accepted&&nonempty(d.operation)&&nonempty(d.effectId),i);
        const key=d.commandId+'|'+d.operation;
        check('AT_MOST_ONCE_SIDE_EFFECT',!effects.has(key),i);effects.add(key);
        check('REJECTED_COMMAND_NO_EFFECT',cmd.status!=='REJECTED',i);
      } else if(row.kind==='DECISION') {
        need('FIRST_CYCLE_TRACE',state&&uint(d.cycle)&&uint(d.firstCycle)&&uint(d.initialDelayMs)&&typeof d.supplyRequired==='boolean',i);
        const required=expectedSupplyRequired(POLICY,{items:{501:state.potion}}).required;
        check('SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD',d.supplyRequired===required,i);
        if(required) {
          check('SUPPLY_TRIGGER_INITIAL_DELAY',d.cycle===d.firstCycle&&d.initialDelayMs===0,i);
          need('SUPPLY_HOME_REQUIRED',nonempty(state.homeMap)&&state.homeLegal===true,i);
          supply={cycle:d.cycle,originalMap:state.map,homeMap:state.homeMap,wing:false,complete:false,returned:false};
          state.supplyRequired=true;
        }
      } else if(row.kind==='BUTTERFLY') {
        need('SUPPLY_REQUIRED_BEFORE_BUTTERFLY',supply,i);
        check('SUPPLY_REQUIRED_TRUE_BUTTERFLY_WING_STARTS',d.cycle===supply.cycle&&d.initialDelayMs===0,i);
        check('BUTTERFLY_WING_CONSUMPTION',d.consumption===0,i);
        check('BUTTERFLY_WING_WEIGHT_CHECK',d.weightCheck==='N/A'&&d.inventoryRequirement==='N/A'&&d.availability==='ALWAYS',i);
        check('BUTTERFLY_SAVED_HOME',d.map===supply.homeMap,i);supply.wing=true;
      } else if(row.kind==='SUPPLY_COMPLETE') {
        need('SUPPLY_WING_BEFORE_PURCHASE',supply?.wing,i);
        const receipt=d.receipt,read=d.readback;
        need('SUPPLY_PURCHASE_RECEIPT_READBACK',receipt?.authority==='RATHENA'&&read?.authority==='RATHENA'&&
          receipt.charId===trace.binding.charId&&read.charId===trace.binding.charId&&nonempty(receipt.commandId)&&
          receipt.commandId===read.commandId&&nonempty(receipt.receiptId)&&receipt.receiptId===read.receiptId,i);
        check('SUPPLY_COMPLETE_TO_MAX',receipt.itemId===501&&uint(receipt.quantity)&&receipt.quantity>0&&
          receipt.potionBefore+receipt.quantity===100&&read.potion===100&&uint(read.zeny)&&
          read.zeny===receipt.zenyAfter&&receipt.zenyAfter<receipt.zenyBefore,i);
        supply.complete=true;
      } else if(row.kind==='RETURN') {
        need('SUPPLY_COMPLETE_BEFORE_RETURN',supply?.complete,i);
        check('RETURN_ORIGINAL_FARM_MAP',d.map===supply.originalMap,i);supply.returned=true;
      } else if(row.kind==='FARM_RESUME') {
        need('SUPPLY_COMPLETE_BEFORE_FARM_RESUME',supply?.complete&&supply?.returned,i);
        check('FARM_RESUME_AUTHORITY',state?.mode==='AUTO_FARM'&&state.map===supply.originalMap&&state.potion===100&&!yielded&&!stopped,i);
        supply=null;
      } else if(['TARGET','ATTACK','HIT'].includes(row.kind)) {
        need('COMBAT_AUTHORITATIVE_STATE',state,i);
        check('DEAD_NO_ATTACK',state.hp>0&&state.mode!=='DEAD',i);
        check('PERSISTENT_IDLE_NO_COMBAT',state.mode!=='PERSISTENT_IDLE',i);
        check('SERVICE_NO_COMBAT',!state.serviceActive&&!state.mode.startsWith('SERVICE_'),i);
        check('SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET_OR_ATTACK',!state.supplyRequired&&!supply,i);
        check('MAP_TRANSITION_NO_COMBAT',!state.mapTransition,i);
        check('STOPPED_NO_LATER_ATTACK',!stopped,i);
        check('PLAYER_INTERRUPT_PA_YIELDS',!yielded,i);
        need('COMBAT_ENTITY_ID',nonempty(d.entityId),i);
        if(row.kind==='TARGET')target=d.entityId;
        else {need('COMBAT_TARGET_NOT_OBSERVED',target,i);check('COMBAT_TARGET_BINDING',target===d.entityId,i);}
        if(row.kind==='HIT')check('REAL_POSITIVE_HIT',Number.isFinite(d.damage)&&d.damage>0,i);
      } else if(row.kind==='KILL') {
        need('AUTHORITATIVE_DEATH_ID',nonempty(d.deathId),i);
        check('MONSTER_KILL_EXACTLY_ONCE',!deaths.has(d.deathId),i);deaths.add(d.deathId);
      } else if(row.kind==='INTERRUPT') {
        need('PLAYER_CONTROL_FENCE',d.owner==='PLAYER'&&uint(d.fenceRevision),i);yielded=true;
      } else if(row.kind==='RESUME_AUTHORITY') {
        need('EXPLICIT_PLAYER_REAUTHORISATION',d.owner==='SERVER_AGENT'&&d.explicitPlayerIntent===true&&nonempty(d.commandId),i);
        const cmd=commands.get(d.commandId);need('REAUTHORISATION_CONFIRMED',cmd?.status==='CONFIRMED',i);yielded=false;stopped=false;
      } else if(row.kind==='STOP_FENCE') {
        const cmd=commands.get(d.commandId);need('STOP_CONFIRMED_FENCE',cmd?.action==='stop_farm'&&cmd.status==='CONFIRMED'&&uint(d.fenceRevision),i);stopped=true;
      } else if(row.kind==='RESTART') {
        need('RESTART_DURABLE_INTENT',d.intentPreserved===true&&d.playerOwnerPreserved===true&&nonempty(d.runtimeInstanceId),i);
        expectedRuntime=d.runtimeInstanceId;
        state=null;target=null; // New generation/attach must be read; no automatic decision replay.
      } else if(row.kind==='PROJECTION') {
        need('PROJECTION_READBACK_BOUNDARY',state&&uint(d.revision)&&uint(d.generation),i);
        check('WEB_SESSION_IDENTITY',d.runtimeInstanceId===state.runtimeInstanceId,i);
        check('WEB_FRESHNESS',d.revision===state.revision&&d.generation===state.generation,i);
        const expected=expectedWebState(state);need('WEB_PROJECTION_CONTRACT_MISSING',expected,i);
        check('WEB_STATE_MATCHES_AUTHORITY',d.webState===expected&&d.map===state.map,i);
        check('WEB_COMBAT_STATE',typeof d.combatActive==='boolean'&&(expected==='RUNNING'||d.combatActive===false),i);
        projectionSeen=true;
      }
    }
    for(const cmd of commands.values())check('REJECTED_COMMAND_NO_EFFECT',cmd.status!=='REJECTED'||![...effects].some(key=>key.startsWith(cmd.commandId+'|')),trace.records.length);
    need('COMMAND_RESULT_UNRESOLVED',[...commands.values()].every(c=>['CONFIRMED','REJECTED'].includes(c.status)),trace.records.length);
    need('COMMAND_AUTHORITATIVE_READBACK_MISSING',[...commands.values()].every(c=>c.readback===true),trace.records.length);
    need('SUPPLY_CLOSED_LOOP_INCOMPLETE',!supply,trace.records.length);
    need('WEB_PROJECTION_NOT_OBSERVED',projectionSeen,trace.records.length);
    need('REQUIRED_INVARIANT_NOT_MEASURED',Array.isArray(requiredInvariants)&&requiredInvariants.every(id=>measured.has(id)),trace.records.length);
    return {...base,result:'PASS',firstBrokenTransition:null,measuredInvariants:[...measured],commands:commands.size};
  }catch(error) {
    if(!error.paFailure)throw error;
    return {...base,...error,paFailure:undefined,measuredInvariants:[...measured]};
  }
}

// Reducer preserves the original failure, identity, order and a closed window.
// Missing preconditions are BLOCKED and never count as reproducing a FAIL.
export async function shrinkTrace(trace,{maxRuns=60}={}) {
  if(!uint(maxRuns)||maxRuns<1||maxRuns>200)throw new Error('SHRINK_BOUND');
  const initial=verifyTrace(trace);
  if(initial.result!=='FAIL')return {reproduced:false,reason:'TRACE_HAS_NO_PROVEN_FAILURE',trace};
  const reseal=records=>{const {digest,...capture}=trace;return sealTrace({...capture,records});};
  const requiredDecisions=trace.records.filter(r=>r.kind==='DECISION').map(r=>r.recordId);
  const minimized=await shrinkSequence(trace.records,async records=>{
    const result=verifyTrace(reseal(records));return result.result==='FAIL'?result.firstBrokenTransition:null;
  },{maxRuns,isLegal:records=>records.length>0&&records[0].kind==='SNAPSHOT'&&
    requiredDecisions.every(id=>records.some(r=>r.recordId===id))&&records.some(r=>r.kind==='PROJECTION')});
  return {...minimized,trace:reseal(minimized.minimized),evidenceTier:'L3',seed:trace.seed};
}

// Clock-domain equality is mandatory; no arrival-time substitution.
export function latencySummary(pairs) {
  const groups=new Map();let incomparable=0;
  for(const row of pairs) {
    if(!row.clockId||row.clockId!==row.endClockId||!Number.isFinite(row.start)||!Number.isFinite(row.end)||row.end<row.start) {incomparable++;continue;}
    const samples=groups.get(row.metric)??[];samples.push(row.end-row.start);groups.set(row.metric,samples);
  }
  return {metrics:Object.fromEntries([...groups].map(([k,v])=>[k,percentiles(v)])),incomparable};
}

export function soakSummary(samples,{profile='SHORT_SMOKE',noProgressBudgetMs}={}) {
  if(!Object.hasOwn(SOAK_PROFILES,profile))throw new Error('SOAK_PROFILE');
  if(!Array.isArray(samples)||samples.length<2||samples.length>10000)return {result:'BLOCKED',reason:'SOAK_SAMPLE_BOUNDS'};
  if(!Number.isFinite(noProgressBudgetMs)||noProgressBudgetMs<=0)return {result:'BLOCKED',reason:'OPERATION_PROGRESS_BUDGET_REQUIRED'};
  const violations=[];let progress=samples[0].at;
  for(let i=1;i<samples.length;i++) {
    const a=samples[i-1],b=samples[i];
    if(!nonempty(b.clockId)||a.clockId!==b.clockId||!Number.isFinite(a.at)||!Number.isFinite(b.at)||b.at<=a.at)return {result:'BLOCKED',reason:'SOAK_MONOTONIC_CLOCK_REQUIRED'};
    if(b.progress!==a.progress||!a.active)progress=b.at;
    if(b.active===true&&b.at-progress>noProgressBudgetMs)violations.push({id:'STATE_STUCK',index:i});
    if(b.ownerCount>1)violations.push({id:'SESSION_DRIFT',index:i});
    if(b.stopped&&b.targetLocked)violations.push({id:'TARGET_LOCK_LEAK',index:i});
  }
  const durationMs=samples.at(-1).at-samples[0].at;
  const covered=durationMs>=SOAK_PROFILES[profile]*1000;
  return {result:violations.length?'FAIL':covered?'PASS':'BLOCKED',reason:!violations.length&&!covered?'SOAK_DURATION_INCOMPLETE':null,violations,durationMs,profile,
    requestedDurationMs:SOAK_PROFILES[profile]*1000,profileDurationCovered:durationMs>=SOAK_PROFILES[profile]*1000,
    liveAcceptance:'NOT_RUN',evidenceTier:'L3',
    memoryGrowth:Number.isFinite(samples[0].memoryBytes)&&Number.isFinite(samples.at(-1).memoryBytes)?samples.at(-1).memoryBytes-samples[0].memoryBytes:null,
    receiptBacklog:percentiles(samples.map(s=>s.receiptBacklog)),eventBacklog:percentiles(samples.map(s=>s.eventBacklog))};
}
