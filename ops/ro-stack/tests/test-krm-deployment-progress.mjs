import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {deploymentProgress,krmApplyProgress} from '../krm-live-state-collector.mjs';
import {BUNDLE_V2} from '../krm-executor-contract.mjs';

const sha='A'.repeat(64),other='B'.repeat(64);
const root=path.resolve(fileURLToPath(new URL('../../../',import.meta.url)));
const bundle={present:true,sha256:sha,value:{schema_version:BUNDLE_V2,owner_task_id:'G104',sql:[{}],native:[],files:[]}};
const receipt=stage=>({present:true,sha256:other,value:{result:'COMPLETE',stage,transaction_id:'T',lease_id:'L',owner_task_id:'G104',bundle_sha256:sha}});
function apply(stages,readReference=ref=>receipt(ref.path)){
  return krmApplyProgress({transactionId:'T',bundle,journal:{schema_version:'krm-executor-journal-v1',transaction_id:'T',
    owner_task_id:'G104',bundle_sha256:sha,lease:{lease_id:'L'},stages},readReference});
}

test('KRM progress counts only receipts bound to this bundle and transaction',()=>{
  const p=apply({'sql-0':{path:'sql-0',sha256:other},native:{path:'native',sha256:other}});
  assert.equal(p.basis,'VERIFIED_APPLY_STAGES');
  assert.deepEqual([p.completed,p.total,p.percent],[2,4,50]);
  assert.deepEqual(p.stages.map(s=>s.status),['HASH_BOUND_COMPLETE','HASH_BOUND_COMPLETE','NOT_PROVEN','NOT_PROVEN']);
});
test('changed receipt identity is not counted as completed',()=>{
  const p=apply({'sql-0':{path:'sql-0',sha256:other},native:{path:'native',sha256:other}},
    ref=>ref.path==='native'?receipt('web'):receipt(ref.path));
  assert.deepEqual([p.completed,p.percent,p.error],[1,25,'PROGRESS_STAGE_EVIDENCE_INVALID']);
  assert.equal(p.stages[1].status,'INVALID_EVIDENCE');
});
test('changed receipt bytes are not counted as completed',()=>{
  const p=apply({'sql-0':{path:'sql-0',sha256:other}},ref=>({...receipt(ref.path),sha256:sha}));
  assert.deepEqual([p.completed,p.percent,p.stages[0].status],[0,0,'INVALID_EVIDENCE']);
});
test('rollover stage requires matching fence and config identity',()=>{
  const rollover={...bundle,value:{...bundle.value,predecessor:{transaction_id:'OLD'},config_identity_sha256:sha}};
  const journal={schema_version:'krm-executor-journal-v1',transaction_id:'T',owner_task_id:'G104',bundle_sha256:sha,
    lease:{lease_id:'L',fencing_generation:7},stages:{'sql-0':{path:'sql-0',sha256:other}}};
  const observe=(fence,config)=>krmApplyProgress({transactionId:'T',bundle:rollover,journal,
    readReference:()=>({...receipt('sql-0'),value:{...receipt('sql-0').value,fencing_generation:fence,config_identity_sha256:config}})});
  assert.equal(observe(7,sha).completed,1);
  for(const p of [observe(6,sha),observe(7,other)])assert.deepEqual([p.completed,p.stages[0].status,p.error],
    [0,'INVALID_EVIDENCE','PROGRESS_STAGE_EVIDENCE_INVALID']);
});
test('missing bundle binding or foreign stage set has unknown denominator',()=>{
  const wrong=krmApplyProgress({transactionId:'T',journal:{bundle_sha256:other},bundle,readReference:()=>{throw Error('must not read');}});
  assert.equal(wrong.percent,null);
  assert.equal(wrong.basis,'UNKNOWN_TASK_TOTAL');
  const extra=apply({unplanned:{path:'unplanned',sha256:other}});
  assert.equal(extra.percent,null);
});
test('Web-only completion uses six proved milestones; other workflows stay indeterminate',()=>{
  const phases=['admission','seal','apply','health','acceptance','finalize'].map((id,i)=>({id,status:i<2?'HASH_BOUND_COMPLETE':'NOT_PROVEN'}));
  assert.deepEqual([deploymentProgress({workflow:'WEB_ONLY',phases}).completed,deploymentProgress({workflow:'WEB_ONLY',phases}).percent],[2,33]);
  assert.equal(deploymentProgress({workflow:'UNKNOWN',phases}).percent,null);
});

