import assert from 'node:assert/strict';
import test from 'node:test';
import { page, settle, SELF, MOB } from './fixtures/odin-combat-page.mjs';
import { createOdinA0Hero } from '../ops/ro-stack/dashboard/odin-a0-combat.mjs';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { appearanceCase, composeA0, deferred, heroSight, legacyHero, legacyWeapon, runAppStatePush, sightUnit, until } from './fixtures/odin-a0-case.mjs';

const fullLook={job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
// G8L-211 P1 (D31 b): A0 has no facing, action or cue of its own. The public path is the page's: combat-timeline cue -> odin-combat-view
// -> odin-sight-view onCue -> the hero's sight entity (Legacy lookTo / setAction) -> paintHero -> A0 draw -> what the actor draws.
// Every rendered millisecond is also run through roBrowserLegacy's REAL code (fixtures/odin-a0-case legacyHero, pinned fixture) with the
// same units and cues, and the actor's {action, dir, frame} must be Legacy's (pairwise). Legacy has no skill action in this slice
// (SkillAction.js is P3): after a skill only the facing, and an IDLE body's frame, are compared.
const DELTAS=[[1,1],[1,0],[1,-1],[0,1],[0,-1],[-1,1],[-1,0],[-1,-1]];
async function actorCase(look=fullLook,{target=[1,0],mobs=null,intervalMs=100}={}){
  let now=1000,sequence=0,drawn=now,skill=false;
  const frames=[],paint=[],ctx={},profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:l => l.weapon});
  const cadence=Array.from({length:104},() => ({count:6,intervalMs})),prepared=profile(1,{s:1,t:2,sk:'pc',tk:'mob'});
  const hero=createOdinA0Hero({lookOf:() => look,prepare:async () => ({cadence,profile:prepared,loader:{}}),
    createActor:() => ({prepare:async () => {},draw:s => {paint.push(s);return true;},destroy(){}})});
  // New entity facing 4 (Entity.js:303 F-DIR: PosDir dir 0 -> [4,3,2,1,0,7,6,5][0]), as the A0 default before the port.
  const units={self:sightUnit(1,'pc',10,10,{cls:look.job}),mobs:mobs??[sightUnit(2,'mob',10+target[0],10+target[1])]};
  const sight=heroSight(units),legacy=legacyHero({...units,weapon:legacyWeapon(prepared)});
  const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile});
  timeline.subscribe(cue => legacy.onCue(cue));
  const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'a0'}),now:() => now,hero,
    sight:t => sight.view(t),loadMonsters:async () => ({monsters:{}})});
  view.setActive(true);assert.equal(await hero.refresh(),true);
  function frame(t){
    now=t;const due=frames.splice(0);for(const fn of due)fn(now);
    const before=paint.length;view.draw(ctx,t,() => assert.fail('A0 is prepared: no showcase'));assert.equal(paint.length,before+1,'one A0 paint per frame');
    const ours=paint.at(-1),theirs=legacy.sample(t,6,intervalMs);
    if(!skill || ours.action===0)assert.deepEqual([ours.action,ours.dir,ours.frame],[theirs.action,theirs.dir,theirs.frame],`Legacy body at ${t}`);
    else assert.equal(ours.dir,theirs.dir,`Legacy facing at ${t}`);
    return ours;
  }
  frame(now); // the first frame puts sight's entities on screen (EntityManager.get, MapEngine/Entity.js:591-596)
  return {hero,paint,sight,legacy,timeline,send(facts={}){
    skill||=facts.skl>0;
    const event=item(++sequence,{eventType:'ATTACK_ACT',atMs,source:facts.skl>0?'rathena.clif.skill_damage':'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:432,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0,...facts}});
    timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});
  },
  // The page renders every frame: every millisecond up to t is drawn (Legacy decides on the frame it renders, EntityRender.js:350-352, :1044-1049).
  draw(t){let ours=null;if(t<=drawn)return frame(t);while(drawn<t)ours=frame(++drawn);return ours;},
  // A new sight base at the current time (every entity new, facing 4, head straight), on both sides.
  base(){sight.base(drawn);legacy.base(drawn);skill=false;}};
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
  const held=p.draw(1732);assert.deepEqual([held.action,held.frame],[40,5],'the saved next waits until its delay 1300+432 is past (EntityRender.js:350-352 delay < Date.now())');
  assert.equal(p.draw(1733).action,32,'next is READYFIGHT, never IDLE');p.hero.destroy();
});

