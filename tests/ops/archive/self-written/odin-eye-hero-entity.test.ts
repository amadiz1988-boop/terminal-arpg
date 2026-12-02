// G8L-211 P1 (PLAN g211-odin-port-design §7 item 7): the showcase hero drawn for the hero's own Legacy entity. Legacy EntityRender.js:796-800
// draws ACT action * 8 + (Camera.direction 0 + entity.direction) % 8 at the frame calcAnimation gives that layer; the showcase sheets keep
// one row per direction, so the source rect is row = direction, column = the entity's calcAnimation frame for that layer's count and delay.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../odin-eye-fixture';
import { createEntityStore } from '../../../../ops/ro-stack/dashboard/odin-entities.js';

type Entity = { direction: number; headDir: number; action: number; odinFrame(count: number, delay: number, type: string, t: number): number };
const FW = 96, FH = 160;
// Different frame counts per direction and per layer, so a wrong row or a wrong layer's count shows in the column.
const counts = (base: number) => Array.from({ length: 8 }, (_, d) => base + d);
const layers = {
  body: { src: '/body.png', frameCounts: counts(8), delay: 75 },
  hair: { frontSrc: '/hair.png', frameCounts: counts(3), delay: 120 },
  headTop: { frontSrc: '/top.png', frameCounts: counts(5), delay: 90 },
};

