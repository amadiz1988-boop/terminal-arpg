// Odin Eye damage numbers in the eye's GL scene, on the life cycle of roBrowserLegacy Renderer/Effects/Damage.js (00018f7):
//   prepare = Damage.init (:114-260): the program and the msg frames it draws, once; here when the eye opens, not at map load.
//   add     = Damage.add (:270-495): the number's texture is composed and uploaded once, when it spawns; it keeps its entity (:346).
//   render  = Damage.render (:522-681): a frame only moves, sizes and fades each number and draws it; no upload, nothing built.
//   expiry  = :553-557 deletes the number's own texture; free = Damage.free (:502-510), the numbers and only their own textures.
//   clear   = this project's own rule on top (ROBROWSER-MAP rule 4): a closed or hidden eye keeps nothing on the GPU.
// Nothing is clamped to the window and there is no number cap, as in Legacy. Sizes: a texture pixel is `scale` scene px, since
// Renderer/SpriteRenderer.js:98 draws size/175*xSize(5) = size/35 cells and the eye's cell is 35 px (damage-fx.mjs PX_PER_CELL).
// The layer is a second instance of the eye's GL module (odin-fx-gl.mjs) on its own canvas, inside the eye's number layer and
// above the effects, which is Legacy's order (Renderer/MapRenderer.js:403-406 draws Damage after EffectManager). Legacy has one
// context; here the FX engine switches its own context off after a frame fault (odin-fx-engine.mjs fail) and numbers must go on.
import { damageFx, damageFxMotion, damageFxScreenOffset } from './damage-fx.mjs';

const ROOT = '/ro/client/damage';
const PADDING = 2; // Renderer/Effects/Damage.js:308: after every digit, the last one too (:438)
const DIGIT_FILES = Object.freeze(Array.from({ length: 10 }, (_, digit) => `number-${digit}.png`));
// The frames Damage.render ever draws: msg.spr #0 (MISS, :426), #3 (critical backdrop, :382), bluemsg.spr #3 (:410). damageFx names them.
const MSG_FILES = Object.freeze(['msg-0.png', 'msg-3.png', 'bluemsg-3.png']);
const DIGITS = /^\d+$/;
const DIGIT_TEXT = 13, HALF_TEXT = 26; // text standing in for a frame: a digit's height, doubled for the types Damage.js:637,646 draw at .5
const FONT = 'Tahoma, Arial, sans-serif';
const ZERO = Object.freeze([0, 0, 0]);
const UV = Object.freeze([0, 0, 1, 0, 0, 1, 1, 1]);
const SRC_ALPHA = 5, ONE_MINUS_SRC_ALPHA = 6; // odin-fx-gl.mjs blend table
// World offset -> scene px is linear (damage-fx.mjs damageFxScreenOffset), so three numbers answer every frame without an array.
const PX_X = damageFxScreenOffset([1, 0, 0])[0], PX_Y = damageFxScreenOffset([0, 1, 0])[1], PX_Z = damageFxScreenOffset([0, 0, 1])[1];
const NO_GL = Object.freeze({ canvas: null, prepare: () => false, warm: () => false, retain: () => null, drop() {}, begin: () => false,
  draw: () => false, wipe() {}, clear() {}, shrink() {}, stats: () => null });
// Utils/WebGL.js toPowerOfTwo, as Damage.js:199-200,443-444 sizes its canvases. Damage.js also multiplies by devicePixelRatio and
// leaves the frames unscaled in the middle: the same pixels on screen under a wider empty border, so that factor is not taken.
const powerOfTwo = size => 2 ** Math.ceil(Math.log2(size));

