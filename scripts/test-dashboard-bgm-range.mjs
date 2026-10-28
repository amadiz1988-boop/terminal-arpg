// RFC 9110 byte ranges through the real public static route; only the unrelated DB is replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {copyDashboardStaticFixture} from '../tests/ops/dashboard-static-fixture.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const bytes = Buffer.from('0123456789abcdef');
let work, child, port;

test.before(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'bgm-range-'));
  const fixture = copyDashboardStaticFixture(root, work);
  const put = (file, content) => { mkdirSync(dirname(file), {recursive: true}); writeFileSync(file, content, {flag: 'wx'}); };
  put(join(work, 'public/ro/client/bgm/range-fixture.mp3'), bytes);
  const db = join(work, 'db.mjs'), hook = join(work, 'hooks.mjs');
  put(db, `export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},
    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}`);
  put(hook, `import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(db).href)}, shortCircuit: true};
  ${fixture.importRedirect}
  return next(specifier, context);
}});`);
  port = await new Promise(done => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const selected = server.address().port; server.close(() => done(selected));
    });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024',
    ...process.execArgv.filter(arg => arg.startsWith('--import=')),
    '--import', pathToFileURL(hook).href, fixture.entry], {
    cwd: work, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'bgm_range_fixture', RO_DB_PASSWORD: 'fixture',
      RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = child;
  await new Promise((done, fail) => {
    let output = '';
    const check = chunk => { output = (output + chunk).slice(-8192); if (output.includes('listening on')) done(); };
    running.stdout.on('data', check); running.stderr.on('data', check);
    running.once('error', fail);
    running.once('exit', code => fail(new Error(`dashboard exited ${code}: ${output}`)));
  });
}, {timeout: 60_000});

test.after(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise(done => child.once('exit', done)); child.kill(); await stopped;
  }
  if (work) rmSync(work, {recursive: true, force: true});
});

const call = (headers = {}, method = 'GET') => new Promise((done, fail) => {
  const req = request({host: '127.0.0.1', port, path: '/ro/client/bgm/range-fixture.mp3', method, headers}, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('error', fail);
    res.on('end', () => done({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
  });
  req.on('error', fail); req.end();
});

test('BGM GET bytes=2-5 returns only the requested bytes with audio MIME and range metadata', {timeout: 30_000}, async () => {
  const response = await call({range: 'bytes=2-5'});
  assert.equal(response.status, 206);
  assert.equal(response.headers['content-type'], 'audio/mpeg');
  assert.equal(response.headers['accept-ranges'], 'bytes');
  assert.equal(response.headers['content-range'], 'bytes 2-5/16');
  assert.equal(response.headers['content-length'], '4');
  assert.equal(response.headers['content-encoding'], undefined);
  assert.equal(response.body.toString(), '2345');
});

for (const [range, contentRange, body] of [
  ['bytes=12-', 'bytes 12-15/16', 'cdef'],
  ['bytes=-4', 'bytes 12-15/16', 'cdef'],
  ['bytes=14-99', 'bytes 14-15/16', 'ef'],
  ['bytes=0-0', 'bytes 0-0/16', '0'],
]) test(`BGM ${range} has inclusive, bounded offsets`, {timeout: 30_000}, async () => {
  const response = await call({range});
  assert.equal(response.status, 206);
  assert.equal(response.headers['content-range'], contentRange);
  assert.equal(response.headers['content-length'], String(body.length));
  assert.equal(response.body.toString(), body);
});

for (const range of ['bytes=16-', 'bytes=99-100', 'bytes=5-2', 'bytes=-0'])
  test(`BGM unsatisfiable ${range} returns 416 and the representation size`, {timeout: 30_000}, async () => {
    const response = await call({range});
    assert.equal(response.status, 416);
    assert.equal(response.headers['accept-ranges'], 'bytes');
    assert.equal(response.headers['content-range'], 'bytes */16');
    assert.equal(response.body.length, 0);
  });

for (const range of [undefined, 'invalid', 'bytes=0-1,4-5'])
  test(`BGM ${range ?? 'without Range'} returns the complete representation`, {timeout: 30_000}, async () => {
    const response = await call(range === undefined ? {} : {range});
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'audio/mpeg');
    assert.equal(response.headers['accept-ranges'], 'bytes');
    assert.equal(response.headers['content-length'], '16');
    assert.equal(response.headers['content-range'], undefined);
    assert.deepEqual(response.body, bytes);
  });

for (const headers of [{}, {range: 'bytes=2-5'}])
  test(`BGM HEAD ignores Range=${headers.range ?? 'absent'} and never sends a body`, {timeout: 30_000}, async () => {
    const response = await call(headers, 'HEAD');
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'audio/mpeg');
    assert.equal(response.headers['content-length'], '16');
    assert.equal(response.headers['content-range'], undefined);
    assert.equal(response.body.length, 0);
  });
