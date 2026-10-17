// G8L-211 W-LOOK: shared fixtures for the costume paperdoll tests (DESIGN g211-costume-paperdoll v5 §6.2).
// Every browser file is the real one, run under node:vm; fetch, Image, the DOM and the frame clock are fakes.
// The fake Native frames follow the frozen contract (§3.1/§5.2): lk:[head_top, head_mid, head_bottom, robe], EQUIP field,
// 4 non-negative integers, every full carries it, a receipt never does.
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

export const repo = (path) => new URL(`../../${path}`, import.meta.url);
export const read = (path) => readFileSync(repo(path), 'utf8').replaceAll('\r\n', '\n');
export const exists = (path) => existsSync(repo(path));
export const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
export const app = read('ops/ro-stack/dashboard/app.js');

// A top-level `function name(` / `async function name(` block of app.js (ends at the first line that is just `}`).
export function appFunction(name, optional = false) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  if (!match) {
    if (optional) return '';
    throw new Error(`ANCHOR:app.js function ${name}`);
  }
  return match[0];
}
// A top-level `const name = ...;` statement of app.js (single statement up to the first `;` at column end).
export function appConst(name, optional = false) {
  const match = app.match(new RegExp(`^(?:const|let) ${name} = [^]*?;$`, 'm'));
  if (!match) {
    if (optional) return '';
    throw new Error(`ANCHOR:app.js const ${name}`);
  }
  return match[0];
}
export const appSlice = (start, end) => {
  const from = app.indexOf(start);
  if (from < 0) throw new Error(`ANCHOR:app.js ${start}`);
  const to = app.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`ANCHOR:app.js ${end}`);
  return app.slice(from, to);
};

export function stateDelta(extra = {}) {
  return vm.runInNewContext(`${read('ops/ro-stack/dashboard/state-delta.js')}; StateDelta`,
    { setTimeout, clearTimeout, AbortController, TextDecoder, ...extra });
}

export const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

// ---- fake browser -------------------------------------------------------------------------------------------------
// Element: classList (a Set), dataset, style (background writes counted), children by selector, attributes.
export function createDom() {
  const nodes = new Map();
  const writes = { background: 0, bySelector: new Map(), history: new Map() };
  const element = (selector) => {
    const classes = new Set();
    const style = {};
    let background = '';
    Object.defineProperty(style, 'backgroundImage', {
      enumerable: true,
      get: () => background,
      set: (value) => {
        background = value;
        writes.background += 1;
        writes.bySelector.set(selector, (writes.bySelector.get(selector) ?? 0) + 1);
        if (value) writes.history.set(selector, [...(writes.history.get(selector) ?? []), value].slice(-64));
      },
    });
    const children = new Map();
    const node = {
      selector, style, dataset: {}, textContent: '', attributes: {}, checked: true, src: '',
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, force) => { const on = force === undefined ? !classes.has(name) : Boolean(force); if (on) classes.add(name); else classes.delete(name); return on; },
        contains: (name) => classes.has(name),
      },
      setAttribute(key, value) { this.attributes[key] = String(value); },
      removeAttribute(key) { delete this.attributes[key]; if (key === 'src') this.src = ''; },
      addEventListener() {}, setPointerCapture() {}, focus() {}, append() {}, prepend() {}, remove() {},
      closest: () => null,
      querySelector(child) {
        if (!children.has(child)) children.set(child, element(`${selector} ${child}`));
        return children.get(child);
      },
      querySelectorAll: () => [],
      get parentElement() { return element(`${selector}:parent`); },
    };
    return node;
  };
  const $ = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, element(selector));
    return nodes.get(selector);
  };
  const document = {
    activeElement: null,
    querySelector: $,
    querySelectorAll: () => [],
    createElement: () => element('created'),
    addEventListener() {},
  };
  return { $, document, nodes, writes };
}

// fetch fake: path -> {status, body}; every call recorded. A response resolves one macrotask later.
export function createFetch(routes = {}) {
  const calls = [];
  const fetch = (url, options) => {
    calls.push(String(url));
    const route = routes[String(url)];
    return new Promise((resolve, reject) => setImmediate(() => {
      if (route === undefined) { resolve({ ok: false, status: 404, json: async () => { throw new Error('404'); } }); return; }
      if (route instanceof Error) { reject(route); return; }
      const status = route.status ?? 200;
      resolve({ ok: status >= 200 && status < 300, status, json: async () => plain(route.body ?? route) });
    }));
  };
  return { fetch, calls, routes };
}

// Image fake: loads (or errors for a src in `broken`) one macrotask after src is set; naturalWidth 0 keeps measureRig inert.
export function createImage({ broken = new Set(), hold = null } = {}) {
  const created = [];
  class FakeImage {
    constructor() { created.push(this); this.naturalWidth = 0; this.naturalHeight = 0; this.onload = null; this.onerror = null; }
    set src(value) {
      this._src = value;
      const fire = () => (broken.has(value) ? this.onerror?.(new Error('broken')) : this.onload?.());
      if (hold?.has(value)) hold.get(value).push(fire);
      else setImmediate(fire);
    }
    get src() { return this._src; }
  }
  return { Image: FakeImage, created };
}

