import { isDeepStrictEqual } from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,basename} from 'node:path';
import { executeSpec } from './core.mjs';
import { loadReplay,inside } from './evidence.mjs';
import { VERSION,hash,Blocked } from './contracts.mjs';

// Re-evaluate captured outputs/assertions through the same executor, with every
// live layer explicitly demoted to L3. No Browser/API/game commands are sent.
export async function replayCaptured(spec,path,{root,outDir}) {
  const record=await loadReplay(path,{specSha:hash(spec),executorVersion:VERSION,supportedExecutorVersions:['1.0.0',VERSION]});
  const replaySpec=structuredClone(spec);
  replaySpec.TEST_ID+='-replay';
  replaySpec.PRECONDITIONS=[];replaySpec.FIXTURE_PROFILE=null;replaySpec.CLEANUP=[];replaySpec.RESIDUAL_POLICY='NO_MUTATION';
  replaySpec.MATRIX=Object.fromEntries(Object.entries(record.dimensions??{}).map(([key,value])=>[key,[value]]));replaySpec.RETRY_POLICY.maxAttempts=1;replaySpec.PROFILE='SMOKE';replaySpec.REQUIRED_LAYERS=['L3'];
  replaySpec.ACTIONS.forEach(action=>{action.LAYER='L3';});
  const captures=new Map();
  async function replayEvidence(original,ctx) {
    const evidence=structuredClone(original??{});
    for(const key of ['SCREENSHOT','VISUAL_SCREENSHOT']) {
      const captured=evidence[key];if(!captured?.path)continue;
      const source=inside(dirname(path),basename(captured.path));
      const bytes=await readFile(source);if(hash(bytes)!==captured.sha256)throw new Blocked('REPLAY_SCREENSHOT_TAMPERED');
      if(!captures.has(source)) {
        const target=inside(ctx.outDir,'historical-'+basename(captured.path));
        await writeFile(target,bytes,{flag:'wx'});captures.set(source,target);
      }
      evidence[key]={...captured,path:captures.get(source),provenance:'HISTORICAL_CAPTURE'};
    }
    return evidence;
  }
  const report=await executeSpec(replaySpec,{root,outDir,mode:'OBSERVE',environment:{kind:'HISTORICAL_REPLAY',originalSpecSha:hash(spec),sourceEnvironment:record.sourceEnvironment},
    createAdapters:()=>Object.fromEntries([...new Set(spec.ACTIONS.map(a=>a.ADAPTER))].map(name=>[name,{
      layers:['L3'],operations:[...new Set(spec.ACTIONS.filter(a=>a.ADAPTER===name).map(a=>a.OP))],
      async run(op,input,ctx){const row=record.events.find(e=>e.id===ctx.action.ID);if(!row||row.result==='NOT_RUN')throw new Blocked('REPLAY_STEP_NOT_CAPTURED');if(row.adapter!==name||row.op!==op||!isDeepStrictEqual(row.input,input))throw new Blocked('REPLAY_ACTION_MISMATCH');if(row.error)throw row.result==='BLOCKED'?new Blocked(row.error):new Error(row.error);if(!Object.hasOwn(row,'output'))throw new Blocked('REPLAY_OUTPUT_NOT_CAPTURED');return {value:row.output,evidence:await replayEvidence(row.evidence,ctx),...(row.result==='EXPECTED_REJECT'?{result:'EXPECTED_REJECT'}:{})};},
    }]))});
  return report;
}
