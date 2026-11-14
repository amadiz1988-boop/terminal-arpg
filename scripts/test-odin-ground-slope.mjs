// G8L-211 Q1b: the slope's light weight the generator bakes, against roBrowserLegacy 00018f7's REAL loader and light (M71; scripts/lib/rbl-ground-legacy.mjs).
// Chain under test: client GND heights + RSW light -> packGround (generate-odin-ground-pack.mjs) -> layout.light.weight picture, compared vertex by vertex
// with Legacy's GND.compile() mesh normals (Loaders/Ground.js:333-416 getSmoothNormal, :471-544 the mesh) dotted with onWorldComplete's direction,
// max(, 0) as Ground.vs:28-29 does. Expected values are Legacy's outputs, never ours.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { WEIGHT_STEP, WEIGHT_ZERO, assetKey, bakeGroundLight, bakeGroundWeight, legacyRemovesMagenta, lightDirection, parseGround, sha256, weightImage } from './lib/odin-ground-pack.mjs';
import { packGround } from './generate-odin-ground-pack.mjs';
import { makeAltitude } from './fixtures/odin-ground-fixture.mjs';
import { litScene, makeLitGround, makeWorld, slopedScene } from './fixtures/odin-ground-light-fixture.mjs';
import { legacyGround, legacyLight, legacyLoadsAsImage, legacyWorldLight } from './lib/rbl-ground-legacy.mjs';

const LIGHTS = {
  noon: { longitude: 45, latitude: 45, diffuse: [1, 1, 1], ambient: [0.3, 0.3, 0.3], opacity: 0.5 },
  dungeon: { longitude: 45, latitude: 72, diffuse: [0.6, 0.5, 0.5], ambient: [0.3, 0.5, 0.7], opacity: 0.5 },
  low: { longitude: 200, latitude: 15, diffuse: [0.35, 0.35, 0.3], ambient: [0.3, 0.3, 0.25], opacity: 0.5 },
  overhead: { longitude: 0, latitude: 0, diffuse: [0.8, 0.8, 0.8], ambient: [0.2, 0.2, 0.2], opacity: 1 },
  below: { longitude: 300, latitude: 120, diffuse: [0.8, 0.6, 0.4], ambient: [0.35, 0.45, 0.55], opacity: 1 },
  negative: { longitude: -90, latitude: -30, diffuse: [0.7, 0.7, 0.7], ambient: [0.3, 0.3, 0.3], opacity: 1 },
};
const flatOf = (light) => Math.max(Math.cos(light.latitude * Math.PI / 180), 0);

// A client extract as generate-odin-ground-pack reads one (MANIFEST.csv plus extract/raw/<grf>/<path>), and an identity codec: a light
// picture's file is its size and then its RGBA, so the test reads back what the generator sent.
function clientRoot(dir, files) {
  const rows = ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner'];
  for (const [logical, bytes] of Object.entries(files)) {
    const target = join(dir, 'extract/raw/data', ...logical.split('\\'));
    mkdirSync(resolve(target, '..'), { recursive: true }); writeFileSync(target, bytes);
    rows.push([Buffer.from(logical, 'latin1').toString('base64'), logical, logical, 'data.grf', bytes.length, sha256(bytes), 'bin', 1, 0, 0].join(','));
  }
  writeFileSync(join(dir, 'MANIFEST.csv'), `${rows.join('\n')}\n`);
}
const identityCodec = (alpha = false) => (command, args, options) => ({ status: 0, stdout: JSON.parse(options.input).map((job) => JSON.stringify(job.rgba
  ? { sourceSha256: job.sha256, width: job.width, height: job.height, pillow: 'identity', data: Buffer.concat([Buffer.from(`${job.width}x${job.height}:`), Buffer.from(job.rgba, 'base64')]).toString('base64') }
  : { sourceSha256: job.sha256, width: 32, height: 32, pillow: 'identity', alpha, data: Buffer.from(job.sha256).toString('base64') })).join('\n') });
