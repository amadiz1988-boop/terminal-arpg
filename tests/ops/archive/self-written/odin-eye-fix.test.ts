// G8L-94: rollback regressions. Expectations: prompt items 1–5, roBrowser renderElement / scene cleanup.
import { readFileSync as readSource } from 'node:fs';
import { mutateOdinSource } from '../../../../scripts/lib/odin-eye-fix-mutation.mjs';
import { playerPageSource } from '../../../../scripts/lib/player-page-source.mjs';
const readFileSync = (file: URL, encoding: 'utf8') => mutateOdinSource(readSource(file, encoding), file.pathname);
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { fixture } from '../../odin-eye-fixture';

const dashboard = new URL('../../../../ops/ro-stack/dashboard/', import.meta.url);
const appSource = ts.createSourceFile('app.js', playerPageSource(), ts.ScriptTarget.Latest, true);
function appFunction(name: string) {
  return appSource.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!.getText(appSource);
}
const mountCall = appSource.statements.find(n => ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) && n.expression.expression.getText(appSource) === 'globalThis.roOdinEye?.mount')!.getText(appSource);
function game(read: () => Promise<unknown>) {
  const p = fixture();
  const characterShowcase = { manifest: null, loading: null, character: { classId: 3, sex: 'M', hair: 1 }, equipment: [] };
  const ctx = vm.createContext({ ...p.globals, characterShowcase, readClassicAsset: read, preloadCharacterShowcase: () => Promise.resolve(),
    minimapLive: p.options.live(), minimapCombatObserved: true, minimapPlayerStale: false, minimapTracks: new Map(), mapField: null,
    performance: { now: () => 1000 }, layerAnchorOffset: () => ({ x: 0, y: 0 }), layerAnchorOffsetInto: (out: { x: number; y: number }) => { out.x = 0; out.y = 0; return out; },
    document: p.document, requestAnimationFrame: p.options.requestAnimationFrame, cancelAnimationFrame: p.options.cancelAnimationFrame });
  vm.runInContext('globalThis.window = globalThis', ctx);
  vm.runInContext(readFileSync(new URL('ro-asset-resolver.js', dashboard), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('odin-eye-post.js', dashboard), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('odin-eye-damage.js', dashboard), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('odin-eye-text.js', dashboard), 'utf8'), ctx);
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
const manifest = { body: { 'archer-male': { stand: { src: '/ro/client/showcase/body/archer.png' } } }, hair: { 'male-1': { stand: { src: '/ro/client/showcase/hair/male-1.png', frontSrc: '/ro/client/showcase/hair/male-1.png' } } } };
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
  const source = readFileSync(new URL('../../../../ops/ro-stack/dashboard/player-web-observability.js', import.meta.url), 'utf8');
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

describe('LOG visibility and bounded effects', () => {
  it.each(['resize', 'frame', 'document'])('cleans opening post effects on %s hide and resumes without replay', async (via) => {
    const p = game(async () => manifest);
    p.eye.toggle(); await settle(); p.step(16);
    expect(p.panel.style.filter).toBe('url(#odinEyeRipple)');
    expect(p.body.children.some(c => c.className === 'odin-eye-post')).toBe(true);
    if (via === 'document') { p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')?.(); }
    else if (via === 'resize') { p.log.offsetWidth = 0; p.resize(); }
    else { p.document.visibilityState = 'hidden'; p.step(16); } // a frame reads no layout, only the document state
    expect(p.panel.style.filter).toBe('');
    expect(p.win.style.transform).toBe('');
    expect(p.body.children.some(c => c.className === 'odin-eye-post' || c.tagName === 'svg')).toBe(false);
    expect(p.log.style.maskImage).toBe('');
    p.log.offsetWidth = 390; p.document.visibilityState = 'visible'; p.resize(); p.step(16);
    expect(p.eye.state().running).toBe(true);
    expect(p.body.children.some(c => c.className === 'odin-eye-post')).toBe(false);
  });
  it('does not accumulate kills while LOG is hidden, including before the resize callback', async () => {
    const p = game(async () => manifest); p.eye.toggle(); await settle(); p.step(2000);
    const kicks = p.eye.field().beams.map((b: {kick: number}) => b.kick);
    p.log.offsetWidth = 0;
    for (let i = 0; i < 100; i++) { p.step(1000); p.kill(); }
    expect(p.eye.field().beams.map((b: {kick: number}) => b.kick)).toEqual(kicks);
    p.calls.length = 0; p.log.offsetWidth = 390; p.resize(); p.step(16);
    expect(p.calls.filter(([k, a]) => k === 'fillText' && /^[ᚠ-ᛟ]$/.test(String(a[0])))).toHaveLength(0);
  });
  it('releases captured DOM spans as soon as their log row is removed', async () => {
    const p = game(async () => manifest); p.eye.toggle(); await settle(); p.step(2000);
    // Position one text glyph in a real capture beam; the rest of captureText executes unmodified.
    p.kill();
    const b = p.eye.field().beams.find((b: {kick: number}) => b.kick > 0);
    p.document.createRange = () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => ({ left: b.x - 1, right: b.x + 1, top: b.y + 28, bottom: b.y + 30, width: 2 }) });
    p.log.getBoundingClientRect = () => ({ left: 0, top: 0, right: 390, bottom: 410, width: 390, height: 410 });
    const row = p.element('div'), text = p.element('#text'); text.nodeValue = '測試文字'; row.append(text); p.log.append(row);
    row.getBoundingClientRect = () => ({ left: b.x - 10, right: b.x + 10, top: b.y - 10, bottom: b.y + 10, width: 20, height: 20 });
    p.kill(); p.step(350);
    expect(p.eye.state().taken).toBeGreaterThan(0);
    row.remove(); p.step(16);
    expect(p.eye.state().taken).toBe(0);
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
