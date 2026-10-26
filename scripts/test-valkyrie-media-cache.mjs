// Valkyrie films share the existing content-hash immutable cache (Heimdall/Kafra).
// Hits the real dashboard route through the isolated static fixture. No rathena, no SQL.
// Private film bytes are not in Git. Point VALK_MEDIA_PRIVATE at a directory that holds
// the unhashed names (valkyrie-v1.mp4, valkyrie-v1-poster.jpg, valkyrie-bgm.mp3, ...).
// Without that directory the route tests are skipped; the forge-name check still runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {VALKYRIE_BGM, VALKYRIE_FILMS} from '../ops/ro-stack/dashboard/valkyrie-film.mjs';
import {refineAssets} from '../ops/ro-stack/dashboard/refine-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(process.env.VALK_MEDIA_NODE_MODULES
  ? join(process.env.VALK_MEDIA_NODE_MODULES, 'compression/package.json')
  : import.meta.url);
const compression = require.resolve('compression');
const IMMUTABLE = 'public, max-age=31536000, immutable';
const PRIVATE = process.env.VALK_MEDIA_PRIVATE ?? '';
const UNHASHED_FORGE = ['forge-fail.jpg', 'forge-loop.mp4', 'forge-poster.jpg', 'forge-success.jpg'];
// Real published names. v1 film, its poster and the BGM prove the three media types.
// v2 is served with bytes that do not match its prefix, so it must not become immutable.
const MATCHED = [
  {url: VALKYRIE_FILMS[0].src, file: 'valkyrie-v1.mp4'},
  {url: VALKYRIE_FILMS[0].poster, file: 'valkyrie-v1-poster.jpg'},
  {url: VALKYRIE_BGM.src, file: 'valkyrie-bgm.mp3'},
];
const MISMATCH = {url: VALKYRIE_FILMS[1].src, file: 'valkyrie-v2.mp4'};
const fixturePaths = [
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/persistent-agent/quest-sequences/eden-course-a.json',
  'ops/ro-stack/persistent-agent/quest-sequences/novice-onboarding.json',
  'ops/ro-stack/persistent-agent/quest-content/novice-onboarding.allowlists.json',
  'ops/ro-stack/persistent-agent/quest-content/first-job.json',
  'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
  'ops/ro-stack/persistent-agent/world-map-teleport-source.json',
  'ops/ro-stack/web-experience/action-registry.json',
  'ops/ro-stack/web-experience/production-telemetry.mjs',
  'public/ro/data/map-info.json',
  'public/ro/data/map-names.json',
  'public/ro/data/skill-trees.json',
  'archive/G8L-236-production-payload/ops/ro-stack/dashboard/rainbow-item-search.js',
];

let work = '', port = 0, child, digests = null;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function call(path, headers = {}) {
  return new Promise((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method: 'GET', headers}, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done({status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers}));
    });
    req.on('error', fail);
    req.end();
  });
}

function place(url, bytes) {
  const target = join(work, 'ops/ro-stack/dashboard', url);
  assert.equal(existsSync(target), false, 'refuse to overwrite ' + url);
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, bytes, {flag: 'wx'});
}

