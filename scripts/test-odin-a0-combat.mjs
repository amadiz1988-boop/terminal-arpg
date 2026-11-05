import assert from 'node:assert/strict';
import test from 'node:test';
import { page, settle } from './fixtures/odin-combat-page.mjs';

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
  assert.equal(paints.length,1,'one incremental A0 paint per shell draw');
  assert.equal(p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.src?.includes('/showcase/')).length,0);
  available=false;await p.step(1);
  assert.ok(p.calls.some(([kind,args]) => kind==='drawImage' && args[0]?.src?.includes('/showcase/')),'unavailable A0 keeps the authored showcase');
  p.eye().destroy();
});
