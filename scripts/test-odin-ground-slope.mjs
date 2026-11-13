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
import { WEIGHT_STEP, WEIGHT_ZERO, bakeGroundWeight, lightDirection, parseGround, sha256, weightImage } from './lib/odin-ground-pack.mjs';
import { packGround } from './generate-odin-ground-pack.mjs';
import { makeAltitude } from './fixtures/odin-ground-fixture.mjs';
import { litScene, makeLitGround, makeWorld, slopedScene } from './fixtures/odin-ground-light-fixture.mjs';
import { legacyGround, legacyLight, legacyWorldLight } from './lib/rbl-ground-legacy.mjs';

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
    rows.push([Buffer.from(logical).toString('base64'), logical, logical, 'data.grf', bytes.length, sha256(bytes), 'bin', 1, 0, 0].join(','));
  }
  writeFileSync(join(dir, 'MANIFEST.csv'), `${rows.join('\n')}\n`);
}
const identityCodec = (alpha = false) => (command, args, options) => ({ status: 0, stdout: JSON.parse(options.input).map((job) => JSON.stringify(job.rgba
  ? { sourceSha256: job.sha256, width: job.width, height: job.height, pillow: 'identity', data: Buffer.concat([Buffer.from(`${job.width}x${job.height}:`), Buffer.from(job.rgba, 'base64')]).toString('base64') }
  : { sourceSha256: job.sha256, width: 32, height: 32, pillow: 'identity', alpha, data: Buffer.from(job.sha256).toString('base64') })).join('\n') });
// One map, syn_a, of the given scene and light, packed by the real generator.
function packOne(scene, light, codec = identityCodec()) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-slope-'));
  try {
    const gnd = makeLitGround(scene), rsw = makeWorld({ light });
    clientRoot(dir, { 'data\\texture\\grass.bmp': Buffer.from('synthetic texture'), 'data\\syn_a.gnd': gnd, 'data\\syn_a.rsw': rsw,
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
// files: [name, rgba, job overrides?, [width, height]? (2x2 if not given)]
const glue = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-alpha-'));
  try {
    const jobs = files.map(([name, rgba, overrides = {}, [width, height] = [2, 2]]) => {
      const file = join(dir, `${name}.png`);
      const python = 'import sys,base64;from PIL import Image;Image.frombytes("RGBA",(int(sys.argv[3]),int(sys.argv[4])),base64.b64decode(sys.argv[2])).save(sys.argv[1])';
      const made = spawnSync('python', ['-I', '-c', python, file, Buffer.from(rgba).toString('base64'), String(width), String(height)], { encoding: 'utf8', windowsHide: true });
      assert.equal(made.status, 0, made.stderr);
      return { file, sha256: sha256(readFileSync(file)), ...overrides };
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
