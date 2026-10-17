// G8L-211 P-STATIC (F128, F129, F175-F178): the actual dashboard.mjs serveFile, sliced and run
// against a counting filesystem over temp fixtures. Offline: no database or runtime; one test opens a
// loopback listener on an ephemeral port to check the real keep-alive socket.
// Memory: every fixture is <= 64 KiB and the cache caps are KiB-sized, so a broken cap or range
// fails on a few hundred KiB of input. Bodies are compared with Buffer.equals, never deepEqual:
// a failing deepEqual on a Buffer inspects every byte and diffs them (the 2026-10-18 16.7 GB run).
// Run alone with: node --max-old-space-size=2048 scripts/test-g211-static-cache.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, afterEach, before, test } from 'node:test';
import { Readable } from 'node:stream';
import { Agent, createServer, get } from 'node:http';
import { once } from 'node:events';
import { captureResponse, countingDisk, loadServeFile, request } from './lib/g211-static-harness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const KiB = 1024;
const TIMEOUT = { timeout: 20_000 };
const RSS_LIMIT = 512 * 1024 * KiB;
let fixtures, webRoot, publicRoot;
const film = Buffer.alloc(24 * KiB); // under the 32 KiB per-file cap: cached
for (let i = 0; i < film.length; i++) film[i] = i % 251;
const bigFilm = Buffer.alloc(64 * KiB); // over the per-file cap: streamed
for (let i = 0; i < bigFilm.length; i++) bigFilm[i] = (i * 7) % 253;
const bigJson = Buffer.alloc(40 * KiB, 32);
const MANY = 200, MANY_BYTES = KiB;
const hashedBytes = Buffer.from('console.log("hashed");\n');
const hashedName = `/item-names.${sha(hashedBytes).slice(0, 12)}.js`;

function sameBytes(actual, expected, label = '') {
  assert.ok(Buffer.isBuffer(actual) && actual.equals(expected),
    `${label} body ${actual?.length ?? 'none'} B differs from the expected ${expected.length} B`);
}

