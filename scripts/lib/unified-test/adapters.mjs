import { readFile, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { openBrowser } from './browser.mjs';
import { Blocked,hash,validateSchema,at } from './contracts.mjs';
import { inside,correlateChain,loadReplay } from './evidence.mjs';
import { modelTrace,generateModelSequence } from './model.mjs';
import { visualDiff,structuralCheck } from './visual.mjs';
import { classifyCommand } from '../player-scenario/farm/command.mjs';
import { createSqlReader,createAuthorityReader,parseNativeLines } from '../player-scenario/farm/authority.mjs';
import { FARM_STATES,FARM_EDGES } from '../player-scenario/farm/state-model.mjs';
import { replayNativeLog } from '../player-scenario/farm/replay.mjs';
import { legacyAdapter } from './legacy.mjs';
import { classifyLiveAdmission } from './admission.mjs';

const answer=(value,evidence={},extra={})=>({value,evidence,...extra});
export function createAdapters({root,origin,environment,identity,cookie=null,runtimeRoot=null,fixtureTransport=null,admissionSnapshot=null}) {
  const sessions=new Map();let active='default';
  const canonical=environment.kind==='CANONICAL_READ_ONLY';
  const simulated=environment.kind==='LOCAL_HTTP_FIXTURE';
  const isLive=canonical;
  const allowedOrigin=new URL(origin).origin;
  const urlFor=path=>{const url=new URL(path,origin);if(url.origin!==allowedOrigin||url.username||url.password)throw new Blocked('API_ORIGIN_NOT_ADMITTED');return url.href;};
  const get=async(path,signal)=>{
    const response=await fetch(urlFor(path),{headers:cookie?{cookie}:{},redirect:'error',signal});
    if(Number(response.headers.get('content-length'))>2000000)throw new Error('API_RESPONSE_TOO_LARGE');
    const text=await response.text();if(text.length>2000000)throw new Error('API_RESPONSE_TOO_LARGE');
    let body;try{body=JSON.parse(text);}catch{throw new Error('API_NON_JSON');}
    return {status:response.status,body,path:new URL(path,origin).pathname};
  };
  const browser=async ctx=>{
    if(!sessions.has(active))sessions.set(active,await openBrowser({origin,cookie,readOnly:!simulated,viewport:ctx.matrix.viewport??{width:1440,height:900,mobile:false},timeoutMs:ctx.spec.TIMEOUTS.actionMs}));
    return sessions.get(active);
  };
  let authority;
  const db=()=>{
    if(!canonical||!runtimeRoot)throw new Blocked('AUTHORITATIVE_DB_ROOT_REQUIRED');
    if(!authority){const sql=createSqlReader({runtimeRoot});if(!sql.available())throw new Blocked('DB_READBACK_UNAVAILABLE');authority=createAuthorityReader(sql);}return authority;
  };
  const safeFile=async(path,max=8*1024*1024)=>{const full=inside(root,path),s=await stat(full);if(!s.isFile()||s.size>max)throw new Error('INPUT_FILE_LIMIT');return readFile(full);};
  const liveMutation=()=>true;
  return {
    ADMISSION:{layers:['L4'],operations:['inspect'],async run(op,input){
      if(!admissionSnapshot)throw new Blocked('LIVE_ADMISSION_SNAPSHOT_REQUIRED');
      const value=classifyLiveAdmission(input.feature,admissionSnapshot);
      return answer(value,{LIVE_ADMISSION:{...value,sourceEvidence:admissionSnapshot.evidence}},value.result==='BLOCKED'?{result:'BLOCKED',reason:value.blockers.join('|')}:{ });
    }},
    LEGACY:legacyAdapter(root),
    API:{layers:['L2','L4','L5'],operations:['get'],async run(op,input,ctx){if(ctx.action.LAYER==='L5'&&!isLive)throw new Blocked('L5_REQUIRES_CANONICAL_SERVER');const data=await get(input.path,ctx.signal);if(input.schema){const errors=validateSchema(data.body,input.schema);if(errors.length)throw new Error('CONTRACT:'+errors.join(','));}return answer(data,{API_RESPONSE:data});}},
    BROWSER:{layers:['L6'],operations:['navigate','click','type','scroll','drag','keyboard','refresh','back','forward','dom','wait','capture','session','accessibility','response'],
      mutates:(op,input)=>canonical&&input?.gameplay===true,
      admit:async()=>false,
      async run(op,input,ctx){
        if(op==='session'){if(!/^[a-zA-Z0-9_-]{1,40}$/.test(input.name))throw new Error('SESSION_NAME_INVALID');active=input.name;return answer({session:active});}
        const b=await browser(ctx);let value;
        if(op==='navigate')await b.navigate(urlFor(input.path));
        else if(op==='click')await b.click(input.selector);
        else if(op==='type')await b.type(input.selector,input.text);
        else if(op==='scroll')await b.scroll(input);
        else if(op==='drag')await b.drag(input.selector,input);
        else if(op==='keyboard')await b.keyboard(input.key);
        else if(op==='refresh')await b.refresh();
        else if(op==='back'||op==='forward')await b.history(op);
        else if(op==='dom')value=await b.dom(input.selector);
        else if(op==='wait')value=await b.waitDom(input.selector,input.property,input.expected);
        else if(op==='accessibility')value=await b.accessibility();
        else if(op==='response') {
          const start=Date.now();
          while(Date.now()-start<ctx.spec.TIMEOUTS.actionMs) {
            const row=b.apiResponses.filter(r=>r.path===input.path).at(-1);
            if(row)return answer(row,{API_RESPONSE:row});
            if(ctx.signal.aborted)throw new Error('BROWSER_RESPONSE_ABORTED');
            await new Promise(resolve=>setTimeout(resolve,25));
          }
          throw new Error('BROWSER_API_RESPONSE_MISSING:'+input.path);
        }
        else if(op==='capture') {
          const file=inside(ctx.outDir,ctx.action.ID+'.png'),capture=await b.screenshot(file,{selector:input.selector??null,includeMetadata:true});const data=await b.drain();
          const shot={...capture,sha256:hash(await readFile(file))};
          return answer({...data,screenshot:shot},{SCREENSHOT:shot,VISUAL_SCREENSHOT:shot,CONSOLE_ERRORS:data.consoleErrors,PAGE_ERRORS:data.pageErrors,FAILED_NETWORK_REQUESTS:data.networkFailures,API_RESPONSE:data.apiResponses,BROWSER_TRACE:data.events});
        }
        return answer(value??{completed:true},value?{DOM_ASSERTION:value}:{BROWSER_ACTION:{op,...input,at:Date.now()}});
      },async collect(ctx){
        if(!sessions.size)return null;
        const b=sessions.get(active)??sessions.values().next().value;
        const data=await b.drain();
        const captured={CONSOLE_ERRORS:data.consoleErrors,PAGE_ERRORS:data.pageErrors,FAILED_NETWORK_REQUESTS:data.networkFailures,API_RESPONSE:data.apiResponses,BROWSER_TRACE:data.events};
        if(!ctx.evidence.SCREENSHOT){const path=inside(ctx.outDir,'final-state.png');await b.screenshot(path);captured.SCREENSHOT={path,sha256:hash(await readFile(path))};}
        return captured;
      },async close(){const all=[...sessions.values()];sessions.clear();const results=await Promise.all(all.map(b=>b.close()));const residual=results.reduce((n,r)=>n+(r?.residual??0),0);if(residual)throw new Blocked('BROWSER_PROFILE_RESIDUAL:'+residual);return {residual,sessions:all.length};}},
    RECEIPT:{layers:['L2','L4','L5'],operations:['classify','verify'],async run(op,input,ctx){
      if(ctx.action.LAYER==='L5'&&!canonical)throw new Blocked('L5_REQUIRES_CANONICAL_SERVER');
      if(ctx.action.LAYER==='L5') {
        const reference=ctx.action.INPUT.command?.$ref;
        const originKey=typeof reference==='string'?reference.split('.')[1]:null;
        const observed=ctx.observations?.get(originKey);
        if(!reference?.startsWith('values.')||!observed||!['API','NATIVE_COMMAND'].includes(observed.adapter)||observed.environment!=='CANONICAL_READ_ONLY')throw new Blocked('RECEIPT_REQUIRES_OBSERVED_CANONICAL_COMMAND');
      }
      const command=input.command,outcome=classifyCommand(command);
      if(op==='classify')return answer(outcome,{COMMAND_STATUS:outcome});
      if(!input.commandId||command?.commandId!==input.commandId)throw new Error('RECEIPT_COMMAND_ID_MISMATCH');
      if(!outcome.terminal||outcome.outcome==='UNCERTAIN')throw new Blocked('COMMAND_PENDING_OR_UNCERTAIN:'+input.commandId);
      if(outcome.outcome==='REJECTED'&&input.expectedReject===true)return answer(outcome,{RECEIPT:outcome},{result:'EXPECTED_REJECT'});
      if(!outcome.success)throw new Error('COMMAND_NOT_CONFIRMED');
      const receipt=command.receipt;
      if(!receipt||receipt.commandId!==input.commandId||receipt.charId!==identity.charId)throw new Error('RECEIPT_IDENTITY_MISMATCH');
      return answer(outcome,{COMMAND_ID:input.commandId,RECEIPT:receipt});}},
    NATIVE_COMMAND:{layers:['L4','L5'],operations:['status','dispatch'],mutates:op=>op==='dispatch',admit:async()=>false,async run(op,input,ctx){if(op==='dispatch')throw new Blocked('CANONICAL_MUTATION_ADAPTER_NOT_ADMITTED');if(!/^[a-zA-Z0-9_-]+$/.test(input.commandId)||!Number.isSafeInteger(identity.charId))throw new Error('COMMAND_ID_OR_IDENTITY_INVALID');const r=await get('/api/ro/agents/'+identity.charId+'/ownership/commands/'+encodeURIComponent(input.commandId),ctx.signal);return answer(r,{COMMAND_ID:input.commandId,API_RESPONSE:r});}},
    DB_READBACK:{layers:['L5'],operations:['character','agent'],async run(op,input){if(input.charId!==identity.charId)throw new Blocked('DB_CHARACTER_MISMATCH');const reader=db();const value=op==='character'?reader.readCharacter(input.charId):reader.readAgentState(input.charId);if(!value)throw new Blocked('DB_READBACK_MISSING');return answer(value,{DB_READBACK:value});}},
    EVENT_LEDGER:{layers:['L5'],operations:['open','read'],async run(op,input){if((input.charId??input.window?.charId)!==identity.charId)throw new Blocked('EVENT_CHARACTER_MISMATCH');const reader=db(),value=op==='open'?reader.openCombatWindow(identity.charId):reader.readCombatWindow(input.window);return answer(value,{EVENT_LEDGER:value});}},
    NATIVE_LOG:{layers:['L3','L4'],operations:['parse','farm-replay'],async run(op,input){const lines=(await safeFile(input.path)).toString('utf8').split(/\r?\n/);const value=op==='parse'?parseNativeLines(lines,input.charId):replayNativeLog({lines,charId:input.charId,path:input.path});return answer(value,{NATIVE_EVENT:value,HISTORICAL_REPLAY:true});}},
    FIXTURE:{layers:['L4','L5'],operations:['setup','cleanup','verify'],mutates:op=>op!=='verify',admit:async(action,ctx)=>Boolean(fixtureTransport&&await fixtureTransport.admit(ctx.identity,ctx.spec.FIXTURE_PROFILE,action.OP)),async run(op,input,ctx){if(!fixtureTransport)throw new Blocked('EXACT_IDENTITY_PROFILE_FIXTURE_TRANSPORT_REQUIRED');const value=await fixtureTransport[op]({identity,profile:ctx.spec.FIXTURE_PROFILE,input,signal:ctx.signal});return answer(value,{FIXTURE:value});}},
    TRACE:{layers:['L2','L4'],operations:['correlate'],async run(op,input,ctx){
      if(Object.keys(input.binding??{}).some(k=>!['commandId','traceId'].includes(k)))throw new Blocked('CHAIN_BINDING_OVERRIDE_FORBIDDEN');
      const value=correlateChain(input.chain,{charId:identity.charId,runId:ctx.runId,caseId:ctx.caseId,startedAt:ctx.startedAt,commandId:input.binding?.commandId,traceId:input.binding?.traceId,required:input.required});if(!value.ok)throw new Error(value.firstBrokenTransition);return answer(value,{CORRELATED_CHAIN:value,TRACE_ID:input.binding?.traceId});}},
    MODEL:{layers:['L3'],operations:['trace','generate','farm-census'],async run(op,input){if(op==='farm-census')return answer({states:FARM_STATES,edges:FARM_EDGES},{MODEL_GRAPH:{states:FARM_STATES,edges:FARM_EDGES}});const value=op==='generate'?generateModelSequence(input.model,input):modelTrace(input.model,input.sequence,input.observations??null);if(value.ok===false)throw new Error(value.firstBrokenTransition);return answer(value,{MODEL_TRACE:value});}},
    CONTRACT:{layers:['L0','L1','L2'],operations:['validate','file'],async run(op,input){const value=op==='file'?JSON.parse((await safeFile(input.path)).toString('utf8')):input.value;const errors=validateSchema(value,input.schema);if(errors.length)throw new Error('CONTRACT:'+errors.join(','));return answer(value,{CONTRACT_ASSERTION:{valid:true,schemaSha:hash(input.schema)}});}},
    VISUAL:{layers:['L7'],operations:['compare','structural'],async run(op,input){const value=op==='structural'?structuralCheck(input.rows,input):visualDiff(await safeFile(input.baseline),await safeFile(input.actual),input);if(!value.ok)throw new Error('VISUAL_DIFF:'+JSON.stringify(value));return answer(value,{VISUAL_ASSERTION:value});}},
    CLOCK:{layers:['L1','L3','L4','L6'],operations:['now'],async run(){const value={at:Date.now()};return answer(value,{TIMING:value});}},
    NETWORK:{layers:['L6'],operations:['conditions'],async run(op,input,ctx){if(!simulated)throw new Blocked('NETWORK_FAULT_REQUIRES_ISOLATED_BROWSER');const b=await browser(ctx);await b.send('Network.emulateNetworkConditions',{offline:!!input.offline,latency:input.latency??0,downloadThroughput:-1,uploadThroughput:-1});return answer({applied:true});}},
    PROCESS_HEALTH:{layers:['L4','L5'],operations:['dashboard'],async run(op,input,ctx){if(!canonical)throw new Blocked('HEALTH_REQUIRES_CANONICAL_TARGET');const data=await get('/api/health',ctx.signal);if(data.status!==200||data.body.ok!==true)throw new Error('DASHBOARD_HEALTH_FAIL');return answer(data,{PROCESS_HEALTH:{dashboard:data,Native:'NOT_MEASURED',OpenKore:'NOT_MEASURED'}});}},
    REPLAY:{layers:['L3'],operations:['load'],async run(op,input){const value=await loadReplay(inside(root,input.path),input);return answer(value,{HISTORICAL_REPLAY:value});}},
  };
}
