// G8L-211 S11-B R3: run alone by test-odin-sight-view-review-r2 (an import is per process). Three opens of many frames, with the table's load refused as argv[2] says: ok, fail-once, fail, fail-reset (fail-once with a reset inside the first open).
// Counts what the page would count as requests: asks for the module. Prints one JSON line of what it saw.
import { registerHooks } from 'node:module';
const mode = process.argv[2], unhandled = [];
let asks = 0;
process.on('unhandledRejection', error => { unhandled.push(String(error?.message ?? error)); });
registerHooks({resolve(specifier, context, next) {
  if (specifier.endsWith('odin-skill-tables.generated.js')) {
    asks += 1;
    if (mode === 'fail' || (mode !== 'ok' && asks === 1)) throw new Error('table unavailable');
  }
  return next(specifier, context);
}});
await import('../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js');
const {createOdinSightView} = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
const row = base => [[base,0,1,1,0,0],[base + 1,0,1,1,0,0]];
const action = base => ({delayMs:[100],rects:[row(base)]});
const atlas = {actions:{stand:action(0), attack:action(2000)}};
let drawn = null;
const ctx = new Proxy({}, {get: (_, key) => key === 'drawImage' ? (image, sx) => { if (image.body) drawn = sx; } : () => {}, set: () => true});
const view = createOdinSightView({monsterOf: () => atlas, imageOf: () => ({body:true}), makeCanvas: () => ({getContext: () => null})});
const world = [{id:1,kd:'pc',cls:0,x:0,y:0,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:0}}, {id:2,kd:'mob',cls:1002,x:3,y:0,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:0}}];
const frame = t => { view.draw(ctx, t, {selfId:1, at:t, entities:world}, {pxPerCell:35, feet:18, paintHero() {}, heroShadow:false}); return Math.floor(drawn / 1000); };
// A real gap between frames: what the import answers lands before the next one, as it would on a page.
const open = async t => { for (let i = 0; i < 30; i += 1) { frame(t + i); await new Promise(resolve => setImmediate(resolve)); } };
const there = () => globalThis.roOdinSkillTables !== undefined;
const out = {};
await open(100);
await new Promise(resolve => setTimeout(resolve, 50));
out.firstOpen = asks; out.thereAfterFirst = there();
// fail-reset: a new character inside the same open; it is still that open (review R3 q13).
if (mode === 'fail-reset') { view.reset(); await open(500); await new Promise(resolve => setTimeout(resolve, 50)); out.afterReset = asks; }
view.close();
await open(1000);
await new Promise(resolve => setTimeout(resolve, 50));
out.secondOpen = asks; out.thereAfterSecond = there();
view.onCue({kind:'motion', entity:2, t:2000, action:'skill', skill:5, occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9, amo:500}});
frame(2000);
out.skillAfterSecond = frame(2001);
view.close();
await open(3000);
await new Promise(resolve => setTimeout(resolve, 50));
out.thirdOpen = asks;
out.unhandled = unhandled;
console.log(JSON.stringify(out));