before(async () => {
  fixtures = await mkdtemp(join(tmpdir(), 'g211-static-'));
  webRoot = join(fixtures, 'web'); publicRoot = join(fixtures, 'public');
  await mkdir(join(webRoot, 'admin'), { recursive: true });
  await mkdir(join(webRoot, 'many'), { recursive: true });
  await mkdir(join(publicRoot, 'ro/data/maps'), { recursive: true });
  await mkdir(join(publicRoot, 'ro/client/ui'), { recursive: true });
  await writeFile(join(webRoot, 'index.html'), '<html data-pets-enabled="false"><body>home</body></html>');
  await writeFile(join(webRoot, 'app.js'), 'console.log("app");\n');
  await writeFile(join(webRoot, 'styles.css'), 'body{color:red}\n');
  await writeFile(join(webRoot, 'icon.png'), Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  await writeFile(join(webRoot, 'admin/server-ops.js'), 'admin();\n');
  await writeFile(join(webRoot, 'film.mp4'), film);
  await writeFile(join(webRoot, 'big-film.mp4'), bigFilm);
  await writeFile(join(webRoot, 'big.json'), bigJson);
  for (let i = 0; i < MANY; i++) await writeFile(join(webRoot, `many/f${i}.js`), Buffer.alloc(MANY_BYTES, 48 + (i % 10)));
  await writeFile(join(webRoot, hashedName.slice(1)), hashedBytes);
  await writeFile(join(webRoot, 'wrong.0123456789ab.js'), 'not the hash\n');
  await writeFile(join(publicRoot, 'ro/data/maps/prontera.json'), '{"map":"prontera"}');
  await writeFile(join(publicRoot, 'ro/client/ui/a.png'), Buffer.from([1, 2, 3]));
});
after(async () => { await rm(fixtures, { recursive: true, force: true }); });
// Tripwire: the whole file works on well under 1 MiB of fixtures.
afterEach(() => {
  const rss = process.memoryUsage().rss;
  assert.ok(rss < RSS_LIMIT, `rss ${Math.round(rss / KiB / KiB)} MiB over the ${RSS_LIMIT / KiB / KiB} MiB test bound`);
});

async function harness(cacheOptions = {}) {
  const disk = countingDisk();
  const clock = { now: 1_000_000 };
  const loaded = await loadServeFile({ source, root, webRoot, publicRoot, disk,
    cacheOptions: { maxBytes: 48 * KiB, maxEntryBytes: 32 * KiB, revalidateMs: 1000, now: () => clock.now, ...cacheOptions } });
  return { ...loaded, disk, clock };
}
const reads = disk => disk.readFile + disk.streams;

test('same file twice reads the disk once; both responses carry the same bytes and validators', TIMEOUT, async () => {
  const { serve, disk } = await harness();
  const first = await request(serve, '/app.js');
  const second = await request(serve, '/app.js');
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  sameBytes(second.body, first.body);
  assert.equal(reads(disk), 1, 'second request must not touch the disk');
  assert.equal(first.headers.etag, `"${sha(first.body)}"`);
  assert.match(first.headers['last-modified'], /GMT$/);
  assert.equal(first.headers['content-length'], first.body.length);
  assert.equal(first.headers['cache-control'], 'public, max-age=300, must-revalidate');
  assert.equal(first.headers['x-content-type-options'], 'nosniff');
});

test('dashboard restart storm: 200 concurrent cold requests for one file share one disk read', TIMEOUT, async () => {
  const { serve, disk } = await harness();
  const results = await Promise.all(Array.from({ length: 200 }, () => request(serve, '/styles.css')));
  assert.ok(results.every(result => result.status === 200 && result.body.toString() === 'body{color:red}\n'));
  assert.equal(reads(disk), 1);
  assert.ok(disk.stat <= 1, `stat calls ${disk.stat}`);
});

test('invalidation: unchanged within the window costs 0 syscalls; a changed file is re-read once after it', TIMEOUT, async () => {
  const { serve, disk, clock } = await harness();
  const path = join(webRoot, 'mutable.js');
  await writeFile(path, 'v1();\n'); await utimes(path, 1_700_000_000, 1_700_000_000);
  const v1 = await request(serve, '/mutable.js');
  disk.reset();
  clock.now += 500;
  assert.equal((await request(serve, '/mutable.js')).headers.etag, v1.headers.etag);
  assert.equal(disk.stat + reads(disk), 0, 'inside the revalidation window nothing touches the disk');
  await writeFile(path, 'v2 changed();\n'); await utimes(path, 1_700_000_100, 1_700_000_100);
  clock.now += 1000;
  const v2 = await request(serve, '/mutable.js');
  assert.equal(v2.body.toString(), 'v2 changed();\n');
  assert.notEqual(v2.headers.etag, v1.headers.etag);
  assert.equal(reads(disk), 1);
  disk.reset(); clock.now += 1000;
  await request(serve, '/mutable.js');
  assert.equal(reads(disk), 0, 'unchanged mtime/size after the window: stat only, no read');
  assert.equal(disk.stat, 1);
  await rm(path); clock.now += 1000;
  assert.equal((await request(serve, '/mutable.js')).handled, false, 'a deleted file is not served from memory');
});

test('memory is bounded: total cached bytes stay under the cap; files over the per-file cap are streamed', TIMEOUT, async () => {
  const { serve, disk, staticFiles } = await harness({ maxBytes: 32 * KiB, maxEntryBytes: 32 * KiB });
  for (const path of ['/film.mp4', '/app.js', '/styles.css', '/icon.png']) await request(serve, path);
  await request(serve, '/film.mp4', { range: 'bytes=0-9' });
  assert.ok(staticFiles.stats().bytes <= 32 * KiB);
  const big = await request(serve, '/big.json');
  assert.equal(big.status, 200); sameBytes(big.body, bigJson, '/big.json');
  assert.ok(staticFiles.stats().bytes <= 32 * KiB, `cached ${staticFiles.stats().bytes}`);
  disk.reset();
  await request(serve, '/big.json');
  assert.equal(disk.readFile, 0, 'an over-cap file is never read whole into memory');
  assert.equal(disk.streams, 1);
  // Least recently used goes first: refill past the cap and the oldest entry is the one dropped.
  const { serve: serve2, disk: disk2, staticFiles: files2 } = await harness({ maxBytes: film.length + 30, maxEntryBytes: 32 * KiB });
  await request(serve2, '/app.js'); await request(serve2, '/styles.css');
  await request(serve2, '/app.js');
  await request(serve2, '/film.mp4', { range: 'bytes=0-0' });
  assert.ok(files2.stats().bytes <= film.length + 30); // app.js 20 B + styles.css 16 B + film > cap
  disk2.reset();
  await request(serve2, '/app.js');
  assert.equal(reads(disk2), 0, 'recently used entry survives');
  await request(serve2, '/styles.css');
  assert.equal(reads(disk2), 1, 'least recently used entry was evicted');
});

test('memory is bounded over many files: 200 x 1 KiB through a 16 KiB cap keeps at most 16 KiB', TIMEOUT, async () => {
  const cap = 16 * KiB;
  const { serve, staticFiles } = await harness({ maxBytes: cap, maxEntryBytes: 4 * KiB });
  for (let i = 0; i < MANY; i++) {
    const result = await request(serve, `/many/f${i}.js`);
    assert.equal(result.status, 200); assert.equal(result.body.length, MANY_BYTES);
    assert.ok(staticFiles.stats().bytes <= cap, `after ${i + 1} files cached ${staticFiles.stats().bytes} B > ${cap} B`);
  }
  assert.ok(staticFiles.stats().entries <= cap / MANY_BYTES, `entries ${staticFiles.stats().entries}`);
});

test('film Range: cached film never re-read per range; over-cap film streams only the requested bytes', TIMEOUT, async () => {
  const { serve, disk } = await harness();
  for (let i = 0; i < 6; i++) {
    const start = i * 4000;
    const result = await request(serve, '/film.mp4', { range: `bytes=${start}-${start + 99}` });
    assert.equal(result.status, 206);
    assert.equal(result.headers['content-range'], `bytes ${start}-${start + 99}/${film.length}`);
    assert.equal(result.headers['content-length'], 100);
    sameBytes(result.body, film.subarray(start, start + 100), `range ${start}`);
  }
  assert.equal(reads(disk), 1, 'six ranges, one read');
  disk.reset();
  const ranged = await request(serve, '/big-film.mp4', { range: 'bytes=1000-1999' });
  assert.equal(ranged.status, 206);
  sameBytes(ranged.body, bigFilm.subarray(1000, 2000), 'big-film range');
  assert.equal(disk.readFile, 0, 'Range request must not read the whole film');
  assert.equal(disk.streamBytes, 1000, 'only the requested bytes come off the disk');
  const suffix = await request(serve, '/big-film.mp4', { range: 'bytes=-10' });
  assert.equal(suffix.status, 206); sameBytes(suffix.body, bigFilm.subarray(bigFilm.length - 10), 'suffix');
  const whole = await request(serve, '/big-film.mp4');
  assert.equal(whole.status, 200); sameBytes(whole.body, bigFilm, 'whole big-film');
  assert.equal(whole.headers['accept-ranges'], 'bytes');
  const unsatisfiable = await request(serve, '/film.mp4', { range: `bytes=${film.length}-` });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers['content-range'], `bytes */${film.length}`);
  const head = await request(serve, '/film.mp4', { range: 'bytes=0-9' }, 'HEAD');
  assert.equal(head.body?.length, undefined);
});

