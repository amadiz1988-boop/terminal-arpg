// Offline Native -> adapter -> receipt -> client/page contract. No real DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import { projectGachaNative, readGachaNativeModel, GACHA_MACHINES, gachaWeekStart } from '../ops/ro-stack/gacha-read-model.mjs';
import { handleGachaRequest, parseGachaReceipt, admitGachaIntent } from '../ops/ro-stack/gacha-transaction.mjs';
import { createGachaClient, gachaDrawReadback, gachaRowsReached, validGachaDrawReceipt } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { createLiveStatusView, LIVE_STATUS_MAX_AGE_MS } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { readGachaEntry } from '../ops/ro-stack/gacha-media.mjs';
import { commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT } from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { waitPastDeadline } from '../ops/ro-stack/dashboard/command-wait.mjs';
import { readJson } from '../ops/ro-stack/dashboard/http-read.mjs';
import { commandAdmissionRefused } from '../ops/ro-stack/dashboard/command-post.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';

const account = { accountId: 2000001, characterId: 150001 };
const id = '12345678-1234-4234-8234-123456789abc', now = 1792022400;
const copy = v => structuredClone(v);
function item(itemId, amount, inventoryIndex, generation = 9, uniqueId = '0') {
  return { itemId, amount, inventoryIndex, inventoryGeneration: generation, itemIdentity: {
    internalId: inventoryIndex + 1, itemId, equip: 0, identify: 1, refine: 0, attribute: 0,
    expireTime: 0, favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId,
    cards: [0,0,0,0], options: Array.from({length:5}, () => ({id:0,value:0,param:0})),
  } };
}
const before = () => [item(60000,1000,0),item(6635,2,1)];
const request = count => ({machineId:'refine',drawCount:count,poolVersion:'g8l125-pools-v6',inventoryGeneration:9});
function receipt(count = 1) {
  const prices = count === 1 ? [5] : [5,5,5,5,5,10,10,10,10,10], cost = prices.reduce((a,b) => a+b);
  return {schema:'g8l125-gacha-receipt/1',commandId:id,requestId:id,operation:'GACHA_DRAW',
    accountId:account.accountId,charId:account.characterId,resultingRevision:7,status:'CONFIRMED',outcome:'CONFIRMED',reason:'OK',mutated:true,
    currencyItemId:60000,currencySpent:cost,currencyDelta:-cost,currencyBefore:1000,currencyAfter:1000-cost,
    inventoryGenerationBefore:9,inventoryGenerationAfter:10,weekStartUtc:gachaWeekStart(now),weeklyCountBefore:65,weeklyCountAfter:65+count,
    prices,rewards:Array.from({length:count}, () => ({itemId:6635,amount:3,tier:'X'})),request:request(count)};
}
function input(native = null) {
  const machines = Object.fromEntries(GACHA_MACHINES.map(key => [key, {
    prices:{weeklyCount:65,nextDraw:key === 'refine' ? 5 : null,tenDraw:key === 'refine' ? 75 : null,tenDrawPrices:key === 'refine' ? [5,5,5,5,5,10,10,10,10,10] : []},
    admission:{canDraw:key === 'refine',canDrawTen:key === 'refine',reasonCode:key === 'refine' ? null : 'GACHA_COSTUME_LOCKED',tenReasonCode:key === 'refine' ? null : 'GACHA_COSTUME_LOCKED'},
  }]));
  return {accountId:account.accountId,charId:account.characterId,
    state:{accountId:account.accountId,charId:account.characterId,agentEnabled:true,controlOwner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',revision:7},
    live:{fresh:true,accountId:account.accountId,charId:account.characterId,map:'g8l_hub',revision:7},
    model:{character:{revision:7,inventoryGeneration:9},inventory:before()},
    row:{revision:7,generation:9,ageMs:0,nowUnix:now,snapshot:native || {
      schema:'g8l125-gacha-read-model/1',accountId:account.accountId,charId:account.characterId,revision:7,inventoryGeneration:9,
      observedAtUnix:now,maxAgeMs:15000,weekStartUtc:gachaWeekStart(now),weekEndUtc:gachaWeekStart(now)+604800,
      poolVersion:'g8l125-pools-v6',wallet:{itemId:60000,balance:1000,source:'inventory'},machines,
      admission:{service_gacha_draw:true,service_gacha_redeem:true},
    }}};
}
function finalSnapshot(r) {
  return {consistent:true,accountId:r.accountId,charId:r.charId,revision:r.resultingRevision,inventoryGeneration:r.inventoryGenerationAfter,
    inventory:[item(60000,r.currencyAfter,0,10),item(6635,2+r.rewards.reduce((n,v) => n+v.amount,0),1,10)]};
}
const command = r => ({commandId:r.commandId,charId:r.charId,action:'service_gacha_draw',expectedRevision:7,resultingRevision:7,
  status:r.status,reasonCode:r.status === 'CONFIRMED' ? null : r.reason,confirmedAt:'2026-10-15T00:00:00Z',receipt:r});
const storage = () => { const values = new Map(); return {getItem:k => values.get(k),setItem:(k,v) => values.set(k,v),removeItem:k => values.delete(k)}; };
const entry = () => ({available:true,accountId:account.accountId,charId:account.characterId,native:projectGachaNative(input())});

test('adapter maps Native prices/weekly count and preserves separate single/ten admission', () => {
  const data = input(); data.row.snapshot.machines.refine.admission.canDrawTen = false;
  const out = projectGachaNative(data);
  assert.equal(out.available,true); assert.equal(out.weeklyCount,65);
  assert.deepEqual(out.machines.refine.prices,{'1':5,'10':75});
  assert.deepEqual(out.machines.refine.admission,{'1':true,'10':false});
  assert.ok(GACHA_MACHINES.slice(1).every(k => out.machines[k].available === false));
});
test('adapter fails closed on identity/revision/generation/freshness/week/schema mismatches', () => {
  const changes = [d => d.state.accountId++,d => d.live.charId++,d => d.live.fresh=false,d => d.live.revision++,
    d => d.state.ownershipState='QUARANTINED',d => d.model.character.inventoryGeneration++,d => d.row.generation++,
    d => d.row.ageMs=-1,d => d.row.ageMs=15001,d => d.row.nowUnix+=16,d => d.row.snapshot.observedAtUnix++,
    d => d.row.snapshot.weekStartUtc-=604800,d => d.row.snapshot.poolVersion='wrong',d => d.row.snapshot.poolVersion='g8l125-pools-v4',d => d.row.snapshot.poolVersion='g8l125-pools-v5',d => d.row.snapshot.schema='wrong',
    d => delete d.row.snapshot.admission,d => d.row.snapshot.wallet.balance++,d => d.row.snapshot.admission.service_gacha_draw=false,
    d => d.model.inventory[0].inventoryGeneration++,d => d.model.inventory[0].itemIdentity=null];
  for (const change of changes) { const d=input(); change(d); assert.equal(projectGachaNative(d).available,false,change.toString()); }
  const boundary=input(); boundary.row.ageMs=15000; boundary.row.nowUnix+=15;
  assert.equal(projectGachaNative(boundary).available,true);
});
test('SQL reader scopes both identity fields and returns unavailable for missing schema/row/invalid JSON', async () => {
  const d=input(), calls=[];
  const deps={sql:async q => {calls.push(q);return [7,9,0,now,Buffer.from(JSON.stringify(d.row.snapshot)).toString('hex')].join('\t');},
    readState:async () => d.state,readLive:async () => d.live,readModel:async (cid,identity) => {assert.equal(cid,account.characterId);assert.equal(identity,true);return d.model;},
    decodeHex:hex => Buffer.from(hex,'hex').toString()};
  assert.equal((await readGachaNativeModel(account,deps)).available,true);
  assert.match(calls[0],/WHERE account_id=2000001 AND char_id=150001/); assert.match(calls[0],/CURRENT_TIMESTAMP/);
  assert.equal(await readGachaNativeModel({...account,accountId:'1 OR 1'},deps),null); assert.equal(calls.length,1);
  for (const sql of [async () => '',async () => {throw Error('missing table');},async () => '7\t9\t0\t1\tzz'])
    assert.equal(await readGachaNativeModel(account,{...deps,sql}),null);
});
test('actual GET route uses injected Native adapter, shares no-store and requires authentication', async () => {
  const prev=process.env.GACHA_TRANSACTIONS_ENABLED;process.env.GACHA_TRANSACTIONS_ENABLED='true';
  try {
    let output,reads=0;
    const deps={HttpError:class extends Error {},json:(res,status,value,headers) => {output={status,value,headers};},
      readLive:async () => input().live,readNative:async () => {reads++;return projectGachaNative(input());}};
    const url=new URL('http://fixture/api/gacha');
    await handleGachaRequest({method:'GET'},null,account,url,deps);
    assert.equal(output.value.available,true);assert.equal(reads,1);assert.equal(output.headers['cache-control'],'private, no-store');
    await assert.rejects(handleGachaRequest({method:'GET'},null,null,url,deps));assert.equal(reads,1);
    const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
    assert.equal(source.match(/readNative: a => readGachaNativeModel\(a, gachaNativeReaders\(a\)\)/g).length,2); // PK-N5 1c: the snapshot or, else, jobChangeReaders
  } finally {if(prev===undefined)delete process.env.GACHA_TRANSACTIONS_ENABLED;else process.env.GACHA_TRANSACTIONS_ENABLED=prev;}
});
test('actual Dashboard live reader preserves Native row identity for GET and queue admission', async () => {
  const d=input(),liveRow={accountId:account.accountId,charId:account.characterId,resident:true,ageMs:0,map:'g8l_hub',revision:7};
  const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('const jobChangeReaders ='),source.indexOf('const gachaLive ='));
  const readers=runInNewContext(`(() => {${code};return jobChangeReaders;})()`,{
    sql:async () => [7,9,0,now,Buffer.from(JSON.stringify(d.row.snapshot)).toString('hex')].join('\t'),
    readAgentStateRow:async () => d.state,readPersistentAgentLiveStatusRow:async cid => {assert.equal(cid,account.characterId);return liveRow;},
    readServerAgentReadModel:async () => d.model,decodeHexText:hex => Buffer.from(hex,'hex').toString(),
    createLiveStatusView,LIVE_STATUS_MAX_AGE_MS,
  });
  const readNative=viewer => readGachaNativeModel(viewer,readers),readEntry=viewer => readGachaEntry(viewer,readers.readLive,{readNative});
  const intent={action:'service_gacha_draw',expectedRevision:7,payload:request(1)};
  const prev=process.env.GACHA_TRANSACTIONS_ENABLED;process.env.GACHA_TRANSACTIONS_ENABLED='true';
  try {
    let output;
    const deps={HttpError:class extends Error {},json:(res,status,value) => {output=value;},readLive:readers.readLive,readNative};
    await handleGachaRequest({method:'GET'},null,account,new URL('http://fixture/api/gacha'),deps);
    assert.equal(output.available,true);assert.equal(output.native.charId,account.characterId);
    await admitGachaIntent(account,intent,{readEntry});
    for (const field of ['charId','accountId']) {
      liveRow[field]++;
      assert.equal((await readEntry(account)).available,false);
      await assert.rejects(admitGachaIntent(account,intent,{readEntry}));
      liveRow[field]--;
    }
  } finally {if(prev===undefined)delete process.env.GACHA_TRANSACTIONS_ENABLED;else process.env.GACHA_TRANSACTIONS_ENABLED=prev;}
});

