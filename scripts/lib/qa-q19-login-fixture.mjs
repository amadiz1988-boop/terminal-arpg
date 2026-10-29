// Presentation-only login page: shipped HTML/CSS/JS served by the in-memory Web fixture.
// Answers are the product's unauthenticated contract (dashboard.mjs: /api/session?view=entry
// returns 200 with account:null; an unknown username on /api/account asks for confirmation).
// No Dashboard, DB or rAthena process; the browser may only reach the fixture origin.
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';

const dash = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
export const viewports = [{width: 1440, height: 900}, {width: 390, height: 844}];
// Same-page input baseline: .world-map-header and the mobile control rule use 44px.
export const INPUT_BASELINE_PX = 44;
export const MIN_CONTRAST = 4.5;
export const BACKGROUNDS = Array.from({length: 10}, (_, i) => `login-background-lofi-${String(i + 1).padStart(2, '0')}`);

export async function loginSession(viewport, {transformAsset} = {}) {
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const fixture = createFixture({realPage: {index: readFileSync(new URL('index.html', dash), 'utf8'),
    registry: readFileSync(new URL('world-tree/registry.generated.mjs', dash), 'utf8')},
  publicRoot: process.env.QA_Q19_PUBLIC_ROOT || undefined});
  const serve = fixture.server.listeners('request')[0];
  fixture.server.removeAllListeners('request');
  const json = (res, body, status = 200) => {res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(body));};
  const posts = [];
  fixture.server.on('request', async (req, res) => {
    const p = new URL(req.url, 'http://fixture').pathname;
    if (p === '/api/session') return json(res, {account: null});
    if (p === '/api/health') return json(res, {ok: true});
    if (p === '/api/login-options') return json(res, {passwordLoginEnabled: true});
    if (p === '/api/account' && req.method === 'POST') {
      let body = ''; for await (const chunk of req) body += chunk;
      posts.push(JSON.parse(body));
      return json(res, {code: 'REGISTER_CONFIRM_REQUIRED', error: '此帳號尚未註冊'}, 409);
    }
    if (transformAsset && /\.(css|js|mjs)$/.test(p)) {
      try {
        const original = readFileSync(new URL('.' + p, dash), 'utf8'), body = transformAsset(p, original);
        if (body !== original) {res.writeHead(200, {'content-type': p.endsWith('.css') ? 'text/css' : 'text/javascript'}); return res.end(body);}
      } catch {}
    }
    return serve(req, res);
  });
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${fixture.server.address().port}`;
  const browser = await chromium.launch({headless: true, channel: process.env.QA_Q19_BROWSER_CHANNEL || 'msedge'});
  const context = await browser.newContext({viewport, deviceScaleFactor: 1, hasTouch: viewport.width < 500, serviceWorkers: 'block'});
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const close = async () => {await context.close(); await browser.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r));};
  try {
    await page.goto(origin);
    await page.locator('#username').waitFor({state: 'visible'});
    await page.waitForFunction(() => document.querySelector('#loginServerStatus')?.dataset.state === 'ok');
    await page.evaluate(() => document.fonts.ready);
  } catch (error) {await close(); throw error;}
  // A new username makes the server ask for confirmation: the real handler switches the card to register mode.
  const enterRegisterMode = async () => {
    await page.locator('#username').fill('qa_q19_new');
    await page.locator('#password').fill('qa-q19-password');
    await page.locator('#loginSubmit').click();
    await page.locator('#passwordConfirm').waitFor({state: 'visible'});
  };
  return {page, context, posts, errors, close, enterRegisterMode};
}

const FIELD_SELECTORS = ['#username', '#password', '#passwordConfirm'];
const HIDE_TEXT = `#auth input, #auth input::placeholder, #loginForm .sr-only, #loginForm small {
  color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important;
  text-shadow: none !important; }`;

function luminance([r, g, b]) {
  const lin = v => {v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;};
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
export function parseColor(css) {
  const m = css.match(/rgba?\(([^)]+)\)/); if (!m) throw new Error(`unparsed color ${css}`);
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return {rgb: [r, g, b], alpha: a};
}

// Visible heights, plus the contrast of every text role against the real composited pixels
// behind it: screenshot of the control with its own text hidden, then the lowest contrast over
// all of those pixels (text alpha-composited on each pixel).
export async function measureLogin(session) {
  const {page, context} = session;
  const targets = await page.evaluate(selectors => {
    const rect = e => {const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height};};
    // The border and the focus ring are drawn on the field edge; the text lives inside them.
    const inset = (r, d) => ({x: r.x + d, y: r.y + d, width: r.width - 2 * d, height: r.height - 2 * d});
    const visible = e => e && e.getClientRects().length > 0;
    const out = [];
    for (const selector of selectors) {
      const input = document.querySelector(selector);
      if (!visible(input)) continue;
      out.push({role: `${selector} text`, rect: inset(rect(input), 3), color: getComputedStyle(input).color, height: input.getBoundingClientRect().height});
      if (input.placeholder) out.push({role: `${selector} placeholder`, rect: rect(input), color: getComputedStyle(input, '::placeholder').color, height: null});
      const label = input.closest('label')?.querySelector('.sr-only');
      if (visible(label)) out.push({role: `${selector} label`, rect: rect(label), color: getComputedStyle(label).color, height: null});
    }
    for (const selector of ['.ro-login-registration', '.ro-login-save-account > .sr-only']) {
      const note = document.querySelector(selector);
      if (visible(note)) out.push({role: `${selector} text`, rect: rect(note), color: getComputedStyle(note).color, height: null});
    }
    return out;
  }, FIELD_SELECTORS);
  const style = await page.addStyleTag({content: HIDE_TEXT});
  const reader = await context.newPage();
  await reader.setContent('<canvas id="c"></canvas>');
  const results = [];
  try {
    const png = (await page.screenshot({animations: 'disabled'})).toString('base64');
    const frames = await reader.evaluate(async ({b64, rects}) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = document.getElementById('c'); c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext('2d', {willReadFrequently: true}); ctx.drawImage(bmp, 0, 0);
      return rects.map(r => Array.from(ctx.getImageData(Math.max(0, Math.floor(r.x)), Math.max(0, Math.floor(r.y)),
        Math.max(1, Math.floor(r.width)), Math.max(1, Math.floor(r.height))).data));
    }, {b64: png, rects: targets.map(t => t.rect)});
    targets.forEach((target, index) => {
      const pixels = frames[index], {rgb, alpha} = parseColor(target.color);
      let worst = Infinity, worstPixel = null;
      for (let i = 0; i < pixels.length; i += 4) {
        const bg = [pixels[i], pixels[i + 1], pixels[i + 2]];
        const fg = rgb.map((v, k) => Math.round(v * alpha + bg[k] * (1 - alpha)));
        const ratio = contrastRatio(fg, bg);
        if (ratio < worst) {worst = ratio; worstPixel = bg;}
      }
      results.push({role: target.role, height: target.height, color: target.color, contrast: Number(worst.toFixed(2)), worstPixel});
    });
  } finally {await reader.close(); await style.evaluate(el => el.remove());}
  return results;
}

// Backgrounds: every shipped login photo when the (git-ignored) webp assets are reachable,
// plus pure black and white as bounds that need no asset.
export async function setBackground(page, name) {
  await page.evaluate(async ({name, all}) => {
    const auth = document.querySelector('#auth');
    auth.classList.remove(...all);
    document.getElementById('qa-q19-bg')?.remove();
    if (name === 'black' || name === 'white') {
      const s = document.createElement('style'); s.id = 'qa-q19-bg';
      s.textContent = `#auth::before { background: ${name} !important; } #auth .auth-ambient { display: none !important; }`;
      document.head.append(s);
    } else {
      auth.classList.add(name);
      const url = getComputedStyle(auth, '::before').backgroundImage.match(/url\("?([^")]+)"?\)/)?.[1];
      if (url) {const img = new Image(); img.src = url; await img.decode();}
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, {name, all: BACKGROUNDS});
}
