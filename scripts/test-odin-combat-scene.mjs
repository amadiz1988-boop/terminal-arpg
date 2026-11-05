import assert from 'node:assert/strict';
import test from 'node:test';
import { page, numbers, heroSprites, MOB, SELF, settle } from './fixtures/odin-combat-page.mjs';
import { atMs as A, item } from './fixtures/g285-combat-frame.mjs';
import { attackActFacts } from '../ops/ro-stack/dashboard/player-combat-event.mjs';
const atlas = {monsters:{1002:{file:'poring.png',actions:Object.fromEntries(['stand','attack','hurt','die'].map((name,n) => [name,{delayMs:Array(8).fill(100),rects:Array.from({length:8},() => [[n*10,0,10,12,5,10],[n*10+1,0,11,12,5,10]])}]))}}};
async function composed(monsters=atlas) {
  const p=page();
  await p.compose(async url => {
    const real=await import(url);
    return {createOdinCombatView:o => real.createOdinCombatView({...o,loadMonsters:async () => monsters,loadImage:async url => ({monster:url})})};
  });
  assert.ok(p.eye(),'actual app must mount the eye');
  return p;
}
const body = p => heroSprites(p).find(s => s.source.includes('/body-'));
for(const mode of ['ready','pending','after-hit','failed'])for(const tail of [false,true])
  test(`timeline admission ${mode}: ${tail?'closed-period tail never replays':'new hit has exactly one number'}`,{timeout:15000},async () => {
    const p=page();let complete;
    const pending=new Promise(resolve => {complete=resolve;});
    // Public mount fault injection: the numeric sink still has the one real timeline.
    // Shell clock and occurredAt share an epoch, so the specified fallback offset is 0.
    const clock={offset:() => 0},mount=p.ctx.roOdinEye.mount;
    p.ctx.roOdinEye={mount:o => mount({...o,now:() => A+p.time()-1000,
      timeline:() => mode==='ready'?clock:mode==='failed'?Promise.reject(new Error('timeline unavailable')):pending})};
    await p.compose(async () => {throw new Error('optional actor module unavailable');});
    p.eye().open(false);await settle();
    if(tail) {
      p.eye().close();await p.step(100);
      const event=p.send({dmg:100,div:1},A+100);
      assert.equal(p.eye().acceptDamageCue(event),false,'closed window rejects immediately');
      await p.step(300);p.eye().open(false);await settle();
    } else p.send({dmg:100,div:1});
    await p.step(tail?500:800);
    assert.equal(p.damageNumbers().length,tail?0:1,'pending/failed timeline cannot bypass the acceptance window or block new hits');
    const cue={occurredAt:new Date(tail?A+100:A).toISOString()};
    assert.equal(typeof p.eye().acceptDamageCue(cue),'boolean');
    assert.equal(p.eye().acceptDamageCue(cue),!tail);
    if(mode==='after-hit') {
      complete(clock);await settle();await p.step(0);
      assert.equal(p.damageNumbers().length,tail?0:1,'late timeline completion never replays or duplicates a hit');
      assert.equal(p.eye().acceptDamageCue(cue),!tail);
    }
    if(!tail)assert.equal(p.damageNumbers()[0].dataset.damageText,'100');
    p.eye().close();
    assert.equal(p.eye().acceptDamageCue(cue),false);
    p.send({dmg:100,div:1},A+p.time()-1000);await p.step(800);
    assert.equal(p.damageNumbers().length,1,'closed eye preserves the existing LOG outlet');
    assert.equal(p.damageNumbers()[0].dataset.damageLayer,'log');
    p.eye().destroy();
  });
