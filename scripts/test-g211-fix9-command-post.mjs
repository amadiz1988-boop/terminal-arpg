import assert from 'node:assert/strict';
import test from 'node:test';
import {createGachaClient} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const flush = async () => {for(let i=0;i<12;i++) await new Promise(resolve=>setImmediate(resolve));};
const id='11111111-2222-4333-8444-555555555555';
const reply = (data,status=202) => ({ok:status<400,status,json:async()=>data});
function clock(){let serial=0; const tasks=new Map(); return {tasks,setTimer(fn,ms){tasks.set(++serial,{fn,ms});return serial;},clearTimer(key){tasks.delete(key);},fire(){const [key,task]=tasks.entries().next().value??[];assert.ok(task,'scheduled backoff');tasks.delete(key);task.fn();return task.ms;}};}
function tracking(){const root={AbortController,setTimeout,clearTimeout,console};loadDashboardCore({files: ['command-tracking'], context: root});return root.CommandTracking;}
const observe = promise => {const state={done:false};promise.then(value=>Object.assign(state,{done:true,value}),error=>Object.assign(state,{done:true,error}));return state;};
for(const reached of [true,false]) test(`real gacha POST interrupted, server ${reached?'already accepted':'not reached'}: same id retries and executes once`,async()=>{
  const c=clock(), calls=[], admitted=new Map();let executions=0;
  const client=createGachaClient({newId:()=>id,storage:{getItem:()=>null,setItem(){},removeItem(){}},request:async(url,options)=>{
    const body=JSON.parse(options.body);calls.push({url,body:options.body});
    if(calls.length===1&&!reached)throw new TypeError('connection lost before send');
    if(!admitted.has(body.commandId)){executions++;admitted.set(body.commandId,{command:{commandId:body.commandId,status:'QUEUED'}});}
    if(calls.length===1)throw new TypeError('response lost after acceptance');
    return reply(admitted.get(body.commandId));
  }});
  const pending=observe(client.submit('redeem',{available:true,charId:7,native:{revision:1,admission:{service_gacha_redeem:true}}},{amount:1},{...c,random:()=>0}));
  await flush(); assert.equal(pending.done,false,'unknown acceptance backs off rather than failing');
  assert.equal(c.fire(),250);await flush();
  assert.equal(pending.done,true);assert.equal(pending.error,undefined);assert.equal(executions,1);assert.equal(calls.length,2);assert.equal(calls[0].body,calls[1].body);
  assert.equal(pending.value.command.commandId,id);assert.equal(client.pending.body.commandId,id);assert.equal(c.tasks.size,0);
});
test('shared policy stops at two resends, preserves unknown, no fake ACK',async()=>{
  const engine=tracking();assert.equal(typeof engine.post,'function','one common command POST policy');
  const c=clock(), calls=[];const state=observe(engine.post(async()=>{calls.push(id);throw new TypeError('offline');},{commandId:id,...c,random:()=>0}));
  await flush();assert.equal(calls.length,1);assert.equal(c.fire(),250);await flush();assert.equal(calls.length,2);assert.equal(c.fire(),500);await flush();
  assert.equal(calls.length,3);assert.equal(state.done,true);assert.equal(state.error.acceptanceUnknown,true);assert.match(state.error.message,/結果未定/);assert.equal(c.tasks.size,0);
});
test('cancellation in backoff releases timer and prevents another POST',async()=>{
  const engine=tracking();assert.equal(typeof engine.post,'function');const c=clock(),scope=new AbortController();let calls=0;
  const state=observe(engine.post(async()=>{calls++;throw new TypeError('offline');},{commandId:id,signal:scope.signal,...c}));await flush();assert.equal(c.tasks.size,1);scope.abort();await flush();
  assert.equal(state.error.code,'CANCELLED');assert.equal(calls,1);assert.equal(c.tasks.size,0);
});
test('received HTTP refusal is never retried',async()=>{
  const engine=tracking();assert.equal(typeof engine.post,'function');const c=clock();let calls=0;
  const error=Object.assign(Error('slot conflict'),{status:409,code:'slot_conflict'});
  await assert.rejects(engine.post(async()=>{calls++;throw error;},{commandId:id,...c}),e=>e===error);assert.equal(calls,1);assert.equal(c.tasks.size,0);
});
test('same character new writer during backoff cannot resend old owner command',async()=>{
  const root={AbortController,setTimeout,clearTimeout,console};const writer={token:()=>id,isCurrent:()=>true};root.stateWriter=writer;
  loadDashboardCore({files: ['command-tracking'], context: root});
  assert.equal(typeof root.CommandTracking.post,'function');const c=clock();let calls=0;
  const state=observe(root.CommandTracking.post(async()=>{calls++;throw new TypeError('offline');},{commandId:id,...c}));await flush();root.stateWriter={...writer};c.fire();await flush();
  assert.equal(state.error.code,'CANCELLED');assert.equal(calls,1);assert.equal(c.tasks.size,0);
});
test('server Retry-After takes priority and jitter remains bounded',async()=>{
  const engine=tracking();assert.equal(typeof engine.post,'function');const c=clock();let calls=0;
  const state=observe(engine.post(async()=>{calls++;if(calls===1)throw Object.assign(new TypeError('lost body'),{retryAfterMs:1500});return 'ACK';},{commandId:id,...c,random:()=>1}));await flush();
  assert.equal(c.fire(),1500);await flush();assert.equal(state.value,'ACK');assert.equal(calls,2);assert.equal(c.tasks.size,0);
});
test('cancel before scheduled attempt runs prevents any transport work',async()=>{
  const engine=tracking(),c=clock(),scope=new AbortController();let calls=0;
  const state=observe(engine.post(async()=>{calls++;return 'ACK';},{commandId:id,signal:scope.signal,...c}));
  scope.abort();await flush();assert.equal(state.error.code,'CANCELLED');assert.equal(calls,0);assert.equal(c.tasks.size,0);
});
test('zero Retry-After never schedules an immediate retry loop',async()=>{
  const engine=tracking(),c=clock(),scope=new AbortController();
  const state=observe(engine.post(async()=>{throw Object.assign(new TypeError('lost'),{retryAfterMs:0});},{commandId:id,signal:scope.signal,...c}));
  await flush();try{assert.ok([...c.tasks.values()][0].ms>0);}finally{scope.abort();await flush();}
  assert.equal(state.error.code,'CANCELLED');assert.equal(c.tasks.size,0);
});
test('single 404 recovery read does not erase gacha original id',async()=>{
  const values=new Map(), storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const client=createGachaClient({newId:()=>id,storage,request:async(url,options)=>options.method==='POST'?reply({command:{commandId:id,status:'QUEUED'}}):reply({error:'command_not_found'},404)});
  await client.submit('redeem',{available:true,charId:7,native:{revision:1,admission:{service_gacha_redeem:true}}},{amount:1});
  await assert.rejects(client.readback(7),e=>e.status===404);assert.equal(client.pending?.body.commandId,id,'404 is not Native terminal');assert.equal(values.size,1);
});
// Review 2026-10-18: after an unknown first attempt, no later HTTP answer can prove the first never reached the server.
const postModule = () => import('../ops/ro-stack/dashboard/command-post.mjs');
const instantBackoff = () => ({random: () => 0, setTimer: (fn, ms) => {if (ms !== 12000) queueMicrotask(fn); return ms;}, clearTimer() {}});
const httpReply = (status, data) => ({ok: status < 400, status, headers: {get: () => null}, json: async () => data, text: async () => JSON.stringify(data)});
for (const [status, code] of [[429, 'SERVICE_ENTRY_BUSY'], [409, 'idempotency_conflict'], [503, 'SERVER_BUSY'], [503, 'OWNERSHIP_ADMISSION_BUSY'], [400, 'bad_request'], [401, 'login_required'], [403, 'forbidden'], [404, 'command_not_found'], [422, 'invalid']])
  test(`first attempt unknown then HTTP ${status} ${code}: acceptanceUnknown, never admission-refused`, async () => {
    const {requestCommandResponseJson, requestCommandJson, commandAdmissionRefused} = await postModule();
    const make = () => {let n = 0; return async () => {n++; if (n === 1) throw new TypeError('connection lost after send'); return httpReply(status, {code, error: code});};};
    const options = () => ({method: 'POST', body: JSON.stringify({commandId: id}), ...instantBackoff()});
    const received = await requestCommandResponseJson(make(), '/api/x', options());
    assert.equal(received.acceptanceUnknown, true, 'result must record that an earlier attempt was lost');
    const error = await requestCommandJson(make(), '/api/x', options()).then(() => null, e => e);
    assert.ok(error, 'non-2xx still throws');
    assert.equal(error.acceptanceUnknown, true);
    assert.equal(commandAdmissionRefused(error), false, 'a later refusal cannot prove the first attempt was not accepted');
  });
