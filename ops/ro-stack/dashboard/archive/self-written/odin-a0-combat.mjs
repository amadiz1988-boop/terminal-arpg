import { normalizeAppearanceLook } from '../../appearance-paperdoll.mjs';
import { createRawAppearanceActor } from '../../appearance-raw-loader.mjs';
import { prepareOdinA0Appearance } from './odin-a0-appearance.mjs';

const RETRY_MIN_MS=1000,RETRY_MAX_MS=60000;
const ATTACKS=[5,10,11]; // EntityAction.js:102 [ATTACK1, ATTACK2, ATTACK3][DB.getWeaponAction(...)]
const NO_STATE=Object.freeze({}); // actor.update's argument when only its answer (prepared, not destroyed) is read: draw is given the whole state
// The look's swing as DB answers it (odin-rbl-adapter DB): combat-act-profile's motions are its WeaponAction / AttackSlice / skill rows.
const swings=new WeakMap();
function swingOf(ready){
  const motions=ready.profile?.motions,attack=motions?.attack,skill=motions?.skill;
  if(!attack || !skill)return null; // a profile without both swings arms nothing: DB.getWeaponAction answers 0, no skill action
  if(!swings.has(ready)){
    swings.set(ready,Object.freeze({attack:Math.max(0,ATTACKS.indexOf(Math.floor(attack.action/8))),
      slice:attack.length?Object.freeze({frame:attack.frame??0,length:attack.length}):null,skill:Math.floor(skill.action/8)}));
  }
  return swings.get(ready);
}

/** One prepared appearance, drawn as the hero's own Legacy entity stands. Optional preparation cannot suppress fallback.
 * G8L-211 P1: action, facing and frame are the entity's (odin-entities OdinEntity: Legacy setAction / lookTo / walkTo / calcAnimation);
 * this module keeps none of them. */
export function createOdinA0Hero({lookOf,profileOf=() => null,appearanceOptions,prepare=(look,options) => prepareOdinA0Appearance(look,{...appearanceOptions,...options}),createActor=createRawAppearanceActor,now=() => performance.now()}={}) {
  // actor.draw's one argument, rewritten per call (it reads it and keeps nothing): the position's own x, y and scale ride on it as the spread gave them.
  const drawArgs={scale:.5,action:0,dir:0,frame:0,x:0,y:0};
  let generation=0,destroyed=false,signature='',snapshot=null,pending=null,actor=null,context=null,request=null,retryAt=0,retryDelay=0;
  // G8L-211 R2: a look A0 does not draw (or not yet) still swings as its weapon says. Legacy sets entity.weapon from the look whatever
  // body is drawn (EntityView.js weapon setter) and setAction asks DB.getWeaponAction of it (EntityAction.js:94-97): a katar is ATTACK3.
  // profileOf(): the shell's combat-act-profile of the hero (the one the timeline's cues already use); kept per look, asked again while null.
  let lookKey='',lookReady=null;
  function lookSwing(){
    const key=JSON.stringify(lookOf?.() ?? null);
    if(key!==lookKey || !lookReady){lookKey=key;let profile=null;try{profile=profileOf();}catch{}lookReady=profile?{profile}:null;} // optional: never stops the fallback
    return lookReady && swingOf(lookReady);
  }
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
  // EntityRender.js:796-800: ACT action = action * 8 + (Camera.direction + direction) % 8, an action it cannot draw as IDLE (:365);
  // the frame is calcAnimation's for that action's frame count and delay. No entity (no sight): nothing to draw, the showcase stands in.
  function draw(ctx,t,position={x:0,y:0},entity=null){
    const ready=snapshot;
    if(destroyed || !entity)return false;
    const swing=ready?swingOf(ready):lookSwing();
    if(swing && entity.weapon!==swing)entity.armSwing(swing);
    if(!ready)return false;
    if(context!==ctx){actor?.destroy();context=ctx;actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    if(!actor){actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    // Legacy takes a layer's frame only for a body it draws (EntityRender.js:796-800 after the sprite and act are there): calcAnimation may
    // take the action's next at its last frame, so an actor with nothing prepared yet (update's answer, appearance-raw-loader) leaves the
    // entity's animation to the drawer that does draw it, the showcase.
    if(actor.update && !actor.update(NO_STATE))return false;
    const dir=entity.direction,action=entity.action*8; // Legacy keeps direction in 0..7, and setAction turns -1 into IDLE (EntityAction.js:121)
    const cadence=ready.cadence[action+dir] ?? ready.cadence[dir];
    const frame=entity.odinFrame(cadence.count,cadence.intervalMs,'body',t);
    drawArgs.action=ready.cadence[action+dir]?action:0;drawArgs.dir=dir;drawArgs.frame=frame;
    drawArgs.x=position.x;drawArgs.y=position.y;drawArgs.scale='scale' in position?position.scale:.5;
    return actor.draw(drawArgs)===true;
  }
  return {refresh,draw,ready:() => snapshot!==null,reset(){generation++;request?.abort();request=null;signature='';pending=null;retryAt=retryDelay=0;discard();},destroy(){if(destroyed)return;destroyed=true;generation++;request?.abort();request=null;discard();}};
}
