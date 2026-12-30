import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer, request as httpRequest} from 'node:http';
import {once} from 'node:events';
import {gunzipSync, brotliDecompressSync} from 'node:zlib';
import vm from 'node:vm';
import ts from 'typescript';
import {parseScript} from './flow-ast.mjs';
import {serveStaticContent} from '../ops/ro-stack/dashboard/static-content.mjs';
import {readResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = name => readFileSync(new URL(name, root), 'utf8');
const app = playerPageSource(), ast = parseScript(app);
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
function appParts(names) {
  return ast.statements.filter(node => ts.isFunctionDeclaration(node) ? names.includes(node.name?.text) :
    ts.isVariableStatement(node) && node.declarationList.declarations.some(d => names.includes(d.name.getText(ast))))
    .map(node => node.getText(ast)).join('\n');
}
function tracking(fetch) {
  const c = vm.createContext({fetch, console, AbortController, setTimeout, clearTimeout, __readResponseJson: readResponseJson});
  c.window = c;
  // Bind the actual transport at its browser-only import boundary.
  const text = source('command-tracking.js').replace("const {readResponseJson} = await import('/http-read.mjs?v=g211-w2-f-http');", 'const readResponseJson = __readResponseJson;');
  vm.runInContext(text, c);
  return c;
}
const catalogs = ['/ro/client/showcase/manifest.json', '/ro/data/skill-trees.json', '/ro/data/map-info.json', '/skill-tree-layouts.json', '/skill-ui-assets.json', '/ro/data/town-faces.json', '/ro/data/town-locals/geffen.json',
  '/ro/data/map-names.json', '/ro/data/monster-names-tw.json', '/ro/data/odin-map-cells/prontera.bin', '/ro/data/rainbow-item-drops.json.gz', '/ro/data/town-life/travel.json', '/ro/client/minimaps/manifest.json',
  '/ro/client/rbl/prefetch/prontera.json', '/ro/client/gfx-bake/index.json', '/ro/client/paperdoll/hair-color/index.json', '/ro/data/a-file-added-later.json'];

for (const url of catalogs) test(`readonly ${url} supports ETag validation without immutable stale data`, () => {
  const send = (body, tag, method = 'GET') => {
    const res = {writeHead(status, headers) {this.status = status; this.headers = headers;}, end(value) {this.body = value;}};
    serveStaticContent(url, url, Buffer.from(body), res, {method, headers: {'if-none-match': tag}}, {'.json': 'application/json'}, {});
    return res;
  };
  const first = send('{"v":1}');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'public, max-age=0, must-revalidate');
  assert.match(first.headers.etag, /^W\/"[a-f0-9]{64}"$/);
  const next = send('{"v":1}', first.headers.etag);
  assert.equal(next.status, 304); assert.equal(next.body, undefined);
  assert.equal(send('{"v":2}', first.headers.etag).status, 200);
  assert.equal(send('{"v":1}', first.headers.etag, 'HEAD').status, 304);
});

// Over HTTP and gzip, as a browser or an edge cache revalidates: the same URL answers 304 until the file changes, then the new bytes.
test('map-info/<map>.json: a replaced file is seen by the next read of the same URL; an unchanged one is not sent again', {timeout: 20_000}, async t => {
  const {compressReadonly} = await import('../ops/ro-stack/http-compression.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'g211-map-info-')), file = join(dir, 'prt_fild08.json'), url = '/ro/data/map-info/prt_fild08.json';
  const server = createServer((req, res) => compressReadonly(req, res, () =>
    serveStaticContent(url, file, readFileSync(file), res, req, {'.json': 'application/json; charset=utf-8'}, {})));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {server.closeAllConnections(); await new Promise(r => server.close(r)); rmSync(dir, {recursive: true});});
  const get = tag => new Promise((resolve, reject) => httpRequest({host: '127.0.0.1', port: server.address().port, path: url,
    headers: {'accept-encoding': 'gzip', ...(tag ? {'if-none-match': tag} : {})}}, res => {
    const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
  }).on('error', reject).end());
  const detail = zeny => JSON.stringify({id: 'prt_fild08', zeny, pad: 'x'.repeat(4000)});
  writeFileSync(file, detail(100));
  const first = await get();
  assert.equal(first.status, 200); assert.equal(first.headers['content-encoding'], 'gzip');
  assert.equal(first.headers['cache-control'], 'public, max-age=0, must-revalidate');
  const same = await get(first.headers.etag);
  assert.equal(same.status, 304); assert.equal(same.body.length, 0); assert.equal(same.headers.etag, first.headers.etag);
  writeFileSync(file, detail(999)); // same length: only the content tells the two versions apart
  const next = await get(first.headers.etag);
  assert.equal(next.status, 200); assert.equal(JSON.parse(gunzipSync(next.body)).zeny, 999); assert.notEqual(next.headers.etag, first.headers.etag);
});

