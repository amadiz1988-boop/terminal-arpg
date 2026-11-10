// Allocation counting doubles for the Odin Eye frame (G8L-211 B0). Simulation only: no heap probe, no browser, no timers.
// Inside guard() every wrapped builtin or host call adds 1 to a named counter; outside guard() nothing is recorded.
// LIMIT: these counters only see allocations that pass through a builtin or a host call. Object/array literals, closures,
// template strings and boxed doubles do not; odin-eye-alloc-lint.mjs lists those. Neither can prove V8 boxing (PLAN R4).

// Contract constants (not measurements): every counter belongs to one category and costs BYTES[category] per call.
export const BYTES = Object.freeze({ array: 64, object: 48, closure: 48, string: 48, typed: 96, iterator: 48, gradient: 48, promise: 96, collection: 200, rect: 64, boxed: 16, dom: 48, state: 0 });
const CATEGORY = {};
const ARRAY_METHODS = ['map', 'filter', 'slice', 'splice', 'concat', 'flat', 'flatMap', 'reverse'];
const TYPED = ['Float32Array', 'Float64Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array'];
const HOST_CONTEXT = { createLinearGradient: 'gradient', createRadialGradient: 'gradient', createPattern: 'gradient', createImageData: 'typed', getImageData: 'typed', toDataURL: 'string', measureText: 'object' };
const category = (name, kind) => { CATEGORY[name] = kind; };
export const categoryOf = name => CATEGORY[name];