// ---- costume fixture (the View json / index contract of dashboard/costume-sprites.js) ----------------------------
export const COSTUME_BASE = '/ro/client/costume/';
const hex = (n) => n.toString(16).padStart(16, '0');
export const sheet = (name, n) => `${COSTUME_BASE}png/${name}.${hex(n)}.png`;
export function costumeAction(name, n, extra = {}) {
  return { src: sheet(name, n), frameCounts: Array(8).fill(1), anchors: Array.from({ length: 8 }, () => [{ offsetX: 0, offsetY: 0 }]), delay: 100, ...extra };
}
// head View: one json per View, layers keyed by sex; robe View: one json per View and <job>-<sex>.
export function headView(view, n) {
  const layer = (sex) => Object.fromEntries(['stand', 'walk', 'sit', 'attack'].map((action, i) =>
    [action, costumeAction(`head-${view}-${sex}-${action}`, n * 10 + i + (sex === 'female' ? 5 : 0))]));
  return { schema: 'ro-costume-paperdoll-view-v1', kind: 'head', view, bytes: 4096, layers: { male: layer('male'), female: layer('female') } };
}
export function robeView(view, key, n, frontDirections = [2, 3, 4, 5, 6]) {
  const layer = Object.fromEntries(['stand', 'walk', 'sit', 'attack'].map((action, i) =>
    [action, costumeAction(`robe-${view}-${key}-${action}`, n * 10 + i, { frontDirections })]));
  return { schema: 'ro-costume-paperdoll-view-v1', kind: 'robe', view, key, bytes: 4096, layers: { [key]: layer } };
}
export function costumeRoutes({ head = {}, robe = {} } = {}) {
  const index = { schema: 'ro-costume-paperdoll-index-v1', assetSetSha256: 'f'.repeat(64), head: {}, robe: {} };
  const routes = {};
  let n = 1;
  for (const view of Object.keys(head)) {
    const file = `head/${view}.${hex(1000 + n++)}.json`;
    index.head[view] = file;
    routes[COSTUME_BASE + file] = head[view] ?? headView(Number(view), n);
  }
  for (const [view, keys] of Object.entries(robe)) {
    index.robe[view] = {};
    for (const key of Object.keys(keys)) {
      const file = `robe/${view}-${key}.${hex(2000 + n++)}.json`;
      index.robe[view][key] = file;
      routes[COSTUME_BASE + file] = keys[key] ?? robeView(Number(view), key, n);
    }
  }
  routes[`${COSTUME_BASE}index.json`] = index;
  return routes;
}
export const isCostumeUrl = (url) => String(url).startsWith(COSTUME_BASE);

// ---- showcase manifest fixture (the shape of /ro/client/showcase/manifest.json used by resolvePaperDoll) ----------
const layerOf = (name) => Object.fromEntries(['stand', 'walk', 'sit', 'attack'].map((action) =>
  [action, { src: `/ro/client/showcase/${name}-${action}.png`, frameCounts: Array(8).fill(1), anchors: Array.from({ length: 8 }, () => [{ offsetX: 0, offsetY: 0 }]), delay: 100 }]));
const splitLayerOf = (name) => Object.fromEntries(Object.entries(layerOf(name)).map(([action, entry]) =>
  [action, { ...entry, backSrc: entry.src.replace('.png', '-back.png'), frontSrc: entry.src.replace('.png', '-front.png') }]));
export function showcaseManifest({ byView = {}, headTop = {}, headMid = {}, headLow = {}, garment = {} } = {}) {
  const both = (name) => ({ male: splitLayerOf(`${name}-male`), female: splitLayerOf(`${name}-female`) });
  return {
    frameWidth: 96, frameHeight: 160, originX: 48, originY: 108,
    body: { 'novice-male': layerOf('body-novice-male'), 'novice-female': layerOf('body-novice-female'), 'swordsman-male': layerOf('body-swordsman-male') },
    hair: { 'male-1': splitLayerOf('hair-male-1'), 'female-1': splitLayerOf('hair-female-1'), 'male-2': splitLayerOf('hair-male-2') },
    equipment: {
      headgearByView: Object.fromEntries(Object.entries(byView).map(([view, slot]) => [view, { slot, ...both(`byview-${view}`) }])),
      headTop: Object.fromEntries(Object.keys(headTop).map((id) => [id, both(`top-${id}`)])),
      headMid: Object.fromEntries(Object.keys(headMid).map((id) => [id, both(`mid-${id}`)])),
      headLow: Object.fromEntries(Object.keys(headLow).map((id) => [id, both(`low-${id}`)])),
      garment: Object.fromEntries(Object.keys(garment).map((id) => [id, both(`garment-${id}`)])),
      weapon: {}, shield: {},
    },
  };
}

// Equipment entries in the /api/state shape (StateDelta.nativeEquipment / app.js itemEquipmentEntry).
export const worn = (itemId, equipMask, extra = {}) => ({ itemId, equipMask, equipTarget: equipMask, amount: 1, refine: 0, ...extra });

// The real browser resolver (ro-asset-resolver.js); catalog {itemId: viewId} is its equipment index (/api/ro-assets).
// Call `await resolver.load()` before resolving when a catalog is given.
export function resolverContext({ catalog = {}, costume = null, window: windowExtra = {}, context: contextExtra = {} } = {}) {
  const window = { CostumeSprites: costume, ...windowExtra };
  const equipment = Object.entries(catalog).map(([itemId, viewId]) => ({ itemId: Number(itemId), viewId, assetStatus: 'ready', canonicalZhHant: `裝備${itemId}` }));
  const fetch = async (url) => (String(url) === '/api/ro-assets'
    ? { ok: true, status: 200, json: async () => ({ version: 'fixture', indexes: { equipment } }) }
    : { ok: false, status: 404, json: async () => ({}) });
  const context = vm.createContext({ console: { debug() {}, log() {} }, fetch, Date, window, ...contextExtra });
  vm.runInContext(read('ops/ro-stack/dashboard/ro-asset-resolver.js'), context);
  return { context, resolver: window.roAssetResolver, window };
}