for(const dependency of ['manifest','image','combatLogReady'])for(const mode of ['ready','at-motion','after-hit','failed'])
  test(`async dependency ${dependency} ${mode}: actors never block shared numbers`,{timeout:15000},async () => {
    const p=page();let complete,reject;
    const pending=new Promise((yes,no) => {complete=yes;reject=no;});
    const value=dependency==='manifest'?atlas:dependency==='image'?{monster:'/ro/client/monster-actions/poring.png'}:{timeline:p.timeline};
    if(mode==='ready')complete(value);
    if(dependency==='combatLogReady')p.ctx.combatLogReady=pending;
    await p.compose(async url => {
      const real=await import(url);
      return {createOdinCombatView:o => real.createOdinCombatView({...o,
        loadMonsters:() => dependency==='manifest'?pending:atlas,
        loadImage:url => dependency==='image'?pending:{monster:url}})};
    });
    p.eye().open(false);await settle();p.send({dmg:100,div:1});await p.step(300);
    const mobs=() => p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster);
    if(mode!=='ready')assert.equal(mobs().length,0,'unresolved asset/composition cannot draw a monster');
    if(dependency!=='combatLogReady')assert.ok(body(p).source.endsWith('/body-attack.png'));
    if(mode==='at-motion')complete(value);
    if(mode==='failed')reject(new Error(`${dependency} unavailable`));
    await settle();await p.step(0);
    if(mode==='ready' || mode==='at-motion')assert.equal(mobs().length,dependency==='combatLogReady' && mode==='at-motion'?0:1,
      'a late composition subscribes only to future cues, whereas a late asset samples the existing scene');
    await p.step(500);
    assert.deepEqual(numbers(p),['100'],'the numeric sink never waits for optional actor resources');
    assert.equal(p.damageNumbers().length,1);
    if(mode==='after-hit') {
      complete(value);await settle();await p.step(0);
      assert.equal(mobs().length,dependency==='combatLogReady'?0:1,'composition starting after a hit does not replay it');
      assert.deepEqual(numbers(p),['100'],'completion cannot clear or duplicate an accepted number');
      if(dependency!=='combatLogReady')assert.equal(mobs()[0][1][1],20,'late asset samples current hurt, not stale attack');
    }
    if(mode==='failed')assert.equal(mobs().length,0);
    p.eye().close();assert.equal(p.subscriptions(),0);p.eye().destroy();
  });
test('unrelated monster tails cannot change the focused hero or monster motion',{timeout:10000},async () => {
  const p=await composed({monsters:{...atlas.monsters,1003:{...atlas.monsters[1002],file:'lunatic.png'}}});
  p.eye().open(false);await settle();
  p.send({t:MOB,amo:900});await p.step(300);
  p.send({t:MOB+1,tc:1003,amo:900},A+100);await p.step(100);
  await p.step(800); // The first monster's committed hurt arrives after focus changed.
  const mobs=p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster);
  assert.equal(mobs.length,1);assert.ok(mobs[0][1][0].monster.endsWith('/lunatic.png'));
  assert.equal(mobs[0][1][1],0,'unfocused monster hurt must not replace the focused monster stand motion');
  assert.ok(body(p).source.endsWith('/body-attack.png'),'unrelated hurt must not interrupt our PC attack');
  p.eye().destroy();
});
for(const failed of [false,true])test(`never-opened LOG survives optional scene ${failed?'failure':'completion'}`,{timeout:15000},async () => {
  const p=page();let complete;
  const pending=new Promise(resolve => {complete=resolve;});
  await p.compose(async url => {
    await pending;if(failed)throw new Error('optional actor module unavailable');
    const real=await import(url);
    return {createOdinCombatView:o => real.createOdinCombatView({...o,loadMonsters:async () => atlas,loadImage:async url => ({monster:url})})};
  });
  p.send();await p.step(800);
  const number=p.damageNumbers()[0];assert.ok(number);assert.equal(number.dataset.damageLayer,'log');
  complete();await p.ctx.roOdinScene;await p.step(0);
  assert.equal(p.damageNumbers().length,1,'optional completion must not clear a never-opened LOG number');
  assert.equal(p.damageNumbers()[0],number);assert.equal(number.dataset.damageText,'100');
  assert.equal(p.subscriptions(),0);p.eye().destroy();
});
async function optionalScene(mode) {
  const p=page();let complete;
  const pending=new Promise(resolve => {complete=resolve;});
  const load=async url => {
    if(mode==='failed')throw new Error('optional actor module unavailable');
    if(mode!=='ready')await pending;
    const real=await import(url);
    return {createOdinCombatView:o => real.createOdinCombatView({...o,loadMonsters:async () => atlas,loadImage:async url => ({monster:url})})};
  };
  await p.compose(load);
  return {p,complete:async () => {complete();await p.ctx.roOdinScene;await settle();}};
}
for(const mode of ['ready','pending-at-motion','after-hit','failed'])for(const open of [true,false])
  test(`optional scene ${mode}: ${open?'open has exactly one shared number':'closed preserves LOG'}`,{timeout:15000},async () => {
    const {p,complete}=await optionalScene(mode);p.eye().open(false);await settle();
    if(!open)p.eye().close();
    p.send({dmg:100,div:1});await p.step(300);
    if(mode==='pending-at-motion')await complete();
    await p.step(500);
    const check=() => {
      assert.equal(p.damageNumbers().length,1,'one ATTACK_ACT has exactly one numeric outlet');
      assert.equal(p.damageNumbers()[0].dataset.damageText,'100');
      assert.equal(p.damageNumbers()[0].dataset.damageLayer,open?'eye':'log');
      assert.equal(p.prefs.damageFloatsEnabled,true);
      assert.equal(p.calls.filter(([k,a]) => k==='fillText' && /^\d+$/.test(a[0])).length,0);
      if(!open)assert.equal(p.subscriptions(),0);
    };
    check();
    if(mode==='after-hit') {await complete();await p.step(0);check();}
    p.eye().destroy();
  });
