/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f, lit and roOdin* are globals */
// G8L-211 Q1b: the slope's light on the ground the page draws, against roBrowserLegacy 00018f7's REAL ground renderer in the same page (M71).
// Legacy's side: Loaders/Ground.js compile() mesh WITH its heights and smoothed normals -> Renderer/Map/Ground.js init() + render() with
// Ground.vs / Ground.fs; seen straight down (the projection drops the height), so its picture is the flat floor lit as its slopes are.
// Our side is the real page path: roOdinEye.mount -> battle view -> ground.draw -> odin-ground.js, real Canvas2D, manual clock, the weights
// read from the pack's weight picture. Per-frame cost is a simulation (user ruling 11/06): calls counted per frame, not timed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { launch, pageFixture } from './lib/odin-ground-browser.mjs';
import { bakeGroundLight, bakeGroundWeight, compactGround, lightImages, parseGround, parseWorldLight, sha256, weightImage } from './lib/odin-ground-pack.mjs';
import { litScene, makeLitGround, makeWorld, slopedScene } from './fixtures/odin-ground-light-fixture.mjs';
import { legacyGround, legacyLight, legacyLoadTextureInPage, legacyPreferences, legacyRenderSources, legacyTextureSource, legacyWorldLight, renderLegacyInPage } from './lib/rbl-ground-legacy.mjs';

const SIDE = 35, RADIUS = 7, TEXEL = [200, 180, 160];
const DUNGEON = { longitude: 45, latitude: 72, diffuse: [0.6, 0.5, 0.5], ambient: [0.3, 0.5, 0.7], opacity: 0.5 };
const DAYLIGHT = { longitude: 45, latitude: 45, diffuse: [1, 1, 1], ambient: [0.3, 0.3, 0.3], opacity: 0.5 };
const DIM = { longitude: 15, latitude: 15, diffuse: [0.35, 0.35, 0.3], ambient: [0.3, 0.3, 0.25], opacity: 0.5 };
const BELOW = { longitude: 200, latitude: 120, diffuse: [0.8, 0.6, 0.4], ambient: [0.35, 0.45, 0.55], opacity: 1 };
const OVERDRIVEN = { longitude: 45, latitude: 30, diffuse: [1.5, 0.2, 0.9], ambient: [0.9, -0.5, 0.3], opacity: 1 };
const NAMES = { glow: '/ro/client/ground/light/glow.webp', shadow: '/ro/client/ground/light/shadow.webp', color: '/ro/client/ground/light/color.webp',
  weight: '/ro/client/ground/light/weight.webp' };
// The left half of every texture is a hole: in Legacy's 256x256 stand-in and in the page's 32x32 fixture texture.
const HOLE = { legacy: [0, 0, 128, 256], ours: [0, 0, 16, 32] };
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

