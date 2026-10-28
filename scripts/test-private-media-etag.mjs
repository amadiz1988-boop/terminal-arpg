// G8L-211 media3. Logged-in gacha and auction media answers Cache-Control: private, no-cache
// plus a strong ETag of the bytes. The bytes are hashed once before the first answer; a request
// only compares. RFC 9110 §13.1.2 weak comparison. Login is checked by the route before this runs.
import test from 'node:test';
import assert from 'node:assert/strict';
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
  return {dir, rows};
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

const routes = [
  {
    name: 'gacha',
    module: 'ops/ro-stack/gacha-media.mjs',
    record: 'docs/project-control/world-tree-gacha-v1-private-assets.json',
    source: GACHA_COPY,
    files: ['gods/manifest.json', 'exchange/manifest.json'],
    serve: (mod, req, res, relative, dir, files) => { if (files) mod.useGachaRecord(files); return mod.serveGachaMedia(req, res, relative, dir); },
    reads: mod => mod.privateMediaStats.hashes,
  },
  {
    name: 'auction',
    module: 'ops/ro-stack/auction-media.mjs',
    record: 'docs/project-control/world-tree-auction-v1-private-assets.json',
    source: AUCTION_COPY,
    files: ['manifest.json', 'films/sin-1-pride-poster.jpg'],
    serve: (mod, req, res, relative, dir, files) => { if (files) mod.useAuctionRecord(files); return mod.serveAuctionMedia(req, res, relative, dir); },
    reads: mod => mod.privateMediaStats.hashes,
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

  test(route.name + ': hashing happens once, not again on later requests', async t => {
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, route.files, route.source);
    mod.privateMediaStats.hashes = 0;
    const out = response();
    await route.serve(mod, request(), out, rows[0].path, dir);
    assert.equal(out.status, 200);
    const hashed = route.reads(mod);
    assert.equal(hashed, 1);
    for (let n = 0; n < 4; n++) {
      const again = response();
      const headers = n % 2 ? {'if-none-match': `"${rows[0].sha256}"`} : {};
      await route.serve(mod, request(headers), again, rows[0].path, dir);
      assert.ok(again.status === 200 || again.status === 304);
    }
    assert.equal(route.reads(mod), hashed);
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
    const mod = await fresh(route.module);
    const {dir, rows} = stage(t, route.record, [route.files[0]], route.source);
    const other = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(repo, '..'), 'private-media-etag-'));
    t.after(() => rmSync(other, {recursive: true, force: true}));
    const target = join(other, rows[0].path);
    mkdirSync(dirname(target), {recursive: true});
    const changed = Buffer.concat([readFileSync(join(dir, rows[0].path)), Buffer.from('-changed')]);
    writeFileSync(target, changed);
    const record = JSON.parse(readFileSync(join(repo, route.record), 'utf8'));
    const row = record.files.find(file => file.path === rows[0].path);
    const rewritten = {...row, bytes: changed.length, sha256: sha(changed)};
    const files = new Map(record.files.map(file => [file.path, file.path === row.path ? rewritten : file]));
    const out = response();
    await route.serve(mod, request(), out, rows[0].path, other, files);
    assert.equal(out.status, 200);
    assert.equal(out.headers.ETag, `"${rewritten.sha256}"`);
    assert.notEqual(out.headers.ETag, `"${rows[0].sha256}"`);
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
