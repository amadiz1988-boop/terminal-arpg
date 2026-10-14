import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {readAppliedPlayerIdentity} from '../krm-player-live-binding.mjs';
import {deriveWebLiveAcceptance,assertPngViewport} from '../krm-web-live-acceptance.mjs';
import {PLAYER_VIEWPORTS,WEB_CHECKS,rawEvidence,performanceEvidence,CLOUDFLARE_IGNORE_REASON} from '../krm-player-browser-evidence.mjs';
import {launchChrome,observeStep,BROWSER_PERFORMANCE_PROBE} from '../krm-test-player-browser.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {STATE} from '../krm-executor-contract.mjs';
import {bytesHash,sealReleaseData,dataHash} from '../krm-release-data.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
const h=s=>bytesHash(Buffer.from(s)),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const CF_IGNORED={type:'ignored_error',viewport:'desktop',event:'Log.entryAdded',source:'security',url:'https://play.g8land.com/',stack_urls:[],
  text:"Loading the script 'https://static.cloudflareinsights.com/beacon.min.js' violates the following Content Security Policy directive: x",
  page_origin:'https://play.g8land.com',reason:CLOUDFLARE_IGNORE_REASON};
function rawFixture(){
  const identity={transaction_id:'tx',owner_task_id:'owner',lease_id:'lease',release:{web_sha:'a'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)}};
  const scenario={schema_version:'krm-test-player-scenario-v1',checks:WEB_CHECKS.map(id=>({id,description:id,
    steps:[{action:'assert',observe:'visible',selector:'#'+id,operator:'eq',expected:true}]}))};
  const views={};for(const [name,size] of Object.entries(PLAYER_VIEWPORTS))views[name]={...size,console_errors:0,horizontal_overflow:false,
    scroll_width:size.width,client_width:size.width,performance:performanceEvidence([1,2,3],{fps:[60],longTasks:0,tasks:[]},2**20),
    checks:[...['login-protected','select-protected'].map(id=>({id,pass:true,observed:{visible:true}})),...WEB_CHECKS.map(id=>({id,pass:true,
      observed:[{observe:'visible',selector:'#'+id,path:null,field:null,operator:'eq',expected:true,value:true,matched:true}]}))]};
  const raw=rawEvidence(identity,views,{role:'TEST_PLAYER',id:'1',gm:false},{});
  const report={layer:'TEST_PLAYER_LIVE_BROWSER',source:identity.release.web_sha,transaction_id:'tx',errors:[],console:[],productionTouched:true,
    cleanup:{browser:true,listener:true,profile_removed:true}};
  return {identity,scenario,...raw,report,manifestRef:{sha256:h('manifest')},liveRequired:['c-potions','e-manifest']};
}
test('live session writes remain visible and all a-g checks derive WEB_ONLY acceptance',()=>{
  const r=deriveWebLiveAcceptance(rawFixture());assert.equal(r.schema_version,'v2-live-acceptance-v1');assert.equal(r.session_writes_observed,true);
  assert.equal(r.desktop.control_count,9);assert.equal(r.mobile.browser_observed,true);
  assert.deepEqual(r.live_required_checks,['c-potions','e-manifest']);
});
test('live acceptance fails closed on the source-owed required_live checks (F2)',()=>{
  const f=rawFixture();delete f.liveRequired;assert.throws(()=>deriveWebLiveAcceptance(f),/LIVE_REQUIRED_CHECKS/);
  const g=rawFixture();g.liveRequired=['z-unknown'];assert.throws(()=>deriveWebLiveAcceptance(g),/LIVE_REQUIRED_CHECKS/);
  const x=rawFixture();x.browser.mobile.checks.find(c=>c.id==='e-manifest').pass=false;
  assert.throws(()=>deriveWebLiveAcceptance(x),/LIVE_REQUIRED_CHECK_MISSING:e-manifest/);
  const y=rawFixture();y.browser.desktop.checks.find(c=>c.id==='c-potions').id='c-potions-skipped';
  assert.throws(()=>deriveWebLiveAcceptance(y),/VIEWPORT:desktop/);
});
for(const [name,mutate] of [
  ['missing check',f=>f.browser.mobile.checks.pop()],['failed check',f=>f.browser.desktop.checks[2].pass=false],
  ['unmeasured',f=>f.functional.performance.fps_min=null],['GM',f=>f.browser.account.gm=true],
  ['wrong identity',f=>f.functional.lease_id='other'],['console error',f=>f.report.console.push({type:'error'})],
  ['missing screenshot observation',f=>f.browser.mobile.width=400],['overflow',f=>f.browser.desktop.horizontal_overflow=true],
  ['browser leak',f=>f.report.cleanup.browser=false],['false observed success',f=>f.browser.desktop.checks[2].observed[0].value=false],
  ['substituted assertion',f=>f.browser.desktop.checks[2].observed[0].selector='#fake'],
  ['wrong expected',f=>f.browser.desktop.checks[2].observed[0].expected='anything'],
  ['forged ignored console entry',f=>f.report.ignored_console_errors=[{...CF_IGNORED,url:'https://cdn.example.net/x.js',text:'app'}]],
  ['forged ignored viewport entry',f=>f.browser.mobile.ignored_console_errors=[{...CF_IGNORED,reason:'OTHER'}]],
  ['mixed ignored and real error',f=>{f.report.ignored_console_errors=[CF_IGNORED];f.report.console.push({type:'error',url:'https://play.g8land.com/app.js'});}],
])test('live acceptance refuses '+name,()=>{const f=rawFixture();mutate(f);assert.throws(()=>deriveWebLiveAcceptance(f));});
test('Cloudflare-origin errors stay logged as ignored and do not block live acceptance',()=>{
  const f=rawFixture();f.report.ignored_console_errors=[CF_IGNORED];f.browser.desktop.ignored_console_errors=[CF_IGNORED];
  assert.equal(deriveWebLiveAcceptance(f).pass,true);
});
test('PNG dimensions must match real desktop/mobile evidence',()=>{
  const bytes=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.write('IHDR',12);bytes.writeUInt32BE(1440,16);bytes.writeUInt32BE(1000,20);
  assertPngViewport(bytes,1440,1000);assert.throws(()=>assertPngViewport(bytes,390,844));assert.throws(()=>assertPngViewport(Buffer.from('not PNG'),1440,1000));
});
function nativeFixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-player-binding-'))),tx='test_applied',leaseId='fixture-lease',fence=42;
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(p,o)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(o));return h(JSON.stringify(o));};
  const base='.local/ro-stack/krm-transactions/'+tx;
  const release={web_sha:'a'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)},digest=write(base+'/bundle/bundle.json',{release});
  const lease={transaction_id:tx,owner_task_id:'owner',status:'ACTIVE',lease_id:leaseId,fencing_generation:fence,bundle_sha256:digest};
  write(base+'/journal.json',{transaction_id:tx,owner_task_id:'owner',status:'APPLIED',lease_id:leaseId,fencing_generation:fence,bundle_sha256:digest});
  write(KRM_LEASE,lease);write(KRM_PENDING,{...lease,status:'READY'});
  write(STATE,{pending_krm_transaction:tx,fencing_generation:fence,production_drift:'OPEN',deployment_lease:'ACTIVE'});
  return {root,tx,leaseId,fence,write,base,lease};
}
test('APPLIED binding reads actual journal/bundle/owner/lease/fence and writes nothing',t=>{
  const f=nativeFixture(t),r=readAppliedPlayerIdentity(f.root,f.tx,f.leaseId,f.fence,{testMode:true});
  assert.equal(r.release.web_sha,'a'.repeat(40));assert.equal(r.owner_task_id,'owner');assert.equal(r.fence,42);
});
for(const [name,mutate] of [
  ['lease owner',f=>f.write(KRM_LEASE,{...f.lease,owner_task_id:'other'})],['bundle bytes',f=>f.write(f.base+'/bundle/bundle.json',{release:{}})],
  ['stale fence',f=>f.write(STATE,{pending_krm_transaction:f.tx,fencing_generation:43,production_drift:'OPEN',deployment_lease:'ACTIVE'})],
  ['pending',f=>f.write(KRM_PENDING,{...f.lease,transaction_id:'other'})],['journal final',f=>f.write(f.base+'/journal.json',{status:'FINALIZED'})],
])test('raw binding rejects changed '+name,t=>{const f=nativeFixture(t);mutate(f);assert.throws(()=>readAppliedPlayerIdentity(f.root,f.tx,f.leaseId,f.fence,{testMode:true}));});
test('WEB_ONLY raw binding verifies real sealed manifest and every deployed byte',t=>{
  const f=nativeFixture(t),p='ops/ro-stack/dashboard/app.js',payload=Buffer.from('real fixture bytes'),file=path.join(f.root,p);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,payload);
  const source={repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',ref:'refs/heads/main',sha:'a'.repeat(40)};
  const release=sealReleaseData({schema_version:'krm-release-data-v2',release_id:f.tx,owner_task_id:'owner',kind:'WEB_ONLY',
    executor:{schema_version:'krm-fixed-executor-v2',sha256:h('executor'),adapter:'canonical-dashboard'},
    sources:{web:source,native:{...source,sha:'b'.repeat(40)},assets:{...source,sha:'c'.repeat(40)}},
    predecessor:{product:{deploy_id:'previous',fence:41,receipt_sha256:h('receipt'),inventory_sha256:h('inventory'),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)},
      transaction:{transaction_id:'previous',fence:41,status:'FINALIZED',revision:16,receipt_sha256:h('receipt')}},
    inventory:[{path:p,size:payload.length,sha256:bytesHash(payload),source_class:'GIT_SOURCE'}],
    changes:[{path:p,operation:'ADD',before_sha256:null,after_sha256:bytesHash(payload)}],
    private_assets:{manifest_sha256:h('private manifest'),package_sha256:h('private package'),required_paths:[]},
    database:{policy:'RETAIN',schema_before:h('db'),schema_after:h('db'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:f.tx,executor_exact_sha:'d'.repeat(40),sql_identity:h('db'),config_identity:h('config'),
      web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:null,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:dataHash([]),automatic_destructive_sql:false}}});
  const m={release_data:release,web_git_sha:'a'.repeat(40),candidate_native_commit:'b'.repeat(40),asset_git_sha:'c'.repeat(40),files:release.inventory,
    web_only_governance:{transaction_id:f.tx,owner_task_id:'owner'}};m.manifest_digest=manifestDigest(m);
  const manifest={path:path.join(f.root,f.base,'manifest.json'),sha256:f.write(f.base+'/manifest.json',m)};
  const lease={...f.lease,manifest_digest:m.manifest_digest};
  const admission={path:path.join(f.root,f.base,'admission.json'),sha256:f.write(f.base+'/admission.json',{
    eligible:true,test_mode:false,transaction_id:f.tx,owner_task_id:'owner',manifest,manifest_digest:m.manifest_digest})};
  f.write(f.base+'/web-only-plan.json',{transaction_id:f.tx,owner_task_id:'owner',lease,admission,manifest});
  f.write(f.base+'/journal.json',{transaction_id:f.tx,owner_task_id:'owner',status:'APPLIED',lease,manifest});
  f.write(KRM_LEASE,lease);f.write(KRM_PENDING,{...lease,status:'READY'});
  const observed=readAppliedPlayerIdentity(f.root,f.tx,f.leaseId,f.fence,{testMode:true});assert.equal(observed.manifest_sha256,manifest.sha256);
  fs.writeFileSync(file,'changed payload');assert.throws(()=>readAppliedPlayerIdentity(f.root,f.tx,f.leaseId,f.fence,{testMode:true}),/PAYLOAD_CHANGED/);
});
test('real isolated Chrome measures frames, heap, console and exact PNG viewports',async t=>{
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';assert.ok(fs.existsSync(chrome),'installed Chrome required for browser fixture');
  const server=http.createServer((req,res)=>{if(req.url==='/api/state'){res.setHeader('Content-Type','application/json');res.end('{"command":{"status":"QUEUED"}}');return;}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width"><button id="actual">Actual</button><script>setTimeout(()=>{const t=performance.now();while(performance.now()-t<80){};console.error("isolated deliberate error")},50)</script>');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  for(const [name,size] of Object.entries(PLAYER_VIEWPORTS)){
    const events=[],instance=await launchChrome(chrome,m=>events.push(m));
    try{const {cdp}=instance;for(const d of ['Page','Runtime','Network','Performance','Log'])await cdp.call(d+'.enable');
      await cdp.call('Emulation.setDeviceMetricsOverride',{...size,deviceScaleFactor:1,mobile:name==='mobile'});
      await cdp.call('Page.addScriptToEvaluateOnNewDocument',{source:BROWSER_PERFORMANCE_PROBE});
      await cdp.call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});await sleep(1500);
      assert.equal(await observeStep(cdp,{observe:'visible',selector:'#actual'}),true);
      assert.equal(await observeStep(cdp,{observe:'api',path:'/api/state',field:'command.status'}),'QUEUED');
      const page=await cdp.evaluate('window.__krmBrowserMeasure'),m=await cdp.call('Performance.getMetrics');
      assert.ok(page.fps.length>0);assert.ok(page.longTasks>=1);assert.ok(m.metrics.find(x=>x.name==='JSHeapUsedSize').value>0);
      assert.ok(events.some(e=>e.method==='Runtime.consoleAPICalled'&&e.params.type==='error'));
      const shot=await cdp.call('Page.captureScreenshot',{format:'png'});assertPngViewport(Buffer.from(shot.data,'base64'),size.width,size.height);
    }finally{const cleaned=await instance.cleanup();assert.equal(cleaned.browser,true);assert.equal(cleaned.listener,true);assert.equal(cleaned.profile_removed,true);}
  }
});
