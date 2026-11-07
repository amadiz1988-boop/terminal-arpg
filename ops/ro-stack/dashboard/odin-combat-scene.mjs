// Pure cue -> scene. ATTACK_ACT has no coordinates: without a sight lane the player stands on the world origin
// and the monster one cell beside it (17.5 = pxPerCell at ZM 2). All t values are the shared timeline's local clock.
export const ODIN_STAGE = Object.freeze({hero:{x:0,y:18},mob:{x:17.5,y:18},numberLife:900,deathLife:1000});
export const liveOdinCue = cue => Number.isFinite(cue?.t) && Number.isFinite(Date.parse(cue.occurredAt)) && !cue.historical && !cue.late;
export function emptyOdinScene() { return {mob:null,heroMotion:null,mobMotion:null,hits:[]}; }
export function reduceOdinScene(state,cue,heroId) {
  if (!liveOdinCue(cue)) return state;
  const f=cue.facts;
  if (cue.kind==='die') {
    if (state.mob?.entity!==cue.entity) return state;
    return {...state,mobMotion:{action:'die',t:cue.t,until:cue.t+ODIN_STAGE.deathLife}};
  }
  const mob=f?.sk==='pc' && f.s===heroId && f.tk==='mob' ? {entity:f.t,id:f.tc}
    : f?.tk==='pc' && f.t===heroId && f.sk==='mob' ? {entity:f.s,id:f.sc} : null;
  if (!mob || !['motion','hurt','hit'].includes(cue.kind)) return state;
  // Focus follows new motions, but committed hits/hurts on our PC survive a switch.
  if (state.mob?.entity!==mob.entity) {
    if (cue.kind==='motion') state={...state,mob,mobMotion:null,hits:state.hits.filter(h => h.entity===heroId)};
    else if (cue.entity!==heroId) return state;
  }
  if (cue.kind==='hit') return {...state,hits:[...state.hits.slice(-31),{t:cue.t,entity:cue.entity,text:cue.damage===0?'MISS':String(cue.damage),segment:cue.segment}]};
  const motion={action:cue.action,speed:cue.speed,t:cue.t,until:cue.t+(cue.until ?? cue.next ?? f.amo ?? 500)};
  return {...state,[cue.entity===heroId?'heroMotion':'mobMotion']:motion};
}
export function sampleOdinScene(state,t,heroId) {
  const motion=(m) => m && t>=m.t && t<m.until ? m : {action:'stand',t:m?.until ?? 0};
  const dead=state.mobMotion?.action==='die';
  const mob=dead && t>=state.mobMotion.until ? null : state.mob;
  return {mob,heroMotion:motion(state.heroMotion),mobMotion:motion(state.mobMotion),
    hits:state.hits.filter(h => t>=h.t && t-h.t<ODIN_STAGE.numberLife).map(h => ({...h,
      x:h.entity===heroId?ODIN_STAGE.hero.x:ODIN_STAGE.mob.x,y:-18-(t-h.t)*0.025,alpha:1-(t-h.t)/ODIN_STAGE.numberLife}))};
}
// EntityRender.js:49 WALK_STEP_SIZE*.37*4*25: cells walked to the frames of a walk.
const WALK_DIST_TO_MOTION=4.6*0.37*4*25;
// D2 builder schema is rects[direction][frame], delayMs[direction]. Freeze non-idle actions.
// EntityRender.js:976-1042 calcAnimation: a walk goes by the distance walked; play:false stays on frame; length and frame cut a slice of the row.
export function monsterFrame(monster,motion,t,dir=2) {
  const action=monster?.actions?.[motion.action] ?? (motion.action==='skill' ? monster?.actions?.attack : null);
  const frames=action?.rects?.[dir];
  if (!frames) return null;
  if (motion.dist!==undefined) return frames[Math.floor(motion.dist*WALK_DIST_TO_MOTION/(action.delayMs?.[dir] || 1))%frames.length] ?? null;
  const count=motion.length || frames.length;
  const n=motion.play===false?0:Math.floor(Math.max(0,t-motion.t)/Math.max(1,motion.speed || action.delayMs?.[dir] || 100));
  const repeat=motion.repeat ?? motion.action==='stand';
  return frames[((repeat?n%count:Math.min(n,count-1))+(motion.frame || 0))%frames.length] ?? null;
}
