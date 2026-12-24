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

const pending = new Set(); // the image loads under way since the last map load
const load = Texture.load;
// 特效圖由背景檔解好、放大好送來（odin-rbl-worker-loads.mjs effectPicture），和一格 RGBA 精靈圖同一種樣子：{ type: 1, width, height, data }。
const solved = data => data?.type === 1;
Texture.load = function trackedLoad(data, done, ...rest) {
  if (solved(data)) { // 自己拿畫布再加工的幾類（Effects/SpiritSphere.js:77、LockOnTarget.js:120、Tiles.js:13）
    const canvas = Object.assign(document.createElement('canvas'), { width: data.width, height: data.height });
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.data.buffer), data.width, data.height), 0, 0);
    return done.call(canvas, true, ...rest);
  }
  if (typeof data !== 'string') return load.call(this, data, done, ...rest); // nothing, or a TGA buffer: answered at once
  const one = {};
  pending.add(one);
  return load.call(this, data, function loaded(...args) { pending.delete(one); return done.apply(this, args); }, ...rest);
};
export const texturesLoading = () => pending.size > 0;
// A map load starts (MapRenderer.setMap): an image that never came (Texture.load has no onerror) holds no later map's reveal; its hold's max bounds this one.
export function texturesReset() { pending.clear(); shared = new WeakMap(); }

