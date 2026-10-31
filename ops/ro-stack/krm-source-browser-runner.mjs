import { runWithHandlerNativeWaitContext } from './persistent-agent/handler-native-wait-context.mjs';
// NON-PRODUCTION source Browser runner. Serves the exact Git blobs of one Web SHA (deployable
// DASHBOARD_WEB_SOURCE paths only) and a synthetic in-memory API from one loopback listener inside
// this process, then drives a pinned krm-test-player-scenario-v1 plan in headless Chrome/Edge over CDP.
// No login/char/map runtime, no DB, no Production path, no credentials. Writes the step-result shape
// that krm-web-only-inputs.mjs deriveBrowserGates consumes (source, results, screenshots, cleanup).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {bytesHash,dataHash} from './krm-release-data.mjs';
import {freshOutputDirectory,gitSourceTree} from './krm-web-only-inputs.mjs';
import {webRuntimeSourceClass} from './web-runtime-source-policy.mjs';
import {PLAYER_VIEWPORTS,readPinnedJson,assertScenario,classifyConsoleMessage} from './krm-player-browser-evidence.mjs';
import {launchChrome,observeStep,waitFor,click,fill,runCheckSteps,LOGIN_READY} from './krm-test-player-browser.mjs';

export const SOURCE_BROWSER_SCHEMA='krm-source-browser-results-v1';
export const SOURCE_LAYER='SOURCE_LOOPBACK_SYNTHETIC_FIXTURE';
const WEB_PREFIX='ops/ro-stack/dashboard/';
// Runtime asset releases are pinned separately from Web source: the approved roots of
// scripts/materialize-web-runtime-assets.mjs (public /ro/client, pets, skill-ui-assets.json) and private gacha media.
export const EXTERNAL_PREFIXES=Object.freeze(['/ro/','/assets/pets/','/skill-ui-assets.json','/api/gacha/assets/']);
export const BROWSERS=Object.freeze(['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe']);
// Fixture-only 1x1 transparent PNG so pages that await an image decode can proceed. It is not an RO or gacha
// asset; checks that observe runtime assets stay NOT_APPLICABLE and every placeholder response is recorded.
export const PLACEHOLDER_PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
const placeholderFor=p=>(p.startsWith('/ro/')||p.startsWith('/assets/pets/'))&&/\.(png|webp|jpe?g|gif|bmp)$/i.test(p);
const TEXT_TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json'};
export const need=(ok,code)=>{if(!ok)throw Error('KRM_SOURCE_BROWSER_'+code);};
const sha40=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const git=(root,args)=>spawnSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:64*1024*1024,
  env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}});