// Made by damage-fx-view.mjs, which hands over its own options: project(entity, position) is the eye's (odin-eye-damage.js projectDamage),
// glFactory is odin-fx-gl.mjs (without it nothing is drawn), observeResize(element, callback) returns the function that stops it.
export function createDamageFxGl({ document, project, track = null, glFactory, observeResize }) {
  const list = [], images = new Map(), shared = new Map(), motion = { position: [0, 0, 0], scale: 0, opacity: 0, duration: 0, visible: false };
  let prepared = false, usable = false, proc = null, pen = null, stopResize = null, width = 0, height = 0;
  const makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const gl = glFactory?.create({ makeCanvas, onLost: () => forget() }) ?? NO_GL;

  // Damage.js:446-451: one canvas for every texture, resized or wiped; the upload copies it (:469).
  function blank(w, h) {
    proc ??= makeCanvas(1, 1);
    pen ??= proc.getContext('2d', { willReadFrequently: true }); // Damage.js:33
    if (proc.width !== w || proc.height !== h) { proc.width = w; proc.height = h; } else pen.clearRect(0, 0, w, h);
    return pen;
  }
  // One GL texture from what the canvas holds now. A refused upload (a context lost since prepare) retains nothing: the number is
  // then left undrawn, not broken.
  function upload(key, t) {
    gl.warm(key, proc, t);
    return { texture: gl.retain(key), w: proc.width, h: proc.height };
  }
  // Damage.js:192-223: a msg frame in the middle of its own power-of-two canvas, uploaded when it has loaded and kept until clear.
  function msgTexture(file, image) {
    const w = powerOfTwo(image.naturalWidth), h = powerOfTwo(image.naturalHeight);
    blank(w, h).drawImage(image, (w - image.naturalWidth) / 2, (h - image.naturalHeight) / 2, image.naturalWidth, image.naturalHeight);
    shared.set(file, upload(file, 0));
  }
  function frameOf(file) {
    let entry = images.get(file);
    if (entry) return entry;
    const image = document.createElement('img');
    entry = { image, state: 'pending' };
    images.set(file, entry);
    image.onload = () => { entry.state = 'ready'; if (MSG_FILES.includes(file)) msgTexture(file, image); settle(); };
    image.onerror = () => { entry.state = 'failed'; settle(); };
    image.src = `${ROOT}/${file}`;
    return entry;
  }
  const stateOf = file => frameOf(file).state;
  // Damage.init, when the eye opens: cue frames then build no GL state and wait for no file. Asking again asks for nothing new.
  function prepare() {
    prepared = true;
    usable = gl.prepare();
    if (!usable) return; // no WebGL2 (or a lost context): numbers are still counted and timed, nothing is requested or composed
    for (let n = 0; n < DIGIT_FILES.length; n++) frameOf(DIGIT_FILES[n]);
    for (let n = 0; n < MSG_FILES.length; n++) frameOf(MSG_FILES[n]);
  }

  // Damage.js:436-463: digits side by side with PADDING after each, centred (>> 1) in a power-of-two canvas.
  function digitsTexture(key, text, t) {
    let w = 0, h = 0;
    for (const digit of text) { const image = images.get(DIGIT_FILES[digit]).image; w += image.naturalWidth + PADDING; h = Math.max(h, image.naturalHeight); }
    const cw = powerOfTwo(w), ch = powerOfTwo(h), ctx = blank(cw, ch), x0 = (cw - w) >> 1, y0 = (ch - h) >> 1;
    let x = 0;
    for (const digit of text) {
      const image = images.get(DIGIT_FILES[digit]).image;
      ctx.drawImage(image, x0 + x, y0 + ((h - image.naturalHeight) >> 1));
      x += image.naturalWidth + PADDING;
    }
    return upload(key, t);
  }
  // Not in Legacy, which shows nothing without its sprites (Damage.js:301): LUCKY has no frame wired yet and a file can fail to load.
  function textTexture(key, text, size, t) {
    const font = `800 ${size}px ${FONT}`;
    blank(1, 1).font = font;
    const w = powerOfTwo(Math.ceil(pen.measureText(text).width) + 2), h = powerOfTwo(size), ctx = blank(w, h);
    Object.assign(ctx, { font, textAlign: 'center', textBaseline: 'middle', fillStyle: '#fff', shadowColor: '#000', shadowOffsetY: 1, shadowBlur: 1 });
    ctx.fillText(text, w / 2, h / 2);
    return upload(key, t);
  }
  // One draw command of odin-fx-gl.mjs draw(): texture px * k * scale around (anchor + dx, anchor + dy), tinted by rgb.
  // Plain number arrays: they hold doubles unboxed, and a spawn then makes no typed array.
  function command(sprite, rgb, k, dx, dy) {
    return { texture: sprite.texture, quad: [0, 0, 0, 0, 0, 0, 0, 0], uv: UV, color: [rgb[0], rgb[1], rgb[2], 1],
      src: SRC_ALPHA, dst: ONE_MINUS_SRC_ALPHA, w: sprite.w * k, h: sprite.h * k, dx, dy };
  }
  // The files a number is drawn from: its backdrop, then the one msg frame of a MISS (Damage.js:426) or one frame per digit.
  function loading(item) {
    const { effect, look } = item;
    if (look.background && stateOf(look.background.asset) === 'pending') return true;
    if (look.sprite) return stateOf(look.sprite) === 'pending';
    for (let n = 0; item.digits && n < effect.text.length; n++) if (stateOf(DIGIT_FILES[effect.text[n]]) === 'pending') return true;
    return false;
  }
  function decoded(text) {
    for (let n = 0; n < text.length; n++) if (stateOf(DIGIT_FILES[text[n]]) !== 'ready') return false;
    return true;
  }
  // Legacy drops a number that arrives before its sprites (Damage.js:301). A first hit can beat the files of an eye that has just
  // opened, so here the number waits and is built when they have settled: once, in the load callback, never on a frame.
  function build(item) {
    if (!usable || loading(item)) return;
    const { effect, look } = item, behind = look.background;
    // Damage.js:375-387,403-415: the backdrop is an entry of its own, pushed first, at .6 and offset by screen px that never scale.
    const backdrop = behind && shared.get(behind.asset);
    if (backdrop) item.backdrop = command(backdrop, behind.color, behind.scale, behind.offset[0], behind.offset[1]);
    let sprite = look.sprite && shared.get(look.sprite);
    if (!sprite) {
      item.own = {}; // the key of the texture only this number holds (Damage.js:479 isDisposable)
      sprite = item.digits && decoded(effect.text) ? digitsTexture(item.own, effect.text, item.t)
        : textTexture(item.own, effect.text, effect.type === 'miss' || effect.type === 'lucky' ? HALF_TEXT : DIGIT_TEXT, item.t);
    }
    item.number = command(sprite, look.color, 1, 0, 0);
  }
  function settle() { for (let n = 0; n < list.length; n++) if (!list[n].number) build(list[n]); }

  // The layer's size is read when its first number arrives and when it is resized, never on a frame.
  function watch(container) {
    const canvas = gl.canvas, view = document.defaultView;
    if (canvas && canvas.parentNode !== container) {
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
      container.append(canvas);
    }
    const resize = () => {
      width = container.clientWidth; height = container.clientHeight;
      if (!canvas) return;
      const dpr = Math.min(2, Math.max(1, view?.devicePixelRatio || 1)); // the eye's own layers (odin-eye.js prepare)
      canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
    };
    resize();
    stopResize = observeResize(container, resize);
  }
  // A watch is stopped once: the callback, and the layer it holds, go with it.
  function unwatch() { stopResize?.(); stopResize = null; }

  // Damage.js:346,545-615: a number keeps its entity for its whole life, so a target that left the live list does not cut it short.
  // The eye hands out that kept position with each projection; a number never placed stays unplaced.
  // Spawn asks project once, for the position to keep (`held`); a frame asks track, which answers from scratch and builds nothing
  // (Damage.js render only rewrites the position it keeps). A host without track is asked through project every time.
  function anchorOf(item) {
    const anchor = project(item.effect.entity, ZERO);
    if (anchor?.held) item.held = anchor.held;
    return anchor;
  }
  // The kept position follows the entity in place (track writes the eye's own hold), so a number whose entity left stays at its last seen spot.
  const follow = track ?? ((target) => project(target, ZERO));
  function frameAnchorOf(item) {
    const anchor = follow(item.effect.entity, item.held);
    if (anchor) {
      if (anchor.held) item.held = anchor.held; // the eye builds one only for a number with none (spawn could not place it): once. A host without track hands a fresh one each time: the latest place
      return anchor;
    }
    return item.held ? follow(item.held) : null;
  }
  const isTitle = effect => effect.type === 'combo' || effect.type === 'blueCombo';
  function discard(item) { gl.drop(item.own); } // Damage.js:554-556; a number drawn from a shared msg frame holds no key and drops nothing
  function removeAt(index) {
    discard(list[index]);
    list.splice(index, 1);
    if (!list.length) unwatch();
  }
  // Damage.add. `container` is the eye's number layer; t is the cue's own time (Damage.js:345 startTick).
  function add(effect, t, container) {
    prepare(); // a host that did not announce the open eye: the first number makes what the eye's opening would have
    // Damage.js:566-571 replaces the previous title on the same entity, not an unrelated target's title.
    if (isTitle(effect)) for (let n = list.length - 1; n >= 0; n--) if (list[n].effect.entity === effect.entity && isTitle(list[n].effect)) removeAt(n);
    if (!list.length) watch(container);
    const look = damageFx(effect, 0);
    const item = { effect, t, look, digits: DIGITS.test(effect.text), held: null, own: null, backdrop: null, number: null, x: NaN, y: NaN, shown: false };
    build(item);
    anchorOf(item); // records the entity's place now, before any frame
    list.push(item);
  }
  function place(cmd, x, y, scale, alpha) {
    const hw = cmd.w * scale / 2, hh = cmd.h * scale / 2, cx = x + cmd.dx, cy = y + cmd.dy, quad = cmd.quad;
    quad[0] = quad[4] = cx - hw; quad[2] = quad[6] = cx + hw;
    quad[1] = quad[3] = cy - hh; quad[5] = quad[7] = cy + hh;
    cmd.color[3] = alpha;
    return gl.draw(cmd);
  }
  // Damage.render: one loop over the list, in spawn order (a backdrop under its own number).
  function render(t) {
    if (!list.length) { gl.wipe(); return; }
    const count = list.length;
    let kept = 0;
    gl.begin(width, height);
    for (let n = 0; n < count; n++) {
      const item = list[n], { position, scale, opacity, visible } = damageFxMotion(item.effect, t - item.t, motion);
      item.shown = false;
      if (!visible && t >= item.t) { discard(item); continue; } // Damage.js:553-560; one that has not started yet stays (:548)
      list[kept++] = item;
      const anchor = visible && item.number ? frameAnchorOf(item) : null;
      if (!anchor) continue;
      item.x = anchor.x + position[0] * PX_X; item.y = anchor.y + position[1] * PX_Y + position[2] * PX_Z;
      if (item.backdrop) place(item.backdrop, item.x, item.y, scale, opacity);
      item.shown = place(item.number, item.x, item.y, scale, opacity);
    }
    list.length = kept;
    if (!kept) unwatch();
  }
  // Damage.free (:502-510): every number goes, with the texture only it held. What prepare made stays for the next number.
  function free() {
    for (let n = 0; n < list.length; n++) discard(list[n]);
    list.length = 0;
    unwatch();
  }
  // What a lost context leaves nothing of (RBL Renderer/Renderer.js:190-197: every handle died with it), without a delete.
  function forget() {
    list.length = 0; shared.clear();
    for (const entry of images.values()) entry.image.onload = entry.image.onerror = null;
    images.clear();
    prepared = usable = false;
    unwatch();
  }
  // The eye closed or hid: nothing this layer made is left on the GPU, and no file is kept either.
  function clear() {
    if (!prepared) return; // nothing was made since the last clear: a closed eye's frames (the LOG's) do no work here
    free();
    for (const file of shared.keys()) gl.drop(file);
    forget();
    gl.clear(); gl.shrink();
  }
  // What the last frame drew, for diagnostics and tests (the FX engine's stats() is the precedent): scene px, not clamped.
  function stats() {
    return { prepared, numbers: list.map(item => ({ text: item.effect.text, type: item.effect.type, enemy: item.effect.enemy === true, final: item.effect.final === true,
      entity: item.effect.entity, t: item.t, built: !!item.number, shown: item.shown, x: item.x, y: item.y, backdrop: !!item.backdrop })), gl: gl.stats() };
  }
  return { prepare, add, render, free, clear, size: () => list.length, stats };
}
