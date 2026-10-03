import { hash } from '../../scripts/lib/unified-test/contracts.mjs';
import { iso } from './incident-model.mjs';

// Pure simulation. No timers, notifications, process control or persistent runtime.
export const TRIGGERS = {
  PROCESS_EXIT: ['CRITICAL',0,600000],
  PROCESS_HANG: ['ERROR',120000,600000],
  PORT_DOWN: ['ERROR',30000,300000],
  HTTP_HEALTH_FAIL: ['ERROR',60000,300000],
  HTTP_LATENCY_HIGH: ['WARNING',60000,300000],
  PA_NO_PROGRESS: ['ERROR',120000,600000],
  COMMAND_TIMEOUT: ['ERROR',0,300000],
  RECEIPT_MISSING: ['ERROR',0,300000],
  WEB_PROJECTION_STALE: ['WARNING',60000,300000],
  DB_UNHEALTHY: ['CRITICAL',60000,600000],
  DISK_LOW: ['WARNING',300000,1800000],
  MEMORY_HIGH: ['WARNING',300000,1800000],
  DEPLOYMENT_HEALTH_FAIL: ['ERROR',60000,600000],
  CRASH_DUMP_CREATED: ['INFO',0,300000],
};
const ranks={INFO:0,WARNING:1,ERROR:2,CRITICAL:3};
export function simulateTriggers(samples,{groupWindowMs=300000}={}) {
  if(!Array.isArray(samples)||samples.length>5000||!Number.isSafeInteger(groupWindowMs)||groupWindowMs<0)throw new Error('TRIGGER_INPUT_INVALID');
  const seen=new Set(), signals=[], groups=[];
  for(const s of [...samples].sort((a,b)=>Date.parse(a.observed_time)-Date.parse(b.observed_time)||String(a.id).localeCompare(String(b.id)))) {
    if(!s||typeof s.id!=='string'||!s.id||seen.has(s.id)||!TRIGGERS[s.type]||!iso(s.observed_time)||typeof s.source!=='string'||!s.source||typeof s.resource!=='string'||!s.resource||typeof s.generation!=='string'||!s.generation)throw new Error('TRIGGER_IDENTITY_INVALID');
    seen.add(s.id);
    // "confirmed" is caller-supplied evidence, never an independent live claim.
    if(s.confirmed!==true||s.condition!==true)continue;
    const [severity,window,cooldown]=TRIGGERS[s.type];
    if(!Number.isFinite(s.durationMs)||s.durationMs<window)continue;
    if(['PA_NO_PROGRESS'].includes(s.type)&&s.expectedWork!==true)continue;
    if(['COMMAND_TIMEOUT','RECEIPT_MISSING'].includes(s.type)&&(!s.commandId||s.completeWindow!==true||!iso(s.deadline)||Date.parse(s.observed_time)<Date.parse(s.deadline)))continue;
    if(s.type==='PROCESS_HANG'&&s.progressProbeConfirmed!==true)continue;
    if(s.type==='HTTP_LATENCY_HIGH'&&!(s.value>1000))continue;
    if(s.type==='WEB_PROJECTION_STALE'&&!(s.value>30000&&s.authoritativeRevisionKnown===true))continue;
    if(s.type==='DISK_LOW'&&!(s.value<10))continue;
    if(s.type==='MEMORY_HIGH'&&!(s.value>90))continue;
    const at=new Date(s.observed_time).toISOString();
    const key=hash([s.type,s.source,s.resource,s.generation,s.commandId??null]);
    // Cross-layer aggregation requires explicit dependency binding from the
    // admitted topology snapshot. Mere timestamp proximity never creates it.
    const scope=hash([s.dependencyGroup??s.resource,s.generation]);
    let g=groups.find(g=>g.scope===scope&&Date.parse(at)-Date.parse(g.LAST_SEEN)<=groupWindowMs);
    if(!g){g={INCIDENT_GROUP:'ig-'+hash([scope,s.id]).slice(0,24),scope,ROOT_SIGNAL:s.id,CHILD_SIGNALS:[],ROOT_CAUSE:'UNKNOWN',FIRST_SEEN:at,LAST_SEEN:at,SEVERITY:severity,signals:[],meaning:'FIRST_OBSERVED_SIGNAL_NOT_CAUSE'};groups.push(g);}
    let row=g.signals.find(r=>r.DEDUP_KEY===key);
    if(row){row.LAST_SEEN=at;row.COUNT++;row.SAMPLE_IDS.push(s.id);row.NOTIFICATION_ELIGIBLE=Date.parse(at)-Date.parse(row.LAST_ELIGIBLE_AT)>=cooldown;if(row.NOTIFICATION_ELIGIBLE)row.LAST_ELIGIBLE_AT=at;}
    else {
      row={TRIGGER_ID:s.id,TYPE:s.type,INCIDENT_ID:g.INCIDENT_GROUP,SEVERITY:severity,DEDUP_KEY:key,COOLDOWN:cooldown,SOURCE:s.source,FIRST_SEEN:at,LAST_SEEN:at,STATUS:'OPEN',COUNT:1,SAMPLE_IDS:[s.id],NOTIFICATION_ELIGIBLE:true,LAST_ELIGIBLE_AT:at};
      g.signals.push(row);signals.push(row);if(s.id!==g.ROOT_SIGNAL)g.CHILD_SIGNALS.push(s.id);
    }
    g.LAST_SEEN=at;if(ranks[severity]>ranks[g.SEVERITY])g.SEVERITY=severity;
  }
  return {schema:'incident-trigger-v1',mode:'SIMULATION',groups,signals,notificationsSent:0,recoveryExecuted:false};
}
