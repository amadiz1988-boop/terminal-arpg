import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';

// Real player-flow acceptance for the Web Experience Observatory telemetry
// pipeline. It logs in through the product login endpoint, enters the game in a
// real headless browser, and clicks real UI tabs so the client-side producer
// emits genuine telemetry. It never writes telemetry rows directly.
const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const username = process.env.WEB_EXPERIENCE_E2E_ACCOUNT ?? 'gate2_02';
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const fixture = JSON.parse(
  await readFile('.local/ro-stack/multiplayer-test-v2-credentials.json', 'utf8'),
);
const profile = mkdtempSync(join(tmpdir(), 'ro-observatory-e2e-'));
const debugPort = 19620 + Math.floor(Math.random() * 200);

const login = await fetch(`${origin}/api/account`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, password: fixture.password, sex: 'F' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const sessionCookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
const [cookieName, cookieValue] = sessionCookie.split('=');
if (!cookieValue) throw new Error('session cookie missing');

const browser = spawn(
  chrome,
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

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error('Chrome debugging endpoint unavailable');

  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: 'PUT',
  }).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  let requestId = 0;
  const pending = new Map();
  const consoleErrors = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      consoleErrors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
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
  const evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return response.result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 20_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      if (await evaluate(expression)) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  };

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Network.enable');
  await call('Network.setCookie', {
    name: cookieName,
    value: cookieValue,
    url: origin,
    httpOnly: true,
    secure: origin.startsWith('https:'),
    sameSite: 'Lax',
  });
  await call('Page.navigate', { url: origin });
  if (
    !(await waitFor(
      "!document.querySelector('#characterSelectForm')?.classList.contains('hidden')",
      25_000,
    ))
  )
    throw new Error('character select did not render');
  await evaluate("document.querySelector('#selectEnter').click(); true");
  if (!(await waitFor("!document.querySelector('#game')?.classList.contains('hidden')", 30_000)))
    throw new Error('game shell did not render');

  const telemetryProbe = await evaluate(`(() => {
    window.__webExperiencePosts = [];
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const input = args[0];
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.pathname === '/api/web-experience/telemetry') {
        const body = args[1]?.body ? JSON.parse(args[1].body) : null;
        const response = await originalFetch(...args);
        window.__webExperiencePosts.push({
          actionId: body?.actionId ?? null,
          durationMs: body?.durationMs ?? null,
          deviceClass: body?.deviceClass ?? null,
          status: response.status,
        });
        return response;
      }
      return originalFetch(...args);
    };
    return {
      enabled: window.webExperienceTelemetry?.enabled === true ||
        document.documentElement.dataset.webExperienceTelemetry === 'enabled',
    };
  })()`);

  const actionForTab = { inventory: 'inventory_open', quests: 'quest_open' };
  const emitted = [];
  for (const tab of ['inventory', 'quests']) {
    const actionId = actionForTab[tab];
    // Repeat the real player action so the minimum-sample gate can be reached
    // with genuine observations rather than a single one-off sample.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await evaluate(`document.querySelector('[data-tab="${tab}"]')?.click(); true`);
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    const deadline = performance.now() + 20_000;
    while (performance.now() < deadline) {
      const posts = await evaluate('window.__webExperiencePosts ?? []');
      const matches = posts.filter((post) => post.actionId === actionId);
      if (matches.length >= 3) {
        emitted.push({ tab, actionId, count: matches.length, posts: matches });
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  const posts = await evaluate('window.__webExperiencePosts ?? []');
  console.log(
    JSON.stringify(
      { origin, account: username, telemetryProbe, posts, emitted, consoleErrors },
      null,
      2,
    ),
  );
  if (!emitted.length) process.exitCode = 1;
} finally {
  browser.kill();
}
