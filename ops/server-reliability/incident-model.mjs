import { hash, redact } from '../../scripts/lib/unified-test/contracts.mjs';

export const VERSION = '1.0.0';
export const DOMAINS = ['HOST','PROCESS','GAME_SERVER','PA','WEB','DB','DEPLOYMENT','BACKUP'];
export const HEALTH = ['HEALTHY','DEGRADED','STALLED','UNHEALTHY','RECOVERING','UNKNOWN'];
export const IDS = ['sessionId','charId','commandId','traceId','transactionId','deployId','processId'];
export const iso = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);

// Common project redaction first; complete sensitive header lines and URL
// credentials are additionally excluded from local log exports.
export function protect(value) {
  if (typeof value === 'string') return redact(value
    .replace(/^(Authorization|Cookie|Set-Cookie)\s*:.*$/gmi,'$1: [REDACTED]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi,'$1[REDACTED]@')
    .replace(/\b(password|token|secret|credential)\s*[:=]\s*"[^"]*"/gi,'$1="[REDACTED]"'));
  if (Array.isArray(value)) return value.slice(0,5000).map(protect);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(redact(value)).map(([k,v])=>[k,protect(v)]));
  return value;
}

export function healthOf(o, now) {
  if (!o || o.status !== 'AVAILABLE' || !iso(o.observedAt) || !finite(o.maxAgeMs) || o.maxAgeMs < 0) return 'UNKNOWN';
  const age=now-Date.parse(o.observedAt);
  if (age<0 || age>o.maxAgeMs) return 'UNKNOWN';
  if (o.liveness===false || o.readiness===false) return 'UNHEALTHY';
  if (o.recoveryReceiptVerified===true) return 'RECOVERING';
  if(o.expectedWork===true && o.progress===false) return 'STALLED';
  if(o.degraded===true) return 'DEGRADED';
  if(o.liveness===true && o.readiness===true && (o.progress===true || o.expectedWork===false)) return 'HEALTHY';
  return 'UNKNOWN';
}

export function normalizeEvents(events) {
  if(!Array.isArray(events)||events.length>5000) throw new Error('EVENT_LIMIT');
  const seen=new Set();
  return events.map(e=>{
    if(!e || typeof e.id!=='string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(e.id) || seen.has(e.id)) throw new Error('EVENT_ID_INVALID');
    seen.add(e.id);
    if(!DOMAINS.includes(e.layer)||typeof e.source!=='string'||!e.source||!iso(e.observedAt)) throw new Error('EVENT_SOURCE_INVALID');
    if(e.eventAt!=null&&!iso(e.eventAt)) throw new Error('EVENT_TIME_INVALID');
    if(e.sequence!=null&&(!Number.isSafeInteger(e.sequence)||e.sequence<0)) throw new Error('SEQUENCE_INVALID');
    if(e.clockOffsetMs!=null&&!finite(e.clockOffsetMs)) throw new Error('CLOCK_OFFSET_INVALID');
    const ids=Object.fromEntries(IDS.map(k=>[k,e[k]??null]));
    for(const v of Object.values(ids)) if(v!==null && (typeof v!=='string'&&typeof v!=='number')) throw new Error('CORRELATION_ID_INVALID');
    return protect({id:e.id,layer:e.layer,source:e.source,eventAt:e.eventAt??null,observedAt:e.observedAt,
      timeSource:e.eventAt?'SOURCE_EVENT':'OBSERVER_ONLY',clockDomain:e.clockDomain??null,clockOffsetMs:e.clockOffsetMs??null,
      sequence:e.sequence??null,kind:e.kind??'OBSERVATION',...ids,processStartAt:e.processStartAt??null,
      missingIds:IDS.filter(k=>ids[k]===null)});
  });
}

function sameIdentity(a,b,keys) {
  if(!Array.isArray(keys)||!keys.length||keys.some(k=>!IDS.includes(k))) return false;
  if(keys.includes('processId') && (!iso(a.processStartAt)||a.processStartAt!==b.processStartAt)) return false;
  return keys.every(k=>a[k]!=null&&b[k]!=null&&a[k]===b[k]);
}
function comparableTime(a,b) {
  return iso(a.eventAt)&&iso(b.eventAt)&&a.clockDomain!=null&&a.clockDomain===b.clockDomain;
}

export function firstBroken(events, transitions=[]) {
  if(!Array.isArray(transitions)||transitions.length>5000) throw new Error('TRANSITION_LIMIT');
  const byId=new Map(events.map(e=>[e.id,e])), candidates=[], gaps=[];
  for(const t of transitions) {
    const a=byId.get(t.from),b=byId.get(t.to);
    if(t.outcome!=='FAIL') continue;
    if(!a||!b||!sameIdentity(a,b,t.identityKeys)) {gaps.push('TRANSITION_IDENTITY_OR_EVENT_MISSING');continue;}
    if(!comparableTime(a,b)||Date.parse(a.eventAt)>Date.parse(b.eventAt)) {gaps.push('CLOCK_ORDER_UNPROVEN');continue;}
    if(b.kind==='RECEIPT_MISSING') {
      const w=t.queryWindow;
      if(!w||w.complete!==true||!iso(w.start)||!iso(w.end)||!iso(t.deadline)||
        Date.parse(t.deadline)<Date.parse(a.eventAt)||Date.parse(w.start)>Date.parse(a.eventAt)||Date.parse(w.end)<Date.parse(t.deadline)||
        Date.parse(b.eventAt)<Date.parse(t.deadline)||!sameIdentity(a,w,t.identityKeys)) {
        gaps.push('RECEIPT_ABSENCE_UNPROVEN');continue;
      }
    }
    candidates.push({transition:`${a.kind} -> ${b.kind}`,layer:b.layer,from:a.id,to:b.id,eventAt:b.eventAt,clockDomain:b.clockDomain});
  }
  if(!candidates.length||gaps.length) return {firstBrokenTransition:'UNKNOWN',firstFailureLayer:null,candidates,gaps};
  if(new Set(candidates.map(c=>c.clockDomain)).size!==1) return {firstBrokenTransition:'UNKNOWN',firstFailureLayer:null,candidates,gaps:['CROSS_CLOCK_ORDER_UNPROVEN']};
  candidates.sort((a,b)=>Date.parse(a.eventAt)-Date.parse(b.eventAt));
  if(candidates.length>1&&Date.parse(candidates[0].eventAt)===Date.parse(candidates[1].eventAt)) return {firstBrokenTransition:'UNKNOWN',firstFailureLayer:null,candidates,gaps:['SIMULTANEOUS_FAILURES']};
  return {firstBrokenTransition:candidates[0].transition,firstFailureLayer:candidates[0].layer,candidates,gaps:[],meaning:'EARLIEST_PROVEN_FAILURE_NOT_ROOT_CAUSE'};
}

export function backupVisibility(receipt,now,maxAgeMs=26*3600000) {
  const unknown={health:'UNKNOWN',lastDbBackup:null,lastFileBackup:null,lastSuccess:null,size:null,sha256:null,destination:null,retention:null,restoreTested:'UNKNOWN',ageMs:null,gaps:['VERIFIED_BACKUP_RECEIPT_MISSING']};
  if(!receipt||receipt.result!=='PASS'||!iso(receipt.completedAt)||!/^([a-f0-9]{64})$/i.test(receipt.sha256??'')||!finite(receipt.size)||receipt.size<=0) return unknown;
  const age=now-Date.parse(receipt.completedAt);
  if(age<0)return {...unknown,gaps:['BACKUP_CLOCK_INVALID']};
  const restored=receipt.restore?.result==='PASS'&&receipt.restore?.backupSha256===receipt.sha256&&iso(receipt.restore?.completedAt)&&Date.parse(receipt.restore.completedAt)>=Date.parse(receipt.completedAt)&&Date.parse(receipt.restore.completedAt)<=now&&receipt.restore?.environment==='ISOLATED'&&receipt.restore?.dbStarted===true&&receipt.restore?.integrityPassed===true&&receipt.restore?.knownQueriesPassed===true;
  return {health:age>maxAgeMs?'DEGRADED':'UNKNOWN',lastDbBackup:receipt.kind==='DB'?receipt.completedAt:null,lastFileBackup:receipt.kind==='FILES'?receipt.completedAt:null,lastSuccess:receipt.completedAt,size:receipt.size,sha256:receipt.sha256,destination:receipt.destination??null,retention:receipt.retention??null,restoreTested:restored?'REPORTED_PASS':'UNKNOWN',ageMs:age,gaps:restored?['IMPORTED_RECEIPT_NOT_INDEPENDENTLY_VERIFIED']:['RESTORE_PROOF_MISSING'],provenance:'IMPORTED_RECEIPT'};
}

export function groupAlerts(candidates) {
  const groups=new Map();
  for(const c of candidates) {
    const key=hash([c.layer,c.from,c.to,c.transition]);
    const g=groups.get(key)??{dedupKey:key,incidentGroup:key,severity:'ERROR',cooldownMs:300000,escalation:'REQUIRES_POLICY',count:0,notificationsSent:0};
    g.count++;groups.set(key,g);
  }
  return [...groups.values()];
}
