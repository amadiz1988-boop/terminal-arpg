/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f, lit and roOdin* are globals */
// G8L-211 Q1: the lit ground the page draws, against roBrowserLegacy 00018f7's REAL ground renderer in the same page (M71):
// Loaders/Ground.js compile() mesh -> Renderer/Map/Ground.js init() + render() with Ground.vs / Ground.fs, light from MapRenderer.js onWorldComplete.
// Our side is the real page path: roOdinEye.mount -> battle view -> ground.draw (odin-eye.js:380) -> odin-ground.js, real Canvas2D, manual clock.
// Per-frame cost is a simulation (user ruling 11/06): draw calls, pixel uploads, read-backs and allocations are counted per frame, not timed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, pageFixture } from './lib/odin-ground-browser.mjs';
import { bakeGroundLight, compactGround, lightImages, parseGround, parseWorldLight } from './lib/odin-ground-pack.mjs';
import { litScene, makeLitGround, makeWorld } from './fixtures/odin-ground-light-fixture.mjs';
import { legacyGround, legacyLight, legacyPreferences, legacyRenderSources, legacyWorldLight, renderLegacyInPage } from './lib/rbl-ground-legacy.mjs';

const SIDE = 35, RADIUS = 7, TEXEL = [200, 180, 160];
const DUNGEON = { longitude: 45, latitude: 72, diffuse: [0.6, 0.5, 0.5], ambient: [0.3, 0.5, 0.7], opacity: 0.5 };
const DAYLIGHT = { longitude: 45, latitude: 45, diffuse: [1, 1, 1], ambient: [0.3, 0.3, 0.3], opacity: 0.5 };
const DIM = { longitude: 15, latitude: 15, diffuse: [0.35, 0.35, 0.3], ambient: [0.3, 0.3, 0.25], opacity: 0.5 };
const NAMES = { glow: '/ro/client/ground/light/glow.webp', shadow: '/ro/client/ground/light/shadow.webp', color: '/ro/client/ground/light/color.webp' };
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

// One map as the generator packs it, and what Legacy makes of the same bytes.
function fixtureOf(scene, light) {
  const bytes = makeLitGround(scene), world = makeWorld({ light }), ground = parseGround(bytes);
  const texture = { path: '/ro/client/ground/textures/fixture.png', width: 32, height: 32 };
  const layout = compactGround(ground, new Map(ground.textureKeys.map((key) => [key, texture])));
  const images = lightImages(bakeGroundLight(bytes, ground), scene.width, scene.height);
  layout.light = { ...Object.fromEntries(Object.entries(images).map(([name, { width, height }]) => [name, { path: NAMES[name], width, height }])), rsw: parseWorldLight(world) };
  const { compiled } = legacyGround(bytes);
  return { layout, images: Object.fromEntries(Object.entries(images).map(([name, image]) => [name, { width: image.width, height: image.height, rgba: image.rgba.toString('base64') }])),
    legacy: { sources: legacyRenderSources(), preferences: legacyPreferences(), light: legacyLight(legacyWorldLight(world)), texel: TEXEL,
      compiled: { mesh: [...compiled.mesh], meshVertCount: compiled.meshVertCount, lightmap: [...compiled.lightmap], lightmapSize: compiled.lightmapSize,
        tileColor: [...compiled.tileColor], width: compiled.width, height: compiled.height, textures: compiled.textures } } };
}
// The window the ground paints for a player at (x, y): GND surfaces within 7 cells, 2 cells a surface, on a 10x10 raster one surface wider.
function windowOf(layout, x, y) {
  const ux = Math.floor((x - RADIUS) / 2), uy = Math.floor((y - RADIUS) / 2);
  return { cx: ux - 1, cy: uy - 1, x0: Math.max(0, ux), y0: Math.max(0, uy),
    x1: Math.min(layout.width, Math.floor((x + RADIUS) / 2) + 1), y1: Math.min(layout.height, Math.floor((y + RADIUS) / 2) + 1) };
}
async function prepare(config, fixture, position) {
  const page = await pageFixture(browser, config);
  await page.evaluate(async ({ fixture, position, texel, names }) => {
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
    // One flat colour for every ground texture, on both sides of the comparison.
    const flat = canvasOf(32, 32), fg = flat.getContext('2d'); fg.fillStyle = `rgb(${texel.join(',')})`; fg.fillRect(0, 0, 32, 32);
    f.files['/ro/client/ground/textures/fixture.png'] = await new Promise((resolve) => flat.toBlob(resolve, 'image/png'));
    for (const key of Object.keys(f.layout)) delete f.layout[key];
    Object.assign(f.layout, fixture.layout);
    f.live.playerX = position[0]; f.live.playerY = position[1];
    // Every 2D call the ground makes that costs something, by what it is, with the frame it happened in. The eye's own calls are not the ground's.
    //  texture: a ground texture onto the raster      shade: the scratch onto the raster (blend says which pass)   put: pixels uploaded to the scratch
    //  screen: the raster onto the eye's canvas       scroll: the raster onto itself                             reader: a light picture onto its read-back canvas
    //  read: getImageData of a light picture          made: createImageData of the scratch
    const calls = []; let frame = 0;
    const cache = () => f.groundCanvases.find((canvas) => canvas.width === canvas.height && canvas.width % 350 === 0);
    const ours = (canvas) => f.groundCanvases.includes(canvas);
    const proto = CanvasRenderingContext2D.prototype;
    for (const [op, kindOf] of Object.entries({
      drawImage(image) { return ours(image) ? !ours(this.canvas) ? 'screen' : image === this.canvas ? 'scroll' : 'shade' : !ours(this.canvas) ? null : this.canvas === cache() ? 'texture' : 'reader'; },
      putImageData() { return ours(this.canvas) ? 'put' : null; }, getImageData() { return ours(this.canvas) ? 'read' : null; }, createImageData() { return ours(this.canvas) ? 'made' : null; } })) {
      const original = Reflect.get(proto, op);
      proto[op] = function(...args) {
        const kind = Reflect.apply(kindOf, this, args);
        if (kind) calls.push({ frame, kind, target: `${this.canvas.width}x${this.canvas.height}`, blend: this.globalCompositeOperation });
        return Reflect.apply(original, this, args);
      };
    }
    globalThis.lit = { calls, cache,
      count: (kind, from = 0) => calls.slice(from).filter((call) => call.kind === kind).length,
      step(ms = 16) { frame++; f.step(ms); return frame; },
      // The painted window over black, as Legacy's blended ground lands on its cleared screen.
      window(w) {
        const out = canvasOf((w.x1 - w.x0) * 35, (w.y1 - w.y0) * 35), g = out.getContext('2d');
        g.fillStyle = '#000'; g.fillRect(0, 0, out.width, out.height);
        g.drawImage(cache(), (w.x0 - w.cx) * 35, (w.cy + 10 - w.y1) * 35, out.width, out.height, 0, 0, out.width, out.height);
        return [...g.getImageData(0, 0, out.width, out.height).data];
      } };
  }, { fixture, position, texel: TEXEL, names: NAMES });
  return page;
}
const run = async (config, fixture, position, fn) => { const page = await prepare(config, fixture, position); try { await fn(page); } finally { await page.close(); } };

