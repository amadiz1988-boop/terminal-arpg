// Expected publication classes are the reviewed per-file audit, independent of the
// server's allowlist. Exercise real URL parsing, safeTarget and readFile over HTTP;
// only the unrelated database is replaced (existing dashboard app-icon harness).
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {spawn, type ChildProcess} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import inventory from './dashboard-file-inventory.json';
import {copyDashboardStaticFixture} from './dashboard-static-fixture';

const root = fileURLToPath(new URL('../../', import.meta.url));
let webRoot = '';
const TOKEN = 'static-boundary-fixture-token';
const unknown = 'unlisted-static-boundary-fixture.mjs';
let child: ChildProcess | undefined;
let work = '';
let port = 0;
const created: string[] = [];

beforeAll(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'static-boundary-'));
  const fixture = copyDashboardStaticFixture(root, work, 'ops/ro-stack/dashboard');
  webRoot = fixture.webRoot;
  const fake = join(work, 'db.mjs');
  const hook = join(work, 'hooks.mjs');
  writeFileSync(fake, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},
    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}
`);
  writeFileSync(hook, `
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(fake).href)}, shortCircuit: true};
  ${fixture.importRedirect}
  return next(specifier, context);
}});
`);
  for (const [path, content] of [
    [join(webRoot, unknown), 'export const privateMarker = "not-published";'],
    [join(webRoot, 'assets/ui-themes/merchant-trump/merchant-loop.53c10ee702ce0778.mp4'), '0123456789abcdef'],
    [join(webRoot, 'assets/ui-themes/merchant-trump/merchant-poster.730388401eb4220e.jpg'), 'fixture-poster'],
    [join(webRoot, 'skill-ui-assets.json'), '{"fixture":true}'],
    [join(webRoot, 'assets/ui-themes/unlisted.css'), 'private fixture even with a frontend extension'],
  ]) {
    // Never overwrite or inspect an existing private runtime fixture.
    if (existsSync(path)) throw new Error(`Fixture already exists: ${path}`);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, content, {flag: 'wx'});
    created.push(path);
  }
  port = await new Promise<number>(done => {
    const listener = createServer().listen(0, '127.0.0.1', () => {
      const chosen = (listener.address() as {port: number}).port;
      listener.close(() => done(chosen));
    });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024',
    ...process.execArgv.filter(arg => arg.startsWith('--import=')),
    '--import', pathToFileURL(hook).href, fixture.entry], {
    cwd: work, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'static_boundary_fixture', RO_DB_PASSWORD: 'fixture',
      RO_ADMIN_HOSTS: 'admin.g8land.com', RO_LOCAL_ADMIN_TOKEN: TOKEN,
      RO_LOCAL_ADMIN_ACTOR_ID: 'static-boundary-operator', RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = child;
  await new Promise<void>((done, fail) => {
    let output = '';
    const check = (chunk: Buffer) => {
      output = (output + chunk).slice(-8192);
      if (/listening on/.test(output)) done();
    };
    running.stdout!.on('data', check);
    running.stderr!.on('data', check);
    running.once('error', fail);
    running.once('exit', code => fail(new Error(`dashboard exited ${code}: ${output}`)));
  });
}, 60_000);

afterAll(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise<void>(done => child!.once('exit', () => done()));
    child.kill();
    await stopped;
  }
  for (const path of created) rmSync(path, {force: true});
  if (work) rmSync(work, {recursive: true, force: true});
});

function call(path: string, method = 'GET', admin = false, extra: Record<string, string> = {}) {
  return new Promise<{status: number; body: Buffer; headers: import('node:http').IncomingHttpHeaders}>((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method,
      headers: {host: admin ? 'localhost' : 'play.g8land.com',
        ...(admin ? {'x-ro-local-admin-token': TOKEN} : {}), ...extra}}, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done({status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers}));
    });
    req.on('error', fail);
    req.end();
  });
}

// REVIEW-STANDARDS path table plus NTFS streams. These are literal request targets:
// http.request does not pre-normalize them as fetch/new URL on the client would.
const spellings = (file: string) => [
  '/' + file, '/' + file.toUpperCase(), '/' + file.replace(/[a-z]/, c => c.toUpperCase()),
  '/' + file.split('').map(c => c === '/' ? '/' : '%' + c.charCodeAt(0).toString(16)).join(''),
  '/%2e/' + file, '/x/%2e%2e/' + file, '/x/../' + file, '/./' + file,
  '/.//' + file, '/x/..//' + file, '//' + file, '/ro/../' + file,
  '/' + file + '/', '/' + file + '.', '/' + file + '%20', '/' + file + '::$DATA',
  '/' + file + '%3a%3a%24DATA', '/' + file.replaceAll('/', '\\'),
  '/%5c' + file, '/%2f' + file, '/%5c%5c?%5cC:%5c' + file,
  '/C:/' + file, '/%5c%5clocalhost%5cshare%5c' + file,
  '/dashboard-other/' + file, '/' + file.replace(/\.[^.]+$/, '~1.MJS'),
];

describe('dashboard static publication boundary', () => {
  it('classifies every dashboard file; new files require an explicit publication decision', () => {
    const files: string[] = [];
    const visit = (dir: string, prefix = '') => {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const name = prefix + entry.name;
        if (entry.isDirectory()) visit(join(dir, entry.name), name + '/');
        else if (!created.includes(join(webRoot, name))) files.push(name);
      }
    };
    visit(webRoot);
    expect(files.sort()).toEqual(inventory.map(row => row.path).sort());
  });

  it.each(inventory.filter(row => row.kind === '伺服器專用'))('$path never publishes server bytes', async ({path}) => {
    const unexpected: Array<[string, string, number]> = [];
    for (const url of spellings(path)) {
      for (const method of ['GET', 'HEAD']) {
        const result = await call(url, method);
        if (result.status !== 404) unexpected.push([method, url, result.status]);
      }
    }
    expect(unexpected, 'all server-only spellings return 404').toEqual([]);
  }, 30_000);

  it('defaults to deny for a newly added module, including authenticated callers', async () => {
    for (const admin of [false, true]) {
      expect((await call('/' + unknown, 'GET', admin)).status).toBe(404);
      expect((await call('/' + unknown, 'HEAD', admin)).status).toBe(404);
    }
  });

  it.each(inventory.filter(row => row.kind === '前端需要'))('$path remains available to its intended browser', async ({path}) => {
    const result = await call('/' + path, 'GET', path.startsWith('admin/'));
    expect(result.status).toBe(200);
    // HTML may contain a generated import map / deployment-owned pet attribute.
    if (!path.endsWith('.html') && path !== 'rainbow-item-search.js')
      expect(result.body).toEqual(readFileSync(join(webRoot, path)));
    expect((await call('/' + path, 'HEAD', path.startsWith('admin/'))).status).toBe(200);
  }, 30_000);

  it('serves exact private-media names, range bytes and the generated catalog but not arbitrary assets', async () => {
    const path = '/assets/ui-themes/merchant-trump/merchant-loop.53c10ee702ce0778.mp4';
    expect((await call(path)).body.toString()).toBe('0123456789abcdef');
    const range = await call(path, 'GET', false, {range: 'bytes=2-5'});
    expect(range.status).toBe(206);
    expect(range.body.toString()).toBe('2345');
    expect((await call('/assets/ui-themes/merchant-trump/merchant-poster.730388401eb4220e.jpg')).status).toBe(200);
    expect((await call('/skill-ui-assets.json')).body.toString()).toBe('{"fixture":true}');
    expect((await call('/assets/ui-themes/unlisted.css')).status).toBe(404);
  });

  it('keeps canonical case aliases on Windows and rejects stream aliases', async () => {
    expect((await call('/APP.JS')).status).toBe(process.platform === 'win32' ? 200 : 404);
    expect((await call('/app.js::$DATA')).status).toBe(404);
    expect((await call('/admin/server-ops.html::$DATA', 'GET', true)).status).toBe(404);
  });

  it('applies the existing Admin boundary to canonical files, not client path spellings', async () => {
    const unexpected: Array<[string, number]> = [];
    for (const url of ['/admin/server-ops.html', '//admin/server-ops.html', '/\\admin/server-ops.html',
      '///admin/server-ops.js', '/x/..//admin/server-ops.html', '/ADMIN/server-ops.html']) {
      const {status} = await call(url);
      if (status !== 404) unexpected.push([url, status]);
    }
    expect(unexpected).toEqual([]);
    expect((await call('/admin/server-ops.html', 'GET', true)).status).toBe(200);
  });

  it('never caches authenticated Admin files through aliases or conditional requests', async () => {
    const aliases = ['/admin/server-ops.js', '//admin/server-ops.js', '/\\admin/server-ops.js',
      '/x/..//admin/server-ops.js', ...(process.platform === 'win32' ? ['/ADMIN/server-ops.js'] : [])];
    for (const path of aliases) {
      for (const method of ['GET', 'HEAD']) {
        for (const extra of [{}, {'if-none-match': '*'}] as Array<Record<string, string>>) {
          const result = await call(path, method, true, extra);
          expect([result.status, result.headers['cache-control'], result.headers.etag], path)
            .toEqual([200, 'no-store', undefined]);
        }
      }
      expect((await call(path)).status, path).toBe(404);
    }
    expect((await call('/command-outcome.mjs')).headers['cache-control']).toBe('public, max-age=0, must-revalidate'); // asked without its version
    const player = await call('/command-outcome.mjs?v=0123456789abcdef');
    expect(player.headers['cache-control']).toBe('public, max-age=300, must-revalidate');
    expect(typeof player.headers.etag).toBe('string');
    const conditional = await call('/command-outcome.mjs', 'GET', false, {'if-none-match': player.headers.etag!});
    expect(conditional.status).toBe(304);
  });

  it('keeps repeated serial player asset requests available', async () => {
    const elapsed: number[] = [];
    for (let index = 0; index < 300; index++) {
      const started = performance.now();
      expect((await call('/command-outcome.mjs')).status).toBe(200);
      elapsed.push(performance.now() - started);
    }
    elapsed.sort((a, b) => a - b);
    console.log('STATIC_HTTP_BENCHMARK', JSON.stringify({requests: elapsed.length,
      p50Ms: elapsed[Math.floor(elapsed.length * 0.5)], p95Ms: elapsed[Math.floor(elapsed.length * 0.95)]}));
  });

  it('keeps the player root, versioned modules and public RO assets working', async () => {
    for (const path of ['/', '/app.js?v=fixture', '/command-post.mjs?v=fixture', '/ro/data/map-info.json'])
      expect((await call(path)).status, path).toBe(200);
    expect((await call('/admin-rescue.mjs', 'GET', true)).status).toBe(404);
  });
});
