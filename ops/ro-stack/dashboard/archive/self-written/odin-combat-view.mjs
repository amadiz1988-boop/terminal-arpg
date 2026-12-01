import { emptyOdinScene, reduceOdinScene, createOdinSceneOut, sampleOdinSceneInto, monsterFrame, ODIN_STAGE } from './odin-combat-scene.mjs';
import { createOdinSightView, odinSpriteScale } from './odin-sight-view.mjs';
import { combatSkillHitCues, combatSkillPacketCues } from '../../odin-skill-cues.mjs';

const MONSTERS='/ro/client/monster-actions/',MONSTER_FILE=/^[a-z0-9_-]+\.png$/i;
const fetchMonsters=async () => {const response=await fetch(`${MONSTERS}manifest.json`);if(!response.ok)throw new Error('Monster atlas unavailable');return response.json();};
const importA0=() => import('./odin-a0-combat.mjs');
// Decoded off the frame, once per kind: the first drawImage of an atlas must not pay for it.
const browserImage=url => {const image=new Image();image.src=url;return image.decode().then(() => image);};
const DEFAULT_STAGE={pxPerCell:ODIN_STAGE.mob.x,feet:ODIN_STAGE.hero.y};
// G8L-211 P1: the showcase sheet of the hero's Legacy action (PLAN §3.2; PC table EntityAction.js:159-172). A sheet is one ACT action group
// (scripts/build-ro-character-showcase.mjs groups): 'attack' is action 4 READYFIGHT, which Legacy holds between attacks (MapEngine/Entity.js:868-883);
// 'attack3' is action 11 ATTACK3, a katar's swing (EntityAction.js:94-97, WeaponAction.js:168). G8L-211 R4: 'bowAttack' is action 10 ATTACK2, the swing
// of every dagger / sword / axe / mace / rod / bow / instrument / whip / gun (DB/Jobs/WeaponAction.js value 1 -> [ATTACK1, ATTACK2, ATTACK3][1],
// EntityAction.js:96-97); it was drawn as READYFIGHT's 'attack'. ATTACK1 (action 5, bare hands) has no sheet here and keeps 'attack';
// every other action shows the stand sheet, as Legacy draws an action it cannot as IDLE (EntityRender.js:365).
const showcaseAction=entity => {
  const {action,ACTION}=entity;
  return action===ACTION.WALK?'walk':action===ACTION.SIT?'sit':action===ACTION.ATTACK3?'attack3':action===ACTION.ATTACK2?'bowAttack':action===ACTION.ATTACK1 || action===ACTION.READYFIGHT?'attack':'stand';
};

/** Presentation only: no RAF, timer, sight, game fetch, or classic side-effect import.
 * The shell calls draw with its clock; only createCombatTimeline dispatches cues. */