// Pixel by pixel against Legacy, in the page. A channel may differ by 2 (8-bit rounding of each multiply on our side, float on Legacy's).
// The posterized lightmap colour may land one 16-step apart (less under a translucent tile colour) only where the filtered value sits on a
// step: that is a pixel here and there, never an area, so such pixels are counted and bounded at 0.2 % of the window.
async function compare(page, fixture, w) {
  const result = await page.evaluate(({ legacy, w, side, source }) => {
    const ours = lit.window(w), width = (w.x1 - w.x0) * side;
    const theirs = new Function(`return (${source})`)()({ ...legacy, view: { x0: w.x0, y0: w.y0, columns: w.x1 - w.x0, rows: w.y1 - w.y0, side } });
    let steps = 0, worst = 0; const wrong = [], reds = new Set();
    for (let i = 0; i < ours.length; i += 4) {
      let stepped = false; reds.add(theirs[i]);
      for (let c = 0; c < 3; c++) {
        const delta = Math.abs(ours[i + c] - theirs[i + c]);
        if (delta <= 2) { worst = Math.max(worst, delta); continue; }
        if (delta <= 19) { stepped = true; continue; }
        if (wrong.length < 8) wrong.push({ x: (i / 4) % width, y: Math.floor(i / 4 / width), ours: ours.slice(i, i + 3), legacy: Array.from(theirs.subarray(i, i + 3)) });
      }
      if (stepped) steps++;
    }
    return { ours: ours.length, legacy: theirs.length, steps, worst, wrong, reds: reds.size };
  }, { legacy: fixture.legacy, w, side: SIDE, source: renderLegacyInPage.toString() });
  const pixels = (w.x1 - w.x0) * (w.y1 - w.y0) * SIDE * SIDE;
  assert.deepEqual([result.ours, result.legacy], [pixels * 4, pixels * 4]);
  assert.deepEqual(result.wrong, [], `pixels unlike Legacy (worst in-tolerance delta ${result.worst})`);
  assert.ok(result.steps <= pixels * 0.002, `posterize step ties ${result.steps}/${pixels} must stay a few pixels`);
  // Neither side is a blank or flat picture: the comparison is of light, not of two empty canvases.
  assert.ok(result.reds > 40, 'Legacy render has light variation');
  return { pixels, steps: result.steps, worst: result.worst };
}

test('M71 lit ground equals Legacy Ground.fs: dungeon light, shadow, posterized glow, tinted and translucent tiles, a hole', { timeout: 120000 }, async () => {
  const fixture = fixtureOf(litScene(1), DUNGEON), w = windowOf(fixture.layout, 10, 10);
  assert.deepEqual([w.x0, w.x1, w.y0, w.y1], [1, 9, 1, 9], 'window covers the hole at 4,5 and its neighbours');
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    assert.equal(await page.evaluate(() => f.state().status), 'ready');
    console.log('LEGACY-COMPARE dungeon ' + JSON.stringify(await compare(page, fixture, w)));
    // The light really is on: the same window unlit would be the flat texture colour everywhere.
    assert.deepEqual(await page.evaluate(({ w, red }) => { const ours = lit.window(w); return [ours.some((v, i) => i % 4 === 0 && v < red - 60), ours.some((v, i) => i % 4 === 0 && v > red - 140)]; },
      { w, red: TEXEL[0] }), [true, true]);
  });
});

test('M71 lit ground equals Legacy Ground.fs at the map edge: the tile colour wraps, daylight and dim light', { timeout: 120000 }, async () => {
  for (const [name, light, seed] of /** @type {any[][]} */ ([['daylight', DAYLIGHT, 2], ['dim', DIM, 3]])) {
    const fixture = fixtureOf(litScene(seed), light), w = windowOf(fixture.layout, 20, 20);
    assert.deepEqual([w.x0, w.x1, w.y0, w.y1], [6, 12, 6, 12], 'window reaches the east and north edges');
    await run({}, fixture, [20, 20], async (page) => {
      await page.evaluate(() => f.open());
      console.log(`LEGACY-COMPARE ${name} ` + JSON.stringify(await compare(page, fixture, w)));
      // The raster reaches three surfaces past the east and north edges: only the 7x7 surfaces of the map under it are ever painted.
      assert.deepEqual(await page.evaluate(() => { for (let i = 0; i < 30; i++) lit.step(); return [lit.count('put'), lit.count('texture')]; }), [49, 0]); // a lit tile is computed whole: one upload, no texture draw (12/01 iOS)
    });
  }
});

test('M71 lit ground equals Legacy Ground.fs after walking: tiles painted a few per frame are lit like the first window', { timeout: 120000 }, async () => {
  const fixture = fixtureOf(litScene(1), DUNGEON);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    // Walk north-east two surfaces, a quarter cell a frame, then stand until the ring is done.
    await page.evaluate(() => { for (let i = 0; i < 16; i++) { f.live.playerX += .25; f.live.playerY += .25; lit.step(); } for (let i = 0; i < 40; i++) lit.step(); });
    assert.deepEqual(await page.evaluate(() => [f.live.playerX, f.live.playerY]), [14, 14]);
    await compare(page, fixture, windowOf(fixture.layout, 14, 14));
  });
});

// G8L-211 12/01 (user iPhone, gef_dun01 / pay_dun04 "a map in squares"): a GPU-backed 2D canvas (iOS Safari) may read a canvas source of
// drawImage only when the destination is used, not at the call. Emulated here: a draw whose source is another canvas runs when the raster is next
// read or shown, with the source as it is then. Under that the window must still be Legacy's, and its GND surface edges no harder than inside.
// A map lit as a real one is: one smooth field of shadow and glow cut into 8x8 lightmaps that share their border texels with the neighbour
// (Legacy samples 0.125..0.875 of each, Loaders/Ground.js:450-455), white opaque tiles, no holes. Legacy draws it without a seam.
function smoothScene({ glow = true } = {}) {
  const width = 12, height = 12, lights = [], tiles = [], surfaces = [];
  const field = (u, v) => [Math.round(140 + 100 * Math.sin(u / 9) * Math.cos(v / 11)), Math.round(40 + 14 * Math.sin((u + v) / 13))];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const shadow = [], lit = [];
    for (let j = 0; j < 8; j += 1) for (let i = 0; i < 8; i += 1) { const [sh, gl] = field(x * 6 + i, y * 6 + j); shadow.push(sh); lit.push(...(glow ? [gl, gl, gl >> 1] : [0, 0, 0])); }
    lights.push({ shadow, glow: lit });
    surfaces.push({ up: tiles.length, front: tiles.length, right: tiles.length });
    tiles.push({ light: lights.length - 1, color: [255, 255, 255, 255] });
  }
  return { width, height, lights, tiles, surfaces };
}
async function seams(page) {
  return page.evaluate(() => {
    const cache = lit.cache(), width = cache.width, side = width / 10, px = cache.getContext('2d').getImageData(0, 0, width, width).data;
    const luma = (x, y) => { const i = (x + y * width) * 4; return px[i + 3] ? 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] : NaN; };
    let edge = 0, edges = 0, inside = 0, insides = 0;
    // Painted pixels only (a hole or an unpainted surface is no step of light); across x and across y alike.
    for (let y = 0; y < width; y++) for (let x = 0; x + 1 < width; x++) for (const [p, q] of [[luma(x, y), luma(x + 1, y)], [luma(y, x), luma(y, x + 1)]]) {
      if (Number.isNaN(p) || Number.isNaN(q)) continue;
      if ((x + 1) % side === 0) { edge += Math.abs(p - q); edges++; } else { inside += Math.abs(p - q); insides++; }
    }
    return { edge: +(edge / edges).toFixed(2), inside: +(inside / insides).toFixed(2), ratio: +((edge / edges) / (inside / insides)).toFixed(3), edges };
  });
}
test('iOS canvas semantics (a canvas source read at flush): the lit window still equals Legacy and its tile edges are no seams', { timeout: 180000 }, async () => {
  const fixture = fixtureOf(smoothScene(), DUNGEON);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => {
      const proto = CanvasRenderingContext2D.prototype, draw = Reflect.get(proto, 'drawImage'), read = Reflect.get(proto, 'getImageData'), queue = [];
      const flush = () => { for (const q of queue.splice(0)) { const { ctx } = q, op = ctx.globalCompositeOperation, tr = ctx.getTransform();
        ctx.globalCompositeOperation = q.op; ctx.setTransform(q.tr); Reflect.apply(draw, ctx, [q.image, ...q.args]); ctx.globalCompositeOperation = op; ctx.setTransform(tr); } };
      proto.drawImage = function(image, ...args) {
        if (image instanceof HTMLCanvasElement && image !== this.canvas && f.groundCanvases.includes(this.canvas)) {
          queue.push({ ctx: this, image, args, op: this.globalCompositeOperation, tr: this.getTransform() }); return undefined;
        }
        if (queue.length && image instanceof HTMLCanvasElement) flush(); // the raster is shown or read: what it was asked to draw happens now
        return Reflect.apply(draw, this, [image, ...args]);
      };
      proto.getImageData = function(...args) { if (queue.length) flush(); return Reflect.apply(read, this, args); };
    });
    await page.evaluate(() => f.open());
    // The first window at once (63 tiles in one frame), then a walk lit four tiles a frame.
    const first = await seams(page); console.log('SEAMS-IOS first ' + JSON.stringify(first));
    await compare(page, fixture, windowOf(fixture.layout, 10, 10));
    await page.evaluate(() => { for (let i = 0; i < 16; i++) { f.live.playerX += .25; f.live.playerY += .25; lit.step(); } for (let i = 0; i < 40; i++) lit.step(); });
    const walked = await seams(page); console.log('SEAMS-IOS walked ' + JSON.stringify(walked));
    await compare(page, fixture, windowOf(fixture.layout, 14, 14));
    for (const [name, seam] of [['first window', first], ['after walking', walked]])
      assert.ok(seam.ratio < 1.3, `${name}: a luma step across a GND surface edge is ${seam.ratio.toFixed(2)}x one inside a surface`);
  });
});

