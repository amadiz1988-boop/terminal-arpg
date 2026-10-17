// G8L-211 P-STATIC measurement: the actual serveFile from dashboard.mjs over isolated loopback,
// against the repo's real dashboard/ and public/ files, with every disk read counted.
// Usage: node scripts/measure-g211-static.mjs [--pages 100]
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { countingDisk, loadServeFile, request } from './lib/g211-static-harness.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = join(root, 'ops/ro-stack/dashboard'), publicRoot = join(root, 'public');
const source = await readFile(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const pages = Number(process.argv[process.argv.indexOf('--pages') + 1]) || 100;

// First-load set: index.html plus every same-origin src/href it names that exists on disk.
const html = await readFile(join(webRoot, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="(\/[^"#]*)"/g)].map(match => match[1].split('?')[0]);
const firstLoad = ['/', ...new Set(refs.filter(path => !path.startsWith('//') &&
  existsSync(path.startsWith('/ro/') ? join(publicRoot, path) : join(webRoot, path))))];

const percentile = (values, p) => values.length ? values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)] : null;
const snapshot = disk => ({ readFile: disk.readFile, readBytes: disk.readBytes, stat: disk.stat,
  streams: disk.streams, streamBytes: disk.streamBytes });

async function pageLoad(serve) {
  for (const path of firstLoad) {
    const result = await request(serve, path);
    if (result.status !== 200) throw Error(`${path} -> ${result.status}`);
  }
}

const disk = countingDisk();
const { serve } = await loadServeFile({ source, root, webRoot, publicRoot, disk });
await pageLoad(serve);
const coldPage = snapshot(disk);
disk.reset();
await pageLoad(serve);
const warmPage = snapshot(disk);

// Restart storm: a fresh process (cold cache) receiving `pages` concurrent first loads over HTTP.
const stormDisk = countingDisk();
const storm = await loadServeFile({ source, root, webRoot, publicRoot, disk: stormDisk });
const serverMs = [];
const server = createServer((req, res) => {
  const t0 = performance.now();
  res.on('finish', () => serverMs.push(performance.now() - t0));
  void storm.serve(new URL(req.url, 'http://loopback').pathname, res, req).then(handled => {
    if (!handled) { res.writeHead(404); res.end(); }
  });
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const latencies = [];
const started = performance.now();
try {
  await Promise.all(Array.from({ length: pages }, async () => {
    for (const path of firstLoad) {
      const t0 = performance.now();
      const result = await fetch(origin + path);
      await result.arrayBuffer();
      latencies.push(performance.now() - t0);
      if (result.status !== 200) throw Error(`${path} -> ${result.status}`);
    }
  }));
} finally { server.closeAllConnections(); await new Promise(done => server.close(done)); }
const stormMs = performance.now() - started;
latencies.sort((a, b) => a - b); serverMs.sort((a, b) => a - b);

// Film Range playback: 10 x 1 MiB ranges of a 24 MiB mp4 (over a 16 MiB per-file cap).
const filmRoot = await mkdtemp(join(tmpdir(), 'g211-static-film-'));
let film;
try {
  await writeFile(join(filmRoot, 'film.mp4'), Buffer.alloc(24 * 1024 * 1024, 7));
  const filmDisk = countingDisk();
  const media = await loadServeFile({ source, root, webRoot: filmRoot, publicRoot, disk: filmDisk });
  for (let i = 0; i < 10; i++) {
    const start = i * 1024 * 1024;
    const result = await request(media.serve, '/film.mp4', { range: `bytes=${start}-${start + 1024 * 1024 - 1}` });
    if (result.status !== 206 || result.body.length !== 1024 * 1024) throw Error('range ' + result.status);
  }
  film = { ranges: 10, rangeBytes: 1024 * 1024, fileBytes: 24 * 1024 * 1024, ...snapshot(filmDisk) };
} finally { await rm(filmRoot, { recursive: true, force: true }); }

const diskReadsPerPage = page => page.readFile + page.streams;
console.log('G211_P_STATIC_MEASUREMENT ' + JSON.stringify({
  firstLoadRequests: firstLoad.length,
  coldPage, warmPage,
  storm: { pages, requests: latencies.length, wallMs: Math.round(stormMs),
    p50Ms: +percentile(latencies, 0.5).toFixed(2), p95Ms: +percentile(latencies, 0.95).toFixed(2),
    p99Ms: +percentile(latencies, 0.99).toFixed(2),
    serverP50Ms: +percentile(serverMs, 0.5).toFixed(2), serverP95Ms: +percentile(serverMs, 0.95).toFixed(2),
    serverP99Ms: +percentile(serverMs, 0.99).toFixed(2), ...snapshot(stormDisk) },
  film,
  n1000: { diskReadsPerWarmPage: diskReadsPerPage(warmPage), bytesPerWarmPage: warmPage.readBytes + warmPage.streamBytes,
    diskReadsFor1000Pages: diskReadsPerPage(coldPage) + 999 * diskReadsPerPage(warmPage),
    diskBytesFor1000Pages: coldPage.readBytes + coldPage.streamBytes + 999 * (warmPage.readBytes + warmPage.streamBytes) },
  limit: 'LOOPBACK_COMPONENT_NOT_PRODUCTION',
}));
