import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {createRequire} from 'node:module';
import {account, commandId, deferred, harness, NOW} from './jd2-web-own-db.mjs';
const require=createRequire(import.meta.url);
const read={id:42,action:'read',value:true,commandId:commandId()};
const check=f=>assert.deepEqual(f.boundaryErrors,[],'fixture rejects unknown SQL');
export const scenarioNames=['admission','atomic','publish','cap','accepted','watch-limit','owner','recipient','attachment','expiry-cas','row-lock','terminal-cas','split','timer','route','c8-recovery','failed-handler','startup','retention'];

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
    const submit=f.service.submit; let work=Promise.resolve(), scans=0;
    f.service.submit=(cid,id)=>{events.push('kick');work=gate.promise.then(()=>submit(cid,id));return work;};
    f.service.kick=()=>{events.push('scan-kick');return Promise.resolve();};
    f.setBeforeQuery(({sql})=>{if(sql.includes("WHERE char_id=? AND command_status='QUEUED'"))scans++;});
    const reply=await f.gate.dispatch({method:'POST',path:url.pathname,body},()=>auctionRoute({url,request,auctionService:f.service,account,requestBody:async()=>body,
      json:(_response,status,data)=>({status,data}),response,HttpError:Error}));
    const pending=sendReply({reply,response,account,url,auctionService:f.service,admissionVerdict:()=> 'accepted',json:(_response,status,data)=>{events.push('sent');return {status,data};}});
    try {
      assert.equal(reply.status,202,'writes must respond HTTP 202, never synchronous 200');
      assert.deepEqual(events,['sent','kick'],'HTTP response must precede executor work');
      assert.equal(reply.data.command.status,'QUEUED','HTTP response is a queued command');
    } finally { gate.resolve(); await pending; await work; await f.service.idle(); }
    assert.equal(f.state.commands.get(commandId()).status,'CONFIRMED','post-response kick must complete durable work');
    assert.equal(f.frames.length,1,'post-response kick must publish a terminal');
    assert.equal(scans,0,'the inserted row is handed over without a QUEUED scan');
    check(f); return;
  }
  if(name==='c8-recovery') {
    const {readCommandView}=await import('../../../ops/ro-stack/dashboard.mjs');
    const f=harness(); await f.submit('mailMeta',read);
    f.setBeforeQuery(({sql})=>{if(sql.startsWith('SELECT name,guild_id')) throw Object.assign(Error('database disconnected'),{code:'ECONNRESET'});});
    await f.service.submit(7,commandId());
    assert.equal(f.state.commands.get(commandId()).status,'QUEUED','transient failure stays pending');
    assert.equal(f.frames.length,0,'transient failure is not a false rejection');
    f.setBeforeQuery(null);
    let kicks=0; const service={kick(){kicks++;},submit(){kicks++;}};
    const ctx={commandResultPush:f.push,auctionService:service,HttpError:Error,ownershipCommandReadback:async(_a,_c,command)=>command};
    const view=await readCommandView(ctx,account,7,commandId());
    assert.equal(view.status,'QUEUED','C8 returns its single persisted view without waiting');
    await f.service.idle();
    assert.equal(kicks,0,'C8 GET must not kick Web work (look, do not write)');
    assert.equal(f.state.commands.get(commandId()).status,'QUEUED','C8 GET leaves the row for the executor');
    // G8L-211 PK-W4 W-S-13: the character's next command scans once and drains the stranded row first (command_seq order).
    await f.run('mailMeta',{...read,commandId:commandId(2)});
    assert.equal(f.state.commands.get(commandId()).status,'CONFIRMED','a failed drain must be healed by the next command');
    assert.deepEqual(f.frames.map(frame=>frame.command.commandId),[commandId(),commandId(2)],'healed rows publish once, in order');
    for(const [action,status] of [['web_mail_read','CONFIRMED'],['start_farm','QUEUED'],['web_not_registered','QUEUED']]) {
      await readCommandView({...ctx,auctionService:service,commandResultPush:{readView:async()=>({action,status})}},account,7,commandId());
    }
    assert.equal(kicks,0,'C8 kick is limited to registered pending Web actions');check(f);return;
  }
  if(name==='failed-handler') {
    const f=harness();f.seed(1,{payload:{accountId:8,id:42,action:'read',value:true}});f.seed(2,{action:'web_mail_star',payload:{accountId:8,id:42,action:'star',value:true}});
    f.setBeforeQuery(({sql})=>{if(sql.startsWith('UPDATE g8l_mail SET is_read'))throw Object.assign(Error('handler defect'),{status:500});});
    await f.service.kick(7);check(f);
    assert.equal(f.state.commands.get(commandId()).status,'REJECTED','nonretry handler error must settle REJECTED');
    assert.equal(f.state.commands.get(commandId()).reasonCode,'WEB_COMMAND_FAILED','failed handler has a registered plain-language reason');
    assert.equal(f.state.commands.get(commandId(2)).status,'CONFIRMED','bad row must not block the next command');
    assert.deepEqual(f.frames.map(frame=>frame.command.status),['REJECTED','CONFIRMED'],'failure and next success both push');return;
  }
  if(name==='startup') {
    const {startDashboard}=await import('../../../ops/ro-stack/dashboard.mjs');
    const gate=deferred(),events=[];
    const ctx={port:0,host:'fixture',console:{log(){},warn(){}},dashboardServer:{listen(_port,_host,ready){events.push('listen');ready();}},
      auctionService:{async recover(){events.push('recover');await gate.promise;}}};
    const starting=startDashboard(ctx);
    try {assert.deepEqual(events,['listen','recover'],'recovery must begin only after listen without blocking it');}
    finally {gate.resolve();await starting;}return;
  }
  if(name==='retention') {
    const f=harness({}, {recoverMax:2}),old=NOW-8*86400_000;
    f.seed(4,{charId:9,status:'REJECTED',confirmedAt:old});
    for(let n=1;n<=3;n++) f.seed(n,{status:'CONFIRMED',confirmedAt:old});
    await f.service.recover();
    assert.equal(f.state.commands.size,4,'startup cannot globally delete receipts');
    await f.service.kick(7);check(f);
    assert.equal(f.state.commands.has(commandId(1)),false,'drain cleans its own old receipts');
    assert.equal(f.state.commands.has(commandId(3)),true,'character cleanup has a fixed batch bound');
    assert.equal(f.state.commands.has(commandId(4)),true,'cleanup must not touch another character');return;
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