test('F19 READYFIGHT repeats its authored ACT cadence after the shared next boundary',async () => {
  const p=await actorCase();p.send();p.draw(1300);
  assert.equal(p.draw(1733).action,32,'READYFIGHT from the first frame past 1732 (EntityRender.js:350-352)');
  assert.equal(p.draw(1833).frame,1,'READYFIGHT frame follows its own 100ms cadence, not attack speed');
  assert.equal(p.draw(2433).frame,1,'READYFIGHT loops six authored frames');p.hero.destroy();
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
  const last=p.draw(1732+800);assert.deepEqual([last.action,last.frame],[48,5],'next set at the last frame (+500) with delay 300 is taken once past +800 (EntityAction.js:82-90, EntityRender.js:350-352)');
  assert.equal(p.draw(1732+801).action,32,'6 frames x 100ms, dmo 300: last frame + attackedMT = +800, the first frame past it');p.hero.destroy();
});

test('F20 ATTACK_ACT left hand keeps playing past an early next until the body last frame',async () => {
  const p=await actorCase({...fullLook,weapon:1});p.send({dmg2:50,amo:100});p.draw(1300);
  const last=p.draw(1799);assert.equal(last.action,88);assert.equal(last.frame,4);
  const end=p.draw(1800);assert.deepEqual([end.action,end.frame],[88,5],'the frame that reaches the body last frame still shows it (EntityRender.js:1044-1052)');
  assert.equal(p.draw(1801).action,32,'RBL takes next at the last frame, EntityRender.js:1044-1049');p.hero.destroy();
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
  const end=body.draw(1800);assert.deepEqual([end.action,end.frame],[96,5],'the frame that reaches the last body frame shows it and takes next (EntityRender.js:1044-1049)');
  assert.equal(body.draw(1801).action,0,'six 100ms frames outlast amo 432');body.hero.destroy();
  const slow=await actorCase();slow.send({skl:19,lv:1,amo:1000});slow.draw(1300);
  const held=slow.draw(2299);assert.equal(held.action,96);assert.equal(held.frame,5,'frozen on the last frame while the delay runs');
  const due=slow.draw(2300);assert.deepEqual([due.action,due.frame],[96,5],'a saved next is taken only once its delay is past (EntityRender.js:350-352 delay < Date.now())');
  assert.equal(slow.draw(2301).action,0,'SkillAction.js:41 holdDelay is attackMT');slow.hero.destroy();
  const quick=await actorCase(fullLook,{intervalMs:10});quick.send({skl:19,lv:1,amo:100});quick.draw(1300);
  assert.equal(quick.draw(1700).action,96,'EntityRender.js:350-352 delay < Date.now()');assert.equal(quick.draw(1701).action,0,'SkillAction.js:41 holdDelay floor is 400');quick.hero.destroy();
});

test('F26 skill ATTACK_ACT Monk stays IDLE and Doram swings ATTACK2, as RBL default skill actions',async () => {
  for(const job of [15,4016,4070,4077,4342,4262,4038,4106,4125,4139,4127,4166,4179,4275]){
    const monk=await actorCase({...fullLook,job});monk.send({skl:19,lv:1});
    assert.equal(monk.draw(1300).action,0,`job ${job} DEFAULT_MONK`);monk.hero.destroy();
  }
  for(const job of [4217,4218,4219,4220,4308,4315]){
    const doram=await actorCase({...fullLook,job});doram.send({skl:19,lv:1});
    assert.equal(doram.draw(1300).action,80,`job ${job} DEFAULT_DORAM`);assert.equal(doram.draw(1800).action,80,'EntityRender.js:1044-1049');assert.equal(doram.draw(1801).action,0);doram.hero.destroy();
  }
});

