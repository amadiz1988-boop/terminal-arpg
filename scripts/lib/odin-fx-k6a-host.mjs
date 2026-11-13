// K6a offline host: the product data, GL, sprite and engine scripts run unchanged against a counting WebGL2 double.
// No timers, no sleeps: a turn boundary (settled) drains the load promises; the clock is a variable.
import '../../ops/ro-stack/dashboard/odin-fx-data.generated.js';
import '../../ops/ro-stack/dashboard/odin-fx-gl.mjs';
import '../../ops/ro-stack/dashboard/odin-fx-sprite.mjs';
import '../../ops/ro-stack/dashboard/odin-fx-engine.mjs';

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
export function countingGl(hooks = {}) {
  const gl = {}, calls = new Map(), live = new Map(), draws = [], programs = new Map(), uniforms = [];
  let serial = 0, program = null, boundTexture = null, sprite = new Float32Array(16), color = new Float32Array(4), batch = null, batchFloats = 0, blend = null;
  let paused = false;
  const kindOf = made => !live.has(made) ? 'dead' : (programs.get(made) ?? '').includes('in vec4 aColor;') ? 'batch' : (programs.get(made) ?? '').includes('uniform vec4 uShape;') ? 'cylinder' : 'sprite';
  CONSTANTS.forEach((name, index) => { gl[name] = 0x1000 + index; });
  const count = name => { if (!paused) calls.set(name, (calls.get(name) ?? 0) + 1); };
  for (const kind of ['Texture', 'Buffer', 'Program', 'Shader', 'VertexArray']) {
    gl[`create${kind}`] = () => { count(`create${kind}`); if (hooks.create?.(kind) === false) return null; const handle = { kind, id: ++serial }; live.set(handle, kind); return handle; };
    gl[`delete${kind}`] = handle => { count(`delete${kind}`); if (handle) live.delete(handle); };
  }
  for (const name of ['bindVertexArray', 'compileShader', 'linkProgram', 'bindBuffer', 'bufferData', 'enableVertexAttribArray',
    'vertexAttribPointer', 'uniform1i', 'texParameteri', 'pixelStorei', 'activeTexture', 'enable', 'disable', 'blendEquation',
    'viewport', 'clearColor', 'clear', 'deleteShader']) gl[name] = () => count(name);
  gl.uniform2f = where => { count('uniform2f'); if (!paused) uniforms.push({ name: where?.name, program: kindOf(program) }); };
  const sources = new Map();
  gl.shaderSource = (shader, source) => { count('shaderSource'); sources.set(shader, source); };
  gl.attachShader = (made, shader) => { count('attachShader'); programs.set(made, (programs.get(made) ?? '') + sources.get(shader)); };
  gl.getShaderParameter = () => true;
  gl.getProgramParameter = () => true;
  gl.getAttribLocation = (made, name) => hooks.attrib?.(name) !== false && (programs.get(made) ?? '').includes(` ${name};`) ? 1 : -1;
  gl.getUniformLocation = (_made, name) => ({ name });
  gl.isContextLost = () => !!hooks.contextLost?.();
  gl.useProgram = made => { count('useProgram'); program = made; };
  gl.bindTexture = (_target, texture) => { count('bindTexture'); boundTexture = texture; };
  gl.texImage2D = (...args) => { count('texImage2D'); if (args.length === 9) live.set(boundTexture, { kind: 'Texture', width: args[3], height: args[4] }); };
  gl.bufferSubData = (_target, _offset, data, _from, floats) => {
    count('bufferSubData');
    if (floats === undefined) sprite.set(data); else { batch = data; batchFloats = floats; }
  };
  gl.uniform4fv = (_where, value) => { count('uniform4fv'); if (value.length === 4) color.set(value); };
  gl.blendFuncSeparate = (...args) => { count('blendFuncSeparate'); blend = args.slice(0, 2); };
  gl.drawArrays = (mode, _first, vertices) => {
    count('drawArrays');
    if (paused) return;
    const source = programs.get(program) ?? '', by = kindOf(program), strip = mode === gl.TRIANGLE_STRIP;
    if (source.includes('in vec4 aColor;')) draws.push({ kind: 'batch', program: by, strip, corners: Array.from(batch.subarray(0, batchFloats)), array: batch, vertices, texture: boundTexture, blend });
    else if (strip) draws.push({ kind: 'quad', program: by, strip, quad: Array.from(sprite), color: Array.from(color), texture: boundTexture, blend });
    else draws.push({ kind: 'cylinder', program: by, strip, vertices });
  };
  const total = names => names.reduce((sum, name) => sum + (calls.get(name) ?? 0), 0);
  return { gl, calls, live, draws, uniforms, total, pause(on) { paused = on; }, lose() { live.clear(); program = null; } };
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
