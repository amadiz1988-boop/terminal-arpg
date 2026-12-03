/* eslint-disable no-undef -- renderLegacyInPage runs in the page, where document is a global */
// G8L-211 Q1 test oracle: roBrowserLegacy 00018f7's REAL ground code, run from the pinned verbatim fixture
// (scripts/fixtures/rbl-ground-00018f7, every blob checked). Loaders/Ground.js, Loaders/World.js and Utils/gl-matrix.js run whole, as modules;
// MapRenderer.js onWorldComplete and Renderer/Map/Ground.js init / initLightmap / initTileColor / initTextures / render are their function text
// taken from the file. Stubs are leaves only: Struct and the codepage table (never reached by a GND or an RSW), shader linking, the texture download.
// The chain a map's ground light takes in Legacy (M71): MapLoader.js:357 ground.compile() -> MAP_GROUND -> MapRenderer.js:509 onGroundComplete
// -> Ground.init (:328-355) ; MAP_WORLD -> onWorldComplete (:475-504) ; every frame MapRenderer.js:333 Ground.render(gl, ..., fog, light).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const ROOT = new URL('../fixtures/rbl-ground-00018f7/', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('SOURCE.json', ROOT), 'utf8'));
export const text = {};
for (const [path, blob] of Object.entries(meta.blobs)) {
  const bytes = readFileSync(new URL(path, ROOT));
  if (createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') !== blob) throw Error(`Legacy fixture drift: ${path}`);
  text[path] = bytes.toString('utf8');
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.startsWith(ROOT.href)) return next(specifier, context);
    const target = new URL(specifier, specifier.startsWith('.') ? context.parentURL : ROOT);
    if (target.href.slice(ROOT.href.length) in meta.blobs) return { url: target.href, shortCircuit: true };
    return { url: 'data:text/javascript,export default class Leaf {}', shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.startsWith(ROOT.href)) return next(url, context);
    return { format: 'module', source: text[url.slice(ROOT.href.length)], shortCircuit: true };
  },
});
// Utils/BinaryReader.js:24-27 publishes SEEK_CUR on self (Loaders/Ground.js:135 reads it as a global).
const hadSelf = 'self' in globalThis;
if (!hadSelf) globalThis.self = globalThis;
const { default: GND } = await import(new URL('Loaders/Ground.js', ROOT).href);
const { default: RSW } = await import(new URL('Loaders/World.js', ROOT).href);
const { mat4 } = await import(new URL('Utils/gl-matrix.js', ROOT).href);
if (!hadSelf) delete globalThis.self;
hook.deregister();

const exact = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const fnText = (source, name) => {
  const start = source.indexOf(`\nfunction ${name}(`);
  if (start < 0) throw Error(`Legacy function not found: ${name}`);
  return source.slice(start + 1, source.indexOf('\n}\n', start) + 2);
};

// MapLoader.js:357: ground.compile(world.water.level, world.water.waveHeight). The water arguments only decide the water mesh.
export function legacyGround(bytes) {
  const gnd = new GND(exact(bytes));
  return { gnd, compiled: gnd.compile(0, 0) };
}
// MapLoader.js:311-357 as the closure needs it: the world's models and water, then the ground compiled with the water Legacy gives it (:354-357).
export function legacyMap(rswBytes, gndBytes) {
  const world = new RSW(exact(rswBytes));
  world.compile();
  const gnd = new GND(exact(gndBytes)), water = gnd.version >= 1.8 ? gnd.water : world.water;
  return { models: world.models, gnd, water, compiled: gnd.compile(water.level, water.waveHeight) };
}
// MapLoader.js:373: world.compile().light.
export const legacyWorldLight = (bytes) => new RSW(exact(bytes)).compile().light;
// The sound objects of the same compile (Loaders/World.js:217-227): { name, file, pos, vol, width, height, range, cycle }.
export const legacyWorldSounds = (bytes) => new RSW(exact(bytes)).compile().sound;
// The effect objects of the same compile (Loaders/World.js:231-238): { name, pos, id, delay, param }; MapRenderer.js:530-541 hands each to Effects.add.
export const legacyWorldEffects = (bytes) => new RSW(exact(bytes)).compile().effect;
// MapRenderer.js:475-504 onWorldComplete, run as written on a bare receiver: env and direction as Ground.render gets them.
export function legacyLight(light) {
  const receiver = {};
  new Function('mat4', `return (${fnText(text['Renderer/MapRenderer.js'], 'onWorldComplete')});`)(mat4)
    .call(receiver, { light: structuredClone(light), water: null, sound: null, effect: null });
  const out = receiver.light;
  return { ambient: [...out.ambient], diffuse: [...out.diffuse], opacity: out.opacity, env: [...out.env], direction: [...out.direction] };
}
// Preferences/Map.js:31,:38: what Ground.render reads when the player has changed nothing.
export function legacyPreferences() {
  const source = text['Preferences/Map.js'], lightmap = /\n\t\tlightmap: (true|false),/.exec(source), smoothlight = /\n\t\tsmoothlight: (\d+),/.exec(source);
  if (!lightmap || !smoothlight) throw Error('Legacy map preferences not found');
  return { lightmap: lightmap[1] === 'true', smoothlight: Number(smoothlight[1]) };
}
// What the page needs to run Legacy's ground renderer: the shaders and the functions, as text.
export function legacyRenderSources() {
  const source = text['Renderer/Map/Ground.js'];
  return { vertex: text['Renderer/Map/Ground.vs'], fragment: text['Renderer/Map/Ground.fs'],
    functions: Object.fromEntries(['render', 'initLightmap', 'initTileColor', 'initTileColor2', 'initTextures', 'onTextureAtlasComplete', 'init']
      .map((name) => [name, fnText(source, name)])) };
}

