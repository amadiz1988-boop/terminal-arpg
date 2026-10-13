// Run the existing Browser and read-only health CLIs together after apply.
// Join both before the caller generates acceptance or attempts finalize.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {safeOutputDirectory} from './krm-cli-output.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const scripts={browser:'krm-test-player-browser.mjs',health:'krm-release-executor.mjs'};
const need=(ok,code)=>{if(!ok)throw Error('KRM_PARALLEL_'+code);};
function args(a){
  need(Array.isArray(a)&&a.length%2===0&&a.every(x=>typeof x==='string'),'ARGS');
  const keys=a.filter((_,i)=>i%2===0);need(keys.every(k=>k.startsWith('--'))&&new Set(keys).size===keys.length,'ARGS');
  return Object.fromEntries(keys.map((k,i)=>[k,a[i*2+1]]));
}
function runChild(name,argv,output){
  return new Promise(resolve=>{
    const start=performance.now(),out=fs.openSync(path.join(output,name+'.stdout.log'),'wx');
    const err=fs.openSync(path.join(output,name+'.stderr.log'),'wx');
    const child=spawn(process.execPath,[path.join(here,scripts[name]),...argv],{windowsHide:true,stdio:['ignore',out,err]});
    fs.closeSync(out);fs.closeSync(err);
    child.once('error',e=>resolve({exit_code:null,error:e.message,duration_ms:performance.now()-start}));
    child.once('close',(code,signal)=>resolve({exit_code:code,signal,duration_ms:performance.now()-start}));
  });
}
export async function runParallelAcceptance(plan,run=runChild){
  const health=args(plan.health),browser=args(plan.browser);
  need(health['--action']==='v2-health','HEALTH_ACTION');
  need(health['--production-root']&&health['--production-root']===browser['--production-root'],'IDENTITY');
  const bytes=fs.readFileSync(browser['--identity']);
  need(createHash('sha256').update(bytes).digest('hex').toUpperCase()===browser['--identity-sha256']?.toUpperCase(),'IDENTITY_HASH');
  need(health['--transaction']&&health['--transaction']===JSON.parse(bytes).transaction_id,'IDENTITY');
  need(path.isAbsolute(plan.output||'')&&safeOutputDirectory(plan.output)===path.resolve(plan.output),'OUTPUT');
  const relative=path.relative(path.resolve(health['--production-root']),path.resolve(plan.output));
  need(relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative),'OUTPUT');
  // A new output directory prevents old child results from satisfying a new run.
  fs.mkdirSync(plan.output);
  const start=performance.now();
  const settled=await Promise.allSettled(['health','browser'].map(async name=>run(name,plan[name],plan.output)));
  const results=Object.fromEntries(settled.map((r,i)=>[['health','browser'][i],r.status==='fulfilled'?r.value:{exit_code:null,error:String(r.reason)}]));
  const report={schema_version:'krm-parallel-acceptance-v1',result:Object.values(results).every(r=>r.exit_code===0)?'PASS':'BLOCKED',
    transaction:health['--transaction'],duration_ms:performance.now()-start,results,acceptance_generated:false,finalized:false};
  fs.writeFileSync(path.join(plan.output,'result.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{need(process.argv.length===4&&process.argv[2]==='--plan','CLI');
    const report=await runParallelAcceptance(JSON.parse(fs.readFileSync(process.argv[3],'utf8')));
    console.log(JSON.stringify(report));if(report.result!=='PASS')process.exitCode=1;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
