// Isolated fixtures only: a temporary Git repository under os.tmpdir(), a loopback listener and a
// headless browser started by the runner itself. Everything is removed in t.after().
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseSourceBrowserArgs,bindSource,sourcePathFor,sourceApplicability,createSourceServer,verifyServed,runSourceBrowser,
  loadGachaMedia,BROWSERS,PLACEHOLDER_PNG,SOURCE_LAYER,GACHA_MODULE,GACHA_RECORD} from '../krm-source-browser-runner.mjs';
import {deriveBrowserGates} from '../krm-web-only-inputs.mjs';
import {assertScenario,WEB_CHECKS} from '../krm-player-browser-evidence.mjs';
import {bytesHash} from '../krm-release-data.mjs';

const INDEX=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body>
<form id="loginForm" hidden><input id="username"><input id="password" type="password"><button id="loginSubmit" disabled>Login</button></form>
<form id="characterSelectForm" class="hidden" hidden><button id="selectEnter" type="submit">Enter</button></form>
<main id="game" hidden><button id="start">Start</button><section id="win" style="width:200px;height:100px">win</section>
<input id="volume" type="range" min="0" max="100" value="60"><img src="/ro/client/items/Red_Potion.png" alt=""></main>
<script type="module" src="/app.js"></script></body></html>`;
const APP=`const $=s=>document.querySelector(s),show=(e,on=true)=>{e.hidden=!on;e.classList.toggle('hidden',!on);};
async function enter(){const s=await (await fetch('/api/session')).json();
  if(!s.account){show($('#loginForm'));$('#loginSubmit').disabled=false;return;}
  show($('#loginForm'),false);show($('#characterSelectForm'));}
$('#loginForm').onsubmit=async e=>{e.preventDefault();
  await fetch('/api/account',{method:'POST',body:JSON.stringify({username:$('#username').value})});await enter();};
