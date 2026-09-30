import { readFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { VERSION,SPEC_SCHEMA,REPORT_SCHEMA,LAYERS,hash,validateSchema,resolveRefs,assertRule,Blocked,percentiles,redact } from './contracts.mjs';
import { saveJson,classifyAttempts,failureFingerprint,sourceClosure } from './evidence.mjs';
import { matrixRows } from './model.mjs';

export async function executorIdentity(root) {
  const manifest=JSON.parse(await readFile(join(root,'schemas/unified-test/executor.json'),'utf8'));
  const files=await sourceClosure(root,manifest.executionFiles);
  return {version:manifest.version,sha256:hash({manifest,files}),files};
}
const failure=(error,action)=>({RESULT:error instanceof Blocked?'BLOCKED':'FAIL',FAIL_LAYER:action?.LAYER??'L0',FIRST_BROKEN_TRANSITION:action?.ID??'SPEC -> VALIDATION',FAILURE_CODE:error.message});

async function timed(action,handler,ctx,timeoutMs) {
  const controller=new AbortController();let timer;
  try {
    return await Promise.race([
      handler.run(action.OP,resolveRefs(action.INPUT,ctx),{...ctx,signal:controller.signal,action}),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('ACTION_TIMEOUT:'+action.ID));},timeoutMs);}),
    ]);
  }finally{clearTimeout(timer);}
}
function validateAction(action,adapters) {
  const adapter=adapters[action.ADAPTER];
  if(!adapter || !adapter.operations.includes(action.OP))throw new Blocked('ADAPTER_OPERATION_UNAVAILABLE:'+action.ADAPTER+'.'+action.OP);
  if(!adapter.layers.includes(action.LAYER))throw new Blocked('ADAPTER_LAYER_MISMATCH:'+action.ADAPTER+':'+action.LAYER);
  return adapter;
}
async function attempt(spec,{adapters,base,caseId,attemptId,runMode,outDir}) {
  const started=Date.now(),steps=[],evidence={},values={};
  const layers=Object.fromEntries(LAYERS.map(l=>[l,'NOT_RUN']));
  const observations=new Map();
  const ctx={...base,caseId,attemptId,values,evidence,observations,spec,startedAt:started,outDir,runMode};
  const result={RESULT:'PASS',FIRST_BROKEN_TRANSITION:null,FAILURE_CODE:null,FAIL_LAYER:null,STEPS:steps,LAYERS:layers,START_TIME:new Date(started).toISOString(),CLEANUP:[]};
  let current=null,mutable=false,admitted=false;
  try {
    for(const rule of spec.PRECONDITIONS){if(!assertRule(rule,ctx).ok)throw new Blocked('PRECONDITION:'+rule.id);}
    // Admission of the entire plan precedes all side effects, including setup.
    for(const action of [...spec.ACTIONS,...spec.CLEANUP]) {
      const adapter=validateAction(action,adapters);
      const mutates=adapter.mutates?.(action.OP,action.INPUT)===true;
      mutable ||= mutates;
      if(mutates && runMode!=='EXECUTE')throw new Blocked('MUTATION_REQUIRES_EXECUTE:'+action.ID);
      if(mutates && !await adapter.admit?.(action,ctx))throw new Blocked('CANONICAL_MUTATION_ADMISSION_REQUIRED:'+action.ID);
    }
    if(mutable&&spec.RETRY_POLICY.maxAttempts!==1)throw new Blocked('MUTATION_RETRY_FORBIDDEN');
    admitted=true;
    for(const action of spec.ACTIONS) {
      current=action;
      const remaining=spec.TIMEOUTS.caseMs-(Date.now()-started);if(remaining<=0)throw new Error('CASE_TIMEOUT');
      const adapter=validateAction(action,adapters),at=Date.now();
      const step={id:action.ID,adapter:action.ADAPTER,op:action.OP,layer:action.LAYER,input:resolveRefs(action.INPUT,ctx),at,result:'NOT_RUN'};steps.push(step);
      const output=await timed(action,adapter,ctx,Math.min(remaining,spec.TIMEOUTS.actionMs));
      if(!output||typeof output!=='object'||!Object.hasOwn(output,'value'))throw new Error('ADAPTER_RESULT_INVALID');
      values[action.SAVE_AS??action.ID]=output.value;
      observations.set(action.SAVE_AS??action.ID,{adapter:action.ADAPTER,op:action.OP,at,environment:base.environment.kind});
      const assertions=(action.ASSERT??[]).map(rule=>assertRule(rule,ctx));
      Object.assign(step,{output:output.value,evidence:output.evidence??{},assertions,durationMs:Date.now()-at,result:'PASS'});
      if(assertions.some(a=>!a.ok))throw new Error('ASSERTION:'+assertions.find(a=>!a.ok).id);
      if(output.result&& !['PASS','EXPECTED_REJECT'].includes(output.result))throw output.result==='BLOCKED'?new Blocked(output.reason??'ADAPTER_BLOCKED'):new Error(output.reason??'ADAPTER_FAILED');
      if(output.result==='EXPECTED_REJECT')steps.at(-1).result='EXPECTED_REJECT';
      for(const [key,value] of Object.entries(output.evidence??{})) {
        if(value!==undefined&&value!==null)evidence[key]=value;
      }
      for(const key of action.EVIDENCE??[])if(!Object.hasOwn(output.evidence??{},key))throw new Blocked('ACTION_EVIDENCE_MISSING:'+key);
      layers[action.LAYER]='PASS';
    }
    for(const [group,layer] of [['AUTHORITATIVE_ASSERTIONS','L5'],['BROWSER_ASSERTIONS','L6'],['VISUAL_ASSERTIONS','L7']]) {
      for(const rule of spec[group]) {current={ID:rule.id,LAYER:base.environment.kind==='HISTORICAL_REPLAY'?'L3':layer};if(!assertRule(rule,ctx).ok)throw new Error('ASSERTION:'+rule.id);}
    }
    for(const transition of spec.EXPECTED_TRANSITIONS) {
      const before=steps.findIndex(s=>s.id===transition.from),after=steps.findIndex(s=>s.id===transition.to);
      if(before<0||after<=before)throw new Error('EXPECTED_TRANSITION:'+transition.from+' -> '+transition.to);
    }
    for(const layer of spec.REQUIRED_LAYERS)if(layers[layer]!=='PASS'){current={ID:'EVIDENCE -> '+layer,LAYER:layer};throw new Blocked('REQUIRED_LAYER_MISSING:'+layer);}
    for(const key of spec.EVIDENCE_REQUIRED)if(!Object.hasOwn(evidence,key))throw new Blocked('REQUIRED_EVIDENCE_MISSING:'+key);
  }catch(error){Object.assign(result,failure(error,current));layers[result.FAIL_LAYER]=result.RESULT;const active=steps.find(s=>s.id===current?.ID);if(active){active.result=result.RESULT;active.error=error.message;}}
  finally {
    for(const adapter of Object.values(adapters))try {
      const captured=await adapter.collect?.(ctx);if(captured)Object.assign(evidence,captured);
    }catch(error){result.CAPTURE_ERROR=error.message;if(result.RESULT==='PASS')Object.assign(result,failure(new Blocked('EVIDENCE_CAPTURE_FAILED'),current));}
    // Adapter teardown is distinct from game fixture cleanup. Ambiguous mutations
    // cannot be automatically restored; their residual remains unresolved.
    for(const action of spec.CLEANUP) {
      try {
        const adapter=validateAction(action,adapters);
        if(!admitted) { result.CLEANUP.push({id:action.ID,result:'NOT_RUN',reason:'PLAN_NOT_ADMITTED'}); continue; }
        if(adapter.mutates?.(action.OP,action.INPUT) && (runMode!=='EXECUTE'||!await adapter.admit?.(action,ctx)))throw new Blocked('CLEANUP_NOT_ADMITTED');
        if(adapter.mutates?.(action.OP,action.INPUT)&&/TIMEOUT|UNCERTAIN|PENDING/.test(result.FAILURE_CODE??''))throw new Blocked('UNCERTAIN_MUTATION_PRESERVE_ORIGINAL_COMMAND');
        const output=await timed(action,adapter,ctx,spec.TIMEOUTS.actionMs);
        result.CLEANUP.push({id:action.ID,value:output.value,result:output.result??'PASS'});
        if(output.result&&output.result!=='PASS')throw new Blocked('CLEANUP_FAILED');
      }catch(error){result.CLEANUP.push({id:action.ID,error:error.message,result:'BLOCKED'});if(result.RESULT==='PASS')Object.assign(result,failure(new Blocked('CLEANUP:'+error.message),action));}
    }
    for(const [name,adapter] of Object.entries(adapters))if(adapter.close)try{const value=await adapter.close();result.CLEANUP.push({id:'adapter:'+name,result:'PASS',value:value??null});}catch(error){result.CLEANUP.push({id:'adapter:'+name,result:'BLOCKED',error:error.message});if(result.RESULT==='PASS')Object.assign(result,failure(new Blocked('ADAPTER_CLEANUP:'+error.message),current));}
  }
  for(const action of spec.ACTIONS)if(!steps.some(s=>s.id===action.ID))steps.push({id:action.ID,layer:action.LAYER,result:action.ID===current?.ID?result.RESULT:'NOT_RUN'});
  if(spec.RESIDUAL_POLICY==='ZERO_REQUIRED'&&!result.CLEANUP.some(c=>c.result==='PASS'&&c.value?.residual===0)) {
    if(result.RESULT==='PASS')Object.assign(result,failure(new Blocked('RESIDUAL_NOT_ZERO_OR_UNPROVEN'),{ID:'CLEANUP -> RESIDUAL_ZERO',LAYER:'L4'}));
  }
  if(result.RESULT==='PASS'&&steps.some(step=>step.result==='EXPECTED_REJECT'))result.RESULT='EXPECTED_REJECT';
  result.END_TIME=new Date().toISOString();result.durationMs=Date.now()-started;result.EVIDENCE=evidence;result.FINGERPRINT=failureFingerprint(result);result.VALUES=values;
  return result;
}

