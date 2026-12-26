import assert from 'node:assert/strict';
import test from 'node:test';
import { measure, parseTiming, resources } from './measure-first-load.mjs';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { extname } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inlineSplash, serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const ambient = await readFile(new URL('../ops/ro-stack/dashboard/login-ambient.js', import.meta.url), 'utf8');
export function loadStatic(source = dashboard) {
  const start = source.indexOf('async function serveFile(');
  const end = source.indexOf('\n}', start) + 2;
  return runInNewContext(source.slice(start, end) + '\nserveFile', {
    extname, root: '.', publicRoot: '/public', webRoot: '/dashboard',
    isAdminSurfaceHost: () => false, adminActorFromRequest: () => false,
    productionItemDropFile: () => null, safeTarget: (base, name) => base + '/' + name,
    readFile: async target => readFile(new URL('../ops/ro-stack/dashboard/' + target.split('/').at(-1), import.meta.url)),
    mime: { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' },
    securityHeaders: { 'x-content-type-options': 'nosniff' },
    serveServiceEntryMedia: () => false, serveRuntimeMapField: () => false,
    serveStaticContent: async (...args) => (await import('../ops/ro-stack/dashboard/static-content.mjs')).serveStaticContent(...args),
  });
}
export function response() {
  return { writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; } };
}
export function runAmbient(readyState = 'loading', scene = '07', portrait = false, source = ambient) {
  const requests = [], frames = [], events = new Map();
  const classes = new Set(['login-background-lofi-' + scene]);
  classes.contains = name => classes.has(name);
  const auth = { classList: classes, prepend() {}, getClientRects: () => [1] };
  const ctx = new Proxy({}, { get: () => () => {} });
  const mq = query => ({ matches: query.includes('portrait') && portrait, addEventListener() {} });
  runInNewContext(source, {
    document: { readyState, hidden: false, getElementById: () => auth,
      createElement: () => ({ setAttribute() {}, getContext: () => ctx }), addEventListener() {} },
    window: { HTMLCanvasElement: true, matchMedia: mq }, matchMedia: mq,
    innerWidth: portrait ? 390 : 1600, innerHeight: portrait ? 844 : 900, devicePixelRatio: 1,
    Image: class { set src(url) { requests.push(url); } },
    MutationObserver: class { observe() {} },
    addEventListener: (name, fn) => events.set(name, fn),
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; }, cancelAnimationFrame() {},
  }, { timeout: 1000 });
  return { requests, frames, events, classes };
}

