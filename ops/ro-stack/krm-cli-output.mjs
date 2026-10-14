// CLI output policy for KRM entries. Default stdout is a one-line summary
// (result, failure count, first failure with cause and hint, log path); the
// complete machine-readable JSON goes to a file. --verbose / --full (or
// KRM_VERBOSE=1) restores the full stdout. Exit codes are decided by callers.
// Output files never land in a production root or under a production cwd.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const PRODUCTION_SEGMENT='ghost-island-production';
const PRODUCTION_MARKER='.local/ro-stack/production-deployment-state.json';
let verbose=/^(1|true)$/i.test(process.env.KRM_VERBOSE??'');
// Removes --verbose/--full from argv in place so entry parsers never see them.
export function consumeVerboseFlag(argv=process.argv){
  for(let i=argv.length-1;i>=2;i--)if(argv[i]==='--verbose'||argv[i]==='--full'){argv.splice(i,1);verbose=true;}
  return verbose;
}
export const verboseOutput=()=>verbose;
export const setVerboseOutput=()=>{verbose=true;};
export const productionPath=p=>path.resolve(p).toLowerCase().split(/[\\/]/).includes(PRODUCTION_SEGMENT);
// A cwd is a production root by name or by carrying the production state file.
export const productionRoot=root=>productionPath(root)||fs.existsSync(path.join(root,PRODUCTION_MARKER));
const inside=(child,parent)=>{const r=path.relative(parent,child);return r===''||(!r.startsWith('..')&&!path.isAbsolute(r));};
export function guardedOutput(target,cwd=process.cwd()){
  const resolved=path.resolve(cwd,target);
  return productionPath(resolved)||(inside(resolved,path.resolve(cwd))&&productionRoot(cwd));
}
// Requested directory when allowed; otherwise a temp fallback, or null if even that is guarded.
export function safeOutputDirectory(requested,{cwd=process.cwd(),fallback=path.join(os.tmpdir(),'krm-output')}={}){
  if(requested&&!guardedOutput(requested,cwd))return path.resolve(cwd,requested);
  return guardedOutput(fallback,cwd)?null:path.resolve(fallback);
}
export function writeReportFile(name,report,directory){
  if(!directory)throw Error('KRM_OUTPUT_DIRECTORY_GUARDED');
  fs.mkdirSync(directory,{recursive:true});
  const file=path.join(directory,`${name}-${new Date().toISOString().replaceAll(':','-')}-${process.pid}-${randomUUID()}.json`);
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{encoding:'utf8',flag:'wx'});
  return file;
}
const failuresOf=r=>r.failures??r.collect_all?.failures??(r.error||r.error_code?[r]:[]);
const counts=rows=>rows&&rows.reduce((n,x)=>(n[x.status.toLowerCase()]=(n[x.status.toLowerCase()]??0)+1,n),{});
export function summarizeReport(r,log){
  const failures=failuresOf(r),f=failures[0],rows=r.stages??r.checks??r.collect_all?.checks;
  return {result:r.result??r.collect_all?.result??null,...(typeof r.eligible==='boolean'?{eligible:r.eligible}:{}),
    ...(r.error?{error:r.error}:{}),...(r.error_code?{error_code:r.error_code}:{}),
    ...(rows?{counts:counts(rows)}:{}),failure_count:failures.length,
    first_failure:f?{where:f.stage??f.check??f.transition??null,error_code:f.error_code??f.error,cause:f.cause??null,hint:f.fix??null}:null,
    log:log??null};
}
// Prints the full report (verbose) or writes it to a file and prints the summary.
export function emitReport(name,report,{directory=safeOutputDirectory(process.env.KRM_OUTPUT_DIR),write=s=>process.stdout.write(s+'\n'),pretty=false}={}){
  if(verbose){write(JSON.stringify(report,null,pretty?2:undefined));return null;}
  let log=null,error;
  try{log=writeReportFile(name,report,directory);}catch(e){error=e.message;}
  write(JSON.stringify({...summarizeReport(report,log),...(error?{log_error:error,full:report}:{})}));
  return log;
}
