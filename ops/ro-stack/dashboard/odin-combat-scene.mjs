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
// The one answer a frame is written into (Legacy keeps one _matrix/_vector, EntityRender.js:147-151): nothing is built per frame.
// hits only grows (entries are reused, count says how many are live); the two stand poses are the answer's own, rewritten in place.
export function createOdinSceneOut() {
  return {mob:null,heroMotion:null,mobMotion:null,hits:[],count:0,heroStand:{action:'stand',t:0},mobStand:{action:'stand',t:0}};
}
function standInto(stand,m) { stand.t=m?.until ?? 0; return stand; }
export function sampleOdinSceneInto(out,state,t,heroId) {
  const hm=state.heroMotion,mm=state.mobMotion;
  const dead=mm?.action==='die';
  out.mob=dead && t>=mm.until ? null : state.mob;
  out.heroMotion=hm && t>=hm.t && t<hm.until ? hm : standInto(out.heroStand,hm);
  out.mobMotion=mm && t>=mm.t && t<mm.until ? mm : standInto(out.mobStand,mm);
  const hits=state.hits,list=out.hits;let n=0;
  for(let i=0;i<hits.length;i++) {
    const h=hits[i];
    if(!(t>=h.t && t-h.t<ODIN_STAGE.numberLife))continue;
    const o=list[n] ??= {t:0,entity:0,text:'',segment:0,x:0,y:0,alpha:0};
    o.t=h.t;o.entity=h.entity;o.text=h.text;o.segment=h.segment;
    o.x=h.entity===heroId?ODIN_STAGE.hero.x:ODIN_STAGE.mob.x;o.y=-18-(t-h.t)*0.025;o.alpha=1-(t-h.t)/ODIN_STAGE.numberLife;
    n++;
  }
  out.count=n;
  return out;
}
// The copying entry (kept for callers that keep what they are handed): a fresh answer, hits cut to the live ones.
export function sampleOdinScene(state,t,heroId) {
  const out=sampleOdinSceneInto(createOdinSceneOut(),state,t,heroId);
  out.hits.length=out.count;
  return {mob:out.mob,heroMotion:out.heroMotion,mobMotion:out.mobMotion,hits:out.hits};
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
