import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
const a0='odin-a0-combat.mjs',view='odin-combat-view.mjs',profile='combat-act-profile.mjs',appearance='odin-a0-appearance.mjs';
const push="  void globalThis.roOdinScene?.then?.(view => view?.updateAppearance?.());\n";
const mutations={
  cue:[view,'    hero?.onCue(cue,Number(actor.heroId));',''],
  fallback:[view,'if(!painted)drawHero?.','if(false)drawHero?.'],
  weapon:[profile,'[data.attackActions.ATTACK1, data.attackActions.ATTACK2, data.attackActions.ATTACK3]','[data.attackActions.ATTACK1, data.attackActions.ATTACK1, data.attackActions.ATTACK1]'],
  speed:[a0,'motion?.speed||cadence.intervalMs','cadence.intervalMs'],
  ready:[a0,"action=kind==='skill'?0:32;",'action=0;'],
  'ready-repeat':[a0,'frame=Math.floor((t-nextAt)/readyCadence.intervalMs)%readyCadence.count;','frame=0;'],
  left:[a0,"motion?.hand==='left'?'attackLeft':'attack'","false?'attackLeft':'attack'"],
  hurt:[a0,"motion?.kind==='hurt'?'hurt'","motion?.kind==='hurt'?'attack'"],
  skill:[profile,'index(skillAction(job))','index(PC.IDLE)'],
  direction:[a0,'every(Number.isFinite))lookTo(from,to);','every(Number.isFinite)){}'],
  slice:[profile,'(slice ? { frame: slice.frame, length: slice.length } : {})','{}'],
  generation:[a0,'destroyed || current!==generation','destroyed'],
  'late-look':[a0,'request?.abort();discard();','request?.abort();discard();motion=null;'],
  // REVIEW MAJOR-1, MINOR 5, MINOR 6
  'skill-next':[a0,"action=kind==='skill'?0:32;",'action=32;'],
  'skill-hold':[a0,'Math.max(Math.min(9999,Number(motion.facts?.amo)||0),400)','400'],
  'skill-floor':[a0,'Number(motion.facts?.amo)||0),400)','Number(motion.facts?.amo)||0),0)'],
  'skill-monk':[profile,'MONK_JOBS.has(job) ? PC.IDLE : PC.SKILL','PC.SKILL'],
  'skill-doram':[profile,'? PC.ATTACK2 : MONK_JOBS','? PC.SKILL : MONK_JOBS'],
  'left-kagerou':[profile,'LEFT_ATTACK_JOBS.has(job) ? swing : ',''],
  // REVIEW MAJOR-2 (H4, H5, lookTo state machine, idle headDir frame)
  H4:[a0,'Math.max(hold,tail)','hold'],
  H5:[a0,"kind==='hurt'?tail+(motion.next??0)","kind==='hurt'?tail"],
  'hurt-relative':[a0,"kind==='hurt'?tail+(motion.next??0)","kind==='hurt'?Math.max(tail,motion.next??0)"],
  'look-lag':[a0,'else if(turn>=1 && turn<=3){direction=(dir+7)%8;headDir=1;}','else if(turn>=1 && turn<=3){direction=dir;headDir=0;}'],
  'look-complete':[a0,'if(turn===-3 && headDir===2 || turn===3 && headDir===1){direction=dir;headDir=0;}','if(false){}'],
  'look-state':[a0,'if(direction===dir){headDir=0;return;}','if(direction===dir){return;}'],
  'idle-head':[a0,'if(action===0)frame=Math.min(headDir,ready.cadence[direction].count-1);',''],
  // REVIEW MAJOR-3
  'resolver-wait':['app.js','await loadRoAssetResolver(); return window.roAssetResolver.appearanceLookAssets();','return window.roAssetResolver.appearanceLookAssets();'],
  'retry-cached':[a0,'if(!ready)pending=null;',''],
  'retry-storm':[a0,'(!look || pending || now()<retryAt)','(!look || pending)'],
  // REVIEW MAJOR-4
  'static-import':[view,"import { emptyOdinScene","import './odin-a0-combat.mjs';\nimport { emptyOdinScene"],
  // REVIEW R2-MAJOR-1 self skill guard
  'self-skill-guard':[a0,"const selfSkill=cue.action==='skill' && cue.facts?.t===heroId;",'const selfSkill=false;'],
  'self-skill-guard-all':[a0,"const selfSkill=cue.action==='skill' && cue.facts?.t===heroId;",'const selfSkill=cue.facts?.t===heroId;'],
  'close-import':[view,'serial===heroOpen?value?.refresh?.():false','value?.refresh?.()'],
  'lost-cue':[view,'if(serial===heroOpen)for(const cue of heroCues)hero.onCue(cue,Number(actor?.heroId));',''],
  // REVIEW MAJOR-5
  A1:['app.js','return minimapLive && { x: minimapLive.playerX, y: minimapLive.playerY };','return null;'],
  A2:['app.js','return minimapLive?.monsters?.find(monster => Number(monster.id) === Number(id)) ?? null;','return null;'],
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
  N1:[view,'.catch(() => null).finally(','.finally('],
  N3:[view,'heroCues&&=[];',''],
  N4:[view,'if(!hero && heroCues?.push(cue)>64)heroCues.shift();','if(!hero)heroCues?.push(cue);'],
  N5:[view,'if(serial===heroOpen)for(const cue of heroCues)','for(const cue of heroCues??[])'],
  N6:[view,'hero??=module.createOdinA0Hero','hero=module.createOdinA0Hero'],
  N9:[view,'.finally(() => {if(serial===heroOpen)heroCues=null;})',''],
  N10:[a0,'retryDelay*2||RETRY_MIN_MS','RETRY_MIN_MS'],
  N11:[a0,'Math.min(RETRY_MAX_MS,retryDelay*2||RETRY_MIN_MS)','(retryDelay*2||RETRY_MIN_MS)'],
  N12:[a0,'retryDelay=ready?0:','retryDelay='],
  N13:[a0,'retryAt=retryDelay=0;',''],
  N15:[a0,'Math.min(9999,Number(motion.facts?.amo)||0)','(Number(motion.facts?.amo)||0)'],
};
const mutation=mutations[process.env.ODIN_A0_MUTATION];
function transform(source){
  const [,before,after]=mutation;
  if(!source.includes(before))throw Error('MUTATION_TOOL_ERROR: missing A0 anchor');
  return source.replace(before,after);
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