// The lit path reads its texel itself (shadeTile) where the unlit one lets drawImage pick it (paint). Both must pick the same one: with no glow,
// the lit pixel of a patterned texture is the lit pixel of a white one times the texel the unlit ground shows there.
async function windowWith(fixture, texture, light) {
  const layout = light ? fixture.layout : Object.fromEntries(Object.entries(fixture.layout).filter(([key]) => key !== 'light'));
  let out = null;
  await run({}, { ...fixture, layout }, [10, 10], async (page) => {
    await page.evaluate(async (kind) => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32; const g = canvas.getContext('2d');
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { g.fillStyle = kind === 'white' ? '#fff' : `rgb(${x * 8},${y * 8},${(x * 37 + y * 11) & 255})`; g.fillRect(x, y, 1, 1); }
      f.files['/ro/client/ground/textures/fixture.png'] = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      await f.open();
    }, texture);
    out = await page.evaluate((w) => lit.window(w), windowOf(fixture.layout, 10, 10));
  });
  return out;
}
test('a lit tile takes the texel paint() takes: lit(pattern) = lit(white) x unlit(pattern) / 255', { timeout: 180000 }, async () => {
  const fixture = fixtureOf(smoothScene({ glow: false }), DUNGEON);
  const [pattern, white, texels] = [await windowWith(fixture, 'pattern', true), await windowWith(fixture, 'white', true), await windowWith(fixture, 'pattern', false)];
  assert.equal(pattern.length, texels.length);
  let worst = 0, wrong = 0, spread = new Set();
  for (let i = 0; i < pattern.length; i++) {
    if (i % 4 === 3) continue;
    const delta = Math.abs(pattern[i] - white[i] * texels[i] / 255);
    worst = Math.max(worst, delta); if (delta > 3) wrong++; spread.add(texels[i]);
  }
  console.log('TEXEL-MATCH ' + JSON.stringify({ worst: +worst.toFixed(2), wrong, values: spread.size }));
  assert.ok(spread.size > 100, 'the texture is a pattern, not a colour');
  assert.equal(wrong, 0, `channels off the texel paint() picks (worst ${worst.toFixed(2)})`);
});

test('per-frame cost (simulation): a standing frame is one draw and no upload, read-back or allocation; a walking frame lights at most four tiles', { timeout: 120000 }, async () => {
  const fixture = fixtureOf(litScene(1), DUNGEON);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    // Load: three pictures and the one texture read back once each, one tile of pixels made, the 8x8 window lit at once (63 tiles: one is the hole), a pixel upload per tile.
    const loaded = await page.evaluate(() => ({ canvases: f.groundCanvases.length, requests: f.requests.length, read: lit.count('read'), made: lit.count('made'),
      reader: lit.count('reader') }));
    assert.deepEqual(loaded, { canvases: 5, requests: 6, read: 4, made: 1, reader: 4 });
    assert.ok(await page.evaluate(() => lit.count('put') >= 63 && lit.count('put') <= 67), 'the window, and at most one frame of the ring');
    // The ring around the window follows, a few tiles a frame, until the 10x10 raster is whole: 100 surfaces less the two holes.
    const ring = await page.evaluate(() => { const rows = []; for (let i = 0; i < 30; i++) { const from = lit.calls.length; lit.step(); rows.push(lit.count('put', from)); } return rows; });
    assert.ok(Math.max(...ring) <= 4 && Math.max(...ring) >= 3, `ring tiles per frame ${ring}`);
    assert.deepEqual(await page.evaluate(() => [lit.count('put'), lit.count('texture')]), [98, 0]);
    const standing = await page.evaluate(() => {
      const from = lit.calls.length, frames = new Map();
      for (let i = 0; i < 120; i++) lit.step();
      for (const call of lit.calls.slice(from)) frames.set(call.frame, [...(frames.get(call.frame) ?? []), call.kind]);
      return { frames: frames.size, kinds: [...new Set([...frames.values()].map((kinds) => kinds.join('+')))], canvases: f.groundCanvases.length, requests: f.requests.length };
    });
    assert.deepEqual(standing, { frames: 120, kinds: ['screen'], canvases: 5, requests: 6 },
      'standing still: one raster draw a frame; nothing painted, uploaded, read back, allocated or fetched');
    const walking = await page.evaluate(() => {
      const start = lit.calls.length, perFrame = [];
      // A quarter cell a frame: faster than the slow-walk ring budget of three, so the full four tiles a frame are asked for.
      for (let i = 0; i < 40; i++) {
        f.live.playerX += .25; if (i % 2) f.live.playerY += .25;
        const from = lit.calls.length; lit.step();
        perFrame.push({ put: lit.count('put', from), texture: lit.count('texture', from), shade: lit.count('shade', from), screen: lit.count('screen', from),
          scroll: lit.count('scroll', from), load: lit.count('read', from) + lit.count('made', from) + lit.count('reader', from) });
      }
      const raster = lit.cache().getContext('2d').getImageData(0, 0, lit.cache().width, lit.cache().height).data;
      let translucent = false; for (let i = 3; i < raster.length && !translucent; i += 4) translucent = raster[i] > 0 && raster[i] < 255;
      return { perFrame, translucent, blends: [...new Set(lit.calls.slice(start).filter((call) => call.kind === 'shade').map((call) => call.blend))].sort((a, b) => a.localeCompare(b)),
        canvases: f.groundCanvases.length, requests: f.requests.length, state: f.state() };
    });
    const total = (key) => walking.perFrame.reduce((n, row) => n + row[key], 0), most = (key) => Math.max(...walking.perFrame.map((row) => row[key]));
    assert.ok(total('put') >= 20, `the walk must paint new tiles (painted ${total('put')})`);
    assert.equal(most('put'), 4, 'tilesPerFrame bounds the lit tiles of one frame');
    for (const row of walking.perFrame) {
      assert.equal(row.texture, 0, 'one pixel upload per painted tile, no texture draw');
      assert.equal(row.shade, 0, 'no blend: no canvas rewritten per tile is ever drawn from (12/01 iOS)');
      assert.equal(row.screen, 1); assert.ok(row.scroll <= 1); assert.equal(row.load, 0, 'no read-back, no new ImageData and no decode while walking');
    }
    assert.ok(walking.translucent, 'the walk crosses translucent tiles');
    assert.ok(walking.perFrame.some((row) => row.put > 0 && row.texture + row.shade === 0), 'and frames that light tiles with uploads alone');
    assert.deepEqual(walking.blends, []);
    assert.equal(walking.canvases, 5, 'no canvas is made after load'); assert.equal(walking.requests, 6, 'nothing is fetched after load');
    assert.equal(walking.state.status, 'ready');
    console.log('FRAME-COST ' + JSON.stringify({ load: loaded, standingFrames: standing.frames, standingCallsPerFrame: standing.kinds, walkFrames: walking.perFrame.length,
      walkTilesLit: total('put'), walkMaxTilesPerFrame: most('put'), walkMaxShadeDrawsPerFrame: most('shade'), walkMaxGroundCallsPerFrame: Math.max(...walking.perFrame.map((row) => row.put + row.texture + row.shade + row.screen + row.scroll)) }));
  });
});

