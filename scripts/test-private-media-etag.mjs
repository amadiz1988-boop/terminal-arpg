// G8L-211 media3. Logged-in gacha and auction media answers Cache-Control: private, no-cache
// plus a strong ETag. Every response re-verifies the bytes against the record sha256 and
// fails closed on drift; the ETag is that record sha256. RFC 9110 §13.1.2 weak comparison.
// Login is checked by the route before a 304 can be sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {etagMatches} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const PRIVATE = 'private, no-cache';
const GACHA_COPY = process.env.GACHA_PRIVATE_ASSET_ROOT
  || 'E:/codex-task-data/g211-deploy-nowarp-p1/web-prod/ops/ro-stack/gacha-private-assets';
const AUCTION_COPY = (await import('./lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();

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
  'ops/ro-stack/auction-media.mjs': "readFile(runtimeDocUrl('auctionRecord'), 'utf8')",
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

  // G8L-211 C18: a URL that carries the hash of the bytes (?v=, or a hash in the file's own name) is a year's private immutable answer; any other URL validates as before.
  test(route.name + ': ?v= of the recorded bytes is private, a year, immutable, for the whole file, a range, HEAD and 304', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source), [row] = rows, v = row.sha256.slice(0, 16);
    const ask = async (search, headers = {}, method = 'GET') => { const out = response(); await route.serve(mod, {...request(headers, method), url: '/any/' + row.path + search}, out, row.path, dir); return out; };
    const immutable = 'private, max-age=31536000, immutable';
    for (const [headers, method, status] of [[{}, 'GET', 200], [{range: 'bytes=0-1'}, 'GET', 206], [{range: 'bytes=0-' + (row.bytes - 1)}, 'GET', 206], [{}, 'HEAD', 200], [{'if-none-match': '*'}, 'GET', 304]]) {
      const out = await ask('?v=' + v, headers, method);
      assert.equal(out.status, status); assert.equal(out.headers['Cache-Control'], immutable, status + ' ' + method); assert.equal(out.headers['X-Asset-V'], v); assert.equal(out.headers.ETag, `"${row.sha256}"`);
    }
    assert.equal((await ask('?v=' + v.slice(0, 12))).headers['Cache-Control'], immutable, 'the short form');
    const partial = await ask('?v=' + v, {range: 'bytes=0-1'});
    assert.equal(partial.body.length, 2); assert.equal(partial.headers['Content-Range'], `bytes 0-1/${row.bytes}`); assert.equal(partial.headers['Accept-Ranges'], 'bytes');
    for (const search of ['', '?v=', '?v=' + '0'.repeat(16), '?v=' + v.slice(0, 11), '?v=' + v + 'f', '?v=' + v.toUpperCase().replace(/[0-9]/g, 'A'), '?x=' + v, '?v=__proto__']) {
      const out = await ask(search);
      assert.equal(out.status, 200, search); assert.equal(out.headers['Cache-Control'], PRIVATE, search); assert.equal(out.headers['X-Asset-V'], undefined, search);
    }
    const refused = await ask('?v=' + v, {range: 'bytes=' + row.bytes + '-'});
    assert.equal(refused.status, 416); assert.equal(refused.headers['Cache-Control'], PRIVATE, 'an error is not kept');
    writeFileSync(join(dir, row.path), Buffer.from('substituted bytes'));
    await assert.rejects(ask('?v=' + v), error => error.status === 503, 'replaced bytes are refused under any URL');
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

test('auction: a film named by its own hash is immutable without ?v=', async t => {
  const mod = await fresh('ops/ro-stack/auction-media.mjs'), name = 'films/sin-1-pride.195f8da510ed3340.mp4';
  const {dir} = stage(t, 'docs/project-control/world-tree-auction-v1-private-assets.json', [name], AUCTION_COPY), out = response();
  await mod.serveAuctionMedia({...request({range: 'bytes=0-1'}), url: '/api/auction/assets/' + name}, out, name, dir);
  assert.equal(out.status, 206); assert.equal(out.headers['Cache-Control'], 'private, max-age=31536000, immutable'); assert.equal(out.headers['X-Asset-V'], undefined);
});

test('a versioned URL without an account is still 401, on both routes', async () => {
  const {handleAuctionAssetRequest} = await fresh('ops/ro-stack/auction-media.mjs'), {handleGachaRequest} = await fresh('ops/ro-stack/gacha-transaction.mjs'), out = response();
  const v = path => JSON.parse(readFileSync(join(repo, 'docs/project-control/' + path), 'utf8')).files.find(row => row.path.endsWith('manifest.json')).sha256.slice(0, 16);
  await assert.rejects(handleAuctionAssetRequest({...request(), url: '/api/auction/assets/manifest.json?v=' + v('world-tree-auction-v1-private-assets.json')}, out, null, 'manifest.json'), error => error.status === 401);
  const url = '/api/gacha/assets/exchange/manifest.json?v=' + v('world-tree-gacha-v1-private-assets.json');
  await assert.rejects(handleGachaRequest({...request(), url}, out, null, new URL(url, 'http://dashboard'), {HttpError: httpErrorClass()}), error => error.status === 401);
  assert.equal(out.headers, null);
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

// Stat-keyed verification: a file whose size, mtime, ctime and inode are unchanged is hashed once;
// later requests (Range, 304, HEAD) read only what they send. The io is the product's injectable
// open; the spy counts bytes actually read through the handle.
function countingIo(counter) {
  return {
    open: async (...args) => {
      const handle = await open(...args);
      return {
        stat: () => handle.stat(),
        close: () => handle.close(),
        read: async (...readArgs) => {
          const result = await handle.read(...readArgs);
          counter.bytes += result.bytesRead; counter.reads += 1;
          return result;
        },
      };
    },
  };
}
const FILM = 'films/sin-1-pride.mp4';
async function serveCounted(mod, io, counter, dir, headers = {}, method = 'GET') {
  const out = response(); counter.bytes = 0; counter.reads = 0;
  await mod.serveAuctionMedia(request(headers, method), out, FILM, dir, io);
  return out;
}

test('auction: the second request for an unchanged file does not read the whole file again', async t => {
  const mod = await fresh('ops/ro-stack/auction-media.mjs');
  const {dir, rows} = stage(t, 'docs/project-control/world-tree-auction-v1-private-assets.json', [FILM], AUCTION_COPY);
  const counter = {bytes: 0, reads: 0}, io = countingIo(counter);
  const first = await serveCounted(mod, io, counter, dir, {range: 'bytes=0-99'});
  assert.equal(first.status, 206);
  assert.ok(counter.bytes >= rows[0].bytes, 'first request verifies the whole file: ' + counter.bytes);
  const second = await serveCounted(mod, io, counter, dir, {range: 'bytes=1000-1099'});
  assert.equal(second.status, 206);
  assert.equal(second.body.length, 100);
  assert.deepEqual(second.body, readFileSync(join(dir, FILM)).subarray(1000, 1100));
  assert.equal(counter.bytes, 100);
  const conditional = await serveCounted(mod, io, counter, dir, {'if-none-match': `"${rows[0].sha256}"`});
  assert.equal(conditional.status, 304);
  assert.equal(counter.bytes, 0);
  const head = await serveCounted(mod, io, counter, dir, {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, undefined);
  assert.equal(counter.bytes, 0);
});

test('auction: a changed mtime verifies the file again, and matching bytes are still served', async t => {
  const mod = await fresh('ops/ro-stack/auction-media.mjs');
  const {dir, rows} = stage(t, 'docs/project-control/world-tree-auction-v1-private-assets.json', [FILM], AUCTION_COPY);
  const counter = {bytes: 0, reads: 0}, io = countingIo(counter);
  await serveCounted(mod, io, counter, dir, {range: 'bytes=0-9'});
  utimesSync(join(dir, FILM), new Date(), new Date(Date.now() + 120_000));
  const again = await serveCounted(mod, io, counter, dir, {range: 'bytes=0-9'});
  assert.equal(again.status, 206);
  assert.equal(again.headers.ETag, `"${rows[0].sha256}"`);
  assert.ok(counter.bytes >= rows[0].bytes, 'stat changed, so the file is hashed again: ' + counter.bytes);
  const settled = await serveCounted(mod, io, counter, dir, {range: 'bytes=0-9'});
  assert.equal(settled.status, 206);
  assert.equal(counter.bytes, 10);
});

for (const [name, change] of [
  ['same-size substituted bytes with a new mtime', file => {
    const bytes = readFileSync(file); bytes[bytes.length >> 1] ^= 0xff; writeFileSync(file, bytes);
  }],
  ['a different size', file => writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from('x')]))],
]) {
  test('auction: after a verified request, ' + name + ' is re-verified and refused with 503, no ETag, no 304', async t => {
    const mod = await fresh('ops/ro-stack/auction-media.mjs');
    const {dir, rows} = stage(t, 'docs/project-control/world-tree-auction-v1-private-assets.json', [FILM], AUCTION_COPY);
    const counter = {bytes: 0, reads: 0}, io = countingIo(counter);
    const ok = await serveCounted(mod, io, counter, dir, {range: 'bytes=0-9'});
    assert.equal(ok.status, 206);
    const file = join(dir, FILM);
    change(file);
    utimesSync(file, new Date(), new Date(Date.now() + 240_000));
    const drifted = response();
    await assert.rejects(
      mod.serveAuctionMedia(request({'if-none-match': `"${rows[0].sha256}"`, range: 'bytes=0-9'}), drifted, FILM, dir, io),
      error => error.status === 503 && error.message === 'AUCTION_PRIVATE_ASSET_DRIFT',
    );
    assert.equal(drifted.status, 0);
    assert.equal(drifted.headers, null);
    // The refusal is remembered nowhere: restoring the recorded bytes is accepted again.
    writeFileSync(file, readFileSync(join(AUCTION_COPY, FILM)));
    const restored = await serveCounted(mod, io, counter, dir, {range: 'bytes=0-9'});
    assert.equal(restored.status, 206);
  });
}

// The record read is pointed at a temp file by a load hook registered after (so run before) any
// mutation hook; only this test's own import (query record-swap) is touched.
test('auction: a verified file is verified again when the record names other bytes for it', async t => {
  const {dir, rows, record} = stage(t, 'docs/project-control/world-tree-auction-v1-private-assets.json', [FILM], AUCTION_COPY);
  const recordFile = join(dir, 'swapped-record.json');
  writeFileSync(recordFile, JSON.stringify(record));
  const from = RECORD_READ['ops/ro-stack/auction-media.mjs'];
  const hooks = registerHooks({load(url, context, next) {
    const loaded = next(url, context);
    if (!url.includes('?record-swap=')) return loaded;
    const source = String(loaded.source);
    if (source.split(from).length !== 2) throw Error('record read anchor drift');
    return {...loaded, source: source.replace(from, () => `readFile(${JSON.stringify(recordFile)}, 'utf8')`)};
  }});
  t.after(() => hooks.deregister());
  const mod = await import(pathToFileURL(join(repo, 'ops/ro-stack/auction-media.mjs')).href + '?record-swap=' + ++instance);
  const serve = async () => {
    const out = response();
    try { await mod.serveAuctionMedia(request({range: 'bytes=0-9'}), out, FILM, dir); } catch (error) { return error.status; }
    return out.status;
  };
  assert.equal(await serve(), 206);
  writeFileSync(recordFile, JSON.stringify({...record, files: record.files.map(file => file.path === FILM ? {...file, sha256: '0'.repeat(64)} : file)}));
  assert.equal(await serve(), 503);
  assert.equal(rows[0].path, FILM);
});