// One map, syn_a, of the given scene and light, packed by the real generator. textures: the client's texture files by GND name (scene.names).
function packOne(scene, light, codec = identityCodec(), textures = { 'grass.bmp': Buffer.from('synthetic texture') }) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-slope-'));
  try {
    const gnd = makeLitGround(scene), rsw = makeWorld({ light });
    clientRoot(dir, { ...Object.fromEntries(Object.entries(textures).map(([name, bytes]) => [`data\\texture\\${name}`, bytes])),
      'data\\syn_a.gnd': gnd, 'data\\syn_a.rsw': rsw,
      'data\\syn_a.gat': makeAltitude(scene.width * 2, scene.height * 2) });
    const selection = { maps: ['syn_a'], dimensions: { syn_a: { width: scene.width * 2, height: scene.height * 2 } } };
    const { record, outputs } = packGround({ '--client-root': dir, '--python': 'unused' }, selection, codec);
    const layout = JSON.parse(outputs.get(`public${record.maps[0].path}`));
    const picture = (image) => { const file = outputs.get(`public${image.path}`), at = file.indexOf(':') + 1; assert.equal(file.toString('latin1', 0, at), `${image.width}x${image.height}:`); return file.subarray(at); };
    return { record, outputs, layout, gnd, rsw, picture };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// What the page makes of the weight picture (odin-ground.js loadLight): flat + (step - 32768) / 32767 per corner.
const decode = (rgba, flat) => Array.from({ length: rgba.length / 4 }, (_, i) => flat + (rgba[i * 4] * 256 + rgba[i * 4 + 1] - 32768) / 32767);
// Legacy's weight of every top vertex: the mesh's normal (Float32, as uploaded) dotted with the direction, max(, 0) (Ground.vs:28-29).
function legacyVertices(gnd, rsw) {
  const { compiled } = legacyGround(gnd), direction = legacyLight(legacyWorldLight(rsw)).direction, mesh = compiled.mesh, out = [];
  for (let v = 0; v < mesh.length; v += 12) {
    // A top quad's tile colour coordinates are never (0,0) (Ground.fs:40); the walls' are.
    if (mesh[v + 10] === 0 && mesh[v + 11] === 0) continue;
    out.push({ x: mesh[v] / 2, y: mesh[v + 2] / 2, weight: Math.max(mesh[v + 3] * direction[0] + mesh[v + 4] * direction[1] + mesh[v + 5] * direction[2], 0) });
  }
  return out;
}

test('M71 light direction equals Legacy onWorldComplete bit for bit, for every quadrant and below the horizon', () => {
  for (const [name, light] of Object.entries(LIGHTS)) assert.deepEqual(lightDirection(light), [...legacyLight(light).direction], name);
  for (let longitude = -180; longitude <= 360; longitude += 37) for (let latitude = -90; latitude <= 180; latitude += 23)
    assert.deepEqual(lightDirection({ longitude, latitude }), [...legacyLight({ ...LIGHTS.noon, longitude, latitude }).direction], `${longitude},${latitude}`);
});

// Five sloped grounds (hills, a cliff row, a plateau, two holes, every edge) under six lights: 30 maps, every top vertex of each.
test('M71 packed weights equal Legacy vertex weights (smoothed normals . direction, max 0) within 1/255, on five sloped grounds and six lights', () => {
  let vertices = 0, worst = 0, lit = 0, unlit = 0, sloped = 0;
  for (const seed of [1, 2, 3, 4, 5]) for (const [name, light] of Object.entries(LIGHTS)) {
    const scene = slopedScene(seed), { layout, gnd, rsw, picture } = packOne(scene, light);
    const image = layout.light.weight;
    assert.deepEqual([image.width, image.height], [scene.width + 1, scene.height + 1], 'one weight per GND corner');
    assert.match(image.path, /^\/ro\/client\/ground\/light\/[a-f\d]{64}\.webp$/);
    const weights = decode(picture(image), flatOf(layout.light.rsw)), theirs = legacyVertices(gnd, rsw);
    assert.equal(theirs.length, scene.surfaces.filter((s) => s.up >= 0).length * 6, 'six vertices a top surface');
    for (const { x, y, weight } of theirs) {
      const ours = weights[x + y * image.width], delta = Math.abs(ours - weight);
      assert.ok(delta <= 1 / 255, `seed ${seed} ${name}: corner ${x},${y} ours ${ours} Legacy ${weight}`);
      // The packing itself is finer than the bound: half a step of 1/32767, plus Float32 rounding on Legacy's side.
      assert.ok(delta <= 0.5 / WEIGHT_STEP + 1e-6, `seed ${seed} ${name}: corner ${x},${y} off by ${delta}`);
      worst = Math.max(worst, delta); vertices++;
      if (weight > 0) lit++; else unlit++;
      if (Math.abs(weight - flatOf(light)) > 1 / 255) sloped++;
    }
  }
  console.log(`SLOPE-VERTICES ${JSON.stringify({ vertices, worst, worst255: worst * 255, lit, unlit, sloped })}`);
  // The grounds really are sloped: most vertices light unlike a flat floor, and the clamp at 0 is reached.
  assert.ok(sloped > vertices / 2 && unlit > 0 && lit > unlit, JSON.stringify({ vertices, sloped, lit, unlit }));
});

test('a flat ground packs every corner at 32768: the flat weight itself, under any light (below the horizon too)', () => {
  for (const [name, light] of Object.entries(LIGHTS)) {
    const scene = litScene(3), { layout, picture, gnd, rsw } = packOne(scene, light), rgba = picture(layout.light.weight);
    for (let i = 0; i < rgba.length; i += 4) assert.deepEqual([...rgba.subarray(i, i + 4)], [128, 0, 0, 255], `${name} corner ${i / 4}`);
    // ...and that is Legacy's weight on the flat floor, to the bound.
    for (const { weight } of legacyVertices(gnd, rsw)) assert.ok(Math.abs(weight - flatOf(light)) <= 1e-6, name);
  }
  // Raised or sunk as a whole, a ground is still flat.
  const raised = litScene(3); raised.surfaces.forEach((s) => { s.heights = [-35, -35, -35, -35]; });
  const { layout, picture } = packOne(raised, LIGHTS.dungeon), rgba = picture(layout.light.weight);
  for (let i = 0; i < rgba.length; i += 4) assert.equal(rgba[i] * 256 + rgba[i + 1], WEIGHT_ZERO);
});

test('weights follow Legacy at holes and edges: a hole adds no normal, the west edge borrows the previous row, an index off the grid adds nothing', () => {
  // A 3x3 ground: one tilted surface in the middle, the rest flat; then the same with the middle a hole.
  const make = (middle) => ({ width: 3, height: 3, lights: [{ shadow: Array(64).fill(255), glow: Array(192).fill(0) }], tiles: [{ light: 0, color: [255, 255, 255, 255] }],
    surfaces: Array.from({ length: 9 }, (_, i) => i === 4 ? middle : { up: 0, heights: [0, 0, 0, 0] }) });
  const light = LIGHTS.low, flat = flatOf(light);
  for (const [label, middle] of /** @type {[string, any][]} */ ([['tilted', { up: 0, heights: [0, 20, 0, 20] }], ['hole', { up: -1, heights: [0, 20, 0, 20] }], ['east edge tilt', null]])) {
    const scene = middle ? make(middle) : make({ up: 0, heights: [0, 0, 0, 0] });
    if (!middle) scene.surfaces[5] = { up: 0, heights: [0, 0, 30, 30] };
    const bytes = makeLitGround(scene), rsw = makeWorld({ light }), ground = parseGround(bytes), baked = bakeGroundWeight(bytes, ground, { ...light, ...legacyWorldLight(rsw) });
    const weights = Array.from(baked.codes, (code) => flat + (code - WEIGHT_ZERO) / WEIGHT_STEP);
    for (const { x, y, weight } of legacyVertices(bytes, rsw)) assert.ok(Math.abs(weights[x + y * 4] - weight) <= 0.5 / WEIGHT_STEP + 1e-6, `${label} ${x},${y}`);
    if (label === 'hole') {
      // The hole's own normal is zero: its corners are lit by its neighbours alone, which are flat.
      for (const corner of [5, 6, 9, 10]) assert.equal(baked.codes[corner], WEIGHT_ZERO, `hole corner ${corner}`);
    }
    if (label === 'east edge tilt') {
      // Surface (2,1) is tilted. Legacy's corner (0,2) sums (0,2), (-1,2)->index 5 = (2,1), (-1,1)->index 2, (0,1): the west edge sees the east one.
      assert.notEqual(baked.codes[0 + 2 * 4], WEIGHT_ZERO, 'west-edge corner takes the previous row\'s last surface, as Legacy does');
    }
  }
});

test('a corner no top surface touches has Legacy\'s zero normal: weight 0, packed as its difference from the flat weight', () => {
  // A 4x4 ground whose middle 2x2 are holes: corner (2,2) touches only holes.
  const scene = { width: 4, height: 4, lights: [{ shadow: Array(64).fill(255), glow: Array(192).fill(0) }], tiles: [{ light: 0, color: [255, 255, 255, 255] }],
    surfaces: Array.from({ length: 16 }, (_, i) => [5, 6, 9, 10].includes(i) ? { up: -1 } : { up: 0, heights: [0, 4, 0, 4] }) };
  for (const light of [LIGHTS.noon, LIGHTS.below]) {
    const bytes = makeLitGround(scene), baked = bakeGroundWeight(bytes, parseGround(bytes), light);
    assert.equal(baked.codes[2 + 2 * 5], WEIGHT_ZERO - Math.round(flatOf(light) * WEIGHT_STEP), 'weight 0 where no surface lends a normal');
  }
});

test('the bake refuses a top surface whose height is not a finite number (Legacy would light it NaN)', () => {
  for (const bad of [NaN, Infinity, -Infinity]) for (const corner of [0, 1, 2, 3]) {
    const scene = slopedScene(1); scene.surfaces[13].heights[corner] = bad;
    const bytes = makeLitGround(scene);
    assert.throws(() => bakeGroundWeight(bytes, parseGround(bytes), LIGHTS.noon), /heights must be finite/, `${bad} at corner ${corner}`);
  }
  // A hole's heights are not read: Legacy has no normal there.
  const scene = slopedScene(1); scene.surfaces[4 + 5 * 12].heights = [NaN, NaN, NaN, NaN];
  const bytes = makeLitGround(scene); assert.doesNotThrow(() => bakeGroundWeight(bytes, parseGround(bytes), LIGHTS.noon));
});

test('the weight picture: corners south row first, the step count high byte in red and low byte in green, blue 0, opaque', () => {
  const codes = Uint16Array.from([0, 1, 255, 256, 32768, 65535]);
  const image = weightImage({ width: 3, height: 2, codes });
  assert.deepEqual([image.width, image.height], [3, 2]);
  assert.deepEqual([...image.rgba], [0, 0, 0, 255, 0, 1, 0, 255, 0, 255, 0, 255, 1, 0, 0, 255, 128, 0, 0, 255, 255, 255, 0, 255]);
  const scene = slopedScene(2), bytes = makeLitGround(scene), baked = bakeGroundWeight(bytes, parseGround(bytes), LIGHTS.noon);
  assert.deepEqual([baked.width, baked.height, baked.codes.length], [13, 13, 169]);
  // Steps stay inside one unsigned 16-bit number: a weight of 0 or 1 against a flat weight of 0 or 1.
  for (const code of baked.codes) assert.ok(code >= 1 && code <= 65535);
});

test('generator wiring: a fourth light picture per map, the weights, listed in the record; the record names the glow size glowRgbaBytes', () => {
  const scene = slopedScene(4); let packed;
  assert.doesNotThrow(() => { packed = packOne(scene, LIGHTS.dungeon); }, 'the generator packs a sloped map');
  const { record, layout, outputs } = packed;
  assert.deepEqual(Object.keys(layout.light), ['glow', 'shadow', 'color', 'weight', 'rsw']);
  const row = record.maps[0];
  assert.deepEqual(row.light, [layout.light.glow.path, layout.light.shadow.path, layout.light.color.path, layout.light.weight.path]);
  for (const path of row.light) assert.ok(outputs.has(`public${path}`));
  assert.equal(row.glowRgbaBytes, scene.width * 8 * scene.height * 8 * 4); assert.equal(record.maxGlowRgbaBytes, row.glowRgbaBytes);
  assert.ok(!('lightBytes' in row) && !('maxLightBytes' in record), 'the old name is gone (it meant another thing on the page)');
  assert.equal(record.lightFileCount, 4);
  assert.match(record.source, /heights only as light weights/);
  // A ground's weights depend on its light: the same ground under another light is another picture.
  const other = packOne(scene, LIGHTS.low);
  assert.notEqual(other.layout.light.weight.path, layout.light.weight.path);
  assert.equal(other.layout.light.glow.path, layout.light.glow.path);
});

test('generator wiring: a texture with holes is marked alpha in the layout and the record; an opaque one carries no mark', () => {
  for (const alpha of [true, false]) {
    const { layout, record } = packOne(litScene(1), LIGHTS.noon, identityCodec(alpha));
    assert.deepEqual(layout.textures.map((t) => t.alpha), [alpha ? true : undefined]);
    assert.equal(Object.hasOwn(layout.textures[0], 'alpha'), alpha);
    assert.equal(record.textureSources[0].alpha, alpha ? true : undefined);
  }
});

// The real texture glue (python -I and Pillow): holes are reported, partial alpha is refused.
// A mutation run points this at a mutated copy (scripts/lib/odin-ground-light-mutants.mjs).
const TEXTURE_GLUE = process.env.ODIN_GROUND_TEXTURE_GLUE ?? join(import.meta.dirname, 'convert-odin-ground-textures.py');
// files: [name, rgba, job overrides?, [width, height]? (2x2 if not given)]. A name without an extension is a png; a .bmp is saved as RGB, as client
// ground textures are. A job says magenta: false unless overridden (the generator always says one or the other).
const PILLOW_SAVE = 'import sys,base64;from PIL import Image;im=Image.frombytes("RGBA",(int(sys.argv[3]),int(sys.argv[4])),base64.b64decode(sys.argv[2]));(im.convert("RGB") if sys.argv[1].endswith(".bmp") else im).save(sys.argv[1])';
const glue = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-alpha-'));
  try {
    const jobs = files.map(([name, rgba, overrides = {}, [width, height] = [2, 2]]) => {
      const file = join(dir, name.includes('.') ? name : `${name}.png`);
      const made = spawnSync('python', ['-I', '-c', PILLOW_SAVE, file, Buffer.from(rgba).toString('base64'), String(width), String(height)], { encoding: 'utf8', windowsHide: true });
      assert.equal(made.status, 0, made.stderr);
      return { file, sha256: sha256(readFileSync(file)), magenta: false, ...overrides };
    });
    return spawnSync('python', ['-I', TEXTURE_GLUE], { input: JSON.stringify(jobs), encoding: 'utf8', windowsHide: true, timeout: 120000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
test('texture glue reports a texture with holes, an opaque one as such, and refuses partial alpha (Ground.fs:37-38 the page can only keep or drop)', { timeout: 150000 }, () => {
  const pixel = (a) => [200, 100, 50, a];
  const ok = glue([['opaque', [...pixel(255), ...pixel(255), ...pixel(255), ...pixel(255)]], ['holed', [...pixel(0), ...pixel(255), ...pixel(255), ...pixel(0)]]]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(ok.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line).alpha), [false, true]);
  for (const a of [1, 128, 254]) {
    const refused = glue([['partial', [...pixel(255), ...pixel(a), ...pixel(255), ...pixel(0)]]]);
    assert.notEqual(refused.status, 0, `alpha ${a}`); assert.match(refused.stderr, /partial alpha/); assert.equal(refused.stdout, '');
  }
});

test('texture glue keeps its checks: a file changed after the MANIFEST check and a texture past 1024 on either side are refused; 1024 is not', { timeout: 150000 }, () => {
  const opaque = (n) => Array.from({ length: n * 4 }, (_, i) => i % 4 === 3 ? 255 : 90);
  const changed = glue([['changed', opaque(4), { sha256: 'f'.repeat(64) }]]);
  assert.notEqual(changed.status, 0); assert.match(changed.stderr, /Texture changed after MANIFEST verification/); assert.equal(changed.stdout, '');
  for (const size of [[1025, 1], [1, 1025]]) {
    const big = glue([['big', opaque(size[0] * size[1]), {}, size]]);
    assert.notEqual(big.status, 0, String(size)); assert.match(big.stderr, /exceeds 1024x1024/); assert.equal(big.stdout, '');
  }
  const edge = glue([['wide', opaque(1024), {}, [1024, 1]], ['tall', opaque(1024), {}, [1, 1024]]]);
  assert.equal(edge.status, 0, edge.stderr);
  assert.deepEqual(edge.stdout.trim().split(/\r?\n/).map((line) => { const image = JSON.parse(line); return [image.width, image.height, image.alpha]; }), [[1024, 1, false], [1, 1024, false]]);
});

// R2 (review MAJOR-1): Legacy takes a texture's magenta out as it loads it, by the name the GND gives. Expected: Legacy's own FileManager text.
const NAMES = ['grass.bmp', 'GRASS.BMP', 'rock.tga', 'rock.TGA', ' sand.Png ', 'sand.png', 'a.jpg', 'a.JPEG', 'a.gif', 'a.dds', 'a.webp', 'a.bmpx',
  'a.tga.bmp', 'a.bmp.tga', 'dir/b.bmp', 'dir\\c.tga', 'xbmp', 'a.',
  // CP949 bytes as the GND has them (MapLoader.js:398's water folder), one character per byte as Legacy reads them.
  '\xbf\xf6\xc5\xcd\\water.bmp'];
test('M71 which ground textures lose their magenta equals Legacy (FileManager.js:388-413 extension, Texture.js:55-75): by the GND name', () => {
  let images = 0;
  for (const name of NAMES) {
    const logical = `data\\texture\\${name}`, key = assetKey(Buffer.from(logical, 'latin1'));
    let legacy, ours;
    try { legacy = legacyLoadsAsImage(Buffer.from(logical, 'latin1').toString('latin1')); } catch { legacy = 'throws'; }
    try { ours = legacyRemovesMagenta(key); } catch { ours = 'throws'; }
    assert.equal(ours, legacy, name);
    if (legacy === true) images++;
  }
  // Every byte in every place of every extension, either case (the key is lowercase: assetKey; Legacy lowers the extension itself).
  for (const extension of ['jpg', 'jpeg', 'bmp', 'gif', 'png', 'tga']) for (let at = 0; at < extension.length; at++) for (let byte = 0; byte < 256; byte++) {
    const raw = Buffer.from(`data\\texture\\a.${extension}`, 'latin1'); raw[raw.length - extension.length + at] = byte;
    let legacy, ours;
    try { legacy = legacyLoadsAsImage(raw.toString('latin1')); } catch { legacy = 'throws'; }
    try { ours = legacyRemovesMagenta(assetKey(raw)); } catch { ours = 'throws'; }
    assert.equal(ours, legacy, `${extension} byte ${byte} at ${at}`);
  }
  // Independent of the oracle: a bmp, png, jpg, jpeg or gif is an image; a tga, a dds or a name with no extension is not.
  assert.deepEqual([images, legacyRemovesMagenta(assetKey(Buffer.from('data\\texture\\grass.bmp'))), legacyRemovesMagenta(assetKey(Buffer.from('data\\texture\\rock.tga')))], [10, true, false]);
});

// A codec that remembers the texture jobs the generator sends (the light pictures go through as identityCodec does them).
const jobsOf = () => { const jobs = []; return { jobs, codec: (command, args, options) => { for (const job of JSON.parse(options.input)) if (!job.rgba) jobs.push(job); return identityCodec()(command, args, options); } }; };
const threeTextures = (names) => { const scene = litScene(1); scene.names = names; scene.tiles.forEach((tile, i) => { tile.texture = i % names.length; }); return scene; };
test('generator wiring: each texture job says whether Legacy takes its magenta out, by its GND name; the same bytes must load alike under every name', () => {
  const files = { 'grass.bmp': Buffer.from('grass texture'), 'rock.tga': Buffer.from('rock texture'), 'sand.PNG': Buffer.from('sand texture') };
  const { jobs, codec } = jobsOf();
  assert.doesNotThrow(() => packOne(threeTextures(Object.keys(files)), LIGHTS.noon, codec, files), 'three textures pack');
  const bySha = (a, b) => a[0].localeCompare(b[0], 'en');
  assert.deepEqual(jobs.map((job) => [job.sha256, job.magenta]).sort(bySha), [[sha256(files['grass.bmp']), true], [sha256(files['rock.tga']), false], [sha256(files['sand.PNG']), true]].sort(bySha));
  // One file under two image names: one job, magenta out.
  const same = Buffer.from('one texture'), twice = jobsOf();
  assert.doesNotThrow(() => packOne(threeTextures(['a.bmp', 'b.png']), LIGHTS.noon, twice.codec, { 'a.bmp': same, 'b.png': same }), 'one file under two image names packs');
  assert.deepEqual(twice.jobs.map((job) => [job.sha256, job.magenta]), [[sha256(same), true]]);
  // ...and as an image under one name and a Targa under another: Legacy would show two textures, one file cannot be both.
  for (const names of [['a.bmp', 'b.tga'], ['b.tga', 'a.bmp']])
    assert.throws(() => packOne(threeTextures(names), LIGHTS.noon, identityCodec(), { [names[0]]: same, [names[1]]: same }), /both with and without Legacy's magenta removal/, names.join());
});

// R3 (review R1-MAJOR-1): the name is read one byte per character, as Legacy reads it (latin1), through packGround. A GND name of a.bmp then the bytes
// EF BB BF twice is two valid CP949 characters; read as utf8 they become U+FEFF, which trim() takes off, and a name Legacy loads as a Targa would lose its magenta.
test('the texture name is read byte for byte as Legacy reads it: a trailing EF BB BF EF BB BF keeps an extension that is not an image', () => {
  for (const name of ['a.bmp\xef\xbb\xbf\xef\xbb\xbf', 'a.png\xef\xbb\xbf\xef\xbb\xbf', 'a.tga\xef\xbb\xbf\xef\xbb\xbf', 'a.bmp']) {
    const raw = Buffer.from(`data\\texture\\${name}`, 'latin1');
    const { jobs, codec } = jobsOf();
    packOne(threeTextures([name]), LIGHTS.noon, codec, { [name]: Buffer.from('tex ' + name) });
    const legacy = legacyLoadsAsImage(raw.toString('latin1'));
    assert.equal(legacyRemovesMagenta(assetKey(raw)), legacy, name);
    assert.deepEqual(jobs.map((job) => job.magenta), [legacy], `packGround job: ${JSON.stringify(name)}`);
  }
  assert.equal(legacyRemovesMagenta(assetKey(Buffer.from('data\\texture\\a.bmp\xef\xbb\xbf\xef\xbb\xbf', 'latin1'))), false);
});

// Pixels of a 10x1 client bmp: magenta, the thresholds of Texture.js:172 (r > 230, g < 20, b > 230) each just in and just out, and colours that are not magenta.
const MAGENTA_ROW = [[255, 0, 255], [231, 19, 231], [230, 19, 231], [231, 20, 231], [231, 19, 230], [240, 10, 240], [200, 0, 200], [255, 255, 255], [255, 0, 0], [0, 0, 255]];
const MAGENTA_OUT = [true, true, false, false, false, true, false, false, false, false];
const decodeWebp = (data) => {
  const python = 'import sys,base64,io;from PIL import Image;sys.stdout.write(base64.b64encode(Image.open(io.BytesIO(base64.b64decode(sys.stdin.read()))).convert("RGBA").tobytes()).decode())';
  const result = spawnSync('python', ['-I', '-c', python], { input: data, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr); return [...Buffer.from(result.stdout, 'base64')];
};
test('texture glue takes the magenta out as Legacy removeMagenta does when the job says so, keeps it when not, and refuses a job that says neither', { timeout: 150000 }, () => {
  const rgba = MAGENTA_ROW.flatMap((rgb) => [...rgb, 255]);
  const result = glue([['row.bmp', rgba, { magenta: true }, [10, 1]], ['row2.bmp', rgba, { magenta: false }, [10, 1]]]);
  assert.equal(result.status, 0, result.stderr);
  const [out, kept] = result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual([out.alpha, kept.alpha], [true, false]);
  // Alpha is lossless in the WebP (Pillow's alpha_quality 100): exactly Legacy's 0 where magenta was, 255 elsewhere. The colour under a hole is
  // the lossy codec's (Ground.fs:37-38 discards the texel whatever its colour; the page drops it the same way).
  const removed = decodeWebp(out.data), plain = decodeWebp(kept.data);
  assert.deepEqual(MAGENTA_ROW.map((_, i) => removed[i * 4 + 3]), MAGENTA_OUT.map((gone) => gone ? 0 : 255));
  assert.deepEqual(MAGENTA_ROW.map((_, i) => plain[i * 4 + 3]), Array(10).fill(255), 'a Targa keeps its magenta');
  // A png with holes of its own keeps them with its magenta out too.
  const holed = glue([['holed', [...rgba.slice(0, 4), 9, 9, 9, 0, 9, 9, 9, 255, 9, 9, 9, 255], { magenta: true }]]);
  assert.equal(holed.status, 0, holed.stderr); assert.deepEqual(decodeWebp(JSON.parse(holed.stdout).data).filter((_, i) => i % 4 === 3), [0, 0, 255, 255]);
  for (const magenta of [undefined, 'true', 1, 0, null]) {
    const refused = glue([['row.bmp', rgba, { magenta }, [10, 1]]]);
    assert.notEqual(refused.status, 0, String(magenta)); assert.match(refused.stderr, /without its magenta rule/, String(magenta)); assert.equal(refused.stdout, '');
  }
});

test('texture glue reports a texture with one hole as holed (alpha[0] counts from one pixel)', { timeout: 150000 }, () => {
  for (const at of [0, 3]) {
    const pixels = Array.from({ length: 4 }, (_, i) => [90, 90, 90, i === at ? 0 : 255]).flat();
    const one = glue([['one', pixels], ['one.bmp', pixels.map((v, i) => i % 4 === 3 ? 255 : v), { magenta: true }]]);
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(one.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line).alpha), [true, false], `hole at ${at}`);
  }
  const onePink = glue([['pink.bmp', [255, 0, 255, 255, 90, 90, 90, 255, 90, 90, 90, 255, 90, 90, 90, 255], { magenta: true }]]);
  assert.equal(onePink.status, 0, onePink.stderr); assert.equal(JSON.parse(onePink.stdout).alpha, true, 'one magenta pixel is one hole');
});

// R2 (review MINOR-1): the weights, and Q1's light pictures, are read past the texture table, whose size is its count times its name length,
// both from the file (Loaders/Ground.js:93-111). Client grounds all have names of 80; these do not.
test('weights follow Legacy on grounds with several textures and a name length that is not 80 (the texture table is skipped by its own size)', () => {
  for (const [names, nameLength] of /** @type {[string[], number][]} */ ([[['a.bmp', 'b.bmp', 'c.tga'], 40], [['only.bmp'], 120], [['a.bmp', 'b.bmp'], 80], [['x.bmp', 'y.bmp', 'z.bmp', 'w.bmp', 'v.bmp'], 24]])) {
    const scene = slopedScene(3); scene.names = names; scene.nameLength = nameLength; scene.tiles.forEach((tile, i) => { tile.texture = i % names.length; });
    const bytes = makeLitGround(scene), rsw = makeWorld({ light: LIGHTS.low }), ground = parseGround(bytes), label = `${names.length}x${nameLength}`;
    assert.deepEqual([ground.textures, bytes.readUInt32LE(22)], [names, nameLength]);
    // The light pictures are the same as the ground's with the usual one name of 80 (Q1's tests hold those to Legacy).
    const usual = makeLitGround({ ...scene, names: ['grass.bmp'], nameLength: 80, tiles: scene.tiles.map((tile) => ({ ...tile, texture: 0 })) });
    let light, baked;
    assert.doesNotThrow(() => { light = bakeGroundLight(bytes, ground); }, label);
    assert.deepEqual(light, bakeGroundLight(usual, parseGround(usual)), `${label}: light pictures`);
    assert.doesNotThrow(() => { baked = bakeGroundWeight(bytes, ground, { ...LIGHTS.low, ...legacyWorldLight(rsw) }); }, label);
    const flat = flatOf(LIGHTS.low);
    let sloped = 0;
    for (const { x, y, weight } of legacyVertices(bytes, rsw)) {
      const ours = flat + (baked.codes[x + y * baked.width] - WEIGHT_ZERO) / WEIGHT_STEP;
      assert.ok(Math.abs(ours - weight) <= 0.5 / WEIGHT_STEP + 1e-6, `${names.length}x${nameLength} corner ${x},${y}: ours ${ours} Legacy ${weight}`);
      if (Math.abs(weight - flat) > 1 / 255) sloped++;
    }
    assert.ok(sloped > 100, `${names.length}x${nameLength}: the ground is sloped (${sloped})`);
  }
});