test('light is read once per map: three pictures, their bytes accounted, released on close and loaded again on reopen', { timeout: 120000 }, async () => {
  const fixture = fixtureOf(litScene(1), DUNGEON), bytes = 12 * 8 * 12 * 8 * 4 + 12 * 12 * 4;
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => f.requests.map((r) => r.url)), ['/ro/data/odin-ground-index.json', '/ro/client/ground/layouts/south.json',
      '/ro/client/ground/textures/fixture.png', NAMES.glow, NAMES.shadow, NAMES.color]);
    assert.equal(await page.evaluate(() => f.state().lightBytes), bytes);
    // The decoded pictures are closed as soon as they are read, and the read-back canvases given back.
    assert.deepEqual(await page.evaluate(() => f.bitmaps.map((b) => b.closed)), [false, true, true, true]);
    assert.deepEqual(await page.evaluate(() => f.groundCanvases.map((c) => [c.width, c.height])), [[1, 1], [1, 1], [1, 1], [1, 1], [350, 350]]);
    await page.evaluate(() => { f.eye.close(); f.step(1000); });
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes, f.state().cacheBytes]), ['closed', 0, 0]);
    assert.deepEqual(await page.evaluate(() => f.groundCanvases.map((c) => [c.width, c.height])), Array(5).fill([1, 1]));
    assert.equal(await page.evaluate(() => f.bitmaps.every((b) => b.closed)), true);
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes, f.requests.length]), ['ready', bytes, 11]);
    await compare(page, fixture, windowOf(fixture.layout, 10, 10));
  });
});

test('closing the eye ends the lit ground at once: no ground call in any frame of the closing 0.9 s, and no frame is left scheduled after it', { timeout: 120000 }, async () => {
  await run({}, whole(), [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    const seen = await page.evaluate(() => {
      for (let i = 0; i < 30; i++) lit.step();
      const from = lit.calls.length, requests = f.requests.length;
      f.eye.close();
      const s = f.state(), atOnce = [s.status, s.lightBytes, s.dataBytes, s.textureBytes, s.cacheBytes, f.groundCanvases.every((c) => c.width === 1 && c.height === 1), f.bitmaps.every((b) => b.closed)];
      // Frame by frame, 16 ms each, for as long as the eye schedules one; then ten more steps of the clock with nothing scheduled.
      let frames = 0; const perFrame = [];
      while (f.frames.size && frames < 200) { const before = lit.calls.length; lit.step(16); frames++; perFrame.push(lit.calls.length - before); }
      const drawn = f.draws.length; for (let i = 0; i < 10; i++) lit.step(16);
      return { atOnce, frames, ground: lit.calls.slice(from).map((call) => call.kind), busiest: Math.max(...perFrame), scheduled: f.frames.size, drawnAfter: f.draws.length - drawn, asked: f.requests.length - requests,
        canvases: f.groundCanvases.length, state: [f.state().status, f.state().lightBytes] };
    });
    assert.ok(seen.frames >= 56 && seen.frames <= 58, `the closing takes 0.9 s of 16 ms frames (${seen.frames})`);
    assert.deepEqual({ ...seen, frames: 0 }, { atOnce: ['closed', 0, 0, 0, 0, true, true], frames: 0, ground: [], busiest: 0, scheduled: 0, drawnAfter: 0, asked: 0, canvases: 5, state: ['closed', 0] });
  });
});

test('map change drops the old light before the next map draws; an unlit pack still draws as it did', { timeout: 120000 }, async () => {
  const fixture = fixtureOf(litScene(1), DUNGEON), w = windowOf(fixture.layout, 10, 10);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    await page.evaluate((w) => { lit.kept = lit.window(w); }, w);
    // The next map is a pack made before the light: no light key at all.
    await page.evaluate(async () => { delete f.layout.light; f.live.map = 'pay_fild01'; f.step(); await f.provider.settled(); f.step(); });
    assert.deepEqual(await page.evaluate(() => [f.state().map, f.state().status, f.state().lightBytes]), ['pay_fild01', 'ready', 0]);
    const calls = await page.evaluate(() => lit.calls.length);
    // Unlit: every painted pixel is the texture's own colour (the hole at 4,5 stays the black it is drawn over).
    const plain = await page.evaluate(({ w, side, texel }) => {
      const out = lit.window(w), unlike = [];
      for (let i = 0; i < out.length; i += 4) {
        const x = (i / 4) % (8 * side), y = Math.floor(i / 4 / (8 * side)), hole = Math.floor(x / side) + w.x0 === 4 && w.y1 - 1 - Math.floor(y / side) === 5;
        if ((hole ? [0, 0, 0] : texel).some((v, c) => out[i + c] !== v) && unlike.length < 5) unlike.push([x, y, ...out.slice(i, i + 3)]);
      }
      return { pixels: out.length / 4, unlike, changed: out.some((v, i) => v !== lit.kept[i]) };
    }, { w, side: SIDE, texel: TEXEL });
    assert.deepEqual(plain, { pixels: 8 * 8 * SIDE * SIDE, unlike: [], changed: true });
    assert.deepEqual(await page.evaluate((from) => [...new Set(lit.calls.slice(from).map((call) => call.kind))].sort((a, b) => a.localeCompare(b)), calls), ['screen'], 'reading the unlit window back costs no light work');
    assert.equal(await page.evaluate(() => lit.count('made')), 1, 'no scratch is made for an unlit map');
    assert.equal(await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).length), 3, 'the unlit map asks for no light');
  });
});

