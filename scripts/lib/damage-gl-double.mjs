// G8L-211 Q3 test doubles for the eye's GL damage numbers. Host only: the product (damage-fx-view.mjs, damage-fx-gl.mjs,
// odin-fx-gl.mjs) runs unchanged. The WebGL2 double is the strict typedGl of the FX fixture; here every upload also freezes
// what the 2D canvas held at that moment, because the product composes every number on one reused canvas (Damage.js:446-469).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { typedGl } from './odin-fx-fixture.mjs';

const record = JSON.parse(readFileSync(new URL('../../docs/project-control/odin-damage-v1-private-assets.json', import.meta.url), 'utf8'));
// Runtime PNG sizes = .spr frame sizes (scripts/lib/damage-legacy-oracle.mjs DIGIT / MSG, measured for G1).
const DIGIT = [[8, 11], [6, 11], [8, 11], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13]];
const MSG = { 'msg-0.png': [49, 16], 'msg-3.png': [70, 60], 'bluemsg-3.png': [70, 60] };
export const fileOf = src => src.split('/').pop();
export const sizeOfFile = file => MSG[file] ?? DIGIT[Number(/^number-(\d)\.png$/.exec(file)?.[1])];
// [spr path, frame] of a runtime file, from the private asset record: the tag Legacy's own canvas draws carry in the oracle.
export function frameTagOf(file) {
  const entry = record.files.find(item => item.path === file);
  if (!entry) throw new Error(`${file} is not a recorded runtime asset`);
  return [entry.sourceGrfPath, entry.frame];
}

// A WebGL2 context that counts and remembers. numbers(): what the last begin()..now drew, one entry per draw call.
export function numberGpu(options) {
  const gpu = typedGl(options), frozen = new Map(), { bindTexture, texImage2D, clear } = gpu.gl;
  let bound = null, frameStart = 0;
  gpu.gl.bindTexture = (...args) => { bound = args[1]; bindTexture(...args); };
  gpu.gl.texImage2D = (...args) => {
    texImage2D(...args);
    const canvas = args[5];
    // file: which runtime PNG a drawImage put there. A foreign fixture's canvas keeps no draw list.
    frozen.set(bound, { width: canvas.width, height: canvas.height, draws: (canvas.draws ?? []).map(({ source, ...draw }) => source ? { file: fileOf(source.src), ...draw } : draw) });
  };
  gpu.gl.clear = (...args) => { frameStart = gpu.draws.length; clear(...args); };
  const count = name => gpu.calls.filter(([call]) => call === name).length;
  // One draw: its quad as centre + size (scene px), colour, and the frozen canvas of its texture.
  const paintOf = draw => {
    const v = draw.vertices, xs = [v[0], v[4], v[8], v[12]], ys = [v[1], v[5], v[9], v[13]];
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys), canvas = frozen.get(draw.texture);
    return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, left, right, top, bottom,
      rgb: draw.color.slice(0, 3), alpha: draw.color[3], canvas, texture: draw.texture, blend: draw.blend,
      uv: [v[2], v[3], v[6], v[7], v[10], v[11], v[14], v[15]], corners: [v[0], v[1], v[4], v[5], v[8], v[9], v[12], v[13]],
      files: canvas.draws.filter(d => d.file).map(d => d.file), text: canvas.draws.find(d => d.text)?.text ?? null };
  };
  return { ...gpu, frozen, count, frame: () => gpu.draws.slice(frameStart).map(paintOf), paints: () => gpu.draws.map(paintOf),
    uploads: () => count('texImage2D'), liveTextures: () => [...gpu.live.values()].filter(kind => kind === 'Texture').length };
}

// The eye's live numbers in the shape the DOM numbers had (dataset + style), read from what the GL double was last told to
// draw and from the view's own eyeStats(). Tests written against the DOM layer keep their assertions; only the medium changed.
// left/top are the quad's centre and scale is quad px per texture px, which is what `left`, `top` and `scale()` were.
export function eyeNumberNodes(view, gpu) {
  const paints = gpu.frame();
  let next = 0;
  return view.eyeStats().numbers.map(number => {
    const backdrop = number.shown && number.backdrop ? paints[next++] : null, paint = number.shown ? paints[next++] : null;
    const type = number.enemy && (number.type === 'damage' || number.type === 'critical') ? 'enemy' : number.type;
    const kind = type === 'combo' && number.final ? 'total' : type === 'damage' ? 'segment' : type;
    const scale = paint ? paint.w / paint.canvas.width : NaN;
    return { paint, backdrop, files: paint?.files ?? [], text: paint?.text ?? null,
      dataset: { damageText: number.text, damageKind: kind, damageType: type, damageEntity: String(number.entity), damageLayer: 'eye', damageScale: String(scale) },
      style: { visibility: paint ? '' : 'hidden', left: paint ? `${paint.x}px` : '', top: paint ? `${paint.y}px` : '',
        opacity: paint ? String(paint.alpha) : '', transform: paint ? `translate(-50%,-50%) scale(${scale})` : '' } };
  });
}