test('actual static handler permits short player script caching and conditional GET', async () => {
  const serve = loadStatic(), first = response();
  assert.equal(await serve('/game-background.js', first, { method: 'GET', url: '/game-background.js?v=0123456789abcdef', headers: {} }), true);
  assert.equal(first.headers['cache-control'], 'public, max-age=300, must-revalidate');
  for (const url of ['/game-background.js', '/game-background.js?v=', '/game-background.js?v=old']) { // no version (a worker and its imports): validated on reuse, never the last release's
    const bare = response(); await serve('/game-background.js', bare, { method: 'GET', url, headers: {} }); assert.equal(bare.headers['cache-control'], 'public, max-age=0, must-revalidate', url); assert.equal(bare.headers.etag, first.headers.etag);
  }
  const own = first.headers.etag.slice(3, 19), pinned = response(); // 版本＝這一份內容的雜湊：一年不必再問；差一碼就照舊
  await serve('/game-background.js', pinned, { method: 'GET', url: `/game-background.js?v=${own}`, headers: {} }); assert.equal(pinned.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.match(first.headers.etag, /^W\/"[a-f0-9]{64}"$/);
  const warm = response();
  await serve('/game-background.js', warm, { method: 'GET', headers: { 'if-none-match': first.headers.etag } });
  assert.equal(warm.status, 304); assert.equal(warm.body, undefined);
  const html = response(); await serve('/', html, { method: 'GET', headers: {} });
  assert.equal(html.headers['cache-control'], 'no-store'); assert.equal(html.headers.etag, undefined);
  assert.equal(html.headers['x-content-type-options'], 'nosniff');
  assert.equal(await serve('/admin/server-ops.js', response(), { headers: {} }), false);
});
test('首頁把開場 logo 直接寫進去：不必再等三個檔，CSP 只放行這兩段的雜湊；缺檔就原樣送', async () => {
  const dir = new URL('../ops/ro-stack/dashboard/', import.meta.url), html = await readFile(new URL('index.html', dir), 'utf8');
  const { html: out, allow } = inlineSplash(html, fileURLToPath(dir));
  assert.doesNotMatch(out, /(?:href|src)="\/(?:app-icon\/)?idle-splash\.|"\/app-icon\/idle-splash/); assert.match(out, /data:image\/webp;base64,/);
  for (const tag of ['style', 'script']) {
    const body = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(out)[1];
    assert.equal(allow[tag], `'sha256-${createHash('sha256').update(body).digest('base64')}'`, tag);
  }
  assert.ok(out.indexOf('<script>') < out.indexOf('<link rel="stylesheet"'), 'logo 排在所有樣式檔之前：不等它們就畫');
  assert.deepEqual(inlineSplash(html, '/no-such-dir'), { html, allow: {} });
});
test('actual ambient script waits for load and retains selected scene and orientation', () => {
  for (let id = 1; id <= 10; id++) for (const portrait of [false, true]) {
    const scene = String(id).padStart(2, '0');
    const page = runAmbient('loading', scene, portrait);
    assert.equal(page.requests.length, 0, scene);
    assert.equal(page.frames.length, 0, scene);
    page.events.get('resize')();
    assert.equal(page.requests.length, 0);
    page.events.get('load')();
    assert.ok(page.requests.length >= 3);
    assert.equal(page.frames.length, 1);
    assert.ok(page.requests.every(url => url.includes('lofi-' + scene + '-' + (portrait ? 'tall' : 'wide'))));
    assert.ok(page.classes.has('login-background-lofi-' + scene));
    if (scene === '07') assert.equal(page.requests.filter(url => url.endsWith('.png')).length, 4);
  }
  const late = runAmbient('complete');
  assert.ok(late.requests.length > 0); assert.equal(late.frames.length, 1);
  const hidden = runAmbient(); hidden.classes.add('hidden'); hidden.events.get('load')();
  assert.equal(hidden.frames.length, 0);
});

test('cache headers preserve Admin, images, maps, themes and HTML; validators track changed bytes', () => {
  const body = Buffer.from('same bytes'), mime = { '.js': 'text/javascript' };
  const serve = (path, headers = {}, content = body, method = 'GET') => {
    const result = response();
    serveStaticContent(path, path, content, result, { method, headers }, mime, { 'x-frame-options': 'DENY' });
    return result;
  };
  for (const [path, policy] of [
    ['/admin/private.js', 'no-store'], ['/index.html', 'no-store'],
    ['/ro/client/ui/a.png', 'public, max-age=3600'], ['/ro/data/maps/a.json', 'no-store'],
    ['/assets/ui-themes/theme.jpg', 'public, max-age=86400'],
  ]) {
    const result = serve(path, { 'if-none-match': '*' });
    assert.equal(result.status, 200); assert.equal(result.headers['cache-control'], policy);
    assert.equal(result.headers.etag, undefined); assert.equal(result.headers['x-frame-options'], 'DENY');
  }
  for (const path of ['/app.js', '/module.mjs', '/style.css']) {
    const first = serve(path), tag = first.headers.etag;
    assert.equal(serve(path, { 'if-none-match': '"other", ' + tag }).status, 304);
    assert.equal(serve(path, { 'if-none-match': tag.slice(2) }).status, 304);
    assert.equal(serve(path, { 'if-none-match': '*' }, body, 'HEAD').status, 304);
    assert.equal(serve(path, {}, body, 'HEAD').body, undefined);
    const changed = serve(path, { 'if-none-match': tag }, Buffer.from('changed bytes'));
    assert.equal(changed.status, 200); assert.notEqual(changed.headers.etag, tag);
  }
});

test('before/after actual static handler HTTP timings, isolated loopback only', { timeout: 15000 }, async () => {
  const baseline = execFileSync('git', ['show', 'b0c1fc96:ops/ro-stack/dashboard.mjs'], { encoding: 'utf8', windowsHide: true });
  const oldAmbient = execFileSync('git', ['show', 'b0c1fc96:ops/ro-stack/dashboard/login-ambient.js'], { encoding: 'utf8', windowsHide: true });
  const timings = [];
  for (const [label, source] of [['before', baseline], ['after', dashboard]]) {
    const serve = loadStatic(source);
    const server = createServer((req, res) => { void serve('/game-background.js', res, req); });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const url = 'http://127.0.0.1:' + server.address().port;
      const firstStart = performance.now();
      const first = await fetch(url); const firstBytes = (await first.arrayBuffer()).byteLength;
      const firstMs = performance.now() - firstStart;
      const tag = first.headers.get('etag') ?? '"baseline-has-no-validator"';
      const samples = [], bytes = [], statuses = [];
      for (let i = 0; i < 30; i++) {
        const start = performance.now();
        const result = await fetch(url, { headers: { 'if-none-match': tag } });
        bytes.push((await result.arrayBuffer()).byteLength); statuses.push(result.status);
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      assert.ok(statuses.every(status => status === (label === 'before' ? 200 : 304)));
      timings.push({ label, firstMs, firstBytes, n: 30, p50: samples[14], p95: samples[28], p99: samples[29], max: samples[29],
        repeatBodyBytes: bytes[0], status: statuses[0] });
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  }
  const before = runAmbient('loading', '07', false, oldAmbient), after = runAmbient();
  console.log('G259_COMPONENT_MEASUREMENT ' + JSON.stringify({ timings,
    scene07LoadBeforeDecorationPngs: before.requests.filter(url => url.endsWith('.png')).length,
    scene07LoadAfterDecorationPngs: after.requests.filter(url => url.endsWith('.png')).length,
    limit: 'SOURCE_COMPONENT_LOOPBACK_NOT_PRODUCTION_BROWSER' }));
});

const output = 'HTTP/1.1 200 OK\r\nCache-Control: no-store\r\nSet-Cookie: private\r\nAuthorization: private\r\n\r\nG259 200 1.1 0.01 0.02 0.03 0.04 0.05 100 1\n';
test('GET timing redacts headers and keeps bounded metrics', async () => {
  const timing = parseTiming(output);
  assert.equal(timing.total, 0.05);
  assert.deepEqual(timing.headers, { 'cache-control': 'no-store' });
  let active = 0, peak = 0, calls = 0;
  const result = await measure('https://play.g8land.com', 3, 1, async (_file, args, options) => {
    active++; peak = Math.max(peak, active); calls++;
    assert.equal(args[0], '-q');
    assert.equal(args[args.indexOf('--request') + 1], 'GET');
    assert.equal(options.windowsHide, true);
    await new Promise(resolve => setTimeout(resolve, 2)); active--;
    return { stdout: output };
  });
  assert.equal(peak, 3); assert.equal(calls, resources.length);
  assert.equal(result.result, 'PASS');
  assert.ok(!JSON.stringify(result).includes('private'));
});
test('rejects credentials, unrelated origins and unbounded probes', async () => {
  for (const origin of ['https://u:p@play.g8land.com', 'https://example.com', 'file:///tmp/', 'https://play.g8land.com/?token=x']) {
    await assert.rejects(measure(origin));
  }
  await assert.rejects(measure('https://play.g8land.com', 10));
  await assert.rejects(measure('https://play.g8land.com', 1, 30));
  assert.throws(() => parseTiming('secret error'));
  const result = await measure('https://play.g8land.com', 1, 1, async () => { throw Error('private'); });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.firstFailedLayer, 'API');
  assert.ok(!JSON.stringify(result).includes('private'));
});
