// G8L-211 PR #618 R2 (MAJOR-2): what store.values(at) allocates per frame, run as its own child (node --expose-gc, a young space no window
// fills: no scavenge inside it). The frame is stepped first (store.step; main has none), so the window holds values alone. Prints one JSON line:
//   { perFrame1, perFrame50 }  { allocated, retained } bytes per frame (retained: still reachable after gc, every frame's list kept)
//                              with 1 and with 50 entities (20 of them walking), both stores warmed before either is read
//   { released }               after reset with no frame since, no entity of the old base is still reachable (WeakRef + gc)
// Run by scripts/test-g211-odin-entity-port.mjs (r2-alloc); the measured figures are in REPORT R2.
const { createEntityStore } = await import(process.argv[2]);
const unit = (id, kd, x, y) => ({ e: 'in', at: 1000, id, kd, cls: kd === 'pc' ? 0 : 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' });
function make(n) {
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(1, 'pc', 100, 100) });
  for (let i = 0; i < n - 1; i++) store.apply(unit(100 + i, 'mob', 80 + (i % 10) * 4, 80 + Math.floor(i / 10) * 4));
  for (let i = 0; i < Math.min(20, n - 1); i++) store.apply({ e: 'mv', at: 1000, id: 100 + i, fx: 80 + (i % 10) * 4, fy: 80, tx: 90 + (i % 10) * 4, ty: 85, t0: 1000 });
  return { store, at: 1000 };
}
const M = 600, keep = Array.from({ length: M });
function measure(s) {
  const ats = new Float64Array(M);
  for (let i = 0; i < M; i++) { s.at += 16; ats[i] = s.at; }
  keep.fill(undefined); globalThis.gc(); // the last window's lists go first: retained counts this window's alone
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < M; i++) { s.store.step?.(ats[i]); keep[i] = s.store.values(ats[i]); }
  const after = process.memoryUsage().heapUsed;
  globalThis.gc();
  return { allocated: (after - before) / M, retained: (process.memoryUsage().heapUsed - before) / M };
}
if (process.argv[3] === 'release') {
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(1, 'pc', 100, 100) });
  store.apply(unit(2, 'mob', 102, 100));
  let refs = [new WeakRef(store.get(1)), new WeakRef(store.get(2))];
  store.values(1100);
  store.reset();
  globalThis.gc(); globalThis.gc();
  await new Promise(resolve => setTimeout(resolve, 0));
  globalThis.gc();
  console.log(JSON.stringify({ released: refs.every(ref => ref.deref() === undefined) }));
  refs = null;
} else {
  const s1 = make(1), s50 = make(50);
  for (let r = 0; r < 5; r++) { measure(s1); measure(s50); } // warm: the walks end, the code settles
  console.log(JSON.stringify({ perFrame1: measure(s1), perFrame50: measure(s50) }));
}
