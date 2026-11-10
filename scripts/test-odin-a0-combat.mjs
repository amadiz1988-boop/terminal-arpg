import assert from 'node:assert/strict';
import test from 'node:test';
import { page, settle } from './fixtures/odin-combat-page.mjs';
import { createOdinA0Hero } from '../ops/ro-stack/dashboard/odin-a0-combat.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { appearanceCase, composeA0, deferred, legacyLookTo, runAppStatePush, until } from './fixtures/odin-a0-case.mjs';

const fullLook={job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
async function actorCase(look=fullLook,positionOf=() => null,intervalMs=100){
  let now=1000,sequence=0;
  const frames=[],paint=[],ctx={},profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:l => l.weapon});
  const cadence=Array.from({length:104},() => ({count:6,intervalMs}));
  const hero=createOdinA0Hero({lookOf:() => look,positionOf,prepare:async () => ({cadence,profile:profile(1,{s:1,t:2,sk:'pc',tk:'mob'}),loader:{}}),
    createActor:() => ({prepare:async () => {},draw:s => {paint.push(s);return true;},destroy(){}})});
  const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile});
  timeline.subscribe(cue => hero.onCue(cue,1));
  await hero.refresh();
  return {hero,paint,send(facts={}){
    const event=item(++sequence,{eventType:'ATTACK_ACT',atMs,source:facts.skl>0?'rathena.clif.skill_damage':'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:432,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0,...facts}});
    timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});
  },draw(t){now=t;const due=frames.splice(0);for(const fn of due)fn(now);hero.draw(ctx,t);return paint.at(-1);}};
}

test('F17 ATTACK_ACT selects upstream ATTACK1 5 for novice fist',async () => {
  const p=await actorCase();p.send();
  assert.equal(p.draw(1300).action,40,'action 5 × eight directions, not READYFIGHT 32');p.hero.destroy();
});

for(const [weapon,action] of [[1,80],[2,88]])test(`F17 ATTACK_ACT novice weapon ${weapon} selects ACT base ${action}`,async () => {
  const p=await actorCase({...fullLook,weapon});p.send();assert.equal(p.draw(1300).action,action);p.hero.destroy();
});
test('F18 ATTACK_ACT amo drives authored frame speed and caps at 864',async () => {
  for(const [amo,frame] of [[432,2],[864,1],[9999,1]]){
    const p=await actorCase();p.send({amo});p.draw(1300);
    assert.equal(p.draw(1450).frame,frame,`amo ${amo}: 150 ms at m_attackMotion 5.85`);p.hero.destroy();
  }
});

test('F19 ATTACK_ACT freezes body then returns to READYFIGHT action 4',async () => {
  const p=await actorCase();p.send();p.draw(1300);
  assert.equal(p.draw(1700).frame,5,'body last frame while next is pending');
  assert.equal(p.draw(1732).action,32,'next is READYFIGHT, never IDLE');p.hero.destroy();
});

test('F19 READYFIGHT repeats its authored ACT cadence after the shared next boundary',async () => {
  const p=await actorCase();p.send();p.draw(1300);
  assert.equal(p.draw(1732).action,32);
  assert.equal(p.draw(1832).frame,1,'READYFIGHT frame follows its own 100ms cadence, not attack speed');
  assert.equal(p.draw(2432).frame,1,'READYFIGHT loops six authored frames');p.hero.destroy();
});

test('F20 ATTACK_ACT dmg2 chooses left ATTACK3 11 with authored ACT cadence',async () => {
  const p=await actorCase({...fullLook,weapon:1});p.send({dmg2:50});
  assert.equal(p.draw(1300).action,88);assert.equal(p.draw(1450).frame,1);p.hero.destroy();
});

test('F15 incoming ATTACK_ACT hurt plays HURT 6, holds its last frame for attackedMT, then READYFIGHT',async () => {
  const p=await actorCase();p.send({s:2,t:1,sk:'mob',tk:'pc',sc:1002,tc:0});p.draw(1300);
  assert.equal(p.draw(1732).action,48);
  assert.equal(p.draw(1732+499).action,48,'RBL plays all six 100ms frames before next is even set');
  const held=p.draw(1732+799);assert.equal(held.action,48);assert.equal(held.frame,5,'relative attackedMT 300 starts at the last frame');
  assert.equal(p.draw(1732+800).action,32,'6 frames x 100ms, dmo 300: last frame + attackedMT = +800');p.hero.destroy();
});

