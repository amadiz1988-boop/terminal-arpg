// G8L-211 web-perf-bisect r8 (中控 12/10; R39 warm: a 336 ms task 0.7 s after the reveal): Legacy's map textures - Models.js:127, Water.js:103,
// through WebGL.texture (Utils/WebGL.js:187) - load after the map's own load, each image decoded, its magenta taken out (Utils/Texture.js:56-75) and
// uploaded as it comes; upstream's onMapComplete does not wait for them (Renderer/MapRenderer.js:630-650; runs/r8: two batches 1.3 s apart, the
// last one 1.6 s after the load). A reveal waits for them as for the rest of its first frames' set-up (odin-rbl-stage settled, Background hold).
import Texture from './vendor/rbl/Utils/Texture.js';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import Configs from './vendor/rbl/Core/Configs.js';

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
function decode(data) {
  let canvas = null;
  Texture.load(data, function (ok) { if (ok) canvas = this; });
  if (!canvas) return null;
  const w = size2(canvas.width), h = size2(canvas.height);
  if (w === canvas.width && h === canvas.height) return canvas;
  const out = Object.assign(document.createElement('canvas'), { width: w, height: h });
  out.getContext('2d').drawImage(canvas, 0, 0, w, h);
  canvas.width = canvas.height = 0; // its pixels go now, not at the next collection
  return out;
}
WebGL.texture = function textureOnce(gl, data, done, ...rest) {
  if (!(data instanceof ArrayBuffer)) return texture.call(this, gl, data, done, ...rest);
  if (gl.isContextLost()) return;
  let canvas = decoded.get(data);
  if (!canvas) { canvas = decode(data); if (!canvas) return; decoded.set(data, canvas); }
  // Utils/WebGL.js:209-224, as it is
  const t = gl.createTexture(), mip = Configs.get('enableMipmap');
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  done(t, ...rest);
};
