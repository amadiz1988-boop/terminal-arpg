// G8L-211 Q1: the ground light the generator packs, against roBrowserLegacy 00018f7's REAL loaders (M71; scripts/lib/rbl-ground-legacy.mjs).
// Chain under test: client GND / RSW bytes -> packGround (generate-odin-ground-pack.mjs) -> layout.light + its three pictures,
// each compared with what Legacy's GND.compile() and RSW.compile() give for the same bytes. Expected values are Legacy's outputs, never ours.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { LIGHT_BYTES, LIGHT_CELL, bakeGroundLight, lightImages, parseGround, parseWorldLight, sha256 } from './lib/odin-ground-pack.mjs';
import { packGround } from './generate-odin-ground-pack.mjs';
import { makeAltitude } from './fixtures/odin-ground-fixture.mjs';
import { litScene, makeLitGround, makeWorld } from './fixtures/odin-ground-light-fixture.mjs';
import { legacyGround, legacyLight, legacyPreferences, legacyWorldLight } from './lib/rbl-ground-legacy.mjs';

const RSW_KEYS = ['longitude', 'latitude', 'diffuse', 'ambient', 'opacity'];
const rswOf = (light) => Object.fromEntries(RSW_KEYS.map((key) => [key, light[key]]));
const LIGHT = { longitude: 30, latitude: 60, diffuse: [0.6, 0.5, 0.4], ambient: [0.3, 0.2, 0.5], opacity: 0.5 };
const DUNGEON = { longitude: 45, latitude: 72, diffuse: [0.3, 0.3, 0.3], ambient: [0.4, 0.4, 0.4], opacity: 0.5 };