test('F20 ATTACK_ACT left hand keeps playing past an early next until the body last frame',async () => {
  const p=await actorCase({...fullLook,weapon:1});p.send({dmg2:50,amo:100});p.draw(1300);
  const last=p.draw(1799);assert.equal(last.action,88);assert.equal(last.frame,4);
  assert.equal(p.draw(1800).action,32,'RBL takes next at the last frame, EntityRender.js:1044-1049');p.hero.destroy();
});

test('F20 ATTACK_ACT Kagerou and Oboro swing their ATTACK with the left hand, not ATTACK3',async () => {
  for(const job of [4211,4212,4223,4224]){
    const look={...fullLook,job,weapon:1},right=await actorCase(look),left=await actorCase(look);
    right.send();left.send({dmg2:50});
    assert.equal(left.draw(1300).action,right.draw(1300).action,`job ${job} RBL Entity.js:850-856`);right.hero.destroy();left.hero.destroy();
  }
  const other=await actorCase({...fullLook,job:12,weapon:1});other.send({dmg2:50});assert.equal(other.draw(1300).action,88,'every other job keeps ATTACK3');other.hero.destroy();
});

test('F26 skill ATTACK_ACT plays SKILL 12 then returns to IDLE after the body end and max(attackMT,400)',async () => {
  const body=await actorCase();body.send({skl:19,lv:1});body.draw(1300);
  assert.equal(body.draw(1799).action,96);assert.equal(body.draw(1799).frame,4);
  assert.equal(body.draw(1800).action,0,'six 100ms frames outlast amo 432');body.hero.destroy();
  const slow=await actorCase();slow.send({skl:19,lv:1,amo:1000});slow.draw(1300);
  const held=slow.draw(2299);assert.equal(held.action,96);assert.equal(held.frame,5,'frozen on the last frame while the delay runs');
  assert.equal(slow.draw(2300).action,0,'SkillAction.js:41 holdDelay is attackMT');slow.hero.destroy();
  const quick=await actorCase(fullLook,() => null,10);quick.send({skl:19,lv:1,amo:100});quick.draw(1300);
  assert.equal(quick.draw(1699).action,96);assert.equal(quick.draw(1700).action,0,'SkillAction.js:41 holdDelay floor is 400');quick.hero.destroy();
});

test('F26 skill ATTACK_ACT Monk stays IDLE and Doram swings ATTACK2, as RBL default skill actions',async () => {
  for(const job of [15,4016,4070,4077,4342,4262,4038,4106,4125,4139,4127,4166,4179,4275]){
    const monk=await actorCase({...fullLook,job});monk.send({skl:19,lv:1});
    assert.equal(monk.draw(1300).action,0,`job ${job} DEFAULT_MONK`);monk.hero.destroy();
  }
  for(const job of [4217,4218,4219,4220,4308,4315]){
    const doram=await actorCase({...fullLook,job});doram.send({skl:19,lv:1});
    assert.equal(doram.draw(1300).action,80,`job ${job} DEFAULT_DORAM`);assert.equal(doram.draw(1800).action,0);doram.hero.destroy();
  }
});

const towards=(x,y) => id => id===1?{x:10,y:10}:{x:10+x,y:10+y};
// Expected: E:/codex-task-data/g211-pr583-review/legacy-lookto-compare.log, word-for-word Legacy function.
for(const [x,y,body,head,second] of [[1,1,4,1,5],[1,0,5,1,6],[1,-1,6,1,7],[0,1,4,0,4],[0,-1,0,0,0],[-1,1,4,2,3],[-1,0,3,2,2],[-1,-1,2,2,1],[0,0,0,0,0],[.49,.49,0,0,0]])
  test(`F40 ATTACK_ACT lookTo delta ${x},${y}: first hit body ${body}, second hit ${second}`,async () => {
    const p=await actorCase(fullLook,towards(x,y));p.send();
    assert.equal(p.draw(1300).dir,body,'a new entity body lags the head by one octant');p.send({},atMs);
    assert.equal(p.draw(1301).dir,second,'the next look completes the turn');p.hero.destroy();
    const skill=await actorCase(fullLook,towards(x,y));skill.send({skl:19,lv:1});skill.draw(1300);
    assert.equal(skill.draw(1800).frame,head,'IDLE draws the headDir frame, RBL EntityRender.js:949-958');skill.hero.destroy();
  });