// W2 fix10 SQL boundary: the server may spend one durable read only on a request the client says is a resend.
test('only resends carry the x-command-resend mark; every attempt sends the identical body', async () => {
  const {requestCommandResponseJson} = await postModule(), seen = [];
  const fetchImpl = async (url, options) => {
    seen.push({headers: {...(options.headers ?? {})}, body: options.body});
    if (seen.length < 3) throw new TypeError('connection lost after send');
    return httpReply(202, {command: {commandId: id, status: 'QUEUED'}});
  };
  const received = await requestCommandResponseJson(fetchImpl, '/api/x', {method: 'POST',
    headers: {'content-type': 'application/json'}, body: JSON.stringify({commandId: id}), ...instantBackoff()});
  assert.equal(received.response.status, 202); assert.equal(seen.length, 3);
  assert.equal(seen[0].headers['x-command-resend'], undefined, 'a first attempt is never marked');
  assert.equal(seen[1].headers['x-command-resend'], '1'); assert.equal(seen[2].headers['x-command-resend'], '1');
  assert.ok(seen.every(call => call.headers['content-type'] === 'application/json'), 'other headers survive');
  assert.ok(seen.every(call => call.body === seen[0].body), 'same serialized body');
});
test('a Headers instance (app.js api()) keeps its headers and gains the mark only on resends', async () => {
  const {requestCommandResponseJson} = await postModule(), seen = [];
  await requestCommandResponseJson(async (url, options) => {
    seen.push(new Headers(options.headers));
    if (seen.length < 2) throw new TypeError('lost');
    return httpReply(202, {command: {commandId: id}});
  }, '/api/x', {method: 'POST', headers: new Headers({'x-state-token': 'tok'}), body: JSON.stringify({commandId: id}), ...instantBackoff()});
  assert.equal(seen.length, 2); assert.equal(seen[0].get('x-command-resend'), null);
  assert.equal(seen[1].get('x-command-resend'), '1'); assert.equal(seen[1].get('x-state-token'), 'tok');
});
test('a first attempt answered at once is sent exactly once and unmarked', async () => {
  const {requestCommandResponseJson} = await postModule(), seen = [];
  await requestCommandResponseJson(async (url, options) => {seen.push(options.headers ?? {}); return httpReply(202, {command: {commandId: id}});}, '/api/x',
    {method: 'POST', body: JSON.stringify({commandId: id}), ...instantBackoff()});
  assert.equal(seen.length, 1); assert.equal(seen[0]['x-command-resend'], undefined);
});
test('control: first attempt answered HTTP 429 stays a proven admission refusal', async () => {
  const {requestCommandJson, commandAdmissionRefused} = await postModule();
  const error = await requestCommandJson(async () => httpReply(429, {code: 'SERVICE_ENTRY_BUSY', admission: 'refused'}), '/api/x',
    {method: 'POST', body: JSON.stringify({commandId: id}), ...instantBackoff()}).then(() => null, e => e);
  assert.ok(error); assert.notEqual(error.acceptanceUnknown, true); assert.equal(commandAdmissionRefused(error), true);
});

