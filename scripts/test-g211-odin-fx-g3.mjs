// G8L-211 odin G3: the FX asset scope now holds the effects and state sounds the eye is wired (or about to be wired) for.
// Public entries only: the mounted eye (eye.effect / eye.sound through the sight lane), the real app.js sound wiring, and the generator's
// exports. Expected files are literals read from roBrowserLegacy 00018f7 (DB/Effects/EffectTable.js line beside each id), and the same
// literals are checked against the REAL Legacy module where the read-only snapshot is on the machine (lesson M71; ODIN_LEGACY_ROOT as the
// table generators). What Legacy loads for a row: CYLINDER textureName -> data/texture/effect/<name>.tga (Renderer/Effects/Cylinder.js:186),
// STR file -> data/texture/effect/<file>.str (Renderer/EffectManager.js:117-136), 3D file -> data/texture/<file>
// (Renderer/Effects/ThreeDEffect.js:483), wav -> data/wav/<wav>.wav (Renderer/EffectManager.js:738, Audio/SoundManager.js:80).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertBalanced, image, mountFx, realData, settled, strFixture } from './lib/odin-fx-fixture.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import { lane } from './lib/odin-state-lane.mjs';
import { buildPack, collectRequests, sha256 } from './lib/odin-fx-pack.mjs';
import { generate, loadScopeSounds, loadSelectedTable } from './generate-odin-fx-pack.mjs';
import { generate as generateData } from './generate-odin-fx-data.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const record = read('../docs/project-control/odin-fx-v1-private-assets.json');
const scope = read('./fixtures/odin-fx-scope.json');
const ring = name => `data/texture/effect/${name}.tga`, spell = 'data/wav/effect/ef_beginspell.wav';
// id, EffectTable.js line (00018f7), the files that row list makes Legacy load.
const G3 = [
  { cls: 'cast ring', id: 54, line: 2110, loads: [ring('ring_blue'), spell] },
  { cls: 'cast ring', id: 55, line: 2166, loads: [ring('ring_red'), spell] },
  { cls: 'cast ring', id: 56, line: 2222, loads: [ring('ring_white'), spell] },
  { cls: 'cast ring', id: 57, line: 2278, loads: [ring('ring_yellow'), spell] },
  { cls: 'cast ring', id: 58, line: 2334, loads: [ring('ring_white'), spell] },
  { cls: 'cast ring', id: 59, line: 2356, loads: [ring('ring_purple'), spell] },
  { cls: 'cast ring', id: 454, line: 9688, loads: [ring('ring_black'), spell] },
  { cls: 'level up', id: 371, line: 8567, loads: ['data/texture/effect/angel.str', 'data/wav/levelup.wav'] },
  { cls: 'job level up', id: 158, line: 4123, loads: ['data/texture/effect/joblvup.str'] },
  { cls: 'warp', id: 6, line: 781, loads: [ring('ring_blue'), 'data/wav/effect/ef_portal.wav'] },
  { cls: 'warp', id: 34, line: 1663, loads: [ring('ring_blue'), 'data/wav/effect/ef_teleportation.wav'] },
  { cls: 'warp', id: 61, line: 2423, loads: ['data/texture/effect/pok1.tga', ring('ring_blue')] },
  { cls: 'own death', id: 372, line: 8577, loads: ['data/texture/effect/devil.str'] },
  { cls: 'recovery', id: 331, line: 8028, loads: ['data/texture/effect/pok1.tga', 'data/wav/_heal_effect.wav'] },
  { cls: 'MVP', id: 68, line: 2905, loads: ['data/texture/effect/mvp.str', 'data/wav/effect/st_mvp.wav'] },
];
// Renderer/Entity/EntityState.js line (00018f7) of each Sound.playPosition, in the order the events below reach them.
const STATE_SOUNDS = [['_stun.wav', 280], ['_frozen_explosion.wav', 211], ['_stonecurse.wav', 248], ['_stone_explosion.wav', 226],
  ['_poison.wav', 334], ['_curse.wav', 314], ['_silence.wav', 351], ['_blind.wav', 344]];
