// G8L-211 B1 environment shell core (B0 probe, promoted): a callable, constructible value that accepts any property read or write.
// Numeric conversion is 0, string conversion is ''. Every call is counted in globalThis.__RBL_STUB_CALLS (name -> count).
// Browser only: the vendored roBrowserLegacy pipeline (vendor/rbl/) has import-time side effects and must never be imported by node.
const calls = (globalThis.__RBL_STUB_CALLS ??= {});
export function stub(name) {
  const store = new Map();
  const target = function () {};
  return new Proxy(target, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return hint => (hint === 'number' ? 0 : '');
      if (key === 'then') return undefined; // never a thenable
      if (key === Symbol.iterator) return function* () {};
      if (key === 'prototype') return target.prototype;
      if (store.has(key)) return store.get(key);
      const child = stub(`${name}.${String(key)}`);
      store.set(key, child);
      return child;
    },
    set(_, key, value) { store.set(key, value); return true; },
    has() { return false; },
    apply() { calls[name] = (calls[name] ?? 0) + 1; return undefined; },
    construct() { calls[`new ${name}`] = (calls[`new ${name}`] ?? 0) + 1; return {}; },
  });
}