// One map as the generator packs it (weights: false is a pack made before the weights), and what Legacy makes of the same bytes.
function fixtureOf(scene, light, { weights = true, alpha = false, hole = false } = {}) {
  const bytes = makeLitGround(scene), world = makeWorld({ light }), ground = parseGround(bytes), rsw = parseWorldLight(world);
  const texture = { path: '/ro/client/ground/textures/fixture.png', width: 32, height: 32, ...(alpha ? { alpha: true } : {}) };
  const layout = compactGround(ground, new Map(ground.textureKeys.map((key) => [key, texture])));
  const images = lightImages(bakeGroundLight(bytes, ground), scene.width, scene.height);
  if (weights) images.weight = weightImage(bakeGroundWeight(bytes, ground, rsw));
  layout.light = { ...Object.fromEntries(Object.entries(images).map(([name, { width, height }]) => [name, { path: NAMES[name], width, height }])), rsw };
  const { compiled } = legacyGround(bytes);
  return { layout, hole, images: Object.fromEntries(Object.entries(images).map(([name, image]) => [name, { width: image.width, height: image.height, rgba: image.rgba.toString('base64') }])),
    legacy: { sources: legacyRenderSources(), preferences: legacyPreferences(), light: legacyLight(legacyWorldLight(world)), texel: TEXEL, ...(hole ? { hole: HOLE.legacy } : {}),
      compiled: { mesh: [...compiled.mesh], meshVertCount: compiled.meshVertCount, lightmap: [...compiled.lightmap], lightmapSize: compiled.lightmapSize,
        tileColor: [...compiled.tileColor], width: compiled.width, height: compiled.height, textures: compiled.textures } } };
}
function windowOf(layout, x, y) {
  const ux = Math.floor((x - RADIUS) / 2), uy = Math.floor((y - RADIUS) / 2);
  return { cx: ux - 1, cy: uy - 1, x0: Math.max(0, ux), y0: Math.max(0, uy),
    x1: Math.min(layout.width, Math.floor((x + RADIUS) / 2) + 1), y1: Math.min(layout.height, Math.floor((y + RADIUS) / 2) + 1) };
}
async function prepare(fixture, position) {
  const page = await pageFixture(browser, {});
  await page.evaluate(async ({ fixture, position, texel, names, hole }) => {
    const canvasOf = (width, height) => { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; };
    // The pictures as the generator ships them: lossless WebP, proven lossless here by decoding them again.
    for (const [name, image] of Object.entries(fixture.images)) {
      const canvas = canvasOf(image.width, image.height), g = canvas.getContext('2d');
      const rgba = Uint8ClampedArray.from(atob(image.rgba), (c) => c.charCodeAt(0));
      g.putImageData(new ImageData(rgba, image.width, image.height), 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 1));
      const back = canvasOf(image.width, image.height).getContext('2d'); back.drawImage(await createImageBitmap(blob), 0, 0);
      if (back.getImageData(0, 0, image.width, image.height).data.some((v, i) => v !== rgba[i])) throw Error(`fixture ${name} is not lossless`);
      f.files[names[name]] = blob;
    }
    const flat = canvasOf(32, 32), fg = flat.getContext('2d'); fg.fillStyle = `rgb(${texel.join(',')})`; fg.fillRect(0, 0, 32, 32);
    if (fixture.hole) fg.clearRect(...hole);
    f.files['/ro/client/ground/textures/fixture.png'] = await new Promise((resolve) => flat.toBlob(resolve, 'image/png'));
    for (const key of Object.keys(f.layout)) delete f.layout[key];
    Object.assign(f.layout, fixture.layout);
    f.live.playerX = position[0]; f.live.playerY = position[1];
    // Every 2D call of the ground that costs something, as test-odin-ground-light-web.mjs counts them, plus the state calls a clip needs.
    const calls = []; let frame = 0;
    const cache = () => f.groundCanvases.find((canvas) => canvas.width === canvas.height && canvas.width % 350 === 0);
    const ours = (canvas) => f.groundCanvases.includes(canvas);
    const proto = CanvasRenderingContext2D.prototype;
    for (const [op, kindOf] of Object.entries({
      drawImage(image) { return ours(image) ? !ours(this.canvas) ? 'screen' : image === this.canvas ? 'scroll' : 'shade' : !ours(this.canvas) ? null : this.canvas === cache() ? 'texture' : 'reader'; },
      putImageData() { return ours(this.canvas) ? 'put' : null; }, getImageData() { return ours(this.canvas) ? 'read' : null; }, createImageData() { return ours(this.canvas) ? 'made' : null; },
      save() { return ours(this.canvas) ? 'save' : null; }, clip() { return ours(this.canvas) ? 'clip' : null; } })) {
      const original = Reflect.get(proto, op);
      proto[op] = function(...args) {
        const kind = Reflect.apply(kindOf, this, args);
        if (kind) calls.push({ frame, kind, blend: this.globalCompositeOperation });
        return Reflect.apply(original, this, args);
      };
    }
    globalThis.lit = { calls, cache,
      count: (kind, from = 0) => calls.slice(from).filter((call) => call.kind === kind).length,
      step(ms = 16) { frame++; f.step(ms); return frame; },
      window(w) {
        const out = canvasOf((w.x1 - w.x0) * 35, (w.y1 - w.y0) * 35), g = out.getContext('2d');
        g.fillStyle = '#000'; g.fillRect(0, 0, out.width, out.height);
        g.drawImage(cache(), (w.x0 - w.cx) * 35, (w.cy + 10 - w.y1) * 35, out.width, out.height, 0, 0, out.width, out.height);
        return [...g.getImageData(0, 0, out.width, out.height).data];
      } };
  }, { fixture, position, texel: TEXEL, names: NAMES, hole: HOLE.ours });
  return page;
}
const run = async (fixture, position, fn) => { const page = await prepare(fixture, position); try { await fn(page); } finally { await page.close(); } };