export function parseSourceBrowserArgs(argv){
  const a={},allowed=['repo','web-sha','scenario','scenario-sha256','output','chrome'];
  for(let i=0;i<argv.length;i+=2){const k=argv[i]?.slice(2);need(argv[i]?.startsWith('--')&&allowed.includes(k)&&
    typeof argv[i+1]==='string'&&!(k in a),'ARGUMENT');a[k]=argv[i+1];}
  for(const k of ['repo','web-sha','scenario','scenario-sha256','output'])need(typeof a[k]==='string'&&a[k].length>0,'MISSING_'+k.toUpperCase().replaceAll('-','_'));
  need(path.isAbsolute(a.repo)&&!path.resolve(a.repo).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_REPO');
  return a;
}
// The SHA must name a commit that exists in the repository as given; abbreviations and refs are rejected.
export function bindSource(repo,webSha){
  need(sha40(webSha),'WEB_SHA');
  const c=git(repo,['rev-parse','--verify','--quiet',webSha+'^{commit}']);
  need(!c.error&&c.status===0&&c.stdout.trim()===webSha,'WEB_SHA_NOT_IN_REPOSITORY');
  const t=git(repo,['rev-parse','--verify',webSha+'^{tree}']);need(!t.error&&t.status===0,'WEB_TREE');
  const ls=git(repo,['ls-tree','-r','-z',webSha,'--',WEB_PREFIX]);need(!ls.error&&ls.status===0,'WEB_TREE');
  const blobs=new Map();
  for(const line of ls.stdout.split('\0').filter(Boolean)){const [meta,p]=line.split('\t'),[,type,oid]=meta.split(' ');
    if(type==='blob'&&webRuntimeSourceClass(p)==='DASHBOARD_WEB_SOURCE')blobs.set(p,oid);}
  need(blobs.has(WEB_PREFIX+'index.html'),'WEB_INDEX_MISSING');
  return {sha:webSha,tree:t.stdout.trim(),blobs,tree_reader:gitSourceTree(repo,webSha)};
}
// URL path -> exact Web source path, or null when the path is outside the deployable Web source.
export function sourcePathFor(pathname){
  let p;try{p=decodeURIComponent(pathname);}catch{return null;}
  if(p==='/')p='/index.html';
  if(!p.startsWith('/')||p.includes('\\')||p.split('/').some(x=>x==='..'||x==='.'))return null;
  const rel=WEB_PREFIX+p.slice(1);return webRuntimeSourceClass(rel)==='DASHBOARD_WEB_SOURCE'?rel:null;
}
export const isExternalAsset=p=>EXTERNAL_PREFIXES.some(x=>p.startsWith(x));
// A check that observes the APPLIED manifest or a runtime asset release cannot be measured from Web source.
export function sourceApplicability(check){
  for(const s of check.steps){
    if(s.observe==='manifest')return 'LIVE_APPLIED_TRANSACTION_ONLY';
    if(s.observe==='asset'&&(isExternalAsset(s.path)||!sourcePathFor(s.path)))return 'RUNTIME_ASSET_RELEASE_NOT_IN_WEB_SOURCE';
  }
  return null;
}

// Synthetic API: one fixture account and one character on g8l_hub. Fixture-only values, never a player record.
const CHARACTER={charId:9,name:'SourceFixture',classId:0,sex:'M',baseLevel:1,jobLevel:1,baseExp:0,jobExp:0,zeny:0,
  str:1,agi:1,vit:1,int:1,dex:1,luk:1,hp:100,maxHp:100,sp:50,maxSp:50,map:'g8l_hub',x:10,y:13,statusPoint:0};
export function syntheticApi(state,method,p){
  if(p==='/api/account'){if(method==='POST'){state.signedIn=true;return {ok:true};}if(method==='DELETE'){state.signedIn=false;return {ok:true};}return null;}
  if(p==='/api/health'||p==='/api/probe')return {ok:true};
  if(p==='/api/session'){if(!state.signedIn)return {account:null};
    return {account:{accountId:3,username:'source-fixture',characterId:9,characterName:CHARACTER.name,classId:0,sex:'M',adminSurface:false},
      character:{...CHARACTER},equipment:[]};}
  if(!state.signedIn)return {status:401,body:{error:'login_required'}};
  if(p==='/api/gacha')return {available:false,onHub:true,fixtureOnly:true};
  if(p==='/api/state')return {account:{username:'source-fixture',characterId:9},character:{...CHARACTER},
    derived:{map:CHARACTER.map,playerX:CHARACTER.x,playerY:CHARACTER.y,hp:100,maxHp:100,sp:50,maxSp:50,players:[]},
    partial:true,running:false,kills:0,deaths:0,baseExpGained:0,jobExpGained:0,inventory:[],equipment:[],items:[],world:[],
    supplyCycle:null,grindTarget:null,onboarding:{source:'fixture',quests:[],currentIndex:-1,complete:true,retired:true,graduated:false,stage:0}};
  if(p==='/api/ro/agents/9/controller')return {charId:9,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,
    revision:1,liveStatus:{fresh:true,resident:true,revision:1,map:CHARACTER.map,x:CHARACTER.x,y:CHARACTER.y}};
  if(p==='/api/ro/agents/9/ownership')return {ownership:{charId:9,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,agentMode:'PERSISTENT_IDLE',revision:1}};
  if(p==='/api/rankings')return {ranking:{entries:[],generatedAt:'fixture'}};
  // Writes are acknowledged without effect; reads get an empty projection.
  return {ok:true,available:false,online:true,events:[],messages:[],items:[],rows:[],maps:[],preferences:{},cursor:null,fixtureOnly:true};
}
// Private gacha media: with GACHA_PRIVATE_ASSET_ROOT set to a staged non-production copy, /api/gacha/assets/* is answered by
// the candidate SHA's own serveGachaMedia and asset record, materialized from that commit into a temporary directory, so every
// response is size/SHA-256 verified exactly as the Dashboard does. The root is only read. Unset: the route stays 204.
export const GACHA_MODULE='ops/ro-stack/gacha-media.mjs',GACHA_RECORD='docs/project-control/world-tree-gacha-v1-private-assets.json';
export async function loadGachaMedia(repo,source,root){
  if(!root)return null;
  need(path.isAbsolute(root)&&!path.resolve(root).toLowerCase().split(path.sep).includes('ghost-island-production')&&
    fs.statSync(root,{throwIfNoEntry:false})?.isDirectory(),'GACHA_ROOT');
  const files=[GACHA_MODULE,GACHA_RECORD].map(p=>{const r=git(repo,['rev-parse','--verify',source.sha+':'+p]);need(!r.error&&r.status===0,'GACHA_SOURCE:'+p);
    const bytes=source.tree_reader.read(p);return {path:p,git_blob:r.stdout.trim(),sha256:bytesHash(bytes),bytes};});
  // The module may import only Node built-ins; anything else would load code from outside the pinned commit.
  need([...files[0].bytes.toString('utf8').matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]|\bimport\s*\(/g)].every(m=>m[1]?.startsWith('node:')),'GACHA_MODULE_IMPORTS');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-source-gacha-'));
  try{
    for(const f of files){const t=path.join(dir,f.path);fs.mkdirSync(path.dirname(t),{recursive:true});fs.writeFileSync(t,f.bytes);}
    const mod=await import(pathToFileURL(path.join(dir,GACHA_MODULE)).href);need(typeof mod.serveGachaMedia==='function','GACHA_MODULE_EXPORT');
    return {root,source:files.map(({bytes,...f})=>f),serve:(req,res,rel)=>mod.serveGachaMedia(req,res,rel,root),
      cleanup:()=>fs.rmSync(dir,{recursive:true,force:true})};
  }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
}
export function createSourceServer(source,gacha=null){
  const state={signedIn:false},cache=new Map(),served=new Map(),external=[],missing=[],api=[],gachaMedia=[];
  const server=createServer((req,res)=>runWithHandlerNativeWaitContext({mode:'production'},async()=>{
    const u=new URL(req.url,'http://127.0.0.1'),p=u.pathname,send=(status,type,body)=>{
      res.writeHead(status,{'content-type':type,'cache-control':'no-store'});res.end(body);};
    try{
      if(gacha&&p.startsWith('/api/gacha/assets/')){
        const row={method:req.method,path:p,status:0};if(gachaMedia.length<5000)gachaMedia.push(row);
        // Same order as the Dashboard route: GET/HEAD only, login required, the module's error status or 503.
        if(!['GET','HEAD'].includes(req.method))return send(row.status=405,'application/json','{"error":"FIXTURE_METHOD"}');
        if(!state.signedIn)return send(row.status=401,'application/json','{"error":"login_required"}');
        try{let rel;try{rel=decodeURIComponent(p.slice('/api/gacha/assets/'.length));}catch{throw Object.assign(Error('gacha_asset_path_invalid'),{status:400});}
          await gacha.serve(req,res,rel);row.status=res.statusCode;return;}
        catch(e){if(res.headersSent)throw e;return send(row.status=e.status||503,'application/json',JSON.stringify({error:e.status?e.message:'GACHA_UNAVAILABLE'}));}
      }
      if(isExternalAsset(p)){const ph=placeholderFor(p);if(external.length<5000)external.push((ph?'PLACEHOLDER_PNG ':'204 ')+p);
        // Same explicit empty skill index the earlier real-page fixtures used; skill artwork is not under test.
        if(p==='/skill-ui-assets.json')return send(200,'application/json','{"skills":{},"fixtureOnly":true}');
        return ph?send(200,'image/png',PLACEHOLDER_PNG):send(204,'text/plain','');}
      if(p.startsWith('/api/')){
        api.push(req.method+' '+p);const r=syntheticApi(state,req.method,p);
        if(r===null)return send(405,'application/json','{"error":"FIXTURE_METHOD"}');
        return r.status?send(r.status,'application/json',JSON.stringify(r.body)):send(200,'application/json',JSON.stringify(r));
      }
      const rel=sourcePathFor(p),oid=rel&&source.blobs.get(rel);
      if(!oid){if(missing.length<5000)missing.push(p);
        // Code/markup absent from the Web source must fail visibly; media and other bytes come from asset releases.
        return /\.(m?js|css|html|json)$/i.test(p)||p.endsWith('/')?send(404,'text/plain','not in web source'):send(204,'text/plain','');}
      if(!cache.has(rel))cache.set(rel,source.tree_reader.read(rel));
      const bytes=cache.get(rel),sha256=bytesHash(bytes);
      const prior=served.get(rel);need(!prior||prior.sha256===sha256,'SOURCE_BYTES_CHANGED:'+rel);
      if(!prior)served.set(rel,{path:rel,git_blob:oid,sha256,bytes:bytes.length});
      return send(200,TEXT_TYPES[path.extname(rel).toLowerCase()]??'application/octet-stream',bytes);
    }catch(e){if(!res.headersSent)send(500,'text/plain',String(e.message).slice(0,200));}
  }));
  return {server,state,served,external,missing,api,gachaMedia};
}
// Every served path is re-resolved against the SHA's tree after the run: same blob id, same bytes hash.
export function verifyServed(repo,source,served){
  for(const r of served){
    const ls=git(repo,['ls-tree',source.sha,'--',r.path]);
    need(!ls.error&&ls.status===0&&ls.stdout.split('\t')[0].split(' ')[2]===r.git_blob,'SERVED_BLOB_DRIFT:'+r.path);
    need(bytesHash(source.tree_reader.read(r.path))===r.sha256,'SERVED_HASH_DRIFT:'+r.path);
  }
  return true;
}
const defaultBrowser=()=>BROWSERS.find(x=>fs.existsSync(x))??BROWSERS[0];
const screenshot=async(cdp,output,name)=>{const r=await cdp.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,name),Buffer.from(r.data,'base64'));};

