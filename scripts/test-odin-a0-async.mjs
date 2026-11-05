import assert from 'node:assert/strict';
import test from 'node:test';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { appearanceCase, deferred } from './fixtures/odin-a0-case.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { settle } from './fixtures/odin-combat-page.mjs';

const look={job:0,hair:0,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
for(const dependency of ['look','lookApi','root','shard','bodySPR','bodyACT','base'])for(const timing of ['ready','later-start','midflight','failed'])
  test(`M58 ${dependency} ${timing}: public timeline keeps showcase until atomic A0 readiness`,{timeout:15000},async () => {
    const gate=deferred(),assets=appearanceCase({dependency,gate:gate.promise});
    let current=timing==='later-start'||dependency==='look'&&timing!=='ready'?null:{...look},now=1000,fallback=0;
    const frames=[],paints=[],ctx={};
    const profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0});
    const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile});
    const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'one'}),now:() => now,
      loadMonsters:async () => ({monsters:{}}),heroOptions:{lookOf:() => current,appearanceOptions:assets.appearanceOptions,
        createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
    const draw=() => view.draw(ctx,now,() => {fallback++;});
    if(timing==='ready')gate.resolve();
    view.setActive(true);
    if(timing==='ready')assert.equal(await view.updateAppearance(),true);
    const event=item(1,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}});
    timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});now=1300;
    for(const fn of frames.splice(0))fn(now);draw();
    if(timing!=='ready'){assert.ok(fallback>0);assert.equal(paints.length,0);}
    if(timing==='failed'){
      if(dependency!=='look')gate.reject(Error('fixture dependency failure'));
      assert.equal(await view.updateAppearance(),false);draw();assert.equal(paints.length,0);
    }else{
      current={...look};const task=view.updateAppearance();gate.resolve();
      assert.equal(await task,true);await settle();now=1400;draw();
      assert.equal(paints.at(-1)?.action,40,'late readiness samples the accepted cue, not an idle replacement');
      assert.equal(typeof view.acceptDamageCue({occurredAt:new Date(atMs).toISOString()}),'boolean');
      const before=fallback;draw();assert.equal(fallback,before,'successful A0 must not double paint showcase');
    }
    view.destroy();assert.equal(view.acceptDamageCue({occurredAt:new Date(atMs).toISOString()}),false);
    assert.ok(assets.loaders.every(loader => loader.disposed===1));
  });