// A client extract as generate-odin-ground-pack reads one: MANIFEST.csv plus extract/raw/<grf>/<path>.
function clientRoot(dir, files) {
  const rows = ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner'];
  for (const [logical, bytes] of Object.entries(files)) {
    const target = join(dir, 'extract/raw/data', ...logical.split('\\'));
    mkdirSync(resolve(target, '..'), { recursive: true }); writeFileSync(target, bytes);
    rows.push([Buffer.from(logical).toString('base64'), logical, logical, 'data.grf', bytes.length, sha256(bytes), 'bin', 1, 0, 0].join(','));
  }
  writeFileSync(join(dir, 'MANIFEST.csv'), `${rows.join('\n')}\n`);
}
// The codec process, replaced by an identity "encoding": a light picture's file is its size and then its RGBA, so the test reads back what the
// generator sent (a real picture file carries its size too: the same pixels in another shape are another file).
function identityCodec(log = []) {
  return (command, args, options) => {
    const jobs = JSON.parse(options.input); log.push(jobs);
    assert.ok(jobs.length > 0, 'the codec is started only with work to do');
    return { status: 0, stdout: jobs.map((job) => JSON.stringify(job.rgba
      ? { sourceSha256: job.sha256, width: job.width, height: job.height, pillow: 'identity', data: Buffer.concat([Buffer.from(`${job.width}x${job.height}:`), Buffer.from(job.rgba, 'base64')]).toString('base64') }
      : { sourceSha256: job.sha256, width: 32, height: 32, pillow: 'identity', data: Buffer.from(job.sha256).toString('base64') })).join('\n') };
  };
}
function temporary(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-light-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
// Three maps: two with their own GND and RSW, and dic_dun03 borrowing dic_dun02's ground (aliasMap, user directive 11/04).
function packRaw({ scenes = [litScene(1), litScene(2)], lights = [LIGHT, DUNGEON], drop = [], codec = identityCodec(), maps = ['dic_dun02', 'dic_dun03', 'syn_a'], textures = [] } = {}) {
  return temporary((dir) => {
    const grounds = scenes.map(makeLitGround), worlds = lights.map((light) => makeWorld({ light }));
    const files = { 'data\\texture\\grass.bmp': Buffer.from('synthetic texture') };
    for (const name of textures) files[`data\\texture\\${name}`] = Buffer.from(`synthetic ${name}`);
    ['syn_a', 'dic_dun02'].forEach((map, i) => {
      files[`data\\${map}.gnd`] = grounds[i]; files[`data\\${map}.rsw`] = worlds[i];
      files[`data\\${map}.gat`] = makeAltitude(scenes[i].width * 2, scenes[i].height * 2);
    });
    for (const name of drop) delete files[name];
    clientRoot(dir, files);
    const size = { width: scenes[1].width * 2, height: scenes[1].height * 2 };
    const selection = { maps, dimensions: { dic_dun02: size, dic_dun03: size, syn_a: { width: scenes[0].width * 2, height: scenes[0].height * 2 } } };
    const { record, outputs } = packGround({ '--client-root': dir, '--python': 'unused' }, selection, codec);
    const layouts = Object.fromEntries(record.maps.map((row) => [row.map, JSON.parse(outputs.get(`public${row.path}`))]));
    const picture = (image) => { const file = outputs.get(`public${image.path}`), at = file.indexOf(':') + 1; assert.equal(file.toString('latin1', 0, at), `${image.width}x${image.height}:`); return file.subarray(at); };
    return { record, outputs, layouts, grounds, worlds, picture };
  });
}

// A call that must succeed is an assertion too: a generator that throws on good input fails the test by name, not by accident.
const succeeds = (run) => { let out; assert.doesNotThrow(() => { out = run(); }); return out; };
const pack = (options) => succeeds(() => packRaw(options));
const parsed = (bytes) => succeeds(() => parseWorldLight(bytes));
const baked = (bytes) => succeeds(() => bakeGroundLight(bytes, parseGround(bytes)));

test('M71 packed light equals Legacy GND.compile(): shadow map, lightmap colour per surface and tile colours', () => {
  const { layouts, grounds, picture } = pack();
  for (const [map, bytes, scene] of [['syn_a', grounds[0], litScene(1)], ['dic_dun02', grounds[1], litScene(2)]]) {
    const { compiled } = legacyGround(bytes), light = layouts[map].light, { width, height } = scene, texels = width * 8 * height * 8;
    assert.deepEqual([light.glow.width, light.glow.height, light.shadow.width, light.shadow.height, light.color.width, light.color.height],
      [width * 8, height * 8, width * 8, height * 8, width, height * 2]);
    const shadow = picture(light.shadow), glow = picture(light.glow), color = picture(light.color);
    assert.equal(shadow.length, texels * 4); assert.equal(glow.length, texels * 4); assert.equal(color.length, width * height * 8);
    // Loaders/Ground.js:289-326 createShadowmapData, the whole array.
    assert.equal(compiled.shadowMap.length, texels);
    for (let i = 0; i < texels; i++) assert.deepEqual([...shadow.subarray(i * 4, i * 4 + 4)], [compiled.shadowMap[i], compiled.shadowMap[i], compiled.shadowMap[i], 255], `${map} shadow texel ${i}`);
    // Loaders/Ground.js:263-284 createTilesColorImage, the whole array: RGB rows, then the alpha rows.
    assert.equal(compiled.tileColor.length, width * height * 4);
    for (let i = 0; i < width * height; i++) {
      assert.deepEqual([...color.subarray(i * 4, i * 4 + 4)], [...compiled.tileColor.subarray(i * 4, i * 4 + 3), 255], `${map} colour ${i}`);
      const alpha = compiled.tileColor[i * 4 + 3];
      assert.deepEqual([...color.subarray((width * height + i) * 4, (width * height + i) * 4 + 4)], [alpha, alpha, alpha, 255], `${map} colour alpha ${i}`);
    }
    // The lightmap each top surface samples, read from Legacy's own mesh (Loaders/Ground.js:471-544): 12 floats a vertex, 6 vertices a quad;
    // a top quad is the one whose tile colour coordinates are not (0,0) (Ground.fs:40). Its lightmap coordinates name an 8x8 atlas block.
    const atlasWidth = Math.pow(2, Math.ceil(Math.log(Math.round(Math.sqrt(compiled.lightmapSize)) * 8) / Math.log(2)));
    const atlasHeight = compiled.lightmap.length / 4 / atlasWidth, mesh = compiled.mesh, seen = new Set();
    for (let quad = 0; quad < mesh.length; quad += 72) {
      if (mesh[quad + 10] === 0 && mesh[quad + 11] === 0) continue;
      const x = mesh[quad] / 2, y = mesh[quad + 2] / 2, far = quad + 24;
      // The varyings the page's shading stands on: lightmap texel 1 to 7 of the block, tile colour from this surface's centre to the next one's.
      const u1 = mesh[quad + 8] * atlasWidth, v1 = mesh[quad + 9] * atlasHeight, u2 = mesh[far + 8] * atlasWidth, v2 = mesh[far + 9] * atlasHeight;
      assert.deepEqual([u1 % 8, v1 % 8, u2 - u1, v2 - v1], [1, 1, 6, 6], `${map} lightmap span at ${x},${y}`);
      assert.deepEqual([mesh[quad + 10], mesh[quad + 11], mesh[far + 10], mesh[far + 11]].map(Math.fround),
        [(x + 0.5) / width, (y + 0.5) / height, (x + 1.5) / width, (y + 1.5) / height].map(Math.fround), `${map} tile colour span at ${x},${y}`);
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const from = (u1 - 1 + i + (v1 - 1 + j) * atlasWidth) * 4, to = (x * 8 + i + (y * 8 + j) * width * 8) * 4;
        assert.deepEqual([...glow.subarray(to, to + 4)], [...compiled.lightmap.subarray(from, from + 3), 255], `${map} glow ${x},${y} texel ${i},${j}`);
        assert.equal(shadow[to], compiled.lightmap[from + 3], `${map} intensity ${x},${y} texel ${i},${j}`);
      }
      seen.add(x + y * width);
    }
    const tops = scene.surfaces.map((surface, i) => surface.up < 0 ? -1 : i).filter((i) => i >= 0);
    assert.deepEqual([...seen].sort((a, b) => a - b), tops, `${map}: every top surface, and only those`);
    // Where there is no top surface Legacy has no quad: the packed glow stays black there.
    scene.surfaces.forEach((surface, i) => {
      if (surface.up >= 0) return;
      const x = i % width, y = Math.floor(i / width);
      for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) { const to = (x * 8 + k + (y * 8 + j) * width * 8) * 4; assert.deepEqual([...glow.subarray(to, to + 4)], [0, 0, 0, 255]); }
    });
  }
});