// Mutation runs (scripts/test-g211-odin-entity-port-mutations.mjs) hand one replacement in ODIN_P1_EYE_MUTANT=[file, from, to].
function mutant(file: string, source: string) {
  const spec = process.env.ODIN_P1_EYE_MUTANT;
  if (!spec) return source;
  const [target, from, to] = JSON.parse(spec) as [string, string, string];
  if (target !== file) return source;
  if (source.split(from).length !== 2) throw new Error(`MUTATION_TOOL_ERROR anchor not unique: ${from}`);
  return source.replace(from, to);
}
// entity(t): what the page's frame gives the scene: the sight store stepped to t (odin-sight-link tick), then its hero entity.
function heroPage(entity: (t: number) => Entity | null) {
  const p = fixture();
  const ctx = vm.createContext({ ...p.globals });
  for (const file of ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'])
    vm.runInContext(mutant(file, readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8')), ctx);
  const drawn: { t: number; entity: Entity | null }[] = [];
  const scene = {
    setActive() {}, destroy() {},
    draw(c: unknown, t: number, hero: (c: unknown, t: number, pose: object) => void) {
      const e = entity(t);
      drawn.push({ t, entity: e });
      hero(c, t, { action: 'walk', entity: e, x: 0, y: 0 });
    },
  };
  const anchors: unknown[][] = []; // h.anchor(asset, body, dir, layerFrame, bodyFrame): the head layers sit on the body's frame
  const hero = () => ({ manifest: { frameWidth: FW, frameHeight: FH, originX: 48, originY: 108 }, layers, anchor: (...args: unknown[]) => { anchors.push(args); return { x: 0, y: 0 }; } });
  ctx.roOdinEye.mount({ ...p.options, scene, hero });
  // mount takes the scene as a promise (odin-eye.js:262): let it settle before the first frame.
  const ready = Promise.resolve().then(() => undefined).then(() => undefined);
  return { p, drawn, ready, anchors };
}
const images = (p: ReturnType<typeof fixture>) => p.calls.filter(([k, a]) => k === 'drawImage' && a.length === 9) as [string, unknown[]][];

describe('showcase hero for a sight entity', { timeout: 30000 }, () => {
  it('walking: each layer\'s source rect is row = entity.direction, column = its own calcAnimation frame', async () => {
    const store = createEntityStore();
    store.base({ map: 'prontera', ts: 1000, self: { id: 1, kd: 'pc', cls: 0, x: 10, y: 10, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' } as never });
    store.apply({ e: 'mv', at: 1000, id: 1, fx: 10, fy: 10, tx: 14, ty: 13, t0: 1000, src: 'sight' } as never);
    const self = store.get(1) as unknown as Entity;
    const { p, drawn, ready, anchors } = heroPage(t => { store.values(t); return self; });
    await ready;
    p.button.click();
    let checked = 0, walking = 0;
    for (let i = 0; i < 40; i++) {
      p.calls.length = 0;
      p.step(30);
      const last = drawn.at(-1);
      if (!last) continue;
      const shots = images(p);
      if (shots.length < 3) continue;
      const dir = self.direction;
      // HERO_ORDER front layers: body, hair, headTop (no back sources here).
      const [body, hair, top] = shots.map(([, a]) => a);
      const want = (layer: { frameCounts: number[]; delay: number }, type: string) => self.odinFrame(layer.frameCounts[dir], layer.delay, type, last.t);
      expect(body.slice(1, 5)).toEqual([want(layers.body, 'body') * FW, dir * FH, FW, FH]);
      expect(hair.slice(1, 5)).toEqual([want(layers.hair, 'head') * FW, dir * FH, FW, FH]);
      expect(top.slice(1, 5)).toEqual([want(layers.headTop, 'head') * FW, dir * FH, FW, FH]);
      const anchor = anchors.at(-1)!;
      expect([anchor[2], anchor[3], anchor[4]]).toEqual([dir, want(layers.headTop, 'head'), want(layers.body, 'body')]);
      checked++;
      if (self.action === 1) walking++; // Legacy WALK
    }
    expect(checked).toBeGreaterThan(10);
    expect(walking).toBeGreaterThan(5);
  });

  it('standing PC: the body column is the head turn (EntityRender.js:949-958), the row its direction', async () => {
    const store = createEntityStore();
    store.base({ map: 'prontera', ts: 1000, self: { id: 1, kd: 'pc', cls: 0, x: 10, y: 10, dir: 3, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' } as never });
    const self = store.get(1) as unknown as Entity & { headDir: number };
    const { p, drawn, ready } = heroPage(t => { store.values(t); return self; });
    await ready;
    p.button.click();
    for (const headDir of [1, 2]) {
      self.headDir = headDir;
      p.calls.length = 0;
      for (let i = 0; i < 20 && images(p).length < 3; i++) p.step(30);
      const [body, hair] = images(p).map(([, a]) => a), t = drawn.at(-1)!.t, dir = self.direction;
      expect(body.slice(1, 3)).toEqual([headDir * FW, dir * FH]);
      // Hair and headgear are calcAnimation 'head' (EntityRender.js: a third of the frames per head turn), not their layer name.
      const head = self.odinFrame(layers.hair.frameCounts[dir], layers.hair.delay, 'head', t);
      expect(head).not.toBe(self.odinFrame(layers.hair.frameCounts[dir], layers.hair.delay, 'hair', t));
      expect(hair.slice(1, 3)).toEqual([head * FW, dir * FH]);
    }
    expect(self.direction).toBe(1); // PosDir 3 enters facing [4,3,2,1,0,7,6,5][3] = 1 (Entity.js:303)
  });

  it('an entity whose frame cannot be computed draws frame 0 of its row instead of breaking the eye', async () => {
    const broken = { direction: 6, headDir: 0, action: 0, odinFrame() { throw new Error('bad act'); } };
    const { p, ready } = heroPage(() => broken);
    await ready;
    p.button.click();
    for (let i = 0; i < 20 && images(p).length < 3; i++) p.step(30);
    expect(images(p).length).toBeGreaterThanOrEqual(3);
    for (const [, a] of images(p)) expect(a.slice(1, 3)).toEqual([0, 6 * FH]);
  });

  it('no entity: the showcase stands facing south at its first frame, as before the port', async () => {
    const { p, ready } = heroPage(() => null);
    await ready;
    p.button.click();
    for (let i = 0; i < 20 && images(p).length < 3; i++) p.step(30);
    expect(images(p).length).toBeGreaterThanOrEqual(3);
    for (const [, a] of images(p)) expect(a.slice(1, 3)).toEqual([0, 0]);
  });
});

// 12/01 G8L-211 急件：阿修羅關東煮（class 4059 十字斬首者）在奧丁之眼顯示「職業外觀製作中」。主角圖層和排行榜同一條路：
// app.js rankingLayerAsset -> showcaseLayersFor -> roAssetResolver.resolvePaperDoll(character, /ro/client/showcase/manifest.json)。
describe('rebirth / third classes on the real showcase manifest', { timeout: 30000 }, () => {
  const manifest = JSON.parse(readFileSync(new URL('../../../../public/ro/client/showcase/manifest.json', import.meta.url), 'utf8'));
  // oxlint-disable-next-line no-explicit-any
  type Any = any;
  const window: { roAssetResolver?: { resolvePaperDoll(c: object, m: object): { layers: Record<string, unknown> } } } = {};
  vm.runInNewContext(readFileSync(new URL('../../../../ops/ro-stack/dashboard/ro-asset-resolver.js', import.meta.url), 'utf8'), { window });
  for (const [classId, sex] of [[4059, 'M'], [4059, 'F'], [4008, 'M'], [4069, 'F']] as const)
    it(`class ${classId} ${sex}: the hero draws body and hair, never 「職業外觀製作中」`, () => {
      const resolved = window.roAssetResolver!.resolvePaperDoll({ character: { classId, sex, hair: 1 }, equipment: [] }, manifest).layers;
      // app.js rankingLayerAsset maps each layer through showcaseAsset(layer, action): the action entry, else stand, null without src.
      const pick = (action: string) => Object.fromEntries(Object.entries(resolved).map(([name, layer]: [string, Any]) =>
        [name, (layer?.[action] ?? layer?.stand)?.src ? layer?.[action] ?? layer?.stand : null]));
      const p = fixture();
      const ctx = vm.createContext({ ...p.globals });
      for (const file of ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'])
        vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), ctx);
      ctx.roOdinEye.mount({ ...p.options, hero: (action: string) => ({ manifest, layers: pick(action) }) });
      p.button.click();
      for (let i = 0; i < 20 && images(p).length < 2; i++) p.step(30);
      const texts = p.calls.filter(([k]) => k === 'fillText').map(([, a]) => a[0]);
      expect(texts).not.toContain('職業外觀製作中');
      expect(images(p).length).toBeGreaterThanOrEqual(2); // body + hair
    });
});
