// Shared Chrome transport, extracted from the G8L-89/93 harness pattern.
// Specs call named actions only; evaluate/send remain internal adapter APIs.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Blocked, redact } from './contracts.mjs';

export const CHROME_CANDIDATES = Object.freeze([
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]);
export async function openBrowser({origin,cookie,viewport={width:1440,height:900,mobile:false},timezone='Asia/Taipei',readOnly=false,timeoutMs=10000}) {
  const executable=CHROME_CANDIDATES.find(existsSync);
  if(!executable) throw new Blocked('BROWSER_UNAVAILABLE');
  const allowedOrigin=new URL(origin).origin;
  const profile=await mkdtemp(join(tmpdir(),'g8l97-browser-'));
  const child=spawn(executable,['--headless=new','--disable-gpu','--mute-audio','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
  let spawnError=null;child.on('error',e=>{spawnError=e;});
  const pending=new Map(),events=[],consoleErrors=[],networkFailures=[],pageErrors=[],apiResponses=[],blockedRequests=[];
  const requests=new Map(),listeners=new Set(),jobs=new Set(); let socket,nextId=0,closed=false;
  const bounded=(array,value)=>{if(array.length<5000)array.push(redact(value));else throw new Error('BROWSER_EVIDENCE_LIMIT');};
  async function close() {
    if(closed)return;closed=true;
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('BROWSER_CLOSED'));}pending.clear();
    try{socket?.close();}catch{}
    if(child.exitCode===null)child.kill();
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(50);
    const rel=relative(resolve(tmpdir()),resolve(profile));
    if(rel.startsWith('g8l97-browser-')&&!rel.includes('..')&&!rel.includes('/')&&!rel.includes('\\'))await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});
    return {residual:existsSync(profile)?1:0,profileRemoved:!existsSync(profile)};
  }
  try {
    let port;
    for(let i=0;i<80&&!port;i++) {
      if(spawnError||child.exitCode!==null)throw new Blocked('BROWSER_START_FAILED');
      try{port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);}catch{await sleep(100);}
    }
    if(!port)throw new Blocked('BROWSER_ENDPOINT_UNAVAILABLE');
    const r=await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT',signal:AbortSignal.timeout(timeoutMs)});
    if(!r.ok)throw new Blocked('BROWSER_TARGET_UNAVAILABLE');
    const target=await r.json();socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(new Error('BROWSER_CONNECT_TIMEOUT')),timeoutMs);socket.onopen=()=>{clearTimeout(timer);ok();};socket.onerror=()=>{clearTimeout(timer);fail(new Error('BROWSER_CONNECT_FAILED'));};});
    const send=(method,params={})=>new Promise((ok,fail)=>{
      if(closed){fail(new Error('BROWSER_CLOSED'));return;}
      const id=++nextId,timer=setTimeout(()=>{pending.delete(id);fail(new Error('CDP_TIMEOUT:'+method));},timeoutMs);
      pending.set(id,{timer,reject:fail,resolve:ok});socket.send(JSON.stringify({id,method,params}));
    });
    const pathOf=url=>{try{const u=new URL(url);return u.origin===allowedOrigin?u.pathname:u.origin+u.pathname;}catch{return 'INVALID_URL';}};
    socket.onmessage=message=>{
      try {
        const e=JSON.parse(message.data);
        if(e.id&&pending.has(e.id)){const p=pending.get(e.id);clearTimeout(p.timer);pending.delete(e.id);e.error?p.reject(new Error('CDP:'+e.error.message)):p.resolve(e.result);return;}
        const p=e.params??{},at=Date.now();
        if(e.method==='Runtime.exceptionThrown')bounded(pageErrors,{at,text:p.exceptionDetails?.exception?.description??p.exceptionDetails?.text});
        if(e.method==='Runtime.consoleAPICalled'&&p.type==='error')bounded(consoleErrors,{at,text:(p.args??[]).map(a=>a.value??a.description??'').join(' ')});
        if(e.method==='Network.loadingFailed'&&!p.canceled)bounded(networkFailures,{at,requestId:p.requestId,error:p.errorText,path:requests.get(p.requestId)?.path});
        if(e.method==='Network.requestWillBeSent') {
          const req={requestId:p.requestId,method:p.request.method,path:pathOf(p.request.url),at};
          requests.set(p.requestId,req);if(requests.size>5000)requests.delete(requests.keys().next().value);
          bounded(events,{kind:'REQUEST',...req});
        }
        if(e.method==='Network.responseReceived') {
          const row={requestId:p.requestId,status:p.response.status,path:pathOf(p.response.url),at};
          if(requests.has(p.requestId))requests.get(p.requestId).status=p.response.status;
          bounded(events,{kind:'RESPONSE',...row});
          if(p.response.status>=400)bounded(networkFailures,{kind:'HTTP',...row});
        }
        if(e.method==='Network.loadingFinished'&&requests.get(p.requestId)?.path?.startsWith('/api/')) {
          const req=requests.get(p.requestId);
          const job=send('Network.getResponseBody',{requestId:p.requestId}).then(body=>{
            const raw=body.base64Encoded?Buffer.from(body.body,'base64').toString():body.body;
            if(raw.length>512000){bounded(apiResponses,{...req,error:'RESPONSE_TOO_LARGE'});return;}
            try{bounded(apiResponses,{...req,receivedAt:Date.now(),body:JSON.parse(raw)});}catch{bounded(apiResponses,{...req,error:'NON_JSON_RESPONSE'});}
          }).catch(()=>{}).finally(()=>jobs.delete(job));jobs.add(job);
        }
        if(e.method==='Fetch.requestPaused') {
          const u=new URL(p.request.url);
          const allowed=['GET','HEAD','OPTIONS'].includes(p.request.method)&&u.origin===allowedOrigin;
          if(!allowed)bounded(blockedRequests,{at,method:p.request.method,path:pathOf(p.request.url)});
          void send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:p.requestId}:{requestId:p.requestId,errorReason:'BlockedByClient'}).catch(()=>{});
        }
        for(const listener of listeners)listener(e);
      }catch(error){if(pageErrors.length<5000)pageErrors.push({text:'BROWSER_COLLECTOR:'+error.message});}
    };
    socket.onclose=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('CDP_DISCONNECTED'));}pending.clear();};
    for(const method of ['Runtime.enable','Network.enable','Page.enable'])await send(method);
    await send('Network.setCacheDisabled',{cacheDisabled:true});
    await send('Emulation.setTimezoneOverride',{timezoneId:timezone});
    await send('Emulation.setDeviceMetricsOverride',{width:viewport.width,height:viewport.height,deviceScaleFactor:1,mobile:!!viewport.mobile});
    if(readOnly)await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
    if(cookie){const [name,...rest]=String(cookie).split('=');await send('Network.setCookie',{name,value:rest.join('='),url:origin,path:'/'});}
    const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error('BROWSER_EVALUATE_FAILED:'+r.exceptionDetails.text);return r.result?.value;};
    const wait=async predicate=>{const start=Date.now();while(Date.now()-start<timeoutMs){if(await predicate())return;await sleep(50);}throw new Error('BROWSER_WAIT_TIMEOUT');};
    const allowedUrl=url=>{const target=new URL(url,origin);if(target.origin!==allowedOrigin)throw new Blocked('BROWSER_ORIGIN_NOT_ADMITTED');return target.href;};
    const dom=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return {exists:false};const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {exists:true,text:e.textContent.trim(),value:e.value??null,visible:r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden',disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',rect:{x:r.x,y:r.y,width:r.width,height:r.height},role:e.getAttribute('role'),ariaLabel:e.getAttribute('aria-label')};})()`);
    const click=async selector=>{
      await wait(async()=>{const d=await dom(selector);return d.exists&&d.visible&&!d.disabled;});
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      const d=await dom(selector),x=d.rect.x+d.rect.width/2,y=d.rect.y+d.rect.height/2;
      const hit=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),h=document.elementFromPoint(${x},${y});return e===h||e.contains(h)})()`);
      if(!hit)throw new Error('BROWSER_CLICK_OCCLUDED');
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
    };
    return {send,evaluate,consoleErrors,networkFailures,pageErrors,apiResponses,events,blockedRequests,dom,click,close,
      async navigate(url){const target=allowedUrl(url);const r=await send('Page.navigate',{url:target});if(r.errorText)throw new Error('BROWSER_NAVIGATION:'+r.errorText);await wait(async()=>await evaluate('document.readyState')==='complete'&&await evaluate('location.href')===target);},
      async type(selector,text){await click(selector);await send('Input.insertText',{text:String(text)});},
      async keyboard(key){const keys={Enter:13,Escape:27,Tab:9,Backspace:8,ArrowDown:40,ArrowUp:38,ArrowLeft:37,ArrowRight:39,' ':32};if(!Object.hasOwn(keys,key))throw new Error('UNSUPPORTED_KEY');await send('Input.dispatchKeyEvent',{type:'keyDown',key,windowsVirtualKeyCode:keys[key]});await send('Input.dispatchKeyEvent',{type:'keyUp',key,windowsVirtualKeyCode:keys[key]});},
      async scroll({x=100,y=100,deltaX=0,deltaY=300}){await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX,deltaY});},
      async drag(selector,{x,y}){const d=await dom(selector);if(!d.visible)throw new Error('DRAG_TARGET_MISSING');const sx=d.rect.x+d.rect.width/2,sy=d.rect.y+d.rect.height/2;await send('Input.dispatchMouseEvent',{type:'mousePressed',x:sx,y:sy,button:'left',buttons:1});for(let i=1;i<=8;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:sx+(x-sx)*i/8,y:sy+(y-sy)*i/8,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left'});},
      async refresh(){await send('Page.reload',{ignoreCache:true});await wait(async()=>await evaluate('document.readyState')==='complete');},
      async history(direction){const h=await send('Page.getNavigationHistory'),index=h.currentIndex+(direction==='back'?-1:1);if(!h.entries[index])throw new Error('HISTORY_BOUNDARY');allowedUrl(h.entries[index].url);await send('Page.navigateToHistoryEntry',{entryId:h.entries[index].id});await wait(async()=>await evaluate('location.href')===h.entries[index].url);},
      async waitDom(selector,property,expected){await wait(async()=>{const d=await dom(selector);return d[property]===expected;});return dom(selector);},
      async screenshot(path,{selector=null,includeMetadata=false}={}){
        let region=null;
        if(selector){
          const d=await dom(selector);if(!d.exists||!d.visible)throw new Blocked('SCREENSHOT_TARGET_NOT_VISIBLE');
          const x=Math.floor(d.rect.x),y=Math.floor(d.rect.y),width=Math.ceil(d.rect.x+d.rect.width)-x,height=Math.ceil(d.rect.y+d.rect.height)-y;
          if(x<0||y<0||x+width>viewport.width||y+height>viewport.height)throw new Blocked('SCREENSHOT_TARGET_OUTSIDE_VIEWPORT');
          const scroll=await evaluate('({x:scrollX,y:scrollY})');region={x:x+scroll.x,y:y+scroll.y,width,height,scale:1};
        }
        const shot=await send('Page.captureScreenshot',{format:'png',...(region?{clip:region}:{})});
        await writeFile(path,Buffer.from(shot.data,'base64'));return includeMetadata?{path,selector,region}:path;
      },
      async drain(){await Promise.allSettled([...jobs]);return {consoleErrors,pageErrors,networkFailures,apiResponses,events,blockedRequests};},
      async accessibility(){return send('Accessibility.getFullAXTree');},
    };
  } catch(error){await close();throw error;}
}
