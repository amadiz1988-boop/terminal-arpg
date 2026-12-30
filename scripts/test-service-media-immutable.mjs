// G8L-211 media4: listed service media gets "public, immutable" + a strong ETag only after its bytes matched
// the manifest hash once at startup. Offline: synthetic bytes in a temp folder, a fresh module instance per case.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {syncBuiltinESMExports} from 'node:module';
import {readFile, stat} from 'node:fs/promises';
import {createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {dirname, extname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const moduleUrl = new URL('../ops/ro-stack/dashboard/service-entry-media-http.mjs', import.meta.url).href;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
let instance = 0;
const load = () => import(moduleUrl + '?case=' + ++instance);
const IMMUTABLE = 'public, max-age=31536000, immutable';

function response() {
  const chunks = [];
  const out = new Writable({write(chunk, encoding, callback) { chunks.push(Buffer.from(chunk)); this.body = Buffer.concat(chunks); callback(); }});
  out.writeHead = function(status, headers) { this.status = status; this.headers = headers; };
  return out;
}
function serve(mod, name, bytes, headers = {}, method = 'GET') {
  const out = response();
  const handled = mod.serveServiceEntryMedia('/' + name, bytes, out, {method, headers});
  return {handled, out};
}
// One folder of synthetic media + a manifest row per file, the way the server reads them at startup.
function fixture(t, files) {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-immutable-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const rows = files.map(({name, bytes, onDisk = bytes, row = {}}) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, onDisk);
    return {file: name, sha256: sha(bytes), bytes: bytes.length, type: 'video/mp4', cache: 'public-immutable', hashed: true, ...row};
  });
  return {rows, read: file => readFileSync(join(dir, file))};
}
const film = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
const named = (bytes, len, ext = 'mp4', slot = 'slot') => `assets/ui-themes/test/${slot}.${sha(bytes).slice(0, len)}.${ext}`;

for (const len of [16, 12]) {
  test(`${len}-char hash name with matching bytes gets public immutable and a strong content ETag`, async t => {
    const name = named(film, len);
    const {rows, read} = fixture(t, [{name, bytes: film}]);
    const mod = await load();
    assert.equal(mod.verifyServiceMedia(rows, read), 1);
    const {handled, out} = serve(mod, name, film);
    assert.equal(handled, true);
    assert.equal(out.status, 200);
    assert.equal(out.headers['cache-control'], IMMUTABLE);
    assert.equal(out.headers.etag, `"${sha(film)}"`);
    assert.equal(out.headers['content-type'], 'video/mp4');
    assert.deepEqual(out.body, film);
  });

  test(`${len}-char hash name with wrong bytes is not immutable and logs one line`, async t => {
    const bytes = Buffer.from('recorded film bytes');
    const name = named(bytes, len);
    const {rows, read} = fixture(t, [{name, bytes, onDisk: Buffer.from('some other film bytes')}]);
    const mod = await load(), lines = [];
    assert.equal(mod.verifyServiceMedia(rows, read, line => lines.push(line)), 0);
    assert.equal(lines.length, 1);
    assert.match(lines[0], new RegExp('^SERVICE_MEDIA_NOT_IMMUTABLE ' + name.replaceAll('.', '\\.')));
    assert.equal(mod.isVerifiedServiceMedia('/' + name), false);
    // Current behaviour: the helper does not claim the file, so it never carries immutable or the manifest ETag.
    const {handled, out} = serve(mod, name, Buffer.from('some other film bytes'), {'if-none-match': `"${sha(bytes)}"`});
    assert.equal(handled, false);
    assert.equal(out.status, undefined);
  });
}

test('name hash that is not the content hash is rejected even when the manifest sha matches the bytes', async t => {
  const name = `assets/ui-themes/test/slot.${'0'.repeat(16)}.mp4`;
  const {rows, read} = fixture(t, [{name, bytes: film}]);
  const mod = await load(), lines = [];
  assert.equal(mod.verifyServiceMedia(rows, read, line => lines.push(line)), 0);
  assert.equal(lines.length, 1);
  assert.equal(serve(mod, name, film).handled, false);
});

