// G8L-203 browser proof (headless Chrome over CDP, no runtime, no API):
//  - paper-doll fit inside the real equipment preview frame (real CSS, real
//    app.js fit functions, synthetic sprite sheets): integer on desktop,
//    1.7x (1.6x / 1.5x, then integer fallback) on the phone layout, with the
//    ground shadow centred on the scaled foot baseline; on the phone the feet
//    are bottom-anchored (one scaled shadow height above the frame bottom) so
//    the spare height is headroom for tall headgear (hat stand-in case);
//  - the 「顯示寵物」 system setting hides/shows the real pet companion.
// Usage: node scripts/test-g203-paperdoll-pet-browser.mjs [--evidence <dir>]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { petFeatureHtml } from '../ops/ro-stack/pet-feature.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const rootIndex = process.argv.indexOf('--dashboard-root');
const web = rootIndex > 0 ? resolve(process.argv[rootIndex + 1]) : join(process.cwd(), 'ops', 'ro-stack', 'dashboard');
const paperdollOnly = process.argv.includes('--paperdoll-only');
const assetsIndex = process.argv.indexOf('--asset-root');
const assetRoot = assetsIndex > 0 ? resolve(process.argv[assetsIndex + 1]) : web;
const evidenceIndex = process.argv.indexOf('--evidence');
const evidence = evidenceIndex > 0 ? process.argv[evidenceIndex + 1] : null;
// Normalise CRLF checkouts (core.autocrlf) so source extraction matches line ends.
const read = (name) => readFileSync(join(web, name), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const app = playerPageSource().replace(/\r\n/g, '\n');

function extractFunction(name) {
  const start = app.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert(start >= 0, `app.js missing ${name}`);
  return app.slice(start, app.indexOf('\n}\n', start) + 2);
}
const equipmentSection = html
  .match(/<section id="equipment"[\s\S]*?<\/section>(?=\s*<section id="inventory")/)[0]
  .replace('class="panel"', 'class="panel active"');
const petLayer = paperdollOnly ? '' : html.match(/<div id="petCompanion"[\s\S]*?<\/button>\s*<\/div>/)[0];
const petStorageKey = paperdollOnly ? null : read('pet-companion-settings.js').match(/STORAGE_KEY = '([^']+)'/)[1];

