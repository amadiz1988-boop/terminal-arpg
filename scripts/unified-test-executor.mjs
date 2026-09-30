#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { executeSpec } from './lib/unified-test/core.mjs';
import { createAdapters } from './lib/unified-test/adapters.mjs';
import { replayCaptured } from './lib/unified-test/replay.mjs';
import { collectLiveAdmission } from './lib/unified-test/admission.mjs';

const ROOT=resolve(fileURLToPath(new URL('..',import.meta.url)));
export function parseArgs(argv) {
  const options={mode:'DRY_RUN',origin:'http://127.0.0.1:8788',out:null,spec:null,profile:null,baseline:null};
  const names={'--spec':'spec','--origin':'origin','--out':'out','--profile':'profile','--baseline':'baseline','--replay':'replay'};
  let modeSet=false;
  for(let i=0;i<argv.length;i++) {
    if(['--observe','--execute'].includes(argv[i])){if(modeSet)throw new Error('CONFLICTING_MODE');modeSet=true;options.mode=argv[i]==='--execute'?'EXECUTE':'OBSERVE';continue;}
    if(!names[argv[i]]||!argv[i+1]||argv[i+1].startsWith('--'))throw new Error('UNKNOWN_OR_MISSING_ARGUMENT:'+argv[i]);options[names[argv[i]]]=argv[++i];
  }
  if(!options.spec)throw new Error('SPEC_REQUIRED');
  if(options.replay&&options.mode==='EXECUTE')throw new Error('REPLAY_MUTATION_FORBIDDEN');
  const url=new URL(options.origin);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_ORIGIN');
  return options;
}
export async function main(argv=process.argv.slice(2)) {
  const options=parseArgs(argv),spec=JSON.parse(await readFile(resolve(options.spec),'utf8'));
  const outDir=resolve(options.out??join(ROOT,'.local','unified-test',spec.TEST_ID+'-'+Date.now()));
  if(options.replay){const report=await replayCaptured(spec,options.replay,{root:ROOT,outDir});console.log(JSON.stringify({RESULT:report.RESULT,ENVIRONMENT:report.ENVIRONMENT,report:report.ARTIFACT},null,2));return report.RESULT==='PASS'?0:1;}
  const sourceSha=execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8',timeout:10000,windowsHide:true}).trim();
  const origin=new URL(options.origin).origin;
  const admissionSnapshot=options.mode!=='DRY_RUN'&&spec.ACTIONS.some(action=>action.ADAPTER==='ADMISSION')?await collectLiveAdmission({workspaceRoot:ROOT}):null;
  const knownOrigins=new Set(['http://127.0.0.1:8788','http://localhost:8788','https://play.g8land.com']);
  const environment={kind:admissionSnapshot?'CANONICAL_ADMISSION_READ_ONLY':knownOrigins.has(origin)?'CANONICAL_READ_ONLY':'UNVERIFIED_READ_ONLY_TARGET',origin,platform:process.platform,node:process.version,timezone:'Asia/Taipei'};
  const report=await executeSpec(spec,{root:ROOT,environment,mode:options.mode,outDir,profile:options.profile??spec.PROFILE,baseline:options.baseline?JSON.parse(await readFile(options.baseline,'utf8')):null,
    // Source checkout identity is not the deployed product identity.
    provenance:{sourceSha,productSha:admissionSnapshot?.webSha??null,nativeSha:admissionSnapshot?.nativeSha??null,assetSha:admissionSnapshot?.assetSha??null},
    createAdapters:base=>createAdapters({root:ROOT,origin:options.origin,environment,identity:base.identity,admissionSnapshot})});
  console.log(JSON.stringify({RUN_ID:report.RUN_ID,RESULT:report.RESULT,EXECUTOR_VERSION:report.EXECUTOR_VERSION,EXECUTOR_SHA:report.EXECUTOR_SHA,SPEC_SHA:report.SPEC_SHA,ENVIRONMENT:report.ENVIRONMENT,cases:report.CASES.map(c=>({id:c.CASE_ID,result:c.RESULT,firstBrokenTransition:c.FIRST_BROKEN_TRANSITION,reason:c.FAILURE_CODE})),report:report.ARTIFACT,testReceipt:report.TEST_RECEIPT},null,2));
  return ['PASS','EXPECTED_REJECT'].includes(report.RESULT)?0:report.RESULT==='NOT_RUN'?2:1;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(e.message);process.exitCode=2;});
