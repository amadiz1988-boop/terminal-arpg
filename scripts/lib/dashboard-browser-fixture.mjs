import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout} from 'node:timers/promises';
import {auctionAssetHtml} from '../../ops/ro-stack/auction-media.mjs';

const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dash = path.resolve(import.meta.dirname, '../../ops/ro-stack/dashboard');
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'};
let totalRetries = 0;

function resourceError(error) {
  if (!(error instanceof Error) || error instanceof assert.AssertionError || error instanceof SyntaxError || ['AssertionError', 'TimeoutError'].includes(error.name)) return false;
  return ['ENOBUFS', 'EADDRINUSE', 'ECONNRESET'].includes(error.code)
    || /\bnet::(?:ERR_NO_BUFFER_SPACE|ERR_ADDRESS_IN_USE|ERR_CONNECTION_RESET)\b/.test(error.message);
}
export async function withNetworkRetry(operation, report = event => console.error('[browser-fixture] navigation resource retry', event)) {
  try { return await operation(); }
  catch (error) {
    if (!resourceError(error)) throw error;
    report({attempt: 2, totalRetries: ++totalRetries, error});
    await setTimeout(100); // One bounded backoff, only for the allowlisted navigation transport errors.
    return operation();
  }
}

// Both HTTP documents and fulfilled subresources use these exact bytes and transforms.
function responseFor(url, transform) {
  const pathname = decodeURIComponent(new URL(url, 'http://fixture').pathname);
  const name = pathname === '/' ? 'index.html' : pathname.slice(1), file = path.resolve(dash, name);
  if (!file.startsWith(dash + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return {status: 404, body: ''};
  const contentType = types[path.extname(file)] || 'application/octet-stream';
  let body = types[path.extname(file)] ? fs.readFileSync(file, 'utf8') : fs.readFileSync(file);
  if (name === 'index.html') body = auctionAssetHtml(body).toString();
  if (typeof body === 'string' && transform) body = transform(name, body);
  return {status: 200, contentType, body};
}
export async function startDashboardServer(transform) {
  const server = http.createServer((req, res) => {
    const response = responseFor(req.url, transform);
    res.writeHead(response.status, response.contentType ? {'content-type': response.contentType} : {});
    res.end(response.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  return server;
}

export async function createDashboardFixture(transform) {
  // Acquire the browser first: launch rejection cannot leave a listening server behind.
  let shared, server;
  try { shared = await chromium.launch(); server = await startDashboardServer(transform); }
  catch (error) {
    console.error('[browser-fixture] original acquisition failure:', error);
    if (shared) {
      try { await shared.close(); }
      catch (cleanup) { console.error('[browser-fixture] acquisition cleanup failure:', cleanup); }
    }
    throw error;
  }
  const origin = `http://127.0.0.1:${server.address().port}`, contexts = new Set();
  let primaryFailure;
  const browser = {
    async newContext(options) {
      const context = await shared.newContext(options);
      contexts.add(context);
      context.once('close', () => contexts.delete(context));
      await context.route(`${origin}/**`, async route => {
        const request = route.request();
        if (request.isNavigationRequest() || request.method() !== 'GET') return route.fallback();
        // Local static assets have no backend. Avoid a TCP hop per resource; keep real document navigation.
        return route.fulfill(responseFor(request.url(), transform));
      });
      const newPage = context.newPage.bind(context);
      context.newPage = async (...args) => {
        const page = await newPage(...args);
        for (const method of ['goto', 'reload']) {
          const navigate = page[method].bind(page);
          page[method] = (...params) => withNetworkRetry(() => navigate(...params));
        }
        return page;
      };
      return context;
    },
    async newPage(options) {
      const context = await this.newContext(options), page = await context.newPage();
      const close = page.close.bind(page);
      page.close = async (...args) => { try { await close(...args); } finally { await context.close(); } };
      return page;
    },
  };
  return {
    browser, server,
    report(error) { primaryFailure = error; console.error('[browser-fixture] original check failure:', error); },
    async close() {
      const results = await Promise.allSettled([...contexts].map(context => context.close()));
      results.push(...await Promise.allSettled([
        new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
        shared.close(),
      ]));
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length) throw new AggregateError(errors, 'browser fixture context cleanup failed', {cause: primaryFailure});
    },
  };
}