test('size mismatch, unreadable file and unhashed name are rejected', async t => {
  const a = named(film, 16, 'mp4', 'a'), c = named(film, 16, 'mp4', 'c');
  const {rows, read} = fixture(t, [
    {name: a, bytes: film, row: {bytes: film.length + 1}},
    {name: 'assets/ui-themes/test/plain.mp4', bytes: film},
    {name: c, bytes: film},
  ]);
  rows.push({...rows[2], file: named(film, 16, 'mp4', 'gone')});
  const mod = await load(), lines = [];
  assert.equal(mod.verifyServiceMedia(rows, read, line => lines.push(line)), 1);
  assert.equal(lines.length, 3);
  assert.equal(mod.isVerifiedServiceMedia('/' + c), true);
});

test('If-None-Match with the strong ETag answers 304 without a body', async t => {
  const name = named(film, 16);
  const {rows, read} = fixture(t, [{name, bytes: film}]);
  const mod = await load();
  mod.verifyServiceMedia(rows, read);
  const etag = `"${sha(film)}"`;
  for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
    const {out} = serve(mod, name, film, {'if-none-match': header});
    assert.equal(out.status, 304, header);
    assert.equal(out.headers.etag, etag);
    assert.equal(out.headers['cache-control'], IMMUTABLE);
    assert.equal(out.headers['content-length'], undefined);
    assert.equal(out.body, undefined);
  }
  for (const header of ['"0000"', `"${sha(film).slice(0, 16)}"`, '']) assert.equal(serve(mod, name, film, {'if-none-match': header}).out.status, 200, header);
});

test('a file outside the manifest list is never immutable', async t => {
  const listed = named(film, 16, 'mp4', 'listed');
  const other = Buffer.from('another film with its own correct hash name');
  const stray = named(other, 16, 'mp4', 'stray');
  const unhashed = named(film, 16, 'mp4', 'unhashed');
  const noStore = named(film, 16, 'mp4', 'nostore');
  const {rows, read} = fixture(t, [
    {name: listed, bytes: film},
    {name: unhashed, bytes: film, row: {hashed: false}},
    {name: noStore, bytes: film, row: {cache: 'private-no-store'}},
  ]);
  const mod = await load();
  assert.equal(mod.verifyServiceMedia(rows, read), 1);
  // Same folder, same type, correct content hash in the name - but not a manifest row.
  for (const name of [stray, unhashed, noStore, 'assets/ui-themes/test/slot.' + sha(film).slice(0, 16) + '.mp3', listed.toUpperCase()]) {
    const bytes = name === stray ? other : film;
    const {handled, out} = serve(mod, name, bytes, {'if-none-match': `"${sha(bytes)}"`});
    assert.equal(handled, false, name);
    assert.equal(mod.isVerifiedServiceMedia('/' + name), false, name);
    assert.equal(out.headers, undefined);
  }
});

test('Range, If-Range and HEAD on a verified film keep their semantics', async t => {
  const name = named(film, 16);
  const {rows, read} = fixture(t, [{name, bytes: film}]);
  const mod = await load();
  mod.verifyServiceMedia(rows, read);
  const etag = `"${sha(film)}"`;
  let {out} = serve(mod, name, film, {range: 'bytes=0-3'});
  assert.equal(out.status, 206);
  assert.equal(out.headers['content-range'], `bytes 0-3/${film.length}`);
  assert.equal(out.headers['accept-ranges'], 'bytes');
  assert.equal(out.headers['cache-control'], IMMUTABLE);
  assert.equal(out.body.toString(), '0123');
  ({out} = serve(mod, name, film, {range: 'bytes=-4'}));
  assert.equal(out.body.toString(), 'wxyz');
  ({out} = serve(mod, name, film, {range: 'bytes=0-3', 'if-range': '"stale"'}));
  assert.equal(out.status, 200);
  ({out} = serve(mod, name, film, {range: 'bytes=0-3', 'if-range': etag}));
  assert.equal(out.status, 206);
  ({out} = serve(mod, name, film, {range: 'bytes=999-'}));
  assert.equal(out.status, 416);
  ({out} = serve(mod, name, film, {range: 'bytes=0-3'}, 'HEAD'));
  assert.equal(out.status, 200);
  assert.equal(out.body, undefined);
});

