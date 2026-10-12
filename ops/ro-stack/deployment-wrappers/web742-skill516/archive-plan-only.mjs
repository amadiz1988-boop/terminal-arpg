import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const finishWrapperTiming=beginTiming('wrapper.archive-plan-only',true);
let wrapperTimingStatus='FAILED';
try {
if(!process.argv.includes('--diagnostic'))throw Error('ARCHIVE_PLAN_ONLY_DIAGNOSTIC_ONLY');
const D=path.dirname(fileURLToPath(import.meta.url));
const S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const pkg=read('C:/Users/Administrator/.codex/visualizations/2026/10/11/01a12b50-2405-72a3-898d-9d41ab2aeb5b/e783-skill516-config-20261012/concentrated-package.json');
const allowed=['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'];
for(const [k,v] of Object.entries(pkg.environment)){if(!allowed.includes(k))throw Error('UNEXPECTED_ENVIRONMENT');process.env[k]=v;}
delete process.env.GIT_INDEX_FILE;
const {loadKrmSealBinding}=await import('file:///'+S+'/ops/ro-stack/krm-release-identity.mjs');
const {sealKrmBundle}=await import('file:///'+S+'/ops/ro-stack/krm-release-bundle.mjs');
const started=new Date().toISOString();
try {
 const {inputs}=read(D+'/bound-inputs.json'),binding=loadKrmSealBinding(inputs);
 const result=await sealKrmBundle({manifestPath:inputs.manifestPath,
  nativeRoot:'C:/Users/Administrator/.codex/worktrees/hunt-settings-v3-native',buildReceipt:inputs.buildReceipt,
  productionRoot:'C:/Users/Administrator/ghost-island-production/ro-stack',owner:inputs.owner,
  output:D+'/sealed',rollover:true,binding,archivePlanOnly:true});
 fs.writeFileSync(D+'/archive-plan-only-result.json',JSON.stringify({started,finished:new Date().toISOString(),...result},null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({result:'ARCHIVE_PLAN_ONLY_PASS',plan:result.archive_plan,productionTouched:false}));
}catch(e){fs.writeFileSync(D+'/archive-plan-only-error.json',JSON.stringify({started,finished:new Date().toISOString(),error:e.message,stack:e.stack,timings:e.seal_phase_timings,productionTouched:false},null,2)+'\n',{flag:'wx'});console.error(e.stack);process.exitCode=1;}

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