export function createAllocMeter() {
  const counts = Object.create(null), undo = [];
  let depth = 0, installed = false;
  const add = (name, n = 1) => { if (depth > 0) counts[name] = (counts[name] ?? 0) + n; };
  const redefine = (target, key, value) => {
    const old = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { ...old, value });
    undo.push(() => Object.defineProperty(target, key, old));
  };
  const wrap = (target, key, name, kind, only = () => true) => {
    const raw = target[key];
    category(name, kind);
    redefine(target, key, function (...args) { if (only.call(this, args)) add(name); return Reflect.apply(raw, this, args); });
  };
  const wrapConstruct = (key, name, kind) => {
    const raw = globalThis[key];
    category(name, kind);
    redefine(globalThis, key, new Proxy(raw, { construct(target, args, newTarget) { add(name); return Reflect.construct(target, args, newTarget); } }));
  };

  function install() {
    if (installed) throw new Error('allocation meter already installed');
    installed = true;
    const A = Array.prototype;
    for (const name of ARRAY_METHODS) wrap(A, name, 'Array.' + name, 'array');
    wrap(A, 'join', 'Array.join', 'string');
    wrap(Array, 'from', 'Array.from', 'array');
    wrap(A, Symbol.iterator, 'Array.iterator', 'iterator'); // for-of, destructuring and spread all pass here
    for (const label of ['Map', 'Set']) {
      const proto = label === 'Map' ? Map.prototype : Set.prototype;
      for (const key of [Symbol.iterator, 'values', 'entries', 'keys']) wrap(proto, key, label + '.iterator', 'iterator');
      wrap(proto, 'delete', label + '.delete', 'collection');
      wrap(proto, 'clear', label + '.clear', 'collection');
    }
    wrap(Map.prototype, 'set', 'Map.set', 'collection', function (args) { return !this.has(args[0]); });
    wrap(Set.prototype, 'add', 'Set.add', 'collection', function (args) { return !this.has(args[0]); });
    wrap(WeakSet.prototype, 'add', 'WeakSet.add', 'collection');
    for (const key of ['Map', 'Set', 'WeakSet']) wrapConstruct(key, 'new ' + key, 'collection');
    for (const key of TYPED) wrapConstruct(key, 'new ' + key, 'typed');
    wrapConstruct('Promise', 'new Promise', 'promise');
    wrap(Promise.prototype, 'then', 'Promise.then', 'promise');
    wrap(Function.prototype, 'bind', 'Function.bind', 'closure');
    for (const key of ['assign', 'fromEntries']) wrap(Object, key, 'Object.' + key, 'object');
    for (const key of ['entries', 'values', 'keys']) wrap(Object, key, 'Object.' + key, 'array');
    wrap(JSON, 'stringify', 'JSON.stringify', 'string');
    for (const key of ['replaceAll', 'slice', 'padStart']) wrap(String.prototype, key, 'String.' + key, 'string');
    wrap(String.prototype, 'split', 'String.split', 'array');
    wrap(Number.prototype, 'toFixed', 'Number.toFixed', 'string');
    const RawString = globalThis.String;
    category('String()', 'string');
    redefine(globalThis, 'String', new Proxy(RawString, { apply(target, self, args) { add('String()'); return Reflect.apply(target, self, args); } }));
  }

  // Host side: the fixture's document and 2D context are doubles, so counting there costs the product nothing.
  // elementProto is the fixture Element prototype; it must be patched before the product creates its canvases.
  function watchHost({ document, elementProto }) {
    if (elementProto) {
      const rawContext = elementProto.getContext;
      redefine(elementProto, 'getContext', function (...args) {
        const context = Reflect.apply(rawContext, this, args);
        return new Proxy(context, { get(target, key) {
          const value = target[key];
          if (typeof key !== 'string' || !(key in HOST_CONTEXT) || typeof value !== 'function') return value;
          category('ctx.' + key, HOST_CONTEXT[key]);
          return (...rest) => { add('ctx.' + key); return Reflect.apply(value, target, rest); };
        } });
      });
      wrap(elementProto, 'getBoundingClientRect', 'dom.getBoundingClientRect', 'rect');
      wrap(elementProto, 'toDataURL', 'dom.toDataURL', 'string');
    }
    if (document) {
      for (const key of ['createElement', 'createElementNS', 'createRange', 'createTreeWalker']) if (key in document) wrap(document, key, 'dom.' + key, 'dom');
      const create = document.createElement;
      redefine(document, 'createElement', function (...args) { const node = Reflect.apply(create, this, args); watchElement(node); return node; });
    }
  }
  // Layout getters and style/dataset writes on one element (cheap fixture elements only).
  function watchElement(node) {
    for (const key of ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight']) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
      const value = node[key];
      category('dom.' + key, 'rect');
      const old = Object.getOwnPropertyDescriptor(node, key);
      Object.defineProperty(node, key, { configurable: true, get() { add('dom.' + key); return value; } });
      undo.push(() => Object.defineProperty(node, key, old));
    }
    for (const key of ['style', 'dataset']) {
      const target = node[key];
      if (!target || typeof target !== 'object') continue;
      category(key + '.write', 'string');
      category('style.setProperty', 'string');
      undo.push(() => { node[key] = target; });
      Object.defineProperty(node, key, { configurable: true, writable: true, value: new Proxy(target, {
        set(object, name, value) { add(key + '.write'); object[name] = value; return true; },
        get(object, name) {
          const value = object[name];
          return key === 'style' && name === 'setProperty' && typeof value === 'function' ? (...rest) => { add('style.setProperty'); return Reflect.apply(value, object, rest); } : value;
        },
      }) });
    }
  }
  function watchCall(object, key, name, kind = 'object') { wrap(object, key, name, kind); }

  function restore() {
    const pending = undo.splice(0).reverse();
    for (const run of pending) run();
    installed = false;
  }
  function guard(fn) {
    depth++;
    try { return fn(); } finally { depth--; }
  }
  // Fixture bookkeeping that runs while a guard is open (registering a frame, say) must not be billed to the product.
  function outside(fn) {
    const saved = depth;
    depth = 0;
    try { return fn(); } finally { depth = saved; }
  }
  // A host double (the GL fixture) records and copies what it is given; that work belongs to the double, not to the product.
  function exempt(host) {
    for (const key of Object.keys(host)) {
      const raw = host[key];
      if (typeof raw !== 'function') continue;
      host[key] = (...args) => outside(() => Reflect.apply(raw, host, args));
      undo.push(() => { host[key] = raw; });
    }
  }
  // A named probe counter for what no builtin reveals (a fresh identity object, a closure handed to the host).
  function count(name, kind = 'object', n = 1) { category(name, kind); if (n > 0) add(name, n); }
  function snapshot() { const out = {}; for (const name in counts) out[name] = counts[name]; return out; }
  function reset() { for (const name in counts) delete counts[name]; }
  // Counts taken by guard() since the last reset, as a plain object name -> n.
  function bytesOf(snap = snapshot()) {
    let total = 0;
    for (const name in snap) total += snap[name] * (BYTES[CATEGORY[name]] ?? BYTES.object);
    return total;
  }
  return { install, restore, guard, outside, exempt, count, snapshot, reset, bytesOf, watchHost, watchElement, watchCall };
}
