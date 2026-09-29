// Headless Chrome (DevTools Protocol) harness for AUTO_FARM Player Web
// assertions. Same launch approach as scripts/teleport-ui-validation.mjs; no
// new dependency. Collects DOM facts, console errors, failed requests and a
// screenshot; it clicks controls only when asked.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const CHROME_CANDIDATES = Object.freeze([
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]);

export async function openBrowser({ origin, cookie, viewport = { width: 1366, height: 900, mobile: false },
  timezone = 'Asia/Taipei' }) {
  const executable = CHROME_CANDIDATES.find((path) => existsSync(path));
  if (!executable) throw new Error('BROWSER_UNAVAILABLE');
  const profile = await mkdtemp(join(tmpdir(), 'g8l93-autofarm-ui-'));
  const port = 20000 + Math.floor(Math.random() * 30000);
  const child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-sandbox', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
    'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target = null;
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' });
      if (response.ok) target = await response.json();
    } catch { await sleep(100); }
  }
  if (!target) { child.kill(); throw new Error('CHROME_DEBUG_ENDPOINT_UNAVAILABLE'); }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const consoleErrors = [];
  const networkFailures = [];
  let nextId = 0;
  socket.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.id && pending.has(event.id)) { pending.get(event.id)(event); pending.delete(event.id); }
    if (event.method === 'Runtime.exceptionThrown')
      consoleErrors.push({ kind: 'exception', text: event.params?.exceptionDetails?.exception?.description ?? event.params?.exceptionDetails?.text });
    if (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error')
      consoleErrors.push({ kind: 'console', text: (event.params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 300) });
    if (event.method === 'Network.loadingFailed' && !event.params?.canceled)
      networkFailures.push({ kind: 'failed', error: event.params?.errorText, requestId: event.params?.requestId });
    if (event.method === 'Network.responseReceived' && event.params?.response?.status >= 500)
      networkFailures.push({ kind: 'http', status: event.params.response.status, url: new URL(event.params.response.url).pathname });
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (event) => (event.error ? reject(new Error(method + ':' + event.error.message)) : resolve(event.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Page.enable');
  await send('Emulation.setTimezoneOverride', { timezoneId: timezone });
  await send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height,
    deviceScaleFactor: 1, mobile: Boolean(viewport.mobile) });
  if (cookie) {
    const [name, ...rest] = String(cookie).split('=');
    await send('Network.setCookie', { name, value: rest.join('='), url: origin, path: '/' });
  }
  const evaluate = async (expression) => {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error('EVALUATE_FAILED:' + (response.exceptionDetails.text ?? ''));
    return response.result?.value;
  };
  return {
    send,
    evaluate,
    consoleErrors,
    networkFailures,
    async navigate(url) {
      await send('Page.navigate', { url });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await evaluate('document.readyState').catch(() => null) === 'complete') break;
        await sleep(100);
      }
    },
    async screenshot(path) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(shot.data, 'base64'));
      return path;
    },
    async close() {
      try { socket.close(); } catch {}
      child.kill();
      await sleep(300);
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}

// DOM facts for the AUTO_FARM panel. Read-only.
export const DOM_FACTS = String.raw`(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const disabled = (selector) => { const node = document.querySelector(selector); return node ? Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true') : null; };
  const rows = [...document.querySelectorAll('#log .event')].map((row) => ({
    time: row.querySelector('small')?.textContent?.trim() ?? '',
    text: row.querySelector('span')?.textContent?.trim() ?? '',
    cls: row.className,
  }));
  return {
    mapPosition: text('#mapPosition'),
    mapInfoTitle: text('#mapInfoTitle'),
    grindTargetSummary: text('#grindTargetSummary'),
    automationNotice: text('#automationNotice'),
    supplyStage: text('#supplyStage'),
    hpText: text('#hpText'),
    spText: text('#spText'),
    logLatency: text('#logLatency'),
    logPlaceholder: text('#log') && !rows.length ? text('#log') : null,
    startDisabled: disabled('#start'),
    stopDisabled: disabled('#stop'),
    logRows: rows,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    nowText: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
    href: location.pathname,
  };
})()`;
