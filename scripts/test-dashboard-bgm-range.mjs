// RFC 9110 byte ranges through the real public static route; only the unrelated DB is replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {copyDashboardStaticFixture} from '../tests/ops/dashboard-static-fixture.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const bytes = Buffer.from('0123456789abcdef');
const digest = createHash('sha256').update(bytes).digest('hex');
const hashed = `/assets/ui-themes/test/bgm.${digest.slice(0, 16)}.mp3`;
const badHash = '/assets/ui-themes/test/bgm.0000000000000000.mp3';
const plain = '/ro/client/bgm/range-fixture.mp3';
// tw-bgm R2: a client mp3 named by its content; the same 16 hex in upper case or outside /ro/client is not a content name.
const named = `/ro/client/bgm/tw.${digest.slice(0, 16)}.mp3`, namedUpper = `/ro/client/bgm/tu.${digest.slice(0, 16).toUpperCase()}.mp3`, namedMaps = `/ro/maps/tw.${digest.slice(0, 16)}.mp3`;
const spoken = `/ro/client/weather/board.${digest.slice(0, 16)}.ogg`; // 天氣主播、船上廣播：iPhone 直接播網址時一定先要一小段（206）
const paths = [hashed, badHash, '/assets/ui-themes/test/plain.mp3', '/other.mp3',
  '/ro/maps/test.mp3', '/ro/client/bgm/large.mp3', '/assets/ui-themes/test/plain.mp4', named, namedUpper, namedMaps, spoken];
let work, child, port;