test('F40 ATTACK_ACT body direction follows the Legacy lookTo state machine over every 3-hit turn',async () => {
  const deltas=[[1,1],[1,0],[1,-1],[0,1],[0,-1],[-1,1],[-1,0],[-1,-1]];
  let target=deltas[0];
  const p=await actorCase(fullLook,id => id===1?{x:10,y:10}:{x:10+target[0],y:10+target[1]});
  let t=1300;
  for(const a of deltas)for(const b of deltas)for(const c of deltas){
    const legacy={position:[10,10],direction:4,headDir:0};
    p.hero.reset();await p.hero.refresh();
    for(const delta of [a,b,c]){
      target=delta;legacyLookTo(legacy,10+delta[0],10+delta[1]);p.send({},atMs);t+=1;
      assert.equal(p.draw(t).dir,legacy.direction,`turn ${a} -> ${b} -> ${c} at ${delta}`);
    }
  }
  p.hero.destroy();
});

test('actual app A0 raw store paints cue driven weapon frame and falls back while base is pending',async () => {
  const p=page(),gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise});let view;
  p.state.character.look={...fullLook,hair:0};
  const createElement=p.document.createElement;
  p.document.createElement=tag => {const element=createElement(tag);if(tag==='canvas'){const ctx=element.getContext('2d');element.getContext=() => ctx;}return element;};
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:options => (view=real.createOdinCombatView({...options,heroOptions:{...options.heroOptions,appearanceOptions:assets.appearanceOptions},loadMonsters:async () => ({monsters:{}})}))};
  });
  p.eye().open(false);await settle();p.send();await p.step(300);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')));
  gate.resolve();assert.equal(await view.updateAppearance(),true);await p.step(100);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.a0),'raw store sprite must replace showcase');
  assert.equal(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')),false);
  const prepares=assets.loaders[0].prepares;await p.step(20);assert.equal(assets.loaders[0].prepares,prepares,'frame updates never prepare another atlas');
  p.eye().destroy();assert.equal(assets.loaders[0].disposed,1);
});

test('ATTACK_ACT raw composition paints body hair weapon trail and shield without losing equipment layers',async () => {
  const p=page(),assets=appearanceCase({equipment:true});let view;
  p.state.character.look={...fullLook,hair:0,weapon:2,shield:1};
  const createElement=p.document.createElement;
  p.document.createElement=tag => {const element=createElement(tag);if(tag==='canvas'){const ctx=element.getContext('2d');element.getContext=() => ctx;}return element;};
  await p.compose(async url => {const real=await import(url);return {createOdinCombatView:options => (view=real.createOdinCombatView({...options,heroOptions:{...options.heroOptions,appearanceOptions:assets.appearanceOptions},loadMonsters:async () => ({monsters:{}})}))};});
  p.eye().open(false);assert.equal(await view.updateAppearance(),true);p.send();await p.step(350);
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage'&&args[0]?.a0).length,5,'five independently required equipped sprite layers');
  assert.equal(p.calls.some(([kind,args]) => kind==='drawImage'&&args[0]?.url?.includes('/showcase/')),false);
  p.eye().destroy();assert.equal(assets.loaders[0].disposed,1);
});

test('getAttackSlice from a Monk ATTACK_ACT freezes at authored slice end, not the full body end',async () => {
  const p=await actorCase({...fullLook,job:15});p.send();
  assert.equal(p.draw(1300).frame,0);assert.equal(p.draw(1710).action,40);
  assert.equal(p.draw(1710).frame,4,'RBL Monk fist slice length 5 despite six body frames');p.hero.destroy();
});

