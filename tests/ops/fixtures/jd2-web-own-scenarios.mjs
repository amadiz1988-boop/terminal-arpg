import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {createRequire} from 'node:module';
import {account, commandId, deferred, harness, NOW} from './jd2-web-own-db.mjs';
const require=createRequire(import.meta.url);
const read={id:42,action:'read',value:true,commandId:commandId()};
const check=f=>assert.deepEqual(f.boundaryErrors,[],'fixture rejects unknown SQL');
export const scenarioNames=['admission','atomic','publish','cap','accepted','watch-limit','owner','recipient','attachment','expiry-cas','row-lock','terminal-cas','split','timer','route'];

export async function runScenario(name) {
  if(name==='timer') {
    mock.timers.enable({apis:['setTimeout','setInterval']});
    const timeout=globalThis.setTimeout, interval=globalThis.setInterval;let calls=0;
    globalThis.setTimeout=(...args)=>{calls++;return timeout(...args);};
    globalThis.setInterval=(...args)=>{calls++;return interval(...args);};
    try {const f=harness();await f.run('mailMeta',read);await f.service.recover();check(f);assert.equal(calls,0,'execution must not create polling timers');}
    finally {globalThis.setTimeout=timeout;globalThis.setInterval=interval;mock.timers.reset();}return;
  }
  if(name==='route') {
    // The loader adapter exposes actual dashboard route and final send blocks,
    // excluding unrelated startup/runtime. No replacement for the tested code.
    const {auctionRoute,sendReply}=await import('../../../ops/ro-stack/dashboard.mjs');
    const f=harness(), body={kind:'market',id:42,enabled:true,commandId:commandId()}, events=[], gate=deferred();
    const url={pathname:'/api/auction/watch'}, request={method:'POST'}, response={};
    const reply=await f.gate.dispatch({method:'POST',path:url.pathname,body},()=>auctionRoute({url,request,auctionService:f.service,account,requestBody:async()=>body,
      json:(_response,status,data)=>({status,data}),response,HttpError:Error}));
    const kick=f.service.kick; f.service.kick=cid=>{events.push('kick');return gate.promise.then(()=>kick(cid));};
    const pending=sendReply({reply,response,account,url,auctionService:f.service,admissionVerdict:()=> 'accepted',json:(_response,status,data)=>{events.push('sent');return {status,data};}});
    try {
      assert.equal(events[0],'sent','HTTP response must precede executor work');
      assert.equal(reply.status,202,'writes must respond HTTP 202, never synchronous 200');
      assert.equal(reply.data.command.status,'QUEUED','HTTP response is a queued command');
    } finally { gate.resolve(); await pending; await f.service.idle(); }
    check(f); return;
  }
  if(name==='row-lock') {
    const f=harness(); f.seed(1); const entered=deferred(),release=deferred(),secondSelect=deferred();let calls=0,selects=0;
    f.setBeforeQuery(({sql})=>{if(sql.startsWith('SELECT command_status,') && ++selects===2) secondSelect.resolve();});
    const {createAuctionWebHandlers}=require('../../../ops/ro-stack/auction-web-store.mjs');
    const handlers={...createAuctionWebHandlers()}, apply=handlers.web_mail_read;
    handlers.web_mail_read=async(db,context)=>{if(++calls===1){entered.resolve();await release.promise;}return apply(db,context);};
    const {createWebOwnCommandExecutor}=require('../../../ops/ro-stack/web-own-command-executor.mjs');
    const options={pool:f.pool,push:f.push,handlers,clock:()=>NOW,log:()=>{}};
    const a=createWebOwnCommandExecutor(options), b=createWebOwnCommandExecutor(options);
    const first=a.kick(7);await entered.promise;const second=b.kick(7);await secondSelect.promise;release.resolve();await Promise.all([first,second]);
    check(f);assert.equal(calls,1,'row lock permits exactly one handler application across processes');
    assert.equal(f.frames.length,1,'overlapping executors publish one result');return;
  }
  if(name==='terminal-cas' || name==='expiry-cas') {
    const expiry=name==='expiry-cas',f=harness(); f.seed(1,expiry?{requestedAt:NOW-900_000}:{});
    f.setBeforeQuery(({sql,transaction})=>{if(sql.startsWith('UPDATE persistent_agent_command')) {
      transaction.commands.get(commandId()).status='CONFIRMED';
      if(expiry) f.state.commands.get(commandId()).status='CONFIRMED';
    }});
    await f.executor.kick(7);check(f);
    assert.equal(f.state.commands.get(commandId()).status,expiry?'CONFIRMED':'QUEUED',expiry?'expiry CAS must not overwrite a terminal row':'terminal CAS must fail closed');
    assert.equal(f.state.mails.get(42).isRead,false,'failed CAS must roll back business writes');assert.equal(f.frames.length,0,'failed CAS must not publish');return;
  }
  const f=harness(name==='watch-limit'?{count:10}:name==='owner'?{owner:false}:name==='recipient'?{recipient:9}:name==='attachment'?{protectedMail:true}:{},name==='cap'?{recoverMax:2}:{});
  if(name==='admission') {
    const result=await f.submit('mailMeta',read);
    assert.equal(result.status,'QUEUED','admission returns QUEUED');
    assert.equal(f.statements.length,1,'admission writes one intent only');
    assert.equal(f.events.length,0,'admission never starts execution');check(f);return;
  }
  if(name==='atomic' || name==='split') {
    f.seed(1);f.setBeforeQuery(({sql})=>{if(sql.startsWith('UPDATE persistent_agent_command'))throw Error('injected terminal write fault');});
    await f.executor.kick(7);check(f);
    assert.equal(f.state.mails.get(42).isRead,false,'business and terminal must roll back atomically');
    assert.equal(f.state.commands.get(commandId()).status,'QUEUED','failed terminal leaves intent QUEUED');
    assert.equal(f.frames.length,0,'rollback publishes no success');
    const statements=f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail') || s.sql.startsWith('UPDATE persistent_agent_command') || s.sql.includes('persistent_agent_command WHERE command_id='));
    assert.ok(statements.every(s=>s.inTransaction),'claim, business and terminal belong to one transaction');
    assert.equal(new Set(statements.map(s=>s.transactionId)).size,1,'claim and business cannot be split into separate transactions');return;
  }
  if(name==='publish') {
    f.seed(1);f.setBeforeCommit(()=>{assert.equal(f.frames.length,0,'publish must happen after commit');});await f.executor.kick(7);check(f);
    assert.equal(f.publishedDurable[0]?.status,'CONFIRMED','published result must already be durable');return;
  }
  if(name==='cap') {
    for(let n=1;n<=5;n++)f.seed(n);await f.service.recover();check(f);
    assert.equal([...f.state.commands.values()].filter(c=>c.status==='CONFIRMED').length,2,'recoverMax caps all execution');return;
  }
  if(name==='accepted') {
    await f.submit('mailMeta',read);assert.equal(f.state.commands.get(commandId()).status,'QUEUED','Web intent must never be ACCEPTED');
    await f.executor.kick(7);check(f);assert.ok(f.histories.flat().every(s=>['QUEUED','CONFIRMED','REJECTED'].includes(s)),'Web execution must never use ACCEPTED');return;
  }
  if(name==='watch-limit') {
    await f.run('watch',{kind:'market',id:42,enabled:true,commandId:commandId()});check(f);
    assert.equal(f.state.commands.get(commandId()).reasonCode,'WATCH_LIMIT','eleventh watch must be rejected');
    assert.equal(f.state.watches.size,20,'watch limit preserves both kinds');return;
  }
  if(['owner','recipient','attachment'].includes(name)) {
    await f.run('mailMeta',name==='attachment'?{id:42,action:'delete',commandId:commandId()}:read);check(f);
    assert.equal(f.state.commands.get(commandId()).status,'REJECTED',`${name} guard must reject`);
    assert.ok(f.state.mails.has(42),`${name} guard preserves mail`);assert.equal(f.state.mails.get(42).isRead,false,`${name} guard preserves flags`);return;
  }
  throw Error(`unknown scenario ${name}`);
}
