import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readTransaction,generateAcceptance,FUNCTIONAL_OBSERVATION,BROWSER_OBSERVATION,USER_VISUAL_OBSERVATION} from '../krm-acceptance-generator.mjs';
import {KRM_LEASE} from '../krm-successor-contract.mjs';
import {verifyAcceptanceGates} from '../krm-executor-contract.mjs';
import {CLOUDFLARE_IGNORE_REASON} from '../krm-player-browser-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const PNG=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('image')]);
const TX='PC10_G8L162_HP60_NATIVE_FORWARD_20261012',LEASE='lease-1',FENCE=41;
const release={web_sha:'a'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)};
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-acceptance-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const prod=path.join(root,'prod'),evidence=path.join(root,'evidence'),output=path.join(root,'out');
  const put=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});const b=Buffer.isBuffer(v)?v:Buffer.from(JSON.stringify(v));fs.writeFileSync(f,b);return b;};
  const tx=path.join(prod,'.local/ro-stack/krm-transactions',TX),bundle=put(path.join(tx,'bundle/bundle.json'),{release});
  const journal={transaction_id:TX,status:'APPLIED',lease_id:LEASE,fencing_generation:FENCE,bundle_sha256:sha(bundle)};
  put(path.join(tx,'journal.json'),journal);
  const lease={lease_id:LEASE,transaction_id:TX,status:'ACTIVE',fencing_generation:FENCE,bundle_sha256:sha(bundle)};
  put(path.join(prod,KRM_LEASE),lease);
  fs.mkdirSync(output);
  const account={role:'TEST_PLAYER',id:'test-player-1'};
  const view=(w,h,name)=>({width:w,height:h,screenshot:name,console_errors:0,horizontal_overflow:false,scroll_width:w,client_width:w,
    checks:[{id:'hunt-supply-panel',pass:true,observed:'visible'}]});
  const raw={
    health:{result:'HEALTH_PASS',product_promoted:false},
    functional:{schema_version:FUNCTIONAL_OBSERVATION,transaction_id:TX,lease_id:LEASE,release,account,
      checks:[{id:'hp60-supply-round-trip',pass:true,observed:{pause_hp:59,resume_hp:63}},{id:'formal-stop-unchanged',pass:true,observed:true}],
      performance:{api_p50_ms:41,api_p95_ms:180,long_task_count:0,fps_min:55,memory_mb:180}},
    browser:{schema_version:BROWSER_OBSERVATION,transaction_id:TX,lease_id:LEASE,release,account,
      desktop:view(1440,1000,'desktop.png'),mobile:view(390,844,'mobile.png')}};
  put(path.join(evidence,'desktop.png'),PNG);put(path.join(evidence,'mobile.png'),PNG);
  const files={};
  const write=()=>{for(const [k,v] of Object.entries(raw))files[k]={file:path.join(evidence,k+'.json'),bytes:put(path.join(evidence,k+'.json'),v),value:v};};
  write();
  const run=(extra={})=>{write();return generateAcceptance({transaction:readTransaction(prod,TX,LEASE,FENCE),health:files.health,
    functional:files.functional,browser:files.browser,requiredChecks:['hp60-supply-round-trip'],output,...extra});};
  return {root,prod,tx,output,raw,run,put,journal,lease,evidence};
}

test('generates hash-bound krm-acceptance-v1 accepted by the executor gate verifier',t=>{
  const f=fixture(t),r=f.run();
  assert.deepEqual(r.gates,{functional:true,browser:true,user_visual:false});
  const a=JSON.parse(fs.readFileSync(r.acceptance.path,'utf8'));
  assert.equal(sha(fs.readFileSync(r.acceptance.path)),r.acceptance.sha256);
  assert.equal(a.schema_version,'krm-acceptance-v1');assert.equal(a.lease_id,LEASE);assert.deepEqual(a.release,release);
  const uv=JSON.parse(fs.readFileSync(path.join(f.output,'user_visual.json'),'utf8'));
  assert.deepEqual([uv.status,uv.disposition,uv.observed,uv.pass],['NOT_OBSERVED','NOTIFICATION_ONLY',false,false]);
  const KRM={web:{accepted_source_sha:release.web_sha},native:{accepted_source_sha:release.native_sha},assets:{git_sha:release.asset_sha}};
  assert.equal(verifyAcceptanceGates(a,f.output,KRM).technical_pass,true);
  fs.writeFileSync(path.join(f.output,'browser.json'),'{}');
  assert.throws(()=>verifyAcceptanceGates(a,f.output,KRM));
});

