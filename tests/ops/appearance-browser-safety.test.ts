import { it, expect, vi } from 'vitest';
import { brotliCompressSync } from 'node:zlib';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';
import { input as groupInput } from './fixtures/ro-appearance-r2-case.mjs';
import { input as directionInput } from './fixtures/ro-appearance-r3-dir-case.mjs';
import { decodeSpr } from '../../scripts/lib/ro-client-image.mjs';

it.each(['group', 'direction', 'exception'])('reads real producer %s split entries by explicit group/direction rather than enumeration', async mode => {
  const data = mode === 'group' ? groupInput() : directionInput(mode === 'exception');
  const f = store({ data, assets: [{ kind: 'head', id: 1, sex: 'male', ...data }] });
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    const n = { ...need('head'), dir: mode === 'exception' ? 7 : 3 };
    await loader.request('paperdoll', [n], 1);
    const ready = loader.peek(n), obj = ready.objects[0];
    expect(ready.status).toBe('ready'); expect(ready.entry.objects).toBeDefined();
    expect(obj.meta.v).toBe(mode === 'group' ? 1 : 2);
    const action = obj.meta.groups.stand.d[mode === 'group' ? 3 : 0];
    expect(action.iv).toBe(n.dir + 0.25); expect(action.f[0].l[0][2]).toBe(n.dir);
    const oracle = decodeSpr(Buffer.concat([data.spr, Buffer.alloc(1024)]));
    expect([...obj.sprite.frames[0].rgba]).toEqual([...oracle.frames[mode === 'group' ? 0 : n.dir].rgba]);
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(1);
    if (mode === 'exception') expect(ready.entry.objects['stand|7'].enc).toBeGreaterThan(262144);
    expect(loader.snapshot().peakInFlight).toBeLessThanOrEqual(6);
  } finally { f.cleanup(); }
}, 30000);

it('retains strict v1 flat hairMap compatibility without inventing style mappings', async () => {
  const f = store({ hairMap: { 0: 2, 2: 1 } }); try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    await loader.request('paperdoll', [need()], 1);
    expect(loader.peek(need()).status).toBe('ready');
    expect(loader.snapshot().root.schema).toBe('ro-appearance-root-v1');
    expect(loader.snapshot().root.hairMap).toEqual({ 0: 2, 2: 1 });
  } finally { f.cleanup(); }
});

it('validates schema/profile/v1-v2 hairMap and encoded headers once, marks entire generation absent without retry', async () => {
  for (const mode of ['schema', 'profile', 'hairMap', 'generation', 'rootBudget', 'shardBudget']) {
    const f = store(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetch = async (url: string) => {
        const response = await f.fetch(url);
        if (String(url).includes('/root.') && ['schema', 'profile', 'hairMap'].includes(mode)) {
          const json = await response.json() as { schema: string; profile: { msPerTick: number }; hairMap: unknown };
          if (mode === 'schema') json.schema = 'bad';
          if (mode === 'profile') json.profile.msPerTick = 24;
          if (mode === 'hairMap') json.hairMap = { 2: 1 };
          const bytes = Buffer.from(JSON.stringify(json));
          return new Response(bytes, { headers: { 'content-length': String(brotliCompressSync(bytes).length), 'content-encoding': 'br' } });
        }
        if (mode === 'rootBudget' && String(url).includes('/root.')) response.headers.set('content-length', '16385');
        if (mode === 'shardBudget' && String(url).includes('/shard/')) response.headers.set('content-length', '8193');
        return response;
      };
      const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch, ...(mode === 'generation' ? { expectedRoot: 'different' } : {}) });
      await loader.request('paperdoll', [need()], 1);
      expect(loader.snapshot().absent, mode).toBe(true);
      expect(loader.peek(need()).diagnosticCode).toBe('APPEARANCE_ABSENT');
      const count = f.calls.length;
      loader.release('paperdoll'); await loader.request('paperdoll', [need()], 2);
      expect(f.calls.length).toBe(count); expect(warn).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); f.cleanup(); }
  }
});

it('rejects mismatched direction metadata before any image factory call and never falls back to a neighbor', async () => {
  const data = directionInput(), f = store({ data, assets: [{ kind: 'head', id: 1, sex: 'male', ...data }] });
  try {
    const decode = vi.fn(), loader = createAppearanceLoader({ rootUrl: f.rootUrl, decode, fetch: async (url: string) => {
      const response = await f.fetch(url);
      if (!String(url).includes('/shard/')) return response;
      const json = await response.json() as { entries: Record<string, { male: { objects: Record<string, unknown> } }> }, entry = json.entries[1].male.objects;
      [entry['stand|3'], entry['stand|4']] = [entry['stand|4'], entry['stand|3']];
      const bytes = Buffer.from(JSON.stringify(json)); return new Response(bytes, { headers: { 'content-length': String(brotliCompressSync(bytes).length), 'content-encoding': 'br' } });
    } });
    const n = { ...need('head'), dir: 3 }; await loader.request('paperdoll', [n], 1);
    expect(loader.peek(n).diagnosticCode).toBe('INVALID_RO_ASSET');
    expect(decode).not.toHaveBeenCalled(); expect(loader.snapshot().totalBytes).toBe(0);
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(1);
  } finally { f.cleanup(); }
}, 30000);

it('ignores replaced-generation object responses, retains no reservation, and never calls the image factory', async () => {
  const f = store(); try {
    let releaseOld!: () => void, started!: () => void;
    const blocked = new Promise<void>(r => { releaseOld = r; }), gate = new Promise<void>(r => { started = r; });
    const decode = vi.fn(), loader = createAppearanceLoader({ rootUrl: f.rootUrl, decode, fetch: async (url: string) => {
      if (String(url).includes('/obj/')) { started(); await blocked; } return f.fetch(url);
    } });
    const old = loader.request('paperdoll', [need()], 1); await gate;
    await loader.request('paperdoll', [need('hair', 9)], 2);
    releaseOld(); await old;
    expect(decode).not.toHaveBeenCalled(); expect(loader.peek(need())).toBeUndefined();
    expect(loader.peek(need('hair', 9)).diagnosticCode).toBe('MISSING_RO_ASSET');
    expect(loader.snapshot().totalBytes).toBe(0);
  } finally { f.cleanup(); }
});

it('keeps a missing action distinct from a missing color without fetching a substitute', async () => {
  const f = store(); try {
    const fetch = async (url: string) => {
      const response = await f.fetch(url);
      if (!String(url).includes('/shard/js-')) return response;
      const json = await response.json() as { body: Record<string, Record<string, unknown>> }; delete json.body[0].walk;
      const bytes = Buffer.from(JSON.stringify(json));
      return new Response(bytes, { headers: { 'content-length': String(brotliCompressSync(bytes).length), 'content-encoding': 'br' } });
    };
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch });
    await loader.request('paperdoll', [need('body', 0, 'walk'), need('body', 9)], 1);
    expect(loader.peek(need('body', 0, 'walk')).diagnosticCode).toBe('ACTION_MISSING');
    expect(loader.peek(need('body', 9)).diagnosticCode).toBe('MISSING_RO_ASSET');
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(0);
  } finally { f.cleanup(); }
});
