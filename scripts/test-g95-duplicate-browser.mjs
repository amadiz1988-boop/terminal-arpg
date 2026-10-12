import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';import{createServer}from'node:http';import{createRequire}from'node:module';
test('real isolated Chromium same tab in-flight double click issues one service POST',async()=>{
 const server=createServer((req,res)=>{
  if(['/service-entry-session.mjs','/service-entry-contract.mjs'].includes(req.url)){res.writeHead(200,{'content-type':'text/javascript'});res.end(readFileSync(new URL('../ops/ro-stack/dashboard'+req.url,import.meta.url)));return;}
  res.writeHead(200,{'content-type':'text/html'});res.end(`<!doctype html><button id="enter">商店</button><script type="module">
  import{ServiceEntrySession}from'/service-entry-session.mjs';window.posts=[];window.clicks=0;
  const s=new ServiceEntrySession({attempts:1,wait:async()=>{},request:async(path,o)=>{
   if(path.endsWith('/ownership'))return{ownership:{charId:2,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
   if(o?.method==='POST'){posts.push(JSON.parse(o.body));await new Promise(r=>setTimeout(r,400));return{}};
   return{command:{charId:2,commandId:posts[0]?.commandId,action:'service_enter',status:'QUEUED'}};
  }});
  document.getElementById('enter').onclick=()=>{clicks++;s.enter('MERCHANT',2,async()=>'ended')};window.ready=true;
  </script>`);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const {chromium}=createRequire(import.meta.url)('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.locator('#enter').dblclick();await page.waitForTimeout(600);assert.deepEqual(await page.evaluate(()=>({clicks,posts:posts.length})),{clicks:2,posts:1});assert.deepEqual(errors,[]);}finally{await browser.close();await new Promise(r=>server.close(r));}
});