// The number view's document on top of another fixture's document: its canvases and <img>s are this host's (a counting WebGL2
// and 2D double, images that load when the test says so); every other element is the base document's own.
export function numberDocument(base, host = numberHost()) {
  if (!base) return { host, document: host.document, numbers: view => eyeNumberNodes(view, host.gpu) };
  const document = Object.create(base);
  document.createElement = tag => tag === 'canvas' || tag === 'img' ? host.element(tag) : base.createElement(tag);
  return { host, document, numbers: view => eyeNumberNodes(view, host.gpu) };
}

class Element {
  children = []; style = {}; dataset = {}; parentNode = null; clientWidth = 400; clientHeight = 300; attributes = {}; appends = 0;
  constructor(tag) { this.tagName = tag; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentNode = node.parent = this; this.children.push(node); this.appends++; } }
  remove() { const parent = this.parentNode; if (parent) parent.children.splice(parent.children.indexOf(this), 1); this.parentNode = this.parent = null; }
  setAttribute(name, value) { this.attributes[name] = this[name] = value; }
}
class Canvas extends Element {
  draws = []; #w = 1; #h = 1; listeners = new Map(); contexts = 0;
  constructor(host) { super('canvas'); this.host = host; host.canvases.push(this); }
  get width() { return this.#w; } set width(value) { this.#w = value; this.draws = []; this.host.resizes.push([this, 'width', value]); } // resizing a canvas clears it
  get height() { return this.#h; } set height(value) { this.#h = value; this.draws = []; this.host.resizes.push([this, 'height', value]); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type) { this.listeners.delete(type); }
  fire(type, event = {}) { this.listeners.get(type)?.(event); }
  getContext(kind) {
    if (kind === 'webgl2') { this.host.glCanvas = this; return this.host.webgl ? this.host.gpu.gl : null; }
    if (kind !== '2d') return null;
    const canvas = this;
    return this.pen ??= { font: '', drawImage(source, x, y) { canvas.draws.push({ source, x, y }); },
      // A pixel model of clearRect: a draw is gone when the rectangle covers every pixel of it (the whole canvas covers any draw, text included).
      clearRect(x, y, w, h) {
        const whole = x <= 0 && y <= 0 && x + w >= canvas.width && y + h >= canvas.height;
        canvas.draws = canvas.draws.filter(d => !whole && !(d.source && x <= d.x && y <= d.y && d.x + d.source.naturalWidth <= x + w && d.y + d.source.naturalHeight <= y + h));
      },
      // A fixed-pitch meter: .6 of the font size per character, so widths are hand-computable.
      measureText(text) { canvas.host.measures.push([text, this.font]); return { width: canvas.host.measureWidth?.(text) ?? [...text].length * parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]) * .6 }; },
      fillText(text, x, y) { canvas.draws.push({ text, x, y, font: this.font, fillStyle: this.fillStyle, shadowColor: this.shadowColor, shadowOffsetY: this.shadowOffsetY,
        shadowBlur: this.shadowBlur, textAlign: this.textAlign, textBaseline: this.textBaseline }); } };
  }
}

// A document for the view: canvases, <img> doubles that load when the test says so, plain elements for the LOG path.
// autoLoad: every <img> decodes the moment its src is set (the product sets its handlers first), as a warm HTTP cache answers.
export function numberHost({ webgl = true, onDraw, autoLoad = false } = {}) {
  const host = { webgl, gpu: numberGpu({ onDraw }), images: [], canvases: [], resizes: [], measures: [], glCanvas: null, measureWidth: null };
  host.document = { defaultView: { devicePixelRatio: 1 }, createElement(tag) {
    if (tag === 'canvas') return new Canvas(host);
    const node = new Element(tag);
    if (tag !== 'img') return node;
    host.images.push(node);
    if (autoLoad) Object.defineProperty(node, 'src', { get() { return this.url; }, set(url) {
      this.url = url; this.settled = true;
      [this.naturalWidth, this.naturalHeight] = sizeOfFile(fileOf(url));
      this.onload?.();
    } });
    return node;
  } };
  host.element = tag => host.document.createElement(tag);
  // observers: every registration that was made and not stopped yet (a second one on the same element is a second entry).
  host.observers = new Set();
  host.observeResize = (element, callback) => { const entry = { element, callback }; host.observers.add(entry); return () => assert.ok(host.observers.delete(entry), 'a resize watch is stopped exactly once'); };
  host.resize = (element, width, height = element.clientHeight) => { element.clientWidth = width; element.clientHeight = height; for (const entry of [...host.observers]) if (entry.element === element) entry.callback(); };
  // Finish every request that is still open: decode (default; `sizes` overrides a file's own size) or fail the files `failing` names.
  host.pending = () => host.images.filter(image => !image.settled && image.onload);
  host.settle = ({ failing = [], sizes = {} } = {}) => {
    let settled = 0;
    for (const image of host.pending()) {
      const file = fileOf(image.src);
      image.settled = true; settled++;
      if (failing.includes(file)) { image.onerror?.(); continue; }
      [image.naturalWidth, image.naturalHeight] = sizes[file] ?? sizeOfFile(file);
      image.onload();
    }
    return settled;
  };
  host.requested = () => host.images.map(image => fileOf(image.src));
  return host;
}