for(const ready of [true,false])for(const closeFirst of [true,false])
  test(`scene disposal exactly once: ${ready?'resolved before':'resolves after'} destroy${closeFirst?' after close':''}`,{timeout:15000},async () => {
    const p=page();let disposed=0,complete;
    const scene={setActive(){},draw(){},destroy(){disposed++;}};
    const pending=new Promise(resolve => {complete=resolve;});
    await p.mountScene(ready?scene:pending);p.eye().open(false);await settle();
    if(closeFirst)p.eye().close();
    p.eye().destroy();p.eye().destroy();
    assert.equal(disposed,ready?1:0,'settled scene is disposed once; pending scene is not yet owned');
    if(!ready) {complete(scene);await settle();}
    assert.equal(disposed,1,'late completion must dispose without reactivation');
    p.eye().destroy();assert.equal(disposed,1,'repeated destroy never disposes twice');
  });
for(const mode of ['after-hit','failed'])for(const via of ['document','resize','identity'])
  test(`optional scene ${mode}: ${via} acceptance window discards tails`,{timeout:15000},async () => {
    const {p}=await optionalScene(mode);p.eye().open(false);await settle();p.send();await p.step(300);
    if(via==='document'){p.document.visibilityState='hidden';p.visibility();}
    else if(via==='resize'){p.log.offsetWidth=0;p.resize();}
    else p.state.session='two';
    await p.step(100);
    p.document.visibilityState='visible';p.log.offsetWidth=390;
    if(via==='document')p.visibility();else if(via==='resize')p.resize();
    await p.step(400);assert.deepEqual(numbers(p),[],'pre-window hit must not replay');
    p.send({},A+800);await p.step(800);assert.deepEqual(numbers(p),['100'],'new-window hit remains available');
    p.eye().destroy();
  });
test('Q2 open eye renders one number through the shared damage chain, never the scene canvas',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send();await p.step(800);
  assert.deepEqual(numbers(p),['100'],'one hit has exactly one visible numeric outlet');
  assert.equal(p.damageNumbers().length,1);
  assert.equal(p.damageNumbers()[0].dataset.damageLayer,'eye');
  assert.equal(p.damageNumbers()[0].dataset.damageEntity,String(MOB));
  assert.equal(p.damageLog.children.length,0,'no hidden duplicate LOG node while open');
  assert.equal(p.calls.filter(([k,a]) => k==='fillText' && /^\d+$/.test(a[0])).length,0);
});
test('Q2 closed eye retains LOG floats with the original preference',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.eye().close();p.send();await p.step(800);
  assert.equal(p.subscriptions(),0,'closed scene has no subscription (global numeric sink stays connected)');
  assert.deepEqual(numbers(p),[]);
  assert.equal(p.damageNumbers().length,1);
  assert.equal(p.damageNumbers()[0].dataset.damageText,'100');
  assert.equal(p.damageNumbers()[0].dataset.damageLayer,'log');
  assert.equal(p.prefs.damageFloatsEnabled,true);
});
test('reversing a closing eye resumes the same scene subscription and shared numbers',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();
  p.eye().close();assert.equal(p.subscriptions(),0);
  await p.step(200);p.eye().open();await settle();
  assert.equal(p.subscriptions(),1,'reverse-open must reactivate the scene exactly once');
  p.send({},A+200);await p.step(800);
  assert.ok(body(p));assert.deepEqual(numbers(p),['100']);
  p.eye().close();assert.equal(p.subscriptions(),0);
});
for(const [amo,step] of [[180,30],[60,10]])test(`Native speed reaches showcase frames (${amo}ms attack)`,{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send({amo});await p.step(300);
  assert.equal(body(p).sx,0);
  await p.step(step-1);assert.equal(body(p).sx,0);
  // RBL Entity.js:642: attackMT / default attackMotion 6, not the atlas's 100ms delay.
  await p.step(1);assert.equal(body(p).sx,96);
  await p.step(step);assert.equal(body(p).sx,192);
});
test('zero speed on offhand keeps the authored ACT delay',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send({amo:180,dmg2:20});await p.step(300);
  await p.step(99);assert.equal(body(p).sx,0);
  await p.step(1);assert.equal(body(p).sx,96);
});
test('actual app public composition: null look uses showcase attack and shared hit schedule', {timeout:10000}, async () => {
  const p=await composed();
  assert.equal(p.subscriptions(),0);assert.equal(p.preparations(),0);
  p.eye().open(false);await settle();
  assert.equal(p.subscriptions(),1,'open must subscribe to the existing timeline');
  p.send();await p.step(299);assert.deepEqual(numbers(p),[]);
  const before=body(p);
  await p.step(1);
  assert.ok(body(p)?.source.endsWith('/body-attack.png'),'draw actual showcase attack asset with null look');
  assert.ok(before?.source.endsWith('/body-stand.png'));
  assert.equal(p.preparations(),1,'scene opening must prepare existing showcase');
  assert.equal(body(p).sx,0);assert.equal(body(p).sy,0);
  assert.ok(p.calls.some(([k,a]) => k==='translate' && a[0]===-19 && a[1]===18),'schematic hero feet');
  assert.ok(p.calls.some(([k,a]) => k==='drawImage' && a[0]?.monster?.endsWith('/poring.png')));
  await p.step(100);assert.equal(body(p).sx,96);
  await p.step(200);assert.equal(body(p).sx,288);
  const hair=heroSprites(p).find(s => s.source.includes('/hair-'));
  assert.equal(hair.sx,96,'short attachment holds its last frame');assert.equal(hair.x,-43,'attachment follows current body anchor');
  await p.step(199);assert.deepEqual(numbers(p),[]);
  await p.step(1);assert.deepEqual(numbers(p),['100']);assert.ok(body(p).source.endsWith('/body-stand.png'));
  p.eye().close();assert.equal(p.subscriptions(),0,'closing unsubscribes immediately');
  await p.step(1);assert.deepEqual(numbers(p),[]);assert.deepEqual(heroSprites(p),[]);
});