// The pack's path contract (docs/project-control/odin-fx-pack-v1.md): data/ -> /ro/client/fx/, tga / bmp -> + .png, str -> + .json, wav as is.
const urlOf = path => `/ro/client/fx/${path.slice('data/'.length)}${/\.(tga|bmp)$/.test(path) ? '.png' : path.endsWith('.str') ? '.json' : ''}`;
const fileOf = path => record.files.find(file => file.sourceGrfPath === path);
const unique = list => [...new Set(list)];
const strTextures = path => record.files.filter(file => file.refs.includes(`${path}:STR`)).map(file => file.sourceGrfPath).sort();

const behavior = (name, fn) => {
  void test(name, { timeout: 20000 }, async t => {
    const hosts = [];
    const mount = options => { const h = mountFx(options); hosts.push(h); return h; };
    t.after(() => { for (const h of hosts.reverse()) h.cleanup(); });
    await fn(mount, t);
  });
};
// The shared GL double draws sprites only; a cylinder is the one other draw (as test-g211-fx-eye.mjs does for its cylinder rows).
function cylinderGl(h) {
  const { gl } = h.gpu, strip = gl.drawArrays;
  Object.assign(gl, { TRIANGLES: 4000, REPEAT: 4001, STATIC_DRAW: 4002 });
  gl.drawArrays = (mode, first, count) => { if (mode !== gl.TRIANGLES) strip(mode, first, count); };
}
// An STR whose two layers name the textures the record lists for that STR; the key frames are the fixture's arithmetic example.
function strJson(textures) {
  const { json } = strFixture(), [binding] = json.bindings;
  binding.texturePath = ''; binding.str.layers[0].texname = [textures[0], textures.at(-1)];
  return json;
}
function host(mount, options = {}) {
  const loaded = { images: [], jsons: [] };
  const h = mount({ preheat: [], loadImage: url => { loaded.images.push(url); return image(url); },
    loadJson: async url => { loaded.jsons.push(url); return strJson(strTextures(G3.flatMap(row => row.loads).find(path => urlOf(path) === url))); }, ...options });
  cylinderGl(h);
  return { h, loaded, app: attachOdinApp(h) };
}
async function frames(h, count = 2) { for (let n = 0; n < count; n++) { await settled(); h.step(16); } await settled(); }
// The eight state sounds through the sight lane: a monster in sight, then the body / health options that play each of them.
function playStateSounds(h) {
  const sight = lane({ eye: h.eye });
  sight.base(); sight.ev(sight.unit(20, 'mob')); sight.tick();
  // BodyState STUN 3, FREEZE 2, STONEWAIT 6, STONE 1 (leaving FREEZE / STONE plays the explosion); HealthState POISON 1, CURSE 2, SILENCE 4, BLIND 16.
  const steps = [{ body: 3 }, { body: 0 }, { body: 2 }, { body: 0 }, { body: 6 }, { body: 1 }, { body: 0 }, { health: 1 }, { health: 2 }, { health: 4 }, { health: 16 }];
  steps.forEach((step, n) => { sight.at = 2000 + n * 500; sight.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0, ...step }); sight.tick(sight.at); });
}

