import assert from 'node:assert/strict';
import test from 'node:test';
import { page, settle } from './fixtures/odin-combat-page.mjs';
import { createOdinA0Hero } from '../ops/ro-stack/dashboard/odin-a0-combat.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { appearanceCase, deferred } from './fixtures/odin-a0-case.mjs';

const fullLook={job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
async function actorCase(look=fullLook,positionOf=() => null){
  let now=1000,sequence=0;
  const frames=[],paint=[],ctx={},profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:l => l.weapon});
  const cadence=Array.from({length:104},() => ({count:6,intervalMs:100}));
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

test('F15 incoming ATTACK_ACT hurt cue selects HURT action 6',async () => {
  const p=await actorCase();p.send({s:2,t:1,sk:'mob',tk:'pc',sc:1002,tc:0});p.draw(1300);
  assert.equal(p.draw(1732).action,48);p.hero.destroy();
});

test('F26 skill ATTACK_ACT selects action 12 and freezes without inventing FX or next action',async () => {
  const p=await actorCase();p.send({skl:19,lv:1});
  assert.equal(p.draw(1300).action,96);assert.equal(p.draw(2000).action,96);assert.equal(p.draw(2000).frame,5);p.hero.destroy();
});

test('F40 ATTACK_ACT uses original lookTo rounded coordinate octants',async () => {
  for(const [x,y,dir] of [[1,1,5],[1,0,6],[1,-1,7],[0,1,4],[0,0,0],[0,-1,0],[-1,1,3],[-1,0,2],[-1,-1,1],[.49,.49,0]]){
    const p=await actorCase(fullLook,id => id===1?{x:10,y:10}:{x:10+x,y:10+y});p.send();
    assert.equal(p.draw(1300).dir,dir,`target delta ${x},${y}`);p.hero.destroy();
  }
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
