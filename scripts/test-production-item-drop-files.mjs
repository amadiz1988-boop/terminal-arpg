// Offline static-handler integration; no listener, database or runtime startup.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {dirname, extname, isAbsolute, join, normalize, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {test} from 'node:test';
import {productionItemDropFile} from '../ops/ro-stack/production-item-drop-files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'docs/control/G8L-236-production-payload.json')));
const source = readFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const safeTarget = source.match(/function safeTarget\(base, pathname\) \{[\s\S]*?\n\}/)[0];
const serveFile = source.slice(source.indexOf('async function serveFile('), source.indexOf('async function serveMediaRange('));
const context = vm.createContext({root, webRoot: join(root, 'ops/ro-stack/dashboard'),
  publicRoot: join(root, 'public'), productionItemDropFile, readFile,
  normalize, join, relative, isAbsolute, extname, securityHeaders: {},
  isAdminSurfaceHost: request => request?.admin === true, adminActorFromRequest: () => null,
  mime: {'.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8'},
  serveServiceEntryMedia: () => false, serveRuntimeMapField: () => false,
  serveMediaRange: () => {throw new Error('unexpected media route');},
});
vm.runInContext(`${safeTarget}\n${serveFile}\nglobalThis.handler = serveFile;`, context);
const urlFor = path => path.startsWith('public/') ? `/${path.slice(7)}` : `/${path.split('/').at(-1)}`;
async function responseFor(pathname, request = {}) {
  const response = {writeHead(status, headers) {this.status = status; this.headers = headers;},
    end(content) {this.content = content;}};
  response.handled = await context.handler(new URL(pathname, 'http://offline').pathname, response, request);
  return response;
}

test('six active responses equal the pinned production bytes; root and cache queries use the same files', async () => {
  for (const file of manifest.files) {
    const url = urlFor(file.path);
    const selected = productionItemDropFile(root, url);
    assert.equal(selected, join(root, file.storedPath));
    const response = await responseFor(`${url}?v=g236`);
    assert.equal(response.handled, true);
    assert.equal(response.status, 200);
    assert.equal(response.content.length, file.bytes);
    assert.equal(hash(response.content), file.sha256, url);
    assert.deepEqual(response.content, readFileSync(selected));
    assert.equal(response.headers['content-type'], context.mime[extname(selected)] ?? 'application/octet-stream');
  }
  assert.equal(hash((await responseFor('/')).content), manifest.files.find(f => f.path.endsWith('/index.html')).sha256);
  assert.match(source, /\['dashboard\/app\.js', productionItemDropFile\(root, '\/app\.js'\)\]/);
});

test('admin root and access boundary precede the payload; unrelated files keep their current source', async () => {
  const admin = await responseFor('/', {admin: true});
  assert.equal(admin.status, 302);
  assert.equal(admin.headers.location, '/admin/server-ops.html');
  assert.equal((await responseFor('/admin/server-ops.html')).handled, false);
  for (const url of ['/login-register.mjs', '/ro/data/map-info.json']) {
    assert.equal(productionItemDropFile(root, url), null);
    const file = url.startsWith('/ro/') ? join(root, 'public', url.slice(1))
      : join(root, 'ops/ro-stack/dashboard', url.slice(1));
    assert.deepEqual((await responseFor(url)).content, readFileSync(file));
  }
  for (const url of ['/app.js/extra', '/APP.JS', '/ro/data/rainbow-item-drops.json/extra', '/../../app.js'])
    assert.equal(productionItemDropFile(root, url), null);
});