// ---------- Legacy 00018f7, the real module (M71) ----------
const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
function legacyState() {
  if (!existsSync(`${src}/DB/Effects/EffectTable.js`)) return `Legacy differential not run: ${src} is not on this machine`;
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const head = spawnSync('git', ['-C', legacyRoot, 'rev-parse', 'HEAD'], { env, encoding: 'utf8', windowsHide: true });
  return head.status === 0 && head.stdout.startsWith('00018f7') ? false : `Legacy differential not run: ${legacyRoot} is not the 00018f7 checkout`;
}
const legacyMissing = legacyState();
if (legacyMissing) console.log(`SKIP ${legacyMissing}`);
// EffectTable.js is imported as the module it is. Its own data modules (DB/Effects/*, the *Sim.js numbers, ArrowFlight.js) are real; a renderer /
// UI / audio module is a stand-in that may be named but not called while the table is built (the rows the pack reads are plain data).
async function loadLegacyTable() {
  const stubUrl = 'odin-g3-legacy-stub:///', srcUrl = pathToFileURL(src).href;
  const real = specifier => /^DB\/Effects\/|Sim\.js$|^Renderer\/Effects\/ArrowFlight\.js$/.test(specifier);
  registerHooks({
    resolve(specifier, context, next) {
      if (!/^[A-Z]\w*\//.test(specifier) || !existsSync(`${src}/${specifier}`)) return next(specifier, context);
      return { url: real(specifier) ? pathToFileURL(`${src}/${specifier}`).href : `${stubUrl}${specifier}`, shortCircuit: true };
    },
    load(url, context, next) {
      if (url.startsWith(stubUrl)) {
        const specifier = url.slice(stubUrl.length), text = readFileSync(`${src}/${specifier}`, 'latin1');
        const names = unique([...text.matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)].map(match => match[1]));
        const stub = `const stub = name => new Proxy(function () {}, { get: (_, key) => stub(name + '.' + String(key)),
          apply() { throw new Error('Legacy table initialisation called ' + name); }, construct() { throw new Error('Legacy table initialisation built ' + name); } });`;
        return { format: 'module', shortCircuit: true, source: `${stub}\nexport default stub(${JSON.stringify(specifier)});\n${names.map(name => `export const ${name} = stub(${JSON.stringify(name)});`).join('\n')}` };
      }
      if (url.startsWith(srcUrl)) return { format: 'module', shortCircuit: true, source: readFileSync(fileURLToPath(url), 'latin1') };
      return next(url, context);
    },
  });
  return (await import(pathToFileURL(`${src}/DB/Effects/EffectTable.js`).href)).default;
}
function legacyLoads(rows) {
  const out = new Set();
  for (const row of rows) {
    if (row.wav) out.add(`data/wav/${row.wav}.wav`);
    if (row.type === 'CYLINDER') out.add(`data/texture/effect/${row.textureName}.tga`);
    else if (row.type === 'STR') out.add(`data/texture/effect/${row.file}.str`);
    else if (row.type === '3D' && row.file) out.add(`data/texture/${row.file}`);
    else if (row.type !== undefined) throw new Error(`a row type this oracle does not know: ${row.type}`);
  }
  return [...out].sort();
}
// What the generated record says an id reaches directly (refs "<id>/<row>"), present or missing in the client.
const recordLoads = id => [...record.files.map(file => [file.sourceGrfPath, file.refs]), ...record.missing.map(file => [file.path, file.refs])]
  .filter(([, refs]) => refs.some(ref => ref.startsWith(`${id}/`))).map(([path]) => path).sort();

