// Offline derivation from already-recorded immutable Native DB command events.
// No service access, requests or gameplay mutations.
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {DATA_DIR} from './lib-common.mjs';
import {matchChanges} from './lib-latency.mjs';
const out=resolve(process.argv[2]??join(DATA_DIR,'fixture-rounds')),r=JSON.parse(await readFile(join(out,'RESULT.json'),'utf8'));
for(const [key,round]of Object.entries(r.rounds)){
 if(!round.viewers)continue;
 const file=join(out,`latency-${key}-samples.json`),raw=JSON.parse(await readFile(file,'utf8'));
 let eventText='';try{eventText=await readFile(join(out,`scenario-${key}.jsonl`),'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
 const events=eventText.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
 const nativePhaseEvents=events.filter(e=>e.state==='CONFIRMED'&&['start_farm','stop_farm'].includes(e.action)&&e.eventMs).map(e=>({charId:e.charId,field:'phase',before:e.action==='start_farm'?'IDLE':'AUTO_FARM',value:e.action==='start_farm'?'AUTO_FARM':'IDLE',domValue:e.action==='start_farm'?'掛機中':'待機中',tDb:Number(e.eventMs),tServer:Number(e.eventMs)-round.clock.db.offsetMs,commandId:e.commandId,resultingRevision:e.resultingRevision,source:'Immutable Native confirmed start_farm/stop_farm persistent_agent_command.confirmed_at DB event timestamp'}));
 const native=[...(raw.nativeChanges??[]),...nativePhaseEvents];
 const matched=matchChanges(native,raw.dom,round.clock,new Date(round.windowStart).getTime(),new Date(round.latencyObservationEnd).getTime());
 for(const l of Object.values(matched.fields))l.status=l.n?'NATIVE_DB_EVENT_TO_VISIBLE_DOM':'NOT_MEASURED';
 round.originalProjectionPhaseLatency??=round.latency.phase;
 round.latency=matched.fields;
 round.latencyMethod='Immutable Native execution/confirmation DB event time to uniquely matching visible DOM field transition. HP/SP: TEST_FIXTURE_COMMAND EXECUTED event; phase AFK/idle: persistent_agent_command.confirmed_at. No request RTT or snapshot authoritativeAt.';
 round.phaseCoverage={observedRuntimePhases:[...new Set(raw.changes.filter(c=>c.field==='phase').flatMap(c=>[c.before,c.value]))],supplyChanges:raw.changes.filter(c=>c.field==='phase'&&['SUPPLY','INVENTORY_MAINTENANCE','RETURN_TO_FARM'].includes(c.value)).length};
 raw.nativePhaseEvents=nativePhaseEvents;raw.originalDbPhaseSamples??=raw.samples.filter(s=>s.field==='phase');raw.samples=matched.samples;
 await writeFile(file,JSON.stringify(raw,null,2));
}
const nonzero=Object.values(r.rounds).filter(x=>x.viewers);
r.validation={allRounds:Object.keys(r.rounds).length===r.meta.levels.length*r.meta.widths.length,allFieldsAtLeast20:nonzero.every(x=>Object.values(x.latency).every(l=>l.n>=20)),allScenariosConfirmed:nonzero.every(x=>x.scenario?.status==='SCRIPT_EXECUTED'),allRequiredSupplyObserved:nonzero.every(x=>x.phaseCoverage.supplyChanges>0),takenTrueCount:nonzero.reduce((s,x)=>s+x.takenTrueCount,0)};
r.status=Object.values(r.validation).slice(0,4).every(Boolean)&&r.validation.takenTrueCount===0?'COMPLETE':'PARTIAL';
r.latencyDerivation={script:'recompute-latency.mjs',method:'Native persisted execution/confirmation event time, after executor mutation, to matching rAF DOM value change',limitation:'In-command mutation-to-result-record interval is not timed. Intermediate states missed by DOM and ambiguous value matches are excluded. Actual SUPPLY transition coverage is separate.'};
await writeFile(join(out,'RESULT.json'),JSON.stringify(r,null,2));
console.log(JSON.stringify({status:r.status,validation:r.validation,latency:Object.fromEntries(nonzero.map(x=>[`${x.viewers}-${x.width}`,x.latency]))}));