test('queue admission requires the requested machine and draw count, while allowing the other count', async () => {
  const d=input();d.row.snapshot.machines.refine.admission.canDrawTen=false;
  d.row.snapshot.machines.refine.admission.tenReasonCode='GACHA_CAPACITY_REJECTED';
  const e={...entry(),native:projectGachaNative(d)};
  const deps={readEntry:async () => ({...e,onHub:true})};
  const intent={action:'service_gacha_draw',expectedRevision:7,payload:request(1)};
  await admitGachaIntent(account,intent,deps);
  await assert.rejects(admitGachaIntent(account,{...intent,payload:request(10)},deps),/GACHA_CAPACITY_REJECTED/);
  await assert.rejects(admitGachaIntent(account,{...intent,payload:{...request(1),machineId:'head_top_a'}},deps),/GACHA_COSTUME_LOCKED/);
  await assert.rejects(admitGachaIntent(account,{...intent,expectedRevision:8},deps),/stale_revision/);
  await assert.rejects(admitGachaIntent(account,{...intent,payload:{...request(1),inventoryGeneration:10}},deps),/GACHA_INVENTORY_STALE/);
});
test('single and ten receipts validate all arithmetic and exact inventory readback, including merged rewards', () => {
  for (const n of [1,10]) {
    const r=receipt(n);assert.ok(validGachaDrawReceipt(r));assert.ok(parseGachaReceipt(r,{account,command:command(r)}));
    assert.ok(gachaDrawReadback(r,before(),finalSnapshot(r)));
    for (const change of [r => r.currencyAfter++,r => r.prices[0]++,r => r.weeklyCountAfter++,r => r.inventoryGenerationAfter++,
      r => r.requestId='wrong',r => r.rewards[0].amount=0,r => r.request.poolVersion='wrong']) {
      const bad=copy(r);change(bad);assert.equal(parseGachaReceipt(bad),null,change.toString());
    }
    for (const change of [s => s.revision++,s => s.charId++,s => s.inventoryGeneration++,s => s.inventory[0].amount++,
      s => s.inventory[1].amount++,s => s.inventory[1].itemIdentity.uniqueId='2',s => s.inventory.push(item(4001,1,3,10))]) {
      const s=finalSnapshot(r);change(s);assert.equal(gachaDrawReadback(r,before(),s),false,change.toString());
    }
    const newSlot=finalSnapshot(r);newSlot.inventory[1]=item(6635,2,1,10);newSlot.inventory.push(item(6635,n*3,2,10,'10'));
    assert.ok(gachaDrawReadback(r,before(),newSlot));
  }
});
test('ACCEPTED draw intent stays pending across reload, forbids resend, and later settles the original CONFIRMED', async () => {
  const r=receipt(10), store=storage(), e=entry();
  const client=createGachaClient({storage:store,newId:() => id,request:async () => {throw Error('timeout');}});
  await assert.rejects(client.submit('draw',e,r.request));
  const intent={...copy(r),status:'ACCEPTED',outcome:'UNCERTAIN',mutated:null,reason:'GACHA_EXECUTING',drawCommit:r};
  // G8L-211 W2-B rule A1 (指令結果推送合約 v0.4 §1.1): the intent receipt says outcome UNCERTAIN while the row is still the
  // PROGRESS reason GACHA_EXECUTING, which is not an unknown result; only the DB reason (e.g. after a quarantine) is.
  assert.equal(client.isUncertain({...command(intent),resultingRevision:null}),false);
  const c={...command(intent),reasonCode:'AGENT_QUARANTINED_RESULT_UNKNOWN',resultingRevision:null};
  assert.ok(parseGachaReceipt(intent,{account,command:{...c,reasonCode:intent.reason}}));assert.ok(client.isUncertain(c));assert.equal(client.settle(c,account.accountId,finalSnapshot(r)),false);
  const reload=createGachaClient({storage:store});assert.ok(reload.pending.uncertain);
  await assert.rejects(reload.submit('draw',e,r.request),/GACHA_RESULT_UNKNOWN/);
  assert.equal(reload.settle({...command(r),receipt:{...r,accountId:2}},account.accountId,finalSnapshot(r)),false);
  assert.equal(reload.settle({...command(r),reasonCode:'wrong'},account.accountId,finalSnapshot(r)),false);
  assert.equal(reload.settle(command(r),account.accountId,finalSnapshot(r)),true);assert.equal(reload.pending,null);
});
test('late draw closes from validated original Native receipt only, without an obsolete inventory snapshot', async () => {
  const r=receipt(10),store=storage(),e=entry();
  const client=createGachaClient({storage:store,newId:() => id,request:async () => ({ok:true,json:async () => ({command:command(r)})})});
  await client.submit('draw',e,r.request);client.expirePending();const projection=JSON.stringify(e.native);
  for (const change of [x => x.currencyAfter++,x => x.prices[0]++,x => x.weeklyCountAfter++,x => x.inventoryGenerationAfter++,
    x => x.requestId='wrong',x => x.rewards[0].amount=0,x => x.request.poolVersion='wrong',x => x.accountId++]) {
    const bad=copy(r);change(bad);assert.equal(client.settle({...command(r),receipt:bad},account.accountId,null,{terminalOnly:true}),false,change.toString());
  }
  assert.equal(client.settle(command(r),account.accountId,null),false,'early settlement still requires exact readback');
  assert.equal(client.settle(command(r),account.accountId,null,{terminalOnly:true}),true);assert.equal(client.pending,null);
  assert.equal(JSON.stringify(e.native),projection,'late settlement does not fabricate projection values');
});

