// Convert live raw observations to the existing WEB_ONLY acceptance contract.
// Actual session writes stay explicitly recorded; no synthetic/live relabelling.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readAppliedPlayerIdentity} from './krm-player-live-binding.mjs';
import {readPinnedJson,need,WEB_CHECKS,PLAYER_VIEWPORTS,compareObservation,assertScenario,ignoredConsoleValid} from './krm-player-browser-evidence.mjs';
import {bytesHash,same} from './krm-release-data.mjs';
import {runtimeSupportChanges,assertRuntimeSupportEvidence,WEB_RUNTIME_SOURCE_CLASSES} from './web-runtime-source-policy.mjs';
export function assertPngViewport(bytes,width,height){
  need(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&
    bytes.subarray(12,16).toString()==='IHDR'&&bytes.readUInt32BE(16)===width&&bytes.readUInt32BE(20)===height,'SCREENSHOT_DIMENSIONS');
}
// liveRequired: tests.json live_required_checks, the checks the source run could not measure (F2); each must pass here.
export function deriveWebLiveAcceptance({identity,functional,browser,report,manifestRef,scenario,liveRequired}){
  assertScenario(scenario);
  need(Array.isArray(liveRequired)&&liveRequired.every(id=>WEB_CHECKS.includes(id)),'LIVE_REQUIRED_CHECKS');
  const bound=o=>o.transaction_id===identity.transaction_id&&o.lease_id===identity.lease_id&&same(o.release,identity.release)&&
    o.account?.role==='TEST_PLAYER'&&o.account.gm===false&&typeof o.account.id==='string'&&o.account.id.length>0;
  need(functional.schema_version==='krm-functional-observation-v1'&&browser.schema_version==='krm-browser-observation-v1'&&
    bound(functional)&&bound(browser)&&same(functional.account,browser.account),'RAW_IDENTITY');
  need(['api_p50_ms','api_p95_ms','long_task_count','fps_min','memory_mb'].every(k=>Number.isFinite(functional.performance?.[k])),'NOT_MEASURED');
  need(report.layer==='TEST_PLAYER_LIVE_BROWSER'&&report.source===identity.release.web_sha&&report.transaction_id===identity.transaction_id&&
    report.cleanup?.browser===true&&report.cleanup.listener===true&&report.cleanup.profile_removed===true&&
    Array.isArray(report.errors)&&report.errors.length===0&&Array.isArray(report.console)&&report.console.every(e=>e.type!=='error')&&
    ignoredConsoleValid(report.ignored_console_errors),'LIVE_RUN_INCOMPLETE');
  const views={};
  for(const [name,size] of Object.entries(PLAYER_VIEWPORTS)){
    const saved=new Map();
    const v=browser[name],ids=['login-protected','select-protected',...WEB_CHECKS];
    need(v?.width===size.width&&v.height===size.height&&same(v.checks?.map(c=>c.id),ids)&&v.console_errors===0&&ignoredConsoleValid(v.ignored_console_errors)&&
      v.horizontal_overflow===false&&Number.isInteger(v.client_width)&&v.client_width>0&&v.scroll_width<=v.client_width,'VIEWPORT:'+name);
    for(const id of liveRequired)need(v.checks.some(c=>c.id===id&&c.pass===true),'LIVE_REQUIRED_CHECK_MISSING:'+id);
    for(const c of v.checks){
      need(c.pass===true,'CHECK_FAILED:'+c.id);
      if(c.id.endsWith('-protected'))need(c.observed?.visible===true,'PROTECTED_UI');
      else{
        const steps=scenario.checks.find(s=>s.id===c.id).steps.filter(s=>['assert','capture'].includes(s.action));
        need(Array.isArray(c.observed)&&c.observed.length===steps.length,'OBSERVATION_COUNT:'+c.id);
        for(let i=0;i<steps.length;i++){
          const s=steps[i],x=c.observed[i];
          if(s.action==='capture'){need(x.capture===s.key&&x.value!==null&&x.value!==undefined,'CAPTURE');saved.set(s.key,x.value);continue;}
          const expected=s.operator==='eq_saved'?saved.get(s.key):s.expected;
          need(x.observe===s.observe&&x.selector===(s.selector??null)&&x.path===(s.path??null)&&x.field===(s.field??null)&&
            x.operator===s.operator&&same(x.expected,expected)&&x.matched===true&&
            compareObservation(x.value,s.operator==='eq_saved'?'eq':s.operator,expected),'OBSERVATION:'+c.id);
        }
      }
      const f=functional.checks?.find(x=>x.id===name+':'+c.id);need(f?.pass===true&&same(f.observed,c.observed),'FUNCTIONAL_BROWSER_MISMATCH');
    }
    views[name]={pass:true,browser_observed:true,control_count:v.checks.length,widths:[size.width]};
  }
  return {schema_version:'v2-live-acceptance-v1',transaction_id:identity.transaction_id,owner_task_id:identity.owner_task_id,
    web_sha:identity.release.web_sha,manifest_sha256:manifestRef.sha256,pass:true,console_errors:0,
    protected_login_select:'PASS',...views,live_required_checks:[...liveRequired],performance:functional.performance,session_writes_observed:report.productionTouched===true,evidence:[]};
}
export function generateWebLiveAcceptance(a){
  const identity=readPinnedJson(a.identity,a['identity-sha256']),current=readAppliedPlayerIdentity(a['production-root'],identity.transaction_id,identity.lease_id,identity.fence);
  need(same(identity,current)&&current.manifest_sha256===a['manifest-sha256'],'LIVE_BINDING');
  const m=readPinnedJson(a.manifest,a['manifest-sha256']),functional=readPinnedJson(a.functional,a['functional-sha256']),
    browser=readPinnedJson(a.browser,a['browser-sha256']),report=readPinnedJson(a.report,a['report-sha256']),scenario=readPinnedJson(a.scenario,a['scenario-sha256']);
  need(same(browser.scenario,{path:a.scenario,sha256:a['scenario-sha256']})&&same(functional.scenario,browser.scenario),'SCENARIO_CHANGED');
  const tests=readPinnedJson(a.tests,a['tests-sha256']);
  need(tests.schema_version==='v2-source-browser-tests-v1'&&tests.web_sha===identity.release.web_sha&&tests.owner_task_id===identity.owner_task_id&&
    tests.release_id===identity.transaction_id&&tests.pass===true&&Array.isArray(tests.live_required_checks),'SOURCE_TESTS_BINDING');
  const ref=(file,digest,kind)=>({path:file,sha256:digest,kind}),r=deriveWebLiveAcceptance({identity,functional,browser,report,
    manifestRef:ref(a.manifest,a['manifest-sha256'],'v2-prepare-manifest'),scenario,liveRequired:tests.live_required_checks});
  r.manifest_digest=m.manifest_digest;r.evidence=[ref(a.identity,a['identity-sha256'],'applied-player-identity'),
    ref(a.functional,a['functional-sha256'],'functional-raw'),ref(a.browser,a['browser-sha256'],'browser-raw'),
    ref(a.report,a['report-sha256'],'live-browser-results'),ref(a.scenario,a['scenario-sha256'],'reviewed-scenario'),
    ref(a.tests,a['tests-sha256'],'source-browser-tests')];
  for(const [name,size] of Object.entries(PLAYER_VIEWPORTS)){
    const file=path.resolve(path.dirname(a.browser),browser[name].screenshot);need(path.dirname(file)===path.dirname(a.browser),'SCREENSHOT_PATH');
    const bytes=fs.readFileSync(file),digest=bytesHash(bytes);assertPngViewport(bytes,size.width,size.height);
    need(report.screenshots.some(s=>s.path===file&&s.sha256===digest),'SCREENSHOT_CHANGED');r.evidence.push(ref(file,digest,'browser-screenshot'));
  }
  if(runtimeSupportChanges(m.release_data).length){
    const evidence=readPinnedJson(a['formatter-evidence'],a['formatter-evidence-sha256']);
    r.evidence.push(ref(a['formatter-evidence'],a['formatter-evidence-sha256'],WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.evidence_schema));
    assertRuntimeSupportEvidence(m.release_data,r,'live',{readEvidence:(x,json=true)=>{need(bytesHash(fs.readFileSync(x.path))===x.sha256.toUpperCase(),'FORMATTER_CHANGED');
      return json?readPinnedJson(x.path,x.sha256):fs.readFileSync(x.path,'utf8');},deployedHash:p=>bytesHash(fs.readFileSync(path.join(a['production-root'],p)))});
    need(evidence,'FORMATTER_REQUIRED');
  }
  need(path.isAbsolute(a.output||'')&&!path.resolve(a.output).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_OUTPUT');
  need(same(identity,readAppliedPlayerIdentity(a['production-root'],identity.transaction_id,identity.lease_id,identity.fence)),'LIVE_BINDING_CHANGED');
  fs.writeFileSync(a.output,JSON.stringify(r,null,2)+'\n',{flag:'wx'});
  return {result:'KRM_WEB_LIVE_ACCEPTANCE_GENERATED',acceptance:{path:a.output,sha256:bytesHash(fs.readFileSync(a.output))},production_touched:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const a={};for(let i=2;i<process.argv.length;i+=2){need(process.argv[i]?.startsWith('--')&&process.argv[i+1]!==undefined,'ARGS');a[process.argv[i].slice(2)]=process.argv[i+1];}
    console.log(JSON.stringify(generateWebLiveAcceptance(a)));}
  catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
