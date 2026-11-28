import { it, expect } from 'vitest';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';

// G8L-211 plan B (#659) on the production page: Legacy turns every map/sprite texture (bmp/jpg/tga bytes it fetched from /ro/client/rbl/)
// into a blob: URL and loads it with `new Image()`. Production sends the CSP in ops/ro-stack/dashboard.mjs; with `img-src 'self' data:` those
// loads are blocked, so the Legacy ground never paints (only found on the live page, 11/29). Behavioural: real Chromium, the production
// header, a blob: image must load; an image from another origin must stay blocked (proves the CSP is in force and was not just loosened).
const source = await readFile(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const CSP = /"(default-src 'self'; script-src 'self'; style-src 'self';[^"]*)"/.exec(source)?.[1] ?? '';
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
