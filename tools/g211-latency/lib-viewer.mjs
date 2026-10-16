// Playwright viewer helpers: login via the web client form, request/SSE accounting, in-page probes.
// Session state is held in memory only (never written to disk).
import { chromium } from 'playwright';
let loginSubmissionQueue=Promise.resolve();

export async function launchBrowser() {
  return chromium.launch({ headless: true, args: ['--mute-audio', '--autoplay-policy=user-gesture-required'] });
}

// Only login POST is sent. All other write requests are locally rejected.
export async function readOnlyGuard(ctx) {
  const blocked = {};
  await ctx.route('**/*', async route => {
    const r = route.request(), u = new URL(r.url());
    if (r.method() === 'GET' || (r.method() === 'POST' && u.pathname === '/api/account')) return route.continue();
    const key = r.method() + ' ' + u.pathname;
    blocked[key] = (blocked[key] ?? 0) + 1;
    await route.abort('blockedbyclient');
  });
  return blocked;
}

// Logs in with the web form in a fresh context; returns in-memory storageState for reuse by other fresh contexts.
export async function loginStorageState(browser, base, account) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await readOnlyGuard(ctx);
    // This context obtains a session only. A delayed SSE subscription from an
    // already-closing login page must never compete with the actual viewer.
    await ctx.route(/\/api\/(?:state-stream|combat-stream)(?:\?|$)/, route=>route.abort('blockedbyclient'));
    const page = await ctx.newPage();
    await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#username', { state: 'visible', timeout: 20000 });
    await page.fill('#username', account.username);
    await page.fill('#password', account.password);
    // Production admits one in-flight login per source IP. Keep submit+response
    // sequential while allowing independent page preparation in parallel.
    const submit=loginSubmissionQueue.then(async()=>{
      for(let attempt=0;attempt<3;attempt++){
        const [resp]=await Promise.all([
          page.waitForResponse(r=>new URL(r.url()).pathname==='/api/account'&&r.request().method()==='POST',{timeout:30000}),
          page.click('#loginSubmit'),
        ]);
        if(resp.status()===200){await resp.finished();return;}
        if(resp.status()!==429||attempt===2){const e=new Error('LOGIN_HTTP_'+resp.status());e.code='LOGIN_HTTP_'+resp.status();throw e;}
        const seconds=Math.min(360,Math.max(1,Number(resp.headers()['retry-after']??10)));
        for(let left=seconds;left>0;left-=30){console.log('login admission cooldown seconds',left);await new Promise(r=>setTimeout(r,Math.min(left,30)*1000));}
      }
    });
    loginSubmissionQueue=submit.catch(()=>{});
    await submit;
    for(let attempt=0;attempt<30;attempt++){
      const state=await ctx.storageState();
      if(state.cookies.some(c=>c.name==='ro_session'))return state;
      await new Promise(r=>setTimeout(r,100));
    }
    throw new Error('LOGIN_SESSION_COOKIE_MISSING');
  } finally {
    await ctx.close();
  }
}

// Wait until the logged-in game screen is shown (best effort).
// Only clicks #selectEnter (進入遊戲, a client view switch + web presence report). Never touches #selectRelease (delete).
export async function waitForGame(page, timeout = 30000) {
  const enter = page.locator('#selectEnter');
  await page.waitForFunction(() => {
    const game=document.querySelector('#game'),button=document.querySelector('#selectEnter');
    return game && !game.classList.contains('hidden') && game.offsetParent!==null || button?.offsetParent!==null && !!button;
  }, null, { timeout });
  if (!await page.locator('#game').isVisible() && await enter.isVisible()) {
    await page.waitForFunction(() => { const b = document.querySelector('#selectEnter'); return b && !b.disabled; }, null, { timeout: 10000 });
    await enter.click();
  }
  await page.waitForFunction(() => {
    const g = document.querySelector('#game');
    return g && !g.classList.contains('hidden') && g.offsetParent !== null;
  }, null, { timeout });
}

// Existing fold controls keep HP, SP and phase in the same visible viewport.
export async function prepareMeasurementView(page) {
  for (const selector of ['.social-window', '.combat-window']) {
    const button = page.locator(selector + ' .window-fold-button');
    await button.waitFor({ state: 'visible', timeout: 15000 });
    if (await button.getAttribute('aria-expanded') === 'true') await button.click();
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => ['hpText','spText','status'].every(id => {
    const el=document.getElementById(id),r=el?.getBoundingClientRect();
    return r && r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight;
  }), null, { timeout: 10000 });
}