test('persisted draw uncertainty accepts valid terminal refusal and preserves exact timeout cancellation validation', async () => {
  const r=receipt(),store=storage(),e=entry();
  const client=createGachaClient({storage:store,newId:() => id,request:async () => {throw Error('timeout');}});
  await assert.rejects(client.submit('draw',e,r.request));
  assert.ok(client.isUncertain({...command(r),status:'ACCEPTED',reasonCode:'GACHA_RESULT_UNKNOWN',receipt:{...r,status:'ACCEPTED',outcome:'UNCERTAIN'}}));
  const cancel={schema:r.schema,commandId:id,requestId:id,operation:'GACHA_DRAW',accountId:r.accountId,charId:r.charId,
    resultingRevision:7,status:'REJECTED',outcome:'REJECTED',reason:'GACHA_CHAR_TIMEOUT',mutated:false,
    currencyItemId:60000,currencyDelta:0,currencyBefore:null,currencyAfter:null,inventoryGenerationAfter:null,
    weeklyCountBefore:null,weeklyCountAfter:null,prices:[],rewards:[],request:r.request};
  const pendingJSON=store.getItem('ghost-island.gacha.pending.v1');
  const otherRefusal=copy(cancel);otherRefusal.reason='GACHA_DISABLED';
  const rejectedClient=createGachaClient({storage:store});
  assert.equal(rejectedClient.settle(command(otherRefusal),account.accountId),true,'UNCERTAIN is below a valid REJECTED');
  assert.equal(rejectedClient.pending,null);
  // Restore the identical original intent for the independent timeout receipt checks; no resend.
  store.setItem('ghost-island.gacha.pending.v1',pendingJSON);
  const reload=createGachaClient({storage:store});
  for (const change of [x => x.currencyAfter=1000,x => x.rewards=[{itemId:6635,amount:3,tier:'X'}],
    x => x.inventoryGenerationAfter=10,x => x.requestId='wrong']) {
    const bad=copy(cancel);change(bad);assert.equal(reload.settle(command(bad),account.accountId),false,change.toString());
  }
  assert.ok(parseGachaReceipt(cancel,{account,command:command(cancel)}));
  assert.equal(reload.settle(command(cancel),account.accountId),true);assert.equal(reload.pending,null);
});
test('real page settles a draw only after refresh, updates wallet, reveals Native rewards and clears duplicate query', async () => {
  const r=receipt(10), e=entry(), store=storage();let refreshes=0,walletUpdates=0,reveals=[];
  const client=createGachaClient({storage:store,newId:() => id,request:async () => ({ok:true,json:async () => ({command:command(r)})})});
  await client.submit('draw',e,r.request);
  const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('async function settleLive('),source.indexOf('function renderPages()'));
  const scope=source.slice(source.indexOf('let liveScope'),source.indexOf('async function refreshEntry('));
  const page=runInNewContext(`(() => {let busy=false,revealOpen=false,transactionMessage='';${scope}${code};return {liveTransaction,queryPending,message:() => transactionMessage,busy:() => busy};})()`,{
    client,liveEntry:e,redeemSnapshot:null,pushedEntry:async () => {},refreshEntry:async () => {refreshes++;e.native={...finalSnapshot(r),wallet:{balance:r.currencyAfter}};return true;},
    page:'gacha',AbortController,addEventListener(){},commandAdmissionRefused,commandOutcome,isTerminalOutcome,COMMAND_OUTCOME_TEXT,waitPastDeadline,commandResults:(() => {const bus=globalThis.StateDelta.createCommandBus();return () => bus;})(),
    canRetryPending:()=>true,canTransact:()=>true,StateDelta:globalThis.StateDelta,
    wallet:() => walletUpdates++,renderPages(){},pools:{machines:{refine:{label:'精鍊',prizes:[{id:6635,n:'鐵匠的祝福'}]}}},
    GachaReveal:class {constructor(value){reveals.push(value);}},Object,setTimeout,
  });
  await page.liveTransaction('draw',r.request);assert.equal(refreshes,1);assert.equal(walletUpdates,1);assert.equal(e.native.wallet.balance,925);
  assert.equal(reveals.length,1);assert.equal(reveals[0].results.length,10);assert.equal(reveals[0].results[0].qty,3);
  assert.equal(client.pending,null);assert.match(page.message(),/抽卡完成/);assert.equal(page.busy(),true);
  reveals[0].onClose();assert.equal(page.busy(),false);await page.queryPending();assert.equal(reveals.length,1);
});
// G8L-211 load-opt 5: the draw result no longer waits for a second entry read when the pushed snapshot already reached the command's revision.
async function drawWithHeldSnapshot(heldRevision) {
  const r=receipt(10), e=entry(), store=storage();let refreshes=0,reveals=[];
  const client=createGachaClient({storage:store,newId:() => id,request:async () => ({ok:true,json:async () => ({command:command(r)})})});
  await client.submit('draw',e,r.request);
  e.native={...finalSnapshot(r),wallet:{balance:r.currencyAfter},revision:heldRevision}; // what the Native push put in hand after the submit
  const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('async function settleLive('),source.indexOf('function renderPages()'));
  const scope=source.slice(source.indexOf('let liveScope'),source.indexOf('async function refreshEntry('));
  const page=runInNewContext(`(() => {let busy=false,revealOpen=false,transactionMessage='';${scope}${code};return {liveTransaction};})()`,{
    client,liveEntry:e,redeemSnapshot:null,pushedEntry:async () => {},refreshEntry:async () => {refreshes++;e.native={...finalSnapshot(r),wallet:{balance:r.currencyAfter}};return true;},
    page:'gacha',AbortController,addEventListener(){},commandAdmissionRefused,commandOutcome,isTerminalOutcome,COMMAND_OUTCOME_TEXT,waitPastDeadline,commandResults:(() => {const bus=globalThis.StateDelta.createCommandBus();return () => bus;})(),
    canRetryPending:()=>true,canTransact:()=>true,StateDelta:globalThis.StateDelta,
    wallet:() => {},renderPages(){},pools:{machines:{refine:{label:'x',prizes:[{id:6635,n:'y'}]}}},
    GachaReveal:class {constructor(value){reveals.push(value);}},Object,setTimeout,
  });
  await page.liveTransaction('draw',r.request);
  return {refreshes,reveals:reveals.length,pending:client.pending};
}
test('draw result reveals without a second read when the pushed snapshot is at the command revision; older snapshot still reads once', async () => {
  const fresh=await drawWithHeldSnapshot(7);assert.deepEqual([fresh.refreshes,fresh.reveals,fresh.pending],[0,1,null]);
  const older=await drawWithHeldSnapshot(6);assert.deepEqual([older.refreshes,older.reveals,older.pending],[1,1,null]);
});
test('gacha result pause after the landing rays is the short constant, not 900 ms', () => {
  const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js',import.meta.url),'utf8');
  const pause=Number(/RESULT_PAUSE_MS = ([0-9]+)/.exec(source)?.[1]);assert.ok(pause>0&&pause<=300,'pause '+pause);
  assert.ok(source.includes('setTimeout(() => this.show(0), RESULT_PAUSE_MS)'));
});
test('actual draw refresh uses gacha inventory without waiting for Kafra; exchange still refreshes storage', async () => {
  const source=fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('let liveScope'),source.indexOf('async function settleLive('));
  for (const page of ['gacha','exchange']) {
    const calls=[],pushes=[];
    const ctx=runInNewContext(`(() => {let liveEntry,redeemSnapshot,servicePush=null,pools;${code};return {refreshEntry,state:() => ({liveEntry,redeemSnapshot})};})()`,{
      page,gachaRowsReached,pushWait:{wake(){}},AbortController,addEventListener(){},client:{pending:{operation:'draw'}},$:() => ({}),connectServicePush:options => {pushes.push(options);return {close(){}};},gachaHub:{adopt(){},readFailed(){}}, readJson,
      renderPages(){},
      fetch:async url => {calls.push(url);return {ok:true,json:async () => url === '/api/kafra' ? {consistent:true,accountId:8,charId:7} : {onHub:true,accountId:8,charId:7}};},
    });
    await ctx.refreshEntry();assert.deepEqual(calls,page === 'gacha' ? ['/api/gacha'] : ['/api/gacha','/api/kafra']);
    // G8L-211: the page joins the service push once, for the entry's character; a later refresh does not reconnect.
    await ctx.refreshEntry();assert.equal(pushes.length,1);assert.equal(pushes[0].characterId,7);
    // A pushed GACHA snapshot for this character replaces the entry; another service or character is ignored.
    pushes[0].onService({serviceKind:'KAFRA',snapshot:{charId:7,marker:'other-service'}});
    pushes[0].onService({serviceKind:'GACHA',snapshot:{charId:8,marker:'other-character'}});
    assert.equal(ctx.state().liveEntry.charId,7);assert.equal(ctx.state().liveEntry.marker,undefined);
    pushes[0].onService({serviceKind:'GACHA',snapshot:{accountId:8,charId:7,marker:'pushed'},readback:{consistent:true,accountId:8,charId:7}});
    assert.equal(ctx.state().liveEntry.marker,'pushed');assert.deepEqual(ctx.state().redeemSnapshot,{consistent:true,accountId:8,charId:7});
  }
});
test('production C++ read_model and draw_receipt output passes the Web adapter unchanged', {skip:!process.env.GACHA_NATIVE_FIXTURE}, () => {
  const f=JSON.parse(fs.readFileSync(process.env.GACHA_NATIVE_FIXTURE,'utf8'));
  const d=input(f.model);d.row.nowUnix=f.model.observedAtUnix;
  assert.equal(projectGachaNative(d).available,true);
  assert.deepEqual(projectGachaNative(d).machines.refine.prices,{'1':5,'10':75});
  for (const r of f.receipts) {assert.ok(parseGachaReceipt(r));assert.ok(gachaDrawReadback(r,before(),finalSnapshot(r)));}
});