const CF_IGNORED={type:'ignored_error',viewport:'desktop',event:'Log.entryAdded',source:'network',stack_urls:[],
  url:'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x',text:'Failed to load resource',page_origin:'https://play.g8land.com',reason:CLOUDFLARE_IGNORE_REASON};
test('Cloudflare-origin ignored console errors pass and stay in browser evidence',t=>{
  const f=fixture(t);f.raw.browser.desktop.ignored_console_errors=[CF_IGNORED];
  assert.equal(f.run().gates.browser,true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.output,'browser.json'),'utf8')).desktop.ignored_console_errors,[CF_IGNORED]);
});

test('a real user observation is the only way user_visual passes',t=>{
  const f=fixture(t);
  const obs={schema_version:USER_VISUAL_OBSERVATION,transaction_id:TX,lease_id:LEASE,release,observer:'USER',observed:true,pass:true,statement:'HP60 補給往返畫面正常'};
  const b=f.put(path.join(f.evidence,'user.json'),obs);
  assert.equal(f.run({userVisual:{file:path.join(f.evidence,'user.json'),bytes:b,value:obs}}).gates.user_visual,true);
  const g=fixture(t),bad={...obs,pass:false},bb=g.put(path.join(g.evidence,'user.json'),bad);
  assert.throws(()=>g.run({userVisual:{file:path.join(g.evidence,'user.json'),bytes:bb,value:bad}}),/USER_VISUAL_FAILED/);
});

test('failed, missing, GM or unmeasured evidence never yields an acceptance file',t=>{
  const cases=[
    [f=>f.raw.functional.checks[0].pass=false,/FUNCTIONAL_NOT_PASS/],
    [f=>f.raw.functional.checks.pop()&&f.raw.functional.checks.pop(),/FUNCTIONAL_REQUIRED_CHECKS/],
    [f=>f.raw.functional.account={role:'TEST_SUPERUSER',id:'gm'},/FUNCTIONAL_IDENTITY/],
    [f=>f.raw.browser.account={role:'TEST_PLAYER',id:'p',gm:true},/BROWSER_IDENTITY/],
    [f=>delete f.raw.functional.performance.api_p95_ms,/PERFORMANCE_NOT_MEASURED/],
    [f=>f.raw.functional.lease_id='other',/FUNCTIONAL_IDENTITY/],
    [f=>f.raw.browser.mobile.width=375,/BROWSER_VIEWPORT:mobile/],
    [f=>f.raw.browser.desktop.console_errors=1,/BROWSER_NOT_PASS/],
    [f=>f.raw.browser.mobile.scroll_width=391,/BROWSER_NOT_PASS/],
    [f=>f.raw.browser.desktop.ignored_console_errors=[{...CF_IGNORED,url:'https://cdn.example.net/x.js',text:'app error'}],/BROWSER_NOT_PASS/],
    [f=>{f.raw.browser.desktop.ignored_console_errors=[CF_IGNORED];f.raw.browser.mobile.console_errors=1;},/BROWSER_NOT_PASS/],
    [f=>f.put(path.join(f.evidence,'desktop.png'),Buffer.from('not png')),/SCREENSHOT_NOT_PNG/],
    [f=>f.raw.health.result='HEALTH_FAIL',/HEALTH_NOT_PASS/],
  ];
  for(const [edit,error] of cases){
    const f=fixture(t);edit(f);assert.throws(()=>f.run(),error);
    assert.equal(fs.existsSync(path.join(f.output,'acceptance.json')),false);
  }
});

test('live transaction binding is read only and exact',t=>{
  const f=fixture(t);
  assert.throws(()=>readTransaction(f.prod,TX,'other',FENCE),/JOURNAL_BINDING/);
  assert.throws(()=>readTransaction(f.prod,TX,LEASE,40),/JOURNAL_BINDING/);
  f.put(path.join(f.tx,'journal.json'),{...f.journal,status:'FINALIZED'});
  assert.throws(()=>readTransaction(f.prod,TX,LEASE,FENCE),/JOURNAL_BINDING/);
  f.put(path.join(f.tx,'journal.json'),f.journal);f.put(path.join(f.prod,KRM_LEASE),{...f.lease,status:'RELEASED'});
  assert.throws(()=>readTransaction(f.prod,TX,LEASE,FENCE),/LEASE_BINDING/);
  f.put(path.join(f.prod,KRM_LEASE),f.lease);f.put(path.join(f.tx,'bundle/bundle.json'),{release,changed:true});
  assert.throws(()=>readTransaction(f.prod,TX,LEASE,FENCE),/JOURNAL_BINDING/);
  const g=fixture(t);fs.writeFileSync(path.join(g.output,'stale'),'x');
  assert.throws(()=>g.run(),/FRESH_OUTPUT/);
});