// Pixel by pixel against Legacy, in the page, as test-odin-ground-light-web.mjs compares the flat floor: a channel may differ by 2 (8-bit rounding
// of each multiply here, float there); a posterized lightmap step may land one step apart on a pixel here and there (<= 0.2 %).
// edge(x): the columns of a tile next to a texture hole's edge, where Legacy's linear filter and our nearest texel see half a texel differently.
async function compare(page, fixture, w, edge = () => false) {
  const result = await page.evaluate(({ legacy, w, side, source, edgeSource }) => {
    // oxlint-disable-next-line no-implied-eval -- the Legacy renderer and the edge test are sent into the page as source
    const ours = lit.window(w), width = (w.x1 - w.x0) * side, isEdge = new Function(`return (${edgeSource})`)();
    // oxlint-disable-next-line no-implied-eval -- as above
    const theirs = new Function(`return (${source})`)()({ ...legacy, view: { x0: w.x0, y0: w.y0, columns: w.x1 - w.x0, rows: w.y1 - w.y0, side } });
    let steps = 0, worst = 0, edges = 0, black = 0; const wrong = [], reds = new Set();
    for (let i = 0; i < ours.length; i += 4) {
      const x = (i / 4) % width; let stepped = false; reds.add(theirs[i]);
      if (isEdge(x % side)) { edges++; continue; }
      if (theirs[i] + theirs[i + 1] + theirs[i + 2] === 0) black++;
      for (let c = 0; c < 3; c++) {
        const delta = Math.abs(ours[i + c] - theirs[i + c]);
        if (delta <= 2) { worst = Math.max(worst, delta); continue; }
        if (delta <= 19) { stepped = true; continue; }
        if (wrong.length < 8) wrong.push({ x, y: Math.floor(i / 4 / width), ours: ours.slice(i, i + 3), legacy: Array.from(theirs.subarray(i, i + 3)) });
      }
      if (stepped) steps++;
    }
    return { ours: ours.length, legacy: theirs.length, steps, worst, wrong, reds: reds.size, edges, black };
  }, { legacy: fixture.legacy, w, side: SIDE, source: renderLegacyInPage.toString(), edgeSource: edge.toString() });
  const pixels = (w.x1 - w.x0) * (w.y1 - w.y0) * SIDE * SIDE;
  assert.deepEqual([result.ours, result.legacy], [pixels * 4, pixels * 4]);
  assert.deepEqual(result.wrong, [], `pixels unlike Legacy (worst in-tolerance delta ${result.worst})`);
  assert.ok(result.steps <= pixels * 0.002, `posterize step ties ${result.steps}/${pixels} must stay a few pixels`);
  assert.ok(result.reds > 40, 'Legacy render has light variation');
  return { pixels, steps: result.steps, worst: result.worst, edges: result.edges, black: result.black };
}
const openAt = async (page) => { await page.evaluate(() => f.open()); assert.equal(await page.evaluate(() => f.state().status), 'ready'); };
// The same window drawn from the same layout without its weights: what a flat floor would show.
async function flatTwin(scene, light, position) {
  let out; await run(fixtureOf(scene, light, { weights: false }), position, async (page) => { await openAt(page); out = await page.evaluate((w) => lit.window(w), windowOf({ width: scene.width, height: scene.height }, ...position)); });
  return out;
}
const differing = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) n++; return n; };