// A target half a cell away: a monster walking in diagonally (rAthena speed 1000) stands between (10,10) and (11,11) at the hit.
const between=[sightUnit(2,'mob',10,10,{spd:1000,w:{tx:11,ty:11,t0:1000}})];
// Expected: E:/codex-task-data/g211-pr583-review/legacy-lookto-compare.log, word-for-word Legacy function; every frame also pairwise (actorCase).
for(const [x,y,body,head,second] of [[1,1,4,1,5],[1,0,5,1,6],[1,-1,6,1,7],[0,1,4,0,4],[0,-1,0,0,0],[-1,1,4,2,3],[-1,0,3,2,2],[-1,-1,2,2,1],[0,0,0,0,0],[.49,.49,0,0,0]])
  test(`F40 ATTACK_ACT lookTo delta ${x},${y}: first hit body ${body}, second hit ${second}`,async () => {
    const half=!Number.isInteger(x),place=half?{mobs:between}:{target:[x,y]};
    const p=await actorCase(fullLook,place);
    if(half){p.draw(1299);const at=p.sight.store.get(2).position;assert.ok(at[0]>10 && at[0]-10<.5 && at[1]>10 && at[1]-10<.5,`control: the target stands between cells (${at[0]},${at[1]})`);}
    p.send();
    assert.equal(p.draw(1300).dir,body,'a new entity body lags the head by one octant');p.send({},atMs);
    assert.equal(p.draw(1301).dir,second,'the next look completes the turn');p.hero.destroy();
    const skill=await actorCase(fullLook,place);skill.send({skl:19,lv:1});skill.draw(1300);
    // D31 (b): a skill cue is onEntityUseSkillToAttack:1547-1741, which turns no head: IDLE draws Legacy's headDir frame, 0 (was `head`).
    assert.equal(skill.draw(1801).frame,skill.legacy.hero.headDir,'IDLE draws the headDir frame, RBL EntityRender.js:949-958');
    assert.equal(skill.legacy.hero.headDir,0,'no skill turn');skill.hero.destroy();
    // The head an attack's lookTo leaves (onEntityAction :695,700) is what IDLE draws (EntityRender.js:949-958): after the swing a re-entry
    // of the hero (set() IDLE from st 0, excerpts.js:44; no headDir key, so the head stays) shows it.
    const look=await actorCase(fullLook,place);look.send();look.draw(1300);
    const again={e:'in',at:2000,...sightUnit(1,'pc',10,10,{cls:fullLook.job})};look.sight.event(again);look.legacy.event(again);
    const idle=look.draw(2001);assert.deepEqual([idle.action,look.legacy.hero.headDir],[0,head],'Legacy IDLE with the attack\'s head turn');
    assert.equal(idle.frame,head,'IDLE draws the headDir frame');look.hero.destroy();
  });

test('F40 ATTACK_ACT body direction follows the Legacy lookTo state machine over every 3-hit turn',async () => {
  // One monster on every neighbouring cell; each hit names the one at that delta. Legacy: the oracle hero's own lookTo (actorCase).
  const p=await actorCase(fullLook,{mobs:DELTAS.map(([x,y],n) => sightUnit(2+n,'mob',10+x,10+y))});
  const idOf=delta => 2+DELTAS.indexOf(delta);
  let t=1300;
  for(const a of DELTAS)for(const b of DELTAS)for(const c of DELTAS){
    p.base();t+=1;p.draw(t);
    assert.deepEqual([p.legacy.hero.direction,p.legacy.hero.headDir],[4,0],'Legacy new entity: facing 4, head straight (Entity.js:233, :767)');
    for(const delta of [a,b,c]){
      p.send({t:idOf(delta)});t+=1;
      assert.equal(p.draw(t).dir,p.legacy.hero.direction,`turn ${a} -> ${b} -> ${c} at ${delta}`);
    }
  }
  p.hero.destroy();
});

// The page's hero and its monster in sight (odin-combat-page: self SELF where the minimap has the player, 0,0; MOB at 1,0), through
// app.js's own roOdinSight entry (scene sight, eye sightActive / sightFrame). The hero's entity is what A0 draws (D31 b).
const pageUnits=() => ({self:sightUnit(SELF,'pc',0,0),mobs:[sightUnit(MOB,'mob',1,0)]});
function withSight(p,units=pageUnits()){const lane=heroSight(units);p.ctx.roOdinSight=lane.app;return lane;}