// The rule itself is in static-content.mjs isUnversionedData. A route or a page that sets its own cache is outside it, so every such line in the server and the page is
// listed here with its reason: a new one fails until its author has given the file's URL a version, or validates it (max-age=0, must-revalidate + ETag; cache: 'no-cache').
test('no other place gives an unversioned file a long cache', () => {
  const known = {
    'dashboard.mjs': 5, // server-made .fld2.bin (no page reads it), video by Range (a day; SW asks by version), story films and pictures named by their hash (private, a day), item names / descriptions by id (private, two)
    'dashboard-read-routes.mjs': 2, // private asset lists (60 s, two), moved out of dashboard.mjs verbatim
    'gacha-media.mjs': 1, // a private picture asked by the hash of its bytes
    'dashboard/rbl-client-static.mjs': 6, // Legacy's own tree: a day + ETag, asked by version through asset-sw.js; the .png is named by its hash; pointers a day / 60 s
    'dashboard/static-content.mjs': 6, 'dashboard/asset-versions.mjs': 1, 'dashboard/appearance-static.mjs': 1, 'dashboard/guild-emblem-http.mjs': 1, 'dashboard/service-entry-media-http.mjs': 1, // by version or hash (static-content's year: only when ?v= is this content's own hash)
    'dashboard/liquid-login.mjs': 1, 'dashboard/liquid-page.mjs': 1, // force-cache: a picture the page itself is showing
    'dashboard/opening-preload.mjs': 2, // force-cache: the preload only fills the cache; the bake lists carry a version or a hash
  };
  const root = new URL('../ops/ro-stack/', import.meta.url), found = {};
  for (const dir of ['', 'dashboard/']) for (const name of readdirSync(new URL(dir, root))) {
    if (!/\.(?:mjs|js)$/.test(name)) continue;
    const text = readFileSync(new URL(dir + name, root), 'utf8').replace(/^\s*\/\/.*$/gm, ''), hits = text.match(/max-age=[1-9]|cache: *['"](?:force-cache|only-if-cached)['"]/g);
    if (hits) found[dir + name] = hits.length;
  }
  assert.deepEqual(found, known);
});

test('a name that carries its hash, pictures and sounds keep their cache', () => {
  for (const url of ['/ro/client/gfx-bake/m/prontera.0a1b2c3d.json', `/ro/client/ground/layouts/${'ab'.repeat(32)}.json`, '/ro/client/ui/a.png', '/ro/client/sfx/a.wav']) {
    const res = {writeHead(status, headers) {this.headers = headers;}, end() {}};
    serveStaticContent(url, url, Buffer.from('{}'), res, {method: 'GET', headers: {}}, {}, {});
    assert.equal(res.headers['cache-control'], 'public, max-age=3600', url); assert.equal(res.headers.etag, undefined, url);
  }
});

test('Hunt revalidates the map detail on every read, with and without the classic shell', async () => {
  const hunt = parseScript(source('hunt-settings.js')), calls = [];
  const loader = hunt.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(hunt) === 'loadMapMonsters'));
  const read = (...args) => {const [url, options] = args.slice(-2); calls.push([url, options.cache]); return Promise.resolve({monsters: []});};
  for (const shell of [{CommandTracking: {readClassicAsset: read}}, {}]) {
    const c = vm.createContext({globalThis: shell, readJson: read, fetch: null, Map, Number});
    await vm.runInContext(loader.getText(hunt) + ';loadMapMonsters("prt_fild08")', c);
  }
  assert.deepEqual(calls, Array(2).fill(['/ro/data/map-info/prt_fild08.json', 'no-cache']));
});

test('ordinary map/state paths do not inherit catalog cache policy', () => {
  const res = {writeHead(status, headers) {this.headers = headers;}, end() {}};
  serveStaticContent('/ro/maps/instance.json', 'instance.json', Buffer.from('{}'), res, {method: 'GET', headers: {}}, {'.json': 'application/json'}, {});
  assert.equal(res.headers['cache-control'], 'no-store'); assert.equal(res.headers.etag, undefined);
});