test('ATTACK_ACT public composition delegates hero motion to A0 and suppresses showcase only on successful paint',async () => {
  const p=page(),cues=[],paints=[];
  let available=true;
  const hero={onCue:cue => cues.push(cue),reset(){},destroy(){},draw(ctx,t,position){
    if(!available)return false;
    paints.push({t,position});ctx.drawImage({a0:true},0,0);return true;
  }};
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:options => real.createOdinCombatView({...options,hero,loadMonsters:async () => ({monsters:{}})})};
  });
  p.eye().open(false);await settle();p.send();await p.step(300);
  assert.ok(cues.some(cue => cue.kind==='motion' && cue.action==='attack'),'timeline must drive the A0 actor');
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.a0).length,1,'one incremental A0 paint per shell draw');
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')).length,0);
  available=false;await p.step(1);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')),'unavailable A0 keeps the authored showcase');
  p.eye().destroy();
});

for(const how of ['close','destroy'])test(`eye switch invariant: after ${how} no frame, hero draw or canvas work remains`,async () => {
  const p=page();let draws=0,cues=0;
  const hero={onCue:() => {cues++;},reset(){},destroy(){},draw(ctx){draws++;ctx.drawImage({a0:true},0,0);return true;}};
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:options => real.createOdinCombatView({...options,hero,loadMonsters:async () => ({monsters:{}})})};
  });
  const baseline=p.pendingFrames();
  p.eye().open(false);await settle();p.send();await p.step(300);
  assert.ok(draws>0 && p.pendingFrames()>0,'control: an open eye animates every frame');
  p.eye()[how]();await p.step(1000);await p.step(3000);
  assert.equal(p.pendingFrames(),baseline,"eye left no requestAnimationFrame scheduled");
  const drawn=draws,heard=cues;
  for(let i=0;i<30;i++){
    p.send({},atMs+2000+i);await p.step(16);
    assert.equal(p.calls.length,0,'no canvas call in a closed frame');
  }
  assert.equal(draws,drawn,'hero never drawn while the eye is off');
  assert.equal(cues,heard,'hero receives no cues while the eye is off');
  p.eye().destroy();
});

test('real app minimapLive coordinates decide the A0 facing',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase(),paints=[],legacy={position:[0,0],direction:4,headDir:0};p.state.character.look={...fullLook,hair:0};
  const a=await composeA0(p,assets,{hero:{createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.send();await p.step(300);
  legacyLookTo(legacy,1,0);assert.equal(paints.at(-1).dir,legacy.direction,'self 0,0 to monster 1,0 through app positionOf');assert.equal(legacy.direction,5);
  p.ctx.minimapLive.monsters[0]={id:110000123,x:0,y:-1};p.send({},atMs+1000);await p.step(1000);
  legacyLookTo(legacy,0,-1);assert.equal(paints.at(-1).dir,legacy.direction,'a moved monster changes the look');assert.equal(legacy.direction,7);
  p.ctx.minimapLive.playerY=-2;p.send({},atMs+2000);await p.step(1000);
  legacy.position=[0,-2];legacyLookTo(legacy,0,-1);assert.equal(paints.at(-1).dir,legacy.direction,'a moved self changes the look');assert.equal(legacy.direction,5);
  p.eye().destroy();
});

for(const [name,incoming] of [['applyStateBody',{}],['applyGameEntryLeanState',{contract:'GAME_ENTRY_LEAN_STATE',uiReady:true,removed:[]}]])
  test(`real app ${name} state push prepares A0 for a look that arrives late`,{timeout:60000},async () => {
    const p=page(),assets=appearanceCase();
    const a=await composeA0(p,assets);
    p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),false);assert.equal(assets.loaders.length,0);
    runAppStatePush(p,name,{...incoming,character:{charId:150001,look:{...fullLook,hair:0}}});
    await until(() => assets.loaders.length===1,'state push reaches A0 preparation');
    assert.equal(await a.view.updateAppearance(),true);
    p.send();await p.step(300);
    assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.a0),'the prepared look paints');
    p.eye().destroy();
  });

