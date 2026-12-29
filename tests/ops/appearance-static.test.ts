// ASSET-CONTRACT §2 / r3: public names omit .br; the store contains only .br.
// Exercise the actual Dashboard route and filesystem; replace only unrelated DB I/O.
import {afterAll, beforeAll, expect, it} from 'vitest';
import {spawn, type ChildProcess} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {request, type IncomingHttpHeaders} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {brotliCompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {copyDashboardStaticFixture} from './dashboard-static-fixture';
import {staticCacheControl} from '../../ops/ro-stack/dashboard/static-content.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const prefix = '/ro/client/appearance/';
const raw = Buffer.from('{"appearance":"immutable fixture"}');
const hash = createHash('sha256').update(raw).digest('hex').slice(0, 16);
const encoded = brotliCompressSync(raw);
const largeRaw = Buffer.from('appearance identity representation\n'.repeat(128));
const largeHash = createHash('sha256').update(largeRaw).digest('hex').slice(0, 16);
const largeName = `root.${largeHash}.json`;
const names = [`root.${hash}.json`, `shard/js-knight_riding-male.${hash}.json`,
  `shard/hair-1-6.${hash}.json`, `shard/head-1-236.${hash}.json`, `obj/${hash}.rap`,
  `shard/weapon-h-abc-male.${hash}.json`, `shard/shield-abc-female.${hash}.json`]; // U4d: sprite shards keyed by dir/class/sex
// U4d: a sprite shard carries one reference per suffix x group; its encoded bound is 32 KiB (other shards stay 8 KiB).
const spriteBig = brotliCompressSync(Buffer.concat(Array.from({length: 600}, (_, i) => createHash('sha256').update(String(i)).digest())));
let work = '', port = 0;
let child: ChildProcess | undefined;

beforeAll(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-http-'));
  const fixture = copyDashboardStaticFixture(repo, work);
  for (const name of names) {
    const target = join(work, 'public/ro/client/appearance', name + '.br');
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, encoded);
  }
  for (const [name, content] of [
    ['root.json', raw], ['build-report.json', raw], ['root.0000000000000000.json', raw],
    ['root.json.br', encoded], ['build-report.json.br', encoded],
    [largeName + '.br', brotliCompressSync(largeRaw)],
    ['root.1111111111111111.json.br', Buffer.alloc(16385)],
    ['shard/head-1-2.1111111111111111.json.br', Buffer.alloc(8193)],
    ['shard/weapon-h-big-male.4444444444444444.json.br', spriteBig],
    ['shard/shield-big-male.5555555555555555.json.br', Buffer.alloc(32769)],
    ['obj/1111111111111111.rap.br', Buffer.alloc(524289)],
    ['root.2222222222222222.json.br', Buffer.from('not brotli')],
    ['root.3333333333333333.json.br', brotliCompressSync(Buffer.alloc(4 * 1024 * 1024 + 1))],
  ] as const) {
    const target = join(work, 'public/ro/client/appearance', name);
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, content);
  }
  const fake = join(work, 'db.mjs'), hook = join(work, 'hooks.mjs');
  writeFileSync(fake, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},
    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}`);
  writeFileSync(hook, `
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(fake).href)}, shortCircuit: true};
  ${fixture.importRedirect}
  return next(specifier, context);
}});`);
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
      RO_DB_NAME: 'appearance_http_fixture', RO_DB_PASSWORD: 'fixture',
      RO_ADMIN_HOSTS: 'admin.g8land.com', RO_LOCAL_ADMIN_TOKEN: 'appearance-fixture-token',
      RO_LOCAL_ADMIN_ACTOR_ID: 'appearance-operator', RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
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
  if (work) rmSync(work, {recursive: true, force: true});
}, 30_000);

function call(path: string, method = 'GET', acceptEncoding?: string) {
  return new Promise<{status: number; body: Buffer; headers: IncomingHttpHeaders}>((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method,
      headers: {host: 'play.g8land.com', ...(acceptEncoding === undefined ? {} : {'accept-encoding': acceptEncoding})}}, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done({status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers}));
    });
    req.on('error', fail);
    req.end();
  });
}

it('serves every immutable contract family from br-only storage with encoded lengths', async () => {
  for (const name of names) {
    const result = await call(prefix + name, 'GET', 'gzip, br');
    expect(result.status, name).toBe(200);
    expect(result.body, name).toEqual(encoded);
    expect(result.headers['content-encoding']).toBe('br');
    expect(result.headers['content-length']).toBe(String(encoded.length));
    expect(result.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(result.headers.vary).toBe('Accept-Encoding');
    expect(result.headers['content-type']).toBe(name.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream');
  }
}, 30_000);

it('negotiates br quality and identity; HEAD describes the same representation without a body', async () => {
  const choices: Array<[string | undefined, boolean]> = [
    [undefined, false], ['identity', false], ['gzip', false], ['br;q=0', false],
    ['gzip, br;q=0.5', true], ['BR;Q=1', true], ['*;q=0.5', true],
    ['*;q=1, br;q=0', false], ['br;q=0.5, identity;q=1', false], ['xbr', false],
  ];
  for (const name of names) for (const [accept, compressed] of choices) {
    const body = compressed ? encoded : raw;
    for (const method of ['GET', 'HEAD']) {
      const result = await call(prefix + name, method, accept);
      expect(result.status, `${method} ${accept}`).toBe(200);
      expect(result.body).toEqual(method === 'HEAD' ? Buffer.alloc(0) : body);
      expect(result.headers['content-length']).toBe(String(body.length));
      expect(result.headers['content-encoding']).toBe(compressed ? 'br' : undefined);
      expect(result.headers.vary).toBe('Accept-Encoding');
    }
  }
  for (const accept of ['identity;q=0, br;q=0', '*;q=0', 'gzip, identity;q=0']) {
    const result = await call(prefix + names[0], 'GET', accept);
    expect(result.status).toBe(406);
    expect(result.headers.vary).toBe('Accept-Encoding');
  }
}, 30_000);

it('reserves the namespace: no aliases, direct br files, identity fallback, traversal or alternate views', async () => {
  const canonical = prefix + names[0];
  const invalid = [prefix, prefix + 'root.json', prefix + 'build-report.json',
    prefix + 'root.0000000000000000.json', prefix + names[0] + '.br',
    canonical.toUpperCase(), canonical + '/', canonical + '.', canonical + '%20',
    canonical + '::$DATA', prefix + '../appearance/' + names[0],
    prefix + 'shard/../' + names[0], prefix + '%2e%2e/appearance/' + names[0],
    prefix + '%2f' + names[0], prefix + '%5c' + names[0], prefix + './' + names[0],
    prefix + 'obj/' + hash + '.png', prefix + 'obj/' + hash.slice(1) + '.rap',
    prefix + `shard/js-novice-other.${hash}.json`, prefix + `shard/weapon-1-2.${hash}.json`,
    '/dashboard/appearance-static.mjs', '/appearance-static.mjs', '/static-content.mjs'];
  for (const path of invalid) for (const method of ['GET', 'HEAD'])
    expect((await call(path, method, 'br')).status, `${method} ${path}`).toBe(404);
  expect((await call(canonical, 'POST', 'br')).status).toBe(404);
  expect((await call(canonical + '?v=unneeded', 'GET', 'br')).body).toEqual(encoded);
}, 30_000);

it('U4d: weapon/shield shards between 8 KiB and 32 KiB encoded are served; above 32 KiB, malformed keys and other families keep their bounds', async () => {
  expect(spriteBig.length).toBeGreaterThan(8192); expect(spriteBig.length).toBeLessThanOrEqual(32768);
  const served = await call(prefix + 'shard/weapon-h-big-male.4444444444444444.json', 'GET', 'br');
  expect(served.status).toBe(200); expect(served.body).toEqual(spriteBig);
  expect((await call(prefix + 'shard/shield-big-male.5555555555555555.json', 'GET', 'br')).status).toBe(404);
  for (const name of ['shard/weapon-h-abc.' + hash + '.json', 'shard/weapon-H-abc-male.' + hash + '.json', 'shard/shield-abc-other.' + hash + '.json', 'shard/weapon--male.' + hash + '.json'.replace('--male', '-male')])
    expect((await call(prefix + name, 'GET', 'br')).status, name).toBe(404);
}, 30_000);

it('keeps large identity fallback uncompressed by the outer HTTP middleware, including gzip-only clients', async () => {
  expect(largeRaw.length).toBeGreaterThan(1024);
  for (const encoding of ['identity', 'gzip', 'gzip, br;q=0']) for (const method of ['GET', 'HEAD']) {
    const result = await call(prefix + largeName, method, encoding);
    expect(result.status).toBe(200);
    expect(result.headers['content-encoding'], `${method} ${encoding}`).toBeUndefined();
    expect(result.headers['content-length']).toBe(String(largeRaw.length));
    expect(result.body).toEqual(method === 'HEAD' ? Buffer.alloc(0) : largeRaw);
  }
}, 30_000);

it('bounds encoded reads and identity output, and does not cache missing or corrupt assets as immutable', async () => {
  for (const name of ['root.1111111111111111.json', 'shard/head-1-2.1111111111111111.json',
    'obj/1111111111111111.rap', 'root.2222222222222222.json', 'root.3333333333333333.json']) {
    const result = await call(prefix + name, 'GET', 'identity');
    expect(result.status, name).toBe(404);
    expect(result.headers['cache-control']).not.toContain('immutable');
    if (name.includes('1111111111111111')) expect((await call(prefix + name, 'GET', 'br')).status).toBe(404);
  }
  for (const name of names) expect(staticCacheControl(prefix + name)).toBe('public, max-age=31536000, immutable');
  expect(staticCacheControl('/ro/data/map-info.json')).toBe('public, max-age=3600');
  expect((await call('/ro/data/map-info.json')).status).toBe(200);
}, 30_000);