test('occurrence spacing survives batched arrival; late frame uses cue.t rather than receipt time', {timeout:10000}, async () => {
  const p=await composed();p.eye().open(false);await settle();
  p.send({},A+200);
  await p.step(300);assert.ok(body(p)?.source.endsWith('/body-stand.png'));assert.deepEqual(numbers(p),[]);
  await p.step(399); // local 1699, scheduled 1500: age 199, frame 2 at 500/6 ms (RBL Entity.js:642).
  assert.ok(body(p)?.source.endsWith('/body-attack.png'));assert.equal(body(p).sx,192);
  await p.step(300);assert.deepEqual(numbers(p),[]);
  await p.step(1);assert.deepEqual(numbers(p),['100']);
});

for(const [name,facts,expected] of [
  ['MISS',{dmg:0},['MISS']],
  ['multi hit',{ty:8,div:2},['50','50','100']],
  ['monster attacks own PC',{s:MOB,t:SELF,sk:'mob',tk:'pc',sc:1002,tc:0,dmg:73},['73']],
])test(name,{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send(facts);
  if(name==='monster attacks own PC') {await p.step(300);assert.ok(body(p)?.source.endsWith('/body-stand.png'));assert.ok(p.calls.some(([k,a]) => k==='drawImage' && a[0]?.monster && a[1]===10));await p.step(500);}
  else await p.step(800);
  // #567 / RBL Entity.js:741-783 also renders the intermediate/final combo title.
  if(name==='multi hit') {assert.deepEqual(numbers(p),['50','50']);await p.step(199);assert.deepEqual(numbers(p),['50','50']);await p.step(1);}
  assert.deepEqual(numbers(p),expected);
  const text=p.damageNumbers().find(n => n.dataset.damageText===expected[0]);
  assert.equal(text.dataset.damageEntity,String(name==='multi hit'?MOB:SELF)); // RBL: MISS on attacker, damage on victim.
  if(name==='monster attacks own PC')assert.ok(body(p).source.endsWith('/body-stand.png'));
});

test('one engaged mob, authored hurt/death atlas frames, death removal and unrelated actors ignored',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send();await p.step(800);
  const sprites=() => p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster);
  assert.equal(sprites().length,1);assert.equal(sprites()[0][1][1],20);
  p.timeline.ingest({frameTs:A,receivedAt:1000,events:[{event:item(90,{eventType:'MONSTER_KILL',atMs:A+100,source:'rathena.mob.dead',facts:{mobId:1002,entityId:MOB}})}]});
  await p.step(199);assert.equal(sprites()[0][1][1],21);
  await p.step(1);assert.equal(sprites()[0][1][1],30);
  await p.step(1000);assert.equal(sprites().length,0);
  p.send({s:9999},A+2200);await p.step(600);assert.equal(sprites().length,0);
});

