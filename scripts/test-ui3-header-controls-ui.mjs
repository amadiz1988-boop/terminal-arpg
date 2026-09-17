import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const dashboardRoot = 'ops/ro-stack/dashboard';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const serverPort = 19543;
const debugPort = 19459;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', `http://127.0.0.1:${serverPort}`)
    .pathname;
  if (path === '/api/health')
    return respond(response, 200, 'application/json', '{"ok":true}');
  if (path === '/api/session')
    return respond(response, 200, 'application/json', '{"account":null}');
  if (path === '/api/preferences')
    return respond(
      response,
      200,
      'application/json',
      '{"preferences":{"musicEnabled":true,"soundEnabled":true,"musicVolume":20,"soundVolume":35}}',
    );
  if (path.startsWith('/api/'))
    return respond(response, 404, 'application/json', '{"error":"not_found"}');
  const relative = path === '/' ? 'index.html' : path.replace(/^\//, '');
  if (relative.includes('..'))
    return respond(response, 404, 'application/json', '{"error":"not_found"}');
  try {
    const content = await readFile(join(dashboardRoot, relative));
    return respond(
      response,
      200,
      mime[extname(relative).toLowerCase()] ?? 'application/octet-stream',
      content,
    );
  } catch {
    return respond(response, 404, 'application/json', '{"error":"not_found"}');
  }
});
function respond(response, status, type, body) {
  response.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
  });
  response.end(body);
}
await new Promise((resolve) => server.listen(serverPort, '127.0.0.1', resolve));

const profile = mkdtempSync(join(tmpdir(), 'ro-ui3-header-'));
const browser = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true },
);

const errors = [];
let socket;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(100);
  }
  if (!ready) throw new Error('Chrome debugging endpoint unavailable');

  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?about:blank`,
    { method: 'PUT' },
  ).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  let requestId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      errors.push(
        message.params?.exceptionDetails?.exception?.description ??
          message.params?.exceptionDetails?.text ??
          'runtime error',
      );
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++requestId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })).result.result.value;
  const waitFor = async (read, predicate = Boolean, timeout = 30000) => {
    const deadline = Date.now() + timeout;
    let value;
    while (Date.now() < deadline) {
      value = await read();
      if (predicate(value)) return value;
      await sleep(50);
    }
    throw new Error(`wait timed out: ${JSON.stringify(value)}`);
  };

  await call('Runtime.enable');
  await call('Page.enable');

  const measure = () =>
    evaluate(`(() => {
      const quick = document.querySelector('#quickAudio');
      if (!quick) return null;
      const icon = quick.querySelector('.quick-audio-icon');
      const speaker = quick.querySelector('.quick-audio-speaker');
      const mute = quick.querySelector('.quick-audio-mute');
      const wave = quick.querySelector('.quick-audio-wave');
      const admin = document.querySelector('#adminObservatoryLink');
      const game = document.querySelector('#game');
      game.classList.remove('hidden');
      const headerRow = document.querySelector('#game header.brand').lastElementChild;
      const bgm = document.querySelector('#bgm');
      const quickRect = quick.getBoundingClientRect();
      const iconRect = icon.getBoundingClientRect();
      const stateBefore = quick.dataset.audioState;
      const bgmBefore = bgm.muted;
      quick.click();
      const stateMuted = quick.dataset.audioState;
      const pressedMuted = quick.getAttribute('aria-pressed');
      const bgmMuted = bgm.muted;
      const muteVisibleWhenMuted = getComputedStyle(mute).display !== 'none';
      const waveHiddenWhenMuted = getComputedStyle(wave).display === 'none';
      quick.click();
      const stateRestored = quick.dataset.audioState;
      const bgmRestored = bgm.muted;
      return {
        hasIcon: Boolean(speaker && mute && icon),
        iconWidth: Math.round(iconRect.width),
        iconHeight: Math.round(iconRect.height),
        quickWidth: Math.round(quickRect.width),
        quickHeight: Math.round(quickRect.height),
        stateBefore,
        stateMuted,
        stateRestored,
        pressedMuted,
        bgmBefore,
        bgmMuted,
        bgmRestored,
        muteVisibleWhenMuted,
        waveHiddenWhenMuted,
        adminHidden: getComputedStyle(admin).display === 'none',
        headerOverflow: headerRow.scrollWidth - headerRow.clientWidth,
        docOverflow:
          document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);

  const load = async (width, height, mobile) => {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await call('Page.navigate', {
      url: `http://127.0.0.1:${serverPort}/`,
    });
    await waitFor(
      () =>
        evaluate(
          "Boolean(document.querySelector('#quickAudio .quick-audio-speaker') && document.querySelector('#bgm'))",
        ),
      Boolean,
    );
    return measure();
  };

  const mobile = await load(390, 844, true);
  const desktop = await load(1280, 800, false);

  const failures = [];
  for (const [name, result] of [
    ['mobile', mobile],
    ['desktop', desktop],
  ]) {
    if (!result) {
      failures.push(`${name}: header controls missing`);
      continue;
    }
    if (!result.hasIcon) failures.push(`${name}: speaker icon missing`);
    if (result.iconWidth < 14 || result.iconHeight < 14)
      failures.push(`${name}: speaker icon too small`);
    const expectedMuted = result.stateBefore === 'on' ? 'muted' : 'on';
    if (result.stateMuted !== expectedMuted)
      failures.push(`${name}: single click did not enter muted state`);
    if (result.pressedMuted !== String(expectedMuted === 'muted'))
      failures.push(`${name}: aria-pressed did not follow mute state`);
    if (result.bgmBefore === true && expectedMuted === 'on')
      failures.push(`${name}: unexpected BGM mute before toggle`);
    if (result.bgmMuted !== true)
      failures.push(`${name}: global mute did not mute BGM`);
    if (!result.muteVisibleWhenMuted || !result.waveHiddenWhenMuted)
      failures.push(`${name}: muted glyph state not distinguishable`);
    if (result.stateRestored !== result.stateBefore)
      failures.push(`${name}: second click did not restore audio state`);
    if (result.bgmRestored !== result.bgmBefore)
      failures.push(`${name}: second click did not restore BGM state`);
    if (!result.adminHidden)
      failures.push(`${name}: admin link visible to a player session`);
    if (result.headerOverflow > 1)
      failures.push(`${name}: header row overflows by ${result.headerOverflow}px`);
    if (result.docOverflow > 1)
      failures.push(`${name}: page overflows horizontally by ${result.docOverflow}px`);
    if (name === 'mobile' && (result.quickWidth < 30 || result.quickHeight < 30))
      failures.push(`${name}: speaker button hit area below 30px`);
  }
  const uncaught = errors.filter(
    (error) => /TypeError|ReferenceError|SyntaxError|is not a function/.test(error),
  );
  if (uncaught.length)
    failures.push(`runtime exceptions: ${uncaught.join(' | ')}`);

  if (failures.length) throw new Error(failures.join('\n'));

  console.log('UI3 header controls CDP acceptance: PASS');
  console.log(JSON.stringify({ mobile, desktop }, null, 2));
} finally {
  try {
    socket?.close();
  } catch {}
  browser.kill();
  server.close();
}