// G8L-211 melee-crash (12/17, an iPhone's page closed about 30 s into a katar's hunt): an effect's init asks WebGL.texture for its TGA each time
// it plays (ThreeDEffect.js:484, TwoDEffect.js:464), and that decodes the same cached buffer again into two new canvases (Targa.js:326,
// Utils/WebGL.js:203) - about 30 canvases a second in a melee, which iOS takes back late and against a fixed total. Here one file is decoded
// once, kept while MemoryManager keeps its buffer (WeakMap), and each call uploads its own texture from that (its owner still deletes it).
const decoded = new WeakMap(); // ArrayBuffer -> the power-of-two canvas
// phone-std A3（12/23）：同一個特效檔好幾個實例同時在演（一招打一群怪、連續放箭術），原廠每個實例各上傳一份一樣的貼圖：草原沉浸輪流放 6 種技能，同時 160 張 128×128＝10.5 MB，
// 手機每張還要把畫布搬一次。現在同一個檔、同一種鋪法只有一張，數著幾個在用，最後一個放掉才刪。內容與參數本來就一樣，畫出來不變。
// 只給載入與釋放都經過我們的那幾類（odin-rbl-effect-free.mjs freeOwnTextures：init 包 shareTextures、free 用 releaseTexture）；其他自己刪貼圖的照舊各一張。
// 換圖（texturesReset；換新 WebGL 環境也走換圖）從頭來：還在用的照數、之後的另建，不會拿到舊環境的。
let shared = new WeakMap(), sharing = null; // shared：檔案內容 → { 鋪法: { texture, users, of, kind } }；sharing：現在這個載入回呼要不要共用（哪一種鋪法）
const entryOf = new WeakMap(); // 共用的貼圖 → 它那一筆
export function shareTextures(kind, work) { const was = sharing; sharing = kind; try { return work(); } finally { sharing = was; } }
export function releaseTexture(gl, t) {
  const e = entryOf.get(t);
  if (e && --e.users > 0) return;
  if (e) { entryOf.delete(t); if (e.of[e.kind] === e) delete e.of[e.kind]; }
  gl.deleteTexture(t);
}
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
// FPS-9：這張圖有沒有洞（去背、半透明）——完全沒洞的房子先畫，被它擋住的地面與天空就不用算（odin-map-chunks.mjs rank）。原廠去背（Utils/Texture.js:156-178）本來就逐點看過，
// 同一個判斷在這裡做、順便記下來（g8lWhole）；沒有洞的那張一個點都沒變，不用寫回去，比原廠少搬兩趟。
Texture.removeMagenta = function removeMagenta(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true }), image = ctx.getImageData(0, 0, canvas.width, canvas.height), d = image.data; let cut = false, whole = true;
  for (let i = 0; i < d.length; i += 4) { if (d[i] > 230 && d[i + 1] < 20 && d[i + 2] > 230) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; cut = true; } if (d[i + 3] !== 255) whole = false; }
  if (cut) ctx.putImageData(image, 0, 0);
  canvas.g8lWhole = whole;
};
WebGL.texture = function textureOnce(gl, data, done, ...rest) {
  if (typeof data === 'string') return Texture.load(data, function (ok) {
    if (!ok || gl.isContextLost()) return;
    const canvas = powerOfTwo(this), solid = canvas === this && this.g8lWhole === true; // 縮放過的邊緣不敢保證，當成有洞
    try { upload(gl, canvas, (t, ...r) => { t.g8lSolid = solid; done(t, ...r); }, rest); } catch (e) { console.error('WebGL::texture creation error:', e); } // Utils/WebGL.js:225-227
    canvas.width = canvas.height = 0;
  });
  if (!(data instanceof ArrayBuffer) && !solved(data)) return texture.call(this, gl, data, done, ...rest);
  if (gl.isContextLost()) return;
  let from = solved(data) ? data : decoded.get(data);
  if (!from) { from = decode(data); if (!from) return; decoded.set(data, from); }
  if (sharing === null) { upload(gl, from, done, rest); return; }
  const kind = sharing; let of = shared.get(data); if (!of) shared.set(data, of = {});
  if (of[kind]) { of[kind].users++; done(of[kind].texture, ...rest); return; }
  const was = gl.getParameter(gl.TEXTURE_BINDING_2D);
  upload(gl, from, t => { entryOf.set(t, of[kind] = { texture: t, users: 1, of, kind }); done(t, ...rest); }, []);
  gl.bindTexture(gl.TEXTURE_2D, was); // 原廠同一群裡「和上一張同一個」就不再綁（SpriteRenderer.js:107）；共用之後這真的會發生，中間別的特效上傳完要綁回去
};
// .str 特效的圖（Core/Client.js:291-309，打包時改叫這個）：同一個檔裡同一張圖，原廠每一層每一格各上傳一份（素材 3,625 個 .str：中位 0.88 MB，不重複的只有 0.50），這裡共用一張，最後一個放掉才刪（odin-tw-chatter.mjs dropTextures 走 releaseTexture）。
WebGL.g8lShared = (gl, data, done) => shareTextures('str', () => WebGL.texture(gl, data, done));
function upload(gl, from, done, rest) { // from：畫布，或解好的特效圖
  // Utils/WebGL.js:209-224, as it is
  const t = gl.createTexture(), mip = Configs.get('enableMipmap');
  gl.bindTexture(gl.TEXTURE_2D, t);
  if (!solved(from)) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  // 解好的特效圖第一次綁到才上傳（下面 lazyFrames 同一個做法）：一個特效幾十張圖不擠在同一格，畫到哪一張才傳哪一張。照素材逐格算，一格最多新傳幾張：中位 2、九成 5、最多 13；一直沒畫到的不佔顯示卡。
  // iPhone 上不會打斷正在畫的場景：這張還沒被用過（ANGLE TextureMtl.mm:256 GetBlitCommandEncoderForResources）。
  if (solved(from)) { waiting(gl)([{ ...from, texture: t }]); if (mip) gl.bindTexture(gl.TEXTURE_2D, t); }
  if (mip) gl.generateMipmap(gl.TEXTURE_2D); else t.g8lSize = [from.width, from.height]; // FPS-8：一樣大的模型貼圖疊成一疊要看長寬（odin-map-stacks.mjs）；有縮小版的先不疊
  done(t, ...rest);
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
const releases = new WeakMap(), waiting = gl => { if (!releases.has(gl)) releases.set(gl, lazyFrames(gl)); return releases.get(gl); }; // gl -> lazyFrames(gl)
const set = MemoryManager.set;
MemoryManager.set = function (filename, data, error) {
  if (!error && Array.isArray(data?.frames) && /\.spr$/i.test(filename) && SpriteBatch.enabled) {
    const gl = Renderer.getContext(); // the context Client.js:313 uploaded them to
    if (gl && typeof gl.drawArraysInstanced === 'function' && !gl.isContextLost()) {
      waiting(gl)(data.frames);
    }
  }
  return set.call(this, filename, data, error);
};
