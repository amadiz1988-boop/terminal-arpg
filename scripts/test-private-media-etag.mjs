// G8L-211 media3. Logged-in gacha and auction media answers Cache-Control: private, no-cache
// plus a strong ETag. Every response re-verifies the bytes against the record sha256 and
// fails closed on drift; the ETag is that record sha256. RFC 9110 §13.1.2 weak comparison.
// Login is checked by the route before a 304 can be sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {etagMatches} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const PRIVATE = 'private, no-cache';
const GACHA_COPY = process.env.GACHA_PRIVATE_ASSET_ROOT
  || 'E:/codex-task-data/g211-deploy-nowarp-p1/web-prod/ops/ro-stack/gacha-private-assets';
const AUCTION_COPY = process.env.G8L_AUCTION_ASSET_ROOT
  || 'C:/Users/Administrator/Pictures/ROIMG/auction-sins';

let instance = 0;
const fresh = module => import(pathToFileURL(join(repo, module)).href + '?case=' + ++instance);

function response() {
  return {
    status: 0, headers: null, body: undefined,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
}
const request = (headers = {}, method = 'GET') => ({method, headers});

// Copy recorded files into a temp root. The copy must still match the tracked record.
function stage(t, recordPath, names, source) {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(repo, '..'), 'private-media-etag-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const record = JSON.parse(readFileSync(join(repo, recordPath), 'utf8'));
  const rows = names.map(name => {
    const row = record.files.find(file => file.path === name);
    const bytes = readFileSync(join(source, name));
    if (sha(bytes) !== row.sha256 || bytes.length !== row.bytes) throw Error('asset copy drifted: ' + name);
    const target = join(dir, name);
    mkdirSync(dirname(target), {recursive: true});
    writeFileSync(target, bytes);
    return row;
  });
  return {dir, rows, record};
}

// The product reads the tracked record with readFile. A test that needs other bytes swaps
// that one read, in its own process, through a load hook that points it at a temp copy.
// The gacha record is larger than a Windows command line, so the swapped JSON stays in the
// temp file and only the path is in the hook. The product has no test-only record setter.
const RECORD_READ = {
  'ops/ro-stack/gacha-media.mjs': "readFile(GACHA_ASSET_RECORD, 'utf8')",
  'ops/ro-stack/auction-media.mjs': "readFile(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')",
};
function serveWithRecord(route, relative, dir, text) {
  const recordFile = join(dir, 'swapped-record.json');
  writeFileSync(recordFile, text);
  const url = pathToFileURL(join(repo, route.module)).href.split('?')[0];
  const replacement = `readFile(${JSON.stringify(recordFile)}, 'utf8')`;
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(loadedUrl, context, next) {
      const loaded = next(loadedUrl, context);
      if (loadedUrl.split('?')[0] !== ${JSON.stringify(url)}) return loaded;
      const from = ${JSON.stringify(RECORD_READ[route.module])};
      const source = String(loaded.source);
      if (source.split(from).length !== 2) throw Error('record read anchor drift');
      return {...loaded, source: source.replace(from, () => ${JSON.stringify(replacement)})};
    }});`;
  const script = `const {pathToFileURL} = await import('node:url');
    const mod = await import(pathToFileURL(${JSON.stringify(join(repo, route.module))}).href);
    const out = {status: 0, headers: null, body: null};
    const response = {writeHead(status, headers) { out.status = status; out.headers = headers; }, end(body) { out.body = body ?? null; }};
    await mod.${route.name === 'gacha' ? 'serveGachaMedia' : 'serveAuctionMedia'}({method: 'GET', headers: {}}, response, ${JSON.stringify(relative)}, ${JSON.stringify(dir)});
    process.stdout.write(JSON.stringify({status: out.status, etag: out.headers && out.headers.ETag, bytes: out.body ? out.body.length : 0}));`;
  const child = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(hook), '--input-type=module', '-e', script],
    {encoding: 'utf8', timeout: 20_000, windowsHide: true});
  assert.equal(child.status, 0, (child.stdout ?? '') + (child.stderr ?? ''));
  return JSON.parse(child.stdout);
}

test('etagMatches is the shared RFC 9110 weak comparison', () => {
  const etag = '"abc"';
  assert.equal(etagMatches(etag, etag), true);
  assert.equal(etagMatches('W/"abc"', etag), true);
  assert.equal(etagMatches('"zzz", W/"abc"', etag), true);
  assert.equal(etagMatches('*', etag), true);
  assert.equal(etagMatches('"zzz"', etag), false);
  assert.equal(etagMatches(undefined, etag), false);
});

// gacha-media.mjs keeps its own copy (the KRM source runner admits Node built-ins only); it must stay the shared comparison.
test('gacha-media etagMatches copy is identical to the shared comparison', () => {
  const body = file => /etagMatches = (.*);\r?\n/.exec(readFileSync(join(repo, file), 'utf8'))?.[1];
  assert.ok(body('ops/ro-stack/dashboard/service-entry-media-http.mjs'));
  assert.equal(body('ops/ro-stack/gacha-media.mjs'), body('ops/ro-stack/dashboard/service-entry-media-http.mjs'));
});

const routes = [
  {
    name: 'gacha',
    module: 'ops/ro-stack/gacha-media.mjs',
    record: 'docs/project-control/world-tree-gacha-v1-private-assets.json',
    source: GACHA_COPY,
    files: ['gods/manifest.json', 'exchange/manifest.json'],
    serve: (mod, req, res, relative, dir) => mod.serveGachaMedia(req, res, relative, dir),
  },
  {
    name: 'auction',
    module: 'ops/ro-stack/auction-media.mjs',
    record: 'docs/project-control/world-tree-auction-v1-private-assets.json',
    source: AUCTION_COPY,
    files: ['manifest.json', 'films/sin-1-pride-poster.jpg'],
    serve: (mod, req, res, relative, dir) => mod.serveAuctionMedia(req, res, relative, dir),
  },
];

for (const route of routes) {
  test(route.name + ': an authorized request is 200 with a strong ETag and private, no-cache', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    const out = response();
    await route.serve(mod, request(), out, rows[0].path, dir);
    assert.equal(out.status, 200);
    assert.equal(out.headers['Cache-Control'], PRIVATE);
    assert.equal(out.headers.ETag, `"${rows[0].sha256}"`);
    assert.equal(out.body.length, rows[0].bytes);
  });

  test(route.name + ': If-None-Match is compared weakly and answers 304 with no body', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    for (const header of [`"${rows[0].sha256}"`, `W/"${rows[0].sha256}"`, `"other", W/"${rows[0].sha256}"`, '*']) {
      const out = response();
      await route.serve(mod, request({'if-none-match': header}), out, rows[0].path, dir);
      assert.equal(out.status, 304, header);
      assert.equal(out.body, undefined, header);
      assert.equal(out.headers.ETag, `"${rows[0].sha256}"`);
      assert.equal(out.headers['Cache-Control'], PRIVATE);
      assert.equal(out.headers['Content-Length'], undefined);
    }
  });

  test(route.name + ': a validator for other bytes is still 200 with the current ETag', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    const out = response();
    await route.serve(mod, request({'if-none-match': '"' + '0'.repeat(64) + '"'}), out, rows[0].path, dir);
    assert.equal(out.status, 200);
    assert.equal(out.headers.ETag, `"${rows[0].sha256}"`);
    assert.equal(out.body.length, rows[0].bytes);
  });

  test(route.name + ': replaced bytes are refused and no ETag is sent', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    const before = response();
    await route.serve(mod, request(), before, rows[0].path, dir);
    assert.equal(before.headers.ETag, `"${rows[0].sha256}"`);
    writeFileSync(join(dir, rows[0].path), Buffer.from('substituted bytes'));
    const drifted = response();
    await assert.rejects(
      route.serve(mod, request({'if-none-match': before.headers.ETag}), drifted, rows[0].path, dir),
      error => error.status === 503,
    );
    assert.notEqual(drifted.status, 304);
    assert.equal(drifted.headers?.ETag, undefined);
    assert.notEqual(drifted.headers?.ETag, before.headers.ETag);
  });

  test(route.name + ': changed bytes of the same file get a different ETag', async t => {
    const {dir, rows, record} = stage(t, route.record, [route.files[0]], route.source);
    const other = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(repo, '..'), 'private-media-etag-'));
    t.after(() => rmSync(other, {recursive: true, force: true}));
    const target = join(other, rows[0].path);
    mkdirSync(dirname(target), {recursive: true});
    const changed = Buffer.concat([readFileSync(join(dir, rows[0].path)), Buffer.from('-changed')]);
    writeFileSync(target, changed);
    const row = record.files.find(file => file.path === rows[0].path);
    const rewritten = {...row, bytes: changed.length, sha256: sha(changed)};
    const files = record.files.map(file => file.path === row.path ? rewritten : file);
    const out = serveWithRecord(route, rows[0].path, other, JSON.stringify({...record, files}));
    assert.equal(out.status, 200);
    assert.equal(out.etag, `"${rewritten.sha256}"`);
    assert.notEqual(out.etag, `"${rows[0].sha256}"`);
  });

  test(route.name + ': a different recorded file gets its own ETag', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    const first = response();
    const second = response();
    await route.serve(mod, request(), first, rows[0].path, dir);
    await route.serve(mod, request(), second, rows[1].path, dir);
    assert.equal(first.headers.ETag, `"${rows[0].sha256}"`);
    assert.equal(second.headers.ETag, `"${rows[1].sha256}"`);
    assert.notEqual(first.headers.ETag, second.headers.ETag);
  });
}

function httpErrorClass() {
  return class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  };
}

test('gacha route without an account is 401, not 304, and carries no ETag', async () => {
  const {handleGachaRequest} = await fresh('ops/ro-stack/gacha-transaction.mjs');
  const out = response();
  const url = new URL('http://dashboard/api/gacha/assets/gods/manifest.json');
  await assert.rejects(
    handleGachaRequest(request({'if-none-match': '*'}), out, null, url, {HttpError: httpErrorClass()}),
    error => error.status === 401,
  );
  assert.notEqual(out.status, 304);
  assert.equal(out.headers?.ETag, undefined);
});

test('auction route checks the account before it can answer 304', async () => {
  const {handleAuctionAssetRequest} = await fresh('ops/ro-stack/auction-media.mjs');
  const out = response();
  await assert.rejects(
    handleAuctionAssetRequest(request({'if-none-match': '*'}), out, null, 'manifest.json'),
    error => error.status === 401,
  );
  assert.notEqual(out.status, 304);
  assert.equal(out.headers?.ETag, undefined);
});