test('M71 lit ground equals Legacy Ground.fs under lights that clamp: over-bright, negative, and a sun below the horizon', { timeout: 120000 }, async () => {
  // Ground.fs:45-46 clamp(.., 0.0, 1.0) on both factors and Ground.vs:29 max(dot, 0.0). Channel 0 runs over 1, channel 1 under 0; then latitude 120.
  for (const [name, light] of /** @type {any[][]} */ ([['overdriven', { longitude: 45, latitude: 30, diffuse: [1.5, 0.2, 0.9], ambient: [0.9, -0.5, 0.3], opacity: 1 }],
    ['below the horizon', { longitude: 200, latitude: 120, diffuse: [0.8, 0.6, 0.4], ambient: [0.35, 0.45, 0.55], opacity: 1 }],
    ['env under zero', { longitude: 0, latitude: 0, diffuse: [0, 0.5, 3], ambient: [-1, 0.2, 0.1], opacity: 1 }]])) {
    const fixture = fixtureOf(litScene(1), light), w = windowOf(fixture.layout, 10, 10);
    await run({}, fixture, [10, 10], async (page) => {
      await page.evaluate(() => f.open());
      console.log(`LEGACY-COMPARE ${name} ` + JSON.stringify(await compare(page, fixture, w)));
    });
  }
});

// Every way a light can be broken, one at a time. The ground is all or nothing: a broken light is a failed ground and the minimap stays.
const whole = () => fixtureOf(litScene(1), DUNGEON);
const broken = /** @type {any[][]} */ ([
  ['light is null', (layout) => { layout.light = null; }],
  // Every kind of value where the light, its rsw or one of its pictures should be an object: with or without the optional chains
  // (odin-ground.js lightImage, validateLight) each of these is a failed ground, by a refusal or by a TypeError that select catches.
  ['light is 0', (layout) => { layout.light = 0; }],
  ['light is false', (layout) => { layout.light = false; }],
  ['light is text', (layout) => { layout.light = 'light'; }],
  ['light is a list', (layout) => { layout.light = []; }],
  ['light is empty', (layout) => { layout.light = {}; }],
  ['rsw is null', (layout) => { layout.light.rsw = null; }],
  ['rsw is 0', (layout) => { layout.light.rsw = 0; }],
  ['rsw is text', (layout) => { layout.light.rsw = 'rsw'; }],
  ['rsw is a list', (layout) => { layout.light.rsw = []; }],
  ['glow is null', (layout) => { layout.light.glow = null; }],
  ['glow is 0', (layout) => { layout.light.glow = 0; }],
  ['glow is its path alone', (layout) => { layout.light.glow = layout.light.glow.path; }],
  ['shadow is null', (layout) => { layout.light.shadow = null; }],
  ['shadow is false', (layout) => { layout.light.shadow = false; }],
  ['color is null', (layout) => { layout.light.color = null; }],
  ['color is a list', (layout) => { layout.light.color = []; }],
  ['no rsw', (layout) => { delete layout.light.rsw; }],
  ['latitude is text', (layout) => { layout.light.rsw.latitude = '72'; }],
  ['latitude is missing', (layout) => { layout.light.rsw.latitude = null; }],
  ['diffuse has two channels', (layout) => { layout.light.rsw.diffuse = [0.5, 0.5]; }],
  ['diffuse is not a list', (layout) => { layout.light.rsw.diffuse = { 0: 0.5, 1: 0.5, 2: 0.5, length: 3 }; }],
  ['diffuse channel is text', (layout) => { layout.light.rsw.diffuse[2] = '0.5'; }],
  ['ambient has four channels', (layout) => { layout.light.rsw.ambient = [0.1, 0.1, 0.1, 0.1]; }],
  ['ambient channel is missing', (layout) => { layout.light.rsw.ambient[1] = null; }],
  ['glow missing', (layout) => { delete layout.light.glow; }],
  ['glow outside the light folder', (layout) => { layout.light.glow.path = '/ro/client/ground/textures/glow.webp'; }],
  ['glow path is not text', (layout) => { layout.light.glow.path = ['/ro/client/ground/light/glow.webp']; }],
  ['glow is a png', (layout) => { layout.light.glow.path = '/ro/client/ground/light/glow.png'; }],
  ['glow path escapes', (layout) => { layout.light.glow.path = '/ro/client/ground/light/../light/glow.webp'; }],
  ['glow too narrow', (layout) => { layout.light.glow.width -= 8; }],
  ['glow too tall', (layout) => { layout.light.glow.height += 8; }],
  ['shadow missing', (layout) => { delete layout.light.shadow; }],
  ['shadow too wide', (layout) => { layout.light.shadow.width += 8; }],
  ['shadow too short', (layout) => { layout.light.shadow.height -= 8; }],
  ['color missing', (layout) => { delete layout.light.color; }],
  ['color one surface wider than the map', (layout) => { layout.light.color.width += 1; }],
  ['color without its alpha rows', (layout) => { layout.light.color.height /= 2; }],
]);
for (const [name, breakIt] of broken) test(`broken light (${name}) is a failed ground with the minimap kept, and no light picture is fetched for it`, { timeout: 60000 }, async () => {
  const fixture = whole(); breakIt(fixture.layout);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    assert.equal(await page.evaluate(() => f.state().status), 'failed');
    assert.deepEqual(await page.evaluate(() => f.requests.map((r) => r.url)), ['/ro/data/odin-ground-index.json', '/ro/client/ground/layouts/south.json'], 'refused before any picture is downloaded');
    assert.equal(await page.evaluate(() => f.bitmaps.length), 0, 'and before any decode');
    assert.equal(await page.evaluate(() => f.draws.some((d) => d.kind === 'minimap')), true, 'minimap drawn');
    assert.equal(await page.evaluate(() => f.bitmaps.every((b) => b.closed)), true, 'textures released');
  });
});
test('whole light control: the fixture every broken case starts from is ready, and a light the page does not use may be anything', { timeout: 60000 }, async () => {
  const fixture = whole();
  // Longitude and opacity do not reach a flat floor's light (ambientOf): the page does not judge them.
  fixture.layout.light.rsw.longitude = 'east'; delete fixture.layout.light.rsw.opacity;
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    assert.equal(await page.evaluate(() => f.state().status), 'ready');
    await compare(page, whole(), windowOf(fixture.layout, 10, 10));
  });
});

test('light size limit: 65536 surfaces (16 MiB of lightmap) load, one more is refused', { timeout: 300000 }, async () => {
  const flatLight = (width, height) => ({ glow: { path: NAMES.glow, width: width * 8, height: height * 8 }, shadow: { path: NAMES.shadow, width: width * 8, height: height * 8 },
    color: { path: NAMES.color, width, height: height * 2 }, rsw: DAYLIGHT });
  for (const [width, height, status] of [[256, 256, 'ready'], [257, 256, 'failed']]) {
    const page = await pageFixture(browser, {});
    try {
      await page.evaluate(async ({ width, height, light }) => {
        const blobOf = async (w, h, fill) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, w, h); return new Promise((resolve) => c.toBlob(resolve, 'image/webp', 1)); };
        f.files[light.glow.path] = await blobOf(width * 8, height * 8, '#000'); f.files[light.shadow.path] = await blobOf(width * 8, height * 8, '#fff');
        f.files[light.color.path] = await blobOf(width, height * 2, '#fff');
        Object.assign(f.layout, { width, height, surfaces: Array(width * height).fill(0), light });
        await f.open();
      }, { width, height, light: flatLight(width, height) });
      assert.equal(await page.evaluate(() => f.state().status), status, `${width}x${height}`);
      assert.equal(await page.evaluate(() => f.state().lightBytes), status === 'ready' ? 256 * 256 * 256 + 256 * 256 * 4 : 0);
      assert.equal(await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).length), status === 'ready' ? 3 : 0);
    } finally { await page.close(); }
  }
});

