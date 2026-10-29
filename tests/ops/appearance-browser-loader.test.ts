import { it, expect } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { input } from './fixtures/ro-appearance-r3-dir-case.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';

it('bootstraps root maps with an empty registered consumer without fetching any appearance objects', async () => {
  const f = store();
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    expect(f.calls).toEqual([]); expect(loader.snapshot().consumers).toBe(0);
    await Promise.all([loader.request('paperdoll', [], 1), loader.request('creator', [], 1)]);
    expect(loader.snapshot().root?.jobMap).toEqual({});
    expect(loader.snapshot().root?.hairMap).toEqual({ M: { 2: 1 }, F: { 2: 4 } });
    expect(f.calls).toEqual([f.rootUrl.split('/appearance/')[1]]);
    expect(loader.snapshot().consumers).toBe(2);
    expect(loader.snapshot().totalBytes).toBe(0);
    await loader.request('paperdoll', [need()], 2);
    expect(loader.peek(need()).status).toBe('ready');
    expect(f.calls.filter(x => x.startsWith('root.'))).toHaveLength(1);
    loader.release('paperdoll'); loader.release('creator');
    expect(loader.snapshot().consumers).toBe(0);
  } finally { f.cleanup(); }
});

it('can bootstrap again after the last consumer cancels an unfinished root read', async () => {
  const f = store();
  try {
    let started!: () => void, unblock!: () => void;
    const gate = new Promise<void>(r => { started = r; }), barrier = new Promise<void>(r => { unblock = r; });
    let roots = 0;
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async url => {
      if (++roots === 1) { started(); await barrier; }
      return f.fetch(url);
    } });
    const first = loader.request('paperdoll', [], 1); await gate;
    loader.release('paperdoll'); unblock(); await first;
    expect(loader.snapshot().root).toBeUndefined(); expect(loader.snapshot().consumers).toBe(0);
    await loader.request('paperdoll', [], 2);
    expect(loader.snapshot().root?.schema).toBe('ro-appearance-root-v2');
    expect(f.calls).toEqual([f.rootUrl.split('/appearance/')[1], f.rootUrl.split('/appearance/')[1]]);
  } finally { f.cleanup(); }
});

it('starts all selected shards together, then shares one six-slot event-driven object queue', async () => {
  const data = input(), f = store({ data, assets: [{ kind: 'head', id: 1, sex: 'male', ...data }] });
  try {
    let unblock!: () => void, sixStarted!: () => void, starts = 0;
    const barrier = new Promise<void>(r => { unblock = r; }), six = new Promise<void>(r => { sixStarted = r; });
    const fetch = async (url: string) => { if (String(url).includes('/obj/')) { if (++starts === 6) sixStarted(); await barrier; } return f.fetch(url); };
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch });
    const n = { ...need('head'), dir: undefined }, p = loader.request('paperdoll', [n], 1);
    await six;
    expect(loader.snapshot().inFlight).toBe(6); expect(loader.snapshot().queued).toBe(2);
    expect(loader.snapshot().decodedBytes).toBe(0); expect(loader.snapshot().reservedBytes).toBe(384000);
    unblock(); await p;
    expect(loader.peek(n).objects).toHaveLength(8);
    expect(loader.peek(n).objects.map((o: { meta: { dir: number } }) => o.meta.dir)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(loader.snapshot().peakInFlight).toBe(6);
  } finally { f.cleanup(); }
}, 30000);

it('aborts an unshared object transfer immediately when the last consumer releases it', async () => {
  const f = store();
  let unblock!: () => void, started!: () => void;
  const barrier = new Promise<void>(r => { unblock = r; }), gate = new Promise<void>(r => { started = r; });
  const signals: Array<AbortSignal | null | undefined> = [];
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      if (url.includes('/obj/')) { signals.push(init?.signal); started(); await barrier; }
      return f.fetch(url, init);
    } });
    const pending = loader.request('paperdoll', [need()], 1); await gate;
    loader.release('paperdoll');
    try { expect(signals[0]?.aborted).toBe(true); }
    finally { unblock(); await pending; }
    expect(loader.snapshot().totalBytes).toBe(0);
  } finally { f.cleanup(); }
});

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
