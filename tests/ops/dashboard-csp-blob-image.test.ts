import { it, expect } from 'vitest';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';

// G8L-211 plan B (#659) on the production page: Legacy turns every map/sprite texture (bmp/jpg/tga bytes it fetched from /ro/client/rbl/)
// into a blob: URL and loads it with `new Image()`. Production sends the CSP in ops/ro-stack/dashboard.mjs; with `img-src 'self' data:` those
// loads are blocked, so the Legacy ground never paints (only found on the live page, 11/29). Behavioural: real Chromium, the production
// header, a blob: image must load; an image from another origin must stay blocked (proves the CSP is in force and was not just loosened).
const source = await readFile(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const CSP = /"(default-src 'self'; script-src 'self'; style-src 'self'[^"]*)"/.exec(source)?.[1] ?? '';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

it('production CSP lets a blob: image load and still blocks a foreign-origin image', async () => {
  expect(CSP).not.toBe('');
  const browser = await chromium.launch({ headless: true, timeout: 30000 });
  try {
    const page = await browser.newPage(); page.setDefaultTimeout(30000);
    await page.route('https://csp.test/**', route => route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': CSP }, body: '<!doctype html><html><body></body></html>' }));
    await page.route('https://other.test/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(PNG, 'base64') }));
    await page.goto('https://csp.test/');
    const result = await page.evaluate(async png => {
      const load = (src: string) => new Promise<string>(resolve => { const image = new Image(); image.onload = () => resolve('loaded'); image.onerror = () => resolve('blocked'); image.src = src; });
      const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
      return { blob: await load(URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))), data: await load('data:image/png;base64,' + png), foreign: await load('https://other.test/x.png') };
    }, PNG);
    expect(result).toEqual({ blob: 'loaded', data: 'loaded', foreign: 'blocked' });
  } finally { await browser.close(); }
}, 60000);

// 手札的宋體（odin-story-book.mjs fetchSerif）：只多開 Google Fonts 的樣式和字型兩個網站，別的外站一樣擋。
it('production CSP lets the journal font stylesheet and glyphs load, and only those', async () => {
  const browser = await chromium.launch({ headless: true, timeout: 30000 });
  try {
    const page = await browser.newPage(); page.setDefaultTimeout(30000); const asked: string[] = [];
    await page.route('**/*', route => { const url = route.request().url(); asked.push(url); return route.fulfill(url.startsWith('https://csp.test/') ? { contentType: 'text/html', headers: { 'content-security-policy': CSP }, body: '<!doctype html><html><head></head><body></body></html>' } : url.includes('.css') || url.includes('css2') ? { contentType: 'text/css', body: '@font-face{font-family:"T";src:url(https://fonts.gstatic.com/s/t.woff2)}@font-face{font-family:"U";src:url(https://other.test/u.woff2)}' } : { contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' }, body: '' }); });
    await page.goto('https://csp.test/');
    const sheet = (href: string) => page.evaluate(u => new Promise<string>(resolve => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.onload = () => resolve('loaded'); l.onerror = () => resolve('blocked'); l.href = u; (document.head as { append(...nodes: unknown[]): void }).append(l); }), href);
    expect([await sheet('https://fonts.googleapis.com/css2?family=T'), await sheet('https://other.test/a.css')]).toEqual(['loaded', 'blocked']);
    await page.evaluate(() => Promise.allSettled([document.fonts.load('16px T'), document.fonts.load('16px U')]));
    expect([asked.includes('https://fonts.gstatic.com/s/t.woff2'), asked.includes('https://other.test/u.woff2')]).toEqual([true, false]);
  } finally { await browser.close(); }
}, 60000);
