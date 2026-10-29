import { it, expect } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';

it('loads real producer Brotli through one lazy shared browser cache, only the current body/hair group', async () => {
  const f = store();
  try {
    const { createAppearanceLoader } = await import('../../ops/ro-stack/dashboard/appearance-loader.mjs');
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    expect(f.calls).toEqual([]);
    const needs = [need('body'), need(), need('head'), need('robe')];
    await Promise.all([loader.request('paperdoll', needs, 1), loader.request('creator', [need()], 1)]);
    for (const n of needs) expect(loader.peek(n)?.status).toBe('ready');
    expect(f.calls.filter(x => x.startsWith('root.'))).toHaveLength(1);
    expect(f.calls.filter(x => x.startsWith('shard/'))).toHaveLength(3);
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(2);
    expect(loader.peek(need('head')).objects[0]).toBe(loader.peek(need('robe')).objects[0]);
    expect(loader.peek(need()).objects[0]).toBe(loader.peek(need('body')).objects[0]);
    expect(loader.snapshot().decodedBytes).toBe(32);
    expect(loader.snapshot().reservedBytes).toBe(0);
    const before = f.calls.length;
    await loader.request('paperdoll', [need('hair', 9)], 2);
    expect(loader.peek(need('hair', 9)).diagnosticCode).toBe('MISSING_RO_ASSET');
    expect(f.calls.length).toBe(before);
    loader.release('paperdoll'); loader.release('creator');
  } finally { f.cleanup(); }
});
