// G8L-211 S11-B R2: run alone by test-odin-sight-view-survivors, since every other test file has the ground already: the view imports no ground, and a frame without it throws nothing. Prints one JSON line of what it saw.
const {createOdinSightView} = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
const out = {atImport:globalThis.roOdinGround !== undefined, thrown:null, heroes:0, drawnWithout:0};
let draws = 0, last = null;
const ctx = new Proxy({}, {get: (_, key) => key === 'drawImage' ? (...args) => { draws += 1; last = args; } : () => {}, set: () => true});
const atlas = {actions:{stand:{delayMs:[100],rects:Array(8).fill([[0,0,1,1,0,0]])}}};
const view = createOdinSightView({monsterOf: () => atlas, imageOf: () => ({}), makeCanvas: () => ({getContext: () => null})});
const monster = {id:2,kd:'mob',cls:1002,x:0,y:7,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:2,headDir:0}};
const world = [{id:1,kd:'pc',cls:0,x:0,y:0,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:0}}, monster];
const frame = t => view.draw(ctx, t, {selfId:1, at:t, entities:world}, {pxPerCell:35, feet:18, paintHero() { out.heroes += 1; }, heroShadow:false});
view.onCue({kind:'motion', entity:2, t:1, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:1}});
try { frame(2); } catch (error) { out.thrown = String(error.message); }
out.drawnWithout = draws;
await import('../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js');
frame(3);
// A turn is of its moment: the attack's turn was not kept for this frame.
out.dirAfter = monster.identity.dir;
out.feetOffProject = Math.abs(last[6] - (18 + globalThis.roOdinGround.project(0, 7, 35).y));
console.log(JSON.stringify(out));