test('conditional GET: ETag and Last-Modified answer 304 without a body; admin stays no-store', TIMEOUT, async () => {
  const { serve } = await harness();
  for (const path of ['/app.js', '/icon.png', '/ro/client/ui/a.png', '/ro/data/maps/prontera.json', '/film.mp4']) {
    const first = await request(serve, path);
    assert.ok(first.headers.etag, path);
    const byTag = await request(serve, path, { 'if-none-match': `"x", ${first.headers.etag}` });
    assert.equal(byTag.status, 304, path); assert.equal(byTag.body?.length, undefined);
    const byWeakTag = await request(serve, path, { 'if-none-match': 'W/' + first.headers.etag });
    assert.equal(byWeakTag.status, 304, path);
    const byDate = await request(serve, path, { 'if-modified-since': first.headers['last-modified'] });
    assert.equal(byDate.status, 304, path);
    assert.equal((await request(serve, path, { 'if-none-match': '"other"' })).status, 200, path);
  }
  const admin = await request(serve, '/admin/server-ops.js', {}, 'GET', { actor: { id: 1 } });
  assert.equal(admin.status, 200);
  assert.equal(admin.headers['cache-control'], 'no-store'); assert.equal(admin.headers.etag, undefined);
  assert.equal((await request(serve, '/admin/server-ops.js', { 'if-none-match': '*' }, 'GET', { actor: { id: 1 } })).status, 200);
  assert.equal((await request(serve, '/admin/server-ops.js')).handled, false);
});

