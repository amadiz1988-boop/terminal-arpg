import { it, expect } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';

it('reserves CPU plus bitmap overlap before factories run, then retains only bitmap pixels', async () => {
  const f = store();
  try {
    let started!: () => void, unblock!: () => void;
    const gate = new Promise<void>(r => { started = r; }), barrier = new Promise<void>(r => { unblock = r; });
    const frames: Array<{ rgba: Uint8ClampedArray | null }> = [];
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 32, decode: async frame => {
      frames.push(frame); started(); await barrier;
      return { close() {} };
    } });
    const pending = loader.request('paperdoll', [need()], 1); await gate;
    try {
      // The real producer fixture has 16 decoded bytes; the copying image factory may own another 16.
      expect(loader.snapshot().reservedBytes).toBe(32);
      expect(loader.snapshot().totalBytes).toBe(loader.snapshot().budgetBytes);
    } finally { unblock(); await pending; }
    const object = loader.peek(need()).objects[0];
    expect(object.dec).toBe(16); expect(object.images).toHaveLength(2);
    expect(frames.map(frame => frame.rgba)).toEqual([null, null]);
    expect(object.sprite.frames.map((frame: { rgba: unknown }) => frame.rgba)).toEqual([null, null]);
    expect(loader.snapshot().reservedBytes).toBe(0);
    expect(loader.snapshot().decodedBytes).toBe(16);
  } finally { f.cleanup(); }
});

it('bounds rejected-need metadata over consumer generations and requires explicit release at saturation', async () => {
  const data = fixture(), f = store({ assets: Array.from({ length: 1025 }, (_, i) => ({ kind: 'head', id: i + 1, sex: 'male', ...data })) });
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 8 });
    const n = (id: number) => ({ ...need('head'), id });
    for (let id = 1; id <= 1024; id++) await loader.request('paperdoll', [n(id)], id);
    await expect(loader.request('paperdoll', [n(1025)], 1025)).rejects.toThrow('consumer lifetime needs budget');
    expect(loader.snapshot().views).toBeLessThanOrEqual(640);
    loader.release('paperdoll'); await loader.request('paperdoll', [n(1025)], 1026);
    expect(loader.peek(n(1025)).diagnosticCode).toBe('MEMORY_BUDGET');
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(0);
  } finally { f.cleanup(); }
}, 30000);

it('accounts different palette identities separately and identical objects only once', async () => {
  const f = store(); try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    await loader.request('paperdoll', [need('hair', 0), need('hair', 1)], 1);
    const a = loader.peek(need('hair', 0)).objects[0], b = loader.peek(need('hair', 1)).objects[0];
    expect(a).not.toBe(b); expect(a.dec).toBe(16); expect(b.dec).toBe(16);
    expect([...a.sprite.frames[0].rgba]).not.toEqual([...b.sprite.frames[0].rgba]);
    expect(loader.snapshot().totalBytes).toBe(32);
    await loader.request('creator', [need('hair', 1)], 1);
    expect(loader.snapshot().totalBytes).toBe(32);
    expect(loader.peek(need('hair', 1)).objects[0]).toBe(b);
  } finally { f.cleanup(); }
});
it('high priority can displace low pins, not the reverse, with dropped events and no retry until release', async () => {
  const f = store(); try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16 });
    const events: Array<{ consumer: string }> = []; loader.subscribe(undefined, event => events.push(event));
    await loader.request('odin', [need('hair', 1)], 1);
    await loader.request('paperdoll', [need('hair', 0)], 1);
    expect(loader.peek(need('hair', 0)).status).toBe('ready');
    expect(events.map(e => e.consumer)).toEqual(['odin']);
    expect(loader.peek(need('hair', 1)).diagnosticCode).toBe('MEMORY_BUDGET');
    const calls = f.calls.length;
    await loader.request('odin', [need('hair', 1)], 2);
    expect(f.calls.length).toBe(calls);
    loader.release('paperdoll');
    await loader.request('odin', [need('hair', 1)], 3);
    expect(f.calls.length).toBe(calls);
    loader.release('odin');
    await loader.request('odin', [need('hair', 1)], 4);
    expect(loader.peek(need('hair', 1)).status).toBe('ready');
    expect(loader.snapshot().totalBytes).toBe(16);
  } finally { f.cleanup(); }
});
it('LRU closes images and immediately debits before admitting another reservation', async () => {
  const f = store(); try {
    const closed: unknown[] = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: frame => ({ close: () => closed.push(frame) }) });
    await loader.request('paperdoll', [need('hair', 0)], 1);
    loader.release('paperdoll');
    expect(loader.snapshot().decodedBytes).toBe(16);
    await loader.request('creator', [need('hair', 1)], 1);
    expect(closed).toHaveLength(2);
    expect(loader.peek(need('hair', 0))).toBeUndefined();
    expect(loader.peek(need('hair', 1)).status).toBe('ready');
    expect(loader.snapshot().decodedBytes).toBe(16);
    expect(loader.snapshot().totalBytes).toBe(16);
  } finally { f.cleanup(); }
});
it('keeps cancelled asynchronous image allocations reserved until the factory releases them', async () => {
  const f = store(); try {
    let unblock!: () => void, started!: () => void;
    const barrier = new Promise<void>(r => { unblock = r; }), gate = new Promise<void>(r => { started = r; });
    const closed: number[] = [];
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: async () => { started(); await barrier; return { close: () => closed.push(1) }; } });
    const pending = loader.request('odin', [need()], 1); await gate;
    loader.release('odin');
    expect(loader.snapshot().totalBytes).toBe(16);
    unblock(); await pending;
    expect(closed).toHaveLength(1); expect(loader.snapshot().totalBytes).toBe(0);
  } finally { f.cleanup(); }
});

it('reserves before decoding, shares a reservation and never installs released/stale image completions', async () => {
  const f = store(); try {
    let resolveImage!: () => void, started!: () => void;
    const gate = new Promise<void>(r => { started = r; });
    const held = new Promise<void>(r => { resolveImage = r; });
    const closed: unknown[] = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: async frame => { started(); await held; return { close: () => closed.push(frame) }; } });
    const p = loader.request('paperdoll', [need('hair', 0)], 1); await gate;
    expect(loader.snapshot().reservedBytes).toBe(16);
    expect(loader.snapshot().decodedBytes).toBe(0);
    loader.release('paperdoll'); resolveImage(); await p;
    expect(loader.peek(need('hair', 0))).toBeUndefined();
    expect(loader.snapshot().totalBytes).toBe(0); expect(closed).toHaveLength(1);
  } finally { f.cleanup(); }
});