test('resolver permits browser HTTP cache across documents and keeps private ETag route', async () => {
  const calls = [];
  const c = tracking(async (url, options) => {calls.push({url, options}); return {ok: true, json: async () => ({version: 'v1', indexes: {}})};});
  vm.runInContext(source('ro-asset-resolver.js'), c);
  await c.roAssetResolver.load();
  assert.equal(calls[0].options.cache, 'default');
  const server = dashboardSourceWithReadRoutes();
  const route = server.slice(server.indexOf("if (url.pathname === '/api/ro-assets'"), server.indexOf("if (url.pathname === '/api/internal/probe'"));
  const run = new Function('url', 'request', 'response', 'getRoAssetPublicSnapshot', 'securityHeaders', 'json', route);
  const assets = {version: 'v1', indexes: {}};
  const response = {writeHead(status, headers) {this.status = status; this.headers = headers;}, end() {}};
  run({pathname: '/api/ro-assets'}, {method: 'GET', headers: {'if-none-match': '"v1"'}}, response, () => assets, {}, () => assert.fail('304 must not serialize body'));
  assert.equal(response.status, 304); assert.equal(response.headers.etag, '"v1"');
  assert.equal(response.headers['cache-control'], 'private, max-age=60, must-revalidate');
});

test('app and Hunt share the same bounded catalog promise, failures are not cached forever', async () => {
  const calls = [], body = deferred(); let fail = false;
  const c = tracking(async (url, options) => {calls.push({url, options}); if (fail) throw Error('network'); return {ok: true, json: () => body.promise};});
  const a = c.CommandTracking.readClassicAsset('/ro/data/skill-trees.json');
  const b = c.CommandTracking.readClassicAsset('/ro/data/skill-trees.json');
  assert.equal(a, b, 'one promise, not only equal payloads');
  body.resolve({jobs: {}}); await Promise.all([a, b]);
  assert.equal(calls.length, 1); assert.equal(calls[0].options.cache, 'default');
  assert.equal(await c.CommandTracking.readClassicAsset('/ro/data/skill-trees.json'), await a);
  fail = true;
  await assert.rejects(c.CommandTracking.readClassicAsset('/ro/data/map-info.json'), /network/);
  fail = false; await c.CommandTracking.readClassicAsset('/ro/data/map-info.json');
  assert.equal(calls.length, 3);
  const hunt = parseScript(source('hunt-settings.js'));
  const loader = hunt.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(hunt) === 'loadSkillTree'));
  const h = vm.createContext({globalThis: c});
  vm.runInContext('let skillTreePromise; ' + loader.getText(hunt) + ';globalThis.huntLoad = loadSkillTree;', h);
  await c.huntLoad(); assert.equal(calls.length, 3, 'Hunt must reuse the same document catalog');
});

function sounds() {
  const requests = [], audios = [], starts = [], blob = new Blob(['wave']);
  const c = vm.createContext({console, Map, Set, Promise, URL, setTimeout,
    combatSounds: {warp: '/warp.wav'}, travelCueKeys: new Set(['warp']), uiSoundKeys: new Set(['warp']),
    audioPrefs: {soundEnabled: true, muted: false, soundVolume: 100}, masterGain: () => 1,
    reportCombatSound() {}, readClassicAsset: async (url, options) => {requests.push({url, options}); return typeof options.decode === 'function' ? options.decode({blob: async () => blob, arrayBuffer: async () => blob.arrayBuffer()}) : blob;},
    Audio: class {constructor(src) {this.src = src ?? ''; this.preload = ''; audios.push(this);} setAttribute() {} load() {requests.push({media: this.src});} play() {starts.push(this); return Promise.resolve();} pause() {}},
  });
  const parts = appParts(['combatAudio', 'combatAudioCursor', 'combatAudioContext', 'combatAudioBuffers', 'combatAudioBufferLoads', 'combatAudioAssetLoads', 'prepareCombatAudio', 'mediaCombatAudio', 'playCombatSound']);
  vm.runInContext(parts + ';globalThis.play = playCombatSound;globalThis.prepare = prepareCombatAudio;', c);
  return {c, requests, audios, starts};
}