test.before(async () => {
  if (!PRIVATE || !existsSync(join(PRIVATE, MATCHED[0].file))) return;
  digests = new Map();
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'valk-media-'));
  for (const path of fixturePaths) {
    const target = join(work, path);
    mkdirSync(dirname(target), {recursive: true});
    cpSync(join(root, path), target, {recursive: true});
  }
  for (const [path, content] of [
    ['.local/ro-stack/secrets.json', '{"databasePassword":"fixture"}'],
    ['.local/ro-stack/openkore/tables/portals.txt', ''],
  ]) {
    mkdirSync(dirname(join(work, path)), {recursive: true});
    writeFileSync(join(work, path), content, {flag: 'wx'});
  }
  for (const item of MATCHED) {
    const bytes = readFileSync(join(PRIVATE, item.file));
    const digest = sha256(bytes);
    assert.ok(item.url.includes('.' + digest.slice(0, 16) + '.'), item.file + ' prefix drifted');
    digests.set(item.url, digest);
    place(item.url, bytes);
  }
  const lied = Buffer.from('valkyrie-media-cache-mismatch');
  assert.equal(MISMATCH.url.includes('.' + sha256(lied).slice(0, 16) + '.'), false);
  place(MISMATCH.url, lied);
  const entry = join(work, 'ops/ro-stack/dashboard.mjs');
  const fake = join(work, 'db.mjs');
  writeFileSync(fake, [
    "export function formatMysqlResult() { return ''; }",
    'export function isRetryableDatabaseError() { return false; }',
    'export function createDashboardDatabase() {',
    '  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},',
    "    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};",
    '}',
  ].join('\n'));
  const hook = join(work, 'hooks.mjs');
  const parentCopy = pathToFileURL(entry).href;
  const parentReal = pathToFileURL(join(root, 'ops/ro-stack/dashboard.mjs')).href;
  const mutate = process.env.VALK_MEDIA_MUTATE === 'drop-cache' ? [
    '  load(url, context, next) {',
    '    const row = next(url, context);',
    "    if (!url.toLowerCase().endsWith('/service-entry-media-http.mjs')) return row;",
    '    const text = typeof row.source === \'string\' ? row.source : Buffer.from(row.source).toString(\'utf8\');',
    "    const from = \"'cache-control':'public, max-age=31536000, immutable'\";",
    '    if (text.split(from).length !== 2) throw new Error(\'mutation anchor drift\');',
    "    return {...row, source: text.replace(from, \"'cache-control':'public, max-age=86400'\")};",
    '  },',
  ] : [];
  writeFileSync(hook, [
    "import {registerHooks} from 'node:module';",
    "import {createRequire} from 'node:module';",
    "import {pathToFileURL} from 'node:url';",
    `const req = createRequire(${JSON.stringify(compression)});`,
    'registerHooks({',
    ...mutate,
    'resolve(specifier, context, next) {',
    "  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))",
    `    return {url: ${JSON.stringify(pathToFileURL(fake).href)}, shortCircuit: true};`,
    `  if (specifier.startsWith('.') && context.parentURL === ${JSON.stringify(parentCopy)})`,
    `    return next(specifier, {...context, parentURL: ${JSON.stringify(parentReal)}});`,
    "  if (specifier === 'compression' || specifier.startsWith('compression/'))",
    '    return {url: pathToFileURL(req.resolve(specifier)).href, shortCircuit: true};',
    '  return next(specifier, context);',
    '}});',
  ].join('\n'));
  port = await new Promise(done => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const chosen = server.address().port;
      server.close(() => done(chosen));
    });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', pathToFileURL(hook).href, entry], {
    cwd: root, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'valk_media_fixture', RO_DB_PASSWORD: 'fixture',
      RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((done, fail) => {
    let output = '';
    const check = chunk => {
      output = (output + chunk).slice(-8192);
      if (output.includes('listening on')) done();
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.once('error', fail);
    child.once('exit', code => fail(new Error('dashboard exited ' + code + ': ' + output)));
    setTimeout(() => fail(new Error('dashboard start timeout: ' + output)), 45000);
  });
});

test.after(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise(done => child.once('exit', done));
    child.kill();
    await stopped;
  }
  if (work) rmSync(work, {recursive: true, force: true});
});

test('hashed Valkyrie media keeps immutable cache, strong ETag and 304', async t => {
  if (!digests) return t.skip('VALK_MEDIA_PRIVATE is not set');
  for (const item of MATCHED) {
    const result = await call(item.url);
    assert.equal(result.status, 200, item.url + ' ' + result.body.subarray(0, 180).toString());
    assert.equal(result.headers['cache-control'], IMMUTABLE, item.url);
    assert.equal(result.headers.etag, '"' + digests.get(item.url) + '"', item.url);
    const cached = await call(item.url, {'if-none-match': '"' + digests.get(item.url) + '"'});
    assert.equal(cached.status, 304, item.url);
    assert.equal(cached.body.length, 0, item.url);
    assert.equal(cached.headers['cache-control'], IMMUTABLE, item.url);
  }
});

test('a hashed name whose prefix does not match the bytes is not immutable', async t => {
  if (!digests) return t.skip('VALK_MEDIA_PRIVATE is not set');
  const result = await call(MISMATCH.url);
  assert.equal(result.status, 200, MISMATCH.url + ' ' + result.body.subarray(0, 180).toString());
  assert.notEqual(result.headers['cache-control'], IMMUTABLE);
  assert.equal(result.headers.etag, undefined);
});

test('an unhashed Valkyrie name is not published, so it cannot be cached', async t => {
  if (!digests) return t.skip('VALK_MEDIA_PRIVATE is not set');
  const result = await call('/assets/ui-themes/valkyrie/valkyrie-v1.mp4');
  assert.equal(result.status, 404);
  assert.notEqual(result.headers['cache-control'], IMMUTABLE);
});

test('the four unhashed forge fallback names are not what the product requests', () => {
  for (const url of [refineAssets.forgeLoop, refineAssets.forgePoster, refineAssets.forgeSuccess, refineAssets.forgeFail])
    assert.match(url, /\.[0-9a-f]{16}\.(mp4|jpg)$/);
  const allow = readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8');
  for (const name of UNHASHED_FORGE) assert.equal(allow.includes('forge-brothers/' + name), false, name);
  const film = readFileSync(new URL('../ops/ro-stack/dashboard/valkyrie-film.mjs', import.meta.url), 'utf8');
  assert.equal(film.includes("'+ f.id + '.mp4'"), false);
});
