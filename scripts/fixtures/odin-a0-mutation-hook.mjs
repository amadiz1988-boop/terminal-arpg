import { registerHooks } from 'node:module';
const mutations={
  cue:['odin-combat-view.mjs','    hero?.onCue(cue,Number(actor.heroId));',''],
  fallback:['odin-combat-view.mjs','if(!painted)drawHero?.','if(false)drawHero?.'],
  weapon:['combat-act-profile.mjs','[data.attackActions.ATTACK1, data.attackActions.ATTACK2, data.attackActions.ATTACK3]','[data.attackActions.ATTACK1, data.attackActions.ATTACK1, data.attackActions.ATTACK1]'],
  speed:['odin-a0-combat.mjs','motion?.speed||cadence.intervalMs','cadence.intervalMs'],
  ready:['odin-a0-combat.mjs','action=32;const readyCadence','action=0;const readyCadence'],
  'ready-repeat':['odin-a0-combat.mjs','frame=Math.floor((t-nextAt)/readyCadence.intervalMs)%readyCadence.count;','frame=0;'],
  left:['odin-a0-combat.mjs',"motion?.hand==='left'?'attackLeft':'attack'","false?'attackLeft':'attack'"],
  hurt:['odin-a0-combat.mjs',"motion?.kind==='hurt'?'hurt'","motion?.kind==='hurt'?'attack'"],
  skill:['odin-a0-combat.mjs','{action:96}','{action:0}'],
  direction:['odin-a0-combat.mjs','motion={...cue,dir};','motion={...cue,dir:4};'],
  slice:['combat-act-profile.mjs','(slice ? { frame: slice.frame, length: slice.length } : {})','{}'],
  generation:['odin-a0-combat.mjs','destroyed || current!==generation','destroyed'],
  'late-look':['odin-a0-combat.mjs','request?.abort();discard();','request?.abort();discard();motion=null;'],
};
const mutation=mutations[process.env.ODIN_A0_MUTATION];
registerHooks({load(url,context,nextLoad){
  const result=nextLoad(url,context);
  if(!mutation || !url.endsWith('/'+mutation[0]))return result;
  const source=String(result.source),[,before,after]=mutation;
  if(!source.includes(before))throw Error('MUTATION_TOOL_ERROR: missing A0 anchor');
  return {...result,source:source.replace(before,after)};
}});
