import { it, expect, vi } from 'vitest';
import { brotliCompressSync } from 'node:zlib';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';

it('keeps a missing action distinct from a missing color without fetching a substitute', async () => {
  const f = store(); try {
    const fetch = async url => {
      const response = await f.fetch(url);
      if (!String(url).includes('/shard/js-')) return response;
      const json = await response.json(); delete json.body[0].walk;
      const bytes = Buffer.from(JSON.stringify(json));
      return new Response(bytes, { headers: { 'content-length': String(brotliCompressSync(bytes).length) } });
    };
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch });
    await loader.request('paperdoll', [need('body', 0, 'walk'), need('body', 9)], 1);
    expect(loader.peek(need('body', 0, 'walk')).diagnosticCode).toBe('ACTION_MISSING');
    expect(loader.peek(need('body', 9)).diagnosticCode).toBe('MISSING_RO_ASSET');
    expect(f.calls.filter(x => x.startsWith('obj/'))).toHaveLength(0);
  } finally { f.cleanup(); }
});
