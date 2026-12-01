// Explicit live TEST_PLAYER runner. Uses native CDP and the existing read-only DB provider.
// No dependency installation, Production filesystem writes, receipt edits, or manufactured PASS.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {createConnection} from 'node:net';
import {captureBrowserTree,reapBrowserTree} from './krm-browser-process-tree.mjs';
import {fixedDbRead,PRODUCTION_ROOT} from './dev-console/providers.mjs';
import {bytesHash,same} from './krm-release-data.mjs';
import {readAppliedPlayerIdentity} from './krm-player-live-binding.mjs';
import {PLAYER_VIEWPORTS,need,readPinnedJson,assertPlayer,assertScenario,compareObservation,performanceEvidence,rawEvidence,
  classifyConsoleMessage} from './krm-player-browser-evidence.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const BROWSER_PERFORMANCE_PROBE=`(()=>{let frames=0,start=performance.now();const s={longTasks:0,tasks:[],fps:[]};
  window.__krmBrowserMeasure=s;new PerformanceObserver(list=>{for(const t of list.getEntries()){
    s.longTasks++;if(s.tasks.length<2000)s.tasks.push({start:t.startTime,duration:t.duration});}}).observe({type:'longtask',buffered:true});
  function tick(t){frames++;if(t-start>=1000){s.fps.push(frames*1000/(t-start));frames=0;start=t;}requestAnimationFrame(tick);}requestAnimationFrame(tick);})();`;
// #loginSubmit ships disabled in index.html and app.js enables it after the initial entry check.
export const LOGIN_READY=`(()=>{const b=document.querySelector('#loginSubmit');if(!document.querySelector('#username')||!b||b.disabled)return false;
  const r=b.getBoundingClientRect();return r.width>0&&r.height>0;})()`;
export function parsePlayerBrowserArgs(argv){
  const a={},allowed=['origin','production-root','identity','identity-sha256','scenario','scenario-sha256','char-id','output','chrome','sample-ms','execute'];
  for(let i=0;i<argv.length;i+=2){const k=argv[i]?.slice(2);need(argv[i]?.startsWith('--')&&allowed.includes(k)&&
    typeof argv[i+1]==='string'&&!(k in a),'ARGUMENT');a[k]=argv[i+1];}
  need(a.execute==='true','EXPLICIT_LIVE_EXECUTION');
  const u=new URL(a.origin);need(!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'&&
    (u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)),'PLAYER_ORIGIN');
  a.origin=u.origin;a.charId=Number(a['char-id']);need(Number.isSafeInteger(a.charId)&&a.charId>0,'CHAR_ID');
  a.sampleMs=Number(a['sample-ms']??10000);need(Number.isInteger(a.sampleMs)&&a.sampleMs>=5000&&a.sampleMs<=60000,'SAMPLE_BOUND');return a;
}
function outputRoot(dir){
  need(path.isAbsolute(dir||'')&&!path.resolve(dir).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_OUTPUT');
  need(fs.existsSync(dir)&&fs.lstatSync(dir).isDirectory()&&fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase()&&
    fs.readdirSync(dir).length===0,'FRESH_OUTPUT');return path.resolve(dir);
}
function put(root,name,value){const file=path.join(root,name);fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  return {path:file,sha256:bytesHash(fs.readFileSync(file))};}
export async function connectCdp(url,onEvent=()=>{}){
  const socket=new WebSocket(url),pending=new Map();let id=0;
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP_CONNECT_TIMEOUT')),10000);
    socket.onopen=()=>{clearTimeout(timer);resolve();};socket.onerror=()=>{clearTimeout(timer);reject(Error('CDP_CONNECT_FAILED'));};});
  socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);
    m.error?p.reject(Error('CDP_'+m.error.message)):p.resolve(m.result);}}else onEvent(m);};
  socket.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('CDP_CLOSED'));}pending.clear();};
  const call=(method,params={})=>new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error('CDP_TIMEOUT:'+method));},15000);
    pending.set(key,{resolve,reject,timer});try{socket.send(JSON.stringify({id:key,method,params}));}
    catch(e){clearTimeout(timer);pending.delete(key);reject(e);}});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    need(!r.exceptionDetails,'PAGE_EVALUATION_FAILED');return r.result.value;};
  return {call,evaluate,close:()=>socket.close()};
}
// taskkill gets the same 10s the 15s deadline leaves after the 5s grace; the tail bounds owned reaping after it.
const TASKKILL_WAIT_MS=10000,TERMINATION_TAIL_MS=10000;
function within(promise,ms){
  let timer;return Promise.race([promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})])
    .finally(()=>clearTimeout(timer));
}
function listenerClosed(port,deadline){
  if(!port)return Promise.resolve(true);
  return new Promise(resolve=>{
    let socket;const finish=closed=>{clearTimeout(timer);socket?.destroy();resolve(closed);};
    const timer=setTimeout(()=>finish(false),Math.max(0,deadline-Date.now()));
    try{socket=createConnection({host:'127.0.0.1',port});socket.once('connect',()=>finish(false));
      socket.once('error',error=>finish(error.code==='ECONNREFUSED'));}
    catch{finish(false);}
  });
}
function chromeDebugPort(child,profile){
  return new Promise((resolve,reject)=>{
    let watcher,lines,settled=false,lastError;
    const finish=(error,port)=>{
      if(settled)return;settled=true;clearTimeout(timer);watcher?.close();lines?.close();child.stderr?.resume();
      child.off('exit',onExit);child.off('error',onError);if(error)reject(error);else resolve(port);
    };
    const onExit=()=>finish(Error('CHROME_EXITED'));
    const onError=error=>finish(error);
    const accept=value=>{const port=Number(value);if(Number.isInteger(port)&&port>0&&port<=65535)finish(null,port);};
    // Observe endpoint publication, never poll a file Chrome may still hold exclusively on Windows.
    const readPort=()=>{if(settled)return;try{accept(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);}
      catch(error){if(!['ENOENT','EBUSY','EPERM'].includes(error.code))finish(error);else lastError=error.code;}};
    child.once('exit',onExit);child.once('error',onError);
    const timer=setTimeout(()=>finish(Error('CHROME_DEBUG_TIMEOUT'+(lastError?':'+lastError:''))),10000);
    try{
      watcher=fs.watch(profile,(_event,name)=>{if(String(name)==='DevToolsActivePort')readPort();});
      watcher.on('error',onError);
      if(child.stderr){lines=createInterface({input:child.stderr});lines.on('line',line=>{
        const match=/^DevTools listening on (ws:\/\/\S+)$/.exec(line.trim());
        if(match){try{const url=new URL(match[1]);if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))accept(url.port);}catch{}}
      });}
      readPort();
    }catch(error){finish(error);}
  });
}
// Keep graceful shutdown separate from the forced-exit barrier (Puppeteer hasClosed()).
// A 5s forced-exit deadline was shorter than measured Chrome shutdown under CPU load:
// probe-exit-b10-wait recorded exits at 16.9-25.0s. Bound each forced phase at 30s;
// taskkill completion alone never proves browser exit.
const BROWSER_CLOSE_GRACE_MS=5000;
const BROWSER_KILL_BOUND_MS=30000;
export async function launchChrome(executable,onEvent){
  need(fs.existsSync(executable),'CHROME_REQUIRED');const profile=fs.mkdtempSync(path.join(os.tmpdir(),'krm-player-browser-'));
  const child=spawn(executable,['--headless=new','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',
    '--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe'],detached:process.platform!=='win32'});
  let cdp,port=null,spawnError,exitObserved=false,exitAt,cleanupPromise,settlementPromise,captured=[],treeError;
  const cleanupDiagnostics={root_pid:child.pid??null,root_exit_at:null,inventory:[]};
  const exited=new Promise(resolve=>{child.once('exit',()=>{exitObserved=true;exitAt=Date.now();cleanupDiagnostics.root_exit_at=exitAt;resolve(true);});
    child.once('error',e=>{spawnError=e;if(!child.pid)resolve(true);});});
  const hasExited=()=>exitObserved||child.exitCode!==null||child.signalCode!==null||Boolean(spawnError&&!child.pid);
  const cleanup=()=>cleanupPromise??=closeBrowser();
  async function closeBrowser(){
    const started=Date.now(),deadline=started+15000;
    cleanupDiagnostics.started_at=started;cleanupDiagnostics.deadline=deadline;
    let treeClosed=true,cleanupError=null;
    const remaining=()=>Math.max(0,deadline-Date.now());
    // Forced termination may run past the 15s report deadline (a late exit is still a deadline miss), but every step has its own
    // explicit bound; taskkill completion alone never proves browser exit (#397).
    const reap=async()=>{const until=Math.max(deadline,Date.now()+TERMINATION_TAIL_MS);
      // The ownership capture runs alongside launch; without it descendants cannot be confirmed.
      if(!await within(treeReady.then(()=>true),Math.max(0,until-Date.now())))treeError??='BROWSER_CLEANUP_TIMEOUT:inventory';
      if(treeError){treeClosed=false;cleanupError=treeError;}
      else try{await reapBrowserTree(profile,captured,child.pid,until,{phase:'initial',inventory:cleanupDiagnostics.inventory});}catch(e){treeClosed=false;cleanupError=e.message;}
      if(!await within(exited,Math.max(0,until-Date.now())))treeClosed=false;};
    // Puppeteer: request shutdown, then keep the actual exit barrier through forced termination.
    if(!hasExited()&&cdp){void cdp.call('Browser.close').catch(()=>{});await within(exited,Math.min(BROWSER_CLOSE_GRACE_MS,remaining()));}
    if(!hasExited()&&child.pid){
      if(process.platform==='win32'){
        // Puppeteer waits for taskkill /T /F; here the wait and the root-exit barrier are separately bounded.
        let nonzeroAccepted=false;
        const ok=await within(new Promise(resolve=>{
          try{const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
            killer.once('error',()=>resolve(false));
            killer.once('exit',code=>{nonzeroAccepted=code===128||code===255;resolve(code===0||nonzeroAccepted||hasExited());});}
          catch{resolve(false);}
        }),TASKKILL_WAIT_MS);
        // 128/255 may race graceful shutdown (#397): they permit waiting for the root to exit, never count as success.
        // A still-running taskkill is never stopped: cutting /T short could leave half of an owned tree alive.
        const gentle=ok&&nonzeroAccepted&&!hasExited();
        if(gentle){await within(exited,Math.max(0,Math.max(deadline,Date.now()+TERMINATION_TAIL_MS)-Date.now()));}
        if(!hasExited()){try{if(ok)child.kill('SIGKILL');else child.kill();}catch{}}
        await reap();
      }else{
        try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}
        treeClosed=await within(exited,BROWSER_KILL_BOUND_MS);
      }
    }else if(process.platform==='win32'&&child.pid)await reap();
    cdp?.close();const browser=hasExited()&&treeClosed;let listener=false,profileRemoved=false;
    if(!browser||!remaining()){
      // Root exit after the deadline is still a deadline miss even when the tree was reaped afterwards.
      cleanupError=!hasExited()?'BROWSER_CLEANUP_TIMEOUT:exit':cleanupError??
        (exitAt>=deadline?'BROWSER_CLEANUP_TIMEOUT:exit':'BROWSER_CLEANUP_TIMEOUT:tree');
    }else{
      try{if(port)await within(fetch('http://127.0.0.1:'+port+'/json/version',{signal:AbortSignal.timeout(Math.max(1,Math.min(500,remaining())))}),remaining());else listener=true;}
      catch{listener=true;}
      try{
        if(!remaining())throw Error('BROWSER_CLEANUP_TIMEOUT:profile');
        const removed=await within(fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100}).then(()=>true),remaining());
        if(!removed)throw Error('BROWSER_CLEANUP_TIMEOUT:profile');
        profileRemoved=true;
      }catch(e){cleanupError=e.code??e.message;}
    }
    cleanupDiagnostics.initial_completed_at=Date.now();cleanupDiagnostics.initial_root_exit_at=exitAt??null;
    return {browser,listener,profile_removed:profileRemoved,...(!profileRemoved?{retained_profile:profile,cleanup_error:cleanupError}:{})};
  }
  // Reporting the deadline miss does not abandon the owned resources. Callers await this second,
  // independently bounded barrier; it never rewrites the first-stage result or starts another kill.
  const settleCleanup=()=>settlementPromise??=settleBrowser();
  async function settleBrowser(){
    const initial=await cleanup();
    if(initial.browser&&initial.listener&&initial.profile_removed)return initial;
    let until=Date.now()+TERMINATION_TAIL_MS;const remaining=()=>Math.max(0,until-Date.now());
    let browser=false,listener=false;
    const retained=error=>({browser,listener,profile_removed:false,retained_profile:profile,cleanup_error:error});
    // Never remove a live root's profile, even when termination was already requested successfully.
    if(!hasExited()&&!await within(exited,remaining()))return retained('BROWSER_CLEANUP_TIMEOUT:exit');
    if(!hasExited())return retained('BROWSER_CLEANUP_TIMEOUT:exit');
    if(!await within(treeReady.then(()=>true),remaining()))return retained('BROWSER_CLEANUP_TIMEOUT:inventory');
    if(treeError)return retained(treeError);
    try{
      if(process.platform==='win32'&&child.pid)await reapBrowserTree(profile,captured,child.pid,until,{phase:'settlement',inventory:cleanupDiagnostics.inventory});
      // The owner query is one opaque OS call that may legitimately run the whole bound on a saturated host; the listener probe and the
      // profile removal that follow get their own bound instead of the remainder it consumed.
      until=Date.now()+TERMINATION_TAIL_MS;
      browser=true;
      listener=await listenerClosed(port,until);
      if(!listener)return retained('BROWSER_CLEANUP_TIMEOUT:tree');
      if(!remaining())return retained('BROWSER_CLEANUP_TIMEOUT:profile');
      const removed=await within(fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100}).then(()=>true),remaining());
      if(!removed)return retained('BROWSER_CLEANUP_TIMEOUT:profile');
      return {browser,listener,profile_removed:true};
    }catch(e){return retained(e.code??e.message);}
  }
  let treeReady=Promise.resolve();
  try{
    const portReady=chromeDebugPort(child,profile);
    if(process.platform==='win32'&&child.pid)treeReady=captureBrowserTree(profile,Date.now()+10000,{phase:'capture',inventory:cleanupDiagnostics.inventory})
      .then(rows=>{captured=rows;},e=>{treeError=e.message;});
    port=await portReady;
    if(spawnError)throw spawnError;need(!hasExited(),'CHROME_EXITED');
    const target=await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT',signal:AbortSignal.timeout(5000)}).then(r=>r.json());
    cdp=await connectCdp(target.webSocketDebuggerUrl,onEvent);return {cdp,cleanup,settleCleanup,cleanupDiagnostics};
  }catch(e){e.cleanup=await cleanup();e.cleanup_tail=await settleCleanup();e.cleanup_diagnostics=cleanupDiagnostics;throw e;}
}
export async function observeStep(cdp,s,identity){
  if(s.observe==='manifest')return identity?.manifest_sha256??null;
  if(s.observe==='asset')return cdp.evaluate(`new Promise(resolve=>{const i=new Image(),timer=setTimeout(()=>resolve(false),10000);
    i.onload=()=>{clearTimeout(timer);resolve(i.naturalWidth>0&&i.naturalHeight>0);};i.onerror=()=>{clearTimeout(timer);resolve(false);};i.src=${JSON.stringify(s.path)};})`);
  if(s.observe==='api')return cdp.evaluate(`(async()=>{const r=await fetch(${JSON.stringify(s.path)},{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error('API_HTTP_'+r.status);let v=await r.json();for(const k of ${JSON.stringify(s.field.split('.'))})v=v?.[k];return v??null;})()`);
  return cdp.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(s.selector)});if(!e)return null;
    const r=e.getBoundingClientRect(),visible=r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';
    switch(${JSON.stringify(s.observe)}){case 'visible':return visible;case 'disabled':return visible?e.disabled??null:null;case 'text':return e.textContent.trim();case 'value':return e.value??null;
    case 'bounds':return visible&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    case 'image':return e instanceof HTMLImageElement&&e.complete&&e.naturalWidth>0?new URL(e.currentSrc).pathname:null;}return null;})()`);
}
export async function waitFor(cdp,expression,deadline){
  while(Date.now()<deadline){if(await cdp.evaluate(expression))return;await sleep(150);}throw Error('KRM_PLAYER_BROWSER_UI_TIMEOUT');
}
export async function click(cdp,selector){
  const p=await cdp.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return null;
    e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null;})()`);
  need(p,'CLICK_UNAVAILABLE');await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});
  await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
}
export async function fill(cdp,selector,value){
  await cdp.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('FIELD_MISSING');
    e.focus();e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
// One scenario check: actions plus measured assertions. Shared by the live and source runners.
export async function runCheckSteps(cdp,check,{origin,identity,saved,deadline}){
  const observed=[];let pass=true;
  for(const step of check.steps){
    need(Date.now()<deadline,'RUN_TIMEOUT');
    if(step.action==='navigate')await cdp.call('Page.navigate',{url:origin+step.path});
    if(step.action==='reload')await cdp.call('Page.reload',{ignoreCache:true});
    if(['navigate','reload'].includes(step.action))await waitFor(cdp,"document.readyState==='complete'",Math.min(deadline,Date.now()+30000));
    if(step.action==='click')await click(cdp,step.selector);
    if(step.action==='fill')await fill(cdp,step.selector,step.value);
    if(step.action==='wait')await sleep(step.ms);
    if(step.action==='capture'){
      const value=await observeStep(cdp,step,identity);need(value!==null&&value!==undefined,'CAPTURE_MISSING');saved.set(step.key,value);
      observed.push({capture:step.key,value});
    }
    if(step.action==='assert'){
      const expected=step.operator==='eq_saved'?saved.get(step.key):step.expected;
      let value=null,matched=false;const until=Math.min(deadline,Date.now()+(step.timeout_ms??10000));
      do{value=await observeStep(cdp,step,identity);matched=compareObservation(value,step.operator==='eq_saved'?'eq':step.operator,expected);if(matched)break;await sleep(150);}while(Date.now()<until);
      observed.push({observe:step.observe,selector:step.selector??null,path:step.path??null,field:step.field??null,
        operator:step.operator,expected,value,matched});pass&&=matched;
    }
  }
  return {observed,pass};
}
export async function runPlayerBrowser(a){
  const started=Date.now(),deadline=started+480000,output=outputRoot(a.output),views={},errors=[],shots=[],consoleEvents=[],ignoredConsole=[],results=[];
  const identity=readPinnedJson(a.identity,a['identity-sha256']),scenario=assertScenario(readPinnedJson(a.scenario,a['scenario-sha256']));
  need(typeof identity.transaction_id==='string'&&typeof identity.lease_id==='string'&&['web_sha','native_sha','asset_sha'].every(k=>
    /^[a-f0-9]{40}$/.test(identity.release?.[k]||'')),'TRANSACTION_IDENTITY');
  const liveIdentity=()=>readAppliedPlayerIdentity(a['production-root']??PRODUCTION_ROOT,identity.transaction_id,identity.lease_id,identity.fence);
  need(same(identity,liveIdentity()),'LIVE_TRANSACTION_CHANGED');
  const eligibility=()=>fixedDbRead('economyEligibility',a.charId,{root:a['production-root']??PRODUCTION_ROOT}).records[0];
  const before=eligibility(),account=assertPlayer(before);put(output,'test-player-authority.json',{source:'Login and Native eligibility read-only bounded query',before});
  const user=process.env.RO_TEST_PLAYER_USERNAME,password=process.env.RO_TEST_PLAYER_PASSWORD;
  need(typeof user==='string'&&user.length>0&&typeof password==='string'&&password.length>0,'TEST_PLAYER_CREDENTIALS');
  const scenarioRef={path:a.scenario,sha256:a['scenario-sha256']},cleanup={browser:false,listener:false},cleanupRows=[],settlements=[];let productionTouched=false;
  for(const [name,viewport] of Object.entries(PLAYER_VIEWPORTS)){
    let instance;const api=[],requests=new Map(),view={...viewport,checks:[],console_errors:0,ignored_console_errors:[],screenshot:viewport.width+'-'+name+'.png',
      horizontal_overflow:null,scroll_width:null,client_width:null,performance:null};views[name]=view;
    const record=(id,observed,pass)=>{view.checks.push({id,observed,pass});results.push({name:id,width:viewport.width,result:pass?'PASS':'FAIL'});};
    try{
      assertPlayer(eligibility());need(same(identity,liveIdentity()),'LIVE_TRANSACTION_CHANGED');instance=await launchChrome(a.chrome??'C:/Program Files/Google/Chrome/Application/chrome.exe',m=>{
        const c=classifyConsoleMessage(m,a.origin,name);
        if(c?.ignored){view.ignored_console_errors.push(c.ignored);ignoredConsole.push(c.ignored);}
        else if(c){view.console_errors++;consoleEvents.push(c.error);}
        if(m.method==='Network.requestWillBeSent'&&requests.size<5000){const p=m.params,u=new URL(p.request.url);
          if(u.origin===a.origin&&u.pathname.startsWith('/api/'))requests.set(p.requestId,{start:p.timestamp,path:u.pathname});}
        if(m.method==='Network.loadingFinished'){const p=m.params,r=requests.get(p.requestId);if(r){api.push((p.timestamp-r.start)*1000);requests.delete(p.requestId);}}
        if(m.method==='Network.loadingFailed')requests.delete(m.params.requestId);
      });
      const {cdp}=instance;for(const domain of ['Page','Runtime','Log','Network','Performance'])await cdp.call(domain+'.enable');
      await cdp.call('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1,mobile:name==='mobile'});
      if(name==='mobile')await cdp.call('Emulation.setTouchEmulationEnabled',{enabled:true});
      await cdp.call('Page.addScriptToEvaluateOnNewDocument',{source:BROWSER_PERFORMANCE_PROBE});await cdp.call('Page.navigate',{url:a.origin+'/'});
      await waitFor(cdp,LOGIN_READY,Math.min(deadline,Date.now()+30000));
      record('login-protected',{visible:await observeStep(cdp,{observe:'visible',selector:'#loginForm'})},await observeStep(cdp,{observe:'visible',selector:'#loginForm'})===true);
      await cdp.call('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,viewport.width+'-login.png'),Buffer.from(r.data,'base64')));
      await fill(cdp,'#username',user);await fill(cdp,'#password',password);productionTouched=true;await click(cdp,'#loginSubmit');
      await waitFor(cdp,"!document.querySelector('#characterSelectForm')?.classList.contains('hidden')",Math.min(deadline,Date.now()+30000));
      record('select-protected',{visible:await observeStep(cdp,{observe:'visible',selector:'#characterSelectForm'})},await observeStep(cdp,{observe:'visible',selector:'#characterSelectForm'})===true);
      await cdp.call('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,viewport.width+'-select.png'),Buffer.from(r.data,'base64')));
      const session=await cdp.evaluate("fetch('/api/session?view=entry',{credentials:'same-origin'}).then(r=>r.json())");assertPlayer(before,session);
      await click(cdp,'#selectEnter');await waitFor(cdp,"!!document.querySelector('#start')?.offsetParent",Math.min(deadline,Date.now()+30000));
      const saved=new Map();
      for(const check of scenario.checks){
        const {observed,pass}=await runCheckSteps(cdp,check,{origin:a.origin,identity,saved,deadline});
        record(check.id,observed,pass);const shot=viewport.width+'-'+check.id+'.png';
        const r=await cdp.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,shot),Buffer.from(r.data,'base64'));
        if(!pass)throw Error('KRM_PLAYER_BROWSER_CHECK_FAILED:'+check.id);
      }
      need(await cdp.evaluate('location.origin')===a.origin,'CROSS_ORIGIN');await sleep(a.sampleMs);
      const page=await cdp.evaluate('window.__krmBrowserMeasure'),metrics=await cdp.call('Performance.getMetrics');
      view.performance=performanceEvidence(api,page,metrics.metrics.find(m=>m.name==='JSHeapUsedSize')?.value);
      const bounds=await cdp.evaluate('({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth})');
      view.scroll_width=bounds.scroll;view.client_width=bounds.client;view.horizontal_overflow=bounds.scroll>bounds.client;
      const shot=await cdp.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,view.screenshot),Buffer.from(shot.data,'base64'));
      put(output,name+'-performance.json',{api_ms:api,...view.performance});assertPlayer(eligibility());need(same(identity,liveIdentity()),'LIVE_TRANSACTION_CHANGED');
    }catch(e){errors.push({viewport:name,error:e.message});record('runner-complete',{error:e.message},false);if(e.cleanup)cleanupRows.push(e.cleanup);
      if(e.cleanup_tail)settlements.push(e.cleanup_tail);}
    finally{if(instance){cleanupRows.push(await instance.cleanup());settlements.push(await instance.settleCleanup());}}
    if(errors.length)break;
  }
  for(const k of ['browser','listener','profile_removed'])cleanup[k]=cleanupRows.length>0&&cleanupRows.every(r=>r[k]===true);
  cleanup.settlements=settlements;
  cleanup.retained_profiles=settlements.filter(r=>r.retained_profile).map(r=>r.retained_profile);
  const cleanupErrors=cleanupRows.filter(r=>r.cleanup_error).map(r=>r.cleanup_error);
  if(cleanupErrors.length)cleanup.cleanup_errors=cleanupErrors;
  for(const file of fs.readdirSync(output).filter(f=>f.endsWith('.png')))shots.push({path:path.join(output,file),sha256:bytesHash(fs.readFileSync(path.join(output,file)))});
  const raw=rawEvidence(identity,views,account,scenarioRef),functional=put(output,'functional.json',raw.functional),browser=put(output,'browser.json',raw.browser);
  const measured=Object.values(views).length===2&&Object.values(views).every(v=>v.checks.length===9&&v.checks.every(c=>c.pass)&&
    v.console_errors===0&&v.horizontal_overflow===false&&Object.values(v.performance??{}).length>0&&
    ['api_p50_ms','api_p95_ms','long_task_count','fps_min','memory_mb'].every(k=>Number.isFinite(v.performance[k])));
  const result={source:identity.release.web_sha,transaction_id:identity.transaction_id,owner_task_id:identity.owner_task_id,
    layer:'TEST_PLAYER_LIVE_BROWSER',results,screenshots:shots,console:consoleEvents,ignored_console_errors:ignoredConsole,errors,cleanup,productionTouched,
    pass:measured&&errors.length===0&&cleanup.browser&&cleanup.listener&&cleanup.profile_removed,
    elapsed_ms:Date.now()-started,functional,browser,identity:{path:a.identity,sha256:a['identity-sha256']},scenario:scenarioRef};
  const report=put(output,'browser-results.json',result);return {...result,report};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const r=await runPlayerBrowser(parsePlayerBrowserArgs(process.argv.slice(2)));console.log(JSON.stringify(r));if(!r.pass)process.exitCode=1;}
  catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
