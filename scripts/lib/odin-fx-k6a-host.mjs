// K6a offline host: the product data, GL, sprite and engine scripts run unchanged against a counting WebGL2 double.
// No timers, no sleeps: a turn boundary (settled) drains the load promises; the clock is a variable.
import '../../ops/ro-stack/dashboard/odin-fx-data.generated.js';
import '../../ops/ro-stack/dashboard/odin-fx-gl.mjs';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-fx-sprite.mjs';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-fx-engine.mjs';

export const realData = globalThis.roOdinFxData;
export const settled = () => new Promise(resolve => setImmediate(resolve));

const CONSTANTS = ['ZERO', 'ONE', 'SRC_COLOR', 'ONE_MINUS_SRC_COLOR', 'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'DST_ALPHA', 'ONE_MINUS_DST_ALPHA',
  'DST_COLOR', 'ONE_MINUS_DST_COLOR', 'SRC_ALPHA_SATURATE', 'CONSTANT_COLOR', 'ONE_MINUS_CONSTANT_ALPHA', 'ONE_MINUS_CONSTANT_COLOR', 'CONSTANT_ALPHA',
  'VERTEX_SHADER', 'FRAGMENT_SHADER', 'COMPILE_STATUS', 'LINK_STATUS', 'ARRAY_BUFFER', 'DYNAMIC_DRAW', 'STATIC_DRAW', 'FLOAT', 'TEXTURE_2D',
  'UNPACK_PREMULTIPLY_ALPHA_WEBGL', 'UNPACK_FLIP_Y_WEBGL', 'TEXTURE_MIN_FILTER', 'TEXTURE_MAG_FILTER', 'LINEAR', 'TEXTURE_WRAP_S', 'TEXTURE_WRAP_T',
  'CLAMP_TO_EDGE', 'REPEAT', 'RGBA', 'UNSIGNED_BYTE', 'COLOR_BUFFER_BIT', 'DEPTH_TEST', 'CULL_FACE', 'BLEND', 'FUNC_ADD', 'TEXTURE0', 'TRIANGLE_STRIP', 'TRIANGLES'];