test('M71 sloped ground equals Legacy Ground.vs / Ground.fs: weights from its heights, five lights, three sloped maps', { timeout: 300000 }, async () => {
  for (const [name, light, seed] of /** @type {any[][]} */ ([['dungeon', DUNGEON, 1], ['daylight', DAYLIGHT, 2], ['dim', DIM, 3], ['below the horizon', BELOW, 1], ['overdriven', OVERDRIVEN, 2]])) {
    const scene = slopedScene(seed), fixture = fixtureOf(scene, light), w = windowOf(fixture.layout, 10, 10);
    let ours;
    await run(fixture, [10, 10], async (page) => {
      await openAt(page);
      console.log(`LEGACY-SLOPE ${name} seed ${seed} ` + JSON.stringify(await compare(page, fixture, w)));
      ours = await page.evaluate((w) => lit.window(w), w);
    });
    // The slope shows: against the same map drawn as a flat floor, much of the window lights differently.
    const changed = differing(ours, await flatTwin(scene, light, [10, 10]));
    console.log(`SLOPE-VS-FLAT ${name} ${changed}/${ours.length / 4}`);
    assert.ok(changed > ours.length / 4 / 10, `${name}: the slope changes the light of the window (${changed} pixels)`);
  }
});

test('M71 sloped ground at the map edge equals Legacy: corners past the east and north edge, the west edge borrowing the row before', { timeout: 300000 }, async () => {
  // The last case lights the far corner tile plainly (opaque white, a flat lit lightmap, level so its normal faces up and its far corner's weight
  // is cos(latitude), not 0), so the map's very last corner weight shows in its pixels.
  for (const [position, light, seed, plainCorner] of /** @type {any[][]} */ ([[[20, 20], DAYLIGHT, 4], [[3, 3], DUNGEON, 5], [[3, 20], DIM, 2], [[20, 20], DAYLIGHT, 6, true]])) {
    const scene = slopedScene(seed);
    if (plainCorner) { Object.assign(scene.tiles.at(-1), { color: [255, 255, 255, 255], light: 0 }); scene.surfaces.at(-1).heights = [0, 0, 0, 0]; }
    const fixture = fixtureOf(scene, light), w = windowOf(fixture.layout, ...position);
    await run(fixture, position, async (page) => {
      await openAt(page);
      console.log(`LEGACY-SLOPE edge ${position} ` + JSON.stringify(await compare(page, fixture, w)));
    });
  }
});

test('M71 sloped ground equals Legacy after walking: tiles lit a few per frame use the same corner weights', { timeout: 180000 }, async () => {
  const fixture = fixtureOf(slopedScene(3), DUNGEON);
  await run(fixture, [10, 10], async (page) => {
    await openAt(page);
    await page.evaluate(() => { for (let i = 0; i < 16; i++) { f.live.playerX += .25; f.live.playerY += .25; lit.step(); } for (let i = 0; i < 40; i++) lit.step(); });
    console.log('LEGACY-SLOPE walked ' + JSON.stringify(await compare(page, fixture, windowOf(fixture.layout, 14, 14))));
  });
});

// User ruling 11/12 for Q1b: a flat map must light exactly as Q1 did. Q1's light was the pack without weights (one cos(latitude) for the map).
// 28 pages (seven lights, two places, with and without weights). Unthrottled about 100 s; under CPU 4x it measured 78-239 s (R1) and passed 300 s
// with all 14 comparisons done (R2 load run 1), so the budget is 600 s in all: 150 s for each light's 4 pages (R3: one subtest per light, so a stall names its light and
// waits one light's budget, not the whole file's). Nothing in it waits on time: each step waits on the page's own promise.
const FLAT_TEST = 'a flat floor with its weights draws exactly as the pack without them, byte for byte, under seven lights (Q1 unchanged)';
{
  const lights = { DUNGEON, DAYLIGHT, DIM, BELOW, OVERDRIVEN, horizon: { longitude: 10, latitude: 90, diffuse: [0.9, 0.9, 0.9], ambient: [0.2, 0.2, 0.2], opacity: 1 },
    'env under zero': { longitude: 0, latitude: 0, diffuse: [0, 0.5, 3], ambient: [-1, 0.2, 0.1], opacity: 1 } };
  for (const [name, light] of Object.entries(lights)) test(`${FLAT_TEST}: ${name}`, { timeout: 150000 }, async () => {
   for (const position of [[10, 10], [20, 20]]) {
    const scene = litScene(1), fixture = fixtureOf(scene, light), w = windowOf(fixture.layout, ...position);
    assert.ok(Buffer.from(fixture.images.weight.rgba, 'base64').every((v, i) => v === [128, 0, 0, 255][i % 4]), 'every corner of a flat floor is 32768');
    let weighted, bytes;
    await run(fixture, position, async (page) => {
      await openAt(page);
      weighted = await page.evaluate((w) => lit.window(w), w);
      bytes = await page.evaluate(() => f.state().lightBytes);
    });
    assert.equal(bytes, 12 * 8 * 12 * 8 * 4 + 12 * 12 * 4 + 13 * 13 * 8, 'the weights were read: 13x13 corners, a number each');
    const plain = await flatTwin(scene, light, position);
    let diff = 0; for (let i = 0; i < plain.length; i++) if (plain[i] !== weighted[i]) diff++;
    console.log(`FLAT-DIFF ${name} ${position.join(',')} ${diff}/${plain.length}`);
    assert.equal(diff, 0, `${name} at ${position.join(',')}: a flat map with weights is the flat map without them`);
   }
  });
}