for (const status of [400,401,403,404,422,429]) test(`non-JSON HTTP ${status} is not a proven command admission refusal`, async () => {
 const {commandAdmissionRefused}=await postModule();
 assert.equal(commandAdmissionRefused({status,code:'NON_JSON_RESPONSE'}),false);
});

// web-perf-bisect r6 (中控 12/10): every command send asks the page's roTravelCover once (url, parsed body, commandId) before the first attempt; only a send
// it answered true (a travel it covered) is told of a refusal - an HTTP refusal or a thrown send - never of an accepted one. Run on the real module and on
// mutants of it (one per judgement), each of which must turn a case red.
const POST_SOURCE = (await import('node:fs')).readFileSync(new URL('../ops/ro-stack/dashboard/command-post.mjs', import.meta.url), 'utf8');
async function coverModule(source) {
  if (source === POST_SOURCE) return postModule();
  const {mkdtempSync, writeFileSync, copyFileSync} = await import('node:fs'), {tmpdir} = await import('node:os'), {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'g211-cover-post-'));
  const copied = ['command-tracking.js', 'http-read.mjs', 'state-write.mjs']; // files next to the mutant, not a load of a core script
  for (const f of copied) copyFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), join(dir, f));
  writeFileSync(join(dir, 'command-post.mjs'), source);
  return import((await import('node:url')).pathToFileURL(join(dir, 'command-post.mjs')).href);
}
async function coverCases(mod) {
  const {requestCommandResponseJson} = mod, log = [];
  const hook = answer => ({sent: (url, body, commandId) => { log.push(['sent', url, body.mapId, commandId]); return answer; }, refused: commandId => log.push(['refused', commandId])});
  const send = (fetchImpl, answer) => { log.length = 0; globalThis.roTravelCover = hook(answer);
    return requestCommandResponseJson(fetchImpl, '/api/world-map-teleport', {method: 'POST', body: JSON.stringify({commandId: id, mapId: 'g8l_hub'}), ...instantBackoff()}); };
  try {
    let n = 0;
    const ok = await send(async () => (++n < 3 ? Promise.reject(new TypeError('lost')) : httpReply(202, {command: {commandId: id}})), true);
    assert.equal(ok.response.status, 202);
    assert.deepEqual(log, [['sent', '/api/world-map-teleport', 'g8l_hub', id]], 'asked once before the first attempt (resends do not ask again); accepted: no refusal');
    await send(async () => httpReply(409, {code: 'TELEPORT_COOLDOWN', admission: 'refused'}), true);
    assert.deepEqual(log.map(e => e[0]), ['sent', 'refused'], 'HTTP refusal of a covering send: refused');
    assert.equal(log[1][1], id);
    await assert.rejects(send(async () => { throw new TypeError('offline'); }, true));
    assert.deepEqual(log.map(e => e[0]), ['sent', 'refused'], 'a thrown send that covered: refused');
    await send(async () => httpReply(409, {code: 'X', admission: 'refused'}), false);
    assert.deepEqual(log.map(e => e[0]), ['sent'], 'a send the page did not cover is never told of its refusal');
    await assert.rejects(send(async () => { throw new TypeError('offline'); }, 'yes'));
    assert.deepEqual(log.map(e => e[0]), ['sent'], 'only true covers');
    delete globalThis.roTravelCover;
    const bare = await requestCommandResponseJson(async () => httpReply(409, {code: 'X'}), '/api/x', {method: 'POST', body: JSON.stringify({commandId: id}), ...instantBackoff()});
    assert.equal(bare.response.status, 409, 'no page hook (tools, tests): sends as before');
  } finally { delete globalThis.roTravelCover; }
}
test('r6 travel cover: command-post asks roTravelCover once per send and reports only refusals of a send it covered', async () => coverCases(await postModule()));
const coverMutant = (from, to) => { assert.equal(POST_SOURCE.split(from).length, 2, `anchor ${from}`); return POST_SOURCE.replace(from, () => to); };
const COVER_POST_BAD = {
  anyAnswerCovers: coverMutant("globalThis.roTravelCover?.sent?.(url, body, commandId) === true ?", "globalThis.roTravelCover?.sent?.(url, body, commandId) ?"),
  thrownNotReported: coverMutant('catch (error) { cover?.refused?.(commandId); throw error; }', 'catch (error) { throw error; }'),
  refusalNotReported: coverMutant('  if (!received.response.ok) cover?.refused?.(commandId);\n', ''),
  acceptedReported: coverMutant('  if (!received.response.ok) cover?.refused?.(commandId);', '  cover?.refused?.(commandId);'),
  askedPerAttempt: coverMutant('    attempts += 1;\n', '    attempts += 1; globalThis.roTravelCover?.sent?.(url, body, commandId);\n'),
};
for (const [name, source] of Object.entries(COVER_POST_BAD))
  test(`r6 travel cover mutant ${name} must be red`, async () => { await assert.rejects(async () => coverCases(await coverModule(source)), assert.AssertionError, `${name} survived`); });
