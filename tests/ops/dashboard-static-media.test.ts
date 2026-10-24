import {afterAll, beforeAll, expect, it} from 'vitest';
import {spawn, type ChildProcess} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {SERVICE_HEIMDALL_MEDIA} from '../../ops/ro-stack/dashboard/service-entry-heimdall.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const poster = SERVICE_HEIMDALL_MEDIA.find(asset => asset.url.endsWith('.webp'))!;
const bytes = Buffer.from('canonical-media-fixture');
const created: string[] = [];
let work = '', port = 0;
let child: ChildProcess | undefined;

beforeAll(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'static-media-'));
  const fake = join(work, 'db.mjs'), hook = join(work, 'hooks.mjs');
  writeFileSync(fake, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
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
  return next(specifier, context);
}});
`);
  for (const [path, content] of [
    [join(root, '.local/ro-stack/secrets.json'), '{"databasePassword":"fixture"}'],
    [join(root, '.local/ro-stack/openkore/tables/portals.txt'), ''],
  ]) {
    if (existsSync(path)) continue;
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, content, {flag: 'wx'});
    created.push(path);
  }
  const target = join(root, 'ops/ro-stack/dashboard', poster.url);
  if (existsSync(target)) throw new Error('Refuse to overwrite media fixture');
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, bytes, {flag: 'wx'});
  created.push(target);
  port = await new Promise<number>(done => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const chosen = (server.address() as {port: number}).port;
      server.close(() => done(chosen));
    });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024',
    ...process.execArgv.filter(arg => arg.startsWith('--import=')),
    '--import', pathToFileURL(hook).href, join(root, 'ops/ro-stack/dashboard.mjs')], {
    cwd: root, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'static_media_fixture', RO_DB_PASSWORD: 'fixture',
      RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = child;
  await new Promise<void>((done, fail) => {
    let output = '';
    const check = (chunk: Buffer) => {
      output = (output + chunk).slice(-8192);
      if (output.includes('listening on')) done();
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

function call(path: string, method: string, headers = {}) {
  return new Promise<{status: number; body: Buffer; headers: import('node:http').IncomingHttpHeaders}>((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method, headers}, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done({status: res.statusCode!, body: Buffer.concat(chunks), headers: res.headers}));
    });
    req.on('error', fail);
    req.end();
  });
}

it('all canonical media spellings retain the same immutable cache and conditional response', async () => {
  const path = poster.url;
  const spellings = [path, '/./' + path.slice(1), '/x/../' + path.slice(1), '//' + path.slice(1),
    '/' + path.slice(1).replaceAll('/', '\\'),
    ...(process.platform === 'win32' ? [path.toUpperCase()] : [])];
  const failures: string[] = [];
  for (const spelling of spellings) for (const method of ['GET', 'HEAD']) {
    const result = await call(spelling, method);
    expect(result.status, spelling).toBe(200);
    expect(result.body, spelling).toEqual(method === 'HEAD' ? Buffer.alloc(0) : bytes);
    if (result.headers['cache-control'] !== 'public, max-age=31536000, immutable' ||
        result.headers.etag !== `"${poster.sha256}"`) failures.push(`${method} ${spelling}: ${JSON.stringify(result.headers)}`);
    const cached = await call(spelling, method, {'if-none-match': `"${poster.sha256}"`});
    if (cached.status !== 304 || cached.headers['cache-control'] !== 'public, max-age=31536000, immutable')
      failures.push(`conditional ${method} ${spelling}: ${cached.status}`);
  }
  expect(failures).toEqual([]);
});