test('G8L-289: a registered costume is in the wardrobe, not in the bag; the receipt says so once and never with tokens', () => {
  // Native: the first of ten equal E costumes is registered, nine are tokens (test-gacha-reconciliation WARDROBE_FIRST_ONE_IS_REGISTERED_AFTER_THE_COMMIT).
  const make = () => { const r = receipt(10); r.request.machineId = 'head_top_a'; r.weeklyCountAfter = r.weeklyCountBefore; r.prices = Array(10).fill(5); r.currencySpent = 50;
    r.rewards = r.rewards.map((_, i) => ({ itemId: 19500, amount: 1, tier: 'E', ...(i ? { currency: 1 } : { registered: true }) })); r.currencyConverted = 9; r.currencyDelta = -41; r.currencyAfter = 959; return r; };
  const r = make(), snapshot = { consistent: true, accountId: r.accountId, charId: r.charId, revision: r.resultingRevision, inventoryGeneration: 10,
    inventory: [item(60000, 959, 0, 10), item(6635, 2, 1, 10)] };
  assert.ok(validGachaDrawReceipt(r)); assert.ok(parseGachaReceipt(r)); assert.ok(gachaDrawReadback(r, before(), snapshot));
  assert.equal(gachaDrawReadback(r, before(), { ...snapshot, inventory: [...snapshot.inventory, item(19500, 1, 2, 10, '77')] }), false, 'no item as well');
  for (const [name, change] of Object.entries({ tier: r => { r.rewards[0].tier = 'A'; }, both: r => { r.rewards[1].registered = true; }, no: r => { r.rewards[0].registered = false; }, two: r => { r.rewards[0].amount = 2; },
    twice: r => { delete r.rewards[1].currency; r.rewards[1].registered = true; r.currencyConverted = 8; r.currencyDelta = -42; r.currencyAfter = 958; } })) {
    const bad = make(); change(bad); assert.equal(validGachaDrawReceipt(bad), false, name); assert.equal(parseGachaReceipt(bad), null, name);
  }
});
test('G8L-289: a duplicate costume comes as tokens; the receipt adds up and the bag shows no second item', () => {
  // Native's receipt of ten equal E costumes: the first is an item, nine are tokens (test-gacha-reconciliation SAME_TEN_DRAW_KEEPS_THE_FIRST_ONLY).
  const make = () => { const r = receipt(10); r.request.machineId = 'head_top_a'; r.weeklyCountAfter = r.weeklyCountBefore; r.prices = Array(10).fill(5); r.currencySpent = 50;
    r.rewards = r.rewards.map((_, i) => ({ itemId: 19500, amount: 1, tier: 'E', ...(i ? { currency: 1 } : {}) })); r.currencyConverted = 9; r.currencyDelta = -41; r.currencyAfter = 959; return r; };
  const r = make(), snapshot = { consistent: true, accountId: r.accountId, charId: r.charId, revision: r.resultingRevision, inventoryGeneration: 10,
    inventory: [item(60000, 959, 0, 10), item(6635, 2, 1, 10), item(19500, 1, 2, 10, '77')] };
  assert.ok(validGachaDrawReceipt(r)); assert.ok(parseGachaReceipt(r)); assert.ok(gachaDrawReadback(r, before(), snapshot));
  assert.equal(gachaDrawReadback(r, before(), { ...snapshot, inventory: [...snapshot.inventory, item(19500, 1, 3, 10, '78')] }), false);
  for (const [name, change] of Object.entries({ sum: r => { r.currencyConverted = 8; }, noSum: r => { delete r.currencyConverted; }, noMarks: r => { for (const v of r.rewards) delete v.currency; },
    tier: r => { r.rewards[1].tier = 'A'; }, zero: r => { r.rewards[1].currency = 0; }, delta: r => { r.currencyDelta = -50; }, after: r => { r.currencyAfter = 950; },
    poor: r => { r.currencyBefore = 45; r.currencyAfter = 4; }, free: r => { r.rewards[1].currency = 42; r.currencyConverted = 50; r.currencyDelta = 0; r.currencyAfter = 1000; } })) {
    const bad = make(); change(bad); assert.equal(validGachaDrawReceipt(bad), false, name); assert.equal(parseGachaReceipt(bad), null, name);
  }
});