test('a light picture file past 16 MiB is refused as it downloads, and one of exactly 16 MiB loads', { timeout: 300000 }, async () => {
  // The bound is the one the generator packs under (scripts/lib/odin-ground-pack.mjs LIGHT_BYTES): no light picture of a real map is larger.
  const LIMIT = 16 * 1024 * 1024, lightBytes = 12 * 8 * 12 * 8 * 4 + 12 * 12 * 4;
  for (const [name, index, extra, status] of /** @type {any[][]} */ ([['glow', 1, 0, 'ready'], ['glow', 1, 1, 'failed'], ['shadow', 2, 1, 'failed'], ['color', 3, 1, 'failed']])) {
    const fixture = whole();
    await run({}, fixture, [10, 10], async (page) => {
      // The right picture with zero bytes after it: a decoder reads the RIFF it is given and nothing past it, so only the size of the file differs.
      const served = await page.evaluate(async ({ url, size }) => {
        const right = f.files[url]; f.files[url] = new Blob([right, new Uint8Array(size - right.size)], { type: right.type });
        await f.open();
        return [f.files[url].size, roOdinGround.LIMITS.lightBytes];
      }, { url: NAMES[name], size: LIMIT + extra });
      assert.deepEqual(served, [LIMIT + extra, LIMIT], `${name} +${extra}`);
      const lights = await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).map((r) => r.url));
      if (status === 'ready') {
        assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes]), ['ready', lightBytes], 'a picture of exactly the bound is whole');
        assert.deepEqual(lights, [NAMES.glow, NAMES.shadow, NAMES.color]);
        await compare(page, fixture, windowOf(fixture.layout, 10, 10));
        return;
      }
      assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes, f.state().cacheBytes, f.bitmaps.every((b) => b.closed)]), ['failed', 0, 0, true], `${name}: one byte past the bound`);
      assert.deepEqual(lights, [NAMES.glow, NAMES.shadow, NAMES.color].slice(0, index), `${name}: no later picture is asked for`);
      // The oversized picture is never decoded, drawn or read: the texture and the pictures before it were, this one was not.
      assert.deepEqual(await page.evaluate(() => [f.bitmaps.length, lit.count('reader'), lit.count('read')]), [index, index - 1, index - 1]);
      assert.equal(await page.evaluate(() => f.draws.some((d) => d.kind === 'minimap')), true, 'minimap drawn');
      assert.equal(await page.evaluate(() => { const n = f.requests.length; for (let i = 0; i < 10; i++) f.step(); return f.requests.length - n; }), 0, 'no retry per frame');
    });
  }
});

test('a light picture that fails to download fails the ground and is not asked for again', { timeout: 120000 }, async () => {
  for (const name of ['glow', 'shadow', 'color']) await run({ fail: `${name}.webp` }, whole(), [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes, f.bitmaps.every((b) => b.closed)]), ['failed', 0, true], `${name} download`);
    assert.equal(await page.evaluate(() => f.draws.some((d) => d.kind === 'minimap')), true);
    assert.equal(await page.evaluate(() => { const n = f.requests.length; for (let i = 0; i < 10; i++) f.step(); return f.requests.length - n; }), 0, 'no retry per frame');
  });
});

test('a light picture whose file is one texel off the size its layout says is refused from its header, before any decode', { timeout: 120000 }, async () => {
  // The file on the server is right in everything but one axis, one lightmap texel (or one surface) too many.
  for (const [index, name] of [[1, 'glow'], [2, 'shadow'], [3, 'color']]) for (const axis of ['width', 'height']) await run({}, whole(), [10, 10], async (page) => {
    await page.evaluate(async ({ url, axis }) => {
      const right = await createImageBitmap(f.files[url]), canvas = document.createElement('canvas');
      canvas.width = right.width + (axis === 'width' ? 1 : 0); canvas.height = right.height + (axis === 'height' ? 1 : 0);
      canvas.getContext('2d').drawImage(right, 0, 0);
      f.files[url] = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 1));
      await f.open();
    }, { url: NAMES[name], axis });
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes]), ['failed', 0], `${name} ${axis}`);
    assert.equal(await page.evaluate(() => f.bitmaps.length), index, `${name} ${axis}: the pictures before it were decoded, this one was not`);
    assert.deepEqual(await page.evaluate(() => [lit.count('reader'), lit.count('read'), f.bitmaps.every((b) => b.closed)]), [index - 1, index - 1, true]);
    assert.equal(await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).length), index, `${name} ${axis}: no later picture is asked for`);
  });
});

test('a decoded light picture of the wrong size is refused and closed', { timeout: 120000 }, async () => {
  for (const [axis, index] of [['width', 1], ['height', 2], ['width', 3]]) {
    const page = await prepare({}, whole(), [10, 10]);
    try {
      // The decoder answers with a real bitmap one pixel larger on one axis than the picture it was given, for the index-th decode (0 is the texture).
      await page.evaluate(({ axis, index }) => {
        const original = globalThis.createImageBitmap;
        let decodes = 0;
        globalThis.createImageBitmap = async (blob) => {
          const bitmap = await original(blob);
          if (decodes++ !== index) return bitmap;
          return original(blob, { resizeWidth: bitmap.width + (axis === 'width' ? 1 : 0), resizeHeight: bitmap.height + (axis === 'height' ? 1 : 0), resizeQuality: 'pixelated' });
        };
      }, { axis, index });
      await page.evaluate(() => f.open());
      assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().lightBytes]), ['failed', 0], `${axis} of decode ${index}`);
      assert.equal(await page.evaluate(() => f.bitmaps.length), index + 1); assert.equal(await page.evaluate(() => f.bitmaps.every((b) => b.closed)), true);
      assert.deepEqual(await page.evaluate(() => [lit.count('read'), lit.count('reader')]), [index - 1, index - 1], 'the wrong picture is never drawn or read');
    } finally { await page.close(); }
  }
});

test('closing or changing map while a light picture is on its way aborts it and keeps nothing', { timeout: 300000 }, async () => {
  for (const [index, defer] of [[1, 'glow.webp'], [2, 'shadow.webp'], [3, 'color.webp']]) for (const action of ['close', 'map']) {
    await run({ defer }, whole(), [10, 10], async (page) => {
      await page.evaluate(async () => { f.eye.open(false); f.step(); await f.deferred; });
      await page.evaluate(async (action) => {
        f.old = f.provider.settled();
        if (action === 'close') { f.eye.close(); f.step(1000); }
        else { delete f.layout.light; f.live.map = 'pay_fild01'; f.step(); }
      }, action);
      assert.equal(await page.evaluate((defer) => f.requests.find((r) => r.url.endsWith(defer)).signal.aborted, defer), true, `${defer} ${action}`);
      await page.evaluate(async () => { for (const resolve of f.gates) resolve(); await f.old; await f.provider.settled(); f.step(); });
      const state = await page.evaluate(() => f.state());
      if (action === 'close') assert.deepEqual([state.status, state.lightBytes], ['closed', 0]);
      else assert.deepEqual([state.map, state.status, state.lightBytes], ['pay_fild01', 'ready', 0], 'the stale light never lands on the next map');
      assert.equal(await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).length), index, 'no later picture is asked for');
    });
  }
});

