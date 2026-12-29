// Execute the real static handler with an injected filesystem; no runtime or listener.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as fs from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import {productionItemDropFile} from '../ops/ro-stack/production-item-drop-files.mjs';
import {serveStaticContent} from '../ops/ro-stack/dashboard/static-content.mjs';
import {serveServiceEntryMedia, verifyServiceMedia, isVerifiedServiceMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = join(root, 'ops/ro-stack/dashboard');
const source = readFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const serve = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'serveFile');
const readerImport = ast.statements.find(node => ts.isImportDeclaration(node) &&
  node.importClause?.namedBindings?.elements?.some(item => item.name.text === 'readFile'));
const readerName = readerImport.importClause.namedBindings.elements.find(item => item.name.text === 'readFile');
const files = new Map(), reads = new Map();
globalThis.__staticCacheFs = {
  async readFile(path, options) {
    reads.set(path, (reads.get(path) ?? 0) + 1);
    const file = files.get(path);
    if (file) return options ? file.bytes.toString(typeof options === 'string' ? options : options.encoding) : Buffer.from(file.bytes);
    return fs.readFile(path, options);
  },
  async stat(path) {
    const file = files.get(path);
    return file ? {size: file.bytes.length, mtimeMs: file.version, ctimeMs: file.version} : fs.stat(path);
  },
};
const hook = registerHooks({resolve(specifier, context, next) {
  if (specifier === 'node:fs/promises') return {url: 'data:text/javascript,export const {readFile,stat}=globalThis.__staticCacheFs', shortCircuit: true};
  return next(specifier, context);
}});
const readerUrl = readerImport.moduleSpecifier.text.startsWith('.')
  ? new URL(readerImport.moduleSpecifier.text, new URL('../ops/ro-stack/dashboard.mjs', import.meta.url)).href
  : readerImport.moduleSpecifier.text;
const reader = (await import(readerUrl))[readerName.propertyName?.text ?? 'readFile'];
hook.deregister();
const context = vm.createContext({root, webRoot, publicRoot: join(root, 'public'), extname,
  readFile: reader, productionItemDropFile, safeTarget: (base, path) => join(base, path),
  isAdminSurfaceHost: () => false, adminActorFromRequest: () => null, securityHeaders: {},
  isVerifiedServiceMedia, serveServiceEntryMedia, serveStaticContent,
  serveRuntimeMapField: () => false, serveMediaRange: () => {throw Error('unexpected stream');},
  mime: {'.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8'},
});
vm.runInContext(serve.getText(ast) + '\nglobalThis.handler=serveFile;', context);
function response() {
  return {writeHead(status, headers) {this.status = status; this.headers = headers;}, end(bytes) {this.bytes = bytes;}};
}
async function request(path, headers = {}, method = 'GET') {
  const result = response();
  result.handled = await context.handler(path, result, {method, headers});
  return result;
}

for (const [flow, path] of [['F175', '/rainbow-item-search.js'], ['F176-json', '/ro/data/rainbow-item-drops.json'], ['F176-gz', '/ro/data/rainbow-item-drops.json.gz']]) {
  test(flow + ': 1000 successive requests reuse one readFile and preserve exact bytes', {timeout: 30000}, async () => {
    const target = productionItemDropFile(root, path) ?? join(root, 'public', path), expected = readFileSync(target);
    for (let i = 0; i < 1000; i++) {
      const result = await request(path);
      assert.equal(result.handled, true);
      assert.equal(result.status, 200);
      assert.deepEqual(result.bytes, expected);
    }
    assert.equal(reads.get(target), 1);
  });
}

