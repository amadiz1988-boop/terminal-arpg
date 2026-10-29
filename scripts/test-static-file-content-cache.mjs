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
    const target = productionItemDropFile(root, path), expected = readFileSync(target);
    for (let i = 0; i < 1000; i++) {
      const result = await request(path);
      assert.equal(result.handled, true);
      assert.equal(result.status, 200);
      assert.deepEqual(result.bytes, expected);
    }
    assert.equal(reads.get(target), 1);
  });
}
