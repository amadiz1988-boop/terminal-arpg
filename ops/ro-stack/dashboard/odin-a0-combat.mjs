import { normalizeAppearanceLook } from './appearance-paperdoll.mjs';
import { createRawAppearanceActor } from './appearance-raw-loader.mjs';
import { prepareOdinA0Appearance } from './odin-a0-appearance.mjs';
import { DEFAULT_DIRECTION } from './combat-act-profile.mjs';

const RETRY_MIN_MS=1000,RETRY_MAX_MS=60000;

/** One prepared appearance, one timeline clock. Optional preparation cannot suppress fallback. */
export function createOdinA0Hero({lookOf,appearanceOptions,prepare=(look,options) => prepareOdinA0Appearance(look,{...appearanceOptions,...options}),positionOf=() => null,createActor=createRawAppearanceActor,now=() => performance.now()}={}) {
  let generation=0,destroyed=false,signature='',snapshot=null,pending=null,actor=null,context=null,motion=null,request=null,retryAt=0,retryDelay=0;
  let direction=DEFAULT_DIRECTION,headDir=0; // RBL Renderer/Entity/Entity.js:233, :767
  function discard(){actor?.destroy();actor=null;snapshot?.dispose?.();snapshot=null;}
  function refresh(){
    if(destroyed)return Promise.resolve(false);
    const look=normalizeAppearanceLook(lookOf?.()),key=JSON.stringify(look);
    // A failure is never final for this look: a later state push retries it. Backoff
    // stops a dead store from turning every push into a download.
    if(key===signature && (!look || pending || now()<retryAt))return pending??Promise.resolve(false);
    signature=key;const current=++generation;request?.abort();discard();
    if(!look){pending=null;return Promise.resolve(false);}
    request=new AbortController();const signal=request.signal;
    pending=Promise.resolve().then(() => prepare(look,{signal})).then(value => {
      if(destroyed || current!==generation){value?.dispose?.();return false;}
      snapshot=value??null;return snapshot!==null;
    }).catch(() => false).then(ready => {
      if(current===generation){
        retryDelay=ready?0:Math.min(RETRY_MAX_MS,retryDelay*2||RETRY_MIN_MS);retryAt=now()+retryDelay;
        if(!ready)pending=null;
      }
      return ready;
    });
    return pending;
  }
  // RBL Renderer/Entity/Entity.js:634-697 as is: the body may stay one octant behind the head.
  function lookTo(from,to){
    const x=Math.round(to.x-from.x),y=Math.round(to.y-from.y);
    const dir=x>=1?(y>=1?5:y===0?6:7):x===0?(y>=1?4:0):(y>=1?3:y===0?2:1);
    if(direction===dir){headDir=0;return;}
    const turn=((direction-dir+8)%8)-4;
    if(turn===-3 && headDir===2 || turn===3 && headDir===1){direction=dir;headDir=0;}
    else if(turn>=-3 && turn<=-1){direction=(dir+9)%8;headDir=2;}
    else if(turn>=1 && turn<=3){direction=(dir+7)%8;headDir=1;}
    else if(turn===0 && headDir===2)direction=(dir+9)%8;
    else if(turn===0 && headDir===1)direction=(dir+7)%8;
    else if(turn===0){direction=dir;headDir=0;}
    else direction=dir;
  }
  function onCue(cue,heroId){
    if(destroyed || cue.entity!==heroId || cue.late || cue.historical || !['motion','hurt','die'].includes(cue.kind))return;
    if(cue.kind==='motion'){
      // RBL Engine/MapEngine/Entity.js:1474-1476, :1848-1849: a skill turns only when dst !== src; plain attacks (:700) have no guard.
      const selfSkill=cue.action==='skill' && cue.facts?.t===heroId;
      const from=positionOf(heroId),to=positionOf(cue.facts?.t);
      if(!selfSkill && [from?.x,from?.y,to?.x,to?.y].every(Number.isFinite))lookTo(from,to);
    }
    motion=cue;
  }
  function draw(ctx,t,position={x:0,y:0}){
    const ready=snapshot;
    if(destroyed || !ready)return false;
    if(context!==ctx){actor?.destroy();context=ctx;actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    if(!actor){actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    const kind=motion?.action==='skill'?'skill':motion?.kind==='hurt'?'hurt':motion?.kind==='die'?'die':motion?.hand==='left'?'attackLeft':'attack';
    const pick=ready.profile?.motions?.[kind];
    let action=motion?Math.floor((pick?.action??44)/8)*8:0;
    const cadence=ready.cadence[action+direction],age=Math.max(0,t-(motion?.t??t));
    const count=pick?.length??cadence.count,delay=motion?.speed||cadence.intervalMs,tail=(count-1)*delay;
    let frame=Math.min(count-1,Math.floor(age/delay))+(pick?.frame??0);
    // The body takes next only at its last frame (RBL EntityRender.js:1044-1049). Attack and
    // skill delays are absolute from the action (Entity.js:878, SkillAction.js:41-52), the hurt
    // delay is relative to that last frame (Entity.js:2826, EntityAction.js:82-90).
    const hold=kind==='skill'?Math.max(Math.min(9999,Number(motion.facts?.amo)||0),400):motion?.until??0;
    const nextAt=!motion||kind==='die'?Infinity:motion.t+(kind==='hurt'?tail+(motion.next??0):Math.max(hold,tail));
    if(t>=nextAt){
      action=kind==='skill'?0:32;
      const readyCadence=ready.cadence[action+direction];
      frame=Math.floor((t-nextAt)/readyCadence.intervalMs)%readyCadence.count;
    }
    if(action===0)frame=Math.min(headDir,ready.cadence[direction].count-1); // RBL EntityRender.js:949-958
    return actor.draw({scale:.5,action,dir:direction,frame,...position})===true;
  }
  return {refresh,onCue,draw,ready:() => snapshot!==null,reset(){generation++;request?.abort();request=null;signature='';pending=null;motion=null;direction=DEFAULT_DIRECTION;headDir=0;retryAt=retryDelay=0;discard();},destroy(){if(destroyed)return;destroyed=true;generation++;request?.abort();request=null;discard();}};
}
