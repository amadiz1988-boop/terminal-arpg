import {afterEach, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {account, actions, commandId, createDatabase, deferred, harness, NOW} from './fixtures/jd2-web-own-db.mjs';
const require = createRequire(import.meta.url);
const loadExecutor = () => require('../../ops/ro-stack/web-own-command-executor.mjs').createWebOwnCommandExecutor;
const read = (n=1) => ({id:42,action:'read',value:true,commandId:commandId(n)});
type Harness = ReturnType<typeof harness>;
const settled = (f: Harness) => f.frames.map((frame: {command: Record<string, unknown>})=>frame.command);
const assertBoundary = (f: Pick<Harness, 'boundaryErrors'>) => expect(f.boundaryErrors).toEqual([]);
afterEach(()=>vi.useRealTimers());

// Expectations come from DESIGN.md §2.3/2.7 and §5 T2–T10, not executor internals.
it('T2 admission resolves before execution and publishes changed values only after durable commit', async () => {
  const f = harness(); const entered = deferred(), release = deferred();
  f.setBeforeQuery(async ({sql}: {sql: string})=>{if(sql.startsWith('SELECT name,guild_id')) {entered.resolve(); await release.promise;}});
  const view = await f.submit('mailMeta',read());
  expect(view.status).toBe('QUEUED'); expect(f.events).toEqual([]);
  const running = f.service.kick(7);
  await entered.promise;
  expect(f.state.mails.get(42)?.isRead).toBe(false); expect(f.frames).toEqual([]);
  release.resolve(); await running; await f.service.idle();
  expect(settled(f)).toEqual([expect.objectContaining({commandId:commandId(),status:'CONFIRMED',receipt:{mailId:42,isRead:true,unread:0}})]);
  expect(f.frames[0]).toMatchObject({t:'command',cid:7});
  expect(f.publishedDurable[0]).toMatchObject({status:'CONFIRMED'});
  assertBoundary(f);
});

it.each([
  ['star',{id:42,action:'star',value:true},{mailId:42,isStarred:true,unread:1}],
  ['delete',{id:42,action:'delete'},{mailId:42,deleted:true,unread:0,count:0}],
])('T2 %s carries a receipt from the same transaction', async (_name,body,receipt) => {
  const f=harness(); await f.run('mailMeta',{...body,commandId:commandId()});
  expect(settled(f)[0]).toMatchObject({status:'CONFIRMED',receipt}); assertBoundary(f);
});

it('T3 duplicate commandId has one business effect and conflicts cannot replace a durable intent', async () => {
  const f=harness(); const body=read();
  const first=await f.submit('mailMeta',body), duplicate=await f.submit('mailMeta',body);
  expect(duplicate).toMatchObject(first); expect(f.state.commands.size).toBe(1);
  await expect(f.submit('mailMeta',{...body,value:false})).rejects.toMatchObject({message:'idempotency_conflict'});
  await expect(f.submit('mailMeta',body,{accountId:9,characterId:9})).rejects.toMatchObject({message:'idempotency_conflict'});
  f.service.kick(7); f.service.kick(7); await f.service.idle();
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(1);
  expect(settled(f)).toHaveLength(1); expect(f.state.commands.size).toBe(1); assertBoundary(f);
});

it('T3 a fresh admission instance reads a duplicate durable row and kicks only after the caller responds', async () => {
  const f=harness(); await f.submit('mailMeta',read());
  const {createAuctionService}=require('../../ops/ro-stack/auction-service.mjs');
  const restart=createAuctionService({sql:f.sql,pool:f.pool,push:f.push,executor:f.executor,catalog:()=>({})});
  const view=await f.gate.dispatch({method:'POST',path:'/api/auction/mail/meta',body:read()},()=>restart.mailMeta(account,read()));
  expect(view).toMatchObject({commandId:commandId(),status:'QUEUED'});
  expect(f.events).toEqual([]); restart.kick(7); await restart.idle();
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(1); assertBoundary(f);
});

it('T4 recover handles queued web rows exactly once and leaves Native actions untouched', async () => {
  const f=harness(); f.seed(1); f.seed(2,{action:'web_mail_star',payload:{accountId:8,id:42,action:'star',value:true}});
  f.seed(3,{action:'start_farm'}); f.seed(4,{status:'CONFIRMED'});
  await f.service.recover(); await f.service.idle(); await f.service.recover();
  expect(settled(f).map(c=>c.commandId)).toEqual([commandId(1),commandId(2)]);
  expect(f.state.commands.get(commandId(3))?.status).toBe('QUEUED');
  expect(f.state.commands.get(commandId(4))?.status).toBe('CONFIRMED'); assertBoundary(f);
});

it('T4 recoverMax bounds total execution, not just the first scan', async () => {
  const f=harness({}, {recoverMax:3}); for(let n=1;n<=7;n++) f.seed(n);
  await f.service.recover(); await f.service.idle();
  expect([...f.state.commands.values()].filter(c=>c.status==='CONFIRMED')).toHaveLength(3);
  expect([...f.state.commands.values()].filter(c=>c.status==='QUEUED')).toHaveLength(4);
  expect(f.logs.some(line=>String(line).includes('WEB_OWN_RECOVER_CAPPED'))).toBe(true);
  f.service.kick(7); await f.service.idle();
  expect([...f.state.commands.values()].filter(c=>c.status==='CONFIRMED')).toHaveLength(7); assertBoundary(f);
});

it('T4 expired work rejects without applying; the boundary itself is expired', async () => {
  const f=harness({}, {webOwnExpireMs:900_000}); f.seed(1,{requestedAt:NOW-900_000});
  f.seed(2,{requestedAt:NOW-899_999}); await f.service.recover();
  expect(settled(f)).toEqual([
    expect.objectContaining({commandId:commandId(1),status:'REJECTED',reasonCode:'WEB_COMMAND_EXPIRED',receipt:null}),
    expect.objectContaining({commandId:commandId(2),status:'CONFIRMED'}),
  ]);
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(1); assertBoundary(f);
});

it('T4 a stale expiry scan cannot overwrite a command settled by another worker', async () => {
  const f=harness(); f.seed(1,{requestedAt:NOW-900_000}); let changed=false;
  f.setBeforeQuery(({sql}: {sql: string})=>{if(sql.includes('FOR UPDATE') && sql.includes('persistent_agent_command') && !changed) {
    changed=true; f.state.commands.get(commandId()).status='CONFIRMED';
  }});
  await f.service.recover();
  expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED');
  expect(f.frames).toEqual([]); expect(f.statements.filter(s=>s.sql.startsWith('UPDATE persistent_agent_command'))).toHaveLength(0); assertBoundary(f);
});

it('F2 retention is bounded per draining character, never a global startup delete', async () => {
  const f=harness({}, {recoverMax:2}); const old=NOW-8*86400_000;
  f.seed(1,{status:'CONFIRMED',confirmedAt:old}); f.seed(2,{status:'REJECTED',confirmedAt:old});
  f.seed(3,{status:'CONFIRMED',confirmedAt:old}); f.seed(4,{status:'CONFIRMED',confirmedAt:NOW});
  f.seed(5,{status:'CONFIRMED',action:'start_farm',confirmedAt:old});
  f.seed(6,{status:'REJECTED',charId:9,confirmedAt:old});
  await f.service.recover();
  expect(f.state.commands.size).toBe(6); // No QUEUED work means recovery has nothing to drain or clean.
  await f.service.kick(7);
  expect(f.state.commands.has(commandId(1))).toBe(false); expect(f.state.commands.has(commandId(2))).toBe(false);
  for(const n of [3,4,5,6]) expect(f.state.commands.has(commandId(n))).toBe(true);
  expect(f.state.commands.get(commandId(5))?.action).toBe('start_farm'); assertBoundary(f);
});

it('per-character cleanup failure is observable but cannot discard recoverable queued work', async () => {
  const f=harness(); f.seed(1);
  f.setBeforeQuery(({sql}: {sql: string})=>{if(sql.startsWith('DELETE FROM persistent_agent_command')) throw Error('cleanup unavailable');});
  await f.service.recover();
  expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED');
  expect(f.logs.some(line=>String(line).includes('WEB_OWN_CLEANUP_FAILED'))).toBe(true);
  expect(settled(f)).toHaveLength(1); assertBoundary(f);
});

it('T5 invalid identity, missing commandId and forged body identity never write SQL', async () => {
  const f=harness();
  await expect(f.submit('mailMeta',{id:42,action:'read',value:true})).rejects.toMatchObject({message:'invalid_command_id'});
  await expect(f.submit('mailMeta',read(),{accountId:8,characterId:0})).rejects.toBeDefined();
  await expect(f.submit('mailMeta',{...read(),characterId:9})).rejects.toBeDefined();
  expect(f.statements).toEqual([]); expect(f.events).toEqual([]);
});

it('T6 failure after business write rolls back both effect and terminal row; event retry succeeds once', async () => {
  const f=harness(); await f.submit('mailMeta',read());
  f.setBeforeQuery(({sql}: {sql: string})=>{if(sql.startsWith('UPDATE persistent_agent_command')) throw Error('injected terminal storage failure');});
  f.service.kick(7); await f.service.idle();
  expect(f.state.mails.get(42)?.isRead).toBe(false); expect(f.state.commands.get(commandId())?.status).toBe('QUEUED');
  expect(f.frames).toEqual([]);
  f.setBeforeQuery(null); f.service.kick(7); await f.service.idle();
  expect(f.state.mails.get(42)?.isRead).toBe(true); expect(settled(f)).toHaveLength(1);
  expect(f.publishedDurable[0]?.status).toBe('CONFIRMED');
  const execution=f.statements.filter(s=>s.sql.includes('FOR UPDATE') && s.sql.includes('persistent_agent_command') || s.sql.startsWith('UPDATE g8l_mail') || s.sql.startsWith('UPDATE persistent_agent_command'));
  expect(execution.every(s=>s.inTransaction)).toBe(true); assertBoundary(f);
});

it('T6 registered business refusal rolls back the handler savepoint but durably commits REJECTED', async () => {
  const f=harness(); const {createAuctionWebHandlers}=require('../../ops/ro-stack/auction-web-store.mjs');
  const handlers={...createAuctionWebHandlers()}, apply=handlers.web_mail_read;
  handlers.web_mail_read=async (db: unknown,context: unknown)=>{await apply(db,context); throw Object.assign(Error('MAIL_PROTECTED_OR_MISSING'),{status:409});};
  const executor=loadExecutor()({pool:f.pool,push:f.push,handlers,clock:()=>NOW,log:()=>{}});
  f.seed(1); await executor.kick(7); await executor.idle();
  expect(f.state.mails.get(42)?.isRead).toBe(false);
  expect(f.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect(settled(f)[0]).toMatchObject({status:'REJECTED',reasonCode:'MAIL_PROTECTED_OR_MISSING',receipt:null}); assertBoundary(f);
});

it.each(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'])('T6 %s retries immediately at most twice without losing atomicity', async code => {
  const f=harness(); f.seed(1); let failures=0;
  f.setBeforeQuery(({sql}: {sql: string})=>{if(sql.startsWith('UPDATE persistent_agent_command') && failures++<2) throw Object.assign(Error(code),{code});});
  await f.executor.kick(7);
  expect(failures).toBe(3); expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED');
  expect(settled(f)).toHaveLength(1); assertBoundary(f);
});

it('T6 exhausted transient deadlocks remain pending, bounded to three attempts per kick', async () => {
  const f=harness(); f.seed(1); let failures=0;
  f.setBeforeQuery(({sql}: {sql: string})=>{if(sql.startsWith('UPDATE persistent_agent_command')) {failures++;throw Object.assign(Error('deadlock'),{code:'ER_LOCK_DEADLOCK'});}});
  await f.executor.kick(7); await f.executor.idle();
  expect(failures).toBe(3); expect(f.state.commands.get(commandId())?.status).toBe('QUEUED');
  expect(f.state.mails.get(42)?.isRead).toBe(false); expect(f.frames).toEqual([]); assertBoundary(f);
});

it.each([
  ['unknown 4xx',Object.assign(Error('UNREGISTERED_REASON'),{status:409})],
  ['non-4xx',Object.assign(Error('broken handler'),{status:500})],
  ['non-transient DB error',Object.assign(Error('invalid data'),{code:'ER_BAD_FIELD_ERROR'})],
])('F1 %s rolls back business, settles a generic rejection and runs the next row', async (_label,error) => {
  const f=harness(); f.seed(1); f.seed(2,{action:'web_mail_star',payload:{accountId:8,id:42,action:'star',value:true}});
  const {createAuctionWebHandlers}=require('../../ops/ro-stack/auction-web-store.mjs');
  const handlers={...createAuctionWebHandlers()}, apply=handlers.web_mail_read;
  handlers.web_mail_read=async (db: unknown,context: unknown)=>{await apply(db,context);throw error;};
  const executor=loadExecutor()({pool:f.pool,push:f.push,handlers,clock:()=>NOW,log:()=>{}});
  await executor.kick(7);
  expect(f.state.mails.get(42)).toMatchObject({isRead:false,isStarred:true});
  expect(settled(f)).toEqual([
    expect.objectContaining({commandId:commandId(1),status:'REJECTED',reasonCode:'WEB_COMMAND_FAILED',receipt:null}),
    expect.objectContaining({commandId:commandId(2),status:'CONFIRMED'}),
  ]);
  expect(f.publishedDurable.every(c=>['CONFIRMED','REJECTED'].includes(c.status))).toBe(true);
  assertBoundary(f);
});

it.each(['before','after'])('T6 ambiguous COMMIT %s durability is resolved by PK reread, not duplicate application', async mode => {
  const f=harness(); f.seed(1); f.setCommitMode(mode); await f.executor.kick(7); await f.executor.idle();
  expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED');
  expect(settled(f)).toEqual([expect.objectContaining({status:'CONFIRMED',receipt:{mailId:42,isRead:true,unread:0}})]);
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(mode==='after'?1:2);
  expect(f.publishedDurable[0]?.status).toBe('CONFIRMED'); assertBoundary(f);
});

it('an ambiguous commit still publishes a terminal first observed by the retrying row lock', async () => {
  const f=harness(); f.seed(1); f.setCommitMode('before'); let reread=false;
  f.setBeforeQuery(({sql}: {sql: string})=>{
    if(!sql.startsWith('SELECT command_status,')) return;
    if(!sql.endsWith('FOR UPDATE')) {reread=true; return;}
    if(reread) Object.assign(f.state.commands.get(commandId()), {status:'CONFIRMED',resultJson:JSON.stringify({mailId:42,isRead:true,unread:0})});
  });
  await f.executor.kick(7);
  expect(settled(f)).toEqual([expect.objectContaining({status:'CONFIRMED',receipt:{mailId:42,isRead:true,unread:0}})]);
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(1); assertBoundary(f);
});

it('T7 admit, drain, recover and idle create no timers', async () => {
  vi.useFakeTimers(); const f=harness(); await f.run('mailMeta',read()); await f.service.recover(); await f.service.idle();
  expect(vi.getTimerCount()).toBe(0); assertBoundary(f);
});

it('T8 web actions are absent from Native admission and never pass through ACCEPTED', async () => {
  const native=JSON.parse(readFileSync(new URL('../../docs/g211/native-contract/persistent_agent_commands.json',import.meta.url),'utf8'));
  const nativeText=JSON.stringify(native);
  for(const action of actions) expect(nativeText.includes(`"${action}"`)).toBe(false);
  const f=harness(); await f.run('mailMeta',read());
  expect(f.histories.flat().every(status=>['QUEUED','CONFIRMED','REJECTED'].includes(status))).toBe(true);
  expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED'); assertBoundary(f);
});

it('T9 same-character command_seq is strict even under duplicate kicks', async () => {
  const f=harness(); f.seed(3,{seq:3}); f.seed(1,{seq:1}); f.seed(2,{seq:2});
  await Promise.all([f.executor.kick(7),f.executor.kick(7),f.executor.drain(7)]); await f.executor.idle();
  expect(settled(f).map(c=>c.commandId)).toEqual([commandId(1),commandId(2),commandId(3)]); assertBoundary(f);
});

it('T9 different characters overlap but never exceed executorConcurrency; idle awaits queued characters', async () => {
  const f=createDatabase(); const entered=deferred(), release=deferred(); let active=0,peak=0,total=0;
  const handlers={web_mail_read:async()=>{active++;peak=Math.max(peak,active);if(++total===2) entered.resolve();await release.promise;active--;return {mailId:42,isRead:true,unread:0};}};
  const executor=loadExecutor()({pool:f.pool,push:{publishSettled(){}},handlers,clock:()=>NOW,executorConcurrency:2,log:()=>{}});
  for(let n=1;n<=5;n++) {f.seed(n,{charId:n});void executor.kick(n);}
  await entered.promise; let idle=false; const wait=executor.idle().then(()=>{idle=true;});
  expect(active).toBe(2); expect(idle).toBe(false); release.resolve(); await wait;
  expect(peak).toBe(2); expect(total).toBe(5); expect(active).toBe(0);
  expect([...f.state.commands.values()].every(c=>c.status==='CONFIRMED')).toBe(true); assertBoundary(f);
});

it('T10 a broker exception cannot undo terminal durability or cause reexecution; readView returns receipt', async () => {
  const f=harness(); f.setPushFailure(true); await f.run('mailMeta',read());
  expect(f.state.commands.get(commandId())?.status).toBe('CONFIRMED'); expect(f.frames).toEqual([]);
  const view=await f.push.readView(account,7,commandId());
  expect(view).toMatchObject({status:'CONFIRMED',receipt:{mailId:42,isRead:true,unread:0}});
  f.setPushFailure(false); await f.executor.kick(7);
  expect(f.statements.filter(s=>s.sql.startsWith('UPDATE g8l_mail SET'))).toHaveLength(1); expect(f.frames).toEqual([]); assertBoundary(f);
});
