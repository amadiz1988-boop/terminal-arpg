// G8L-94: rollback regressions. Expectations: prompt items 1–5, roBrowser renderElement / scene cleanup.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function telemetry() {
  const callbacks = new Map<string, (list: unknown) => void>();
  const listeners = new Map<string, () => void>();
  const posts: { body: string }[] = [];
  const context = {
    URL, Date, Math, Map, AbortController,
    location: { pathname: '/', hash: '#log' }, document: { visibilityState: 'visible' },
    sessionStorage: { getItem: () => 'test' }, performance: { getEntriesByType: () => [] },
    requestAnimationFrame() {}, setInterval() {},
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    PerformanceObserver: class {
      constructor(private callback: (list: unknown) => void) {}
      observe({ type }: { type: string }) { callbacks.set(type, this.callback); }
    },
    __webExperienceTelemetryConfig: { enabled: true, eligible: true },
    stateWriter: { token: () => 'token', isCurrent: () => true },
    CommandTracking: {
      scope: () => ({ signal: new AbortController().signal, abort() {} }),
      boundedAsset: (fn: (signal: AbortSignal) => Promise<unknown>) => fn(new AbortController().signal),
    },
    transport: { requestResponseJson: async (_fetch: unknown, _url: string, options: { body: string }) => { posts.push(options); } },
    fetch() {},
  };
  const source = readFileSync(new URL('../../ops/ro-stack/dashboard/player-web-observability.js', import.meta.url), 'utf8');
  vm.runInNewContext(source.replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(transport)'), context);
  return { callbacks, listeners, posts };
}

describe('resource observer', () => {
  it('skips invalid names individually without losing valid resource telemetry or changing fields', async () => {
    const p = telemetry();
    expect(() => p.callbacks.get('resource')!({ getEntries: () => [
      { name: 'https://example.test/api/first?secret=1', duration: 21, responseStatus: 202, transferSize: 42 },
      { name: 'http://[broken', duration: 99 }, { name: '', duration: 99 },
      { name: 'https://example.test/ro/body.png', duration: 12 },
      { name: 'data:image/png;base64,AAAA', duration: 3 },
    ] })).not.toThrow();
    p.listeners.get('click')!();
    await Promise.resolve(); await Promise.resolve();
    const events = p.posts.flatMap(p => JSON.parse(p.body).events);
    expect(events.map((e: Record<string, unknown>) => [e.domain, e.metric, e.value, e.unit, e.context])).toEqual([
      ['HTTP_API', 'request_duration_ms', 21, 'ms', { resource: '/api/first', status: 202, bytes: 42 }],
      ['ASSET_LOADING', 'resource_load_ms', 12, 'ms', { resource: '/ro/body.png', status: null, bytes: null }],
      ['ASSET_LOADING', 'resource_load_ms', 3, 'ms', { resource: 'image/png;base64,AAAA', status: null, bytes: null }],
    ]);
  });
});