test('closing or changing map while a light picture is being decoded closes it unread and asks for no later picture', { timeout: 300000 }, async () => {
  // Every decode waits at a gate: the texture's and index - 1 light pictures' are let through, the index-th light picture's is held.
  for (const index of [1, 2, 3]) for (const action of ['close', 'map']) await run({ deferDecode: true }, whole(), [10, 10], async (page) => {
    await page.evaluate(async () => { f.eye.open(false); f.step(); await f.deferred; });
    for (let through = 0; through < index; through++) {
      await page.waitForFunction((n) => f.bitmaps.length === n && f.gates.length === 1, through + 1, { timeout: 30000 });
      await page.evaluate(() => f.gates.shift()());
    }
    await page.waitForFunction((n) => f.bitmaps.length === n && f.gates.length === 1, index + 1, { timeout: 30000 });
    await page.evaluate(async (action) => {
      f.old = f.provider.settled();
      if (action === 'close') { f.eye.close(); f.step(1000); } else { f.live.map = 'nowhere'; f.step(); }
      f.gates.shift()(); await f.old;
    }, action);
    assert.equal(await page.evaluate((n) => f.bitmaps[n].closed, index), true, `${action}: the held light picture ${index} is closed`);
    assert.deepEqual(await page.evaluate(() => [lit.count('reader'), lit.count('read')]), [index - 1, index - 1], `${action}: the stale picture is never drawn or read`);
    assert.equal(await page.evaluate(() => f.requests.filter((r) => r.url.includes('/light/')).length), index, `${action}: no later picture is asked for`);
    assert.equal(await page.evaluate(() => f.state().lightBytes), 0);
    if (action === 'close') assert.equal(await page.evaluate(() => f.state().status), 'closed');
  });
});

test('a restored 2D context repaints the lit window with the same light', { timeout: 120000 }, async () => {
  const fixture = whole(), w = windowOf(fixture.layout, 10, 10);
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    const repainted = await page.evaluate((w) => {
      const first = lit.window(w), cache = lit.cache(), g = cache.getContext('2d');
      g.clearRect(0, 0, 350, 350); cache.dispatchEvent(new Event('contextrestored'));
      const blank = lit.window(w), from = lit.calls.length; lit.step();
      const again = lit.window(w);
      return { blank: blank.every((v, i) => i % 4 === 3 || v === 0), same: again.every((v, i) => v === first[i]), put: lit.count('put', from), made: lit.count('made', from) };
    }, w);
    // The tile pixels outlive a context restore of the raster: nothing is made again.
    assert.deepEqual(repainted, { blank: true, same: true, put: 63, made: 0 });
    assert.equal(await page.evaluate(() => f.groundCanvases.length), 5, 'on the same canvases');
  });
});

test('a new scale makes the tile pixels again, once, and a ground whose texture read-back has no 2D context fails whole', { timeout: 120000 }, async () => {
  const fixture = whole();
  await run({}, fixture, [10, 10], async (page) => {
    await page.evaluate(() => f.open());
    const result = await page.evaluate(() => {
      const target = document.createElement('canvas').getContext('2d'), view = { map: 'prt_fild08', x: 10, y: 10, pxPerCell: 35 };
      const from = lit.calls.length, drawn = f.provider.draw(target, view), put = lit.count('put', from), again = f.provider.draw(target, view);
      return { drawn, again, made: lit.count('made', from), canvases: f.groundCanvases.map((c) => [c.width, c.height]),
        put, shadeTargets: [...new Set(lit.calls.slice(from).filter((call) => call.kind === 'put').map((call) => call.target))] };
    });
    // The whole window is lit again at the new scale in the one draw that changes it, on the same two canvases.
    assert.deepEqual(result, { drawn: true, again: true, made: 1, canvases: [[1, 1], [1, 1], [1, 1], [1, 1], [700, 700]], put: 63, shadeTargets: ['700x700'] });
  });
  // No context to read the texture back: the lit ground cannot be painted, so the ground fails and the minimap stays, rather than a ground without its light.
  const page = await prepare({}, fixture, [10, 10]);
  try {
    await page.evaluate(() => {
      const original = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
      HTMLCanvasElement.prototype.getContext = function(...args) { return this.width === 32 && this.height === 32 ? null : original.apply(this, args); };
    });
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.state().draws, f.state().lightBytes, lit.count('screen'), lit.count('put')]), ['failed', 0, 0, 0, 0], 'nothing of the ground is shown');
    assert.equal(await page.evaluate(() => f.draws.some((d) => d.kind === 'minimap')), true);
    assert.equal(await page.evaluate(() => f.bitmaps.every((b) => b.closed)), true);
  } finally { await page.close(); }
});

// ---- select(): the light is loaded by it, so every decision it already had is held here too (the ground's own tests reach only some). ----
const plain = async (config, fn) => { const page = await pageFixture(browser, config); try { await fn(page); } finally { await page.close(); } };
const indexUrl = '/ro/data/odin-ground-index.json', southUrl = '/ro/client/ground/layouts/south.json', textureUrl = '/ro/client/ground/textures/fixture.png';

test('select: a map change waits until the old textures are released, and a map superseded while waiting is never asked for', { timeout: 60000 }, async () => {
  const textures = Array.from({ length: 7 }, () => ({ path: textureUrl, width: 32, height: 32 }));
  await plain({ layout: { textures } }, async (page) => {
    await page.evaluate(() => f.open());
    const rows = await page.evaluate(async () => {
      const urls = () => f.requests.map((r) => r.url.split('/').pop()), rows = [];
      f.live.map = 'pay_fild01'; f.step(); rows.push([f.bitmaps.filter((b) => b.closed).length, urls().length]);
      f.live.map = 'dic_dun02'; f.step(); rows.push([f.bitmaps.filter((b) => b.closed).length, urls().length]);
      f.step(); rows.push([f.bitmaps.filter((b) => b.closed).length, urls().length]);
      f.step(); await f.provider.settled(); f.step();
      return { rows, urls: urls(), state: f.state() };
    });
    // 9 requests so far (index, layout, 7 textures): nothing of the next map is asked for while 2, 4, 6 of the 7 old textures are closed.
    assert.deepEqual(rows.rows, [[2, 9], [4, 9], [6, 9]]);
    assert.deepEqual(rows.urls.slice(9), ['dic.json', ...Array(7).fill('fixture.png')], 'only the final map loads; pay_fild01 is never asked for');
    assert.deepEqual([rows.state.map, rows.state.status], ['dic_dun02', 'ready']);
  });
});

test('select: the index is downloaded once for the session, whatever the number of maps', { timeout: 60000 }, async () => {
  await plain({}, async (page) => {
    await page.evaluate(() => f.open());
    await page.evaluate(async () => { for (const map of ['pay_fild01', 'dic_dun02', 'prt_fild08']) { f.live.map = map; f.step(); await f.provider.settled(); f.step(); } });
    assert.deepEqual(await page.evaluate(() => [f.state().map, f.state().status, f.requests.filter((r) => r.url.endsWith('index.json')).length, f.requests.filter((r) => r.url.endsWith('.json')).length]),
      ['prt_fild08', 'ready', 1, 5]);
  });
});

