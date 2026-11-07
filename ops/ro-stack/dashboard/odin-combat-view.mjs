import { emptyOdinScene, reduceOdinScene, sampleOdinScene, monsterFrame, ODIN_STAGE } from './odin-combat-scene.mjs';
import { createOdinSightView, odinSpriteScale } from './odin-sight-view.mjs';

const MONSTERS='/ro/client/monster-actions/';
const fetchMonsters=async () => {const response=await fetch(`${MONSTERS}manifest.json`);if(!response.ok)throw new Error('Monster atlas unavailable');return response.json();};
const importA0=() => import('./odin-a0-combat.mjs');
// Decoded off the frame, once per kind: the first drawImage of an atlas must not pay for it.
const browserImage=url => {const image=new Image();image.src=url;return image.decode().then(() => image);};
const DEFAULT_STAGE={pxPerCell:ODIN_STAGE.mob.x,feet:ODIN_STAGE.hero.y};

/** Presentation only: no RAF, timer, sight, game fetch, or classic side-effect import.
 * The shell calls draw with its clock; only createCombatTimeline dispatches cues. */
export function createOdinCombatView({timeline,identity,now=() => performance.now(),
  loadMonsters=fetchMonsters,loadImage=browserImage,clearDamage=() => {},hero=null,heroOptions,loadHero=importA0,sight=null,makeCanvas}={}) {
  // Optional A0 graph: imported on first open, captured once per open (a failure is that
  // open's null), so showcase, monsters and numbers never wait for or depend on it.
  let heroTask=Promise.resolve(hero),heroOpen=0,heroCues=null;
  let active=false,unsubscribe=null,scene=emptyOdinScene(),key='',actor=null,activeSince=Infinity;
  // Asked once: a failure is that open's null and the next open asks again; the good answer is one static snapshot and stays.
  let manifest=null,manifestTask=null,seen=null;
  const images=new Map();
  // One frame's values, and one object each for what they are handed on in: nothing per frame (Legacy's _matrix, _vector, EntityRender.js:147-151).
  // Neither is kept: a0 draw and drawHero take position's values (...position); world.draw reads sightStage's and goes.
  const position={x:0,y:0,scale:1},sightStage={pxPerCell:0,feet:0,paintHero,heroShadow:false};
  let paintContext=null,paintTime=0,paintFallback=null,paintMotion=null;
  function paintHero(scale) {
    position.scale=scale;
    // Optional A0 preparation never blocks the shell's authored showcase fallback.
    const painted=hero?.draw(paintContext,paintTime,position)===true;
    if(!painted)paintFallback?.(paintContext,paintTime,{action:paintMotion.action==='attack'?'attack':'stand',start:paintMotion.t,speed:paintMotion.speed,duration:paintMotion.until-paintMotion.t,...position});
  }
  const world=createOdinSightView({monsterOf:id => manifest?.monsters?.[id],imageOf:imageFor,makeCanvas});
  const seenAt=id => {const entity=seen?.find(e => e.id===id);return entity?{x:entity.x,y:entity.y}:null;};
  function reset() {scene=emptyOdinScene();heroCues&&=[];hero?.reset();world.reset();seen=null;clearDamage();}
  function openHero() {
    const serial=++heroOpen;
    heroCues=hero || !heroOptions?null:[];
    if(!heroCues)return;
    heroTask=Promise.resolve().then(loadHero).then(module => {
      hero??=module.createOdinA0Hero({now,...heroOptions,positionOf:id => seenAt(id) ?? heroOptions.positionOf?.(id) ?? null});
      if(serial===heroOpen)for(const cue of heroCues)hero.onCue(cue,Number(actor?.heroId));
      return hero;
    }).catch(() => null).finally(() => {if(serial===heroOpen)heroCues=null;});
  }
  function refreshHero() {
    if(!active)return Promise.resolve(false);
    const serial=heroOpen;
    return heroTask.then(value => serial===heroOpen?value?.refresh?.():false).then(ready => ready===true,() => false);
  }
  function syncIdentity() {
    const next=identity(),signature=JSON.stringify([next?.charId,next?.session,next?.heroId]);
    if(signature!==key) {reset();key=signature;activeSince=now();if(active)void refreshHero();}
    actor=next;
    return Number(next?.charId)>0 && Number(next?.heroId)>0;
  }
  function onCue(cue) {
    if(!active || !syncIdentity())return;
    // occurredAt is server occurrence; the ONE timeline supplies the offset. Ignore
    // events that happened while closed/hidden, even if a later hit is still queued.
    if(Date.parse(cue.occurredAt)+(timeline.offset() ?? 0)<activeSince)return;
    scene=reduceOdinScene(scene,cue,Number(actor.heroId));
    if(!hero && heroCues?.push(cue)>64)heroCues.shift(); // accepted before the optional module arrived
    hero?.onCue(cue,Number(actor.heroId));
    world.onCue(cue);
  }
  function setActive(value) {
    value=Boolean(value);
    if(active===value)return;
    active=value;
    if(!active) {heroOpen++;unsubscribe?.();unsubscribe=null;reset();activeSince=Infinity;images.clear();world.close();return;}
    openHero();activeSince=now();syncIdentity();void refreshHero();
    unsubscribe=timeline.subscribe(onCue);
    (manifestTask??=Promise.resolve().then(loadMonsters)).then(value => {manifest=value;},() => {manifestTask=null;});
  }
  function imageFor(monster) {
    if(!monster?.file || !/^[a-z0-9_-]+\.png$/i.test(monster.file))return null;
    const url=MONSTERS+monster.file;
    if(!images.has(url)) {
      const record={image:null};images.set(url,record);
      void Promise.resolve().then(() => loadImage(url)).then(image => {record.image=image;}).catch(() => {});
    }
    return images.get(url).image;
  }
  // stage is the shell's one scale source: pxPerCell (35/ZM) and the player's feet on its canvas.
  function draw(ctx,t,drawHero,stage=DEFAULT_STAGE) {
    if(!active || !syncIdentity())return;
    const frame=sampleOdinScene(scene,t,Number(actor.heroId));
    paintContext=ctx;paintTime=t;paintFallback=drawHero;paintMotion=frame.heroMotion;
    position.y=stage.feet;
    const view=sight?.(t);
    if(view) {
      seen=view.entities;
      sightStage.pxPerCell=stage.pxPerCell;sightStage.feet=stage.feet;sightStage.heroShadow=hero?.ready?.()===true;
      world.draw(ctx,t,view,sightStage);
      return;
    }
    // No sight lane in this composition: the focused monster on its schematic spot, at the one scale.
    const scale=odinSpriteScale(stage.pxPerCell,null);
    paintHero(scale);
    const monster=manifest?.monsters?.[frame.mob?.id],rect=monsterFrame(monster,frame.mobMotion,t),image=imageFor(monster);
    if(rect && image) {
      const [sx,sy,w,height,ox,oy]=rect;ctx.save();ctx.imageSmoothingEnabled=false;
      ctx.drawImage(image,sx,sy,w,height,stage.pxPerCell-ox*scale,stage.feet-oy*scale,w*scale,height*scale);ctx.restore();
    }
    // Numbers have one outlet: damage-fx-view -> roOdinEyeDamage, on the shared timeline.
    // This view owns actor motion only; never paint another copy on the scene canvas.
  }
  return {setActive,draw,updateAppearance:refreshHero,acceptDamageCue(cue) {
    return active && syncIdentity() && Date.parse(cue.occurredAt)+(timeline.offset() ?? 0)>=activeSince;
  },destroy(){setActive(false);hero?.destroy();images.clear();}};
}