test('requests never hash: the digest count stays at the startup count', async t => {
  const names = [named(film, 16, 'mp4', 'a'), named(film, 12, 'mp4', 'b')];
  const {rows, read} = fixture(t, names.map(name => ({name, bytes: film})));
  const real = crypto.createHash;
  let calls = 0;
  crypto.createHash = (...args) => { calls++; return real(...args); };
  syncBuiltinESMExports();
  try {
    const mod = await load();
    mod.verifyServiceMedia(rows, read);
    assert.equal(calls, names.length, 'one digest per manifest row at startup');
    for (let i = 0; i < 25; i++) {
      for (const name of names) serve(mod, name, film, i % 2 ? {range: 'bytes=0-3'} : {});
      serve(mod, 'assets/ui-themes/test/not-listed.mp4', film);
    }
    assert.equal(calls, names.length, 'no digest while serving');
  } finally {
    crypto.createHash = real;
    syncBuiltinESMExports();
  }
});

test('the existing presentation caller of serveMediaRange(file, res, req) still gets 206 from disk', async t => {
  const source = readFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
  const start = source.indexOf('async function serveMediaRange(');
  const end = source.indexOf('\nfunction ', start);
  assert.ok(start > 0 && end > start);
  assert.ok(source.slice(start, start + 60).includes('serveMediaRange(target, response, request)'));
  const context = vm.createContext({readFile, stat, extname, createReadStream, pipeline, mime: {'.mp4': 'video/mp4'}, securityHeaders: {}});
  vm.runInContext(source.slice(start, end) + ';this.media=serveMediaRange;', context);
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'service-media-range-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(join(dir, 'f.mp4'), film);
  const out = response();
  await context.media(join(dir, 'f.mp4'), out, {headers: {range: 'bytes=0-3'}});
  assert.equal(out.status, 206);
  assert.equal(out.body.toString(), '0123');
});


test('NPC Ogg content-addressed clips use the dashboard Range handler', async t => {
  const { staticCacheControl } = await import('../ops/ro-stack/dashboard/static-content.mjs');
  const source = readFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
  const start = source.indexOf('async function serveMediaRange(');
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? resolve(root, '..'), 'npc-voice-range-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const pathname = '/ro/audio/npc-fixed/' + sha(film) + '.ogg';
  assert.equal(staticCacheControl(`/ro/data/town-tap.${sha(film)}.json`), IMMUTABLE); assert.notEqual(staticCacheControl('/ro/data/town-tap.json'), IMMUTABLE); // 隨語音包換的台詞檔
  const target = join(dir, pathname);
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, film);
  const ctx = vm.createContext({
    stat, extname, relative, createReadStream, pipeline, staticCacheControl,
    verifiedServiceMediaHeaders: () => null,
    publicRoot: dir, webRoot: join(dir, 'dashboard'), mime: {'.ogg': 'audio/ogg'}, securityHeaders: {},
  });
  vm.runInContext(source.slice(start, source.indexOf('\nfunction ', start)) + ';this.media=serveMediaRange;', ctx);
  const out = response();
  await ctx.media(target, out, {headers: {range: 'bytes=0-1'}});
  assert.equal(out.status, 206);
  assert.equal(out.headers['content-type'], 'audio/ogg');
  assert.equal(out.headers['accept-ranges'], 'bytes');
  assert.equal(out.headers['cache-control'], IMMUTABLE);
  assert.equal(out.headers.etag, '"' + sha(film) + '"');
  assert.equal(out.body.toString(), '01');
});