const layoutPaths = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [i ? `map_${i}` : 'prt_fild08', i ? `/ro/client/ground/layouts/m${i}.json` : southUrl]));
for (const [name, index, status, requests, recovers] of /** @type {any[][]} */ ([
  ['version 1 with 1024 maps is whole', { version: 1, maps: layoutPaths(1024) }, 'ready', 3],
  ['version 2', { version: 2, maps: layoutPaths(2) }, 'failed', 1],
  ['1025 maps', { version: 1, maps: layoutPaths(1025) }, 'failed', 1],
  ['another map with a path outside the layouts', { version: 1, maps: { ...layoutPaths(2), map_1: '/ro/client/ground/textures/m1.json' } }, 'failed', 1],
  ['the opened map is not in it', { version: 1, maps: { pay_fild01: southUrl } }, 'failed', 1],
  // An index with no maps, of every falsy kind JSON can carry: a failed ground, and nothing of the bad index is kept for the session.
  ['no maps at all', { version: 1 }, 'failed', 1, true],
  ['maps is null', { version: 1, maps: null }, 'failed', 1, true],
  ['maps is 0', { version: 1, maps: 0 }, 'failed', 1, true],
  ['maps is empty text', { version: 1, maps: '' }, 'failed', 1, true],
  ['maps is false', { version: 1, maps: false }, 'failed', 1, true],
])) test(`select: index (${name}) is ${status}, and nothing else is asked for a failed one`, { timeout: 60000 }, async () => {
  await plain({}, async (page) => {
    await page.evaluate(async ({ url, index }) => { f.files[url] = new Blob([JSON.stringify(index)]); await f.open(); }, { url: indexUrl, index });
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.requests.length]), [status, requests], name);
    if (status === 'failed') assert.equal(await page.evaluate(() => f.draws.some((d) => d.kind === 'minimap')), true);
    if (!recovers) return;
    // Frames do not ask again; a reopen does, fails the same way, and with the index made good the same session has its ground.
    const later = await page.evaluate(async (url) => {
      for (let i = 0; i < 5; i++) f.step();
      const frames = f.requests.length;
      f.eye.close(); f.step(1000); await f.open();
      const again = [f.state().status, f.requests.map((r) => String(r.url).split('/').pop())];
      delete f.files[url]; f.eye.close(); f.step(1000); await f.open();
      return { frames, again, good: [f.state().status, f.state().map, f.requests.map((r) => String(r.url).split('/').pop())] };
    }, indexUrl);
    assert.deepEqual(later, { frames: 1, again: ['failed', ['odin-ground-index.json', 'odin-ground-index.json']],
      good: ['ready', 'prt_fild08', ['odin-ground-index.json', 'odin-ground-index.json', 'odin-ground-index.json', 'south.json', 'fixture.png']] }, name);
  });
});

test('select: a texture file one pixel taller than its layout says is refused from its header, before any decode', { timeout: 60000 }, async () => {
  for (const [width, height] of [[32, 33], [33, 32]]) await plain({ layout: { textures: [{ path: textureUrl, width, height }] } }, async (page) => {
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.bitmaps.length]), ['failed', 0], `${width}x${height}`);
  });
});

test('select: a decoded texture of the wrong size is refused and closed, and each texture is decoded as the type its name says', { timeout: 60000 }, async () => {
  for (const axis of ['width', 'height']) await plain({}, async (page) => {
    await page.evaluate((axis) => {
      const original = globalThis.createImageBitmap;
      // A real bitmap one pixel too large on one axis: the page could draw it, so only the size check stands in its way.
      globalThis.createImageBitmap = async (blob) => { const right = await original(blob); return original(blob, { resizeWidth: right.width + (axis === 'width' ? 1 : 0), resizeHeight: right.height + (axis === 'height' ? 1 : 0), resizeQuality: 'pixelated' }); };
    }, axis);
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.bitmaps.length, f.bitmaps.every((b) => b.closed)]), ['failed', 1, true], axis);
  });
  for (const [textureFormat, type] of [['png', 'image/png'], ['webp', 'image/webp']]) await plain({ textureFormat }, async (page) => {
    await page.evaluate(() => { const original = globalThis.createImageBitmap; globalThis.types = []; globalThis.createImageBitmap = (blob) => { types.push(blob.type); return original(blob); }; });
    await page.evaluate(() => f.open());
    assert.deepEqual(await page.evaluate(() => [f.state().status, types]), ['ready', [type]]);
  });
});

// A download that finishes although its load was superseded: the body's last chunk has arrived, the eye is closed, then the body ends.
// (An abort before that ends the download itself, odin-ground.js bytes(); this is the one moment left to the checks after each download.)
for (const [name, url, after] of /** @type {any[][]} */ ([
  ['index', indexUrl, { reopenedIndexRequests: 2, requests: 1, decodes: 0 }],
  ['layout', southUrl, { reopenedIndexRequests: 1, requests: 2, decodes: 0 }],
  ['texture', textureUrl, { reopenedIndexRequests: 1, requests: 3, decodes: 0 }],
])) test(`select: a ${name} download that completes after the eye closed goes no further`, { timeout: 60000 }, async () => {
  await plain({}, async (page) => {
    const seen = await page.evaluate(async ({ url, indexUrl }) => {
      // The real body of this URL, served as a stream the test ends by hand.
      const source = url === indexUrl ? new Blob([JSON.stringify({ version: 1, maps: { prt_fild08: '/ro/client/ground/layouts/south.json' } })])
        : url.endsWith('.json') ? new Blob([JSON.stringify(f.layout)]) : await new Promise((resolve) => { const c = f.makeCanvas(32, 32); c.getContext('2d').fillRect(0, 0, 32, 32); c.toBlob(resolve, 'image/png'); });
      const bytes = new Uint8Array(await source.arrayBuffer());
      let end, asked; const askedAgain = new Promise((resolve) => { asked = resolve; }); let pulls = 0;
      f.files[url] = new ReadableStream({ pull(controller) { if (pulls++ === 0) controller.enqueue(bytes); else { end = () => controller.close(); asked(); } } });
      f.eye.open(false); f.step();
      // The whole body has been handed over; one turn later the loader has taken it and waits for the end.
      await askedAgain; await new Promise((resolve) => setTimeout(resolve));
      const old = f.provider.settled();
      f.eye.close(); f.step(1000);
      end(); await old;
      const seen = { requests: f.requests.length, decodes: f.bitmaps.length, status: f.state().status };
      delete f.files[url];
      await f.open();
      return { ...seen, reopenedIndexRequests: f.requests.filter((r) => r.url.endsWith('index.json')).length, reopened: f.state().status };
    }, { url, indexUrl });
    assert.deepEqual(seen, { ...after, status: 'closed', reopened: 'ready' }, name);
  });
});

test('select: closing while the first of two textures is decoded asks for no second texture', { timeout: 60000 }, async () => {
  const textures = Array.from({ length: 2 }, () => ({ path: textureUrl, width: 32, height: 32 }));
  await plain({ deferDecode: true, layout: { textures } }, async (page) => {
    await page.evaluate(async () => { f.eye.open(false); f.step(); await f.deferred; });
    await page.evaluate(async () => { const old = f.provider.settled(); f.eye.close(); f.step(1000); f.gates.shift()(); await old; });
    assert.deepEqual(await page.evaluate(() => [f.state().status, f.requests.filter((r) => r.url.endsWith('.png')).length, f.bitmaps.length, f.bitmaps.every((b) => b.closed)]), ['closed', 1, 1, true]);
  });
});

test('select: a close that lands between the last texture and the layout being kept still publishes nothing', { timeout: 120000 }, async () => {
  // The close comes from a microtask a chosen number of turns after the texture's decode settles, so over the range it lands before, between and
  // after every await left in the load. Whatever the turn, a closed ground stays closed and keeps no texture.
  const outcomes = [];
  for (let turns = 0; turns <= 14; turns++) await plain({}, async (page) => {
    outcomes.push(await page.evaluate(async (turns) => {
      const original = globalThis.createImageBitmap;
      globalThis.createImageBitmap = (blob) => original(blob).then((bitmap) => {
        let hop = Promise.resolve(); for (let i = 0; i < turns; i++) hop = hop.then(() => {});
        void hop.then(() => f.provider.close());
        return bitmap;
      });
      f.eye.open(false); f.step();
      const old = f.provider.settled(); await old;
      await new Promise((resolve) => setTimeout(resolve));
      const state = f.state();
      return [state.status, state.dataBytes, state.textureBytes, f.bitmaps.every((b) => b.closed)];
    }, turns));
  });
  assert.deepEqual(outcomes, Array(15).fill(['closed', 0, 0, true]));
});
