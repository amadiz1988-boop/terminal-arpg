import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';

const source = readFileSync(process.env.G95_TEST_SOURCE || new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const functions = section('function applyWebExperienceTelemetry(', 'function telemetryActionForInteraction(')
  + section('function flushWebExperienceTelemetry()', 'function payloadByteSize(');
const setup = `let authenticated=false;
const webExperienceTelemetry={enabled:false,eligible:false};
const webExperienceTelemetryQueue=[]; let webExperienceTelemetryQueuedBytes=0;
let webExperienceTelemetryFlushTimer=null;
${functions}
function configure(account,config){authenticated=account;applyWebExperienceTelemetry(config)}
function queue(){webExperienceTelemetryQueue.push({kind:'TEST'});webExperienceTelemetryQueuedBytes=12}
`;
function fixture() {
  const posts=[];
  const context={fetch:(...args)=>{posts.push(args);return Promise.resolve({ok:true})},clearTimeout(){},performance:{getEntriesByType:()=>[]}};
  runInNewContext(setup+'globalThis.configure=configure;globalThis.queue=queue;globalThis.flush=flushWebExperienceTelemetry;',context);
  return {context,posts};
}
test('anonymous canary configuration cannot enable authenticated telemetry',()=>{
  const {context,posts}=fixture();context.configure(false,{enabled:true,eligible:true});context.queue();context.flush();
  assert.equal(context.__webExperienceTelemetryConfig.eligible,false);assert.equal(posts.length,0);
});
test('authenticated eligible session still sends telemetry',()=>{
  const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();context.flush();assert.equal(posts.length,1);
});
test('logout discards delayed batch instead of leaking it to next account',()=>{
  const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();
  context.configure(false,{enabled:true,eligible:true});context.flush();context.configure(true,{enabled:true,eligible:true});context.flush();assert.equal(posts.length,0);
});
test('disabled and ineligible authenticated sessions cannot flush',()=>{
  for(const config of [{enabled:false,eligible:true},{enabled:true,eligible:false}]){
    const {context,posts}=fixture();context.configure(true,config);context.queue();context.flush();assert.equal(posts.length,0);
  }
});
test('entry updates authentication before publishing telemetry eligibility',()=>{
  const entry=section('async function enter(', 'function formatPersistentLifeDuration(');
  assert.ok(entry.indexOf('authenticated = Boolean(session.account)') < entry.indexOf('applyWebExperienceTelemetry(session.webExperienceTelemetry)'));
});
test('real isolated Browser: anonymous endpoint remains 401; UI sends only eligible authenticated batches',async()=>{
  const require=createRequire(import.meta.url);
  const {chromium}=require('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const posts=[];
  const server=createServer((req,res)=>{
    if(req.url==='/api/web-experience/telemetry'){
      posts.push({cookie:req.headers.cookie??'',method:req.method});
      res.writeHead(req.headers.cookie==='fixture=authenticated'?200:401,{'content-type':'application/json'});res.end('{}');return;
    }
    res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Isolated telemetry component</title>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try {
    const page=await browser.newPage();const errors=[];page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    const base=`http://127.0.0.1:${server.address().port}`;
    // Negative authority control is separate from the UI console gate.
    assert.equal((await fetch(base+'/api/web-experience/telemetry',{method:'POST'})).status,401);posts.length=0;
    await page.goto(base);await page.addScriptTag({content:setup});
    await page.evaluate(()=>{configure(false,{enabled:true,eligible:true});queue();flushWebExperienceTelemetry()});
    await page.waitForTimeout(100);assert.equal(posts.length,0);
    await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/telemetry') && r.status()===200),
      page.evaluate(()=>{document.cookie='fixture=authenticated';configure(true,{enabled:true,eligible:true});queue();flushWebExperienceTelemetry()}),
    ]);
    assert.equal(posts.length,1);
    await page.evaluate(()=>{queue();document.cookie='fixture=; Max-Age=0';configure(false,{enabled:true,eligible:true});flushWebExperienceTelemetry()});
    await page.waitForTimeout(100);assert.equal(posts.length,1);assert.deepEqual(errors,[]);
  } finally {await browser.close();await new Promise(r=>server.close(r));}
});

test('both logout handlers disable eligibility and discard queue before asynchronous account deletion',()=>{
 for(const id of ['logout','selectLogout']){
  const start=source.indexOf("$('#"+id+"').onclick = async () => {");assert.ok(start>=0);
  const handler=source.slice(start,source.indexOf('\n};',start));
  assert.ok(handler.indexOf('applyWebExperienceTelemetry({})')>=0);
  assert.ok(handler.indexOf('applyWebExperienceTelemetry({})')<handler.indexOf('await '));
  assert.ok(handler.indexOf('flushWebExperienceTelemetry()')>=0);
  assert.ok(handler.indexOf('flushWebExperienceTelemetry()')<handler.indexOf('await '));
 }
 const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();context.configure(true,{});context.flush();assert.equal(posts.length,0);
});
