// G8L-211 S-S of test-g211-eye-alloc: the same frame and hit with the eye reading sight entities (#610). The harness is that file's; this holds only the scenario.
import assert from 'node:assert/strict';

export async function measureSight(meter, mount, t, { instrument, warm, frameOf }) {
  await import('../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js');
  t.after(() => { delete globalThis.roOdinGround; }); // Every other scenario measures the eye with no ground module.
  const savedTables = globalThis.roOdinSkillTables;
  await import('../../ops/ro-stack/dashboard/odin-skill-tables.generated.js');
  const { createOdinSightView } = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const { combatSkillHitCues } = await import('../../ops/ro-stack/dashboard/odin-skill-cues.mjs');
  const world = createOdinSightView({ monsterOf: () => null, imageOf: () => null });
  const scene = {
    setActive() {},
    draw() {},
    presentSkillSight(view, eye, tick) { return world.presentSkillSight(view, eye, tick); },
    skillHitCues: combatSkillHitCues,
    destroy() { world.close(); },
  };
  t.after(() => { if (savedTables === undefined) delete globalThis.roOdinSkillTables; else globalThis.roOdinSkillTables = savedTables; });
  const view = { map: 'prt_fild08', selfId: 10, entities: [{ id: 10, x: 100, y: 100, identity: {} }, { id: 20, x: 101, y: 101, identity: {} }], units: [], blocked: false };
  const eyeModule = globalThis.roOdinEye;
  // S15 R4: the lane's tick hands the eye the view it applied (odin-sight-link.mjs tick -> eye.presentSkills), so the frame bills the skill present.
  let eye = null;
  const sightFrame = tick => eye?.presentSkills(view, tick);
  globalThis.roOdinEye = { ...eyeModule, mount: options => (eye = eyeModule.mount({ ...options, scene, ground: { draw: () => false, close() {} }, sight: () => view, sightFrame, observed: () => false })) }; // The table itself is rift-core's cost, reused within a t; this bills only the eye's reads of it.
  let h;
  try { h = mount(t, { preheat: 'product' }); } finally { globalThis.roOdinEye = eyeModule; }
  instrument(meter, h);
  await warm(h);
  const position = [0, 0, 0], held = h.eye.projectDamage(20, position).held; // Frames read sight only from the first query on.
  assert.ok(held?.sight, 'the monster answers from sight');
  h.step(16); // That frame only records events already in the store and asks for the skill table once.
  const frame = frameOf(meter, h);
  const batch = (entity, n) => { meter.reset(); meter.guard(() => { for (let i = 0; i < n; i++) h.eye.projectDamage(entity, position); }); const counts = meter.snapshot(); return { counts, bytes: meter.bytesOf(counts) }; };
  const entity = batch(20, 1000), kept = batch(held, 1000);
  h.attack({ ty: 10 }, 'cue:sight');
  const dispatch = frameOf(meter, h);
  assert.equal(h.stats().active, 12, 'the critical is 12 instances');
  return { frame, entity, held: kept, dispatch };
}
