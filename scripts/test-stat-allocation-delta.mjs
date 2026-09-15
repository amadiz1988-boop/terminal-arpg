import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const dashboardRoot = join(process.cwd(), 'ops', 'ro-stack', 'dashboard');
const publicRoot = join(process.cwd(), 'public');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const path = pathname === '/'
      ? join(dashboardRoot, 'index.html')
      : pathname.startsWith('/ro/')
        ? join(publicRoot, pathname.slice(1))
        : join(dashboardRoot, pathname.slice(1));
    const bytes = await readFile(path);
    response.writeHead(200, { 'content-type': mime[extname(path)] ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{"error":"fixture missing"}');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const origin = `http://127.0.0.1:${server.address().port}`;
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'ro-stat-delta-'));
const debugPort = 19600 + Math.floor(Math.random() * 200);
const browser = spawn(chrome, [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { windowsHide: true });

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let socket;
try {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) break;
    } catch {}
    await delay(100);
  }
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: 'PUT',
  }).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    pending.get(message.id)(message);
    pending.delete(message.id);
  };
  const call = (method, params = {}) => new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.result.exceptionDetails)
      throw new Error(response.result.exceptionDetails.exception?.description ?? 'browser error');
    return response.result.result.value;
  };
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.navigate', { url: origin });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate("typeof addStatusPoint === 'function'")) break;
    await delay(100);
  }

  const results = await evaluate(`(async()=>{
    const originalFetch=window.fetch;
    const base=()=>({
      charId:150021,name:'能力測試',classId:0,baseLevel:1,jobLevel:1,
      hp:40,maxHp:40,sp:10,maxSp:10,statusPoint:200,skillPoint:0,
      str:1,agi:1,vit:1,int:1,dex:1,luk:1,
    });
    const reset=(overrides={})=>{
      statCommandQueue.splice(0);
      statQueueActive=false;
      statAuthoritativeState=null;
      const character={...base(),...overrides};
      lastState={
        character:{...character},
        derived:{...character,domainRevisions:{stat:1}},
        domainRevisions:{stat:1},
      };
      setCharacter(lastState.character,lastState.derived);
    };
    const installAuthority=(options={})=>{
      const state={...base(),...options.initial};
      let revision=Number(options.revision??1),networkFailed=false,legacyRevisionRejected=false;
      const calls=[];
      window.fetch=async(url,request={})=>{
        const path=new URL(String(url),location.href).pathname;
        if(path==='/api/events'||path==='/api/state'){
          calls.push({path});
          return new Response(JSON.stringify({live:{...state,domainRevisions:{stat:revision}}}),{
            status:200,headers:{'content-type':'application/json'},
          });
        }
        if(path!=='/api/status-point') return originalFetch(url,request);
        const body=JSON.parse(request.body);
        calls.push({path,body});
        if(options.networkOnce&&!networkFailed){networkFailed=true;throw new TypeError('network');}
        if(options.legacyRevisionOnce&&!legacyRevisionRejected){
          legacyRevisionRejected=true;
          return new Response(JSON.stringify({error:'角色狀態已更新，請重試操作'}),{
            status:409,headers:{'content-type':'application/json'},
          });
        }
        if(options.rejectFirst&&calls.filter(x=>x.path==='/api/status-point').length===1){
          revision+=1;
          const statState={...state,remainingStatPoints:state.statusPoint,statRevision:revision};
          return new Response(JSON.stringify({
            error:'能力值狀態已更新',commandId:body.commandId,stat:body.stat,
            newValue:state[body.stat],remainingStatPoints:state.statusPoint,
            statRevision:revision,accepted:false,rejected:true,
            reason:'revision_mismatch',statState,
          }),{status:409,headers:{'content-type':'application/json'}});
        }
        if(body.expectedRevision!==undefined&&body.expectedRevision!==revision){
          const statState={...state,remainingStatPoints:state.statusPoint,statRevision:revision};
          return new Response(JSON.stringify({error:'revision mismatch',reason:'revision_mismatch',statState}),{
            status:409,headers:{'content-type':'application/json'},
          });
        }
        const cost=statCost(state[body.stat]);
        if(state.statusPoint<cost){
          const statState={...state,remainingStatPoints:state.statusPoint,statRevision:revision};
          return new Response(JSON.stringify({error:'能力點數不足',reason:'insufficient_points',statState}),{
            status:409,headers:{'content-type':'application/json'},
          });
        }
        state[body.stat]+=1;state.statusPoint-=cost;revision+=1;
        if(options.delayMs) await new Promise(resolve=>setTimeout(resolve,options.delayMs));
        const statState={...state,remainingStatPoints:state.statusPoint,statRevision:revision};
        return new Response(JSON.stringify({
          commandId:body.commandId,stat:body.stat,newValue:state[body.stat],
          remainingStatPoints:state.statusPoint,statRevision:revision,
          accepted:true,rejected:false,reason:null,statState,
        }),{status:200,headers:{'content-type':'application/json'}});
      };
      return {state,calls,get revision(){return revision;}};
    };
    const run=async(stats,options={})=>{
      reset(options.initial);
      const authority=installAuthority(options);
      const started=performance.now();
      const settled=await Promise.all(stats.map(stat=>addStatusPoint(stat)));
      return {
        settled,
        elapsed:performance.now()-started,
        state:{...authority.state},
        calls:authority.calls,
        ui:{str:lastState.derived.str,agi:lastState.derived.agi,vit:lastState.derived.vit,
          int:lastState.derived.int,dex:lastState.derived.dex,luk:lastState.derived.luk,
          points:lastState.derived.statusPoint},
      };
    };
    const singleStr=await run(['str']);
    const singleAgi=await run(['agi']);
    const six=await run(['str','agi','vit','int','dex','luk']);
    const rapid5=await run(Array(5).fill('str'),{delayMs:8});
    const rapid10=await run(Array(10).fill('str'),{delayMs:8});
    const insufficient=await run(['str','str'],{initial:{statusPoint:2}});
    const mismatch=await run(['str','agi'],{rejectFirst:true});
    const reconnect=await run(['str'],{networkOnce:true});
    const legacyRevision=await run(['str'],{legacyRevisionOnce:true});
    window.fetch=originalFetch;
    return {singleStr,singleAgi,six,rapid5,rapid10,insufficient,mismatch,reconnect,legacyRevision};
  })()`);

  assert.equal(results.singleStr.ui.str, 2);
  assert.equal(results.singleAgi.ui.agi, 2);
  for (const stat of ['str', 'agi', 'vit', 'int', 'dex', 'luk'])
    assert.equal(results.six.ui[stat], 2);
  assert.equal(results.rapid5.ui.str, 6);
  assert.equal(results.rapid10.ui.str, 11);
  assert.equal(results.rapid5.calls.filter((entry) => entry.path === '/api/status-point').length, 5);
  assert.equal(results.rapid10.calls.filter((entry) => entry.path === '/api/status-point').length, 10);
  assert.equal(results.insufficient.calls.filter((entry) => entry.path === '/api/status-point').length, 1);
  assert.equal(results.insufficient.ui.str, 2);
  assert.equal(results.mismatch.settled[0].accepted, false);
  assert.equal(results.mismatch.settled[1].accepted, true);
  assert.equal(results.mismatch.ui.agi, 2);
  assert.equal(results.reconnect.calls.filter((entry) => entry.path === '/api/status-point').length, 2);
  assert.equal(new Set(results.reconnect.calls.filter((entry) => entry.body).map((entry) => entry.body.commandId)).size, 1);
  assert.equal(results.legacyRevision.settled[0].accepted, true);
  assert.equal(results.legacyRevision.calls.filter((entry) => entry.path === '/api/status-point').length, 2);
  assert.equal(results.legacyRevision.calls[1].body.expectedRevision, undefined);
  assert.equal(new Set(results.legacyRevision.calls.map((entry) => entry.body.commandId)).size, 1);
  const allCalls = Object.values(results).flatMap((entry) => entry.calls);
  assert.equal(allCalls.filter((entry) => entry.path === '/api/events').length, 0);
  assert.equal(allCalls.filter((entry) => entry.path === '/api/state').length, 0);
  console.log(JSON.stringify({
    result: 'STAT_ALLOCATION_DELTA_PASS',
    rapid5Ms: results.rapid5.elapsed,
    rapid10Ms: results.rapid10.elapsed,
    eventsPolls: 0,
    fullStateRefreshes: 0,
    revisionMismatchRecovered: true,
    reconnectCommandIdStable: true,
    legacyRevisionRetryBounded: true,
  }, null, 2));
} finally {
  socket?.close();
  browser.kill();
  await Promise.race([
    new Promise((resolve) => browser.once('exit', resolve)),
    delay(2_000),
  ]);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  await new Promise((resolve) => server.close(resolve));
}