for(const [name,incoming] of [['applyStateBody',{}],['applyGameEntryLeanState',{contract:'GAME_ENTRY_LEAN_STATE',uiReady:true,removed:[]}]])
  test(`real app ${name} state push on a closed eye starts no A0 work`,{timeout:60000},async () => {
    const p=page(),assets=appearanceCase();let fetches=0;const {fetch}=assets.appearanceOptions;
    assets.appearanceOptions.fetch=(...args) => {fetches++;return fetch(...args);};
    p.state.character.look={...fullLook,hair:0};
    const a=await composeA0(p,assets),push=() => runAppStatePush(p,name,{...incoming,character:{charId:150001,look:{...fullLook,hair:0,hairColor:1}}});
    push();await p.ctx.roOdinScene;await settle();
    assert.equal(fetches,0,'never opened: no module, no download');
    p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
    p.eye().close();await p.step(1000);const seen=fetches,loaders=assets.loaders.length;
    assert.equal(await a.view.updateAppearance(),false,'strict boolean on a closed eye');
    runAppStatePush(p,name,{...incoming,character:{charId:150001,look:{...fullLook,hair:0,hairColor:2}}});
    await p.ctx.roOdinScene;await settle();for(let i=0;i<5;i++)await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetches,seen,'closed: state push downloads nothing');assert.equal(assets.loaders.length,loaders,'closed: state push builds no loader');
    p.eye().destroy();
  });

test('real app reopening the eye prepares A0 without waiting for a state push',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();p.state.character.look={...fullLook,hair:0};
  const a=await composeA0(p,assets);
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.eye().close();await p.step(1000);assert.equal(assets.loaders.length,1);
  p.eye().open(false);await until(() => assets.loaders.length===2,'open refreshes by itself');
  p.eye().destroy();
});

test('real app identity change prepares A0 without waiting for a state push',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();p.state.character.look={...fullLook,hair:0};
  const a=await composeA0(p,assets);
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.state.session='two';await p.step(16);
  await until(() => assets.loaders.length===2,'identity refreshes by itself');
  p.eye().destroy();
});

for(const how of ['close','destroy'])test(`eye switch invariant with real dynamic A0: after ${how} no frame or download remains`,{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();let fetches=0;const {fetch}=assets.appearanceOptions;
  assets.appearanceOptions.fetch=(...args) => {fetches++;return fetch(...args);};
  p.state.character.look={...fullLook,hair:0};
  const a=await composeA0(p,assets),baseline=p.pendingFrames();
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);p.send();await p.step(300);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.a0) && p.pendingFrames()>0,'control: an open eye paints A0 every frame');
  p.eye()[how]();await p.step(1000);await p.step(3000);
  assert.equal(p.pendingFrames(),baseline,'eye left no requestAnimationFrame scheduled');
  assert.equal(assets.loaders[0].disposed,1,'the prepared atlas is released');
  const seen=fetches;
  for(let i=0;i<30;i++){p.send({},atMs+2000+i);await p.step(16);assert.equal(p.calls.length,0,'no canvas call in a closed frame');}
  assert.equal(fetches,seen,'no download while the eye is off');
  p.eye().destroy();
});

// REVIEW R2-MAJOR-1: RBL Engine/MapEngine/Entity.js:1474-1476, :1848-1849 turn a skill caster only when dst !== src.
test('F40 self-target skill ATTACK_ACT twice keeps the direction, a skill on another target still turns',async () => {
  const p=await actorCase(fullLook,towards(1,0));
  p.send({skl:19,lv:1,t:1});assert.equal(p.draw(1300).dir,4,'first self skill does not look anywhere');
  p.send({skl:19,lv:1,t:1});assert.equal(p.draw(1301).dir,4,'second self skill keeps the direction');p.hero.destroy();
  const other=await actorCase(fullLook,towards(1,0));
  other.send({skl:19,lv:1});assert.equal(other.draw(1300).dir,5,'skill on a monster still looks at it');other.hero.destroy();
});
test('F40 self-target plain attack still looks, there is no src guard at Entity.js:700',async () => {
  const p=await actorCase(fullLook,towards(1,0));p.send({t:1});
  assert.equal(p.draw(1300).dir,0,'plain attack delta 0,0 keeps the F40 [0,0] result');p.hero.destroy();
});