export function createOdinCombatView({timeline,identity,now=() => performance.now(),
  loadMonsters=fetchMonsters,loadImage=browserImage,clearDamage=() => {},hero=null,heroOptions,loadHero=importA0,sight=null,makeCanvas}={}) {
  // Optional A0 graph: imported on first open, captured once per open (a failure is that
  // open's null), so showcase, monsters and numbers never wait for or depend on it.
  // heroOpen counts closes: a refresh asked for before one is not the next open's (setActive(false) advances it).
  let heroTask=Promise.resolve(hero),heroOpen=0;
  let active=false,unsubscribe=null,scene=emptyOdinScene(),key='',actor=null,activeSince=Infinity;
  // Asked once: a failure is that open's null and the next open asks again; the good answer is one static snapshot and stays.
  let manifest=null,manifestTask=null;
  const images=new Map();
  // One frame's values, and one object each for what they are handed on in: nothing per frame (Legacy's _matrix, _vector, EntityRender.js:147-151).
  // Neither is kept: a0 draw and drawHero take position's values (...position); world.draw reads sightStage's and goes.
  const position={x:0,y:0,scale:1},sightStage={pxPerCell:0,feet:0,paintHero,heroShadow:false};
  // drawHero's one argument (it destructures it and keeps nothing): every field is written on each use, so no earlier pose shows through.
  const heroArgs={action:'stand',entity:null,start:undefined,speed:undefined,duration:undefined,x:0,y:0,scale:1};
  const frame=createOdinSceneOut();
  let ctx=null,t=0,drawHero=null,motion=null;
  // entity: the hero's own Legacy entity in sight (odin-entities OdinEntity); its action, facing and frame clock are what both drawers show.
  // No sight (the schematic composition below): no entity, the scene's motion as before.
  function paintHero(scale,entity=null) {
    position.scale=scale;
    // Optional A0 preparation never blocks the shell's authored showcase fallback.
    const painted=hero?.draw(ctx,t,position,entity)===true;
    if(painted)return;
    if(entity){
      // The fallback keeps what it is handed (review-r2 position): a pose of its own, as the schematic one below.
      heroArgs.action=showcaseAction(entity);heroArgs.entity=entity;heroArgs.start=heroArgs.speed=heroArgs.duration=undefined;
    }
    else {
      heroArgs.action=motion.action==='attack'?'attack':'stand';heroArgs.entity=null;
      heroArgs.start=motion.t;heroArgs.speed=motion.speed;heroArgs.duration=motion.until-motion.t;
    }
    heroArgs.x=position.x;heroArgs.y=position.y;heroArgs.scale=position.scale;
    drawHero?.(ctx,t,heroArgs);
  }
  const world=createOdinSightView({monsterOf:id => manifest?.monsters?.[id],imageOf:imageFor,makeCanvas});
  function reset() {scene=emptyOdinScene();hero?.reset();world.reset();clearDamage();}
  function openHero() {
    if(hero || !heroOptions)return;
    heroTask=Promise.resolve().then(loadHero).then(module => {
      hero??=module.createOdinA0Hero({now,...heroOptions});
      return hero;
    }).catch(() => null);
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
    world.onCue(cue); // the hero's action and facing are its sight entity's (P1): the A0 drawer takes no cue of its own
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
    const file=monster?.file;
    if(!file || !MONSTER_FILE.test(file))return null;
    // Keyed by the file name: the url is built once, when the atlas is first asked for, not on every frame that looks at it.
    let record=images.get(file);
    if(!record) {
      record={image:null};images.set(file,record);
      const url=MONSTERS+file;
      void Promise.resolve().then(() => loadImage(url)).then(image => {record.image=image;}).catch(() => {});
    }
    return record.image;
  }
  // stage is the shell's one scale source: pxPerCell (35/ZM) and the player's feet on its canvas.
  function draw(frameCtx,frameT,frameHero,stage=DEFAULT_STAGE) {
    if(!active || !syncIdentity())return;
    ctx=frameCtx;t=frameT;drawHero=frameHero;
    sampleOdinSceneInto(frame,scene,t,Number(actor.heroId));
    motion=frame.heroMotion;
    position.y=stage.feet;
    const view=sight?.(t);
    if(view) {
      sightStage.pxPerCell=stage.pxPerCell;sightStage.feet=stage.feet;sightStage.heroShadow=hero?.ready?.()===true;
      world.draw(ctx,t,view,sightStage);
      return;
    }
    // No sight lane in this composition: the focused monster on its schematic spot, at the one scale.
    const scale=odinSpriteScale(stage.pxPerCell,null);
    paintHero(scale);
    const monster=manifest?.monsters?.[frame.mob?.id],rect=monsterFrame(monster,frame.mobMotion,t),image=imageFor(monster);
    if(rect && image) {
      const sx=rect[0],sy=rect[1],w=rect[2],height=rect[3],ox=rect[4],oy=rect[5];ctx.save();ctx.imageSmoothingEnabled=false;
      ctx.drawImage(image,sx,sy,w,height,stage.pxPerCell-ox*scale,stage.feet-oy*scale,w*scale,height*scale);ctx.restore();
    }
    // Numbers have one outlet: damage-fx-view -> roOdinEyeDamage, on the shared timeline.
    // This view owns actor motion only; never paint another copy on the scene canvas.
  }
  function presentSkillSight(view, eye, t) {
    world.armSkillEye(eye);
    if (active) syncIdentity();
    return world.presentSkillSight(view, eye, t);
  }
  return {setActive,draw,presentSkillSight,skillHitCues:combatSkillHitCues,skillPacketCues:combatSkillPacketCues,updateAppearance:refreshHero,acceptDamageCue(cue) {
    return active && syncIdentity() && Date.parse(cue.occurredAt)+(timeline.offset() ?? 0)>=activeSince;
  },destroy(){setActive(false);hero?.destroy();images.clear();}};
}
