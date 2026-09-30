#!/usr/bin/env node
// Loopback preview server for the rift viewer prototype.
// Serves Dashboard source files and public RO assets from this checkout, and
// forwards only five read-only Dashboard GET routes plus terrain files to the
// local Dashboard, so the live mode can be tried with an existing session.
import { createServer, request as httpRequest } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const dashboardRoot = resolve(process.env.RIFT_DASHBOARD_ROOT ?? join(repoRoot, 'ops', 'ro-stack', 'dashboard'));
const publicRoot = resolve(process.env.RIFT_PUBLIC_ROOT ?? join(repoRoot, 'public'));
// RIFT_FORWARD_ALL_GET=1 previews the whole Player Web read-only: every GET
// /api route is forwarded, every other method is refused before forwarding.
const forwardAllGet = process.env.RIFT_FORWARD_ALL_GET === '1';
const port = Number(process.env.RIFT_PREVIEW_PORT ?? 8799);
const upstreamPort = Number(process.env.RIFT_UPSTREAM_PORT ?? 8788);
const forwarded = new Set(['/api/combat-snapshot', '/api/events', '/api/live-position', '/api/session', '/api/ro-assets']);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
};

function inside(base, target) {
  return target === base || target.startsWith(base + sep);
}

function forward(req, res) {
  const upstream = httpRequest(
    {
      host: '127.0.0.1',
      port: upstreamPort,
      method: 'GET',
      path: req.url,
      headers: { cookie: req.headers.cookie ?? '', accept: req.headers.accept ?? '*/*' },
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('upstream unavailable');
  });
  upstream.end();
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }
  if (url.pathname === '/' && !forwardAllGet) {
    res.writeHead(302, { location: '/poc/rift-viewer/' });
    res.end();
    return;
  }
  if ((forwardAllGet && url.pathname.startsWith('/api/')) || forwarded.has(url.pathname) || /^\/ro\/maps\/[a-z0-9_@-]+\.fld2\.bin$/i.test(url.pathname)) {
    forward(req, res);
    return;
  }
  const isPublic = url.pathname.startsWith('/ro/');
  const base = isPublic ? publicRoot : dashboardRoot;
  let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!isPublic && (relative === '' || relative.endsWith('/'))) relative += 'index.html';
  const target = resolve(base, relative);
  if (!inside(base, target)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const body = await readFile(target);
    res.writeHead(200, { 'content-type': mime[extname(target).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log('RIFT_PREVIEW_URL = http://127.0.0.1:' + port + '/poc/rift-viewer/');
});
