// G8L-97 capability module, never an independent executor or game writer.
import { inventory, PA_MODEL } from './model.mjs';
import { verifyTrace, shrinkTrace, latencySummary, soakSummary } from './trace.mjs';
import { generateModelSequence } from '../../unified-test/model.mjs';
import { supplyMatrixPlan } from '../farm/supply-matrix.mjs';
import { replayNativeLog } from '../farm/replay.mjs';
import { Blocked, validateSchema } from '../../unified-test/contracts.mjs';
import { ingestCapture } from './ingest.mjs';
import { ingestNativeDecision } from './native-decision.mjs';
import { readbackSoakPlan } from './soak-plan.mjs';

export function paRuntimeAdapter({readTrace}={}) {
  return {layers:['L3'],operations:['inventory','generate','replay','shrink','ingest','ingest-native-decision','soak-plan','latency','soak-summary','auto-farm-plan','historical-farm-replay'],
    async run(op,input) {
      let value;
      if(op==='inventory')value=inventory();
      else if(op==='soak-plan')value=readbackSoakPlan(input.identity,input);
      else if(op==='ingest-native-decision') {
        if(!readTrace)throw new Blocked('TRACE_READER_REQUIRED');
        value=ingestNativeDecision(await readTrace(input.path),input);
      }
      else if(op==='ingest') {
        if(!readTrace)throw new Blocked('TRACE_READER_REQUIRED');
        value=ingestCapture(await readTrace(input.path),input);
      }
      else if(op==='generate')value=generateModelSequence(PA_MODEL,input);
      else if(op==='auto-farm-plan')value=supplyMatrixPlan();
      else if(op==='latency')value=latencySummary(input.pairs??[]);
      else if(op==='soak-summary')value=soakSummary(input.samples,input.options);
      else if(op==='historical-farm-replay') {
        if(!readTrace)throw new Blocked('TRACE_READER_REQUIRED');
        const lines=(await readTrace(input.path)).toString('utf8').split(/\r?\n/);
        const legacy=replayNativeLog({lines,charId:input.charId,path:input.path}).toJSON();
        const failedStep=legacy.steps.find(step=>step.ok===false);
        const result=legacy.status==='FAIL'||failedStep?'FAIL':legacy.status==='PASS'?'PASS':'BLOCKED';
        value={...legacy,result,firstBrokenTransition:legacy.failure?.FIRST_BROKEN_TRANSITION??
          failedStep?.name??legacy.blockedReason??null};
      } else if(op==='replay'||op==='shrink') {
        if(!readTrace)throw new Blocked('TRACE_READER_REQUIRED');
        const trace=JSON.parse((await readTrace(input.path)).toString('utf8'));
        const schema=JSON.parse((await readTrace('schemas/unified-test/pa-trace.schema.json')).toString('utf8'));
        const errors=validateSchema(trace,schema);
        if(errors.length)throw new Blocked('PA_TRACE_SCHEMA:'+errors.join(','));
        value=op==='replay'?verifyTrace(trace,{requiredInvariants:input.requiredInvariants??[]}):await shrinkTrace(trace,{maxRuns:input.maxRuns??60});
        if(op==='shrink'&&value.reproduced!==true)value={...value,result:'BLOCKED'};
      } else throw new Error('PA_OPERATION_UNKNOWN');
      const result=['FAIL','BLOCKED'].includes(value?.result)?value.result:'PASS';
      return {value,result,reason:value?.firstBrokenTransition??value?.reason,
        evidence:{PA_RUNTIME:{evidenceTier:'L3',liveAcceptance:'NOT_RUN',browserAcceptance:'NOT_RUN',operation:op,value}}};
    }};
}
