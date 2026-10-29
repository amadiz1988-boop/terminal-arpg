// Runs the pinned roBrowserLegacy StrEffect (third_party/robrowserlegacy, 43c73a22) in Node, unmodified, and records every
// draw it issues. Its browser-only imports are served from memory by module hooks: WebGL.createShaderProgram returns the
// stub program, Client.loadFile returns the STR parsed by the pinned Loaders/Str.js. Nothing is written to disk.
// stdin: {cases:[{str: base64 STR bytes, startTick, xOffset, yOffset, xSize, ySize, ticks:[...]}]}
// stdout: [[{tick, startTick, draws:[{material:{layer,tex}, cornerX, cornerY, offset, verticalBase, position, angle, color, blend}]}]]
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const vendor = new URL('../../../third_party/robrowserlegacy/src/', import.meta.url);
const STUBS = {
  'Utils/WebGL.js': 'export default { createShaderProgram: gl => gl.oracleProgram };',
  'Core/Client.js': 'export default { loadFile: (...args) => globalThis.hatfxOracle.loadFile(...args) };',
  'Utils/CodepageManager.js': 'export default {};',
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `hatfx-oracle:${specifier}`, shortCircuit: true };
    if (specifier.endsWith('?raw')) return { url: `${new URL(specifier.slice(0, -4), context.parentURL).href}?raw`, shortCircuit: true };
    if (/^(Utils|Loaders|Renderer)\//.test(specifier)) return { url: new URL(specifier, vendor).href, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('hatfx-oracle:')) return { format: 'module', source: STUBS[url.slice('hatfx-oracle:'.length)], shortCircuit: true };
    if (url.endsWith('?raw')) return { format: 'module', source: `export default ${JSON.stringify(readFileSync(new URL(url.slice(0, -4)), 'utf8'))};`, shortCircuit: true };
    if (url.startsWith(vendor.href)) return { format: 'module', source: readFileSync(new URL(url), 'utf8'), shortCircuit: true };
    return next(url, context);
  },
});

// WebGL2 enum values the module reads from gl (StrEffect.js:556-568 and the draw path).
const CONSTANTS = { ZERO: 0x0000, ONE: 0x0001, SRC_COLOR: 0x0300, ONE_MINUS_SRC_COLOR: 0x0301, SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303,
  DST_ALPHA: 0x0304, ONE_MINUS_DST_ALPHA: 0x0305, DST_COLOR: 0x0306, ONE_MINUS_DST_COLOR: 0x0307, SRC_ALPHA_SATURATE: 0x0308,
  CONSTANT_COLOR: 0x8001, ONE_MINUS_CONSTANT_ALPHA: 0x8004, TEXTURE_2D: 0x0de1, ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, FLOAT: 0x1406,
  TRIANGLE_STRIP: 0x0005, DEPTH_TEST: 0x0b71, TEXTURE0: 0x84c0 };
const UNIFORMS = ['uModelViewMat', 'uProjectionMat', 'uSpriteAngle', 'uCornerX', 'uCornerY', 'uSpritePosition', 'uSpriteOffset', 'uVerticalBase',
  'uSpriteColor', 'uDiffuse', 'uFogUse', 'uFogNear', 'uFogFar', 'uFogColor'];

function stubGl(onDraw) {
  const state = {};
  const set = (location, value) => { state[location] = typeof value === 'number' ? value : Array.from(value); };
  const recorder = {
    ...CONSTANTS,
    oracleProgram: { uniform: Object.fromEntries(UNIFORMS.map(n => [n, n])), attribute: { aPosition: 0 } },
    uniform1f: set, uniform1i: set, uniform2fv: set, uniform3fv: set, uniform4fv: set,
    uniformMatrix4fv: (location, transpose, value) => set(location, value),
    blendFunc: (src, dst) => { state.blend = [src, dst]; },
    bindTexture: (target, texture) => { state.material = texture; },
    drawArrays: () => onDraw({ material: state.material, cornerX: state.uCornerX, cornerY: state.uCornerY, offset: state.uSpriteOffset,
      verticalBase: state.uVerticalBase, position: state.uSpritePosition, angle: state.uSpriteAngle, color: state.uSpriteColor, blend: state.blend }),
  };
  return new Proxy(recorder, { get: (target, name) => (name in target ? target[name] : () => undefined) });
}

globalThis.self = globalThis;
const { default: STR } = await import(new URL('Loaders/Str.js', vendor).href);
const { default: StrEffect } = await import(new URL('Renderer/Effects/StrEffect.js', vendor).href);

let input = '';
for await (const chunk of process.stdin) input += chunk;
const results = [];
for (const c of JSON.parse(input).cases) {
  const bytes = Buffer.from(c.str, 'base64');
  const str = new STR(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  // Client.js:290-305 gives every layer a materials array of texcnt entries; here each is its {layer, tex} identity.
  str.layers.forEach((layer, i) => { layer.materials = Array.from({ length: layer.texcnt }, (_, tex) => ({ layer: i, tex })); });
  globalThis.hatfxOracle = { loadFile: () => str };
  let draws = [];
  const gl = stubGl(draw => draws.push(draw));
  StrEffect.init(gl);
  // EntityAttachments.js:98-104: a hat effect STR is an owner-attached, persistent StrEffect.
  const position = [0, 0, 0];
  const effect = new StrEffect('fixture.str', position, c.startTick, '');
  effect.ownerEntity = { position, direction: 0, xSize: c.xSize, ySize: c.ySize };
  effect.persistent = true;
  effect.xOffset = c.xOffset;
  effect.yOffset = c.yOffset;
  const frames = [];
  for (const tick of c.ticks) {
    draws = [];
    StrEffect.beforeRender(gl, new Float32Array(16), new Float32Array(16), { near: 0, far: 0, color: [0, 0, 0] }, tick, true);
    effect.render(gl, tick);
    StrEffect.afterRender(gl);
    frames.push({ tick, startTick: effect.startTick, draws });
  }
  results.push(frames);
}
process.stdout.write(JSON.stringify(results));
