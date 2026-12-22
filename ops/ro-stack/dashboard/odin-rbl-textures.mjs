// G8L-211 web-perf-bisect r8 (中控 12/10; R39 warm: a 336 ms task 0.7 s after the reveal): Legacy's map textures - Models.js:127, Water.js:103,
// through WebGL.texture (Utils/WebGL.js:187) - load after the map's own load, each image decoded, its magenta taken out (Utils/Texture.js:56-75) and
// uploaded as it comes; upstream's onMapComplete does not wait for them (Renderer/MapRenderer.js:630-650; runs/r8: two batches 1.3 s apart, the
// last one 1.6 s after the load). A reveal waits for them as for the rest of its first frames' set-up (odin-rbl-stage settled, Background hold).
import Texture from './vendor/rbl/Utils/Texture.js';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import Configs from './vendor/rbl/Core/Configs.js';
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';
import SpriteBatch from './vendor/rbl/Renderer/SpriteBatch.js';
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import { packTexture } from './odin-tex-pack.mjs';

const pending = new Set(); // the image loads under way since the last map load
const load = Texture.load;
Texture.load = function trackedLoad(data, done, ...rest) {
  if (typeof data !== 'string') return load.call(this, data, done, ...rest); // nothing, or a TGA buffer: answered at once
  const one = {};
  pending.add(one);
  return load.call(this, data, function loaded(...args) { pending.delete(one); return done.apply(this, args); }, ...rest);
};
export const texturesLoading = () => pending.size > 0;
// A map load starts (MapRenderer.setMap): an image that never came (Texture.load has no onerror) holds no later map's reveal; its hold's max bounds this one.
export function texturesReset() { pending.clear(); }

// G8L-211 melee-crash (12/17, an iPhone's page closed about 30 s into a katar's hunt): an effect's init asks WebGL.texture for its TGA each time
// it plays (ThreeDEffect.js:484, TwoDEffect.js:464), and that decodes the same cached buffer again into two new canvases (Targa.js:326,
// Utils/WebGL.js:203) - about 30 canvases a second in a melee, which iOS takes back late and against a fixed total. Here one file is decoded
// once, kept while MemoryManager keeps its buffer (WeakMap), and each call uploads its own texture from that (its owner still deletes it).
const decoded = new WeakMap(); // ArrayBuffer -> the power-of-two canvas
const texture = WebGL.texture, size2 = n => 2 ** Math.ceil(Math.log2(n));
function powerOfTwo(canvas) { // Utils/WebGL.js:203-207: the image stretched to power-of-two sides
  const w = size2(canvas.width), h = size2(canvas.height);
  if (w === canvas.width && h === canvas.height) return canvas;
  const out = Object.assign(document.createElement('canvas'), { width: w, height: h });
  out.getContext('2d').drawImage(canvas, 0, 0, w, h);
  canvas.width = canvas.height = 0; // its pixels go now, not at the next collection
  return out;
}
function decode(data) {
  let canvas = null;
  Texture.load(data, function (ok) { if (ok) canvas = this; });
  return canvas && powerOfTwo(canvas);
}
// G8L-211 iphone-hang (12/17, an iPhone 14 Pro's page gone about 10 s after 南門's first frame): an image file (a map's models and water,
// Models.js:127, Water.js:103) is uploaded once from two canvases (Utils/Texture.js:65 its magenta taken out, Utils/WebGL.js:203 the
// power-of-two copy) that nobody keeps; iOS frees a canvas's pixels late and against a fixed total, so they go as soon as the texture has them.
WebGL.texture = function textureOnce(gl, data, done, ...rest) {
  if (typeof data === 'string') return Texture.load(data, function (ok) {
    if (!ok || gl.isContextLost()) return;
    const canvas = powerOfTwo(this);
    try { packTexture(upload(gl, canvas, done, rest), canvas.width, canvas.height, { mips: Boolean(Configs.get('enableMipmap')) }); } catch (e) { console.error('WebGL::texture creation error:', e); } // Utils/WebGL.js:225-227; phone-std B: then the phone packs it (odin-tex-pack.mjs)
    canvas.width = canvas.height = 0;
  });
  if (!(data instanceof ArrayBuffer)) return texture.call(this, gl, data, done, ...rest);
  if (gl.isContextLost()) return;
  let canvas = decoded.get(data);
  if (!canvas) { canvas = decode(data); if (!canvas) return; decoded.set(data, canvas); }
  upload(gl, canvas, done, rest);
};
function upload(gl, canvas, done, rest) {
  // Utils/WebGL.js:209-224, as it is
  const t = gl.createTexture(), mip = Configs.get('enableMipmap');
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  done(t, ...rest); return t;
}