void test('G3 legacy: every new id reaches exactly the files the real 00018f7 EffectTable.js rows load, at the cited lines', { skip: legacyMissing, timeout: 60000 }, async () => {
  const table = await loadLegacyTable();
  const lines = readFileSync(`${src}/DB/Effects/EffectTable.js`, 'latin1').split('\n');
  assert.equal(Object.keys(table).length, 1378, 'the whole real table was evaluated');
  for (const row of G3) {
    assert.ok(lines[row.line - 1].startsWith(`\t${row.id}: [`), `EffectTable.js:${row.line} opens effect ${row.id}`);
    const legacy = legacyLoads(table[row.id]);
    assert.deepEqual(legacy, [...row.loads].sort(), `${row.id}: the literal beside it is what the real rows load`);
    assert.deepEqual(recordLoads(row.id), legacy, `${row.id}: generated record == Legacy`);
    assert.deepEqual(JSON.parse(JSON.stringify(realData.effects[row.id])), JSON.parse(JSON.stringify(table[row.id])), `${row.id}: browser rows == Legacy rows`);
  }
  const state = readFileSync(`${src}/Renderer/Entity/EntityState.js`, 'latin1').split('\n');
  const positional = state.flatMap((text, n) => [...text.matchAll(/Sound\.playPosition\('([^']+)'/g)].map(match => [match[1], n + 1]));
  assert.deepEqual(positional.sort(), [...STATE_SOUNDS].sort(), 'EntityState.js plays these eight at a position, at these lines');
});

// ---------- generator (public exports) ----------
const wavClient = present => ({ manifestSha256: 'a'.repeat(64), read: path => present.includes(path) ? { grf: 'data.grf', data: Buffer.from(`RIFF${path}`) } : null });

void test('G3 generator: the scope file lists the fifteen effect ids and the eight state sounds, and the closure selects them', () => {
  assert.deepEqual(loadScopeSounds(), STATE_SOUNDS.map(([name]) => name).sort());
  assert.deepEqual(scope.sounds, loadScopeSounds());
  let table; // the closure refuses a skill effect the approved list lost (rbl-effect-tables.mjs): that refusal is a failure here
  assert.doesNotThrow(() => { table = loadSelectedTable(); });
  for (const { id } of G3) {
    assert.ok(scope.effectIds.includes(String(id)), `scope lists ${id}`);
    assert.ok(Object.hasOwn(table.effects, id), `closure holds ${id}`);
    assert.ok(!table.undefinedEffects.includes(String(id)));
  }
  assert.equal(table.scope.skillEffectCount, 343 + G3.length);
  assert.equal(Object.keys(table.effects).length, 300 + G3.length);
});

void test('G3 generator: a sound name is requested below data/wav with its own ref; none, undefined and a table of effects only request no sound', () => {
  const table = { effects: { 9: [{ wav: 'effect/x' }] } };
  const { requests } = collectRequests(table, ['_stun.wav', '_BLIND.WAV']);
  assert.deepEqual([...requests.keys()].sort(), ['data/wav/_blind.wav', 'data/wav/_stun.wav', 'data/wav/effect/x.wav']);
  assert.deepEqual([...requests.get('data/wav/_stun.wav').refs], ['sound:_stun.wav']);
  assert.deepEqual([...requests.get('data/wav/_blind.wav').refs], ['sound:_BLIND.WAV'], 'the ref keeps the name as approved, the path is normalised');
  for (const none of [[], undefined]) {
    let plain;
    assert.doesNotThrow(() => { plain = collectRequests(table, none); });
    assert.deepEqual([...plain.requests.keys()], ['data/wav/effect/x.wav']);
  }
  assert.doesNotThrow(() => collectRequests(table));
  assert.throws(() => collectRequests(table, null), TypeError, 'null is not a list: fail closed, never a silent empty pack');
  assert.throws(() => collectRequests(table, ['../outside.wav']), /Unsafe asset path/);
  // a sound an effect row also plays is one file with both refs
  const both = collectRequests(table, ['effect/x.wav']).requests.get('data/wav/effect/x.wav');
  assert.deepEqual([...both.refs].sort(), ['9/0', 'sound:effect/x.wav']);
});

void test('G3 generator: buildPack writes a present sound byte for byte and lists an absent one as missing with its ref', async () => {
  const table = { effects: {} }, client = wavClient(['data/wav/_stun.wav']);
  const pack = await buildPack(table, client, ['_stun.wav', '_curse.wav']);
  assert.deepEqual([...pack.outputs.keys()], ['wav/_stun.wav']);
  assert.deepEqual(pack.outputs.get('wav/_stun.wav'), Buffer.from('RIFFdata/wav/_stun.wav'));
  assert.deepEqual(pack.record.files.map(file => [file.path, file.sourceGrfPath, file.refs, file.sha256]),
    [['wav/_stun.wav', 'data/wav/_stun.wav', ['sound:_stun.wav'], sha256(Buffer.from('RIFFdata/wav/_stun.wav'))]]);
  assert.deepEqual(pack.record.missing, [{ path: 'data/wav/_curse.wav', refs: ['sound:_curse.wav'], reason: 'not-in-client-grf-manifest' }]);
  assert.deepEqual([pack.record.requestedCount, pack.record.fileCount, pack.record.missingCount], [2, 1, 1]);
  let bare;
  await assert.doesNotReject(async () => { bare = await buildPack(table, client); });
  assert.deepEqual([bare.record.requestedCount, bare.outputs.size], [0, 0], 'no sounds asked: nothing added');
});

void test('G3 generator: the public generator stages the scope file\'s sounds from the client it is given', { timeout: 60000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'odin-fx-g3-'));
  try {
    const raw = join(root, 'client/extract/raw/data/data/wav'); mkdirSync(raw, { recursive: true });
    const bytes = Buffer.from('RIFFstun'); writeFileSync(join(raw, '_stun.wav'), bytes);
    writeFileSync(join(root, 'client/MANIFEST.csv'), `raw,path,safe,source,size,sha,a,b,c,winner\nx,data\\wav\\_stun.wav,data\\wav\\_stun.wav,data.grf,${bytes.length},${sha256(bytes)},,,,1\n`);
    const made = await generate({ mode: '--write', clientRoot: join(root, 'client'), stage: join(root, 'stage'), repository: join(root, 'repo') });
    assert.deepEqual(made.files.map(file => [file.path, file.refs]), [['wav/_stun.wav', ['sound:_stun.wav']]]);
    assert.deepEqual(readFileSync(join(root, 'stage/public/ro/client/fx/wav/_stun.wav')), bytes);
    const others = STATE_SOUNDS.map(([name]) => name).filter(name => name !== '_stun.wav').sort();
    assert.deepEqual(made.missing.filter(file => file.refs.some(ref => ref.startsWith('sound:'))).map(file => [file.path, file.refs]),
      others.map(name => [`data/wav/${name}`, [`sound:${name}`]]));
    assert.equal(made.effectCount, 300 + G3.length);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

void test('G3 generator: the shipped record and browser data hold every new file, and nothing the state layer can play is without one', () => {
  for (const path of unique([...G3.flatMap(row => row.loads), ...STATE_SOUNDS.map(([name]) => `data/wav/${name}`)])) {
    const file = fileOf(path);
    assert.ok(file, `record lists ${path}`);
    assert.equal(`/ro/client/fx/${file.path}`, urlOf(path));
    assert.equal(realData.assets[path], urlOf(path));
  }
  for (const [name] of STATE_SOUNDS) assert.deepEqual(fileOf(`data/wav/${name}`).refs, [`sound:${name}`]);
  for (const path of G3.flatMap(row => row.loads).filter(path => path.endsWith('.str'))) {
    assert.ok(strTextures(path).length > 0, `${path} brings its own textures`);
    for (const texture of strTextures(path)) assert.equal(realData.assets[texture], urlOf(texture));
  }
  // every sound row of the generated state tables (EntityState.js through generate-odin-state-tables.mjs) has an asset
  const stateSounds = new Set();
  JSON.stringify(globalThis.roOdinStateTables, (key, value) => { if (key === 'sounds' && Array.isArray(value)) for (const sound of value) stateSounds.add(sound.file); return value; });
  assert.deepEqual([...stateSounds].sort(), [...STATE_SOUNDS.map(([name]) => name), 'effect/assasin_cloaking.wav'].sort());
  for (const file of stateSounds) assert.ok(realData.assets[`data/wav/${file}`], `state sound ${file} has an asset`);
  assert.deepEqual([record.effectCount, record.fileCount, record.missingCount, record.files.length], [315, 843, 4, 843]);
  assert.deepEqual(generateData({ mode: '--check' }), { effects: 315, assets: 843, missing: 4 });
});

// ---------- the open eye plays them (eye.effect / the sight lane -> eye.sound -> the app's sound outlet) ----------
for (const row of G3) behavior(`G3 play: ${row.cls} ${row.id} loads its Legacy files and nothing else (EffectTable.js:${row.line})`, async mount => {
  const { h, loaded, app } = host(mount);
  const placed = h.eye.effect(row.id, 20);
  await frames(h);
  assert.ok(placed > 0, 'instances were placed');
  const strs = row.loads.filter(path => path.endsWith('.str')), textures = row.loads.filter(path => path.endsWith('.tga'));
  const inStr = strs.flatMap(path => { const all = strTextures(path); return [all[0], all.at(-1)]; });
  assert.deepEqual(unique(loaded.jsons), strs.map(urlOf));
  assert.deepEqual(unique(loaded.images).sort(), unique([...textures, ...inStr].map(urlOf)).sort());
  assert.deepEqual(app.urls, row.loads.filter(path => path.endsWith('.wav')).map(urlOf));
  for (const url of [...loaded.jsons, ...loaded.images, ...app.urls]) assert.ok(record.files.some(file => `/ro/client/fx/${file.path}` === url), `${url} is a file of the record`);
  assert.deepEqual(h.diagnoses, []);
  assert.ok(h.stats().active > 0, 'and they are alive on the frame after their files came');
});

behavior('G3 play: the eight state sounds of a monster in sight are fetched from the FX tree, each once, in Legacy order (EntityState.js:211-351)', async mount => {
  const { h, loaded, app } = host(mount);
  playStateSounds(h);
  await frames(h);
  assert.deepEqual(app.urls, STATE_SOUNDS.map(([name]) => `/ro/client/fx/wav/${name}`));
  assert.deepEqual([loaded.images, loaded.jsons, h.diagnoses], [[], [], []]);
});

// ---------- a file that is not there (tree not placed yet, or an older data file) ----------
for (const row of G3) behavior(`G3 fallback: ${row.cls} ${row.id} with every file failing to load draws nothing, says which file, and the eye runs on`, async mount => {
  const failed = () => Promise.reject(new Error('404'));
  const h = mount({ preheat: [], loadImage: failed, loadJson: failed });
  cylinderGl(h);
  const sounds = attachOdinApp(h);
  assert.doesNotThrow(() => h.eye.effect(row.id, 20));
  await frames(h, 4);
  assert.equal(h.gpu.draws.length, 0);
  const said = h.diagnoses.filter(([kind]) => kind === 'asset-load').map(([, url]) => url).sort();
  assert.deepEqual(said, row.loads.filter(path => !path.endsWith('.wav')).map(urlOf).sort(), 'one diagnostic per file that failed');
  assert.deepEqual(sounds.urls, row.loads.filter(path => path.endsWith('.wav')).map(urlOf), 'the sound is its own request (EffectManager.js:725-741)');
  assert.equal(h.eye.isOpen(), true);
  assert.equal(h.eye.effect(0, 20) >= 0, true, 'the next effect is still taken');
});

behavior('G3 fallback: a data file without the new textures and STR places nothing and fetches nothing, with one diagnostic per file', async mount => {
  const fresh = new Set(G3.flatMap(row => row.loads));
  const assets = Object.fromEntries(Object.entries(realData.assets).filter(([path]) => !fresh.has(path)));
  const { h, loaded, app } = host(mount, { data: { ...realData, assets } });
  for (const row of G3) assert.equal(h.eye.effect(row.id, 20), 0, `${row.id} places nothing`);
  await frames(h);
  assert.deepEqual([loaded.images, loaded.jsons], [[], []], 'nothing is fetched under a guessed name');
  assert.deepEqual(app.urls, unique(G3.flatMap(row => row.loads).filter(path => path.endsWith('.wav'))).map(urlOf), 'the wav of a row is its own request (EffectManager.js:725-741)');
  const missing = h.diagnoses.filter(([kind]) => kind === 'missing-asset').map(([, path]) => path);
  assert.deepEqual(missing.sort(), unique(G3.flatMap(row => row.loads).filter(path => path.endsWith('.tga'))).sort());
  assert.deepEqual(h.diagnoses.filter(([kind]) => kind === 'missing-str').map(([, id]) => id).sort((a, b) => a - b), [68, 158, 371, 372]);
  assert.equal(h.stats().active, 0);
});

behavior('G3 fallback: a state sound whose fetch fails is dropped and the next one is still asked for', async mount => {
  const h = mount({ preheat: [] }), app = attachOdinApp(h);
  const rejections = [];
  const onRejection = reason => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    h.eye.sound('_stun.wav', 20, h.now()); h.eye.sound('_no_such_state_sound.wav', 20, h.now()); h.eye.sound('_curse.wav', 20, h.now());
    await frames(h);
    assert.deepEqual(app.urls, ['/ro/client/fx/wav/_stun.wav', '/ro/client/fx/wav/_curse.wav'], 'a name with no asset is not fetched');
    assert.deepEqual(rejections, []);
  } finally { process.off('unhandledRejection', onRejection); }
});

// ---------- Odin invariant (ROBROWSER-MAP rule 4): a closed eye loads, keeps and schedules nothing ----------
const newFiles = record.files.filter(file => file.refs.every(ref => ref.startsWith('sound:') || G3.some(row => ref.startsWith(`${row.id}/`)) || /:STR$/.test(ref)
  && G3.some(row => row.loads.includes(ref.slice(0, -4))))).map(file => `/ro/client/fx/${file.path}`);

behavior('G3 closed: an eye that was never opened takes no effect, plays no state sound, fetches no file and schedules no frame', async mount => {
  const { h, loaded, app } = host(mount, { open: false, preheat: 'product' });
  for (const row of G3) assert.equal(h.eye.effect(row.id, 20), 0, `${row.id} is not taken`);
  playStateSounds(h);
  h.eye.sound('_stun.wav', 20, h.now());
  await settled();
  assert.deepEqual([loaded.images, loaded.jsons, app.urls, h.sounds], [[], [], [], []]);
  assert.equal(h.frames.size, 0, 'no rAF');
  assert.equal(h.idleOnce(), 0, 'no idle work');
  assert.deepEqual([h.stats().enabled, h.stats().active, h.stats().assets, h.stats().gl.textures], [false, 0, 0, 0]);
});

behavior('G3 closed: opening preloads none of the new files; they come with their first use only', async mount => {
  const { h, loaded, app } = host(mount, { preheat: 'product' });
  await frames(h, 4); h.drainIdle(); await settled();
  assert.equal(newFiles.length, 843 - 789, 'the files this scope adds: every ref of theirs is a G3 id, a state sound or an STR of a G3 id');
  assert.deepEqual([...loaded.images, ...loaded.jsons, ...app.urls].filter(url => newFiles.includes(url)), [], 'the preheat list holds no G3 file');
  assert.ok(loaded.images.length > 0, 'the product preheat itself ran');
});

behavior('G3 closed: after closing, every new texture is released, waiting sounds are withdrawn and a hundred frames of time do no work', async mount => {
  const { h, loaded, app } = host(mount);
  for (const row of G3) assert.ok(h.eye.effect(row.id, 20) > 0);
  playStateSounds(h);
  await frames(h);
  assert.ok(h.stats().gl.textures > 0 && h.stats().active > 0, 'they were alive');
  const late = []; // a sound asked just before the close, its buffer still to come
  h.options.playEffect = (wav, when, valid) => late.push(valid);
  h.eye.sound('_poison.wav', 20, h.now() + 5000);
  h.eye.close();
  for (let n = 0; n < 200 && h.frames.size; n++) h.step(16); // the closing animation
  await settled();
  assert.equal(h.frames.size, 0, 'rAF stopped');
  assert.deepEqual(late.map(valid => valid()), [false], 'a state sound still waiting is not valid any more');
  assertBalanced(h);
  assert.deepEqual([h.stats().active, h.stats().assets, h.stats().pending, h.stats().gl.textures, h.stats().gl.textureBytes], [0, 0, 0, 0, 0]);
  const before = [loaded.images.length, loaded.jsons.length, app.urls.length, h.gpu.calls.length, h.gpu.draws.length, h.calls.length];
  for (let n = 0; n < 100; n++) { h.step(16); assert.equal(h.frames.size, 0, `frame ${n}: nothing scheduled`); }
  h.drainIdle(); await settled();
  for (const row of G3) assert.equal(h.eye.effect(row.id, 20), 0, 'a closed eye takes none');
  playStateSounds(h);
  await settled();
  assert.deepEqual([loaded.images.length, loaded.jsons.length, app.urls.length, h.gpu.calls.length, h.gpu.draws.length, h.calls.length], before, 'no load, no GL call, no draw, no DOM call');
  assert.equal(h.frames.size, 0);
});

// ---------- mutations: every changed line of the generator dies through a public entry (registerHooks, in memory) ----------
void test('G3 mutations die through the generator\'s public entries', { timeout: 600000 }, () => {
  const lib = 'lib/odin-fx-pack.mjs', gen = 'generate-odin-fx-pack.mjs';
  const mutations = [
    ['delete the sound request line', lib, '  for (const name of sounds) add(`data/wav/${name}`, `sound:${name}`);\n', ''],
    ['sound loop over nothing', lib, 'for (const name of sounds) add(', 'for (const name of []) add('],
    ['sound under the effect folder', lib, 'add(`data/wav/${name}`, `sound:${name}`)', 'add(`data/wav/effect/${name}`, `sound:${name}`)'],
    ['sound ref without its kind', lib, 'add(`data/wav/${name}`, `sound:${name}`)', 'add(`data/wav/${name}`, `${name}`)'],
    ['collectRequests loses its default', lib, 'export function collectRequests(table, sounds = []) {', 'export function collectRequests(table, sounds) {'],
    ['collectRequests default is null', lib, 'export function collectRequests(table, sounds = []) {', 'export function collectRequests(table, sounds = null) {'],
    ['collectRequests ignores its argument', lib, 'export function collectRequests(table, sounds = []) {', 'export function collectRequests(table, _sounds, sounds = []) {'],
    ['buildPack drops the sounds', lib, 'collectRequests(table, sounds);', 'collectRequests(table);'],
    ['buildPack passes an empty list', lib, 'collectRequests(table, sounds);', 'collectRequests(table, []);'],
    ['generator drops the scope sounds', gen, 'await openClient(clientRoot), loadScopeSounds());', 'await openClient(clientRoot));'],
    ['generator passes no list', gen, 'await openClient(clientRoot), loadScopeSounds());', 'await openClient(clientRoot), []);'],
    ['scope sounds read from a wrong key', gen, 'export const loadScopeSounds = () => scope().sounds;', 'export const loadScopeSounds = () => scope().sound;'],
    ['scope sounds emptied', gen, 'export const loadScopeSounds = () => scope().sounds;', 'export const loadScopeSounds = () => [];'],
    ['scope sounds cut short', gen, 'export const loadScopeSounds = () => scope().sounds;', 'export const loadScopeSounds = () => scope().sounds.slice(1);'],
    ['closure ignores the approved ids', gen, 'scope().effectIds);', 'null);'],
    ['closure without the last approved id', gen, 'scope().effectIds);', 'scope().effectIds.slice(0, -1));'],
    ['closure without ring 54', gen, 'scope().effectIds);', "scope().effectIds.filter(id => id !== '54'));"],
  ];
  const results = [];
  for (const [name, file, from, to] of mutations) {
    const url = new URL(`./${file}`, import.meta.url);
    const source = readFileSync(url, 'utf8');
    assert.equal(source.split(from).length, 2, `unique mutation anchor: ${name}`);
    const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url, context, nextLoad) {
      const r = nextLoad(url, context); if (url !== ${JSON.stringify(url.href)}) return r;
      console.error('MUTATION_APPLIED'); return {...r, source: ${JSON.stringify(source.replace(from, () => to))}};
    }});`;
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=768', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
      '--test', '--test-isolation=none', '--test-timeout=60000', '--test-name-pattern=^G3 generator', fileURLToPath(import.meta.url)],
    { env, encoding: 'utf8', timeout: 90000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    const output = result.stdout + result.stderr;
    const verdict = result.error?.code === 'ETIMEDOUT' ? 'TIMEOUT' : !/MUTATION_APPLIED/.test(output) ? 'NOT_APPLIED'
      : /SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND|ERR_TEST_TIMEOUT/.test(output) ? 'TOOL_ERROR'
        : result.status === 1 && /ERR_ASSERTION/.test(result.stdout) ? 'KILLED' : 'SURVIVED';
    console.log(`${verdict} ${file} :: ${name}`);
    results.push([name, verdict]);
  }
  assert.deepEqual(results.filter(([, verdict]) => verdict !== 'KILLED'), []);
  // the unmutated file passes the same selection, so a kill is the mutation's doing
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const control = spawnSync(process.execPath, ['--max-old-space-size=768', '--test', '--test-isolation=none', '--test-timeout=60000', '--test-name-pattern=^G3 generator', fileURLToPath(import.meta.url)],
    { env, encoding: 'utf8', timeout: 90000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(control.status, 0, `control: ${control.stdout}\n${control.stderr}`);
  console.log('CONTROL unmutated ^G3 generator: rc 0');
});
