import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const source = playerPageSource({ 'app.js': process.env.G95_TEST_SOURCE || undefined });
const dashboardFile = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const section = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `app.js boundary: ${start}`);
  return source.slice(a, b);
};
// B2 (D31): the flush hands the batch to the real sendClassicTelemetry (CommandTracking.httpModule + http-read.mjs
// requestResponseJson, one deadline) and carries the real state-stream session token; a taken stream sends nothing.
const functions = section('function applyWebExperienceTelemetry(', 'function telemetryActionForInteraction(')
  + section('async function sendClassicTelemetry(', 'function flushWebExperienceTelemetry()')
  + section('function flushWebExperienceTelemetry()', 'function payloadByteSize(');
const setup = `let authenticated=false;
const webExperienceTelemetry={enabled:false,eligible:false};
const webExperienceTelemetryQueue=[]; let webExperienceTelemetryQueuedBytes=0;
let webExperienceTelemetryFlushTimer=null;
${functions}
function configure(account,config){authenticated=account;applyWebExperienceTelemetry(config)}
function queue(){webExperienceTelemetryQueue.push({kind:'TEST'});webExperienceTelemetryQueuedBytes=12}
`;
const flushTurns = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise(r => setImmediate(r)); };
function fixture() {
  const posts=[];
  const context={fetch:(...args)=>{posts.push(args);return Promise.resolve({ok:true,status:200})},performance:{getEntriesByType:()=>[]},
    setTimeout,clearTimeout,AbortController};
  vm.createContext(context);
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  context.stateStreamSession = vm.runInContext("StateDelta.createStreamSession(() => 'stream-token-1')", context);
  runClassicAppInContext(setup+'globalThis.configure=configure;globalThis.queue=queue;globalThis.flush=flushWebExperienceTelemetry;',context,source);
  return {context,posts};
}
test('anonymous canary configuration cannot enable authenticated telemetry',async()=>{
  const {context,posts}=fixture();context.configure(false,{enabled:true,eligible:true});context.queue();context.flush();await flushTurns();
  assert.equal(context.__webExperienceTelemetryConfig.eligible,false);assert.equal(posts.length,0);
});
test('authenticated eligible session still sends telemetry with the stream token',async()=>{
  const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();context.flush();await flushTurns();
  assert.equal(posts.length,1);
  const [url,options]=posts[0];
  assert.equal(url,'/api/web-experience/telemetry');
  assert.equal(options.method,'POST');
  assert.equal(options.headers['x-state-token'],'stream-token-1');
  assert.deepEqual(JSON.parse(options.body),{events:[{kind:'TEST'}]});
  context.queue();context.flush();await flushTurns();
  assert.equal(posts.length,2,'the queue was drained once per flush');
});
test('a taken state stream discards the batch without a POST',async()=>{
  const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});
  context.stateStreamSession.markTaken();context.queue();context.flush();await flushTurns();
  assert.equal(posts.length,0);
  context.flush();await flushTurns();assert.equal(posts.length,0,'the taken batch is not kept for later');
});
test('logout discards delayed batch instead of leaking it to next account',async()=>{
  const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();
  context.configure(false,{enabled:true,eligible:true});context.flush();context.configure(true,{enabled:true,eligible:true});context.flush();
  await flushTurns();assert.equal(posts.length,0);
});
test('disabled and ineligible authenticated sessions cannot flush',async()=>{
  for(const config of [{enabled:false,eligible:true},{enabled:true,eligible:false}]){
    const {context,posts}=fixture();context.configure(true,config);context.queue();context.flush();await flushTurns();assert.equal(posts.length,0);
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
  // The page loads the shipped classic/ESM transport files; only the telemetry endpoint is a fixture.
  const assets={'/command-tracking.js':'command-tracking.js','/state-delta.js':'state-delta.js','/http-read.mjs':'http-read.mjs'};
  const server=createServer((req,res)=>{
    const path=req.url.split('?')[0];
    if(path==='/api/web-experience/telemetry'){
      posts.push({cookie:req.headers.cookie??'',method:req.method,token:req.headers['x-state-token']??''});
      res.writeHead(req.headers.cookie==='fixture=authenticated'?200:401,{'content-type':'application/json'});res.end('{}');return;
    }
    if(assets[path]){res.writeHead(200,{'content-type':'text/javascript'});res.end(dashboardFile(assets[path]));return;}
    res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Isolated telemetry component</title>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try {
    const page=await browser.newPage();const errors=[];page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    const base=`http://127.0.0.1:${server.address().port}`;
    // Negative authority control is separate from the UI console gate.
    assert.equal((await fetch(base+'/api/web-experience/telemetry',{method:'POST'})).status,401);posts.length=0;
    await page.goto(base);
    await page.addScriptTag({url:'/state-delta.js'});await page.addScriptTag({url:'/command-tracking.js'});
    await page.addScriptTag({content:"var stateStreamSession=StateDelta.createStreamSession(()=>'browser-token');\n"+setup});
    await page.evaluate(()=>{configure(false,{enabled:true,eligible:true});queue();flushWebExperienceTelemetry()});
    await page.waitForTimeout(100);assert.equal(posts.length,0);
    await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/telemetry') && r.status()===200,{timeout:10000}),
      page.evaluate(()=>{document.cookie='fixture=authenticated';configure(true,{enabled:true,eligible:true});queue();flushWebExperienceTelemetry()}),
    ]);
    assert.equal(posts.length,1);assert.equal(posts[0].token,'browser-token');assert.equal(posts[0].method,'POST');
    await page.evaluate(()=>{queue();document.cookie='fixture=; Max-Age=0';configure(false,{enabled:true,eligible:true});flushWebExperienceTelemetry()});
    await page.waitForTimeout(100);assert.equal(posts.length,1);assert.deepEqual(errors,[]);
  } finally {await browser.close();await new Promise(r=>server.close(r));}
});

test('both logout handlers disable eligibility and discard queue before asynchronous account deletion',async()=>{
 for(const id of ['logout','selectLogout']){
  const start=source.indexOf("$('#"+id+"').onclick = async () => {");assert.ok(start>=0);
  const handler=source.slice(start,source.indexOf('\n};',start));
  assert.ok(handler.indexOf('applyWebExperienceTelemetry({})')>=0);
  assert.ok(handler.indexOf('applyWebExperienceTelemetry({})')<handler.indexOf('await '));
  assert.ok(handler.indexOf('flushWebExperienceTelemetry()')>=0);
  assert.ok(handler.indexOf('flushWebExperienceTelemetry()')<handler.indexOf('await '));
 }
 const {context,posts}=fixture();context.configure(true,{enabled:true,eligible:true});context.queue();context.configure(true,{});context.flush();
 await flushTurns();assert.equal(posts.length,0);
});