$('#characterSelectForm').onsubmit=e=>{e.preventDefault();show($('#characterSelectForm'),false);show($('#game'));};
enter();`;
const SCENARIO={schema_version:'krm-test-player-scenario-v1',checks:[
  {id:'a-gacha',description:'fixture gacha entry',steps:[{action:'assert',observe:'api',path:'/api/gacha',field:'onHub',operator:'eq',expected:true},
    {action:'assert',observe:'visible',selector:'#win',operator:'eq',expected:true}]},
  {id:'b-refresh-restore',description:'fixture value',steps:[{action:'fill',selector:'#volume',value:'37'},
    {action:'capture',observe:'value',selector:'#volume',key:'v'},{action:'assert',observe:'value',selector:'#volume',operator:'eq_saved',key:'v'}]},
  {id:'c-potions',description:'runtime asset',steps:[{action:'assert',observe:'asset',path:'/ro/client/items/Red_Potion.png',operator:'eq',expected:true}]},
  {id:'d-window-bounds',description:'bounds',steps:[{action:'assert',observe:'bounds',selector:'#win',operator:'eq',expected:true}]},
  {id:'e-manifest',description:'live only',steps:[{action:'assert',observe:'manifest',field:'manifest_sha256',operator:'match',expected:'^[A-Fa-f0-9]{64}$'}]},
  {id:'f-hunt',description:'re-entry',steps:[{action:'navigate',path:'/'},{action:'assert',observe:'visible',selector:'#characterSelectForm',operator:'eq',expected:true},
    {action:'click',selector:'#selectEnter'},{action:'assert',observe:'visible',selector:'#start',operator:'eq',expected:true}]},
  {id:'g-health',description:'health',steps:[{action:'assert',observe:'api',path:'/api/health',field:'ok',operator:'eq',expected:true}]}]};

const git=(cwd,...args)=>{const r=spawnSync('git',['-c','core.autocrlf=false','-c','user.name=fixture','-c','user.email=fixture@invalid',...args],
  {cwd,encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
function fixtureRepo(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-source-browser-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repo=path.join(root,'repo'),dash=path.join(repo,'ops/ro-stack/dashboard');fs.mkdirSync(dash,{recursive:true});
  fs.writeFileSync(path.join(dash,'index.html'),INDEX);fs.writeFileSync(path.join(dash,'app.js'),APP);
  fs.writeFileSync(path.join(dash,'app.css'),'body{margin:0}');fs.writeFileSync(path.join(dash,'notes.txt'),'not web source');
  git(repo,'init','-q');git(repo,'add','.');git(repo,'commit','-q','-m','fixture');
  const scenario=path.join(root,'scenario.json'),bytes=Buffer.from(JSON.stringify(SCENARIO));fs.writeFileSync(scenario,bytes);
  return {root,repo,sha:git(repo,'rev-parse','HEAD'),scenario,scenarioSha:bytesHash(bytes)};
}
const freshDir=(root,name)=>{const d=path.join(root,name);fs.mkdirSync(d);return d;};

test('arguments: all identity inputs required, Production repository rejected',()=>{
  assert.throws(()=>parseSourceBrowserArgs(['--repo','C:/x']),/MISSING_WEB_SHA/);
  const repo=path.join(os.tmpdir(),'source-browser-fixture'),
    a=['--web-sha','a'.repeat(40),'--scenario',path.join(os.tmpdir(),'s.json'),'--scenario-sha256','b'.repeat(64),'--output',path.join(os.tmpdir(),'out')];
  assert.throws(()=>parseSourceBrowserArgs(['--repo',path.join(os.tmpdir(),'ghost-island-production','ro-stack'),...a]),/NON_PRODUCTION_REPO/);
  assert.throws(()=>parseSourceBrowserArgs(['--repo','relative-repo',...a]),/NON_PRODUCTION_REPO/);
  assert.throws(()=>parseSourceBrowserArgs(['--repo',repo,...a,'--execute','true']),/ARGUMENT/);
  assert.equal(parseSourceBrowserArgs(['--repo',repo,...a])['web-sha'],'a'.repeat(40));
});
test('wrong Web SHA is rejected before any listener or browser starts',t=>{
  const f=fixtureRepo(t);
  assert.throws(()=>bindSource(f.repo,'0'.repeat(40)),/WEB_SHA_NOT_IN_REPOSITORY/);
  assert.throws(()=>bindSource(f.repo,f.sha.slice(0,12)),/KRM_SOURCE_BROWSER_WEB_SHA$/);
  assert.throws(()=>bindSource(f.repo,'HEAD'),/KRM_SOURCE_BROWSER_WEB_SHA$/);
  assert.throws(()=>bindSource(f.repo,git(f.repo,'rev-parse','HEAD^{tree}')),/WEB_SHA_NOT_IN_REPOSITORY/);
  const s=bindSource(f.repo,f.sha);assert.equal(s.sha,f.sha);
  assert.deepEqual([...s.blobs.keys()].sort(),['ops/ro-stack/dashboard/app.css','ops/ro-stack/dashboard/app.js','ops/ro-stack/dashboard/index.html']);
});
test('only deployable Web source paths map to blobs; live-only and runtime-asset checks are not applicable',()=>{
  assert.equal(sourcePathFor('/'),'ops/ro-stack/dashboard/index.html');
  assert.equal(sourcePathFor('/poc/gacha-v1/live.html'),'ops/ro-stack/dashboard/poc/gacha-v1/live.html');
  for(const p of ['/../dashboard.mjs','/%2e%2e/x.js','/notes.txt','/ro/client/items/a.png','/a\\b.js'])assert.equal(sourcePathFor(p),null,p);
  const r=Object.fromEntries(SCENARIO.checks.map(c=>[c.id,sourceApplicability(c)]));
  assert.deepEqual(r,{'a-gacha':null,'b-refresh-restore':null,'c-potions':'RUNTIME_ASSET_RELEASE_NOT_IN_WEB_SOURCE','d-window-bounds':null,
    'e-manifest':'LIVE_APPLIED_TRANSACTION_ONLY','f-hunt':null,'g-health':null});
  const plan=assertScenario(JSON.parse(fs.readFileSync(new URL('../plans/G8L-171-web-browser-scenario.json',import.meta.url),'utf8')));
  assert.deepEqual(plan.checks.map(c=>c.id),WEB_CHECKS);
  assert.deepEqual(plan.checks.filter(sourceApplicability).map(c=>c.id),['c-potions','e-manifest']);
});
test('fixture server: hash-bound blobs, synthetic session, runtime assets never from source',async t=>{
  const f=fixtureRepo(t),source=bindSource(f.repo,f.sha),fx=createSourceServer(source);
  await new Promise(r=>fx.server.listen(0,'127.0.0.1',r));t.after(()=>{fx.server.closeAllConnections();fx.server.close();});
  const o='http://127.0.0.1:'+fx.server.address().port,get=(p,i)=>fetch(o+p,i);
  // Bytes are the executor's materialization (`git cat-file --filters`), the same bytes a release deploys.
  const deployed=spawnSync('git',['cat-file','--filters',f.sha+':ops/ro-stack/dashboard/index.html'],{cwd:f.repo,windowsHide:true}).stdout;
  assert.deepEqual(Buffer.from(await (await get('/')).arrayBuffer()),deployed);assert.equal(deployed.toString().replaceAll('\r\n','\n'),INDEX);
  assert.equal((await get('/notes.txt')).status,204);assert.equal((await get('/missing.js')).status,404);
  const png=await get('/ro/client/items/Red_Potion.png');assert.deepEqual(Buffer.from(await png.arrayBuffer()),PLACEHOLDER_PNG);
  assert.equal((await get('/api/gacha/assets/gods/pools.json')).status,204);
  assert.deepEqual(await (await get('/api/session')).json(),{account:null});assert.equal((await get('/api/gacha')).status,401);
  await get('/api/account',{method:'POST',body:'{}'});assert.equal((await (await get('/api/session')).json()).account.characterId,9);
  assert.equal((await (await get('/api/gacha')).json()).onHub,true);
  const served=[...fx.served.values()];assert.deepEqual(served.map(r=>r.path),['ops/ro-stack/dashboard/index.html']);
  assert.equal(served[0].sha256,bytesHash(deployed));assert.equal(served[0].git_blob,git(f.repo,'rev-parse',f.sha+':ops/ro-stack/dashboard/index.html'));
  assert.equal(verifyServed(f.repo,source,served),true);
  assert.throws(()=>verifyServed(f.repo,source,[{...served[0],git_blob:'0'.repeat(40)}]),/SERVED_BLOB_DRIFT/);
  assert.throws(()=>verifyServed(f.repo,source,[{...served[0],sha256:'0'.repeat(64)}]),/SERVED_HASH_DRIFT/);
});
test('gacha media: candidate SHA module and record serve the staged root read-only, 204 without it',async t=>{
  const f=fixtureRepo(t),pools=Buffer.from('{"machines":[]}');
  // Candidate commit carries this checkout's gacha-media.mjs and a one-file record; the stage root sits outside the repository.
  for(const [p,b] of [[GACHA_MODULE,fs.readFileSync(new URL('../gacha-media.mjs',import.meta.url))],
    [GACHA_RECORD,JSON.stringify({schema:'world-tree-gacha-private-assets/1',files:[{path:'gods/pools.json',bytes:pools.length,sha256:bytesHash(pools).toLowerCase()}]})]]){
    fs.mkdirSync(path.dirname(path.join(f.repo,p)),{recursive:true});fs.writeFileSync(path.join(f.repo,p),b);}
  git(f.repo,'add','.');git(f.repo,'commit','-q','-m','gacha');
  const sha=git(f.repo,'rev-parse','HEAD'),stage=path.join(f.root,'stage');fs.mkdirSync(path.join(stage,'gods'),{recursive:true});
  fs.writeFileSync(path.join(stage,'gods/pools.json'),pools);
  const source=bindSource(f.repo,sha);assert.equal(await loadGachaMedia(f.repo,source,''),null);
  await assert.rejects(loadGachaMedia(f.repo,source,'C:/ghost-island-production/gacha'),/GACHA_ROOT/);
  const gacha=await loadGachaMedia(f.repo,source,stage);t.after(()=>gacha.cleanup());
  assert.deepEqual(gacha.source.map(x=>[x.path,x.git_blob]),[GACHA_MODULE,GACHA_RECORD].map(p=>[p,git(f.repo,'rev-parse',sha+':'+p)]));
  const fx=createSourceServer(source,gacha),plain=createSourceServer(source);
  for(const s of [fx,plain])await new Promise(r=>s.server.listen(0,'127.0.0.1',r));
  t.after(()=>{for(const s of [fx,plain]){s.server.closeAllConnections();s.server.close();}});
  const at=s=>'http://127.0.0.1:'+s.server.address().port,url='/api/gacha/assets/gods/pools.json';
  assert.equal((await fetch(at(fx)+url)).status,401);
  await fetch(at(fx)+'/api/account',{method:'POST',body:'{}'});
  const ok=await fetch(at(fx)+url);assert.equal(ok.status,200);assert.deepEqual(Buffer.from(await ok.arrayBuffer()),pools);
  assert.equal((await fetch(at(fx)+url,{method:'HEAD'})).status,200);
  assert.equal((await fetch(at(fx)+url,{method:'POST'})).status,405);
  assert.equal((await fetch(at(fx)+'/api/gacha/assets/gods/other.json')).status,404);
  fs.writeFileSync(path.join(stage,'gods/pools.json'),'{"machines":[1]}');
  assert.equal((await fetch(at(fx)+url)).status,503);fs.writeFileSync(path.join(stage,'gods/pools.json'),pools);
  assert.deepEqual(fx.gachaMedia.map(r=>r.method+' '+r.status),['GET 401','GET 200','HEAD 200','POST 405','GET 404','GET 503']);
  assert.deepEqual(fx.external,[]);
  assert.equal((await fetch(at(plain)+url)).status,204);assert.deepEqual(plain.external,['204 '+url]);assert.deepEqual(plain.gachaMedia,[]);
});
test('gacha media rejects external static, side-effect and dynamic imports before loading',async t=>{
  const f=fixtureRepo(t),stage=path.join(f.root,'stage');fs.mkdirSync(stage);
  for(const statement of ["import x from './outside.mjs';","import './outside.mjs';","import('./outside.mjs');"]){
    for(const [p,b] of [[GACHA_MODULE,statement+'\nexport function serveGachaMedia(){}\n'],[GACHA_RECORD,'{}']]){
      fs.mkdirSync(path.dirname(path.join(f.repo,p)),{recursive:true});fs.writeFileSync(path.join(f.repo,p),b);}
    git(f.repo,'add',GACHA_MODULE,GACHA_RECORD);git(f.repo,'commit','-q','-m','external import');
    await assert.rejects(loadGachaMedia(f.repo,bindSource(f.repo,git(f.repo,'rev-parse','HEAD')),stage),/GACHA_MODULE_IMPORTS/);
  }
});
const browser=BROWSERS.find(x=>fs.existsSync(x));
test('fixture mode headless run is accepted by deriveBrowserGates for its SHA only',{skip:!browser&&'no installed Chrome/Edge'},async t=>{
  const f=fixtureRepo(t),out=freshDir(f.root,'out');
  const r=await runSourceBrowser({repo:f.repo,'web-sha':f.sha,scenario:f.scenario,'scenario-sha256':f.scenarioSha,output:out,chrome:browser});
  assert.equal(r.pass,true,JSON.stringify({errors:r.errors,console:r.console,blocked:r.network_external_blocked,results:r.results,cleanup:r.cleanup}));assert.equal(r.productionTouched,false);assert.equal(r.layer,SOURCE_LAYER);
  assert.equal(r.source,f.sha);assert.equal(r.source_tree,git(f.repo,'rev-parse',f.sha+'^{tree}'));
  assert.deepEqual(r.not_applicable.map(x=>x.id),['c-potions','e-manifest']);assert.deepEqual(r.network_external_blocked,[]);
  assert.ok(r.not_applicable.every(x=>x.required_live===true));assert.deepEqual(r.live_required_checks,['c-potions','e-manifest']);
  assert.deepEqual(r.results.filter(x=>x.width===390).map(x=>x.name),['login-protected','select-protected','a-gacha','b-refresh-restore','d-window-bounds','f-hunt','g-health']);
  assert.ok(r.served.some(x=>x.path==='ops/ro-stack/dashboard/app.js'));
  assert.ok(r.not_in_web_source.runtime_asset_requests.includes('PLACEHOLDER_PNG /ro/client/items/Red_Potion.png'));
  const raw=JSON.parse(fs.readFileSync(r.report.path,'utf8'));assert.equal(bytesHash(fs.readFileSync(r.report.path)),r.report.sha256);
  const g=deriveBrowserGates(raw,f.sha);
  assert.equal(g.protected_login_select,'PASS');assert.equal(g.desktop.pass,true);assert.equal(g.mobile.pass,true);
  assert.deepEqual(g.desktop.widths,[1440]);assert.deepEqual(g.mobile.widths,[390]);assert.equal(g.console_errors,0);
  assert.throws(()=>deriveBrowserGates(raw,'0'.repeat(40)),/BROWSER_SOURCE_SHA/);
  assert.throws(()=>deriveBrowserGates({...raw,productionTouched:true},f.sha),/BROWSER_RUN_INCOMPLETE/);
  // F2: the owed checks travel with the result, and a source result can never stand in for the live run.
  assert.deepEqual(g.live_required_checks,['c-potions','e-manifest']);
  assert.throws(()=>deriveBrowserGates(raw,f.sha,{requiredLive:['c-potions']}),/LIVE_REQUIRED_CHECK_MISSING:c-potions/);
  assert.throws(()=>deriveBrowserGates({...raw,live_required_checks:[]},f.sha),/BROWSER_LIVE_REQUIRED_CHECKS/);
});