// Runs IN THE PAGE (page.evaluate). Legacy's init then one render of the compiled mesh, seen straight down: the GND surfaces [x0, x0+columns) x
// [y0, y0+rows) fill the canvas at side pixels each, north up. The floor is flat in the fixtures, so nothing but the camera differs from the game.
// input: { sources, compiled: { mesh, meshVertCount, lightmap, lightmapSize, tileColor, width, height, textures }, light, preferences,
//          view: { x0, y0, columns, rows, side }, texel: [r, g, b] the one colour every ground texture has }.
// Returns the RGBA pixels, top row first.
export function renderLegacyInPage(input) {
  const { sources, compiled, light, preferences, view, texel } = input;
  const canvas = document.createElement('canvas');
  canvas.width = view.columns * view.side; canvas.height = view.rows * view.side;
  // No alpha in the drawing buffer: the blended ground lands on the clear colour, as on Legacy's screen.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
  if (!gl) throw Error('WebGL2 unavailable');
  // Leaf: Utils/WebGL.js createShaderProgram, a linked program with its uniform and attribute locations by name.
  function createShaderProgram(context, vertex, fragment) {
    const program = context.createProgram();
    for (const [type, source] of [[context.VERTEX_SHADER, vertex], [context.FRAGMENT_SHADER, fragment]]) {
      const shader = context.createShader(type);
      context.shaderSource(shader, source); context.compileShader(shader);
      if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) throw Error(context.getShaderInfoLog(shader));
      context.attachShader(program, shader);
    }
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw Error(context.getProgramInfoLog(program));
    program.uniform = {}; program.attribute = {};
    for (let i = 0; i < context.getProgramParameter(program, context.ACTIVE_UNIFORMS); i++) {
      const name = context.getActiveUniform(program, i).name; program.uniform[name] = context.getUniformLocation(program, name);
    }
    for (let i = 0; i < context.getProgramParameter(program, context.ACTIVE_ATTRIBUTES); i++) {
      const name = context.getActiveAttrib(program, i).name; program.attribute[name] = context.getAttribLocation(program, name);
    }
    return program;
  }
  // Leaf: Utils/Texture.js load. Every texture is one flat colour, so the atlas UVs cannot change what is compared.
  const flat = document.createElement('canvas'); flat.width = flat.height = 256;
  const flatContext = flat.getContext('2d'); flatContext.fillStyle = `rgb(${texel.join(',')})`; flatContext.fillRect(0, 0, 256, 256);
  // input.hole [x, y, w, h]: a transparent part of that texture (Q1b, the discard of Ground.fs:37-38).
  if (input.hole) flatContext.clearRect(...input.hole);
  const procCanvas = document.createElement('canvas');
  // The module scope of Renderer/Map/Ground.js:18-64, with its imports.
  const scope = { procCanvas, procCtx: procCanvas.getContext('2d', { willReadFrequently: true }), document,
    _program: null, _buffer: null, _lightmap: null, _tileColor: null, _textureAtlas: null, _shadowMap: null, _vertCount: 0, _width: 0, _height: 0,
    _vertexShader: sources.vertex, _fragmentShader: sources.fragment, Preferences: preferences, Configs: { get: () => false },
    Texture: { load: (name, callback, index) => callback.call(flat, true, index) },
    WebGL: { createShaderProgram, toPowerOfTwo: (num) => Math.pow(2, Math.ceil(Math.log(num) / Math.log(2))), isWebGL2: () => true } };
  for (const [name, source] of Object.entries(sources.functions)) scope[name] = new Function('scope', `with (scope) { return (${source}); }`)(scope);
  scope.init(gl, { ...compiled, mesh: new Float32Array(compiled.mesh), lightmap: new Uint8Array(compiled.lightmap), tileColor: new Uint8Array(compiled.tileColor) });
  // Renderer.js:182-183, the blend state the ground is drawn in.
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  // World x (east) to clip x, world z (north) to clip y; a mesh unit is half a GND surface (Loaders/Ground.js:473-475).
  const sx = 1 / view.columns, sy = 1 / view.rows;
  const projection = new Float32Array([sx, 0, 0, 0, 0, 0, 0, 0, 0, sy, 0, 0, -1 - 2 * view.x0 * sx, -1 - 2 * view.y0 * sy, 0, 1]);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  scope.render(gl, identity, projection, null, { use: false, exist: false, near: 0, far: 1, color: [0, 0, 0] },
    { ...light, direction: new Float32Array(light.direction), ambient: new Float32Array(light.ambient), diffuse: new Float32Array(light.diffuse), env: new Float32Array(light.env) });
  const raw = new Uint8Array(canvas.width * canvas.height * 4), out = new Uint8Array(raw.length), stride = canvas.width * 4;
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  for (let y = 0; y < canvas.height; y++) out.set(raw.subarray((canvas.height - 1 - y) * stride, (canvas.height - y) * stride), y * stride);
  if (gl.getError()) throw Error('Legacy ground render raised a GL error');
  return out;
}

