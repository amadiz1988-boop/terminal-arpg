import { it, expect } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';

// Demand-driven streams reproduce a pending reader.read(), not a timed response.
function stalled(f: ReturnType<typeof store>, kind: string, phase: string, count = 1) {
  const rows: Array<{ signal?: AbortSignal | null; finish: () => void }> = [];
  let started!: () => void;
  const gate = new Promise<void>(resolve => { started = resolve; });
  const fetch = async (url: string, init?: RequestInit) => {
    const response = await f.fetch(url, init);
    if (!url.includes(kind === 'root' ? '/root.' : '/shard/') || rows.length >= count) return response;
    const signal = init?.signal;
    if (phase === 'headers') return new Promise<Response>((resolve, reject) => {
      const abort = () => reject(new DOMException('cancelled', 'AbortError'));
      const row = { signal, finish: () => { signal?.removeEventListener('abort', abort); resolve(response); } };
      rows.push(row); signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      if (rows.length === count) started();
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    let finish!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let ended = false;
        const abort = () => { if (!ended) { ended = true; controller.error(new DOMException('cancelled', 'AbortError')); } };
        signal?.addEventListener('abort', abort, { once: true });
        finish = () => { signal?.removeEventListener('abort', abort); if (!ended) { ended = true; controller.enqueue(bytes); controller.close(); } };
        if (signal?.aborted) abort();
      },
      pull() { if (rows.length === count) started(); return new Promise<void>(() => {}); },
    }, { highWaterMark: 0 });
    rows.push({ signal, finish });
    return new Response(body, { headers: response.headers });
  };
  return { fetch, rows, gate, finish: () => rows.forEach(row => row.finish()) };
}

it.each(['root', 'shard'].flatMap(kind => ['headers', 'body'].map(phase => [kind, phase])))('aborts unowned %s during pending %s and immediately allows a fresh request', async (kind, phase) => {
  const f = store(), paused = stalled(f, kind, phase);
  let pending: Promise<unknown> | undefined;
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    pending = loader.request('paperdoll', [need()], 1); await paused.gate;
    loader.release('paperdoll');
    expect(paused.rows[0].signal?.aborted).toBe(true);
    await loader.request('paperdoll', [need()], 2);
    await pending;
    expect(loader.peek(need()).status).toBe('ready');
    expect(loader.snapshot().absent).toBe(false);
    expect(loader.snapshot().inFlight).toBe(0);
  } finally { paused.finish(); await pending; f.cleanup(); }
});

it.each(['root', 'shard'])('keeps a shared %s alive until the other consumer is done', async kind => {
  const f = store(), paused = stalled(f, kind, 'body');
  const requests: Promise<unknown>[] = [];
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    requests.push(loader.request('paperdoll', [need()], 1), loader.request('creator', [need()], 1));
    await paused.gate;
    expect(paused.rows[0].signal).toBeDefined();
    loader.release('paperdoll');
    expect(paused.rows[0].signal?.aborted).toBe(false);
    paused.finish(); await Promise.all(requests);
    expect(loader.peek(need()).status).toBe('ready');
    expect(f.calls.filter((url: string) => url.startsWith(kind === 'root' ? 'root.' : 'shard/'))).toHaveLength(1);
  } finally { paused.finish(); await Promise.all(requests); f.cleanup(); }
});

it.each(['root', 'shard'])('preserves a still-needed %s across replacement of the same consumer generation', async kind => {
  const f = store(), paused = stalled(f, kind, 'body');
  const requests: Promise<unknown>[] = [];
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    requests.push(loader.request('paperdoll', [need()], 1)); await paused.gate;
    requests.push(loader.request('paperdoll', [need()], 2));
    expect(paused.rows[0].signal).toBeDefined();
    expect(paused.rows[0].signal?.aborted).toBe(false);
    paused.finish(); await Promise.all(requests);
    expect(loader.peek(need()).status).toBe('ready');
    expect(f.calls.filter((url: string) => url.startsWith(kind === 'root' ? 'root.' : 'shard/'))).toHaveLength(1);
  } finally { paused.finish(); await Promise.all(requests); f.cleanup(); }
});