// Every call is counted by name; create* / delete* keep a live set. A draw snapshots what the GPU would read and which program drew it.
// hooks: create(kind) -> false makes that create* return null; attrib(name) -> false hides an attribute; contextLost() answers isContextLost.
// lose() is a lost context: every handle made before it is dead, and a draw through a dead program says so.
// The state a real WebGL2 context keeps, so the double is no looser than one (PR638 review MAJOR-3):
// - ARRAY_BUFFER is a global binding a vertex array does not keep; vertexAttribPointer stores the buffer bound at that moment in the bound vertex array,
//   and a draw reads its vertices from there. bufferSubData writes the buffer bound now; past its bufferData size it is INVALID_VALUE and writes nothing.
// - A uniform belongs to the program it was looked up on: setting it while another program is current is INVALID_OPERATION; one never set reads 0.
// - Shaders are checked for what GLSL ES 3.00 would refuse in these sources (checkShader / checkLink below); getError reports the oldest error, as GL does.
export function countingGl(hooks = {}) {
  const gl = {}, calls = new Map(), live = new Map(), draws = [], programs = new Map(), uniforms = [], errors = [];
  let serial = 0, program = null, boundTexture = null, blend = null, arrayBuffer = null, vertexArray = null, paused = false;
  const stores = new Map(), arrays = new Map(), values = new Map(), linked = new Map(), sources = new Map(), compiled = new Map();
  const kindOf = made => !live.has(made) ? 'dead' : (programs.get(made) ?? '').includes('in vec4 aColor;') ? 'batch' : (programs.get(made) ?? '').includes('uniform vec4 uShape;') ? 'cylinder' : 'sprite';
  const fail = (code, why) => { if (!paused) errors.push({ code, why }); };
  CONSTANTS.forEach((name, index) => { gl[name] = 0x1000 + index; });
  gl.NO_ERROR = 0; gl.INVALID_VALUE = 0x501; gl.INVALID_OPERATION = 0x502;
  const count = name => { if (!paused) calls.set(name, (calls.get(name) ?? 0) + 1); };
  for (const kind of ['Texture', 'Buffer', 'Program', 'Shader', 'VertexArray']) {
    gl[`create${kind}`] = () => { count(`create${kind}`); if (hooks.create?.(kind) === false) return null; const handle = { kind, id: ++serial }; live.set(handle, kind); return handle; };
    gl[`delete${kind}`] = handle => {
      count(`delete${kind}`);
      if (!handle) return;
      live.delete(handle);
      if (handle === arrayBuffer) arrayBuffer = null;
      if (handle === vertexArray) vertexArray = null;
    };
  }
  for (const name of ['enableVertexAttribArray', 'uniform1i', 'texParameteri', 'pixelStorei', 'activeTexture', 'enable', 'disable', 'blendEquation',
    'viewport', 'clearColor', 'clear', 'deleteShader']) gl[name] = () => count(name);
  gl.bindVertexArray = made => { count('bindVertexArray'); vertexArray = made; };
  gl.bindBuffer = (target, made) => { count('bindBuffer'); if (target === gl.ARRAY_BUFFER) arrayBuffer = made; };
  gl.bufferData = (_target, data) => {
    count('bufferData');
    if (!arrayBuffer) { fail(gl.INVALID_OPERATION, 'bufferData with no ARRAY_BUFFER bound'); return; }
    const sized = typeof data === 'number';
    stores.set(arrayBuffer, { bytes: sized ? data : data.byteLength, floats: sized ? new Float32Array(Math.floor(data / 4)) : Float32Array.from(data), source: null });
  };
  gl.bufferSubData = (_target, offset, data, from = 0, length = undefined) => {
    count('bufferSubData');
    const store = stores.get(arrayBuffer), part = data.subarray(from, length === undefined ? data.length : from + length);
    if (!store) { fail(gl.INVALID_OPERATION, 'bufferSubData with no sized ARRAY_BUFFER bound'); return; }
    if (offset + part.byteLength > store.bytes) { fail(gl.INVALID_VALUE, `bufferSubData of ${part.byteLength} bytes into the ${store.bytes}-byte buffer ${arrayBuffer.id}`); return; }
    store.floats.set(part, offset / 4); store.source = data;
  };
  gl.vertexAttribPointer = (at, size, _type, _normalized, stride, offset) => {
    count('vertexAttribPointer');
    if (!vertexArray || !arrayBuffer) { fail(gl.INVALID_OPERATION, 'vertexAttribPointer with no vertex array or ARRAY_BUFFER bound'); return; }
    if (!arrays.has(vertexArray)) arrays.set(vertexArray, new Map());
    arrays.get(vertexArray).set(at, { buffer: arrayBuffer, size, stride, offset });
  };
  const uniformOn = (where, name, value) => {
    if (!where) return;
    if (where.program !== program) { fail(gl.INVALID_OPERATION, `${name} ${where.name} set while another program is current`); return; }
    if (!values.has(program)) values.set(program, new Map());
    values.get(program).set(where.name, value);
  };
  gl.uniform2f = (where, x, y) => { count('uniform2f'); if (!paused) uniforms.push({ name: where?.name, program: kindOf(program) }); uniformOn(where, 'uniform2f', [x, y]); };
  gl.uniform4fv = (where, value) => { count('uniform4fv'); uniformOn(where, 'uniform4fv', Array.from(value)); };
  gl.shaderSource = (shader, source) => { count('shaderSource'); sources.set(shader, source); };
  gl.compileShader = shader => { count('compileShader'); compiled.set(shader, checkShader(sources.get(shader) ?? '')); };
  gl.attachShader = (made, shader) => { count('attachShader'); programs.set(made, (programs.get(made) ?? '') + sources.get(shader)); };
  gl.linkProgram = made => { count('linkProgram'); linked.set(made, checkLink(programs.get(made) ?? '')); };
  gl.getShaderParameter = shader => compiled.get(shader) === true;
  gl.getProgramParameter = made => linked.get(made) === true;
  gl.getError = () => errors.length ? errors.shift().code : gl.NO_ERROR;
  gl.getAttribLocation = (made, name) => hooks.attrib?.(name) !== false && (programs.get(made) ?? '').includes(` ${name};`) ? ['aPosition', 'aUv', 'aColor'].indexOf(name) : -1;
  gl.getUniformLocation = (made, name) => declared(programs.get(made) ?? '', 'uniform').has(name) ? { program: made, name } : null;
  gl.isContextLost = () => !!hooks.contextLost?.();
  gl.useProgram = made => { count('useProgram'); program = made; };
  gl.bindTexture = (_target, texture) => { count('bindTexture'); boundTexture = texture; };
  gl.texImage2D = (...args) => { count('texImage2D'); if (args.length === 9) live.set(boundTexture, { kind: 'Texture', width: args[3], height: args[4] }); };
  gl.blendFuncSeparate = (...args) => { count('blendFuncSeparate'); blend = args.slice(0, 2); };
  // What the bound vertex array feeds attribute 0 (aPosition) from: that buffer's floats, as the GPU reads them; a uniform never set reads 0.
  const fed = () => { const at = arrays.get(vertexArray)?.get(0); return at ? stores.get(at.buffer) : null; };
  const uniform = (name, fallback) => values.get(program)?.get(name) ?? fallback;
  gl.drawArrays = (mode, _first, vertices) => {
    count('drawArrays');
    if (paused) return;
    const source = programs.get(program) ?? '', by = kindOf(program), strip = mode === gl.TRIANGLE_STRIP, store = fed(), viewport = uniform('uViewport', [0, 0]);
    if (source.includes('in vec4 aColor;')) {
      draws.push({ kind: 'batch', program: by, strip, viewport, corners: Array.from(store?.floats.subarray(0, vertices * 8) ?? []), array: store?.source ?? null, vertices, texture: boundTexture, blend });
    } else if (strip) {
      draws.push({ kind: 'quad', program: by, strip, viewport, quad: Array.from(store?.floats.subarray(0, 16) ?? []), color: uniform('uColor', [0, 0, 0, 0]), texture: boundTexture, blend });
    } else draws.push({ kind: 'cylinder', program: by, strip, viewport, vertices });
  };
  const total = names => names.reduce((sum, name) => sum + (calls.get(name) ?? 0), 0);
  return { gl, calls, live, draws, uniforms, errors, total, pause(on) { paused = on; }, lose() { live.clear(); program = null; arrayBuffer = null; vertexArray = null; } };
}
// GLSL ES 3.00 rules these sources could break: '#version 300 es' first, a default float precision in a fragment shader, balanced braces, and every
// attribute (a*), uniform (u*) and varying (v*) name used in main declared above it. A program links when every fragment 'in' is a vertex 'out' of the
// same type. Real compilation is test-g211-odin-fx-k6a-browser.mjs (Chromium WebGL2).
function declared(source, qualifier) {
  const found = new Map();
  for (const [, type, name] of source.matchAll(new RegExp(`(?:^|\\n)\\s*${qualifier} (\\w+) (\\w+)(?:\\[\\d+\\])?;`, 'g'))) found.set(name, type);
  return found;
}
export function checkShader(source) {
  if (!source.startsWith('#version 300 es\n')) return false;
  if (/\bout vec4 outColor;/.test(source) && !/precision (lowp|mediump|highp) float;/.test(source)) return false;
  const body = source.slice(source.indexOf('void main()'));
  if (body.split('{').length !== body.split('}').length) return false;
  const known = new Set([...declared(source, 'in').keys(), ...declared(source, 'out').keys(), ...declared(source, 'uniform').keys()]);
  return [...body.matchAll(/\b([auv][A-Z]\w*)\b/g)].every(([, name]) => known.has(name));
}
export function checkLink(source) {
  const at = source.indexOf('#version 300 es', 1);
  if (at < 0) return false;
  const outs = declared(source.slice(0, at), 'out');
  return [...declared(source.slice(at), 'in')].every(([name, type]) => outs.get(name) === type);
}

