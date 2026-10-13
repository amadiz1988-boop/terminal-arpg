import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const rows=[];
export function summarizeTimings(spans,total_ms){
  const intervals=spans.filter(r=>!r.total).map(r=>[r.start_ms,r.end_ms]).sort((a,b)=>a[0]-b[0]);
  let cursor=0;const gaps=[];
  for(const [start,end] of intervals){if(start>cursor)gaps.push({phase:'UNMEASURED_GAP',start_ms:cursor,end_ms:start,duration_ms:start-cursor});cursor=Math.max(cursor,end);}
  if(total_ms>cursor)gaps.push({phase:'UNMEASURED_GAP',start_ms:cursor,end_ms:total_ms,duration_ms:total_ms-cursor});
  const gap_ms=gaps.reduce((n,r)=>n+r.duration_ms,0);
  return {total_ms,measured_union_ms:total_ms-gap_ms,unmeasured_ms:gap_ms,steps:spans,gaps};
}
export function beginTiming(phase,total=false){
  const start_ms=performance.now(),started_at=new Date().toISOString();let closed=false;
  return (status='COMPLETED')=>{if(closed)return;closed=true;const end_ms=performance.now();
    rows.push({phase,total,status,started_at,ended_at:new Date().toISOString(),start_ms,end_ms,duration_ms:end_ms-start_ms});};
}
export function timedSync(phase,fn){const end=beginTiming(phase);let status='FAILED';try{const value=fn();status='COMPLETED';return value;}finally{end(status);}}
export async function timedAsync(phase,fn){const end=beginTiming(phase);let status='FAILED';try{const value=await fn();status='COMPLETED';return value;}finally{end(status);}}
// Sequential stage marker: each call closes the previous stage span.
let openMark=null;
export function markPhase(phase,status='COMPLETED'){
  if(openMark)openMark(status);
  openMark=phase?beginTiming(phase):null;
}
export function timingDirectory(env=process.env,cwd=process.cwd()){
  return path.resolve(cwd,env.KRM_TIMING_DIR||'.local/ro-stack/deployment-records/timings');
}
export function persistTimingReport(report,directory=timingDirectory()){
  fs.mkdirSync(directory,{recursive:true});
  const stamp=new Date().toISOString().replaceAll(':','-');
  const file=path.join(directory,`KRM_TIMING_SUMMARY-${stamp}-${process.pid}-${randomUUID()}.json`);
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{encoding:'utf8',flag:'wx'});
  return file;
}
// Diagnostics never change receipts, eligibility or the original exit status.
process.once('exit',code=>{
  markPhase(null,code?'FAILED':'COMPLETED');
  if(!rows.length)return;
  const report={schema:'krm-process-timing-v1',pid:process.pid,time_origin_ms:performance.timeOrigin,...summarizeTimings(rows,performance.now())};
  try{
    const file=persistTimingReport(report);
    try{process.stderr.write('KRM_TIMING_FILE '+file+'\n');}catch{}
  }catch(error){
    try{process.stderr.write('KRM_TIMING_PERSIST_FAILED '+error.message+'\n');}catch{}
  }
  try{
    process.stderr.write('KRM_TIMING_SUMMARY '+JSON.stringify(report)+'\n');
    process.stderr.write('phase\tstart_ms\tend_ms\tduration_ms\n'+[...report.steps,...report.gaps].sort((a,b)=>a.start_ms-b.start_ms).map(r=>[r.phase,r.start_ms.toFixed(3),r.end_ms.toFixed(3),r.duration_ms.toFixed(3)].join('\t')).join('\n')+'\n');
  }catch{/* Timing output must not change the operation outcome. */}
});
