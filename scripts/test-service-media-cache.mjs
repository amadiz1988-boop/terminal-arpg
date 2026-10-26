// One list decides immutable cache for every public service medium.
// One real dashboard route per service; the rest of the list is checked against
// the same matcher the route uses. No rathena, no SQL, no production files.
// Private bytes are not in Git. Point SERVICE_MEDIA_PRIVATE at a directory whose
// layout matches scripts/build-service-media-manifest.mjs SOURCES (ELON/, legacy/,
// merchant/, kafra/, card-alchemist/, valkyrie/, refine/). Without it the route
// and byte checks are skipped; the list-shape check still runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {checkDashboardStaticPresence} from './check-dashboard-static-presence.mjs';
import {serviceMediaSources} from './build-service-media-manifest.mjs';
import {serviceMediaMatches} from '../ops/ro-stack/dashboard/service-media-list.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const compression = require.resolve('compression');
const IMMUTABLE = 'public, max-age=31536000, immutable';
const manifest = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/service-media-manifest.json', import.meta.url), 'utf8'));
const PRIVATE = process.env.SERVICE_MEDIA_PRIVATE ?? '';
const sources = new Map(serviceMediaSources().map(row => [row.file, row.source]));
// One published file per service. Hashed services must be immutable; the two
// unhashed names must stay on the ordinary day-long cache.
const ROUTE = [
  {service: 'heimdall', file: 'assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-stern.985695009d94.mp4', immutable: true},
  {service: 'kafra', file: 'assets/ui-themes/kafra/JENSEN/jensen-k01.670e65025f660413.mp4', immutable: true},
  {service: 'forge', file: 'assets/ui-themes/forge-brothers/forge-loop.a1faadc75564ce18.mp4', immutable: true},
  {service: 'valkyrie', file: 'assets/ui-themes/valkyrie/valkyrie-v1.956202c524dc8e93.mp4', immutable: true},
  {service: 'merchant', file: 'assets/ui-themes/merchant-trump/merchant-loop.mp4', immutable: false},
  {service: 'card-alchemist', file: 'assets/ui-themes/card-alchemist/wuteng-loop.mp4', immutable: false},
];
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
let work = '', port = 0, child, ready = false;

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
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
function bytesFor(file) {
  const source = sources.get(file);
  if (!PRIVATE || !source) return null;
  const path = join(PRIVATE, source);
  return existsSync(path) ? readFileSync(path) : null;
}

test.before(async () => {
  if (!bytesFor(ROUTE[0].file)) return;
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'svc-media-'));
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
  for (const row of ROUTE) {
    const bytes = bytesFor(row.file);
    assert.ok(bytes, 'private bytes missing for ' + row.file);
    const target = join(work, 'ops/ro-stack/dashboard', row.file);
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, bytes, {flag: 'wx'});
  }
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
  const mutate = process.env.SERVICE_MEDIA_MUTATE === 'drop-cache' ? [
    '  load(url, context, next) {',
    '    const row = next(url, context);',
    "    if (!url.toLowerCase().endsWith('/service-entry-media-http.mjs')) return row;",
    "    const text = typeof row.source === 'string' ? row.source : Buffer.from(row.source).toString('utf8');",
    '    const from = "\'cache-control\':\'public, max-age=31536000, immutable\'";',
    '    if (text.split(from).length !== 2) throw new Error(\'mutation anchor drift\');',
    '    return {...row, source: text.replace(from, "\'cache-control\':\'public, max-age=86400\'")};',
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
    const server = createServer().listen(0, '127.0.0.1', () => { const chosen = server.address().port; server.close(() => done(chosen)); });
  });
  child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', pathToFileURL(hook).href, entry], {
    cwd: root, windowsHide: true,
    env: {...process.env, RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'),
      RO_DB_NAME: 'svc_media_fixture', RO_DB_PASSWORD: 'fixture',
      RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: ''},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((done, fail) => {
    let output = '';
    const check = chunk => { output = (output + chunk).slice(-8192); if (output.includes('listening on')) done(); };
    child.stdout.on('data', check); child.stderr.on('data', check);
    child.once('error', fail);
    child.once('exit', code => fail(new Error('dashboard exited ' + code + ': ' + output)));
    setTimeout(() => fail(new Error('dashboard start timeout: ' + output)), 45000);
  });
  ready = true;
});

test.after(async () => {
  if (child && child.exitCode === null) { const stopped = new Promise(done => child.once('exit', done)); child.kill(); await stopped; }
  if (work) rmSync(work, {recursive: true, force: true});
});