it('cancels a replaced shard only when the replacement needs a different shard', async () => {
  const f = store(), paused = stalled(f, 'shard', 'body');
  const requests: Promise<unknown>[] = [];
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    requests.push(loader.request('paperdoll', [need()], 1)); await paused.gate;
    requests.push(loader.request('paperdoll', [need('head')], 2));
    expect(paused.rows[0].signal?.aborted).toBe(true);
    await Promise.all(requests);
    expect(loader.peek(need('head')).status).toBe('ready');
    expect(loader.snapshot().absent).toBe(false);
    expect(f.calls.filter((url: string) => url.startsWith('root.'))).toHaveLength(1);
  } finally { paused.finish(); await Promise.all(requests); f.cleanup(); }
});

it('does not let an unrelated bootstrap consumer retain an unneeded stalled shard', async () => {
  const f = store(), paused = stalled(f, 'shard', 'body');
  let pending: Promise<unknown> | undefined;
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    pending = loader.request('paperdoll', [need()], 1); await paused.gate;
    await loader.request('creator', [], 1);
    loader.release('paperdoll');
    expect(paused.rows[0].signal?.aborted).toBe(true);
    await pending;
    expect(loader.snapshot().root?.schema).toBe('ro-appearance-root-v2');
    expect(loader.snapshot().consumers).toBe(1);
    expect(loader.snapshot().absent).toBe(false);
    expect(f.calls.filter((url: string) => url.startsWith('obj/'))).toHaveLength(0);
  } finally { paused.finish(); await pending; f.cleanup(); }
});

it('frees all six occupied shard slots on release while their bodies are stalled', async () => {
  const data = fixture(), assets = Array.from({ length: 6 }, (_, i) => ({ kind: 'body', id: `job${i}`, job: `job${i}`, sex: 'male', ...data }));
  const f = store({ data, assets }), paused = stalled(f, 'shard', 'body', 6);
  let pending: Promise<unknown> | undefined;
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: paused.fetch });
    const needs = assets.map(asset => ({ ...need('body'), id: asset.id }));
    pending = loader.request('odin', needs, 1); await paused.gate;
    expect(loader.snapshot().inFlight).toBe(6);
    loader.release('odin');
    expect(paused.rows.map(row => row.signal?.aborted)).toEqual([true, true, true, true, true, true]);
    await loader.request('paperdoll', [needs[0]], 2); await pending;
    expect(loader.peek(needs[0]).status).toBe('ready');
    expect(loader.snapshot().inFlight).toBe(0);
    expect(loader.snapshot().queued).toBe(0);
    expect(loader.snapshot().absent).toBe(false);
  } finally { paused.finish(); await pending; f.cleanup(); }
});

it.each(['root', 'shard'])('ignores a late rejected cancelled %s without poisoning or deleting its replacement', async kind => {
  const f = store();
  let started!: () => void, rejectOld!: (error: Error) => void, first = true;
  const gate = new Promise<void>(resolve => { started = resolve; });
  const delayed = new Promise<Response>((_, reject) => { rejectOld = reject; });
  let old: Promise<unknown> | undefined;
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      if (first && url.includes(kind === 'root' ? '/root.' : '/shard/')) { first = false; started(); return delayed; }
      return f.fetch(url, init);
    } });
    old = loader.request('paperdoll', [need()], 1); await gate;
    loader.release('paperdoll');
    const fresh = loader.request('paperdoll', [need()], 2);
    rejectOld(new Error('late failure from abandoned transfer')); await old; await fresh;
    expect(loader.snapshot().absent).toBe(false);
    expect(loader.peek(need()).status).toBe('ready');
    const count = f.calls.length;
    await loader.request('creator', [need()], 3);
    expect(f.calls.length).toBe(count);
  } finally { rejectOld(new Error('test cleanup')); await old; f.cleanup(); }
});
