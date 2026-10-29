import { it, expect, vi } from 'vitest';
import { store, need } from './fixtures/appearance-browser-store.mjs';
import { createAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';

it.each(['absent', 'identity'])('reads identity object bytes with %s Content-Encoding without confusing raw Content-Length with ref.enc', async coding => {
  const f = store();
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      const response = await f.fetch(url, init);
      if (!url.includes('/obj/')) return response;
      const bytes = await response.arrayBuffer();
      expect(bytes.byteLength).toBeGreaterThan(Number(response.headers.get('content-length')));
      return new Response(bytes, { headers: { 'content-length': String(bytes.byteLength), ...(coding === 'identity' ? { 'content-encoding': 'identity' } : {}) } });
    } });
    await loader.request('paperdoll', [need()], 1);
    expect(loader.peek(need()).status).toBe('ready');
    expect(loader.snapshot().decodedBytes).toBe(16);
    expect(loader.snapshot().absent).toBe(false);
  } finally { f.cleanup(); }
});

it.each(['root', 'shard'])('fails closed for identity %s because the contract has no trusted encoded-size reference for indexes', async kind => {
  const f = store(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      const response = await f.fetch(url, init);
      if (!url.includes(kind === 'root' ? '/root.' : '/shard/')) return response;
      const bytes = await response.arrayBuffer();
      return new Response(bytes, { headers: { 'content-length': String(bytes.byteLength) } });
    } });
    await loader.request('paperdoll', [need()], 1);
    expect(loader.snapshot().absent).toBe(true);
    expect(loader.peek(need()).diagnosticCode).toBe('APPEARANCE_ABSENT');
    expect(f.calls.filter((url: string) => url.startsWith('obj/'))).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
  } finally { warn.mockRestore(); f.cleanup(); }
});

it.each(['gzip', 'br, identity'])('rejects unsupported object Content-Encoding %s instead of interpreting its length as Brotli', async coding => {
  const f = store();
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      const response = await f.fetch(url, init);
      if (url.includes('/obj/')) response.headers.set('content-encoding', coding);
      return response;
    } });
    await loader.request('paperdoll', [need()], 1);
    expect(loader.peek(need()).diagnosticCode).toBe('INVALID_RO_ASSET');
    expect(loader.snapshot().totalBytes).toBe(0);
  } finally { f.cleanup(); }
});

it.each(['br-mismatch', 'identity-short', 'identity-long'])('enforces representation-specific object lengths for %s', async mode => {
  const f = store();
  try {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url: string, init?: RequestInit) => {
      const response = await f.fetch(url, init);
      if (!url.includes('/obj/')) return response;
      if (mode === 'br-mismatch') { response.headers.set('content-length', String(Number(response.headers.get('content-length')) + 1)); return response; }
      const bytes = await response.arrayBuffer();
      return new Response(bytes, { headers: { 'content-length': String(bytes.byteLength + (mode === 'identity-short' ? -1 : 1)) } });
    } });
    await loader.request('paperdoll', [need()], 1);
    expect(loader.peek(need()).diagnosticCode).toBe('INVALID_RO_ASSET');
    expect(loader.snapshot().totalBytes).toBe(0);
  } finally { f.cleanup(); }
});