test.before(async () => {
  work = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'bgm-range-'));
  const fixture = copyDashboardStaticFixture(root, work);
  const put = (file, content) => { mkdirSync(dirname(file), {recursive: true}); writeFileSync(file, content, {flag: 'wx'}); };
  put(join(work, 'public', plain), bytes);
  // bgm-loop R2: sfxpack keeps the client's own name (Korean), the fx pack its encoded spelling; a file that only a decoding past its folder would reach.
  put(join(work, 'public/ro/client/sfx/official/_hit_권총.wav'), Buffer.from('RIFF-gun'));
  put(join(work, 'public/ro/client/fx/%ec%9d%b4.wav'), Buffer.from('RIFF-fx'));
  put(join(work, 'public/ro/client/secret.wav'), Buffer.from('RIFF-secret'));
  put(join(work, 'public/ro/client/sfx/official/_hit_샷건.wav'), Buffer.from('RIFF-shotgun')); put(join(work, 'public/ro/client/sfx/official/_hit_샷건.wav.br'), Buffer.from('BR-shotgun'));
  for (const path of paths) put(join(path.startsWith('/ro/') ? join(work, 'public') : fixture.webRoot, path),
    path.endsWith('/large.mp3') ? Buffer.alloc(128 * 1024, 'x') : bytes);
  put(join(fixture.webRoot, 'service-media-manifest.json'), JSON.stringify({schemaVersion: 1, assets: [hashed, badHash].map(path => ({
    file: path.slice(1), sha256: digest, bytes: bytes.length, hashed: true, cache: 'public-immutable', type: 'audio/mpeg',
  }))}));
  const publication = join(work, 'publication.mjs');
  put(publication, `import {createDashboardStaticTarget as real} from ${JSON.stringify(new URL('../ops/ro-stack/dashboard-static-files.mjs', import.meta.url).href)};
import {join} from 'node:path';
export function createDashboardStaticTarget(webRoot) {
  const base = real(webRoot), key = p => process.platform === 'win32' ? p.toLowerCase() : p;
  const extra = new Map(${JSON.stringify(paths.filter(p => !p.startsWith('/ro/')))}.map(p => [key(join(webRoot,p)),join(webRoot,p)]));
  return target => base(target) ?? extra.get(key(target)) ?? null;
}`);
  const db = join(work, 'db.mjs'), hook = join(work, 'hooks.mjs');
  put(db, `export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},
    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}`);
  put(hook, `import {registerHooks, syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';
import promises from 'node:fs/promises';
const log = event => fs.appendFileSync(${JSON.stringify(join(work, 'fs-events.jsonl'))}, JSON.stringify(event)+'\\n');
const readFile = promises.readFile, createReadStream = fs.createReadStream, read = fs.read;
promises.readFile = function(path, ...args) {
  if (/\\.(mp3|mp4)$/i.test(String(path))) log({op:'readFile',path:String(path)});
  return readFile.call(this,path,...args);
};
fs.createReadStream = function(path, options = {}) {
  log({op:'stream',path:String(path),start:options.start,end:options.end});
  return createReadStream.call(this,path,{...options,fs:{...fs,read(fd,buffer,offset,length,position,callback) {
    read(fd,buffer,offset,length,position,(error,n,...rest) => {
      log({op:'read',path:String(path),position,bytes:n}); callback(error,n,...rest);
    });
  }}});
};
syncBuiltinESMExports();
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-static-files.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(publication).href)}, shortCircuit: true};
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

const call = (headers = {}, method = 'GET', path = plain) => new Promise((done, fail) => {
  const req = request({host: '127.0.0.1', port, path, method, headers}, res => {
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

const events = () => {
  try { return readFileSync(join(work, 'fs-events.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
};

test('startup-verified MP3 keeps immutable and its original strong ETag', {timeout: 30_000}, async () => {
  const response = await call({}, 'GET', hashed);
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(response.headers.etag, `"${digest}"`);
  assert.deepEqual(response.body, bytes);
});

test('MP3 If-None-Match wins over Range and returns 304 without disk reads', {timeout: 30_000}, async () => {
  for (const tag of [`"${digest}"`, `"other", W/"${digest}"`, '*']) {
    for (const method of ['GET', 'HEAD']) {
      const before = events().length;
      const response = await call({'if-none-match': tag, range: 'bytes=2-5'}, method, hashed);
      assert.equal(response.status, 304);
      assert.equal(response.headers.etag, `"${digest}"`);
      assert.equal(response.headers['content-length'], undefined);
      assert.equal(response.headers['content-range'], undefined);
      assert.equal(response.body.length, 0);
      assert.deepEqual(events().slice(before), []);
    }
  }
});

for (const [path, cache] of [[plain, 'public, max-age=3600'],
  ['/ro/maps/test.mp3', 'no-store'], ['/other.mp3', 'no-store'],
  [badHash, 'public, max-age=86400'], ['/assets/ui-themes/test/plain.mp3', 'public, max-age=86400']]) {
  test(`${path} retains its original cache policy, without an invented ETag`, {timeout: 30_000}, async () => {
    for (const headers of [{}, {range: 'bytes=2-5'}, {range: 'bytes=99-'}]) {
      const response = await call(headers, 'GET', path);
      assert.equal(response.status, headers.range === 'bytes=99-' ? 416 : headers.range ? 206 : 200);
      assert.equal(response.headers['cache-control'], cache);
      assert.equal(response.headers.etag, undefined);
    }
  });
}

for (const path of [plain, hashed, '/ro/client/bgm/large.mp3', '/assets/ui-themes/test/plain.mp4']) {
  test(`${path} Range streams only four requested bytes, not readFile or a whole-file stream`, {timeout: 30_000}, async () => {
    const before = events().length;
    const response = await call({range: 'bytes=2-5'}, 'GET', path);
    assert.equal(response.status, 206);
    assert.equal(response.headers['content-length'], '4');
    assert.equal(response.body.toString(), path.endsWith('/large.mp3') ? 'xxxx' : '2345');
    if (path === hashed) {
      assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(response.headers.etag, `"${digest}"`);
    }
    const observed = events().slice(before);
    assert.equal(observed.filter(e => e.op === 'readFile').length, 0);
    const streams = observed.filter(e => e.op === 'stream');
    assert.equal(streams.length, 1);
    assert.equal(streams[0].start, 2);
    assert.equal(streams[0].end, 5);
    const reads = observed.filter(e => e.op === 'read');
    assert.equal(reads.reduce((sum, e) => sum + e.bytes, 0), 4);
    assert.equal(reads[0].position, 2);
    console.log(`STREAM_EVIDENCE ${path} file=${path.endsWith('/large.mp3') ? 131072 : 16} readFile=0 stream=1 offsets=2..5 bytesRead=4`);
  });
}

for (const [headers, method, status] of [[{}, 'HEAD', 200], [{range:'bytes=99-'}, 'GET', 416]]) {
  test(`MP3 ${status}/${method} opens no stream`, {timeout: 30_000}, async () => {
    const before = events().length;
    const response = await call(headers, method, hashed);
    assert.equal(response.status, status);
    assert.equal(response.body.length, 0);
    assert.deepEqual(events().slice(before), []);
  });
}

// bgm-loop R2: the Tokyo log had /ro/client/sfx/official/_hit_%EA%B6%8C%EC%B4%9D.wav 404 49 times (the file is deployed under its Korean name).
for (const [path, status, body, encoding] of [
  ['/ro/client/sfx/official/_hit_%EA%B6%8C%EC%B4%9D.wav', 200, 'RIFF-gun'], // the browser's encoding of the Korean name
  ['/ro/client/sfx/official/_hit_%ea%b6%8c%ec%b4%9d.wav', 200, 'RIFF-gun'],
  ['/ro/client/fx/%ec%9d%b4.wav', 200, 'RIFF-fx'], // the fx pack's file is its encoded spelling: found as it is, as before
  ['/ro/client/secret.wav', 200, 'RIFF-secret'], // (the file is there)
  ['/ro/client/sfx/official/%2E%2E%2F%2E%2E%2Fsecret.wav', 404, null], // one decoding may not leave the folder
  ['/ro/client/sfx/official/%5C..%5C..%5Csecret.wav', 404, null], // nor by a backslash
  ['/ro/client/%2573ecret.wav', 404, null], // a name is decoded once, never twice
  ['/ro/client/sfx/official/_hit_%EC%83%B7%EA%B1%B4.wav', 200, 'BR-shotgun', 'br'], // its deployed .br, as for an ASCII name
  ['/ro/client/sfx/official/_hit_%EC%83%B7%EA%B1%B4.wav', 200, 'RIFF-shotgun'],
  ['/ro/client/sfx/official/_hit_%EA%B6%8C%EC%B4.wav', 404, null], // a malformed escape is not found, not an error
]) test(`client file ${path} ${encoding ?? ''} answers ${status}`, {timeout: 30_000}, async () => {
  const response = await call(encoding ? {'accept-encoding': encoding} : {}, 'GET', path);
  assert.equal(response.status, status);
  if (body) assert.equal(response.body.toString(), body);
  assert.equal(response.headers['content-encoding'], encoding);
});

// tw-bgm R2 (12/08: 253 requests for one mp3 in a minute; no ETag or Last-Modified reached play.g8land.com, and Chromium keeps a media range only
// under a validator). A content-named client mp3: immutable and its name hash as ETag; every mp3: Last-Modified, so a reload revalidates to 304.
test('content-named client MP3 is immutable with its name hash as strong ETag, on 200, 206 and HEAD', {timeout: 30_000}, async () => {
  for (const [headers, method, status] of [[{}, 'GET', 200], [{range: 'bytes=2-5'}, 'GET', 206], [{}, 'HEAD', 200]]) {
    const response = await call(headers, method, named);
    assert.equal(response.status, status);
    assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(response.headers.etag, `"${digest.slice(0, 16)}"`);
    assert.match(response.headers['last-modified'], / GMT$/);
  }
});

test('content-named OGG answers a byte range with 206, its type and its name hash', {timeout: 30_000}, async () => {
  const response = await call({range: 'bytes=2-5'}, 'GET', spoken);
  assert.deepEqual([response.status, response.headers['content-type'], response.headers['content-range'], response.headers['content-length'], response.headers.etag, response.body.toString()],
    [206, 'audio/ogg', 'bytes 2-5/16', '4', `"${digest.slice(0, 16)}"`, '2345']);
});

test('content-named MP3 If-None-Match beats Range: 304 without disk reads; another tag streams', {timeout: 30_000}, async () => {
  for (const tag of [`"${digest.slice(0, 16)}"`, `W/"${digest.slice(0, 16)}"`, `"x", "${digest.slice(0, 16)}"`, '*']) {
    const before = events().length;
    const response = await call({'if-none-match': tag, range: 'bytes=2-5'}, 'GET', named);
    assert.equal(response.status, 304, tag);
    assert.equal(response.headers.etag, `"${digest.slice(0, 16)}"`);
    assert.equal(response.body.length, 0);
    assert.deepEqual(events().slice(before), []);
  }
  for (const tag of ['"other"', `"${digest.slice(0, 15)}"`, '']) {
    const response = await call({'if-none-match': tag, range: 'bytes=2-5', 'if-modified-since': 'Fri, 01 Jan 2100 00:00:00 GMT'}, 'GET', named);
    assert.equal(response.status, tag ? 206 : 304, `tag ${tag}`); // a present If-None-Match decides alone; an empty one is absent
  }
});

test('content-named MP3 If-Range: its ETag resumes the range, anything else gets the whole file', {timeout: 30_000}, async () => {
  const same = await call({range: 'bytes=2-5', 'if-range': `"${digest.slice(0, 16)}"`}, 'GET', named);
  assert.equal(same.status, 206); assert.equal(same.body.toString(), '2345');
  for (const ifRange of ['"other"', `W/"${digest.slice(0, 16)}"`, 'Fri, 01 Jan 2100 00:00:00 GMT']) {
    const other = await call({range: 'bytes=2-5', 'if-range': ifRange}, 'GET', named);
    assert.equal(other.status, 200, ifRange); assert.deepEqual(other.body, bytes);
  }
});

for (const [path, cache] of [[namedUpper, 'public, max-age=3600'], [namedMaps, 'no-store']])
  test(`${path} is not a content name: its own cache policy, no ETag`, {timeout: 30_000}, async () => {
    const response = await call({range: 'bytes=2-5'}, 'GET', path);
    assert.equal(response.status, 206);
    assert.equal(response.headers['cache-control'], cache);
    assert.equal(response.headers.etag, undefined);
  });

test('plain MP3 Last-Modified revalidates: If-Modified-Since at or after it is 304, before it or unparsable streams', {timeout: 30_000}, async () => {
  const first = await call({range: 'bytes=2-5'});
  const modified = first.headers['last-modified'];
  assert.match(modified, /^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/);
  const at = Date.parse(modified);
  for (const [since, status] of [[modified, 304], [new Date(at + 1000).toUTCString(), 304], [new Date(at - 1000).toUTCString(), 206], ['nonsense', 206], ['', 206]]) {
    const before = events().length;
    const response = await call({'if-modified-since': since, range: 'bytes=2-5'});
    assert.equal(response.status, status, since);
    assert.equal(response.headers['last-modified'], modified);
    if (status === 304) { assert.equal(response.body.length, 0); assert.deepEqual(events().slice(before), []); }
  }
  // If-None-Match present: If-Modified-Since is ignored (RFC 9110 13.2.2), and a plain mp3 has no ETag to match.
  assert.equal((await call({'if-none-match': '*', 'if-modified-since': modified, range: 'bytes=2-5'})).status, 206);
});

test('plain MP3 If-Range by date: its Last-Modified resumes, another date or a tag gets the whole file', {timeout: 30_000}, async () => {
  const modified = (await call({}, 'HEAD')).headers['last-modified'];
  const same = await call({range: 'bytes=2-5', 'if-range': modified});
  assert.equal(same.status, 206);
  for (const ifRange of [new Date(Date.parse(modified) + 1000).toUTCString(), '"tag"']) {
    const other = await call({range: 'bytes=2-5', 'if-range': ifRange});
    assert.equal(other.status, 200, ifRange); assert.deepEqual(other.body, bytes);
  }
});
