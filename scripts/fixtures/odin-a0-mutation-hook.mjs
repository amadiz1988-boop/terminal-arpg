import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
const a0='archive/self-written/odin-a0-combat.mjs',view='archive/self-written/odin-combat-view.mjs',profile='combat-act-profile.mjs',appearance='archive/self-written/odin-a0-appearance.mjs';
// G8L-211 P1 (D31 e): the hero's facing, action and frame clock moved out of A0 into its sight entity. A judgment that left A0 is
// mutated where it now lives: the cue routing (odin-sight-view, odin-combat-view), the entity's handlers (odin-entities OdinEntity)
// and the ported Legacy statements (vendor excerpts: lookTo, attackAction, calcAnimation). The tests compare with the pinned fixture.
const entities='odin-entities.js',sight='archive/self-written/odin-sight-view.mjs',legacy='vendor/robrowser-legacy/excerpts.js';
const tabs=n => '\t'.repeat(n),lines=(...rows) => rows.join('\n');
const push="  void globalThis.roOdinScene?.then?.(view => view?.updateAppearance?.());\n";
const routed='world.onCue(cue); // the hero';
const rightNext=lines(tabs(6)+'delay: Renderer.tick + pkt.attackMT,',tabs(6)+'action: srcEntity.ACTION.READYFIGHT,',tabs(6)+'frame: 0,',tabs(6)+'repeat: true,');
const hurtNext='hurtAction(this, { attackedMT: Number(cue.next) || 0 });';
const mutations={
  cue:[view,routed,'// the hero'],
  fallback:[view,'if(painted)return;','return;'],
  weapon:[profile,'[data.attackActions.ATTACK1, data.attackActions.ATTACK2, data.attackActions.ATTACK3]','[data.attackActions.ATTACK1, data.attackActions.ATTACK1, data.attackActions.ATTACK1]'],
  speed:[entities,'Number(cue.speed) || 0, 0);','0, 0);'],
  ready:[legacy,rightNext,rightNext.replace('ACTION.READYFIGHT','ACTION.IDLE')],
  'ready-repeat':[legacy,rightNext,rightNext.replace('repeat: true','repeat: false')],
  left:[entities,"const left = cue.hand === 'left';",'const left = false;'],
  hurt:[sight,"} else if (cue.kind === 'hurt') onScreen(cue.entity)?.odinHurt?.(cue);","} else if (cue.kind === 'hurt') onScreen(cue.entity)?.odinAttack?.(null, cue);"],
  skill:[profile,'index(skillAction(job))','index(PC.IDLE)'],
  direction:[entities,'    attackLook(this, target);\n',''],
  slice:[profile,'(slice ? { frame: slice.frame, length: slice.length } : {})','{}'],
  generation:[a0,'destroyed || current!==generation','destroyed'],
  // A late look must not drop the accepted motion: here, adopting its swing must not reset the entity's action.
  'late-look':[a0,'if(swing && entity.weapon!==swing)entity.armSwing(swing);','if(swing && entity.weapon!==swing){entity.armSwing(swing);entity.setAction({action:entity.ACTION.IDLE});}'],
  // REVIEW MAJOR-1, MINOR 5, MINOR 6
  'skill-next':[entities,'action: this.ACTION.IDLE, frame: 0, repeat: true','action: this.ACTION.READYFIGHT, frame: 0, repeat: true'],
  'skill-hold':[entities,'Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400)','400'],
  'skill-floor':[entities,'Number(cue.facts?.amo) || 0), 400)','Number(cue.facts?.amo) || 0), 0)'],
  'skill-monk':[profile,'MONK_JOBS.has(job) ? PC.IDLE : PC.SKILL','PC.SKILL'],
  'skill-doram':[profile,'? PC.ATTACK2 : MONK_JOBS','? PC.SKILL : MONK_JOBS'],
  // MapEngine/Entity.js:850-856: the left-hand ATTACK of Kagerou / Oboro is decided in the attack statement now, not by the profile's attackLeft.
  'left-kagerou':[legacy,'action: useATTACK ? srcEntity.ACTION.ATTACK : srcEntity.ACTION.ATTACK3,','action: srcEntity.ACTION.ATTACK3,'],
  // REVIEW MAJOR-2 (H4, H5, lookTo state machine, idle headDir frame)
  H4:[legacy,"if (type === 'body' && ((tick / delay) | 0) >= animCount - 1) {","if (type === 'body' && ((tick / delay) | 0) >= 0) {"],
  H5:[entities,hurtNext,'hurtAction(this, { attackedMT: 0 });'],
  'hurt-relative':[entities,hurtNext,'hurtAction(this, { attackedMT: Renderer.tick + (Number(cue.next) || 0) });'],
  'look-lag':[legacy,lines(tabs(5)+'this.direction = (dir + 7) % 8;',tabs(5)+'this.headDir = 1;'),lines(tabs(5)+'this.direction = dir;',tabs(5)+'this.headDir = 0;')],
  'look-complete':[legacy,[[lines(tabs(4)+'case -3:',tabs(5)+'if (this.headDir === 2) {'),lines(tabs(4)+'case -3:',tabs(5)+'if (false) {')],
    [lines(tabs(4)+'case 3:',tabs(5)+'if (this.headDir === 1) {'),lines(tabs(4)+'case 3:',tabs(5)+'if (false) {')]]],
  'look-state':[legacy,lines(tabs(3)+'// turn head straight',tabs(3)+'this.headDir = 0;'),tabs(3)+'// turn head straight'],
  'idle-head':[legacy,'return entity.headDir;','return 0;'],
  // REVIEW MAJOR-3
  'resolver-wait':['app.js','await loadRoAssetResolver(); return window.roAssetResolver.appearanceLookAssets();','return window.roAssetResolver.appearanceLookAssets();'],
  'retry-cached':[a0,'if(!ready)pending=null;',''],
  'retry-storm':[a0,'(!look || pending || now()<retryAt)','(!look || pending)'],
  // REVIEW MAJOR-4
  'static-import':[view,"import { emptyOdinScene","import './archive/self-written/odin-a0-combat.mjs';\nimport { emptyOdinScene"],
  // REVIEW R2-MAJOR-1 self skill guard: onEntityUseSkill :1473-1476 (skill), onEntityAction :695-700 has none (plain attack)
  // G8L-211 P1: a skill cue turns no one (onEntityUseSkillToAttack:1547-1741); the mutant turns the caster toward another target.
  'self-skill-guard':[entities,lines('    setLocalClock(cue.t);','    const action = this.weapon?.skill;'),lines('    setLocalClock(cue.t);','    if (target && target !== this) this.lookTo(target.position[0], target.position[1]);','    const action = this.weapon?.skill;')],
  'self-skill-guard-all':[legacy,lines(tabs(3)+'if (dstEntity) {',tabs(4)+'srcEntity.lookTo('),lines(tabs(3)+'if (dstEntity && dstEntity !== srcEntity) {',tabs(4)+'srcEntity.lookTo(')],
  'close-import':[view,'serial===heroOpen?value?.refresh?.():false','value?.refresh?.()'],
  // A cue accepted before the module arrived reaches the hero entity whether or not A0 is there.
  'lost-cue':[view,routed,'if(hero)world.onCue(cue); // the hero'],
  // REVIEW MAJOR-5: the facing's positions are sight's: the hero's own (Legacy lookTo, Entity.js:635-636) and its target's on screen.
  A1:[legacy,lines(tabs(2)+'const x = Math.round(to_x - this.position[0]);',tabs(2)+'const y = Math.round(to_y - this.position[1]);'),
    lines(tabs(2)+'const x = Math.round(to_x - 0);',tabs(2)+'const y = Math.round(to_y - 0);')],
  A2:[sight,'const source = onScreen(cue.entity), target = onScreen(facts.t);','const source = onScreen(cue.entity), target = null;'],
  A4:['app.js',push+"  if (Array.isArray(incoming.inventory))","  if (Array.isArray(incoming.inventory))"],
  A5:['app.js',push+'  sessionStartedAt = state.startedAt;\n  sessionEndedAt = state.endedAt ?? null;\n  currentRunning = Boolean','  sessionStartedAt = state.startedAt;\n  sessionEndedAt = state.endedAt ?? null;\n  currentRunning = Boolean'],
  L3:[view,'if(!active)return Promise.resolve(false);',''],
  L4:[view,'openHero();activeSince=now();syncIdentity();void refreshHero();','openHero();activeSince=now();syncIdentity();'],
  L5:[view,'if(active)void refreshHero();}','}'],
  // REVIEW MINOR 1 store failures
  P2:[appearance,"if(!rel.includes(hash.slice(0,16)))throw Error('Odin A0 asset SHA mismatch');",''],
  P4:[appearance,"if(size>limit)throw Error('Odin A0 asset budget');",''],
  P6:[appearance,'if(!response.ok)throw Error(`Odin A0 asset HTTP ${response.status}`);',''],
  // G8L-211 survivors of #583 (REVIEW.md:94-100, :375-383)
  H9:[a0,'signature=key;const current=++generation;request?.abort();discard();','signature=key;const current=++generation;discard();'],
  H10:[a0,'reset(){generation++;request?.abort();','reset(){generation++;'],
  H13:[a0,'if(context!==ctx){actor?.destroy();context=ctx;actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}',''],
  L2:[view,'setActive(false);hero?.destroy();images.clear();','setActive(false);images.clear();'],
  P1:[appearance,"if(shield.assetKind!=='shield')throw Error('Odin offhand raw composition unavailable');",''],
  P3:[appearance,"signal?.addEventListener('abort',dispose,{once:true});",''],
  P5:[appearance,"}catch(error){signal?.removeEventListener('abort',dispose);dispose();throw error;}",'}catch(error){throw error;}'],
  N1:[view,'}).catch(() => null);','});'],
  // An identity change resets what the view holds for the old identity (and its pending cues) before the new one's first cue.
  N3:[view,'if(signature!==key) {reset();key=signature;activeSince=now();','if(signature!==key) {key=signature;'],
  // Nothing is buffered for the A0 module: it takes no cue at all. The mutant brings back a pending-module buffer replayed into the module.
  N4:[view,[['let heroTask=Promise.resolve(hero),heroOpen=0;','let heroTask=Promise.resolve(hero),heroOpen=0,heroCues=[];'],
    [routed,'if(!hero)heroCues.push(cue);world.onCue(cue); // the hero'],
    ['hero??=module.createOdinA0Hero({now,...heroOptions});','hero??=module.createOdinA0Hero({now,...heroOptions});for(const cue of heroCues)hero.onCue?.(cue);']]],
  N6:[view,'hero??=module.createOdinA0Hero','hero=module.createOdinA0Hero'],
  N10:[a0,'retryDelay*2||RETRY_MIN_MS','RETRY_MIN_MS'],
  N11:[a0,'Math.min(RETRY_MAX_MS,retryDelay*2||RETRY_MIN_MS)','(retryDelay*2||RETRY_MIN_MS)'],
  N12:[a0,'retryDelay=ready?0:','retryDelay='],
  N13:[a0,'retryAt=retryDelay=0;',''],
  N15:[entities,'Math.min(9999, Number(cue.facts?.amo) || 0)','(Number(cue.facts?.amo) || 0)'],
};
const mutation=mutations[process.env.ODIN_A0_MUTATION];
function transform(source){
  const [,before,after]=mutation;
  for(const [from,to] of Array.isArray(before)?before:[[before,after]]){
    if(!source.includes(from))throw Error('MUTATION_TOOL_ERROR: missing A0 anchor');
    source=source.replace(from,to);
  }
  return source;
}
registerHooks({load(url,context,nextLoad){
  const result=nextLoad(url,context);
  if(!mutation || !url.split('?')[0].endsWith('/'+mutation[0]))return result;
  return {...result,source:transform(String(result.source))};
}});
// app.js stays a classic script: the DOM VM fixture reads it with fs, it is never imported.
const read=fs.readFileSync;
fs.readFileSync=function(path,...args){
  const value=read.call(this,path,...args);
  return mutation && typeof value==='string' && String(path).replaceAll('\\','/').endsWith('/'+mutation[0])?transform(value):value;
};
syncBuiltinESMExports();