test('HTML short cache: revalidate every time (no-cache + ETag), pets flag applied once and kept in the tag', TIMEOUT, async () => {
  const { serve, disk } = await harness();
  const page = await request(serve, '/');
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.match(page.body.toString(), new RegExp(`data-pets-enabled="${process.env.G8L_PETS_ENABLED === '1'}"`));
  assert.equal(page.headers.etag, `"${sha(page.body)}"`);
  assert.equal(page.headers['last-modified'], undefined, 'transformed bytes are validated by ETag only');
  assert.equal((await request(serve, '/index.html', { 'if-none-match': page.headers.etag })).status, 304);
  assert.equal(reads(disk), 1);
});

test('content-hashed names get long immutable caching only when the name matches the bytes', TIMEOUT, async () => {
  const { serve } = await harness();
  const hashed = await request(serve, hashedName);
  assert.equal(hashed.headers['cache-control'], 'public, max-age=31536000, immutable');
  const wrong = await request(serve, '/wrong.0123456789ab.js');
  assert.equal(wrong.headers['cache-control'], 'public, max-age=300, must-revalidate');
  assert.ok(!/immutable/.test((await request(serve, '/film.mp4')).headers['cache-control']));
});

test('missing files fall through to the runtime map field and are not cached', TIMEOUT, async () => {
  const { serve, runtimeMapFields, staticFiles } = await harness();
  assert.equal((await request(serve, '/ro/maps/nowhere.fld2.bin')).handled, false);
  assert.deepEqual(runtimeMapFields, ['/ro/maps/nowhere.fld2.bin']);
  assert.equal(staticFiles.stats().entries, 0);
  assert.equal((await request(serve, '/../outside.js')).handled, false);
});

test('F175/F176 production item-drop overrides and F177 service-entry media are served from the cache', TIMEOUT, async () => {
  // The real production override is ~540 KiB (a repo file, not a growing input): give it a 1 MiB cap.
  const { serve, disk } = await harness({ maxBytes: KiB * KiB, maxEntryBytes: KiB * KiB });
  for (const path of ['/rainbow-item-search.js', '/ro/data/rainbow-item-drops.json']) {
    const first = await request(serve, path);
    const second = await request(serve, path);
    assert.equal(first.status, 200, path); sameBytes(second.body, first.body, path);
  }
  assert.equal(reads(disk), 2);
  // Jensen-style hashed media: serveServiceEntryMedia answers from the cached bytes.
  const jensen = Buffer.from('jensen poster bytes');
  const name = `assets/ui-themes/kafra/JENSEN/jensen-a.${sha(jensen).slice(0, 16)}.jpg`;
  await mkdir(dirname(join(webRoot, name)), { recursive: true });
  await writeFile(join(webRoot, name), jensen);
  disk.reset();
  for (let i = 0; i < 3; i++) {
    const result = await request(serve, '/' + name);
    assert.equal(result.status, 200); sameBytes(result.body, jensen, name);
    assert.equal(result.headers['cache-control'], 'public, max-age=31536000, immutable');
  }
  assert.equal(reads(disk), 1);
});