test('M71 packed RSW light equals Legacy RSW.compile().light, and the borrowed map carries its source ground\'s light', () => {
  const { layouts, worlds } = pack();
  assert.deepEqual(layouts.syn_a.light.rsw, rswOf(legacyWorldLight(worlds[0])));
  assert.deepEqual(layouts.dic_dun02.light.rsw, rswOf(legacyWorldLight(worlds[1])));
  assert.notDeepEqual(layouts.syn_a.light.rsw, layouts.dic_dun02.light.rsw, 'each map has its own light');
  assert.deepEqual(layouts.dic_dun03.light, layouts.dic_dun02.light, 'dic_dun03 draws dic_dun02 ground with dic_dun02 light');
});

// Loaders/World.js:99-157: every version boundary on the way to the light, and the light's own (1.5 colours, 1.7 opacity).
for (const version of [[1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [1, 9], [2, 0], [2, 1], [2, 2], [2, 4], [2, 5], [2, 6]])
  test(`M71 RSW ${version.join('.')} light fields equal Legacy's loader`, () => {
    const bytes = makeWorld({ version, build: 161, light: LIGHT });
    const expected = rswOf(legacyWorldLight(bytes));
    assert.deepEqual(parsed(bytes), expected);
    // The light is all the generator reads: the same answer with nothing after it.
    assert.deepEqual(parsed(makeWorld({ version, build: 161, light: LIGHT, tail: false })), expected);
    if (version[0] === 1 && version[1] < 5) assert.deepEqual(expected, { longitude: 45, latitude: 45, diffuse: [1, 1, 1], ambient: [0, 0, 0], opacity: 1 });
    else assert.deepEqual([expected.longitude, expected.latitude, expected.diffuse], [30, 60, LIGHT.diffuse.map(Math.fround)]);
  });

test('RSW parser rejects a wrong signature, a file cut inside the light and a light that is not a number', () => {
  const bytes = makeWorld({ light: LIGHT, tail: false });
  const bad = Buffer.from(bytes); bad.write('GRSX');
  assert.throws(() => parseWorldLight(bad), /signature/);
  assert.throws(() => parseWorldLight(bytes.subarray(0, 5)), /signature/);
  for (const cut of [6, 150, bytes.length - 36, bytes.length - 4, bytes.length - 1]) assert.throws(() => parseWorldLight(bytes.subarray(0, cut)), /Truncated/, `cut at ${cut}`);
  assert.deepEqual(parsed(bytes), rswOf(legacyWorldLight(makeWorld({ light: LIGHT }))));
  for (const field of ['diffuse', 'ambient']) for (const index of [0, 1, 2]) for (const value of [NaN, Infinity]) {
    const light = structuredClone(LIGHT); light[field][index] = value;
    assert.throws(() => parseWorldLight(makeWorld({ light })), /finite/, `${field}[${index}] ${value}`);
  }
  assert.throws(() => parseWorldLight(makeWorld({ light: { ...LIGHT, opacity: NaN } })), /finite/);
});

test('light bake refuses a lightmap index past the table and a lightmap cell that is not 8x8x1', () => {
  const scene = litScene(1), good = makeLitGround(scene);
  assert.equal(LIGHT_CELL, 8);
  baked(good);
  // The last valid index is accepted, the first invalid one is not.
  const edge = structuredClone(scene); edge.tiles[0].light = scene.lights.length - 1;
  baked(makeLitGround(edge));
  const past = structuredClone(scene); past.tiles[0].light = scene.lights.length;
  const pastBytes = makeLitGround(past);
  assert.throws(() => bakeGroundLight(pastBytes, parseGround(pastBytes)), /lightmap index/);
  // A tile no top surface uses may name any lightmap: only top surfaces are baked.
  const unused = structuredClone(scene); unused.tiles.push({ light: 999, color: [1, 2, 3, 4] });
  baked(makeLitGround(unused));
  // The page's light limit is the generator's: 65536 surfaces (16 MiB of lightmap texels) bake, one more does not.
  const flat = (width, height) => makeLitGround({ width, height, lights: [scene.lights[0]], tiles: [{ light: 0, color: [255, 255, 255, 255] }], surfaces: Array.from({ length: width * height }, () => ({ up: 0 })) });
  const most = flat(256, 256); assert.equal(baked(most).shadow.length, 2048 * 2048); assert.equal(LIGHT_BYTES, 2048 * 2048 * 4);
  const over = flat(257, 256); assert.throws(() => bakeGroundLight(over, parseGround(over)), /light exceeds 16MiB/);
  // The lightmap header right after the one 80-byte texture name: count, cells across, cells up, bytes a cell (Loaders/Ground.js:123-126).
  const header = 26 + 80;
  for (const [field, offset, value] of [['x', 4, 4], ['y', 8, 4], ['size', 12, 2]]) {
    const bytes = Buffer.from(good); bytes.writeUInt32LE(value, header + offset);
    assert.throws(() => bakeGroundLight(bytes, parseGround(good)), /8x8x1/, `lightmap ${field}=${value}`);
  }
});

test('light pictures are opaque RGBA: the colour as is, the intensity as grey, tile colour rows then their alpha rows', () => {
  const scene = litScene(3), bytes = makeLitGround(scene), light = baked(bytes);
  const images = lightImages(light, scene.width, scene.height), texels = scene.width * 8 * scene.height * 8, cells = scene.width * scene.height;
  assert.deepEqual([light.width, light.height, light.shadow.length, light.glow.length, light.color.length], [scene.width * 8, scene.height * 8, texels, texels * 3, cells * 4]);
  for (const [name, image, pixels] of /** @type {any[][]} */ ([['glow', images.glow, texels], ['shadow', images.shadow, texels], ['color', images.color, cells * 2]])) {
    assert.equal(image.rgba.length, pixels * 4, name); assert.equal(image.width * image.height, pixels, name);
    for (let i = 3; i < image.rgba.length; i += 4) assert.equal(image.rgba[i], 255, `${name} is opaque at ${i}`);
  }
  for (let i = 0; i < texels; i++) {
    assert.deepEqual([...images.glow.rgba.subarray(i * 4, i * 4 + 3)], [...light.glow.subarray(i * 3, i * 3 + 3)]);
    assert.deepEqual([...images.shadow.rgba.subarray(i * 4, i * 4 + 3)], Array(3).fill(light.shadow[i]));
  }
  for (let i = 0; i < cells; i++) {
    assert.deepEqual([...images.color.rgba.subarray(i * 4, i * 4 + 3)], [...light.color.subarray(i * 4, i * 4 + 3)]);
    assert.deepEqual([...images.color.rgba.subarray((cells + i) * 4, (cells + i) * 4 + 3)], Array(3).fill(light.color[i * 4 + 3]));
  }
  // The scene must exercise what it claims to: translucent and clear tile colours, coloured light, shadow.
  assert.ok(light.color.some((v, i) => i % 4 === 3 && v > 0 && v < 255) && light.glow.some(Boolean) && light.shadow.some((v) => v < 255));
});

test('generator wiring: one bake and one set of content-named light files per source ground, recorded and counted apart from textures', () => {
  const log = [], { record, outputs, layouts } = pack({ codec: identityCodec(log) });
  const lightJobs = log.flat().filter((job) => job.rgba), paths = [...outputs.keys()];
  const lightFiles = paths.filter((path) => path.startsWith('public/ro/client/ground/light/'));
  // dic_dun02 and syn_a: four pictures each, of which the weights are one file (both floors are flat: every corner is the flat weight);
  // dic_dun03 borrows and adds none.
  assert.equal(lightJobs.length, 7); assert.equal(lightFiles.length, 7);
  assert.equal(record.lightFileCount, 7); assert.equal(record.textureFileCount, 1);
  assert.equal(record.fileCount, 7 + 1 + 2, 'seven light pictures, one texture, two layouts (the borrowed map shares one)');
  assert.equal(record.maxGlowRgbaBytes, 12 * 8 * 12 * 8 * 4);
  assert.match(record.source, /lightmaps and tile colors, RSW light/); assert.equal(record.lightCodec.lossless, true);
  for (const path of lightFiles) assert.equal(path, `public/ro/client/ground/light/${sha256(outputs.get(path))}.webp`);
  for (const row of record.maps) {
    const light = layouts[row.map].light;
    assert.deepEqual(row.light, [light.glow.path, light.shadow.path, light.color.path, light.weight.path]);
    for (const path of row.light) { assert.match(path, /^\/ro\/client\/ground\/light\/[a-f\d]{64}\.webp$/); assert.ok(outputs.has(`public${path}`)); }
    assert.equal(row.glowRgbaBytes, 12 * 8 * 12 * 8 * 4); assert.match(row.rswSha256, /^[a-f\d]{64}$/);
    // The transport the page already reads is unchanged: light is one added key.
    assert.deepEqual(Object.keys(layouts[row.map]), ['version', 'width', 'height', 'gatRatio', 'textures', 'tiles', 'surfaces', 'light']);
    assert.equal(layouts[row.map].version, 1);
  }
  assert.equal(record.maps.find((row) => row.map === 'dic_dun03').rswSha256, record.maps.find((row) => row.map === 'dic_dun02').rswSha256);
  assert.deepEqual(record.inputs.map((input) => input.logical).filter((name) => name.endsWith('.rsw')), ['data\\dic_dun02.rsw', 'data\\syn_a.rsw']);
  assert.deepEqual(record.files.map((file) => file.path), [...paths].sort((a, b) => a.localeCompare(b, 'en')));
  assert.equal(JSON.stringify(pack().record), JSON.stringify(record), 'same inputs, same record');
});

test('generator wiring: equal pictures are encoded once, and a different ground gets its own', () => {
  // Same ground bytes under two names: every picture is shared, so the second map sends the codec nothing.
  const log = [], same = pack({ scenes: [litScene(4), litScene(4)], lights: [LIGHT, LIGHT], codec: identityCodec(log) });
  assert.equal(log.flat().filter((job) => job.rgba).length, 4); assert.equal(same.record.lightFileCount, 4);
  assert.deepEqual(same.layouts.syn_a.light, same.layouts.dic_dun02.light);
  const differ = pack({ scenes: [litScene(4), litScene(5)] });
  assert.notEqual(differ.layouts.syn_a.light.shadow.path, differ.layouts.dic_dun02.light.shadow.path);
});

test('generator wiring: the same pixels in another shape are another picture, each map with its own sizes', () => {
  // Two featureless grounds, 12x6 and 6x12: every light picture of one has the bytes of the other's, in another shape.
  const flat = (width, height) => ({ width, height, lights: [{ shadow: Array(64).fill(255), glow: Array(192).fill(0) }], tiles: [{ light: 0, color: [255, 255, 255, 255] }],
    surfaces: Array.from({ length: width * height }, () => ({ up: 0 })) });
  const log = [], { layouts, record, picture } = pack({ scenes: [flat(12, 6), flat(6, 12)], codec: identityCodec(log) });
  const sizes = (light) => [light.glow, light.shadow, light.color].map((image) => `${image.width}x${image.height}`);
  assert.deepEqual(sizes(layouts.syn_a.light), ['96x48', '96x48', '12x12']); assert.deepEqual(sizes(layouts.dic_dun02.light), ['48x96', '48x96', '6x24']);
  for (const name of ['glow', 'shadow', 'color']) {
    assert.notEqual(layouts.syn_a.light[name].path, layouts.dic_dun02.light[name].path, `${name}: two files`);
    assert.deepEqual(picture(layouts.syn_a.light[name]), picture(layouts.dic_dun02.light[name]), `${name}: the same pixels`);
  }
  assert.equal(log.flat().filter((job) => job.rgba).length, 8); assert.equal(record.lightFileCount, 8);
});

test('generator refuses a map with no RSW and a codec that fails, rather than packing a ground without its light', () => {
  assert.throws(() => packRaw({ drop: ['data\\syn_a.rsw'] }), /Missing RSW for syn_a/);
  const failing = (command, args, options) => JSON.parse(options.input)[0].rgba ? { status: 1, stderr: 'not lossless' } : identityCodec()(command, args, options);
  assert.throws(() => packRaw({ codec: failing }), /Pillow light conversion failed: not lossless/);
});

test('generator starts the light glue for light pictures and the texture glue for textures, both isolated (python -I)', () => {
  const seen = [];
  pack({ codec: (command, args, options) => { seen.push([command, args[0], args[1].replaceAll('\\', '/').split('/').pop(), Boolean(JSON.parse(options.input)[0].rgba)]); return identityCodec()(command, args, options); } });
  assert.deepEqual(seen, [['unused', '-I', 'convert-odin-ground-textures.py', false], ['unused', '-I', 'convert-odin-ground-light.py', true], ['unused', '-I', 'convert-odin-ground-light.py', true]]);
});

// The decisions packGround had before the light (it was generateGroundPack): they now run on a selection a test can give.
test('generator keeps its map rules: safe ids, a GND or an approved borrow, a GAT, every texture, a working texture codec', () => {
  const { record, layouts } = pack();
  assert.deepEqual(record.missing, [{ map: 'dic_dun03', reason: 'GND_NOT_IN_CLIENT_MANIFEST', fallback: 'borrowed-ground', sourceMap: 'dic_dun02', note: '借用：dic_dun03←dic_dun02（使用者 11/04 指示）' }]);
  assert.deepEqual(record.maps.map((row) => [row.map, row.sourceMap, row.note ?? null]),
    [['dic_dun02', 'dic_dun02', null], ['dic_dun03', 'dic_dun02', '借用：dic_dun03←dic_dun02（使用者 11/04 指示）'], ['syn_a', 'syn_a', null]]);
  assert.deepEqual([record.requestedCount, record.mapCount], [3, 3]);
  assert.equal(record.maps[0].path, record.maps[1].path, 'the borrowed map is the same layout file');
  // Only textures a top surface uses are packed, one file per distinct source.
  assert.deepEqual(record.textureSources.map((source) => source.logical), ['data\\texture\\grass.bmp']);
  assert.equal(layouts.syn_a.textures.length, 1); assert.equal(layouts.syn_a.surfaces.filter((id) => id < 0).length, 2, 'holes stay holes');
  assert.deepEqual(record.inputs.map((input) => input.logical), ['data\\dic_dun02.gat', 'data\\dic_dun02.gnd', 'data\\dic_dun02.rsw', 'data\\syn_a.gat', 'data\\syn_a.gnd', 'data\\syn_a.rsw', 'data\\texture\\grass.bmp']);
  assert.throws(() => packRaw({ maps: ['syn_a', 'Bad-Id'] }), /Unsafe projection map id/);
  assert.throws(() => packRaw({ maps: ['syn_a', 'x'.repeat(32)] }), /Unsafe projection map id/);
  assert.throws(() => packRaw({ maps: ['syn_a', 'nowhere'] }), /Missing GND without authorized alias: nowhere/);
  assert.throws(() => packRaw({ drop: ['data\\syn_a.gat'] }), /Missing GAT for syn_a/);
  assert.throws(() => packRaw({ drop: ['data\\texture\\grass.bmp'] }), /Missing texture in dic_dun02/);
  const failing = (command, args, options) => JSON.parse(options.input)[0].rgba ? identityCodec()(command, args, options) : { status: 1, stderr: 'no pillow' };
  assert.throws(() => packRaw({ codec: failing }), /Pillow conversion failed: no pillow/);
});

test('generator packs textures in batches of 64, one file per distinct texture', () => {
  // 70 distinct textures, each used by a top surface of syn_a; the other map adds grass.bmp: two codec calls, 64 then 7.
  const scene = litScene(1), names = Array.from({ length: 70 }, (_, i) => `t${i}.bmp`), log = [];
  scene.tiles.forEach((tile, i) => { tile.texture = i % 70; });
  const many = pack({ scenes: [{ ...scene, names }, litScene(2)], textures: names, codec: identityCodec(log) });
  assert.deepEqual(log.filter((jobs) => !jobs[0].rgba).map((jobs) => jobs.length), [64, 7]);
  assert.equal(many.record.textureFileCount, 71); assert.equal(many.layouts.syn_a.textures.length, 70);
  const logical = ['grass.bmp', ...names].map((name) => `data\\texture\\${name}`).sort((a, b) => a.localeCompare(b, 'en'));
  assert.deepEqual(many.record.textureSources.map((source) => source.logical), logical, 'texture sources are listed by name');
  assert.equal(new Set(log.flat().filter((job) => !job.rgba).map((job) => job.sha256)).size, 71, 'no texture is sent twice');
});

test('generator refuses a layout past 8 MiB', { timeout: 120000 }, () => {
  // 256x256 surfaces, each with its own UVs of full float precision: a layout JSON over the 8 MiB the page accepts (odin-ground.js LIMITS.dataBytes).
  const width = 256, height = 256, lights = [litScene(1).lights[0]];
  const tiles = Array.from({ length: width * height }, (_, i) => ({ light: 0, color: [255, 255, 255, 255], uv: Array.from({ length: 8 }, (_, k) => Math.sqrt(i * 8 + k + 2) % 1) }));
  const huge = { width, height, lights, tiles, surfaces: tiles.map((_, up) => ({ up })) };
  assert.throws(() => packRaw({ scenes: [huge, litScene(2)] }), /Layout exceeds 8MiB: syn_a/);
});

// The real codec glue, as the generator starts it (python -I): lossless or nothing.
const glue = process.env.ODIN_GROUND_LIGHT_GLUE ?? resolve(import.meta.dirname, 'convert-odin-ground-light.py');
function python(args, jobs) {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  return spawnSync('python', args, { input: JSON.stringify(jobs), encoding: 'utf8', maxBuffer: 64 * 2 ** 20, timeout: 120000, windowsHide: true, env });
}
const jobOf = ({ rgba, width, height }) => ({ rgba: rgba.toString('base64'), sha256: sha256(rgba), width, height });
function gluePictures() {
  const scene = litScene(6), bytes = makeLitGround(scene);
  return Object.values(lightImages(bakeGroundLight(bytes, parseGround(bytes)), scene.width, scene.height));
}
test('codec glue writes one lossless WebP per light picture, of the picture\'s own size', { timeout: 150000 }, () => {
  const images = gluePictures(), result = python(['-I', glue], images.map(jobOf));
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.equal(lines.length, 3);
  images.forEach((image, i) => {
    const encoded = Buffer.from(lines[i].data, 'base64');
    assert.deepEqual([lines[i].sourceSha256, lines[i].width, lines[i].height], [sha256(image.rgba), image.width, image.height]);
    // RIFF....WEBPVP8L: the lossless bitstream, with the picture's own size in its header.
    assert.equal(encoded.toString('latin1', 0, 4) + encoded.toString('latin1', 8, 16), 'RIFFWEBPVP8L');
    const bits = encoded.readUInt32LE(21);
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1], [image.width, image.height]);
  });
});
test('codec glue refuses bytes that do not match their hash or their size, and writes nothing for them', { timeout: 150000 }, () => {
  const glow = jobOf(gluePictures()[0]), empty = { rgba: '', sha256: sha256(Buffer.alloc(0)) };
  for (const [name, change, message] of /** @type {any[][]} */ ([['hash', { sha256: '0'.repeat(64) }, /Light bytes changed in transit/],
    ['one column more than the bytes', { width: glow.width + 1 }, /Light picture size invalid/], ['one row fewer than the bytes', { height: glow.height - 1 }, /Light picture size invalid/],
    ['no columns', { ...empty, width: 0, height: 4 }, /Light picture size invalid/], ['no rows', { ...empty, width: 4, height: 0 }, /Light picture size invalid/]])) {
    const refused = python(['-I', glue], [{ ...glow, ...change }]);
    assert.notEqual(refused.status, 0, `${name} must be refused`); assert.equal(refused.stdout, '', `${name} writes nothing`);
    assert.match(refused.stderr, message, name);
  }
});
test('codec glue refuses a picture its codec did not keep bit for bit', { timeout: 150000 }, () => {
  // The glue itself, run under a Pillow whose WebP writer is lossy: a fault at the library boundary, the glue's own code untouched.
  const lossy = ['import runpy, sys', 'from PIL import Image', 'keep = Image.Image.save',
    'def save(self, fp, format=None, **options):', '    options["lossless"] = False', '    options["quality"] = 1', '    return keep(self, fp, format, **options)',
    'Image.Image.save = save', 'runpy.run_path(sys.argv[1], run_name="__main__")'].join('\n');
  const noise = gluePictures().find((image) => new Set(image.rgba).size > 64);
  const refused = python(['-I', '-c', lossy, glue], [jobOf(noise)]);
  assert.notEqual(refused.status, 0); assert.equal(refused.stdout, ''); assert.match(refused.stderr, /Light picture is not lossless/);
  // The same bootstrap with the writer left alone is accepted: the refusal above is the lossy writer's, not the bootstrap's.
  const kept = python(['-I', '-c', 'import runpy, sys\nrunpy.run_path(sys.argv[1], run_name="__main__")', glue], [jobOf(noise)]);
  assert.equal(kept.status, 0, kept.stderr); assert.equal(JSON.parse(kept.stdout).sourceSha256, sha256(noise.rgba));
});

test('the oracle is Legacy as shipped: lightmap on and posterized by default, env and direction from onWorldComplete', () => {
  assert.deepEqual(legacyPreferences(), { lightmap: true, smoothlight: 0 });
  const light = legacyLight(legacyWorldLight(makeWorld({ light: LIGHT })));
  // MapRenderer.js:483-487 by hand for one channel: 1 - (1 - 0.6)(1 - 0.3) = 0.72.
  assert.ok(Math.abs(light.env[0] - 0.72) < 1e-6);
  // A flat tile's normal is (0,-1,0) (Loaders/Ground.js:357-370 on equal heights): its light weight is -direction.y = cos(latitude).
  assert.ok(Math.abs(-light.direction[1] - Math.cos(60 * Math.PI / 180)) < 1e-6);
});