// Q1b: how Legacy loads a ground texture, from the files' own text. MapLoader.js:404-410 asks for data\texture\<GND name>; Core/FileManager.js
// trims the name (:388), takes its extension (:391-395) and makes a blob of the image cases (:406-413); a blob reaches Utils/Texture.js load's
// Image path (:55-75), which runs removeMagenta (:156-176). legacyLoadsAsImage(name): does the name take that path.
export function legacyLoadsAsImage(filename) {
  const source = text['Core/FileManager.js'].replaceAll('\r\n', '\n');
  const load = /\n\t\tfilename = (filename\.replace\([^\n]+\));\n\n\t\tFileManager\.get\(filename, \(buffer, error\) => \{\n\t\t\tconst ext = (filename[^;]+);/.exec(source);
  const trim = load?.[1], ext = load?.[2];
  const images = /\n\t\t\t\t\t\/\/ Regular images files\n((?:\t+case '\w+':\n)+)\t+result = URL\.createObjectURL\(new Blob\(\[buffer\], \{ type: 'image\/' \+ ext \}\)\);/.exec(source);
  if (!trim || !ext || !images) throw Error('Legacy FileManager image cases not found');
  const cases = [...images[1].matchAll(/case '(\w+)':/g)].map((match) => match[1]);
  // oxlint-disable-next-line no-implied-eval -- Legacy's own two lines, run as written
  const extension = new Function('filename', `filename = ${trim}; return ${ext};`)(filename);
  return cases.includes(extension);
}
// Utils/Texture.js load (:30-76) and removeMagenta (:156-176) as written, for the page: a module scope with its procCanvas and a Targa leaf.
export function legacyTextureSource() {
  const source = text['Utils/Texture.js'].replaceAll('\r\n', '\n'), part = (head) => {
    const start = source.indexOf(`\n${head}`);
    if (start < 0) throw Error(`Legacy Texture function not found: ${head}`);
    return source.slice(start + 1, source.indexOf('\n};\n', start) + 3);
  };
  return part('Texture.load = function load(data, oncomplete) {') + part('Texture.removeMagenta = function removeMagenta(canvas) {');
}
// Runs IN THE PAGE: Legacy's Texture.load of an image blob URL; resolves the RGBA pixels of the canvas it hands to its callback.
export function legacyLoadTextureInPage({ source, url }) {
  const Texture = {}, procCanvas = document.createElement('canvas'), procCtx = procCanvas.getContext('2d', { willReadFrequently: true });
  // oxlint-disable-next-line no-implied-eval -- Legacy's own function text, run in its module scope
  new Function('Texture', 'procCanvas', 'procCtx', 'Targa', source)(Texture, procCanvas, procCtx, class Targa { load() { throw Error('not a tga'); } });
  return new Promise((resolve, reject) => Texture.load(url, function loaded(success) {
    if (!success) { reject(Error('Legacy texture load failed')); return; }
    resolve([...this.getContext('2d').getImageData(0, 0, this.width, this.height).data]);
  }));
}