// G8L-211 survivors of #583 (REVIEW.md:94-100, :375-383): behaviours behind the generation check.
function storeCase(){
  const state={now:0,look:fullLook,fail:true,prepared:[],signals:[]};
  const hero=createOdinA0Hero({now:() => state.now,lookOf:() => state.look,createActor:() => ({prepare:async () => {},draw:() => true,destroy(){}}),
    prepare:async (look,{signal}) => {
      state.prepared.push(look);state.signals.push(signal);
      if(state.fail)throw Error('store down');
      return {cadence:Array.from({length:104},() => ({count:6,intervalMs:100})),profile:{},loader:{},dispose(){}};
    }});
  return {state,hero,at:async t => {state.now=t;return hero.refresh();}};
}
// Expected: the retry gap doubles from 1 s and stops at 60 s (odin-a0-combat.mjs RETRY_MIN_MS/RETRY_MAX_MS, the product's own backoff rule).
test('G8L-211 N10 N11 a dead store is retried after 1,2,4,8,16,32,60,60 s: never earlier, never later',async () => {
  const c=storeCase();assert.equal(await c.at(0),false);let calls=1,last=0;
  for(const gap of [1000,2000,4000,8000,16000,32000,60000,60000]){
    assert.equal(await c.at(last+gap-1),false);assert.equal(c.state.prepared.length,calls,`no download ${gap-1} ms after the last failure`);
    assert.equal(await c.at(last+gap),false);calls++;assert.equal(c.state.prepared.length,calls,`one download at gap ${gap}`);last+=gap;
  }
  c.hero.destroy();
});
test('G8L-211 N12 a success clears the backoff: the next failure waits one second again',async () => {
  const c=storeCase();await c.at(0);await c.at(1000);c.state.fail=false;
  assert.equal(await c.at(3000),true,'the third try succeeds after the 2 s gap');
  c.state.fail=true;c.state.look={...fullLook,hairColor:1};const calls=c.state.prepared.length;
  assert.equal(await c.at(3000),false);assert.equal(c.state.prepared.length,calls+1,'a new look is prepared at once');
  await c.at(3999);assert.equal(c.state.prepared.length,calls+1);await c.at(4000);assert.equal(c.state.prepared.length,calls+2,'first failure after a success: 1000 ms');c.hero.destroy();
});
test('G8L-211 N13 reset (eye closed) clears the backoff: a reopened eye fails with the 1 s gap again',async () => {
  const c=storeCase();await c.at(0);await c.at(1000);const calls=c.state.prepared.length;
  c.hero.reset();assert.equal(await c.at(1000),false);assert.equal(c.state.prepared.length,calls+1,'a reopened eye prepares at once');
  await c.at(1999);assert.equal(c.state.prepared.length,calls+1);await c.at(2000);assert.equal(c.state.prepared.length,calls+2,'gap restarts at 1000 ms, not 4000');c.hero.destroy();
});
test('G8L-211 H9 a changed look aborts the download of the old look and leaves the new one running',async () => {
  const hung=deferred(),signals=[];let current=fullLook;
  const hero=createOdinA0Hero({now:() => 0,lookOf:() => current,createActor:() => ({prepare:async () => {},draw:() => true,destroy(){}}),
    prepare:(look,{signal}) => {signals.push(signal);return hung.promise;}});
  void hero.refresh();await until(() => signals.length===1,'first download started',5000);
  current={...fullLook,hairColor:2};void hero.refresh();await until(() => signals.length===2,'second download started',5000);
  assert.equal(signals[0].aborted,true,'the old look no longer downloads');assert.equal(signals[1].aborted,false);
  hero.destroy();assert.equal(signals[1].aborted,true);
});
// Expected: SkillAction.js:41 holdDelay is attackMT; the product caps amo at 9999 ms (odin-a0-combat.mjs hold), so a hostile or broken amo cannot freeze the body.
test('G8L-211 N15 a skill with a huge amo returns to IDLE after 9999 ms, not after amo',async () => {
  const p=await actorCase();p.send({skl:19,lv:1,amo:60000});p.draw(1300);
  assert.equal(p.draw(1300+9998).action,96,'still holding the skill action');
  assert.equal(p.draw(1300+9999).action,0,'amo is clamped to 9999');p.hero.destroy();
});