const dollFixture = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css">
<link rel="stylesheet" href="/game-glass.css"></head>
<body><main id="game" class="desktop">${equipmentSection}</main>
<script src="/command-tracking.js"></script>
<script src="/paperdoll-fit.js"></script>
<script>
window.fixtureLongTasks=[];
new PerformanceObserver(list=>window.fixtureLongTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask',buffered:true});
const $ = (selector) => document.querySelector(selector);
const showcaseActionLabels = { stand: '', walk: '', sit: '', attack: '' };
const showcasePreloads = new Map();
const characterShowcase = { manifest: { frameWidth: 96, frameHeight: 160, originX: 48, originY: 108 }, equipment: [], fitBounds: null };
${['preloadImage', 'preloadShowcaseSource', 'preloadCharacterShowcase', 'layerAnchorOffset', 'showcaseAsset'].map(extractFunction).join('\n')}
${app.match(/^const applyShowcaseFit = .*$/m)[0]}
let fixtureLayers;
const currentShowcaseLayers = () => fixtureLayers;
function renderCharacterShowcase() { $('#paperdollStage').classList.remove('showcase-fallback'); }
function sheet(width, height, hat) {
  const canvas = document.createElement('canvas');
  canvas.width = 96; canvas.height = 1280;
  const context = canvas.getContext('2d');
  context.fillStyle = '#b33';
  for (let direction = 0; direction < 8; direction += 1)
    context.fillRect(48 - Math.floor(width / 2), direction * 160 + 108 - height, width, height);
  // Tall-headgear stand-in: a 12px wide hat above the head.
  for (let direction = 0; direction < 8 && hat > 0; direction += 1)
    context.fillRect(42, direction * 160 + 108 - height - hat, 12, hat);
  return canvas.toDataURL();
}
window.fitCase = async (width, height, hat = 0) => {
  const started = performance.now();
  const src = sheet(width, height, hat);
  const action = { src, frameCounts: Array(8).fill(1), columns: 1, delay: 100, anchors: Array.from({ length: 8 }, () => [{ offsetX: 0, offsetY: -50 }]) };
  fixtureLayers = { body: { stand: action }, hair: { stand: action } };
  Object.assign(characterShowcase, { character: { classId: 1, sex: 'F', hair: 1 }, loadedSignature: null, preloadGeneration: 0 });
  await preloadCharacterShowcase();
  if (!characterShowcase.assetsReady || !characterShowcase.fitBounds) throw new Error('rig not ready');
  const body = $('#paperdollBodyLayer');
  body.style.backgroundImage = 'url("' + src + '")';
  body.style.backgroundPosition = '0 0';
  const sprite = $('#paperdollSprite');
  const viewport = sprite.parentElement.getBoundingClientRect();
  const box = sprite.getBoundingClientRect();
  const scale = Number(sprite.dataset.paperdollScale);
  const b = characterShowcase.fitBounds;
  const content = { left: box.left + b.left * scale, top: box.top + b.top * scale, right: box.left + b.right * scale, bottom: box.top + b.bottom * scale };
  const shadow = sprite.parentElement.querySelector('.paperdoll-shadow');
  const ground = shadow.getBoundingClientRect();
  return {
    fixtureNavigationMs: performance.getEntriesByType('navigation')[0].duration,
    fixtureInteractionMs: performance.now() - started, fixtureLongTasks: window.fixtureLongTasks,
    ...sprite.dataset, scale,
    // Foot baseline = bottom of the scaled opaque sprite; feet x = scaled origin.
    foot: { x: box.left + characterShowcase.manifest.originX * scale - viewport.left, y: content.bottom - viewport.top },
    shadow: {
      visible: !shadow.hidden && getComputedStyle(shadow).display !== 'none',
      centerX: ground.left + ground.width / 2 - viewport.left, centerY: ground.top + ground.height / 2 - viewport.top,
      width: ground.width, height: ground.height,
      inside: ground.left >= viewport.left - 0.5 && ground.top >= viewport.top - 0.5 && ground.right <= viewport.right + 0.5 && ground.bottom <= viewport.bottom + 0.5,
    },
    shadowUnit: window.RoPaperdollFit.SHADOW,
    headroom: content.top - viewport.top,
    shadowGap: viewport.bottom - ground.bottom,
    boxWidth: box.width, boxHeight: box.height,
    phone: window.matchMedia(window.RoPaperdollFit.PHONE_QUERY).matches,
    inside: content.left >= viewport.left - 0.5 && content.top >= viewport.top - 0.5 && content.right <= viewport.right + 0.5 && content.bottom <= viewport.bottom + 0.5,
    frame: { width: Math.round(viewport.width), height: Math.round(viewport.height) },
    imageRendering: getComputedStyle(body).imageRendering,
  };
};
</script></body></html>`;

const petFixture = `<!doctype html><html data-pets-enabled="true"><head><meta charset="utf-8">
<link rel="stylesheet" href="/styles.css"></head>
<body><main id="game" class="desktop"><section id="equipment" class="panel active" data-pet-anchor="equipment" style="display:block;height:320px">裝備欄</section>
<label><input id="petCompanionToggle" type="checkbox" checked>顯示寵物</label>
${petLayer}</main>
<script src="/pet-companion-settings.js"></script><script src="/pet-companion.js"></script>
<script>window.petState = () => { const layer = document.querySelector('#petCompanion'); const rect = layer.querySelector('.pet-companion').getBoundingClientRect();
  return { hidden: layer.hidden, display: getComputedStyle(layer).display, width: Math.round(rect.width), toggle: document.querySelector('#petCompanionToggle').checked }; };</script>
</body></html>`;

const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp' };
// Full current HTML/CSS and pet modules; no app startup, API, DB or game runtime.
function featureFixture(enabled) {
  const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  return petFeatureHtml(Buffer.from(page), enabled).toString().replace('</body>', `
<script>
window.fixtureLongTasks=[];
new PerformanceObserver(list=>window.fixtureLongTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask',buffered:true});
localStorage.setItem(${JSON.stringify(petStorageKey)}, JSON.stringify({pet_companion_enabled:true}));
document.querySelector('#auth').style.display='none';
document.querySelector('#game').classList.remove('hidden');
document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));document.getElementById('topBarMenu').hidden=false; // 系統 lives in the 更多 menu now (G8L-211 P1-B)
</script>
<script src="/panel-subtabs.js"></script>
<script src="/mobile-nav.js"></script>
<script src="/pet-showcase.js"></script><script src="/pet-companion-settings.js"></script>
<script src="/pet-sprite-source.js"></script><script src="/pet-companion.js"></script>
</body>`);
}
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://fixture').pathname;
  if (path === '/feature-off.html' || path === '/feature-on.html') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return response.end(featureFixture(path === '/feature-on.html'));
  }
  if (path === '/doll.html' || path === '/pet.html') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return response.end(path === '/doll.html' ? dollFixture : petFixture);
  }
  // Static dashboard files only; anything else (incl. /api/*) is a 404.
  const target = normalize(join(web, path));
  if (!target.startsWith(web) || path.startsWith('/api/')) return response.writeHead(404).end();
  try {
    const body = readFileSync(existsSync(target) ? target : normalize(join(assetRoot, path)));
    response.writeHead(200, { 'content-type': mime[extname(target)] ?? 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(19000 + Math.floor(Math.random() * 900), '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'g203-chrome-'));
const debugPort = 19000 + Math.floor(Math.random() * 900);
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(read, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('wait timed out');
}

let socket;
const results = { doll: {}, pet: {}, feature: {} };
try {
  await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok);
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  const pending = new Map();
  let id = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    pending.set(id, (message) => (message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const open = async (path, width, height, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
    await send('Page.navigate', { url: `${origin}${path}` });
    await waitFor(() => evaluate("document.readyState === 'complete'"));
  };
  await send('Page.enable');
  await send('Runtime.enable');

  for (const [label, width, height, mobile] of (paperdollOnly ? [] : [['desktop', 1280, 900, false], ['phone', 390, 844, true]])) {
    results.feature[label] = {};
    for (const enabled of [false, true]) {
      const path = `/feature-${enabled ? 'on' : 'off'}.html`;
      await open(path, width, height, mobile);
      await waitFor(() => evaluate(`location.pathname === ${JSON.stringify(path)} && document.readyState === 'complete'`));
      const state = await evaluate(`(() => {
        const started=performance.now();
        const visible = element => Boolean(element?.getClientRects().length) && getComputedStyle(element).display !== 'none';
        const bar = document.querySelector('[data-subtabs="system"]');
        // Even a programmatic subtab selection and stored enabled preference stay hidden OFF.
        window.GhostIslandPanelSubtabs.select(bar, 'pet');
        const toggle = document.querySelector('#petCompanionToggle');
        toggle.checked = true; toggle.dispatchEvent(new Event('change', {bubbles:true}));
        window.PetCompanionSettings?.hydrateFromApi({petCompanionEnabled:true});
        const showcase = document.createElement('span'); showcase.className='ranking-pet-showcase';
        showcase.style.cssText='display:block;width:48px;height:48px';
        document.querySelector('#system').append(showcase);
        window.PetShowcaseMode?.render(showcase, {pet:{species:'bulbasaur',displayEnabled:true,showcaseAnimation:'idle'}});
        return { fixtureNavigationMs:performance.getEntriesByType('navigation')[0].duration,
          fixtureInteractionMs:performance.now()-started, fixtureLongTasks:window.fixtureLongTasks,
          tab:visible(bar.querySelector('[data-subtab="pet"]')),
          panel:visible(document.querySelector('[data-subtab-group="pet"]')),
          companion:visible(document.querySelector('#petCompanion')), ranking:visible(showcase),
          settingsLoaded:Boolean(window.PetCompanionSettings), companionStarted:Boolean(window.__petCompanionTest),
          rendererLoaded:Boolean(window.PetSpriteSource),
          petMenuItems:[...document.querySelectorAll('.tabs button, nav button, [role="menuitem"]')]
            .filter(e=>visible(e) && /寵物/.test(e.textContent)).length };
      })()`);
      results.feature[label][enabled ? 'on' : 'off'] = state;
      for (const key of ['tab', 'panel', 'companion', 'ranking', 'settingsLoaded', 'companionStarted', 'rendererLoaded'])
        assert.equal(state[key], enabled, `${label} ${enabled} ${key}`);
      assert.equal(state.petMenuItems, 0, 'no separate pet main/mobile navigation entry exists');
      if (evidence) {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(evidence, `g271-${label}-${enabled ? 'on' : 'off'}.png`), Buffer.from(shot.data, 'base64'));
      }
    }
  }

  // Character bounds: female-swordsman-sized, typical, a large knight-sized rig
  // (2x in the desktop frame) and a full-width rig (1x): no 3x floor, no cropping.
  const cases = [[28, 64], [36, 80], [36, 84], [48, 96], [95, 100]];
  // Phone bottom-anchor headroom (px above the topmost opaque pixel) at 352x168.
  const phoneHeadroom = { '28x64': 48.8, '36x80': 21.6, '36x84': 14.8, '48x96': 5.2, '95x100': 0.8 };
  for (const [label, width, height, mobile] of [['desktop', 1280, 800, false], ['mobile', 390, 844, true]]) {
    await open('/doll.html', width, height, mobile);
    results.doll[label] = [];
    let frame;
    for (const [w, h] of cases) {
      const result = await evaluate(`fitCase(${w}, ${h})`);
      results.doll[label].push({ bounds: `${w}x${h}`, ...result });
      assert.equal(result.phone, mobile, `${label} phone rule = stacked layout breakpoint`);
      assert(Math.abs(result.boxWidth - 96 * result.scale) < 0.01, 'uniform scale on the rig box');
      assert.equal(result.imageRendering, 'pixelated');
      // The fit reserves the shadow's overhang below the feet.
      const reservedHeight = h + result.shadowUnit.height / 2;
      const largestFit = Math.floor(Math.min(result.frame.width / Math.max(w, result.shadowUnit.width), result.frame.height / reservedHeight));
      assert(largestFit >= 1, `${label} ${w}x${h} fits at 1x`);
      if (mobile) {
        assert.equal(result.paperdollMode, 'phone', `${label} ${w}x${h} phone fractional scale`);
        assert([1.7, 1.6, 1.5].includes(result.scale), `${label} ${w}x${h} scale 1.7/1.6/1.5`);
        assert.deepEqual(result.frame, { width: 352, height: 168 }, 'phone equipment frame');
        assert(Math.abs(result.headroom - phoneHeadroom[`${w}x${h}`]) < 0.01, `${label} ${w}x${h} headroom ${result.headroom}`);
        // Bottom-anchored: the clearance under the shadow is half the scaled shadow height
        // (+-1px whole-pixel rounding) unless the sprite is too tall and was lifted.
        const margin = (result.shadowUnit.height * result.scale) / 2;
        if (result.headroom >= 1) assert(Math.abs(result.shadowGap - margin) <= 1, `${label} ${w}x${h} shadow gap ${result.shadowGap}`);
        else assert(result.shadowGap >= 0 && result.shadowGap < margin, `${label} ${w}x${h} too tall: lifted, nothing cropped`);
      } else {
        assert.equal(result.paperdollMode, 'integer');
        assert(Number.isInteger(result.scale) && result.scale >= 1 && result.scale <= 4, `${label} ${w}x${h} integer scale 1..4`);
        assert.equal(result.scale, Math.min(4, largestFit), 'scale = min(4, largest fit), no 3x floor');
      }
      assert.equal(result.paperdollFit, 'fit');
      assert(result.inside, `${label} ${w}x${h} whole character inside frame (no cropping)`);
      assert(result.shadow.visible, `${label} ${w}x${h} shadow visible`);
      assert(Math.abs(result.shadow.centerY - result.foot.y) <= 1, `${label} ${w}x${h} shadow centre on foot baseline`);
      assert(Math.abs(result.shadow.centerX - result.foot.x) <= 1, `${label} ${w}x${h} shadow centred under the feet`);
      assert(Math.abs(result.shadow.width - result.shadowUnit.width * result.scale) < 0.01, 'shadow scales with the character');
      assert(result.shadow.inside, `${label} ${w}x${h} shadow inside frame`);
      // The frame is never resized to fit the character.
      frame ??= result.frame;
      assert.deepEqual(result.frame, frame, `${label} ${w}x${h} frame size unchanged`);
    }
    for (const scale of mobile ? [1.7] : [2, 1])
      assert(results.doll[label].some((entry) => entry.scale === scale), `${label} covers a ${scale}x fit`);
    if (!mobile) assert.equal(results.doll[label].find((entry) => entry.bounds === '48x96').scale, 2, 'desktop 188x248 keeps 2x');
    if (mobile) {
      // Tall headgear stand-in: the hat fits in the bare body's headroom at the same 1.7x.
      for (const [w, h, hat] of [[36, 80, 12], [28, 64, 20]]) {
        const result = await evaluate(`fitCase(${w}, ${h}, ${hat})`);
        results.doll[label].push({ bounds: `${w}x${h}+hat${hat}`, ...result });
        assert.equal(result.scale, 1.7, `hat ${w}x${h}+${hat} keeps 1.7x`);
        assert(hat * 1.7 <= phoneHeadroom[`${w}x${h}`], 'hat height within the bare headroom');
        assert(Math.abs(result.headroom - (phoneHeadroom[`${w}x${h}`] - hat * 1.7)) < 0.01, `hat headroom ${result.headroom}`);
        assert(result.inside && result.shadow.inside, `hat ${w}x${h}+${hat} uncropped`);
        assert(Math.abs(result.shadow.centerY - result.foot.y) <= 1, 'hat case shadow on the feet');
      }
      if (evidence) {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(evidence, `g203-doll-${label}-hat.png`), Buffer.from(shot.data, 'base64'));
      }
    }
    if (evidence) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(evidence, `g203-doll-${label}.png`), Buffer.from(shot.data, 'base64'));
    }
  }

  if (!paperdollOnly) {
  await open('/pet.html', 1280, 900);
  await evaluate(`localStorage.removeItem(${JSON.stringify(petStorageKey)}), true`);
  await open('/pet.html', 1280, 900);
  results.pet.initial = await evaluate('petState()');
  assert.equal(results.pet.initial.hidden, false);
  assert.notEqual(results.pet.initial.display, 'none');
  await evaluate("document.querySelector('#petCompanionToggle').click(), true");
  results.pet.toggledOff = await evaluate('petState()');
  assert.equal(results.pet.toggledOff.toggle, false);
  assert.equal(results.pet.toggledOff.hidden, true, 'pet layer hidden when 顯示寵物 is off');
  assert.equal(results.pet.toggledOff.display, 'none');
  await open('/pet.html', 1280, 900);
  results.pet.reloadedOff = await evaluate('petState()');
  assert.equal(results.pet.reloadedOff.display, 'none', 'stored off setting honoured on load');
  await evaluate("window.PetCompanionSettings.hydrateFromApi({ petCompanionEnabled: true }), true");
  results.pet.accountOn = await evaluate('petState()');
  assert.equal(results.pet.accountOn.hidden, false, 'account preference re-enables the pet');
  assert.notEqual(results.pet.accountOn.display, 'none');
  }
  console.log(JSON.stringify(results, null, 1));
  console.log('G8L-203 paper doll browser checks passed (static fixture only)');
  if (!paperdollOnly) console.log('G8L-271 desktop + phone OFF/ON pet feature checks passed (static fixture only)');
} finally {
  socket?.close();
  chrome.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
