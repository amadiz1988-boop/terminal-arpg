// G8L-211 P-STATIC: runs the actual dashboard.mjs serveFile (sliced) against a counting
// filesystem, so tests and measurements see every disk read. No listener, DB or runtime.
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { extname, isAbsolute, join, normalize, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Writable } from 'node:stream';
import vm from 'node:vm';
import { productionItemDropFile } from '../../ops/ro-stack/production-item-drop-files.mjs';
import { serveServiceEntryMedia } from '../../ops/ro-stack/dashboard/service-entry-media-http.mjs';

export function countingDisk() {
  const disk = { readFile: 0, readBytes: 0, stat: 0, realpath: 0, streams: 0, streamBytes: 0 };
  disk.fs = {
    async readFile(path, ...rest) {
      disk.readFile++;
      const bytes = await fsp.readFile(path, ...rest);
      disk.readBytes += bytes.length;
      return bytes;
    },
    async stat(path) { disk.stat++; return await fsp.stat(path); },
    async realpath(path) { disk.realpath++; return await fsp.realpath(path); },
    createReadStream(path, options) {
      disk.streams++;
      const stream = fs.createReadStream(path, options);
      stream.on('data', chunk => { disk.streamBytes += chunk.length; });
      return stream;
    },
  };
  disk.reset = () => Object.assign(disk, { readFile: 0, readBytes: 0, stat: 0, realpath: 0, streams: 0, streamBytes: 0 });
  return disk;
}

function slice(source, head) {
  const start = source.indexOf(head);
  if (start < 0) return '';
  const end = source.indexOf('\n}', start);
  return source.slice(start, end + 2);
}

// `source` is dashboard.mjs text; `staticModule` is the static-content.mjs URL to import.
export async function loadServeFile({ source, root, webRoot, publicRoot, disk, cacheOptions = {},
  staticModule = new URL('../../ops/ro-stack/dashboard/static-content.mjs', import.meta.url) }) {
  const statics = await import(staticModule);
  const mime = vm.runInNewContext('(' + source.slice(source.indexOf('const mime = {') + 13,
    source.indexOf('};', source.indexOf('const mime = {')) + 1) + ')');
  const runtimeMapFields = [];
  const context = vm.createContext({
    ...statics, root, webRoot, publicRoot, mime, securityHeaders: { 'x-content-type-options': 'nosniff' },
    normalize, join, relative, isAbsolute, extname, productionItemDropFile, serveServiceEntryMedia,
    readFile: disk.fs.readFile,
    staticFiles: statics.createStaticFileCache?.({ fs: disk.fs, ...cacheOptions }),
    isAdminSurfaceHost: request => request?.admin === true, adminActorFromRequest: request => request?.actor ?? null,
    serveRuntimeMapField: async pathname => { runtimeMapFields.push(pathname); return false; },
  });
  const code = ['function safeTarget(', 'async function serveFile(']
    .map(head => slice(source, head)).join('\n');
  vm.runInContext(code + '\nglobalThis.handler = serveFile;', context);
  return { serve: context.handler, staticFiles: context.staticFiles, runtimeMapFields, mime };
}

// A real Writable, so the handler may end it with a buffer or pipe a file stream into it.
export function captureResponse() {
  const chunks = [];
  const response = new Writable({ autoDestroy: false,
    write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); },
  });
  response.status = 0; response.headers = null;
  response.writeHead = function (status, headers) { this.status = status; this.headers = headers; return this; };
  response.done = new Promise(resolve => {
    response.on('finish', () => { response.body = chunks.length ? Buffer.concat(chunks) : undefined; resolve(response); });
    response.on('close', () => resolve(response));
    response.on('error', error => { response.error = error; resolve(response); });
  });
  return response;
}

export async function request(serve, pathname, headers = {}, method = 'GET', extra = {}) {
  const response = captureResponse();
  const handled = await serve(pathname, response, { method, headers, ...extra });
  if (!handled) return { handled, status: 0 };
  await response.done;
  return { handled, status: response.status, headers: response.headers, body: response.body };
}

export const staticContentUrl = path => pathToFileURL(path).href;