// Q1 MINOR-3: Ground.fs:37-38 discards a texel under 0.1 alpha, so where a texture has a hole there is neither ground nor light.
test('a texture with holes keeps the light off them, as Legacy discards: lit ground equals Legacy and the holes stay black', { timeout: 180000 }, async () => {
  // Tile columns 16 to 18 of 35 sit on the hole's edge (u = 0.5 falls in column 17): Legacy filters there, the page takes a texel.
  const edge = (x) => x >= 16 && x <= 18;
  for (const [name, scene, light] of /** @type {any[][]} */ ([['flat', litScene(1), DUNGEON], ['sloped', slopedScene(2), DAYLIGHT]])) {
    const fixture = fixtureOf(scene, light, { alpha: true, hole: true }), w = windowOf(fixture.layout, 10, 10);
    await run(fixture, [10, 10], async (page) => {
      await openAt(page);
      const result = await compare(page, fixture, w, edge);
      console.log(`LEGACY-HOLE ${name} ` + JSON.stringify(result));
      // Nearly half the window is hole, black on Legacy's side; the page matched it pixel for pixel (compare), so it is black here too.
      assert.ok(result.black > result.pixels * 0.4, `${name}: the holes are there (${result.black})`);
      // Only tiles of a holed texture take the extra pass, one each: two state saves would mean a clip left open.
      const [saves, clips, masks, painted] = await page.evaluate(() => { const masks = lit.calls.filter((c) => c.kind === 'texture' && c.blend === 'destination-in').length;
        return [lit.count('save'), lit.count('clip'), masks, lit.count('texture') - masks]; });
      assert.ok(painted > 50, 'the window was painted'); assert.deepEqual([saves, clips, masks], [painted, painted, painted]);
    });
  }
});

test('per-frame cost (simulation): the weights add nothing to a frame; standing is one draw, walking the same calls as a pack without weights', { timeout: 180000 }, async () => {
  const walk = async (fixture) => {
    let out; await run(fixture, [10, 10], async (page) => {
      await page.evaluate(() => f.open());
      await assert.doesNotReject(page.evaluate(() => f.state()), 'state() answers with or without weights');
      assert.equal(await page.evaluate(() => f.state().status), 'ready');
      out = await page.evaluate(() => {
        const load = { read: lit.count('read'), made: lit.count('made'), reader: lit.count('reader'), requests: f.requests.length, canvases: f.groundCanvases.length };
        for (let i = 0; i < 30; i++) lit.step();
        const from = lit.calls.length; for (let i = 0; i < 120; i++) lit.step();
        const standing = lit.calls.slice(from).map((c) => c.kind);
        const frames = [];
        for (let i = 0; i < 40; i++) { f.live.playerX += .25; if (i % 2) f.live.playerY += .25; const at = lit.calls.length; lit.step(); frames.push(lit.calls.slice(at).map((c) => `${c.kind}:${c.blend}`).join(',')); }
        return { load, standing, frames, after: { requests: f.requests.length, canvases: f.groundCanvases.length } };
      });
    });
    return out;
  };
  const scene = slopedScene(1), weighted = await walk(fixtureOf(scene, DUNGEON)), plain = await walk(fixtureOf(scene, DUNGEON, { weights: false }));
  // Load: one more picture fetched and read back once through its own read-back canvas (given back as 1x1 at once), nothing else.
  assert.deepEqual(weighted.load, { ...plain.load, read: plain.load.read + 1, reader: plain.load.reader + 1, requests: plain.load.requests + 1, canvases: plain.load.canvases + 1 });
  assert.deepEqual(weighted.standing, Array(120).fill('screen'), 'standing still: one raster draw a frame');
  assert.deepEqual(weighted.frames, plain.frames, 'walking: frame by frame the same ground calls, with or without weights');
  assert.ok(weighted.frames.join(',').split('put:').length - 1 >= 20, 'the walk paints new tiles');
  assert.deepEqual(weighted.after, { requests: weighted.load.requests, canvases: weighted.load.canvases }, 'nothing fetched or made after load');
  console.log('FRAME-COST-SLOPE ' + JSON.stringify({ load: weighted.load, standingCallsPerFrame: 1, walkFrames: weighted.frames.length, sameAsWithoutWeights: true }));
});