test('SFX starts with no downloads and overlapping fallback voices share a single loaded asset', async () => {
  const f = sounds();
  assert.equal(f.requests.length, 0, 'login must not preload four copies');
  assert.ok(f.audios.every(a => a.preload === 'none' && !a.src));
  await Promise.all([f.c.prepare('warp'), f.c.prepare('warp')]);
  await Promise.all([f.c.play('warp'), f.c.play('warp'), f.c.play('warp')]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.starts.length, 3); assert.equal(new Set(f.starts).size, 3);
  assert.equal(new Set(f.starts.map(a => a.src)).size, 1);
  assert.ok(f.starts[0].src.startsWith('blob:'));
});

test('SFX Web Audio concurrent first plays share one decode and do not start a media download', async () => {
  const f = sounds(); let decodes = 0, starts = 0;
  f.c.context = {state: 'running', destination: {}, decodeAudioData: async () => {decodes++; return {};},
    createBufferSource: () => ({connect() {}, start() {starts++;}}), createGain: () => ({gain: {}, connect() {}})};
  vm.runInContext('combatAudioContext = context;', f.c);
  await Promise.all([f.c.play('warp'), f.c.play('warp'), f.c.play('warp')]);
  assert.equal(f.requests.length, 1); assert.equal(decodes, 1); assert.equal(starts, 3);
  assert.equal(f.starts.length, 0);
});

async function serverFixture(t) {
  const {compressReadonly} = await import('../ops/ro-stack/http-compression.mjs');
  const server = createServer((req, res) => compressReadonly(req, res, () => {
    if (['/events', '/stream.json'].includes(req.url)) {res.writeHead(200, {'content-type': 'text/event-stream'}); res.write('data: first\n\n'); return;}
    const json = req.url === '/api/ro-assets';
    res.writeHead(200, {'content-type': json ? 'application/json' : 'text/javascript',
      'cache-control': req.url === '/no-transform.js' ? 'public, no-transform' : 'private, max-age=60',
      vary: 'Origin', 'content-length': 20000}); res.end('x'.repeat(20000));
  }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {server.closeAllConnections(); return new Promise(r => server.close(r));});
  return (path, encoding) => new Promise((resolve, reject) => {
    const req = httpRequest({host: '127.0.0.1', port: server.address().port, path, headers: {'accept-encoding': encoding}}, res => {
      const chunks = [];
      if (['/events', '/stream.json'].includes(path)) {res.once('data', chunk => {resolve({headers: res.headers, body: chunk}); res.destroy();}); return;}
      res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({headers: res.headers, body: Buffer.concat(chunks)}));
    }); req.on('error', reject); req.end();
  });
}
for (const [encoding, decode] of [['gzip', gunzipSync], ['br', brotliDecompressSync]]) test(`standard ${encoding} compression negotiates encoding and preserves Vary`, async t => {
  const get = await serverFixture(t);
  for (const path of ['/app.js', '/api/ro-assets', '/api/auction/assets/manifest.json?v=0123456789abcdef', '/api/gacha/assets/gods/pools.json']) { // the last two: G8L-211 C18, the private lists
    const r = await get(path, encoding);
    assert.equal(r.headers['content-encoding'], encoding);
    assert.match(r.headers.vary, /Origin/); assert.match(r.headers.vary, /Accept-Encoding/i);
    assert.equal(r.headers['content-length'], undefined);
    assert.equal(decode(r.body).toString(), 'x'.repeat(20000)); assert.ok(r.body.length < 20000);
  }
});
test('SSE delivers its first event before end, and API/no-transform/identity remain uncompressed', {timeout: 5000}, async t => {
  const get = await serverFixture(t);
  for (const path of ['/events', '/stream.json']) {
    const sse = await get(path, 'gzip, br');
    assert.equal(sse.headers['content-encoding'], undefined); assert.equal(sse.body.toString(), 'data: first\n\n');
  }
  for (const [path, enc] of [['/api/state', 'gzip, br'], ['/api/auction/snapshot', 'gzip, br'], ['/api/gacha/assets/hub/god-1.webp', 'gzip, br'], ['/api/auction/assetsx.json', 'gzip, br'], ['/no-transform.js', 'gzip'], ['/app.js', 'identity']]) {
    const r = await get(path, enc); assert.equal(r.headers['content-encoding'], undefined); assert.equal(r.body.length, 20000);
  }
});