// One engine on the counting double. project: entity -> screen anchor (no held tokens). cell 35: one RO pixel is one screen pixel.
export function mountEngine({ data = realData, random = () => 0.5, assets = new Map(), cell = 35, anchors = new Map([[1, { x: 400, y: 400 }]]),
  preheat = [], sceneWidth = 800, sceneHeight = 800, hooks = {} } = {}) {
  const double = countingGl(hooks), diagnoses = [], sounds = [], idle = [], listeners = new Map();
  let clock = 1000, width = sceneWidth;
  const canvas = { width: 1, height: 1, getContext: () => double.gl, addEventListener: (name, run) => listeners.set(name, run), removeEventListener: name => listeners.delete(name) };
  const fx = globalThis.roOdinFxEngine.create({ data, cell, random, preheat, now: () => clock, makeCanvas: () => canvas,
    project: entity => anchors.get(entity) ?? null, requestIdle: run => idle.push(run),
    diagnose: (code, detail) => diagnoses.push([code, detail]), playEffect: (wav, when) => sounds.push([wav, when]),
    loadImage: url => Promise.resolve({ url, width: 8, height: 8 }),
    loadBinary: url => { const bytes = assets.get(url); return bytes ? Promise.resolve(bytes) : Promise.reject(new Error(`no fixture bytes for ${url}`)); } });
  fx.preload();
  const frame = t => {
    clock = t; double.draws.length = 0;
    fx.update(t, width, sceneHeight); fx.draw(true); fx.draw(false);
    // What a real context would show as a broken frame: a GL error, or a draw whose program was never told the scene size (it would clip to nothing).
    const errors = double.errors.splice(0);
    if (errors.length) throw new Error(`GL error in the frame at t=${t}: ${errors.map(e => e.why).join('; ')}`);
    const off = double.draws.find(d => d.viewport[0] !== width || d.viewport[1] !== sceneHeight);
    if (off) throw new Error(`a ${off.kind} draw at t=${t} has viewport ${off.viewport}, the scene is ${width}x${sceneHeight}`);
    return double.draws.slice();
  };
  // A lost context the way a browser sends it, then its restore (the engine preloads again on restore).
  const lose = () => { double.lose(); listeners.get('webglcontextlost')?.({ preventDefault() {} }); };
  const restore = () => listeners.get('webglcontextrestored')?.({});
  return { fx, double, diagnoses, sounds, idle, frame, lose, restore, resize: w => { width = w; }, now: () => clock, set: t => { clock = t; } };
}

// Quad corners (TL, TR, BL, BR in strip order, or TL, TR, BL of a batch quad) -> centre, signed size and angle in screen px.
export function shape(tl, tr, bl) {
  const wx = tr[0] - tl[0], wy = tr[1] - tl[1], hx = bl[0] - tl[0], hy = bl[1] - tl[1];
  const w = Math.hypot(wx, wy), h = Math.hypot(hx, hy);
  return { cx: (tr[0] + bl[0]) / 2, cy: (tr[1] + bl[1]) / 2, w, h, angle: Math.atan2(wy, wx) * 180 / Math.PI, cross: wx * hy - wy * hx };
}
export function batchLayers(draw) {
  const out = [];
  for (let at = 0; at < draw.corners.length; at += 48) {
    const c = n => [draw.corners[at + n * 8], draw.corners[at + n * 8 + 1]];
    out.push({ ...shape(c(0), c(1), c(2)), color: draw.corners.slice(at + 4, at + 8), uv: [draw.corners[at + 2], draw.corners[at + 3], draw.corners[at + 42], draw.corners[at + 43]] });
  }
  return out;
}
