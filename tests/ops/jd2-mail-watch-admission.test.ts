import {expect, it} from 'vitest';
import {account, commandId, harness} from './fixtures/jd2-web-own-db.mjs';

export const writes = [
  {name:'read',method:'mailMeta',action:'web_mail_read',body:{id:42,action:'read',value:true}},
  {name:'star',method:'mailMeta',action:'web_mail_star',body:{id:42,action:'star',value:true}},
  {name:'delete',method:'mailMeta',action:'web_mail_delete',body:{id:42,action:'delete'}},
  {name:'watch',method:'watch',action:'web_watch_add',body:{kind:'market',id:42,enabled:true}},
  {name:'unwatch',method:'watch',action:'web_watch_remove',body:{kind:'market',id:42,enabled:false}},
];

// This file was introduced in this PR at a35ebe32c, not on main. The original
// 5 admission + 14 safety cases are retained; safety now observes durable
// executor REJECTED results, per DESIGN.md §5 T1/T5 (not synchronous errors).
it.each(writes)('admission $name writes one intent, not a completed metadata transaction', async ({method,action,body}) => {
  const f = harness();
  const reply = await f.submit(method,{...body,commandId:commandId()});
  expect(reply).toMatchObject({commandId:commandId(),charId:7,action,status:'QUEUED',receipt:null});
  expect(f.statements).toHaveLength(1);
  expect(f.statements[0].sql).toMatch(/^INSERT IGNORE INTO persistent_agent_command [\s\S]*'QUEUED'[\s\S]*; SELECT ROW_COUNT\(\);$/);
  expect(f.events).toEqual([]);
  expect(f.state.commands.size).toBe(1);
  expect(f.state.mails.get(42)).toMatchObject({isRead:false,isStarred:false});
  expect(f.frames).toEqual([]);
  expect(f.boundaryErrors).toEqual([]);
});

it.each(['market','orders'])('safety %s accepts the tenth watch and refuses the eleventh', async kind => {
  const tenth = harness({count:9});
  await tenth.run('watch',{kind,id:42,enabled:true,commandId:commandId()});
  expect(tenth.frames.at(-1)?.command).toMatchObject({status:'CONFIRMED',receipt:{kind,id:42,enabled:true,count:10}});
  const eleventh = harness({count:10});
  await eleventh.run('watch',{kind,id:42,enabled:true,commandId:commandId()});
  expect(eleventh.frames.at(-1)?.command).toMatchObject({status:'REJECTED',reasonCode:'WATCH_LIMIT'});
  expect([...eleventh.state.watches.values()].filter(w=>w.kind===kind)).toHaveLength(10);
  expect(eleventh.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect([...tenth.boundaryErrors,...eleventh.boundaryErrors]).toEqual([]);
});

it.each(['market','orders'])('safety %s refuses a missing target', async kind => {
  const f = harness({target:false});
  await f.run('watch',{kind,id:42,enabled:true,commandId:commandId()});
  expect(f.frames.at(-1)?.command).toMatchObject({status:'REJECTED',reasonCode:'WATCH_TARGET_NOT_FOUND'});
  expect(f.state.watches.size).toBe(0);
  expect(f.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect(f.boundaryErrors).toEqual([]);
});

it.each(['read','star','delete'])('safety %s refuses another character’s mail', async action => {
  const f = harness({recipient:9});
  await f.run('mailMeta',{id:42,action,...(action==='delete'?{}:{value:true}),commandId:commandId()});
  expect(f.frames.at(-1)?.command).toMatchObject({status:'REJECTED',reasonCode:'MAIL_PROTECTED_OR_MISSING'});
  expect(f.state.mails.get(42)).toMatchObject({recipient:9,isRead:false,isStarred:false});
  expect(f.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect(f.boundaryErrors).toEqual([]);
});

it.each(writes)('safety $name refuses a character not owned by the account', async ({method,body}) => {
  const f = harness({owner:false});
  await f.run(method,{...body,commandId:commandId()});
  expect(f.frames.at(-1)?.command).toMatchObject({status:'REJECTED',reasonCode:'ownership_conflict'});
  expect(f.state.mails.get(42)).toMatchObject({isRead:false,isStarred:false});
  expect(f.state.watches.size).toBe(0);
  expect(f.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect(f.boundaryErrors).toEqual([]);
});

it('safety delete preserves mail with an unclaimed attachment', async () => {
  const f = harness({protectedMail:true});
  await f.run('mailMeta',{id:42,action:'delete',commandId:commandId()});
  expect(f.frames.at(-1)?.command).toMatchObject({status:'REJECTED',reasonCode:'MAIL_PROTECTED_OR_MISSING'});
  expect(f.state.mails.get(42)?.protectedMail).toBe(true);
  expect(f.state.commands.get(commandId())?.status).toBe('REJECTED');
  expect(f.boundaryErrors).toEqual([]);
});

it('safety sendText remains disabled at the production service boundary with zero SQL', async () => {
  const f = harness();
  await expect(f.service.sendText(account,{})).rejects.toMatchObject({message:'MAIL_TEXT_DISABLED',status:403});
  expect(f.statements).toEqual([]);
  expect(f.events).toEqual([]);
});
