import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as gameplay from '../ops/ro-stack/player-gameplay-log.mjs';
import { nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
import { createCombatLog } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { base, events, item } from './fixtures/g285-combat-frame.mjs';
const account = { accountId:2000163, characterId:150105 };
const at = '2026-09-28 13:00:00.123000';
const runtimeInstanceId = '11111111-1111-4111-8111-111111111111';
const hit = cursor => ({cursor:String(cursor),eventId:`${runtimeInstanceId}:${cursor}`,runtimeInstanceId,
  producerSequence:String(cursor),executionEpoch:'9007199254740993',accountId:account.accountId,
  charId:account.characterId,occurredAt:'2026-09-28T13:00:00.123Z',eventType:'COMBAT_HIT',
  map:'prt_fild05',source:'rathena.status.damage',isTest:true,
  facts:{mobId:1002,entityId:999,sourceEntityId:150105,damage:42,hpBefore:100,hpAfter:58,
    skillId:0,attribution:'RATHENA_SOURCE_MASTER',evidenceKind:'STATUS_DAMAGE_APPLIED'}});
const kill = cursor => ({...hit(cursor),eventType:'MONSTER_KILL',source:'rathena.mob.dead',
  facts:{mobId:1002,entityId:999,attribution:'RATHENA_FINAL_KILL_CREDIT',evidenceKind:'MOB_DEAD_FINAL'}});
const loot = cursor => ({...hit(cursor),eventType:'LOOT_ACQUIRED',source:'rathena.inventory.pickup',
  facts:{itemId:909,amount:2,floorId:777,evidenceKind:'PA_PICKUP_INVENTORY_CONFIRMED'}});
const project = e => gameplay.projectPlayerCombatEvent(e,nativeLifeEventLine);
const zeny = cursor => ({...hit(cursor),eventType:'MONSTER_ZENY',source:'rathena.mob.drop',
  facts:{mobId:1002,entityId:999,amount:18,attribution:'SINGLE_DROP_OWNER_DIRECT_CREDIT_V1',evidenceKind:'MOB_DROP_ZENY_CREDITED'}});

test('one credited monster total is localized; unconfirmed or invalid money is rejected',()=>{
  const e=gameplay.projectPlayerCombatEvent(zeny(1),event=>nativeLifeEventLine({...event,mobName:'波利'}));
  assert.equal(e.line,'[拾取] 波利：獲得 18 Zeny');
  for(const amount of [0,-1,1.5,'18',NaN,Number.MAX_SAFE_INTEGER+1])
    assert.equal(project({...zeny(1),facts:{...zeny(1).facts,amount}}),null);
  assert.equal(project({...zeny(1),source:'wallet.delta'}),null);
  assert.equal(project({...zeny(1),facts:{...zeny(1).facts,evidenceKind:'INFERRED'}}),null);
  for(const facts of [{attribution:'PARTY_SHARE'},{mobId:0},{entityId:0}])
    assert.equal(project({...zeny(1),facts:{...zeny(1).facts,...facts}}),null);
  assert.equal('extra' in project({...zeny(1),facts:{...zeny(1).facts,extra:'hidden'}}).facts,false);
});
test('monster Zeny replays render once; two monsters paying the same amount remain distinct',()=>{
  const events=[project(zeny(1)),project(zeny(2))];
  const {rows,context}=renderer();
  context.renderNativeCombatDelta([...events,events[0]],false);
  context.renderNativeCombatDelta(events,false);
  assert.equal(rows.length,2);assert.equal(rows[0].line,rows[1].line);
  const filters={};vm.createContext(filters);vm.runInContext(extract('damageEvent')+'\n'+extract('shouldRenderPlayerLog'),filters);
  assert.equal(filters.shouldRenderPlayerLog(rows[0].line),true);
});
test('BIGINT cursor and envelope sequences never round through Number',()=>{
  for(const value of ['0','9007199254740993','18446744073709551615'])assert.equal(gameplay.combatCursor(value),value);
  for(const value of ['01','-1','1e4','1 OR 1=1','18446744073709551616',9007199254740992,{},null])assert.equal(gameplay.combatCursor(value),null);
  const e=project(hit('9007199254740993'));
  assert.equal(e.cursor,'9007199254740993');assert.equal(e.producerSequence,e.cursor);
  assert.equal(e.executionEpoch,'9007199254740993');assert.equal(e.id,`combat:${e.eventId}`);
  assert.equal(e.at,at);assert.equal(e.isTest,true);assert.match(e.line,/造成 42 傷害/);
  assert.equal(project({...hit(1),cursor:1}),null);
});
test('only post-resolution facts with exact source attribution are admitted',()=>{
  for(const eventType of ['MONSTER_TARGET','MONSTER_ATTACK','ATTACK_RETRY','MONSTER_HIT'])assert.equal(project({...hit(1),eventType}),null);
  for(const patch of [{source:'persistent_life_event'},{eventId:'native:1'},{runtimeInstanceId:'bad'},
    {occurredAt:'2026-02-31T13:00:00.123Z'},{isTest:'1'},{map:'x\tsecret'},
    {producerSequence:'0'},{executionEpoch:1}])assert.equal(project({...hit(1),...patch}),null);
  for(const patch of [{damage:0},{hpAfter:99},{attribution:'HP_SAMPLE'},{evidenceKind:'INFERRED'},
    {sourceEntityId:0},{skillId:-1}])assert.equal(project({...hit(1),facts:{...hit(1).facts,...patch}}),null);
  assert.match(project(kill(2)).line,/^擊倒 /);assert.match(project(loot(3)).line,/× 2/);
  assert.equal(project({...kill(2),facts:{...kill(2).facts,attribution:'DISAPPEARED'}}),null);
  assert.equal(project({...loot(3),facts:{...loot(3).facts,evidenceKind:'PICKUP_INTENT'}}),null);
  assert.equal(project({...loot(3),facts:{...loot(3).facts,amount:0}}),null);
  assert.equal('secret' in project({...hit(1),facts:{...hit(1).facts,secret:'hidden'}}).facts,false);
});
const app=readFileSync(new URL('../ops/ro-stack/dashboard/app.js',import.meta.url),'utf8');
function extract(name,source=app){
  const start=source.indexOf('function '+name+'(');assert.ok(start>=0,name);
  const open=source.indexOf('{',start);let depth=0;
  for(let i=open;i<source.length;i++){
    if(source[i]==='{')depth++;
    if(source[i]==='}'&&--depth===0)return source.slice(start,i+1);
  }
  throw Error('Unclosed '+name);
}
const nativeLogSource=readFileSync(new URL('../ops/ro-stack/dashboard/native-log-presentation.js',import.meta.url),'utf8');
function nativeLogPresentation(context){
  vm.runInContext(nativeLogSource,context);
  return context.GhostIslandNativeLog.createPresentation({
    state:context,document:context.document,performance:context.performance,eventLines:context.eventLines,
    nativeCombatEventIds:context.nativeCombatEventIds,eventClass:context.eventClass,localize:context.localize,
    mapDisplayName:(...args)=>context.mapDisplayName(...args),shouldRenderPlayerLog:(...args)=>context.shouldRenderPlayerLog(...args),
    $:(...args)=>context.$(...args),eventNode:(...args)=>context.eventNode(...args),
    renderEventDelta:(...args)=>context.renderEventDelta(...args),playInterfaceEventSound:(...args)=>context.playInterfaceEventSound(...args),
    requestAnimationFrame:(...args)=>context.requestAnimationFrame(...args),presentCombatEvent:(...args)=>context.presentCombatEvent(...args)
  });
}
function renderer(){
  const rows=[];const log={append:r=>{if(!/^(歷史紀錄|戰鬥紀錄|位置切換)/.test(r.line))rows.push(r);},get childElementCount(){return rows.length;},
    get children(){return rows;},insertBefore:(row,before)=>rows.splice(rows.indexOf(before),0,row),
    get firstElementChild(){return {remove(){rows.shift();}};},scrollTop:0,scrollHeight:10};
  const context={eventPollFailures:0,mapDisplayName:x=>x,nativeLogCharacterId:account.characterId,nativeLogGeneration:0,nativeLogMap:'prt_fild05',nativeLogGroup:'',nativeLogSyncedAt:0,nativeLogOccurredAt:0,nativeCombatEventId:'0',nativeCombatEventIds:new Set(),eventLines:[],lastEventAt:0,
    $:id=>id==='#log'?log:{textContent:''},performance:{now:()=>1},eventNode:(line,at)=>({line,at,dataset:{}}),
    shouldRenderPlayerLog:()=>true,renderEventDelta:()=>{rows.length=0;},playInterfaceEventSound:()=>{},
    requestAnimationFrame:f=>f(),presentCombatEvent:()=>{}};
  vm.createContext(context);const presentation=nativeLogPresentation(context);for(const name of ['renderNativeCombatBatch','renderNativeCombatDelta','updateNativeLogMap','renderNativeLogFreshness','resetNativeLog'])context[name]=presentation[name];return {rows,context};
}
test('renderer reconnect dedupes opaque IDs; equal-time/equal-damage distinct events remain',()=>{
  const {rows,context}=renderer(),a=project(hit('9007199254740993')),b=project(hit('9007199254740994'));
  context.renderNativeCombatDelta([b,a,a],false);assert.equal(rows.length,2);
  context.renderNativeCombatDelta([a,b],false);assert.equal(rows.length,2);
  context.renderNativeCombatDelta([{...b,cursor:'9007199254740995'}],false);assert.equal(rows.length,2);
  context.renderNativeCombatDelta([project(hit('9007199254740996'))],false);assert.equal(rows.length,3);
  assert.deepEqual(rows.map(r=>r.at),[a.occurredAt,a.occurredAt,a.occurredAt]);context.renderNativeCombatDelta([a],true);assert.equal(rows.length,1);
});
test('renderer ignores malformed cursor and Life namespace without poisoning valid events',()=>{
  const {rows,context}=renderer(),a=project(hit(2));
  context.renderNativeCombatDelta([null,{...a,cursor:'x'},{...a,cursor:'18446744073709551616'},
    {...a,cursor:9007199254740992},{...a,id:'native:2'},{...a,eventId:2},a],false);assert.equal(rows.length,1);
});
test('Chinese combat and historical filters preserve the log history presentation gate',()=>{
  const context={};vm.createContext(context);vm.runInContext(extract('damageEvent')+'\n'+extract('shouldRenderPlayerLog'),context);
  for(const line of ['鎖定 波利 (999)','攻擊 波利 (999)','You are now attacking Monster Poring (999)','You attack Monster Poring (999)',"Can't reach or damage target"])assert.equal(context.shouldRenderPlayerLog(line),false);
  for(const e of [project(hit(11)),project(kill(12)),project(loot(13))])assert.equal(context.shouldRenderPlayerLog(e.line),true);
});


// Legacy reads no LOG text for a sound (Q4b); the native log presents (raf) only fresh, untimed rows: fresh=1, historical=0, timed=0.
test('fresh effects only, historical map/epoch boundaries and foreign character rejection',()=>{
 const {context}=renderer(),drawn=[],presented=[],sounds=[];
 const log={append:r=>drawn.push(r),children:drawn,insertBefore:(row,before)=>drawn.splice(drawn.indexOf(before),0,row),childElementCount:0,scrollHeight:0};
 context.$=()=>log;context.presentCombatEvent=(row,line)=>presented.push(line);context.playInterfaceEventSound=l=>sounds.push(l);
 const fresh={...project(hit(10)),occurredAt:new Date().toISOString()};
 context.renderNativeCombatDelta([fresh],true);
 assert.equal(presented.length,0);assert.match(drawn[0].line,/歷史紀錄.*prt_fild05/);
 const next={...project(hit(11)),occurredAt:new Date().toISOString()};
 context.renderNativeCombatDelta([next],false);assert.equal(presented.length,1);assert.equal(presented[0],next.line);
 assert.match(drawn[2].line,/戰鬥紀錄/);
 context.updateNativeLogMap('g8l_hub');assert.match(drawn.at(-1).line,/位置切換：g8l_hub/);
 context.renderNativeCombatDelta([{...project(hit(12)),occurredAt:new Date().toISOString()}],false);
 assert.equal(presented.length,1);assert.match(drawn.at(-2).line,/歷史紀錄.*prt_fild05/);
 const before=drawn.length;
 context.renderNativeCombatDelta([{...project(hit(13)),charId:999}],false);assert.equal(drawn.length,before);
 context.nativeLogMap='prt_fild05';
 context.renderNativeCombatDelta([{...project(hit(14)),executionEpoch:'2',occurredAt:new Date().toISOString()}],false);
 assert.match(drawn.at(-2).line,/戰鬥紀錄/);assert.equal(presented.length,2);
 // a timed row is presented by its own hit cues, never by its log row (timed = 0)
 context.renderNativeCombatBatch([{kind:"event",row:{...project(hit(15)),executionEpoch:"2",occurredAt:new Date().toISOString()},timed:true,historical:false,segments:1}],false);
 assert.equal(presented.length,2);assert.equal(drawn.at(-1).dataset.combatSegments,"1");assert.equal(sounds.length,0);
});
test('UTC crosses into Taipei next day; command local time remains local',()=>{
 const nodes=[];const context={document:{createElement:()=>({append(...children){this.children=children;}})},eventClass:()=>'',localize:l=>l};
 vm.createContext(context);const presentation=nativeLogPresentation(context);context.formatLogTime=presentation.formatLogTime;context.eventNode=presentation.eventNode;
 const row=context.eventNode('hit','2026-10-09T16:01:02.123Z');
 assert.equal(row.children[0].textContent,'00:01:02');assert.ok(row.children[0].title.includes('2026/10/10'));
 assert.equal(context.formatLogTime('2026-10-10 00:01:02.123000'),'00:01:02');
});
test('idle synchronizations do not present event age as network latency',()=>{
 const {context}=renderer(),label={};context.$=()=>label;
 context.nativeLogSyncedAt=100000;context.nativeLogOccurredAt=20000;
 context.renderNativeLogFreshness(100000);assert.equal(label.textContent,'已同步');assert.match(label.title,/非網路延遲/);
 context.renderNativeLogFreshness(172523);assert.equal(label.textContent,'上次同步 72 秒前');
 context.nativeLogSyncedAt=172523;context.renderNativeLogFreshness(172523);assert.equal(label.textContent,'已同步');
 context.resetNativeLog(150106);assert.equal(context.nativeCombatEventIds.size,0);assert.equal(context.nativeCombatEventId,'0');assert.equal(context.eventCursor,null);assert.equal(context.nativeLogCharacterId,150106);assert.equal(context.nativeLogGeneration,1);
});
test('tab switch preserves cursors and Browser combat delivery has no GET poll loop',()=>{
 const start=app.indexOf("document.querySelectorAll('[data-tab]').forEach((button) =>");
 const end=app.indexOf('void reportWebPresence();',start);
 assert.ok(start>0&&end>start);
 const handler=app.slice(start,end);
 assert.doesNotMatch(handler,/eventCursor = null|gameplayLogCursor = null/);
 assert.doesNotMatch(app,/function pollEvents\(|function startCombatStream\(/);
 const callback=app.slice(app.indexOf("stream.addEventListener('combat',"),app.indexOf('  // Item facts',app.indexOf("stream.addEventListener('combat',")));
 assert.match(callback,/generation !== nativeLogGeneration/);
 assert.match(callback,/stateStream !== stream \|\| stateStreamSession.isTaken\(\)/);
 assert.doesNotMatch(callback,/\bapi\(|\bfetch\(|setInterval|setTimeout/);
});

test('combat missing base or gap never requests transport recovery; taken and character isolation stay enforced',()=>{
 assert.doesNotMatch(app,/requestCombatBase|combat=base|requestBase\s*:/);
 let requests=0; const rows=[],markers=[];
 const log=createCombatLog({renderEvent:r=>rows.push(r),renderMarker:m=>markers.push(m),requestBase:()=>requests++});
 const context={characterId:150001,generation:1};
 assert.equal(log.handle(events([item(1)]),context),'awaiting-base');
 log.handle(base(),context); log.handle(events([item(1)]),context); log.handle(events([item(3)]),context);
 log.handle(events([item(4,{eventId:item(3).eventId})]),context);
 assert.equal(rows.length,2);assert.equal(markers.length,1);assert.equal(requests,0);
 assert.equal(log.handle(events([item(5)]),{...context,taken:true}),'ignored');
 assert.equal(log.handle(events([item(5)]),{...context,characterId:8}),'ignored');
 assert.equal(rows.length,2);assert.equal(requests,0);
});