test('actual app A0 raw store paints cue driven weapon frame and falls back while base is pending',async () => {
  const p=page(),gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise});let view;
  p.state.character.look={...fullLook,hair:0};withSight(p);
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
  p.state.character.look={...fullLook,hair:0,weapon:2,shield:1};withSight(p);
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
  const p=page(),paints=[],units=pageUnits(),lane=withSight(p,units),legacy=legacyHero(units);
  let available=true;
  // A0's public API (D31 b): no onCue; draw is handed the hero's sight entity.
  const hero={reset(){},destroy(){},draw(ctx,t,position,entity){
    if(!available)return false;
    paints.push({t,position,entity,action:entity?.action,direction:entity?.direction});ctx.drawImage({a0:true},0,0);return true;
  }};
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:options => real.createOdinCombatView({...options,hero,loadMonsters:async () => ({monsters:{}})})};
  });
  p.timeline.subscribe(cue => legacy.onCue(cue));
  p.eye().open(false);await settle();p.send();await p.step(300);
  const last=paints.at(-1),theirs=legacy.sample(p.time(),6,100);
  assert.equal(last.entity,lane.entity(),'A0 draws the hero\'s own sight entity');
  assert.deepEqual([last.action*8,last.direction],[theirs.action,theirs.dir],'timeline must drive the A0 actor: the entity swings and faces as Legacy onEntityAction (:700, :867-883)');
  assert.ok([5,10,11].includes(last.action),'the cue is an attack');
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.a0).length,1,'one incremental A0 paint per shell draw');
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')).length,0);
  available=false;await p.step(1);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')),'unavailable A0 keeps the authored showcase');
  p.eye().destroy();
});

for(const how of ['close','destroy'])test(`eye switch invariant: after ${how} no frame, hero draw or canvas work remains`,async () => {
  const p=page(),lane=withSight(p);let draws=0;
  // The hero takes its cues through its sight entity (D31 b): what it hears is what that entity's Legacy setAction stamps (animation.tick).
  const hero={reset(){},destroy(){},draw(ctx){draws++;ctx.drawImage({a0:true},0,0);return true;}},heard=() => lane.entity().animation.tick;
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:options => real.createOdinCombatView({...options,hero,loadMonsters:async () => ({monsters:{}})})};
  });
  const baseline=p.pendingFrames(),entered=heard();
  p.eye().open(false);await settle();p.send();await p.step(300);
  assert.ok(draws>0 && p.pendingFrames()>0,'control: an open eye animates every frame');
  assert.notEqual(heard(),entered,'control: an open eye hands the cue to the hero');
  p.eye()[how]();await p.step(1000);await p.step(3000);
  assert.equal(p.pendingFrames(),baseline,"eye left no requestAnimationFrame scheduled");
  const drawn=draws,before=heard();
  for(let i=0;i<30;i++){
    p.send({},atMs+2000+i);await p.step(16);
    assert.equal(p.calls.length,0,'no canvas call in a closed frame');
  }
  assert.equal(draws,drawn,'hero never drawn while the eye is off');
  assert.equal(heard(),before,'hero receives no cues while the eye is off');
  p.eye().destroy();
});