test('Admin Browser shows verified task percentage and indeterminate unknown totals on desktop and mobile',async t=>{
  const require=createRequire(import.meta.url);
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE??'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage(),known={schema_version:'krm-deployment-monitor-v1',observed_at:new Date().toISOString(),
    last_successful_product:{id:'OLD',verified:true},transaction:{id:'T',status:'PREPARING',revision:2,owner:'G104',
      fence:3,lease_present:true,recovery_required:false,stages:['sql-0','native']},
    phases:[],progress:{basis:'VERIFIED_APPLY_STAGES',percent:50,completed:2,total:4,
      stages:[{id:'sql-0',status:'HASH_BOUND_COMPLETE'},{id:'native',status:'HASH_BOUND_COMPLETE'},
        {id:'assets',status:'NOT_PROVEN'},{id:'web',status:'NOT_PROVEN'}]},
    runners:[{run_id:'R',status:'RUNNING'}],anchors:{},errors:[]};
  let monitor=known;
  await page.route('http://g104-progress.fixture/**',async route=>{
    const u=new URL(route.request().url());
    if(u.pathname==='/api/admin/deployment/status')return route.fulfill({contentType:'application/json',body:JSON.stringify(monitor)});
    if(u.pathname==='/api/admin/server/status')return route.fulfill({contentType:'application/json',body:JSON.stringify({processes:{},connectivity:[],webExperience:{checks:[],readModel:{}},overallHealth:'UNKNOWN'})});
    if(u.pathname==='/api/admin/characters')return route.fulfill({contentType:'application/json',body:'{"characters":[]}'});
    if(u.pathname.startsWith('/api/'))return route.fulfill({contentType:'application/json',body:'{}'});
    if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:'const jobNames = {}'});
    const rel=u.pathname==='/admin/server-ops'?'ops/ro-stack/dashboard/admin/server-ops.html':'ops/ro-stack/dashboard'+u.pathname;
    const local=path.join(root,rel);
    const body=fs.existsSync(local)?fs.readFileSync(local):execFileSync('git',['show','HEAD:'+rel],{cwd:root});
    return route.fulfill({body,contentType:rel.endsWith('.js')||rel.endsWith('.mjs')?'text/javascript':rel.endsWith('.css')?'text/css':'text/html'});
  });
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
    await page.setViewportSize(viewport);
    await page.goto('http://g104-progress.fixture/admin/server-ops');
    await page.getByRole('tab',{name:'發布監督'}).click();
    const overall=page.getByRole('progressbar',{name:'套用任務完成率'});
    await overall.waitFor();
    assert.equal(await overall.getAttribute('aria-valuenow'),'50');
    assert.match(await page.locator('#view').innerText(),/已核實 2\/4 階段/);
    assert.equal(await page.getByRole('progressbar',{name:'assets進度'}).getAttribute('aria-valuenow'),null);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
  }
  monitor={...known,progress:{...known.progress,percent:75,completed:3,
    stages:known.progress.stages.map(s=>s.id==='assets'?{...s,status:'HASH_BOUND_COMPLETE'}:s)}};
  await page.waitForFunction(()=>document.querySelector('[role="progressbar"][aria-label="套用任務完成率"]')?.getAttribute('aria-valuenow')==='75',null,{timeout:16000});
  assert.equal(await page.getByRole('progressbar',{name:'套用任務完成率'}).getAttribute('aria-valuenow'),'75');
  assert.match(await page.locator('#view').innerText(),/已核實 3\/4 階段/);
  monitor={...known,progress:{basis:'UNKNOWN_TASK_TOTAL',percent:null,completed:null,total:null,stages:[]},
    transaction:{...known.transaction,stages:[]},errors:['PROGRESS_BUNDLE_UNBOUND']};
  await page.reload();
  await page.getByRole('tab',{name:'發布監督'}).click();
  const unknown=page.getByRole('progressbar',{name:'部署任務進度'});
  await unknown.waitFor();
  assert.equal(await unknown.getAttribute('aria-valuenow'),null);
  assert.match(await page.locator('#view').innerText(),/目前缺少可核實的任務總數/);
  assert.match(await page.locator('#view').innerText(),/證據異常：PROGRESS_BUNDLE_UNBOUND/);
});