test('hidden/zero-sized/closing unsubscribe and discard queued closed-period tails, no replay',{timeout:10000},async () => {
  for(const via of ['document','resize']) {
    const p=await composed();p.eye().open(false);await settle();p.send();await p.step(300);
    if(via==='document'){p.document.visibilityState='hidden';p.visibility();}
    else {p.log.offsetWidth=0;p.resize();}
    assert.equal(p.subscriptions(),0);
    await p.step(100);p.document.visibilityState='visible';p.log.offsetWidth=390;
    if(via==='document')p.visibility();else p.resize();
    await p.step(0);
    assert.equal(p.subscriptions(),1);assert.deepEqual(numbers(p),[]);assert.ok(body(p)?.source.endsWith('/body-stand.png'));
    await p.step(400);assert.deepEqual(numbers(p),[]);
    p.eye().close();assert.equal(p.subscriptions(),0);
    await p.step(1000);p.send({},A+1800);await p.step(400);
    p.eye().open(false);await settle();await p.step(400);assert.deepEqual(numbers(p),[]);
  }
});

test('character/session reset clears combat without requiring A0 look',{timeout:10000},async () => {
  const p=await composed();p.eye().open(false);await settle();p.send();await p.step(800);assert.deepEqual(numbers(p),['100']);
  p.state.session='two';await p.step(0);assert.deepEqual(numbers(p),[]);assert.ok(body(p)?.source.endsWith('/body-stand.png'));
  p.state.character={charId:150002,look:null};await p.step(0);assert.ok(body(p)?.source.endsWith('/body-stand.png'));
  assert.equal(p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster).length,0);
});

test('switching monster retains scheduled own-PC hit and hurt without stealing focus',{timeout:10000},async () => {
  const p=await composed({monsters:{...atlas.monsters,1003:{...atlas.monsters[1002],file:'lunatic.png'}}});
  p.eye().open(false);await settle();
  p.send({s:MOB,t:SELF,sk:'mob',tk:'pc',sc:1002,tc:0,amo:432,dmg:73});
  await p.step(300); // B starts at 1300; its impact is already committed for 1732.
  p.send({t:MOB+1,tc:1003},A+100);await p.step(100);
  assert.ok(body(p).source.endsWith('/body-attack.png'));
  await p.step(331);assert.deepEqual(numbers(p),[]);
  await p.step(1);
  assert.deepEqual(numbers(p),['73'],'B still hits own PC after engaging A');
  assert.ok(body(p).source.endsWith('/body-stand.png'),'hurt interrupts the later showcase attack');
  const mobs=p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster);
  assert.equal(mobs.length,1);assert.ok(mobs[0][1][0].monster.endsWith('/lunatic.png'),'B tail must not reclaim focus');
  assert.equal(mobs[0][1][1],1,'current monster stays on its looping stand frame, not old mob hurt');
});

for(const hasSkill of [false,true])test(`monster skill stays visible with ${hasSkill?'authored skill':'attack fallback'} atlas`,{timeout:10000},async () => {
  const monster=atlas.monsters[1002],actions={...monster.actions};
  if(hasSkill)actions.skill={...actions.attack,rects:Array.from({length:8},() => [[40,0,10,12,5,10],[41,0,10,12,5,10]])};
  const p=await composed({monsters:{1002:{...monster,actions}}});p.eye().open(false);await settle();
  const event=p.send({s:MOB,t:SELF,sk:'mob',tk:'pc',sc:1002,tc:0,skl:5,lv:1,ty:8,amo:432,dmg:73},A,{source:'rathena.clif.skill_damage'});
  assert.ok(attackActFacts(event),'fixture must pass the real ATTACK_ACT skill contract');
  const mobs=() => p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.monster);
  await p.step(300);assert.equal(mobs().length,1,'legal monster skill must not hide the monster');
  assert.equal(mobs()[0][1][1],hasSkill?40:10);
  await p.step(100);assert.equal(mobs().length,1);assert.equal(mobs()[0][1][1],hasSkill?41:11);
  await p.step(332);assert.deepEqual(numbers(p),['73']);assert.equal(mobs().length,1);
});

for(const missing of ['body','hair'])test(`scene retains required showcase ${missing} guard`,{timeout:10000},async () => {
  const p=await composed();p.failedImages.add(`/ro/client/showcase/${missing}-attack.png`);p.eye().open(false);await settle();p.send();await p.step(300);
  assert.deepEqual(heroSprites(p),[]);assert.ok(p.calls.some(([k,a]) => k==='fillText' && String(a[0]).includes('外觀')));
});