const {createStaticFileReader, STATIC_CONTENT_LIMITS} = await import('../ops/ro-stack/static-file-content-cache.mjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
for (const [flow, prefix, extension] of [['F177', 'kafra/JENSEN/jensen-cachecheck', 'jpg'],
  ['F177-video', 'kafra/JENSEN/jensen-cachecheck', 'mp4'],
  ['F177-audio', 'kafra/JENSEN/jensen-cachecheck', 'wav'],
  ['F178', 'rainbow-bridge/heimdall-transfer', 'mp4'],
  ['F178-current-idle', 'rainbow-bridge/heim-musk-dall-idle', 'webp'],
  ['F178-current-backdrop', 'rainbow-bridge/heim-musk-dall-transfer-backdrop', 'webp'],
  ['F178-current-closeup', 'rainbow-bridge/heim-musk-dall-transfer-backdrop-closeup', 'webp']]) {
  test(flow + ': shared bytes retain the existing HTTP and Range contract', {timeout: 30000}, async () => {
    const bytes = Buffer.from([0, 255, 17, 99, 128, 16, 32, 64, 80, 7]);
    const sha256 = digest(bytes), hash = sha256.slice(0, flow.startsWith('F177') ? 16 : 12);
    const path = `/assets/ui-themes/${prefix}.${hash}.${extension}`, target = join(webRoot, path);
    files.set(target, {bytes, version: 1});
    verifyServiceMedia([{file: path.slice(1), hashed: true, cache: 'public-immutable', sha256, bytes: bytes.length,
      type: extension === 'mp4' ? 'video/mp4' : extension === 'wav' ? 'audio/wav' : extension === 'webp' ? 'image/webp' : 'image/jpeg'}], () => bytes);
    for (let i = 0; i < 1000; i++) {
      const actual = await request(path);
      assert.equal(actual.status, 200);
      assert.deepEqual(actual.bytes, bytes);
      assert.equal(actual.headers.etag, `"${sha256}"`);
    }
    assert.equal(reads.get(target), 1);
    for (const [headers, method] of [[{}, 'HEAD'], [{'if-none-match': `W/"${sha256}"`}, 'GET'],
      ...['bytes=2-5', 'bytes=-3', 'bytes=7-', 'bytes=99-', 'bytes=5-1', 'bytes=bad', 'bytes=0-1,4-5'].map(range => [{range}, 'GET']),
      [{range: 'bytes=2-5', 'if-range': '"stale"'}, 'GET']]) {
      const expected = response();
      serveServiceEntryMedia(path, bytes, expected, {headers, method});
      const actual = await request(path, headers, method);
      assert.equal(actual.status, expected.status);
      assert.deepEqual(actual.headers, expected.headers);
      assert.deepEqual(actual.bytes, expected.bytes);
    }
    if (extension === 'mp4') assert.deepEqual((await request(path, {range: 'bytes=2-5'})).bytes, Buffer.from([17, 99, 128, 16]));
    // Same length, new mtime: existing immutable admission semantics remain untouched, but bytes cannot be stale.
    const replacement = Buffer.from([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    files.set(target, {bytes: replacement, version: 2});
    assert.deepEqual((await request(path)).bytes, replacement);
    assert.equal(reads.get(target), 2);
    files.set(target, {bytes: Buffer.from([42, 43]), version: 2});
    assert.deepEqual((await request(path)).bytes, Buffer.from([42, 43]));
    assert.equal(reads.get(target), 3);
  });
}

test('F178: film above the production single-file ceiling keeps uncached byte-exact Range', {timeout: 30000}, async () => {
  const bytes = Buffer.alloc(STATIC_CONTENT_LIMITS.maxFileBytes + 1, 37);
  bytes[17] = 255;
  const sha256 = digest(bytes), path = `/assets/ui-themes/rainbow-bridge/heimdall-transfer.${sha256.slice(0, 12)}.mp4`;
  const target = join(webRoot, path);
  files.set(target, {bytes, version: 1});
  verifyServiceMedia([{file: path.slice(1), hashed: true, cache: 'public-immutable', sha256, bytes: bytes.length, type: 'video/mp4'}], () => bytes);
  for (let i = 0; i < 3; i++) {
    const actual = await request(path, {range: 'bytes=16-19'});
    assert.equal(actual.status, 206);
    assert.deepEqual(actual.bytes, Buffer.from([37, 255, 37, 37]));
  }
  assert.equal(reads.get(target), 3);
});

test('production reader bypasses private, unrelated and unverified files; admin gate still precedes IO', async () => {
  for (const path of [join(root, 'private-assets/gacha/private.webp'), join(webRoot, 'other.js'),
    join(webRoot, 'assets/ui-themes/rainbow-bridge/unverified.webp')]) {
    files.set(path, {bytes: Buffer.from('not-cacheable'), version: 1});
    await reader(path); await reader(path);
    assert.equal(reads.get(path), 2);
  }
  const admin = join(webRoot, 'admin/server-ops.js');
  assert.equal((await request('/admin/server-ops.js')).handled, false);
  assert.equal(reads.has(admin), false);
});

function fixture(limits = {}) {
  const data = new Map(), count = new Map();
  const set = (name, text, version = 1) => data.set(name, {bytes: Buffer.from(text), version});
  const read = createStaticFileReader({...limits,
    stat: async path => {
      const file = data.get(path);
      if (!file) throw Object.assign(Error('missing'), {code: 'ENOENT'});
      return {size: file.bytes.length, mtimeMs: file.version, ctimeMs: file.version};
    },
    readFile: async (path, options) => {
      count.set(path, (count.get(path) ?? 0) + 1);
      const file = data.get(path);
      if (!file) throw Error('missing');
      return options ? file.bytes.toString(options) : Buffer.from(file.bytes);
    },
  });
  return {read, set, data, count};
}

test('real file replacement invalidates on mtime and size without sleeps', async () => {
  const folder = await fs.mkdtemp(join(dirname(root), 'cache-fixture-'));
  const path = join(folder, 'content.bin');
  let calls = 0;
  const read = createStaticFileReader({stat: fs.stat, readFile: async path => {calls++; return fs.readFile(path);}});
  try {
    await fs.writeFile(path, 'old'); await fs.utimes(path, 1000000000, 1000000000);
    assert.deepEqual(await read(path), Buffer.from('old'));
    await fs.writeFile(path, 'new'); await fs.utimes(path, 1000000001, 1000000001);
    assert.deepEqual(await read(path), Buffer.from('new'));
    await fs.writeFile(path, 'longer'); await fs.utimes(path, 1000000001, 1000000001);
    assert.deepEqual(await read(path), Buffer.from('longer'));
    assert.deepEqual(await read(path), Buffer.from('longer'));
    assert.equal(calls, 3);
  } finally {await fs.rm(folder, {recursive: true, force: true});}
});

test('shared budget evicts least recently used content across files', async () => {
  const {read, set, count} = fixture({maxBytes: 8, maxFileBytes: 4, maxEntries: 3});
  for (const name of ['a', 'b', 'c']) set(name, name.repeat(4));
  await read('a'); await read('b'); await read('a'); await read('c'); await read('a'); await read('b');
  assert.equal(count.get('a'), 1);
  assert.equal(count.get('b'), 2);
  assert.equal(count.get('c'), 1);
});

test('entry bound also covers zero-length files and reads with encoding bypass the cache', async () => {
  const {read, set, count} = fixture({maxEntries: 2});
  for (const name of ['a', 'b', 'c']) {set(name, ''); await read(name);}
  await read('a');
  assert.equal(count.get('a'), 2);
  set('a', 'new', 2);
  assert.equal(await read('a', 'utf8'), 'new');
  assert.equal(await read('a', 'utf8'), 'new');
  assert.equal(count.get('a'), 4);
});

test('missing files invalidate old content; recreation is read again', async () => {
  const {read, set, data, count} = fixture();
  set('a', 'old'); await read('a'); data.delete('a');
  await assert.rejects(read('a'), {code: 'ENOENT'});
  set('a', 'new');
  assert.deepEqual(await read('a'), Buffer.from('new'));
  assert.equal(count.get('a'), 2);
});

test('concurrent first requests join one read and failed loads can recover', async () => {
  let release, calls = 0;
  const gate = new Promise(resolve => {release = resolve;});
  const read = createStaticFileReader({stat: async () => ({size: 3, mtimeMs: 1}), readFile: async () => {
    calls++; await gate; return Buffer.from('one');
  }});
  const requests = Array.from({length: 1000}, () => read('same'));
  release();
  for (const bytes of await Promise.all(requests)) assert.deepEqual(bytes, Buffer.from('one'));
  assert.equal(calls, 1);
  let fail = true, failures = 0;
  const recovering = createStaticFileReader({stat: async () => ({size: 3, mtimeMs: 1}), readFile: async () => {
    failures++; if (fail) throw Error('read failed'); return Buffer.from('yes');
  }});
  await assert.rejects(recovering('a'), /read failed/); fail = false;
  assert.deepEqual(await recovering('a'), Buffer.from('yes'));
  assert.equal(failures, 2);
});

test('a file changed during read is not published under its old metadata', async () => {
  let version = 1, calls = 0;
  const read = createStaticFileReader({stat: async () => ({size: 3, mtimeMs: version}), readFile: async () => {
    calls++; version = 2; return Buffer.from('new');
  }});
  await read('a'); await read('a'); await read('a');
  assert.equal(calls, 2);
});

test('a changed pending generation cannot overwrite the replacement', async () => {
  let release, entered, version = 1, calls = 0;
  const ready = new Promise(resolve => {entered = resolve;});
  const gate = new Promise(resolve => {release = resolve;});
  const read = createStaticFileReader({stat: async () => ({size: 3, mtimeMs: version}), readFile: async () => {
    calls++;
    if (calls === 1) {entered(); await gate; return Buffer.from('old');}
    return Buffer.from('new');
  }});
  const old = read('same'); await ready; version = 2;
  const replacements = Array.from({length: 1000}, () => read('same'));
  release();
  for (const bytes of await Promise.all(replacements)) assert.deepEqual(bytes, Buffer.from('new'));
  await old;
  assert.deepEqual(await read('same'), Buffer.from('new'));
  assert.deepEqual(await read('same'), Buffer.from('new'));
  assert.equal(calls, 2);
});

test('obsolete in-flight generations retain byte and entry reservations until completion', async () => {
  let version = 1, release, entered;
  const counts = new Map(), gate = new Promise(resolve => {release = resolve;}), ready = new Promise(resolve => {entered = resolve;});
  const read = createStaticFileReader({maxBytes: 6, maxFileBytes: 3, maxEntries: 2,
    stat: async () => ({size: 3, mtimeMs: version}),
    readFile: async path => {
      counts.set(path, (counts.get(path) ?? 0) + 1);
      if (path === 'a') {entered(); await gate;}
      return Buffer.from('new');
    }});
  const old = read('a'); await ready; version = 2;
  const latest = read('a');
  try {
    await read('b'); await read('b');
    assert.equal(counts.get('b'), 2, 'both generations still occupy the whole budget');
  } finally {release(); await Promise.all([old, latest]);}
  await read('b'); await read('b');
  assert.equal(counts.get('b'), 3, 'settled obsolete reservation is reclaimed');
});

test('non-admitted paths including F094 preserve the uncached fs interface', async () => {
  const {read, set, count} = fixture({cacheable: path => path === 'public'});
  set('private', 'private'); set('public', 'public');
  for (let i = 0; i < 3; i++) {await read('private'); await read('public');}
  assert.equal(count.get('private'), 3);
  assert.equal(count.get('public'), 1);
  for (const bad of [0, -1, Infinity, 1.5]) assert.throws(() => createStaticFileReader({maxBytes: bad}), RangeError);
});