test('a broken weight picture fails the ground whole: wrong size, outside the light folder, not WebP, null, a bad texture alpha mark, its download, a picture of another size', { timeout: 300000 }, async () => {
  const cases = [
    ['as wide as the map', (layout) => { layout.light.weight.width -= 1; }],
    ['as tall as the map', (layout) => { layout.light.weight.height -= 1; }],
    ['one corner too many', (layout) => { layout.light.weight.width += 1; }],
    ['outside the light folder', (layout) => { layout.light.weight.path = '/ro/client/ground/textures/weight.webp'; }],
    ['a png', (layout) => { layout.light.weight.path = '/ro/client/ground/light/weight.png'; }],
    ['null', (layout) => { layout.light.weight = null; }],
    // R2 (review MAJOR-3): every value that is there but no picture, falsy ones too, is refused with the layout.
    ['0', (layout) => { layout.light.weight = 0; }],
    ['empty text', (layout) => { layout.light.weight = ''; }],
    ['false', (layout) => { layout.light.weight = false; }],
    ['NaN', (layout) => { layout.light.weight = NaN; }],
    ['a texture alpha that is not true', (layout) => { layout.textures[0].alpha = false; }],
    ['a texture alpha that is text', (layout) => { layout.textures[0].alpha = 'true'; }],
    ['a texture alpha that is 1', (layout) => { layout.textures[0].alpha = 1; }],
  ];
  for (const [name, change] of /** @type {[string, (layout: any) => void][]} */ (cases)) {
    const fixture = fixtureOf(slopedScene(1), DUNGEON); change(fixture.layout);
    await run(fixture, [10, 10], async (page) => {
      await page.evaluate(() => f.open());
      assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes, f.state().cacheBytes]), ['failed', 0, 0], name);
      // Refused as the layout is checked, before any texture or light picture is asked for (validateLight runs on the layout alone).
      const asked = await page.evaluate(() => f.requests.map((request) => request.url));
      assert.ok(asked.length > 0, `${name}: the layout was asked for`);
      assert.deepEqual(asked.filter((url) => /\/ro\/client\/ground\/(textures|light)\//.test(url)), [], `${name}: nothing fetched past the layout`);
    });
  }
  // The picture itself: its download fails, or it decodes to another size than the layout says, or it is one corner short across or down
  // and the layout says so too (a picture that does not fit the map, however consistently described).
  for (const [name, files, cut, said] of /** @type {any[][]} */ ([['download', { fail: NAMES.weight }, null, false], ['size', null, [1, 0], false],
    ['a picture and layout as wide as the map', null, [1, 0], true], ['a picture and layout as tall as the map', null, [0, 1], true]])) {
    const fixture = fixtureOf(slopedScene(1), DUNGEON), page = await pageFixture(browser, files ?? {});
    if (said) { fixture.layout.light.weight.width -= cut[0]; fixture.layout.light.weight.height -= cut[1]; }
    try {
      await page.evaluate(async ({ fixture, names, cut, said }) => {
        for (const [key, image] of Object.entries(fixture.images)) {
          const [dx, dy] = cut && key === 'weight' ? cut : [0, 0], canvas = document.createElement('canvas');
          canvas.width = image.width - dx; canvas.height = image.height - dy;
          const rgba = Uint8ClampedArray.from(atob(image.rgba), (c) => c.charCodeAt(0));
          // A cut picture keeps its pixels (cropped) when the layout says its size; otherwise it is left blank.
          if (!(dx || dy) || said) canvas.getContext('2d').putImageData(new ImageData(rgba, image.width, image.height), 0, 0);
          f.files[names[key]] = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 1));
        }
        for (const key of Object.keys(f.layout)) delete f.layout[key];
        Object.assign(f.layout, fixture.layout);
        await f.open();
      }, { fixture, names: NAMES, cut, said });
      assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes]), ['failed', 0], name);
      assert.ok(await page.evaluate(() => f.bitmaps.every((b) => b.closed)), `${name}: no bitmap kept`);
    } finally { await page.close(); }
  }
});

