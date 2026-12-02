// G8L-211 S11-B R3: run alone by test-odin-sight-view-review-r2. What createOdinCombatView hands the world each frame is private to it, so this one process stands a recording world in its place.
// The combat view itself is the real one. Prints one JSON line of what it saw.
import { registerHooks } from 'node:module';
registerHooks({load(url, context, next) {
  if (!String(url).replaceAll('\\', '/').endsWith('/archive/self-written/odin-sight-view.mjs')) return next(url, context);
  return {format:'module', shortCircuit:true, source:`export const odinSpriteScale = () => 1;
export const createOdinSightView = () => ({onCue() {}, reset() {}, close() {}, draw(_ctx, _t, _view, stage) { globalThis.__stages.push(stage, {...stage}); stage.paintHero(1); }});`};
}});
globalThis.__stages = [];
const {createOdinCombatView} = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs');
let ready = false;
const painted = [];
const hero = {refresh() {}, onCue() {}, reset() {}, ready: () => ready, draw(_ctx, _t, position) { painted.push([position.x, position.y, position.scale]); return true; }};
const view = createOdinCombatView({timeline:{subscribe: () => () => {}, offset: () => 0}, identity: () => ({charId:1, heroId:1, session:'s'}), now: () => 0, loadMonsters:async () => ({monsters:{}}), loadImage:async () => ({}), hero, sight: () => ({selfId:1, at:1, entities:[]})});
view.setActive(true);
const ctx = new Proxy({}, {get: () => () => {}, set: () => true});
view.draw(ctx, 1, () => {}, {pxPerCell:35, feet:18});
ready = true;
view.draw(ctx, 2, () => {}, {pxPerCell:17.5, feet:40});
const [first, firstValues, second, secondValues] = globalThis.__stages;
console.log(JSON.stringify({sameStage:first === second, samePaint:firstValues.paintHero === secondValues.paintHero,
  values:[firstValues, secondValues].map(s => [s.pxPerCell, s.feet, s.heroShadow]), painted, fields:Object.keys(second).sort()}));