test('review fixes: If-Range is a strong comparison; Admin is no-store in any letter case', TIMEOUT, async () => {
  const { serve } = await harness();
  const big = await request(serve, '/big-film.mp4');
  assert.match(big.headers.etag, /^W\//);
  const weak = await request(serve, '/big-film.mp4', { range: 'bytes=0-9', 'if-range': big.headers.etag });
  assert.equal(weak.status, 200, 'a weak validator never satisfies If-Range');
  const cached = await request(serve, '/film.mp4');
  const strong = await request(serve, '/film.mp4', { range: 'bytes=0-9', 'if-range': cached.headers.etag });
  assert.equal(strong.status, 206);
  assert.equal((await request(serve, '/film.mp4', { range: 'bytes=0-9', 'if-range': '"stale"' })).status, 200);
  const { serveStaticContent, fileFromBytes } = await import('../ops/ro-stack/dashboard/static-content.mjs');
  for (const path of ['/ADMIN/server-ops.js', '/Admin/x.html']) {
    const result = captureResponse();
    serveStaticContent(path, fileFromBytes(path, Buffer.from('x')), result, { method: 'GET', headers: {} }, {}, {});
    assert.equal(result.headers['cache-control'], 'no-store', path); assert.equal(result.headers.etag, undefined);
  }
});

test('review fixes: a streamed file that comes up short closes the real keep-alive socket and leaves a trace', TIMEOUT, async () => {
  // A real http.Server: Node detaches the socket on 'finish', so a destroy after pipeline's callback is too late.
  const { serveStaticContent } = await import('../ops/ro-stack/dashboard/static-content.mjs');
  const warnings = [], warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  let serverSocket;
  const server = createServer((req, res) => {
    const file = { target: '/x/big.json', content: null, size: 100, etag: 'W/"64-1"', lastModified: null, mtimeMs: 1,
      immutable: false, stream: () => Readable.from([Buffer.alloc(10)]) };
    serveStaticContent('/big.json', file, res, req, {}, {});
  });
  server.keepAliveTimeout = 60_000;
  server.on('connection', socket => { serverSocket = socket; });
  const agent = new Agent({ keepAlive: true });
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const outcome = await new Promise(resolve => {
      const timer = setTimeout(() => resolve('still open'), 1500); // bounded: a correct server closes at once
      const done = value => { clearTimeout(timer); resolve(value); };
      get({ host: '127.0.0.1', port: server.address().port, path: '/big.json', agent }, res => {
        assert.equal(res.headers['content-length'], '100');
        res.on('data', () => {});
        res.on('end', () => done('complete'));
        res.on('aborted', () => done('closed')); res.on('error', () => done('closed'));
      }).on('error', () => done('closed'));
    });
    assert.equal(outcome, 'closed', 'a short body must close the connection, not leave it for keep-alive reuse');
    assert.equal(serverSocket.destroyed, true);
    assert.ok(warnings.some(line => line.includes('G211_STATIC_STREAM_SHORT') && line.includes('/x/big.json')), warnings.join('\n'));
  } finally {
    console.warn = warn; agent.destroy(); server.closeAllConnections(); server.close();
  }
});

test('review fixes: a client that goes away mid-stream is not reported as a short file', TIMEOUT, async () => {
  const { serveStaticContent } = await import('../ops/ro-stack/dashboard/static-content.mjs');
  const warnings = [], warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const source = new Readable({ read() {} });
    source.push(Buffer.alloc(10));
    const file = { target: '/x/film.mp4', content: null, size: 100, etag: 'W/"64-1"', lastModified: null, mtimeMs: 1,
      immutable: false, stream: () => source };
    const response = captureResponse();
    serveStaticContent('/film.mp4', file, response, { method: 'GET', headers: {} }, {}, {});
    await new Promise(resolve => setImmediate(resolve));
    response.destroy(); // the browser closed the tab
    await response.done;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(source.destroyed, true, 'the file stream is released');
    assert.deepEqual(warnings, []);
  } finally { console.warn = warn; }
});

test('review fixes: every NTFS spelling of /admin/ goes through the admin gate and stays no-store', TIMEOUT, async () => {
  const { isAdminPath } = await import('../ops/ro-stack/dashboard/static-content.mjs');
  const spellings = ['/admin/server-ops.js', '/ADMIN/server-ops.js', '/Admin/server-ops.js', '/admin./server-ops.js',
    '/admin. ./server-ops.js', '/admin /server-ops.js', '/admin::$INDEX_ALLOCATION/server-ops.js'];
  for (const path of spellings) assert.equal(isAdminPath?.(path), true, path);
  for (const path of ['/', '/app.js', '/administrator/x.js', '/ro/admin/x.js', '/assets/admin/x.js']) assert.equal(isAdminPath(path), false, path);
  const { serve } = await harness();
  for (const path of spellings) {
    assert.equal((await request(serve, path)).handled, false, `${path} without the admin host or an actor`);
    const actor = await request(serve, path, {}, 'GET', { actor: { id: 1 } });
    if (actor.handled) { assert.equal(actor.headers['cache-control'], 'no-store', path); assert.equal(actor.headers.etag, undefined, path); }
  }
  assert.equal((await request(serve, '/admin/server-ops.js', {}, 'GET', { actor: { id: 1 } })).status, 200);
});