export async function executeSpec(spec,{root,createAdapters,environment,provenance={},outDir,mode='DRY_RUN',baseline=null,profile=spec.PROFILE??'SMOKE'}) {
  const start=new Date().toISOString(),runId=randomUUID(),identity=await executorIdentity(root);
  const schema=JSON.parse(await readFile(join(root,'schemas/unified-test/test-spec.schema.json'),'utf8'));
  const errors=validateSchema(spec,schema);
  if(errors.length)throw new Error('SPEC_INVALID:'+errors.join(','));
  if(spec.SPEC_SCHEMA!==SPEC_SCHEMA||identity.version!==VERSION)throw new Error('EXECUTOR_VERSION_MISMATCH');
  if(new Set(spec.ACTIONS.map(a=>a.ID)).size!==spec.ACTIONS.length)throw new Error('DUPLICATE_ACTION_ID');
  const specSha=hash(spec),environmentSha=hash(environment),identitySha=hash(spec.TEST_IDENTITY);
  const report={REPORT_SCHEMA,RUN_ID:runId,EXECUTOR_VERSION:VERSION,EXECUTOR_SHA:identity.sha256,EXECUTOR_FILES:identity.files,SPEC_SCHEMA,SPEC_SHA:specSha,SOURCE_SHA:provenance.sourceSha??null,PRODUCT_SHA:provenance.productSha??null,NATIVE_SHA:provenance.nativeSha??null,ASSET_SHA:provenance.assetSha??null,TEST_IDENTITY:spec.TEST_IDENTITY,ENVIRONMENT:environment,ENVIRONMENT_SHA:environmentSha,IDENTITY_SHA:identitySha,START_TIME:start,END_TIME:null,RESULT:'NOT_RUN',CASES:[]};
  await mkdir(outDir,{recursive:true});
  const rows=matrixRows(spec.MATRIX,profile),iterations=profile==='SOAK'?(spec.SOAK?.iterations??1):1;
  if(rows.length*iterations>1000)throw new Error('CASE_COUNT_LIMIT');
  for(let iteration=0;iteration<iterations;iteration++)for(let index=0;index<rows.length;index++) {
    const caseId=spec.TEST_ID+'.'+iteration+'.'+index,attempts=[],paths=[];
    if(mode!=='DRY_RUN')for(let n=0;n<spec.RETRY_POLICY.maxAttempts;n++) {
      const caseDir=resolve(outDir,caseId+'.'+n);await mkdir(caseDir,{recursive:true});
      const base={runId,environment,provenance,identity:spec.TEST_IDENTITY,matrix:rows[index],iteration,startState:spec.START_STATE};
      const adapters=await createAdapters(base);
      const result=await attempt(spec,{adapters,base,caseId,attemptId:n,runMode:mode,outDir:caseDir});attempts.push(result);
      const artifact=await saveJson(caseDir,'attempt.json',result);paths.push(artifact);
      const replay={schema:'ghost-island.test-replay.v1',specSha,executorVersion:VERSION,sourceEnvironment:environment,sourceProvenance:provenance,dimensions:rows[index],events:redact(result.STEPS)};replay.digest=hash(replay.events);
      paths.push(await saveJson(caseDir,'replay.json',replay));
      if(['PASS','EXPECTED_REJECT','BLOCKED'].includes(result.RESULT))break;
    }
    const latest=attempts.at(-1),classified=classifyAttempts(attempts,{baseline:baseline?.CASES?.find(c=>c.CASE_ID===caseId)?{...baseline,...baseline.CASES.find(c=>c.CASE_ID===caseId)}:null,context:report});
    report.CASES.push({CASE_ID:caseId,DIMENSIONS:rows[index],RESULT:classified.result,CLASSIFICATION:classified.classification,FIRST_BROKEN_TRANSITION:latest?.FIRST_BROKEN_TRANSITION??null,FAILURE_CODE:latest?.FAILURE_CODE??null,FINGERPRINT:latest?.FINGERPRINT??null,LAYERS:latest?.LAYERS??Object.fromEntries(LAYERS.map(l=>[l,'NOT_RUN'])),EVIDENCE_PATHS:paths,ATTEMPTS:attempts,TIMING:percentiles(attempts.map(a=>a.durationMs))});
  }
  const states=report.CASES.map(c=>c.RESULT);report.RESULT=['FAIL','FLAKY','BLOCKED','BASELINE_FAIL','NOT_RUN'].find(s=>states.includes(s))??(states.every(s=>s==='EXPECTED_REJECT')?'EXPECTED_REJECT':'PASS');
  report.END_TIME=new Date().toISOString();report.TIMING=percentiles(report.CASES.flatMap(c=>c.ATTEMPTS.map(a=>a.durationMs)));
  const reportSchema=JSON.parse(await readFile(join(root,'schemas/unified-test/report.schema.json'),'utf8'));
  const reportErrors=validateSchema(report,reportSchema);if(reportErrors.length)throw new Error('REPORT_INVALID:'+reportErrors.join(','));
  report.ARTIFACT=await saveJson(outDir,'report.json',report);return redact(report);
}