// D31 (b): the facing is the hero entity's Legacy lookTo on sight's positions (MapEngine/Entity.js:700); minimapLive no longer decides it.
test('real app sight entity positions, not minimapLive, decide the A0 facing',{timeout:60000},async () => {
  const units={self:sightUnit(SELF,'pc',10,10),mobs:[sightUnit(MOB,'mob',11,10)]};
  const p=page(),assets=appearanceCase(),paints=[],lane=withSight(p,units),legacy=legacyHero(units);p.state.character.look={...fullLook,hair:0};
  const a=await composeA0(p,assets,{hero:{createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
  p.timeline.subscribe(cue => legacy.onCue(cue));
  const facing=() => legacy.sample(p.time(),6,100).dir,both=event => {lane.event(event);legacy.event(event);};
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.ctx.minimapLive.monsters[0]={id:MOB,x:-1,y:-1}; // the minimap disagrees with sight
  p.send();await p.step(300);
  assert.equal(paints.at(-1).dir,facing(),'self 10,10 to monster 11,10 in sight');assert.equal(facing(),5);
  both({e:'in',at:p.time(),...sightUnit(MOB,'mob',10,9)});await p.step(16);facing();p.send({},atMs+1000);await p.step(1000);
  assert.equal(paints.at(-1).dir,facing(),'a moved monster changes the look');assert.equal(facing(),7);
  p.ctx.minimapLive.playerY=5;
  both({e:'mv',at:p.time(),id:SELF,fx:10,fy:10,tx:10,ty:8,t0:p.time()});await p.step(1000);
  assert.deepEqual([...lane.entity().position.slice(0,2)],[10,8],'control: the hero walked to 10,8 (Legacy walkProcess)');facing();
  p.send({},atMs+2000);await p.step(1000);
  assert.equal(paints.at(-1).dir,facing(),'a moved self changes the look');
  p.eye().destroy();
});

for(const [name,incoming] of [['applyStateBody',{}],['applyGameEntryLeanState',{contract:'GAME_ENTRY_LEAN_STATE',uiReady:true,removed:[]}]])
  test(`real app ${name} state push prepares A0 for a look that arrives late`,{timeout:60000},async () => {
    const p=page(),assets=appearanceCase();withSight(p);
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
  p.state.character.look={...fullLook,hair:0};withSight(p);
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

// REVIEW R2-MAJOR-1 / D31 (b): a skill_damage cue is ZC_NOTIFY_SKILL, RBL Engine/MapEngine/Entity.js:1547-1741 onEntityUseSkillToAttack,
// which turns no caster (the cast turn, :1848-1849, is onEntityCastSkill: S15-B / P3). Was: a skill on another target turns (5).
test('F40 self-target skill ATTACK_ACT twice keeps the direction, a skill on another target does not turn either',async () => {
  const p=await actorCase(fullLook,{target:[1,0]});
  p.send({skl:19,lv:1,t:1});assert.equal(p.draw(1300).dir,4,'first self skill does not look anywhere');
  p.send({skl:19,lv:1,t:1});assert.equal(p.draw(1301).dir,4,'second self skill keeps the direction');p.hero.destroy();
  const other=await actorCase(fullLook,{target:[1,0]});
  other.send({skl:19,lv:1});assert.equal(other.draw(1300).dir,other.legacy.hero.direction,'Legacy facing');
  assert.equal(other.draw(1301).dir,4,'skill on a monster does not look at it');other.hero.destroy();
});
test('F40 self-target plain attack still looks, there is no src guard at Entity.js:700',async () => {
  const p=await actorCase(fullLook,{target:[1,0]});p.send({t:1});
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
// Expected: SkillAction.js:41 holdDelay is attackMT; the product caps amo at 9999 ms (odin-entities.js odinSkill hold), so a hostile or broken amo cannot freeze the body.
test('G8L-211 N15 a skill with a huge amo returns to IDLE after 9999 ms, not after amo',async () => {
  const p=await actorCase();p.send({skl:19,lv:1,amo:60000});p.draw(1300);
  assert.equal(p.draw(1300+9998).action,96,'still holding the skill action');
  assert.equal(p.draw(1300+9999).action,96,'a saved next is taken once its delay is past (EntityRender.js:350-352 delay < Date.now())');
  assert.equal(p.draw(1300+10000).action,0,'amo is clamped to 9999');p.hero.destroy();
});

// G8L-211 attack facing: ATTACK_ACT arrives while the hero still walks its last step, and sight's STOPMOVE for the same instant reaches us after
// the cue (two pushes). Legacy gets 0x88 before 0x8a (raw sight log: stop and act share one `at`, stop first), so lookTo turns from the snapped
// cell (MapEngine/Entity.js:436-454, :700). The oracle takes the stop in packet order; ours takes it late and must still face the target.
// A stop that happened AFTER the attack snaps the cell only (Legacy never turns again).
for(const [name,stopAt,applyAt,dir,head] of [['same instant, delivered after the cue',1300,0,3,2],['after the attack',1450,1449,4,2]])
  test(`F40 ATTACK_ACT while walking: stop ${name} faces the target from the stop cell`,async () => {
    const p=await actorCase(fullLook,{target:[-1,10]}),stop={e:'stop',at:stopAt,id:1,x:10,y:20};
    const walk={e:'mv',at:1000,id:1,fx:10,fy:10,tx:10,ty:20,t0:1000};
    p.sight.event(walk);p.legacy.event(walk);
    // Sight's push lands after the combat push: ours takes the stop right after the cue (the view subscribed first), not before it.
    if(stopAt<=1300){let once=true;p.timeline.subscribe(cue => {if(once && cue.kind==='motion'){once=false;p.sight.event(stop);}});}
    let last=null;
    for(let t=1001;t<=2400;t++){
      if(t===1299)p.send();
      if(t===applyAt && stopAt>1300){p.sight.event(stop);p.legacy.event(stop);}
      if(t===1299)last=p.draw(t);
      if(t===1299 && stopAt<=1300)p.legacy.event(stop); // Legacy: packet order, the stop before the act
      if(t!==1299)last=p.draw(t);
      if(t===1300)assert.equal(last.action,40,'control: the attack swings while the walk is still on');
      if(t===1450)assert.deepEqual([last.dir,p.legacy.hero.headDir],[dir,head],'Legacy facing after the stop');
    }
    assert.equal(last.dir,dir,'the end of the walk does not turn the hero back');
    assert.deepEqual([...p.sight.entity().position.slice(0,2)],[10,20],'control: stopped on the server cell');p.hero.destroy();
  });