// G8L-211 iphone-hang: a sprite file's frames each get their own texture as it loads (Core/Client.js:315-336), yet with SpriteBatch on an entity's
// frame is drawn from the shared atlas, packed from frame.data (Renderer/SpriteAtlas.js:218, SpriteRenderer.js:139-158): most of those textures
// are never bound (南門 about 50 MB of them in the first minute). Upstream does the same (flux159 Core/Client.js:336-367). Here, once the file
// is in memory (MemoryManager.set, the step after the upload), each frame's texture gives its pixels back and gets them again, the same call
// Client.js:328-338 makes, the first time anyone binds it (a frame the atlas has no room for, a sprite effect): drawn the same, held only if used.
const unsent = new WeakMap(); // texture -> { frame, flip, premultiply }: its pixels not on the GPU, and the unpack state Client.js uploaded them with
const store = (gl, frame, data) => { const f = frame.type ? gl.RGBA : gl.LUMINANCE; gl.texImage2D(gl.TEXTURE_2D, 0, f, data ? frame.width : 0, data ? frame.height : 0, 0, f, gl.UNSIGNED_BYTE, data); };
const UNPACK = gl => [gl.UNPACK_ALIGNMENT, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL];
// One per context (releases below): the context's bindTexture uploads a waiting frame; the returned release(frames) sends a file's frames back.
function lazyFrames(gl) {
  let bind = gl.bindTexture;
  gl[Symbol.for('odin.gl.low')]?.('bindTexture', bind, f => { bind = f; }); // 舞台的轉發殼（odin-rbl-context.mjs）：換新環境時往下改呼叫殼
  gl.bindTexture = function (target, t) {
    bind.call(this, target, t);
    const wait = t && target === this.TEXTURE_2D ? unsent.get(t) : undefined;
    if (!wait) return;
    unsent.delete(t);
    const keep = UNPACK(this).map(k => [k, this.getParameter(k)]);
    for (const [k, v] of [[this.UNPACK_ALIGNMENT, 1], [this.UNPACK_FLIP_Y_WEBGL, wait.flip], [this.UNPACK_PREMULTIPLY_ALPHA_WEBGL, wait.premultiply]]) this.pixelStorei(k, v); // Client.js:325 and the state it ran in
    try { store(this, wait.frame, wait.frame.data); } finally { for (const [k, v] of keep) this.pixelStorei(k, v); }
  };
  return frames => {
    const was = gl.getParameter(gl.TEXTURE_BINDING_2D), flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    for (const frame of frames) if (frame?.texture && frame.data && !unsent.has(frame.texture)) { bind.call(gl, gl.TEXTURE_2D, frame.texture); store(gl, frame, null); unsent.set(frame.texture, { frame, flip, premultiply }); }
    bind.call(gl, gl.TEXTURE_2D, was);
  };
}
const releases = new WeakMap(); // gl -> lazyFrames(gl)
const set = MemoryManager.set;
MemoryManager.set = function (filename, data, error) {
  if (!error && Array.isArray(data?.frames) && /\.spr$/i.test(filename) && SpriteBatch.enabled) {
    const gl = Renderer.getContext(); // the context Client.js:313 uploaded them to
    if (gl && typeof gl.drawArraysInstanced === 'function' && !gl.isContextLost()) {
      if (!releases.has(gl)) releases.set(gl, lazyFrames(gl));
      releases.get(gl)(data.frames);
    }
  }
  return set.call(this, filename, data, error);
};