export async function runSourceBrowser(a){
  const started=Date.now(),deadline=started+300000,repo=path.resolve(a.repo),output=freshOutputDirectory(a.output);
  const scenario=assertScenario(readPinnedJson(a.scenario,a['scenario-sha256'])),scenarioRef={path:a.scenario,sha256:a['scenario-sha256'].toUpperCase()};
  const source=bindSource(repo,a['web-sha']),gacha=await loadGachaMedia(repo,source,process.env.GACHA_PRIVATE_ASSET_ROOT),fx=createSourceServer(source,gacha);
  const results=[],errors=[],consoleEvents=[],ignoredConsole=[],blocked=[],cleanupRows=[],initialCleanup=[],settlements=[],notApplicable=[];
  // F2: a check that cannot be measured from Web source is owed by the LIVE runner; the live consumers fail closed without it.
  for(const c of scenario.checks){const reason=sourceApplicability(c);if(reason)notApplicable.push({id:c.id,reason,required_live:true});}
  await new Promise((resolve,reject)=>{fx.server.once('error',reject);fx.server.listen(0,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+fx.server.address().port,chrome=a.chrome??defaultBrowser();
  try{
    for(const [name,viewport] of Object.entries(PLAYER_VIEWPORTS)){
      let instance,cdp;fx.state.signedIn=false;
      const record=(id,pass)=>results.push({name:id,width:viewport.width,height:viewport.height,result:pass?'PASS':'FAIL'});
      try{
        instance=await launchChrome(chrome,m=>{
          // Only the loopback origin may load; anything else is failed and recorded.
          if(m.method==='Fetch.requestPaused'){const u=new URL(m.params.request.url),ok=u.origin===origin||u.protocol==='data:'||u.protocol==='blob:';
            if(!ok)blocked.push({viewport:name,url:u.origin+u.pathname});
            void cdp?.call(ok?'Fetch.continueRequest':'Fetch.failRequest',ok?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});return;}
          const c=classifyConsoleMessage(m,origin,name);if(c?.ignored)ignoredConsole.push(c.ignored);else if(c)consoleEvents.push({...c.error,width:viewport.width});
        });
        cdp=instance.cdp;for(const domain of ['Page','Runtime','Log','Network'])await cdp.call(domain+'.enable');
        await cdp.call('Fetch.enable',{patterns:[{urlPattern:'*'}]});
        await cdp.call('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1,mobile:name==='mobile'});
        if(name==='mobile')await cdp.call('Emulation.setTouchEmulationEnabled',{enabled:true});
        await cdp.call('Page.navigate',{url:origin+'/'});await waitFor(cdp,LOGIN_READY,Math.min(deadline,Date.now()+30000));
        record('login-protected',await observeStep(cdp,{observe:'visible',selector:'#loginForm'})===true);await screenshot(cdp,output,viewport.width+'-login.png');
        await fill(cdp,'#username','source_fixture');await fill(cdp,'#password','source_fixture_only');await click(cdp,'#loginSubmit');
        await waitFor(cdp,"!document.querySelector('#characterSelectForm')?.classList.contains('hidden')",Math.min(deadline,Date.now()+30000));
        record('select-protected',await observeStep(cdp,{observe:'visible',selector:'#characterSelectForm'})===true);await screenshot(cdp,output,viewport.width+'-select.png');
        await click(cdp,'#selectEnter');await waitFor(cdp,"!!document.querySelector('#start')?.offsetParent",Math.min(deadline,Date.now()+30000));
        const saved=new Map();
        for(const check of scenario.checks){
          if(notApplicable.some(x=>x.id===check.id))continue;
          const {pass}=await runCheckSteps(cdp,check,{origin,identity:null,saved,deadline});
          record(check.id,pass);await screenshot(cdp,output,viewport.width+'-'+check.id+'.png');
          if(!pass)throw Error('KRM_SOURCE_BROWSER_CHECK_FAILED:'+check.id);
        }
        need(await cdp.evaluate('location.origin')===origin,'CROSS_ORIGIN');
      }catch(e){
        // Failure evidence: the page's own error lines and a screenshot of the state that stopped the run.
        const page=await cdp?.evaluate(`[...document.querySelectorAll('#authError,#characterSelectError,#characterError')].map(x=>x.id+'='+x.textContent.trim()).filter(x=>!x.endsWith('='))`).catch(()=>null);
        if(cdp)await screenshot(cdp,output,viewport.width+'-failure.png').catch(()=>{});
        errors.push({viewport:name,error:e.message,page_errors:page??[]});record('runner-complete',false);if(e.cleanup){cleanupRows.push(e.cleanup);
          initialCleanup.push({...e.cleanup,viewport:name,diagnostics:e.cleanup_diagnostics});}
        if(e.cleanup_tail)settlements.push(e.cleanup_tail);}
      finally{if(instance){const initial=await instance.cleanup();
        initialCleanup.push({...initial,viewport:name,diagnostics:instance.cleanupDiagnostics});const settled=await instance.settleCleanup();settlements.push(settled);
        // The first-stage 15s report is timing evidence under load; the settled state decides whether every owned resource was released.
        cleanupRows.push(settled);}}
      if(errors.length)break;
    }
  }finally{fx.server.closeAllConnections();await new Promise(r=>fx.server.close(r));gacha?.cleanup();}
  const listenerClosed=await fetch(origin+'/',{signal:AbortSignal.timeout(500)}).then(()=>false,()=>true);
  const served=[...fx.served.values()].sort((x,y)=>x.path.localeCompare(y.path));verifyServed(repo,source,served);
  const cleanup={browser:cleanupRows.length>0&&cleanupRows.every(r=>r.browser===true),
    listener:listenerClosed&&cleanupRows.length>0&&cleanupRows.every(r=>r.listener===true),
    profile_removed:cleanupRows.length>0&&cleanupRows.every(r=>r.profile_removed===true),
    settlements,retained_profiles:settlements.filter(r=>r.retained_profile).map(r=>r.retained_profile),
    ...(initialCleanup.some(r=>r.browser!==true||r.listener!==true||r.profile_removed!==true)?{initial:initialCleanup}:{})};
  const screenshots=fs.readdirSync(output).filter(f=>f.endsWith('.png')).sort().map(f=>({path:path.join(output,f),sha256:bytesHash(fs.readFileSync(path.join(output,f)))}));
  const runner=fileURLToPath(import.meta.url);
  const result={schema_version:SOURCE_BROWSER_SCHEMA,source:source.sha,source_tree:source.tree,layer:SOURCE_LAYER,
    api_authority:'SYNTHETIC_FIXTURE',results,screenshots,console:consoleEvents,ignored_console_errors:ignoredConsole,errors,cleanup,
    productionTouched:false,network_external_blocked:blocked,not_applicable:notApplicable,live_required_checks:notApplicable.map(x=>x.id).sort(),
    pass:errors.length===0&&blocked.length===0&&consoleEvents.length===0&&results.length>0&&results.every(r=>r.result==='PASS')&&cleanup.browser&&cleanup.listener,
    served,served_sha256:dataHash(served),not_in_web_source:{runtime_asset_requests:[...new Set(fx.external)].sort(),missing:[...new Set(fx.missing)].sort()},
    gacha_media:gacha&&{root:gacha.root,source:gacha.source,read_only:true,responses:fx.gachaMedia},
    api_requests:[...new Set(fx.api)].sort(),browser:{executable:chrome,headless:true},scenario:scenarioRef,
    runner:{path:runner,sha256:bytesHash(fs.readFileSync(runner))},elapsed_ms:Date.now()-started};
  const file=path.join(output,'browser-results.json');fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  return {...result,report:{path:file,sha256:bytesHash(fs.readFileSync(file))}};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const r=await runSourceBrowser(parseSourceBrowserArgs(process.argv.slice(2)));
    console.log(JSON.stringify({pass:r.pass,source:r.source,results:r.results.length,errors:r.errors,not_applicable:r.not_applicable,live_required_checks:r.live_required_checks,
      ...(r.cleanup.initial?{cleanup:r.cleanup}:{}),report:r.report}));
    if(!r.pass)process.exitCode=1;}
  catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
