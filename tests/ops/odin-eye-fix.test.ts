// G8L-94: rollback regressions. Expectations: prompt items 1–5, roBrowser renderElement / scene cleanup.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { fixture } from './odin-eye-fixture';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const appSource = ts.createSourceFile('app.js', readFileSync(new URL('app.js', dashboard), 'utf8'), ts.ScriptTarget.Latest, true);
function appFunction(name: string) {
  return appSource.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!.getText(appSource);
}
const mountCall = appSource.statements.find(n => ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) && n.expression.expression.getText(appSource) === 'globalThis.roOdinEye?.mount')!.getText(appSource);
function game(read: () => Promise<unknown>) {
  const p = fixture();
  const characterShowcase = { manifest: null, loading: null, character: { classId: 3, sex: 'M', hair: 1 }, equipment: [] };
  const ctx = vm.createContext({ ...p.globals, characterShowcase, readClassicAsset: read, preloadCharacterShowcase: () => Promise.resolve(),
    minimapLive: p.options.live(), minimapCombatObserved: true, minimapPlayerStale: false, minimapTracks: new Map(), mapField: null,
    performance: { now: () => 1000 }, layerAnchorOffset: () => ({ x: 0, y: 0 }),
    document: p.document, requestAnimationFrame: p.options.requestAnimationFrame, cancelAnimationFrame: p.options.cancelAnimationFrame });
  vm.runInContext('globalThis.window = globalThis', ctx);
  vm.runInContext(readFileSync(new URL('ro-asset-resolver.js', dashboard), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('odin-eye.js', dashboard), 'utf8'), ctx);
  vm.runInContext(['loadCharacterShowcase', 'showcaseLayersFor', 'showcaseAsset', 'rankingLayerAsset'].map(appFunction).join('\n'), ctx);
  // Mount the actual app composition; only DOM/time are supplied by the fixture.
  const options: Record<string, unknown> = {};
  const realMount = ctx.roOdinEye.mount;
  ctx.roOdinEye = { mount: (o: Record<string, unknown>) => { Object.assign(options, o); } };
  vm.runInContext(mountCall, ctx);
  const eye = realMount({ ...p.options, ...options });
  return { ...p, eye, ctx, characterShowcase };
}
const manifest = { body: { 'archer-male': { stand: { src: '/ro/client/showcase/body/archer.png' } } }, hair: { 'male-1': { stand: { frontSrc: '/ro/client/showcase/hair/male-1.png' } } } };
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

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

describe('direct LOG entry', () => {
  it('the existing loader releases a failed request and shares concurrent demand', async () => {
    let reads = 0;
    const p = game(async () => { if (++reads === 1) throw new Error('offline'); return manifest; });
    expect(await vm.runInContext('loadCharacterShowcase({preload:false})', p.ctx)).toBeNull();
    const results = await Promise.all([vm.runInContext('loadCharacterShowcase({preload:false})', p.ctx), vm.runInContext('loadCharacterShowcase({preload:false})', p.ctx)]);
    expect(reads).toBe(2);
    expect(results).toEqual([manifest, manifest]);
  });
  it('loads the shared manifest on opening and draws the real body and hair without visiting selection or rankings', async () => {
    let reads = 0;
    const p = game(async () => { reads++; return manifest; });
    expect(reads).toBe(0);
    p.eye.toggle(); await settle(); p.step(16);
    expect(reads).toBe(1);
    const images = p.calls.filter(([k]) => k === 'drawImage').map(([, args]) => args[0]);
    expect(images.filter(img => img instanceof p.globals.Image)).toHaveLength(2);
    expect(p.characterShowcase.manifest).toEqual(manifest);
  });
  it('shares an in-flight loader and retries a failure only on the next opening', async () => {
    let reads = 0;
    const p = game(async () => { if (++reads === 1) throw new Error('offline'); return manifest; });
    p.eye.toggle(); await settle();
    p.step(60000); p.step(60000);
    expect(reads).toBe(1);
    p.eye.toggle(); p.step(1000); p.eye.toggle(); await settle(); p.step(16);
    expect(reads).toBe(2);
    expect(p.characterShowcase.manifest).toEqual(manifest);
  });
});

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