test('the public service-media list covers the six services and no private cache', () => {
  const services = [...new Set(manifest.assets.map(row => row.service))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  assert.deepEqual(services, ['card-alchemist', 'forge', 'heimdall', 'kafra', 'merchant', 'valkyrie']);
  assert.equal(manifest.assets.some(row => row.cache !== 'public-immutable'), false);
  assert.equal(manifest.assets.some(row => row.service === 'gacha' || row.service === 'auction'), false);
  assert.equal(manifest.assets.filter(row => row.service === 'heimdall' && row.hashed).length, 11);
  const check = spawnSync(process.execPath, ['scripts/build-service-media-manifest.mjs', '--check'], {
    cwd: root, encoding: 'utf8', env: {...process.env, SERVICE_MEDIA_PRIVATE: ''},
  });
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test('dropping one listed file makes the list check fail', () => {
  const text = JSON.stringify({...manifest, assets: manifest.assets.slice(1)});
  const check = spawnSync(process.execPath, ['scripts/build-service-media-manifest.mjs', '--check'], {
    cwd: root, encoding: 'utf8', env: {...process.env, SERVICE_MEDIA_MANIFEST: text},
  });
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.match(check.stdout, /MISSING /);
});

test('a listed sha off by one character is not immutable', t => {
  if (!PRIVATE) return t.skip('SERVICE_MEDIA_PRIVATE is not set');
  const row = manifest.assets.find(item => item.hashed && /\.[0-9a-f]{12}\.[a-z0-9]+$/.test(item.file));
  const lied = {...row, sha256: (row.sha256[0] === '0' ? '1' : '0') + row.sha256.slice(1)};
  const text = JSON.stringify({...manifest, assets: manifest.assets.map(item => item.file === row.file ? lied : item)});
  const check = spawnSync(process.execPath, ['scripts/build-service-media-manifest.mjs', '--check'], {
    cwd: root, encoding: 'utf8', env: {...process.env, SERVICE_MEDIA_MANIFEST: text, SERVICE_MEDIA_PRIVATE: PRIVATE},
  });
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.match(check.stdout, new RegExp('SHA .*' + row.file.split('/').pop()));
  const real = bytesFor(row.file);
  assert.ok(real, row.file);
  const scratch = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'svc-sha-'));
  try {
    writeFileSync(join(scratch, 'bytes'), real);
    writeFileSync(join(scratch, 'rows.json'), JSON.stringify(manifest.assets.map(item => item.file === row.file ? lied : item)));
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import {readFileSync} from 'node:fs';" +
      "import {serviceMediaMatches} from './ops/ro-stack/dashboard/service-media-list.mjs';" +
      "const dir = process.env.SERVICE_MEDIA_SCRATCH;" +
      "import {join} from 'node:path';" +
      "const matched = serviceMediaMatches(process.argv[1], readFileSync(join(dir, 'bytes')));" +
      "process.exit(matched && matched.sha256 === process.argv[2] ? 1 : 0);",
      '/' + row.file, row.sha256],
    {cwd: root, encoding: 'utf8', env: {...process.env, SERVICE_MEDIA_ROWS: readFileSync(join(scratch, 'rows.json'), 'utf8'), SERVICE_MEDIA_SCRATCH: scratch}});
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
});

test('a list missing one file does not give that file immutable cache', () => {
  const row = manifest.assets.find(item => item.hashed);
  const kept = JSON.stringify(manifest.assets.filter(item => item.file !== row.file));
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import {serviceMediaMatches} from './ops/ro-stack/dashboard/service-media-list.mjs';" +
    "process.exit(serviceMediaMatches(process.argv[1], Buffer.from('x')) === null ? 0 : 1);",
    '/' + row.file],
  {cwd: root, encoding: 'utf8', env: {...process.env, SERVICE_MEDIA_ROWS: kept}});
  assert.equal(probe.status, 0, probe.stdout + probe.stderr);
});

