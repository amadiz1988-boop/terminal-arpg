// G8L-211 media4 through the real dashboard serveFile route: only startup-verified manifest films leave the plain
// Range path; wrong-byte, unlisted and Range requests keep today's behaviour. Offline: fake DB, synthetic bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {copyDashboardStaticFixture} from '../tests/ops/dashboard-static-fixture.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const film = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
const wrong = Buffer.from('not the recorded film at all.........');
const other = Buffer.from('a different film that is not listed...');
const named = (bytes, len, slot) => `assets/ui-themes/test/${slot}.${sha(bytes).slice(0, len)}.mp4`;
const files = {
  good16: {name: named(film, 16, 'good16'), disk: film, listed: film},
  good12: {name: named(film, 12, 'good12'), disk: film, listed: film},
  bad12: {name: named(film, 12, 'bad12'), disk: wrong, listed: film},
  unlisted: {name: named(other, 16, 'unlisted'), disk: other},
};
let work, child, port, output = '';

test.before(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-route-'));
  const fixture = copyDashboardStaticFixture(root, work);
  const put = (path, content) => { mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, content); };
  const fake = join(work, 'db.mjs'), hook = join(work, 'hooks.mjs'), publication = join(work, 'static-files.mjs');
  put(fake, `export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {}, config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}`);
  // The real publication list names only real assets; the fixture adds exactly its own synthetic file names.
  put(publication, `import {createDashboardStaticTarget as real} from ${JSON.stringify(new URL('../ops/ro-stack/dashboard-static-files.mjs', import.meta.url).href)};
import {join} from 'node:path';
export function createDashboardStaticTarget(webRoot) {
  const base = real(webRoot), key = value => process.platform === 'win32' ? value.toLowerCase() : value;
  const extra = new Map(${JSON.stringify(Object.values(files).map(item => item.name))}.map(file => [key(join(webRoot, file)), join(webRoot, file)]));
  return target => base(target) ?? extra.get(key(target)) ?? null;
}`);
  put(hook, `import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-static-files.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(publication).href)}, shortCircuit: true};
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(fake).href)}, shortCircuit: true};
  ${fixture.importRedirect}
  return next(specifier, context);
}});`);
  const assets = [];
  for (const {name, disk, listed} of Object.values(files)) {
    put(join(fixture.webRoot, name), disk);
    if (listed) assets.push({file: name, sha256: sha(listed), bytes: listed.length, type: 'video/mp4', cache: 'public-immutable', hashed: true});
  }
  put(join(fixture.webRoot, 'service-media-manifest.json'), JSON.stringify({schemaVersion: 1, assets}));
  port = await new Promise(done => {
    const server = createServer().listen(0, '127.0.0.1', () => { const p = server.address().port; server.close(() => done(p)); });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', pathToFileURL(hook).href, fixture.entry], {
    cwd: work, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port), RO_RUNTIME_MODE: 'isolated-test',
      RO_INSTANCE_ROOT: join(work, 'instances'), RO_DB_NAME: 'media_route_fixture', RO_DB_PASSWORD: 'fixture',
      RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((done, fail) => {
    const check = chunk => { output += chunk; if (output.includes('listening on')) done(); };
    child.stdout.on('data', check); child.stderr.on('data', check);
    child.once('error', fail);
    child.once('exit', code => fail(new Error('dashboard exited ' + code + ': ' + output.slice(-2000))));
  });
});
test.after(async () => {
  if (child && child.exitCode === null) { const stopped = new Promise(done => child.once('exit', () => done())); child.kill(); await stopped; }
  if (work) rmSync(work, {recursive: true, force: true});
});

const call = (path, headers = {}, method = 'GET') => new Promise((done, fail) => {
  const req = request({host: '127.0.0.1', port, path: '/' + path, method, headers}, res => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => done({status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers}));
  });
  req.on('error', fail); req.end();
});
const IMMUTABLE = 'private, max-age=31536000, immutable';

for (const key of ['good16', 'good12']) {
  test(`${key}: startup-verified film is private immutable, revalidates with 304, and Range still returns 206`, async () => {
    const {name} = files[key], etag = `"${sha(film)}"`;
    const full = await call(name);
    assert.equal(full.status, 200);
    assert.equal(full.headers['cache-control'], IMMUTABLE);
    assert.equal(full.headers.etag, etag);
    assert.deepEqual(full.body, film);
    const cached = await call(name, {'if-none-match': etag});
    assert.equal(cached.status, 304);
    assert.equal(cached.body.length, 0);
    const ranged = await call(name, {range: 'bytes=0-3'});
    assert.equal(ranged.status, 206);
    assert.equal(ranged.body.toString(), '0123');
    assert.equal(ranged.headers['content-range'], `bytes 0-3/${film.length}`);
  });
}
for (const key of ['bad12', 'unlisted']) {
  test(`${key}: stays on the plain 86400 Range path, no immutable, no ETag, Range still 206`, async () => {
    const {name, disk} = files[key];
    const full = await call(name, {'if-none-match': `"${sha(film)}"`});
    assert.equal(full.status, 200);
    assert.equal(full.headers['cache-control'], 'public, max-age=86400');
    assert.equal(full.headers.etag, undefined);
    assert.deepEqual(full.body, disk);
    const ranged = await call(name, {range: 'bytes=0-3'});
    assert.equal(ranged.status, 206);
    assert.equal(ranged.body.toString(), disk.subarray(0, 4).toString());
  });
}
test('startup logged exactly one line for the wrong-byte file and none for the others', () => {
  const lines = output.split(/\r?\n/).filter(line => line.includes('SERVICE_MEDIA_NOT_IMMUTABLE'));
  assert.equal(lines.length, 1, output.slice(-2000));
  assert.ok(lines[0].includes(files.bad12.name));
});