export class Accounting {
  constructor() { this.reset(); }
  reset(t = Date.now()) {
    this.end = null;
    this.generation = (this.generation ?? 0) + 1;
    this.pending = new Set();
    this.start = t; this.endpoints = {}; this.requests = 0; this.failed = 0;
    this.bodyBytes = 0; this.headerBytes = 0; this.reqHeaderBytes = 0;
    this.sse = { messages: 0, bytes: 0, byPath: {} }; this.ws = { framesIn: 0, framesOut: 0, bytesIn: 0, bytesOut: 0 };
    this.streamBytes = 0; this.responses = 0; this.completed = 0;
    this.active = true;
  }
  ep(path) { return (this.endpoints[path] ??= { count: 0, bodyBytes: 0, headerBytes: 0, failed: 0, statuses: {} }); }
  stop(t = Date.now()) { this.active = false; this.end = t; }
  summary() {
    const secs = ((this.end ?? Date.now()) - this.start) / 1000;
    return {
      seconds: secs, requests: this.requests, reqPerSec: this.requests / secs, failed: this.failed,
      responseBodyBytes: this.bodyBytes, responseHeaderBytes: this.headerBytes, requestHeaderBytes: this.reqHeaderBytes,
      totalBytes: this.bodyBytes + this.headerBytes + this.streamBytes,
      bytesPerSec: (this.bodyBytes + this.headerBytes + this.streamBytes) / secs,
      streamBytes: this.streamBytes, responses: this.responses, completed: this.completed,
      sse: this.sse, ws: this.ws,
      endpoints: Object.fromEntries(Object.entries(this.endpoints).sort((a, b) => b[1].count - a[1].count)),
    };
  }
}

const pathOf = u => { try { return new URL(u).pathname; } catch { return '?'; } };

// HTTP starts/responses/completions via Playwright; persistent SSE bytes via CDP.
export async function attachAccounting(page, acct, { onSse } = {}) {
  const tracked = new WeakMap();
  page.on('request', req => {
    if (!acct.active || req.method() !== 'GET') return;
    const path = pathOf(req.url());
    tracked.set(req, { path, gen: acct.generation });
    acct.requests++; acct.ep(path).count++;
  });
  page.on('response', response => {
    const rec = tracked.get(response.request());
    if (!rec || rec.gen !== acct.generation || !acct.active) return;
    acct.responses++;
    const ep = acct.ep(rec.path); ep.statuses[response.status()] = (ep.statuses[response.status()] ?? 0) + 1;
  });
  page.on('requestfinished', req => {
    const rec = tracked.get(req);
    if (!rec || rec.gen !== acct.generation || !acct.active) return;
    acct.completed++;
    const task = (async () => {
      try {
        const sizes = await req.sizes();
        const response = await req.response();
        // Stream body chunks are already included via CDP, including pre-window streams.
        const stream = /text\/event-stream/.test(response?.headers()['content-type'] ?? '');
        if (stream) sizes.responseBodySize = 0;
        if (rec.gen !== acct.generation) return;
        const ep = acct.ep(rec.path);
        ep.bodyBytes += sizes.responseBodySize; ep.headerBytes += sizes.responseHeadersSize;
        acct.bodyBytes += sizes.responseBodySize; acct.headerBytes += sizes.responseHeadersSize;
        acct.reqHeaderBytes += sizes.requestHeadersSize;
      } catch {}
    })();
    acct.pending.add(task); task.finally(() => acct.pending.delete(task));
  });
  page.on('requestfailed', req => {
    const rec = tracked.get(req);
    if (!rec || rec.gen !== acct.generation || !acct.active) return;
    acct.ep(rec.path).failed++; acct.failed++;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const reqPaths = new Map(), streams = new Set();
  cdp.on('Network.requestWillBeSent', e => reqPaths.set(e.requestId, pathOf(e.request.url)));
  cdp.on('Network.responseReceived', e => {
    if (e.type === 'EventSource' || /text\/event-stream/.test(e.response.mimeType)) streams.add(e.requestId);
  });
  cdp.on('Network.dataReceived', e => {
    if (!acct.active || !streams.has(e.requestId)) return;
    const bytes = e.encodedDataLength || e.dataLength || 0;
    acct.streamBytes += bytes;
    acct.ep(reqPaths.get(e.requestId) ?? '?').bodyBytes += bytes;
  });
  cdp.on('Network.eventSourceMessageReceived', e => {
    const t = Date.now(), path = reqPaths.get(e.requestId) ?? '?';
    if (acct.active) {
      const bytes = Buffer.byteLength(e.data ?? '');
      acct.sse.messages++; acct.sse.bytes += bytes;
      const b = (acct.sse.byPath[path] ??= { messages: 0, bytes: 0, events: {} });
      b.messages++; b.bytes += bytes; b.events[e.eventName] = (b.events[e.eventName] ?? 0) + 1;
    }
    onSse?.({ t, path, event: e.eventName, data: e.data });
  });
  const wsBytes = r => r?.opcode === 2 ? Buffer.from(r.payloadData ?? '', 'base64').length : Buffer.byteLength(r?.payloadData ?? '');
  cdp.on('Network.webSocketFrameReceived', e => { if (acct.active) { acct.ws.framesIn++; acct.ws.bytesIn += wsBytes(e.response); } });
  cdp.on('Network.webSocketFrameSent', e => { if (acct.active) { acct.ws.framesOut++; acct.ws.bytesOut += wsBytes(e.response); } });
  return cdp;
}
