import { it, expect } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';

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
    const events = []; loader.subscribe(undefined, event => events.push(event));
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
    const closed = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: frame => ({ close: () => closed.push(frame) }) });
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
it('reserves before decoding, shares a reservation and never installs released/stale image completions', async () => {
  const f = store(); try {
    let resolveImage, started;
    const gate = new Promise(r => { started = r; });
    const held = new Promise(r => { resolveImage = r; });
    const closed = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: async frame => { started(); await held; return { close: () => closed.push(frame) }; } });
    const p = loader.request('paperdoll', [need('hair', 0)], 1); await gate;
    expect(loader.snapshot().reservedBytes).toBe(16);
    expect(loader.snapshot().decodedBytes).toBe(0);
    loader.release('paperdoll'); resolveImage(); await p;
    expect(loader.peek(need('hair', 0))).toBeUndefined();
    expect(loader.snapshot().totalBytes).toBe(0); expect(closed).toHaveLength(1);
  } finally { f.cleanup(); }
});