// R2 (review MAJOR-1), M71: a client bmp's holes are Legacy's. Legacy's side is its REAL Utils/Texture.js load + removeMagenta (pinned fixture text)
// given the bmp as FileManager.js:413 gives it (a blob URL), in this browser; ours is the texture glue the generator runs (python -I, Pillow) with
// the magenta the generator says for a .bmp (legacyRemovesMagenta). Every colour on the thresholds of Texture.js:172 is in the picture.
const TEXTURE_GLUE = process.env.ODIN_GROUND_TEXTURE_GLUE ?? join(import.meta.dirname, 'convert-odin-ground-textures.py');
test('M71 a client bmp loses the same pixels as Legacy Texture.load + removeMagenta: alpha pixel for pixel, 729 colours around the thresholds', { timeout: 180000 }, async () => {
  const levels = [0, 19, 20, 21, 229, 230, 231, 232, 255], side = 27, rgba = [];
  for (const r of levels) for (const g of levels) for (const b of levels) rgba.push(r, g, b, 255);
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-magenta-'));
  let bmp, ours;
  try {
    const file = join(dir, 'pink.bmp');
    const save = 'import sys,base64;from PIL import Image;Image.frombytes("RGBA",(27,27),base64.b64decode(sys.argv[2])).convert("RGB").save(sys.argv[1])';
    const made = spawnSync('python', ['-I', '-c', save, file, Buffer.from(rgba).toString('base64')], { encoding: 'utf8', windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
    bmp = readFileSync(file);
    const converted = spawnSync('python', ['-I', TEXTURE_GLUE], { input: JSON.stringify([{ file, sha256: sha256(bmp), magenta: true }]), encoding: 'utf8', windowsHide: true, timeout: 120000 });
    assert.equal(converted.status, 0, converted.stderr);
    ours = JSON.parse(converted.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual([ours.width, ours.height, ours.alpha], [side, side, true]);
  const page = await browser.newPage();
  try {
    const [legacy, decoded] = await page.evaluate(async ({ bmp, webp, source, loader }) => {
      const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      // oxlint-disable-next-line no-implied-eval -- the Legacy loader is sent into the page as source
      const legacy = await new Function(`return (${loader})`)()({ source, url: URL.createObjectURL(new Blob([bytes(bmp)], { type: 'image/bmp' })) });
      // Our WebP as the page reads a texture: decoded by the browser, unpremultiplied by getImageData.
      const image = await createImageBitmap(new Blob([bytes(webp)], { type: 'image/webp' })), canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const g = canvas.getContext('2d', { willReadFrequently: true }); g.drawImage(image, 0, 0);
      return [legacy, [...g.getImageData(0, 0, image.width, image.height).data]];
    }, { bmp: bmp.toString('base64'), webp: ours.data, source: legacyTextureSource(), loader: legacyLoadTextureInPage.toString() });
    assert.equal(legacy.length, side * side * 4);
    const holes = (pixels) => Array.from({ length: side * side }, (_, i) => pixels[i * 4 + 3]);
    assert.deepEqual(holes(decoded), holes(legacy), 'alpha, pixel for pixel');
    const gone = holes(legacy).filter((a) => a === 0).length;
    // 3 reds above 230 (231, 232, 255), 2 greens below 20 (0, 19), 3 blues above 230: Legacy takes out 18 of the 729.
    assert.equal(gone, 3 * 2 * 3);
    assert.ok(holes(legacy).every((a) => a === 0 || a === 255));
    console.log('LEGACY-MAGENTA ' + JSON.stringify({ pixels: side * side, holes: gone, sameAlpha: true }));
  } finally { await page.close(); }
});