test('every hashed list row matches its own bytes and a wrong sha does not', async t => {
  if (!PRIVATE) return t.skip('SERVICE_MEDIA_PRIVATE is not set');
  let checked = 0;
  for (const row of manifest.assets.filter(item => item.hashed)) {
    const bytes = bytesFor(row.file);
    assert.ok(bytes, row.file);
    assert.equal(bytes.length, row.bytes, row.file);
    assert.equal(sha256(bytes), row.sha256, row.file);
    const matched = serviceMediaMatches('/' + row.file, bytes);
    assert.equal(matched?.sha256?.startsWith(row.sha256.slice(0, 12)), true, row.file);
    if (/\.[0-9a-f]{16}\.[a-z0-9]+$/.test(row.file)) {
      const lied = Buffer.from(row.sha256);
      assert.equal(sha256(lied).startsWith(row.sha256.slice(0, 16)), false, row.file);
      assert.equal(serviceMediaMatches('/' + row.file, lied), null, row.file);
    }
    checked += 1;
  }
  assert.equal(checked, manifest.assets.filter(item => item.hashed).length);
});

test('unhashed merchant and card-alchemist names are not immutable', () => {
  const bytes = Buffer.from('unhashed-service-media');
  const rows = manifest.assets.filter(item => !item.hashed);
  assert.equal(rows.length, 6);
  for (const row of rows) assert.equal(serviceMediaMatches('/' + row.file, bytes), null, row.file);
});

test('each public service answers the real route with the list rule', async t => {
  if (!ready) return t.skip('SERVICE_MEDIA_PRIVATE is not set');
  for (const row of ROUTE) {
    const listed = manifest.assets.find(item => item.file === row.file);
    const url = '/' + row.file;
    const result = await call(url);
    assert.equal(result.status, 200, url + ' ' + result.body.subarray(0, 120).toString());
    if (row.immutable) {
      assert.equal(result.headers['cache-control'], IMMUTABLE, url);
      assert.equal(result.headers.etag, '"' + listed.sha256 + '"', url);
      const cached = await call(url, {'if-none-match': '"' + listed.sha256 + '"'});
      assert.equal(cached.status, 304, url);
      assert.equal(cached.headers['cache-control'], IMMUTABLE, url);
      const ranged = await call(url, {range: 'bytes=0-15'});
      assert.equal(ranged.status, 206, url);
      assert.equal(ranged.headers['cache-control'], IMMUTABLE, url);
      assert.equal(ranged.headers['content-range'], 'bytes 0-15/' + listed.bytes, url);
      assert.equal(ranged.body.length, 16, url);
    } else {
      assert.notEqual(result.headers['cache-control'], IMMUTABLE, url);
      assert.equal(result.headers.etag, undefined, url);
    }
  }
});

test('presence reports a listed hashed file that is absent', () => {
  const web = join(root, 'ops/ro-stack/dashboard');
  const file = 'assets/ui-themes/valkyrie/valkyrie-v1.956202c524dc8e93.mp4';
  const result = checkDashboardStaticPresence(web, {files: ['index.html', file]}, {repoRoot: root});
  assert.equal(result.missing.some(row => row.file === file), true);
});

test('a deploy dry-run blocks an unlisted mp4 and a missing listed file', () => {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'svc-deploy-'));
  try {
    const target = join(dir, 'target'), candidate = join(dir, 'candidate'), runs = join(dir, 'runs');
    const put = (base, file, value) => {
      const path = join(base, file);
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, value);
    };
    put(target, 'ops/ro-stack/dashboard.mjs', 'export {};');
    put(target, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>fixture</title>');
    put(candidate, 'ops/ro-stack/dashboard/index.html', '<!doctype html><title>candidate</title>');
    put(candidate, 'ops/ro-stack/dashboard/stray.mp4', 'not on the list');
    put(candidate, 'ops/ro-stack/dashboard-static-files.mjs',
      'const browserFiles = ["index.html", "assets/ui-themes/valkyrie/valkyrie-v1.956202c524dc8e93.mp4"];\n');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      resolve(root, 'ops/ro-stack/deploy-211/deploy-211.ps1'),
      '-DeployId', 'svcmedia', '-FixtureRoot', dir, '-ProductionRoot', target, '-CandidateDir', candidate,
      '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40)],
    {encoding: 'utf8', timeout: 60000, windowsHide: true});
    const plan = JSON.parse(readFileSync(join(runs, 'svcmedia/plan.json'), 'utf8'));
    const blockers = plan.blockers.join('\n');
    assert.match(blockers, /FILE_TYPE_NOT_IN_211_SCOPE\(ops\\ro-stack\\dashboard\\stray\.mp4\)/, result.stdout + result.stderr);
    assert.match(blockers, /STATIC_PUBLICATION_MISSING/);
    assert.match(blockers, /valkyrie-v1\.956202c524dc8e93\.mp4/);
    assert.equal(result.status, 2);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
